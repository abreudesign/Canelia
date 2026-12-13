import {
  AddOn,
  CostDistributionConfig,
  ProductCatalogItem,
  Recipe,
  Sale,
  SaleItemAddOn,
  SaleItemDetail,
} from '../types.js';
import { DEFAULT_COST_CONFIG } from '../data/initialData.js';
import { calculateAddOnDerivedCost } from './addOns.js';
import { getCaracasTodayDate, reconcileSaleWithCatalog } from './calculations.js';

export interface ParsedVoiceLine {
  catalogId?: string;
  addOnId?: string;
  nombre: string;
  cantidad: number;
  precioUnitarioUSD: number;
  precioUnitarioBs: number;
  adicional: boolean;
}

export interface ParsedVoiceSale {
  cliente: string;
  items: Array<{
    catalogId?: string;
    nombre: string;
    tipo?: 'grande' | 'pequena' | 'porcion' | 'otro';
    cantidad: number;
    precioUnitarioUSD: number;
    precioUnitarioBs: number;
    addOns?: SaleItemAddOn[];
  }>;
  lineas?: ParsedVoiceLine[];
  totalUSD?: number;
  totalBs?: number;
  tasaCambio?: number;
  tasaCalculada?: boolean;
  delivery: boolean;
  deliveryCosto?: number;
  metodoPago?: 'pagomovil' | 'efectivo_usd' | 'mixto';
  descripcion?: string;
  rawTranscript: string;
}

// Convert Spanish number words to digits for single units and quantities
const SPANISH_NUMBER_WORDS: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  media: 0.5,
  medio: 0.5,
};

// Spanish verbal number mapping for hundreds and thousands
const SPANISH_CARDINALS: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  dieciséis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiuno: 21,
  veintiun: 21,
  veintiún: 21,
  veintiuna: 21,
  veintidos: 22,
  veintidós: 22,
  veintitres: 23,
  veintitrés: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintiséis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
  cien: 100,
  ciento: 100,
  doscientos: 200,
  doscientas: 200,
  trescientos: 300,
  trescientas: 300,
  cuatrocientos: 400,
  cuatrocientas: 400,
  quinientos: 500,
  quinientas: 500,
  seiscientos: 600,
  seiscientas: 600,
  setecientos: 700,
  setecientas: 700,
  ochocientos: 800,
  ochocientas: 800,
  novecientos: 900,
  novecientas: 900,
};

/**
 * Removes accents, diacritics and replaces punctuation with spaces for reliable matching
 */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // remove diacritics
    .replace(/[^a-z0-9\s]/g, ' ')     // replace punctuation and parentheses with spaces
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses spoken numbers in Spanish text like:
 * "veintiún mil seiscientos veinticinco" -> 21625
 * "diez mil trescientos ochenta" -> 10380
 * "veinticinco mil" -> 25000
 * "doce mil novecientos setenta y cinco" -> 12975
 */
export function parseSpokenSpanishNumber(text: string): number | null {
  const norm = normalizeText(text);
  const words = norm.split(/\s+/);
  
  if (!words.includes('mil')) {
    let sum = 0;
    for (const w of words) {
      if (SPANISH_CARDINALS[w]) {
        sum += SPANISH_CARDINALS[w];
      }
    }
    return sum > 0 ? sum : null;
  }

  // Split around "mil"
  const milIdx = words.indexOf('mil');
  const beforeMilWords = words.slice(0, milIdx);
  const afterMilWords = words.slice(milIdx + 1);

  let thousandsMultiplier = 1;
  if (beforeMilWords.length > 0) {
    let beforeSum = 0;
    const lastWord = beforeMilWords[beforeMilWords.length - 1];
    const numericMatch = lastWord.match(/^(\d+)$/);
    if (numericMatch) {
      beforeSum = parseInt(numericMatch[1], 10);
    } else {
      for (const w of beforeMilWords) {
        if (SPANISH_CARDINALS[w]) beforeSum += SPANISH_CARDINALS[w];
      }
    }
    if (beforeSum > 0) thousandsMultiplier = beforeSum;
  }

  let remainder = 0;
  for (const w of afterMilWords) {
    if (SPANISH_CARDINALS[w]) {
      remainder += SPANISH_CARDINALS[w];
    } else {
      const numMatch = w.match(/^(\d+)$/);
      if (numMatch) {
        remainder += parseInt(numMatch[1], 10);
      }
    }
  }

  const total = thousandsMultiplier * 1000 + remainder;
  return total > 0 ? total : null;
}

/**
 * Common words that should NEVER be considered a customer name
 */
