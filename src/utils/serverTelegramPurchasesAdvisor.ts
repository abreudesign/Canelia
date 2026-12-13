import { GoogleGenAI, Type } from '@google/genai';
import { ExpenseItem, Recipe } from '../types.js';
import {
  compararPorProducto,
  NormalizedUnit,
  normalizarProducto,
  precioUnitario,
  ProductSupplierComparison,
  tendenciaPrecioDetalle,
} from './purchaseAnalytics.js';
import {
  findCheapestExpenseForIngredient,
  normalizeText,
  recalculateAllRecipes,
} from './recipeCostEngine.js';
import { escapeTelegramHtml } from './serverTelegramExpenses.js';
import type { AdvisorIntentResult } from './serverTelegramAdvisorIntents.js';

export interface PriceComparisonAdvisorResult {
  encontrado: boolean;
  productoConsultado: string;
  unidad?: NormalizedUnit;
  proveedores: Array<{
    proveedor: string;
    precioUnitBs: number;
    precioUnitUSD: number;
    ultimaFecha: string;
    nCompras: number;
    diferenciaVsMejorBs: number;
    diferenciaVsMejorUSD: number;
    diferenciaVsMejorPct: number;
  }>;
  mejorProveedor?: string;
  mejorPrecioBs?: number;
  mejorPrecioUSD?: number;
  ahorroVsMasCaroBs?: number;
  ahorroVsMasCaroUSD?: number;
  ahorroVsMasCaroPct?: number;
  tendencia90Dias?: {
    cambioPorcentaje: number;
    primeraFecha: string;
    ultimaFecha: string;
  };
  referenciaSinProveedor?: {
    nombre: string;
    precioUnitUSD: number;
    precioUnitBs: number;
    unidad: string;
    fecha: string;
  };
  tasaDolarBCV: number;
}

export interface SupermarketOfferEvaluation {
  ok: boolean;
  preguntaAclaracion?: string;
  veredicto: 'COMPRAR' | 'EMPATE' | 'NO_CONVIENE' | 'SIN_REFERENCIA';
  producto: string;
  comercioOferta?: string;
  presentacionLabel: string;
  supuestoUnidad?: string;
  unidadNormalizada: NormalizedUnit;
  ofertaTotalUSD: number;
  ofertaTotalBs: number;
  ofertaUnitUSD: number;
  ofertaUnitBs: number;
  mejorHistorico?: {
    productoNombre: string;
    proveedor: string;
    fecha: string;
    precioUnitUSD: number;
    precioUnitBs: number;
  };
  ultimoHistorico?: {
    proveedor: string;
    fecha: string;
    precioUnitUSD: number;
    precioUnitBs: number;
  };
  diferenciaVsMejorUSD?: number;
  diferenciaVsMejorBs?: number;
  diferenciaVsMejorPct?: number;
  recetasAfectadas: string[];
  tasaDolarBCV: number;
}

