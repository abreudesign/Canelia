import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { ExpenseItem, Recipe, Supplier, SupplierObservedPrice } from '../types.js';
import { getCaracasTodayDate } from './calculations.js';
import {
  buildPresentationLabel,
  calcularPrecioUnitarioObservado,
  combinarPreciosRealesYObservados,
  CombinedSupplierPriceEntry,
  NormalizedUnit,
  normalizarProducto,
  precioUnitario,
  tendenciaPrecioDetalle,
} from './purchaseAnalytics.js';
import {
  findCheapestExpenseForIngredient,
  normalizeText,
  recalculateAllRecipes,
} from './recipeCostEngine.js';
import { escapeTelegramHtml } from './serverTelegramExpenses.js';
import type { AdvisorIntentResult } from './serverTelegramAdvisorIntents.js';
import type { PendingClarificationOption } from './serverTelegramAdvisor.js';
import {
  extractProductFamilyDisplay,
  extractProductFamilyKey,
  extractProductFamilyTokens,
  FUZZY_SIMILARITY_THRESHOLD,
  normalizeFuzzyText,
  scoreFuzzyProductSimilarity,
} from './fuzzyProductMatcher.js';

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
    fuenteTipo: 'compra_real' | 'observado';
    presentacionLabel?: string;
    precioTotalBs?: number;
    precioTotalUSD?: number;
    diferenciaVsMejorBs: number;
    diferenciaVsMejorUSD: number;
    diferenciaVsMejorPct: number;
  }>;
  porProveedor?: {
    proveedor: string;
    entradas: Array<{
      producto: string;
      presentacion: string;
      precioTotalBs: number;
      precioTotalUSD: number;
      precioUnitBs?: number;
      precioUnitUSD?: number;
      unidad?: NormalizedUnit;
      fecha: string;
      fuenteTipo: 'compra_real' | 'observado';
    }>;
  };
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
  referenciasDirectas?: Array<{
    nombre: string;
    presentacion: string;
    precioTotalUSD: number;
    precioTotalBs: number;
    precioUnitUSD?: number;
    precioUnitBs?: number;
    unitTag?: string;
    proveedor?: string;
    fecha: string;
    fuenteTipo: 'compra_real' | 'observado';
  }>;
  variantesRelacionadas?: Array<{
    nombre: string;
    proveedor?: string;
    precioResumen: string;
    fecha?: string;
    fuenteTipo: 'compra_real' | 'observado';
  }>;
  historialCompleto?: Array<{
    fecha: string;
    fechaDDMMYYYY: string;
    nombre: string;
    presentacion: string;
    proveedor: string;
    precioTotalUSD: number;
    precioTotalBs: number;
    precioUnitUSD?: number;
    precioUnitBs?: number;
    unitTag?: string;
    fuenteTipo: 'compra_real' | 'observado';
  }>;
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
    presentacionLabel?: string;
    fuenteTipo?: 'compra_real' | 'observado';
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

export interface PendingObservedDraftCandidate {
  nombreConMarca: string;
  proveedor?: string;
  cantidad?: number;
  unidad?: string;
  capacidad?: string;
  precio?: number;
  moneda?: 'USD' | 'Bs';
  info?: string;
  fromPhoto?: boolean;
}

