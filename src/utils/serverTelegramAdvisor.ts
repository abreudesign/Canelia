import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  AddOn,
  CustomerDebt,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  Sale,
  SupplierObservedPrice,
} from '../types.js';
import { calculateAddOnDerivedCost } from './addOns.js';
import {
  agruparObservadosPorProveedor,
  combinarPreciosRealesYObservados,
  compararPorProducto,
  normalizarProducto,
  resumenPorProveedor,
  tendenciaPrecio,
} from './purchaseAnalytics.js';
import {
  analyzeExpenseUnitCost,
  computeCakePortionProjections,
  computePriceScenarioProjections,
  getNormalizedIngredientUnitRef,
  isPreparationRecipe,
  normalizeText,
  recalculateAllRecipes,
} from './recipeCostEngine.js';
import { escapeTelegramHtml, getCaracasTodayDate } from './serverTelegramExpenses.js';
import {
  computeBusinessAnalysis,
  computeBusinessDataQuery,
} from './serverTelegramInsightsAdvisor.js';
import type { AdvisorIntentResult, AdvisorIntentType } from './serverTelegramAdvisorIntents.js';
import {
  FUZZY_SIMILARITY_THRESHOLD,
  normalizeFuzzyText,
  scoreFuzzyProductSimilarity,
  scoreOptionAgainstClarificationReply,
} from './fuzzyProductMatcher.js';

interface AdvisorTurn {
  role: 'user' | 'assistant';
  text: string;
  ts: number;
}

export interface AdvisorFollowUpState {
  lastIntent?: string;
  lastReceta?: string;
  lastProducto?: string;
  lastAdicionales?: string[];
  lastTamano?: string;
  lastCantidad?: number;
  lastUnidad?: string;
  updatedAt: number;
}

export interface PendingClarificationOption {
  id: string;
  nombre: string;
  tipo: 'insumo' | 'receta' | 'catalogo' | 'tamano' | 'otro';
  key?: string;
  metadata?: {
    precioUnitUSD?: number;
    unitTag?: string;
    proveedor?: string;
  };
}

export interface PendingClarificationState {
  chatId: string;
  intencionOriginal: AdvisorIntentType;
  preguntaHecha: true;
  preguntaTexto: string;
  originalQuestion: string;
  originalIntent: AdvisorIntentResult;
  opciones: PendingClarificationOption[];
  intentos: number;
  timestamp: number;
}

export type ClarificationResolutionResult =
  | {
      action: 'none';
    }
  | {
      action: 'cancelled';
      replyHtml: string;
    }
  | {
      action: 'resolved';
      chosenOption: PendingClarificationOption;
      intencionOriginal: AdvisorIntentType;
      originalQuestion: string;
      originalIntent: AdvisorIntentResult;
      matchedBy: 'ordinal' | 'nombre' | 'afirmativa';
    }
  | {
      action: 'retry';
      replyHtml: string;
      intentos: number;
    }
  | {
      action: 'exhausted';
      replyHtml: string;
      intentos: number;
    }
  | {
      action: 'topic_changed';
    };

const chatHistoryByChatId = new Map<string, AdvisorTurn[]>();
const followUpStateByChatId = new Map<string, AdvisorFollowUpState>();
const pendingClarificationByChatId = new Map<string, PendingClarificationState>();
const HISTORY_TTL_MS = 30 * 60 * 1000;
const MAX_HISTORY_TURNS = 6;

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

export function getRecentChatHistory(chatId: string): AdvisorTurn[] {
  const now = Date.now();
  const existing = (chatHistoryByChatId.get(chatId) || []).filter(
    (t) => now - t.ts < HISTORY_TTL_MS
  );
  chatHistoryByChatId.set(chatId, existing);
  return existing;
}

export function getChatFollowUpState(chatId: string): AdvisorFollowUpState | undefined {
  const existing = followUpStateByChatId.get(chatId);
  if (!existing) return undefined;
  if (Date.now() - existing.updatedAt >= HISTORY_TTL_MS) {
    followUpStateByChatId.delete(chatId);
    return undefined;
  }
  return existing;
}

export function setChatFollowUpState(
  chatId: string,
  patch: Partial<Omit<AdvisorFollowUpState, 'updatedAt'>>
): void {
  const prev = getChatFollowUpState(chatId);
  followUpStateByChatId.set(chatId, {
    ...prev,
    ...patch,
    updatedAt: Date.now(),
  });
}

export function getPendingClarification(chatId: string): PendingClarificationState | undefined {
  const existing = pendingClarificationByChatId.get(chatId);
  if (!existing) return undefined;
  if (Date.now() - existing.timestamp >= HISTORY_TTL_MS) {
    pendingClarificationByChatId.delete(chatId);
    return undefined;
  }
  return existing;
}

export function setPendingClarification(
  chatId: string,
  state: Omit<PendingClarificationState, 'chatId' | 'preguntaHecha' | 'timestamp' | 'intentos'> & {
    intentos?: number;
  }
): void {
  pendingClarificationByChatId.set(chatId, {
    ...state,
    chatId,
    preguntaHecha: true,
    intentos: state.intentos ?? 0,
    timestamp: Date.now(),
  });
}

export function clearPendingClarification(chatId: string): void {
  pendingClarificationByChatId.delete(chatId);
}

export function formatNumberedClarificationHtml(
  opciones: PendingClarificationOption[],
  header?: string,
  includeCancelHint: boolean = false,
  includeNumberedListInText: boolean = false
): string {
  const lines: string[] = [header || '🤔 Elige una opción abajo:'];
  if (includeNumberedListInText) {
    opciones.forEach((opt, idx) => {
      const priceSuffix =
        opt.metadata?.precioUnitUSD && opt.metadata?.unitTag
          ? ` — <b>$${Number(opt.metadata.precioUnitUSD).toFixed(2)}/${escapeTelegramHtml(opt.metadata.unitTag)}</b>`
          : '';
      const provSuffix = opt.metadata?.proveedor ? ` (${escapeTelegramHtml(opt.metadata.proveedor)})` : '';
      lines.push(`${idx + 1}. <b>${escapeTelegramHtml(opt.nombre)}</b>${priceSuffix}${provSuffix}`);
    });
  }
  if (includeCancelHint) {
    lines.push('Escribe /cancelar para empezar de nuevo.');
  }
  return lines.join('\n');
}

function parseOrdinalIndex(normMsg: string, optionCount: number): number | null {
  if (optionCount <= 0) return null;

  // Bare number or "opcion N" / "la N" / "el N" / "numero N"
  const numMatch = normMsg.match(
    /^(?:la\s+|el\s+|opcion\s+|numero\s+|nro\s+|#\s*)?(\d{1,2})(?:\s*(?:ra|ro|da|do|ta|to|a|o))?$/
  );
  if (numMatch?.[1]) {
    const idx = parseInt(numMatch[1], 10) - 1;
    return idx >= 0 && idx < optionCount ? idx : null;
  }

  if (/^(?:la\s+|el\s+)?primer[oa]?$/.test(normMsg)) return optionCount >= 1 ? 0 : null;
  if (/^(?:la\s+|el\s+)?segund[oa]$/.test(normMsg)) return optionCount >= 2 ? 1 : null;
  if (/^(?:la\s+|el\s+)?tercer[oa]?$/.test(normMsg)) return optionCount >= 3 ? 2 : null;
  if (/^(?:la\s+|el\s+)?cuart[oa]$/.test(normMsg)) return optionCount >= 4 ? 3 : null;
  if (/^(?:la\s+|el\s+)?quint[oa]$/.test(normMsg)) return optionCount >= 5 ? 4 : null;
  if (/^(?:la\s+|el\s+)?ultim[oa]$/.test(normMsg)) return optionCount >= 1 ? optionCount - 1 : null;

  return null;
}

function isTopicChangeDuringClarification(normMsg: string, wordCount: number): boolean {
  if (!normMsg) return false;
  if (wordCount >= 5) return true;
  return /\b(cuanto\s+(?:vendi|gaste|deben|esta\s+la\s+tasa|cuesta|sale)|ventas?\s+(?:de|hoy|ayer|semana|mes)|me\s+deben|deudores?|gastos?\s+(?:de|del)|tasa\s+bcv|dolar\s+bcv|euro\s+bcv|presupuesto|cotiza|cotizacion|nueva\s+receta|anotar|anota|gaste\s+\d|compre\s+\d|vendi\s+\d|pague\s+\d|donde\s+(?:compro|compre|comprar|conviene)|que\s+puedes\s+hacer|ayuda|analisis|rentabilidad)\b/.test(
    normMsg
  );
}

/**
 * Resolves an incoming message against a chat's pending clarification state BEFORE intent detection.
 */
export function resolvePendingClarificationAgainstState(
  pending: PendingClarificationState | undefined,
  incomingMessage: string
): { resolution: ClarificationResolutionResult; nextPendingState?: PendingClarificationState | null } {
  if (!pending) {
    return { resolution: { action: 'none' } };
  }

  const raw = (incomingMessage || '').trim();
  const norm = normalizeFuzzyText(raw);
  const words = norm ? norm.split(' ').filter(Boolean) : [];

  if (
    /^\/cancelar\b/i.test(raw) ||
    /^(?:cancelar|ninguna|ninguno|olvida|olvidalo|dejalo|empezar de nuevo|reiniciar)$/.test(norm)
  ) {
    return {
      resolution: {
        action: 'cancelled',
        replyHtml: '👍 Listo, cancelé la consulta anterior. ¿Qué necesitas revisar ahora?',
      },
      nextPendingState: null,
    };
  }

  // 1. Ordinal / index resolution ("1", "2", "la primera", "la segunda")
  if (words.length <= 3) {
    const ordinalIdx = parseOrdinalIndex(norm, pending.opciones.length);
    if (ordinalIdx !== null && pending.opciones[ordinalIdx]) {
      return {
        resolution: {
          action: 'resolved',
          chosenOption: pending.opciones[ordinalIdx],
          intencionOriginal: pending.intencionOriginal,
          originalQuestion: pending.originalQuestion,
          originalIntent: pending.originalIntent,
          matchedBy: 'ordinal',
        },
        nextPendingState: null,
      };
    }
  }

  // 2. Fuzzy match against candidate options ("margarina 1kg", "mavesa", "en polvo", "liquida")
  if (pending.opciones.length > 0 && norm.length >= 2) {
    const scored = pending.opciones
      .map((opt) => ({
        opt,
        score: scoreOptionAgainstClarificationReply(raw, opt.nombre),
      }))
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    const second = scored[1];
    const clearsThreshold = best && best.score >= 0.55;
    const isUniqueWinner =
      !second || best.score - second.score >= 0.12 || best.score >= 0.9;

    if (clearsThreshold && isUniqueWinner && !isTopicChangeDuringClarification(norm, words.length)) {
      return {
        resolution: {
          action: 'resolved',
          chosenOption: best.opt,
          intencionOriginal: pending.intencionOriginal,
          originalQuestion: pending.originalQuestion,
          originalIntent: pending.originalIntent,
          matchedBy: 'nombre',
        },
        nextPendingState: null,
      };
    }
  }

  // 3. Affirmative answer ("sí", "esa", "ese")
  const isAffirmative = /^(?:si|sip|claro|esa|ese|eso|esa misma|ese mismo|ok|dale|correcto)$/.test(
    norm
  );
  if (isAffirmative) {
    if (pending.opciones.length === 1) {
      return {
        resolution: {
          action: 'resolved',
          chosenOption: pending.opciones[0],
          intencionOriginal: pending.intencionOriginal,
          originalQuestion: pending.originalQuestion,
          originalIntent: pending.originalIntent,
          matchedBy: 'afirmativa',
        },
        nextPendingState: null,
      };
    }
  }

  // 4. Topic change detection -> clear state and let normal pipeline process new message
  if (isTopicChangeDuringClarification(norm, words.length)) {
    return {
      resolution: { action: 'topic_changed' },
      nextPendingState: null,
    };
  }

  // 5. Short unclear reply -> retry (max 2 retries before offering /cancelar)
  const nextAttempts = (pending.intentos || 0) + 1;
  if (nextAttempts >= 2) {
    return {
      resolution: {
        action: 'exhausted',
        intentos: nextAttempts,
        replyHtml: formatNumberedClarificationHtml(
          pending.opciones,
          '🤔 No logré identificar cuál prefieres. Toca un botón abajo:',
          true
        ),
      },
      nextPendingState: {
        ...pending,
        intentos: nextAttempts,
        timestamp: Date.now(),
      },
    };
  }

  return {
    resolution: {
      action: 'retry',
      intentos: nextAttempts,
      replyHtml: formatNumberedClarificationHtml(
        pending.opciones,
        '🤔 ¿Cuál de estas opciones quieres revisar?',
        false
      ),
    },
    nextPendingState: {
      ...pending,
      intentos: nextAttempts,
      timestamp: Date.now(),
    },
  };
}

export function handlePendingClarificationTurn(
  chatId: string,
  incomingMessage: string
): ClarificationResolutionResult {
  const pending = getPendingClarification(chatId);
  const { resolution, nextPendingState } = resolvePendingClarificationAgainstState(
    pending,
    incomingMessage
  );
  if (nextPendingState === null) {
    clearPendingClarification(chatId);
  } else if (nextPendingState !== undefined) {
    pendingClarificationByChatId.set(chatId, nextPendingState);
  }
  return resolution;
}

export function hasRecentChatContext(chatId: string): boolean {
  return (
    getRecentChatHistory(chatId).length > 0 ||
    Boolean(getChatFollowUpState(chatId)) ||
    Boolean(getPendingClarification(chatId))
  );
}

export function pushChatHistory(chatId: string, userText: string, assistantText: string): void {
  const now = Date.now();
  const prev = getRecentChatHistory(chatId);
  const next = [
    ...prev,
    { role: 'user' as const, text: userText.slice(0, 500), ts: now },
    { role: 'assistant' as const, text: assistantText.slice(0, 1200), ts: now },
  ].slice(-MAX_HISTORY_TURNS);
  chatHistoryByChatId.set(chatId, next);
}

/**
 * Normalizes Gemini output into clean, safe Telegram HTML:
 * - Converts accidental **bold** markdown to <b>bold</b>
 * - Preserves <b>, <i>, <code>, <s>, <u> tags while escaping stray < or >
 */
export function sanitizeTelegramHtmlResponse(raw: string): string {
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

  if (text.length > 3950) {
    text = `${text.slice(0, 3900)}…`;
  }
  return text.trim();
}

function normalizeFuzzyToken(token: string): string {
  return normalizeText(token)
    .replace(/([a-z])\1+/g, '$1')
    .replace(/z/g, 's')
    .replace(/(?:es|s)$/i, '');
}

function tokenizeAdvisorQuery(question: string): string[] {
  const stopWords = new Set([
    'dime', 'calcula', 'calculame', 'indicame', 'muestrame', 'pasame', 'dame', 'revisame',
    'explicame', 'hazme', 'arma', 'armame', 'compara', 'comparar', 'comparame', 'comparacion',
    'comparativa', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al',
    'a', 'en', 'por', 'para', 'con', 'sin', 'que', 'cual', 'cuales', 'como', 'cuanto', 'cuanta',
    'cuantos', 'cuantas', 'costo', 'costos', 'precio', 'precios', 'margen', 'margenes', 'ganancia',
    'valor', 'vale', 'cuesta', 'sale', 'salio', 'compre', 'compro', 'gaste', 'gasto', 'pague',
    'pago', 'vendi', 'vendido', 'gastado', 'resumen', 'me', 'mi', 'mis', 'tu', 'tus', 'hoy',
    'ayer', 'este', 'esta', 'estos', 'estas', 'mes', 'tasa', 'bcv', 'dolar', 'dolares',
    'bolivares', 'bs', 'usd', 'mejor', 'mas', 'barato', 'barata', 'conviene', 'receta',
    'recetas', 'ingrediente', 'ingredientes', 'insumo', 'insumos', 'gastos', 'compras',
    'ventas', 'proveedores', 'proveedor', 'contra', 'porfa', 'favor', 'hola', 'si', 'pico',
    'divido', 'corto', 'pedazo', 'pedazos', 'porcion', 'porciones', 'unidad', 'unidades',
    'tengo', 'registrado', 'registrada', 'registrados', 'registradas', 'queda', 'quedan',
    'vendo', 'cobro', 'cobrar', 'puedo', 'debo', 'hacer', 'lista', 'supermercado', 'mercado',
    'llevo', 'lleva',
  ]);
  return normalizeText(question)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w) && !/^\d+(?:g|gr|kg|ml|l|u)?$/.test(w));
}

