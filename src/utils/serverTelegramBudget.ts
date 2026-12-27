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
  getNormalizedIngredientUnitRef,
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
  seccion?: string;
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

export function isTeaspoonUnit(rawUnit?: string): boolean {
  const u = normalizeText(rawUnit || '');
  return (
    u === 'cdta' ||
    u === 'cdtas' ||
    u === 'cdita' ||
    u === 'cditas' ||
    u.startsWith('cucharadit')
  );
}

export function isContainerUnit(rawUnit?: string): boolean {
  const u = normalizeText(rawUnit || '');
  return /^(?:lata|latas|pote|potes|frasco|frascos|sobre|sobres|barra|barras|caja|cajas|botella|botellas|paquete|paquetes|bolsa|bolsas)$/.test(
    u
  );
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
  if (
    u.startsWith('cda') ||
    u.startsWith('cdta') ||
    u.startsWith('cdita') ||
    u.startsWith('cucharad')
  ) {
    return 'cucharada';
  }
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
      /,?\s*(?:y\s+)?(?:en\s+cuanto|cuanto|a\s+como|cual\s+es\s+el\s+precio|como\s+(?:la|lo|las|los)\s+vendo|que\s+precio)\b[^\n]*$/gim,
      ''
    )
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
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

const WRITTEN_QTY_MAP: Record<string, number> = {
  un: 1,
  una: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  doce: 12,
  medio: 0.5,
  media: 0.5,
};

function parseQtyToken(rawQty: string): number | undefined {
  const s = normalizeKeepingSlashes(rawQty);
  if (!s) return undefined;
  if (s in WRITTEN_QTY_MAP) return WRITTEN_QTY_MAP[s];
  const frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) {
    const den = parseFloat(frac[2]);
    return den > 0 ? parseFloat(frac[1]) / den : undefined;
  }
  const num = parseFloat(s);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

const SECTION_HEADER_LINE_RE =
  /^(?:para\s+(?:mojar|el|la|hacer|decorar|rellenar|cubrir|armar|el\s+caramelo)\s+[^0-9]+|bizcocho(?:\s+base)?|ponque|masa(?:\s+base)?|quesillo|flan|nevado|merengue|betun|frosting|buttercream|chantilly|relleno|cobertura|decoracion|caramelo|salsa(?:\s+[a-z]+)?|ganache|glase(?:ado)?|crema(?:\s+pastelera)?|almibar|tres\s+leches|topping|armado|ingredientes?):?$/i;

const CULINARY_UNIT_PATTERN =
  'kg|kilos?|kilogramos?|g|gr|gramos?|ml|mililitros?|l|lt|litros?|cc|cdtas?|cditas?|cucharaditas?|cdas?|cucharadas?|tazas?|latas?|potes?|frascos?|sobres?|barras?|cajas?|botellas?|paquetes?|bolsas?|unidades?|unid\\.?|u|huevos?|pzas?|piezas?|rodajas?|pizcas?';

const STANDALONE_CONTAINER_UNIT_RE = new RegExp(
  `^(latas?|potes?|frascos?|sobres?|barras?|cajas?|botellas?|paquetes?|bolsas?|tazas?|cucharadas?|cdas?|cucharaditas?|cdtas?|cditas?)\\s+(?:de\\s+)?(.+)$`,
  'i'
);

const QTY_WITH_UNIT_RE = new RegExp(
  `^(\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?)?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|medio|media)\\s*(${CULINARY_UNIT_PATTERN})\\b\\s*(?:de\\s+)?(.+)$`,
  'i'
);

const BARE_QTY_ITEM_RE =
  /^(\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|medio|media)\s+(?:de\s+)?(.+)$/i;

function isLikelyCountableIngredientName(name: string): boolean {
  const n = normalizeText(name);
  return /\b(huevos?|yemas?|clara\s+de\s+huevo|limon(?:es)?|naranjas?|manzanas?|pinas?|cambur(?:es)?|bananos?|fresas?|latas?|potes?|paquetes?|cajas?|domos?|bases?|moldes?|bolsas?|unidades?)\b/.test(
    n
  );
}

function isLikelyLiquidIngredientName(name: string): boolean {
  const n = normalizeText(name);
  if (n.includes('en polvo') || n.includes('condensada') || n.includes('evaporada')) return false;
  return /\b(leche|agua|aceite|vainilla|esencia|escencia|ron|licor|vino|jugo|zumo|crema\s+de\s+leche|vinagre|cafe)\b/.test(
    n
  );
}

function parseSingleIngredientSegment(seg: string): ParsedIntentIngredient | null {
  const trimmed = seg.trim().replace(/^[-•*]\s*/, '').trim();
  if (!trimmed || isQuestionOrSalesFragment(trimmed)) return null;
  const cleanedDecimals = trimmed.replace(/(\d),(\d)/g, '$1.$2');

  if (isCakeSizeFragment(cleanedDecimals)) return null;

  // 1) Container/unit at start without explicit digit: "Lata de leche condensada", "Taza de azúcar"
  const containerStartMatch = cleanedDecimals.match(STANDALONE_CONTAINER_UNIT_RE);
  if (containerStartMatch) {
    const itemName = containerStartMatch[2].trim();
    if (!itemName || isQuestionOrSalesFragment(itemName) || isCakeSizeFragment(itemName)) return null;
    return {
      cantidad: 1,
      unidad: containerStartMatch[1].toLowerCase(),
      nombre: itemName,
    };
  }

  // 2) Numeric or written quantity + explicit culinary unit: "240g de azucar", "Una cucharada de vainilla", "Media cucharadita de maicena"
  const qtyUnitMatch = cleanedDecimals.match(QTY_WITH_UNIT_RE);
  if (qtyUnitMatch) {
    const qty = parseQtyToken(qtyUnitMatch[1]);
    const rawUnit = qtyUnitMatch[2].toLowerCase();
    const itemName = qtyUnitMatch[3].trim();
    if (qty && itemName && !isQuestionOrSalesFragment(itemName) && !isCakeSizeFragment(itemName)) {
      const isEggUnit = /^huevos?$/i.test(rawUnit);
      return {
        cantidad: qty,
        unidad: isEggUnit ? 'unidad' : rawUnit,
        nombre: isEggUnit ? `${rawUnit} ${itemName}`.trim() : itemName,
      };
    }
  }

  // 3) Bare numeric/written quantity + item name: "3 huevos", "240 de azúcar"
  const bareMatch = cleanedDecimals.match(BARE_QTY_ITEM_RE);
  if (bareMatch) {
    const qty = parseQtyToken(bareMatch[1]);
    const hasExplicitDe = new RegExp(`^${bareMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+de\\s+`, 'i').test(
      cleanedDecimals
    );
    const itemName = bareMatch[2].trim();
    if (qty && itemName && !isQuestionOrSalesFragment(itemName) && !isCakeSizeFragment(cleanedDecimals)) {
      const inferWeightOrVol =
        (qty >= 15 || hasExplicitDe) && !isLikelyCountableIngredientName(itemName);
      const inferredUnit = inferWeightOrVol
        ? isLikelyLiquidIngredientName(itemName)
          ? 'ml'
          : 'g'
        : 'unidad';
      return {
        cantidad: qty,
        unidad: inferredUnit,
        nombre: itemName,
      };
    }
  }

  return null;
}

