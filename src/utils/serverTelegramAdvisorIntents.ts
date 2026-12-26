import {
  Content,
  FunctionDeclaration,
  GenerateContentParameters,
  GenerateContentResponse,
  GoogleGenAI,
  ThinkingLevel,
  Type,
} from '@google/genai';
import {
  AddOn,
  CustomerDebt,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  Sale,
  SupplierObservedPrice,
} from '../types.js';
import { isPreparationRecipe, normalizeText, recalculateAllRecipes } from './recipeCostEngine.js';
import {
  isPriceWatchTelegramMessage,
  looksLikeRecipeIngredientList,
} from './serverTelegramExpenses.js';
import {
  extractProductFamilyDisplay,
  extractProductFamilyKey,
  FUZZY_SIMILARITY_THRESHOLD,
  scoreFuzzyProductSimilarity,
} from './fuzzyProductMatcher.js';
import {
  CANONICAL_CAKE_SIZES,
  computeOrderBudgetFromFirebase,
  CustomOrderBudgetCalculation,
  extractCustomOrderProductHeader,
  extractDistinctiveProductTokens,
  fallbackParseIngredientsFromText,
  findBestCatalogMatch,
  hasSharedProductToken,
  isCakeSizeFragment,
  isQuestionOrSalesFragment,
  resolveProductFirst,
  stripQuestionClauses,
} from './serverTelegramBudget.js';
import {
  computeRecipeCostBreakdown,
  RecipeCostAdvisorResult,
} from './serverTelegramRecipesAdvisor.js';
import {
  analyzeIngredientQuery,
  analyzeSupplierPriceComparison,
  cleanProductHintForObserved,
  evaluateSupermarketOffer,
  extractSupplierFallbackFromObservedText,
  IngredientQueryResult,
  PriceComparisonAdvisorResult,
  SupermarketOfferEvaluation,
} from './serverTelegramPurchasesAdvisor.js';
import {
  BusinessAnalysisResult,
  BusinessDataQueryResult,
  computeBusinessAnalysis,
  computeBusinessDataQuery,
} from './serverTelegramInsightsAdvisor.js';
import type { PendingClarificationOption } from './serverTelegramAdvisor.js';

export type AdvisorIntentType =
  | 'presupuesto_pedido'
  | 'costo_receta'
  | 'nueva_receta'
  | 'consulta_insumo'
  | 'comparar_precios'
  | 'conviene_esta_compra'
  | 'anotar_precio_proveedor'
  | 'consultar_dato'
  | 'analisis_negocio'
  | 'ayuda'
  | 'otro';

export type IntentConfidence = 'alta' | 'media' | 'baja';

export interface ParsedIntentIngredient {
  nombre: string;
  cantidad?: number;
  unidad?: string;
  seccion?: string;
}

export type AdvisorToolName =
  | 'get_recipe_cost'
  | 'compare_prices'
  | 'check_purchase'
  | 'get_business_stats'
  | 'business_analysis'
  | 'save_quote';

export interface AdvisorPrecomputedResult {
  toolName: AdvisorToolName;
  toolStatus: 'ok' | 'ambiguo' | 'sin_registro';
  recipeCost?: RecipeCostAdvisorResult;
  ingredientQuery?: IngredientQueryResult;
  supplierComparison?: PriceComparisonAdvisorResult;
  purchaseEval?: SupermarketOfferEvaluation;
  businessStats?: BusinessDataQueryResult;
  businessAnalysis?: BusinessAnalysisResult;
  orderBudget?: CustomOrderBudgetCalculation;
  autoSaveQuote?: boolean;
  clarificationOptions?: PendingClarificationOption[];
}

export interface AdvisorIntentResult {
  intencion: AdvisorIntentType;
  receta?: string;
  ingredientes?: ParsedIntentIngredient[];
  producto?: string;
  adicionales?: string[];
  cantidad?: number;
  unidad?: string;
  precioOferta?: number;
  monedaOferta?: 'USD' | 'Bs';
  proveedorOferta?: string;
  notas?: string;
  confianza: IntentConfidence;
  preguntaAclaracion?: string;
  resolutionSource?: 'deterministic' | 'function_calling' | 'fallback';
  toolCallName?: AdvisorToolName;
  precomputed?: AdvisorPrecomputedResult;
}

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export function stripNumberedOptionLines(text: string): string {
  if (!text) return '';
  return text
    .split('\n')
    .filter((line) => !/^\s*(?:[•*-]\s*)?\d+[.)]\s+\S/.test(line.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildClarificationInlineKeyboard(
  chatId: number | string,
  opciones: PendingClarificationOption[]
): TelegramInlineKeyboardMarkup | undefined {
  if (!opciones || opciones.length === 0) return undefined;
  const chatStr = String(chatId).trim();
  const rows: TelegramInlineKeyboardButton[][] = [];
  opciones.slice(0, 8).forEach((opt, idx) => {
    const callbackData = `clar:${chatStr}:${idx}`;
    if (Buffer.byteLength(callbackData, 'utf8') > 64) return;
    const priceTag =
      opt.metadata?.precioUnitUSD && opt.metadata?.unitTag
        ? ` ($${Number(opt.metadata.precioUnitUSD).toFixed(2)})`
        : '';
    const rawLabel = `${idx + 1}. ${opt.nombre}${priceTag}`;
    const label = rawLabel.length > 42 ? `${rawLabel.slice(0, 39)}...` : rawLabel;
    rows.push([{ text: label, callback_data: callbackData }]);
  });
  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
}

export function buildCanonicalSizeClarificationOptions(): PendingClarificationOption[] {
  return CANONICAL_CAKE_SIZES.map((sz, idx) => ({
    id: `tamano-${idx}`,
    nombre: sz.key === '1/2 kilo'
      ? `1/2 kilo / medio kilo (≈${sz.porcionesEquivalentes} porciones)`
      : `${sz.key} (≈${sz.porcionesEquivalentes} porciones)`,
    tipo: 'tamano',
    key: sz.key,
  }));
}

export interface ResolvedClarificationDispatch {
  question: string;
  intent: AdvisorIntentResult;
  preResolvedCandidate: PendingClarificationOption;
}

export function buildResolvedClarificationDispatch(clarResult: {
  chosenOption: PendingClarificationOption;
  intencionOriginal: AdvisorIntentType;
  originalQuestion: string;
  originalIntent: AdvisorIntentResult;
}): ResolvedClarificationDispatch {
  const opt = clarResult.chosenOption;
  const baseIntent: AdvisorIntentResult = {
    ...clarResult.originalIntent,
    intencion: clarResult.intencionOriginal,
    confianza: 'alta',
    preguntaAclaracion: undefined,
  };

  if (opt.tipo === 'receta') {
    return {
      question: clarResult.originalQuestion,
      intent: { ...baseIntent, receta: opt.nombre },
      preResolvedCandidate: opt,
    };
  }
  if (opt.tipo === 'tamano') {
    const sizeKey = opt.key || opt.nombre;
    return {
      question: `${stripQuestionClauses(clarResult.originalQuestion) || clarResult.originalQuestion} (${sizeKey})`,
      intent: {
        ...baseIntent,
        unidad: sizeKey,
        cantidad: undefined,
      },
      preResolvedCandidate: opt,
    };
  }
  return {
    question: clarResult.originalQuestion,
    intent: { ...baseIntent, producto: opt.nombre },
    preResolvedCandidate: opt,
  };
}

export interface AdvisorToolExecutionContext {
  message: string;
  recipes: Recipe[];
  addOns: AddOn[];
  catalog: ProductCatalogItem[];
  expenses?: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  sales?: Sale[];
  debts?: CustomerDebt[];
  debtsSynced?: boolean;
  usdRate?: number;
  eurRate?: number;
  todayDate?: string;
  followUpState?: {
    lastIntent?: string;
    lastReceta?: string;
    lastProducto?: string;
    lastAdicionales?: string[];
    lastTamano?: string;
    lastCantidad?: number;
    lastUnidad?: string;
  };
  loadDebts?: () => Promise<{ debts: CustomerDebt[]; synced: boolean }>;
}

export interface AdvisorToolExecutionOutcome {
  status: 'ok' | 'ambiguo' | 'sin_registro';
  intent: AdvisorIntentResult;
  modelPayload: Record<string, unknown>;
  clarificationOptions?: PendingClarificationOption[];
  fallbackClarificationText?: string;
}

export type GenerateContentFn = (
  params: GenerateContentParameters
) => Promise<GenerateContentResponse>;

/**
 * TAREA B9 — Máximo 6 tools tipadas declaradas para Function Calling nativo (@google/genai).
 * Ningún número sale del modelo: las funciones se ejecutan en TypeScript contra Firebase.
 */
export const ADVISOR_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_recipe_cost',
    description:
      'Calcula el costo real de producción, margen y proyección por pedazos/tamaño o adicionales de una receta o torta existente.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        receta: {
          type: Type.STRING,
          description: 'Nombre de la receta o torta (ej: torta de vainilla, torta de piña, tres leches).',
        },
        tamano: {
          type: Type.STRING,
          description: 'Tamaño o peso solicitado si aplica (ej: 1kg, grande, mediana, pequena, 1/2 kg).',
        },
        pedazos: {
          type: Type.NUMBER,
          description: 'Cantidad de pedazos o porciones en que se divide (ej: 12).',
        },
        adicionales: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Nombres de adicionales activos solicitados (ej: nevado, crema pastelera).',
        },
      },
      required: ['receta'],
    },
  },
  {
    name: 'compare_prices',
    description:
      'Consulta en el historial real de compras y precios anotados el costo de un insumo, último precio, mejor precio histórico, ranking de proveedores o lista de precios en un comercio.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        insumo: {
          type: Type.STRING,
          description:
            'Nombre del insumo, ingrediente, marca o proveedor a consultar (ej: leche, azúcar, huevos, margarina mavesa, Saturno).',
        },
      },
      required: ['insumo'],
    },
  },
  {
    name: 'check_purchase',
    description:
      'Evalúa si conviene comprar un producto en el supermercado o tienda al precio visto comparándolo contra el historial real.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        producto: {
          type: Type.STRING,
          description: 'Nombre del insumo o producto en oferta.',
        },
        precio: {
          type: Type.NUMBER,
          description: 'Precio numérico ofertado en la tienda.',
        },
        cantidad: {
          type: Type.NUMBER,
          description: 'Cantidad o peso numérico del empaque (ej: 1, 500, 900).',
        },
        unidad: {
          type: Type.STRING,
          description: 'Unidad del empaque (ej: kg, g, L, ml, unidad).',
        },
      },
      required: ['producto', 'precio'],
    },
  },
  {
    name: 'get_business_stats',
    description:
      'Obtiene estadísticas y cifras reales de administración: ventas de hoy, ventas de la semana, deudores por cobrar o gastos del mes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        metrica: {
          type: Type.STRING,
          enum: ['ventas_hoy', 'ventas_semana', 'deudores', 'gasto_mes'],
          description: 'Métrica administrativa solicitada.',
        },
        categoria: {
          type: Type.STRING,
          description:
            'Categoría opcional cuando se consulta gasto específico (ej: ingredientes, empaques, servicios, equipamiento).',
        },
      },
      required: ['metrica'],
    },
  },
  {
    name: 'business_analysis',
    description:
      'Genera análisis financiero profundo del negocio: qué productos dejan más ganancia, tendencias de precios de insumos o distribución de gastos.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tipo: {
          type: Type.STRING,
          enum: ['rentabilidad_productos', 'tendencias_precios', 'distribucion_gastos'],
          description: 'Tipo de análisis estratégico requerido.',
        },
      },
      required: ['tipo'],
    },
  },
  {
    name: 'save_quote',
    description:
      'Calcula un presupuesto/cotización con precios reales de Firebase (por receta o ítems/ingredientes) y lo prepara o guarda como cotización.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        receta: {
          type: Type.STRING,
          description: 'Nombre de la receta base si aplica.',
        },
        titulo: {
          type: Type.STRING,
          description: 'Título o descripción del pedido a cotizar.',
        },
        tamano: {
          type: Type.STRING,
          description: 'Tamaño o peso del pedido (ej: 1kg, grande, mediana, pequena).',
        },
        pedazos: {
          type: Type.NUMBER,
          description: 'Cantidad de pedazos o porciones si aplica.',
        },
        adicionales: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Adicionales activos incluidos (ej: nevado, crema pastelera).',
        },
        cliente: {
          type: Type.STRING,
          description: 'Nombre del cliente si se menciona.',
        },
        items: {
          type: Type.ARRAY,
          description: 'Ítems o ingredientes del presupuesto ya calculado o solicitado.',
          items: {
            type: Type.OBJECT,
            properties: {
              nombre: { type: Type.STRING, description: 'Nombre del ingrediente o producto.' },
              cantidad: { type: Type.NUMBER, description: 'Cantidad numérica si aplica.' },
              unidad: { type: Type.STRING, description: 'Unidad (g, kg, ml, L, unidad).' },
            },
            required: ['nombre'],
          },
        },
      },
      required: ['items'],
    },
  },
];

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

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asPositiveNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(',', '.').trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned = value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