const IGNORED_NAME_WORDS = new Set([
  'a', 'y', 'o', 'e', 'u', 'al', 'del', 'en', 'por', 'con', 'sin', 'de', 'para', 'que',
  'torta', 'tortas', 'tarta', 'tartas', 'pie', 'pay', 'pastel', 'pasteles', 'postre', 'postres', 'dulce', 'dulces',
  'quesillo', 'marquesa', 'brazo', 'galletas', 'ponque', 'cupcake', 'cupcakes', 'roles', 'borek',
  'vainilla', 'chocolate', 'pina', 'piña', 'marmoleada', 'fresa', 'manzana', 'tres', 'leches',
  'red', 'velvet', 'zanahoria', 'limon', 'limón', 'coco', 'arequipe', 'nutella', 'oreo',
  'grande', 'grandes', 'pequena', 'pequeña', 'pequenas', 'pequeñas', 'mini', 'mediana',
  'familiar', 'personal', 'entera', 'enteras', 'porcion', 'porción', 'porciones',
  'pedazo', 'rebanada', 'slice',
  'canelia', 'pedido', 'pedidos', 'venta', 'ventas', 'cliente', 'clientes', 'delivery', 'pago', 'movil', 'móvil',
  'efectivo', 'transferencia', 'dolar', 'dolares', 'dólar', 'dólares', 'bs', 'bolivar',
  'bolivares', 'bolívar', 'bolívares', 'precio', 'costo', 'total', 'fueron', 'fue', 'son', 'este', 'esta',
  'registra', 'registrar', 'anota', 'anotar', 'guarda', 'guardar', 'calcula', 'listo', 'lista',
  'hoy', 'ayer', 'manana', 'mañana', 'una', 'uno', 'dos', 'tres', 'cuatro', 'cinco',
  'seis', 'siete', 'ocho', 'nueve', 'diez', 'el', 'la', 'los', 'las', 'un',
  'cumpleanos', 'cumpleaños', 'fiesta', 'reunion', 'reunión', 'soberanos', 'digitales',
  'favor', 'hola', 'buenos', 'dias', 'tardes', 'noches', 'buenas', 'gracias', 'entro',
  'tasa', 'tasas', 'cambio', 'decorada', 'decorado', 'rellena', 'relleno', 'cubierta',
  'senora', 'señora', 'senor', 'señor', 'sra', 'sr',
  'adicional', 'adicionales', 'extra', 'extras', 'mas', 'sin'
]);

/**
 * Robustly extracts the customer name from conversational Spanish sentences.
 * Supports:
 *  - "Torta de vainilla Cliente 1, 25 dólares..." -> "Cliente 1"
 *  - "Una torta de piña para Cliente 2..." -> "Cliente 2"
 *  - "Para la señora Cliente 3..." -> "Sra. Cliente 3"
 *  - "Cliente Demo 1..." -> "Demo 1"
 */
export function extractCustomerName(transcript: string): string {
  // Pattern 1: Explicit triggers with optional titles (Señora, Señor, Sra, Sr)
  const triggers = [
    /\b(?:para|a nombre de|de parte de|pedido de|cliente:?|de)?\s*(?:la\s+|el\s+)?(?:se[nñ]ora|sra\.?)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?)/gi,
    /\b(?:para|a nombre de|de parte de|pedido de|cliente:?|de)?\s*(?:la\s+|el\s+)?(?:se[nñ]or|sr\.?)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?)/gi,
    /\b(?:cliente|cliente:)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?)/gi,
    /\b(?:a nombre de|de parte de|para|pedido de)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?)/gi,
    /\b(?:de)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?)/gi,
  ];

  for (const regex of triggers) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(transcript)) !== null) {
      const rawCandidate = match[1]?.trim();
      if (!rawCandidate) continue;

      const cleanCandidate = rawCandidate.replace(/[.,:;!?()]/g, '').trim();
      const words = cleanCandidate
        .split(/\s+/)
        .filter((w) => w.length > 1 && !IGNORED_NAME_WORDS.has(normalizeText(w)));

      if (words.length > 0) {
        const formatted = words
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(' ');

        if (formatted.length >= 2) {
          if (/se[nñ]ora|sra/i.test(match[0])) {
            return `Sra. ${formatted}`;
          }
          if (/se[nñ]or|sr/i.test(match[0])) {
            return `Sr. ${formatted}`;
          }
          return formatted;
        }
      }
    }
  }

  // Pattern 2: Fallback scanning for proper names without prepositions (e.g. "Torta tres leches Cliente 1 12.975 bolívares")
  const tokens = transcript.split(/\s+/);
  const candidateWords: string[] = [];
  for (const token of tokens) {
    const clean = token.replace(/[.,:;!?()]/g, '').trim();
    if (!clean || clean.length < 2) continue;
    if (/^\d+/.test(clean)) {
      if (candidateWords.length > 0) break;
      continue;
    }
    const norm = normalizeText(clean);
    if (!IGNORED_NAME_WORDS.has(norm) && !SPANISH_CARDINALS[norm]) {
      candidateWords.push(clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase());
      if (candidateWords.length >= 2) {
        break;
      }
    } else {
      if (candidateWords.length > 0) {
        break;
      }
    }
  }

  if (candidateWords.length > 0) {
    return candidateWords.join(' ');
  }

  return '';
}