export function isIngredientClarificationLine(line: string): boolean {
  const norm = normalizeText(line || '');
  if (!norm) return false;
  if (
    /\b(presupuesto|presupuestar|presupuestame|cotizacion|cotizar|cotizame|torta|tarta|ponque|quesillo|marquesa)\b/.test(
      norm
    )
  ) {
    return false;
  }
  return (
    /\b(?:la\s+)?(?:taza\s+de\s+)?leche\s+(?:es|sera|seria|usa|con)\b/.test(norm) ||
    /^(?:nota|aclaracion|ojo)\s*:/.test((line || '').trim().toLowerCase()) ||
    /^(?:usa|utiliza|usaremos)\s+(?:leche|harina|mantequilla|azucar)\b/.test(norm)
  );
}

/**
 * Extracts contextual ingredient clarifications anywhere in the message like:
 * "la taza de leche es leche liquida catatumbo" or "la leche es liquida catatumbo"
 */
export function extractIngredientContextHints(question: string): {
  milkReplacementName?: string;
} {
  const norm = normalizeText(question || '');
  const milkSpec = norm.match(
    /\b(?:la\s+)?(?:taza\s+de\s+)?leche\s+(?:es|sera|seria|usa|con)\s+(leche(?:\s+(?:liquida|en\s+polvo|completa|descremada|deslactosada|catatumbo|san\s+simon|la\s+pastora))+)/i
  );
  if (milkSpec?.[1]) {
    return { milkReplacementName: milkSpec[1].trim() };
  }
  const milkShortSpec = norm.match(
    /\b(?:la\s+)?(?:taza\s+de\s+)?leche\s+(?:es|sera|seria|usa)\s+((?:liquida|en\s+polvo|completa|descremada|deslactosada)(?:\s+(?:catatumbo|san\s+simon|la\s+pastora))?|(?:catatumbo|san\s+simon|la\s+pastora))/i
  );
  if (milkShortSpec?.[1]) {
    return { milkReplacementName: `leche ${milkShortSpec[1].trim()}` };
  }
  if (/\bleche\s+liquida\s+catatumbo\b/.test(norm)) {
    return { milkReplacementName: 'leche liquida catatumbo' };
  }
  return {};
}

/**
 * Extracts only the header/product-request clause BEFORE an inline/multi-line ingredient list
 * so ingredient words (e.g. "Una cucharada de vainilla" or section "Nevado") don't hijack product resolution.
 */
