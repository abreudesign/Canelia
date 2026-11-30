/**
 * Utility to fetch official BCV Euro and USD exchange rates from DolarVZLA.com API (https://www.dolarvzla.com)
 * API endpoints provided by rates.dolarvzla.com with CORS enabled.
 */

import { getCaracasTodayDate } from './calculations';

export interface ExchangeRateResult {
  date: string;
  eur: number;
  usd?: number;
  source: 'dolarvzla.com (BCV)' | 'cache' | 'fallback';
  isHistorical?: boolean;
  rawDate?: string;
}

// In-memory cache for fast lookups
const rateCache: Record<string, ExchangeRateResult> = {};

/**
 * Normalizes date parts to integers without leading zeros for URL path
 */
function parseDateParts(dateStr: string) {
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    return { year, month, day };
  }
  const [y, m, d] = getCaracasTodayDate().split('-').map((n) => parseInt(n, 10));
  return {
    year: y || new Date().getFullYear(),
    month: m || new Date().getMonth() + 1,
    day: d || new Date().getDate(),
  };
}

/**
 * Fetch current live BCV rates (Euro & USD) from dolarvzla.com
 */
export async function fetchCurrentDolarVzlaRate(): Promise<ExchangeRateResult | null> {
  const todayCaracas = getCaracasTodayDate();
  const cacheKey = `current_${todayCaracas}`;
  if (rateCache[cacheKey]) {
    return rateCache[cacheKey];
  }

  try {
    const response = await fetch('https://rates.dolarvzla.com/bcv/current.json', {
      headers: { 'Accept': 'application/json' }
    });

    if (!response.ok) {
      throw new Error(`HTTP error ${response.status}`);
    }

    const data = await response.json();
    
    // Extract Euro rate from possible JSON structures
    let eurRate = 0;
    let usdRate = 0;
    let dateStr = todayCaracas;

    if (data?.current?.eur) {
      eurRate = Number(data.current.eur);
      usdRate = Number(data.current.usd || 0);
      dateStr = data.current.date || dateStr;
    } else if (data?.eur) {
      eurRate = Number(data.eur);
      usdRate = Number(data.usd || 0);
    }

    if (eurRate > 0) {
      const result: ExchangeRateResult = {
        date: dateStr,
        eur: eurRate,
        usd: usdRate,
        source: 'dolarvzla.com (BCV)',
        isHistorical: false,
        rawDate: data?.current?.date
      };
      rateCache[cacheKey] = result;
      // Also cache for that specific date
      rateCache[dateStr] = result;
      try {
        localStorage.setItem(`rate_dolarvzla_${dateStr}`, JSON.stringify(result));
      } catch {
        // LocalStorage quota safety
      }
      return result;
    }
  } catch (err) {
    console.warn('Could not fetch current rate from dolarvzla.com:', err);
  }

  // Check LocalStorage fallback
  try {
    const today = getCaracasTodayDate();
    const cached = localStorage.getItem(`rate_dolarvzla_${today}`);
    if (cached) {
      const parsed = JSON.parse(cached);
      return { ...parsed, source: 'cache' };
    }
  } catch {
    // Ignore
  }

  return null;
}

/**
 * Fetch BCV Euro rate for a specific date (YYYY-MM-DD) from dolarvzla.com
 * Handles weekends and non-business days by falling back to the previous active rate.
 */