function getAI(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function formatVe(n: number, decimals: number = 2): string {
  return Number(n || 0).toLocaleString('es-VE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function cleanProductSearchHint(rawQuery: string, explicitProduct?: string): string {
  if (explicitProduct && explicitProduct.trim().length >= 2) {
    return explicitProduct.trim();
  }
  const stop = new Set([
    'donde', 'me', 'conviene', 'comprar', 'compro', 'la', 'el', 'los', 'las', 'un', 'una',
    'compara', 'comparar', 'comparame', 'comparacion', 'comparativa', 'precios', 'precio',
    'entre', 'contra', 'vs', 'versus', 'mas', 'barato', 'barata', 'caro', 'cara', 'mejor',
    'estoy', 'en', 'super', 'supermercado', 'esta', 'a', 'si', 'vale', 'pena', 'de', 'del',
    'para', 'cual', 'proveedor', 'proveedores', 'saturno', 'maraplus', 'familia', 'makro',
    'farmatodo', 'canta', 'claro', 'candido', 'mundo', 'dulce',
  ]);
  const tokens = normalizeText(rawQuery)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !stop.has(t) && !/^\d+(?:[.,]\d+)?$/.test(t));
  return tokens.join(' ').trim();
}

function findMatchingProductComparisons(
  productHint: string,
  comparisonMap: Map<string, ProductSupplierComparison[]>
): { key: string; rows: ProductSupplierComparison[] } | null {
  const normTarget = normalizarProducto(productHint);
  if (!normTarget) return null;
  const targetTokens = normTarget.split(/\s+/).filter((t) => t.length >= 2);
  if (targetTokens.length === 0) return null;

  let best: { key: string; rows: ProductSupplierComparison[]; score: number } | null = null;

  for (const [key, rows] of comparisonMap.entries()) {
    const keyTokens = key.split(/\s+/).filter(Boolean);
    let score = 0;

    if (key === normTarget) {
      score = 100 + rows.length;
    } else if (key.includes(normTarget) || normTarget.includes(key)) {
      score = 40 + rows.length;
    } else {
      let hits = 0;
      for (const tt of targetTokens) {
        if (keyTokens.some((kt) => kt === tt || (tt.length >= 4 && kt.startsWith(tt)) || (kt.length >= 4 && tt.startsWith(kt)))) {
          hits++;
        }
      }
      if (hits > 0) {
        score = hits * 10 + (hits === targetTokens.length ? 10 : 0) + rows.length;
      }
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { key, rows, score };
    }
  }

  return best ? { key: best.key, rows: best.rows } : null;
}

/**
 * TAREA B4 — Handler 1: `comparar_precios` usando src/utils/purchaseAnalytics.ts.
 */
export function analyzeSupplierPriceComparison(params: {
  question: string;
  intent: AdvisorIntentResult;
  expenses: ExpenseItem[];
  usdRate: number;
}): PriceComparisonAdvisorResult {
  const { question, intent, expenses, usdRate } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const productoConsultado = cleanProductSearchHint(question, intent.producto) || 'insumo';

  const comparisonMap = compararPorProducto(expenses);
  const matched = findMatchingProductComparisons(productoConsultado, comparisonMap);

  if (matched && matched.rows.length > 0) {
    const sorted = matched.rows; // already sorted cheapest -> most expensive in purchaseAnalytics.ts
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    const unitLabel = best.unidad;

    const proveedores = sorted.map((row) => {
      const rowUSD = row.precioUnitUSD > 0 ? row.precioUnitUSD : row.precioUnit / safeUsd;
      const bestUSD = best.precioUnitUSD > 0 ? best.precioUnitUSD : best.precioUnit / safeUsd;
      const diffBs = Math.max(0, row.precioUnit - best.precioUnit);
      const diffUSD = Math.max(0, rowUSD - bestUSD);
      const diffPct = best.precioUnit > 0 ? (diffBs / best.precioUnit) * 100 : 0;

      return {
        proveedor: row.proveedor,
        precioUnitBs: Number(row.precioUnit.toFixed(2)),
        precioUnitUSD: Number(rowUSD.toFixed(2)),
        ultimaFecha: row.ultimaFecha,
        nCompras: row.nCompras,
        diferenciaVsMejorBs: Number(diffBs.toFixed(2)),
        diferenciaVsMejorUSD: Number(diffUSD.toFixed(2)),
        diferenciaVsMejorPct: Number(diffPct.toFixed(1)),
      };
    });

    const bestUSD = proveedores[0].precioUnitUSD;
    const worstUSD = proveedores[proveedores.length - 1].precioUnitUSD;
    const ahorroBs = Math.max(0, worst.precioUnit - best.precioUnit);
    const ahorroUSD = Math.max(0, worstUSD - bestUSD);
    const ahorroPct = worst.precioUnit > 0 ? (ahorroBs / worst.precioUnit) * 100 : 0;

    const trend = tendenciaPrecioDetalle(expenses, matched.key);

    return {
      encontrado: true,
      productoConsultado: best.productoDisplay || productoConsultado,
      unidad: unitLabel,
      proveedores,
      mejorProveedor: best.proveedor,
      mejorPrecioBs: Number(best.precioUnit.toFixed(2)),
      mejorPrecioUSD: Number(bestUSD.toFixed(2)),
      ahorroVsMasCaroBs: sorted.length >= 2 ? Number(ahorroBs.toFixed(2)) : undefined,
      ahorroVsMasCaroUSD: sorted.length >= 2 ? Number(ahorroUSD.toFixed(2)) : undefined,
      ahorroVsMasCaroPct: sorted.length >= 2 ? Number(ahorroPct.toFixed(1)) : undefined,
      tendencia90Dias: trend
        ? {
            cambioPorcentaje: trend.cambioPorcentaje,
            primeraFecha: trend.primeraFecha,
            ultimaFecha: trend.ultimaFecha,
          }
        : undefined,
      tasaDolarBCV: safeUsd,
    };
  }

  // Fallback if expenses for this ingredient lack supplier names
  const cheapest = findCheapestExpenseForIngredient(productoConsultado, expenses);
  if (cheapest) {
    const unitUSD = cheapest.unitReferenceCostUSD;
    return {
      encontrado: true,
      productoConsultado,
      unidad: cheapest.unitReferenceLabel === 'L' ? 'litro' : cheapest.unitReferenceLabel,
      proveedores: [],
      referenciaSinProveedor: {
        nombre: cheapest.descripcionCompra,
        precioUnitUSD: Number(unitUSD.toFixed(2)),
        precioUnitBs: Math.round(unitUSD * safeUsd),
        unidad: cheapest.unitReferenceLabel,
        fecha: cheapest.fechaCompra || '',
      },
      tasaDolarBCV: safeUsd,
    };
  }

  return {
    encontrado: false,
    productoConsultado,
    proveedores: [],
    tasaDolarBCV: safeUsd,
  };
}

export function formatSupplierComparisonHtml(res: PriceComparisonAdvisorResult): string {
  if (!res.encontrado) {
    return (
      `🤔 No tengo compras registradas de <b>${escapeTelegramHtml(res.productoConsultado)}</b> todavía.\n` +
      `En cuanto cargues al menos un gasto de ese insumo con su cantidad, aquí te comparo dónde te sale mejor.`
    );
  }

  if (res.proveedores.length === 0 && res.referenciaSinProveedor) {
    const ref = res.referenciaSinProveedor;
    return (
      `⚖️ <b>${escapeTelegramHtml(res.productoConsultado)}</b>:\n` +
      `• Solo tengo una referencia sin proveedor distinto: <b>$${formatVe(ref.precioUnitUSD)}/${escapeTelegramHtml(ref.unidad)}</b> (<code>${formatVe(ref.precioUnitBs, 0)} Bs</code>${ref.fecha ? `, ${escapeTelegramHtml(ref.fecha)}` : ''}).\n` +
      `<i>Registra compras en distintos comercios para compararlos directo.</i>`
    );
  }

  const unitTag = res.unidad === 'litro' ? 'L' : res.unidad === 'unidad' ? 'u' : 'kg';
  const lines: string[] = [
    `⚖️ <b>${escapeTelegramHtml(res.productoConsultado)}</b> (por ${unitTag}):`,
  ];

  const topShown = res.proveedores.slice(0, 3);
  topShown.forEach((p, idx) => {
    const badge = idx === 0 ? '🏆' : '•';
    const diffNote =
      idx === 0
        ? ' <i>(más barato)</i>'
        : p.diferenciaVsMejorPct >= 0.5
        ? ` <i>(+${p.diferenciaVsMejorPct}% / +$${formatVe(p.diferenciaVsMejorUSD)})</i>`
        : ' <i>(empate)</i>';
    const dateNote = p.ultimaFecha ? ` · ${escapeTelegramHtml(p.ultimaFecha)}` : '';
    lines.push(
      `${badge} <b>${escapeTelegramHtml(p.proveedor)}</b>: <b>$${formatVe(p.precioUnitUSD)}/${unitTag}</b> (<code>${formatVe(p.precioUnitBs, 0)} Bs</code>)${diffNote}${dateNote}`
    );
  });

  if (res.proveedores.length === 1) {
    lines.push('<i>Solo lo has comprado en ese proveedor por ahora.</i>');
  } else if (res.ahorroVsMasCaroPct && res.ahorroVsMasCaroPct >= 1) {
    const extraCount = res.proveedores.length > 3 ? ` (+${res.proveedores.length - 3} más)` : '';
    lines.push(
      `💡 Conviene <b>${escapeTelegramHtml(res.mejorProveedor || '')}</b>: ahorras <b>$${formatVe(res.ahorroVsMasCaroUSD || 0)}/${unitTag}</b> (<b>${res.ahorroVsMasCaroPct}%</b> vs ${escapeTelegramHtml(res.proveedores[res.proveedores.length - 1].proveedor)})${extraCount}.`
    );
  }

  if (res.tendencia90Dias && Math.abs(res.tendencia90Dias.cambioPorcentaje) >= 1 && lines.length < 6) {
    const t = res.tendencia90Dias;
    const arrow = t.cambioPorcentaje > 0 ? '▲' : '▼';
    lines.push(
      `📈 90 días: <b>${arrow} ${Math.abs(t.cambioPorcentaje)}%</b> (${escapeTelegramHtml(t.primeraFecha)} → ${escapeTelegramHtml(t.ultimaFecha)})`
    );
  }

  return lines.slice(0, 6).join('\n').trim();
}

async function extractSupermarketOfferFromPhoto(params: {
  imageBase64: string;
  mimeType: string;
  caption: string;
}): Promise<{
  producto?: string;
  precioOferta?: number;
  monedaOferta?: 'USD' | 'Bs';
  cantidad?: number;
  unidad?: string;
  comercio?: string;
}> {
  if (!process.env.GEMINI_API_KEY) return {};

  const ai = getAI();
  const prompt = `Eres un lector rápido de etiquetas de precio en supermercados venezolanos.
Extrae del producto o hablador en la foto (+ comentario del usuario) el nombre del insumo, el precio de venta, su moneda (USD o Bs) y el peso/cantidad del empaque (kg, g, l, ml, unidad).
Comentario del dueño: "${params.caption || ''}"`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      producto: { type: Type.STRING },
      precioOferta: { type: Type.NUMBER },
      monedaOferta: { type: Type.STRING, description: 'USD o Bs' },
      cantidad: { type: Type.NUMBER },
      unidad: { type: Type.STRING, description: 'kg, g, l, ml, o unidad' },
      comercio: { type: Type.STRING },
    },
  };

  try {
    const res = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: {
          parts: [
            { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema,
        },
      }),
      3200,
      'supermarket-photo-extract'
    );
    const rawText = (res?.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const parsed = JSON.parse(rawText);
    const mon = String(parsed?.monedaOferta || '').toUpperCase();
    return {
      producto: typeof parsed?.producto === 'string' && parsed.producto.trim() ? parsed.producto.trim() : undefined,
      precioOferta: typeof parsed?.precioOferta === 'number' && parsed.precioOferta > 0 ? parsed.precioOferta : undefined,
      monedaOferta: mon === 'BS' ? 'Bs' : mon === 'USD' ? 'USD' : undefined,
      cantidad: typeof parsed?.cantidad === 'number' && parsed.cantidad > 0 ? parsed.cantidad : undefined,
      unidad: typeof parsed?.unidad === 'string' && parsed.unidad.trim() ? parsed.unidad.trim() : undefined,
      comercio: typeof parsed?.comercio === 'string' && parsed.comercio.trim() ? parsed.comercio.trim() : undefined,
    };
  } catch (err: any) {
    console.warn('[SupermarketPhoto] Extraction timed out/failed:', err?.message || err);
    return {};
  }
}