export function extractCustomOrderProductHeader(question: string): string {
  const lines = (question || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length >= 2) {
    const headerLines: string[] = [];
    for (const line of lines) {
      const normLine = normalizeText(line);
      if (SECTION_HEADER_LINE_RE.test(normLine)) break;
      if (parseSingleIngredientSegment(line)) break;
      if (isIngredientClarificationLine(line)) continue;
      headerLines.push(line);
    }
    if (headerLines.length > 0) {
      const combined = headerLines
        .join(' ')
        .replace(/con\s+las\s+medidas[^:\n]*(?::|$)/gi, ' ')
        .replace(/(?:la\s+)?(?:taza\s+de\s+)?leche\s+(?:es|ser[aá]|usa|con)\s+[^.,:\n]+/gi, ' ')
        .replace(/ya\s+sabes\s+las\s+medidas\s*:?/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (combined) return combined;
    }
  }

  const inlineHeader = (question || '').split(/(?:\blleva\b|\bingredientes\b:?|:)/i)[0]?.trim();
  return inlineHeader || question;
}

export function fallbackParseIngredientsFromText(
  question: string,
  activeAddOns: AddOn[]
): ParsedIntentIngredient[] {
  const cleanedQ = stripQuestionClauses(question).replace(/(\d),(\d)/g, '$1.$2');
  const lines = cleanedQ
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  // Detect multi-line ingredient list (at least 2 quantified ingredient lines across newlines)
  const quantifiedLineCount = lines.filter((l) => Boolean(parseSingleIngredientSegment(l))).length;
  const parsed: ParsedIntentIngredient[] = [];

  if (quantifiedLineCount >= 2) {
    let enteredIngredients = false;
    let currentSection: string | undefined;
    for (const line of lines) {
      const normLine = normalizeText(line);
      if (!normLine) continue;

      if (isIngredientClarificationLine(line)) {
        continue;
      }

      const parsedLine = parseSingleIngredientSegment(line);
      if (parsedLine) {
        enteredIngredients = true;
        parsed.push({
          ...parsedLine,
          ...(currentSection ? { seccion: currentSection } : {}),
        });
        continue;
      }

      if (SECTION_HEADER_LINE_RE.test(normLine)) {
        enteredIngredients = true;
        const cleanSec = line.replace(/:+$/, '').trim();
        currentSection = /^ingredientes?$/i.test(cleanSec) ? undefined : cleanSec;
        continue;
      }

      if (!enteredIngredients) {
        // Still in the intro/header lines before ingredients start
        continue;
      }

      // Line inside the ingredient block without quantity (check comma-separated items or mark unquantified)
      const subParts = line
        .split(/(?:,|\s+y\s+)/i)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);

      for (const sub of subParts) {
        if (isQuestionOrSalesFragment(sub) || isCakeSizeFragment(sub) || isIngredientClarificationLine(sub)) {
          continue;
        }
        const subParsed = parseSingleIngredientSegment(sub);
        if (subParsed) {
          parsed.push({
            ...subParsed,
            ...(currentSection ? { seccion: currentSection } : {}),
          });
          continue;
        }
        const withoutFiller = sub.replace(/^(?:lleva|con|de|un|una|unos|unas)\s+/i, '').trim();
        if (
          !withoutFiller ||
          isQuestionOrSalesFragment(withoutFiller) ||
          isCakeSizeFragment(withoutFiller) ||
          isIngredientClarificationLine(withoutFiller)
        ) {
          continue;
        }
        if (SECTION_HEADER_LINE_RE.test(normalizeText(withoutFiller))) continue;
        if (isAddOnToken(withoutFiller, activeAddOns)) continue;
        parsed.push({
          nombre: withoutFiller,
          ...(currentSection ? { seccion: currentSection } : {}),
        });
      }
    }
    return parsed;
  }

  // Single-line / inline list fallback ("presupuesto torta: lleva 500g de azúcar y ...")
  const bodyMatch = cleanedQ.match(
    /(?::|\blleva\b|\bingredientes\b:?|\bcon\b(?=\s+\d+(?:\.\d+)?\s*(?:kg|kilos?|g|gr|gramos?|ml|mililitros?|l|lt|litros?|cc|cdas?|cucharadas?|tazas?|unidades?|u|huevos?)))\s*([\s\S]+)$/i
  );
  const body = bodyMatch?.[1] || '';
  if (!body) return [];

  const segments = body
    .split(/(?:,|\n|\s+y\s+)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  for (const seg of segments) {
    if (isQuestionOrSalesFragment(seg)) continue;

    const directParsed = parseSingleIngredientSegment(seg);
    if (directParsed) {
      parsed.push(directParsed);
      continue;
    }

    const withoutFiller = seg
      .replace(/^(?:lleva|con|de|un|una|unos|unas)\s+/i, '')
      .trim();
    if (!withoutFiller || isQuestionOrSalesFragment(withoutFiller) || isCakeSizeFragment(withoutFiller)) {
      continue;
    }

    const afterFillerParsed = parseSingleIngredientSegment(withoutFiller);
    if (afterFillerParsed) {
      parsed.push(afterFillerParsed);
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
      const ingNorm = normalizeText(ing.nombreInsumo || '');
      let score = 0;
      if (ingNorm === targetNorm) score = 10;
      else if (ingNorm.includes(targetNorm) || targetNorm.includes(ingNorm)) score = 6;
      else if (targetTokens.length > 0 && targetTokens.every((t) => ingNorm.includes(t))) score = 4;

      if (score > 0) {
        const unitRef = getNormalizedIngredientUnitRef(ing);
        let baseUnit = unitRef.baseUnit;
        let refLabel = unitRef.unitReferenceLabel;
        let costoBaseUSD = unitRef.costoBaseUSD;
        let refCost = unitRef.unitReferenceCostUSD;

        // Support saved manual recipe ingredients that only populated costoTotalUSD (e.g. RON 15 ml = $0.58 in TARTA DE MANZANA)
        if (costoBaseUSD <= 0 && (ing.costoTotalUSD || 0) > 0 && (ing.cantidadConsumo || 0) > 0) {
          let consInBase = ing.cantidadConsumo;
          if (ing.unidadConsumo === 'kg' || ing.unidadConsumo === 'l') {
            consInBase = ing.cantidadConsumo * 1000;
            baseUnit = ing.unidadConsumo === 'kg' ? 'g' : 'ml';
            refLabel = ing.unidadConsumo === 'kg' ? 'kg' : 'L';
          } else if (ing.unidadConsumo === 'g' || ing.unidadConsumo === 'ml') {
            baseUnit = ing.unidadConsumo;
            refLabel = ing.unidadConsumo === 'g' ? 'kg' : 'L';
          } else if (ing.unidadConsumo === 'cucharada') {
            consInBase = ing.cantidadConsumo * 15;
          } else if (ing.unidadConsumo === 'taza') {
            consInBase = ing.cantidadConsumo * (baseUnit === 'ml' ? 240 : 200);
          }
          if (consInBase > 0) {
            costoBaseUSD = ing.costoTotalUSD / consInBase;
            refCost = baseUnit === 'unidad' ? costoBaseUSD : costoBaseUSD * 1000;
          }
        }

        if (costoBaseUSD <= 0) continue;

        const analysis: UnitCostAnalysis = {
          baseUnit,
          costoBaseUSD,
          unitReferenceCostUSD: Number(refCost.toFixed(4)),
          unitReferenceLabel: refLabel,
          cantidadCompra: 1,
          unidadCompra: refLabel,
          costoCompraUSD: Number(refCost.toFixed(4)),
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
const GENERIC_PRODUCT_NOUNS = new Set([
  'torta', 'tortas', 'tarta', 'tartas', 'ponque', 'ponques', 'bizcocho', 'bizcochos',
  'receta', 'recetas', 'pastel', 'pasteles', 'postre', 'postres', 'dulce', 'dulces',
  'entera', 'entero', 'completa', 'completo', 'preparacion', 'preparaciones', 'insumo',
]);

const CATALOG_VARIANT_QUALIFIERS = new Map<string, string>([
  ['grande', 'grande'],
  ['grandes', 'grande'],
  ['pequena', 'pequena'],
  ['pequenas', 'pequena'],
  ['pequeno', 'pequena'],
  ['pequenos', 'pequena'],
  ['mini', 'pequena'],
  ['personal', 'pequena'],
  ['mediana', 'mediana'],
  ['medianas', 'mediana'],
  ['mediano', 'mediana'],
  ['medianos', 'mediana'],
  ['familiar', 'grande'],
]);

const PRODUCT_QUERY_STOP_WORDS = new Set([
  'necesito', 'presupuesto', 'presupuestar', 'presupuestame', 'cotizacion', 'cotizar',
  'cotizame', 'pedido', 'para', 'con', 'sin', 'de', 'del', 'la', 'el', 'un', 'una',
  'unos', 'unas', 'las', 'los', 'al', 'lo', 'se', 'me', 'te', 'le', 'nos', 'por', 'en',
  'a', 'y', 'o', 'e', 'es', 'son', 'esta', 'cual', 'como', 'que', 'quien', 'cuando',
  'kilo', 'kilos', 'kilogramo', 'kilogramos', 'kg', 'gramos', 'gramo', 'gr', 'mg',
  'litro', 'litros', 'lt', 'ml', 'mililitros', 'medio', 'media', 'cuarto', 'porcion',
  'porciones', 'pedazo', 'pedazos', 'rebanada', 'rebanadas', 'trozo', 'trozos',
  'unidad', 'unidades', 'tanda', 'tandas', 'lleva', 'hacer', 'cuanto', 'cuesta', 'cuestan',
  'costo', 'sale', 'salen', 'salio', 'vale', 'valen', 'cobrar', 'cobro', 'vendo', 'vender',
  'vende', 'precio', 'margen', 'ganancia', 'solo', 'sola', 'solamente', 'unicamente',
  'puro', 'pura', 'dime', 'indicame', 'pasame', 'muestrame', 'calcula', 'calculame',
  'revisa', 'sabes', 'quiero', 'saber', 'gigante', 'mega', 'super', 'extra', 'xl', 'xxl',
  'libra', 'libras', 'pisos', 'piso', 'picada', 'picado', 'pico', 'dividida', 'dividido',
  'divido', 'cortada', 'cortado', 'corto', 'partida', 'partido', 'parto',
]);

interface ProductTokenProfile {
  distinctiveTokens: string[];
  variantTokens: string[];
}

function buildActiveAddOnTokenSet(activeAddOns: AddOn[] = []): Set<string> {
  const activeAddOnTokens = new Set<string>();
  for (const a of activeAddOns || []) {
    if (!a?.activo || !a?.nombre) continue;
    for (const tok of normalizeText(a.nombre).split(/\s+/)) {
      if (tok.length >= 3 && !PRODUCT_QUERY_STOP_WORDS.has(tok) && !GENERIC_PRODUCT_NOUNS.has(tok)) {
        activeAddOnTokens.add(singularizeSpanishWord(tok));
      }
    }
  }
  return activeAddOnTokens;
}

function extractProductTokenProfile(
  rawText: string,
  addOnTokensToStrip?: Set<string>
): ProductTokenProfile {
  const cleaned = normalizeText(rawText || '')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:\/\s*\d+)?\s*(?:kg|kilos?|g|gr|gramos?|mg|l|lt|litros?|ml|cm|mm|u|ud|uds|unid|unidades?|pisos?)?\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return { distinctiveTokens: [], variantTokens: [] };
  }

  const distinctiveSet = new Set<string>();
  const variantSet = new Set<string>();

  for (const rawTok of cleaned.split(/\s+/)) {
    if (!rawTok || rawTok.length < 2 || /^\d+$/.test(rawTok)) continue;

    const variantCanon = CATALOG_VARIANT_QUALIFIERS.get(rawTok);
    if (variantCanon) {
      variantSet.add(variantCanon);
      continue;
    }

    const sing = singularizeSpanishWord(rawTok);
    if (
      PRODUCT_QUERY_STOP_WORDS.has(rawTok) ||
      PRODUCT_QUERY_STOP_WORDS.has(sing) ||
      GENERIC_PRODUCT_NOUNS.has(rawTok) ||
      GENERIC_PRODUCT_NOUNS.has(sing)
    ) {
      continue;
    }

    if (addOnTokensToStrip && (addOnTokensToStrip.has(rawTok) || addOnTokensToStrip.has(sing))) {
      continue;
    }

    distinctiveSet.add(rawTok);
  }

  return {
    distinctiveTokens: Array.from(distinctiveSet),
    variantTokens: Array.from(variantSet),
  };
}

export function tokensShareProductConcept(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const sa = singularizeSpanishWord(a);
  const sb = singularizeSpanishWord(b);
  if (sa === sb) return true;
  if (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (sa.length >= 5 && sb.length >= 5 && (sa.startsWith(sb) || sb.startsWith(sa))) return true;
  return false;
}

export function extractDistinctiveProductTokens(text: string): string[] {
  return extractProductTokenProfile(text).distinctiveTokens;
}

export function hasSharedProductToken(queryText: string, candidateName: string): boolean {
  const qTokens = extractDistinctiveProductTokens(queryText);
  if (qTokens.length === 0) return false;
  const cTokens = extractDistinctiveProductTokens(candidateName);
  if (cTokens.length === 0) return false;
  return qTokens.some((qt) => cTokens.some((ct) => tokensShareProductConcept(qt, ct)));
}

export type ProductResolutionResult =
  | { kind: 'recipe'; recipe: Recipe }
  | { kind: 'catalog_only'; catalogItem: ProductCatalogItem }
  | { kind: 'none' };

interface ScoredProductCandidate<T> {
  item: T;
  score: number;
  matchedDistinctiveCount: number;
  exactVariantMatch: boolean;
  variantConflict: boolean;
}

function scoreProductCandidate<T>(
  item: T,
  itemName: string,
  queryDistinctive: string[],
  queryVariants: string[],
  normHint?: string
): ScoredProductCandidate<T> | null {
  if (queryDistinctive.length === 0) return null;
  const candProfile = extractProductTokenProfile(itemName);
  if (candProfile.distinctiveTokens.length === 0) return null;

  const matchedDistinctive = queryDistinctive.filter((qt) =>
    candProfile.distinctiveTokens.some((ct) => tokensShareProductConcept(qt, ct))
  );

  // REGLA INMUTABLE: PROHIBIDO reasignar a una receta/producto sin ningún token distintivo en común
  if (matchedDistinctive.length === 0) {
    return null;
  }

  let score = matchedDistinctive.length * 10;

  // Favor tighter coverage (e.g. "VAINILLA" over "VAINILLA CON X", and "TRES LECHES" matching both tokens)
  const queryCoverage = matchedDistinctive.length / queryDistinctive.length;
  const candCoverage = matchedDistinctive.length / candProfile.distinctiveTokens.length;
  score += Math.round(queryCoverage * 6 + candCoverage * 4);

  const normRec = normalizeText(itemName);
  if (normHint && normRec === normHint) {
    score += 4;
  }

  let exactVariantMatch = false;
  let variantConflict = false;
  if (queryVariants.length > 0) {
    const qvSet = new Set(queryVariants);
    const matchesQVariant = candProfile.variantTokens.some((cv) => qvSet.has(cv));
    const hasDifferentVariant =
      candProfile.variantTokens.length > 0 && !matchesQVariant;
    if (matchesQVariant) {
      exactVariantMatch = true;
      score += 12;
    } else if (hasDifferentVariant) {
      variantConflict = true;
      score -= 14;
    }
  }

  return {
    item,
    score,
    matchedDistinctiveCount: matchedDistinctive.length,
    exactVariantMatch,
    variantConflict,
  };
}

/**
 * Resuelve en orden obligatorio: PRODUCTO PRIMERO (Recetario + Catálogo con prioridad por token principal),
 * y SOLO después de resolver el producto permite interpretar el resto del texto como tamaño.
 * Nunca reasigna a recetas sin tokens distintivos en común.
 */
export function resolveProductFirst(params: {
  query: string;
  recetaHint?: string;
  recipes: Recipe[];
  catalog?: ProductCatalogItem[];
  activeAddOns?: AddOn[];
}): ProductResolutionResult {
  const { query, recetaHint, recipes = [], catalog = [], activeAddOns = [] } = params;
  const normQuestion = normalizeText(query || '');
  const activeAddOnTokens = buildActiveAddOnTokenSet(activeAddOns);

  const qStrippedProfile = extractProductTokenProfile(query || '', activeAddOnTokens);
  const qFullProfile = extractProductTokenProfile(query || '');

  // Validar que recetaHint (si vino de Gemini) comparta al menos un token con el producto mencionado por el usuario
  // (Si qStrippedProfile no tiene tokens propios, ej. follow-up "¿y con crema pastelera?", conservar el hint de contexto)
  let effectiveHint = recetaHint?.trim() || undefined;
  if (effectiveHint && qStrippedProfile.distinctiveTokens.length > 0) {
    const hintProfileStripped = extractProductTokenProfile(effectiveHint, activeAddOnTokens);
    const overlapsUserMsg = hintProfileStripped.distinctiveTokens.some((ht) =>
      qStrippedProfile.distinctiveTokens.some((qt) => tokensShareProductConcept(ht, qt))
    );
    if (!overlapsUserMsg) {
      effectiveHint = undefined;
    }
  }

  const prepRecipes = recipes.filter((r) => isPreparationRecipe(r));
  const mainRecipes = recipes.filter((r) => !isPreparationRecipe(r));

  const explicitSolePrep = /\b(solo|sola|solamente|unicamente|puro|pura|preparacion)\b/.test(
    normQuestion
  );

  // Si pregunta por torta + adicional ("torta de vainilla con nevado"), no dejar que recetaHint apunte al nevado
  if (effectiveHint && !explicitSolePrep) {
    const nh = normalizeText(effectiveHint);
    const hintLooksPrep = prepRecipes.some((p) => {
      const np = normalizeText(p.nombre);
      return nh && (np === nh || np.includes(nh) || (nh.length >= 4 && nh.includes(np.replace(/^preparacion\s+/, ''))));
    });
    if (hintLooksPrep && qStrippedProfile.distinctiveTokens.length > 0) {
      effectiveHint = undefined;
    }
  }

  const hintStrippedProfile = effectiveHint
    ? extractProductTokenProfile(effectiveHint, activeAddOnTokens)
    : undefined;
  const hintFullProfile = effectiveHint ? extractProductTokenProfile(effectiveHint) : undefined;

  const queryVariants =
    qFullProfile.variantTokens.length > 0
      ? qFullProfile.variantTokens
      : hintFullProfile?.variantTokens || [];

  const mainDistinctiveTokens = Array.from(
    new Set([
      ...qStrippedProfile.distinctiveTokens,
      ...(hintStrippedProfile?.distinctiveTokens || []),
    ])
  );
  const fullDistinctiveTokens = Array.from(
    new Set([
      ...qFullProfile.distinctiveTokens,
      ...(hintFullProfile?.distinctiveTokens || []),
    ])
  );

  const normHint = effectiveHint ? normalizeText(effectiveHint) : undefined;

  const rankPool = <T>(
    pool: T[],
    getName: (x: T) => string,
    tokens: string[],
    variants: string[]
  ): ScoredProductCandidate<T>[] => {
    const scored: ScoredProductCandidate<T>[] = [];
    for (const entry of pool) {
      const hit = scoreProductCandidate(entry, getName(entry), tokens, variants, normHint);
      if (hit) scored.push(hit);
    }
    return scored.sort((a, b) => {
      if (a.exactVariantMatch !== b.exactVariantMatch) return a.exactVariantMatch ? -1 : 1;
      if (a.variantConflict !== b.variantConflict) return a.variantConflict ? 1 : -1;
      if (b.matchedDistinctiveCount !== a.matchedDistinctiveCount) {
        return b.matchedDistinctiveCount - a.matchedDistinctiveCount;
      }
      return b.score - a.score;
    });
  };

  if (explicitSolePrep) {
    const prepHits = rankPool(prepRecipes, (r) => r.nombre, fullDistinctiveTokens, queryVariants);
    if (prepHits[0]) {
      return { kind: 'recipe', recipe: prepHits[0].item };
    }
  }

  const tokensForMain =
    mainDistinctiveTokens.length > 0 ? mainDistinctiveTokens : fullDistinctiveTokens;

  if (tokensForMain.length === 0) {
    return { kind: 'none' };
  }

  const mainHits = rankPool(mainRecipes, (r) => r.nombre, tokensForMain, queryVariants);
  const catHits = rankPool(catalog, (c) => c.nombre, tokensForMain, queryVariants);

  const bestMain = mainHits[0];
  const bestCat = catHits[0];

  if (bestCat) {
    // Check if an existing recipe is explicitly linked to this winning catalog item
    const linkedRecipe = recipes.find((r) => r.catalogProductId === bestCat.item.id);
    if (linkedRecipe) {
      return { kind: 'recipe', recipe: linkedRecipe };
    }

    // Catalog wins cleanly when user asked for a catalog variant (e.g. "VAINILLA Torta Pequeña")
    // that has NO recipe in Recetario (whereas Recetario only has "VAINILLA (Torta Grande)")
    const catalogIsStrictlyMoreSpecific =
      !bestMain ||
      (bestCat.exactVariantMatch && bestMain.variantConflict) ||
      (bestCat.variantConflict === false && bestMain.variantConflict === true) ||
      bestCat.matchedDistinctiveCount > bestMain.matchedDistinctiveCount;

    if (catalogIsStrictlyMoreSpecific && !bestCat.variantConflict) {
      return { kind: 'catalog_only', catalogItem: bestCat.item };
    }
  }

  if (bestMain && !bestMain.variantConflict) {
    return { kind: 'recipe', recipe: bestMain.item };
  }

  if (bestCat && !bestCat.variantConflict) {
    const linkedRecipe = recipes.find((r) => r.catalogProductId === bestCat.item.id);
    return linkedRecipe
      ? { kind: 'recipe', recipe: linkedRecipe }
      : { kind: 'catalog_only', catalogItem: bestCat.item };
  }

  // Try preparation recipes when no main cake or catalog product matched (e.g. "¿cuánto cuesta la crema pastelera?")
  const prepHits = rankPool(prepRecipes, (r) => r.nombre, fullDistinctiveTokens, queryVariants);
  if (prepHits[0] && !prepHits[0].variantConflict) {
    return { kind: 'recipe', recipe: prepHits[0].item };
  }

  // Last resort only if both share distinctive tokens (e.g. only size qualifier differed and no catalog item matched)
  if (bestCat) {
    const linkedRecipe = recipes.find((r) => r.catalogProductId === bestCat.item.id);
    return linkedRecipe
      ? { kind: 'recipe', recipe: linkedRecipe }
      : { kind: 'catalog_only', catalogItem: bestCat.item };
  }

  if (bestMain) {
    return { kind: 'recipe', recipe: bestMain.item };
  }

  return { kind: 'none' };
}

export function matchExistingRecipeForBudget(
  recetaHint: string | undefined,
  question: string,
  recipes: Recipe[],
  activeAddOns: AddOn[] = [],
  catalog?: ProductCatalogItem[]
): Recipe | null {
  if (!recipes || recipes.length === 0) return null;
  const resolved = resolveProductFirst({
    query: question || recetaHint || '',
    recetaHint,
    recipes,
    catalog: catalog || [],
    activeAddOns,
  });
  return resolved.kind === 'recipe' ? resolved.recipe : null;
}

/**
 * Matches a product from the Catalog when no Recipe exists in Recetario.
 * Prohibits matching when distinctive product tokens don't overlap.
 */
export function findBestCatalogMatch(
  query: string,
  catalog: ProductCatalogItem[] = []
): ProductCatalogItem | null {
  if (!catalog || catalog.length === 0) return null;
  const raw = (query || '').trim();
  if (!raw) return null;

  const qProfile = extractProductTokenProfile(raw);
  if (qProfile.distinctiveTokens.length === 0) return null;

  const normQuery = normalizeText(raw);
  let bestHit: ScoredProductCandidate<ProductCatalogItem> | null = null;

  for (const item of catalog) {
    const hit = scoreProductCandidate(
      item,
      item.nombre,
      qProfile.distinctiveTokens,
      qProfile.variantTokens,
      normQuery
    );
    if (!hit) continue;
    if (
      !bestHit ||
      (hit.exactVariantMatch && !bestHit.exactVariantMatch) ||
      (!hit.variantConflict && bestHit.variantConflict) ||
      hit.matchedDistinctiveCount > bestHit.matchedDistinctiveCount ||
      (hit.matchedDistinctiveCount === bestHit.matchedDistinctiveCount && hit.score > bestHit.score)
    ) {
      bestHit = hit;
    }
  }

  return bestHit ? bestHit.item : null;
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
  const fallbackParsedIngredients = fallbackParseIngredientsFromText(question, activeAddOns);

  // Build ingredient list (combining Gemini extracted ingredients + fallback only when Gemini omitted them)
  const rawIngredients: ParsedIntentIngredient[] =
    intent.ingredientes && intent.ingredientes.length > 0
      ? [...intent.ingredientes]
      : fallbackParsedIngredients;

  const isMultiIngredientCustomPrompt =
    rawIngredients.filter((i) => i.cantidad !== undefined && i.cantidad > 0).length >= 2 ||
    fallbackParsedIngredients.filter((i) => i.cantidad !== undefined && i.cantidad > 0).length >= 2;

  const productHeaderQuery = isMultiIngredientCustomPrompt
    ? extractCustomOrderProductHeader(question)
    : question;

  // When a multi-line custom recipe has section headers like "Nevado\n120g de claras\n240 de azúcar",
  // only match active add-ons requested in the product header (not ingredient section labels)
  const matchedAddOns = matchActiveAddOns(
    isMultiIngredientCustomPrompt ? productHeaderQuery : question,
    isMultiIngredientCustomPrompt ? undefined : intent.adicionales,
    activeAddOns
  );
  const matchedAddOnIds = new Set(matchedAddOns.map((a) => a.id));

  // Orden obligatorio: PRODUCTO PRIMERO (Recetario + Catálogo por token principal) antes de interpretar tamaño
  const productResolution = resolveProductFirst({
    query: productHeaderQuery || intent.receta || '',
    recetaHint: intent.receta,
    recipes: recalculatedRecipes,
    catalog: catalog || [],
    activeAddOns,
  });
  const matchedRecipeCandidate =
    productResolution.kind === 'recipe' ? productResolution.recipe : null;

  // Clean & classify parsed ingredients
  const normMatchedRecName = matchedRecipeCandidate ? normalizeText(matchedRecipeCandidate.nombre) : '';
  const normHintRecName = intent.receta ? normalizeText(intent.receta) : '';

  const contextHints = extractIngredientContextHints(question);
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
          ...(ing.seccion ? { seccion: ing.seccion } : {}),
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

      const normIngName = normalizeText(ing.nombre);
      const normIngNoParens = normalizeText((ing.nombre || '').replace(/\([^)]*\)/g, ' '));

      // Plain water is always free ($0.00) — never match unrelated items like "Queso crema AGUA LINDA"
      const isPlainWater =
        /^agua(?:\s+(?:filtrada|tibia|fria|caliente|potable|hervida|de\s+chorro|del\s+grifo|natural|comun))?$/.test(
          normIngNoParens.trim()
        );
      if (isPlainWater) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          ...(ing.seccion ? { seccion: ing.seccion } : {}),
          cantidad: ing.cantidad,
          unidad: ing.unidad,
          estado: 'calculado',
          insumoEncontrado: 'Agua (sin costo directo)',
          costoUSD: 0,
          costoBs: 0,
          nota: 'Agua sin costo directo',
        });
        continue;
      }

      // Detect generic liquid/whole milk requests (excluding condensed, evaporated, cream, powdered, plant milks)
      const isExcludedMilkDerivative =
        /\b(condensada|evaporada|crema\s+de\s+leche|dulce\s+de\s+leche|arequipe|coco|almendra|soya|soja|avena|avellana|en\s+polvo)\b/.test(
          normIngNoParens
        );
      const isGenericLiquidMilkRequest =
        !isExcludedMilkDerivative &&
        /\bleche\b/.test(normIngNoParens) &&
        /\b(liquida|entera|completa|fluida|descremada|deslactosada|fresca)?\b/.test(normIngNoParens) &&
        (normIngNoParens.trim() === 'leche' ||
          /^leche\s+(?:liquida|entera|completa|fluida|descremada|deslactosada|fresca|catatumbo|purisima|san\s+simon|la\s+pastora)(?:\s+(?:liquida|entera|completa|catatumbo|purisima|san\s+simon|la\s+pastora))*$/.test(
            normIngNoParens.trim()
          ) ||
          /\bleche\s+liquida\b/.test(normIngName));

      const rawUnitStrForMilk = (ing.unidad || '').toLowerCase();
      const rawIngForMilkClean = ing.nombre.replace(/\([^)]*\)/g, ' ').trim();
      const effectiveSearchName =
        contextHints.milkReplacementName && isGenericLiquidMilkRequest
          ? contextHints.milkReplacementName
          : isGenericLiquidMilkRequest
          ? rawIngForMilkClean
          : ing.nombre;

      let cheapest =
        findCheapestExpenseForIngredient(effectiveSearchName, expenses) ||
        findFallbackIngredientPriceInRecipes(effectiveSearchName, recalculatedRecipes) ||
        findFallbackObservedIngredientPrice(effectiveSearchName, observedPrices, safeUsd);

      // Helper: build reconstituted powdered milk UnitCostAnalysis (4 cdas = 48g / 500ml => 0.096 g/ml, 1 g ≈ 1 ml)
      let reconstitutedMilkNote: string | undefined = undefined;
      if (isGenericLiquidMilkRequest) {
        const milkBrandRequested = /\bpurisima\b/.test(normIngName + ' ' + normalizeText(contextHints.milkReplacementName || ''))
          ? 'purisima'
          : /\bcatatumbo\b/.test(normIngName + ' ' + normalizeText(contextHints.milkReplacementName || ''))
          ? 'catatumbo'
          : '';

        const powderCandidates: Array<{ label: string; exp: ExpenseItem; kgUSD: number; literUSD: number; isPurisima: boolean; isCatatumbo: boolean }> = [];
        for (const exp of expenses) {
          const en = normalizeText(exp.nombre || '');
          if (!(en.includes('leche') && en.includes('polvo'))) continue;
          const pesoStr = `${exp.pesoOContenido || ''} ${exp.nombre || ''}`.toLowerCase();
          const gMatch = pesoStr.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|gramos?)\b/);
          const kgMatch = pesoStr.match(/(\d+(?:[.,]\d+)?)\s*(?:kg|kilos?)\b/);
          let totalGrams = 0;
          if (kgMatch?.[1]) {
            totalGrams = parseFloat(kgMatch[1].replace(',', '.')) * 1000 * Math.max(1, Number(exp.cantidad || 1));
          } else if (gMatch?.[1]) {
            totalGrams = parseFloat(gMatch[1].replace(',', '.')) * Math.max(1, Number(exp.cantidad || 1));
          } else if (/^kg|kilo/i.test(exp.unidad || '')) {
            totalGrams = Number(exp.cantidad || 1) * 1000;
          } else if (/^g|gr/i.test(exp.unidad || '')) {
            totalGrams = Number(exp.cantidad || 1);
          }
          const usdCost = Number(exp.costoUSD || 0);
          if (totalGrams <= 0 || usdCost <= 0) continue;
          const kgUSD = (usdCost / totalGrams) * 1000;
          const literUSD = kgUSD * (48 / 500); // 96 g/L = 4 cdas/500 ml
          powderCandidates.push({
            label: exp.nombre,
            exp,
            kgUSD,
            literUSD,
            isPurisima: en.includes('purisima'),
            isCatatumbo: en.includes('catatumbo'),
          });
        }

        // Prefer matching requested brand, otherwise pick cheapest powdered milk (reconstituted)
        const brandFiltered = milkBrandRequested
          ? powderCandidates.filter((c) => (milkBrandRequested === 'purisima' ? c.isPurisima : c.isCatatumbo))
          : powderCandidates;
        const pool = brandFiltered.length > 0 ? brandFiltered : powderCandidates;

        const cheapestIsLiquidMilk =
          Boolean(cheapest) &&
          cheapest!.baseUnit === 'ml' &&
          normalizeText(cheapest!.descripcionCompra).includes('leche') &&
          !normalizeText(cheapest!.descripcionCompra).includes('condensada') &&
          !normalizeText(cheapest!.descripcionCompra).includes('crema');

        const needsPowderFallback =
          !cheapest ||
          !cheapestIsLiquidMilk ||
          Boolean(milkBrandRequested) ||
          (normalizeText(cheapest.descripcionCompra).includes('polvo'));

        if (pool.length > 0 && needsPowderFallback) {
          const fmtDDMM = (iso?: string) => {
            if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
            const [y, m, d] = iso.split('-');
            return `${d}/${m}/${y}`;
          };
          const shortBrand = (lbl: string) =>
            lbl.replace(/^Leche\s+en\s+Polvo\s+/i, '').replace(/\s*\(.*?\)\s*/g, '').trim();

          // Always prefer the MOST RECENT purchase (what is currently in stock!); tie-break by lowest cost
          pool.sort((a, b) => {
            const dCmp = (b.exp.fecha || '').localeCompare(a.exp.fecha || '');
            if (dCmp !== 0) return dCmp;
            const cCmp = (b.exp.createdAt || 0) - (a.exp.createdAt || 0);
            if (cCmp !== 0) return cCmp;
            return a.literUSD - b.literUSD;
          });
          const chosen = pool[0];

          const cheapestOverall = [...powderCandidates].sort((a, b) => a.literUSD - b.literUSD)[0];
          const hasCheaperAlt =
            cheapestOverall &&
            cheapestOverall.label !== chosen.label &&
            chosen.literUSD - cheapestOverall.literUSD > 0.05;

          cheapest = {
            expenseId: chosen.exp.id,
            descripcionCompra: `${chosen.label} (Reconstituida 4 cdas/500ml)`,
            baseUnit: 'ml',
            costoBaseUSD: chosen.literUSD / 1000,
            unitReferenceCostUSD: chosen.literUSD,
            unitReferenceLabel: 'L',
            cantidadCompra: 1,
            unidadCompra: 'L',
            costoCompraUSD: Number(chosen.literUSD.toFixed(2)),
            proveedor: chosen.exp.proveedor || undefined,
            fechaCompra: chosen.exp.fecha || undefined,
          };
          reconstitutedMilkNote = hasCheaperAlt
            ? `En stock (última compra ${fmtDDMM(chosen.exp.fecha)}): $${chosen.literUSD.toFixed(2)}/L. Dato: ${shortBrand(cheapestOverall.label)} es más barata ($${cheapestOverall.literUSD.toFixed(2)}/L, ${fmtDDMM(cheapestOverall.exp.fecha)}).`
            : `En stock (última compra ${fmtDDMM(chosen.exp.fecha)}): $${chosen.literUSD.toFixed(2)}/L (4 cdas/500 ml · 1 g ≈ 1 ml).`;
        }
      }

      if (!cheapest) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          ...(ing.seccion ? { seccion: ing.seccion } : {}),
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
          ...(ing.seccion ? { seccion: ing.seccion } : {}),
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

      const rawUnitStr = ing.unidad || '';
      const cleanUnit =
        isGenericLiquidMilkRequest &&
        (rawUnitStrForMilk === 'g' || rawUnitStrForMilk === 'gr' || rawUnitStrForMilk === 'gramo' || rawUnitStrForMilk === 'gramos')
          ? 'ml'
          : isGenericLiquidMilkRequest && (rawUnitStrForMilk === 'kg' || rawUnitStrForMilk === 'kilo' || rawUnitStrForMilk === 'kilos')
          ? 'l'
          : mapConsumptionUnit(rawUnitStr);
      const teaspoon = isTeaspoonUnit(rawUnitStr);
      const containerUnit = isContainerUnit(rawUnitStr);

      // Culinary measures (cucharada, cucharadita, taza, pizca) work for BOTH solids (g) and liquids (ml)
      const isCulinaryMeasure =
        cleanUnit === 'cucharada' || cleanUnit === 'taza' || cleanUnit === 'pizca';
      const isPowderedMilk =
        cheapest.baseUnit === 'g' &&
        normalizeText(cheapest.descripcionCompra).includes('leche') &&
        normalizeText(cheapest.descripcionCompra).includes('polvo');

      const treatAsLiquidMilk =
        isPowderedMilk &&
        isCulinaryMeasure &&
        (isGenericLiquidMilkRequest ||
          normIngName === 'leche' ||
          normIngName.includes('liquida') ||
          Boolean(contextHints.milkReplacementName)) &&
        !normIngName.includes('en polvo');

      // Handle container units ("lata de leche condensada") against weight/volume expenses (e.g. 380g can)
      let calcQuantity = teaspoon ? ing.cantidad / 3 : ing.cantidad;
      let calcUnit: ConsumptionUnit = cleanUnit;
      let effectiveAnalysis: UnitCostAnalysis = cheapest;
      let displayUnit = rawUnitStr || cleanUnit;

      if (containerUnit && (cheapest.baseUnit === 'g' || cheapest.baseUnit === 'ml')) {
        const matchedExp = expenses.find((e) => e.id === cheapest.expenseId);
        const pesoRaw = `${matchedExp?.pesoOContenido || ''} ${cheapest.descripcionCompra || ''}`;
        const gPerContainer = pesoRaw.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|gramos?)\b/i);
        const mlPerContainer = pesoRaw.match(/(\d+(?:\.\d+)?)\s*(?:ml|cc|mililitros?)\b/i);
        if (cheapest.baseUnit === 'g' && gPerContainer?.[1]) {
          calcQuantity = ing.cantidad * parseFloat(gPerContainer[1]);
          calcUnit = 'g';
          displayUnit = `${rawUnitStr} (${Math.round(calcQuantity)} g)`;
        } else if (cheapest.baseUnit === 'ml' && mlPerContainer?.[1]) {
          calcQuantity = ing.cantidad * parseFloat(mlPerContainer[1]);
          calcUnit = 'ml';
          displayUnit = `${rawUnitStr} (${Math.round(calcQuantity)} ml)`;
        } else {
          // Fallback to any per-unit purchase for the same ingredient if available
          const unitMatchExp = expenses
            .filter((e) => e.nombre && normalizeText(e.nombre).includes(normIngName))
            .map((e) => analyzeExpenseUnitCost(e))
            .find((a): a is UnitCostAnalysis => Boolean(a && a.baseUnit === 'unidad'));
          if (unitMatchExp) {
            effectiveAnalysis = unitMatchExp;
            calcUnit = 'unidad';
          }
        }
      }

      const effIsWeightCons = calcUnit === 'g' || calcUnit === 'kg';
      const effIsLiquidCons = calcUnit === 'ml' || calcUnit === 'l';
      const effIsUnitCons = calcUnit === 'unidad' || calcUnit === 'rodaja';

      const incompatible =
        (effectiveAnalysis.baseUnit === 'g' && effIsLiquidCons && !isPowderedMilk) ||
        (effectiveAnalysis.baseUnit === 'ml' && effIsWeightCons) ||
        ((effectiveAnalysis.baseUnit === 'g' || effectiveAnalysis.baseUnit === 'ml') && effIsUnitCons);

      if (incompatible) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          ...(ing.seccion ? { seccion: ing.seccion } : {}),
          cantidad: ing.cantidad,
          unidad: ing.unidad || calcUnit,
          estado: 'unidad_incompatible',
          insumoEncontrado: effectiveAnalysis.descripcionCompra,
          proveedor: effectiveAnalysis.proveedor || undefined,
          fechaCompra: effectiveAnalysis.fechaCompra || undefined,
          precioReferenciaLabel: refLabel,
          costoUSD: 0,
          costoBs: 0,
          nota: `Registrado por ${effectiveAnalysis.unitReferenceLabel} (${refLabel}); especifica cantidad en ${effectiveAnalysis.baseUnit === 'ml' ? 'ml/L' : 'g/kg'}`,
        });
        faltantes.push(
          `${ing.nombre} (${ing.cantidad} ${ing.unidad || calcUnit}): está comprado por ${effectiveAnalysis.unitReferenceLabel} (${refLabel}), dime cuántos ${effectiveAnalysis.baseUnit === 'ml' ? 'ml o L' : 'g o kg'} lleva para calcularlo exacto`
        );
        continue;
      }

      const calc = calculateIngredientCost(
        calcQuantity,
        calcUnit,
        effectiveAnalysis,
        undefined,
        safeEur,
        treatAsLiquidMilk
      );
      const costoUSD = Number(calc.costoTotalUSD.toFixed(2));
      const costoBs = Math.round(calc.costoTotalUSD * safeUsd);

      ingredientRows.push({
        nombreSolicitado: ing.nombre,
        ...(ing.seccion ? { seccion: ing.seccion } : {}),
        cantidad: ing.cantidad,
        unidad: displayUnit,
        estado: 'calculado',
        insumoEncontrado: calc.insumoGastoDetalle,
        proveedor: effectiveAnalysis.proveedor || undefined,
        fechaCompra: effectiveAnalysis.fechaCompra || undefined,
        precioReferenciaLabel: refLabel,
        costoUSD,
        costoBs,
        ...(reconstitutedMilkNote ? { nota: reconstitutedMilkNote } : {}),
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
    const matchedCat =
      productResolution.kind === 'catalog_only'
        ? productResolution.catalogItem
        : findBestCatalogMatch(question || intent.receta || '', catalog || []);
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
    const hasSections = budget.ingredientes.some((i) => Boolean(i.seccion));
    if (!hasSections) {
      lines.push('\n🥣 <b>Ingredientes revisados:</b>');
    }

    const sectionTotalsUSD = new Map<string, number>();
    if (hasSections) {
      for (const ing of budget.ingredientes) {
        if (ing.seccion && ing.estado === 'calculado') {
          sectionTotalsUSD.set(
            ing.seccion,
            Number(((sectionTotalsUSD.get(ing.seccion) || 0) + ing.costoUSD).toFixed(2))
          );
        }
      }
    }

    let lastRenderedSection: string | undefined;
    for (const ing of budget.ingredientes) {
      if (hasSections && ing.seccion && ing.seccion !== lastRenderedSection) {
        lastRenderedSection = ing.seccion;
        const secTotal = sectionTotalsUSD.get(ing.seccion) || 0;
        const secSubHtml = secTotal > 0 ? ` — <b>$${formatVe(secTotal)}</b>` : '';
        lines.push(`\n📌 <b>${escapeTelegramHtml(ing.seccion)}</b>${secSubHtml}:`);
      } else if (hasSections && !ing.seccion && lastRenderedSection === undefined) {
        lastRenderedSection = '__UNGROUPED__';
        lines.push('\n🥣 <b>Ingredientes revisados:</b>');
      }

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
  const recipeSourceTag =
    budget.modo === 'existing_recipe' && budget.recetaBaseNombre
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
- Si los ingredientes tienen campo "seccion" (ej. Bizcocho, Quesillo, Nevado), agrúpalos por sección con su encabezado en negrita mostrando CADA ítem y su costo exacto.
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
