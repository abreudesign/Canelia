import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  AddOn,
  ConsumptionUnit,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  SupplierObservedPrice,
} from '../types.js';
import { calculateAddOnDerivedCost } from './addOns.js';
import { scoreFuzzyProductSimilarity, singularizeSpanishWord } from './fuzzyProductMatcher.js';
import {
  analyzeExpenseUnitCost,
  calculateIngredientCost,
  computeRecipeEscandalloSummary,
  findCheapestExpenseForIngredient,
  isPackagingItem,
  isPreparationRecipe,
  normalizeText,
  recalculateAllRecipes,
  UnitCostAnalysis,
} from './recipeCostEngine.js';
import { escapeTelegramHtml } from './serverTelegramExpenses.js';
import type { AdvisorIntentResult, ParsedIntentIngredient } from './serverTelegramAdvisorIntents.js';

export interface CanonicalCakeSizeSpec {
  key: '1/4 kilo' | '1/2 kilo' | '1 kilo';
  label: string;
  porcionesEquivalentes: number;
}

export const CANONICAL_CAKE_SIZES: CanonicalCakeSizeSpec[] = [
  { key: '1/4 kilo', label: '1/4 kilo', porcionesEquivalentes: 3 },
  { key: '1/2 kilo', label: 'medio kilo', porcionesEquivalentes: 6 },
  { key: '1 kilo', label: '1 kilo', porcionesEquivalentes: 12 },
];

export interface BudgetIngredientBreakdown {
  nombreSolicitado: string;
  cantidad?: number;
  unidad?: string;
  estado: 'calculado' | 'falta_cantidad' | 'falta_precio' | 'unidad_incompatible' | 'no_identificado';
  insumoEncontrado?: string;
  proveedor?: string;
  fechaCompra?: string;
  precioReferenciaLabel?: string;
  costoUSD: number;
  costoBs: number;
  nota?: string;
}

export interface BudgetAddOnBreakdown {
  id: string;
  nombre: string;
  fuente: 'receta' | 'insumo';
  origen: string;
  multiplicador: number;
  costoPorcionUSD: number;
  costoTotalUSD: number;
  costoTotalBs: number;
  precioVentaPorcionUSD: number;
  precioVentaTotalUSD: number;
  precioVentaTotalBs: number;
}

export interface BudgetPriceOption {
  etiqueta: string;
  margenObjetivoPct: number;
  margenRealPct: number;
  precioBaseUSD: number;
  precioTotalUSD: number;
  precioTotalBs: number;
  gananciaNetaUSD: number;
  gananciaNetaBs: number;
  precioPorPorcionUSD?: number;
  precioPorPorcionBs?: number;
}

export interface CustomOrderBudgetCalculation {
  modo: 'custom_ingredients' | 'existing_recipe' | 'receta_no_encontrada' | 'solo_en_catalogo';
  titulo: string;
  recetaBaseNombre?: string;
  soloEnCatalogo?: boolean;
  catalogoProductoNombre?: string;
  catalogoPrecioUSD?: number;
  precioCatalogoBaseUSD?: number;
  escalaDescripcion?: string;
  tamanoResueltoLabel?: string;
  necesitaAclaracionTamano?: boolean;
  tamanoNoReconocido?: string;
  opcionesTamano?: CanonicalCakeSizeSpec[];
  factorEscala: number;
  porcionesEvaluadas?: number;
  tasaDolarBCV: number;
  tasaEuroBCV: number;
  ingredientes: BudgetIngredientBreakdown[];
  adicionales: BudgetAddOnBreakdown[];
  desgloseRecetaBase?: {
    baseMateriaPrimaUSD: number;
    baseEmpaqueUSD: number;
    baseManoObraUSD: number;
    baseServiciosUSD: number;
    porcionesBase: number;
    porcionesPedidas: number;
    tamanoLabel?: string;
    empaqueDetalleLabel?: string;
    manoObraSinConfigurar: boolean;
    empaqueRevisar: boolean;
    empaqueAlertas?: string[];
    materiaPrimaUSD: number;
    empaqueUSD: number;
    manoObraUSD: number;
    serviciosUSD: number;
    serviciosPorcentaje: number;
    subtotalRecetaUSD: number;
    precioCatalogoEscaladoUSD: number;
  };
  resumenTotales: {
    costoInsumosCalculadosUSD: number;
    costoAdicionalesUSD: number;
    costoTotalCalculadoUSD: number;
    costoTotalCalculadoBs: number;
    precioAdicionalesVentaUSD: number;
    precioAdicionalesVentaBs: number;
    precioCatalogoConAdicionalesUSD?: number;
    precioCatalogoConAdicionalesBs?: number;
    margenCatalogoPct?: number;
    gananciaCatalogoUSD?: number;
    gananciaCatalogoBs?: number;
  };
  opcionesPrecioSugerido: BudgetPriceOption[];
  faltantes: string[];
  advertencias: string[];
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

function sanitizeHtml(raw: string): string {
  if (!raw) return '';
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,!?:;])/g, '$1<i>$2</i>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');

  const tokens: string[] = [];
  text = text.replace(/<\/?(?:b|strong|i|em|code|s|u)>/gi, (match) => {
    const normalized = match.replace(/strong>/gi, 'b>').replace(/em>/gi, 'i>');
    const placeholder = `__TG_TAG_${tokens.length}__`;
    tokens.push(normalized);
    return placeholder;
  });

  text = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  tokens.forEach((tag, idx) => {
    text = text.replace(`__TG_TAG_${idx}__`, tag);
  });

  return text.length > 3700 ? `${text.slice(0, 3650)}…` : text.trim();
}

export function mapConsumptionUnit(rawUnit?: string): ConsumptionUnit {
  const u = normalizeText(rawUnit || '');
  if (!u || u === 'u' || /^unid/.test(u) || /^huevo/.test(u) || /^pza/.test(u) || /^pieza/.test(u)) {
    return 'unidad';
  }
  if (u === 'g' || u === 'gr' || u.startsWith('gramo')) return 'g';
  if (u === 'kg' || u.startsWith('kilo')) return 'kg';
  if (u === 'ml' || u === 'cc' || u.startsWith('mililitro')) return 'ml';
  if (u === 'l' || u === 'lt' || u.startsWith('litro')) return 'l';
  if (u.startsWith('cda') || u.startsWith('cucharad')) return 'cucharada';
  if (u.startsWith('taza')) return 'taza';
  if (u.startsWith('pizca')) return 'pizca';
  if (u.startsWith('rodaja')) return 'rodaja';
  return 'unidad';
}