function asQuoteItems(value: unknown): ParsedIntentIngredient[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: ParsedIntentIngredient[] = [];
  for (const row of value) {
    if (typeof row === 'string' && row.trim()) {
      items.push({ nombre: row.trim() });
    } else if (row && typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      const nombre = asTrimmedString(obj.nombre);
      if (nombre) {
        items.push({
          nombre,
          cantidad: asPositiveNumber(obj.cantidad),
          unidad: asTrimmedString(obj.unidad),
        });
      }
    }
  }
  return items.length > 0 ? items : undefined;
}

function extractPedazosFromText(text: string): number | undefined {
  const norm = normalizeText(text);
  const m =
    norm.match(/\b(?:con|en|de|a)\s+(\d{1,3})\s*(?:pedazos?|porciones?|rebanadas?|trozos?)\b/) ||
    norm.match(/\b(\d{1,3})\s*(?:pedazos?|porciones?|rebanadas?|trozos?)\b/);
  if (!m?.[1]) return undefined;
  const n = parseInt(m[1], 10);
  return n >= 2 && n <= 200 ? n : undefined;
}

function extractSizeHintFromText(text: string): string | undefined {
  const normSlashes = (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2');
  const m = normSlashes.match(
    /\b(1\/4\s*(?:de\s+)?(?:kg|kilos?)|(?:un\s+)?cuarto\s+(?:de\s+)?(?:kg|kilos?)|1\/2\s*(?:de\s+)?(?:kg|kilos?)|medi[oa]\s*(?:kg|kilos?)|0\.5\s*(?:kg|kilos?)|1\s*(?:kg|kilos?)|un\s+(?:kg|kilo)|3\/4\s*(?:de\s+)?(?:kg|kilos?)|tres\s+cuartos|gigante|mega|super|extra\s+grande|familiar|mediana|mediano|pequena|grande|(?:media\s+)?libra|\d+\s*pisos?)\b/
  );
  return m?.[1];
}

function extractActiveAddOnsMentioned(text: string, addOns: AddOn[]): string[] | undefined {
  const norm = normalizeText(text);
  if (!norm) return undefined;
  const found: string[] = [];
  for (const a of addOns || []) {
    if (!a.activo || !a.nombre?.trim()) continue;
    const normName = normalizeText(a.nombre);
    if (normName && norm.includes(normName)) {
      found.push(a.nombre.trim());
    }
  }
  return found.length > 0 ? found : undefined;
}

function extractOfferPriceFromText(
  text: string
): { precioOferta?: number; monedaOferta?: 'USD' | 'Bs'; cantidad?: number; unidad?: string } {
  const clean = (text || '')
    .replace(/\b(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,4}))?\b/g, (_m, intPart: string, decPart?: string) => {
      const whole = intPart.replace(/\./g, '');
      return decPart ? `${whole}.${decPart}` : whole;
    })
    .replace(/(\d),(\d)/g, '$1.$2');
  let precioOferta: number | undefined;
  let monedaOferta: 'USD' | 'Bs' | undefined;

  const usdMatch =
    clean.match(/\$\s*(\d+(?:\.\d+)?)/) ||
    clean.match(/\b(?:ref\.?|usd|r\.)\s*:?\s*(\d+(?:\.\d+)?)/i) ||
    clean.match(/(\d+(?:\.\d+)?)\s*(?:\$|(?:usd|dolares?|dolar|ref\.?|divisas?)\b)/i);
  if (usdMatch?.[1]) {
    const val = parseFloat(usdMatch[1]);
    if (val > 0) {
      precioOferta = val;
      monedaOferta = 'USD';
    }
  }

  if (!precioOferta) {
    const bsMatch =
      clean.match(/(\d+(?:\.\d+)?)\s*(?:bs\.?[dfsv]?|bolivares|bsf|bsd|bss|ves|vef)\b/i) ||
      clean.match(/\b(?:bs\.?[dfsv]?|bolivares|bsf|bsd|bss|ves|vef)\s*:?\s*(\d+(?:\.\d+)?)/i);
    if (bsMatch?.[1]) {
      const val = parseFloat(bsMatch[1]);
      if (val > 0) {
        precioOferta = val;
        monedaOferta = 'Bs';
      }
    }
  }

  if (!precioOferta) {
    const plainPriceMatch = clean.match(/\b(?:a|en)\s+(\d+(?:\.\d+)?)\b/i);
    if (plainPriceMatch?.[1]) {
      const val = parseFloat(plainPriceMatch[1]);
      if (val > 0) {
        precioOferta = val;
        monedaOferta = val >= 100 ? 'Bs' : 'USD';
      }
    }
  }

  let cantidad: number | undefined;
  let unidad: string | undefined;
  const qtyMatch = clean.match(/(\d+(?:\.\d+)?)\s*(kg|kilos?|g|gr|gramos?|l|litros?|ml|unidades?|u|cartones?|carton|latas?|paquetes?)\b/i);
  if (qtyMatch?.[1] && qtyMatch?.[2]) {
    const val = parseFloat(qtyMatch[1]);
    if (val > 0) {
      cantidad = val;
      unidad = qtyMatch[2].toLowerCase();
    }
  }

  return { precioOferta, monedaOferta, cantidad, unidad };
}

function extractDeterministicIngredientHint(message: string): string | undefined {
  const norm = normalizeText(message)
    .replace(/[¿?¡!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return undefined;

  // Strip common leading question phrases
  const stripped = norm
    .replace(
      /^(?:oye|dime|por favor|hola|sabes|quiero saber|indicame|muestrame|pasame|calcula|calculame|revisa|revisame|busca|buscame)(?:\s+|$)/g,
      ''
    )
    .replace(
      /^(?:cual\s+(?:es|fue|era|sera)|como\s+(?:estuvo|esta|salio|anda)|donde\s+(?:y\s+cuando\s+)?(?:compro|compre|comprar|conviene|consigo|es|esta|sale)|cuando\s+(?:y\s+donde\s+)?(?:l[ao]s?\s+)?compre|que\s+dia\s+(?:l[ao]s?\s+)?compre|a\s+que\s+precio\s+(?:l[ao]s?\s+)?compre|que\s+precios?\s+(?:tiene|tengo|tenemos|hay|manejamos)|(?:en\s+(?:el\s+)?)?historial(?:\s+completo)?(?:\s+de\s+(?:compras?|precios?))?|cuanto\s+(?:me\s+|nos\s+)?(?:salio|costo|cuesta|sale|vale))(?:\s+|$)/g,
      ''
    )
    .replace(/^(?:el\s+precio\s+de(?:l|los|las)?|el\s+costo\s+de(?:l|los|las)?|precio\s+de(?:l|los|las)?|costo\s+de(?:l|los|las)?)(?:\s+|$)/g, '')
    .replace(/^(?:en\s+)?(?:los\s+)?meses?\s+(?:anteriores?|pasados?)\s+(?:de(?:l|la|los|las)?|para)?\s*/g, '')
    .replace(/\b(?:(?:en|de)\s+(?:los\s+)?meses?\s+(?:anteriores?|pasados?)|meses?\s+(?:anteriores?|pasados?)|en\s+el\s+historial(?:\s+completo)?|historial(?:\s+completo)?|que\s+dia\s+(?:l[ao]s?\s+)?compre|a\s+que\s+precio|donde\s+(?:l[ao]s?\s+)?compre|mas\s+barat[oa]|mas\s+car[oa]|mejor\s+precio|por\s+favor|ultimamente|este\s+mes|hoy|ayer|ultimos\s+dias)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:de(?:l)?|en|a|el|la|los|las|un|una|unos|unas)\s+)+/g, '')
    .replace(/(?:\s+(?:de|del|en|a|el|la|los|las))+$/g, '')
    .trim();

  if (!stripped || stripped.length < 2) return undefined;

  const genericWords = new Set([
    'eso', 'esto', 'algo', 'todo', 'nada', 'cosa', 'producto', 'insumo', 'precio', 'precios', 'costo',
    'salio', 'cuesta', 'vale', 'compro', 'compre', 'comprar', 'barato', 'barata', 'caro', 'cara',
    'tengo', 'tenemos', 'hay', 'historial', 'completo', 'dia', 'mes', 'meses', 'anteriores', 'fecha',
  ]);
  const tokens = stripped.split(' ').filter((t) => t.length >= 2 && !genericWords.has(t));
  if (tokens.length === 0) return undefined;
  return tokens.join(' ').trim();
}