/**
 * Intelligent Product Description & Custom Notes Extractor
 */
export function extractProductDescription(
  transcript: string,
  matchedItem?: ProductCatalogItem
): string {
  const details: string[] = [];

  // Decoration matches
  const decorMatch = transcript.match(/\b(decorad[ao]\s+(?:con|de)?\s+[^,.]+)/i);
  if (decorMatch && decorMatch[1]) {
    details.push(decorMatch[1].trim());
  }

  // Filling / topping matches
  const fillingMatch = transcript.match(/\b(rellen[ao]\s+(?:con|de)?\s+[^,.]+)/i);
  if (fillingMatch && fillingMatch[1]) {
    details.push(fillingMatch[1].trim());
  }

  const cubiertaMatch = transcript.match(/\b(con cubierta\s+(?:de)?\s+[^,.]+)/i);
  if (cubiertaMatch && cubiertaMatch[1]) {
    details.push(cubiertaMatch[1].trim());
  }

  const toppingMatch = transcript.match(/\b(con\s+(?:lluvia de chocolate|gotas de chocolate|merengue|fresas|cerezas|frutas|arequipe|nutella|duraznos|melocoton))\b/i);
  if (toppingMatch && toppingMatch[1]) {
    details.push(toppingMatch[1].trim());
  }

  // Occasion / Event
  const occasionMatch = transcript.match(/\b(para\s+(?:cumplea[nñ]os|aniversario|bautizo|fiesta|reuni[oó]n|evento|15 a[nñ]os))\b/i);
  if (occasionMatch && occasionMatch[1]) {
    details.push(occasionMatch[1].trim());
  }

  // Dietary
  if (/\b(sin azucar|sin gluten|dietetica)\b/i.test(transcript)) {
    details.push('Especial sin azúcar');
  }

  if (details.length > 0) {
    // Deduplicate substrings (e.g. "para cumpleaños" inside "decorada con merengue para cumpleaños")
    const uniqueDetails: string[] = [];
    for (const d of details) {
      if (!uniqueDetails.some((u) => u.toLowerCase().includes(d.toLowerCase()))) {
        uniqueDetails.push(d);
      }
    }
    return uniqueDetails
      .map((d) => d.charAt(0).toUpperCase() + d.slice(1))
      .join(' • ');
  }

  // Leave description empty unless the user explicitly dictated custom details
  void matchedItem;
  return '';
}

/**
 * Intelligent Catalog Matcher:
 * Resolves spoken cake descriptions against Canelia's actual product catalog.
 * Prioritizes the EARLIEST flavor mentioned in the sentence so toppings don't override the base cake.
 */