function normalizeKeepingSlashes(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[^a-z0-9./\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Discards question/sales/pricing fragments (e.g., "¿en cuánto las vendo?") so they never leak as phantom ingredients.
 */
export function isQuestionOrSalesFragment(text: string): boolean {
  const raw = (text || '').trim();
  if (!raw) return true;
  if (raw.includes('?') || raw.includes('¿') || raw.startsWith('¿')) return true;
  const norm = normalizeText(raw);
  if (!norm) return true;
  return /\b(cuanto|cuantos|cuanta|cuantas|vendo|vender|venta|vendes|precio|precios|cuesta|cuestan|cobro|cobrar|vale|valen|sale|salen|saldria|ganancia|margen|cotiz\w*|presupuest\w*|calcul\w*|dime|indicame|en\s+cuanto|a\s+como|cuanto\s+pido|me\s+sale|la\s+vendo|las\s+vendo|lo\s+vendo)\b/.test(
    norm
  );
}

/**
 * Detects standalone cake sizes / portion descriptors (e.g., "1 kilo", "medio kilo", "1/4 kilo", "12 porciones")
 * so they are never treated as custom ingredients.
 */
export function isCakeSizeFragment(text: string): boolean {
  const s = normalizeKeepingSlashes(text)
    .replace(/^(?:de|torta\s+de|torta|tamano)\s+/i, '')
    .trim();
  if (!s) return false;
  return (
    /^(?:1\/4|un\s+cuarto|cuarto)(?:\s+de)?\s*(?:kg|kilos?|kilogramos?)?$/.test(s) ||
    /^(?:1\/2|medio|media|0\.5)(?:\s+de)?\s*(?:kg|kilos?|kilogramos?)$/.test(s) ||
    /^3\/4(?:\s+de)?\s*(?:kg|kilos?|kilogramos?)$/.test(s) ||
    /^(?:un|una)?\s*\d*(?:\.\d+)?\s*(?:kg|kilos?|kilogramos?|porciones?|pedazos?|rebanadas?|tortas?)$/.test(
      s
    ) ||
    /^(?:grande|mediana|mediano|pequena|pequeno|gigante|mega|familiar|mini)$/.test(s)
  );
}

export function stripQuestionClauses(text: string): string {
  return (text || '')
    .replace(/¿[^?]*\??/g, ' ')
    .replace(/[^.!,\n]*\?/g, ' ')
    .replace(
      /,?\s*(?:y\s+)?(?:en\s+cuanto|cuanto|a\s+como|cual\s+es\s+el\s+precio|como\s+(?:la|lo|las|los)\s+vendo|que\s+precio)\b.*$/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function matchActiveAddOns(
  question: string,
  intentAddOns: string[] | undefined,
  addOns: AddOn[]
): AddOn[] {
  const active = (addOns || []).filter((a) => a.activo && a.nombre.trim().length > 0);
  if (active.length === 0) return [];

  const matched = new Map<string, AddOn>();
  const normQuestion = normalizeText(question);

  for (const nameHint of intentAddOns || []) {
    const normHint = normalizeText(nameHint);
    if (!normHint) continue;
    for (const addon of active) {
      const normAddon = normalizeText(addon.nombre);
      if (
        normAddon === normHint ||
        normAddon.includes(normHint) ||
        normHint.includes(normAddon)
      ) {
        matched.set(addon.id, addon);
      }
    }
  }

  for (const addon of active) {
    const normAddon = normalizeText(addon.nombre);
    if (normAddon && normQuestion.includes(normAddon)) {
      matched.set(addon.id, addon);
    }
  }

  return Array.from(matched.values());
}

function isAddOnToken(name: string, activeAddOns: AddOn[]): AddOn | undefined {
  const norm = normalizeText(name);
  if (!norm) return undefined;
  return activeAddOns.find((a) => {
    const na = normalizeText(a.nombre);
    return na === norm || na.includes(norm) || (norm.length >= 4 && norm.includes(na));
  });
}

function hasFuzzyCatalogOrIngredientMatch(
  name: string,
  catalog: ProductCatalogItem[],
  recipes: Recipe[],
  expenses: ExpenseItem[],
  observedPrices: SupplierObservedPrice[]
): boolean {
  const normTarget = normalizeText(name);
  if (!normTarget || normTarget.length < 2) return false;

  const candidates: string[] = [];
  for (const c of catalog || []) {
    if (c?.nombre) candidates.push(c.nombre);
  }
  for (const r of recipes || []) {
    for (const ing of r.ingredientes || []) {
      if (ing?.nombreInsumo) candidates.push(ing.nombreInsumo);
    }
  }
  for (const e of expenses || []) {
    if (e?.nombre) candidates.push(e.nombre);
  }
  for (const o of observedPrices || []) {
    if (o?.nombre) candidates.push(o.nombre);
  }

  for (const cand of candidates) {
    const normCand = normalizeText(cand);
    if (!normCand) continue;
    if (
      normCand === normTarget ||
      normCand.includes(normTarget) ||
      (normTarget.length >= 4 && normTarget.includes(normCand))
    ) {
      return true;
    }
    if (scoreFuzzyProductSimilarity(name, cand).score >= 0.45) {
      return true;
    }
  }
  return false;
}

export function fallbackParseIngredientsFromText(
  question: string,
  activeAddOns: AddOn[]
): ParsedIntentIngredient[] {
  const cleanedQ = stripQuestionClauses(question).replace(/(\d),(\d)/g, '$1.$2');
  const bodyMatch = cleanedQ.match(
    /(?::|\blleva\b|\bingredientes\b:?|\bcon\b(?=\s+\d+(?:\.\d+)?\s*(?:kg|kilos?|g|gr|gramos?|ml|mililitros?|l|lt|litros?|cc|cdas?|cucharadas?|tazas?|unidades?|u|huevos?)))\s*(.+)$/i
  );
  const body = bodyMatch?.[1] || '';
  if (!body) return [];

  const segments = body
    .split(/(?:,|\n|\s+y\s+)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const parsed: ParsedIntentIngredient[] = [];
  for (const seg of segments) {
    if (isQuestionOrSalesFragment(seg)) continue;

    const withoutFiller = seg
      .replace(/^(?:lleva|con|de|un|una|unos|unas)\s+/i, '')
      .trim();
    if (!withoutFiller || isQuestionOrSalesFragment(withoutFiller) || isCakeSizeFragment(withoutFiller)) {
      continue;
    }

    const qtyUnitMatch = withoutFiller.match(
      /^(\d+(?:\.\d+)?)\s*(kg|kilos?|g|gr|gramos?|ml|mililitros?|l|lt|litros?|cc|cdas?|cucharadas?|tazas?|unidades?|unid\.?|u|huevos?|pzas?|rodajas?)\s+(?:de\s+)?(.+)$/i
    );
    if (qtyUnitMatch) {
      const itemName = qtyUnitMatch[3].trim();
      if (!isQuestionOrSalesFragment(itemName) && !isCakeSizeFragment(itemName)) {
        const isEggUnit = /^huevos?$/i.test(qtyUnitMatch[2]);
        parsed.push({
          cantidad: parseFloat(qtyUnitMatch[1]),
          unidad: isEggUnit ? 'unidad' : qtyUnitMatch[2],
          nombre: isEggUnit ? `${qtyUnitMatch[2]} ${itemName}`.trim() : itemName,
        });
      }
      continue;
    }

    const bareNumMatch = withoutFiller.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);
    if (bareNumMatch) {
      const itemName = bareNumMatch[2].trim();
      if (!isQuestionOrSalesFragment(itemName) && !isCakeSizeFragment(withoutFiller)) {
        parsed.push({
          cantidad: parseFloat(bareNumMatch[1]),
          unidad: 'unidad',
          nombre: itemName,
        });
      }
      continue;
    }

    if (isAddOnToken(withoutFiller, activeAddOns)) {
      continue;
    }

    parsed.push({ nombre: withoutFiller });
  }

  return parsed;
}

export function findFallbackIngredientPriceInRecipes(
  ingredientName: string,
  recipes: Recipe[]
): UnitCostAnalysis | null {
  const targetNorm = normalizeText(ingredientName);
  if (!targetNorm) return null;
  const targetTokens = targetNorm.split(/\s+/).filter((t) => t.length >= 3);

  let best: { analysis: UnitCostAnalysis; score: number } | null = null;
  for (const rec of recipes) {
    for (const ing of rec.ingredientes || []) {
      if (!ing.costoUnitarioBaseUSD || ing.costoUnitarioBaseUSD <= 0) continue;
      const ingNorm = normalizeText(ing.nombreInsumo || '');
      let score = 0;
      if (ingNorm === targetNorm) score = 10;
      else if (ingNorm.includes(targetNorm) || targetNorm.includes(ingNorm)) score = 6;
      else if (targetTokens.length > 0 && targetTokens.every((t) => ingNorm.includes(t))) score = 4;

      if (score > 0) {
        const uRef = (ing.unidadCompraReferencia || 'kg').toLowerCase();
        const baseUnit: 'g' | 'ml' | 'unidad' =
          uRef === 'l' || uRef === 'ml'
            ? 'ml'
            : uRef === 'unidad' || uRef === 'unidades'
            ? 'unidad'
            : 'g';
        const refLabel: 'kg' | 'L' | 'unidad' =
          baseUnit === 'ml' ? 'L' : baseUnit === 'unidad' ? 'unidad' : 'kg';
        const refCost =
          ing.costoCompraUSD && ing.costoCompraUSD > 0
            ? ing.costoCompraUSD
            : baseUnit === 'unidad'
            ? ing.costoUnitarioBaseUSD
            : ing.costoUnitarioBaseUSD * 1000;

        const analysis: UnitCostAnalysis = {
          baseUnit,
          costoBaseUSD: ing.costoUnitarioBaseUSD,
          unitReferenceCostUSD: Number(refCost.toFixed(4)),
          unitReferenceLabel: refLabel,
          cantidadCompra: ing.cantidadCompraReferencia || 1,
          unidadCompra: refLabel,
          costoCompraUSD: refCost,
          descripcionCompra: `${ing.nombreInsumo} (ref. receta "${rec.nombre}": $${refCost.toFixed(2)}/${refLabel})`,
          expenseId: ing.matchedExpenseId || rec.id,
          fechaCompra: '',
          proveedor: `Receta: ${rec.nombre}`,
        };

        if (!best || score > best.score || analysis.costoBaseUSD < best.analysis.costoBaseUSD) {
          best = { analysis, score };
        }
      }
    }
  }

  return best ? best.analysis : null;
}

export function findFallbackObservedIngredientPrice(
  ingredientName: string,
  observedPrices: SupplierObservedPrice[],
  usdRate: number
): UnitCostAnalysis | null {
  if (!observedPrices || observedPrices.length === 0) return null;
  const targetNorm = normalizeText(ingredientName);
  if (!targetNorm) return null;
  const targetTokens = targetNorm.split(/\s+/).filter((t) => t.length >= 3);

  let best: { analysis: UnitCostAnalysis; score: number } | null = null;
  for (const obs of observedPrices) {
    if (!obs || (obs.precioBs <= 0 && obs.precioUSD <= 0)) continue;
    const obsNorm = normalizeText(obs.nombre || '');
    let score = 0;
    if (obsNorm === targetNorm) score = 10;
    else if (obsNorm.includes(targetNorm) || targetNorm.includes(obsNorm)) score = 6;
    else if (targetTokens.length > 0 && targetTokens.every((t) => obsNorm.includes(t))) score = 4;
    if (score === 0) continue;

    const costoUSD =
      obs.precioUSD > 0
        ? obs.precioUSD
        : usdRate > 0
        ? obs.precioBs / usdRate
        : 0;
    if (costoUSD <= 0) continue;

    const virtualExp: ExpenseItem = {
      id: obs.id,
      fecha: obs.fecha || '',
      tipo: 'reabastecimiento',
      nombre: obs.nombre,
      cantidad: obs.cantidad || 1,
      unidad: obs.unidad || 'unidad',
      pesoOContenido: obs.pesoOContenido,
      costoBs: obs.precioBs,
      tasaDolar: obs.tasaDolar || usdRate,
      costoUSD,
      proveedor: obs.proveedor,
      createdAt: obs.createdAt || 0,
    };

    const analysis = analyzeExpenseUnitCost(virtualExp);
    if (!analysis || analysis.costoBaseUSD <= 0) continue;

    const annotated: UnitCostAnalysis = {
      ...analysis,
      descripcionCompra: `${obs.nombre} (precio anotado sin compra${obs.proveedor ? ` en ${obs.proveedor}` : ''})`,
      proveedor: obs.proveedor ? `${obs.proveedor} (anotado)` : 'Anotado sin compra',
    };

    if (!best || score > best.score || annotated.costoBaseUSD < best.analysis.costoBaseUSD) {
      best = { analysis: annotated, score };
    }
  }

  return best ? best.analysis : null;
}

/**
 * Matches a recipe prioritizing main Recetario cakes/products over auxiliary PREPARACIÓN entries.
 * Preparations only become primary if the user explicitly asks solely about them (e.g. "¿cuánto cuesta el nevado solo?")
 * or when no main recipe matches.
 */
export function matchExistingRecipeForBudget(
  recetaHint: string | undefined,
  question: string,
  recipes: Recipe[],
  activeAddOns: AddOn[] = []
): Recipe | null {
  if (!recipes || recipes.length === 0) return null;

  const stop = new Set([
    'necesito', 'presupuesto', 'presupuestar', 'presupuestame', 'cotizacion', 'cotizar',
    'cotizame', 'pedido', 'para', 'con', 'sin', 'de', 'del', 'la', 'el', 'un', 'una', 'unos',
    'unas', 'por', 'kilo', 'kilos', 'kg', 'gramos', 'gr', 'medio', 'cuarto', 'porciones', 'pedazos',
    'unidad', 'unidades', 'tortas', 'lleva', 'hacer', 'cuanto', 'cuesta', 'sale', 'cobrar', 'vendo',
    'vender', 'precio', 'solo', 'sola', 'solamente', 'unicamente', 'preparacion',
  ]);

  const activeAddOnTokens = new Set<string>();
  for (const a of activeAddOns || []) {
    if (!a?.activo || !a?.nombre) continue;
    for (const tok of normalizeText(a.nombre).split(/\s+/)) {
      if (tok.length >= 3) {
        activeAddOnTokens.add(singularizeSpanishWord(tok));
      }
    }
  }

  const scoreAgainstPool = (
    pool: Recipe[],
    textQuery: string,
    hint: string | undefined,
    stripAddOnTokens: boolean
  ): { recipe: Recipe | null; score: number } => {
    const combinedRaw = [textQuery, hint].filter(Boolean).join(' ');
    const normQuery = normalizeText(combinedRaw);
    const queryTokens = normQuery
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !stop.has(w) && !/^\d+$/.test(w))
      .filter((w) => !stripAddOnTokens || !activeAddOnTokens.has(singularizeSpanishWord(w)));

    const normHint = hint ? normalizeText(hint) : '';
    let bestRecipe: Recipe | null = null;
    let bestScore = 0;

    for (const rec of pool) {
      const normRec = normalizeText(rec.nombre);
      const recTokens = normRec.split(/\s+/).filter((w) => w.length >= 2);
      const recSingTokens = recTokens.map(singularizeSpanishWord);
      let score = 0;

      if (normHint && normRec === normHint) {
        score += 20;
      } else if (normHint && normHint.length >= 4 && normRec.includes(normHint)) {
        score += 10;
      }

      for (const qt of queryTokens) {
        const sQt = singularizeSpanishWord(qt);
        const matched = recTokens.some(
          (rt, idx) =>
            rt === qt ||
            recSingTokens[idx] === sQt ||
            (qt.length >= 4 && rt.startsWith(qt)) ||
            (sQt.length >= 4 && recSingTokens[idx].startsWith(sQt))
        );
        if (matched) {
          score += qt === 'torta' ? 1 : 4;
        }
      }

      const flavorTokens = queryTokens.filter(
        (t) => t !== 'torta' && t !== 'grande' && t !== 'pequena' && t !== 'mediana'
      );
      if (flavorTokens.length > 0) {
        const matchedFlavor = flavorTokens.some((ft) => {
          const sFt = singularizeSpanishWord(ft);
          return recTokens.some(
            (rt, idx) =>
              rt === ft ||
              recSingTokens[idx] === sFt ||
              (ft.length >= 4 && rt.startsWith(ft)) ||
              (sFt.length >= 4 && recSingTokens[idx].startsWith(sFt))
          );
        });
        if (!matchedFlavor && !normRec.includes(flavorTokens.join(' '))) {
          score = Math.min(score, 1);
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestRecipe = rec;
      }
    }

    return { recipe: bestScore >= 3 ? bestRecipe : null, score: bestScore };
  };

  const mainRecipes = recipes.filter((r) => !isPreparationRecipe(r));
  const prepRecipes = recipes.filter((r) => isPreparationRecipe(r));

  const normQuestion = normalizeText(question);
  const hintLooksPrep = Boolean(
    recetaHint &&
      prepRecipes.some((p) => {
        const np = normalizeText(p.nombre);
        const nh = normalizeText(recetaHint);
        return nh && (np === nh || np.includes(nh) || (nh.length >= 4 && nh.includes(np.replace(/^preparacion\s+/, ''))));
      })
  );
  const safeHintForMain = hintLooksPrep ? undefined : recetaHint;

  const mainQuestionHit = scoreAgainstPool(mainRecipes, question, safeHintForMain, true);
  const prepHit = scoreAgainstPool(prepRecipes, question || recetaHint || '', recetaHint, false);

  const explicitSolePrep =
    Boolean(prepHit.recipe) &&
    /\b(solo|sola|solamente|unicamente|puro|pura)\b/.test(normQuestion);

  if (explicitSolePrep && prepHit.recipe) {
    return prepHit.recipe;
  }

  if (mainQuestionHit.recipe) {
    return mainQuestionHit.recipe;
  }

  if (safeHintForMain) {
    const mainHintHit = scoreAgainstPool(mainRecipes, safeHintForMain, safeHintForMain, false);
    if (mainHintHit.recipe) return mainHintHit.recipe;
  }

  return prepHit.recipe;
}

/**
 * Matches a product from the Catalog when no Recipe exists in Recetario.
 */
export function findBestCatalogMatch(
  query: string,
  catalog: ProductCatalogItem[] = []
): ProductCatalogItem | null {
  if (!catalog || catalog.length === 0) return null;
  const raw = (query || '').trim();
  if (!raw) return null;

  const stop = new Set([
    'necesito', 'presupuesto', 'presupuestar', 'presupuestame', 'cotizacion', 'cotizar',
    'cotizame', 'pedido', 'para', 'con', 'sin', 'de', 'del', 'la', 'el', 'un', 'una', 'unos',
    'unas', 'por', 'kilo', 'kilos', 'kg', 'gramos', 'gr', 'medio', 'cuarto', 'porciones', 'pedazos',
    'unidad', 'unidades', 'tortas', 'torta', 'lleva', 'hacer', 'cuanto', 'cuesta', 'sale', 'cobrar', 'vendo',
    'vender', 'precio', 'solo', 'sola', 'solamente', 'unicamente', 'preparacion', 'dime', 'indicame',
  ]);

  const normQuery = normalizeText(raw);
  const qTokens = normQuery.split(/\s+/).filter((w) => w.length >= 2 && !stop.has(w) && !/^\d+$/.test(w));

  let bestItem: ProductCatalogItem | null = null;
  let bestScore = 0;

  for (const item of catalog) {
    const normName = normalizeText(item.nombre);
    if (!normName) continue;

    if (normName === normQuery) {
      return item;
    }

    let score = 0;
    if (normQuery.length >= 4 && normName.includes(normQuery)) {
      score += 15;
    } else if (normName.length >= 4 && normQuery.includes(normName)) {
      score += 12;
    }

    const itemTokens = normName.split(/\s+/).filter((w) => w.length >= 2);
    const itemSingTokens = itemTokens.map(singularizeSpanishWord);

    for (const qt of qTokens) {
      const sQt = singularizeSpanishWord(qt);
      const matched = itemTokens.some(
        (it, idx) =>
          it === qt ||
          itemSingTokens[idx] === sQt ||
          (qt.length >= 4 && it.startsWith(qt)) ||
          (sQt.length >= 4 && itemSingTokens[idx].startsWith(sQt))
      );
      if (matched) {
        score += 4;
      }
    }

    // Size bonus if query mentions grande / pequeña
    if (/\bgrande\b/.test(normQuery) && /\bgrande\b/.test(normName)) score += 3;
    if (/\b(pequena|pequeno|mini)\b/.test(normQuery) && /\b(pequena|pequeno)\b/.test(normName)) score += 3;

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestScore >= 3 ? bestItem : null;
}

type DetectedCakeSize =
  | {
      kind: 'canonical';
      canonical: CanonicalCakeSizeSpec;
      porcionesPedidas: number;
      porcionesEvaluadas?: number;
    }
  | {
      kind: 'weight_numeric';
      grams: number;
      porcionesPedidas: number;
      label: string;
      porcionesEvaluadas?: number;
    }
  | {
      kind: 'portions';
      porcionesPedidas: number;
      cutWholeCake: boolean;
      label: string;
    }
  | {
      kind: 'units';
      units: number;
      label: string;
    }
  | {
      kind: 'unrecognized';
      rawLabel: string;
    }
  | {
      kind: 'default';
    };

function detectCakeSizeRequest(
  question: string,
  intent: AdvisorIntentResult,
  matchedRecipe: Recipe
): DetectedCakeSize {
  const normQSlashes = normalizeKeepingSlashes(stripQuestionClauses(question) || question);
  const unitHint = normalizeKeepingSlashes(intent.unidad || '');
  const searchSources = [unitHint, normQSlashes].filter(Boolean);

  // Detect optional explicit slice split alongside weight (e.g. "1 kilo picada en 12 pedazos")
  const sliceMatch = normQSlashes.match(
    /\b(?:pico|divido|corto|parto|picada|dividida|cortada|partida)\s+(?:en\s+)?(\d{1,2})\s*(?:pedazos?|porciones?)?\b/
  );
  const sliceCountFromCut = sliceMatch?.[1] ? parseInt(sliceMatch[1], 10) : undefined;

  for (const src of searchSources) {
    if (
      /\b1\/4\s*(?:de\s+)?(?:kg|kilos?|kilogramos?)\b/.test(src) ||
      /\b(?:un\s+)?cuarto\s+(?:de\s+)?(?:kg|kilos?|kilogramos?)\b/.test(src) ||
      /\b0\.25\s*(?:kg|kilos?)\b/.test(src) ||
      /\b250\s*(?:g|gr|gramos?)\b/.test(src)
    ) {
      return {
        kind: 'canonical',
        canonical: CANONICAL_CAKE_SIZES[0],
        porcionesPedidas: 3,
        porcionesEvaluadas: sliceCountFromCut,
      };
    }

    if (
      /\b1\/2\s*(?:de\s+)?(?:kg|kilos?|kilogramos?)\b/.test(src) ||
      /\bmedi[oa]\s*(?:kg|kilos?|kilogramos?)\b/.test(src) ||
      /\b0\.5\s*(?:kg|kilos?)\b/.test(src) ||
      /\b500\s*(?:g|gr|gramos?)\b/.test(src)
    ) {
      return {
        kind: 'canonical',
        canonical: CANONICAL_CAKE_SIZES[1],
        porcionesPedidas: 6,
        porcionesEvaluadas: sliceCountFromCut,
      };
    }

    if (
      /\b1\s*(?:kg|kilos?|kilogramos?)\b/.test(src) ||
      /\bun\s+(?:kg|kilo|kilogramo)\b/.test(src) ||
      /\b1000\s*(?:g|gr|gramos?)\b/.test(src)
    ) {
      return {
        kind: 'canonical',
        canonical: CANONICAL_CAKE_SIZES[2],
        porcionesPedidas: 12,
        porcionesEvaluadas: sliceCountFromCut,
      };
    }
  }

  // Explicit portion/slice count when not matched as canonical weight
  if (intent.cantidad && intent.cantidad > 0 && /^(?:porcion|porciones|pedazo|pedazos|rebanada|rebanadas)$/.test(normalizeText(intent.unidad || ''))) {
    return {
      kind: 'portions',
      porcionesPedidas: intent.cantidad,
      cutWholeCake: Boolean(sliceCountFromCut),
      label: `${intent.cantidad} porciones`,
    };
  }

  // Check numeric weight / portions / units from intent or question
  let reqQty = intent.cantidad && intent.cantidad > 0 ? intent.cantidad : 0;
  let reqUnit = normalizeText(intent.unidad || '');

  if (reqQty <= 0) {
    const m = normQSlashes.match(
      /(\d+(?:\.\d+)?)\s*(kg|kilos?|kilogramos?|g|gr|gramos?|porciones?|pedazos?|rebanadas?|tortas?|unidades?)\b/
    );
    if (m) {
      reqQty = parseFloat(m[1]);
      reqUnit = normalizeText(m[2]);
    }
  }

  if (reqQty > 0) {
    if (/^(?:kg|kilo|kilos|kilogramos?)$/.test(reqUnit)) {
      if (Math.abs(reqQty - 0.25) < 0.01) {
        return { kind: 'canonical', canonical: CANONICAL_CAKE_SIZES[0], porcionesPedidas: 3 };
      }
      if (Math.abs(reqQty - 0.5) < 0.01) {
        return { kind: 'canonical', canonical: CANONICAL_CAKE_SIZES[1], porcionesPedidas: 6 };
      }
      if (Math.abs(reqQty - 1) < 0.01) {
        return { kind: 'canonical', canonical: CANONICAL_CAKE_SIZES[2], porcionesPedidas: 12 };
      }
      const kgLabel = `${Number(reqQty.toFixed(2)).toString().replace('.', ',')} kilos`;
      return {
        kind: 'weight_numeric',
        grams: reqQty * 1000,
        porcionesPedidas: Math.max(1, Math.round(reqQty * 12)),
        label: kgLabel,
        porcionesEvaluadas: sliceCountFromCut,
      };
    }
    if (/^(?:g|gr|gramos?)$/.test(reqUnit)) {
      return {
        kind: 'weight_numeric',
        grams: reqQty,
        porcionesPedidas: Math.max(1, Math.round((reqQty / 1000) * 12)),
        label: `${reqQty} g`,
        porcionesEvaluadas: sliceCountFromCut,
      };
    }
    if (/^(?:porcion|porciones|pedazo|pedazos|rebanada|rebanadas)$/.test(reqUnit)) {
      return {
        kind: 'portions',
        porcionesPedidas: reqQty,
        cutWholeCake: Boolean(sliceCountFromCut),
        label: `${reqQty} porciones`,
      };
    }
    return {
      kind: 'units',
      units: reqQty,
      label: `${reqQty} × ${matchedRecipe.nombre}`,
    };
  }

  // Unrecognized qualitative size check (ignore words present in the matched recipe name itself, like "grande" or "pequeña")
  const normRecName = normalizeText(matchedRecipe.nombre || '');
  const unrecognizedMatches = [
    unitHint,
    normQSlashes,
  ]
    .filter(Boolean)
    .map((src) =>
      src.match(
        /\b(gigante|mega|super|extra\s+grande|extra|mini|micro|xl|xxl|familiar|mediana|mediano|tres\s+cuartos|3\/4\s*(?:de\s+)?(?:kg|kilos?)?|(?:media\s+)?libra|\d+\s*pisos?)\b/
      )
    )
    .find(Boolean);

  if (unrecognizedMatches?.[1]) {
    const rawLabel = unrecognizedMatches[1].trim();
    if (!normRecName.includes(normalizeText(rawLabel))) {
      return { kind: 'unrecognized', rawLabel };
    }
  }

  // If unitHint itself has a non-empty non-canonical size word not in recipe name or unit enum
  if (
    unitHint &&
    !/^(?:unidad|unidades|porcion|porciones|pedazo|pedazos|torta|tortas|tanda|tandas)$/.test(unitHint) &&
    !normRecName.includes(normalizeText(unitHint))
  ) {
    return { kind: 'unrecognized', rawLabel: intent.unidad || unitHint };
  }

  return { kind: 'default' };
}

function buildPriceOption(params: {
  etiqueta: string;
  margenObjetivoPct: number;
  baseCostUSD: number;
  addOnsCostUSD: number;
  addOnsPriceUSD: number;
  usdRate: number;
  porciones?: number;
}): BudgetPriceOption {
  const {
    etiqueta,
    margenObjetivoPct,
    baseCostUSD,
    addOnsCostUSD,
    addOnsPriceUSD,
    usdRate,
    porciones,
  } = params;
  const targetRatio = Math.min(0.85, Math.max(0.1, margenObjetivoPct / 100));
  const precioBaseUSD = baseCostUSD > 0 ? Number((baseCostUSD / (1 - targetRatio)).toFixed(2)) : 0;
  const precioTotalUSD = Number((precioBaseUSD + addOnsPriceUSD).toFixed(2));
  const totalCostUSD = Number((baseCostUSD + addOnsCostUSD).toFixed(2));
  const gananciaNetaUSD = Number((precioTotalUSD - totalCostUSD).toFixed(2));
  const margenRealPct = precioTotalUSD > 0 ? Number(((gananciaNetaUSD / precioTotalUSD) * 100).toFixed(1)) : 0;

  return {
    etiqueta,
    margenObjetivoPct,
    margenRealPct,
    precioBaseUSD,
    precioTotalUSD,
    precioTotalBs: Math.round(precioTotalUSD * usdRate),
    gananciaNetaUSD,
    gananciaNetaBs: Math.round(gananciaNetaUSD * usdRate),
    ...(porciones && porciones > 1
      ? {
          precioPorPorcionUSD: Number((precioTotalUSD / porciones).toFixed(2)),
          precioPorPorcionBs: Math.round((precioTotalUSD / porciones) * usdRate),
        }
      : {}),
  };
}

/**
 * Pure deterministic calculator for `presupuesto_pedido`.
 * Computes ALL costs, scaling formulas, margins, and add-ons in TypeScript using `recipeCostEngine.ts` + live Firebase data.
 */
export function computeOrderBudgetFromFirebase(params: {
  question: string;
  intent: AdvisorIntentResult;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  catalog: ProductCatalogItem[];
  addOns: AddOn[];
  usdRate: number;
  eurRate: number;
}): CustomOrderBudgetCalculation {
  const {
    question,
    intent,
    recipes,
    expenses,
    observedPrices = [],
    catalog,
    addOns,
    usdRate,
    eurRate,
  } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;

  const recalculatedRecipes = recalculateAllRecipes(recipes, expenses, safeEur);
  const activeAddOns = (addOns || []).filter((a) => a.activo && a.nombre.trim().length > 0);
  const matchedAddOns = matchActiveAddOns(question, intent.adicionales, activeAddOns);
  const matchedAddOnIds = new Set(matchedAddOns.map((a) => a.id));

  // Match main recipe with cake > preparation priority FIRST so spurious recipe echoes/size items can be filtered cleanly
  const matchedRecipeCandidate = matchExistingRecipeForBudget(
    intent.receta,
    question,
    recalculatedRecipes,
    activeAddOns
  );

  // Build ingredient list (combining Gemini extracted ingredients + fallback only when Gemini omitted them)
  const rawIngredients: ParsedIntentIngredient[] =
    intent.ingredientes && intent.ingredientes.length > 0
      ? [...intent.ingredientes]
      : fallbackParseIngredientsFromText(question, activeAddOns);

  // Clean & classify parsed ingredients
  const normMatchedRecName = matchedRecipeCandidate ? normalizeText(matchedRecipeCandidate.nombre) : '';
  const normHintRecName = intent.receta ? normalizeText(intent.receta) : '';

  const filteredIngredients: Array<ParsedIntentIngredient & { noIdentificado?: boolean }> = [];
  for (const ing of rawIngredients) {
    const rawName = (ing?.nombre || '').trim();
    if (!rawName) continue;

    // 1. Discard question / sales / pricing fragments ("¿en cuánto las vendo?", "precio?", etc.)
    if (isQuestionOrSalesFragment(rawName)) {
      continue;
    }

    // 2. Discard standalone cake size items ("1 kilo", "medio kilo", "1/4 kilo", "12 porciones")
    if (isCakeSizeFragment(rawName)) {
      continue;
    }

    // 3. Move active add-on tokens without raw weight/volume into matchedAddOns
    const addOnHit = isAddOnToken(rawName, activeAddOns);
    if (addOnHit && (ing.cantidad === undefined || ing.cantidad <= 0)) {
      if (!matchedAddOnIds.has(addOnHit.id)) {
        matchedAddOns.push(addOnHit);
        matchedAddOnIds.add(addOnHit.id);
      }
      continue;
    }

    // 4. If a main recipe matched and item without quantity echoes the recipe name itself, skip it
    const normItem = normalizeText(rawName);
    if (
      matchedRecipeCandidate &&
      (ing.cantidad === undefined || ing.cantidad <= 0) &&
      (normItem === normMatchedRecName ||
        normItem === normHintRecName ||
        (normItem.length >= 4 && normMatchedRecName.includes(normItem)))
    ) {
      continue;
    }

    const hasQtyUnit = Boolean(ing.cantidad !== undefined && ing.cantidad > 0 && ing.unidad && ing.unidad.trim());
    const hasFuzzyMatch = hasFuzzyCatalogOrIngredientMatch(
      rawName,
      catalog,
      recalculatedRecipes,
      expenses,
      observedPrices
    );

    if (!hasQtyUnit && !hasFuzzyMatch) {
      filteredIngredients.push({ ...ing, noIdentificado: true });
    } else {
      filteredIngredients.push(ing);
    }
  }

  const hasAnyValidCustomIngredient = filteredIngredients.some((i) => !i.noIdentificado);
  const useCustomIngredientsMode =
    filteredIngredients.length > 0 &&
    (hasAnyValidCustomIngredient || !matchedRecipeCandidate);

  const faltantes: string[] = [];
  const advertencias: string[] = [];

  const computeAddOnsSummary = (multiplier: number): BudgetAddOnBreakdown[] =>
    matchedAddOns.map((addon) => {
      const derived = calculateAddOnDerivedCost(addon, recalculatedRecipes, catalog, safeEur);
      const precioUnitUSD = Number(((addon.precioVentaBs || 0) / safeUsd).toFixed(2));
      const costoUnitBs =
        derived.isValid && derived.costoPorcionBs > 0 ? derived.costoPorcionBs : addon.costoPorcionBs || 0;
      const costoUnitUSD =
        derived.isValid && derived.costoPorcionUSD > 0
          ? derived.costoPorcionUSD
          : Number((costoUnitBs / safeUsd).toFixed(2));

      const costoTotalUSD = Number((costoUnitUSD * multiplier).toFixed(2));
      const precioVentaTotalUSD = Number((precioUnitUSD * multiplier).toFixed(2));

      return {
        id: addon.id,
        nombre: addon.nombre,
        fuente: addon.fuente,
        origen: derived.sourceName,
        multiplicador: Number(multiplier.toFixed(2)),
        costoPorcionUSD: costoUnitUSD,
        costoTotalUSD,
        costoTotalBs: Math.round(costoTotalUSD * safeUsd),
        precioVentaPorcionUSD: precioUnitUSD,
        precioVentaTotalUSD,
        precioVentaTotalBs: Math.round(precioVentaTotalUSD * safeUsd),
      };
    });

  // ═══════════════════════════════════════════════════════
  // CASO 1 — Pedido descrito ingrediente por ingrediente
  // ═══════════════════════════════════════════════════════
  if (useCustomIngredientsMode) {
    const ingredientRows: BudgetIngredientBreakdown[] = [];

    for (const ing of filteredIngredients) {
      if (ing.noIdentificado) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          cantidad: ing.cantidad,
          unidad: ing.unidad,
          estado: 'no_identificado',
          costoUSD: 0,
          costoBs: 0,
          nota: 'No identificado (sin coincidencia en catálogo ni formato cantidad + unidad)',
        });
        faltantes.push(
          `${ing.nombre}: no identificado en tu catálogo ni tiene formato cantidad + unidad (no sumado al costo)`
        );
        continue;
      }

      const cheapest =
        findCheapestExpenseForIngredient(ing.nombre, expenses) ||
        findFallbackIngredientPriceInRecipes(ing.nombre, recalculatedRecipes) ||
        findFallbackObservedIngredientPrice(ing.nombre, observedPrices, safeUsd);

      if (!cheapest) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          cantidad: ing.cantidad,
          unidad: ing.unidad,
          estado: 'falta_precio',
          costoUSD: 0,
          costoBs: 0,
          nota: 'Sin precio registrado en gastos ni recetas',
        });
        faltantes.push(
          `${ing.nombre}${ing.cantidad ? ` (${ing.cantidad}${ing.unidad ? ' ' + ing.unidad : ''})` : ''}: no tiene precio registrado en tus gastos`
        );
        continue;
      }

      const refLabel = `$${cheapest.unitReferenceCostUSD.toFixed(2)}/${cheapest.unitReferenceLabel}`;
      if (ing.cantidad === undefined || ing.cantidad <= 0) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          estado: 'falta_cantidad',
          insumoEncontrado: cheapest.descripcionCompra,
          proveedor: cheapest.proveedor || undefined,
          fechaCompra: cheapest.fechaCompra || undefined,
          precioReferenciaLabel: refLabel,
          costoUSD: 0,
          costoBs: 0,
          nota: `Falta cantidad (ref: ${refLabel}${cheapest.proveedor ? ` en ${cheapest.proveedor}` : ''})`,
        });
        faltantes.push(
          `${ing.nombre}: falta la cantidad exacta (tu última/mejor ref es ${refLabel}${cheapest.proveedor ? ` en ${cheapest.proveedor}` : ''})`
        );
        continue;
      }

      const cleanUnit = mapConsumptionUnit(ing.unidad);
      const isWeightCons =
        cleanUnit === 'g' ||
        cleanUnit === 'kg' ||
        cleanUnit === 'cucharada' ||
        cleanUnit === 'taza' ||
        cleanUnit === 'pizca';
      const isLiquidCons = cleanUnit === 'ml' || cleanUnit === 'l';
      const isUnitCons = cleanUnit === 'unidad' || cleanUnit === 'rodaja';
      const isPowderedMilk =
        cheapest.baseUnit === 'g' &&
        normalizeText(cheapest.descripcionCompra).includes('leche') &&
        normalizeText(cheapest.descripcionCompra).includes('polvo');

      const incompatible =
        (cheapest.baseUnit === 'g' && isLiquidCons && !isPowderedMilk) ||
        (cheapest.baseUnit === 'ml' && isWeightCons) ||
        ((cheapest.baseUnit === 'g' || cheapest.baseUnit === 'ml') && isUnitCons);

      if (incompatible) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          cantidad: ing.cantidad,
          unidad: ing.unidad || cleanUnit,
          estado: 'unidad_incompatible',
          insumoEncontrado: cheapest.descripcionCompra,
          proveedor: cheapest.proveedor || undefined,
          fechaCompra: cheapest.fechaCompra || undefined,
          precioReferenciaLabel: refLabel,
          costoUSD: 0,
          costoBs: 0,
          nota: `Registrado por ${cheapest.unitReferenceLabel} (${refLabel}); especifica cantidad en ${cheapest.baseUnit === 'ml' ? 'ml/L' : 'g/kg'}`,
        });
        faltantes.push(
          `${ing.nombre} (${ing.cantidad} ${ing.unidad || cleanUnit}): está comprado por ${cheapest.unitReferenceLabel} (${refLabel}), dime cuántos ${cheapest.baseUnit === 'ml' ? 'ml o L' : 'g o kg'} lleva para calcularlo exacto`
        );
        continue;
      }

      const calc = calculateIngredientCost(ing.cantidad, cleanUnit, cheapest, undefined, safeEur);
      const costoUSD = Number(calc.costoTotalUSD.toFixed(2));
      const costoBs = Math.round(calc.costoTotalUSD * safeUsd);

      ingredientRows.push({
        nombreSolicitado: ing.nombre,
        cantidad: ing.cantidad,
        unidad: cleanUnit,
        estado: 'calculado',
        insumoEncontrado: calc.insumoGastoDetalle,
        proveedor: cheapest.proveedor || undefined,
        fechaCompra: cheapest.fechaCompra || undefined,
        precioReferenciaLabel: refLabel,
        costoUSD,
        costoBs,
      });
    }

    const addOnRows = computeAddOnsSummary(1);
    const costoInsumosUSD = Number(
      ingredientRows.reduce((acc, row) => acc + row.costoUSD, 0).toFixed(2)
    );
    const costoAdicionalesUSD = Number(
      addOnRows.reduce((acc, a) => acc + a.costoTotalUSD, 0).toFixed(2)
    );
    const precioAdicionalesUSD = Number(
      addOnRows.reduce((acc, a) => acc + a.precioVentaTotalUSD, 0).toFixed(2)
    );
    const costoTotalCalculadoUSD = Number((costoInsumosUSD + costoAdicionalesUSD).toFixed(2));
    const costoTotalCalculadoBs = Math.round(costoTotalCalculadoUSD * safeUsd);

    const hasPackagingMention = ingredientRows.some((r) =>
      /\b(empaque|domo|caja|base|molde)\b/.test(normalizeText(r.nombreSolicitado))
    );
    if (!hasPackagingMention) {
      advertencias.push(
        'Este cálculo suma solo los ingredientes y adicionales cotizados; no incluye empaque (Domo), mano de obra ni servicios de horno.'
      );
    }

    const opcionesPrecioSugerido: BudgetPriceOption[] =
      costoInsumosUSD > 0 || costoAdicionalesUSD > 0
        ? [
            buildPriceOption({
              etiqueta: 'Mínimo recomendado (45% margen)',
              margenObjetivoPct: 45,
              baseCostUSD: costoInsumosUSD,
              addOnsCostUSD: costoAdicionalesUSD,
              addOnsPriceUSD: precioAdicionalesUSD,
              usdRate: safeUsd,
            }),
            buildPriceOption({
              etiqueta: 'Ideal Canelia (50% margen)',
              margenObjetivoPct: 50,
              baseCostUSD: costoInsumosUSD,
              addOnsCostUSD: costoAdicionalesUSD,
              addOnsPriceUSD: precioAdicionalesUSD,
              usdRate: safeUsd,
            }),
            buildPriceOption({
              etiqueta: 'Rentable / Personalizado (55% margen)',
              margenObjetivoPct: 55,
              baseCostUSD: costoInsumosUSD,
              addOnsCostUSD: costoAdicionalesUSD,
              addOnsPriceUSD: precioAdicionalesUSD,
              usdRate: safeUsd,
            }),
          ]
        : [];

    const tituloBase = intent.receta
      ? `Presupuesto: ${intent.receta}`
      : matchedRecipeCandidate
      ? `Presupuesto personalizado (${matchedRecipeCandidate.nombre})`
      : 'Presupuesto de pedido personalizado';

    return {
      modo: 'custom_ingredients',
      titulo: tituloBase,
      recetaBaseNombre: matchedRecipeCandidate?.nombre,
      factorEscala: 1,
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      ingredientes: ingredientRows,
      adicionales: addOnRows,
      resumenTotales: {
        costoInsumosCalculadosUSD: costoInsumosUSD,
        costoAdicionalesUSD,
        costoTotalCalculadoUSD,
        costoTotalCalculadoBs,
        precioAdicionalesVentaUSD: precioAdicionalesUSD,
        precioAdicionalesVentaBs: Math.round(precioAdicionalesUSD * safeUsd),
      },
      opcionesPrecioSugerido,
      faltantes,
      advertencias,
    };
  }

  // ═══════════════════════════════════════════════════════
  // CASO 2 — Receta existente (mismo motor que recipeCostEngine.ts + escalado lineal + adicionales)
  // ═══════════════════════════════════════════════════════
  const matchedRecipe = matchedRecipeCandidate;

  if (!matchedRecipe) {
    const matchedCat = findBestCatalogMatch(intent.receta || question, catalog || []);
    if (matchedCat) {
      return {
        modo: 'solo_en_catalogo',
        soloEnCatalogo: true,
        titulo: `${matchedCat.nombre} (Catálogo)`,
        catalogoProductoNombre: matchedCat.nombre,
        catalogoPrecioUSD: matchedCat.precioSugeridoUSD,
        precioCatalogoBaseUSD: matchedCat.precioSugeridoUSD,
        factorEscala: 1,
        tasaDolarBCV: safeUsd,
        tasaEuroBCV: safeEur,
        ingredientes: [],
        adicionales: computeAddOnsSummary(1),
        resumenTotales: {
          costoInsumosCalculadosUSD: 0,
          costoAdicionalesUSD: 0,
          costoTotalCalculadoUSD: 0,
          costoTotalCalculadoBs: 0,
          precioAdicionalesVentaUSD: 0,
          precioAdicionalesVentaBs: 0,
        },
        opcionesPrecioSugerido: [],
        faltantes: [],
        advertencias: [],
      };
    }

    return {
      modo: 'receta_no_encontrada',
      titulo: 'Presupuesto sin receta coincidente',
      factorEscala: 1,
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      ingredientes: [],
      adicionales: computeAddOnsSummary(1),
      resumenTotales: {
        costoInsumosCalculadosUSD: 0,
        costoAdicionalesUSD: 0,
        costoTotalCalculadoUSD: 0,
        costoTotalCalculadoBs: 0,
        precioAdicionalesVentaUSD: 0,
        precioAdicionalesVentaBs: 0,
      },
      opcionesPrecioSugerido: [],
      faltantes: [
        `No encontré una receta llamada "${intent.receta || question.slice(0, 60)}" en tu recetario ni una lista de ingredientes con cantidades.`,
      ],
      advertencias: [],
    };
  }

  const porcionesBase = matchedRecipe.rendimientoPorciones > 0 ? matchedRecipe.rendimientoPorciones : 1;
  const sizeReq = detectCakeSizeRequest(question, intent, matchedRecipe);

  let factorEscala = 1;
  let addOnMultiplier = 1;
  let porcionesPedidas = porcionesBase;
  let porcionesEvaluadas: number | undefined = undefined;
  let tamanoResueltoLabel: string | undefined = undefined;
  let necesitaAclaracionTamano = false;
  let tamanoNoReconocido: string | undefined = undefined;
  let escalaDescripcion = `Receta base: 1 tanda (${porcionesBase === 1 ? '1 unidad entera' : `${porcionesBase} porciones`}) → factor ${formatVe(1)}`;

  if (sizeReq.kind === 'unrecognized') {
    necesitaAclaracionTamano = true;
    tamanoNoReconocido = sizeReq.rawLabel;
    escalaDescripcion = `Tamaño "${sizeReq.rawLabel}" no reconocido — elige un tamaño estándar`;
    faltantes.push(
      `No reconocí el tamaño "${sizeReq.rawLabel}". Elige 1/4 kilo (≈3 porciones), 1/2 kilo / medio kilo (≈6 porciones) o 1 kilo (≈12 porciones).`
    );
  } else if (sizeReq.kind === 'canonical') {
    if (porcionesBase > 1) {
      porcionesPedidas = sizeReq.porcionesPedidas;
      factorEscala = Number((porcionesPedidas / porcionesBase).toFixed(4));
      escalaDescripcion = `Receta base: 1 tanda (${porcionesBase} porciones) → pediste ${sizeReq.canonical.label} (≈${porcionesPedidas} porciones) → factor ${formatVe(factorEscala)}`;
    } else if (matchedRecipe.pesoFinalGramos && matchedRecipe.pesoFinalGramos > 0) {
      const reqGrams = (sizeReq.porcionesPedidas / 12) * 1000;
      factorEscala = Number((reqGrams / matchedRecipe.pesoFinalGramos).toFixed(4));
      escalaDescripcion = `Receta base: 1 tanda (${matchedRecipe.pesoFinalGramos} g) → pediste ${sizeReq.canonical.label} (${Math.round(reqGrams)} g) → factor ${formatVe(factorEscala)}`;
    } else {
      porcionesPedidas = sizeReq.porcionesPedidas;
      factorEscala = Number((porcionesPedidas / 12).toFixed(4));
      escalaDescripcion = `Receta base: 1 tanda (equiv. 12 porciones) → pediste ${sizeReq.canonical.label} (≈${porcionesPedidas} porciones) → factor ${formatVe(factorEscala)}`;
    }
    tamanoResueltoLabel = sizeReq.canonical.key;
    porcionesEvaluadas = sizeReq.porcionesEvaluadas;
    addOnMultiplier = factorEscala;
  } else if (sizeReq.kind === 'weight_numeric') {
    if (porcionesBase <= 1 && matchedRecipe.pesoFinalGramos && matchedRecipe.pesoFinalGramos > 0) {
      factorEscala = Number((sizeReq.grams / matchedRecipe.pesoFinalGramos).toFixed(4));
      escalaDescripcion = `Receta base: 1 tanda (${matchedRecipe.pesoFinalGramos} g) → pediste ${sizeReq.label} (${sizeReq.grams} g) → factor ${formatVe(factorEscala)}`;
    } else {
      const baseRefPortions = porcionesBase > 1 ? porcionesBase : 12;
      porcionesPedidas = sizeReq.porcionesPedidas;
      factorEscala = Number((porcionesPedidas / baseRefPortions).toFixed(4));
      escalaDescripcion = `Receta base: 1 tanda (${baseRefPortions} porciones) → pediste ${sizeReq.label} (≈${porcionesPedidas} porciones) → factor ${formatVe(factorEscala)}`;
    }
    tamanoResueltoLabel = sizeReq.label;
    porcionesEvaluadas = sizeReq.porcionesEvaluadas;
    addOnMultiplier = factorEscala;
  } else if (sizeReq.kind === 'portions') {
    porcionesPedidas = sizeReq.porcionesPedidas;
    porcionesEvaluadas = sizeReq.porcionesPedidas;
    if (porcionesBase > 1 && !sizeReq.cutWholeCake) {
      factorEscala = Number((porcionesPedidas / porcionesBase).toFixed(4));
      escalaDescripcion = `Receta base: 1 tanda (${porcionesBase} porciones) → pediste ${porcionesPedidas} porciones → factor ${formatVe(factorEscala)}`;
      addOnMultiplier = factorEscala;
    } else {
      factorEscala = 1;
      escalaDescripcion = `Receta base: 1 torta (${porcionesBase === 1 ? '1 unidad entera' : `${porcionesBase} porciones`}) dividida en ${porcionesPedidas} pedazos → factor ${formatVe(1)}`;
      addOnMultiplier = 1;
    }
    tamanoResueltoLabel = sizeReq.label;
  } else if (sizeReq.kind === 'units') {
    factorEscala = sizeReq.units;
    addOnMultiplier = sizeReq.units;
    porcionesPedidas = porcionesBase * sizeReq.units;
    tamanoResueltoLabel = sizeReq.label;
    escalaDescripcion = `Receta base: 1 tanda (${porcionesBase} porciones) → pediste ${sizeReq.units} tandas (${porcionesPedidas} porciones) → factor ${formatVe(factorEscala)}`;
  }

  // Same single source of truth as web Recetario (`recipeCostEngine.ts`)
  const baseSummary = computeRecipeEscandalloSummary({
    ingredientes: matchedRecipe.ingredientes || [],
    precioVentaUSD: matchedRecipe.precioVentaUSD || 0,
    rendimientoPorciones: porcionesBase,
    serviciosPorcentaje: matchedRecipe.serviciosPorcentaje ?? 0,
    manoObraUSD: matchedRecipe.manoObraUSD ?? 0,
    tasaCambio: safeEur,
  });

  const baseMP = baseSummary.subtotalMateriaPrimaUSD;
  let validBaseEmpUSD = 0;
  let empaqueRevisar = false;
  const empaqueAlertas: string[] = [];
  const validEmpNames: string[] = [];
  const absurdEmpIngredientIds = new Set<string>();

  for (const ing of matchedRecipe.ingredientes || []) {
    if (!isPackagingItem(ing)) continue;
    const ingCost = ing.costoTotalUSD || 0;
    const isAbsurd =
      baseMP > 0 &&
      ingCost > baseMP * 0.20 &&
      (ing.origenPrecio !== 'manual' || ingCost >= 5.0);
    if (isAbsurd) {
      empaqueRevisar = true;
      absurdEmpIngredientIds.add(ing.id);
      const pct = Math.round((ingCost / baseMP) * 100);
      const alertMsg = `⚠️ Revisar dato de empaque ("${ing.nombreInsumo}": $${formatVe(ingCost)} equivale a ${pct}% de materia prima > 20%) — no lo sumé.`;
      empaqueAlertas.push(alertMsg);
      advertencias.push(alertMsg);
    } else {
      validBaseEmpUSD += ingCost;
      validEmpNames.push(ing.nombreInsumo);
    }
  }
  validBaseEmpUSD = Number(validBaseEmpUSD.toFixed(2));

  const baseMO = baseSummary.manoObraUSD;
  const manoObraSinConfigurar = baseMO <= 0;
  const servPct = baseSummary.serviciosPorcentaje;
  const baseServUSD = baseSummary.costoServiciosUSD;

  const linkedCatalogProduct =
    (catalog && matchedRecipe.catalogProductId
      ? catalog.find((c) => c.id === matchedRecipe.catalogProductId)
      : undefined) ||
    (catalog
      ? catalog.find((c) => normalizeText(c.nombre) === normalizeText(matchedRecipe.nombre))
      : undefined);

  const baseCatalogoPrecioUSD = Number(
    ((linkedCatalogProduct ? linkedCatalogProduct.precioSugeridoUSD : matchedRecipe.precioVentaUSD) || 0).toFixed(2)
  );

  // Apply linear factor to ALL breakdown lines
  const mpUSD = Number((baseMP * factorEscala).toFixed(2));
  const empUSD = Number((validBaseEmpUSD * factorEscala).toFixed(2));
  const moUSD = Number((baseMO * factorEscala).toFixed(2));
  const precioCatalogoEscaladoUSD = Number((baseCatalogoPrecioUSD * factorEscala).toFixed(2));
  const serviciosUSD =
    precioCatalogoEscaladoUSD > 0
      ? Number((precioCatalogoEscaladoUSD * (servPct / 100)).toFixed(2))
      : Number((baseServUSD * factorEscala).toFixed(2));
  const subtotalRecetaUSD = Number((mpUSD + empUSD + moUSD + serviciosUSD).toFixed(2));

  const addOnRows = computeAddOnsSummary(addOnMultiplier);
  const costoAdicionalesUSD = Number(
    addOnRows.reduce((acc, a) => acc + a.costoTotalUSD, 0).toFixed(2)
  );
  const precioAdicionalesUSD = Number(
    addOnRows.reduce((acc, a) => acc + a.precioVentaTotalUSD, 0).toFixed(2)
  );

  const costoTotalCalculadoUSD = Number((subtotalRecetaUSD + costoAdicionalesUSD).toFixed(2));
  const costoTotalCalculadoBs = Math.round(costoTotalCalculadoUSD * safeUsd);

  const precioCatalogoConAdicionalesUSD =
    precioCatalogoEscaladoUSD > 0
      ? Number((precioCatalogoEscaladoUSD + precioAdicionalesUSD).toFixed(2))
      : undefined;
  const precioCatalogoConAdicionalesBs =
    precioCatalogoConAdicionalesUSD !== undefined
      ? Math.round(precioCatalogoConAdicionalesUSD * safeUsd)
      : undefined;
  const gananciaCatalogoUSD =
    precioCatalogoConAdicionalesUSD !== undefined
      ? Number((precioCatalogoConAdicionalesUSD - costoTotalCalculadoUSD).toFixed(2))
      : undefined;
  const margenCatalogoPct =
    precioCatalogoConAdicionalesUSD !== undefined &&
    precioCatalogoConAdicionalesUSD > 0 &&
    gananciaCatalogoUSD !== undefined
      ? Number(((gananciaCatalogoUSD / precioCatalogoConAdicionalesUSD) * 100).toFixed(1))
      : undefined;

  if (margenCatalogoPct !== undefined && margenCatalogoPct < 38) {
    advertencias.push(
      `Ojo: al precio de catálogo actual el margen real queda en ${margenCatalogoPct}%, por debajo del 40%. Considera ajustar el precio.`
    );
  }
  if (manoObraSinConfigurar) {
    advertencias.push('MO: sin configurar — mírala en el Recetario.');
  }

  const opcionesPrecioSugerido: BudgetPriceOption[] = [
    buildPriceOption({
      etiqueta: 'Mínimo saludable (45% margen)',
      margenObjetivoPct: 45,
      baseCostUSD: subtotalRecetaUSD,
      addOnsCostUSD: costoAdicionalesUSD,
      addOnsPriceUSD: precioAdicionalesUSD,
      usdRate: safeUsd,
      porciones: porcionesEvaluadas,
    }),
    buildPriceOption({
      etiqueta: 'Ideal Canelia (50% margen)',
      margenObjetivoPct: 50,
      baseCostUSD: subtotalRecetaUSD,
      addOnsCostUSD: costoAdicionalesUSD,
      addOnsPriceUSD: precioAdicionalesUSD,
      usdRate: safeUsd,
      porciones: porcionesEvaluadas,
    }),
    buildPriceOption({
      etiqueta: 'Margen alto (55% margen)',
      margenObjetivoPct: 55,
      baseCostUSD: subtotalRecetaUSD,
      addOnsCostUSD: costoAdicionalesUSD,
      addOnsPriceUSD: precioAdicionalesUSD,
      usdRate: safeUsd,
      porciones: porcionesEvaluadas,
    }),
  ];

  const scaledIngredients: BudgetIngredientBreakdown[] = (matchedRecipe.ingredientes || []).map((ing) => {
    const isFlaggedEmp = absurdEmpIngredientIds.has(ing.id);
    const scaledQty = Number(((ing.cantidadConsumo || 0) * factorEscala).toFixed(2));
    const rawScaledCost = Number(((ing.costoTotalUSD || 0) * factorEscala).toFixed(2));
    const costoUSD = isFlaggedEmp ? 0 : rawScaledCost;
    return {
      nombreSolicitado: ing.nombreInsumo,
      cantidad: scaledQty,
      unidad: ing.unidadConsumo,
      estado: isFlaggedEmp ? 'falta_precio' : 'calculado',
      insumoEncontrado: ing.insumoGastoDetalle,
      costoUSD,
      costoBs: Math.round(costoUSD * safeUsd),
      ...(isFlaggedEmp ? { nota: '⚠️ revisar dato de empaque (>20% de materia prima, no sumado)' } : {}),
    };
  });

  return {
    modo: 'existing_recipe',
    titulo: `Presupuesto: ${matchedRecipe.nombre}`,
    recetaBaseNombre: matchedRecipe.nombre,
    precioCatalogoBaseUSD: baseCatalogoPrecioUSD,
    escalaDescripcion,
    tamanoResueltoLabel,
    necesitaAclaracionTamano,
    tamanoNoReconocido,
    ...(necesitaAclaracionTamano ? { opcionesTamano: CANONICAL_CAKE_SIZES } : {}),
    factorEscala,
    porcionesEvaluadas,
    tasaDolarBCV: safeUsd,
    tasaEuroBCV: safeEur,
    ingredientes: scaledIngredients,
    adicionales: addOnRows,
    desgloseRecetaBase: {
      baseMateriaPrimaUSD: baseMP,
      baseEmpaqueUSD: validBaseEmpUSD,
      baseManoObraUSD: baseMO,
      baseServiciosUSD: baseServUSD,
      porcionesBase,
      porcionesPedidas,
      tamanoLabel: tamanoResueltoLabel,
      empaqueDetalleLabel: validEmpNames[0],
      manoObraSinConfigurar,
      empaqueRevisar,
      empaqueAlertas: empaqueAlertas.length > 0 ? empaqueAlertas : undefined,
      materiaPrimaUSD: mpUSD,
      empaqueUSD: empUSD,
      manoObraUSD: moUSD,
      serviciosUSD,
      serviciosPorcentaje: servPct,
      subtotalRecetaUSD,
      precioCatalogoEscaladoUSD,
    },
    resumenTotales: {
      costoInsumosCalculadosUSD: Number((mpUSD + empUSD).toFixed(2)),
      costoAdicionalesUSD,
      costoTotalCalculadoUSD,
      costoTotalCalculadoBs,
      precioAdicionalesVentaUSD: precioAdicionalesUSD,
      precioAdicionalesVentaBs: Math.round(precioAdicionalesUSD * safeUsd),
      precioCatalogoConAdicionalesUSD,
      precioCatalogoConAdicionalesBs,
      margenCatalogoPct,
      gananciaCatalogoUSD,
      gananciaCatalogoBs:
        gananciaCatalogoUSD !== undefined ? Math.round(gananciaCatalogoUSD * safeUsd) : undefined,
    },
    opcionesPrecioSugerido,
    faltantes,
    advertencias,
  };
}