function parseOfferFallbackFromText(question: string): {
  precioOferta?: number;
  monedaOferta?: 'USD' | 'Bs';
  cantidad?: number;
  unidad?: string;
} {
  const clean = question.replace(/(\d),(\d)/g, '$1.$2');
  let precioOferta: number | undefined;
  let monedaOferta: 'USD' | 'Bs' | undefined;

  const bsM = clean.match(/(?:a|en|por|vale|cuesta)?\s*(\d+(?:\.\d+)?)\s*(?:bs|bolivares|bsf)\b/i);
  const usdM =
    clean.match(/\$\s*(\d+(?:\.\d+)?)/) ||
    clean.match(/(\d+(?:\.\d+)?)\s*(?:\$|(?:usd|dolares?|dolar)\b)/i);
  const barePriceM = clean.match(/\b(?:esta\s+a|a)\s+(\d+(?:\.\d+)?)\b/i);

  if (bsM?.[1]) {
    precioOferta = parseFloat(bsM[1]);
    monedaOferta = 'Bs';
  } else if (usdM?.[1]) {
    precioOferta = parseFloat(usdM[1]);
    monedaOferta = 'USD';
  } else if (barePriceM?.[1]) {
    const val = parseFloat(barePriceM[1]);
    precioOferta = val;
    monedaOferta = val >= 40 ? 'Bs' : 'USD';
  }

  let cantidad: number | undefined;
  let unidad: string | undefined;
  const qtyM = clean.match(/(\d+(?:\.\d+)?)\s*(kg|kilos?|g|gr|gramos?|l|lt|litros?|ml|mililitros?|huevos?|unidades?|u)\b/i);
  if (qtyM?.[1]) {
    cantidad = parseFloat(qtyM[1]);
    unidad = qtyM[2].toLowerCase();
  } else if (/\bmedio\s+kilo\b/i.test(clean)) {
    cantidad = 0.5;
    unidad = 'kg';
  } else if (/\b(?:carton|bandeja)\s*(?:de\s*)?30\b|\bcarton\s+de\s+huevos\b/i.test(clean)) {
    cantidad = 30;
    unidad = 'unidad';
  }

  return { precioOferta, monedaOferta, cantidad, unidad };
}