export async function fetchDolarVzlaRateForDate(dateStr: string): Promise<ExchangeRateResult | null> {
  if (!dateStr) return null;

  // 1. Check in-memory cache
  if (rateCache[dateStr]) {
    return rateCache[dateStr];
  }

  // 2. Check LocalStorage cache
  try {
    const cached = localStorage.getItem(`rate_dolarvzla_${dateStr}`);
    if (cached) {
      const parsed = JSON.parse(cached);
      rateCache[dateStr] = parsed;
      return parsed;
    }
  } catch {
    // Ignore
  }

  const { year, month, day } = parseDateParts(dateStr);
  const todayStr = getCaracasTodayDate();

  // If the date is today, try current.json first
  if (dateStr === todayStr) {
    const current = await fetchCurrentDolarVzlaRate();
    if (current && current.eur > 0) {
      return current;
    }
  }

  // 3. Try day-specific endpoint: https://rates.dolarvzla.com/bcv/{year}/{month}/{day}.json
  try {
    const directUrl = `https://rates.dolarvzla.com/bcv/${year}/${month}/${day}.json`;
    const response = await fetch(directUrl, {
      headers: { 'Accept': 'application/json' }
    });

    if (response.ok) {
      const data = await response.json();
      let eurRate = 0;
      let usdRate = 0;

      if (typeof data.eur === 'number' || typeof data.eur === 'string') {
        eurRate = Number(data.eur);
        usdRate = Number(data.usd || 0);
      } else if (data.current?.eur) {
        eurRate = Number(data.current.eur);
        usdRate = Number(data.current.usd || 0);
      }

      if (eurRate > 0) {
        const result: ExchangeRateResult = {
          date: dateStr,
          eur: eurRate,
          usd: usdRate,
          source: 'dolarvzla.com (BCV)',
          isHistorical: dateStr !== todayStr
        };
        rateCache[dateStr] = result;
        try {
          localStorage.setItem(`rate_dolarvzla_${dateStr}`, JSON.stringify(result));
        } catch {
          // LocalStorage quota safety
        }
        return result;
      }
    }
  } catch {
    // Continue to month list lookup
  }

  // 4. If direct day failed (e.g. Weekend/Holiday when BCV doesn't update, or differing format),
  // fetch the month list: https://rates.dolarvzla.com/bcv/{year}/{month}/list.json
  try {
    const monthUrl = `https://rates.dolarvzla.com/bcv/${year}/${month}/list.json`;
    const response = await fetch(monthUrl, {
      headers: { 'Accept': 'application/json' }
    });

    if (response.ok) {
      const listData = await response.json();
      
      // If listData is an array or object containing dates
      if (Array.isArray(listData) && listData.length > 0) {
        // Find exact match or closest previous date
        const targetDateObj = new Date(dateStr + 'T12:00:00Z');
        
        let bestMatch: any = null;
        let bestDiff = Infinity;

        for (const item of listData) {
          const itemDate = item.date || item.fecha;
          if (itemDate) {
            const itemDateObj = new Date(itemDate + 'T12:00:00Z');
            const diff = targetDateObj.getTime() - itemDateObj.getTime();
            
            // Exact match
            if (itemDate === dateStr) {
              bestMatch = item;
              break;
            }
            // Closest prior date (difference >= 0)
            if (diff >= 0 && diff < bestDiff) {
              bestDiff = diff;
              bestMatch = item;
            }
          }
        }

        if (bestMatch && (bestMatch.eur || bestMatch.current?.eur)) {
          const eurRate = Number(bestMatch.eur || bestMatch.current?.eur);
          const usdRate = Number(bestMatch.usd || bestMatch.current?.usd || 0);
          
          if (eurRate > 0) {
            const result: ExchangeRateResult = {
              date: dateStr,
              eur: eurRate,
              usd: usdRate,
              source: 'dolarvzla.com (BCV)',
              isHistorical: true,
              rawDate: bestMatch.date
            };
            rateCache[dateStr] = result;
            try {
              localStorage.setItem(`rate_dolarvzla_${dateStr}`, JSON.stringify(result));
            } catch {
              // Ignore
            }
            return result;
          }
        }
      }
    }
  } catch (err) {
    console.warn(`Could not fetch month list for ${year}-${month} from dolarvzla.com:`, err);
  }

  // 5. Fallback to current rate if looking for a recent date
  const current = await fetchCurrentDolarVzlaRate();
  if (current && current.eur > 0) {
    return {
      ...current,
      date: dateStr,
      isHistorical: dateStr !== todayStr,
      source: 'fallback'
    };
  }

  return null;
}