/**
 * Renders deterministic Telegram HTML directly from closed numeric budget results (used both directly and as Gemini fallback).
 */
export function formatOrderBudgetDeterministicHtml(budget: CustomOrderBudgetCalculation): string {
  const safeUsd = budget.tasaDolarBCV;

  if (budget.modo === 'solo_en_catalogo' || budget.soloEnCatalogo) {
    const pUSD = formatVe(budget.catalogoPrecioUSD || 0);
    const pBs = formatVe(Math.round((budget.catalogoPrecioUSD || 0) * safeUsd), 0);
    return (
      `🏷️ <b>${escapeTelegramHtml(budget.catalogoProductoNombre || '')}</b> tiene un precio de venta de <b>$${pUSD}</b> (<code>${pBs} Bs</code> a BCV ${formatVe(safeUsd)}) <i>(precio según Catálogo: $${pUSD})</i>, pero <b>no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?</b>\n\n` +
      `Pásame los ingredientes con sus cantidades (ej: <i>"500g harina, 300g azúcar..."</i>) para registrarla.`
    );
  }

  if (budget.modo === 'receta_no_encontrada') {
    return (
      `🤔 No conseguí esa receta exacta en tu recetario.\n\n` +
      `${budget.faltantes.map((f) => `• ${escapeTelegramHtml(f)}`).join('\n')}\n\n` +
      `Dime el nombre exacto de la receta o pásame los ingredientes con sus cantidades (ej: <i>"500g azúcar, 400ml leche, 400g harina"</i>).`
    );
  }

  const lines: string[] = [
    `🧾 <b>${escapeTelegramHtml(budget.titulo)}</b>`,
    budget.escalaDescripcion ? `📐 <i>${escapeTelegramHtml(budget.escalaDescripcion)}</i>` : '',
  ].filter(Boolean);

  if (budget.modo === 'custom_ingredients') {
    lines.push('\n🥣 <b>Ingredientes revisados:</b>');
    for (const ing of budget.ingredientes) {
      if (ing.estado === 'calculado') {
        lines.push(
          `• <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b> (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')}): <b>$${formatVe(ing.costoUSD)}</b> (<code>${formatVe(ing.costoBs, 0)} Bs</code>)`
        );
      } else if (ing.estado === 'no_identificado') {
        lines.push(
          `• ❓ <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b>: <i>no identificado (no se sumó al costo)</i>`
        );
      } else if (ing.estado === 'falta_cantidad') {
        lines.push(
          `• ⚠️ <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b>: falta cantidad <i>(ref: ${escapeTelegramHtml(ing.precioReferenciaLabel || '')})</i>`
        );
      } else if (ing.estado === 'unidad_incompatible') {
        lines.push(
          `• ⚠️ <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b> (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')}): <i>${escapeTelegramHtml(ing.nota || '')}</i>`
        );
      } else {
        lines.push(
          `• ❌ <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b>${ing.cantidad ? ` (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')})` : ''}: <i>sin precio en gastos</i>`
        );
      }
    }
  } else if (budget.desgloseRecetaBase) {
    const d = budget.desgloseRecetaBase;
    const fStr = formatVe(budget.factorEscala);
    const sizeSourceLabel = budget.tamanoResueltoLabel || (budget.factorEscala === 1 ? '1 tanda' : `${fStr} tandas`);
    lines.push(
      `\n📦 <b>Desglose de costos (cuentas explícitas):</b> <i>(costo según Recetario: ${escapeTelegramHtml(budget.recetaBaseNombre || '')}, ${escapeTelegramHtml(sizeSourceLabel)})</i>`
    );
    lines.push(
      `• Materia prima: $${formatVe(d.baseMateriaPrimaUSD)} × ${fStr} = <b>$${formatVe(d.materiaPrimaUSD)}</b>`
    );
    if (d.empaqueRevisar) {
      lines.push(
        `• Empaque: ⚠️ <b>revisar dato de empaque</b> (&gt;20% de materia prima, no sumado)${d.empaqueUSD > 0 ? ` — resto válido: <b>$${formatVe(d.empaqueUSD)}</b>` : ''}`
      );
    } else if (d.baseEmpaqueUSD > 0 || d.empaqueUSD > 0) {
      const empLabel = d.empaqueDetalleLabel ? ` (${escapeTelegramHtml(d.empaqueDetalleLabel)})` : '';
      lines.push(
        `• Empaque${empLabel}: $${formatVe(d.baseEmpaqueUSD)} × ${fStr} = <b>$${formatVe(d.empaqueUSD)}</b>`
      );
    } else {
      lines.push('• Empaque: <i>sin empaque configurado en la receta</i>');
    }

    if (d.manoObraSinConfigurar) {
      lines.push('• <b>MO: sin configurar — mírala en el Recetario</b>');
    } else {
      lines.push(
        `• Mano de obra: $${formatVe(d.baseManoObraUSD)} × ${fStr} = <b>$${formatVe(d.manoObraUSD)}</b>`
      );
    }

    if (d.serviciosPorcentaje > 0 || d.serviciosUSD > 0) {
      lines.push(
        `• Servicios (${d.serviciosPorcentaje}%): $${formatVe(d.baseServiciosUSD)} × ${fStr} = <b>$${formatVe(d.serviciosUSD)}</b>`
      );
    }

    if (budget.ingredientes.length > 0) {
      lines.push(`\n🥣 <b>Ingredientes (×${fStr}):</b>`);
      for (const ing of budget.ingredientes.slice(0, 12)) {
        if (ing.nota && ing.nota.includes('revisar dato de empaque')) {
          lines.push(
            `• ${escapeTelegramHtml(ing.nombreSolicitado)}: ⚠️ <i>revisar dato de empaque</i>`
          );
        } else {
          lines.push(
            `• ${escapeTelegramHtml(ing.nombreSolicitado)} (${ing.cantidad ?? ''} ${escapeTelegramHtml(ing.unidad || '')}): <b>$${formatVe(ing.costoUSD)}</b>`
          );
        }
      }
      if (budget.ingredientes.length > 12) {
        lines.push(`• <i>… y ${budget.ingredientes.length - 12} ingredientes más</i>`);
      }
    }
  }

  if (budget.adicionales.length > 0) {
    lines.push('\n✨ <b>Adicionales incluidos:</b>');
    for (const add of budget.adicionales) {
      const multNote = Math.abs(add.multiplicador - 1) > 0.01 ? ` (×${formatVe(add.multiplicador)})` : '';
      lines.push(
        `• <b>${escapeTelegramHtml(add.nombre)}</b>${multNote}: costo <b>$${formatVe(add.costoTotalUSD)}</b> • venta <b>$${formatVe(add.precioVentaTotalUSD)}</b> (<code>${formatVe(add.precioVentaTotalBs, 0)} Bs</code>)`
      );
    }
  }

  const t = budget.resumenTotales;
  const sizeSourceLabel = budget.tamanoResueltoLabel || (budget.factorEscala === 1 ? '1 tanda' : `${formatVe(budget.factorEscala)} tandas`);
  const recipeSourceTag = budget.recetaBaseNombre
    ? ` <i>(costo según Recetario: ${escapeTelegramHtml(budget.recetaBaseNombre)}, ${escapeTelegramHtml(sizeSourceLabel)})</i>`
    : '';
  lines.push(
    `\n💰 <b>Costo total calculado:</b> <b>$${formatVe(t.costoTotalCalculadoUSD)}</b> (<code>${formatVe(t.costoTotalCalculadoBs, 0)} Bs</code> a BCV ${formatVe(safeUsd)})${recipeSourceTag}`
  );

  if (
    budget.modo === 'existing_recipe' &&
    t.precioCatalogoConAdicionalesUSD !== undefined &&
    t.margenCatalogoPct !== undefined &&
    t.gananciaCatalogoUSD !== undefined
  ) {
    const baseCatPrice = budget.precioCatalogoBaseUSD || budget.resumenTotales.precioCatalogoConAdicionalesUSD;
    lines.push(
      `🏷️ <b>Precio catálogo (+ adicionales):</b> <b>$${formatVe(t.precioCatalogoConAdicionalesUSD)}</b> (<code>${formatVe(t.precioCatalogoConAdicionalesBs || 0, 0)} Bs</code>) <i>(precio según Catálogo: $${formatVe(baseCatPrice)})</i> → ganancia <b>$${formatVe(t.gananciaCatalogoUSD)}</b> (<b>${t.margenCatalogoPct}%</b> margen)`
    );
  }

  if (budget.opcionesPrecioSugerido.length > 0) {
    lines.push('\n📈 <b>Opciones para cobrar:</b>');
    for (const opt of budget.opcionesPrecioSugerido) {
      const sliceInfo =
        opt.precioPorPorcionUSD !== undefined
          ? ` [<code>$${formatVe(opt.precioPorPorcionUSD)} c/u</code>]`
          : '';
      lines.push(
        `• ${escapeTelegramHtml(opt.etiqueta)}: <b>$${formatVe(opt.precioTotalUSD)}</b> (<code>${formatVe(opt.precioTotalBs, 0)} Bs</code>)${sliceInfo} — ganas <b>$${formatVe(opt.gananciaNetaUSD)}</b> (${opt.margenRealPct}%)`
      );
    }
  }

  if (budget.faltantes.length > 0) {
    lines.push('\n⚠️ <b>Datos que faltan (no los sumé al costo):</b>');
    for (const f of budget.faltantes) {
      lines.push(`• ${escapeTelegramHtml(f)}`);
    }
  }

  if (budget.advertencias.length > 0) {
    lines.push(`\n💡 <i>${escapeTelegramHtml(budget.advertencias.join(' '))}</i>`);
  }

  return sanitizeHtml(lines.join('\n'));
}

/**
 * Formats a closed numeric budget with Gemini using strict internal Venezuelan advisor tone.
 * Never lets Gemini compute or modify any numbers; falls back cleanly to deterministic HTML on timeout/error.
 */
export async function formatOrderBudgetWithGeminiOrFallback(
  budget: CustomOrderBudgetCalculation,
  question: string
): Promise<string> {
  const deterministicHtml = formatOrderBudgetDeterministicHtml(budget);

  if (
    budget.modo === 'receta_no_encontrada' ||
    budget.modo === 'solo_en_catalogo' ||
    budget.soloEnCatalogo ||
    budget.necesitaAclaracionTamano ||
    !process.env.GEMINI_API_KEY
  ) {
    return deterministicHtml;
  }

  const systemInstruction = `Eres el ASESOR ADMINISTRATIVO INTERNO de "Canelia" (pastelería artesanal venezolana) en Telegram.
Hablas de TÚ a TÚ al emprendedor/dueño de Canelia: tono venezolano directo, franco y práctico (cero lenguaje de atención al cliente; jamás digas "estimado cliente").

REGLA DE ORO (PROHIBIDO CALCULAR):
- Todos los números ya fueron calculados en código dentro del JSON cerrado.
- PROHIBIDO sumar, multiplicar, redondear distinto, inventar precios o deducir costos desde márgenes.
- Cita SIEMPRE las fuentes explícitas tal como vienen en el JSON: "(costo según Recetario: [Nombre], [Tamaño])" para costos y "(precio según Catálogo: $[P])" para precios.
- Si existe "escalaDescripcion", muéstrala LITERALMENTE para que se vea la fórmula de escalado.
- Muestra las cuentas explícitas por partida (ej. "Materia prima: $X × factor = $Y").
- Si "desgloseRecetaBase.manoObraSinConfigurar" es true, di LITERALMENTE: "MO: sin configurar — mírala en el Recetario".
- Si "desgloseRecetaBase.empaqueRevisar" es true, di LITERALMENTE: "⚠️ revisar dato de empaque".
- Muestra el desglose compacto de ingredientes escalados y adicionales cuando existan.
- Si "faltantes" tiene elementos, dilo claramente (qué falta o qué quedó como "no identificado" y por qué no se sumó).
- Muestra SIEMPRE las cifras en $ USD y en Bolívares BCV tal como vienen en el JSON.
- Respuesta concisa (ideal para leer en el teléfono), usando SOLO HTML simple de Telegram (<b>, <i>, <code>) y viñetas "•". Cero Markdown (** o ###).`;

  const compactPayload = {
    ...budget,
    ingredientes:
      budget.modo === 'existing_recipe' && budget.ingredientes.length > 12
        ? budget.ingredientes.slice(0, 10)
        : budget.ingredientes,
  };

  try {
    const ai = getAI();
    const res = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Pregunta del dueño: "${question}"\n\nContexto numérico CERRADO de Canelia:\n${JSON.stringify(compactPayload)}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      6000,
      'budget-format-gemini'
    );
    const text = sanitizeHtml(res?.text || '');
    if (text && text.length >= 40) {
      return text;
    }
  } catch (err: any) {
    console.warn('[BudgetAdvisor] Gemini format fallback to deterministic HTML:', err?.message || err);
  }

  return deterministicHtml;
}