function normalizeOfferToStandardUnit(params: {
  cantidad?: number;
  unidad?: string;
  defaultDominantUnit?: NormalizedUnit;
  productName: string;
}): {
  unit: NormalizedUnit;
  normalizedQty: number;
  presentacionLabel: string;
  supuestoUnidad?: string;
} {
  const { cantidad, unidad, defaultDominantUnit, productName } = params;
  const u = normalizeText(unidad || '');
  const q = cantidad && cantidad > 0 ? cantidad : 0;

  if (q > 0 && (u === 'kg' || u.startsWith('kilo'))) {
    return { unit: 'kg', normalizedQty: q, presentacionLabel: `${q} kg` };
  }
  if (q > 0 && (u === 'g' || u === 'gr' || u.startsWith('gramo'))) {
    return { unit: 'kg', normalizedQty: q / 1000, presentacionLabel: `${q} g` };
  }
  if (q > 0 && (u === 'l' || u === 'lt' || u.startsWith('litro'))) {
    return { unit: 'litro', normalizedQty: q, presentacionLabel: `${q} L` };
  }
  if (q > 0 && (u === 'ml' || u === 'cc' || u.startsWith('mililitro'))) {
    return { unit: 'litro', normalizedQty: q / 1000, presentacionLabel: `${q} ml` };
  }
  if (q > 0 && (u === 'u' || u.startsWith('unid') || u.startsWith('huevo') || u.startsWith('pza'))) {
    return { unit: 'unidad', normalizedQty: q, presentacionLabel: `${q} u` };
  }

  // Fallback ONLY if clear standard retail unit matches historical data, declaring assumption openly
  const unitToUse: NormalizedUnit =
    defaultDominantUnit ||
    (/\b(leche|aceite|esencia|vainilla)\b/.test(normalizeText(productName)) ? 'litro' : 'kg');
  const unitText = unitToUse === 'litro' ? '1 L' : unitToUse === 'unidad' ? '1 unidad' : '1 kg';
  return {
    unit: unitToUse,
    normalizedQty: 1,
    presentacionLabel: unitText,
    supuestoUnidad: `asumiendo ${unitText}`,
  };
}