export function findCatalogItem(
  text: string,
  catalog: ProductCatalogItem[] = []
): ProductCatalogItem | undefined {
  if (!catalog || catalog.length === 0) return undefined;

  const norm = normalizeText(text);

  // 1. Direct contains match
  for (const item of catalog) {
    const normName = normalizeText(item.nombre);
    if (norm.includes(normName)) {
      return item;
    }
  }

  // 2. Flavor recognition: find the earliest mentioned flavor in the sentence
  const flavors: Record<string, string[]> = {
    manzana: ['manzana', 'pie de manzana', 'tarta de manzana', 'pay de manzana', 'apple'],
    vainilla: ['vainilla', 'vanilla'],
    pina: ['pina', 'piña', 'ananas'],
    marmoleada: ['marmoleada', 'marmoleado', 'marmol'],
    'tres leches': ['tres leches', '3 leches'],
    'red velvet': ['red velvet', 'terciopelo'],
    zanahoria: ['zanahoria', 'carrot'],
    quesillo: ['quesillo', 'flan'],
    chocolate: ['chocolate', 'chocolat', 'cacao'],
    limon: ['limon', 'limón', 'pie de limon'],
    coco: ['coco', 'coconut'],
    fresa: ['fresa', 'fresas'],
    galletas: ['galleta', 'galletas', 'craqueladas'],
    roles: ['roles', 'rol de canela', 'roles de canela'],
    borek: ['borek', 'empanada turca'],
  };

  let detectedFlavor: string | undefined = undefined;
  let earliestFlavorIdx = 999999;

  for (const [flavorKey, synonyms] of Object.entries(flavors)) {
    for (const s of synonyms) {
      const idx = norm.indexOf(s);
      if (idx !== -1 && idx < earliestFlavorIdx) {
        earliestFlavorIdx = idx;
        detectedFlavor = flavorKey;
      }
    }
  }

  // 3. Size recognition
  const isGrande = /\b(grande|familiar|entera|completa)\b/.test(norm);
  const isPequena = /\b(pequena|pequeña|mini|chica|personal)\b/.test(norm);
  const isPorcion = /\b(porcion|porción|rebanada|pedazo|slice)\b/.test(norm);
  const detectedSize: 'grande' | 'pequena' | 'porcion' | undefined = isGrande
    ? 'grande'
    : isPequena
    ? 'pequena'
    : isPorcion
    ? 'porcion'
    : undefined;

  // 4. Score each catalog item to find the optimal match
  let bestItem: ProductCatalogItem | undefined = undefined;
  let bestScore = -100;
  const genericCatalogWords = new Set(['torta', 'tarta', 'grande', 'pequena', 'porcion']);

  for (const item of catalog) {
    const normName = normalizeText(item.nombre);
    const itemWords = normName.split(/\s+/).filter((w) => w.length > 2 && !genericCatalogWords.has(w));

    let score = 0;

    // Flavor matching
    if (detectedFlavor) {
      const flavorSynonyms = flavors[detectedFlavor] || [detectedFlavor];
      const itemHasFlavor = flavorSynonyms.some((s) => normName.includes(s));
      if (itemHasFlavor) {
        score += 40;
      } else {
        score -= 30;
      }
    }

    // Pie / Tarta / Pay equivalence
    if (/\b(pie|pay|tarta)\b/.test(norm) && /\b(tarta|pie|pay)\b/.test(normName)) {
      score += 10;
    }

    // Size matching
    if (detectedSize) {
      if (item.tipo === detectedSize || normName.includes(detectedSize)) {
        score += 30;
      } else if (item.tipo && item.tipo !== detectedSize) {
        score -= 25;
      }
    } else {
      if (item.tipo === 'grande') {
        score += 5;
      }
    }

    // Distinctive word presence bonus
    for (const w of itemWords) {
      if (norm.includes(w)) {
        score += 15;
      }
    }

    if (score > bestScore && score >= 15) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestItem;
}

/**
 * Extracts monetary amounts with dual-currency detection:
 * - If user states BOTH USD and Bolívares (e.g. "25 dólares y 21.625 bolívares"):
 *   Calculates the exact exchange rate of the sale: tasaCambio = detectedBs / detectedUSD!
 * - If user states only Bolívares:
 *   Converts to USD using defaultTasa.
 * - If user states only USD:
 *   Converts to Bolívares using defaultTasa.
 */
export function extractMonetaryAmounts(
  transcript: string,
  defaultTasa: number = 865
): { detectedBs?: number; detectedUSD?: number; tasaCambio: number; tasaCalculada: boolean } {
  const norm = normalizeText(transcript);

  let detectedUSD: number | undefined = undefined;
  let detectedBs: number | undefined = undefined;

  // 1. EXTRACT EXPLICIT USD AMOUNT
  // e.g. "25 dólares", "25 dolares", "25$", "$25", "25 usd", "en 25 dólares"
  const usdMatch = norm.match(/(?:fueron|fue|precio|costo|total|a|por|\$)\s*(\d+(?:[.,]\d+)?)\s*(?:dolares|dolar|usd|\$)\b/)
    || norm.match(/(\d+(?:[.,]\d+)?)\s*(?:dolares|dolar|usd|\$)\b/)
    || transcript.match(/\$\s*(\d+(?:[.,]\d+)?)/);

  if (usdMatch && usdMatch[1]) {
    const val = parseFloat(usdMatch[1].replace(',', '.'));
    if (!isNaN(val) && val > 0 && val < 500) {
      detectedUSD = val;
    }
  }

  // Verbal numbers for USD (e.g. "veinticinco dolares", "veinte dolares", "quince dolares")
  if (!detectedUSD) {
    const spokenUsdMatch = norm.match(/([a-z]+(?:\s+[a-z]+)?)\s*(?:dolares|dolar|usd)\b/);
    if (spokenUsdMatch && spokenUsdMatch[1]) {
      const parsedWord = parseSpokenSpanishNumber(spokenUsdMatch[1]);
      if (parsedWord && parsedWord > 0 && parsedWord < 500) {
        detectedUSD = parsedWord;
      }
    }
  }

  // 2. EXTRACT BOLÍVARES AMOUNT
  // A. Spoken verbal thousands with "mil": "veintiun mil seiscientos veinticinco", "25 mil", "diez mil trescientos ochenta"
  if (norm.includes('mil')) {
    const milRegex = /((?:[a-z0-9]+\s+)*mil(?:\s+[a-z0-9]+)*)(?:\s+(?:bolivares|bs|soberanos))?/i;
    const match = milRegex.exec(norm);
    if (match && match[1]) {
      const parsedSpoken = parseSpokenSpanishNumber(match[1]);
      if (parsedSpoken && parsedSpoken > 0) {
        detectedBs = parsedSpoken;
      }
    }
  }

  // B. Thousands formatted digits: "21.625", "21,625", "10.380", "12.975", "15.570", "25.000"
  if (!detectedBs) {
    const thousandMatch = transcript.match(/\b(\d{1,3})[.,](\d{3})\b/);
    if (thousandMatch) {
      const val = parseInt(`${thousandMatch[1]}${thousandMatch[2]}`, 10);
      if (val > 0) {
        detectedBs = val;
      }
    }
  }

  // C. Unformatted numbers >= 100: "21625", "10380", "12975", "15570", "25000", "9000", "12000"
  if (!detectedBs) {
    // Look for numbers >= 100 explicitly near Bs or general numbers
    const bsExplicit = norm.match(/(\d{3,6})\s*(?:bs|bolivares|soberanos|digitales)\b/);
    if (bsExplicit && bsExplicit[1]) {
      detectedBs = parseInt(bsExplicit[1], 10);
    } else {
      // Find any number >= 100 that is NOT the detectedUSD value
      const allNumbers = norm.match(/\b\d{3,6}\b/g);
      if (allNumbers) {
        for (const numStr of allNumbers) {
          const val = parseInt(numStr, 10);
          if (val >= 100 && val !== detectedUSD) {
            detectedBs = val;
            break;
          }
        }
      }
    }
  }

  // 3. Fallback: If neither was detected but a single number under 100 exists without currency:
  if (!detectedUSD && !detectedBs) {
    const numMatch = norm.match(/\b(\d+(?:[.,]\d+)?)\b/);
    if (numMatch) {
      const val = parseFloat(numMatch[1].replace(',', '.'));
      if (!isNaN(val) && val > 0) {
        if (val <= 60) {
          detectedUSD = val;
        } else {
          detectedBs = val;
        }
      }
    }
  }

  // 4. RATE AND VALUE HARMONIZATION
  let tasaCambio = defaultTasa;
  let tasaCalculada = false;

  if (detectedUSD !== undefined && detectedBs !== undefined && detectedUSD > 0) {
    // Both were provided by the user! Check if ratio falls in realistic Venezuelan exchange rate bounds (50 to 50,000 Bs/$)
    const ratio = detectedBs / detectedUSD;
    if (ratio >= 50 && ratio <= 50000) {
      tasaCambio = Number(ratio.toFixed(2));
      tasaCalculada = true;
    } else {
      tasaCambio = defaultTasa;
      tasaCalculada = false;
    }
  } else if (detectedBs !== undefined && detectedUSD === undefined) {
    // Only Bolívares provided: calculate USD with default rate
    tasaCambio = defaultTasa;
    detectedUSD = Number((detectedBs / defaultTasa).toFixed(2));
    tasaCalculada = false;
  } else if (detectedUSD !== undefined && detectedBs === undefined) {
    // Only USD provided: calculate Bolívares with default rate
    tasaCambio = defaultTasa;
    detectedBs = Math.round(detectedUSD * defaultTasa);
    tasaCalculada = false;
  }

  return { detectedBs, detectedUSD, tasaCambio, tasaCalculada };
}

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Dynamically matches active AddOns mentioned in a voice/text order against the active add-ons list.
 * Never hardcodes add-on names.
 */
export function matchActiveAddOnsInText(
  text: string,
  addOns: AddOn[] = [],
  recipes: Recipe[] = [],
  catalog: ProductCatalogItem[] = [],
  tasaCambio: number = 865
): SaleItemAddOn[] {
  if (!text || !addOns || addOns.length === 0) return [];
  const activeAddOns = addOns.filter((a) => a.activo && a.nombre && a.nombre.trim().length > 0);
  if (activeAddOns.length === 0) return [];

  const normText = normalizeText(text);
  if (!normText) return [];
  const textTokens = normText.split(/\s+/).filter(Boolean);
  const stopTokens = new Set(['de', 'con', 'y', 'en', 'la', 'el', 'los', 'las', 'un', 'una']);

  const matched: SaleItemAddOn[] = [];
  const seenIds = new Set<string>();

  for (const addon of activeAddOns) {
    const normAddon = normalizeText(addon.nombre);
    if (!normAddon) continue;

    // 1. Exact phrase match with word boundaries
    const phraseRegex = new RegExp(`(?:^|\\s)${escapeRegexLiteral(normAddon)}(?:$|\\s)`);
    let isMatch = phraseRegex.test(normText);

    // 2. Fallback: all significant words of the add-on appear in the text (handles plural/slight spacing differences)
    if (!isMatch) {
      const addonWords = normAddon
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopTokens.has(w));
      if (addonWords.length > 0) {
        isMatch = addonWords.every((aw) =>
          textTokens.some((tw) => tw === aw || tw === `${aw}s` || aw === `${tw}s`)
        );
      }
    }

    if (isMatch && !seenIds.has(addon.id)) {
      seenIds.add(addon.id);
      const hasSources = recipes.length > 0 || catalog.length > 0;
      const derived = hasSources
        ? calculateAddOnDerivedCost(addon, recipes, catalog, tasaCambio)
        : null;
      const costoBs = derived && derived.isValid && derived.costoPorcionBs > 0
        ? derived.costoPorcionBs
        : addon.costoPorcionBs || 0;

      matched.push({
        id: addon.id,
        nombre: addon.nombre,
        costoBs,
        precioBs: addon.precioVentaBs || 0,
      });
    }
  }

  return matched;
}