function extractSupplierQueryHint(message: string): string | undefined {
  const m = message.match(
    /(?:precios?|anotad[oa]s?|guardad[oa]s?|tengo)\s+(?:tengo\s+)?(?:anotad[oa]s?|guardad[oa]s?)?\s*\ben\s+(?:el\s+|la\s+)?([a-zA-Z0-9áéíóúñÁÉÍÓÚÑ\s]{2,35})/i
  );
  if (!m?.[1]) return undefined;
  const cleaned = m[1].replace(/[¿?¡!.,;:]+.*$/, '').trim();
  if (!cleaned || /^(?:el\s+super|super|supermercado|tienda)$/i.test(cleaned)) return undefined;
  return cleaned;
}

function extractInlineIngredientsSimple(
  rawText: string,
  activeAddOns: AddOn[] = []
): ParsedIntentIngredient[] | undefined {
  const parsed = fallbackParseIngredientsFromText(rawText, activeAddOns);
  return parsed.length > 0 ? parsed : undefined;
}

function extractCustomHeaderDisplayName(headerText: string): string | undefined {
  const norm = normalizeText(headerText);
  const m = norm.match(
    /\b((?:torta|tarta|ponque|bizcocho|quesillo|marquesa|cheesecake|galletas?|roles?|pie|pay)\s+(?:de\s+)?[a-z0-9\s]{2,40}?)(?:\s+(?:con|de\s+\d|para|que|y|en|a|ya|sacame|presupuest\w*|cotiz\w*|medidas)\b|$)/i
  );
  if (m?.[1]) {
    const cleaned = m[1].trim();
    if (cleaned && !isCakeSizeFragment(cleaned)) {
      return cleaned
        .split(/\s+/)
        .map((w) => (w.length <= 2 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ');
    }
  }

  // Fallback for bare custom recipe title line (e.g. "Beso de Ángel" or "/presupuesto Beso de Ángel")
  const stripped = norm
    .replace(/^(?:presupuesto|presupuestar|presupuestame|cotizacion|cotizar|cotizame|receta)\s*(?:de|del|para)?\s+/i, '')
    .trim();
  const words = stripped.split(/\s+/).filter(Boolean);
  if (
    stripped &&
    words.length >= 1 &&
    words.length <= 5 &&
    !isCakeSizeFragment(stripped) &&
    !/^(?:cuanto|como|donde|cual|dime|calcula|medidas)\b/.test(stripped)
  ) {
    return words
      .map((w) => (w.length <= 2 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  }
  return undefined;
}

function findBestRecipeMatchDeterministic(
  message: string,
  recipes: Recipe[],
  addOns: AddOn[] = [],
  catalog: ProductCatalogItem[] = []
): Recipe | null {
  const res = resolveProductFirst({
    query: message,
    recipes,
    catalog,
    activeAddOns: addOns,
  });
  return res.kind === 'recipe' ? res.recipe : null;
}

/**
 * TAREA B1.3 — Clasificador determinista de primera línea.
 * Resuelve en código los casos inequívocos (ahorrando llamada a Gemini).
 * Devuelve `null` cuando la consulta es natural, ambigua o requiere razonamiento de Function Calling.
 */
export function detectAdvisorIntentDeterministic(params: {
  message: string;
  hasPhoto?: boolean;
  recipes: Recipe[];
  addOns: AddOn[];
  catalog: ProductCatalogItem[];
  followUpState?: {
    lastIntent?: string;
    lastReceta?: string;
    lastProducto?: string;
    lastAdicionales?: string[];
    lastTamano?: string;
    lastCantidad?: number;
    lastUnidad?: string;
  };
}): AdvisorIntentResult | null {
  const { message, hasPhoto = false, recipes, addOns, catalog = [], followUpState } = params;
  const cleanMsg = (message || '').trim();
  if (!cleanMsg && !hasPhoto) {
    return { intencion: 'otro', confianza: 'alta', resolutionSource: 'deterministic' };
  }

  const norm = normalizeText(cleanMsg);
  if (!norm) {
    return hasPhoto ? null : { intencion: 'otro', confianza: 'alta', resolutionSource: 'deterministic' };
  }

  // 1. Saludos simples y comandos de ayuda
  if (/^(?:hola|buenos dias|buenas tardes|buenas noches|saludos|gracias|muchas gracias|ok|listo|perfecto)$/.test(norm)) {
    return { intencion: 'otro', confianza: 'alta', resolutionSource: 'deterministic' };
  }
  if (/^(?:\/ayuda|\/start|ayuda|que puedes hacer|menu|comandos)\b/.test(norm)) {
    return { intencion: 'ayuda', confianza: 'alta', resolutionSource: 'deterministic' };
  }

  // 2. Anotar precio observado en proveedor (NO es compra real)
  if (isPriceWatchTelegramMessage(cleanMsg, { isPhotoCaption: hasPhoto })) {
    const offer = extractOfferPriceFromText(cleanMsg);
    const supHint = extractSupplierFallbackFromObservedText(cleanMsg, [], hasPhoto);
    const prodHint = cleanProductHintForObserved(cleanMsg, supHint) || undefined;
    return {
      intencion: 'anotar_precio_proveedor',
      producto: prodHint,
      cantidad: offer.cantidad,
      unidad: offer.unidad,
      precioOferta: offer.precioOferta,
      monedaOferta: offer.monedaOferta,
      proveedorOferta: supHint,
      confianza: 'alta',
      resolutionSource: 'deterministic',
    };
  }

  // 3. Nueva receta explícita
  if (/\b(nueva\s+receta|crear\s+receta|agregar\s+receta|guardar\s+receta|armar\s+receta)\b/.test(norm)) {
    const nameMatch = cleanMsg.match(/(?:receta(?:\s+de)?|crear|agregar|guardar|armar)\s*:?\s*([^:\n,]+?)(?::|\blleva\b|\bcon\b|$)/i);
    const receta = nameMatch?.[1]?.trim();
    const ingredientes = extractInlineIngredientsSimple(cleanMsg, addOns);
    if (receta || ingredientes) {
      return {
        intencion: 'nueva_receta',
        receta,
        ingredientes,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }
    return null;
  }

  // 4. Follow-ups cortos inequívocos cuando existe estado previo reciente
  const wordCount = norm.split(/\s+/).filter(Boolean).length;
  if (followUpState && wordCount <= 6) {
    const matchedAddOns = extractActiveAddOnsMentioned(cleanMsg, addOns);
    const pedazos = extractPedazosFromText(cleanMsg);
    const tamano = extractSizeHintFromText(cleanMsg);
    if (matchedAddOns?.length && followUpState.lastReceta) {
      return {
        intencion: 'presupuesto_pedido',
        receta: followUpState.lastReceta,
        adicionales: matchedAddOns,
        cantidad: pedazos ?? followUpState.lastCantidad,
        unidad: pedazos ? 'porciones' : (tamano || followUpState.lastTamano || followUpState.lastUnidad),
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }
    if (followUpState.lastReceta && (tamano || pedazos) && !/\b(gaste|compre|vendi|deben|precio\s+de\s+la\s+leche)\b/.test(norm)) {
      return {
        intencion: 'presupuesto_pedido',
        receta: followUpState.lastReceta,
        adicionales: followUpState.lastAdicionales,
        cantidad: pedazos,
        unidad: pedazos ? 'porciones' : tamano,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }
    if (
      followUpState.lastIntent === 'consulta_insumo' &&
      followUpState.lastProducto &&
      !/\b(receta|torta|tartas?|quesillo|vendi|ventas?|gaste|gastos?|presupuesto|cotiz|deben|deudor|tasa|bcv|euro|dolar|rentab|compar|anota|guarda|hola|ayuda|precio|costo|donde)\b/.test(
        norm
      )
    ) {
      const cleanedChoice = cleanMsg.replace(/^(?:la|el|los|las|de)\s+/i, '').trim();
      const baseProd = followUpState.lastProducto.trim();
      const combined = normalizeText(cleanedChoice).includes(normalizeText(baseProd))
        ? cleanedChoice
        : `${baseProd} ${cleanedChoice}`.trim();
      return {
        intencion: 'consulta_insumo',
        producto: combined,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }
  }

  // 5. Presupuesto / cotización explícita o lista multi-línea de ingredientes con medidas
  if (
    /\b(presupuesto|presupuestar|presupuestame|cotizacion|cotizar|cotizame)\b/.test(norm) ||
    looksLikeRecipeIngredientList(cleanMsg)
  ) {
    // Si pide explícitamente guardar una cotización ("guarda esa cotización"), delegar a Function Calling (save_quote)
    if (/\b(guarda|guardar|guardame|salva|confirma)\b/.test(norm)) {
      return null;
    }
    const ingredientes = extractInlineIngredientsSimple(cleanMsg, addOns);
    const hasCustomIngredients = Boolean(ingredientes && ingredientes.length >= 2);
    const headerQuery = hasCustomIngredients ? extractCustomOrderProductHeader(cleanMsg) : cleanMsg;

    const productRes = resolveProductFirst({
      query: headerQuery,
      recipes,
      catalog,
      activeAddOns: addOns,
    });

    if (productRes.kind === 'catalog_only' && (!ingredientes || ingredientes.length === 0)) {
      return {
        intencion: 'presupuesto_pedido',
        receta: productRes.catalogItem.nombre,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }

    const matchedRecipe = productRes.kind === 'recipe' ? productRes.recipe : null;
    const customTitle = !matchedRecipe && hasCustomIngredients
      ? extractCustomHeaderDisplayName(headerQuery)
      : undefined;
    const adicionales = hasCustomIngredients
      ? extractActiveAddOnsMentioned(headerQuery, addOns)
      : extractActiveAddOnsMentioned(cleanMsg, addOns);
    const pedazos = extractPedazosFromText(headerQuery);
    const tamano = extractSizeHintFromText(headerQuery);
    if (matchedRecipe || (ingredientes && ingredientes.length > 0)) {
      return {
        intencion: 'presupuesto_pedido',
        receta: matchedRecipe?.nombre || customTitle,
        ingredientes,
        adicionales,
        cantidad: pedazos,
        unidad: pedazos ? 'porciones' : tamano,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }
    return null;
  }

  // 6. Evaluación rápida en supermercado ("Estoy en el super, el azúcar está a $3.50, ¿la compro?")
  if (/\b(estoy en el super|la compro|lo compro|conviene comprar|vale la pena comprar)\b/.test(norm)) {
    const offer = extractOfferPriceFromText(cleanMsg);
    const prodHint = extractDeterministicIngredientHint(
      cleanMsg.replace(/\b(estoy en el super|la compro|lo compro|vale la pena comprar)\b/gi, '')
    );
    if (offer.precioOferta && prodHint && !hasPhoto) {
      return {
        intencion: 'conviene_esta_compra',
        producto: prodHint,
        precioOferta: offer.precioOferta,
        monedaOferta: offer.monedaOferta,
        cantidad: offer.cantidad,
        unidad: offer.unidad,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }
    return null;
  }

  // 7. Comparación explícita inline o por proveedor ("¿Qué precios tengo anotados en Saturno?")
  const supplierHint = extractSupplierQueryHint(cleanMsg);
  if (supplierHint && /\bprecios?\s+(?:tengo|anotados?|guardados?|en)\b/.test(norm)) {
    return {
      intencion: 'comparar_precios',
      proveedorOferta: supplierHint,
      confianza: 'alta',
      resolutionSource: 'deterministic',
    };
  }
  const hasExplicitInlineVsOrPrices =
    /\b(vs|versus|contra)\b/.test(norm) &&
    (/\$\s*\d+|\d+(?:[.,]\d+)?\s*(?:\$|usd|dolares?|dolar|bs|bolivares)\b/.test(norm));
  if (hasExplicitInlineVsOrPrices) {
    return {
      intencion: 'comparar_precios',
      producto: extractDeterministicIngredientHint(cleanMsg),
      confianza: 'alta',
      resolutionSource: 'deterministic',
    };
  }

  const hasRecipeWord = /\b(receta|torta|tartas?|quesillo|ponque|marquesa|brownie|galleta|cupcake|pay|pie|cheesecake|alfajor|bizcocho|preparacion)\b/.test(
    norm
  );
  const hasExplicitSolePrep =
    /\b(solo|sola|solamente|unicamente|puro|pura|preparacion)\b/.test(norm) &&
    Boolean(
      recipes.some(
        (r) =>
          isPreparationRecipe(r) &&
          findBestRecipeMatchDeterministic(cleanMsg, [r], addOns)?.id === r.id
      )
    );

  // 8. Consulta de insumo clara (donde compro / cuál fue el costo / qué precio tengo / historial de <insumo>)
  const isClearIngredientQuery =
    /\b(donde\s+(?:y\s+cuando\s+)?(?:compro|compre|comprar|conviene|consigo|esta\s+mas\s+barat)|quien.*barato|mejor precio|que\s+precios?\s+(?:tengo|tenemos|hay|manejamos)|historial(?:\s+completo)?\s+(?:de\s+)?(?:compras?|precios?)|cuando\s+(?:y\s+donde\s+)?(?:l[ao]s?\s+)?compre|que\s+dia\s+(?:l[ao]s?\s+)?compre|meses?\s+anteriores?)\b/.test(
      norm
    ) ||
    (!hasRecipeWord &&
      !hasExplicitSolePrep &&
      /\b(?:cual\s+(?:es|fue)\s+el\s+(?:precio|costo)|que\s+precio\s+tiene|(?:el\s+)?(?:precio|costo)\s+de(?:l|los|las)?|como\s+(?:estuvo|esta|salio)\s+(?:el\s+)?precio|cuanto\s+(?:me\s+)?(?:salio|costo|cuesta|sale|vale))\b/.test(
        norm
      ));

  if (isClearIngredientQuery && !hasRecipeWord && !hasExplicitSolePrep) {
    const prodHint = extractDeterministicIngredientHint(cleanMsg);
    if (prodHint) {
      return {
        intencion: 'consulta_insumo',
        producto: prodHint,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }
    return null;
  }

  // 9. Orden obligatorio: PRODUCTO PRIMERO (Recetario + Catálogo) y después tamaño/modificador
  if (
    /\b(cuanto\s+(?:me\s+)?cuesta(?:\s+hacer)?|costo\s+de|cuanto\s+sale\s+hacer|margen\s+de|en\s+cuanto.*vendo|a\s+cuanto.*vendo)\b/.test(
      norm
    ) ||
    hasRecipeWord ||
    hasExplicitSolePrep
  ) {
    const productRes = resolveProductFirst({
      query: cleanMsg,
      recipes,
      catalog,
      activeAddOns: addOns,
    });

    // (c) Si es ítem de Catálogo SIN receta en el Recetario -> responde precio Catálogo + sin receta y FIN (sin preguntas de tamaño)
    if (productRes.kind === 'catalog_only') {
      const asksSellingBudget =
        /\b(vendo|vender|cobro|cobrar|presupuesto|cotiz\w*)\b/.test(norm);
      return {
        intencion: asksSellingBudget ? 'presupuesto_pedido' : 'costo_receta',
        receta: productRes.catalogItem.nombre,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }

    if (productRes.kind === 'recipe') {
      const matchedRecipe = productRes.recipe;
      const pedazos = extractPedazosFromText(cleanMsg);
      const tamano = extractSizeHintFromText(cleanMsg);
      const rawAdicionales = extractActiveAddOnsMentioned(cleanMsg, addOns);
      const normMatchedName = normalizeText(matchedRecipe.nombre);
      const adicionales = isPreparationRecipe(matchedRecipe)
        ? rawAdicionales?.filter((a) => !normMatchedName.includes(normalizeText(a)))
        : rawAdicionales;
      const filteredAdicionales = adicionales && adicionales.length > 0 ? adicionales : undefined;
      const asksSellingBudget =
        /\b(vendo|vender|cobro|cobrar|precio)\b/.test(norm) ||
        Boolean(tamano && /\b(kg|kilo|medio|cuarto|gigante|mega|mediana|familiar|libra|pisos?)\b/i.test(tamano));
      if (filteredAdicionales?.length || (asksSellingBudget && !pedazos)) {
        return {
          intencion: 'presupuesto_pedido',
          receta: matchedRecipe.nombre,
          adicionales: filteredAdicionales,
          cantidad: pedazos,
          unidad: pedazos ? 'porciones' : tamano,
          confianza: 'alta',
          resolutionSource: 'deterministic',
        };
      }
      return {
        intencion: 'costo_receta',
        receta: matchedRecipe.nombre,
        cantidad: pedazos,
        unidad: pedazos ? 'porciones' : tamano,
        confianza: 'alta',
        resolutionSource: 'deterministic',
      };
    }

    // Si no coincide con receta ni catálogo -> delegar a Function Calling
    return null;
  }

  // 10. Análisis de negocio explícito
  if (
    /\b(deja\s+mas\s+ganancia|dejan\s+mas\s+ganancia|mas\s+rentable|menos\s+rentable|tendencia|(?:a?\s*donde|adonde)\s+se\s+va\s+(?:la\s+plata|el\s+dinero)|analisis\s+del?\s+negocio|margenes.*mes)\b/.test(
      norm
    )
  ) {
    return { intencion: 'analisis_negocio', confianza: 'alta', resolutionSource: 'deterministic' };
  }

  // 11. Estadísticas / datos administrativos puntuales explícitos
  if (
    /\b(cuanto\s+vendi|ventas?\s+de\s+hoy|ventas?\s+de\s+la\s+semana|quienes\s+me\s+deben|me\s+deben|deudores?|fiados?|gaste\s+este\s+mes|gastos?\s+del\s+mes|top\s+productos|mas\s+vendid[oa]s?|tasa\s+bcv|dolar\s+bcv|euro\s+bcv)\b/.test(
      norm
    )
  ) {
    return { intencion: 'consultar_dato', confianza: 'alta', resolutionSource: 'deterministic' };
  }

  // Todo lo demás (frases naturales, ambiguas o complejas) pasa a Gemini Function Calling
  return null;
}

function collectCloseIngredientCandidates(
  searchText: string,
  expenses: ExpenseItem[],
  observedPrices: SupplierObservedPrice[]
): PendingClarificationOption[] {
  const seenFamilies = new Set<string>();
  const candidates: Array<{ score: number; option: PendingClarificationOption }> = [];

  for (const exp of expenses) {
    if (!exp?.nombre) continue;
    const fk = extractProductFamilyKey(exp.nombre) || normalizeText(exp.nombre);
    if (!fk || seenFamilies.has(fk)) continue;
    const sc = scoreFuzzyProductSimilarity(searchText, exp.nombre).score;
    if (sc >= 0.35) {
      seenFamilies.add(fk);
      candidates.push({
        score: sc,
        option: {
          id: exp.id,
          nombre: extractProductFamilyDisplay(exp.nombre),
          tipo: 'insumo',
          key: fk,
        },
      });
    }
  }

  for (const obs of observedPrices) {
    if (!obs?.nombre) continue;
    const fk = extractProductFamilyKey(obs.nombre) || normalizeText(obs.nombre);
    if (!fk || seenFamilies.has(fk)) continue;
    const sc = scoreFuzzyProductSimilarity(searchText, obs.nombre).score;
    if (sc >= 0.35) {
      seenFamilies.add(fk);
      candidates.push({
        score: sc,
        option: {
          id: obs.id,
          nombre: extractProductFamilyDisplay(obs.nombre),
          tipo: 'insumo',
          key: fk,
        },
      });
    }
  }

  return candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((c) => c.option);
}

export function collectCloseRecipeCandidates(searchText: string, recipes: Recipe[]): PendingClarificationOption[] {
  const queryDistinctive = extractDistinctiveProductTokens(searchText || '');

  const scored = recipes
    .filter((r) => Boolean(r?.nombre))
    .filter((r) =>
      queryDistinctive.length === 0 ? true : hasSharedProductToken(searchText || '', r.nombre)
    )
    .map((r) => ({
      recipe: r,
      isPrep: isPreparationRecipe(r),
      score: scoreFuzzyProductSimilarity(searchText || '', r.nombre).score,
    }))
    .sort((a, b) => {
      if (a.isPrep !== b.isPrep) return a.isPrep ? 1 : -1;
      return b.score - a.score;
    });

  // Cuando la búsqueda pide un producto específico (ej. "pistacho") y ninguna receta comparte tokens,
  // devolver [] (PROHIBIDO sugerir/reasignar recetas ajenas como Tres Leches).
  if (queryDistinctive.length > 0) {
    return scored.slice(0, 5).map((p) => ({
      id: p.recipe.id,
      nombre: p.recipe.nombre,
      tipo: 'receta',
    }));
  }

  const matching = scored.filter((s) => s.score >= 0.35);
  const pool = matching.length > 0 ? matching.slice(0, 5) : scored.filter((r) => !r.isPrep).slice(0, 5);
  return pool.map((p) => ({
    id: p.recipe.id,
    nombre: p.recipe.nombre,
    tipo: 'receta',
  }));
}

/**
 * Ejecuta EN CÓDIGO una de las 6 tools declaradas usando exclusivamente datos reales de Firebase.
 * Si los argumentos son dudosos / no encontrados devuelve status: "sin_registro" o "ambiguo".
 */
export async function executeAdvisorToolCall(
  toolName: string,
  rawArgs: Record<string, unknown> | undefined,
  ctx: AdvisorToolExecutionContext
): Promise<AdvisorToolExecutionOutcome> {
  const args = rawArgs || {};
  const expenses = ctx.expenses || [];
  const observedPrices = ctx.observedPrices || [];
  const sales = ctx.sales || [];
  const usdRate = ctx.usdRate && ctx.usdRate > 0 ? ctx.usdRate : 928.55;
  const eurRate = ctx.eurRate && ctx.eurRate > 0 ? ctx.eurRate : 1016.3;
  const todayDate = ctx.todayDate;

  if (toolName === 'get_recipe_cost') {
    const receta = asTrimmedString(args.receta) || '';
    const msgSizeHint = extractSizeHintFromText(ctx.message);
    let tamano = asTrimmedString(args.tamano) || msgSizeHint;
    let pedazos = asPositiveNumber(args.pedazos);
    const adicionales = asStringArray(args.adicionales);

    const recalculated = recalculateAllRecipes(ctx.recipes, expenses, eurRate);
    const productRes = resolveProductFirst({
      query: ctx.message || receta,
      recetaHint: receta,
      recipes: recalculated,
      catalog: ctx.catalog || [],
      activeAddOns: ctx.addOns,
    });

    if (productRes.kind === 'catalog_only') {
      const matchedCat = productRes.catalogItem;
      const catRecipeCost = computeRecipeCostBreakdown({
        question: ctx.message || matchedCat.nombre,
        intent: {
          intencion: 'costo_receta',
          receta: matchedCat.nombre,
          confianza: 'alta',
          resolutionSource: 'function_calling',
          toolCallName: 'get_recipe_cost',
        },
        recipes: ctx.recipes,
        expenses,
        usdRate,
        eurRate,
        catalog: ctx.catalog,
      });

      return {
        status: 'ok',
        intent: {
          intencion: 'costo_receta',
          receta: matchedCat.nombre,
          confianza: 'alta',
          resolutionSource: 'function_calling',
          toolCallName: 'get_recipe_cost',
          precomputed: {
            toolName: 'get_recipe_cost',
            toolStatus: 'ok',
            recipeCost: catRecipeCost,
          },
        },
        modelPayload: {
          status: 'solo_en_catalogo',
          producto: matchedCat.nombre,
          precioVentaUSD: matchedCat.precioSugeridoUSD,
          mensaje: `${matchedCat.nombre} tiene un precio de venta de $${matchedCat.precioSugeridoUSD} en tu Catálogo, pero no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?`,
        },
      };
    }

    const matched = productRes.kind === 'recipe' ? productRes.recipe : null;

    if (
      matched &&
      !tamano &&
      !pedazos &&
      ctx.followUpState?.lastReceta &&
      normalizeText(matched.nombre) === normalizeText(ctx.followUpState.lastReceta)
    ) {
      tamano = ctx.followUpState.lastTamano || ctx.followUpState.lastUnidad;
      pedazos = ctx.followUpState.lastCantidad;
    }

    if (!matched) {
      const matchedCat = findBestCatalogMatch(ctx.message || receta, ctx.catalog || []);
      if (matchedCat) {
        const catRecipeCost = computeRecipeCostBreakdown({
          question: ctx.message || matchedCat.nombre,
          intent: {
            intencion: 'costo_receta',
            receta: matchedCat.nombre,
            confianza: 'alta',
            resolutionSource: 'function_calling',
            toolCallName: 'get_recipe_cost',
          },
          recipes: ctx.recipes,
          expenses,
          usdRate,
          eurRate,
          catalog: ctx.catalog,
        });

        return {
          status: 'ok',
          intent: {
            intencion: 'costo_receta',
            receta: matchedCat.nombre,
            confianza: 'alta',
            resolutionSource: 'function_calling',
            toolCallName: 'get_recipe_cost',
            precomputed: {
              toolName: 'get_recipe_cost',
              toolStatus: 'ok',
              recipeCost: catRecipeCost,
            },
          },
          modelPayload: {
            status: 'solo_en_catalogo',
            producto: matchedCat.nombre,
            precioVentaUSD: matchedCat.precioSugeridoUSD,
            mensaje: `${matchedCat.nombre} tiene un precio de venta de $${matchedCat.precioSugeridoUSD} en tu Catálogo, pero no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?`,
          },
        };
      }

      const options = collectCloseRecipeCandidates(ctx.message || receta, ctx.recipes);
      const fallbackText =
        options.length > 0
          ? `No encontré la receta "${receta || ctx.message}". ¿A cuál te refieres?`
          : `No encontré una receta ni producto para "${receta || ctx.message}" en tu Recetario ni en el Catálogo.`;
      return {
        status: 'sin_registro',
        clarificationOptions: options,
        fallbackClarificationText: fallbackText,
        intent: {
          intencion: 'costo_receta',
          receta: receta || undefined,
          cantidad: pedazos,
          unidad: pedazos ? 'porciones' : tamano,
          adicionales,
          confianza: 'baja',
          preguntaAclaracion: fallbackText,
          resolutionSource: 'function_calling',
          toolCallName: 'get_recipe_cost',
          precomputed: {
            toolName: 'get_recipe_cost',
            toolStatus: 'sin_registro',
            clarificationOptions: options,
          },
        },
        modelPayload: {
          status: 'sin_registro',
          entidad: 'receta',
          buscado: receta || ctx.message,
          opcionesDisponibles: options.map((o) => o.nombre),
          instruccion:
            options.length > 0
              ? 'Indica brevemente al dueño que esa receta no aparece y pregúntale cuál quiere consultar, SIN incluir ni repetir listas numeradas en el texto (los botones aparecerán debajo).'
              : 'Indica brevemente al dueño que esa receta no está registrada en su Recetario ni en su Catálogo.',
        },
      };
    }

    const useBudgetCalculator = Boolean((adicionales && adicionales.length > 0) || tamano);
    const syntheticIntent: AdvisorIntentResult = {
      intencion: useBudgetCalculator ? 'presupuesto_pedido' : 'costo_receta',
      receta: matched.nombre,
      adicionales,
      cantidad: pedazos,
      unidad: pedazos ? 'porciones' : tamano,
      confianza: 'alta',
      resolutionSource: 'function_calling',
      toolCallName: 'get_recipe_cost',
    };

    if (useBudgetCalculator) {
      const budget = computeOrderBudgetFromFirebase({
        question: ctx.message,
        intent: syntheticIntent,
        recipes: ctx.recipes,
        expenses,
        observedPrices,
        catalog: ctx.catalog,
        addOns: ctx.addOns,
        usdRate,
        eurRate,
      });

      if (budget.necesitaAclaracionTamano) {
        const sizeOptions = buildCanonicalSizeClarificationOptions();
        const fallbackText = `🤔 No reconocí el tamaño "${budget.tamanoNoReconocido || tamano}". ¿Qué tamaño quieres para ${matched.nombre}?`;
        return {
          status: 'ambiguo',
          clarificationOptions: sizeOptions,
          fallbackClarificationText: fallbackText,
          intent: {
            ...syntheticIntent,
            intencion: 'presupuesto_pedido',
            confianza: 'baja',
            preguntaAclaracion: fallbackText,
            precomputed: {
              toolName: 'get_recipe_cost',
              toolStatus: 'ambiguo',
              orderBudget: budget,
              clarificationOptions: sizeOptions,
            },
          },
          modelPayload: {
            status: 'ambiguo',
            entidad: 'tamano',
            receta: matched.nombre,
            buscado: budget.tamanoNoReconocido || tamano,
            opcionesDisponibles: sizeOptions.map((o) => o.nombre),
            instruccion:
              'Haz UNA sola pregunta corta preguntando qué tamaño quiere para esa torta, SIN listar ni numerar las opciones en el texto (aparecerán como botones).',
          },
        };
      }

      return {
        status: 'ok',
        intent: {
          ...syntheticIntent,
          precomputed: {
            toolName: 'get_recipe_cost',
            toolStatus: 'ok',
            orderBudget: budget,
          },
        },
        modelPayload: {
          status: 'ok',
          receta: matched.nombre,
          costoTotalUSD: budget.resumenTotales.costoTotalCalculadoUSD,
          costoTotalBs: budget.resumenTotales.costoTotalCalculadoBs,
        },
      };
    }

    const recipeCost = computeRecipeCostBreakdown({
      question: ctx.message,
      intent: syntheticIntent,
      recipes: ctx.recipes,
      expenses,
      usdRate,
      eurRate,
      catalog: ctx.catalog,
    });

    return {
      status: 'ok',
      intent: {
        ...syntheticIntent,
        precomputed: {
          toolName: 'get_recipe_cost',
          toolStatus: 'ok',
          recipeCost,
        },
      },
      modelPayload: {
        status: 'ok',
        receta: recipeCost.recetaNombre,
        costoTotalUSD: recipeCost.costos?.costoTotalUSD,
        costoTotalBs: recipeCost.costos?.costoTotalBs,
        rinde: recipeCost.rinde,
      },
    };
  }

  if (toolName === 'compare_prices') {
    const insumo = asTrimmedString(args.insumo) || '';
    const ingIntent: AdvisorIntentResult = {
      intencion: 'consulta_insumo',
      producto: insumo || undefined,
      confianza: 'alta',
      resolutionSource: 'function_calling',
      toolCallName: 'compare_prices',
    };

    const ingRes = analyzeIngredientQuery({
      question: ctx.message || insumo,
      intent: ingIntent,
      expenses,
      observedPrices,
      usdRate,
      todayDate,
    });

    if (ingRes.necesitaAclaracion && ingRes.opcionesAclaracionDetalle?.length) {
      const options = ingRes.opcionesAclaracionDetalle;
      const fallbackText = ingRes.preguntaAclaracion || '¿Cuál de estos insumos quieres revisar?';
      return {
        status: 'ambiguo',
        clarificationOptions: options,
        fallbackClarificationText: fallbackText,
        intent: {
          ...ingIntent,
          confianza: 'baja',
          preguntaAclaracion: fallbackText,
          precomputed: {
            toolName: 'compare_prices',
            toolStatus: 'ambiguo',
            ingredientQuery: ingRes,
            clarificationOptions: options,
          },
        },
        modelPayload: {
          status: 'ambiguo',
          entidad: 'insumo',
          buscado: insumo,
          opcionesDisponibles: options.map((o) => o.nombre),
          instruccion:
            'Haz UNA sola pregunta corta al dueño sobre cuál insumo quiere consultar, SIN numerar opciones en el texto (los botones aparecerán debajo).',
        },
      };
    }

    if (!ingRes.encontrado) {
      // Check if it was actually a supplier name query ("¿Qué precios tengo en Saturno?")
      const supplierComp = analyzeSupplierPriceComparison({
        question: ctx.message,
        intent: { ...ingIntent, proveedorOferta: insumo || undefined, producto: undefined },
        expenses,
        observedPrices,
        usdRate,
      });
      if (supplierComp.encontrado && supplierComp.porProveedor) {
        return {
          status: 'ok',
          intent: {
            intencion: 'comparar_precios',
            proveedorOferta: supplierComp.porProveedor.proveedor,
            confianza: 'alta',
            resolutionSource: 'function_calling',
            toolCallName: 'compare_prices',
            precomputed: {
              toolName: 'compare_prices',
              toolStatus: 'ok',
              supplierComparison: supplierComp,
            },
          },
          modelPayload: {
            status: 'ok',
            proveedor: supplierComp.porProveedor.proveedor,
            totalEntradas: supplierComp.porProveedor.entradas.length,
          },
        };
      }

      const closeOptions = collectCloseIngredientCandidates(insumo || ctx.message, expenses, observedPrices);
      const fallbackText =
        closeOptions.length > 0
          ? `No encontré "${insumo || ctx.message}" exacto. ¿Te refieres a alguno de estos insumos?`
          : `No tengo compras registradas de ${insumo || ctx.message}. Regístralo (foto de factura o mensaje de gasto) y te lo comparo desde la primera compra.`;

      return {
        status: 'sin_registro',
        clarificationOptions: closeOptions,
        fallbackClarificationText: fallbackText,
        intent: {
          ...ingIntent,
          confianza: closeOptions.length > 0 ? 'baja' : 'alta',
          preguntaAclaracion: closeOptions.length > 0 ? fallbackText : undefined,
          precomputed: {
            toolName: 'compare_prices',
            toolStatus: 'sin_registro',
            ingredientQuery: ingRes,
            clarificationOptions: closeOptions,
          },
        },
        modelPayload: {
          status: 'sin_registro',
          entidad: 'insumo',
          buscado: insumo || ctx.message,
          opcionesDisponibles: closeOptions.map((o) => o.nombre),
          instruccion:
            closeOptions.length > 0
              ? 'Haz UNA sola pregunta corta al dueño sobre cuál insumo quiere consultar, SIN numerar opciones en el texto (aparecerán como botones).'
              : 'Dile al dueño que aún no hay compras registradas de ese insumo y puede registrarlo con foto de factura o mensaje de gasto.',
        },
      };
    }

    return {
      status: 'ok',
      intent: {
        ...ingIntent,
        producto: ingRes.productoResuelto || insumo || undefined,
        precomputed: {
          toolName: 'compare_prices',
          toolStatus: 'ok',
          ingredientQuery: ingRes,
        },
      },
      modelPayload: {
        status: 'ok',
        insumo: ingRes.productoResuelto || insumo,
        modo: ingRes.modo,
        ultimaCompraUSD: ingRes.ultimaCompra?.precioUnitUSD,
        mejorPrecioUSD: ingRes.mejorHistorico?.precioUnitUSD,
      },
    };
  }

  if (toolName === 'check_purchase') {
    const producto = asTrimmedString(args.producto) || '';
    const precio = asPositiveNumber(args.precio);
    const cantidad = asPositiveNumber(args.cantidad);
    const unidad = asTrimmedString(args.unidad);
    const textOffer = extractOfferPriceFromText(ctx.message);
    const monedaOferta =
      textOffer.monedaOferta || (precio && precio >= 100 ? 'Bs' : 'USD');

    const buyIntent: AdvisorIntentResult = {
      intencion: 'conviene_esta_compra',
      producto: producto || undefined,
      precioOferta: precio || textOffer.precioOferta,
      monedaOferta,
      cantidad: cantidad || textOffer.cantidad,
      unidad: unidad || textOffer.unidad,
      confianza: 'alta',
      resolutionSource: 'function_calling',
      toolCallName: 'check_purchase',
    };

    const evalRes = await evaluateSupermarketOffer({
      question: ctx.message,
      intent: buyIntent,
      expenses,
      observedPrices,
      recipes: ctx.recipes,
      usdRate,
      eurRate,
    });

    if (!evalRes.ok || evalRes.veredicto === 'SIN_REFERENCIA') {
      const closeOptions = collectCloseIngredientCandidates(producto || ctx.message, expenses, observedPrices);
      const fallbackText =
        closeOptions.length > 0
          ? `No ubiqué "${producto || ctx.message}" exacto para comparar esa oferta. Elige el insumo de tu historial:`
          : `No tengo compras previas de ${producto || ctx.message} para comparar esa oferta.`;

      return {
        status: 'sin_registro',
        clarificationOptions: closeOptions,
        fallbackClarificationText: fallbackText,
        intent: {
          ...buyIntent,
          confianza: closeOptions.length > 0 ? 'baja' : 'alta',
          preguntaAclaracion: closeOptions.length > 0 ? fallbackText : undefined,
          precomputed: {
            toolName: 'check_purchase',
            toolStatus: 'sin_registro',
            purchaseEval: evalRes,
            clarificationOptions: closeOptions,
          },
        },
        modelPayload: {
          status: 'sin_registro',
          entidad: 'insumo',
          buscado: producto || ctx.message,
          precioOfertado: buyIntent.precioOferta,
          opcionesDisponibles: closeOptions.map((o) => o.nombre),
          instruccion:
            closeOptions.length > 0
              ? 'Haz UNA sola pregunta corta al dueño sobre contra cuál insumo comparar, SIN numerar opciones en el texto (aparecerán como botones).'
              : 'Indica que no hay compras previas registradas de ese producto para compararlo.',
        },
      };
    }

    return {
      status: 'ok',
      intent: {
        ...buyIntent,
        precomputed: {
          toolName: 'check_purchase',
          toolStatus: 'ok',
          purchaseEval: evalRes,
        },
      },
      modelPayload: {
        status: 'ok',
        producto: evalRes.producto,
        veredicto: evalRes.veredicto,
        ofertaUnitUSD: evalRes.ofertaUnitUSD,
        mejorHistoricoUSD: evalRes.mejorHistorico?.precioUnitUSD,
      },
    };
  }

  if (toolName === 'get_business_stats') {
    const rawMetric = asTrimmedString(args.metrica) || 'ventas_hoy';
    const categoria = asTrimmedString(args.categoria);

    let debts = ctx.debts || [];
    let debtsSynced = Boolean(ctx.debtsSynced);
    if (rawMetric === 'deudores' && ctx.loadDebts && !ctx.debts) {
      const loaded = await ctx.loadDebts();
      debts = loaded.debts;
      debtsSynced = loaded.synced;
    }

    const metricPhraseMap: Record<string, string> = {
      ventas_hoy: 'cuánto vendí hoy',
      ventas_semana: 'ventas de esta semana',
      deudores: 'quiénes me deben deudores',
      gasto_mes: `gastos del mes ${categoria || ''}`.trim(),
    };
    const effectiveQuestion = ctx.message || metricPhraseMap[rawMetric] || 'ventas hoy';

    const stats = computeBusinessDataQuery({
      question: `${effectiveQuestion} ${metricPhraseMap[rawMetric] || ''}`.trim(),
      sales,
      expenses,
      debts,
      debtsSynced,
      usdRate,
      eurRate,
      todayDate,
    });

    return {
      status: 'ok',
      intent: {
        intencion: 'consultar_dato',
        notas: categoria ? `${rawMetric}:${categoria}` : rawMetric,
        confianza: 'alta',
        resolutionSource: 'function_calling',
        toolCallName: 'get_business_stats',
        precomputed: {
          toolName: 'get_business_stats',
          toolStatus: 'ok',
          businessStats: stats,
        },
      },
      modelPayload: {
        status: 'ok',
        metrica: rawMetric,
        ventasHoyUSD: stats.ventasHoy.totalUSD,
        ventasSemanaUSD: stats.ventasSemana.totalUSD,
        gastosMesUSD: stats.gastosMes.totalUSD,
        deudoresCount: stats.deudores.cantidadDeudores,
      },
    };
  }

  if (toolName === 'business_analysis') {
    const tipo = asTrimmedString(args.tipo) || 'rentabilidad_productos';
    const tipoPromptMap: Record<string, string> = {
      rentabilidad_productos: 'cuál torta deja más ganancia rentabilidad',
      tendencias_precios: 'tendencia de precios de insumos',
      distribucion_gastos: 'adónde se va la plata distribución de gastos',
    };
    const analysis = computeBusinessAnalysis({
      question: `${ctx.message || ''} ${tipoPromptMap[tipo] || ''}`.trim(),
      recipes: ctx.recipes,
      expenses,
      sales,
      usdRate,
      eurRate,
      todayDate,
    });

    return {
      status: 'ok',
      intent: {
        intencion: 'analisis_negocio',
        notas: tipo,
        confianza: 'alta',
        resolutionSource: 'function_calling',
        toolCallName: 'business_analysis',
        precomputed: {
          toolName: 'business_analysis',
          toolStatus: 'ok',
          businessAnalysis: analysis,
        },
      },
      modelPayload: {
        status: 'ok',
        tipo,
        topRentable: analysis.rankingRentabilidad[0]?.nombre,
      },
    };
  }

  if (toolName === 'save_quote') {
    const recetaArg = asTrimmedString(args.receta) || ctx.followUpState?.lastReceta;
    const titulo = asTrimmedString(args.titulo);
    const parsedFromMsg = fallbackParseIngredientsFromText(ctx.message, ctx.addOns);
    const hasMultiFromMsg = parsedFromMsg.filter((i) => i.cantidad !== undefined && i.cantidad > 0).length >= 2;
    const headerQuery = hasMultiFromMsg ? extractCustomOrderProductHeader(ctx.message) : ctx.message;
    const msgSizeHint = extractSizeHintFromText(headerQuery);
    let tamano = asTrimmedString(args.tamano) || msgSizeHint;
    let pedazos = asPositiveNumber(args.pedazos);
    const adicionales = asStringArray(args.adicionales);
    const cliente = asTrimmedString(args.cliente);
    const rawItems = asQuoteItems(args.items);
    const items =
      hasMultiFromMsg && (!rawItems || parsedFromMsg.length > rawItems.length)
        ? parsedFromMsg
        : rawItems;

    const matchedFollowUpRecipe =
      ctx.followUpState?.lastReceta &&
      (!recetaArg || normalizeText(recetaArg) === normalizeText(ctx.followUpState.lastReceta) ||
        normalizeText(ctx.followUpState.lastReceta).includes(normalizeText(recetaArg)));
    if (!tamano && !pedazos && matchedFollowUpRecipe) {
      tamano = ctx.followUpState?.lastTamano || ctx.followUpState?.lastUnidad;
      pedazos = ctx.followUpState?.lastCantidad;
    }

    const quoteIntent: AdvisorIntentResult = {
      intencion: 'presupuesto_pedido',
      receta: recetaArg || titulo,
      ingredientes: items,
      adicionales,
      cantidad: pedazos,
      unidad: pedazos ? 'porciones' : tamano,
      notas: cliente || titulo,
      confianza: 'alta',
      resolutionSource: 'function_calling',
      toolCallName: 'save_quote',
    };

    const budget = computeOrderBudgetFromFirebase({
      question: ctx.message,
      intent: quoteIntent,
      recipes: ctx.recipes,
      expenses,
      observedPrices,
      catalog: ctx.catalog,
      addOns: ctx.addOns,
      usdRate,
      eurRate,
    });

    if (budget.modo === 'receta_no_encontrada') {
      const options = collectCloseRecipeCandidates(ctx.message || recetaArg || titulo || '', ctx.recipes);
      const fallbackText =
        options.length > 0
          ? 'No ubiqué qué receta o ingredientes cotizar. ¿A cuál receta te refieres?'
          : 'Dime el nombre de la receta o los ingredientes exactos para armar la cotización.';
      return {
        status: 'sin_registro',
        clarificationOptions: options,
        fallbackClarificationText: fallbackText,
        intent: {
          ...quoteIntent,
          confianza: options.length > 0 ? 'baja' : 'alta',
          preguntaAclaracion: options.length > 0 ? fallbackText : undefined,
          precomputed: {
            toolName: 'save_quote',
            toolStatus: 'sin_registro',
            orderBudget: budget,
            clarificationOptions: options,
          },
        },
        modelPayload: {
          status: 'sin_registro',
          entidad: 'receta',
          buscado: recetaArg || titulo || ctx.message,
          opcionesDisponibles: options.map((o) => o.nombre),
          instruccion:
            options.length > 0
              ? 'Haz UNA sola pregunta corta al dueño sobre cuál receta quiere cotizar, SIN numerar opciones en el texto (aparecerán como botones).'
              : 'Indica que esa receta no existe en el Recetario y pídele los ingredientes con cantidades.',
        },
      };
    }

    if (budget.necesitaAclaracionTamano) {
      const sizeOptions = buildCanonicalSizeClarificationOptions();
      const fallbackText = `🤔 No reconocí el tamaño "${budget.tamanoNoReconocido || tamano}". ¿Qué tamaño quieres para ${budget.recetaBaseNombre || 'la torta'}?`;
      return {
        status: 'ambiguo',
        clarificationOptions: sizeOptions,
        fallbackClarificationText: fallbackText,
        intent: {
          ...quoteIntent,
          receta: budget.recetaBaseNombre || quoteIntent.receta,
          confianza: 'baja',
          preguntaAclaracion: fallbackText,
          precomputed: {
            toolName: 'save_quote',
            toolStatus: 'ambiguo',
            orderBudget: budget,
            clarificationOptions: sizeOptions,
          },
        },
        modelPayload: {
          status: 'ambiguo',
          entidad: 'tamano',
          receta: budget.recetaBaseNombre || quoteIntent.receta,
          buscado: budget.tamanoNoReconocido || tamano,
          opcionesDisponibles: sizeOptions.map((o) => o.nombre),
          instruccion:
            'Haz UNA sola pregunta corta preguntando qué tamaño quiere para esa torta, SIN listar ni numerar las opciones en el texto (aparecerán como botones).',
        },
      };
    }

    const autoSaveQuote = /\b(guarda|guardar|guardame|salva|confirma)\b/i.test(ctx.message);

    return {
      status: 'ok',
      intent: {
        ...quoteIntent,
        receta: budget.recetaBaseNombre || quoteIntent.receta,
        precomputed: {
          toolName: 'save_quote',
          toolStatus: 'ok',
          orderBudget: budget,
          autoSaveQuote,
        },
      },
      modelPayload: {
        status: 'ok',
        titulo: budget.titulo,
        costoTotalUSD: budget.resumenTotales.costoTotalCalculadoUSD,
        costoTotalBs: budget.resumenTotales.costoTotalCalculadoBs,
        guardadoDirecto: autoSaveQuote,
      },
    };
  }

  return {
    status: 'ok',
    intent: {
      intencion: 'otro',
      confianza: 'media',
      resolutionSource: 'function_calling',
    },
    modelPayload: { status: 'unsupported_tool' },
  };
}

/**
 * TAREA B9 — Motor de intenciones con Function Calling nativo (@google/genai).
 * 1) Primera línea determinista B1.3 (`detectAdvisorIntentDeterministic`) cuando resuelve claro.
 * 2) Function Calling nativo (máx 6 tools tipadas) sin parseo de JSON.
 * 3) Ejecuta la tool elegida en código contra Firebase; ante argumentos dudosos ("sin_registro" / "ambiguo")
 *    devuelve el resultado al modelo vía `functionResponse` para generar aclaración numerada (B8).
 * 4) Mantiene timeouts + retry único de B6 (5s primary gemini-4-hydrogen -> 3.5s retry gemini-3.5-flash-lite).
 */
export async function detectAdvisorIntentWithGemini(params: {
  message: string;
  hasPhoto?: boolean;
  recipes: Recipe[];
  addOns: AddOn[];
  catalog: ProductCatalogItem[];
  expenses?: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  sales?: Sale[];
  debts?: CustomerDebt[];
  debtsSynced?: boolean;
  usdRate?: number;
  eurRate?: number;
  todayDate?: string;
  recentHistory?: Array<{ role: 'user' | 'assistant'; text: string }>;
  followUpState?: {
    lastIntent?: string;
    lastReceta?: string;
    lastProducto?: string;
    lastAdicionales?: string[];
    lastTamano?: string;
    lastCantidad?: number;
    lastUnidad?: string;
  };
  loadDebts?: () => Promise<{ debts: CustomerDebt[]; synced: boolean }>;
  forceToolCalling?: boolean;
  _generateContentOverride?: GenerateContentFn;
}): Promise<AdvisorIntentResult> {
  const {
    message,
    hasPhoto = false,
    recipes,
    addOns,
    catalog,
    recentHistory = [],
    followUpState,
    forceToolCalling = false,
    _generateContentOverride,
  } = params;

  const cleanMsg = (message || '').trim();
  if (!cleanMsg && !hasPhoto) {
    return { intencion: 'otro', confianza: 'alta', resolutionSource: 'deterministic' };
  }

  // Primera línea determinista B1.3 (solo llama a Function Calling cuando el determinista no resuelve)
  if (!forceToolCalling) {
    const det = detectAdvisorIntentDeterministic({
      message: cleanMsg,
      hasPhoto,
      recipes,
      addOns,
      catalog,
      followUpState,
    });
    if (det) {
      return det;
    }
  }

  if (!process.env.GEMINI_API_KEY && !_generateContentOverride) {
    return { intencion: 'otro', confianza: 'media', resolutionSource: 'fallback' };
  }

  const recipeNames = recipes
    .map((r) => r.nombre)
    .filter(Boolean)
    .slice(0, 35)
    .join(', ');
  const activeAddOnNames = addOns
    .filter((a) => a.activo && a.nombre.trim().length > 0)
    .map((a) => a.nombre.trim())
    .slice(0, 25)
    .join(', ');
  const catalogNames = catalog
    .map((c) => c.nombre)
    .filter(Boolean)
    .slice(0, 30)
    .join(', ');

  const stateHints = followUpState
    ? [
        followUpState.lastIntent ? `última_intención=${followUpState.lastIntent}` : '',
        followUpState.lastReceta ? `última_receta=${followUpState.lastReceta}` : '',
        followUpState.lastTamano ? `último_tamaño=${followUpState.lastTamano}` : '',
        followUpState.lastProducto ? `último_insumo=${followUpState.lastProducto}` : '',
        followUpState.lastAdicionales?.length
          ? `últimos_adicionales=${followUpState.lastAdicionales.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' | ')
    : '';

  const historyContext =
    recentHistory.length > 0 || stateHints
      ? `\nContexto reciente del chat (úsalos si es un follow-up corto):\n${
          stateHints ? `[Estado previo: ${stateHints}]\n` : ''
        }${recentHistory
          .slice(-4)
          .map((t) => `${t.role === 'user' ? 'Dueño' : 'Asesor'}: ${t.text.slice(0, 220)}`)
          .join('\n')}\n`
      : '';

  const systemInstruction = `Eres el enrutador inteligente del ASESOR ADMINISTRATIVO INTERNO de "Canelia" (pastelería artesanal venezolana).
Quien escribe es el dueño consultando costos, precios de insumos, compras, ventas, deudores, rentabilidad o presupuestos.

REGLAS OBLIGATORIAS DE FUNCTION CALLING:
- NUNCA calcules, estimes ni inventes precios o costos por tu cuenta.
- Cuando la consulta pida un dato, costo, comparativa, evaluación de compra, estadística, análisis o cotización, INVOCA SIEMPRE la herramienta correspondiente (una de las 6 tools).
- Usa "get_recipe_cost" para costo/margen/pedazos/tamaño de una receta o torta existente.
- Usa "compare_prices" para precios, última compra o ranking de proveedores de un insumo/ingrediente (o precios anotados en un proveedor).
- Usa "check_purchase" cuando evalúa si comprar un producto a un precio dado en tienda.
- Usa "get_business_stats" para ventas de hoy/semana, deudores o gastos del mes.
- Usa "business_analysis" para qué deja más ganancia, tendencias de precios o distribución de gastos.
- Usa "save_quote" para presupuestos personalizados con ingredientes/ítems o guardar una cotización.
- Si una tool te responde "sin_registro" o "ambiguo", redacta UNA sola pregunta corta contextual al dueño en español venezolano directo (ej: "🤔 ¿Qué tamaño quieres para VAINILLA (Torta Grande)?"). NO incluyas ni repitas listas numeradas en el texto porque las opciones aparecerán como botones debajo del mensaje.
- Si es un saludo simple o tema totalmente ajeno al negocio, responde amable en 1 frase sin llamar tools.

REFERENCIA DE CATÁLOGO EN FIREBASE:
- Recetas: [${recipeNames || 'ninguna'}]
- Adicionales activos: [${activeAddOnNames || 'ninguno'}]
- Catálogo productos: [${catalogNames || 'ninguno'}]`;

  const promptText = `${historyContext}Mensaje del dueño${hasPhoto ? ' [adjunta foto]' : ''}:\n"${cleanMsg}"`;
  const runGenerate: GenerateContentFn =
    _generateContentOverride ||
    ((req) => getAI().models.generateContent(req));

  const toolsConfig = [{ functionDeclarations: ADVISOR_TOOL_DECLARATIONS }];

  let primaryResponse: GenerateContentResponse | undefined;
  let activeModel = 'gemini-4-hydrogen';

  // Intento 1: gemini-4-hydrogen con Function Calling nativo (5s timeout B6)
  try {
    primaryResponse = await withTimeout(
      runGenerate({
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        config: {
          systemInstruction,
          tools: toolsConfig,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      5000,
      'intent-primary'
    );
  } catch (err: any) {
    console.warn('[AdvisorIntents FC] Primary call failed, retrying flash-lite:', err?.message || err);
    // Reintento único B6 con gemini-3.5-flash-lite (3.5s timeout -> fallback 'otro')
    activeModel = 'gemini-3.5-flash-lite';
    try {
      primaryResponse = await withTimeout(
        runGenerate({
          model: 'gemini-3.5-flash-lite',
          contents: [{ role: 'user', parts: [{ text: promptText }] }],
          config: {
            systemInstruction,
            tools: toolsConfig,
          },
        }),
        3500,
        'intent-retry'
      );
    } catch (retryErr: any) {
      console.warn('[AdvisorIntents FC] Retry failed, falling back to otro:', retryErr?.message || retryErr);
      return { intencion: 'otro', confianza: 'media', resolutionSource: 'fallback' };
    }
  }

  const calls = primaryResponse?.functionCalls;
  if (!calls || calls.length === 0) {
    const modelText = (primaryResponse?.text || '').trim();
    if (modelText && /[?¿]/.test(modelText)) {
      return {
        intencion: 'otro',
        confianza: 'baja',
        preguntaAclaracion: modelText,
        resolutionSource: 'function_calling',
      };
    }
    return {
      intencion: 'otro',
      confianza: 'alta',
      notas: modelText || undefined,
      resolutionSource: 'function_calling',
    };
  }

  const chosenCall = calls[0];
  const toolName = chosenCall.name || '';
  const toolArgs = (chosenCall.args || {}) as Record<string, unknown>;

  const outcome = await executeAdvisorToolCall(toolName, toolArgs, {
    message: cleanMsg,
    recipes,
    addOns,
    catalog,
    expenses: params.expenses,
    observedPrices: params.observedPrices,
    sales: params.sales,
    debts: params.debts,
    debtsSynced: params.debtsSynced,
    usdRate: params.usdRate,
    eurRate: params.eurRate,
    todayDate: params.todayDate,
    followUpState,
    loadDebts: params.loadDebts,
  });

  // Si argumentos dudosos / sin_registro / ambiguo -> devolver al modelo el resultado vía functionResponse para aclaración B8
  if (outcome.status === 'sin_registro' || outcome.status === 'ambiguo') {
    const previousContent: Content | undefined = primaryResponse?.candidates?.[0]?.content;
    if (previousContent) {
      try {
        const turn2Res = await withTimeout(
          runGenerate({
            model: activeModel,
            contents: [
              { role: 'user', parts: [{ text: promptText }] },
              previousContent,
              {
                role: 'user',
                parts: [
                  {
                    functionResponse: {
                      id: chosenCall.id,
                      name: toolName,
                      response: outcome.modelPayload,
                    },
                  },
                ],
              },
            ],
            config: {
              systemInstruction,
              tools: toolsConfig,
              ...(activeModel === 'gemini-4-hydrogen'
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          }),
          3500,
          'intent-tool-clarify'
        );
        const rawClarText = (turn2Res?.text || '').trim();
        const hasInlineButtons = (outcome.clarificationOptions?.length || 0) > 0;
        const clarText = hasInlineButtons ? stripNumberedOptionLines(rawClarText) : rawClarText;
        if (clarText) {
          outcome.intent.preguntaAclaracion = clarText;
        }
      } catch (turn2Err: any) {
        console.warn('[AdvisorIntents FC] Tool clarification round-trip fallback:', turn2Err?.message || turn2Err);
      }
    }

    if (!outcome.intent.preguntaAclaracion && outcome.fallbackClarificationText) {
      outcome.intent.preguntaAclaracion = outcome.fallbackClarificationText;
    }
  }

  return outcome.intent;
}

export function buildAdvisorClarificationMessage(intent: AdvisorIntentResult): string {
  if (intent.preguntaAclaracion) {
    const clean = intent.preguntaAclaracion.trim();
    return clean.startsWith('🤔') ? clean : `🤔 ${clean}`;
  }
  return '🤔 ¿A cuál torta, receta o insumo te refieres exactamente? Dime el nombre para sacarte el dato exacto sin adivinar.';
}

export function buildAdvisorOtherMessage(): string {
  return 'No estoy seguro de qué necesitas. Puedo sacarte: presupuesto de un pedido, costo de una receta, comparar precios de un insumo, o tus números del negocio. ¿Cuál de esas es? (/ayuda para ejemplos)';
}

export function buildBudgetCommandGuideHtml(): string {
  return (
    `🧾 <b>Comando /presupuesto — Canelia</b>\n\n` +
    `Puedes calcular un presupuesto de <b>dos formas</b> (con tus precios reales de gastos y tasa BCV del día):\n\n` +
    `1️⃣ <b>Por torta del Recetario</b> (un renglón):\n` +
    `<code>/presupuesto Torta de vainilla 1 kilo con nevado</code>\n\n` +
    `2️⃣ <b>Por lista de ingredientes y secciones</b> (copia y pega directo, <i>incluso sin escribir /presupuesto</i>):\n` +
    `<code>/presupuesto Torta Beso de Ángel\n` +
    `La taza de leche es leche líquida Catatumbo\n` +
    `Bizcocho\n` +
    `3 huevos\n` +
    `240g de azúcar\n` +
    `240g de harina\n` +
    `2 tazas de leche\n` +
    `Quesillo\n` +
    `1 lata de leche condensada\n` +
    `250ml de leche\n` +
    `1 cda de vainilla\n` +
    `1/2 cdta de maicena</code>\n\n` +
    `📐 <b>Medidas aceptadas:</b> <code>g</code>, <code>kg</code>, <code>ml</code>, <code>l</code>, <code>tazas</code>, <code>cdas</code>, <code>cdtas</code>, <code>latas</code>, <code>huevos</code> y fracciones (<code>1/2</code>, <code>media</code>, <code>una</code>).\n` +
    `💡 Si no sabes el total, también puedes pegar solo los ingredientes con sus cantidades y te calculo costo, opciones con margen y botón para guardar cotización.`
  );
}

export function buildAnnotateCommandGuideHtml(): string {
  return (
    `📌 <b>Comando /anotar — Guardar precio sin registrar compra</b>\n\n` +
    `Sirve para guardar el precio de un producto en su proveedor como <b>referencia</b> (<i>NO se suma a gastos, compras ni recetas</i>).\n\n` +
    `📸 <b>Con foto del producto o hablador:</b>\n` +
    `Envía la foto y pon en la descripción (caption) <b>"en + proveedor"</b>:\n` +
    `• <code>/anotar en Saturno</code>\n` +
    `• <code>anotar en Rivas</code>\n` +
    `• <code>en Familia</code> <i>(también funciona justo después de usar /anotar)</i>\n` +
    `• <code>en Maraplus</code>\n\n` +
    `💬 <b>Por texto o nota de voz:</b>\n` +
    `• <code>/anotar en Saturno: harina 1kg 150 Bs</code>\n` +
    `• <code>/anotar mantequilla 500g en Maraplus a $2.50</code>\n` +
    `• <code>Anota en Rivas leche condensada 395g a 280 Bs</code>`
  );
}

export function buildAdvisorInternalHelpHtml(chatId: number | string, ownerName: string): string {
  const safeName = (ownerName || 'emprendedor')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return (
    `👋 Qué más, <b>${safeName}</b>. Aquí tienes tu panel administrativo rápido de <b>Canelia</b> en Telegram:\n\n` +
    `🎂 <b>1. Presupuesto de pedido o receta por ingredientes (/presupuesto):</b>\n` +
    `• <code>/presupuesto</code> → guía rápida y plantilla para copiar\n` +
    `• <code>/presupuesto Torta de piña 1 kilo con nevado</code>\n` +
    `• O pega directo tus secciones e ingredientes con medidas (<i>tazas, cdas, cdtas, latas, g, ml, huevos</i>)\n\n` +
    `📊 <b>2. Costos y nuevas recetas:</b>\n` +
    `• <i>"¿Cuánto me cuesta hacer la torta de vainilla?"</i>\n` +
    `• <i>"Nueva receta: torta de zanahoria con 300g harina, 250g azúcar y 4 huevos"</i>\n\n` +
    `🛒 <b>3. Compras, precios anotados y proveedores (/anotar, /comparar):</b>\n` +
    `• <code>/anotar</code> → guía para anotar productos sin que cuenten como compra\n` +
    `• Foto de producto/hablador con caption: <code>/anotar en Saturno</code>, <code>anotar en Rivas</code>, <code>en Familia</code> o <code>en Maraplus</code>\n` +
    `• Texto/voz: <code>/anotar en Saturno: lata de maíz 300g a 280 Bs</code> (NO suma a gastos)\n` +
    `• <code>/comparar harina</code> o <i>"¿Qué precios tengo en Saturno?"</i>\n` +
    `• Foto en el súper o texto: <i>"Estoy en el súper, el azúcar está a $3.50, ¿la compro?"</i>\n\n` +
    `📈 <b>4. Datos y análisis del negocio:</b>\n` +
    `• <i>"¿Cuánto vendí hoy? ¿Quiénes me deben?"</i>\n` +
    `• <i>"¿Cuál de mis tortas deja más ganancia?"</i>\n\n` +
    `🧾 <b>5. Registrar ventas y gastos:</b>\n` +
    `• Foto de factura/ticket o nota de voz: <i>"Gasté 5.915 Bs en 30 huevos en Saturno"</i>\n` +
    `• Pedido: <i>"Entró un pedido de torta de piña con nevado para María por 20$"</i> (con botones de confirmar/cancelar)\n\n` +
    `Chat ID: <code>${chatId}</code>`
  );
}