/**
 * TAREA B4 — Handler 2: `conviene_esta_compra` (veredicto rápido <5s desde texto o foto de súper).
 */
export async function evaluateSupermarketOffer(params: {
  question: string;
  intent: AdvisorIntentResult;
  expenses: ExpenseItem[];
  recipes: Recipe[];
  usdRate: number;
  eurRate: number;
  imageBase64?: string;
  mimeType?: string;
}): Promise<SupermarketOfferEvaluation> {
  const { question, intent, expenses, recipes, usdRate, eurRate, imageBase64, mimeType } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;

  const photoData =
    imageBase64 && mimeType
      ? await extractSupermarketOfferFromPhoto({ imageBase64, mimeType, caption: question })
      : {};
  const textFallback = parseOfferFallbackFromText(question);

  const producto =
    photoData.producto ||
    intent.producto ||
    cleanProductSearchHint(question) ||
    '';

  const precioOferta =
    photoData.precioOferta ??
    intent.precioOferta ??
    textFallback.precioOferta ??
    0;

  const monedaOferta: 'USD' | 'Bs' =
    photoData.monedaOferta ||
    intent.monedaOferta ||
    textFallback.monedaOferta ||
    (precioOferta >= 40 ? 'Bs' : 'USD');

  const comercioOferta = photoData.comercio || intent.proveedorOferta;
  const rawCantidad = photoData.cantidad ?? intent.cantidad ?? textFallback.cantidad;
  const rawUnidad = photoData.unidad ?? intent.unidad ?? textFallback.unidad;

  if (!producto || !precioOferta || precioOferta <= 0) {
    return {
      ok: false,
      preguntaAclaracion: !producto
        ? '🤔 ¿Qué insumo es y de cuánto es el empaque (peso o unidades) junto al precio para comparártelo al tiro?'
        : `🤔 Vi que preguntas por <b>${escapeTelegramHtml(producto)}</b>, pero no tengo claro el precio o peso exacto. Dime cuánto cuesta y cuántos g/kg/unidades trae.`,
      veredicto: 'SIN_REFERENCIA',
      producto: producto || 'insumo',
      presentacionLabel: '',
      unidadNormalizada: 'kg',
      ofertaTotalUSD: 0,
      ofertaTotalBs: 0,
      ofertaUnitUSD: 0,
      ofertaUnitBs: 0,
      recetasAfectadas: [],
      tasaDolarBCV: safeUsd,
    };
  }

  const comparisonMap = compararPorProducto(expenses);
  const matchedProduct = findMatchingProductComparisons(producto, comparisonMap);
  const dominantUnit = matchedProduct?.rows[0]?.unidad;

  const normOffer = normalizeOfferToStandardUnit({
    cantidad: rawCantidad,
    unidad: rawUnidad,
    defaultDominantUnit: dominantUnit,
    productName: producto,
  });

  const ofertaTotalUSD =
    monedaOferta === 'Bs' ? Number((precioOferta / safeUsd).toFixed(2)) : Number(precioOferta.toFixed(2));
  const ofertaTotalBs =
    monedaOferta === 'Bs' ? Math.round(precioOferta) : Math.round(precioOferta * safeUsd);

  const ofertaUnitUSD = Number((ofertaTotalUSD / normOffer.normalizedQty).toFixed(2));
  const ofertaUnitBs = Number((ofertaTotalBs / normOffer.normalizedQty).toFixed(2));

  // Gather historical reference in the same normalized unit
  let mejorHistorico: SupermarketOfferEvaluation['mejorHistorico'];
  let ultimoHistorico: SupermarketOfferEvaluation['ultimoHistorico'];

  if (matchedProduct && matchedProduct.rows.length > 0) {
    const sameUnitRows = matchedProduct.rows.filter((r) => r.unidad === normOffer.unit);
    if (sameUnitRows.length > 0) {
      const bestRow = sameUnitRows[0];
      const bestUSD = bestRow.precioUnitUSD > 0 ? bestRow.precioUnitUSD : bestRow.precioUnit / safeUsd;
      mejorHistorico = {
        productoNombre: bestRow.productoDisplay,
        proveedor: bestRow.proveedor,
        fecha: bestRow.ultimaFecha,
        precioUnitUSD: Number(bestUSD.toFixed(2)),
        precioUnitBs: Number(bestRow.precioUnit.toFixed(2)),
      };
      const latestRow = [...sameUnitRows].sort((a, b) => b.ultimaFecha.localeCompare(a.ultimaFecha))[0];
      if (latestRow && latestRow.proveedorKey !== bestRow.proveedorKey) {
        const latestUSD = latestRow.precioUnitUSD > 0 ? latestRow.precioUnitUSD : latestRow.precioUnit / safeUsd;
        ultimoHistorico = {
          proveedor: latestRow.proveedor,
          fecha: latestRow.ultimaFecha,
          precioUnitUSD: Number(latestUSD.toFixed(2)),
          precioUnitBs: Number(latestRow.precioUnit.toFixed(2)),
        };
      }
    }
  }

  // Fallback to expenses without supplier or direct unit analysis
  if (!mejorHistorico) {
    const normTarget = normalizarProducto(producto);
    const matchingParsed = expenses
      .map((e) => ({ e, up: precioUnitario(e), k: normalizarProducto(e.nombre || '') }))
      .filter((x) => x.up && x.up.unidad === normOffer.unit && (x.k.includes(normTarget) || normTarget.includes(x.k)))
      .sort((a, b) => a.up!.precioBs - b.up!.precioBs);

    if (matchingParsed.length > 0) {
      const best = matchingParsed[0];
      const bestUSD = best.up!.precioUSD > 0 ? best.up!.precioUSD : best.up!.precioBs / safeUsd;
      mejorHistorico = {
        productoNombre: best.e.nombre,
        proveedor: best.e.proveedor || 'Compra registrada',
        fecha: best.e.fecha || '',
        precioUnitUSD: Number(bestUSD.toFixed(2)),
        precioUnitBs: Number(best.up!.precioBs.toFixed(2)),
      };
    }
  }

  // Check affected recipes
  const recalculated = recalculateAllRecipes(recipes, expenses, safeEur);
  const normProd = normalizeText(producto);
  const prodTokens = normProd.split(/\s+/).filter((t) => t.length >= 3);
  const recetasAfectadas = recalculated
    .filter((rec) =>
      (rec.ingredientes || []).some((ing) => {
        const ingN = normalizeText(ing.nombreInsumo || '');
        return ingN.includes(normProd) || prodTokens.some((t) => ingN.includes(t));
      })
    )
    .map((r) => r.nombre)
    .slice(0, 4);

  if (!mejorHistorico) {
    return {
      ok: true,
      veredicto: 'SIN_REFERENCIA',
      producto,
      comercioOferta,
      presentacionLabel: normOffer.presentacionLabel,
      supuestoUnidad: normOffer.supuestoUnidad,
      unidadNormalizada: normOffer.unit,
      ofertaTotalUSD,
      ofertaTotalBs,
      ofertaUnitUSD,
      ofertaUnitBs,
      recetasAfectadas,
      tasaDolarBCV: safeUsd,
    };
  }

  const diffUSD = Number((ofertaUnitUSD - mejorHistorico.precioUnitUSD).toFixed(2));
  const diffBs = Number((ofertaUnitBs - mejorHistorico.precioUnitBs).toFixed(2));
  const diffPct =
    mejorHistorico.precioUnitUSD > 0
      ? Number((((ofertaUnitUSD - mejorHistorico.precioUnitUSD) / mejorHistorico.precioUnitUSD) * 100).toFixed(1))
      : 0;

  const veredicto: SupermarketOfferEvaluation['veredicto'] =
    diffPct <= -3 ? 'COMPRAR' : diffPct >= 3 ? 'NO_CONVIENE' : 'EMPATE';

  return {
    ok: true,
    veredicto,
    producto,
    comercioOferta,
    presentacionLabel: normOffer.presentacionLabel,
    supuestoUnidad: normOffer.supuestoUnidad,
    unidadNormalizada: normOffer.unit,
    ofertaTotalUSD,
    ofertaTotalBs,
    ofertaUnitUSD,
    ofertaUnitBs,
    mejorHistorico,
    ultimoHistorico,
    diferenciaVsMejorUSD: diffUSD,
    diferenciaVsMejorBs: diffBs,
    diferenciaVsMejorPct: diffPct,
    recetasAfectadas,
    tasaDolarBCV: safeUsd,
  };
}