/**
 * Strips matched active add-on phrases (and linking prepositions like "con" / "y")
 * from a copy of the transcript so add-on names are never mistaken for customer names
 * or base cake flavors.
 */
export function stripAddOnPhrasesForParsing(
  transcript: string,
  matchedAddOns: Array<{ nombre: string }>
): string {
  if (!transcript || !matchedAddOns || matchedAddOns.length === 0) return transcript;
  let cleaned = transcript;

  // Strip longest add-on names first
  const sorted = [...matchedAddOns].sort((a, b) => b.nombre.length - a.nombre.length);
  for (const addon of sorted) {
    const words = normalizeText(addon.nombre)
      .split(/\s+/)
      .filter(Boolean)
      .map((w) =>
        w
          .replace(/a/g, '[aá]')
          .replace(/e/g, '[eé]')
          .replace(/i/g, '[ií]')
          .replace(/o/g, '[oó]')
          .replace(/u/g, '[uúü]')
          .replace(/n/g, '[nñ]')
      );
    if (words.length === 0) continue;
    const phrasePattern = words.join('\\s+');
    const regex = new RegExp(`(?:\\b(?:con|y|e|mas|más|extra|adicional(?:es)?)\\s+)?\\b${phrasePattern}s?\\b`, 'gi');
    cleaned = cleaned.replace(regex, ' ');
  }

  return cleaned.replace(/\s+/g, ' ').trim();
}