function formatVeNum(n: number, decimals: number = 2): string {
  return Number(n || 0).toLocaleString('es-VE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function roundQuarterUSD(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  return Number((Math.ceil(val * 4) / 4).toFixed(2));
}

function detectBatchMultiplier(question: string): number {
  const normQ = normalizeText(question);
  if (/\bdoble\b/.test(normQ)) return 2;
  if (/\btriple\b/.test(normQ)) return 3;
  const dozenMatch = normQ.match(/\b(\d+(?:[.,]\d+)?)\s*docenas?\b/);
  if (dozenMatch?.[1]) {
    return Math.max(1, parseFloat(dozenMatch[1].replace(',', '.')));
  }
  const match = normQ.match(
    /\b(\d{1,2})\s*(?:tortas?|tartas?|ponques?|quesillos?|tandas?|lotes?|unidades?|cajas?|bandejas?)\b/
  );
  if (match?.[1]) {
    const n = parseInt(match[1], 10);
    if (n >= 1 && n <= 25) return n;
  }
  return 1;
}

function extractRequestedSliceCounts(question: string): number[] {
  const normQ = normalizeText(question);
  return Array.from(
    new Set(
      Array.from(
        normQ.matchAll(
          /\b(\d{1,2})\s*(?:pedazos?|porciones?)\b|\b(?:pico|divido|corto|parto)\s+(?:en\s+)?(\d{1,2})(?:\s*(?:o|y|,)\s*(?:en\s+)?(\d{1,2}))?/g
        )
      )
        .flatMap((m) => [m[1], m[2], m[3]].filter(Boolean).map((n) => parseInt(n, 10)))
        .filter((n) => n >= 2 && n <= 32)
    )
  );
}

function extractCustomPriceUSD(question: string, safeUsd: number): number {
  const usdMatch =
    question.match(/(?:a|en)\s*\$\s*(\d+(?:[.,]\d+)?)/i) ||
    question.match(/(?:a|en)\s*(\d+(?:[.,]\d+)?)\s*(?:\$|usd|dolares?|dolar)\b/i);
  if (usdMatch?.[1]) {
    const val = parseFloat(usdMatch[1].replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? val : 0;
  }
  const bsMatch = question.match(/(?:a|en)\s*(\d+(?:[.,]\d+)?)\s*(?:bs|bolivares)\b/i);
  if (bsMatch?.[1] && safeUsd > 0) {
    const bs = parseFloat(bsMatch[1].replace(',', '.'));
    return Number.isFinite(bs) && bs > 0 ? Number((bs / safeUsd).toFixed(2)) : 0;
  }
  return 0;
}

function findBestRecipeByTextOrFollowUp(
  recalculatedRecipes: Recipe[],
  question: string,
  followUpState?: AdvisorFollowUpState,
  detectedReceta?: string
): Recipe | undefined {
  const candidates = [question, detectedReceta, followUpState?.lastReceta].filter(
    (s): s is string => Boolean(s && s.trim())
  );

  const mainRecipes = recalculatedRecipes.filter((r) => !isPreparationRecipe(r));
  const prepRecipes = recalculatedRecipes.filter((r) => isPreparationRecipe(r));

  const scorePool = (pool: Recipe[], text: string): { rec: Recipe; score: number } | undefined => {
    const tokens = tokenizeAdvisorQuery(text);
    const fuzzyTokens = tokens.map(normalizeFuzzyToken);
    if (tokens.length === 0) return undefined;

    let best: { rec: Recipe; score: number } | undefined;
    for (const rec of pool) {
      const words = normalizeText(rec.nombre).split(/\s+/).filter(Boolean);
      let score = 0;
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        const fTok = fuzzyTokens[i];
        const matched = words.some((w) => {
          const fw = normalizeFuzzyToken(w);
          return (
            w === tok ||
            (tok.length >= 4 && w.startsWith(tok)) ||
            (fTok.length >= 4 && fw.startsWith(fTok))
          );
        });
        if (matched) {
          const isGeneric = /^(torta|tortas|tarta|tartas|ponque|grande|pequena|preparacion)$/.test(tok);
          score += isGeneric ? 1 : 3;
        }
      }
      if (score > 0 && (!best || score > best.score)) {
        best = { rec, score };
      }
    }
    return best && (best.score >= 3 || tokens.length === 1) ? best : undefined;
  };

  const explicitSolePrep = /\b(solo|sola|solamente|unicamente|puro|pura)\b/.test(normalizeText(question));

  if (!explicitSolePrep) {
    for (const text of candidates) {
      const mainHit = scorePool(mainRecipes, text);
      if (mainHit) return mainHit.rec;
    }
  }

  for (const text of candidates) {
    const prepHit = scorePool(prepRecipes, text);
    if (prepHit) return prepHit.rec;
    const mainHit = scorePool(mainRecipes, text);
    if (mainHit) return mainHit.rec;
  }

  return undefined;
}

function resolveMatchedAddOns(params: {
  question: string;
  activeAddOnsSummary: Array<{
    id: string;
    nombre: string;
    costoPorcionBs: number;
    costoPorcionUSD: number;
    precioVentaBs: number;
    precioVentaUSD: number;
  }>;
  followUpState?: AdvisorFollowUpState;
  detectedAddOns?: string[];
}) {
  const { question, activeAddOnsSummary, followUpState, detectedAddOns = [] } = params;
  const normQ = normalizeText(question);
  const explicitlyWithoutAddons = /\b(sin\s+adicional|sin\s+toppings?|sin\s+extras?)\b/.test(normQ);
  if (explicitlyWithoutAddons) return [];

  const matched = new Map<string, (typeof activeAddOnsSummary)[number]>();
  for (const addon of activeAddOnsSummary) {
    const normA = normalizeText(addon.nombre);
    if (!normA) continue;
    const isExcluded = new RegExp(`\\bsin\\s+${normA}\\b`).test(normQ);
    if (isExcluded) continue;

    const mentionedInQ =
      normQ.includes(normA) ||
      detectedAddOns.some((d) => {
        const nd = normalizeText(d);
        return nd === normA || normA.includes(nd) || nd.includes(normA);
      });

    if (mentionedInQ) {
      matched.set(addon.id, addon);
    }
  }

  // Inherit active add-ons on short follow-ups when user doesn't mention any new add-on
  const isShortFollowUp =
    /^(?:y\s+|pero\s+|entonces\s+|si\s+)/.test(normQ) || normQ.split(/\s+/).length <= 7;
  if (matched.size === 0 && isShortFollowUp && followUpState?.lastAdicionales?.length) {
    for (const prevName of followUpState.lastAdicionales) {
      const np = normalizeText(prevName);
      if (new RegExp(`\\bsin\\s+${np}\\b`).test(normQ)) continue;
      const addon = activeAddOnsSummary.find(
        (a) => normalizeText(a.nombre) === np || normalizeText(a.nombre).includes(np)
      );
      if (addon) matched.set(addon.id, addon);
    }
  }

  return Array.from(matched.values());
}

export function buildAdvisorContextSnapshot(params: {
  recipes: Recipe[];
  expenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  catalog: ProductCatalogItem[];
  addOns?: AddOn[];
  sales: Sale[];
  debts?: CustomerDebt[];
  debtsSynced?: boolean;
  usdRate: number;
  eurRate: number;
  todayDate: string;
  question?: string;
  followUpState?: AdvisorFollowUpState;
  detectedIntent?: AdvisorIntentResult;
}) {
  const {
    recipes,
    expenses,
    observedPrices = [],
    catalog,
    addOns = [],
    sales,
    debts = [],
    debtsSynced = false,
    usdRate,
    eurRate,
    todayDate,
    question = '',
    followUpState,
    detectedIntent,
  } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;

  const recalculatedRecipes = recalculateAllRecipes(recipes, expenses, safeEur);

  // Recetas candidatas mediante matching difuso (normalizando acentos/plural/raíz)
  const searchTerms = Array.from(
    new Set(
      [detectedIntent?.receta, question, followUpState?.lastReceta]
        .filter((s): s is string => Boolean(s && s.trim()))
    )
  );
  const queryTokens = tokenizeAdvisorQuery(question);
  const queryFuzzyTokens = queryTokens.map(normalizeFuzzyToken);
  const todayTs = Date.parse(`${todayDate.slice(0, 10)}T12:00:00Z`) || Date.now();
  const cutoff90Ts = todayTs - 90 * 24 * 60 * 60 * 1000;

  const scoreTextMatch = (targetText: string): number => {
    const words = normalizeText(targetText).split(/\s+/).filter(Boolean);
    if (words.length === 0) return 0;
    let bestScore = 0;
    for (const term of searchTerms) {
      const toks = tokenizeAdvisorQuery(term);
      const fToks = toks.map(normalizeFuzzyToken);
      let score = 0;
      for (let i = 0; i < toks.length; i++) {
        const tok = toks[i];
        const fTok = fToks[i];
        const hit = words.some((w) => {
          const fw = normalizeFuzzyToken(w);
          return (
            w === tok ||
            (tok.length >= 4 && w.startsWith(tok)) ||
            (fTok.length >= 4 && fw.startsWith(fTok))
          );
        });
        if (hit) {
          const isGeneric = /^(torta|tortas|tarta|tartas|ponque|grande|pequena|leche|harina)$/.test(tok);
          score += isGeneric ? 1 : 3;
        }
      }
      if (score > bestScore) bestScore = score;
    }
    return bestScore;
  };

  const matchedRecipe = findBestRecipeByTextOrFollowUp(
    recalculatedRecipes,
    question,
    followUpState,
    detectedIntent?.receta
  );
  const matchedRecipesList = recalculatedRecipes.filter((rec) => {
    if (matchedRecipe && rec.id === matchedRecipe.id) return true;
    const sc = scoreTextMatch(rec.nombre);
    return sc >= 3;
  });

  // Insumos / productos candidatos (desde el mensaje, intent, historial y los ingredientes de las recetas detectadas)
  const productHintStrings = new Set<string>();
  if (detectedIntent?.producto) productHintStrings.add(normalizarProducto(detectedIntent.producto));
  if (followUpState?.lastProducto) productHintStrings.add(normalizarProducto(followUpState.lastProducto));
  for (const ing of detectedIntent?.ingredientes || []) {
    if (ing.nombre) productHintStrings.add(normalizarProducto(ing.nombre));
  }
  for (const r of matchedRecipesList) {
    for (const ing of r.ingredientes || []) {
      if (ing.nombreInsumo) productHintStrings.add(normalizarProducto(ing.nombreInsumo));
    }
  }
  const cleanQueryHint = normalizarProducto(queryTokens.join(' '));
  if (cleanQueryHint) productHintStrings.add(cleanQueryHint);

  const matchesProductCandidate = (name: string): boolean => {
    const pk = normalizarProducto(name || '');
    if (!pk) return false;
    for (const hint of productHintStrings) {
      if (!hint) continue;
      if (
        pk === hint ||
        pk.includes(hint) ||
        (hint.length >= 4 && hint.includes(pk)) ||
        scoreFuzzyProductSimilarity(hint, name).score >= FUZZY_SIMILARITY_THRESHOLD
      ) {
        return true;
      }
    }
    if (queryTokens.length === 0) return false;
    if (scoreFuzzyProductSimilarity(queryTokens.join(' '), name).score >= FUZZY_SIMILARITY_THRESHOLD) {
      return true;
    }
    const words = normalizeText(name).split(/\s+/).filter(Boolean);
    return queryTokens.some((tok, idx) => {
      const fTok = queryFuzzyTokens[idx];
      return words.some(
        (w) =>
          w === tok ||
          (tok.length >= 4 && w.startsWith(tok)) ||
          (fTok.length >= 4 && normalizeFuzzyToken(w).startsWith(fTok))
      );
    });
  };

  // Proveedores candidatos
  const supplierNamesAll = Array.from(
    new Set(
      [
        ...expenses.map((e) => (e.proveedor || '').trim()),
        ...observedPrices.map((o) => (o.proveedor || '').trim()),
      ].filter((s) => s.length >= 2 && !/^(?:sin proveedor|n\/a|na)$/i.test(s))
    )
  );
  const normQ = normalizeText(question);
  const normIntentProv = normalizeText(detectedIntent?.proveedorOferta || '');
  const matchedSupplierKeys = new Set<string>();
  const matchedSupplierNames: string[] = [];
  for (const sup of supplierNamesAll) {
    const ns = normalizeText(sup);
    if (!ns) continue;
    if (
      (normIntentProv && (ns === normIntentProv || ns.includes(normIntentProv) || normIntentProv.includes(ns))) ||
      normQ.includes(ns)
    ) {
      if (!matchedSupplierKeys.has(ns)) {
        matchedSupplierKeys.add(ns);
        matchedSupplierNames.push(sup);
      }
    }
  }

  // Catálogo relacionado (SIN recorte slice(0, 30))
  const matchedCatalog = (catalog || []).filter((c) => {
    if (!c?.nombre) return false;
    if (scoreTextMatch(c.nombre) >= 3) return true;
    const nc = normalizeText(c.nombre);
    if (matchedRecipesList.some((r) => {
      const nr = normalizeText(r.nombre);
      return nr === nc || nr.includes(nc) || nc.includes(nr);
    })) {
      return true;
    }
    return false;
  });

  // Historial de compras de los últimos 90 días para insumos/proveedores candidatos (COMPLETO, sin slice)
  const expensesLast90 = expenses.filter((exp) => {
    if (!exp || exp.tipo === 'operativo' || /\banime\b/.test(normalizeText(exp.nombre || ''))) {
      return false;
    }
    const ts = Date.parse(`${(exp.fecha || '').slice(0, 10)}T12:00:00Z`) || exp.createdAt || 0;
    return ts >= cutoff90Ts;
  });

  const targetedExpenses90 = expensesLast90
    .filter((exp) => {
      const supKey = normalizeText(exp.proveedor || '');
      return (
        (supKey && matchedSupplierKeys.has(supKey)) ||
        matchesProductCandidate(exp.nombre || '')
      );
    })
    .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

  const matchedProductKeysSet = new Set<string>(
    targetedExpenses90.map((e) => normalizarProducto(e.nombre || '')).filter(Boolean)
  );
  for (const obs of observedPrices) {
    const supKey = normalizeText(obs.proveedor || '');
    if ((supKey && matchedSupplierKeys.has(supKey)) || matchesProductCandidate(obs.nombre || '')) {
      const pk = normalizarProducto(obs.nombre || '');
      if (pk) matchedProductKeysSet.add(pk);
    }
  }

  const hasIdentifiedCandidates =
    matchedRecipesList.length > 0 ||
    targetedExpenses90.length > 0 ||
    matchedSupplierNames.length > 0 ||
    matchedCatalog.length > 0 ||
    matchedProductKeysSet.size > 0;

  const requestedSlices = extractRequestedSliceCounts(question);

  // Construir ficha COMPLETA únicamente para las recetas detectadas (o [] si es pregunta general)
  const recipesSummary = matchedRecipesList.map((rec) => {
    const tasaReceta =
      rec.tasaCambioAplicada && rec.tasaCambioAplicada > 0 ? rec.tasaCambioAplicada : safeEur;
    const servPct = rec.serviciosPorcentaje ?? 0;
    const moUSD = rec.manoObraUSD ?? 0;
    const mpUSD = rec.subtotalMateriaPrimaUSD ?? 0;
    const empUSD = rec.costoEmpaqueUSD ?? 0;
    const baseSinServiciosUSD = Number((mpUSD + empUSD + moUSD).toFixed(2));
    const costoTotalUSD = Number((rec.costoTotalProduccionUSD || 0).toFixed(2));
    const porciones = rec.rendimientoPorciones > 0 ? rec.rendimientoPorciones : 1;
    const costoPorPorcionUSD = Number((costoTotalUSD / porciones).toFixed(2));
    const precioVentaUSD = Number((rec.precioVentaUSD || 0).toFixed(2));

    const priceScenarios =
      Array.isArray(rec.proyeccionPrecios) && rec.proyeccionPrecios.length > 0
        ? computePriceScenarioProjections({
            scenarios: rec.proyeccionPrecios,
            subtotalMateriaPrimaUSD: mpUSD,
            costoEmpaqueUSD: empUSD,
            serviciosPorcentaje: servPct,
            manoObraUSD: moUSD,
            precioVentaActualUSD: precioVentaUSD,
            tasaCambio: tasaReceta,
          }).map((row) => ({
            opcion: row.label,
            unidades: row.unidadesVenta,
            precioUnitarioUSD: row.precioUnitarioUSD,
            precioUnitarioBsUSD_BCV: Math.round(row.precioUnitarioUSD * safeUsd),
            precioTandaUSD: row.precioTotalVentaUSD,
            precioTandaBsUSD_BCV: Math.round(row.precioTotalVentaUSD * safeUsd),
            costoFinalTandaUSD: row.costoTotalUSD,
            costoUnitarioUSD: row.costoPorUnidadUSD,
            costoUnitarioBsUSD_BCV: Math.round(row.costoPorUnidadUSD * safeUsd),
            gananciaTandaUSD: row.gananciaUSD,
            gananciaPorUnidadUSD: row.gananciaPorUnidadUSD,
            margenPct: row.margenPct,
          }))
        : undefined;

    const isCakeLike =
      porciones === 1 ||
      requestedSlices.length > 0 ||
      /torta|tarta|ponque|quesillo/i.test(`${rec.nombre} ${rec.tipo || ''}`);

    let cakePortions = isCakeLike
      ? computeCakePortionProjections({
          subtotalMateriaPrimaUSD: mpUSD,
          costoEmpaqueUSD: empUSD,
          serviciosPorcentaje: servPct,
          manoObraUSD: moUSD,
          precioVentaUSD: precioVentaUSD,
          pesoFinalGramos: rec.pesoFinalGramos || 0,
          tasaCambio: tasaReceta,
          overrides: rec.proyeccionPorciones || [],
        }).map((row) => ({
          pedazos: row.portions as number,
          pesoGramosPorPedazo: row.pesoPorPorcionGramos || undefined,
          precioPedazoUSD: row.precioPorcionUSD,
          precioPedazoBsUSD_BCV: Math.round(row.precioPorcionUSD * safeUsd),
          precioTortaEnteraUSD: row.precioTotalTandaUSD,
          precioTortaEnteraBsUSD_BCV: Math.round(row.precioTotalTandaUSD * safeUsd),
          costoPedazoUSD: row.costoPorPorcionUSD,
          costoPedazoBsUSD_BCV: Math.round(row.costoPorPorcionUSD * safeUsd),
          costoTotalTortaUSD: row.costoTotalTandaUSD,
          gananciaPorPedazoUSD: row.gananciaPorPorcionUSD,
          gananciaTotalTortaUSD: row.gananciaTotalTandaUSD,
          margenPct: row.margenPct,
        }))
      : undefined;

    // Agregar divisiones personalizadas solicitadas en el mensaje (ej. 12 pedazos) calculadas por código
    if (cakePortions && requestedSlices.length > 0) {
      for (const n of requestedSlices) {
        if (cakePortions.some((c) => c.pedazos === n)) continue;
        const unitPrice =
          precioVentaUSD > 0
            ? Number((precioVentaUSD / n).toFixed(2))
            : Number(((costoTotalUSD / n) / 0.5).toFixed(2));
        const proj = computePriceScenarioProjections({
          scenarios: [
            {
              id: `cut-${n}`,
              label: `${n} pedazos`,
              unidadesVenta: n,
              precioUnitarioUSD: unitPrice,
              esBase: true,
            },
          ],
          subtotalMateriaPrimaUSD: mpUSD,
          costoEmpaqueUSD: empUSD,
          serviciosPorcentaje: servPct,
          manoObraUSD: moUSD,
          precioVentaActualUSD: precioVentaUSD,
          tasaCambio: tasaReceta,
        })[0];
        if (proj) {
          cakePortions.push({
            pedazos: n,
            pesoGramosPorPedazo:
              rec.pesoFinalGramos && rec.pesoFinalGramos > 0
                ? Math.round(rec.pesoFinalGramos / n)
                : undefined,
            precioPedazoUSD: proj.precioUnitarioUSD,
            precioPedazoBsUSD_BCV: Math.round(proj.precioUnitarioUSD * safeUsd),
            precioTortaEnteraUSD: proj.precioTotalVentaUSD,
            precioTortaEnteraBsUSD_BCV: Math.round(proj.precioTotalVentaUSD * safeUsd),
            costoPedazoUSD: proj.costoPorUnidadUSD,
            costoPedazoBsUSD_BCV: Math.round(proj.costoPorUnidadUSD * safeUsd),
            costoTotalTortaUSD: proj.costoTotalUSD,
            gananciaPorPedazoUSD: proj.gananciaPorUnidadUSD,
            gananciaTotalTortaUSD: proj.gananciaUSD,
            margenPct: proj.margenPct,
          });
        }
      }
      cakePortions = [...cakePortions].sort((a, b) => a.pedazos - b.pedazos);
    }

    return {
      nombre: rec.nombre,
      tipo: rec.tipo || 'general',
      rinde: `${porciones} ${porciones === 1 ? 'unidad entera' : 'porciones'}`,
      porcionesBase: porciones,
      pesoFinalGramos: rec.pesoFinalGramos || undefined,
      baseSinServiciosUSD,
      serviciosPorcentaje: servPct,
      manoObraUSD: moUSD,
      costoTotalProduccionUSD: costoTotalUSD,
      costoTotalBsUSD_BCV: Math.round(costoTotalUSD * safeUsd),
      costoTotalBsEUR_BCV: Math.round(costoTotalUSD * tasaReceta),
      costoPorPorcionUSD,
      costoPorPorcionBsUSD_BCV: Math.round(costoPorPorcionUSD * safeUsd),
      precioVentaCatalogoUSD: precioVentaUSD,
      precioVentaBsUSD_BCV: Math.round(precioVentaUSD * safeUsd),
      margenActualPct: Number((rec.margenGananciaPorcentaje || 0).toFixed(1)),
      gananciaActualUSD: Number((rec.gananciaEstimadaUSD || 0).toFixed(2)),
      opcionesPrecio: priceScenarios,
      divisionPorPedazos: cakePortions,
      ingredientes: (rec.ingredientes || []).map((ing) => {
        const unitRef = getNormalizedIngredientUnitRef(ing);
        return {
          nombre: ing.nombreInsumo,
          cantidad: ing.cantidadConsumo,
          unidad: ing.unidadConsumo,
          categoria: ing.categoriaItem || 'materia_prima',
          costoRefUSD: Number(unitRef.unitReferenceCostUSD.toFixed(2)),
          unidadRef: unitRef.unitReferenceLabel,
          costoRecetaUSD: Number((ing.costoTotalUSD || 0).toFixed(2)),
        };
      }),
    };
  });

  // Comparativa de proveedores COMPLETA para insumos/proveedores candidatos (sin slice(0,40))
  const comparisonMap = compararPorProducto(expenses);
  const combinedMap = combinarPreciosRealesYObservados(expenses, observedPrices);
  const comparativaProveedores = hasIdentifiedCandidates
    ? Array.from(combinedMap.entries())
        .filter(([pk, rows]) => {
          if (matchedProductKeysSet.has(pk)) return true;
          if (rows.some((r) => matchedSupplierKeys.has(normalizeText(r.proveedor)))) return true;
          return matchesProductCandidate(rows[0]?.productoDisplay || pk);
        })
        .map(([, list]) => {
          const best = list[0];
          const second = list[1];
          const trendPct = tendenciaPrecio(expenses, best.productoDisplay, undefined, todayDate);
          const ahorroVsSegundoBs = second ? Math.round(second.precioUnitBs - best.precioUnitBs) : 0;
          const ahorroVsSegundoPct =
            second && second.precioUnitBs > 0
              ? Number((((second.precioUnitBs - best.precioUnitBs) / second.precioUnitBs) * 100).toFixed(1))
              : 0;
          return {
            producto: best.productoDisplay,
            unidad: best.unidad === 'litro' ? 'L' : best.unidad,
            mejorProveedor: best.proveedor,
            mejorPrecioUSD: Number(
              (best.precioUnitUSD > 0 ? best.precioUnitUSD : best.precioUnitBs / safeUsd).toFixed(2)
            ),
            mejorPrecioBs: Math.round(best.precioUnitBs),
            ahorroVsSegundoBs,
            ahorroVsSegundoPct,
            tendencia90DiasPct: trendPct,
            proveedores: list.map((p) => ({
              proveedor: p.proveedor,
              tipo: p.fuenteTipo,
              presentacion: p.presentacionLabel,
              precioTotalUSD: Number(
                (p.precioTotalUSD > 0 ? p.precioTotalUSD : p.precioTotalBs / safeUsd).toFixed(2)
              ),
              precioTotalBs: Math.round(p.precioTotalBs),
              precioUSD: Number(
                (p.precioUnitUSD > 0 ? p.precioUnitUSD : p.precioUnitBs / safeUsd).toFixed(2)
              ),
              precioBs: Math.round(p.precioUnitBs),
              ultimaFecha: p.ultimaFecha,
              nCompras: p.nCompras,
            })),
          };
        })
    : [];

  // Precios observados COMPLETOS para candidatos (sin slice(0,20))
  const observedGrouped = agruparObservadosPorProveedor(observedPrices);
  const preciosObservadosPorProveedor = hasIdentifiedCandidates
    ? Array.from(observedGrouped.values())
        .map((items) => {
          const provSupKey = normalizeText(items[0].proveedor || '');
          const supMatch = matchedSupplierKeys.has(provSupKey);
          const filteredItems = supMatch
            ? items
            : items.filter((it) => matchesProductCandidate(it.nombre));
          if (filteredItems.length === 0) return null;
          return {
            proveedor: items[0].proveedor,
            esCompraReal: false,
            productos: filteredItems.map((it) => ({
              producto: it.nombre,
              presentacion: it.pesoOContenido || `${it.cantidad} ${it.unidad}`,
              precioBs: Math.round(it.precioBs),
              precioUSD: Number((it.precioUSD || it.precioBs / safeUsd).toFixed(2)),
              fecha: it.fecha,
              notas: it.notas || undefined,
            })),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  const resumenProveedores = resumenPorProveedor(expenses).map((s) => ({
    proveedor: s.proveedor,
    gastoTotalUSD: Number(s.gastoTotalUSD.toFixed(2)),
    gastoTotalBs: Math.round(s.gastoTotalBs),
    nCompras: s.nCompras,
    nProductos: s.nProductos,
    productosMasBaratosEnOtroLado: s.alternativasMasBaratas.map((a) => ({
      producto: a.productoDisplay,
      miPrecioUSD: Number((a.miPrecioUnitUSD > 0 ? a.miPrecioUnitUSD : a.miPrecioUnitBs / safeUsd).toFixed(2)),
      mejorProveedor: a.mejorProveedor,
      mejorPrecioUSD: Number((a.mejorPrecioUnitUSD > 0 ? a.mejorPrecioUnitUSD : a.mejorPrecioUnitBs / safeUsd).toFixed(2)),
      porcentajeMasBarato: Number(a.porcentajeMasBarato.toFixed(1)),
    })),
  }));

  // Historial COMPLETO de últimos 90 días para insumos/proveedores consultados (cero slice(0,40))
  const historialComprasRecientes = targetedExpenses90.map((exp) => {
    const analysis = analyzeExpenseUnitCost(exp);
    return {
      fecha: exp.fecha,
      nombre: exp.nombre,
      proveedor: exp.proveedor || 'Sin proveedor',
      cantidad: exp.cantidad,
      unidad: exp.unidad,
      presentacion: exp.pesoOContenido || undefined,
      costoUSD: Number((exp.costoUSD || 0).toFixed(2)),
      costoBs: Math.round(exp.costoBs || 0),
      precioRefUSD: analysis ? Number(analysis.unitReferenceCostUSD.toFixed(2)) : undefined,
      unidadRef: analysis?.unitReferenceLabel,
    };
  });

  const activeAddOnsSummary = (addOns || [])
    .filter((a) => a.activo && a.nombre.trim().length > 0)
    .map((a) => {
      const derived = calculateAddOnDerivedCost(a, recalculatedRecipes, catalog, safeEur);
      const precioBs = a.precioVentaBs || 0;
      const precioUSD = Number((precioBs / safeUsd).toFixed(2));
      const costoBs = derived.isValid && derived.costoPorcionBs > 0 ? derived.costoPorcionBs : a.costoPorcionBs || 0;
      const costoUSD = Number((costoBs / safeUsd).toFixed(2));
      return {
        id: a.id,
        nombre: a.nombre,
        fuente: a.fuente,
        origen: derived.sourceName,
        costoPorcionBs: Math.round(costoBs),
        costoPorcionUSD: costoUSD,
        precioVentaBs: Math.round(precioBs),
        precioVentaUSD: precioUSD,
      };
    });

  // Closed financial data + debtors + profitability summary
  const businessData = computeBusinessDataQuery({
    question,
    sales,
    expenses,
    debts,
    debtsSynced,
    usdRate: safeUsd,
    eurRate: safeEur,
    todayDate,
  });

  const businessAnalysis = computeBusinessAnalysis({
    question,
    recipes,
    expenses,
    sales,
    usdRate: safeUsd,
    eurRate: safeEur,
    todayDate,
  });

  const matchedAddOns = resolveMatchedAddOns({
    question,
    activeAddOnsSummary,
    followUpState,
    detectedAddOns: detectedIntent?.adicionales,
  });
  const batchMultiplier = detectBatchMultiplier(question);
  const customPriceUSD = extractCustomPriceUSD(question, safeUsd);

  let simulacionPreguntaActual: Record<string, any> | undefined;

  if (matchedRecipe) {
    const tasaReceta =
      matchedRecipe.tasaCambioAplicada && matchedRecipe.tasaCambioAplicada > 0
        ? matchedRecipe.tasaCambioAplicada
        : safeEur;
    const mpUSD = (matchedRecipe.subtotalMateriaPrimaUSD ?? 0) * batchMultiplier;
    const empUSD = (matchedRecipe.costoEmpaqueUSD ?? 0) * batchMultiplier;
    const moUSD = (matchedRecipe.manoObraUSD ?? 0) * batchMultiplier;
    const servPct = matchedRecipe.serviciosPorcentaje ?? 0;
    const baseCostTotalUSD = Number(((matchedRecipe.costoTotalProduccionUSD || 0) * batchMultiplier).toFixed(2));
    const basePrecioCatalogoUSD = Number(((matchedRecipe.precioVentaUSD || 0) * batchMultiplier).toFixed(2));

    const addOnsCostUSD = Number(
      matchedAddOns.reduce((sum, a) => sum + a.costoPorcionUSD * batchMultiplier, 0).toFixed(2)
    );
    const addOnsCostBs = Math.round(
      matchedAddOns.reduce((sum, a) => sum + a.costoPorcionBs * batchMultiplier, 0)
    );
    const addOnsPriceUSD = Number(
      matchedAddOns.reduce((sum, a) => sum + a.precioVentaUSD * batchMultiplier, 0).toFixed(2)
    );
    const addOnsPriceBs = Math.round(
      matchedAddOns.reduce((sum, a) => sum + a.precioVentaBs * batchMultiplier, 0)
    );

    const costoCombinadoUSD = Number((baseCostTotalUSD + addOnsCostUSD).toFixed(2));
    const costoCombinadoBs = Math.round(costoCombinadoUSD * safeUsd);
    const precioCatalogoCombinadoUSD =
      basePrecioCatalogoUSD > 0 ? Number((basePrecioCatalogoUSD + addOnsPriceUSD).toFixed(2)) : 0;
    const precioCatalogoCombinadoBs = Math.round(precioCatalogoCombinadoUSD * safeUsd);
    const gananciaCombinadaUSD =
      precioCatalogoCombinadoUSD > 0
        ? Number((precioCatalogoCombinadoUSD - costoCombinadoUSD).toFixed(2))
        : 0;
    const margenCombinadoPct =
      precioCatalogoCombinadoUSD > 0
        ? Number(((gananciaCombinadaUSD / precioCatalogoCombinadoUSD) * 100).toFixed(1))
        : 0;

    // Pre-compute custom slice scenarios & price scenarios using recipeCostEngine
    const dynamicSliceProjections: Array<Record<string, any>> = [];
    const slicesToSimulate = Array.from(
      new Set([...requestedSlices, ...(requestedSlices.length === 0 ? [6, 10, 12] : [])])
    );

    for (const slices of slicesToSimulate) {
      const scenarioConfigs = [];
      if (customPriceUSD > 0) {
        scenarioConfigs.push({
          id: `custom-${slices}`,
          label: `A $${formatVeNum(customPriceUSD)} c/u (${slices} pedazos)`,
          unidadesVenta: slices,
          precioUnitarioUSD: customPriceUSD,
          esBase: true,
        });
      }
      if (precioCatalogoCombinadoUSD > 0) {
        scenarioConfigs.push({
          id: `cat-${slices}`,
          label: `Precio catálogo dividido en ${slices}`,
          unidadesVenta: slices,
          precioUnitarioUSD: Number((precioCatalogoCombinadoUSD / slices).toFixed(2)),
        });
      }
      // Also precompute 50% and 60% clean quarter-dollar target slice prices
      const costPerSliceBase = costoCombinadoUSD / slices;
      for (const targetMargin of [0.5, 0.6]) {
        const rawUnit = costPerSliceBase / (1 - targetMargin);
        const cleanUnit = roundQuarterUSD(rawUnit);
        if (cleanUnit > 0) {
          scenarioConfigs.push({
            id: `m${Math.round(targetMargin * 100)}-${slices}`,
            label: `Sugerido margen ~${Math.round(targetMargin * 100)}% (${slices} pedazos)`,
            unidadesVenta: slices,
            precioUnitarioUSD: cleanUnit,
          });
        }
      }

      if (scenarioConfigs.length > 0) {
        const rows = computePriceScenarioProjections({
          scenarios: scenarioConfigs,
          subtotalMateriaPrimaUSD: mpUSD + addOnsCostUSD,
          costoEmpaqueUSD: empUSD,
          serviciosPorcentaje: servPct,
          manoObraUSD: moUSD,
          precioVentaActualUSD: precioCatalogoCombinadoUSD,
          tasaCambio: tasaReceta,
        }).map((r) => ({
          pedazos: r.unidadesVenta,
          opcion: r.label,
          precioPedazoUSD: r.precioUnitarioUSD,
          precioPedazoBs: Math.round(r.precioUnitarioUSD * safeUsd),
          ingresoTotalUSD: r.precioTotalVentaUSD,
          ingresoTotalBs: Math.round(r.precioTotalVentaUSD * safeUsd),
          costoPedazoUSD: r.costoPorUnidadUSD,
          costoTotalTandaUSD: r.costoTotalUSD,
          gananciaPorPedazoUSD: r.gananciaPorUnidadUSD,
          gananciaTotalUSD: r.gananciaUSD,
          margenRealPct: r.margenPct,
        }));
        dynamicSliceProjections.push(...rows);
      }
    }

    // Whole/batch custom price simulation if customPriceUSD > 0 and no slices requested
    let customWholePriceProjection: Record<string, any> | undefined;
    if (customPriceUSD > 0 && requestedSlices.length === 0) {
      const units = matchedRecipe.rendimientoPorciones > 1 ? matchedRecipe.rendimientoPorciones : batchMultiplier;
      const rows = computePriceScenarioProjections({
        scenarios: [
          {
            id: 'custom-whole',
            label: `Precio consultado $${formatVeNum(customPriceUSD)}`,
            unidadesVenta: units,
            precioUnitarioUSD: customPriceUSD,
            esBase: true,
          },
        ],
        subtotalMateriaPrimaUSD: mpUSD + addOnsCostUSD,
        costoEmpaqueUSD: empUSD,
        serviciosPorcentaje: servPct,
        manoObraUSD: moUSD,
        precioVentaActualUSD: precioCatalogoCombinadoUSD,
        tasaCambio: tasaReceta,
      });
      if (rows[0]) {
        const r = rows[0];
        customWholePriceProjection = {
          unidades: r.unidadesVenta,
          precioUnitarioUSD: r.precioUnitarioUSD,
          precioUnitarioBs: Math.round(r.precioUnitarioUSD * safeUsd),
          ingresoTotalUSD: r.precioTotalVentaUSD,
          ingresoTotalBs: Math.round(r.precioTotalVentaUSD * safeUsd),
          costoFinalUSD: r.costoTotalUSD,
          gananciaNetaUSD: r.gananciaUSD,
          margenRealPct: r.margenPct,
        };
      }
    }

    // Shopping list pre-computation if user asks for ingredients/supermarket list
    const wantsShoppingList =
      /\b(lista|supermercado|mercado|comprar|que\s+llevo|ingredientes\s+para)\b/.test(
        normalizeText(question)
      );
    let listaComprasSugerida: Record<string, any> | undefined;
    if (wantsShoppingList) {
      const items = (matchedRecipe.ingredientes || []).map((ing) => {
        const scaledQty = Number(((ing.cantidadConsumo || 0) * batchMultiplier).toFixed(2));
        const pKey = normalizarProducto(ing.nombreInsumo || '');
        const comps = comparisonMap.get(pKey);
        const bestSupplier = comps?.[0];
        const estCostUSD = Number(((ing.costoTotalUSD || 0) * batchMultiplier).toFixed(2));
        return {
          insumo: ing.nombreInsumo,
          cantidadNecesaria: scaledQty,
          unidad: ing.unidadConsumo,
          costoEstimadoUSD: estCostUSD,
          costoEstimadoBs: Math.round(estCostUSD * safeUsd),
          mejorProveedorConocido: bestSupplier?.proveedor,
          mejorPrecioRef: bestSupplier
            ? `$${formatVeNum(bestSupplier.precioUnitUSD > 0 ? bestSupplier.precioUnitUSD : bestSupplier.precioUnit / safeUsd)}/${bestSupplier.unidad === 'litro' ? 'L' : bestSupplier.unidad}`
            : undefined,
        };
      });
      const totalEstUSD = Number(
        items.reduce((acc, it) => acc + it.costoEstimadoUSD, 0).toFixed(2)
      );
      listaComprasSugerida = {
        receta: matchedRecipe.nombre,
        tandas: batchMultiplier,
        items,
        totalEstimadoInsumosUSD: totalEstUSD,
        totalEstimadoInsumosBs: Math.round(totalEstUSD * safeUsd),
      };
    }

    simulacionPreguntaActual = {
      receta: matchedRecipe.nombre,
      tandasMultiplicador: batchMultiplier,
      adicionalesIncluidos: matchedAddOns.map((a) => ({
        nombre: a.nombre,
        costoTotalUSD: Number((a.costoPorcionUSD * batchMultiplier).toFixed(2)),
        costoTotalBs: a.costoPorcionBs * batchMultiplier,
        precioVentaTotalUSD: Number((a.precioVentaUSD * batchMultiplier).toFixed(2)),
        precioVentaTotalBs: a.precioVentaBs * batchMultiplier,
      })),
      costoRecetaBaseUSD: baseCostTotalUSD,
      costoRecetaBaseBs: Math.round(baseCostTotalUSD * safeUsd),
      costoAdicionalesUSD: addOnsCostUSD,
      costoAdicionalesBs: addOnsCostBs,
      costoTotalCombinadoUSD: costoCombinadoUSD,
      costoTotalCombinadoBs: costoCombinadoBs,
      precioCatalogoCombinadoUSD,
      precioCatalogoCombinadoBs,
      gananciaCatalogoCombinadaUSD: gananciaCombinadaUSD,
      gananciaCatalogoCombinadaBs: Math.round(gananciaCombinadaUSD * safeUsd),
      margenCatalogoCombinadoPct: margenCombinadoPct,
      simulacionPrecioConsultado: customWholePriceProjection,
      proyeccionesPorPedazos: dynamicSliceProjections.length > 0 ? dynamicSliceProjections : undefined,
      listaComprasSugerida,
    };
  }

  const currentMonthPrefix = todayDate.slice(0, 7);

  return {
    modoContexto: hasIdentifiedCandidates ? ('busqueda_dirigida' as const) : ('resumen_mensual' as const),
    candidatosDetectados: {
      recetas: matchedRecipesList.map((r) => r.nombre),
      insumos: Array.from(matchedProductKeysSet),
      proveedores: matchedSupplierNames,
      catalogo: matchedCatalog.map((c) => c.nombre),
    },
    fechaHoy: todayDate,
    tasasOficialesBCV: {
      dolarBCV_Bs: safeUsd,
      euroBCV_Bs: safeEur,
      notaConversion:
        'Usa dolarBCV_Bs salvo que el emprendedor pida explícitamente Euro BCV.',
    },
    simulacionPreguntaActual,
    recetas: recipesSummary,
    ...(hasIdentifiedCandidates
      ? {}
      : { recetasDisponiblesNombres: recalculatedRecipes.map((r) => r.nombre) }),
    catalogoProductos: matchedCatalog.map((c) => ({
      nombre: c.nombre,
      precioUSD: c.precioSugeridoUSD,
      precioBsUSD_BCV: Math.round((c.precioSugeridoUSD || 0) * safeUsd),
    })),
    adicionalesActivos: activeAddOnsSummary,
    comparativaProveedores,
    resumenProveedores,
    preciosObservadosPorProveedor,
    historialComprasRecientes,
    resumenFinanciero: {
      mesActual: currentMonthPrefix,
      ventasHoy: businessData.ventasHoy,
      ventasAyer: businessData.ventasAyer,
      ventasSemana: businessData.ventasSemana,
      ventasMes: businessData.ventasMes,
      topProductosMes: businessData.topProductosMes,
      gastosMes: businessData.gastosMes,
      deudores: businessData.deudores,
    },
    rentabilidadNegocio: hasIdentifiedCandidates
      ? undefined
      : {
          rankingRentabilidadTop5: businessAnalysis.rankingRentabilidad.slice(0, 5),
          menosRentable: businessAnalysis.menosRentable,
          promedioMargenRecetasPct: businessAnalysis.promedioMargenRecetasPct,
          dondeSeFueElDinero: businessAnalysis.dondeSeFueElDinero,
          tendencias5InsumosClave: businessAnalysis.tendencias5InsumosClave,
          alertas: businessAnalysis.alertas,
        },
  };
}

export interface TelegramQueryInput {
  chatId: string;
  question: string;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  catalog: ProductCatalogItem[];
  addOns?: AddOn[];
  sales: Sale[];
  debts?: CustomerDebt[];
  debtsSynced?: boolean;
  usdRate: number;
  eurRate: number;
  detectedIntent?: AdvisorIntentResult;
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

/**
 * Fast, zero-AI direct responder for deterministic DB lookups:
 * BCV rate, monthly sales/expenses summary, direct expense/ingredient cost,
 * and recipe/portion-cut cost calculations.
 */
export function tryAnswerTelegramQueryDirectlyFromDb(params: TelegramQueryInput): string | null {
  const {
    chatId,
    question,
    expenses,
    observedPrices = [],
    recipes,
    catalog,
    addOns = [],
    sales,
    debts = [],
    debtsSynced = false,
    usdRate,
    eurRate,
    detectedIntent,
  } = params;
  const normQ = normalizeText(question);
  if (!normQ) return null;

  if (
    detectedIntent &&
    (detectedIntent.intencion === 'consulta_insumo' ||
      detectedIntent.intencion === 'nueva_receta' ||
      detectedIntent.intencion === 'conviene_esta_compra' ||
      detectedIntent.intencion === 'anotar_precio_proveedor' ||
      detectedIntent.intencion === 'analisis_negocio' ||
      detectedIntent.intencion === 'ayuda' ||
      detectedIntent.intencion === 'otro' ||
      (detectedIntent.intencion === 'presupuesto_pedido' &&
        ((detectedIntent.ingredientes && detectedIntent.ingredientes.length > 0) ||
          (detectedIntent.adicionales && detectedIntent.adicionales.length > 0))))
  ) {
    return null;
  }

  // Let Gemini draft answers for shopping lists, strategy advice, add-on combinations, or conversational follow-ups
  const activeAddonMentioned = addOns.some(
    (a) => a.activo && a.nombre.trim() && normQ.includes(normalizeText(a.nombre))
  );
  const needsAiReasoning =
    activeAddonMentioned ||
    /\b(lista\s+de|supermercado|que\s+lleva|sugiereme|recomiendame|idea|ideas|estrategia|porque|por\s+que|como\s+hago|preparo|hornear|bazar|ganar\s+mas|mejorar|subir\s+margen)\b/.test(
      normQ
    ) ||
    /^(?:y\s+|pero\s+|entonces\s+)/.test(normQ);

  if (needsAiReasoning) return null;

  const todayDate = getCaracasTodayDate();
  const followUpState = getChatFollowUpState(chatId);
  const snapshot = buildAdvisorContextSnapshot({
    recipes,
    expenses,
    observedPrices,
    catalog,
    addOns,
    sales,
    debts,
    debtsSynced,
    usdRate,
    eurRate,
    todayDate,
    question,
    followUpState,
    detectedIntent,
  });

  const directHtml = buildLocalAdvisorFallbackReply({
    question,
    expenses,
    observedPrices,
    recipes,
    snapshot,
    followUpState,
    isDirectFastPath: true,
  });

  if (!directHtml) return null;
  pushChatHistory(chatId, question, directHtml);
  return directHtml;
}

export async function answerTelegramQueryWithGemini(params: TelegramQueryInput): Promise<string> {
  const {
    chatId,
    question,
    recipes,
    expenses,
    observedPrices = [],
    catalog,
    addOns = [],
    sales,
    debts = [],
    debtsSynced = false,
    usdRate,
    eurRate,
    detectedIntent,
  } = params;
  const todayDate = getCaracasTodayDate();
  const followUpState = getChatFollowUpState(chatId);
  const snapshot = buildAdvisorContextSnapshot({
    recipes,
    expenses,
    observedPrices,
    catalog,
    addOns,
    sales,
    debts,
    debtsSynced,
    usdRate,
    eurRate,
    todayDate,
    question,
    followUpState,
    detectedIntent,
  });

  const directFastReply = tryAnswerTelegramQueryDirectlyFromDb(params);
  if (directFastReply) {
    return directFastReply;
  }

  const history = getRecentChatHistory(chatId);
  const followUpLine = followUpState
    ? `Contexto activo del chat: ${[
        followUpState.lastIntent ? `tema=${followUpState.lastIntent}` : '',
        followUpState.lastReceta ? `receta=${followUpState.lastReceta}` : '',
        followUpState.lastProducto ? `insumo=${followUpState.lastProducto}` : '',
        followUpState.lastAdicionales?.length
          ? `adicionales=${followUpState.lastAdicionales.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' · ')}\n`
    : '';
  const historyBlock =
    history.length > 0 || followUpLine
      ? `\n${followUpLine}${
          history.length > 0
            ? `Historial reciente en Telegram:\n${history
                .map((h) => `${h.role === 'user' ? 'Dueño' : 'Asesor'}: ${h.text}`)
                .join('\n')}\n`
            : ''
        }`
      : '';

  const bcvFormatted = snapshot.tasasOficialesBCV.dolarBCV_Bs.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const systemInstruction = `Eres el ASESOR ADMINISTRATIVO INTERNO de "Canelia" (pastelería artesanal venezolana) dentro de Telegram.
Quien te escribe es el propio dueño/emprendedor de Canelia revisando la administración de su negocio (uso privado).

PERSONALIDAD Y TONO:
- Consultor de confianza venezolano: directo, franco, criollo y práctico. Habla de TÚ a TÚ ("te conviene", "estás dejando margen corto ahí", "ese proveedor te salió más caro").
- CERO lenguaje de marketing ni atención al cliente: JAMÁS digas "estimado cliente", "con gusto le atendemos", "nuestros deliciosos productos".
- Puedes mostrar TODA la data interna (costos reales, márgenes, ganancias, proveedores, deudores) sin restricciones.

ARQUITECTURA OBLIGATORIA (CERO CÁLCULOS DEL MODELO):
- Tú SOLO interpretas el mensaje del dueño y redactas la respuesta usando los números YA CERRADOS en el bloque JSON.
- PROHIBIDO calcular, sumar, restar, multiplicar, dividir, estimar ni inventar cifras por tu cuenta.
- Usa directamente los bloques precalculados:
  • "simulacionPreguntaActual" (si viene presente: ya trae cortes por pedazos, precio consultado, receta + adicionales combinados, tandas y lista de compras).
  • "recetas" (costos exactos del motor, "divisionPorPedazos" y "opcionesPrecio").
  • "comparativaProveedores" y "resumenProveedores" (precios unitarios normalizados, ahorros y tendencia 90 días).
  • "preciosObservadosPorProveedor" (precios anotados SIN compra; esCompraReal=false: sirven como referencia para comparar o informar qué cuesta algo en un comercio, pero NUNCA son gastos reales ni costos de producción).
  • "resumenFinanciero" (ventas hoy/ayer/semana/mes, gastos del mes, top productos y deudores reales).
  • "rentabilidadNegocio" (ranking de rentabilidad, adónde se fue el dinero, tendencia de insumos clave y alertas).
- Si falta un dato (un insumo sin compras registradas, un tamaño/corte no simulado, deudores sin sincronizar), dilo con claridad y franqueza; nunca rellenes ni estimes cifras faltantes.

FORMATO Y REGLAS PRÁCTICAS:
1. CONCISIÓN (MÁX 6 LÍNEAS): Ve al grano en máximo 6 líneas claras (solo puedes pasar de 6 líneas si te piden explícitamente una lista detallada de ingredientes/compras o desglose línea por línea).
2. TELEGRAM HTML ESTRICTO: Usa SOLO <b>, <i>, <code> y viñetas "•". NUNCA uses Markdown (**negrita**, ### títulos, ni tablas con |).
3. MONEDA: Muestra dólares ($) y bolívares a Dólar BCV (${bcvFormatted} Bs/$) ya presentes en el JSON, salvo que el dueño pida explícitamente Euro BCV.
4. ADICIONALES ACTIVOS: Solo existen los listados en "adicionalesActivos" [${snapshot.adicionalesActivos.map((a) => a.nombre).join(', ') || 'ninguno'}]. Nunca inventes otros.
5. EMPAQUE: Canelia entrega en Domo Alta Visión (o el empaque propio de cada receta); nunca menciones ni agregues base de anime.
6. REGISTROS: Si el dueño pide anotar un gasto o pedido pero cayó aquí como consulta, dile en 1 línea que envíe la foto de la factura o lo escriba/dicte directo (ej. "Gasté 1500 Bs en harina en Saturno").`;

  const intentContext = params.detectedIntent
    ? `\nIntención clasificada: ${JSON.stringify(params.detectedIntent)}\n`
    : '';

  const snapshotJson = JSON.stringify(snapshot);
  console.log('[TelegramAdvisor B0] Contexto exacto preparado para Gemini:', {
    modo: snapshot.modoContexto,
    candidatos: snapshot.candidatosDetectados,
    recetasCompletas: snapshot.recetas.length,
    compras90Dias: snapshot.historialComprasRecientes.length,
    comparativas: snapshot.comparativaProveedores.length,
    observados: snapshot.preciosObservadosPorProveedor.reduce((s, g) => s + g.productos.length, 0),
    catalogo: snapshot.catalogoProductos.length,
    adicionales: snapshot.adicionalesActivos.length,
    contextChars: snapshotJson.length,
  });

  const prompt = `${historyBlock}${intentContext}
Bloque numérico cerrado de Canelia (${todayDate}) — ÚNICA FUENTE DE VERDAD:
${snapshotJson}

Consulta del dueño en Telegram:
"${question.trim()}"`;

  const isFatalAuthError = (err: any): boolean => {
    const msg = String(err?.message || err || '').toLowerCase();
    return (
      msg.includes('api_key_invalid') ||
      msg.includes('api key not valid') ||
      msg.includes('permission_denied') ||
      msg.includes('401') ||
      msg.includes('403')
    );
  };

  const ai = getAI();
  let response: any;
  let lastErr: any;

  const attempts: Array<{ model: string; useThinking: boolean; timeoutMs: number; delayMs: number }> = [
    { model: 'gemini-4-hydrogen', useThinking: true, timeoutMs: 5500, delayMs: 0 },
    { model: 'gemini-3.5-flash-lite', useThinking: false, timeoutMs: 3200, delayMs: 150 },
  ];

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      response = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: prompt,
          config: {
            systemInstruction,
            ...(attempt.useThinking
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
        attempt.timeoutMs,
        attempt.model
      );
      if ((response?.text || '').trim()) break;
    } catch (err: any) {
      lastErr = err;
      console.warn(
        `[Telegram Advisor] Model ${attempt.model} (thinking=${attempt.useThinking}) failed:`,
        err?.message || err
      );
      if (isFatalAuthError(err)) {
        break;
      }
    }
  }

  const rawAnswer = (response?.text || '').trim();
  if (!rawAnswer) {
    const localFallback = buildLocalAdvisorFallbackReply({
      question,
      expenses,
      observedPrices,
      recipes,
      snapshot,
      followUpState,
      isDirectFastPath: false,
    });
    if (localFallback) {
      pushChatHistory(chatId, question, localFallback);
      return localFallback;
    }
    throw lastErr || new Error('No se obtuvo respuesta del asistente.');
  }

  const sanitized = sanitizeTelegramHtmlResponse(rawAnswer);
  pushChatHistory(chatId, question, sanitized);
  return sanitized;
}

interface ParsedCompareCandidate {
  raw: string;
  nameTokens: string[];
  label: string;
  storeHint?: string;
  presentationHint: string;
  totalUSD: number;
  originalMoneyLabel: string;
  baseUnit: 'g' | 'ml' | 'unidad';
  amountInBaseUnit: number;
  refUnit: 'kg' | 'L' | 'unidad';
  unitRefUSD: number;
}

function detectKnownStoreHint(rawText: string): string | undefined {
  const n = normalizeText(rawText);
  if (/\bsaturno\b/.test(n)) return 'Saturno';
  if (/\bmaraplus\b/.test(n)) return 'Maraplus';
  if (/\bfamilia\b/.test(n)) return 'Familia';
  if (/\b(?:de\s*candido|decandido)\b/.test(n)) return 'De Candido';
  if (/\bcanta\s*claro\b/.test(n)) return 'Canta Claro';
  if (/\bmundo\s*dulce\b/.test(n)) return 'Mundo Dulce';
  if (/\bfarmatodo\b/.test(n)) return 'Farmatodo';
  if (/\bmakro\b/.test(n)) return 'Makro';
  if (/\bolano\b/.test(n)) return 'Olano';
  if (/\bclary\b/.test(n)) return 'Clary';
  return undefined;
}

function parseComparisonCandidate(
  segment: string,
  usdRate: number,
  fallbackNameTokens?: string[]
): ParsedCompareCandidate | null {
  const cleanSeg = segment.replace(/(\d),(\d)/g, '$1.$2').trim();
  if (!cleanSeg || cleanSeg.length < 4) return null;

  const bsMatch = cleanSeg.match(/(\d+(?:\.\d+)?)\s*(?:bs|bolivares|bsf)\b/i);
  const usdMatch =
    cleanSeg.match(/\$\s*(\d+(?:\.\d+)?)/) ||
    cleanSeg.match(/(\d+(?:\.\d+)?)\s*(?:\$|(?:usd|dolares?|dolar)\b)/i);

  let totalUSD = 0;
  let originalMoneyLabel = '';
  let textWithoutPrice = cleanSeg;

  if (bsMatch && bsMatch[1]) {
    const bs = parseFloat(bsMatch[1]);
    if (bs > 0 && usdRate > 0) {
      totalUSD = bs / usdRate;
      originalMoneyLabel = `${formatVeNum(bs, 0)} Bs ($${formatVeNum(totalUSD)})`;
      textWithoutPrice = cleanSeg.replace(bsMatch[0], ' ');
    }
  } else if (usdMatch && usdMatch[1]) {
    const usd = parseFloat(usdMatch[1]);
    if (usd > 0) {
      totalUSD = usd;
      originalMoneyLabel = `$${formatVeNum(usd)}`;
      textWithoutPrice = cleanSeg.replace(usdMatch[0], ' ');
    }
  } else {
    const trailingNum = cleanSeg.match(/\b(\d+(?:\.\d+)?)\s*$/);
    if (trailingNum && trailingNum[1]) {
      const val = parseFloat(trailingNum[1]);
      if (val > 0 && val < 500) {
        totalUSD = val;
        originalMoneyLabel = `$${formatVeNum(val)}`;
        textWithoutPrice = cleanSeg.slice(0, cleanSeg.length - trailingNum[0].length);
      }
    }
  }

  if (totalUSD <= 0) return null;

  const storeHint = detectKnownStoreHint(cleanSeg);
  const lower = textWithoutPrice.toLowerCase();
  const isEgg = /\bhuevos?\b/.test(lower);

  let baseUnit: 'g' | 'ml' | 'unidad' = 'unidad';
  let amountInBaseUnit = 1;
  let refUnit: 'kg' | 'L' | 'unidad' = 'unidad';
  let presentationHint = '1 u';
  let textClean = textWithoutPrice;

  const kgM = lower.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kilogramos?)\b/);
  const gM = lower.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|gramos?)\b/);
  const lM = lower.match(/(\d+(?:\.\d+)?)\s*(?:l|litros?)\b/);
  const mlM = lower.match(/(\d+(?:\.\d+)?)\s*(?:ml|mililitros?)\b/);
  const cartonM = lower.match(/\b(?:carton|cartones|bandeja)\s*(?:de\s*)?(\d+)?\b/);
  const uM = lower.match(/(\d+)\s*(?:huevos?|unidades?|u|unid\.?|paquetes?)\b/);

  if (isEgg) {
    baseUnit = 'unidad';
    refUnit = 'unidad';
    const isMedio = /\bmedio\s+carton\b/.test(lower);
    const count = uM?.[1]
      ? parseInt(uM[1], 10)
      : isMedio
      ? 15
      : cartonM
      ? parseInt(cartonM[1] || '30', 10)
      : 30;
    amountInBaseUnit = count > 0 ? count : 30;
    presentationHint = `${amountInBaseUnit} huevos`;
    if (uM) textClean = textClean.replace(uM[0], ' ');
  } else if (kgM && kgM[1]) {
    baseUnit = 'g';
    refUnit = 'kg';
    const kgVal = parseFloat(kgM[1]);
    amountInBaseUnit = kgVal * 1000;
    presentationHint = `${kgM[1]} kg`;
    textClean = textClean.replace(kgM[0], ' ');
  } else if (gM && gM[1]) {
    baseUnit = 'g';
    refUnit = 'kg';
    amountInBaseUnit = parseFloat(gM[1]);
    presentationHint = `${gM[1]} g`;
    textClean = textClean.replace(gM[0], ' ');
  } else if (lM && lM[1]) {
    baseUnit = 'ml';
    refUnit = 'L';
    amountInBaseUnit = parseFloat(lM[1]) * 1000;
    presentationHint = `${lM[1]} L`;
    textClean = textClean.replace(lM[0], ' ');
  } else if (mlM && mlM[1]) {
    baseUnit = 'ml';
    refUnit = 'L';
    amountInBaseUnit = parseFloat(mlM[1]);
    presentationHint = `${mlM[1]} ml`;
    textClean = textClean.replace(mlM[0], ' ');
  } else if (uM && uM[1]) {
    baseUnit = 'unidad';
    refUnit = 'unidad';
    amountInBaseUnit = parseInt(uM[1], 10) || 1;
    presentationHint = `${amountInBaseUnit} u`;
    textClean = textClean.replace(uM[0], ' ');
  } else if (/\bharina\b/.test(lower)) {
    baseUnit = 'g';
    refUnit = 'kg';
    amountInBaseUnit = 900;
    presentationHint = '900 g';
  } else if (/\bazucar\b/.test(lower)) {
    baseUnit = 'g';
    refUnit = 'kg';
    amountInBaseUnit = 1000;
    presentationHint = '1 kg';
  }

  if (amountInBaseUnit <= 0) amountInBaseUnit = 1;
  const multiplier = refUnit === 'unidad' ? 1 : 1000;
  const unitRefUSD = (totalUSD / amountInBaseUnit) * multiplier;

  const ignoreWords = new Set([
    'compara', 'comparar', 'comparame', 'comparacion', 'comparativa', 'precios', 'precio',
    'contra', 'con', 'mis', 'gastos', 'insumos', 'recetas', 'en', 'de', 'del', 'la', 'el',
    'los', 'las', 'un', 'una', 'unos', 'unas', 'por', 'para', 'saturno', 'maraplus', 'familia',
    'candido', 'decandido', 'canta', 'claro', 'olano', 'clary', 'bcv', 'dolar', 'dolares',
    'farmatodo', 'makro', 'mundo', 'dulce', 'este', 'esta', 'estos', 'estas',
  ]);

  let tokens = normalizeText(textClean)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !ignoreWords.has(w) && !/^\d+$/.test(w));

  if (isEgg && !tokens.some((t) => t.startsWith('huevo'))) {
    tokens.unshift('huevos');
  }

  if (tokens.length === 0 && fallbackNameTokens && fallbackNameTokens.length > 0) {
    tokens = [...fallbackNameTokens];
  }

  if (tokens.length === 0) return null;

  return {
    raw: segment.trim(),
    nameTokens: tokens,
    label: tokens.join(' '),
    storeHint,
    presentationHint,
    totalUSD,
    originalMoneyLabel,
    baseUnit,
    amountInBaseUnit,
    refUnit,
    unitRefUSD,
  };
}

function tryDirectComparisonFallback(params: {
  question: string;
  expenses: ExpenseItem[];
  snapshotRecipes?: ReturnType<typeof buildAdvisorContextSnapshot>['recetas'];
  safeUsd: number;
}): string | null {
  const { question, expenses, snapshotRecipes = [], safeUsd } = params;
  const normQ = normalizeText(question);
  if (!/\b(compara|comparar|comparame|comparacion|comparativa|vs|versus)\b/.test(normQ)) {
    return null;
  }

  const protectedText = question
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(
      /^(?:compara(?:r|me)?\s+(?:estos\s+precios\s+contra\s+mis\s+gastos\s+registrados(?:\s*,?\s*proveedores(?:\s+y\s+recetas)?)?\s*:?\s*)?)/i,
      ''
    );

  const parts = protectedText.split(/(\n+|,|;|\bvs\.?\b|\bversus\b|\bcontra\b)/i);
  const candidates: ParsedCompareCandidate[] = [];
  let lastNameTokens: string[] | undefined;
  let lastSepWasVs = false;

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/^(?:\n+|,|;|vs\.?|versus|contra)$/i.test(trimmed)) {
      lastSepWasVs = /^(?:vs\.?|versus|contra)$/i.test(trimmed);
      if (!lastSepWasVs) {
        lastNameTokens = undefined;
      }
      continue;
    }
    const parsed = parseComparisonCandidate(trimmed, safeUsd, lastSepWasVs ? lastNameTokens : undefined);
    if (parsed) {
      candidates.push(parsed);
      lastNameTokens = parsed.nameTokens;
    }
    lastSepWasVs = false;
  }

  const findExpenseMatches = (searchTokens: string[]) => {
    const fuzzyCand = searchTokens.map(normalizeFuzzyToken);
    const wantsAnime = searchTokens.some((t) => t.includes('anime'));
    return expenses
      .filter(
        (e) =>
          e.tipo === 'reabastecimiento' &&
          (wantsAnime || !/\banime\b/.test(normalizeText(e.nombre || '')))
      )
      .map((exp) => {
        const expWords = normalizeText(exp.nombre).split(/\s+/).filter(Boolean);
        let hits = 0;
        for (let i = 0; i < searchTokens.length; i++) {
          const t = searchTokens[i];
          const ft = fuzzyCand[i];
          if (
            expWords.some((w) => {
              const fw = normalizeFuzzyToken(w);
              return (
                w === t ||
                (t.length >= 4 && w.startsWith(t)) ||
                (ft.length >= 4 && fw.startsWith(ft))
              );
            })
          ) {
            hits++;
          }
        }
        return { exp, hits, analysis: analyzeExpenseUnitCost(exp) };
      })
      .filter((m) => m.hits > 0 && m.analysis && m.analysis.unitReferenceCostUSD > 0)
      .sort((a, b) => {
        if (b.hits !== a.hits) return b.hits - a.hits;
        return a.analysis!.unitReferenceCostUSD - b.analysis!.unitReferenceCostUSD;
      });
  };

  if (candidates.length === 0) {
    const queryTokens = tokenizeAdvisorQuery(question);
    if (queryTokens.length === 0) return null;

    const dbMatches = findExpenseMatches(queryTokens);
    if (dbMatches.length === 0) return null;

    const topHits = dbMatches[0].hits;
    const focused = dbMatches.filter((m) => m.hits === topHits).slice(0, 4);
    const lines: string[] = [
      `⚖️ <b>Comparativa (${escapeTelegramHtml(queryTokens.join(' ').toUpperCase())})</b> · BCV ${formatVeNum(safeUsd)} Bs/$:`,
    ];

    focused.forEach((m, idx) => {
      const a = m.analysis!;
      const bsUnit = Math.round(a.unitReferenceCostUSD * safeUsd);
      const badge = idx === 0 ? '🏆 ' : '• ';
      const prov = m.exp.proveedor ? ` • ${escapeTelegramHtml(m.exp.proveedor)}` : '';
      lines.push(
        `${badge}<b>$${formatVeNum(a.unitReferenceCostUSD)}/${escapeTelegramHtml(a.unitReferenceLabel)}</b> (${formatVeNum(bsUnit, 0)} Bs)${prov} (${escapeTelegramHtml(m.exp.fecha)})`
      );
    });

    if (
      focused.length >= 2 &&
      focused[0].analysis!.unitReferenceLabel === focused[1].analysis!.unitReferenceLabel
    ) {
      const best = focused[0].analysis!.unitReferenceCostUSD;
      const second = focused[1].analysis!.unitReferenceCostUSD;
      const pct = second > 0 ? ((second - best) / second) * 100 : 0;
      lines.push(
        `✅ Te conviene la primera: ahorras <b>${pct.toFixed(1)}%</b> ($${formatVeNum(second - best)}/${focused[0].analysis!.unitReferenceLabel}).`
      );
    }

    return lines.slice(0, 6).join('\n').trim();
  }

  const lines: string[] = [
    `⚖️ <b>Comparativa directa vs. tus gastos</b> <i>(BCV: ${formatVeNum(safeUsd)} Bs/$)</i>:`,
  ];

  for (const cand of candidates.slice(0, 8)) {
    const matches = findExpenseMatches(cand.nameTokens);
    const candUnitStr = `$${formatVeNum(cand.unitRefUSD)}/${cand.refUnit}`;
    const storeTag = cand.storeHint ? ` · ${escapeTelegramHtml(cand.storeHint)}` : '';
    lines.push(
      `\n• <b>${escapeTelegramHtml(cand.label.toUpperCase())}</b> (${escapeTelegramHtml(cand.presentationHint)}${storeTag}) → <b>${cand.originalMoneyLabel}</b> (<b>${candUnitStr}</b>)`
    );

    const sameUnitMatches = matches.filter((m) => m.analysis!.unitReferenceLabel === cand.refUnit);
    const bestMatch = sameUnitMatches[0] || matches[0];

    if (!bestMatch || !bestMatch.analysis) {
      lines.push(`   <i>No tengo compra en la misma unidad para comparar exacto.</i>`);
      continue;
    }

    const refCost = bestMatch.analysis.unitReferenceCostUSD;
    const provLabel = bestMatch.exp.proveedor
      ? ` (${escapeTelegramHtml(bestMatch.exp.proveedor)}, ${escapeTelegramHtml(bestMatch.exp.fecha)})`
      : ` (${escapeTelegramHtml(bestMatch.exp.fecha)})`;

    if (bestMatch.analysis.unitReferenceLabel === cand.refUnit) {
      const diff = cand.unitRefUSD - refCost;
      const pct = refCost > 0 ? Math.abs((diff / refCost) * 100) : 0;
      const diffBs = Math.round(Math.abs(diff) * safeUsd);
      const verdict =
        Math.abs(diff) < 0.01
          ? `🟰 Empate frente a`
          : diff < 0
          ? `✅ <b>-${pct.toFixed(1)}% más barato</b> (-$${formatVeNum(Math.abs(diff))}/${cand.refUnit} · -${formatVeNum(diffBs, 0)} Bs) vs.`
          : `⚠️ <b>+${pct.toFixed(1)}% más caro</b> (+$${formatVeNum(diff)}/${cand.refUnit} · +${formatVeNum(diffBs, 0)} Bs) vs.`;

      lines.push(
        `   ${verdict} <b>${escapeTelegramHtml(bestMatch.exp.nombre)}</b>${provLabel}: <b>$${formatVeNum(refCost)}/${bestMatch.analysis.unitReferenceLabel}</b>`
      );

      if (diff < -0.02 && snapshotRecipes.length > 0) {
        const fuzzyCand = cand.nameTokens.map(normalizeFuzzyToken);
        const affected = snapshotRecipes.filter((rec) =>
          (rec.ingredientes || []).some((ing) => {
            const ingWords = normalizeText(ing.nombre).split(/\s+/).filter(Boolean);
            return cand.nameTokens.some((t, idx) =>
              ingWords.some(
                (w) =>
                  w === t ||
                  (t.length >= 4 && w.startsWith(t)) ||
                  (fuzzyCand[idx].length >= 4 && normalizeFuzzyToken(w).startsWith(fuzzyCand[idx]))
              )
            );
          })
        );
        if (affected.length > 0) {
          lines.push(
            `   🎂 Aplica en: <i>${escapeTelegramHtml(affected.slice(0, 3).map((r) => r.nombre).join(', '))}</i>`
          );
        }
      }
    } else {
      lines.push(
        `   📌 Ref. registrada: <b>${escapeTelegramHtml(bestMatch.exp.nombre)}</b>${provLabel} a <b>$${formatVeNum(refCost)}/${bestMatch.analysis.unitReferenceLabel}</b>`
      );
    }
  }

  if (candidates.length >= 2) {
    const first = candidates[0];
    const sameGroup = candidates.filter(
      (c) => c.refUnit === first.refUnit && c.nameTokens[0] === first.nameTokens[0]
    );
    if (sameGroup.length >= 2) {
      const sorted = [...sameGroup].sort((a, b) => a.unitRefUSD - b.unitRefUSD);
      const win = sorted[0];
      const lose = sorted[sorted.length - 1];
      const diff = lose.unitRefUSD - win.unitRefUSD;
      const pct = lose.unitRefUSD > 0 ? (diff / lose.unitRefUSD) * 100 : 0;
      if (diff > 0.01) {
        const winTag = `${win.presentationHint}${win.storeHint ? ` (${win.storeHint})` : ''}`;
        const loseTag = `${lose.presentationHint}${lose.storeHint ? ` (${lose.storeHint})` : ''}`;
        lines.push(
          `\n🏆 <b>Ganador:</b> ${escapeTelegramHtml(winTag)} a <b>$${formatVeNum(win.unitRefUSD)}/${win.refUnit}</b> — ahorras <b>${pct.toFixed(1)}%</b> ($${formatVeNum(diff)}/${win.refUnit}) frente a ${escapeTelegramHtml(loseTag)}.`
        );
      }
    }
  }

  return lines.join('\n').trim();
}

function buildLocalAdvisorFallbackReply(params: {
  question: string;
  expenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  recipes: Recipe[];
  snapshot: ReturnType<typeof buildAdvisorContextSnapshot>;
  followUpState?: AdvisorFollowUpState;
  isDirectFastPath?: boolean;
}): string | null {
  const { question, expenses, observedPrices = [], snapshot, followUpState, isDirectFastPath = false } = params;
  const normQ = normalizeText(question);
  const safeUsd = snapshot.tasasOficialesBCV.dolarBCV_Bs;
  const safeEur = snapshot.tasasOficialesBCV.euroBCV_Bs;
  const tokens = tokenizeAdvisorQuery(question);
  const fuzzyTokens = tokens.map(normalizeFuzzyToken).filter((t) => t.length >= 3);

  // 0. Deterministic comparison engine
  const compHtml = tryDirectComparisonFallback({
    question,
    expenses,
    snapshotRecipes: snapshot.recetas,
    safeUsd,
  });
  if (compHtml) {
    return compHtml;
  }

  // 0b. Pre-computed simulation fallback (useful if Gemini times out on follow-up slice/addon questions)
  if (!isDirectFastPath && snapshot.simulacionPreguntaActual) {
    const sim = snapshot.simulacionPreguntaActual;
    const lines: string[] = [
      `🎂 <b>${escapeTelegramHtml(sim.receta)}</b>${sim.tandasMultiplicador > 1 ? ` (x${sim.tandasMultiplicador})` : ''}:`,
      `• Costo base: <b>$${formatVeNum(sim.costoRecetaBaseUSD)}</b> (<code>${formatVeNum(sim.costoRecetaBaseBs, 0)} Bs</code>)`,
    ];
    if (sim.adicionalesIncluidos?.length > 0) {
      const adNames = sim.adicionalesIncluidos.map((a: any) => a.nombre).join(', ');
      lines.push(
        `• Con ${escapeTelegramHtml(adNames)}: costo total <b>$${formatVeNum(sim.costoTotalCombinadoUSD)}</b> · sugerido <b>$${formatVeNum(sim.precioCatalogoCombinadoUSD)}</b> (${formatVeNum(sim.precioCatalogoCombinadoBs, 0)} Bs, margen ${sim.margenCatalogoCombinadoPct}%)`
      );
    } else if (sim.precioCatalogoCombinadoUSD > 0) {
      lines.push(
        `• Catálogo: <b>$${formatVeNum(sim.precioCatalogoCombinadoUSD)}</b> (<code>${formatVeNum(sim.precioCatalogoCombinadoBs, 0)} Bs</code>) · ganancia $${formatVeNum(sim.gananciaCatalogoCombinadaUSD)} (${sim.margenCatalogoCombinadoPct}%)`
      );
    }
    if (sim.simulacionPrecioConsultado) {
      const p = sim.simulacionPrecioConsultado;
      lines.push(
        `• A <b>$${formatVeNum(p.precioUnitarioUSD)}</b> c/u: ingreso $${formatVeNum(p.ingresoTotalUSD)} · ganancia <b>$${formatVeNum(p.gananciaNetaUSD)}</b> (${p.margenRealPct}%)`
      );
    }
    if (Array.isArray(sim.proyeccionesPorPedazos) && sim.proyeccionesPorPedazos.length > 0) {
      for (const row of sim.proyeccionesPorPedazos.slice(0, 3)) {
        lines.push(
          `• ${escapeTelegramHtml(row.opcion)}: <b>$${formatVeNum(row.precioPedazoUSD)}</b> c/u (${formatVeNum(row.precioPedazoBs, 0)} Bs · margen ${row.margenRealPct}%)`
        );
      }
    }
    return lines.slice(0, 6).join('\n');
  }

  // 1. Exchange rate query
  if (tokens.length === 0 && /\b(tasa|bcv|dolar|euro)\b/.test(normQ)) {
    return (
      `💱 <b>Tasas oficiales BCV (${escapeTelegramHtml(snapshot.fechaHoy)}):</b>\n` +
      `• <b>Dólar BCV:</b> <code>${formatVeNum(safeUsd)} Bs/$</code>\n` +
      `• <b>Euro BCV:</b> <code>${formatVeNum(safeEur)} Bs/€</code>`
    );
  }

  // 2. Monthly sales / expenses summary
  if (tokens.length === 0 && /\b(vendi|vendido|ventas|gastado|gastos|resumen|mes)\b/.test(normQ)) {
    const m = snapshot.resumenFinanciero.ventasMes;
    const g = snapshot.resumenFinanciero.gastosMes;
    return (
      `📊 <b>Resumen de ${escapeTelegramHtml(snapshot.resumenFinanciero.mesActual)}:</b>\n` +
      `• <b>Ventas (${m.pedidos}):</b> $${formatVeNum(m.totalUSD)} (<code>${formatVeNum(m.totalBs, 0)} Bs</code>)\n` +
      `• <b>Gastos (${g.cantidadCompras}):</b> $${formatVeNum(g.totalUSD)}`
    );
  }

  if (fuzzyTokens.length === 0 && !followUpState?.lastReceta) return null;

  const genericFoodWords = new Set([
    'torta', 'tortas', 'tarta', 'tartas', 'pie', 'pay', 'grande', 'pequena', 'bolsa', 'bandeja',
  ]);
  const specificTokens = tokens.filter((t) => !genericFoodWords.has(t));

  const tokenMatchesWords = (words: string[], rawTok: string, fuzzyTok: string): boolean => {
    for (const w of words) {
      if (w === rawTok || (rawTok.length >= 4 && w.startsWith(rawTok))) return true;
      const fw = normalizeFuzzyToken(w);
      if (fuzzyTok && (fw === fuzzyTok || (fuzzyTok.length >= 4 && fw.startsWith(fuzzyTok)))) {
        return true;
      }
    }
    return false;
  };

  const scoreText = (haystack: string): number => {
    const words = normalizeText(haystack).split(/\s+/).filter(Boolean);
    let score = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const fTok = fuzzyTokens[i];
      if (tokenMatchesWords(words, tok, fTok)) {
        score += genericFoodWords.has(tok) ? 1 : 3;
      }
    }
    return score;
  };

  // 3. Match expenses
  const expenseSearchTokens = specificTokens.length > 0 ? specificTokens : tokens;
  const expenseFuzzyTokens = expenseSearchTokens.map(normalizeFuzzyToken);
  const matchedExpenses =
    expenseSearchTokens.length > 0
      ? expenses
          .map((exp) => {
            const words = normalizeText(`${exp.nombre} ${exp.proveedor || ''} ${exp.pesoOContenido || ''}`)
              .split(/\s+/)
              .filter(Boolean);
            let score = 0;
            for (let i = 0; i < expenseSearchTokens.length; i++) {
              if (tokenMatchesWords(words, expenseSearchTokens[i], expenseFuzzyTokens[i])) {
                score += 3;
              }
            }
            return {
              exp,
              score,
              analysis: analyzeExpenseUnitCost(exp),
            };
          })
          .filter((m) => m.score > 0)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return String(b.exp.fecha || '').localeCompare(String(a.exp.fecha || ''));
          })
      : [];

  // 4. Match recipes (falls back to followUpState.lastReceta if no direct name token matched)
  const matchedRecipes = snapshot.recetas
    .map((rec) => {
      const nameScore = scoreText(rec.nombre);
      const matchedIngredients = (rec.ingredientes || []).filter((ing) => scoreText(ing.nombre) > 0);
      return {
        rec,
        nameScore,
        matchedIngredients,
      };
    })
    .filter((m) => m.nameScore > 0 || m.matchedIngredients.length > 0)
    .sort((a, b) => b.nameScore - a.nameScore || b.matchedIngredients.length - a.matchedIngredients.length);

  if (matchedExpenses.length === 0 && matchedRecipes.length === 0) {
    // Check observed supplier prices as fallback reference (tagged clearly as sin compra)
    const matchedObserved =
      expenseSearchTokens.length > 0
        ? observedPrices.filter((obs) => {
            const hay = normalizeText(`${obs.nombre} ${obs.proveedor} ${obs.pesoOContenido || ''}`);
            return expenseSearchTokens.some((tok) => hay.includes(tok));
          })
        : [];
    if (matchedObserved.length === 0) {
      return null;
    }
    const obsLines = [`📌 <b>Precios anotados (sin compra):</b>`];
    for (const obs of matchedObserved.slice(0, 4)) {
      const pres = obs.pesoOContenido || `${obs.cantidad} ${obs.unidad}`;
      obsLines.push(
        `• <b>${escapeTelegramHtml(obs.nombre)}</b> (${escapeTelegramHtml(pres)}) en <b>${escapeTelegramHtml(obs.proveedor)}</b>: <b>$${formatVeNum(obs.precioUSD)}</b> (<code>${formatVeNum(obs.precioBs, 0)} Bs</code>) · ${escapeTelegramHtml(obs.fecha)}`
      );
    }
    return obsLines.join('\n').trim();
  }

  const maxRecipeScore = matchedRecipes.length > 0 ? matchedRecipes[0].nameScore : 0;
  const directRecipeMatches =
    maxRecipeScore > 0 ? matchedRecipes.filter((m) => m.nameScore === maxRecipeScore) : [];
  const isSpecificRecipeQuery =
    directRecipeMatches.length > 0 &&
    tokens.some(
      (t) => genericFoodWords.has(t) || /\b(roles|borek|galletas|quesillo|marmoleada|leches)\b/.test(t)
    );

  if (isDirectFastPath && matchedExpenses.length === 0 && !isSpecificRecipeQuery) {
    return null;
  }

  const requestedSliceCounts = extractRequestedSliceCounts(question);
  const customPriceUSD = extractCustomPriceUSD(question, safeUsd);
  const lines: string[] = [];

  if (matchedExpenses.length > 0 && !isSpecificRecipeQuery) {
    lines.push(`🧾 <b>Compras registradas:</b>`);
    const topExpScore = matchedExpenses[0].score;
    const topExpenses = matchedExpenses
      .filter((m) => m.score === topExpScore || matchedExpenses.length <= 3)
      .slice(0, 4);
    for (const { exp, analysis } of topExpenses) {
      const usdStr = `$${formatVeNum(exp.costoUSD)}`;
      const bsStr = `${formatVeNum(exp.costoBs, 0)} Bs`;
      const provStr = exp.proveedor ? ` · ${escapeTelegramHtml(exp.proveedor)}` : '';
      const unitTag =
        analysis && analysis.unitReferenceCostUSD > 0
          ? ` → <b>$${formatVeNum(analysis.unitReferenceCostUSD)}/${escapeTelegramHtml(analysis.unitReferenceLabel)}</b> (${formatVeNum(Math.round(analysis.unitReferenceCostUSD * safeUsd), 0)} Bs)`
          : '';
      lines.push(
        `• <b>${escapeTelegramHtml(exp.nombre)}</b> (${escapeTelegramHtml(exp.fecha)}${provStr}): <b>${usdStr}</b> (${bsStr})${unitTag}`
      );
    }
  }

  const ingredientRecipeMatches = matchedRecipes.filter(
    (m) => m.nameScore === 0 && m.matchedIngredients.length > 0
  );

  if (directRecipeMatches.length > 0) {
    for (const { rec } of directRecipeMatches.slice(0, 2)) {
      lines.push(
        `🎂 <b>${escapeTelegramHtml(rec.nombre)}</b> (${escapeTelegramHtml(rec.rinde)}): costo <b>$${formatVeNum(rec.costoTotalProduccionUSD)}</b> (${formatVeNum(rec.costoTotalBsUSD_BCV, 0)} Bs) · venta <b>$${formatVeNum(rec.precioVentaCatalogoUSD)}</b> (margen ${rec.margenActualPct}%)`
      );

      if (customPriceUSD > 0) {
        const units = rec.porcionesBase > 1 ? rec.porcionesBase : 1;
        const totalIngreso = customPriceUSD * units;
        const ganancia = totalIngreso - rec.costoTotalProduccionUSD;
        const margen = totalIngreso > 0 ? (ganancia / totalIngreso) * 100 : 0;
        const unitBs = Math.round(customPriceUSD * safeUsd);
        lines.push(
          `• A <b>$${formatVeNum(customPriceUSD)}</b> c/u (${formatVeNum(unitBs, 0)} Bs): ingreso $${formatVeNum(totalIngreso)} · ganancia <b>$${formatVeNum(ganancia)}</b> (${margen.toFixed(1)}%)`
        );
      }

      if (requestedSliceCounts.length > 0) {
        for (const n of requestedSliceCounts.slice(0, 2)) {
          const preset = rec.divisionPorPedazos?.find((d) => d.pedazos === n);
          if (preset) {
            lines.push(
              `• En <b>${n} pedazos</b>: costo $${formatVeNum(preset.costoPedazoUSD)} · sug. <b>$${formatVeNum(preset.precioPedazoUSD)}</b> (${formatVeNum(preset.precioPedazoBsUSD_BCV, 0)} Bs, margen ${preset.margenPct}%)`
            );
          } else if (snapshot.simulacionPreguntaActual?.proyeccionesPorPedazos) {
            const simRow = snapshot.simulacionPreguntaActual.proyeccionesPorPedazos.find(
              (r: any) => r.pedazos === n && String(r.opcion || '').includes('50%')
            );
            if (simRow) {
              lines.push(
                `• En <b>${n} pedazos</b>: costo $${formatVeNum(simRow.costoPedazoUSD)} · sug. <b>$${formatVeNum(simRow.precioPedazoUSD)}</b> (${formatVeNum(simRow.precioPedazoBs, 0)} Bs, margen ${simRow.margenRealPct}%)`
              );
            }
          }
        }
      } else if (rec.divisionPorPedazos && rec.divisionPorPedazos.length > 0) {
        const cuts = rec.divisionPorPedazos
          .map((d) => `${d.pedazos}p: $${formatVeNum(d.precioPedazoUSD)}`)
          .join(' · ');
        lines.push(`• Cortes sugeridos: <i>${escapeTelegramHtml(cuts)}</i>`);
      }
    }
  } else if (ingredientRecipeMatches.length > 0) {
    lines.push(`🥣 <b>Uso en tus recetas:</b>`);
    for (const { rec, matchedIngredients } of ingredientRecipeMatches.slice(0, 4)) {
      const ingDesc = matchedIngredients
        .map((i) => `${i.nombre}: ${i.cantidad} ${i.unidad} ($${formatVeNum(i.costoRecetaUSD)})`)
        .join(', ');
      lines.push(`• <b>${escapeTelegramHtml(rec.nombre)}</b>: ${escapeTelegramHtml(ingDesc)}`);
    }
  }

  if (lines.length === 0) return null;

  const output = lines.slice(0, 6).join('\n').trim();
  return output.length > 3950 ? `${output.slice(0, 3900)}…` : output;
}