export interface ObservedPriceEvaluationResult {
  ok: boolean;
  preguntaAclaracion?: string;
  pendingCandidate?: PendingObservedDraftCandidate;
  missingField?: 'price' | 'supplier' | 'ambiguous_price';
  ambiguousPriceOptions?: Array<{ precio: number; moneda: 'USD' | 'Bs'; label: string }>;
  entry?: SupplierObservedPrice;
  mejorAlternativa?: {
    proveedor: string;
    precioUnitUSD: number;
    precioUnitBs: number;
    unidad: NormalizedUnit;
    fuenteTipo: 'compra_real' | 'observado';
    diferenciaPct: number;
  };
  entries?: Array<{
    entry: SupplierObservedPrice;
    mejorAlternativa?: {
      proveedor: string;
      precioUnitUSD: number;
      precioUnitBs: number;
      unidad: NormalizedUnit;
      fuenteTipo: 'compra_real' | 'observado';
      diferenciaPct: number;
    };
  }>;
  batchIdPrefix?: string;
  fromPhoto?: boolean;
  totalEnProveedor?: number;
  tasaDolarBCV?: number;
  monedaDetectada?: 'USD' | 'Bs';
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

const SEARCH_HINT_STOP_WORDS = new Set([
  'donde', 'me', 'conviene', 'comprar', 'compro', 'compre', 'compramos', 'la', 'el', 'los', 'las', 'un', 'una',
  'unos', 'unas', 'comparamos', 'compara', 'comparar', 'comparame', 'comparacion', 'comparativa',
  'precios', 'precio', 'costo', 'costos', 'valor', 'cual', 'cuales', 'que', 'es', 'son',
  'era', 'fue', 'esta', 'estaba', 'estuvo', 'tiene', 'tengo', 'tenemos', 'manejamos', 'hay',
  'cuanto', 'cuesta', 'sale', 'salio', 'vale', 'valio', 'como', 'entre', 'contra', 'vs', 'versus',
  'mas', 'barato', 'barata', 'caro', 'cara', 'mejor', 'estoy', 'en', 'super', 'supermercado', 'a', 'si',
  'pena', 'de', 'del', 'para', 'por', 'con', 'sin', 'al', 'nos', 'se', 'dime', 'y', 'o',
  'pasame', 'muestrame', 'indicame', 'calcula', 'calculame', 'sabes', 'quiero', 'saber',
  'pague', 'pagando', 'consigo', 'vende', 'venden', 'busca', 'buscar', 'buscame', 'revisa', 'revisame',
  'historial', 'historico', 'completo', 'completa', 'todos', 'todas', 'mes', 'meses',
  'anteriores', 'anterior', 'pasado', 'pasados', 'dia', 'dias', 'fecha', 'fechas', 'cuando',
  'proveedor', 'proveedores', 'saturno', 'maraplus', 'familia', 'rivas', 'makro', 'farmatodo',
  'canta', 'claro', 'candido', 'mundo', 'dulce',
]);

function stripHintWrapperPhrases(text: string): string {
  return (text || '')
    .trim()
    .replace(
      /^(?:que\s+precios?\s+(?:tengo|tenemos|hay|manejamos)\s+(?:de(?:l)?\s+)?|historial(?:\s+completo)?\s+(?:de(?:l)?\s+)?|busca(?:me)?\s+(?:en\s+el\s+historial\s+(?:de\s+)?)?)+/i,
      ''
    )
    .replace(/^(?:la|el|los|las|de|del)\s+/i, '')
    .replace(/\b(?:en\s+(?:los?\s+)?meses?\s+(?:anteriores?|pasados?)|meses?\s+(?:anteriores?|pasados?))\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanProductSearchHint(rawQuery: string, explicitProduct?: string): string {
  if (explicitProduct && explicitProduct.trim().length >= 2) {
    const cleanedExplicit = stripHintWrapperPhrases(explicitProduct);
    if (cleanedExplicit.length >= 2) {
      return cleanedExplicit;
    }
  }
  const tokens = normalizeText(rawQuery)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !SEARCH_HINT_STOP_WORDS.has(t) && !/^\d+(?:[.,]\d+)?$/.test(t));
  return tokens.join(' ').trim();
}

function isPriceHistoryLookupQuestion(normQ: string): boolean {
  return (
    /\bque\s+precios?\s+(?:tengo|tenemos|hay|manejamos|has|hemos)\b/.test(normQ) ||
    /\b(?:historial(?:\s+completo)?|historico|mes(?:es)?\s+anteriores?|mes(?:es)?\s+pasados?|todos?\s+los\s+meses?)\b/.test(normQ) ||
    /\b(?:que\s+dia|cuando(?:\s+y\s+donde)?|donde\s+y\s+cuando)\s+(?:l[ao]s?\s+)?(?:compre|compramos|se\s+compro)\b/.test(normQ) ||
    /\ba\s+que\s+precio\s+(?:l[ao]s?\s+)?(?:compre|compramos|estaba)\b/.test(normQ)
  );
}

function formatFullDateDDMMYYYY(isoDate: string): string {
  const clean = (isoDate || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return clean || 's/f';
}

const MATCH_STOP_WORDS = new Set([
  'en', 'de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'con', 'sin', 'por', 'para', 'al', 'y',
]);

function findAllMatchingProductComparisons<T extends { proveedorKey: string; productoDisplay?: string }>(
  productHint: string,
  comparisonMap: Map<string, T[]>
): Array<{ key: string; rows: T[]; score: number; exactFamilyMatch: boolean }> {
  const normTarget = normalizarProducto(productHint);
  if (!normTarget) return [];

  const matches: Array<{ key: string; rows: T[]; score: number; exactFamilyMatch: boolean }> = [];

  for (const [key, rows] of comparisonMap.entries()) {
    const sampleName = rows[0]?.productoDisplay || key;
    const fuzzy = scoreFuzzyProductSimilarity(productHint, sampleName);
    const keyFuzzy = fuzzy.score > 0 ? fuzzy : scoreFuzzyProductSimilarity(productHint, key);

    let score = 0;
    if (key === normTarget || keyFuzzy.exactFamilyMatch) {
      score = 1000 + rows.length;
    } else if (keyFuzzy.score >= FUZZY_SIMILARITY_THRESHOLD) {
      score = Math.round(keyFuzzy.score * 200) + rows.length;
    } else if (
      key.startsWith(`${normTarget} `) ||
      key.includes(normTarget) ||
      (key.length >= 4 && normTarget.includes(key))
    ) {
      const lengthPenalty = Math.min(20, Math.abs(key.length - normTarget.length) * 0.3);
      score = 120 - lengthPenalty + rows.length;
    }

    if (score > 0) {
      matches.push({ key, rows, score, exactFamilyMatch: keyFuzzy.exactFamilyMatch || key === normTarget });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return matches;
}

function findMatchingProductComparisons<T extends { proveedorKey: string }>(
  productHint: string,
  comparisonMap: Map<string, T[]>
): { key: string; rows: T[] } | null {
  const all = findAllMatchingProductComparisons(productHint, comparisonMap);
  return all.length > 0 ? { key: all[0].key, rows: all[0].rows } : null;
}

function suppliersMatch(a: string, b: string): boolean {
  const na = normalizeText(a || '');
  const nb = normalizeText(b || '');
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const tokensA = na.split(/\s+/).filter((t) => t.length >= 3);
  const tokensB = nb.split(/\s+/).filter((t) => t.length >= 3);
  return tokensA.some((ta) => tokensB.some((tb) => ta === tb));
}

function extractSupplierQueryHint(question: string, intent: AdvisorIntentResult): string | undefined {
  if (intent.proveedorOferta && intent.proveedorOferta.trim()) {
    return intent.proveedorOferta.trim();
  }
  const m = question.match(
    /(?:precios?\s+(?:tengo|anotados?|guardados?|observados?|hay)?\s*(?:en|de)|en\s+el\s+proveedor|proveedor)\s+([a-zA-Z0-9áéíóúñÁÉÍÓÚÑ\s]{2,32}?)(?:[?.!,]|$)/i
  );
  if (m?.[1]) return m[1].trim();
  return undefined;
}

/**
 * TAREA B4 — Handler 1: `comparar_precios` usando src/utils/purchaseAnalytics.ts.
 * Incluye compras reales + precios observados (anotados sin comprar) y soporte por proveedor ("¿Qué precios tengo en Saturno?").
 */
export function analyzeSupplierPriceComparison(params: {
  question: string;
  intent: AdvisorIntentResult;
  expenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  usdRate: number;
}): PriceComparisonAdvisorResult {
  const { question, intent, expenses, observedPrices = [], usdRate } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;

  const supplierHint = extractSupplierQueryHint(question, intent);
  const normQ = normalizeText(question);
  const isSupplierListQuery =
    Boolean(supplierHint) &&
    !intent.producto &&
    /\b(precios?|tengo|anotados?|guardados?|observados?|lista|catalogo|que\s+hay)\b/.test(normQ);

  if (isSupplierListQuery && supplierHint) {
    const entradas: NonNullable<PriceComparisonAdvisorResult['porProveedor']>['entradas'] = [];
    let resolvedSupplierName = supplierHint;

    for (const obs of observedPrices) {
      if (!obs || !suppliersMatch(obs.proveedor, supplierHint)) continue;
      resolvedSupplierName = obs.proveedor.trim();
      const unitRes = calcularPrecioUnitarioObservado(obs);
      const presentacion = buildPresentationLabel(
        obs.cantidad,
        obs.unidad,
        obs.pesoOContenido,
        obs.nombre
      );
      entradas.push({
        producto: obs.nombre,
        presentacion,
        precioTotalBs: Math.round(obs.precioBs),
        precioTotalUSD: Number((obs.precioUSD || obs.precioBs / safeUsd).toFixed(2)),
        precioUnitBs: unitRes ? Number(unitRes.precioBs.toFixed(2)) : undefined,
        precioUnitUSD: unitRes
          ? Number((unitRes.precioUSD > 0 ? unitRes.precioUSD : unitRes.precioBs / safeUsd).toFixed(2))
          : undefined,
        unidad: unitRes?.unidad,
        fecha: obs.fecha || '',
        fuenteTipo: 'observado',
      });
    }

    // Incluir compras reales recientes en ese proveedor (última por producto)
    const realLatestByProduct = new Map<string, ExpenseItem>();
    for (const exp of expenses) {
      if (!exp || !exp.proveedor || !suppliersMatch(exp.proveedor, supplierHint)) continue;
      resolvedSupplierName = exp.proveedor.trim();
      const pk = normalizarProducto(exp.nombre || '');
      if (!pk) continue;
      const prev = realLatestByProduct.get(pk);
      if (!prev || (exp.fecha || '').localeCompare(prev.fecha || '') > 0) {
        realLatestByProduct.set(pk, exp);
      }
    }

    for (const exp of realLatestByProduct.values()) {
      const up = precioUnitario(exp);
      entradas.push({
        producto: exp.nombre,
        presentacion: buildPresentationLabel(
          exp.cantidad,
          exp.unidad,
          exp.pesoOContenido,
          exp.nombre
        ),
        precioTotalBs: Math.round(exp.costoBs),
        precioTotalUSD: Number((exp.costoUSD || exp.costoBs / safeUsd).toFixed(2)),
        precioUnitBs: up ? Number(up.precioBs.toFixed(2)) : undefined,
        precioUnitUSD: up
          ? Number((up.precioUSD > 0 ? up.precioUSD : up.precioBs / safeUsd).toFixed(2))
          : undefined,
        unidad: up?.unidad,
        fecha: exp.fecha || '',
        fuenteTipo: 'compra_real',
      });
    }

    entradas.sort((a, b) => b.fecha.localeCompare(a.fecha));

    return {
      encontrado: entradas.length > 0,
      productoConsultado: `Precios en ${resolvedSupplierName}`,
      proveedores: [],
      porProveedor: {
        proveedor: resolvedSupplierName,
        entradas,
      },
      tasaDolarBCV: safeUsd,
    };
  }

  const productoConsultado = cleanProductSearchHint(question, intent.producto) || 'insumo';
  const normTarget = normalizarProducto(productoConsultado);
  const normTargetTokens = normTarget
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !MATCH_STOP_WORDS.has(t));

  type DirectProductRecord = NonNullable<PriceComparisonAdvisorResult['referenciasDirectas']>[number] & {
    exactKeyMatch: boolean;
    score: number;
    ts: number;
  };

  const normPhraseTarget = normalizeFuzzyText(productoConsultado);
  const queryFamilyTokensComp = extractProductFamilyTokens(productoConsultado);

  const collectDirectMatches = (): DirectProductRecord[] => {
    const out: DirectProductRecord[] = [];
    const scoreName = (name: string): { exact: boolean; score: number } => {
      const pk = normalizarProducto(name);
      const normCandPhrase = normalizeFuzzyText(name);
      if (!pk || !normTarget) return { exact: false, score: 0 };
      const fuzzy = scoreFuzzyProductSimilarity(productoConsultado, name);
      if (pk === normTarget || fuzzy.exactFamilyMatch) {
        return { exact: true, score: 1000 };
      }
      if (
        queryFamilyTokensComp.length >= 2 &&
        fuzzy.matchedTokens === queryFamilyTokensComp.length
      ) {
        const phraseBoost =
          normPhraseTarget && normCandPhrase.includes(normPhraseTarget) ? 900 : 820;
        return {
          exact: false,
          score: Math.max(phraseBoost, Math.round(fuzzy.score * 900)),
        };
      }
      if (fuzzy.score >= FUZZY_SIMILARITY_THRESHOLD) {
        return { exact: false, score: Math.round(fuzzy.score * 200) };
      }
      if (
        pk.startsWith(`${normTarget} `) ||
        pk.includes(normTarget) ||
        (normPhraseTarget.length >= 5 && normCandPhrase.includes(normPhraseTarget)) ||
        (pk.length >= 4 && normTarget.includes(pk))
      ) {
        return { exact: false, score: 120 - Math.min(20, Math.abs(pk.length - normTarget.length) * 0.3) };
      }
      return { exact: false, score: 0 };
    };

    for (const obs of observedPrices) {
      if (!obs?.nombre) continue;
      const sc = scoreName(obs.nombre);
      if (sc.score <= 0) continue;
      const up = calcularPrecioUnitarioObservado(obs);
      const unitTag = up?.unidad === 'litro' ? 'L' : up?.unidad === 'unidad' ? 'u' : up ? 'kg' : undefined;
      const totalBs = obs.precioBs > 0 ? obs.precioBs : obs.precioUSD * safeUsd;
      const totalUSD = obs.precioUSD > 0 ? obs.precioUSD : totalBs / safeUsd;
      out.push({
        nombre: obs.nombre.trim(),
        presentacion: buildPresentationLabel(
          obs.cantidad,
          obs.unidad,
          obs.pesoOContenido,
          obs.nombre
        ),
        precioTotalUSD: Number(totalUSD.toFixed(2)),
        precioTotalBs: Math.round(totalBs),
        precioUnitUSD: up ? Number((up.precioUSD > 0 ? up.precioUSD : up.precioBs / safeUsd).toFixed(2)) : undefined,
        precioUnitBs: up ? Number(up.precioBs.toFixed(2)) : undefined,
        unitTag,
        proveedor: obs.proveedor?.trim() || undefined,
        fecha: obs.fecha || '',
        fuenteTipo: 'observado',
        exactKeyMatch: sc.exact,
        score: sc.score,
        ts: Date.parse(`${(obs.fecha || '').slice(0, 10)}T12:00:00Z`) || obs.createdAt || 0,
      });
    }

    for (const exp of expenses) {
      if (!exp?.nombre || (exp.costoBs <= 0 && exp.costoUSD <= 0)) continue;
      const sc = scoreName(exp.nombre);
      if (sc.score <= 0) continue;
      const up = precioUnitario(exp);
      const unitTag = up?.unidad === 'litro' ? 'L' : up?.unidad === 'unidad' ? 'u' : up ? 'kg' : undefined;
      const totalBs = exp.costoBs > 0 ? exp.costoBs : exp.costoUSD * safeUsd;
      const totalUSD = exp.costoUSD > 0 ? exp.costoUSD : totalBs / safeUsd;
      out.push({
        nombre: exp.nombre.trim(),
        presentacion: buildPresentationLabel(
          exp.cantidad,
          exp.unidad,
          exp.pesoOContenido,
          exp.nombre
        ),
        precioTotalUSD: Number(totalUSD.toFixed(2)),
        precioTotalBs: Math.round(totalBs),
        precioUnitUSD: up ? Number((up.precioUSD > 0 ? up.precioUSD : up.precioBs / safeUsd).toFixed(2)) : undefined,
        precioUnitBs: up ? Number(up.precioBs.toFixed(2)) : undefined,
        unitTag,
        proveedor:
          exp.proveedor && !/^(?:sin proveedor|n\/a|na)$/i.test(exp.proveedor.trim())
            ? exp.proveedor.trim()
            : undefined,
        fecha: exp.fecha || '',
        fuenteTipo: 'compra_real',
        exactKeyMatch: sc.exact,
        score: sc.score,
        ts: Date.parse(`${(exp.fecha || '').slice(0, 10)}T12:00:00Z`) || exp.createdAt || 0,
      });
    }

    out.sort((a, b) => b.score - a.score || b.ts - a.ts);
    return out;
  };

  const combinedMap = combinarPreciosRealesYObservados(expenses, observedPrices);
  const allCombinedMatches = findAllMatchingProductComparisons<CombinedSupplierPriceEntry>(
    productoConsultado,
    combinedMap
  );
  const directMatches = collectDirectMatches();
  const exactDirectMatches = directMatches.filter((m) => m.exactKeyMatch);

  const buildHistorialCompleto = (
    pool: DirectProductRecord[]
  ): NonNullable<PriceComparisonAdvisorResult['historialCompleto']> =>
    [...pool]
      .sort((a, b) => b.ts - a.ts)
      .map((r) => ({
        fecha: r.fecha || '',
        fechaDDMMYYYY: formatFullDateDDMMYYYY(r.fecha || ''),
        nombre: r.nombre,
        presentacion: r.presentacion,
        proveedor: r.proveedor || 'Sin proveedor',
        precioTotalUSD: r.precioTotalUSD,
        precioTotalBs: r.precioTotalBs,
        precioUnitUSD: r.precioUnitUSD,
        precioUnitBs: r.precioUnitBs,
        unitTag: r.unitTag,
        fuenteTipo: r.fuenteTipo,
      }));

  // Si es búsqueda multi-palabra (ej. "crema de leche") y todas las variantes contienen las palabras clave, conservar el historial completo de todas las marcas
  const phraseMatchedDirect =
    queryFamilyTokensComp.length >= 2
      ? directMatches.filter(
          (d) =>
            scoreFuzzyProductSimilarity(productoConsultado, d.nombre).matchedTokens ===
            queryFamilyTokensComp.length
        )
      : [];
  const historySourcePool =
    exactDirectMatches.length > 0
      ? exactDirectMatches
      : phraseMatchedDirect.length > 0
      ? phraseMatchedDirect
      : directMatches;
  const historialCompleto = buildHistorialCompleto(historySourcePool);

  const exactCombined = allCombinedMatches.find((m) => m.exactFamilyMatch || m.key === normTarget);
  const hasMultipleDistinctPhraseBrands =
    !exactCombined &&
    queryFamilyTokensComp.length >= 2 &&
    allCombinedMatches.filter(
      (m) =>
        scoreFuzzyProductSimilarity(
          productoConsultado,
          m.rows[0]?.productoDisplay || m.key
        ).matchedTokens === queryFamilyTokensComp.length
    ).length >= 2;

  const matched =
    exactCombined ||
    (exactDirectMatches.length > 0 || hasMultipleDistinctPhraseBrands
      ? null
      : allCombinedMatches[0] || null);

  const buildVariantSummary = (
    items: Array<{
      key: string;
      rows: CombinedSupplierPriceEntry[];
    }>
  ): NonNullable<PriceComparisonAdvisorResult['variantesRelacionadas']> => {
    const vars: NonNullable<PriceComparisonAdvisorResult['variantesRelacionadas']> = [];
    for (const m of items) {
      const best = m.rows[0];
      if (!best) continue;
      const uTag = best.unidad === 'litro' ? 'L' : best.unidad === 'unidad' ? 'u' : 'kg';
      const bestUSD = best.precioUnitUSD > 0 ? best.precioUnitUSD : best.precioUnitBs / safeUsd;
      const totalUSD = best.precioTotalUSD > 0 ? best.precioTotalUSD : best.precioTotalBs / safeUsd;
      const hasPackDetail =
        best.presentacionLabel &&
        Math.abs(totalUSD - bestUSD) >= 0.02;
      vars.push({
        nombre: best.productoDisplay,
        proveedor: best.proveedor,
        precioResumen: hasPackDetail
          ? `$${formatVe(totalUSD)} (${best.presentacionLabel}) · $${formatVe(bestUSD)}/${uTag}`
          : `$${formatVe(bestUSD)}/${uTag}${best.presentacionLabel ? ` · ${best.presentacionLabel}` : ''}`,
        fecha: best.ultimaFecha,
        fuenteTipo: best.fuenteTipo,
      });
      if (vars.length >= 4) break;
    }
    return vars;
  };

  if (matched && matched.rows.length > 0) {
    const sorted = matched.rows; // sorted cheapest -> most expensive
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    const unitLabel = best.unidad;

    const proveedores = sorted.map((row) => {
      const rowUSD = row.precioUnitUSD > 0 ? row.precioUnitUSD : row.precioUnitBs / safeUsd;
      const bestUSD = best.precioUnitUSD > 0 ? best.precioUnitUSD : best.precioUnitBs / safeUsd;
      const rowTotalBs = row.precioTotalBs > 0 ? row.precioTotalBs : row.precioUnitBs;
      const rowTotalUSD = row.precioTotalUSD > 0 ? row.precioTotalUSD : rowTotalBs / safeUsd;
      const diffBs = Math.max(0, row.precioUnitBs - best.precioUnitBs);
      const diffUSD = Math.max(0, rowUSD - bestUSD);
      const diffPct = best.precioUnitBs > 0 ? (diffBs / best.precioUnitBs) * 100 : 0;

      return {
        proveedor: row.proveedor,
        precioUnitBs: Number(row.precioUnitBs.toFixed(2)),
        precioUnitUSD: Number(rowUSD.toFixed(2)),
        ultimaFecha: row.ultimaFecha,
        nCompras: row.nCompras,
        fuenteTipo: row.fuenteTipo,
        presentacionLabel: row.presentacionLabel,
        precioTotalBs: Number(rowTotalBs.toFixed(2)),
        precioTotalUSD: Number(rowTotalUSD.toFixed(2)),
        diferenciaVsMejorBs: Number(diffBs.toFixed(2)),
        diferenciaVsMejorUSD: Number(diffUSD.toFixed(2)),
        diferenciaVsMejorPct: Number(diffPct.toFixed(1)),
      };
    });

    const bestUSD = proveedores[0].precioUnitUSD;
    const worstUSD = proveedores[proveedores.length - 1].precioUnitUSD;
    const ahorroBs = Math.max(0, worst.precioUnitBs - best.precioUnitBs);
    const ahorroUSD = Math.max(0, worstUSD - bestUSD);
    const ahorroPct = worst.precioUnitBs > 0 ? (ahorroBs / worst.precioUnitBs) * 100 : 0;

    const trend = tendenciaPrecioDetalle(expenses, matched.key);
    const relatedCombined = allCombinedMatches.filter((m) => m.key !== matched.key);

    return {
      encontrado: true,
      productoConsultado: best.productoDisplay || productoConsultado,
      unidad: unitLabel,
      proveedores,
      mejorProveedor: best.proveedor,
      mejorPrecioBs: Number(best.precioUnitBs.toFixed(2)),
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
      variantesRelacionadas: relatedCombined.length > 0 ? buildVariantSummary(relatedCombined) : undefined,
      historialCompleto: historialCompleto.length > 0 ? historialCompleto : undefined,
      tasaDolarBCV: safeUsd,
    };
  }

  // Fallback directo sobre todas las compras reales y precios observados (cubre múltiples marcas de "crema de leche", productos sin proveedor o presentaciones mixtas)
  const chosenDirect =
    exactDirectMatches.length > 0
      ? exactDirectMatches
      : phraseMatchedDirect.length > 0
      ? phraseMatchedDirect
      : directMatches;
  if (chosenDirect.length > 0) {
    const dedup = new Map<string, DirectProductRecord>();
    for (const d of chosenDirect) {
      const dateBucket = hasMultipleDistinctPhraseBrands ? (d.fecha || '').slice(0, 10) : '';
      const key = `${normalizarProducto(d.nombre)}|${normalizeText(d.proveedor || 'sin_prov')}|${d.fuenteTipo}|${dateBucket}`;
      const prev = dedup.get(key);
      if (!prev || d.ts > prev.ts) {
        dedup.set(key, d);
      }
    }
    const cleanDirectList = Array.from(dedup.values())
      .sort((a, b) => b.ts - a.ts || b.score - a.score)
      .slice(0, 10);

    const relatedVars =
      exactDirectMatches.length > 0 && allCombinedMatches.length > 0
        ? buildVariantSummary(allCombinedMatches)
        : undefined;

    return {
      encontrado: true,
      productoConsultado: hasMultipleDistinctPhraseBrands
        ? productoConsultado
        : cleanDirectList[0].nombre || productoConsultado,
      proveedores: [],
      referenciasDirectas: cleanDirectList,
      variantesRelacionadas: relatedVars,
      historialCompleto: historialCompleto.length > 0 ? historialCompleto : undefined,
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
    if (res.porProveedor) {
      return (
        `📒 No tengo precios ni compras guardadas en <b>${escapeTelegramHtml(res.porProveedor.proveedor)}</b> todavía.\n` +
        `Puedes anotar uno sin comprar diciendo: <i>"Anota precio en ${escapeTelegramHtml(res.porProveedor.proveedor)}: lata de maíz 300g a 280 Bs"</i>.`
      );
    }
    return (
      `🤔 No tengo compras ni precios anotados de <b>${escapeTelegramHtml(res.productoConsultado)}</b> todavía.\n` +
      `En cuanto cargues un gasto o anotes un precio en un proveedor, aquí te los comparo.`
    );
  }

  if (res.porProveedor) {
    const prov = res.porProveedor;
    const lines: string[] = [
      `🏪 <b>Precios en ${escapeTelegramHtml(prov.proveedor)}</b> (${prov.entradas.length}):`,
    ];
    for (const item of prov.entradas.slice(0, 6)) {
      const tag = item.fuenteTipo === 'observado' ? 'anotado · sin compra' : 'compra';
      const unitStr =
        item.precioUnitUSD && item.unidad
          ? ` (<code>$${formatVe(item.precioUnitUSD)}/${item.unidad === 'litro' ? 'L' : item.unidad === 'unidad' ? 'u' : 'kg'}</code>)`
          : '';
      lines.push(
        `• <b>${escapeTelegramHtml(item.producto)}</b> (${escapeTelegramHtml(item.presentacion)}): <b>$${formatVe(item.precioTotalUSD)}</b> / <code>${formatVe(item.precioTotalBs, 0)} Bs</code>${unitStr} · <i>${tag}</i>`
      );
    }
    if (prov.entradas.length > 6) {
      lines.push(`<i>…y ${prov.entradas.length - 6} productos más en la web.</i>`);
    }
    return lines.join('\n').trim();
  }

  if (res.referenciasDirectas && res.referenciasDirectas.length > 0) {
    const itemsToShow =
      res.historialCompleto && res.historialCompleto.length > res.referenciasDirectas.length
        ? res.historialCompleto
        : res.referenciasDirectas.map((r) => ({
            ...r,
            fechaDDMMYYYY: formatFullDateDDMMYYYY(r.fecha || ''),
            proveedor: r.proveedor || 'Sin proveedor',
          }));
    const lines: string[] = [
      `🏷️ <b>${escapeTelegramHtml(res.productoConsultado)}</b> — historial (${itemsToShow.length}):`,
    ];
    for (const item of itemsToShow.slice(0, 10)) {
      const provTag = item.proveedor ? ` · <b>${escapeTelegramHtml(item.proveedor)}</b>` : '';
      const srcTag = item.fuenteTipo === 'observado' ? ' · <i>anotado</i>' : '';
      const dateTag = item.fecha ? `${escapeTelegramHtml(item.fechaDDMMYYYY || formatFullDateDDMMYYYY(item.fecha))} · ` : '';
      const unitStr =
        item.precioUnitUSD && item.unitTag
          ? ` (<b>$${formatVe(item.precioUnitUSD)}/${escapeTelegramHtml(item.unitTag)}</b>)`
          : '';
      lines.push(
        `• ${dateTag}<b>${escapeTelegramHtml(item.nombre)}</b> (<i>${escapeTelegramHtml(item.presentacion)}</i>): <b>$${formatVe(item.precioTotalUSD)}</b> / <code>${formatVe(item.precioTotalBs, 0)} Bs</code>${unitStr}${provTag}${srcTag}`
      );
    }
    if (itemsToShow.length > 10) {
      lines.push(`<i>…y ${itemsToShow.length - 10} registros anteriores más.</i>`);
    }
    if (res.variantesRelacionadas && res.variantesRelacionadas.length > 0) {
      const relStr = res.variantesRelacionadas
        .slice(0, 3)
        .map(
          (v) =>
            `${escapeTelegramHtml(v.nombre)} (${v.precioResumen}${v.proveedor ? ` en ${escapeTelegramHtml(v.proveedor)}` : ''})`
        )
        .join(' · ');
      lines.push(`💡 <i>Variantes relacionadas: ${relStr}</i>`);
    }
    return lines.join('\n').trim();
  }

  if (res.proveedores.length === 0 && res.referenciaSinProveedor) {
    const ref = res.referenciaSinProveedor;
    return (
      `⚖️ <b>${escapeTelegramHtml(res.productoConsultado)}</b>:\n` +
      `• Solo tengo una referencia sin proveedor distinto: <b>$${formatVe(ref.precioUnitUSD)}/${escapeTelegramHtml(ref.unidad)}</b> (<code>${formatVe(ref.precioUnitBs, 0)} Bs</code>${ref.fecha ? `, ${escapeTelegramHtml(ref.fecha)}` : ''}).\n` +
      `<i>Registra compras o anota precios en distintos comercios para compararlos directo.</i>`
    );
  }

  const unitTag = res.unidad === 'litro' ? 'L' : res.unidad === 'unidad' ? 'u' : 'kg';
  const lines: string[] = [
    `⚖️ <b>${escapeTelegramHtml(res.productoConsultado)}</b> (por ${unitTag}):`,
  ];

  const topShown = res.proveedores.slice(0, 4);
  topShown.forEach((p, idx) => {
    const badge = idx === 0 ? '🏆' : '•';
    const diffNote =
      idx === 0
        ? ' <i>(más barato)</i>'
        : p.diferenciaVsMejorPct >= 0.5
        ? ` <i>(+${p.diferenciaVsMejorPct}% / +$${formatVe(p.diferenciaVsMejorUSD)})</i>`
        : ' <i>(empate)</i>';
    const obsTag = p.fuenteTipo === 'observado' ? ' · <b>anotado</b>' : '';
    const dateNote = p.ultimaFecha ? ` · ${escapeTelegramHtml(p.ultimaFecha)}` : '';
    const pres = p.presentacionLabel?.trim();
    const hasDistinctPackTotal =
      Boolean(pres) &&
      typeof p.precioTotalUSD === 'number' &&
      p.precioTotalUSD > 0 &&
      (Math.abs(p.precioTotalUSD - p.precioUnitUSD) >= 0.02 ||
        (pres && !new RegExp(`^1\\s*${unitTag}$`, 'i').test(pres)));

    if (hasDistinctPackTotal && pres && typeof p.precioTotalUSD === 'number' && typeof p.precioTotalBs === 'number') {
      lines.push(
        `${badge} <b>${escapeTelegramHtml(p.proveedor)}</b>: <b>$${formatVe(p.precioTotalUSD)}</b> (<code>${formatVe(p.precioTotalBs, 0)} Bs</code> · <i>${escapeTelegramHtml(pres)}</i>) → <b>$${formatVe(p.precioUnitUSD)}/${unitTag}</b> (<code>${formatVe(p.precioUnitBs, 0)} Bs/${unitTag}</code>)${diffNote}${obsTag}${dateNote}`
      );
    } else {
      const presTag = pres ? ` · <i>${escapeTelegramHtml(pres)}</i>` : '';
      lines.push(
        `${badge} <b>${escapeTelegramHtml(p.proveedor)}</b>: <b>$${formatVe(p.precioUnitUSD)}/${unitTag}</b> (<code>${formatVe(p.precioUnitBs, 0)} Bs</code>${presTag})${diffNote}${obsTag}${dateNote}`
      );
    }
  });

  if (res.proveedores.length === 1) {
    const singleSource =
      res.proveedores[0].fuenteTipo === 'observado'
        ? '<i>Solo tienes este precio anotado (sin compra) por ahora.</i>'
        : '<i>Solo lo has comprado en ese proveedor por ahora.</i>';
    lines.push(singleSource);
  } else if (res.ahorroVsMasCaroPct && res.ahorroVsMasCaroPct >= 1) {
    const extraCount = res.proveedores.length > 4 ? ` (+${res.proveedores.length - 4} más)` : '';
    lines.push(
      `💡 Conviene <b>${escapeTelegramHtml(res.mejorProveedor || '')}</b>: ahorras <b>$${formatVe(res.ahorroVsMasCaroUSD || 0)}/${unitTag}</b> (<b>${res.ahorroVsMasCaroPct}%</b> vs ${escapeTelegramHtml(res.proveedores[res.proveedores.length - 1].proveedor)})${extraCount}.`
    );
  }

  if (res.tendencia90Dias && Math.abs(res.tendencia90Dias.cambioPorcentaje) >= 1) {
    const t = res.tendencia90Dias;
    const arrow = t.cambioPorcentaje > 0 ? '▲' : '▼';
    lines.push(
      `📈 90 días (compras): <b>${arrow} ${Math.abs(t.cambioPorcentaje)}%</b> (${escapeTelegramHtml(t.primeraFecha)} → ${escapeTelegramHtml(t.ultimaFecha)})`
    );
  }

  if (res.historialCompleto && res.historialCompleto.length > 0) {
    lines.push(`📅 <b>Historial completo (${res.historialCompleto.length}):</b>`);
    for (const h of res.historialCompleto.slice(0, 6)) {
      const srcTag = h.fuenteTipo === 'observado' ? ' · <i>anotado</i>' : '';
      const unitStr =
        h.precioUnitUSD && h.unitTag
          ? ` (<code>$${formatVe(h.precioUnitUSD)}/${escapeTelegramHtml(h.unitTag)}</code>)`
          : '';
      lines.push(
        `• ${escapeTelegramHtml(h.fechaDDMMYYYY)} · <b>${escapeTelegramHtml(h.proveedor)}</b> — ${escapeTelegramHtml(h.nombre)} (<i>${escapeTelegramHtml(h.presentacion)}</i>): <b>$${formatVe(h.precioTotalUSD)}</b> / <code>${formatVe(h.precioTotalBs, 0)} Bs</code>${unitStr}${srcTag}`
      );
    }
    if (res.historialCompleto.length > 6) {
      lines.push(`<i>…y ${res.historialCompleto.length - 6} registros anteriores más.</i>`);
    }
  }

  if (res.variantesRelacionadas && res.variantesRelacionadas.length > 0) {
    const relStr = res.variantesRelacionadas
      .slice(0, 3)
      .map(
        (v) =>
          `${escapeTelegramHtml(v.nombre)} (${v.precioResumen}${v.proveedor ? ` en ${escapeTelegramHtml(v.proveedor)}` : ''})`
      )
      .join(' · ');
    lines.push(`💡 <i>Otras variantes: ${relStr}</i>`);
  }

  return lines.slice(0, 15).join('\n').trim();
}

export interface IngredientQueryResult {
  encontrado: boolean;
  necesitaAclaracion?: boolean;
  preguntaAclaracion?: string;
  opcionesAclaracion?: string[];
  opcionesAclaracionDetalle?: PendingClarificationOption[];
  productoBuscado: string;
  productoResuelto?: string;
  familiaResuelta?: string;
  modo: 'costo_historial' | 'ranking_proveedores' | 'solo_observado' | 'no_encontrado' | 'aclaracion';
  unidadNormalizada?: NormalizedUnit;
  unitTag?: 'kg' | 'L' | 'u';
  ventanaDias: number;
  incluyoFueraDeVentana?: boolean;
  totalComprasEnVentana: number;
  ultimaCompra?: {
    fecha: string;
    fechaCorta: string;
    proveedor: string;
    presentacion: string;
    precioTotalUSD: number;
    precioTotalBs: number;
    precioUnitUSD: number;
    precioUnitBs: number;
  };
  mejorHistorico?: {
    fecha: string;
    haceDias: number;
    proveedor: string;
    presentacion: string;
    precioUnitUSD: number;
    precioUnitBs: number;
  };
  veredicto?: {
    diferenciaPct: number;
    diferenciaUSD: number;
    esMasCaraQueMejor: boolean;
  };
  rankingProveedores: Array<{
    proveedor: string;
    precioUnitUSD: number;
    precioUnitBs: number;
    presentacion: string;
    ultimaFecha: string;
    nCompras: number;
    fuenteTipo: 'compra_real' | 'observado';
  }>;
  ahorroMejorVsPeorUSD?: number;
  ahorroMejorVsPeorBs?: number;
  observadosReferencia?: Array<{
    nombre: string;
    proveedor: string;
    presentacion: string;
    precioTotalUSD: number;
    precioTotalBs: number;
    precioUnitUSD?: number;
    precioUnitBs?: number;
    unitTag?: string;
    fecha: string;
  }>;
  variantesRelacionadas?: Array<{
    nombre: string;
    precioResumen: string;
    proveedor?: string;
  }>;
  variantesMismaFamilia?: Array<{
    nombre: string;
    presentacion: string;
    proveedor: string;
    precioTotalUSD: number;
    precioUnitUSD: number;
    precioUnitBs: number;
    unitTag: string;
    fechaCorta: string;
  }>;
  diferenciaVariantesPct?: number;
  esConsultaHistorial?: boolean;
  historialCompras?: Array<{
    fecha: string;
    fechaDDMMYYYY: string;
    proveedor: string;
    nombre: string;
    presentacion: string;
    precioTotalUSD: number;
    precioTotalBs: number;
    precioUnitUSD?: number;
    precioUnitBs?: number;
    unitTag?: string;
    fuenteTipo: 'compra_real' | 'observado';
  }>;
  delegatedSupplierList?: PriceComparisonAdvisorResult;
  tasaDolarBCV: number;
}

function pickIngredientEmoji(name: string): string {
  const n = normalizeText(name || '');
  if (/\bleche\b/.test(n)) return '🥛';
  if (/\bazucar\b/.test(n)) return '🍬';
  if (/\bhuevos?\b/.test(n)) return '🥚';
  if (/\bharina\b/.test(n)) return '🌾';
  if (/\b(mantequilla|margarina)\b/.test(n)) return '🧈';
  if (/\b(cacao|chocolate|nutella)\b/.test(n)) return '🍫';
  if (/\bpina\b/.test(n)) return '🍍';
  if (/\bfresa\b/.test(n)) return '🍓';
  if (/\b(queso|crema|chantilly|ricotta)\b/.test(n)) return '🧀';
  if (/\baceite\b/.test(n)) return '🫒';
  if (/\bmaiz\b/.test(n)) return '🌽';
  if (/\bvainilla\b/.test(n)) return '🌼';
  if (/\bcanela\b/.test(n)) return '🪵';
  return '📦';
}

function formatShortDateDDMM(isoDate: string): string {
  const clean = (isoDate || '').trim();
  const m = clean.match(/^\d{4}-(\d{2})-(\d{2})/);
  if (m) return `${m[2]}/${m[1]}`;
  return clean || 's/f';
}

function formatDaysAgoLabel(days: number): string {
  if (days <= 0) return 'hoy';
  if (days === 1) return 'ayer';
  return `hace ${days} días`;
}

/**
 * TAREA B4-A — Handler "consulta de insumo":
 * Calcula en código todo sobre compras reales (últimos 90 días) + ranking de proveedores +
 * desambiguación cuando hay 2+ variantes distintas sin coincidencia exacta.
 */
export function analyzeIngredientQuery(params: {
  question: string;
  intent: AdvisorIntentResult;
  expenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  usdRate: number;
  todayDate?: string;
  resolvedCandidate?: PendingClarificationOption;
}): IngredientQueryResult {
  const {
    question,
    intent,
    expenses,
    observedPrices = [],
    usdRate,
    todayDate,
    resolvedCandidate,
  } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const refDate = todayDate || getCaracasTodayDate();
  const todayTs = Date.parse(`${refDate.slice(0, 10)}T12:00:00Z`) || Date.now();
  const cutoff90Ts = todayTs - 90 * 24 * 60 * 60 * 1000;
  const normQ = normalizeText(question);

  // Si preguntaron sin insumo por los precios de un proveedor específico ("¿Qué precios tengo en Saturno?")
  if (!resolvedCandidate && intent.proveedorOferta && !intent.producto) {
    const supplierComp = analyzeSupplierPriceComparison({
      question,
      intent,
      expenses,
      observedPrices,
      usdRate: safeUsd,
    });
    if (supplierComp.porProveedor) {
      return {
        encontrado: supplierComp.encontrado,
        productoBuscado: supplierComp.productoConsultado,
        modo: 'ranking_proveedores',
        ventanaDias: 90,
        totalComprasEnVentana: 0,
        rankingProveedores: [],
        delegatedSupplierList: supplierComp,
        tasaDolarBCV: safeUsd,
      };
    }
  }

  const productoBuscado =
    resolvedCandidate?.nombre ||
    cleanProductSearchHint(question, intent.producto) ||
    'insumo';
  const normTarget = normalizarProducto(productoBuscado);
  const normPhraseTarget = normalizeFuzzyText(productoBuscado);
  const queryFamilyTokens = extractProductFamilyTokens(productoBuscado);
  const esConsultaHistorial = isPriceHistoryLookupQuestion(normQ);

  const isSupplierRankingQuery =
    !esConsultaHistorial &&
    /\b(donde\s+(?:compro|compre|comprar|conviene|consigo|esta\s+mas\s+barat[oa])|mas\s+barat[oa]|ranking|donde\s+me\s+conviene|quien\s+tiene.*barat[oa])\b/.test(
      normQ
    );

  type NormalizedExpenseRecord = {
    exp: ExpenseItem;
    ts: number;
    productKey: string;
    familyKey: string;
    familyDisplay: string;
    similarityScore: number;
    exactFamilyMatch: boolean;
    displayName: string;
    proveedor: string;
    hasValidSupplier: boolean;
    supplierKey: string;
    presentacion: string;
    totalBs: number;
    totalUSD: number;
    unitRes: ReturnType<typeof precioUnitario>;
  };

  const resolvedFamilyKey = resolvedCandidate?.key
    ? extractProductFamilyKey(resolvedCandidate.key) || resolvedCandidate.key
    : resolvedCandidate
    ? extractProductFamilyKey(resolvedCandidate.nombre)
    : '';

  const allMatchingRecords: NormalizedExpenseRecord[] = [];
  for (const exp of expenses || []) {
    if (!exp || !exp.nombre || (exp.costoBs <= 0 && exp.costoUSD <= 0)) continue;
    const productKey = normalizarProducto(exp.nombre);
    const familyKey = extractProductFamilyKey(exp.nombre) || productKey;
    if (!productKey && !familyKey) continue;

    let similarityScore = 0;
    let exactFamilyMatch = false;

    if (resolvedCandidate) {
      const idMatch = resolvedCandidate.id && exp.id === resolvedCandidate.id;
      const keyMatch =
        Boolean(resolvedFamilyKey) &&
        (familyKey === resolvedFamilyKey || productKey === normalizarProducto(resolvedCandidate.nombre));
      if (!idMatch && !keyMatch) continue;
      similarityScore = 1;
      exactFamilyMatch = true;
    } else {
      const fuzzy = scoreFuzzyProductSimilarity(productoBuscado, exp.nombre);
      similarityScore = fuzzy.score;
      const normExpPhrase = normalizeFuzzyText(exp.nombre);
      const hasPhraseMatch =
        Boolean(normPhraseTarget) &&
        normPhraseTarget.length >= 5 &&
        normExpPhrase.includes(normPhraseTarget);
      if (hasPhraseMatch && queryFamilyTokens.length >= 2) {
        similarityScore = Math.max(similarityScore, 0.9);
      }
      exactFamilyMatch = fuzzy.exactFamilyMatch || productKey === normTarget;
      if (similarityScore < FUZZY_SIMILARITY_THRESHOLD && !hasPhraseMatch) continue;
    }

    const ts = Date.parse(`${(exp.fecha || '').slice(0, 10)}T12:00:00Z`) || exp.createdAt || 0;
    const rawProv = (exp.proveedor || '').trim();
    const hasValidSupplier =
      rawProv.length > 0 && !/^(?:sin proveedor|n\/a|na)$/i.test(rawProv);
    const totalBs = exp.costoBs > 0 ? exp.costoBs : exp.costoUSD * safeUsd;
    const totalUSD = exp.costoUSD > 0 ? exp.costoUSD : totalBs / safeUsd;

    allMatchingRecords.push({
      exp,
      ts,
      productKey: productKey || familyKey,
      familyKey: familyKey || productKey,
      familyDisplay: extractProductFamilyDisplay(exp.nombre),
      similarityScore,
      exactFamilyMatch,
      displayName: exp.nombre.trim(),
      proveedor: hasValidSupplier ? rawProv : 'Sin proveedor',
      hasValidSupplier,
      supplierKey: hasValidSupplier ? normalizeText(rawProv) : 'sin_proveedor',
      presentacion: buildPresentationLabel(
        exp.cantidad,
        exp.unidad,
        exp.pesoOContenido,
        exp.nombre
      ),
      totalBs,
      totalUSD,
      unitRes: precioUnitario(exp),
    });
  }

  type VariantSubBucket = {
    key: string;
    displayName: string;
    records90: NormalizedExpenseRecord[];
    recordsAll: NormalizedExpenseRecord[];
  };

  type FamilyBucket = {
    familyKey: string;
    familyDisplay: string;
    exactFamilyMatch: boolean;
    score: number;
    records90: NormalizedExpenseRecord[];
    recordsAll: NormalizedExpenseRecord[];
    units: Set<NormalizedUnit>;
    variants: Map<string, VariantSubBucket>;
  };

  const familiesMap = new Map<string, FamilyBucket>();
  for (const rec of allMatchingRecords) {
    let fam = familiesMap.get(rec.familyKey);
    if (!fam) {
      fam = {
        familyKey: rec.familyKey,
        familyDisplay: rec.familyDisplay || rec.displayName,
        exactFamilyMatch: rec.exactFamilyMatch,
        score: rec.similarityScore,
        records90: [],
        recordsAll: [],
        units: new Set<NormalizedUnit>(),
        variants: new Map<string, VariantSubBucket>(),
      };
      familiesMap.set(rec.familyKey, fam);
    } else {
      fam.exactFamilyMatch = fam.exactFamilyMatch || rec.exactFamilyMatch;
      fam.score = Math.max(fam.score, rec.similarityScore);
    }
    fam.recordsAll.push(rec);
    if (rec.ts >= cutoff90Ts) {
      fam.records90.push(rec);
    }
    if (rec.unitRes) {
      fam.units.add(rec.unitRes.unidad);
    }

    const variantKey = normalizeText(`${rec.displayName}|${rec.presentacion}`);
    let vb = fam.variants.get(variantKey);
    if (!vb) {
      vb = {
        key: variantKey,
        displayName: rec.displayName,
        records90: [],
        recordsAll: [],
      };
      fam.variants.set(variantKey, vb);
    }
    vb.recordsAll.push(rec);
    if (rec.ts >= cutoff90Ts) {
      vb.records90.push(rec);
    }
  }

  for (const fam of familiesMap.values()) {
    fam.recordsAll.sort((a, b) => b.ts - a.ts || (b.exp.createdAt || 0) - (a.exp.createdAt || 0));
    fam.records90.sort((a, b) => b.ts - a.ts || (b.exp.createdAt || 0) - (a.exp.createdAt || 0));
    fam.familyDisplay = extractProductFamilyDisplay(fam.recordsAll[0]?.displayName || fam.familyDisplay);
    for (const vb of fam.variants.values()) {
      vb.recordsAll.sort((a, b) => b.ts - a.ts || (b.exp.createdAt || 0) - (a.exp.createdAt || 0));
      vb.records90.sort((a, b) => b.ts - a.ts || (b.exp.createdAt || 0) - (a.exp.createdAt || 0));
    }
  }

  const families = Array.from(familiesMap.values()).sort(
    (a, b) =>
      Number(b.exactFamilyMatch) - Number(a.exactFamilyMatch) ||
      b.score - a.score ||
      b.records90.length - a.records90.length ||
      b.recordsAll.length - a.recordsAll.length
  );

  // Filtrar también precios observados relacionados (sin compra)
  const matchingObserved = (observedPrices || [])
    .filter((obs) => {
      if (!obs?.nombre) return false;
      if (resolvedCandidate) {
        const obsFam = extractProductFamilyKey(obs.nombre);
        return (
          (resolvedCandidate.id && obs.id === resolvedCandidate.id) ||
          (Boolean(resolvedFamilyKey) && obsFam === resolvedFamilyKey) ||
          normalizarProducto(obs.nombre) === normalizarProducto(resolvedCandidate.nombre)
        );
      }
      const fuzzy = scoreFuzzyProductSimilarity(productoBuscado, obs.nombre);
      const normObsPhrase = normalizeFuzzyText(obs.nombre);
      const hasPhraseMatch =
        Boolean(normPhraseTarget) &&
        normPhraseTarget.length >= 5 &&
        normObsPhrase.includes(normPhraseTarget);
      return fuzzy.score >= FUZZY_SIMILARITY_THRESHOLD || hasPhraseMatch;
    })
    .map((obs) => {
      const up = calcularPrecioUnitarioObservado(obs);
      const totalBs = obs.precioBs > 0 ? obs.precioBs : obs.precioUSD * safeUsd;
      const totalUSD = obs.precioUSD > 0 ? obs.precioUSD : totalBs / safeUsd;
      const unitTag = up?.unidad === 'litro' ? 'L' : up?.unidad === 'unidad' ? 'u' : up ? 'kg' : undefined;
      const fuzzy = scoreFuzzyProductSimilarity(productoBuscado, obs.nombre);
      const hasPhraseMatch =
        Boolean(normPhraseTarget) &&
        normPhraseTarget.length >= 5 &&
        normalizeFuzzyText(obs.nombre).includes(normPhraseTarget);
      const ts = Date.parse(`${(obs.fecha || '').slice(0, 10)}T12:00:00Z`) || obs.createdAt || 0;
      return {
        obs,
        ts,
        familyKey: extractProductFamilyKey(obs.nombre) || normalizarProducto(obs.nombre),
        familyDisplay: extractProductFamilyDisplay(obs.nombre),
        score: hasPhraseMatch && queryFamilyTokens.length >= 2 ? Math.max(fuzzy.score, 0.9) : fuzzy.score,
        exact: fuzzy.exactFamilyMatch,
        allQueryTokensMatched:
          queryFamilyTokens.length > 0 && fuzzy.matchedTokens === queryFamilyTokens.length,
        unitRes: up,
        unitTag,
        totalBs,
        totalUSD,
        presentacion: buildPresentationLabel(obs.cantidad, obs.unidad, obs.pesoOContenido, obs.nombre),
      };
    })
    .sort((a, b) => b.ts - a.ts || Number(b.exact) - Number(a.exact) || b.score - a.score);

  if (families.length === 0) {
    if (matchingObserved.length > 0) {
      const obsFamilyMap = new Map<string, typeof matchingObserved>();
      for (const item of matchingObserved) {
        const arr = obsFamilyMap.get(item.familyKey) || [];
        arr.push(item);
        obsFamilyMap.set(item.familyKey, arr);
      }
      const obsFamilies = Array.from(obsFamilyMap.entries())
        .map(([fKey, items]) => ({
          familyKey: fKey,
          familyDisplay: items[0].familyDisplay || items[0].obs.nombre,
          exact: items.some((i) => i.exact),
          allQueryTokensMatched: items.every((i) => i.allQueryTokensMatched),
          score: Math.max(...items.map((i) => i.score)),
          items,
        }))
        .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);

      const aggregateObservedForHistory =
        esConsultaHistorial ||
        (queryFamilyTokens.length >= 2 &&
          obsFamilies.every((f) => f.allQueryTokensMatched));

      const exactObsFam = obsFamilies.find((f) => f.exact);
      if (
        !resolvedCandidate &&
        !exactObsFam &&
        !aggregateObservedForHistory &&
        obsFamilies.length >= 2
      ) {
        const topScore = obsFamilies[0].score;
        const secondScore = obsFamilies[1].score;
        if (topScore - secondScore < 0.16) {
          const candidates = obsFamilies.slice(0, 4);
          const opcionesDetalle: PendingClarificationOption[] = candidates.map((c) => {
            const first = c.items[0];
            return {
              id: first.obs.id,
              nombre: c.familyDisplay,
              tipo: 'insumo',
              key: c.familyKey,
              metadata: {
                precioUnitUSD: first.unitRes
                  ? Number((first.unitRes.precioUSD > 0 ? first.unitRes.precioUSD : first.unitRes.precioBs / safeUsd).toFixed(2))
                  : undefined,
                unitTag: first.unitTag,
                proveedor: first.obs.proveedor,
              },
            };
          });
          const names = opcionesDetalle.map((o) => o.nombre);
          const preguntaAclaracion =
            names.length === 2
              ? `¿Te refieres a <b>${escapeTelegramHtml(names[0])}</b> o <b>${escapeTelegramHtml(names[1])}</b>?`
              : `Tengo varias opciones para <b>${escapeTelegramHtml(productoBuscado)}</b>. ¿Cuál quieres revisar?`;

          return {
            encontrado: false,
            necesitaAclaracion: true,
            preguntaAclaracion,
            opcionesAclaracion: names,
            opcionesAclaracionDetalle: opcionesDetalle,
            productoBuscado,
            modo: 'aclaracion',
            ventanaDias: 90,
            totalComprasEnVentana: 0,
            rankingProveedores: [],
            tasaDolarBCV: safeUsd,
          };
        }
      }

      const chosenObsItems = aggregateObservedForHistory
        ? matchingObserved
        : (exactObsFam || obsFamilies[0]).items;
      const obsRows = chosenObsItems.slice(0, 10).map((o) => ({
        nombre: o.obs.nombre,
        proveedor: o.obs.proveedor,
        presentacion: o.presentacion,
        precioTotalUSD: Number(o.totalUSD.toFixed(2)),
        precioTotalBs: Math.round(o.totalBs),
        precioUnitUSD: o.unitRes
          ? Number((o.unitRes.precioUSD > 0 ? o.unitRes.precioUSD : o.unitRes.precioBs / safeUsd).toFixed(2))
          : undefined,
        precioUnitBs: o.unitRes ? Number(o.unitRes.precioBs.toFixed(2)) : undefined,
        unitTag: o.unitTag,
        fecha: o.obs.fecha || '',
      }));

      return {
        encontrado: true,
        productoBuscado,
        productoResuelto: aggregateObservedForHistory
          ? productoBuscado
          : (exactObsFam || obsFamilies[0]).familyDisplay,
        familiaResuelta: (exactObsFam || obsFamilies[0]).familyKey,
        modo: 'solo_observado',
        esConsultaHistorial: aggregateObservedForHistory,
        ventanaDias: 90,
        totalComprasEnVentana: 0,
        rankingProveedores: chosenObsItems
          .filter((o) => o.unitRes)
          .slice(0, 6)
          .map((o) => ({
            proveedor: o.obs.proveedor,
            precioUnitUSD: Number(
              (o.unitRes!.precioUSD > 0 ? o.unitRes!.precioUSD : o.unitRes!.precioBs / safeUsd).toFixed(2)
            ),
            precioUnitBs: Number(o.unitRes!.precioBs.toFixed(2)),
            presentacion: o.presentacion,
            ultimaFecha: o.obs.fecha || '',
            nCompras: 0,
            fuenteTipo: 'observado' as const,
          })),
        observadosReferencia: obsRows,
        historialCompras: obsRows.map((o) => ({
          fecha: o.fecha,
          fechaDDMMYYYY: formatFullDateDDMMYYYY(o.fecha),
          proveedor: o.proveedor,
          nombre: o.nombre,
          presentacion: o.presentacion,
          precioTotalUSD: o.precioTotalUSD,
          precioTotalBs: o.precioTotalBs,
          precioUnitUSD: o.precioUnitUSD,
          precioUnitBs: o.precioUnitBs,
          unitTag: o.unitTag,
          fuenteTipo: 'observado' as const,
        })),
        tasaDolarBCV: safeUsd,
      };
    }

    return {
      encontrado: false,
      productoBuscado,
      modo: 'no_encontrado',
      ventanaDias: 90,
      totalComprasEnVentana: 0,
      rankingProveedores: [],
      tasaDolarBCV: safeUsd,
    };
  }

  // Paso 1: Desambiguación SOLO entre FAMILIAS distintas (y nunca en búsquedas de historial completo o frases multi-palabra coincidentes)
  const exactFamily = families.find((f) => f.exactFamilyMatch);
  let chosenFamily = exactFamily || families[0];

  const allFamiliesShareQueryPhrase =
    queryFamilyTokens.length >= 2 &&
    families.every(
      (f) =>
        scoreFuzzyProductSimilarity(productoBuscado, f.familyDisplay).matchedTokens ===
        queryFamilyTokens.length
    );

  const shouldAggregateMultipleFamilies =
    !resolvedCandidate &&
    !exactFamily &&
    families.length >= 2 &&
    (esConsultaHistorial || allFamiliesShareQueryPhrase);

  if (!resolvedCandidate && !exactFamily && !shouldAggregateMultipleFamilies && families.length >= 2) {
    const topScore = families[0].score;
    const closeDistinctFamilies = families
      .filter((f) => f.score >= FUZZY_SIMILARITY_THRESHOLD && topScore - f.score < 0.16)
      .slice(0, 4);

    if (closeDistinctFamilies.length >= 2) {
      const opcionesDetalle: PendingClarificationOption[] = closeDistinctFamilies.map((f) => {
        const latest = f.recordsAll[0] || f.records90[0];
        const uTag =
          latest.unitRes?.unidad === 'litro'
            ? 'L'
            : latest.unitRes?.unidad === 'unidad'
            ? 'u'
            : latest.unitRes
            ? 'kg'
            : undefined;
        const unitUSD = latest.unitRes
          ? Number(
              (latest.unitRes.precioUSD > 0
                ? latest.unitRes.precioUSD
                : latest.unitRes.precioBs / safeUsd
              ).toFixed(2)
            )
          : undefined;
        return {
          id: latest.exp.id,
          nombre: f.familyDisplay,
          tipo: 'insumo',
          key: f.familyKey,
          metadata: {
            precioUnitUSD: unitUSD,
            unitTag: uTag,
            proveedor: latest.hasValidSupplier ? latest.proveedor : undefined,
          },
        };
      });

      const names = opcionesDetalle.map((o) => o.nombre);
      const hasLiquid =
        names.some((n) => /\b(liquida|entera|fresca)\b/i.test(n)) ||
        closeDistinctFamilies.some((f) => f.units.has('litro'));
      const hasPowder = names.some((n) => /\bpolvo\b/i.test(n));

      let preguntaAclaracion = '';
      if (names.length === 2 && /\bleche\b/i.test(normTarget) && hasLiquid && hasPowder) {
        preguntaAclaracion = '¿Leche líquida o leche en polvo?';
      } else if (names.length === 2) {
        preguntaAclaracion = `¿Te refieres a <b>${escapeTelegramHtml(names[0])}</b> o <b>${escapeTelegramHtml(names[1])}</b>?`;
      } else {
        preguntaAclaracion = `Tengo varias opciones para <b>${escapeTelegramHtml(productoBuscado)}</b>. ¿Cuál quieres revisar?`;
      }

      return {
        encontrado: false,
        necesitaAclaracion: true,
        preguntaAclaracion,
        opcionesAclaracion: names,
        opcionesAclaracionDetalle: opcionesDetalle,
        productoBuscado,
        modo: 'aclaracion',
        ventanaDias: 90,
        totalComprasEnVentana: 0,
        rankingProveedores: [],
        tasaDolarBCV: safeUsd,
      };
    }
  }

  // Otras familias relacionadas (cuando se resolvió una sola familia)
  const otherFamilies = shouldAggregateMultipleFamilies
    ? []
    : families.filter((f) => f.familyKey !== chosenFamily.familyKey).slice(0, 3);
  const variantesRelacionadas = otherFamilies
    .map((f) => {
      const latest = f.recordsAll[0] || f.records90[0];
      if (!latest) return null;
      const uTag =
        latest.unitRes?.unidad === 'litro'
          ? 'L'
          : latest.unitRes?.unidad === 'unidad'
          ? 'u'
          : latest.unitRes
          ? 'kg'
          : undefined;
      const unitUSD = latest.unitRes
        ? latest.unitRes.precioUSD > 0
          ? latest.unitRes.precioUSD
          : latest.unitRes.precioBs / safeUsd
        : undefined;
      return {
        nombre: f.familyDisplay,
        proveedor: latest.hasValidSupplier ? latest.proveedor : undefined,
        precioResumen:
          unitUSD && uTag
            ? `$${formatVe(unitUSD)}/${uTag} (${latest.presentacion})`
            : `$${formatVe(latest.totalUSD)} (${latest.presentacion})`,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const aggregatedFamilies = shouldAggregateMultipleFamilies
    ? (esConsultaHistorial
        ? families.filter(
            (f) =>
              f.exactFamilyMatch ||
              f.score >= FUZZY_SIMILARITY_THRESHOLD ||
              scoreFuzzyProductSimilarity(productoBuscado, f.familyDisplay).matchedTokens ===
                queryFamilyTokens.length
          )
        : families.filter(
            (f) =>
              scoreFuzzyProductSimilarity(productoBuscado, f.familyDisplay).matchedTokens ===
              queryFamilyTokens.length
          ))
    : [chosenFamily];

  const activeFamilies = aggregatedFamilies.length > 0 ? aggregatedFamilies : [chosenFamily];
  const mergedRecordsAll = activeFamilies
    .flatMap((f) => f.recordsAll)
    .sort((a, b) => b.ts - a.ts || (b.exp.createdAt || 0) - (a.exp.createdAt || 0));
  const mergedRecords90 = mergedRecordsAll.filter((r) => r.ts >= cutoff90Ts);
  const mergedVariants = new Map<string, VariantSubBucket>();
  for (const f of activeFamilies) {
    for (const [vk, vb] of f.variants.entries()) {
      if (!mergedVariants.has(vk)) mergedVariants.set(vk, vb);
    }
  }

  const chosenBucket = {
    key: normalizarProducto(chosenFamily.familyDisplay) || chosenFamily.familyKey,
    displayName:
      shouldAggregateMultipleFamilies && activeFamilies.length >= 2
        ? productoBuscado
        : chosenFamily.familyDisplay,
    records90: mergedRecords90,
    recordsAll: mergedRecordsAll,
    variants: mergedVariants,
  };

  // Paso 2: Historial COMPLETO (todos los meses registrados, sin descartar compras anteriores a 90 días)
  const incluyoFueraDeVentana = chosenBucket.recordsAll.some((r) => r.ts > 0 && r.ts < cutoff90Ts);
  const rawWindowRecords = chosenBucket.recordsAll;

  // Normalizar unidades: determinar unidad dominante para comparar en la MISMA unidad (para ranking y veredicto)
  const parsedWindow = rawWindowRecords.filter((r) => Boolean(r.unitRes));
  let dominantUnit: NormalizedUnit | undefined;
  if (parsedWindow.length > 0) {
    const counts: Record<NormalizedUnit, number> = { kg: 0, litro: 0, unidad: 0 };
    for (const r of parsedWindow) {
      counts[r.unitRes!.unidad] += 1;
    }
    dominantUnit = (['kg', 'litro', 'unidad'] as NormalizedUnit[]).sort(
      (a, b) => counts[b] - counts[a]
    )[0];
  }

  const comparableRecords = dominantUnit
    ? parsedWindow.filter((r) => r.unitRes!.unidad === dominantUnit)
    : rawWindowRecords;

  const workingRecords = comparableRecords.length > 0 ? comparableRecords : rawWindowRecords;
  const newestFirst = [...workingRecords].sort(
    (a, b) => b.ts - a.ts || (b.exp.createdAt || 0) - (a.exp.createdAt || 0)
  );
  const allHistoryNewestFirst = [...rawWindowRecords].sort(
    (a, b) => b.ts - a.ts || (b.exp.createdAt || 0) - (a.exp.createdAt || 0)
  );
  const latestRec = newestFirst[0];

  const getUnitUSD = (rec: NormalizedExpenseRecord): number => {
    if (rec.unitRes) {
      return rec.unitRes.precioUSD > 0 ? rec.unitRes.precioUSD : rec.unitRes.precioBs / safeUsd;
    }
    return rec.totalUSD;
  };
  const getUnitBs = (rec: NormalizedExpenseRecord): number => {
    return rec.unitRes ? rec.unitRes.precioBs : rec.totalBs;
  };

  const cheapestRec = [...newestFirst].sort((a, b) => {
    const diff = getUnitBs(a) - getUnitBs(b);
    if (Math.abs(diff) > 0.01) return diff;
    return b.ts - a.ts;
  })[0];

  const latestUnitUSD = Number(getUnitUSD(latestRec).toFixed(2));
  const latestUnitBs = Number(getUnitBs(latestRec).toFixed(2));
  const bestUnitUSD = Number(getUnitUSD(cheapestRec).toFixed(2));
  const bestUnitBs = Number(getUnitBs(cheapestRec).toFixed(2));
  const haceDias = Math.max(0, Math.round((todayTs - cheapestRec.ts) / (24 * 60 * 60 * 1000)));
  const diffPct =
    bestUnitBs > 0 ? Number((((latestUnitBs - bestUnitBs) / bestUnitBs) * 100).toFixed(1)) : 0;
  const diffUSD = Number((latestUnitUSD - bestUnitUSD).toFixed(2));

  // Paso 2d: Ranking de proveedores (último precio por proveedor + nCompras sobre todo el historial)
  const supplierMap = new Map<
    string,
    {
      latest: NormalizedExpenseRecord;
      nCompras: number;
    }
  >();

  for (const rec of newestFirst) {
    if (!rec.hasValidSupplier) continue;
    const prev = supplierMap.get(rec.supplierKey);
    if (!prev) {
      supplierMap.set(rec.supplierKey, { latest: rec, nCompras: 1 });
    } else {
      prev.nCompras += 1;
    }
  }

  const rankingProveedores: IngredientQueryResult['rankingProveedores'] = Array.from(
    supplierMap.values()
  ).map(({ latest, nCompras }) => ({
    proveedor: latest.proveedor,
    precioUnitUSD: Number(getUnitUSD(latest).toFixed(2)),
    precioUnitBs: Number(getUnitBs(latest).toFixed(2)),
    presentacion: latest.presentacion,
    ultimaFecha: latest.exp.fecha || '',
    nCompras,
    fuenteTipo: 'compra_real',
  }));

  // Agregar precios anotados sin compra para proveedores / historial completo
  const obsSameBucket = shouldAggregateMultipleFamilies || esConsultaHistorial
    ? matchingObserved.filter(
        (o) =>
          o.allQueryTokensMatched ||
          activeFamilies.some((f) => f.familyKey === o.familyKey)
      )
    : matchingObserved.filter(
        (o) =>
          normalizarProducto(o.obs.nombre) === chosenBucket.key ||
          o.familyKey === chosenFamily.familyKey
      );
  const obsRefList: NonNullable<IngredientQueryResult['observadosReferencia']> = [];
  for (const o of obsSameBucket) {
    const supKey = normalizeText(o.obs.proveedor || '');
    obsRefList.push({
      nombre: o.obs.nombre,
      proveedor: o.obs.proveedor,
      presentacion: o.presentacion,
      precioTotalUSD: Number(o.totalUSD.toFixed(2)),
      precioTotalBs: Math.round(o.totalBs),
      precioUnitUSD: o.unitRes
        ? Number((o.unitRes.precioUSD > 0 ? o.unitRes.precioUSD : o.unitRes.precioBs / safeUsd).toFixed(2))
        : undefined,
      precioUnitBs: o.unitRes ? Number(o.unitRes.precioBs.toFixed(2)) : undefined,
      unitTag: o.unitTag,
      fecha: o.obs.fecha || '',
    });

    if (
      supKey &&
      !supplierMap.has(supKey) &&
      o.unitRes &&
      (!dominantUnit || o.unitRes.unidad === dominantUnit) &&
      !rankingProveedores.some((r) => normalizeText(r.proveedor) === supKey)
    ) {
      rankingProveedores.push({
        proveedor: o.obs.proveedor.trim(),
        precioUnitUSD: Number(
          (o.unitRes.precioUSD > 0 ? o.unitRes.precioUSD : o.unitRes.precioBs / safeUsd).toFixed(2)
        ),
        precioUnitBs: Number(o.unitRes.precioBs.toFixed(2)),
        presentacion: o.presentacion,
        ultimaFecha: o.obs.fecha || '',
        nCompras: 0,
        fuenteTipo: 'observado',
      });
    }
  }

  rankingProveedores.sort((a, b) => a.precioUnitBs - b.precioUnitBs);

  const ahorroMejorVsPeorUSD =
    rankingProveedores.length >= 2
      ? Number(
          Math.max(
            0,
            rankingProveedores[rankingProveedores.length - 1].precioUnitUSD -
              rankingProveedores[0].precioUnitUSD
          ).toFixed(2)
        )
      : undefined;
  const ahorroMejorVsPeorBs =
    rankingProveedores.length >= 2
      ? Math.round(
          Math.max(
            0,
            rankingProveedores[rankingProveedores.length - 1].precioUnitBs -
              rankingProveedores[0].precioUnitBs
          )
        )
      : undefined;

  const unitTag: 'kg' | 'L' | 'u' = dominantUnit
    ? dominantUnit === 'litro'
      ? 'L'
      : dominantUnit === 'unidad'
      ? 'u'
      : 'kg'
    : 'u';

  // Detectar variantes dentro de la MISMA familia cuyos precios unitarios difieren > 15%
  let variantesMismaFamilia: IngredientQueryResult['variantesMismaFamilia'] = undefined;
  let diferenciaVariantesPct: number | undefined = undefined;
  if (chosenBucket.variants.size >= 2) {
    const variantEntries = Array.from(chosenBucket.variants.values())
      .map((vb) => {
        const pool = vb.recordsAll.length > 0 ? vb.recordsAll : vb.records90;
        const rec = dominantUnit
          ? pool.find((r) => r.unitRes?.unidad === dominantUnit) || pool[0]
          : pool[0];
        if (!rec) return null;
        return {
          nombre: vb.displayName,
          presentacion: rec.presentacion,
          proveedor: rec.proveedor,
          precioTotalUSD: Number(rec.totalUSD.toFixed(2)),
          precioUnitUSD: Number(getUnitUSD(rec).toFixed(2)),
          precioUnitBs: Number(getUnitBs(rec).toFixed(2)),
          unitTag,
          fechaCorta: formatShortDateDDMM(rec.exp.fecha || ''),
        };
      })
      .filter((v): v is NonNullable<typeof v> => Boolean(v));

    if (variantEntries.length >= 2) {
      const sortedByUnit = [...variantEntries].sort((a, b) => a.precioUnitUSD - b.precioUnitUSD);
      const minP = sortedByUnit[0].precioUnitUSD;
      const maxP = sortedByUnit[sortedByUnit.length - 1].precioUnitUSD;
      if (minP > 0 && (maxP - minP) / minP > 0.15) {
        variantesMismaFamilia = sortedByUnit;
        diferenciaVariantesPct = Number((((maxP - minP) / minP) * 100).toFixed(1));
      }
    }
  }

  // Historial cronológico completo (todas las marcas/meses + precios observados anotados)
  const historialCompras: NonNullable<IngredientQueryResult['historialCompras']> = [
    ...allHistoryNewestFirst.map((rec) => {
      const rUnitTag = rec.unitRes
        ? rec.unitRes.unidad === 'litro'
          ? 'L'
          : rec.unitRes.unidad === 'unidad'
          ? 'u'
          : 'kg'
        : undefined;
      return {
        ts: rec.ts,
        fecha: rec.exp.fecha || '',
        fechaDDMMYYYY: formatFullDateDDMMYYYY(rec.exp.fecha || ''),
        proveedor: rec.proveedor,
        nombre: rec.displayName,
        presentacion: rec.presentacion,
        precioTotalUSD: Number(rec.totalUSD.toFixed(2)),
        precioTotalBs: Math.round(rec.totalBs),
        precioUnitUSD: rec.unitRes ? Number(getUnitUSD(rec).toFixed(2)) : undefined,
        precioUnitBs: rec.unitRes ? Number(getUnitBs(rec).toFixed(2)) : undefined,
        unitTag: rUnitTag,
        fuenteTipo: 'compra_real' as const,
      };
    }),
    ...obsSameBucket.map((o) => ({
      ts: o.ts,
      fecha: o.obs.fecha || '',
      fechaDDMMYYYY: formatFullDateDDMMYYYY(o.obs.fecha || ''),
      proveedor: o.obs.proveedor?.trim() || 'Sin proveedor',
      nombre: o.obs.nombre,
      presentacion: o.presentacion,
      precioTotalUSD: Number(o.totalUSD.toFixed(2)),
      precioTotalBs: Math.round(o.totalBs),
      precioUnitUSD: o.unitRes
        ? Number((o.unitRes.precioUSD > 0 ? o.unitRes.precioUSD : o.unitRes.precioBs / safeUsd).toFixed(2))
        : undefined,
      precioUnitBs: o.unitRes ? Number(o.unitRes.precioBs.toFixed(2)) : undefined,
      unitTag: o.unitTag,
      fuenteTipo: 'observado' as const,
    })),
  ]
    .sort((a, b) => b.ts - a.ts)
    .map(({ ts: _ts, ...rest }) => rest);

  return {
    encontrado: true,
    productoBuscado,
    productoResuelto: chosenBucket.displayName,
    familiaResuelta: chosenFamily.familyKey,
    modo: isSupplierRankingQuery ? 'ranking_proveedores' : 'costo_historial',
    esConsultaHistorial:
      esConsultaHistorial || (shouldAggregateMultipleFamilies && activeFamilies.length >= 2),
    unidadNormalizada: dominantUnit || 'unidad',
    unitTag,
    ventanaDias: 90,
    incluyoFueraDeVentana,
    totalComprasEnVentana: newestFirst.length,
    ultimaCompra: {
      fecha: latestRec.exp.fecha || '',
      fechaCorta: formatShortDateDDMM(latestRec.exp.fecha || ''),
      proveedor: latestRec.proveedor,
      presentacion: latestRec.presentacion,
      precioTotalUSD: Number(latestRec.totalUSD.toFixed(2)),
      precioTotalBs: Math.round(latestRec.totalBs),
      precioUnitUSD: latestUnitUSD,
      precioUnitBs: latestUnitBs,
    },
    mejorHistorico: {
      fecha: cheapestRec.exp.fecha || '',
      haceDias,
      proveedor: cheapestRec.proveedor,
      presentacion: cheapestRec.presentacion,
      precioUnitUSD: bestUnitUSD,
      precioUnitBs: bestUnitBs,
    },
    veredicto: {
      diferenciaPct: diffPct,
      diferenciaUSD: diffUSD,
      esMasCaraQueMejor: diffPct >= 0.5,
    },
    rankingProveedores,
    ahorroMejorVsPeorUSD,
    ahorroMejorVsPeorBs,
    observadosReferencia: obsRefList.length > 0 ? obsRefList.slice(0, 4) : undefined,
    variantesRelacionadas: variantesRelacionadas.length > 0 ? variantesRelacionadas : undefined,
    variantesMismaFamilia,
    diferenciaVariantesPct,
    historialCompras,
    tasaDolarBCV: safeUsd,
  };
}

export function formatIngredientQueryHtml(res: IngredientQueryResult): string {
  if (res.delegatedSupplierList) {
    return formatSupplierComparisonHtml(res.delegatedSupplierList);
  }

  if (res.necesitaAclaracion && res.preguntaAclaracion) {
    return `🤔 ${res.preguntaAclaracion}`;
  }

  if (!res.encontrado) {
    return (
      `🔍 No tengo compras registradas de <b>${escapeTelegramHtml(res.productoBuscado)}</b>. ` +
      `Regístralo (foto de factura o mensaje de gasto) y te lo comparo desde la primera compra.`
    );
  }

  const title = res.productoResuelto || res.productoBuscado;
  const emoji = pickIngredientEmoji(title);
  const unitSuffix = res.unitTag ? `/${res.unitTag}` : '';

  if (res.modo === 'solo_observado' && res.observadosReferencia?.length) {
    const items =
      res.esConsultaHistorial && res.historialCompras?.length
        ? res.historialCompras
        : res.observadosReferencia.map((o) => ({
            ...o,
            fechaDDMMYYYY: formatFullDateDDMMYYYY(o.fecha),
            fuenteTipo: 'observado' as const,
          }));
    const lines: string[] = [
      `${emoji} <b>${escapeTelegramHtml(title)}</b> — solo precios anotados (${items.length}):`,
    ];
    for (const item of items.slice(0, res.esConsultaHistorial ? 10 : 4)) {
      const unitPart =
        item.precioUnitUSD && item.unitTag
          ? ` (<b>$${formatVe(item.precioUnitUSD)}/${escapeTelegramHtml(item.unitTag)}</b>)`
          : '';
      const dateStr = res.esConsultaHistorial
        ? formatFullDateDDMMYYYY(item.fecha)
        : formatShortDateDDMM(item.fecha);
      lines.push(
        `• ${escapeTelegramHtml(dateStr)} · <b>${escapeTelegramHtml(item.proveedor)}</b> — ${escapeTelegramHtml(item.nombre)} (<i>${escapeTelegramHtml(item.presentacion)}</i>): <b>$${formatVe(item.precioTotalUSD)}</b> / <code>${formatVe(item.precioTotalBs, 0)} Bs</code>${unitPart}`
      );
    }
    if (res.esConsultaHistorial && items.length > 10) {
      lines.push(`<i>…y ${items.length - 10} registros más en tu historial.</i>`);
    }
    return lines.slice(0, res.esConsultaHistorial ? 14 : 6).join('\n').trim();
  }

  if (res.modo === 'ranking_proveedores' && res.rankingProveedores.length > 0) {
    const lines: string[] = [
      `${emoji} <b>${escapeTelegramHtml(title)}</b> — dónde te conviene:`,
    ];
    const shown = res.rankingProveedores.slice(0, 4);
    shown.forEach((p, idx) => {
      const unitStr = unitSuffix
        ? `<b>$${formatVe(p.precioUnitUSD)}${unitSuffix}</b> (<code>${formatVe(p.precioUnitBs, 0)} Bs${unitSuffix}</code>`
        : `<b>$${formatVe(p.precioUnitUSD)}</b> (<code>${formatVe(p.precioUnitBs, 0)} Bs</code>`;
      const presStr = p.presentacion ? ` · <i>${escapeTelegramHtml(p.presentacion)}</i>)` : ')';
      const note =
        p.fuenteTipo === 'observado'
          ? ' <i>(anotado sin compra)</i>'
          : idx === 0
          ? ` (tu mejor precio, ${p.nCompras} ${p.nCompras === 1 ? 'compra' : 'compras'})`
          : p.nCompras > 1
          ? ` (${p.nCompras} compras)`
          : '';
      lines.push(`${idx + 1}. <b>${escapeTelegramHtml(p.proveedor)}</b> — ${unitStr}${presStr}${note}`);
    });

    if (shown.length >= 2 && res.ahorroMejorVsPeorUSD && res.ahorroMejorVsPeorUSD >= 0.01) {
      lines.push(
        `👉 En <b>${escapeTelegramHtml(shown[0].proveedor)}</b> ahorras <b>$${formatVe(res.ahorroMejorVsPeorUSD)}${unitSuffix}</b> (<code>${formatVe(res.ahorroMejorVsPeorBs || 0, 0)} Bs${unitSuffix}</code>) vs el más caro.`
      );
    } else if (res.ultimaCompra) {
      lines.push(
        `📌 Última compra: ${escapeTelegramHtml(res.ultimaCompra.fechaCorta)}, ${escapeTelegramHtml(res.ultimaCompra.presentacion)} a <b>$${formatVe(res.ultimaCompra.precioTotalUSD)}</b>.`
      );
    }

    if (res.variantesMismaFamilia && res.variantesMismaFamilia.length >= 2 && lines.length < 6) {
      const varLines = res.variantesMismaFamilia
        .slice(0, 2)
        .map(
          (v) =>
            `${escapeTelegramHtml(v.nombre)}: <b>$${formatVe(v.precioUnitUSD)}/${escapeTelegramHtml(v.unitTag)}</b> ($${formatVe(v.precioTotalUSD)} · ${escapeTelegramHtml(v.presentacion)})`
        )
        .join(' · ');
      lines.push(`📦 Variantes (>15% dif.): ${varLines}`);
    }
    return lines.slice(0, 6).join('\n').trim();
  }

  // Formato historial completo cuando se pregunta qué precios tengo / qué día compré / meses anteriores / múltiples marcas
  if (res.esConsultaHistorial && res.historialCompras && res.historialCompras.length > 0) {
    const best = res.mejorHistorico;
    const lines: string[] = [
      `${emoji} <b>Historial completo de ${escapeTelegramHtml(title)}</b> (${res.historialCompras.length} registros):`,
    ];
    if (best) {
      const bestUnitLabel = unitSuffix
        ? `<b>$${formatVe(best.precioUnitUSD)}${unitSuffix}</b> (<code>${formatVe(best.precioUnitBs, 0)} Bs${unitSuffix}</code>)`
        : `<b>$${formatVe(best.precioUnitUSD)}</b> (<code>${formatVe(best.precioUnitBs, 0)} Bs</code>)`;
      lines.push(
        `🏆 Mejor precio: ${bestUnitLabel} en <b>${escapeTelegramHtml(best.proveedor)}</b> el ${escapeTelegramHtml(formatFullDateDDMMYYYY(best.fecha))}.`
      );
    }
    for (const item of res.historialCompras.slice(0, 10)) {
      const obsTag = item.fuenteTipo === 'observado' ? ' · <i>anotado</i>' : '';
      const unitStr =
        item.precioUnitUSD && item.unitTag
          ? ` (<code>$${formatVe(item.precioUnitUSD)}/${escapeTelegramHtml(item.unitTag)}</code>)`
          : '';
      lines.push(
        `• ${escapeTelegramHtml(item.fechaDDMMYYYY)} · <b>${escapeTelegramHtml(item.proveedor)}</b> — ${escapeTelegramHtml(item.nombre)} (<i>${escapeTelegramHtml(item.presentacion)}</i>): <b>$${formatVe(item.precioTotalUSD)}</b> / <code>${formatVe(item.precioTotalBs, 0)} Bs</code>${unitStr}${obsTag}`
      );
    }
    if (res.historialCompras.length > 10) {
      lines.push(`<i>…y ${res.historialCompras.length - 10} registros anteriores más en el historial.</i>`);
    }
    return lines.slice(0, 14).join('\n').trim();
  }

  // Formato compacto costo_historial (ej. "¿Cuál fue el costo de la leche?")
  const ult = res.ultimaCompra!;
  const best = res.mejorHistorico!;
  const lines: string[] = [];

  const unitLabel = unitSuffix
    ? `<b>$${formatVe(ult.precioUnitUSD)}${unitSuffix}</b> · <code>${formatVe(ult.precioUnitBs, 0)} Bs${unitSuffix}</code>`
    : `<b>$${formatVe(ult.precioTotalUSD)}</b>`;
  const bestUnitLabel = unitSuffix
    ? `<b>$${formatVe(best.precioUnitUSD)}${unitSuffix}</b> (<code>${formatVe(best.precioUnitBs, 0)} Bs${unitSuffix}</code>)`
    : `<b>$${formatVe(best.precioUnitUSD)}</b> (<code>${formatVe(best.precioUnitBs, 0)} Bs</code>)`;

  lines.push(
    `${emoji} <b>${escapeTelegramHtml(title)}</b> — Última compra: ${escapeTelegramHtml(ult.fechaCorta)}, <b>${escapeTelegramHtml(ult.proveedor)}</b>, <i>${escapeTelegramHtml(ult.presentacion)}</i> a <b>$${formatVe(ult.precioTotalUSD)}</b> (${unitLabel}).`
  );

  lines.push(
    `Tu mejor precio: ${bestUnitLabel} en <b>${escapeTelegramHtml(best.proveedor)}</b> (${formatDaysAgoLabel(best.haceDias)}).`
  );

  if (res.totalComprasEnVentana <= 1) {
    lines.push(
      res.incluyoFueraDeVentana
        ? `📌 Única compra registrada (${escapeTelegramHtml(formatFullDateDDMMYYYY(ult.fecha))}).`
        : `📌 Es la única compra registrada en tu historial.`
    );
  } else if (res.veredicto?.esMasCaraQueMejor) {
    lines.push(
      `👉 La última te salió <b>${formatVe(res.veredicto.diferenciaPct, 1)}% más cara</b> que tu mejor compra.`
    );
  } else {
    lines.push(
      res.incluyoFueraDeVentana
        ? `✅ La última fue <b>tu mejor precio</b> en todo tu historial.`
        : `✅ La última fue <b>tu mejor precio</b> en los últimos 90 días.`
    );
  }

  if (res.variantesMismaFamilia && res.variantesMismaFamilia.length >= 2) {
    for (const v of res.variantesMismaFamilia.slice(0, 2)) {
      if (lines.length >= 6) break;
      lines.push(
        `• <b>${escapeTelegramHtml(v.nombre)}</b> (<i>${escapeTelegramHtml(v.presentacion)}</i>): <b>$${formatVe(v.precioTotalUSD)}</b> → <b>$${formatVe(v.precioUnitUSD)}/${escapeTelegramHtml(v.unitTag)}</b> (${escapeTelegramHtml(v.proveedor)})`
      );
    }
  } else if (res.variantesRelacionadas && res.variantesRelacionadas.length > 0 && lines.length < 6) {
    const varsStr = res.variantesRelacionadas
      .slice(0, 2)
      .map(
        (v) =>
          `${escapeTelegramHtml(v.nombre)} (${escapeTelegramHtml(v.precioResumen)}${v.proveedor ? ` en ${escapeTelegramHtml(v.proveedor)}` : ''})`
      )
      .join(' · ');
    lines.push(`💡 <i>Otras variantes: ${varsStr}</i>`);
  }

  return lines.slice(0, 6).join('\n').trim();
}

export function normalizeVeNumericTokens(rawText: string): string {
  if (!rawText) return '';
  return rawText
    // 1.850,25 or 1.850 -> 1850.25 / 1850 (Venezuelan thousands separator with optional decimal comma)
    .replace(/\b(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,4}))?\b/g, (_m, intPart: string, decPart?: string) => {
      const whole = intPart.replace(/\./g, '');
      return decPart ? `${whole}.${decPart}` : whole;
    })
    // Remaining decimal commas like 2,50 -> 2.50
    .replace(/(\d),(\d)/g, '$1.$2');
}

export function normalizeObservedCurrencyTag(raw?: string): 'USD' | 'Bs' | undefined {
  const s = String(raw || '').toUpperCase().trim();
  if (!s) return undefined;
  if (/\b(?:BS\.?[DFSV]?|BSD|BSS|BSF|VES|VEF|BOLIVAR(?:ES)?)\b/.test(s)) {
    return 'Bs';
  }
  if (/(?:^|\b)(?:USD|REF\.?|DOLAR(?:ES)?|DIVISAS?|R\.?)(?:\b|$)|\$/.test(s)) {
    return 'USD';
  }
  return undefined;
}

export async function extractSupermarketOfferFromPhoto(params: {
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
  const prompt = `Eres un lector rápido de etiquetas y habladores de precio en supermercados venezolanos.
Extrae del producto o hablador en la foto (+ comentario del usuario) el nombre del insumo con su marca, el precio de venta, su moneda (USD o Bs) y el peso/cantidad del empaque (kg, g, l, ml, unidad).
CONTEXTO VENEZUELA MUY IMPORTANTE:
- Cuando la imagen o hablador muestre "Ref", "REF", "Ref.", "REF:", "R." o "$" (aunque NO tenga el símbolo "$"), ESO ES DÓLARES ("monedaOferta": "USD"). Nunca confundas "Ref 2,50" con un código de referencia; es $2.50 USD.
- Cuando la imagen o hablador muestre "Bs", "Bs.", "Bs.D", "Bs.S" o "VES", son BOLÍVARES ("monedaOferta": "Bs").
- Si muestra ambos ("REF" y "Bs"), prioriza el valor en "REF" ("USD").
- Códigos de barras o SKU largos sin decimales no son precios.
Comentario del dueño: "${params.caption || ''}"`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      producto: { type: Type.STRING },
      precioOferta: { type: Type.NUMBER },
      monedaOferta: { type: Type.STRING, description: 'USD (para $, USD o REF/Ref.) o Bs (para Bs/Bs.D/Bs.S/VES)' },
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
      5500,
      'supermarket-photo-extract'
    );
    const rawText = (res?.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const parsed = JSON.parse(rawText);
    const parsedMon = normalizeObservedCurrencyTag(parsed?.monedaOferta);
    return {
      producto: typeof parsed?.producto === 'string' && parsed.producto.trim() ? parsed.producto.trim() : undefined,
      precioOferta: typeof parsed?.precioOferta === 'number' && parsed.precioOferta > 0 ? parsed.precioOferta : undefined,
      monedaOferta: parsedMon,
      cantidad: typeof parsed?.cantidad === 'number' && parsed.cantidad > 0 ? parsed.cantidad : undefined,
      unidad: typeof parsed?.unidad === 'string' && parsed.unidad.trim() ? parsed.unidad.trim() : undefined,
      comercio: typeof parsed?.comercio === 'string' && parsed.comercio.trim() ? parsed.comercio.trim() : undefined,
    };
  } catch (err: any) {
    console.warn('[SupermarketPhoto] Extraction timed out/failed:', err?.message || err);
    return {};
  }
}

const SPANISH_UNITS_MAP: Record<string, number> = {
  cero: 0,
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
};

const SPANISH_TEENS_TENS_MAP: Record<string, number> = {
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiun: 21,
  veintiuno: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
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
};

function parseSpanishSmallNumber(phrase: string): number | undefined {
  const s = normalizeText(phrase).trim();
  if (!s) return undefined;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (s in SPANISH_UNITS_MAP) return SPANISH_UNITS_MAP[s];
  if (s in SPANISH_TEENS_TENS_MAP) return SPANISH_TEENS_TENS_MAP[s];
  const parts = s.split(/\s+y\s+/);
  if (parts.length === 2) {
    const tens = SPANISH_TEENS_TENS_MAP[parts[0]];
    const unit = SPANISH_UNITS_MAP[parts[1]];
    if (tens !== undefined && tens >= 30 && unit !== undefined) return tens + unit;
  }
  return undefined;
}

/**
 * Detecta precios dictados de forma natural en español venezolano:
 * - "uno con cero dos" / "un dólar con cero dos" -> $1.02 (seguro)
 * - "uno con veinte" / "un dólar con veinte" -> $1.20 (seguro)
 * - "un dólar con dos" / "dos con cinco" -> AMBIGUO ($1.02 vs $1.20, $2.05 vs $2.50)
 * - "cero setenta" / "cero con setenta" -> $0.70 (seguro)
 */
export function parseSpokenVeAmount(rawText: string): {
  precio?: number;
  moneda?: 'USD' | 'Bs';
  ambiguousOptions?: Array<{ precio: number; moneda: 'USD' | 'Bs'; label: string }>;
} {
  const norm = normalizeText(rawText || '');
  if (!norm) return {};

  const numWordsInt =
    '(?:cero|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|diecinueve|veinte|veinti\\w+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|\\d+)';
  const decWordSingle = '(?:uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|[1-9])';
  const monedaHint =
    /\b(?:bs\.?[dfsv]?|bolivar(?:es)?|ves|vef|bsf|bsd|bss)\b/.test(norm)
      ? 'Bs'
      : /\b(?:dolar(?:es)?|usd|ref\.?|divisas?)\b|\$/.test(rawText || '')
      ? 'USD'
      : undefined;

  // Caso 1: "un dólar con cero dos" / "uno punto cero dos" / "cero con cero cinco" (NO ambiguo)
  const zeroDecRe = new RegExp(
    `\\b(${numWordsInt})\\s*(?:dolares?|dolar|usd|ref\\.?|bolivares?|bs\\.?)?\\s*(?:con|punto|coma)\\s+cero\\s+(${decWordSingle})\\b`,
    'i'
  );
  const zeroDecM = norm.match(zeroDecRe);
  if (zeroDecM) {
    const intVal = parseSpanishSmallNumber(zeroDecM[1]);
    const decVal = parseSpanishSmallNumber(zeroDecM[2]);
    if (intVal !== undefined && decVal !== undefined && decVal >= 1 && decVal <= 9) {
      const precio = Number((intVal + decVal / 100).toFixed(2));
      return {
        precio,
        moneda: monedaHint || (precio >= 40 ? 'Bs' : 'USD'),
      };
    }
  }

  // Caso 2: "un dólar con dos" / "uno con cinco" (un solo dígito 1-9 SIN "cero", SIN "gramos/litros/ml") -> AMBIGUO ($1.02 vs $1.20)
  const ambigDecRe = new RegExp(
    `\\b(${numWordsInt})\\s*(dolares?|dolar|usd|ref\\.?)?\\s*(?:con|coma|punto)\\s+(${decWordSingle})(?!\\s*(?:g\\b|gr\\b|gramos?\\b|kg\\b|kilos?\\b|ml\\b|mililitros?\\b|l\\b|lt\\b|litros?\\b|centimos?\\b|centavos?\\b|y\\s+))\\b`,
    'i'
  );
  const ambigM = norm.match(ambigDecRe);
  if (ambigM) {
    // Evitar confundir "1 con 20" (ya de dos dígitos) o "1 con 02" (tiene cero inicial)
    const rawDecToken = ambigM[3];
    const hasLeadingZeroDigit = /^0\d$/.test(rawDecToken);
    if (!hasLeadingZeroDigit) {
      const intVal = parseSpanishSmallNumber(ambigM[1]);
      const d = parseSpanishSmallNumber(rawDecToken);
      if (intVal !== undefined && d !== undefined && d >= 1 && d <= 9) {
        const optLow = Number((intVal + d / 100).toFixed(2));
        const optHigh = Number((intVal + (d * 10) / 100).toFixed(2));
        const finalMoneda: 'USD' | 'Bs' = monedaHint === 'Bs' ? 'Bs' : 'USD';
        // Solo marcar ambiguo si hay palabra de moneda o estructura clara de precio en USD
        if (ambigM[2] || finalMoneda === 'USD') {
          return {
            precio: optLow,
            moneda: finalMoneda,
            ambiguousOptions: [
              { precio: optLow, moneda: finalMoneda, label: `$${formatVe(optLow)}` },
              { precio: optHigh, moneda: finalMoneda, label: `$${formatVe(optHigh)}` },
            ],
          };
        }
      }
    }
  }

  // Caso 3: "uno con veinte" / "un dólar con setenta y cinco" / "cero setenta" / "cero con setenta"
  const fullDecRe = new RegExp(
    `\\b(${numWordsInt})\\s*(?:dolares?|dolar|usd|ref\\.?|bolivares?|bs\\.?)?\\s*(?:con|punto|coma)\\s+((?:treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)(?:\\s+y\\s+(?:uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve))?|diez|once|doce|trece|catorce|quince|dieci\\w+|veinte|veinti\\w+|\\d{2})\\b`,
    'i'
  );
  const fullDecM = norm.match(fullDecRe);
  if (fullDecM) {
    const intVal = parseSpanishSmallNumber(fullDecM[1]);
    const decVal = parseSpanishSmallNumber(fullDecM[2]);
    if (intVal !== undefined && decVal !== undefined && decVal >= 0 && decVal <= 99) {
      const precio = Number((intVal + decVal / 100).toFixed(2));
      return {
        precio,
        moneda: monedaHint || (precio >= 40 ? 'Bs' : 'USD'),
      };
    }
  }

  // Caso 4: "cero setenta" / "cero cincuenta"
  const zeroOnlyM = norm.match(/\bcero\s+(?:con\s+|punto\s+|coma\s+)?((?:diez|once|doce|trece|catorce|quince|dieci\w+|veinte|veinti\w+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)(?:\s+y\s+(?:uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve))?|\d{2})\b/);
  if (zeroOnlyM) {
    const decVal = parseSpanishSmallNumber(zeroOnlyM[1]);
    if (decVal !== undefined && decVal >= 1 && decVal <= 99) {
      return { precio: Number((decVal / 100).toFixed(2)), moneda: monedaHint || 'USD' };
    }
  }

  return {};
}

export function parseOfferFallbackFromText(
  question: string,
  options?: { allowBarePrice?: boolean }
): {
  precioOferta?: number;
  monedaOferta?: 'USD' | 'Bs';
  cantidad?: number;
  unidad?: string;
  ambiguousPriceOptions?: Array<{ precio: number; moneda: 'USD' | 'Bs'; label: string }>;
} {
  const clean = normalizeVeNumericTokens(question || '');
  let precioOferta: number | undefined;
  let monedaOferta: 'USD' | 'Bs' | undefined;
  let ambiguousPriceOptions: Array<{ precio: number; moneda: 'USD' | 'Bs'; label: string }> | undefined;

  const usdM =
    clean.match(/\$\s*(\d+(?:\.\d+)?)/) ||
    clean.match(/\b(?:ref\.?|usd|r\.)\s*:?\s*(\d+(?:\.\d+)?)/i) ||
    clean.match(/(\d+(?:\.\d+)?)\s*(?:\$|(?:ref\.?|usd|dolares?|dolar|divisas?)\b)/i);
  const bsM =
    clean.match(/(?:a|en|por|vale|cuesta|precio|es)?\s*(\d+(?:\.\d+)?)\s*(?:bs\.?[dfsv]?|bolivares|bsf|bsd|bss|ves|vef)\b/i) ||
    clean.match(/\b(?:bs\.?[dfsv]?|bolivares|bsf|bsd|bss|ves|vef)\s*:?\s*(\d+(?:\.\d+)?)/i);
  const labeledPriceM = clean.match(
    /\b(?:esta\s+a|precio\s*(?:de|es|:)?|cuesta|vale|son|es|en|a)\s+(\d+(?:\.\d+)?)(?!\s*(?:g|gr|grs|gramos?|kg|kilos?|ml|cc|mililitros?|l|lt|lts|litros?|oz|lb|huevos?|unidades?|u|unid|paquetes?|bolsas?|latas?|frascos?|botellas?|sobres?|cajas?|potes?)\b)/i
  );

  // Primero revisar expresiones numéricas explícitas
  if (usdM?.[1]) {
    precioOferta = parseFloat(usdM[1]);
    monedaOferta = 'USD';
  } else if (bsM?.[1]) {
    precioOferta = parseFloat(bsM[1]);
    monedaOferta = 'Bs';
  } else {
    // Revisar si vino dictado en palabras ("un dólar con dos", "uno con cero dos", "cero setenta")
    const spoken = parseSpokenVeAmount(question);
    if (spoken.precio && spoken.precio > 0) {
      precioOferta = spoken.precio;
      monedaOferta = spoken.moneda;
      ambiguousPriceOptions = spoken.ambiguousOptions;
    } else if (labeledPriceM?.[1]) {
      const val = parseFloat(labeledPriceM[1]);
      if (Number.isFinite(val) && val > 0) {
        precioOferta = val;
        monedaOferta = val >= 40 ? 'Bs' : 'USD';
      }
    } else if (options?.allowBarePrice) {
      const strippedUnits = clean.replace(
        /\b\d+(?:\.\d+)?\s*(?:kg|kilos?|g|gr|grs|gramos?|l|lt|lts|litros?|ml|cc|mililitros?|oz|lb|huevos?|unidades?|u)\b/gi,
        ' '
      );
      const bareM = strippedUnits.match(/\b(\d+(?:\.\d+)?)\b/);
      if (bareM?.[1]) {
        const val = parseFloat(bareM[1]);
        if (Number.isFinite(val) && val > 0) {
          precioOferta = val;
          monedaOferta = val >= 40 ? 'Bs' : 'USD';
        }
      }
    }
  }

  let cantidad: number | undefined;
  let unidad: string | undefined;
  const qtyM = clean.match(/(\d+(?:\.\d+)?)\s*(kg|kilos?|g|gr|grs|gramos?|l|lt|lts|litros?|ml|cc|mililitros?|huevos?|unidades?|u)\b/i);
  if (qtyM?.[1]) {
    cantidad = parseFloat(qtyM[1]);
    unidad = qtyM[2].toLowerCase();
  } else if (/\bmedio\s+kilo\b/i.test(clean)) {
    cantidad = 0.5;
    unidad = 'kg';
  } else if (/\bmedio\s+litro\b/i.test(clean)) {
    cantidad = 0.5;
    unidad = 'l';
  } else if (/\b(?:carton|bandeja)\s*(?:de\s*)?30\b|\bcarton\s+de\s+huevos\b/i.test(clean)) {
    cantidad = 30;
    unidad = 'unidad';
  }

  return { precioOferta, monedaOferta, cantidad, unidad, ambiguousPriceOptions };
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
  observedPrices?: SupplierObservedPrice[];
  recipes: Recipe[];
  usdRate: number;
  eurRate: number;
  imageBase64?: string;
  mimeType?: string;
}): Promise<SupermarketOfferEvaluation> {
  const { question, intent, expenses, observedPrices = [], recipes, usdRate, eurRate, imageBase64, mimeType } = params;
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

  const combinedMap = combinarPreciosRealesYObservados(expenses, observedPrices);
  const matchedProduct = findMatchingProductComparisons<CombinedSupplierPriceEntry>(
    producto,
    combinedMap
  );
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

  // Gather historical reference (real purchases + annotated prices) in the same normalized unit
  let mejorHistorico: SupermarketOfferEvaluation['mejorHistorico'];
  let ultimoHistorico: SupermarketOfferEvaluation['ultimoHistorico'];

  if (matchedProduct && matchedProduct.rows.length > 0) {
    const sameUnitRows = matchedProduct.rows.filter((r) => r.unidad === normOffer.unit);
    if (sameUnitRows.length > 0) {
      const bestRow = sameUnitRows[0];
      const bestUSD = bestRow.precioUnitUSD > 0 ? bestRow.precioUnitUSD : bestRow.precioUnitBs / safeUsd;
      mejorHistorico = {
        productoNombre: bestRow.productoDisplay,
        proveedor: bestRow.proveedor,
        fecha: bestRow.ultimaFecha,
        precioUnitUSD: Number(bestUSD.toFixed(2)),
        precioUnitBs: Number(bestRow.precioUnitBs.toFixed(2)),
        presentacionLabel: bestRow.presentacionLabel,
        fuenteTipo: bestRow.fuenteTipo,
      };
      const latestRow = [...sameUnitRows].sort((a, b) => b.ultimaFecha.localeCompare(a.ultimaFecha))[0];
      if (latestRow && latestRow.proveedorKey !== bestRow.proveedorKey) {
        const latestUSD = latestRow.precioUnitUSD > 0 ? latestRow.precioUnitUSD : latestRow.precioUnitBs / safeUsd;
        ultimoHistorico = {
          proveedor: latestRow.proveedor,
          fecha: latestRow.ultimaFecha,
          precioUnitUSD: Number(latestUSD.toFixed(2)),
          precioUnitBs: Number(latestRow.precioUnitBs.toFixed(2)),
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
        presentacionLabel: buildPresentationLabel(
          best.e.cantidad,
          best.e.unidad,
          best.e.pesoOContenido,
          best.e.nombre
        ),
        fuenteTipo: 'compra_real',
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

  const refTypeNote = best.fuenteTipo === 'observado' ? ' · <i>anotado sin compra</i>' : '';
  const refPresNote = best.presentacionLabel ? ` · <i>${escapeTelegramHtml(best.presentacionLabel)}</i>` : '';
  const lines: string[] = [
    headline,
    `• Oferta actual${storeTag} (${escapeTelegramHtml(ev.presentacionLabel)}${assumption}): <b>$${formatVe(ev.ofertaUnitUSD)}/${unitTag}</b> (<code>${formatVe(ev.ofertaUnitBs, 0)} Bs</code>)`,
    `• Tu mejor ref: <b>$${formatVe(best.precioUnitUSD)}/${unitTag}</b> en <b>${escapeTelegramHtml(best.proveedor)}</b>${refPresNote}${best.fecha ? ` (${escapeTelegramHtml(best.fecha)})` : ''}${refTypeNote}`,
    `💬 ${advice}`,
  ];

  if (ev.veredicto === 'COMPRAR' && ev.recetasAfectadas.length > 0) {
    lines.push(`🎂 Baja el costo de: <i>${escapeTelegramHtml(ev.recetasAfectadas.join(', '))}</i>`);
  }

  return lines.join('\n').trim();
}

interface ExtractedObservedPhotoItem {
  nombreConMarca: string;
  cantidad?: number;
  unidad?: string;
  capacidad?: string;
  precio?: number;
  moneda?: 'USD' | 'Bs';
  info?: string;
}

interface ExtractedObservedPhotoResult {
  comercio?: string;
  items: ExtractedObservedPhotoItem[];
}

function normalizeCapacityLabel(raw?: string): string | undefined {
  const s = (raw || '').replace(/,/g, '.').replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  return s
    .replace(/(\d)\s*(kg|kilos?|kilogramos?)\b/gi, '$1 kg')
    .replace(/(\d)\s*(grs?|gramos?|g)\b/gi, '$1 g')
    .replace(/(\d)\s*(lts?|litros?|l)\b/gi, '$1 L')
    .replace(/(\d)\s*(mls?|mililitros?|cc)\b/gi, '$1 ml')
    .replace(/(\d)\s*(onzas?|oz)\b/gi, '$1 oz')
    .replace(/(\d)\s*(libras?|lbs?)\b/gi, '$1 lb')
    .trim();
}

function normalizeObservedUnitToken(rawUnit?: string): string {
  const u = normalizeText(rawUnit || '');
  if (!u) return '';
  if (u === 'unidades' || u === 'u' || u === 'ud' || u === 'uds' || u === 'pieza' || u === 'piezas') return 'unidad';
  if (u === 'latas') return 'lata';
  if (u === 'frascos') return 'frasco';
  if (u === 'botellas') return 'botella';
  if (u === 'paquetes' || u === 'pack') return 'paquete';
  if (u === 'bolsas') return 'bolsa';
  if (u === 'potes') return 'pote';
  if (u === 'sobres') return 'sobre';
  if (u === 'cajas' || u === 'bulto' || u === 'bultos') return 'caja';
  if (u === 'bandejas') return 'bandeja';
  if (u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos') return 'kg';
  if (u === 'gr' || u === 'grs' || u === 'gramo' || u === 'gramos') return 'g';
  if (u === 'lt' || u === 'lts' || u === 'litro' || u === 'litros') return 'l';
  if (u === 'cc' || u === 'mililitro' || u === 'mililitros') return 'ml';
  if (u.includes('carton') && u.includes('30')) return 'carton30';
  return u;
}

function mergeObservedNotes(...parts: Array<string | undefined>): string | undefined {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const p of parts) {
    const trimmed = (p || '').replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const key = normalizeText(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    clean.push(trimmed);
  }
  if (clean.length === 0) return undefined;
  return clean.join(' · ').slice(0, 140);
}

function toTitleCaseWords(text: string): string {
  return (text || '')
    .trim()
    .split(/\s+/)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
    .join(' ')
    .trim();
}

/**
 * Extrae desde una foto (producto + hablador/etiqueta/lista de precios) + caption de Telegram:
 * nombre completo con marca, cantidad de empaques, unidad de empaque, capacidad/peso neto, precio, moneda e info adicional.
 */
async function extractObservedPricesFromPhoto(params: {
  imageBase64: string;
  mimeType: string;
  caption: string;
  knownSuppliers: string[];
}): Promise<ExtractedObservedPhotoResult> {
  if (!process.env.GEMINI_API_KEY) return { items: [] };

  const ai = getAI();
  const knownHint =
    params.knownSuppliers.length > 0
      ? `Proveedores conocidos del negocio: ${params.knownSuppliers.slice(0, 35).join(', ')}.`
      : '';

  const prompt = `Eres un asistente experto leyendo fotos de productos, estantes de supermercado, habladores, etiquetas y listas de precios en Venezuela para un taller de repostería.
El dueño envió esta foto con el caption: "${params.caption || ''}".
${knownHint}

Reglas de extracción (MUY IMPORTANTE):
1. PROVEEDOR ("comercio"): Si el caption dice algo como "anotar Saturno", "anotar en Familia", "guardar Maraplus", ese nombre es el proveedor/comercio (NO forma parte del nombre del producto). Si el caption no indica proveedor, mira si el logo/nombre del comercio aparece en la foto.
2. VARIOS PRODUCTOS EN UNA MISMA FOTO ("items"):
   - La foto puede mostrar UN solo producto o VARIOS productos a la vez (estante con varios habladores, varios artículos sobre el mostrador, volante, catálogo o lista de precios).
   - Recorre TODA la imagen de izquierda a derecha y de arriba a abajo para identificar y extraer TODOS los productos distintos cuyo precio sea claramente legible y puedas asociar con certeza al producto correspondiente (hasta 25 productos).
   - Empareja cuidadosamente cada etiqueta/hablador de precio con el producto exacto que está encima, debajo o al lado.
   - Si hay varias marcas, sabores, presentaciones o tamaños distintos en la foto (ej. Natulac 340 g vs Cemil 395 g vs Maita 354 g), extráelos como ítems SEPARADOS.
   - Solo omite artículos si NO tienen precio legible en la foto o están demasiado borrosos/cortados como para confirmar su precio.
3. PARA CADA PRODUCTO EXTRAE CON PRECISIÓN:
   - "nombreConMarca": Nombre completo del producto INCLUYENDO su marca y variante/presentación si aparece en el empaque o en el hablador (ej. "Leche Condensada Azucarada Natulac", "Crema Tres Leches Master Top", "Harina de Maíz Blanco P.A.N.", "Mantequilla con Sal Mavesa"). No inventes marcas que no se lean.
   - "cantidad": Número de envases/unidades que cubre el precio mostrado (normalmente 1 si es precio unitario/por envase; o 6, 12, 24, 30 si es un bulto, pack, caja o cartón). NUNCA pongas aquí los gramos ni mililitros del peso neto.
   - "unidad": Tipo de envase o unidad ('lata', 'frasco', 'botella', 'paquete', 'bolsa', 'pote', 'sobre', 'caja', 'bandeja', 'carton30', 'kg', 'l', 'unidad').
   - "capacidad": Capacidad, peso neto o volumen POR UNIDAD leído en la etiqueta/envase/hablador CON su unidad (ej. "340 g", "395 g", "1 L", "500 ml", "900 g", "1 kg", "30 huevos"). Si la etiqueta del supermercado dice algo abreviado como "340GR", "1LT" o "500ML", ponlo en capacidad como "340 g", "1 L", "500 ml".
   - "precio" y "moneda" (REGLA CRÍTICA DE HABLADORES Y VERIFICADORES EN VENEZUELA):
     * En etiquetas y habladores de supermercados venezolanos, el precio en dólares casi siempre viene marcado SIN símbolo "$" usando palabras como **"Ref"**, **"REF"**, **"Ref."**, **"REF:"**, **"R."**, **"PVP Ref"**, **"Precio Ref"** o **"Divisa"** seguido de un número (ej. "Ref 1.98", "Ref. 0.70", "Ref. 1.15", "REF: 2,50"). ESO ES EL PRECIO EN DÓLARES ("moneda": "USD"), ¡NO es un código de referencia ni SKU!
     * También puede aparecer una **pantalla de verificador de precio** (ej. "PRECIO TOTAL (USD) $ 1,02" y "EQUIVALENTE EN BS. Bs 969,0"). Lee siempre el monto en USD de la pantalla.
     * **CUIDADO CON ETIQUETAS AJENAS**: si la persona sostiene un producto en la mano y el hablador del estante de atrás dice claramente OTRO producto distinto (ej. sostiene melocotones pero el hablador dice "Rodajas de piña"), NO uses ese precio; deja "precio" omitido.
     * Si el caption del usuario incluye explícitamente el precio (ej. "0.70", "1,15$", "1,02$", "$3.50", "969 Bs") y la foto muestra un solo producto, úsalo como respaldo si la etiqueta de la foto no coincide o no se ve bien.
     * Si el hablador muestra precio en "Ref" / "$" / "USD" Y también su equivalente en "Bs" / "Bs.D" / "Bs.S", prioriza el precio en "USD" ("Ref") porque es más exacto frente a cambios de tasa.
     * Si SOLO muestra "Bs" / "Bs." / "Bs.D" / "Bs.S" / "VES", usa ese número y "moneda": "Bs" (el sistema lo dividirá automáticamente entre la tasa BCV para obtener los USD).
     * Si SOLO muestra "Ref 2,50" (sin "$" y sin "Bs"), pon "precio": 2.5 y "moneda": "USD".
     * Si el hablador desglosa Base + IVA y muestra un Total final, usa el total final; si dice "Ref 2,50 + IVA" sin calcular el total, usa 2.50 y anota "+ IVA" en "info".
     * Convierte siempre formato numérico venezolano a punto decimal (ej. "1.860,33" -> 1860.33, "3.500,00" -> 3500, "1,98" -> 1.98).
     * IGNORA códigos de barras (759...), códigos internos/SKU/PLU (COD, INT, ART) o fechas como precio.
    - "info": Información útil adicional visible en la etiqueta, envase o hablador (o en el caption) que ayude de referencia: ej. "Ref. + IVA", "Exento", "Abrefácil", "Precio al mayor desde 6 u.", "Bulto x 12", "Sabor vainilla", "Oferta válida hoy". Máximo 90 caracteres, solo datos reales visibles.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      comercio: {
        type: Type.STRING,
        description: 'Nombre del proveedor o comercio indicado en el caption o visible en la foto.',
      },
      items: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            nombreConMarca: {
              type: Type.STRING,
              description: 'Nombre completo del producto con su marca y variante.',
            },
            cantidad: {
              type: Type.NUMBER,
              description: 'Cantidad de unidades o envases que cubre el precio (ej. 1, 6, 12).',
            },
            unidad: {
              type: Type.STRING,
              description: 'Envase o unidad: lata, frasco, botella, paquete, bolsa, pote, sobre, caja, bandeja, carton30, kg, l, unidad.',
            },
            capacidad: {
              type: Type.STRING,
              description: 'Peso neto, volumen o contenido con unidad (ej. "340 g", "1 L", "500 ml").',
            },
            precio: {
              type: Type.NUMBER,
              description: 'Precio numérico estándar (con punto decimal). Si dice Ref 1,98 el precio es 1.98.',
            },
            moneda: {
              type: Type.STRING,
              description: 'USD (para $, USD o Ref/REF) o Bs (para Bs/Bs.D/Bs.S/VES)',
            },
            info: {
              type: Type.STRING,
              description: 'Información adicional útil visible en la etiqueta, envase o caption.',
            },
          },
          required: ['nombreConMarca'],
        },
      },
    },
    required: ['items'],
  };

  const modelsToTry: Array<{ model: string; thinkingLevel?: ThinkingLevel; timeoutMs: number }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 18000 },
    { model: 'gemini-3.5-flash-lite', timeoutMs: 10000 },
  ];

  for (const attempt of modelsToTry) {
    try {
      const res = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: {
            parts: [
              { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
              { text: prompt },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema,
            ...(attempt.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
              : {}),
          },
        }),
        attempt.timeoutMs,
        `observed-photo-${attempt.model}`
      );

      const rawText = (res?.text || '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '');
      const parsed = JSON.parse(rawText);
      const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
      const cleanItems: ExtractedObservedPhotoItem[] = [];

      for (const rawItem of rawItems.slice(0, 25)) {
        const nombreConMarca =
          typeof rawItem?.nombreConMarca === 'string' ? rawItem.nombreConMarca.trim() : '';
        if (!nombreConMarca) continue;
        const parsedMoneda: 'USD' | 'Bs' | undefined =
          normalizeObservedCurrencyTag(rawItem?.moneda) ||
          normalizeObservedCurrencyTag(rawItem?.info) ||
          normalizeObservedCurrencyTag(rawItem?.nombreConMarca);
        const precio =
          typeof rawItem?.precio === 'number' && Number.isFinite(rawItem.precio) && rawItem.precio > 0
            ? rawItem.precio
            : undefined;
        const cantidad =
          typeof rawItem?.cantidad === 'number' && Number.isFinite(rawItem.cantidad) && rawItem.cantidad > 0
            ? rawItem.cantidad
            : undefined;
        cleanItems.push({
          nombreConMarca,
          cantidad,
          unidad:
            typeof rawItem?.unidad === 'string' && rawItem.unidad.trim()
              ? rawItem.unidad.trim()
              : undefined,
          capacidad: normalizeCapacityLabel(
            typeof rawItem?.capacidad === 'string' ? rawItem.capacidad : undefined
          ),
          precio,
          moneda: parsedMoneda,
          info:
            typeof rawItem?.info === 'string' && rawItem.info.trim()
              ? rawItem.info.trim()
              : undefined,
        });
      }

      if (cleanItems.length > 0 || (typeof parsed?.comercio === 'string' && parsed.comercio.trim())) {
        return {
          comercio:
            typeof parsed?.comercio === 'string' && parsed.comercio.trim()
              ? parsed.comercio.trim()
              : undefined,
          items: cleanItems,
        };
      }
    } catch (err: any) {
      console.warn(
        `[ObservedPhoto] Extraction failed with ${attempt.model}:`,
        err?.message || err
      );
    }
  }

  return { items: [] };
}

export function cleanProductHintForObserved(rawQuestion: string, supplierToStrip?: string): string {
  const stop = new Set([
    'anota', 'anotar', 'anotame', 'anoteme', 'anotalo', 'anotala', 'apunta', 'apuntar', 'apuntame',
    'guarda', 'guardar', 'guardame', 'sube', 'subir', 'subeme', 'registra', 'registrar',
    'precio', 'precios', 'producto', 'productos', 'este', 'esta', 'ese', 'esa', 'un', 'una', 'el', 'la', 'los', 'las',
    'sin', 'comprar', 'comprarla', 'comprarlo', 'compre', 'estoy', 'comprando', 'es', 'compra',
    'gasto', 'gastar', 'solo', 'referencia', 'para', 'tener', 'no', 'en', 'de', 'del', 'a', 'por',
    'vale', 'cuesta', 'bs', 'bolivares', 'bolivar', 'usd', 'dolares', 'dolar', 'anotarprecio', 'anotarproducto',
    'guardarprecio', 'subirprecio', 'precioprov', 'proveedor', 'mililitro', 'mililitros', 'gramo', 'gramos',
    'kilo', 'kilos', 'litro', 'litros', 'ml', 'gr', 'grs', 'kg', 'lt', 'lts', 'cc', 'oz', 'lb', 'unidad', 'unidades',
  ]);
  const supplierTokens = new Set(
    normalizeText(supplierToStrip || '')
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );

  // Quitar montos en Bs/USD/REF/$ y tamaños pegados (ej. 30g, 500ml, 70 g) del nombre del producto
  const stripped = normalizeVeNumericTokens(rawQuestion || '')
    .replace(
      /^\/(?:anotar_?producto|anotarprecio|anotar_precio|guardarprecio|subirprecio|precioprov|anotar)(?:@\w+)?\b/i,
      ''
    )
    .replace(/\$\s*\d+(?:[.,]\d+)?/gi, ' ')
    .replace(/\b(?:ref\.?|usd|r\.)\s*:?\s*\d+(?:[.,]\d+)?/gi, ' ')
    .replace(/\b(?:bs\.?[dfsv]?|ves|vef|bolivares)\s*:?\s*\d+(?:[.,]\d+)?/gi, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:bs\.?[dfsv]?|bolivares|usd|dolares?|dolar|\$|ref\.?|ves|vef)\b/gi, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|kilos?|g|gr|grs|gramos?|l|lt|lts|litros?|ml|cc|mililitros?|oz|lb)\b/gi, ' ');

  const tokens = normalizeText(stripped)
    .split(/\s+/)
    .filter((t) => {
      if (!t || stop.has(t) || supplierTokens.has(t)) return false;
      if (/^\d+(?:[.,]\d+)?$/.test(t)) return false;
      return true;
    });

  return tokens.join(' ').trim();
}

export function cleanProductNameForStorage(rawName: string, supplierToStrip?: string): string {
  if (!rawName) return '';
  let name = rawName
    .replace(/\s+/g, ' ')
    .replace(/[.,;:]+$/g, '')
    .trim();

  // Quitar tamaños pegados al final del nombre (ej. "Polvo hornear mi gochita 70g" -> "Polvo hornear mi gochita")
  name = name
    .replace(/\s+\d+(?:[.,]\d+)?\s*(?:kg|kilos?|g|gr|grs|gramos?|l|lt|lts|litros?|ml|cc|mililitros?|oz|lb)\s*$/i, '')
    .replace(/\(\s*\d+(?:[.,]\d+)?\s*(?:kg|kilos?|g|gr|grs|gramos?|l|lt|lts|litros?|ml|cc|mililitros?|oz|lb)\s*\)\s*$/i, '')
    .trim();

  // Quitar palabras sueltas de unidad al final (ej. "Miel vainilla esencial artificial mililitros")
  name = name
    .replace(/\s+\b(?:mililitros?|gramos?|kilos?|litros?|ml|gr|grs|kg|lt|lts|cc|usd|ref\.?|bs\.?|bolivares?|dolares?|dolar)\b\s*$/i, '')
    .trim();

  // Quitar el nombre del proveedor si se coló al final o al principio del producto
  if (supplierToStrip && supplierToStrip.trim().length >= 2) {
    const escapedSup = supplierToStrip
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    name = name
      .replace(new RegExp(`\\s+(?:en\\s+)?${escapedSup}\\s*$`, 'i'), '')
      .replace(new RegExp(`^${escapedSup}\\s+`, 'i'), '')
      .trim();
  }

  // Quitar conectores sueltos al borde
  name = name
    .replace(/\s+(?:en|de|del|a|por|con|y|los|las|el|la)\s*$/i, '')
    .replace(/^(?:en|de|del|a|por|con|el|la|los|las)\s+/i, '')
    .trim();

  return capitalizeFirst(name);
}

const OBSERVED_SUPPLIER_TRAILING_PRODUCT_STOPS = new Set([
  'de', 'con', 'sin', 'para', 'por', 'a', 'esta', 'vale', 'cuesta', 'no', 'y',
  'lata', 'frasco', 'pote', 'botella', 'sobre', 'paquete', 'bolsa', 'caja', 'bandeja', 'carton', 'saco', 'bulto',
  'harina', 'azucar', 'leche', 'huevo', 'huevos', 'mantequilla', 'margarina', 'aceite', 'vainilla', 'maicena',
  'cacao', 'chocolate', 'queso', 'crema', 'condensada', 'evaporada', 'polvo', 'levadura', 'sal', 'canela',
  'nuez', 'nueces', 'almendra', 'almendras', 'mani', 'coco', 'pina', 'fresa', 'fresas', 'limon', 'naranja',
  'arequipe', 'dulce', 'mermelada', 'glucosa', 'colorante', 'esencia', 'base', 'bases', 'domo', 'domos',
  'envase', 'envases', 'vaso', 'vasos', 'servilleta', 'servilletas', 'producto', 'productos', 'insumo', 'insumos',
  'kg', 'kilo', 'kilos', 'gr', 'gramo', 'gramos', 'lt', 'litro', 'litros', 'ml', 'oz', 'lb', 'bs', 'usd',
]);

function trimSupplierCandidateAtProductBoundary(rawCandidate: string): string {
  const words = (rawCandidate || '').trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const nw = normalizeText(w);
    if (!nw) continue;
    if (/^\d/.test(w) || /^\$/.test(w)) break;
    if (i > 0 && OBSERVED_SUPPLIER_TRAILING_PRODUCT_STOPS.has(nw)) break;
    if (i === 0 && OBSERVED_SUPPLIER_TRAILING_PRODUCT_STOPS.has(nw)) return '';
    kept.push(w);
    if (kept.length >= 4) break;
  }
  return kept.join(' ').trim();
}

export function extractSupplierFallbackFromObservedText(
  question: string,
  knownSuppliers: string[],
  allowBareCaptionSupplier: boolean = false
): string | undefined {
  const cleanQuestion = (question || '')
    .replace(
      /^\s*\/(?:anotar_?producto|anotarprecio|anotar_precio|guardarprecio|subirprecio|precioprov|anotar)(?:@\w+)?\b\s*/i,
      ''
    )
    .trim();
  const normQ = normalizeText(cleanQuestion);
  // 1. Buscar coincidencias exactas de proveedores conocidos
  const sortedKnown = [...knownSuppliers]
    .filter((s) => s && s.trim().length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const sup of sortedKnown) {
    const normSup = normalizeText(sup);
    if (normSup && new RegExp(`\\b${normSup.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(normQ)) {
      return sup.trim();
    }
  }

  // 2. Patrón explícito "en <Comercio> ..." (acepta "en Saturno", "en Rivas", "en Familia", "en Maraplus", etc.)
  const match = cleanQuestion.match(
    /\b(?:en|donde|proveedor|comercio|supermercado|abasto|bodegon)\s+(?:el\s+|la\s+)?([a-zA-Z0-9áéíóúñÁÉÍÓÚÑ][a-zA-Z0-9áéíóúñÁÉÍÓÚÑ\s]{1,36}?)(?=\s+(?:a|esta|vale|cuesta|por|sin|no|y|\$|bs|usd|\d)|[,:;.\n!?]|$)/i
  );
  if (match?.[1]) {
    const trimmed = trimSupplierCandidateAtProductBoundary(match[1]);
    const normCand = normalizeText(trimmed);
    if (
      trimmed &&
      normCand &&
      !/^(el|la|un|una|precio|precios|bs|usd|super|tienda|esto|foto|producto|productos)$/.test(normCand) &&
      !/^\d+$/.test(normCand)
    ) {
      return toTitleCaseWords(trimmed);
    }
  }

  // 3. Caption de foto tipo "anotar Saturno", "anotar: Central Madeirense", "anotar precio Bodegon El Sol"
  if (allowBareCaptionSupplier) {
    const cleaned = cleanQuestion
      .replace(
        /^\s*(?:anota|anotar|anotame|anoteme|apunta|apuntar|apuntame|guarda|guardar|guardame|sube|subir|subeme|registra|registrar|registrame)\b/i,
        ''
      )
      .replace(/^\s*[:\-–—,]+\s*/, '')
      .replace(
        /^\s*(?:el\s+|la\s+|este\s+|esta\s+)?(?:precio|precios|producto|productos|foto|imagen|esto|sin\s+comprar|solo\s+referencia|para\s+comparar)\b\s*/i,
        ''
      )
      .replace(/^\s*(?:en|de|del|proveedor|comercio)\s+(?:el\s+|la\s+)?/i, '')
      .replace(/\b(?:sin\s+comprar|no\s+es\s+compra|solo\s+referencia)\b.*$/i, '')
      .replace(/\s+(?:a\s+\$?\d|\$\s*\d|\d+(?:[.,]\d+)?\s*(?:bs|bolivares|usd|dolares?|\$)).*$/i, '')
      .replace(/[.,;:!?]+$/g, '')
      .trim();

    const trimmedBare = trimSupplierCandidateAtProductBoundary(cleaned);
    const normClean = normalizeText(trimmedBare);
    const wordCount = trimmedBare ? trimmedBare.split(/\s+/).length : 0;
    if (
      trimmedBare.length >= 2 &&
      wordCount >= 1 &&
      wordCount <= 5 &&
      !/^\d+(?:[.,]\d+)?$/.test(trimmedBare) &&
      !/^(?:precio|precios|foto|imagen|esto|este|esta|uno|una|sin\s+comprar|aqui|hoy|producto|productos)$/.test(
        normClean
      )
    ) {
      return toTitleCaseWords(trimmedBare);
    }
  }

  return undefined;
}

function capitalizeFirst(str: string): string {
  const s = (str || '').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Construye y valida uno o varios SupplierObservedPrice (esCompraReal = false) desde texto, voz o foto+caption de Telegram.
 * NUNCA crea gastos, NUNCA modifica costos de recetas, NUNCA toca Google Sheets.
 */
export async function evaluateAndBuildObservedPrice(params: {
  question: string;
  intent: AdvisorIntentResult;
  expenses: ExpenseItem[];
  observedPrices: SupplierObservedPrice[];
  suppliers?: Supplier[];
  usdRate: number;
  imageBase64?: string;
  mimeType?: string;
  preExtractedPhoto?: ExtractedObservedPhotoResult;
  pendingCandidate?: PendingObservedDraftCandidate;
  defaultProveedor?: string;
  allowBarePrice?: boolean;
  skipAmbiguityCheck?: boolean;
}): Promise<ObservedPriceEvaluationResult> {
  const {
    question,
    intent,
    expenses,
    observedPrices,
    suppliers = [],
    usdRate,
    imageBase64,
    mimeType,
    preExtractedPhoto,
    pendingCandidate,
    defaultProveedor,
    allowBarePrice = false,
    skipAmbiguityCheck = false,
  } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const hasPhoto = Boolean((imageBase64 && mimeType) || preExtractedPhoto || pendingCandidate?.fromPhoto);

  const knownSupplierNames = Array.from(
    new Set([
      ...suppliers.map((s) => s.nombre || ''),
      ...expenses.map((e) => e.proveedor || ''),
      ...observedPrices.map((o) => o.proveedor || ''),
    ])
  ).filter((s) => s.trim().length >= 2);

  const photoResult: ExtractedObservedPhotoResult = preExtractedPhoto
    ? preExtractedPhoto
    : imageBase64 && mimeType
    ? await extractObservedPricesFromPhoto({
        imageBase64,
        mimeType,
        caption: question,
        knownSuppliers: knownSupplierNames,
      })
    : { items: [] };
  const textFallback = parseOfferFallbackFromText(question, { allowBarePrice: allowBarePrice || Boolean(pendingCandidate) });

  // Resolver proveedor priorizando caption explícito -> intent -> detección de foto -> borrador pendiente -> modo ráfaga activo
  const captionSupplierFallback = extractSupplierFallbackFromObservedText(
    question,
    knownSupplierNames,
    hasPhoto || Boolean(pendingCandidate && !pendingCandidate.proveedor)
  );
  const rawProveedor =
    captionSupplierFallback ||
    intent.proveedorOferta ||
    photoResult.comercio ||
    pendingCandidate?.proveedor ||
    defaultProveedor ||
    '';

  const matchedSupObj = suppliers.find(
    (s) => normalizeText(s.nombre || '') === normalizeText(rawProveedor)
  );
  const matchedKnownName = knownSupplierNames.find(
    (name) => normalizeText(name) === normalizeText(rawProveedor)
  );
  const proveedor = (matchedSupObj?.nombre || matchedKnownName || rawProveedor).trim();

  const textPrice =
    (textFallback.precioOferta && textFallback.precioOferta > 0 ? textFallback.precioOferta : undefined) ??
    (intent.precioOferta && intent.precioOferta > 0 ? intent.precioOferta : undefined) ??
    (pendingCandidate?.precio && pendingCandidate.precio > 0 ? pendingCandidate.precio : undefined);
  const textCurrency: 'USD' | 'Bs' | undefined =
    textFallback.monedaOferta ||
    intent.monedaOferta ||
    pendingCandidate?.moneda;
  const textCapLabel = (() => {
    const q = textFallback.cantidad ?? intent.cantidad;
    const u = textFallback.unidad ?? intent.unidad;
    if (q && q > 0 && u && /^(g|gr|grs|gramos?|kg|kilos?|ml|cc|mililitros?|l|lt|lts|litros?|oz|lb)$/i.test(u)) {
      return normalizeCapacityLabel(`${q} ${u}`);
    }
    return pendingCandidate?.capacidad;
  })();

  // Construir lista de candidatos (desde foto fusionada con caption, pendiente, o texto/voz)
  const rawCandidates: ExtractedObservedPhotoItem[] =
    photoResult.items.length > 0
      ? photoResult.items.map((item, idx) => {
          // FUSIÓN CRÍTICA: si la foto no trajo precio/capacidad pero el caption SÍ los trae (y es 1 producto), usarlos!
          if (photoResult.items.length === 1 || idx === 0 && !item.precio && photoResult.items.every((x) => !x.precio)) {
            const fusedPrice = item.precio && item.precio > 0 ? item.precio : textPrice;
            const fusedMoneda = item.precio && item.precio > 0 ? item.moneda || textCurrency : textCurrency || item.moneda;
            const fusedCap = item.capacidad || textCapLabel;
            const fusedUnit = item.unidad || textFallback.unidad || intent.unidad;
            return {
              ...item,
              precio: fusedPrice,
              moneda: fusedMoneda,
              capacidad: fusedCap,
              unidad: fusedUnit,
              info: item.info || intent.notas,
            };
          }
          return item;
        })
      : pendingCandidate
      ? [
          {
            nombreConMarca: pendingCandidate.nombreConMarca,
            cantidad: pendingCandidate.cantidad ?? textFallback.cantidad ?? intent.cantidad,
            unidad: pendingCandidate.unidad ?? textFallback.unidad ?? intent.unidad,
            capacidad: pendingCandidate.capacidad || textCapLabel,
            precio: textPrice,
            moneda: textCurrency,
            info: pendingCandidate.info || intent.notas,
          },
        ]
      : [
          {
            nombreConMarca:
              cleanProductNameForStorage(
                intent.producto || cleanProductHintForObserved(question, proveedor) || '',
                proveedor
              ),
            cantidad: intent.cantidad ?? textFallback.cantidad,
            unidad: intent.unidad ?? textFallback.unidad,
            capacidad: textCapLabel,
            precio: textPrice ?? 0,
            moneda: textCurrency,
            info: intent.notas,
          },
        ];

  // Si el usuario dictó un precio ambiguo ("un dólar con dos" -> $1,02 vs $1,20) y la foto no trae precio propio, pedir 1 toque
  const photoHasConfidentPrice = photoResult.items.length > 0 && Boolean(photoResult.items[0]?.precio && photoResult.items[0].precio > 0);
  if (
    !skipAmbiguityCheck &&
    !photoHasConfidentPrice &&
    textFallback.ambiguousPriceOptions &&
    textFallback.ambiguousPriceOptions.length === 2
  ) {
    const firstCand = rawCandidates[0];
    const cleanName = cleanProductNameForStorage(firstCand?.nombreConMarca || '', proveedor);
    if (cleanName && proveedor) {
      const capLabel = firstCand?.capacidad ? ` (${firstCand.capacidad})` : '';
      const opts = textFallback.ambiguousPriceOptions;
      return {
        ok: false,
        fromPhoto: hasPhoto,
        missingField: 'ambiguous_price',
        ambiguousPriceOptions: opts,
        pendingCandidate: {
          nombreConMarca: cleanName,
          proveedor,
          cantidad: firstCand?.cantidad,
          unidad: firstCand?.unidad,
          capacidad: firstCand?.capacidad,
          moneda: opts[0].moneda,
          info: firstCand?.info,
          fromPhoto: hasPhoto,
        },
        preguntaAclaracion:
          `🤔 Para <b>${escapeTelegramHtml(cleanName + capLabel)}</b> en <b>${escapeTelegramHtml(proveedor)}</b>, ¿el precio es <b>${opts[0].label}</b> o <b>${opts[1].label}</b>?\n` +
          `<i>Toca el botón correcto y lo anoto de una vez:</i>`,
      };
    }
  }

  const validCandidates = rawCandidates.filter(
    (c) => c.nombreConMarca.trim() && c.precio && c.precio > 0
  );

  if (!proveedor || validCandidates.length === 0) {
    const firstCand = rawCandidates[0];
    const detectedName = cleanProductNameForStorage(firstCand?.nombreConMarca?.trim() || '', proveedor);
    const detectedCap = firstCand?.capacidad ? ` (${firstCand.capacidad})` : '';
    const detectedPriceNum = firstCand?.precio && firstCand.precio > 0 ? firstCand.precio : undefined;
    const detectedPrice = detectedPriceNum
      ? ` · ${firstCand?.moneda === 'Bs' ? `${formatVe(detectedPriceNum)} Bs` : `$${formatVe(detectedPriceNum)}`}`
      : '';

    if (detectedName && !proveedor && detectedPriceNum) {
      return {
        ok: false,
        fromPhoto: hasPhoto,
        missingField: 'supplier',
        pendingCandidate: {
          nombreConMarca: detectedName,
          cantidad: firstCand?.cantidad,
          unidad: firstCand?.unidad,
          capacidad: firstCand?.capacidad,
          precio: detectedPriceNum,
          moneda: firstCand?.moneda,
          info: firstCand?.info,
          fromPhoto: hasPhoto,
        },
        preguntaAclaracion:
          `${hasPhoto ? '📸 Leí' : '📝 Entendí'} <b>${escapeTelegramHtml(detectedName + detectedCap)}</b>${escapeTelegramHtml(detectedPrice)}, ¿en qué comercio/proveedor lo viste?\n` +
          `<i>Respóndeme solo el nombre (ej. "Saturno").</i>`,
      };
    }
    if (detectedName && proveedor && !detectedPriceNum) {
      return {
        ok: false,
        fromPhoto: hasPhoto,
        missingField: 'price',
        pendingCandidate: {
          nombreConMarca: detectedName,
          proveedor,
          cantidad: firstCand?.cantidad,
          unidad: firstCand?.unidad,
          capacidad: firstCand?.capacidad,
          info: firstCand?.info,
          fromPhoto: hasPhoto,
        },
        preguntaAclaracion:
          `${hasPhoto ? '📸 Leí' : '📝 Entendí'} <b>${escapeTelegramHtml(detectedName + detectedCap)}</b> en <b>${escapeTelegramHtml(proveedor)}</b>, pero falta el precio.\n` +
          `<i>Respóndeme solo el monto (ej. "6.74" o "950 Bs") y lo anoto enseguida.</i>`,
      };
    }

    const missing: string[] = [];
    if (!detectedName) missing.push('qué producto es');
    if (!proveedor) missing.push('en qué proveedor/comercio');
    if (!detectedPriceNum) missing.push('cuál es el precio');
    return {
      ok: false,
      fromPhoto: hasPhoto,
      preguntaAclaracion:
        `📝 Para anotarte este precio (sin sumarlo a gastos), dime ${missing.join(' y ')}.\n` +
        `<i>Ej: Foto con caption "Saturno $1.02" o voz "Polvo de hornear en Saturno $1.02 los 70g"</i>`,
    };
  }

  const combinedExisting = combinarPreciosRealesYObservados(expenses, observedPrices);
  const builtResults: Array<{
    entry: SupplierObservedPrice;
    mejorAlternativa?: ObservedPriceEvaluationResult['mejorAlternativa'];
  }> = [];
  const nowBase = Date.now();
  const batchIdPrefix = `obs-tg-${nowBase.toString(36)}-`;

  for (let idx = 0; idx < validCandidates.length; idx++) {
    const cand = validCandidates[idx];
    const rawProducto = cleanProductNameForStorage(cand.nombreConMarca, proveedor) || cand.nombreConMarca.replace(/\s+/g, ' ').trim();
    const precioOferta = Number(cand.precio || 0);
    const monedaOferta: 'USD' | 'Bs' =
      normalizeObservedCurrencyTag(cand.moneda) ||
      normalizeObservedCurrencyTag(cand.info) ||
      normalizeObservedCurrencyTag(cand.nombreConMarca) ||
      textCurrency ||
      (precioOferta >= 40 ? 'Bs' : 'USD');

    const normAll = normalizeText(`${rawProducto} ${cand.capacidad || ''} ${question}`);
    const retailPackMatch = normAll.match(
      /\b(lata|frasco|botella|sobre|pote|paquete|bolsa|caja|bandeja|rollo|carton)\b/
    );
    const contentMatch = `${cand.capacidad || ''} ${rawProducto} ${question}`.match(
      /(\d+(?:[.,]\d+)?\s*(?:kg|kilos?|g|gr|gramos?|l|lt|litros?|ml|mililitros?|oz|lb|unidades?|u\b))/i
    );

    let cantidad = Number(cand.cantidad ?? intent.cantidad ?? textFallback.cantidad ?? 1);
    if (!Number.isFinite(cantidad) || cantidad <= 0) cantidad = 1;
    let unidad = normalizeObservedUnitToken(cand.unidad || intent.unidad || textFallback.unidad);
    let pesoOContenido = normalizeCapacityLabel(cand.capacidad);

    if (retailPackMatch?.[1]) {
      const packWord = retailPackMatch[1] === 'carton' && /30/.test(normAll) ? 'carton30' : retailPackMatch[1];
      if (
        contentMatch?.[1] &&
        unidad &&
        ['g', 'gr', 'gramo', 'gramos', 'ml', 'mililitro', 'mililitros', 'kg', 'l', 'lt'].includes(
          normalizeText(unidad)
        ) &&
        !new RegExp(`\\b${cantidad}\\s+${packWord}s?\\b`, 'i').test(normAll)
      ) {
        cantidad = 1;
        unidad = packWord;
        if (!pesoOContenido) {
          pesoOContenido = normalizeCapacityLabel(contentMatch[1]);
        }
      } else if (!unidad) {
        unidad = packWord;
        if (!pesoOContenido && contentMatch?.[1]) {
          pesoOContenido = normalizeCapacityLabel(contentMatch[1]);
        }
      } else if (!pesoOContenido && contentMatch?.[1]) {
        pesoOContenido = normalizeCapacityLabel(contentMatch[1]);
      }
    } else if (!pesoOContenido && contentMatch?.[1]) {
      const parsedCap = normalizeCapacityLabel(contentMatch[1]);
      if (parsedCap && unidad && !['g', 'kg', 'l', 'ml'].includes(unidad)) {
        pesoOContenido = parsedCap;
      }
    }

    if (!unidad) {
      unidad = 'unidad';
    }

    const precioBs =
      monedaOferta === 'Bs'
        ? Math.round(precioOferta * 100) / 100
        : Math.round(precioOferta * safeUsd * 100) / 100;
    const precioUSD =
      monedaOferta === 'USD'
        ? Number(precioOferta.toFixed(2))
        : Number((precioOferta / safeUsd).toFixed(2));

    const nombre = capitalizeFirst(rawProducto);
    const productoNormalizado = normalizarProducto(nombre) || normalizeText(nombre);
    const notas = mergeObservedNotes(cand.info, intent.notas);

    const unitRes = calcularPrecioUnitarioObservado({
      nombre,
      cantidad,
      unidad,
      pesoOContenido,
      precioBs,
      precioUSD,
      tasaDolar: safeUsd,
    });

    const entry: SupplierObservedPrice = {
      id: `${batchIdPrefix}${idx}-${Math.random().toString(36).slice(2, 6)}`,
      nombre,
      productoNormalizado,
      proveedor,
      ...(matchedSupObj?.id ? { proveedorId: matchedSupObj.id } : {}),
      cantidad,
      unidad,
      ...(pesoOContenido ? { pesoOContenido } : {}),
      precioBs,
      precioUSD,
      tasaDolar: safeUsd,
      ...(unitRes
        ? {
            unitPriceBs: Number(unitRes.precioBs.toFixed(2)),
            unitPriceUSD: Number(
              (unitRes.precioUSD > 0 ? unitRes.precioUSD : unitRes.precioBs / safeUsd).toFixed(2)
            ),
            unitLabel: unitRes.unidad,
          }
        : {}),
      fecha: getCaracasTodayDate(),
      ...(notas ? { notas } : {}),
      fuente: 'telegram',
      esCompraReal: false,
      createdAt: nowBase + idx,
    };

    let mejorAlternativa: ObservedPriceEvaluationResult['mejorAlternativa'];
    const matchedExisting = findMatchingProductComparisons<CombinedSupplierPriceEntry>(
      nombre,
      combinedExisting
    );
    if (matchedExisting && matchedExisting.rows.length > 0 && unitRes) {
      const sameUnit = matchedExisting.rows.filter(
        (r) =>
          r.unidad === unitRes.unidad &&
          normalizeText(r.proveedor) !== normalizeText(proveedor)
      );
      if (sameUnit.length > 0) {
        const best = sameUnit[0];
        const bestUSD = best.precioUnitUSD > 0 ? best.precioUnitUSD : best.precioUnitBs / safeUsd;
        const ourBs = unitRes.precioBs;
        const diffPct =
          best.precioUnitBs > 0
            ? Number((((ourBs - best.precioUnitBs) / best.precioUnitBs) * 100).toFixed(1))
            : 0;
        mejorAlternativa = {
          proveedor: best.proveedor,
          precioUnitUSD: Number(bestUSD.toFixed(2)),
          precioUnitBs: Number(best.precioUnitBs.toFixed(2)),
          unidad: best.unidad,
          fuenteTipo: best.fuenteTipo,
          diferenciaPct: diffPct,
        };
      }
    }

    builtResults.push({ entry, mejorAlternativa });
  }

  const totalEnProveedor =
    observedPrices.filter((o) => suppliersMatch(o.proveedor, proveedor)).length + builtResults.length;

  const monedaDetectadaPrincipal: 'USD' | 'Bs' | undefined = validCandidates[0]
    ? normalizeObservedCurrencyTag(validCandidates[0].moneda) ||
      normalizeObservedCurrencyTag(validCandidates[0].info) ||
      intent.monedaOferta ||
      textFallback.monedaOferta ||
      (Number(validCandidates[0].precio || 0) >= 40 ? 'Bs' : 'USD')
    : undefined;

  return {
    ok: true,
    entry: builtResults[0].entry,
    mejorAlternativa: builtResults[0].mejorAlternativa,
    entries: builtResults,
    batchIdPrefix,
    fromPhoto: hasPhoto,
    totalEnProveedor,
    tasaDolarBCV: safeUsd,
    monedaDetectada: monedaDetectadaPrincipal,
  };
}

export function formatObservedPriceSavedHtml(res: ObservedPriceEvaluationResult): string {
  if (!res.ok || !res.entry) {
    return (
      res.preguntaAclaracion ||
      '📝 Dime qué producto es, en qué proveedor lo viste y su precio para anotarlo sin sumarlo a gastos.'
    );
  }

  const itemsList = res.entries && res.entries.length > 0
    ? res.entries
    : [{ entry: res.entry, mejorAlternativa: res.mejorAlternativa }];
  const bcvRate = res.tasaDolarBCV || res.entry.tasaDolar;
  const bcvLabel = bcvRate > 0 ? formatVe(bcvRate) : '';

  if (itemsList.length > 1) {
    const supName = itemsList[0].entry.proveedor;
    const header = [
      `📌 <b>${itemsList.length} precios anotados desde foto (NO son compra ni gasto)</b>`,
      `• Proveedor: <b>${escapeTelegramHtml(supName)}</b>${bcvLabel ? ` · BCV: <code>${bcvLabel} Bs/$</code>` : ''}`,
      '',
    ];
    const footer = [
      '',
      `🛡️ <i>Guardados solo como referencia (${res.totalEnProveedor || itemsList.length} anotados en ${escapeTelegramHtml(supName)}). No suman a gastos, flujo de caja ni recetas.</i>`,
    ];

    const buildRows = (compact: boolean): string[] =>
      itemsList.map(({ entry: e }, i) => {
        const pres = e.pesoOContenido
          ? `${e.cantidad} ${e.unidad} · ${e.pesoOContenido}`
          : `${e.cantidad} ${e.unidad}`;
        const unitTag = e.unitLabel === 'litro' ? 'L' : e.unitLabel === 'unidad' ? 'u' : 'kg';
        const unitRef =
          e.unitPriceUSD && e.unitLabel ? ` (<b>$${formatVe(e.unitPriceUSD)}/${unitTag}</b>)` : '';
        if (compact) {
          return `${i + 1}. <b>${escapeTelegramHtml(e.nombre)}</b> (<i>${escapeTelegramHtml(pres)}</i>) — <b>$${formatVe(e.precioUSD)}</b> / <code>${formatVe(e.precioBs, 0)} Bs</code>${unitRef}`;
        }
        const noteLine = e.notas ? `\n   <i>ℹ️ ${escapeTelegramHtml(e.notas)}</i>` : '';
        return `${i + 1}. <b>${escapeTelegramHtml(e.nombre)}</b> · <i>${escapeTelegramHtml(pres)}</i>\n   💵 <b>$${formatVe(e.precioUSD)}</b> / <code>${formatVe(e.precioBs, 0)} Bs</code>${unitRef}${noteLine}`;
      });

    let fullText = [...header, ...buildRows(false), ...footer].join('\n').trim();
    if (fullText.length > 3850) {
      fullText = [...header, ...buildRows(true), ...footer].join('\n').trim();
    }
    if (fullText.length > 3950) {
      const compactRows = buildRows(true);
      const kept: string[] = [];
      for (const r of compactRows) {
        const candidate = [...header, ...kept, r, `... y ${compactRows.length - kept.length - 1} más guardados.`, ...footer]
          .join('\n')
          .trim();
        if (candidate.length > 3920) break;
        kept.push(r);
      }
      const omitted = compactRows.length - kept.length;
      fullText = [
        ...header,
        ...kept,
        ...(omitted > 0 ? [`<i>… y ${omitted} productos más anotados en la lista.</i>`] : []),
        ...footer,
      ]
        .join('\n')
        .trim();
    }
    return fullText;
  }

  const e = res.entry;
  const pres = e.pesoOContenido ? `${e.cantidad} ${e.unidad} · ${e.pesoOContenido}` : `${e.cantidad} ${e.unidad}`;
  const unitTag = e.unitLabel === 'litro' ? 'L' : e.unitLabel === 'unidad' ? 'u' : 'kg';
  const unitPriceChunk =
    e.unitPriceUSD && e.unitLabel ? ` (<b>$${formatVe(e.unitPriceUSD)}/${unitTag}</b>)` : '';
  const priceLine =
    res.monedaDetectada === 'Bs' && bcvLabel
      ? `• Precio: <code>${formatVe(e.precioBs)} Bs</code> ÷ BCV <code>${bcvLabel}</code> = <b>$${formatVe(e.precioUSD)} USD</b>${unitPriceChunk}`
      : `• Precio: <b>$${formatVe(e.precioUSD)} USD</b> (REF) / <code>${formatVe(e.precioBs, 0)} Bs</code>${bcvLabel ? ` <i>(BCV ${bcvLabel})</i>` : ''}${unitPriceChunk}`;
  const lines: string[] = [
    res.fromPhoto
      ? `📌 <b>Precio anotado desde foto (NO es compra ni gasto)</b>`
      : `📌 <b>Precio anotado (NO es compra ni gasto)</b>`,
    `• Producto: <b>${escapeTelegramHtml(e.nombre)}</b>`,
    `• Cantidad y capacidad: <i>${escapeTelegramHtml(pres)}</i>`,
    `• Proveedor: <b>${escapeTelegramHtml(e.proveedor)}</b>`,
    priceLine,
  ];

  if (e.notas) {
    lines.push(`• Info: <i>${escapeTelegramHtml(e.notas)}</i>`);
  }

  if (res.mejorAlternativa) {
    const alt = res.mejorAlternativa;
    const altTag = alt.fuenteTipo === 'observado' ? 'anotado' : 'compra real';
    if (alt.diferenciaPct > 2) {
      lines.push(
        `💡 Ojo: en <b>${escapeTelegramHtml(alt.proveedor)}</b> lo tienes a <b>$${formatVe(alt.precioUnitUSD)}/${unitTag}</b> (${alt.diferenciaPct}% más barato, ${altTag}).`
      );
    } else if (alt.diferenciaPct < -2) {
      lines.push(
        `🏆 Es el mejor precio hasta ahora (en <b>${escapeTelegramHtml(alt.proveedor)}</b> estaba a <b>$${formatVe(alt.precioUnitUSD)}/${unitTag}</b>, ${altTag}).`
      );
    } else {
      lines.push(
        `⚖️ Parecido a <b>${escapeTelegramHtml(alt.proveedor)}</b> (<b>$${formatVe(alt.precioUnitUSD)}/${unitTag}</b>, ${altTag}).`
      );
    }
  }

  lines.push(
    `🛡️ <i>Guardado solo como referencia (${res.totalEnProveedor || 1} anotados en ${escapeTelegramHtml(e.proveedor)}). No suma a gastos, flujo de caja ni recetas.</i>`
  );

  return lines.join('\n').trim();
}