export function formatSupermarketVerdictHtml(ev: SupermarketOfferEvaluation): string {
  if (!ev.ok) {
    return ev.preguntaAclaracion || '🤔 Pásame el nombre, peso y precio del producto para evaluarlo.';
  }

  const unitTag = ev.unidadNormalizada === 'litro' ? 'L' : ev.unidadNormalizada === 'unidad' ? 'u' : 'kg';
  const assumption = ev.supuestoUnidad ? ` <i>(${escapeTelegramHtml(ev.supuestoUnidad)})</i>` : '';
  const storeTag = ev.comercioOferta ? ` en ${escapeTelegramHtml(ev.comercioOferta)}` : '';

  if (ev.veredicto === 'SIN_REFERENCIA' || !ev.mejorHistorico) {
    return (
      `🤷‍♂️ <b>Sin referencia previa de ${escapeTelegramHtml(ev.producto)}</b>\n` +
      `• Esta oferta${storeTag} (${escapeTelegramHtml(ev.presentacionLabel)}${assumption}): <b>$${formatVe(ev.ofertaUnitUSD)}/${unitTag}</b> (<code>${formatVe(ev.ofertaUnitBs, 0)} Bs/${unitTag}</code>).\n` +
      `• No tengo compras pasadas en esa unidad para compararlo todavía.${ev.recetasAfectadas.length ? `\n🎂 Se usa en: <i>${escapeTelegramHtml(ev.recetasAfectadas.join(', '))}</i>` : ''}`
    );
  }

  const best = ev.mejorHistorico;
  const pctAbs = Math.abs(ev.diferenciaVsMejorPct || 0);
  const diffUsdAbs = Math.abs(ev.diferenciaVsMejorUSD || 0);

  let headline = '';
  let advice = '';
  if (ev.veredicto === 'COMPRAR') {
    headline = `🟢 <b>¡COMPRAR! Está ${pctAbs}% más barato</b>`;
    advice = `Te ahorras <b>$${formatVe(diffUsdAbs)}/${unitTag}</b> frente a tu mejor precio (${escapeTelegramHtml(best.proveedor)}). Llévalo.`;
  } else if (ev.veredicto === 'NO_CONVIENE') {
    headline = `🔴 <b>NO CONVIENE (+${pctAbs}% más caro)</b>`;
    advice = `Pagas <b>+$${formatVe(diffUsdAbs)}/${unitTag}</b> de más frente a <b>${escapeTelegramHtml(best.proveedor)}</b>. Si no es emergencia, aguanta.`;
  } else {
    headline = `🟡 <b>EMPATE / PRECIO NORMAL</b>`;
    advice = `Prácticamente igual que tu mejor compra (${escapeTelegramHtml(best.proveedor)}). Si estás ahí y te hace falta, llévalo.`;
  }

  const lines: string[] = [
    headline,
    `• Oferta actual${storeTag} (${escapeTelegramHtml(ev.presentacionLabel)}${assumption}): <b>$${formatVe(ev.ofertaUnitUSD)}/${unitTag}</b> (<code>${formatVe(ev.ofertaUnitBs, 0)} Bs</code>)`,
    `• Tu mejor ref: <b>$${formatVe(best.precioUnitUSD)}/${unitTag}</b> en <b>${escapeTelegramHtml(best.proveedor)}</b>${best.fecha ? ` (${escapeTelegramHtml(best.fecha)})` : ''}`,
    `💬 ${advice}`,
  ];

  if (ev.veredicto === 'COMPRAR' && ev.recetasAfectadas.length > 0) {
    lines.push(`🎂 Baja el costo de: <i>${escapeTelegramHtml(ev.recetasAfectadas.join(', '))}</i>`);
  }

  return lines.join('\n').trim();
}