/**
 * Parses spoken speech text or Telegram message into a structured sale draft
 */
export function parseVoiceOrder(
  transcript: string,
  catalog: ProductCatalogItem[] = [],
  defaultTasa: number = 865,
  addOns: AddOn[] = [],
  recipes: Recipe[] = []
): ParsedVoiceSale {
  const norm = normalizeText(transcript);

  // 1. Detect Delivery
  const hasDelivery = /\b(delivery|domicilio|entrega a domicilio|con envio|con delivery)\b/.test(norm);

  // 2. Detect Payment Method
  let metodoPago: 'pagomovil' | 'efectivo_usd' | 'mixto' | undefined = undefined;
  if (/\b(pago movil|pagomovil|transferencia|transferido|banco)\b/.test(norm)) {
    metodoPago = 'pagomovil';
  } else if (/\b(efectivo|billete|dolares en efectivo|cash)\b/.test(norm)) {
    metodoPago = 'efectivo_usd';
  } else if (/\b(mixto|combinado|parte y parte)\b/.test(norm)) {
    metodoPago = 'mixto';
  }

  // 3. Extract Monetary Amounts (USD, Bs, and auto-calculated exchange rate if both given)
  const { detectedBs, detectedUSD, tasaCambio, tasaCalculada } = extractMonetaryAmounts(transcript, defaultTasa);

  // 4. Dynamically match active add-ons from catalog
  const matchedAddOns = matchActiveAddOnsInText(transcript, addOns, recipes, catalog, tasaCambio);
  const textWithoutAddOns = stripAddOnPhrasesForParsing(transcript, matchedAddOns);
  const normWithoutAddOns = normalizeText(textWithoutAddOns);

  // 5. Extract Customer Name with enhanced multi-pattern scanner (using text stripped of add-ons)
  const detectedCliente = extractCustomerName(textWithoutAddOns);

  // 6. Extract Quantity
  let detectedQty = 1;
  const qtyMatch = normWithoutAddOns.match(/\b(un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|\d+)\s*(?:tortas?|pasteles?|unidades?|piezas?|de)\b/);
  if (qtyMatch && qtyMatch[1]) {
    const wordVal = SPANISH_NUMBER_WORDS[qtyMatch[1]];
    if (wordVal) {
      detectedQty = wordVal;
    } else {
      const parsedNum = parseInt(qtyMatch[1], 10);
      if (!isNaN(parsedNum) && parsedNum > 0) {
        detectedQty = parsedNum;
      }
    }
  }

  // 7. Match Products in Catalog (prioritizing base cake without add-on interference)
  const matchedCatalogItem = findCatalogItem(textWithoutAddOns, catalog) || findCatalogItem(transcript, catalog);
  const detectedItems: ParsedVoiceSale['items'] = [];
  const addOnsPerUnitBs = matchedAddOns.reduce((sum, a) => sum + (a.precioBs || 0), 0);

  let finalTotalUSD = detectedUSD;
  let finalTotalBs = detectedBs;

  if (matchedCatalogItem) {
    let unitUSD: number;
    let unitBs: number;

    if (detectedUSD !== undefined || detectedBs !== undefined) {
      // Explicit total was dictated -> keep total intact and subtract add-ons per unit to get base price
      const totalOrderBs = detectedBs !== undefined ? detectedBs : Math.round((detectedUSD || 0) * tasaCambio);
      unitBs = detectedQty > 0 ? Math.max(0, Math.round(totalOrderBs / detectedQty) - addOnsPerUnitBs) : 0;
      unitUSD = tasaCambio > 0
        ? Number((unitBs / tasaCambio).toFixed(2))
        : (detectedQty > 0 ? Number(((detectedUSD || 0) / detectedQty).toFixed(2)) : 0);
    } else {
      // No price dictated -> use catalog product price + active add-on prices from catalog
      unitUSD = matchedCatalogItem.precioSugeridoUSD || 14;
      unitBs = Math.round(unitUSD * tasaCambio);
      finalTotalBs = (unitBs + addOnsPerUnitBs) * detectedQty;
      finalTotalUSD = tasaCambio > 0
        ? Number((finalTotalBs / tasaCambio).toFixed(2))
        : Number(((unitUSD + (addOnsPerUnitBs / Math.max(1, tasaCambio))) * detectedQty).toFixed(2));
    }

    detectedItems.push({
      catalogId: matchedCatalogItem.id,
      nombre: matchedCatalogItem.nombre,
      tipo: matchedCatalogItem.tipo || 'grande',
      cantidad: detectedQty,
      precioUnitarioUSD: unitUSD,
      precioUnitarioBs: unitBs,
      addOns: matchedAddOns.length > 0 ? matchedAddOns : undefined,
    });
  } else {
    // Fallback if not found in catalog
    const isGrande = /\b(grande|familiar|entera)\b/.test(normWithoutAddOns);
    const isPequena = /\b(pequena|pequeña|mini)\b/.test(normWithoutAddOns);
    const flavorKeywords = ['manzana', 'pina', 'piña', 'vainilla', 'chocolate', 'marmoleada', 'tres leches', 'red velvet', 'zanahoria', 'limon', 'coco', 'fresa', 'galletas', 'roles', 'borek'];
    const flavor = flavorKeywords.find((f) => normWithoutAddOns.includes(f)) || 'ESPECIAL';
    const cleanFlavor = flavor.toUpperCase();
    const typeLabel = isGrande ? 'Torta Grande' : isPequena ? 'Torta Pequeña' : 'Torta';

    let fallbackUSD: number;
    let fallbackBs: number;
    if (detectedUSD !== undefined || detectedBs !== undefined) {
      const totalOrderBs = detectedBs !== undefined ? detectedBs : Math.round((detectedUSD || 0) * tasaCambio);
      fallbackBs = detectedQty > 0 ? Math.max(0, Math.round(totalOrderBs / detectedQty) - addOnsPerUnitBs) : 0;
      fallbackUSD = tasaCambio > 0 ? Number((fallbackBs / tasaCambio).toFixed(2)) : (detectedUSD || 14);
    } else {
      fallbackUSD = 14;
      fallbackBs = Math.round(fallbackUSD * tasaCambio);
      finalTotalBs = (fallbackBs + addOnsPerUnitBs) * detectedQty;
      finalTotalUSD = tasaCambio > 0 ? Number((finalTotalBs / tasaCambio).toFixed(2)) : fallbackUSD * detectedQty;
    }

    detectedItems.push({
      nombre: `${cleanFlavor} (${typeLabel})`,
      tipo: isGrande ? 'grande' : isPequena ? 'pequena' : 'otro',
      cantidad: detectedQty,
      precioUnitarioUSD: fallbackUSD,
      precioUnitarioBs: fallbackBs,
      addOns: matchedAddOns.length > 0 ? matchedAddOns : undefined,
    });
  }

  // Build flat lineas array with explicit `adicional` flag
  const lineas: ParsedVoiceLine[] = [
    ...detectedItems.map((it) => ({
      catalogId: it.catalogId,
      nombre: it.nombre,
      cantidad: it.cantidad,
      precioUnitarioUSD: it.precioUnitarioUSD,
      precioUnitarioBs: it.precioUnitarioBs,
      adicional: false,
    })),
    ...matchedAddOns.map((a) => ({
      addOnId: a.id,
      nombre: a.nombre,
      cantidad: detectedQty,
      precioUnitarioUSD: tasaCambio > 0 ? Number((a.precioBs / tasaCambio).toFixed(2)) : 0,
      precioUnitarioBs: a.precioBs,
      adicional: true,
    })),
  ];

  // 8. Extract Intelligent Product Description / Details
  const detectedDescripcion = extractProductDescription(textWithoutAddOns, matchedCatalogItem);

  return {
    cliente: detectedCliente,
    items: detectedItems,
    lineas,
    totalUSD: finalTotalUSD,
    totalBs: finalTotalBs,
    tasaCambio,
    tasaCalculada,
    delivery: hasDelivery,
    deliveryCosto: 0,
    metodoPago,
    descripcion: detectedDescripcion,
    rawTranscript: transcript,
  };
}

/**
 * Converts a parsed voice order into a draft Sale ready to preload into SaleModal or save
 */
export function voiceOrderToDraftSale(
  parsed: ParsedVoiceSale,
  catalog: ProductCatalogItem[] = [],
  defaultTasa: number = 865,
  globalConfig: CostDistributionConfig = DEFAULT_COST_CONFIG,
  fallbackCliente?: string
): Sale {
  const today = getCaracasTodayDate();
  const totalQty = parsed.items.reduce((acc, it) => acc + (it.cantidad || 1), 0);

  // Use the calculated exchange rate if both amounts were dictated, or fallback to defaultTasa
  const activeTasa = parsed.tasaCambio && parsed.tasaCambio > 0 ? parsed.tasaCambio : defaultTasa;

  // If customer name was not found in voice, use fallbackCliente if provided
  const clientName = (parsed.cliente && parsed.cliente.trim()) || (fallbackCliente && fallbackCliente.trim()) || 'Cliente Mostrador';

  const itemsDetail: SaleItemDetail[] = parsed.items.map((it, idx) => {
    const catItem = it.catalogId
      ? catalog.find((c) => c.id === it.catalogId)
      : findCatalogItem(it.nombre, catalog);

    const itemAddOns = it.addOns && it.addOns.length > 0
      ? it.addOns.map((a) => ({
          id: a.id,
          nombre: a.nombre,
          costoBs: a.costoBs,
          precioBs: a.precioBs,
        }))
      : undefined;
    const addOnsPerUnitBs = (itemAddOns || []).reduce((sum, a) => sum + (a.precioBs || 0), 0);
    const subBs = ((it.precioUnitarioBs || 0) + addOnsPerUnitBs) * (it.cantidad || 1);
    const catConfig = catItem?.personalizarCostos && catItem?.costos ? catItem.costos : globalConfig;

    return {
      id: `voice-item-${Date.now()}-${idx}`,
      catalogId: catItem?.id || it.catalogId,
      nombre: catItem?.nombre || it.nombre,
      tipo: catItem?.tipo || it.tipo || 'grande',
      cantidad: it.cantidad,
      precioUnitarioUSD: it.precioUnitarioUSD,
      precioUnitarioBs: it.precioUnitarioBs,
      subtotalBs: subBs,
      ...(itemAddOns ? { addOns: itemAddOns } : {}),
      personalizarCostos: catItem?.personalizarCostos,
      costos: catItem?.costos,
      reabastecimientoBs: subBs * catConfig.reabastecimiento,
      pagoMamaBs: subBs * catConfig.pagoMama,
      luzGasBs: subBs * catConfig.luzGas,
      gananciaLimpiaBs: subBs * catConfig.gananciaLimpia,
    };
  });

  const computedItemsBs = itemsDetail.reduce((acc, it) => acc + (it.subtotalBs || 0), 0);
  const subtotalBs = parsed.totalBs !== undefined
    ? parsed.totalBs
    : computedItemsBs;

  const subtotalUSD = parsed.totalUSD !== undefined
    ? parsed.totalUSD
    : (activeTasa > 0 ? Number((subtotalBs / activeTasa).toFixed(2)) : parsed.items.reduce((acc, it) => acc + (it.precioUnitarioUSD * it.cantidad), 0));

  const formatItemSummary = (it: SaleItemDetail) => {
    const base = it.cantidad > 1 ? `${it.cantidad}x ${it.nombre}` : it.nombre;
    if (it.addOns && it.addOns.length > 0) {
      return `${base} (+ ${it.addOns.map((a) => a.nombre).join(' + ')})`;
    }
    return base;
  };

  const primaryName = itemsDetail.length === 1
    ? formatItemSummary(itemsDetail[0])
    : itemsDetail.map(formatItemSummary).join(' + ');

  const draft: Sale = {
    id: `voice-draft-${Date.now()}`,
    fecha: today,
    nombreProducto: primaryName,
    cantidad: totalQty,
    cliente: clientName,
    descripcion: parsed.descripcion || '',
    delivery: parsed.delivery,
    deliveryCosto: parsed.deliveryCosto || 0,
    precioUnitario: Math.round(subtotalBs / Math.max(1, totalQty)),
    totalVenta: subtotalBs,
    tasaCambio: activeTasa,
    totalVentaUSD: subtotalUSD,
    items: itemsDetail,
    reabastecimientoPorcentaje: globalConfig.reabastecimiento,
    reabastecimientoBs: subtotalBs * globalConfig.reabastecimiento,
    pagoMamaPorcentaje: globalConfig.pagoMama,
    pagoMamaBs: subtotalBs * globalConfig.pagoMama,
    luzGasPorcentaje: globalConfig.luzGas,
    luzGasBs: subtotalBs * globalConfig.luzGas,
    gananciaLimpiaPorcentaje: globalConfig.gananciaLimpia,
    gananciaLimpiaBs: subtotalBs * globalConfig.gananciaLimpia,
    metodoPago: parsed.metodoPago || 'pagomovil',
    createdAt: Date.now(),
  };

  // Reconcile with catalog to ensure custom percentages are accurately set
  return reconcileSaleWithCatalog(draft, catalog, globalConfig);
}
