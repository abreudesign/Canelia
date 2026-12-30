import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  deleteField,
  getDocs,
  collection,
  runTransaction,
  Firestore,
} from 'firebase/firestore';
import {
  AddOn,
  CostDistributionConfig,
  CustomerDebt,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  Sale,
  SaleItemAddOn,
  Supplier,
  SupplierObservedPrice,
  TelegramExpenseDraft,
} from '../types.js';
import {
  DEFAULT_CATALOG,
  DEFAULT_COST_CONFIG,
  INITIAL_ADDONS,
  INITIAL_EXPENSES,
  INITIAL_RECIPES,
  INITIAL_SUPPLIERS,
} from '../data/initialData.js';
import { calculateAddOnDerivedCost } from './addOns.js';
import {
  findCatalogItem,
  matchActiveAddOnsInText,
  normalizeText,
  ParsedVoiceLine,
  ParsedVoiceSale,
  parseVoiceOrder,
  voiceOrderToDraftSale,
} from './voiceParser.js';
import {
  buildSaleDraftKeyboard,
  formatTelegramConfirmation,
  formatTelegramSaleDraftPreviewHtml,
} from './telegramFormatting.js';
import { getAllUniqueRecipeIngredients, POPULAR_BAKERY_INGREDIENTS } from './recipeCostEngine.js';
import {
  applyConfirmedExpensesToRecipes,
  buildConciseExpenseSummaryNote,
  buildExpenseDraftFromExtraction,
  buildExpenseDraftKeyboard,
  classifyTelegramMessageIntent,
  downloadTelegramImageAsBase64,
  escapeTelegramHtml,
  extractExpensesWithGemini,
  extractSaleOrderWithGemini,
  fetchBcvUsdRateForDateServer,
  formatTelegramExpenseConfirmationHtml,
  formatTelegramExpenseDraftHtml,
  generateShortDraftId,
  getCaracasTodayDate,
  isPriceWatchTelegramMessage,
  selectExpenseDraftAll,
  selectExpenseDraftBakeryOnly,
  TelegramInlineKeyboardMarkup,
  toggleExpenseDraftItem,
} from './serverTelegramExpenses.js';
import {
  answerTelegramQueryWithGemini,
  clearPendingClarification,
  formatNumberedClarificationHtml,
  getChatFollowUpState,
  getPendingClarification,
  getRecentChatHistory,
  handlePendingClarificationTurn,
  hasRecentChatContext,
  PendingClarificationOption,
  pushChatHistory,
  setChatFollowUpState,
  setPendingClarification,
  tryAnswerTelegramQueryDirectlyFromDb,
} from './serverTelegramAdvisor.js';
import {
  extractProductFamilyDisplay,
  extractProductFamilyKey,
  FUZZY_SIMILARITY_THRESHOLD,
  scoreFuzzyProductSimilarity,
} from './fuzzyProductMatcher.js';
import {
  AdvisorIntentResult,
  buildAdvisorClarificationMessage,
  buildAdvisorInternalHelpHtml,
  buildAdvisorOtherMessage,
  buildAnnotateCommandGuideHtml,
  buildBudgetCommandGuideHtml,
  buildCanonicalSizeClarificationOptions,
  buildClarificationInlineKeyboard,
  buildResolvedClarificationDispatch,
  collectCloseRecipeCandidates,
  detectAdvisorIntentWithGemini,
  stripNumberedOptionLines,
} from './serverTelegramAdvisorIntents.js';
import {
  computeOrderBudgetFromFirebase,
  formatOrderBudgetWithGeminiOrFallback,
} from './serverTelegramBudget.js';
import {
  buildNewDraftRecipeFromTelegram,
  computeRecipeCostBreakdown,
  formatNewRecipeDraftWithGeminiOrFallback,
  formatRecipeCostWithGeminiOrFallback,
} from './serverTelegramRecipesAdvisor.js';
import {
  analyzeIngredientQuery,
  analyzeSupplierPriceComparison,
  applyObservedDraftCorrectionWithGemini,
  evaluateAndBuildObservedPrice,
  evaluateSupermarketOffer,
  ExtractedObservedPhotoResult,
  extractObservedPricesFromMultimodal,
  formatIngredientQueryHtml,
  formatObservedPricePreviewHtml,
  formatObservedPriceSavedHtml,
  formatSupplierComparisonHtml,
  formatSupermarketVerdictHtml,
  parseNewSupplierWithGemini,
  parseOfferFallbackFromText,
  PendingObservedDraftCandidate,
} from './serverTelegramPurchasesAdvisor.js';
import {
  computeBusinessAnalysis,
  computeBusinessDataQuery,
  formatBusinessAnalysisWithGeminiOrFallback,
  formatBusinessDataQueryHtml,
} from './serverTelegramInsightsAdvisor.js';
import { resolveTelegramRole } from './serverAssistantAuth.js';
import { loadAssistantUsersConfig } from './serverAssistantStore.js';

export interface ServerTelegramState {
  botToken: string;
  botUsername?: string;
  botName?: string;
  authorizedChatId?: string;
  autoConfirmSale: boolean;
  isConnected: boolean;
  lastUpdateId: number;
  defaultTasa: number;
  sheetsWebhookUrl?: string;
  sheetsAutoSync?: boolean;
  mode: 'idle' | 'polling' | 'webhook';
  webhookUrl?: string;
  webhookError?: string | null;
  pendingUpdateCount?: number;
  lastProcessedAt?: number;
  lastError?: string | null;
}

function buildVenezuelanTranscribePrompt(addOns: AddOn[] = []): string {
  const activeNames = addOns
    .filter((a) => a.activo && a.nombre && a.nombre.trim().length > 0)
    .map((a) => a.nombre.trim());
  const addOnsHint = activeNames.length > 0
    ? `\nAdicionales activos del catálogo que pueden mencionarse en pedidos: ${activeNames.join(', ')}.`
    : '';
  return `Transcribe este audio con máxima exactitud en español venezolano.
El audio es una nota de voz para una pastelería y repostería artesanal llamada Canelia. Puede ser:
1) Anotar un precio visto en el supermercado (sin comprar), ej.: "anota polvo de hornear, un dólar con cero dos, setenta gramos, en Saturno", "vainilla miel quinientos mililitros uno con quince en Saturno", "bicarbonato cero setenta".
2) Un pedido de venta: producto (torta vainilla grande, torta piña pequeña, chocolate, marmoleada, tres leches, quesillo, galletas craqueladas, roles de canela), adicionales/toppings, cliente y monto.${addOnsHint}
3) Un gasto o compra real: insumos, cantidades, pesos/presentaciones (harina 900g, 30 huevos, leche 1L, azúcar, mantequilla, bolsas), proveedor/comercio (Saturno, Farmatodo, Fasto, Maraplus, etc.), método de pago (pago móvil) y monto en Bolívares o dólares.
Conserva fielmente las palabras numéricas, decimales y frases exactas de dinero ("un dólar con dos", "uno con cero dos", "uno punto veinte", "cero setenta", "novecientos sesenta bolívares", "dólares", "bolívares", "ref") y unidades ("gramos", "kilos", "mililitros", "litros"). No inventes ni redondees cifras.
Devuelve exclusivamente el texto transcrito sin comillas, sin encabezados y sin explicaciones adicionales.`;
}

let serverDb: Firestore | null = null;
let hasLoadedFirestoreState = false;
let lastFirestoreLoadAt = 0;
const isServerlessRuntime = Boolean(process.env.VERCEL);

function formatFriendlyGeminiError(err: unknown): string {
  const rawMsg = String((err as any)?.message || err || '');
  const lower = rawMsg.toLowerCase();
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand') || lower.includes('overloaded')) {
    return 'alta demanda temporal en los servidores de IA';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return 'límite temporal de consultas por minuto alcanzado';
  }
  if (lower.includes('api_key') || lower.includes('api key')) {
    return 'clave de Gemini no configurada o inválida en el servidor';
  }
  if (lower.includes('timeout') || lower.includes('aborted') || lower.includes('network')) {
    return 'tiempo de espera agotado al conectar con Telegram o IA';
  }
  return 'error temporal de conexión con el servicio de IA';
}

function getServerDb(): Firestore | null {
  if (serverDb) return serverDb;
  try {
    const currentDir =
      typeof import.meta !== 'undefined' && import.meta.url
        ? path.dirname(fileURLToPath(import.meta.url))
        : process.cwd();
    const candidatePaths = [
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
      path.resolve('.', 'firebase-applet-config.json'),
      path.resolve(currentDir, '../firebase-applet-config.json'),
      path.resolve(currentDir, '../../firebase-applet-config.json'),
    ];
    let firebaseConfig: any = null;
    for (const candidate of candidatePaths) {
      if (fs.existsSync(candidate)) {
        firebaseConfig = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
        break;
      }
    }
    if (!firebaseConfig?.projectId) return null;
    const app = getApps().some((a) => a.name === 'canelia-server')
      ? getApp('canelia-server')
      : initializeApp(firebaseConfig, 'canelia-server');
    serverDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    return serverDb;
  } catch (err) {
    console.warn('[ServerTelegram] Could not initialize Firestore:', err);
    return null;
  }
}

function sanitizeForFirestore<T>(data: T): T {
  if (data === null || data === undefined) {
    return null as any;
  }
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeForFirestore(item)) as any;
  }
  if (typeof data === 'object' && !(data instanceof Date)) {
    const clean: Record<string, any> = {};
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (value !== undefined) {
        clean[key] = sanitizeForFirestore(value);
      }
    }
    return clean as T;
  }
  return data;
}

const getAI = () => {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

const getTranscribeAI = () => {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

function extractTranscript(resp: any): string {
  const partsText: string[] = [];
  const candidates = resp?.candidates || [];
  for (const candidate of candidates) {
    const parts = candidate.content?.parts || [];
    for (const part of parts) {
      if (part.audioTranscription?.text && typeof part.audioTranscription.text === 'string') {
        const t = part.audioTranscription.text.trim();
        if (t) partsText.push(t);
      } else if (part.text && typeof part.text === 'string') {
        const t = part.text.trim();
        if (t) partsText.push(t);
      }
    }
  }
  if (partsText.length > 0) {
    return partsText.join(' ').trim();
  }
  if (typeof resp?.text === 'string' && resp.text.trim()) {
    return resp.text.trim();
  }
  return '';
}

async function downloadTelegramAudioAsBase64(
  token: string,
  fileId: string
): Promise<{ base64: string; mimeType: string }> {
  const fileInfoRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`, {
    signal: AbortSignal.timeout(15000),
  });
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok || !fileInfo.result?.file_path) {
    throw new Error(fileInfo.description || 'No se pudo obtener el archivo de audio de Telegram');
  }

  const filePath = fileInfo.result.file_path;
  const downloadUrl = `https://api.telegram.org/file/bot${token}/${filePath}`;

  const audioRes = await fetch(downloadUrl, {
    signal: AbortSignal.timeout(20000),
  });
  if (!audioRes.ok) {
    throw new Error('No se pudo descargar el archivo de audio de Telegram');
  }

  const arrayBuffer = await audioRes.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString('base64');
  const mimeType = filePath.endsWith('.mp3')
    ? 'audio/mp3'
    : filePath.endsWith('.wav')
    ? 'audio/wav'
    : filePath.endsWith('.m4a')
    ? 'audio/m4a'
    : 'audio/ogg';
  return { base64, mimeType };
}

export async function transcribeTelegramVoiceFile(token: string, fileId: string): Promise<string> {
  const { base64, mimeType } = await downloadTelegramAudioAsBase64(token, fileId);
  return transcribeTelegramAudioBuffer(base64, mimeType);
}

async function transcribeTelegramAudioBuffer(base64Audio: string, mimeType: string): Promise<string> {
  let transcript = '';
  let lastTranscriptionErr: any = null;

  const transcribePrompt = buildVenezuelanTranscribePrompt(cachedAddOns);

  try {
    const ai = getTranscribeAI();
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Audio,
            },
          },
          {
            text: transcribePrompt,
          },
        ],
      },
    });
    transcript = extractTranscript(response);
  } catch (primaryErr: any) {
    lastTranscriptionErr = primaryErr;
    console.warn('[Telegram Voice] gemini-3.5-transcribe failed, trying fallback:', primaryErr?.message);
  }

  if (!transcript) {
    const fallbackAttempts: Array<{ model: string; delayMs: number }> = [
      { model: 'gemini-3.5-flash-lite', delayMs: 200 },
      { model: 'gemini-4-hydrogen', delayMs: 600 },
      { model: 'gemini-3.5-flash-lite', delayMs: 1200 },
    ];
    for (const attempt of fallbackAttempts) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
      try {
        const ai = getAI();
        const fallbackRes = await ai.models.generateContent({
          model: attempt.model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64Audio,
                },
              },
              {
                text: transcribePrompt,
              },
            ],
          },
        });
        transcript = extractTranscript(fallbackRes);
        if (transcript) {
          lastTranscriptionErr = null;
          break;
        }
      } catch (fallbackErr: any) {
        lastTranscriptionErr = fallbackErr;
        console.error(`[Telegram Voice] Fallback (${attempt.model}) failed:`, fallbackErr?.message);
      }
    }
  }

  if (!transcript && lastTranscriptionErr) {
    throw lastTranscriptionErr;
  }

  console.log(`[Telegram Voice] Transcribed (${base64Audio.length} bytes): "${transcript}"`);
  return transcript;
}

// =======================================================
// Server-Side Telegram Listener & Webhook Processor
// =======================================================

const state: ServerTelegramState = {
  botToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  autoConfirmSale: true,
  isConnected: Boolean(process.env.TELEGRAM_BOT_TOKEN),
  lastUpdateId: 0,
  defaultTasa: 865,
  mode: 'idle',
  lastError: null,
};

let cachedCatalog: ProductCatalogItem[] = [...DEFAULT_CATALOG];
let cachedAddOns: AddOn[] = [...INITIAL_ADDONS];
let cachedCostConfig: CostDistributionConfig = { ...DEFAULT_COST_CONFIG };
let recentProcessedSales: Sale[] = [];
const processedUpdateIds = new Set<number>();

let pollingTimer: ReturnType<typeof setTimeout> | null = null;
let isPollingActive = false;
let isCheckingUpdates = false;
let isCheckingUpdatesSince = 0;
let lastTasaFetchAt = 0;

let cachedUsdRate = 928.55;
let lastUsdRateFetchAt = 0;

function withServerTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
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

async function sendServerTelegramChatAction(
  token: string,
  chatId: number | string,
  action: 'typing' | 'upload_document' = 'typing'
): Promise<void> {
  try {
    await fetch(`https://api.telegram.org/bot${token.trim()}/sendChatAction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, action }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Non-fatal
  }
}

async function sendServerTelegramMessage(
  token: string,
  chatId: number | string,
  text: string,
  replyMarkup?: TelegramInlineKeyboardMarkup
): Promise<{ ok: boolean; messageId?: number }> {
  try {
    const body: Record<string, any> = {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
    };
    if (replyMarkup) {
      body.reply_markup = replyMarkup;
    }
    const res = await fetch(`https://api.telegram.org/bot${token.trim()}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await res.json();
    if (!data.ok) {
      console.warn('[ServerTelegram] Telegram sendMessage error:', data.description);
    }
    return {
      ok: Boolean(data.ok),
      messageId: typeof data.result?.message_id === 'number' ? data.result.message_id : undefined,
    };
  } catch (err) {
    console.warn('[ServerTelegram] Failed to send Telegram message:', err);
    return { ok: false };
  }
}

async function editServerTelegramMessage(
  token: string,
  chatId: number | string,
  messageId: number,
  text: string,
  replyMarkup?: TelegramInlineKeyboardMarkup | { inline_keyboard: never[] }
): Promise<boolean> {
  try {
    const body: Record<string, any> = {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
    };
    if (replyMarkup !== undefined) {
      body.reply_markup = replyMarkup;
    }
    const res = await fetch(`https://api.telegram.org/bot${token.trim()}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await res.json();
    if (!data.ok && !String(data.description || '').includes('message is not modified')) {
      console.warn('[ServerTelegram] Telegram editMessageText error:', data.description);
    }
    return Boolean(data.ok);
  } catch (err) {
    console.warn('[ServerTelegram] Failed to edit Telegram message:', err);
    return false;
  }
}

async function answerTelegramCallbackQuery(
  token: string,
  callbackQueryId: string,
  text?: string,
  showAlert: boolean = false
): Promise<void> {
  try {
    await fetch(`https://api.telegram.org/bot${token.trim()}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text,
        show_alert: showAlert,
      }),
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    // Non-fatal
  }
}

async function fetchBcvRatesTodayServer(): Promise<{ usd: number; eur: number }> {
  const now = Date.now();
  if (
    now - lastUsdRateFetchAt < 30 * 60 * 1000 &&
    now - lastTasaFetchAt < 30 * 60 * 1000 &&
    cachedUsdRate > 0 &&
    state.defaultTasa > 0
  ) {
    return { usd: cachedUsdRate, eur: state.defaultTasa };
  }

  for (const endpoint of [
    'https://rates.dolarvzla.com/bcv/current.json',
    'https://api.dolarvzla.com/public/exchange-rate',
  ]) {
    try {
      const res = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const json: any = await res.json();
      const usdVal = Number(json?.current?.usd || json?.usd || 0);
      const eurVal = Number(json?.current?.eur || json?.eur || 0);
      if (usdVal > 0 || eurVal > 0) {
        if (usdVal > 0) {
          cachedUsdRate = Number(usdVal.toFixed(2));
          lastUsdRateFetchAt = now;
        }
        if (eurVal > 0) {
          state.defaultTasa = Number(eurVal.toFixed(2));
          lastTasaFetchAt = now;
        }
        return { usd: cachedUsdRate, eur: state.defaultTasa };
      }
    } catch {
      // Try next endpoint
    }
  }

  // Fallback to dated helper for USD if both current endpoints failed
  if (now - lastUsdRateFetchAt >= 30 * 60 * 1000) {
    try {
      const info = await fetchBcvUsdRateForDateServer(getCaracasTodayDate(), cachedUsdRate);
      if (info.rate > 0) {
        cachedUsdRate = info.rate;
        lastUsdRateFetchAt = now;
      }
    } catch {}
  }

  return { usd: cachedUsdRate, eur: state.defaultTasa };
}

async function fetchLiveTasa(): Promise<number> {
  const rates = await fetchBcvRatesTodayServer();
  return rates.eur;
}

async function loadStateFromFirestore(): Promise<void> {
  const db = getServerDb();
  if (!db) return;

  try {
    const [botSnap, cfgSnap, prodSnap, addOnsSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'telegramBot')),
      getDoc(doc(db, 'settings', 'costConfig')),
      getDocs(collection(db, 'products')),
      getDocs(collection(db, 'addons')),
    ]);

    if (botSnap.exists()) {
      const data = botSnap.data() as Partial<ServerTelegramState>;
      if (data.botToken) state.botToken = String(data.botToken).trim();
      if (data.botUsername) state.botUsername = data.botUsername;
      if (data.botName) state.botName = data.botName;
      if (data.authorizedChatId !== undefined) state.authorizedChatId = data.authorizedChatId;
      if (data.autoConfirmSale !== undefined) state.autoConfirmSale = data.autoConfirmSale;
      if (data.isConnected !== undefined) state.isConnected = data.isConnected;
      if (typeof data.lastUpdateId === 'number' && data.lastUpdateId > state.lastUpdateId) {
        state.lastUpdateId = data.lastUpdateId;
      }
      if (typeof data.defaultTasa === 'number' && data.defaultTasa > 0) {
        state.defaultTasa = data.defaultTasa;
      }
      if (data.sheetsWebhookUrl !== undefined) state.sheetsWebhookUrl = data.sheetsWebhookUrl;
      if (data.sheetsAutoSync !== undefined) state.sheetsAutoSync = data.sheetsAutoSync;
      if (data.mode === 'webhook' || data.mode === 'polling' || data.mode === 'idle') {
        state.mode = data.mode;
      }
      if (data.webhookUrl !== undefined) {
        state.webhookUrl = data.webhookUrl || undefined;
      }
    }

    if (cfgSnap.exists()) {
      cachedCostConfig = { ...DEFAULT_COST_CONFIG, ...(cfgSnap.data() as CostDistributionConfig) };
    }

    if (!prodSnap.empty) {
      const items: ProductCatalogItem[] = [];
      prodSnap.forEach((docSnap) => {
        items.push({ ...(docSnap.data() as ProductCatalogItem), id: docSnap.id });
      });
      if (items.length > 0) {
        cachedCatalog = items;
      }
    }

    if (!addOnsSnap.empty) {
      const addonList: AddOn[] = [];
      addOnsSnap.forEach((docSnap) => {
        addonList.push({ ...(docSnap.data() as AddOn), id: docSnap.id });
      });
      if (addonList.length > 0) {
        cachedAddOns = addonList;
      }
    }
  } catch (err: any) {
    console.warn('[ServerTelegram] Could not load state from Firestore:', err?.message || err);
  }
}

async function persistTelegramConfigToFirestore(): Promise<void> {
  const db = getServerDb();
  if (!db) return;
  try {
    const payload = sanitizeForFirestore({
      botToken: state.botToken,
      botUsername: state.botUsername,
      botName: state.botName,
      authorizedChatId: state.authorizedChatId,
      autoConfirmSale: state.autoConfirmSale,
      isConnected: state.isConnected,
      lastUpdateId: state.lastUpdateId,
      defaultTasa: state.defaultTasa,
      sheetsWebhookUrl: state.sheetsWebhookUrl,
      sheetsAutoSync: state.sheetsAutoSync,
      mode: state.mode,
      webhookUrl: state.webhookUrl || '',
      updatedAt: Date.now(),
    });
    await setDoc(doc(db, 'settings', 'telegramBot'), payload, { merge: true });
  } catch (err: any) {
    console.warn('[ServerTelegram] Could not persist config to Firestore:', err?.message || err);
  }
}

async function persistSaleToFirestore(sale: Sale): Promise<boolean> {
  const db = getServerDb();
  if (!db) return false;
  try {
    const cleanPayload = sanitizeForFirestore({
      ...sale,
      source: 'telegram-server',
    });
    await setDoc(doc(db, 'sales', sale.id), cleanPayload, { merge: true });
    return true;
  } catch (err: any) {
    console.error('[ServerTelegram] Error saving sale to Firestore:', err?.message || err);
    state.lastError = `Error Firestore: ${err?.message || 'permiso o cuota'}`;
    return false;
  }
}

async function syncSaleToGoogleSheetsServer(sale: Sale): Promise<void> {
  if (!state.sheetsAutoSync || !state.sheetsWebhookUrl) return;
  try {
    await fetch(state.sheetsWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add_sale', sale }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    console.warn('[ServerTelegram] Google Sheets sync failed:', err);
  }
}

async function syncExpenseToGoogleSheetsServer(expense: ExpenseItem): Promise<void> {
  if (!state.sheetsAutoSync || !state.sheetsWebhookUrl) return;
  try {
    await fetch(state.sheetsWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add_expense', expense }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    console.warn('[ServerTelegram] Google Sheets expense sync failed:', err);
  }
}

async function loadExpensesRecipesSuppliersFromFirestore(options?: {
  includeSuppliers?: boolean;
  includeExpenses?: boolean;
}): Promise<{
  expenses: ExpenseItem[];
  recipes: Recipe[];
  suppliers: Supplier[];
}> {
  const includeSuppliers = options?.includeSuppliers !== false;
  const includeExpenses = options?.includeExpenses !== false;
  const db = getServerDb();
  let expenses: ExpenseItem[] = [...INITIAL_EXPENSES];
  let recipes: Recipe[] = [...INITIAL_RECIPES];
  let suppliers: Supplier[] = [...INITIAL_SUPPLIERS];

  if (!db) {
    return { expenses, recipes, suppliers };
  }

  try {
    const [expSnap, recSnap, supSnap] = await withServerTimeout(
      Promise.all([
        includeExpenses ? getDocs(collection(db, 'expenses')) : Promise.resolve(null),
        getDocs(collection(db, 'recipes')),
        includeSuppliers ? getDocs(collection(db, 'suppliers')) : Promise.resolve(null),
      ]),
      10000,
      'firestore-load-catalog'
    );

    if (expSnap && !expSnap.empty) {
      const list: ExpenseItem[] = [];
      expSnap.forEach((d) => list.push({ ...(d.data() as ExpenseItem), id: d.id }));
      expenses = list;
    }
    if (!recSnap.empty) {
      const list: Recipe[] = [];
      const seenIds = new Set<string>();
      recSnap.forEach((d) => {
        list.push({ ...(d.data() as Recipe), id: d.id });
        seenIds.add(d.id);
      });
      // Ensure any newly seeded initial recipes missing from Firestore are also available
      for (const initRec of INITIAL_RECIPES) {
        if (!seenIds.has(initRec.id)) {
          list.push(initRec);
        }
      }
      recipes = list;
    }
    if (supSnap && !supSnap.empty) {
      const list: Supplier[] = [];
      supSnap.forEach((d) => list.push({ ...(d.data() as Supplier), id: d.id }));
      suppliers = list;
    }
  } catch (err: any) {
    console.warn('[ServerTelegram] Error loading expenses/recipes/suppliers:', err?.message || err);
  }

  return { expenses, recipes, suppliers };
}

async function loadSalesFromFirestore(): Promise<Sale[]> {
  const db = getServerDb();
  if (!db) return [];
  try {
    const snap = await getDocs(collection(db, 'sales'));
    const list: Sale[] = [];
    snap.forEach((d) => list.push({ ...(d.data() as Sale), id: d.id }));
    return list;
  } catch (err: any) {
    console.warn('[ServerTelegram] Error loading sales:', err?.message || err);
    return [];
  }
}

async function loadDebtsFromFirestore(): Promise<{ debts: CustomerDebt[]; synced: boolean }> {
  const db = getServerDb();
  if (!db) return { debts: [], synced: false };
  try {
    const snap = await getDoc(doc(db, 'settings', 'customerDebts'));
    if (!snap.exists()) {
      return { debts: [], synced: false };
    }
    const data = snap.data() as { items?: CustomerDebt[] };
    const list = Array.isArray(data?.items) ? data.items : [];
    return { debts: list, synced: true };
  } catch (err: any) {
    console.warn('[ServerTelegram] Error loading customerDebts:', err?.message || err);
    return { debts: [], synced: false };
  }
}

async function loadObservedPricesFromFirestore(): Promise<SupplierObservedPrice[]> {
  const db = getServerDb();
  if (!db) return [];
  try {
    const snap = await getDoc(doc(db, 'settings', 'supplierPriceWatch'));
    if (!snap.exists()) return [];
    const data = snap.data() as { items?: SupplierObservedPrice[] };
    const list = Array.isArray(data?.items) ? data.items : [];
    return list.map((item) => ({ ...item, esCompraReal: false as const }));
  } catch (err: any) {
    console.warn('[ServerTelegram] Error loading supplierPriceWatch:', err?.message || err);
    return [];
  }
}

async function addObservedPricesBatchToFirestore(entries: SupplierObservedPrice[]): Promise<boolean> {
  const db = getServerDb();
  if (!db || entries.length === 0) return false;
  try {
    const ref = doc(db, 'settings', 'supplierPriceWatch');
    const cleanEntries = entries.map((entry) =>
      sanitizeForFirestore({ ...entry, esCompraReal: false as const })
    );
    const idSet = new Set(entries.map((e) => e.id));
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existing = snap.exists() && Array.isArray((snap.data() as any)?.items)
        ? ((snap.data() as any).items as SupplierObservedPrice[])
        : [];
      const next = [...cleanEntries, ...existing.filter((it) => it && !idSet.has(it.id))];
      tx.set(ref, { items: next, updatedAt: Date.now() }, { merge: true });
    });
    return true;
  } catch (err: any) {
    console.error('[ServerTelegram] Error saving observed prices to Firestore:', err?.message || err);
    return false;
  }
}

async function addObservedPriceToFirestore(entry: SupplierObservedPrice): Promise<boolean> {
  return addObservedPricesBatchToFirestore([entry]);
}

async function deleteObservedPriceBatchByPrefixFromFirestore(prefix: string): Promise<number> {
  const db = getServerDb();
  if (!db || !prefix) return 0;
  try {
    const ref = doc(db, 'settings', 'supplierPriceWatch');
    let removedCount = 0;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const existing = Array.isArray((snap.data() as any)?.items)
        ? ((snap.data() as any).items as SupplierObservedPrice[])
        : [];
      const next = existing.filter((it) => it && !String(it.id || '').startsWith(prefix));
      removedCount = existing.length - next.length;
      if (removedCount > 0) {
        tx.set(ref, { items: next, updatedAt: Date.now() }, { merge: true });
      }
    });
    return removedCount;
  } catch (err: any) {
    console.warn('[ServerTelegram] Error deleting observed price batch:', err?.message || err);
    return 0;
  }
}

async function deleteObservedPriceFromFirestore(id: string): Promise<boolean> {
  const db = getServerDb();
  if (!db || !id) return false;
  try {
    const ref = doc(db, 'settings', 'supplierPriceWatch');
    let removed = false;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const existing = Array.isArray((snap.data() as any)?.items)
        ? ((snap.data() as any).items as SupplierObservedPrice[])
        : [];
      const next = existing.filter((it) => it && it.id !== id);
      if (next.length !== existing.length) {
        removed = true;
        tx.set(ref, { items: next, updatedAt: Date.now() }, { merge: true });
      }
    });
    return removed;
  } catch (err: any) {
    console.warn('[ServerTelegram] Error deleting observed price:', err?.message || err);
    return false;
  }
}

async function saveExpenseDraftToFirestore(draft: TelegramExpenseDraft): Promise<boolean> {
  const db = getServerDb();
  if (!db) return false;
  try {
    const clean = sanitizeForFirestore(draft);
    await withServerTimeout(
      setDoc(doc(db, 'telegramExpenseDrafts', draft.id), clean, { merge: true }),
      8000,
      'firestore-save-draft'
    );
    return true;
  } catch (err: any) {
    console.error('[ServerTelegram] Error saving expense draft to Firestore:', err?.message || err);
    return false;
  }
}

async function getExpenseDraftFromFirestore(draftId: string): Promise<TelegramExpenseDraft | null> {
  const db = getServerDb();
  if (!db || !draftId) return null;
  try {
    const snap = await getDoc(doc(db, 'telegramExpenseDrafts', draftId));
    if (!snap.exists()) return null;
    return { ...(snap.data() as TelegramExpenseDraft), id: snap.id };
  } catch (err: any) {
    console.warn('[ServerTelegram] Error reading expense draft:', err?.message || err);
    return null;
  }
}

async function claimTelegramUpdateLock(updateId: number, chatId?: number | string): Promise<boolean> {
  const db = getServerDb();
  if (!db) return true;
  try {
    const lockId = `upd_${updateId}`;
    const lockRef = doc(db, 'telegramExpenseDrafts', lockId);
    const acquired = await withServerTimeout(
      runTransaction(db, async (tx) => {
        const snap = await tx.get(lockRef);
        if (snap.exists()) {
          return false;
        }
        tx.set(lockRef, {
          id: lockId,
          draftKind: 'update_lock',
          updateId,
          chatId: chatId !== undefined ? String(chatId) : '',
          createdAt: Date.now(),
        });
        return true;
      }),
      6000,
      'firestore-update-lock'
    );
    return acquired;
  } catch (err: any) {
    console.warn('[ServerTelegram] Update lock check fallback:', err?.message || err);
    return true;
  }
}

async function claimExpenseDraftForConfirmation(draftId: string): Promise<TelegramExpenseDraft | null> {
  const db = getServerDb();
  if (!db || !draftId) return null;
  try {
    const draftRef = doc(db, 'telegramExpenseDrafts', draftId);
    const claimed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(draftRef);
      if (!snap.exists()) return null;
      const data = { ...(snap.data() as TelegramExpenseDraft), id: snap.id };
      if (data.estado !== 'pendiente') {
        return null;
      }
      const next: TelegramExpenseDraft = {
        ...data,
        estado: 'confirmado',
        updatedAt: Date.now(),
      };
      tx.set(draftRef, sanitizeForFirestore(next), { merge: true });
      return next;
    });
    return claimed;
  } catch (err: any) {
    console.warn('[ServerTelegram] Draft confirmation transaction failed:', err?.message || err);
    return null;
  }
}

async function persistConfirmedExpensesAndRecipes(
  expensesToSave: ExpenseItem[],
  modifiedRecipes: Recipe[]
): Promise<void> {
  const db = getServerDb();
  if (!db) return;

  for (const exp of expensesToSave) {
    try {
      await setDoc(doc(db, 'expenses', exp.id), sanitizeForFirestore(exp), { merge: true });
    } catch (err: any) {
      console.error('[ServerTelegram] Error saving confirmed expense:', exp.id, err?.message || err);
    }
  }

  for (const rec of modifiedRecipes) {
    try {
      await setDoc(doc(db, 'recipes', rec.id), sanitizeForFirestore(rec), { merge: true });
    } catch (err: any) {
      console.error('[ServerTelegram] Error updating recipe:', rec.id, err?.message || err);
    }
  }
}

async function saveDraftRecipeToFirestore(recipe: Recipe): Promise<boolean> {
  const db = getServerDb();
  if (!db) return false;
  try {
    await setDoc(doc(db, 'recipes', recipe.id), sanitizeForFirestore(recipe), { merge: true });
    return true;
  } catch (err: any) {
    console.error('[ServerTelegram] Error saving draft recipe:', recipe.id, err?.message || err);
    return false;
  }
}

async function deleteDraftRecipeFromFirestore(recipeId: string): Promise<boolean> {
  if (!recipeId || !recipeId.startsWith('rec-tg-')) return false;
  const db = getServerDb();
  if (!db) return false;
  try {
    await deleteDoc(doc(db, 'recipes', recipeId));
    return true;
  } catch (err: any) {
    console.error('[ServerTelegram] Error deleting draft recipe:', recipeId, err?.message || err);
    return false;
  }
}

async function refreshCatalogAndCostConfigFromFirestore(): Promise<void> {
  const db = getServerDb();
  if (!db) return;
  try {
    const [cfgSnap, prodSnap, addOnsSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'costConfig')),
      getDocs(collection(db, 'products')),
      getDocs(collection(db, 'addons')),
    ]);
    if (cfgSnap.exists()) {
      cachedCostConfig = { ...DEFAULT_COST_CONFIG, ...(cfgSnap.data() as CostDistributionConfig) };
    }
    if (!prodSnap.empty) {
      const items: ProductCatalogItem[] = [];
      prodSnap.forEach((docSnap) => {
        items.push({ ...(docSnap.data() as ProductCatalogItem), id: docSnap.id });
      });
      if (items.length > 0) {
        cachedCatalog = items;
      }
    }
    if (!addOnsSnap.empty) {
      const addonList: AddOn[] = [];
      addOnsSnap.forEach((docSnap) => {
        addonList.push({ ...(docSnap.data() as AddOn), id: docSnap.id });
      });
      if (addonList.length > 0) {
        cachedAddOns = addonList;
      }
    }
  } catch (err: any) {
    console.warn('[ServerTelegram] Could not refresh catalog/costConfig:', err?.message || err);
  }
}

async function registerSaleFromTelegramText(params: {
  orderText: string;
  updateId: number;
  chatId: number | string;
  fromUser: string;
  token: string;
  replaceMessageId?: number;
}): Promise<Sale | null> {
  const { orderText, updateId, chatId, fromUser, token, replaceMessageId } = params;

  let activeMessageId = replaceMessageId;
  if (!activeMessageId) {
    const statusSent = await sendServerTelegramMessage(
      token,
      chatId,
      '🎂 <i>Analizando los datos del pedido para mostrarte la vista previa...</i>'
    );
    activeMessageId = statusSent.messageId;
  }

  const [currentTasa, , { recipes }] = await Promise.all([
    fetchLiveTasa(),
    refreshCatalogAndCostConfigFromFirestore(),
    loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: false }),
  ]);

  const activeAddOns = cachedAddOns.filter((a) => a.activo && a.nombre && a.nombre.trim().length > 0);
  const fallbackParsed = parseVoiceOrder(orderText, cachedCatalog, currentTasa, activeAddOns, recipes);
  const effectiveTasa = fallbackParsed.tasaCambio && fallbackParsed.tasaCambio > 0 ? fallbackParsed.tasaCambio : currentTasa;

  let parsed: ParsedVoiceSale = fallbackParsed;

  try {
    const aiOrder = await extractSaleOrderWithGemini({
      orderText,
      catalog: cachedCatalog,
      activeAddOns,
      defaultTasa: effectiveTasa,
    });

    if (aiOrder && aiOrder.lineas.length > 0) {
      const aiProductLines = aiOrder.lineas.filter((l) => !l.adicional);
      const aiAddOnLines = aiOrder.lineas.filter((l) => l.adicional);

      // Resolve active add-ons from AI lines + deterministic matcher dynamically
      const addOnById = new Map<string, SaleItemAddOn>();
      const pushResolvedAddon = (addon: AddOn) => {
        if (addOnById.has(addon.id)) return;
        const derived = calculateAddOnDerivedCost(addon, recipes, cachedCatalog, effectiveTasa);
        const costoBs = derived.isValid && derived.costoPorcionBs > 0 ? derived.costoPorcionBs : addon.costoPorcionBs || 0;
        addOnById.set(addon.id, {
          id: addon.id,
          nombre: addon.nombre,
          costoBs,
          precioBs: addon.precioVentaBs || 0,
        });
      };

      for (const l of aiAddOnLines) {
        const normLineName = normalizeText(l.nombre);
        const found = activeAddOns.find(
          (a) => (l.addOnId && a.id === l.addOnId) || normalizeText(a.nombre) === normLineName
        );
        if (found) pushResolvedAddon(found);
      }
      for (const det of matchActiveAddOnsInText(orderText, activeAddOns, recipes, cachedCatalog, effectiveTasa)) {
        const found = activeAddOns.find((a) => a.id === det.id);
        if (found) pushResolvedAddon(found);
      }

      const resolvedAddOns = Array.from(addOnById.values());
      const addOnsPerUnitBs = resolvedAddOns.reduce((s, a) => s + (a.precioBs || 0), 0);

      if (aiProductLines.length > 0) {
        const explicitTotalBs = aiOrder.totalBs || fallbackParsed.totalBs;
        const explicitTotalUSD = aiOrder.totalUSD;
        const hasDictatedTotal = Boolean(explicitTotalBs && explicitTotalBs > 0) || Boolean(explicitTotalUSD && explicitTotalUSD > 0);

        const mappedProducts: ParsedVoiceSale['items'] = aiProductLines.map((pl, idx) => {
          const matchedCat =
            (pl.catalogId ? cachedCatalog.find((c) => c.id === pl.catalogId) : undefined) ||
            findCatalogItem(pl.nombre, cachedCatalog);
          const qty = pl.cantidad > 0 ? pl.cantidad : 1;
          const itemAddOns = idx === 0 && resolvedAddOns.length > 0 ? resolvedAddOns : undefined;

          let unitUSD = matchedCat?.precioSugeridoUSD || pl.precioUnitarioUSD || 14;
          let unitBs = Math.round(unitUSD * effectiveTasa);

          if (hasDictatedTotal && aiProductLines.length === 1) {
            const totalOrderBs = explicitTotalBs !== undefined
              ? explicitTotalBs
              : Math.round((explicitTotalUSD || 0) * effectiveTasa);
            unitBs = Math.max(0, Math.round(totalOrderBs / qty) - addOnsPerUnitBs);
            unitUSD = effectiveTasa > 0 ? Number((unitBs / effectiveTasa).toFixed(2)) : unitUSD;
          } else if (!matchedCat && pl.precioUnitarioBs && pl.precioUnitarioBs > 0) {
            unitBs = Math.round(pl.precioUnitarioBs);
            unitUSD = effectiveTasa > 0 ? Number((unitBs / effectiveTasa).toFixed(2)) : unitUSD;
          }

          return {
            catalogId: matchedCat?.id || pl.catalogId,
            nombre: matchedCat?.nombre || pl.nombre,
            tipo: matchedCat?.tipo || 'grande',
            cantidad: qty,
            precioUnitarioUSD: unitUSD,
            precioUnitarioBs: unitBs,
            addOns: itemAddOns,
          };
        });

        const totalComputedBs = mappedProducts.reduce((acc, it) => {
          const itemAddonBs = (it.addOns || []).reduce((s, a) => s + (a.precioBs || 0), 0);
          return acc + (it.precioUnitarioBs + itemAddonBs) * it.cantidad;
        }, 0);

        const finalTotalBs = hasDictatedTotal
          ? (explicitTotalBs || Math.round((explicitTotalUSD || 0) * effectiveTasa))
          : totalComputedBs;
        const finalTotalUSD = explicitTotalUSD !== undefined
          ? explicitTotalUSD
          : (effectiveTasa > 0 ? Number((finalTotalBs / effectiveTasa).toFixed(2)) : Number((finalTotalBs / currentTasa).toFixed(2)));

        const baseQty = mappedProducts[0]?.cantidad || 1;
        const mergedLineas: ParsedVoiceLine[] = [
          ...mappedProducts.map((it) => ({
            catalogId: it.catalogId,
            nombre: it.nombre,
            cantidad: it.cantidad,
            precioUnitarioUSD: it.precioUnitarioUSD,
            precioUnitarioBs: it.precioUnitarioBs,
            adicional: false,
          })),
          ...resolvedAddOns.map((a) => ({
            addOnId: a.id,
            nombre: a.nombre,
            cantidad: baseQty,
            precioUnitarioUSD: effectiveTasa > 0 ? Number((a.precioBs / effectiveTasa).toFixed(2)) : 0,
            precioUnitarioBs: a.precioBs,
            adicional: true,
          })),
        ];

        // Guard against Gemini mistaking an add-on name for cliente
        const normClient = normalizeText(aiOrder.cliente || '');
        const clientIsAddon = Boolean(
          normClient && resolvedAddOns.some((a) => normalizeText(a.nombre) === normClient)
        );

        parsed = {
          cliente: clientIsAddon ? fallbackParsed.cliente : (aiOrder.cliente || fallbackParsed.cliente),
          items: mappedProducts,
          lineas: mergedLineas,
          totalUSD: finalTotalUSD,
          totalBs: finalTotalBs,
          tasaCambio: effectiveTasa,
          tasaCalculada: fallbackParsed.tasaCalculada,
          delivery: aiOrder.delivery || fallbackParsed.delivery,
          deliveryCosto: 0,
          metodoPago: aiOrder.metodoPago || fallbackParsed.metodoPago,
          descripcion: aiOrder.descripcion || fallbackParsed.descripcion,
          rawTranscript: orderText,
        };
      }
    }
  } catch (aiErr: any) {
    console.warn('[ServerTelegram] Order extraction fallback to parser:', aiErr?.message || aiErr);
  }

  const draftSale = voiceOrderToDraftSale(
    parsed,
    cachedCatalog,
    currentTasa,
    cachedCostConfig,
    fromUser
  );

  const pendingSale: Sale = {
    ...draftSale,
    id: `telegram-${updateId}`,
    createdAt: Date.now(),
  };

  const saleDraftId = `sale_${generateShortDraftId()}`;
  const saleDraft: TelegramExpenseDraft = {
    id: saleDraftId,
    draftKind: 'sale',
    chatId: String(chatId),
    messageId: activeMessageId,
    fromUser,
    rawInputType: 'text',
    rawText: orderText,
    fecha: pendingSale.fecha,
    tasaDolar: pendingSale.tasaCambio,
    tasaFuente: parsed.tasaCalculada ? 'Calculada automáticamente' : 'BCV / Referencia',
    proveedor: pendingSale.cliente || 'Cliente General',
    metodoPago: pendingSale.metodoPago || 'pagomovil',
    items: [],
    saleDraft: {
      sale: pendingSale,
      tasaCalculada: parsed.tasaCalculada,
    },
    estado: 'pendiente',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  await saveExpenseDraftToFirestore(saleDraft);

  const previewHtml = formatTelegramSaleDraftPreviewHtml(pendingSale, parsed.tasaCalculada);
  const keyboard = buildSaleDraftKeyboard(saleDraftId);

  if (activeMessageId) {
    const edited = await editServerTelegramMessage(token, chatId, activeMessageId, previewHtml, keyboard);
    if (!edited) {
      const sent = await sendServerTelegramMessage(token, chatId, previewHtml, keyboard);
      if (sent.messageId && sent.messageId !== activeMessageId) {
        await saveExpenseDraftToFirestore({ ...saleDraft, messageId: sent.messageId });
      }
    }
  } else {
    const sent = await sendServerTelegramMessage(token, chatId, previewHtml, keyboard);
    if (sent.messageId) {
      await saveExpenseDraftToFirestore({ ...saleDraft, messageId: sent.messageId });
    }
  }

  state.lastProcessedAt = Date.now();
  state.lastError = null;
  console.log(
    `[ServerTelegram] 📝 Sale preview ${saleDraftId} awaiting confirmation (${pendingSale.nombreProducto} - $${pendingSale.totalVentaUSD})`
  );
  return null;
}

async function processExpenseInputAndSendPreview(params: {
  token: string;
  chatId: number | string;
  fromUser: string;
  rawInputType: TelegramExpenseDraft['rawInputType'];
  text?: string;
  caption?: string;
  imageBase64?: string;
  mimeType?: string;
  statusMessageId?: number;
}): Promise<void> {
  const {
    token,
    chatId,
    fromUser,
    rawInputType,
    text,
    caption,
    imageBase64,
    mimeType,
    statusMessageId,
  } = params;

  const deliverExpenseReply = async (
    html: string,
    replyMarkup?: TelegramInlineKeyboardMarkup | { inline_keyboard: never[] }
  ): Promise<number | undefined> => {
    if (statusMessageId) {
      const edited = await editServerTelegramMessage(
        token,
        chatId,
        statusMessageId,
        html,
        replyMarkup ?? { inline_keyboard: [] }
      );
      if (edited) return statusMessageId;
    }
    const sent = await sendServerTelegramMessage(
      token,
      chatId,
      html,
      replyMarkup && 'inline_keyboard' in replyMarkup && replyMarkup.inline_keyboard.length > 0
        ? (replyMarkup as TelegramInlineKeyboardMarkup)
        : undefined
    );
    return sent.messageId;
  };

  sendServerTelegramChatAction(token, chatId, 'typing').catch(() => {});
  const typingInterval = setInterval(() => {
    sendServerTelegramChatAction(token, chatId, 'typing').catch(() => {});
  }, 4500);

  try {
    const { recipes, suppliers } = await loadExpensesRecipesSuppliersFromFirestore({
      includeSuppliers: true,
      includeExpenses: false,
    });
    const knownIngredients = Array.from(
      new Set([
        ...getAllUniqueRecipeIngredients(recipes),
        ...POPULAR_BAKERY_INGREDIENTS.map((i) => i.nombre),
      ])
    );

    const todayDate = getCaracasTodayDate();
    const extraction = await extractExpensesWithGemini({
      imageBase64,
      mimeType,
      text,
      caption,
      knownIngredients,
      knownSuppliers: suppliers,
      todayDate,
    });

    if (!extraction.items || extraction.items.length === 0) {
      const noItemsMsg =
        '⚠️ No pude detectar artículos o montos claros en ese mensaje/imagen.\n\nPor favor envía una foto más nítida de la factura o escríbeme los insumos (ej. <i>"2 harinas 900g a 841 Bs c/u en Proveedor A"</i>).';
      await deliverExpenseReply(noItemsMsg, { inline_keyboard: [] });
      return;
    }

    const rateInfo = await fetchBcvUsdRateForDateServer(extraction.fecha, 926.36);
    const draft = buildExpenseDraftFromExtraction({
      chatId: String(chatId),
      fromUser,
      rawInputType,
      rawText: [caption, text].filter(Boolean).join(' ').trim() || undefined,
      caption,
      extraction,
      tasaDolar: rateInfo.rate,
      tasaFuente: rateInfo.source,
      suppliers,
      knownIngredients,
    });

    const previewHtml = formatTelegramExpenseDraftHtml(draft);
    const keyboard = buildExpenseDraftKeyboard(draft);

    if (statusMessageId) {
      draft.messageId = statusMessageId;
    }
    await saveExpenseDraftToFirestore(draft);
    const deliveredId = await deliverExpenseReply(previewHtml, keyboard);
    if (deliveredId && deliveredId !== draft.messageId) {
      draft.messageId = deliveredId;
      await saveExpenseDraftToFirestore(draft);
    }

    state.lastProcessedAt = Date.now();
    state.lastError = null;
  } catch (err: any) {
    console.error('[ServerTelegram] Expense extraction error:', err?.message || err);
    const friendlyReason = formatFriendlyGeminiError(err);
    const errMsg = `⏳ No se pudo analizar la factura o gasto por ${friendlyReason}. Intenta de nuevo en unos segundos.`;
    await deliverExpenseReply(errMsg, { inline_keyboard: [] });
  } finally {
    clearInterval(typingInterval);
  }
}

async function processQueryAndReplyOnTelegram(params: {
  token: string;
  chatId: number | string;
  question: string;
  fromUser?: string;
  statusMessageId?: number;
  isComparisonCommand?: boolean;
  preDetectedIntent?: AdvisorIntentResult;
  preResolvedCandidate?: PendingClarificationOption;
  imageBase64?: string;
  mimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
  preExtractedObserved?: ExtractedObservedPhotoResult;
}): Promise<void> {
  const {
    token,
    chatId,
    question,
    fromUser,
    statusMessageId,
    isComparisonCommand = false,
    preDetectedIntent,
    preResolvedCandidate,
    imageBase64,
    mimeType,
    audioBase64,
    audioMimeType,
    preExtractedObserved,
  } = params;
  let activeMessageId = statusMessageId;

  const deliverReply = async (
    html: string,
    replyMarkup?: TelegramInlineKeyboardMarkup
  ): Promise<number | undefined> => {
    if (activeMessageId) {
      const edited = await editServerTelegramMessage(
        token,
        chatId,
        activeMessageId,
        html,
        replyMarkup ?? { inline_keyboard: [] }
      );
      if (edited) return activeMessageId;
    }
    const sent = await sendServerTelegramMessage(token, chatId, html, replyMarkup);
    return sent.messageId;
  };

  // Keep Telegram 'typing' indicator alive while advisor works (cleared in finally)
  sendServerTelegramChatAction(token, chatId, 'typing').catch(() => {});
  const typingInterval = setInterval(() => {
    sendServerTelegramChatAction(token, chatId, 'typing').catch(() => {});
  }, 4500);

  try {
    const [{ expenses, recipes, suppliers }, sales, observedPrices, rates] = await Promise.all([
      loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: true }),
      loadSalesFromFirestore(),
      loadObservedPricesFromFirestore(),
      fetchBcvRatesTodayServer(),
    ]);

    const chatKey = String(chatId);
    const followUpState = getChatFollowUpState(chatKey);
    let effectiveQuestion = question;

    // Resolver aclaración corta tras pregunta de consulta_insumo (ej. bot: "¿Leche líquida o leche en polvo?", dueño: "en polvo")
    const normRawQ = normalizeText(question);
    const isShortIngredientClarification =
      !preDetectedIntent &&
      followUpState?.lastIntent === 'consulta_insumo' &&
      Boolean(followUpState.lastProducto) &&
      normRawQ.split(/\s+/).length <= 5 &&
      !/\b(receta|torta|tartas?|quesillo|vendi|ventas?|gaste|gastos?|presupuesto|cotiz|deben|deudor|tasa|bcv|euro|dolar|rentab|compar|anota|guarda|hola|ayuda|precio|costo|donde)\b/.test(
        normRawQ
      );

    let detectedIntent: AdvisorIntentResult;
    if (isShortIngredientClarification && followUpState?.lastProducto) {
      const cleanedChoice = question
        .trim()
        .replace(/^(?:la|el|los|las|de)\s+/i, '')
        .trim();
      const baseProd = followUpState.lastProducto.trim();
      const combinedProduct = normalizeText(cleanedChoice).includes(normalizeText(baseProd))
        ? cleanedChoice
        : `${baseProd} ${cleanedChoice}`.trim();
      effectiveQuestion = combinedProduct;
      detectedIntent = {
        intencion: 'consulta_insumo',
        producto: combinedProduct,
        confianza: 'alta',
      };
    } else {
      detectedIntent =
        preDetectedIntent ||
        (await detectAdvisorIntentWithGemini({
          message: question,
          recipes,
          addOns: cachedAddOns,
          catalog: cachedCatalog,
          expenses,
          observedPrices,
          sales,
          usdRate: rates.usd,
          eurRate: rates.eur,
          todayDate: getCaracasTodayDate(),
          recentHistory: getRecentChatHistory(chatKey),
          followUpState,
          loadDebts: loadDebtsFromFirestore,
        }));
    }

    if (
      !preDetectedIntent &&
      isPriceWatchTelegramMessage(question) &&
      (detectedIntent.intencion === 'otro' || detectedIntent.intencion === 'conviene_esta_compra')
    ) {
      detectedIntent = {
        ...detectedIntent,
        intencion: 'anotar_precio_proveedor',
        confianza: detectedIntent.confianza === 'baja' ? 'alta' : detectedIntent.confianza,
      };
    }

    // Evitar que preguntas sobre precio/costo de un ingrediente ("¿Cuánto me salió la leche?") caigan en costo_receta
    if (!preDetectedIntent && detectedIntent.intencion === 'costo_receta') {
      const normQ = normalizeText(question);
      const hasExplicitRecipeWord =
        /\b(receta|torta|tartas?|quesillo|ponque|marquesa|brownie|galleta|cupcake|pay|pie|cheesecake|alfajor|bizcocho)\b/.test(
          normQ
        );
      const targetRec = normalizeText(detectedIntent.receta || '');
      const matchesKnownRecipe = recipes.some((r) => {
        const rn = normalizeText(r.nombre || '');
        return Boolean(
          rn && (rn === targetRec || (targetRec && (rn.includes(targetRec) || targetRec.includes(rn))))
        );
      });
      if (!hasExplicitRecipeWord && (!matchesKnownRecipe || detectedIntent.confianza === 'baja')) {
        const ingProbe = analyzeIngredientQuery({
          question,
          intent: {
            ...detectedIntent,
            intencion: 'consulta_insumo',
            producto: detectedIntent.producto || detectedIntent.receta,
          },
          expenses,
          observedPrices,
          usdRate: rates.usd,
          todayDate: getCaracasTodayDate(),
        });
        if (ingProbe.encontrado || ingProbe.necesitaAclaracion || /\b(precio|salio|cuesta|vale|costo)\b/.test(normQ)) {
          detectedIntent = {
            ...detectedIntent,
            intencion: 'consulta_insumo',
            producto: detectedIntent.producto || detectedIntent.receta,
            confianza: 'alta',
            preguntaAclaracion: undefined,
          };
        }
      }
    }

    if (detectedIntent.confianza === 'baja') {
      let clarMsg = buildAdvisorClarificationMessage(detectedIntent);
      const clarOptions: PendingClarificationOption[] = [
        ...(detectedIntent.precomputed?.clarificationOptions || []),
      ];

      if (
        clarOptions.length === 0 &&
        (detectedIntent.intencion === 'costo_receta' ||
          detectedIntent.intencion === 'presupuesto_pedido')
      ) {
        const closeRecs = collectCloseRecipeCandidates(
          detectedIntent.receta || question,
          recipes
        ).slice(0, 4);
        clarOptions.push(...closeRecs);
      } else if (
        clarOptions.length === 0 &&
        (detectedIntent.intencion === 'consulta_insumo' ||
          detectedIntent.intencion === 'comparar_precios' ||
          detectedIntent.intencion === 'conviene_esta_compra')
      ) {
        const famSeen = new Set<string>();
        const prodCandidates: Array<{ opt: PendingClarificationOption; score: number }> = [];
        for (const exp of expenses) {
          if (!exp?.nombre) continue;
          const fk = extractProductFamilyKey(exp.nombre);
          if (!fk || famSeen.has(fk)) continue;
          const sc = scoreFuzzyProductSimilarity(detectedIntent.producto || question, exp.nombre).score;
          if (sc >= 0.4) {
            famSeen.add(fk);
            prodCandidates.push({
              score: sc,
              opt: {
                id: exp.id,
                nombre: extractProductFamilyDisplay(exp.nombre),
                tipo: 'insumo',
                key: fk,
              },
            });
          }
        }
        prodCandidates.sort((a, b) => b.score - a.score);
        for (const item of prodCandidates.slice(0, 4)) {
          clarOptions.push(item.opt);
        }
      }

      const clarKb = buildClarificationInlineKeyboard(chatKey, clarOptions);
      if (clarKb) {
        const stripped = stripNumberedOptionLines(clarMsg);
        if (stripped) clarMsg = stripped;
      }

      if (clarOptions.length > 0) {
        setPendingClarification(chatKey, {
          intencionOriginal: detectedIntent.intencion,
          preguntaTexto: clarMsg,
          originalQuestion: question,
          originalIntent: detectedIntent,
          opciones: clarOptions,
        });
      }

      await deliverReply(clarMsg, clarKb);
      pushChatHistory(String(chatId), question, clarMsg);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    if (detectedIntent.intencion === 'ayuda') {
      const helpHtml = buildAdvisorInternalHelpHtml(chatId, fromUser || 'emprendedor');
      await deliverReply(helpHtml);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    if (detectedIntent.intencion === 'otro') {
      const otherMsg = buildAdvisorOtherMessage();
      await deliverReply(otherMsg);
      pushChatHistory(String(chatId), question, otherMsg);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // Precio observado por proveedor (SIN comprar / SIN sumar a gastos, recetas ni Sheets)
    if (detectedIntent.intencion === 'anotar_precio_proveedor') {
      const existingActiveStore = await getActiveStoreSession(chatKey);
      const pendingBefore = getPendingObservedDraft(chatKey);
      const built = await evaluateAndBuildObservedPrice({
        question,
        intent: detectedIntent,
        expenses,
        observedPrices,
        suppliers,
        usdRate: rates.usd,
        imageBase64,
        mimeType,
        audioBase64,
        audioMimeType,
        preExtractedPhoto: preExtractedObserved,
        pendingCandidate: preExtractedObserved ? pendingBefore?.candidate : undefined,
        defaultProveedor: existingActiveStore?.proveedor,
      });

      // Si Gemini detectó "estoy en Saturno, anota esto", activamos/cambiamos el Modo Ráfaga automáticamente
      let activeStore = existingActiveStore;
      let justActivatedStore = false;
      if (built.activarModoTienda && built.comercioActivado) {
        await setActiveStoreSession(chatKey, built.comercioActivado, false);
        activeStore = {
          proveedor: built.comercioActivado,
          startedAt: Date.now(),
          updatedAt: Date.now(),
        };
        justActivatedStore = true;
      }

      const baseAnswerHtml = formatObservedPriceSavedHtml(built);
      const modeFooterHtml = activeStore
        ? justActivatedStore
          ? `\n🛒 <i>Activé Modo <b>${escapeTelegramHtml(activeStore.proveedor)}</b> (25 min sin actividad). Las próximas fotos o notas de voz se anotan directo ahí.</i>`
          : built.ok
          ? `\n🛒 <i>Modo ${escapeTelegramHtml(activeStore.proveedor)} activo · se apaga tras 25 min sin actividad</i>`
          : ''
        : '';
      const answerHtml = `${baseAnswerHtml}${modeFooterHtml}`;

      if (!built.ok || !built.entry) {
        if (built.pendingCandidate && built.missingField) {
          pendingObservedDrafts.set(chatKey, {
            candidate: built.pendingCandidate,
            missingField: built.missingField,
            ambiguousPriceOptions: built.ambiguousPriceOptions,
            createdAt: Date.now(),
          });
        }
        const replyKb =
          built.missingField === 'ambiguous_price' &&
          built.ambiguousPriceOptions &&
          built.ambiguousPriceOptions.length > 0
            ? {
                inline_keyboard: [
                  built.ambiguousPriceOptions.map((opt, idx) => ({
                    text: opt.label,
                    callback_data: `opp:${chatKey}:${idx}`,
                  })),
                  [{ text: 'Cancelar', callback_data: `opc:${chatKey}` }],
                ],
              }
            : activeStore
            ? {
                inline_keyboard: [
                  [{ text: `✅ Terminé en ${activeStore.proveedor}`, callback_data: `stend:${chatKey}` }],
                ],
              }
            : undefined;
        await deliverReply(answerHtml, replyKb);
        pushChatHistory(chatKey, question, answerHtml);
        state.lastProcessedAt = Date.now();
        state.lastError = null;
        return;
      }

      pendingObservedDrafts.delete(chatKey);
      if (activeStore && !justActivatedStore) {
        await setActiveStoreSession(chatKey, activeStore.proveedor, true);
      }

      const entriesToPreview: SupplierObservedPrice[] =
        built.entries && built.entries.length > 0
          ? built.entries.map((x) => x.entry)
          : [built.entry];

      const previewDraftId = generateObservedPreviewId();
      const previewHtml =
        formatObservedPricePreviewHtml({
          entries: entriesToPreview,
          fromPhoto: built.fromPhoto,
          tasaDolarBCV: built.tasaDolarBCV || rates.usd,
          monedaDetectada: built.monedaDetectada,
          mejorAlternativa: built.mejorAlternativa,
        }) + (justActivatedStore && activeStore
          ? `\n\n🛒 <i>Activé Modo <b>${escapeTelegramHtml(activeStore.proveedor)}</b> (25 min sin actividad).</i>`
          : '');
      const previewKb = buildObservedPreviewKeyboard(
        previewDraftId,
        entriesToPreview.length,
        activeStore?.proveedor,
        chatKey
      );
      const sentMsgId = await deliverReply(previewHtml, previewKb);
      await saveObservedPreviewDraft({
        id: previewDraftId,
        draftType: 'observed_price_preview',
        chatId: chatKey,
        entries: entriesToPreview,
        fromPhoto: Boolean(built.fromPhoto),
        monedaDetectada: built.monedaDetectada,
        tasaDolarBCV: built.tasaDolarBCV || rates.usd,
        batchIdPrefix: built.batchIdPrefix,
        awaitingCorrection: false,
        statusMessageId: sentMsgId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      pushChatHistory(chatKey, question, previewHtml);
      setChatFollowUpState(chatKey, {
        lastIntent: 'anotar_precio_proveedor',
        lastProducto: built.entry.nombre,
      });
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // TAREA B2 — Handler estrella: presupuesto_pedido (con cálculos cerrados en código + botón Guardar como cotización)
    if (detectedIntent.intencion === 'presupuesto_pedido') {
      if (!activeMessageId) {
        const placeholder = await sendServerTelegramMessage(
          token,
          chatId,
          '🧾 <i>Calculando presupuesto con tus precios reales de insumos, recetas y adicionales...</i>'
        );
        activeMessageId = placeholder.messageId;
      }

      const budget =
        (!preResolvedCandidate && detectedIntent.precomputed?.orderBudget) ||
        computeOrderBudgetFromFirebase({
          question,
          intent: detectedIntent,
          recipes,
          expenses,
          observedPrices,
          catalog: cachedCatalog,
          addOns: cachedAddOns,
          usdRate: rates.usd,
          eurRate: rates.eur,
        });

      if (budget.necesitaAclaracionTamano) {
        const sizeOptions = buildCanonicalSizeClarificationOptions();
        const sizeClarHtml = formatNumberedClarificationHtml(
          sizeOptions,
          `🤔 No reconocí el tamaño "<b>${escapeTelegramHtml(budget.tamanoNoReconocido || detectedIntent.unidad || '')}</b>". ¿Qué tamaño quieres para <b>${escapeTelegramHtml(budget.recetaBaseNombre || 'la torta')}</b>?`
        );
        setPendingClarification(chatKey, {
          intencionOriginal: 'presupuesto_pedido',
          preguntaTexto: sizeClarHtml,
          originalQuestion: question,
          originalIntent: {
            ...detectedIntent,
            receta: budget.recetaBaseNombre || detectedIntent.receta,
          },
          opciones: sizeOptions,
        });
        await deliverReply(sizeClarHtml, buildClarificationInlineKeyboard(chatKey, sizeOptions));
        pushChatHistory(chatKey, question, sizeClarHtml);
        state.lastProcessedAt = Date.now();
        state.lastError = null;
        return;
      }

      const answerHtml = await formatOrderBudgetWithGeminiOrFallback(budget, question);
      pushChatHistory(chatKey, question, answerHtml);
      setChatFollowUpState(chatKey, {
        lastIntent: 'presupuesto_pedido',
        lastReceta: budget.recetaBaseNombre || detectedIntent.receta,
        lastAdicionales: budget.adicionales.map((a) => a.nombre),
        lastTamano: budget.tamanoResueltoLabel || detectedIntent.unidad,
        lastCantidad: detectedIntent.cantidad,
        lastUnidad: budget.tamanoResueltoLabel || detectedIntent.unidad,
      });

      if (budget.modo === 'existing_recipe' || budget.modo === 'custom_ingredients') {
        const quoteId = `cot_${generateShortDraftId()}`;
        const recommendedOpt =
          budget.opcionesPrecioSugerido.find((o) => o.margenObjetivoPct === 50) ||
          budget.opcionesPrecioSugerido[0];
        const autoSaveQuote = Boolean(detectedIntent.precomputed?.autoSaveQuote);

        const kb: TelegramInlineKeyboardMarkup | undefined = autoSaveQuote
          ? undefined
          : {
              inline_keyboard: [
                [
                  { text: '💾 Guardar como cotización', callback_data: `cs:${quoteId}` },
                  { text: '❌ Descartar', callback_data: `cx:${quoteId}` },
                ],
              ],
            };

        const finalQuoteHtml = autoSaveQuote
          ? `${answerHtml}\n\n✅ <b>Cotización guardada</b> (<code>#${escapeTelegramHtml(quoteId)}</code>)`
          : answerHtml;

        const deliveredMsgId = await deliverReply(finalQuoteHtml, kb);
        const quoteDraft: TelegramExpenseDraft = {
          id: quoteId,
          draftKind: 'quotation',
          chatId: String(chatId),
          messageId: deliveredMsgId,
          fromUser: fromUser || 'Emprendedor',
          rawInputType: 'text',
          rawText: question,
          fecha: getCaracasTodayDate(),
          tasaDolar: rates.usd,
          tasaFuente: 'BCV Dólar',
          proveedor: budget.recetaBaseNombre || 'Pedido personalizado',
          metodoPago: 'por_definir',
          items: [],
          quotation: {
            titulo: budget.titulo,
            modo: budget.modo,
            costoTotalUSD: budget.resumenTotales.costoTotalCalculadoUSD,
            costoTotalBs: budget.resumenTotales.costoTotalCalculadoBs,
            precioSugeridoUSD:
              budget.resumenTotales.precioCatalogoConAdicionalesUSD ??
              recommendedOpt?.precioTotalUSD ??
              0,
            precioSugeridoBs:
              budget.resumenTotales.precioCatalogoConAdicionalesBs ??
              recommendedOpt?.precioTotalBs ??
              0,
            margenSugeridoPct:
              budget.resumenTotales.margenCatalogoPct ??
              recommendedOpt?.margenRealPct ??
              0,
            adicionalesNombres: budget.adicionales.map((a) => a.nombre),
            faltantes: budget.faltantes,
            resumenHtml: finalQuoteHtml,
          },
          estado: autoSaveQuote ? 'confirmado' : 'pendiente',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await saveExpenseDraftToFirestore(quoteDraft);
      } else {
        const closeRecOpts = collectCloseRecipeCandidates(detectedIntent.receta || question, recipes).slice(0, 5);
        if (closeRecOpts.length > 0) {
          const clarHtml = formatNumberedClarificationHtml(
            closeRecOpts,
            '🤔 No conseguí esa receta exacta en tu recetario. ¿A cuál te refieres? (O pásame los ingredientes con cantidades)'
          );
          setPendingClarification(chatKey, {
            intencionOriginal: 'presupuesto_pedido',
            preguntaTexto: clarHtml,
            originalQuestion: question,
            originalIntent: detectedIntent,
            opciones: closeRecOpts,
          });
          await deliverReply(clarHtml, buildClarificationInlineKeyboard(chatKey, closeRecOpts));
        } else {
          await deliverReply(answerHtml);
        }
      }

      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // TAREA B3 — Handler 1: costo_receta
    if (detectedIntent.intencion === 'costo_receta') {
      if (!activeMessageId) {
        const placeholder = await sendServerTelegramMessage(
          token,
          chatId,
          '🎂 <i>Calculando el escandallo real de tu receta...</i>'
        );
        activeMessageId = placeholder.messageId;
      }

      const effectiveRecipeList =
        preResolvedCandidate?.tipo === 'receta' && preResolvedCandidate.id
          ? recipes.filter((r) => r.id === preResolvedCandidate.id)
          : recipes;

      const costRes =
        (!preResolvedCandidate && detectedIntent.precomputed?.recipeCost) ||
        computeRecipeCostBreakdown({
          question,
          intent: detectedIntent,
          recipes: effectiveRecipeList.length > 0 ? effectiveRecipeList : recipes,
          expenses,
          usdRate: rates.usd,
          eurRate: rates.eur,
          catalog: cachedCatalog,
        });

      let answerHtml = await formatRecipeCostWithGeminiOrFallback(costRes, question);
      let recipeClarKb: TelegramInlineKeyboardMarkup | undefined;
      if (!costRes.encontrada && !costRes.soloEnCatalogo && recipes.length > 0) {
        const recipeOpts = collectCloseRecipeCandidates(detectedIntent.receta || question, recipes).slice(0, 5);
        if (recipeOpts.length > 0) {
          answerHtml = formatNumberedClarificationHtml(
            recipeOpts,
            '🤔 No ubiqué esa receta exacta. ¿Cuál quieres revisar?'
          );
          setPendingClarification(chatKey, {
            intencionOriginal: 'costo_receta',
            preguntaTexto: answerHtml,
            originalQuestion: question,
            originalIntent: detectedIntent,
            opciones: recipeOpts,
          });
          recipeClarKb = buildClarificationInlineKeyboard(chatKey, recipeOpts);
        } else {
          clearPendingClarification(chatKey);
        }
      } else {
        clearPendingClarification(chatKey);
      }

      pushChatHistory(chatKey, question, answerHtml);
      setChatFollowUpState(chatKey, {
        lastIntent: 'costo_receta',
        lastReceta: costRes.recetaNombre || detectedIntent.receta,
        lastTamano: detectedIntent.unidad,
        lastCantidad: detectedIntent.cantidad,
        lastUnidad: detectedIntent.unidad,
      });
      await deliverReply(answerHtml, recipeClarKb);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // TAREA B3 — Handler 2: nueva_receta (guarda borrador en Firestore + desglose de costos)
    if (detectedIntent.intencion === 'nueva_receta') {
      if (!activeMessageId) {
        const placeholder = await sendServerTelegramMessage(
          token,
          chatId,
          '📝 <i>Armando el borrador de receta y buscando tus costos reales...</i>'
        );
        activeMessageId = placeholder.messageId;
      }

      const built = buildNewDraftRecipeFromTelegram({
        question,
        intent: detectedIntent,
        recipes,
        expenses,
        addOns: cachedAddOns,
        usdRate: rates.usd,
        eurRate: rates.eur,
        draftRecipeId: `rec-tg-${generateShortDraftId()}`,
      });

      if (!built.valido || !built.draftRecipe) {
        const clarHtml =
          built.preguntaAclaracion ||
          '🤔 Dime el nombre de la receta y sus ingredientes para armarte el borrador.';
        await deliverReply(clarHtml);
        pushChatHistory(String(chatId), question, clarHtml);
        state.lastProcessedAt = Date.now();
        state.lastError = null;
        return;
      }

      await saveDraftRecipeToFirestore(built.draftRecipe);
      const answerHtml = await formatNewRecipeDraftWithGeminiOrFallback(built, question);
      pushChatHistory(String(chatId), question, answerHtml);
      await deliverReply(answerHtml, {
        inline_keyboard: [
          [{ text: '🗑️ Borrar borrador', callback_data: `rd:${built.draftRecipe.id}` }],
        ],
      });
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // TAREA B4-A + B1.5 — Handler estrella: consulta_insumo (última compra 90d, mejor histórico, veredicto %, familias y aclaración con memoria)
    if (detectedIntent.intencion === 'consulta_insumo') {
      const ingRes =
        (!preResolvedCandidate && detectedIntent.precomputed?.ingredientQuery) ||
        analyzeIngredientQuery({
          question: effectiveQuestion,
          intent: detectedIntent,
          expenses,
          observedPrices,
          usdRate: rates.usd,
          todayDate: getCaracasTodayDate(),
          resolvedCandidate:
            preResolvedCandidate?.tipo === 'insumo' ? preResolvedCandidate : undefined,
        });
      const answerHtml = formatIngredientQueryHtml(ingRes);
      console.log(
        `[TelegramAdvisor B4-A] consulta_insumo buscado="${ingRes.productoBuscado}" resuelto="${ingRes.productoResuelto || ''}" modo=${ingRes.modo} compras90d=${ingRes.totalComprasEnVentana} proveedores=${ingRes.rankingProveedores.length} aclaracion=${Boolean(ingRes.necesitaAclaracion)}`
      );
      let clarKb: TelegramInlineKeyboardMarkup | undefined;
      if (ingRes.necesitaAclaracion && ingRes.opcionesAclaracionDetalle?.length) {
        setPendingClarification(chatKey, {
          intencionOriginal: 'consulta_insumo',
          preguntaTexto: answerHtml,
          originalQuestion: question,
          originalIntent: detectedIntent,
          opciones: ingRes.opcionesAclaracionDetalle,
        });
        clarKb = buildClarificationInlineKeyboard(chatKey, ingRes.opcionesAclaracionDetalle);
      } else {
        clearPendingClarification(chatKey);
      }
      pushChatHistory(chatKey, question, answerHtml);
      setChatFollowUpState(chatKey, {
        lastIntent: 'consulta_insumo',
        lastProducto: ingRes.necesitaAclaracion
          ? ingRes.productoBuscado
          : ingRes.productoResuelto || detectedIntent.producto || ingRes.productoBuscado,
      });
      await deliverReply(answerHtml, clarKb);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // TAREA B4 — Handler 1: comparar_precios (usa purchaseAnalytics.ts; si trae precios inline en texto, deja pasar a tryDirectComparisonFallback)
    if (detectedIntent.intencion === 'comparar_precios') {
      const hasInlineOfferPrices =
        /\$\s*\d+|\d+(?:[.,]\d+)?\s*(?:\$|usd|dolares?|dolar|bs|bolivares)\b/i.test(question);
      if (!hasInlineOfferPrices) {
        const comp =
          detectedIntent.precomputed?.supplierComparison ||
          analyzeSupplierPriceComparison({
            question,
            intent: detectedIntent,
            expenses,
            observedPrices,
            usdRate: rates.usd,
          });
        const answerHtml = formatSupplierComparisonHtml(comp);
        pushChatHistory(chatKey, question, answerHtml);
        setChatFollowUpState(chatKey, {
          lastIntent: 'comparar_precios',
          lastProducto: comp.productoConsultado || detectedIntent.producto,
        });
        await deliverReply(answerHtml);
        state.lastProcessedAt = Date.now();
        state.lastError = null;
        return;
      }
    }

    // TAREA B4 — Handler 2: conviene_esta_compra (veredicto rápido <5s en súper por texto o foto)
    if (detectedIntent.intencion === 'conviene_esta_compra') {
      const evalRes =
        (!imageBase64 && detectedIntent.precomputed?.purchaseEval) ||
        (await evaluateSupermarketOffer({
          question,
          intent: detectedIntent,
          expenses,
          observedPrices,
          recipes,
          usdRate: rates.usd,
          eurRate: rates.eur,
          imageBase64,
          mimeType,
        }));
      const answerHtml = formatSupermarketVerdictHtml(evalRes);
      pushChatHistory(chatKey, question, answerHtml);
      setChatFollowUpState(chatKey, {
        lastIntent: 'conviene_esta_compra',
        lastProducto: evalRes.producto || detectedIntent.producto,
      });
      await deliverReply(answerHtml);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // TAREA B5 — Handler 1: consultar_dato (SOLO ADMIN)
    if (detectedIntent.intencion === 'consultar_dato') {
      const usersCfgForRole = await loadAssistantUsersConfig();
      const callerRole = resolveTelegramRole(String(chatId), usersCfgForRole, state.authorizedChatId);
      if (callerRole === 'mama') {
        await deliverReply('🔒 Esta consulta de ventas, caja y deudas está reservada para el administrador. Puedes preguntarme presupuestos de recetas, precios históricos o registrar compras.');
        return;
      }
      let dataSummary = detectedIntent.precomputed?.businessStats;
      if (!dataSummary) {
        const { debts, synced } = await loadDebtsFromFirestore();
        dataSummary = computeBusinessDataQuery({
          question,
          sales,
          expenses,
          debts,
          debtsSynced: synced,
          usdRate: rates.usd,
          eurRate: rates.eur,
        });
      }
      const answerHtml = formatBusinessDataQueryHtml(dataSummary);
      pushChatHistory(chatKey, question, answerHtml);
      setChatFollowUpState(chatKey, { lastIntent: 'consultar_dato' });
      await deliverReply(answerHtml);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // TAREA B5 — Handler 2: analisis_negocio (SOLO ADMIN)
    if (detectedIntent.intencion === 'analisis_negocio') {
      const usersCfgForRole = await loadAssistantUsersConfig();
      const callerRole = resolveTelegramRole(String(chatId), usersCfgForRole, state.authorizedChatId);
      if (callerRole === 'mama') {
        await deliverReply('🔒 El análisis financiero del negocio está reservado para el administrador.');
        return;
      }
      if (!activeMessageId) {
        const placeholder = await sendServerTelegramMessage(
          token,
          chatId,
          '📊 <i>Analizando rentabilidad real, gastos del mes y tendencia de insumos...</i>'
        );
        activeMessageId = placeholder.messageId;
      }
      const analysis =
        detectedIntent.precomputed?.businessAnalysis ||
        computeBusinessAnalysis({
          question,
          recipes,
          expenses,
          sales,
          usdRate: rates.usd,
          eurRate: rates.eur,
        });
      const answerHtml = await formatBusinessAnalysisWithGeminiOrFallback(analysis, question);
      pushChatHistory(chatKey, question, answerHtml);
      setChatFollowUpState(chatKey, { lastIntent: 'analisis_negocio' });
      await deliverReply(answerHtml);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    const { debts, synced: debtsSynced } = await loadDebtsFromFirestore();
    const queryPayload = {
      chatId: String(chatId),
      question,
      recipes,
      expenses,
      observedPrices,
      catalog: cachedCatalog,
      addOns: cachedAddOns,
      sales,
      debts,
      debtsSynced,
      usdRate: rates.usd,
      eurRate: rates.eur,
      detectedIntent,
    };

    // Fast-path direct DB answer without waking Gemini or creating a temporary placeholder
    const directDbAnswer = tryAnswerTelegramQueryDirectlyFromDb(queryPayload);
    if (directDbAnswer) {
      await deliverReply(directDbAnswer);
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // Complex query or comparison -> show progress placeholder only if needed before invoking AI
    if (!activeMessageId) {
      const placeholder = await sendServerTelegramMessage(
        token,
        chatId,
        isComparisonCommand || detectedIntent.intencion === 'comparar_precios'
          ? '⚖️ <i>Comparando precios contra tu historial de gastos, proveedores y recetas...</i>'
          : '💬 <i>Consultando tus costos, recetas y tasa BCV...</i>'
      );
      activeMessageId = placeholder.messageId;
    }

    const answerHtml = await Promise.race<string>([
      answerTelegramQueryWithGemini(queryPayload),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('advisor-8s-timeout')), 8500)
      ),
    ]);
    await deliverReply(answerHtml);
    setChatFollowUpState(chatKey, {
      lastIntent: detectedIntent.intencion,
      lastReceta: detectedIntent.receta,
      lastProducto: detectedIntent.producto,
      lastAdicionales: detectedIntent.adicionales,
    });

    state.lastProcessedAt = Date.now();
    state.lastError = null;
  } catch (err: any) {
    const rawMsg = String(err?.message || err || '');
    console.error('[ServerTelegram] Query advisor error:', rawMsg);
    const errMsg = '⚡ Se me cruzó el cable, intenta de nuevo.';
    if (activeMessageId) {
      await editServerTelegramMessage(token, chatId, activeMessageId, errMsg, { inline_keyboard: [] });
    } else {
      await sendServerTelegramMessage(token, chatId, errMsg);
    }
  } finally {
    clearInterval(typingInterval);
  }
}

async function handleTelegramCallbackQuery(update: any): Promise<Sale | null> {
  const cb = update.callback_query;
  const token = state.botToken.trim();
  if (!cb || !token) return null;

  const callbackId: string = cb.id;
  const data: string = String(cb.data || '');
  const chatId = cb.message?.chat?.id;
  const messageId: number | undefined = cb.message?.message_id;
  const senderName = [cb.from?.first_name, cb.from?.last_name].filter(Boolean).join(' ').trim() || cb.from?.username || 'Usuario';

  const usersCfgForCb = await loadAssistantUsersConfig();
  const cbRole = chatId ? resolveTelegramRole(String(chatId), usersCfgForCb, state.authorizedChatId) : null;
  if (state.authorizedChatId && chatId && cbRole === null) {
    await answerTelegramCallbackQuery(token, callbackId, 'Chat no autorizado para modificar Canelia.', true);
    return null;
  }

  const parts = data.split(':');
  const action = parts[0];
  const draftId = parts[1];

  if (!draftId) {
    await answerTelegramCallbackQuery(token, callbackId, 'Acción no reconocida.');
    return null;
  }

  // Handle inline clarification buttons: clar:<chatId>:<idx>
  if (action === 'clar') {
    const targetChatId = parts[1];
    const optIdx = parseInt(parts[2] || '', 10);
    const effectiveChatId = chatId ?? targetChatId;
    if (!targetChatId || isNaN(optIdx) || optIdx < 0) {
      await answerTelegramCallbackQuery(token, callbackId, 'Opción no válida.');
      return null;
    }

    const clarResult = handlePendingClarificationTurn(String(effectiveChatId), String(optIdx + 1));
    if (clarResult.action !== 'resolved') {
      await answerTelegramCallbackQuery(token, callbackId, 'Esta aclaración ya expiró o fue respondida.');
      if (chatId && messageId) {
        await editServerTelegramMessage(
          token,
          chatId,
          messageId,
          escapeTelegramHtml(cb.message?.text || 'Consulta anterior cerrada.'),
          { inline_keyboard: [] }
        );
      }
      return null;
    }

    const dispatched = buildResolvedClarificationDispatch(clarResult);
    const opt = clarResult.chosenOption;
    await answerTelegramCallbackQuery(token, callbackId, `✅ ${opt.nombre.slice(0, 36)}`);
    if (chatId && messageId) {
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        `⏳ <i>Calculando con: <b>${escapeTelegramHtml(opt.nombre)}</b>...</i>`,
        { inline_keyboard: [] }
      );
    }

    console.log(
      `[TelegramAdvisor ClarBtn] Botón tocado: idx=${optIdx} -> "${opt.nombre}" (tipo=${opt.tipo}, intent=${clarResult.intencionOriginal})`
    );

    await processQueryAndReplyOnTelegram({
      token,
      chatId: effectiveChatId,
      question: dispatched.question,
      fromUser: senderName,
      statusMessageId: messageId,
      preDetectedIntent: dispatched.intent,
      preResolvedCandidate: dispatched.preResolvedCandidate,
    });
    return null;
  }

  // Handle 1-tap observed price ambiguity confirmation: opp:<chatId>:<idx>
  if (action === 'opp') {
    const targetChatId = parts[1];
    const optIdx = parseInt(parts[2] || '', 10);
    const effectiveChatKey = String(chatId ?? targetChatId);
    const pendingObs = getPendingObservedDraft(effectiveChatKey);
    const chosen =
      pendingObs?.ambiguousPriceOptions && !isNaN(optIdx)
        ? pendingObs.ambiguousPriceOptions[optIdx]
        : undefined;

    if (!pendingObs || !chosen) {
      await answerTelegramCallbackQuery(token, callbackId, 'Esta opción ya expiró. Envía el precio de nuevo.');
      if (chatId && messageId) {
        await editServerTelegramMessage(
          token,
          chatId,
          messageId,
          '<i>Opción expirada. Envía el precio nuevamente si deseas anotarlo.</i>',
          { inline_keyboard: [] }
        );
      }
      return null;
    }

    pendingObservedDrafts.delete(effectiveChatKey);
    await answerTelegramCallbackQuery(token, callbackId, `Anotando ${chosen.label}...`);
    const [{ expenses, suppliers }, observedPrices, rates] = await Promise.all([
      loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: true }),
      loadObservedPricesFromFirestore(),
      fetchBcvRatesTodayServer(),
    ]);
    const built = await evaluateAndBuildObservedPrice({
      question: `${chosen.precio} ${chosen.moneda}`,
      intent: {
        intencion: 'anotar_precio_proveedor',
        confianza: 'alta',
        precioOferta: chosen.precio,
        monedaOferta: chosen.moneda,
      },
      expenses,
      observedPrices,
      suppliers,
      usdRate: rates.usd,
      pendingCandidate: {
        ...pendingObs.candidate,
        precio: chosen.precio,
        moneda: chosen.moneda,
      },
      allowBarePrice: true,
      skipAmbiguityCheck: true,
    });
    if (built.ok && built.entry) {
      const previewDraftId = generateObservedPreviewId();
      const activeStoreNow = await getActiveStoreSession(effectiveChatKey);
      const previewHtml = formatObservedPricePreviewHtml({
        entries: [built.entry],
        fromPhoto: built.fromPhoto,
        tasaDolarBCV: built.tasaDolarBCV || rates.usd,
        monedaDetectada: built.monedaDetectada,
        mejorAlternativa: built.mejorAlternativa,
      });
      const kb = buildObservedPreviewKeyboard(
        previewDraftId,
        1,
        activeStoreNow?.proveedor,
        effectiveChatKey
      );
      let sentMsgId = messageId;
      if (chatId && messageId) {
        const okEdit = await editServerTelegramMessage(token, chatId, messageId, previewHtml, kb);
        if (!okEdit) {
          const sent = await sendServerTelegramMessage(token, chatId, previewHtml, kb);
          sentMsgId = sent.messageId;
        }
      } else if (chatId) {
        const sent = await sendServerTelegramMessage(token, chatId, previewHtml, kb);
        sentMsgId = sent.messageId;
      }
      await saveObservedPreviewDraft({
        id: previewDraftId,
        draftType: 'observed_price_preview',
        chatId: effectiveChatKey,
        entries: [built.entry],
        fromPhoto: Boolean(built.fromPhoto),
        monedaDetectada: built.monedaDetectada,
        tasaDolarBCV: built.tasaDolarBCV || rates.usd,
        batchIdPrefix: built.batchIdPrefix,
        awaitingCorrection: false,
        statusMessageId: sentMsgId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      pushChatHistory(effectiveChatKey, chosen.label, previewHtml);
      return null;
    }
    const html = formatObservedPriceSavedHtml(built);
    if (chatId && messageId) {
      await editServerTelegramMessage(token, chatId, messageId, html, { inline_keyboard: [] });
    }
    return null;
  }

  if (action === 'opc') {
    const targetChatId = parts[1];
    pendingObservedDrafts.delete(String(chatId ?? targetChatId));
    await answerTelegramCallbackQuery(token, callbackId, 'Cancelado');
    if (chatId && messageId) {
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        '<i>Nota cancelada.</i>',
        { inline_keyboard: [] }
      );
    }
    return null;
  }

  // Confirmar y guardar borrador de precio observado: opok:<draftId>
  if (action === 'opok') {
    const preview = await getObservedPreviewById(draftId);
    if (!preview || !preview.entries || preview.entries.length === 0) {
      await answerTelegramCallbackQuery(token, callbackId, 'Este borrador ya fue procesado o expiró.');
      if (chatId && messageId) {
        await editServerTelegramMessage(
          token,
          chatId,
          messageId,
          '<i>Este borrador ya fue procesado o expiró.</i>',
          { inline_keyboard: [] }
        );
      }
      return null;
    }

    await answerTelegramCallbackQuery(token, callbackId, 'Guardando...');
    const savedOk = await addObservedPricesBatchToFirestore(preview.entries);
    if (!savedOk) {
      await answerTelegramCallbackQuery(token, callbackId, 'Error guardando. Intenta de nuevo.');
      return null;
    }

    const effectiveChatKey = String(chatId ?? preview.chatId);
    await deleteObservedPreviewDraft(preview.id, effectiveChatKey);
    const activeStore = await getActiveStoreSession(effectiveChatKey);
    if (activeStore) {
      await setActiveStoreSession(effectiveChatKey, activeStore.proveedor, true);
    }

    const observedPrices = await loadObservedPricesFromFirestore();
    const supName = preview.entries[0].proveedor;
    const totalEnProveedor = observedPrices.filter((o) =>
      normalizeText(o.proveedor || '') === normalizeText(supName)
    ).length;

    const savedHtml =
      formatObservedPriceSavedHtml({
        ok: true,
        entry: preview.entries[0],
        entries: preview.entries.map((entry) => ({ entry })),
        batchIdPrefix: preview.batchIdPrefix,
        fromPhoto: preview.fromPhoto,
        totalEnProveedor,
        tasaDolarBCV: preview.tasaDolarBCV,
        monedaDetectada: preview.monedaDetectada,
      }) +
      (activeStore
        ? `\n🛒 <i>Modo ${escapeTelegramHtml(activeStore.proveedor)} activo · se apaga tras 25 min sin actividad</i>`
        : '');

    const deleteButtons: TelegramInlineKeyboardMarkup['inline_keyboard'] = [];
    if (preview.entries.length === 1) {
      deleteButtons.push([{ text: '🗑️ Borrar nota', callback_data: `op:${preview.entries[0].id}` }]);
    } else {
      if (preview.entries.length <= 8) {
        for (let i = 0; i < preview.entries.length; i += 2) {
          const pair = preview.entries.slice(i, i + 2).map((it) => ({
            text: `🗑️ ${it.nombre.slice(0, 20)}`,
            callback_data: `op:${it.id}`,
          }));
          deleteButtons.push(pair);
        }
      }
      if (preview.batchIdPrefix) {
        deleteButtons.push([
          {
            text: `🗑️ Borrar todos (${preview.entries.length})`,
            callback_data: `opa:${preview.batchIdPrefix}`,
          },
        ]);
      }
    }
    if (activeStore) {
      deleteButtons.push([
        { text: `✅ Terminé en ${activeStore.proveedor}`, callback_data: `stend:${effectiveChatKey}` },
      ]);
    }
    if (chatId && messageId) {
      await editServerTelegramMessage(token, chatId, messageId, savedHtml, { inline_keyboard: deleteButtons });
    } else if (chatId) {
      await sendServerTelegramMessage(token, chatId, savedHtml, { inline_keyboard: deleteButtons });
    }
    return null;
  }

  // Pedir corrección sobre un borrador de precio observado: opfx:<draftId>
  if (action === 'opfx') {
    const preview = await getObservedPreviewById(draftId);
    if (!preview || !preview.entries || preview.entries.length === 0) {
      await answerTelegramCallbackQuery(token, callbackId, 'Este borrador ya expiró.');
      return null;
    }
    await saveObservedPreviewDraft({
      ...preview,
      awaitingCorrection: true,
      updatedAt: Date.now(),
    });
    await answerTelegramCallbackQuery(token, callbackId, 'Dime qué quieres corregir');
    if (chatId) {
      await sendServerTelegramMessage(
        token,
        chatId,
        '✏️ <b>¿Qué quieres corregir de este borrador?</b>\n' +
          '<i>Escríbeme o mándame una nota de voz diciendo solo lo que cambia.\n' +
          'Ej: «el precio es 1,02», «son 500 ml», «es en Fasto», «quita miel» o «elimina el 2».</i>'
      );
    }
    return null;
  }

  // Descartar borrador de precio observado: opno:<draftId>
  if (action === 'opno') {
    const preview = await getObservedPreviewById(draftId);
    const effectiveChatKey = String(chatId ?? preview?.chatId ?? '');
    await deleteObservedPreviewDraft(draftId, effectiveChatKey);
    await answerTelegramCallbackQuery(token, callbackId, 'Borrador descartado');
    if (chatId && messageId) {
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        '🗑️ <i>Borrador descartado (no se guardó nada).</i>',
        { inline_keyboard: [] }
      );
    }
    return null;
  }

  // Eliminar proveedor recién creado desde /proveedor: spdel:<supplierId>
  if (action === 'spdel') {
    const deleted = await deleteSupplierInFirestore(draftId);
    await answerTelegramCallbackQuery(
      token,
      callbackId,
      deleted ? '🗑️ Proveedor eliminado' : 'Este proveedor ya no existe'
    );
    if (chatId && messageId) {
      const prevText = cb.message?.text
        ? escapeTelegramHtml(cb.message.text)
        : '🏪 <b>Proveedor registrado</b>';
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        `${prevText}\n\n${deleted ? '🗑️ <i>Proveedor eliminado de la app.</i>' : '<i>Ya había sido eliminado.</i>'}`,
        { inline_keyboard: [] }
      );
    }
    return null;
  }

  // Exit supermarket burst mode: stend:<chatId>
  if (action === 'stend') {
    const targetChatId = parts[1];
    const effectiveChatKey = String(chatId ?? targetChatId);
    const prev = await getActiveStoreSession(effectiveChatKey);
    await clearActiveStoreSession(effectiveChatKey);
    const storeLabel = prev?.proveedor || 'supermercado';
    await answerTelegramCallbackQuery(token, callbackId, `Listo, saliste de ${storeLabel}`);
    if (chatId && messageId && cb.message?.text) {
      const cleanedMsg = String(cb.message.text)
        .replace(/\n🛒\s*Modo\s+[^\n]+/i, '')
        .trim();
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        `${escapeTelegramHtml(cleanedMsg)}\n\n✅ <i>Modo ${escapeTelegramHtml(storeLabel)} cerrado.</i>`,
        { inline_keyboard: [] }
      );
    } else if (chatId) {
      await sendServerTelegramMessage(
        token,
        chatId,
        `✅ Listo, cerré el modo <b>${escapeTelegramHtml(storeLabel)}</b>.`
      );
    }
    return null;
  }

  // Handle draft recipe deletion from Telegram (B3)
  if (action === 'rd') {
    const deleted = await deleteDraftRecipeFromFirestore(draftId);
    await answerTelegramCallbackQuery(
      token,
      callbackId,
      deleted ? '🗑️ Borrador eliminado del Recetario' : 'Este borrador ya no existe'
    );
    if (chatId && messageId) {
      const prevText = cb.message?.text
        ? escapeTelegramHtml(cb.message.text)
        : '📝 <b>Borrador de receta</b>';
      const note = deleted
        ? '\n\n🗑️ <i>Borrador eliminado del Recetario.</i>'
        : '\n\n<i>Borrador ya eliminado previamente.</i>';
      const finalHtml =
        (prevText.length + note.length > 3950 ? prevText.slice(0, 3950 - note.length) : prevText) + note;
      await editServerTelegramMessage(token, chatId, messageId, finalHtml, { inline_keyboard: [] });
    }
    return null;
  }

  // Handle deleting all observed prices saved from one multi-item photo ("🗑️ Borrar todos")
  if (action === 'opa') {
    const removedCount = await deleteObservedPriceBatchByPrefixFromFirestore(draftId);
    await answerTelegramCallbackQuery(
      token,
      callbackId,
      removedCount > 0 ? `🗑️ ${removedCount} notas eliminadas` : 'Estas anotaciones ya fueron eliminadas'
    );
    if (chatId && messageId) {
      const prevText = cb.message?.text
        ? escapeTelegramHtml(cb.message.text)
        : '📌 <b>Precios anotados</b>';
      const note =
        removedCount > 0
          ? `\n\n🗑️ <i>Se eliminaron las ${removedCount} anotaciones de esta foto.</i>`
          : '\n\n<i>Anotaciones ya eliminadas previamente.</i>';
      const finalHtml =
        (prevText.length + note.length > 3950 ? prevText.slice(0, 3950 - note.length) : prevText) + note;
      await editServerTelegramMessage(token, chatId, messageId, finalHtml, { inline_keyboard: [] });
    }
    return null;
  }

  // Handle observed supplier price deletion from Telegram ("🗑️ Borrar nota")
  if (action === 'op') {
    const deleted = await deleteObservedPriceFromFirestore(draftId);
    await answerTelegramCallbackQuery(
      token,
      callbackId,
      deleted ? '🗑️ Precio anotado eliminado' : 'Esta anotación ya no existe'
    );
    if (chatId && messageId) {
      const prevRows = Array.isArray(cb.message?.reply_markup?.inline_keyboard)
        ? cb.message.reply_markup.inline_keyboard
        : [];
      const remainingRows = prevRows
        .map((row: any[]) =>
          Array.isArray(row)
            ? row.filter((btn: any) => btn?.callback_data !== `op:${draftId}`)
            : []
        )
        .filter((row: any[]) => row.length > 0);
      const hasOnlyBatchButton =
        remainingRows.length === 1 &&
        remainingRows[0].length === 1 &&
        String(remainingRows[0][0]?.callback_data || '').startsWith('opa:');
      const finalRows = hasOnlyBatchButton ? [] : remainingRows;
      const removedLabel = prevRows
        .flat()
        .find((btn: any) => btn?.callback_data === `op:${draftId}`)
        ?.text?.replace(/^🗑️\s*(?:Borrar\s*)?/i, '')
        ?.trim();
      const prevText = cb.message?.text
        ? escapeTelegramHtml(cb.message.text)
        : '📌 <b>Precio anotado</b>';
      const note = deleted
        ? finalRows.length > 0 && removedLabel && removedLabel.toLowerCase() !== 'nota'
          ? `\n🗑️ <i>Eliminado: ${escapeTelegramHtml(removedLabel)}</i>`
          : '\n\n🗑️ <i>Precio anotado eliminado.</i>'
        : '\n\n<i>Anotación ya eliminada previamente.</i>';
      const finalHtml =
        (prevText.length + note.length > 3950 ? prevText.slice(0, 3950 - note.length) : prevText) + note;
      await editServerTelegramMessage(token, chatId, messageId, finalHtml, {
        inline_keyboard: finalRows,
      });
    }
    return null;
  }

  const draft = await getExpenseDraftFromFirestore(draftId);
  if (!draft) {
    await answerTelegramCallbackQuery(token, callbackId, 'Este borrador ya expiró o no existe.', true);
    return null;
  }

  // Handle ambiguous intent resolution buttons
  if (action === 'ir') {
    const choice = parts[2];
    if (draft.estado !== 'pendiente') {
      await answerTelegramCallbackQuery(token, callbackId, 'Este mensaje ya fue clasificado.');
      return null;
    }

    draft.estado = 'confirmado';
    draft.updatedAt = Date.now();
    await saveExpenseDraftToFirestore(draft);

    if (choice === 'exp') {
      await answerTelegramCallbackQuery(token, callbackId, 'Analizando como gasto...');
      if (chatId && messageId) {
        await editServerTelegramMessage(
          token,
          chatId,
          messageId,
          '🧾 <i>Extrayendo detalles del gasto y consultando tasa BCV USD...</i>',
          { inline_keyboard: [] }
        );
      }
      await processExpenseInputAndSendPreview({
        token,
        chatId: chatId || draft.chatId,
        fromUser: draft.fromUser || senderName,
        rawInputType: draft.rawInputType,
        text: draft.rawText,
        statusMessageId: messageId,
      });
      return null;
    }

    if (choice === 'sale') {
      await answerTelegramCallbackQuery(token, callbackId, 'Preparando vista previa de la venta...');
      await registerSaleFromTelegramText({
        orderText: draft.rawText || '',
        updateId: update.update_id,
        chatId: chatId || draft.chatId,
        fromUser: draft.fromUser || senderName,
        token,
        replaceMessageId: messageId,
      });
      return null;
    }

    if (choice === 'query') {
      await answerTelegramCallbackQuery(token, callbackId, 'Consultando costos y precios...');
      if (chatId && messageId) {
        await editServerTelegramMessage(
          token,
          chatId,
          messageId,
          '💬 <i>Consultando tus costos, recetas y tasa BCV...</i>',
          { inline_keyboard: [] }
        );
      }
      await processQueryAndReplyOnTelegram({
        token,
        chatId: chatId || draft.chatId,
        question: draft.rawText || '',
        fromUser: draft.fromUser || senderName,
        statusMessageId: messageId,
      });
      return null;
    }
  }

  if (draft.estado !== 'pendiente') {
    await answerTelegramCallbackQuery(
      token,
      callbackId,
      draft.estado === 'confirmado'
        ? draft.draftKind === 'quotation'
          ? 'Esta cotización ya fue guardada.'
          : draft.draftKind === 'sale'
          ? 'Esta venta ya fue ejecutada y registrada.'
          : 'Esta factura ya fue confirmada y guardada.'
        : 'Este borrador fue cancelado.'
    );
    return null;
  }

  if (action === 'sx') {
    await saveExpenseDraftToFirestore({
      ...draft,
      estado: 'cancelado',
      updatedAt: Date.now(),
    });
    if (chatId && messageId) {
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        '❌ <b>Venta cancelada.</b>\n<i>No se registró ningún pedido en Canelia. Puedes enviarlo de nuevo corregido cuando quieras.</i>',
        { inline_keyboard: [] }
      );
    }
    await answerTelegramCallbackQuery(token, callbackId, '❌ Venta cancelada');
    return null;
  }

  if (action === 'sc') {
    if (draft.draftKind !== 'sale' || !draft.saleDraft?.sale) {
      await answerTelegramCallbackQuery(token, callbackId, 'No se encontraron los datos de esta venta.', true);
      return null;
    }

    const claimed = await claimExpenseDraftForConfirmation(draft.id);
    if (!claimed || !claimed.saleDraft?.sale) {
      await answerTelegramCallbackQuery(token, callbackId, 'Esta venta ya fue ejecutada y registrada.');
      return null;
    }

    const finalSale: Sale = {
      ...claimed.saleDraft.sale,
      createdAt: Date.now(),
    };

    const saved = await persistSaleToFirestore(finalSale);
    if (!saved) {
      await saveExpenseDraftToFirestore({
        ...claimed,
        estado: 'pendiente',
        updatedAt: Date.now(),
      });
      await answerTelegramCallbackQuery(
        token,
        callbackId,
        '⏳ Error al guardar la venta en la base de datos. Intenta tocar Ejecutar venta de nuevo.',
        true
      );
      return null;
    }

    recentProcessedSales = [finalSale, ...recentProcessedSales.filter((s) => s.id !== finalSale.id)].slice(0, 50);
    state.lastProcessedAt = Date.now();
    state.lastError = null;

    await answerTelegramCallbackQuery(token, callbackId, '✅ ¡Venta ejecutada y registrada!');

    const confirmHtml = formatTelegramConfirmation(finalSale, claimed.saleDraft.tasaCalculada);
    if (chatId && messageId) {
      await editServerTelegramMessage(token, chatId, messageId, confirmHtml, { inline_keyboard: [] });
    } else if (chatId) {
      await sendServerTelegramMessage(token, chatId, confirmHtml);
    }

    await syncSaleToGoogleSheetsServer(finalSale);

    console.log(
      `[ServerTelegram] ✅ Sale ${finalSale.id} confirmed & saved (${finalSale.nombreProducto} - $${finalSale.totalVentaUSD})`
    );
    return finalSale;
  }

  if (action === 'cs') {
    const claimed = await claimExpenseDraftForConfirmation(draft.id);
    if (!claimed) {
      await answerTelegramCallbackQuery(token, callbackId, 'Esta cotización ya fue guardada.');
      return null;
    }
    await answerTelegramCallbackQuery(token, callbackId, '💾 Cotización guardada en Firestore');
    const baseHtml =
      draft.quotation?.resumenHtml ||
      (cb.message?.text
        ? escapeTelegramHtml(cb.message.text)
        : `🧾 <b>${escapeTelegramHtml(draft.quotation?.titulo || 'Cotización')}</b>`);
    const savedFooter = `\n\n✅ <b>Cotización guardada</b> (<code>#${escapeTelegramHtml(draft.id)}</code>)`;
    const finalHtml =
      (baseHtml.length + savedFooter.length > 3950
        ? baseHtml.slice(0, 3950 - savedFooter.length)
        : baseHtml) + savedFooter;
    if (chatId && messageId) {
      await editServerTelegramMessage(token, chatId, messageId, finalHtml, { inline_keyboard: [] });
    }
    return null;
  }

  if (action === 'cx') {
    await saveExpenseDraftToFirestore({
      ...draft,
      estado: 'cancelado',
      updatedAt: Date.now(),
    });
    await answerTelegramCallbackQuery(token, callbackId, 'Cotización descartada');
    if (chatId && messageId) {
      const baseHtml =
        draft.quotation?.resumenHtml ||
        (cb.message?.text ? escapeTelegramHtml(cb.message.text) : '🧾 <b>Presupuesto</b>');
      const dropFooter = `\n\n🗑️ <i>Descartada (no se guardó como cotización).</i>`;
      const finalHtml =
        (baseHtml.length + dropFooter.length > 3950
          ? baseHtml.slice(0, 3950 - dropFooter.length)
          : baseHtml) + dropFooter;
      await editServerTelegramMessage(token, chatId, messageId, finalHtml, { inline_keyboard: [] });
    }
    return null;
  }

  if (action === 'et') {
    const idx = parseInt(parts[2] || '-1', 10);
    if (isNaN(idx) || idx < 0 || idx >= draft.items.length) {
      await answerTelegramCallbackQuery(token, callbackId, 'Artículo inválido.');
      return null;
    }
    const updatedDraft = toggleExpenseDraftItem(draft, idx);
    await saveExpenseDraftToFirestore(updatedDraft);
    const html = formatTelegramExpenseDraftHtml(updatedDraft);
    const kb = buildExpenseDraftKeyboard(updatedDraft);
    if (chatId && messageId) {
      await editServerTelegramMessage(token, chatId, messageId, html, kb);
    }
    const item = updatedDraft.items[idx];
    await answerTelegramCallbackQuery(
      token,
      callbackId,
      `${item.seleccionado ? '✅ Incluido' : '⬜ Excluido'}: ${item.nombre.slice(0, 32)}`
    );
    return null;
  }

  if (action === 'eb') {
    const updatedDraft = selectExpenseDraftBakeryOnly(draft);
    await saveExpenseDraftToFirestore(updatedDraft);
    if (chatId && messageId) {
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        formatTelegramExpenseDraftHtml(updatedDraft),
        buildExpenseDraftKeyboard(updatedDraft)
      );
    }
    await answerTelegramCallbackQuery(token, callbackId, 'Solo insumos de repostería marcados.');
    return null;
  }

  if (action === 'ea') {
    const updatedDraft = selectExpenseDraftAll(draft);
    await saveExpenseDraftToFirestore(updatedDraft);
    if (chatId && messageId) {
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        formatTelegramExpenseDraftHtml(updatedDraft),
        buildExpenseDraftKeyboard(updatedDraft)
      );
    }
    await answerTelegramCallbackQuery(token, callbackId, 'Todos los artículos marcados.');
    return null;
  }

  if (action === 'ex') {
    const cancelledDraft: TelegramExpenseDraft = {
      ...draft,
      estado: 'cancelado',
      updatedAt: Date.now(),
    };
    await saveExpenseDraftToFirestore(cancelledDraft);
    if (chatId && messageId) {
      await editServerTelegramMessage(
        token,
        chatId,
        messageId,
        '❌ <b>Registro cancelado.</b>\n<i>No se guardó ningún gasto ni se modificó el Recetario.</i>',
        { inline_keyboard: [] }
      );
    }
    await answerTelegramCallbackQuery(token, callbackId, 'Cancelado');
    return null;
  }

  if (action === 'ec') {
    const selectedItems = draft.items.filter((i) => i.seleccionado);
    if (selectedItems.length === 0) {
      await answerTelegramCallbackQuery(
        token,
        callbackId,
        'Marca al menos un artículo con ✅ antes de confirmar.',
        true
      );
      return null;
    }

    // Atomically lock draft in Firestore before writing expenses to prevent duplicate double-tap saves
    const claimedDraft = await claimExpenseDraftForConfirmation(draft.id);
    if (!claimedDraft) {
      await answerTelegramCallbackQuery(token, callbackId, 'Esta factura ya fue confirmada y guardada.');
      return null;
    }

    await answerTelegramCallbackQuery(token, callbackId, 'Guardando gastos y actualizando Recetario...');

    const confirmedDraft: TelegramExpenseDraft = claimedDraft;

    const nowTs = Date.now();
    const hasResolvedSupplier =
      Boolean(draft.proveedorId) ||
      (Boolean(draft.proveedor) && !/^(?:por definir|sin proveedor|desconocido|no especificado|n\/a)$/i.test(draft.proveedor.trim()));

    const savedExpenses: ExpenseItem[] = selectedItems.map((it, orderIdx) => {
      const qty = it.cantidad > 0 ? it.cantidad : 1;
      const unit = it.unidad || 'unidades';
      const proveedorNombre = hasResolvedSupplier ? draft.proveedor.trim() : '';
      return {
        id: `exp-tg-${draft.id}-${it.index}`,
        fecha: draft.fecha,
        tipo: it.tipo || 'reabastecimiento',
        nombre: it.nombre,
        categoriaInsumo: it.categoriaInsumo || 'ingredientes',
        cantidad: qty,
        unidad: unit,
        pesoOContenido: it.pesoOContenido || undefined,
        costoBs: Number((it.costoBs || 0).toFixed(2)),
        tasaDolar: draft.tasaDolar,
        costoUSD: Number((it.costoUSD || 0).toFixed(2)),
        proveedor: proveedorNombre,
        proveedorId: draft.proveedorId || undefined,
        metodoPago: draft.metodoPago || 'pagomovil',
        notas: buildConciseExpenseSummaryNote({
          cantidad: qty,
          unidad: unit,
          proveedor: proveedorNombre,
          proveedorId: draft.proveedorId,
        }),
        source: 'telegram-server',
        createdAt: nowTs + orderIdx,
      };
    });

    const { recipes } = await loadExpensesRecipesSuppliersFromFirestore();
    const currentEuroRate = await fetchLiveTasa();
    const recipeResult = applyConfirmedExpensesToRecipes({
      recipes,
      newExpenses: savedExpenses,
      draftItems: selectedItems,
      euroRate: currentEuroRate,
    });

    await persistConfirmedExpensesAndRecipes(savedExpenses, recipeResult.modifiedRecipeDocs);

    confirmedDraft.createdExpenseIds = savedExpenses.map((e) => e.id);
    confirmedDraft.updatedRecipeNames = recipeResult.changedRecipes.map((r) => r.nombre);
    await saveExpenseDraftToFirestore(confirmedDraft);

    for (const exp of savedExpenses) {
      syncExpenseToGoogleSheetsServer(exp).catch(() => {});
    }

    const confirmHtml = formatTelegramExpenseConfirmationHtml({
      draft: confirmedDraft,
      savedExpenses,
      changedRecipes: recipeResult.changedRecipes,
    });

    if (chatId && messageId) {
      await editServerTelegramMessage(token, chatId, messageId, confirmHtml, { inline_keyboard: [] });
    } else if (chatId) {
      await sendServerTelegramMessage(token, chatId, confirmHtml);
    }

    state.lastProcessedAt = Date.now();
    state.lastError = null;
    console.log(
      `[ServerTelegram] ✅ Confirmed ${savedExpenses.length} expense(s) from draft ${draft.id}; updated ${recipeResult.changedRecipes.length} recipe(s).`
    );
  }
  return null;
}

/**
 * Process a single Telegram Update object (used by BOTH polling and webhook).
 * Idempotent per update_id!
 */
export async function processTelegramUpdate(update: any): Promise<Sale | null> {
  if (!update || typeof update.update_id !== 'number') return null;

  const updateId: number = update.update_id;
  if (processedUpdateIds.has(updateId) || updateId <= state.lastUpdateId) {
    return null;
  }

  processedUpdateIds.add(updateId);
  if (processedUpdateIds.size > 500) {
    // Keep memory bounded
    const oldest = Array.from(processedUpdateIds).slice(0, 200);
    for (const id of oldest) processedUpdateIds.delete(id);
  }

  state.lastUpdateId = Math.max(state.lastUpdateId, updateId);

  // Claim an atomic lock in Firestore BEFORE running slow Gemini calls so concurrent server
  // instances (preview vs published) or webhook retries never process the same update twice.
  const chatIdForLock = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
  const lockAcquired = await claimTelegramUpdateLock(updateId, chatIdForLock);
  if (!lockAcquired) {
    console.log(`[ServerTelegram] ⏭️ Skipping duplicate update_id ${updateId} (already claimed in Firestore).`);
    return null;
  }

  let isReadOnlyQuery = false;

  try {
    // 1. Handle Inline Keyboard button presses (callback_query)
    if (update.callback_query) {
      return await handleTelegramCallbackQuery(update);
    }

    const msg = update.message;
    if (!msg) {
      return null;
    }

    const token = state.botToken.trim();
    if (!token) return null;

    // Skip ancient messages older than 12 hours on cold start
    const nowSec = Math.floor(Date.now() / 1000);
    if (msg.date && nowSec - msg.date > 43200) {
      return null;
    }

    const chatId = msg.chat?.id;
    const senderFirstName = msg.from?.first_name || '';
    const senderLastName = msg.from?.last_name || '';
    const senderFullName = [senderFirstName, senderLastName].filter(Boolean).join(' ').trim();
    const fromUser = senderFullName || msg.from?.username || 'Usuario';

    // Authorized Chat ID restriction (supports closed 2-user allowlist: Admin + Mamá)
    const usersCfgForMsg = await loadAssistantUsersConfig();
    const senderRole = resolveTelegramRole(String(chatId), usersCfgForMsg, state.authorizedChatId);
    if (state.authorizedChatId && senderRole === null) {
      await sendServerTelegramMessage(
        token,
        chatId,
        `🔒 Hola ${escapeTelegramHtml(fromUser)}. Este bot es privado para la administración de Canelia. Tu Chat ID es <code>${chatId}</code>.`
      );
      return null;
    }

    // Commands /start, /ayuda, /cancelar, /presupuesto, or /anotar (sin argumentos = guía y plantilla)
    const trimmedCmdText = msg.text ? msg.text.trim() : '';
    if (trimmedCmdText && /^\/(?:start|ayuda)(?:@\w+)?(?:\s|$)/i.test(trimmedCmdText)) {
      clearPendingClarification(String(chatId));
      pendingAnnotatePhotoChats.delete(String(chatId));
      await sendServerTelegramMessage(
        token,
        chatId,
        buildAdvisorInternalHelpHtml(chatId, fromUser)
      );
      return null;
    }

    if (trimmedCmdText && /^\/cancelar(?:@\w+)?(?:\s|$)/i.test(trimmedCmdText)) {
      clearPendingClarification(String(chatId));
      pendingAnnotatePhotoChats.delete(String(chatId));
      await sendServerTelegramMessage(
        token,
        chatId,
        '👍 Listo, empecemos de nuevo. ¿Qué necesitas consultar o registrar?'
      );
      return null;
    }

    if (trimmedCmdText && /^\/(?:asistente|chat|miniapp)(?:@\w+)?(?:\s|$)/i.test(trimmedCmdText)) {
      const configuredMiniUrl =
        usersCfgForMsg.miniAppUrl ||
        (state.webhookUrl && /^https:\/\//i.test(state.webhookUrl)
          ? state.webhookUrl.replace(/\/api\/telegram\/webhook\/?$/, '/miniapp')
          : '');
      if (configuredMiniUrl && /^https:\/\//i.test(configuredMiniUrl)) {
        await sendServerTelegramMessage(
          token,
          chatId,
          '✨ <b>Asistente Inteligente Canelia</b>\n\nÁbrelo aquí para calcular presupuestos completos, escalar tamaños (¼ → 2/4 → 1 kg), revisar historial de precios y confirmar borradores editables con memoria guardada.',
          {
            inline_keyboard: [[{ text: 'Abrir Asistente Canelia', web_app: { url: configuredMiniUrl } } as any]],
          }
        );
      } else {
        await sendServerTelegramMessage(
          token,
          chatId,
          'ℹ️ Configura la URL pública del webhook en Canelia → Bot de Telegram para activar el botón de la Mini App.'
        );
      }
      return null;
    }

    const budgetCmdMatch = trimmedCmdText.match(
      /^\/(?:presupuesto|presupuestar|cotizar|cotizacion)(?:@\w+)?(?:\s+([\s\S]*))?$/i
    );
    if (budgetCmdMatch) {
      const budgetBody = (budgetCmdMatch[1] || '').trim();
      if (!budgetBody || /^(?:ayuda|help|\?)$/i.test(budgetBody)) {
        clearPendingClarification(String(chatId));
        pendingAnnotatePhotoChats.delete(String(chatId));
        await sendServerTelegramMessage(token, chatId, buildBudgetCommandGuideHtml());
        return null;
      }
    }

    const annotateCmdMatch = trimmedCmdText.match(
      /^\/(?:anotar_?producto|anotarprecio|anotar_precio|guardarprecio|subirprecio|precioprov|anotar)(?:@\w+)?(?:\s+([\s\S]*))?$/i
    );
    if (annotateCmdMatch) {
      const annotateBody = (annotateCmdMatch[1] || '').trim();
      if (!annotateBody || /^(?:ayuda|help|\?)$/i.test(annotateBody)) {
        clearPendingClarification(String(chatId));
        pendingAnnotatePhotoChats.set(String(chatId), Date.now());
        await sendServerTelegramMessage(token, chatId, buildAnnotateCommandGuideHtml());
        return null;
      }
    }

    // Comando /proveedor -> Registrar un proveedor nuevo en la app (1 línea o guiado)
    const supplierCmdMatch = trimmedCmdText.match(
      /^\/(?:nuevo_?proveedor|registrar_?proveedor|crear_?proveedor|proveedor)(?:@\w+)?(?:\s+([\s\S]*))?$/i
    );
    if (supplierCmdMatch) {
      const supBody = (supplierCmdMatch[1] || '').trim();
      clearPendingClarification(String(chatId));
      pendingAnnotatePhotoChats.delete(String(chatId));
      if (!supBody || /^(?:ayuda|help|\?)$/i.test(supBody)) {
        await setPendingSupplierPrompt(String(chatId));
        await sendServerTelegramMessage(
          token,
          chatId,
          '🏪 <b>Registrar proveedor nuevo</b>\n\n' +
            'Escríbeme o mándame una nota de voz con el nombre (y si quieres teléfono, productos o dirección).\n\n' +
            '<i>Ejemplos:</i>\n' +
            '• <code>/proveedor Saturno</code>\n' +
            '• <code>/proveedor Distribuidora Andes | 0414-1234567 | Harina y azúcar</code>\n' +
            '• O simplemente responde ahora: <i>"Panadería El Sol, tel 0412-5551234, venden levadura"</i>'
        );
        return null;
      }
      await handleCreateSupplierFromInput({
        token,
        chatId,
        text: supBody,
      });
      return null;
    }

    // Show immediate typing feedback on any incoming message
    sendServerTelegramChatAction(token, chatId, 'typing').catch(() => {});

    // 2. Photo or image document -> Price watch (/anotar or pending annotate flow), buy-check, or Invoice/Receipt Expense Preview
    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    const hasImageDoc = Boolean(msg.document?.file_id && String(msg.document?.mime_type || '').startsWith('image/'));

    if (hasPhoto || hasImageDoc) {
      const captionText = String(msg.caption || '').trim();
      const pendingAnnotateAt = pendingAnnotatePhotoChats.get(String(chatId));
      const hasPendingAnnotate =
        typeof pendingAnnotateAt === 'number' && Date.now() - pendingAnnotateAt <= 5 * 60 * 1000;
      const captionNorm = normalizeText(captionText);
      const captionLooksLikeSpendOrSale =
        /\b(gaste|gasto|compre|compra|pague|factura|recibo|boleta|ticket|venta|ventas|pedido|pedidos|encargo|vendi|vendio|vendimos)\b/.test(
          captionNorm
        );
      const activeStoreForPhoto = await getActiveStoreSession(String(chatId));
      const captionLooksLikeBuyQuestion = Boolean(
        captionText &&
          /\?|¿|\b(la\s+compro|lo\s+compro|me\s+conviene|conviene|barat[oa]|car[oa]|compara|comparar|vale\s+la\s+pena|a\s+cuanto)\b/i.test(
            captionText
          )
      );
      const captionLooksLikeStoreStart = Boolean(
        captionText &&
          /\b(estoy|ando|llegue|estamos|ahora\s+estoy|modo)\s+(?:en|a|al)\s+[a-z]/i.test(captionNorm) &&
          !captionLooksLikeSpendOrSale
      );
      const looksLikePriceWatchPhoto =
        Boolean(captionText && isPriceWatchTelegramMessage(captionText, { isPhotoCaption: true })) ||
        captionLooksLikeStoreStart ||
        (hasPendingAnnotate && !captionLooksLikeSpendOrSale) ||
        (Boolean(activeStoreForPhoto) && !captionLooksLikeSpendOrSale && !captionLooksLikeBuyQuestion);

      if (looksLikePriceWatchPhoto) {
        pendingAnnotatePhotoChats.delete(String(chatId));
        if (activeStoreForPhoto) {
          await setActiveStoreSession(String(chatId), activeStoreForPhoto.proveedor, true);
        }
        isReadOnlyQuery = true;
        const fileId = hasPhoto
          ? msg.photo[msg.photo.length - 1].file_id
          : msg.document.file_id;
        const obsStatusSent = await sendServerTelegramMessage(
          token,
          chatId,
          '📌 <i>Leyendo producto, marca, capacidad y precio para anotar (sin sumar a gastos)...</i>'
        );
        try {
          const { base64, mimeType } = await downloadTelegramImageAsBase64(
            token,
            fileId,
            msg.document?.mime_type || 'image/jpeg'
          );
          await processQueryAndReplyOnTelegram({
            token,
            chatId,
            question: captionText || 'anotar',
            fromUser,
            statusMessageId: obsStatusSent.messageId,
            preDetectedIntent: {
              intencion: 'anotar_precio_proveedor',
              confianza: 'alta',
            },
            imageBase64: base64,
            mimeType,
          });
        } catch (obsPhotoErr: any) {
          console.warn('[ServerTelegram] Price watch photo read failed:', obsPhotoErr?.message || obsPhotoErr);
          const errHtml =
            '⏳ No pude leer esa foto en este momento. Escríbeme producto, proveedor y precio y lo anoto sin sumarlo a gastos.';
          if (obsStatusSent.messageId) {
            await editServerTelegramMessage(token, chatId, obsStatusSent.messageId, errHtml, {
              inline_keyboard: [],
            });
          } else {
            await sendServerTelegramMessage(token, chatId, errHtml);
          }
        }
        return null;
      }

      const looksLikeBuyQuestion = Boolean(
        captionText &&
          /\?|¿|\b(la\s+compro|lo\s+compro|me\s+conviene|conviene|barat[oa]|car[oa]|compara|comparar|vale\s+la\s+pena|a\s+cuanto|en\s+el\s+super)\b/i.test(
            captionText
          )
      );

      if (looksLikeBuyQuestion) {
        const fileId = hasPhoto
          ? msg.photo[msg.photo.length - 1].file_id
          : msg.document.file_id;
        const { recipes } = await loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: false });
        const photoIntent = await detectAdvisorIntentWithGemini({
          message: captionText,
          hasPhoto: true,
          recipes,
          addOns: cachedAddOns,
          catalog: cachedCatalog,
          recentHistory: getRecentChatHistory(String(chatId)),
          followUpState: getChatFollowUpState(String(chatId)),
        });

        const shouldEvaluateAsBuyCheck =
          photoIntent.intencion === 'conviene_esta_compra' ||
          (photoIntent.confianza === 'baja' &&
            /\b(la\s+compro|lo\s+compro|me\s+conviene|conviene|barat[oa]|car[oa]|a\s+cuanto)\b/i.test(
              captionText
            ));

        if (shouldEvaluateAsBuyCheck) {
          isReadOnlyQuery = true;
          try {
            const { base64, mimeType } = await downloadTelegramImageAsBase64(
              token,
              fileId,
              msg.document?.mime_type || 'image/jpeg'
            );
            await processQueryAndReplyOnTelegram({
              token,
              chatId,
              question: captionText,
              fromUser,
              preDetectedIntent: {
                ...photoIntent,
                intencion: 'conviene_esta_compra',
                confianza: 'alta',
              },
              imageBase64: base64,
              mimeType,
            });
          } catch (buyErr: any) {
            console.warn('[ServerTelegram] Supermarket photo read failed:', buyErr?.message || buyErr);
            await sendServerTelegramMessage(
              token,
              chatId,
              '⏳ No pude leer la foto en este momento. Dime el producto, peso y precio en texto y te respondo al toque.'
            );
          }
          return null;
        }

        if (photoIntent.confianza === 'baja') {
          let clarMsg = buildAdvisorClarificationMessage(photoIntent);
          const photoClarOpts = photoIntent.precomputed?.clarificationOptions || [];
          const photoClarKb = buildClarificationInlineKeyboard(String(chatId), photoClarOpts);
          if (photoClarKb) {
            const stripped = stripNumberedOptionLines(clarMsg);
            if (stripped) clarMsg = stripped;
          }
          if (photoClarOpts.length > 0) {
            setPendingClarification(String(chatId), {
              intencionOriginal: photoIntent.intencion,
              preguntaTexto: clarMsg,
              originalQuestion: captionText,
              originalIntent: photoIntent,
              opciones: photoClarOpts,
            });
          }
          await sendServerTelegramMessage(token, chatId, clarMsg, photoClarKb);
          pushChatHistory(String(chatId), captionText, clarMsg);
          return null;
        }
      }

      const fileId = hasPhoto
        ? msg.photo[msg.photo.length - 1].file_id
        : msg.document.file_id;
      const rawInputType: TelegramExpenseDraft['rawInputType'] = hasPhoto ? 'photo' : 'document_image';
      const statusSent = await sendServerTelegramMessage(
        token,
        chatId,
        '🧾 <i>Analizando foto de la factura y consultando tasa BCV USD...</i>'
      );

      try {
        const { base64, mimeType } = await downloadTelegramImageAsBase64(
          token,
          fileId,
          msg.document?.mime_type || 'image/jpeg'
        );
        await processExpenseInputAndSendPreview({
          token,
          chatId,
          fromUser,
          rawInputType,
          caption: msg.caption,
          imageBase64: base64,
          mimeType,
          statusMessageId: statusSent.messageId,
        });
      } catch (imgErr: any) {
        console.error('[ServerTelegram] Image download/process failed:', imgErr?.message || imgErr);
        const errHtml = '⏳ No se pudo descargar o procesar la imagen desde Telegram en este momento. Intenta enviarla de nuevo.';
        const edited = statusSent.messageId
          ? await editServerTelegramMessage(token, chatId, statusSent.messageId, errHtml, { inline_keyboard: [] })
          : false;
        if (!edited) {
          await sendServerTelegramMessage(token, chatId, errHtml);
        }
      }

      return null;
    }

    // 3. Voice/Audio or Text -> Audio directo a Gemini en modo tienda/borrador, o transcripción + audio crudo disponible
    let incomingText = '';
    let rawInputType: TelegramExpenseDraft['rawInputType'] = 'text';
    let voiceAudioBase64: string | undefined;
    let voiceAudioMimeType: string | undefined;

    if (msg.text) {
      incomingText = msg.text;
      rawInputType = 'text';
    } else if (msg.caption) {
      incomingText = msg.caption;
      rawInputType = 'text';
    } else if (msg.voice || msg.audio) {
      rawInputType = 'voice';
      const voiceObj = msg.voice || msg.audio;
      const fileId = voiceObj.file_id;

      const statusVoiceSent = await sendServerTelegramMessage(
        token,
        chatId,
        `🎙️ <i>Escuchando tu nota de voz (${voiceObj.duration || 1}s)...</i>`
      );

      let voiceTranscribedError: any = null;
      try {
        const downloaded = await downloadTelegramAudioAsBase64(token, fileId);
        voiceAudioBase64 = downloaded.base64;
        voiceAudioMimeType = downloaded.mimeType;

        // 3a. Si está respondiendo a /proveedor con nota de voz
        const pendingSupVoice = await getPendingSupplierPrompt(String(chatId));
        if (pendingSupVoice) {
          await clearPendingSupplierPrompt(String(chatId));
          await handleCreateSupplierFromInput({
            token,
            chatId,
            audioBase64: voiceAudioBase64,
            audioMimeType: voiceAudioMimeType,
            statusMessageId: statusVoiceSent.messageId,
          });
          return null;
        }

        // 3b. Si tocó "✏️ Corregir" en un borrador de precio observado y mandó nota de voz
        const activePreviewVoice = await getActiveObservedPreviewForChat(String(chatId));
        if (activePreviewVoice && activePreviewVoice.awaitingCorrection) {
          const handled = await handleObservedDraftCorrectionTurn({
            token,
            chatId,
            preview: activePreviewVoice,
            audioBase64: voiceAudioBase64,
            audioMimeType: voiceAudioMimeType,
            statusMessageId: statusVoiceSent.messageId,
          });
          if (handled) return null;
        }

        const activeStorePreVoice = await getActiveStoreSession(String(chatId));
        const pendingObsPreVoice = getPendingObservedDraft(String(chatId));

        // En Modo Ráfaga o respondiendo un borrador pendiente: UNA SOLA PASADA de audio crudo -> JSON con Gemini
        if (activeStorePreVoice || pendingObsPreVoice) {
          const [{ expenses, suppliers }, observedPrices] = await Promise.all([
            loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: true }),
            loadObservedPricesFromFirestore(),
          ]);
          const knownSupplierNames = Array.from(
            new Set([
              ...suppliers.map((s) => s.nombre || ''),
              ...expenses.map((e) => e.proveedor || ''),
              ...observedPrices.map((o) => o.proveedor || ''),
            ])
          ).filter((s) => s.trim().length >= 2);

          const directMm = await extractObservedPricesFromMultimodal({
            audioBase64: voiceAudioBase64,
            audioMimeType: voiceAudioMimeType,
            knownSuppliers: knownSupplierNames,
            activeStore: activeStorePreVoice?.proveedor,
            pendingCandidate: pendingObsPreVoice?.candidate,
          });

          if (directMm.salirModoTienda || directMm.accion === 'salir_tienda') {
            await clearActiveStoreSession(String(chatId));
            pendingObservedDrafts.delete(String(chatId));
            const exitHtml = activeStorePreVoice
              ? `✅ Listo, cerré el modo <b>${escapeTelegramHtml(activeStorePreVoice.proveedor)}</b>. Ya no se guardarán precios automáticamente ahí.`
              : '✅ Listo, cerré el modo tienda.';
            if (statusVoiceSent.messageId) {
              await editServerTelegramMessage(token, chatId, statusVoiceSent.messageId, exitHtml, { inline_keyboard: [] });
            } else {
              await sendServerTelegramMessage(token, chatId, exitHtml);
            }
            return null;
          }

          if (directMm.accion === 'activar_tienda' && directMm.comercio && directMm.items.length === 0) {
            const matchedStore =
              knownSupplierNames.find((n) => normalizeText(n) === normalizeText(directMm.comercio || '')) ||
              directMm.comercio.trim();
            await setActiveStoreSession(String(chatId), matchedStore, false);
            pendingObservedDrafts.delete(String(chatId));
            const startHtml =
              `🛒 <b>Modo ${escapeTelegramHtml(matchedStore)} activo</b>\n` +
              `Mándame fotos o notas de voz sueltas y las anoto directo en <b>${escapeTelegramHtml(matchedStore)}</b> (sin sumar a gastos).\n` +
              `<i>Se apaga solo tras 25 min sin actividad o cuando toques el botón abajo.</i>`;
            const startKb = {
              inline_keyboard: [[{ text: `✅ Terminé en ${matchedStore}`, callback_data: `stend:${String(chatId)}` }]],
            };
            if (statusVoiceSent.messageId) {
              await editServerTelegramMessage(token, chatId, statusVoiceSent.messageId, startHtml, startKb);
            } else {
              await sendServerTelegramMessage(token, chatId, startHtml, startKb);
            }
            return null;
          }

          if (directMm.accion === 'anotar_precio' && (directMm.items.length > 0 || directMm.activarModoTienda)) {
            isReadOnlyQuery = true;
            await processQueryAndReplyOnTelegram({
              token,
              chatId,
              question: directMm.transcripcion || 'anotar',
              fromUser,
              statusMessageId: statusVoiceSent.messageId,
              preDetectedIntent: {
                intencion: 'anotar_precio_proveedor',
                confianza: 'alta',
              },
              preExtractedObserved: directMm,
            });
            return null;
          }

          // Si el usuario cambió de tema (ej. preguntó un presupuesto o dictó una venta), reutilizamos la transcripción
          if (directMm.transcripcion && directMm.transcripcion.trim().length > 3) {
            incomingText = directMm.transcripcion.trim();
          } else {
            incomingText = await transcribeTelegramAudioBuffer(voiceAudioBase64, voiceAudioMimeType);
          }
        } else {
          incomingText = await transcribeTelegramAudioBuffer(voiceAudioBase64, voiceAudioMimeType);
        }

        if (incomingText && incomingText.trim().length > 3) {
          const tHtml = `✍️ <i>Audio transcrito:</i> «<b>${escapeTelegramHtml(incomingText)}</b>»`;
          if (statusVoiceSent.messageId) {
            await editServerTelegramMessage(token, chatId, statusVoiceSent.messageId, tHtml, { inline_keyboard: [] });
          } else {
            await sendServerTelegramMessage(token, chatId, tHtml);
          }
        }
      } catch (err: any) {
        voiceTranscribedError = err;
        console.error('[ServerTelegram] Voice processing error:', err?.message || err);
      }

      if (!incomingText || incomingText.trim().length <= 3) {
        const voiceErrMsg = voiceTranscribedError
          ? `⏳ No pude procesar tu nota de voz en este momento por ${formatFriendlyGeminiError(voiceTranscribedError)}. Intenta de nuevo en unos segundos o envíalo en texto.`
          : `⚠️ No se pudo escuchar con claridad la nota de voz. Por favor envía el pedido, consulta o gasto en texto o graba más cerca del micrófono.`;
        if (statusVoiceSent.messageId) {
          await editServerTelegramMessage(token, chatId, statusVoiceSent.messageId, voiceErrMsg, { inline_keyboard: [] });
        } else {
          await sendServerTelegramMessage(token, chatId, voiceErrMsg);
        }
        return null;
      }
    }

    // 3.5. TAREA B1.5 — Revisar aclaración pendiente ANTES de filtro de longitud o detección de intención
    const pendingClar = getPendingClarification(String(chatId));
    if (pendingClar && incomingText.trim().length > 0) {
      const clarResult = handlePendingClarificationTurn(String(chatId), incomingText);
      if (clarResult.action === 'cancelled') {
        isReadOnlyQuery = true;
        await sendServerTelegramMessage(token, chatId, clarResult.replyHtml);
        return null;
      }
      if (clarResult.action === 'retry' || clarResult.action === 'exhausted') {
        isReadOnlyQuery = true;
        await sendServerTelegramMessage(
          token,
          chatId,
          clarResult.replyHtml,
          buildClarificationInlineKeyboard(String(chatId), pendingClar.opciones)
        );
        return null;
      }
      if (clarResult.action === 'resolved') {
        isReadOnlyQuery = true;
        const opt = clarResult.chosenOption;
        const dispatched = buildResolvedClarificationDispatch(clarResult);
        console.log(
          `[TelegramAdvisor B1.5] Aclaración resuelta (${clarResult.matchedBy}): "${incomingText.trim()}" -> "${opt.nombre}" (tipo=${opt.tipo}, id=${opt.id}, intent=${clarResult.intencionOriginal})`
        );
        await processQueryAndReplyOnTelegram({
          token,
          chatId,
          question: dispatched.question,
          fromUser,
          preDetectedIntent: dispatched.intent,
          preResolvedCandidate: dispatched.preResolvedCandidate,
        });
        return null;
      }
      // action === 'topic_changed': estado limpiado; sigue flujo normal del mensaje nuevo
    }

    // 3.6. Revisar borrador pendiente de "anotar precio" (ej. foto donde faltó solo el precio o el comercio)
    const pendingObs = getPendingObservedDraft(String(chatId));
    if (pendingObs && incomingText.trim().length > 0) {
      const trimmedReply = incomingText.trim();
      const normReply = normalizeText(trimmedReply);
      const isCancelReply = /^(?:cancelar|cancela|no|olvidalo|dejalo|salir|\/cancelar)$/.test(normReply);
      const isClearlyNewCommand = /^\/(?!cancelar\b)\w+/.test(trimmedReply) ||
        /\b(?:presupuesto|cotizar|comparar|cuanto\s+(?:cuesta|vale|salio)|ventas|gaste|compre|factura|pedido)\b/.test(normReply);

      if (isCancelReply) {
        pendingObservedDrafts.delete(String(chatId));
        await sendServerTelegramMessage(token, chatId, '✅ Listo, cancelé ese precio pendiente.');
        return null;
      }

      if (!isClearlyNewCommand) {
        const probePrice = parseOfferFallbackFromText(trimmedReply, { allowBarePrice: true });
        const canResolvePrice =
          pendingObs.missingField === 'price' &&
          Boolean(probePrice.precioOferta && probePrice.precioOferta > 0);
        const canResolveSupplier =
          pendingObs.missingField === 'supplier' &&
          trimmedReply.length >= 2 &&
          trimmedReply.length <= 45 &&
          !trimmedReply.includes('?');
        const canResolveAmbiguous =
          pendingObs.missingField === 'ambiguous_price' &&
          Boolean(probePrice.precioOferta && probePrice.precioOferta > 0);

        if (canResolvePrice || canResolveSupplier || canResolveAmbiguous) {
          isReadOnlyQuery = true;
          const [{ expenses, suppliers }, observedPrices, rates] = await Promise.all([
            loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: true }),
            loadObservedPricesFromFirestore(),
            fetchBcvRatesTodayServer(),
          ]);
          const built = await evaluateAndBuildObservedPrice({
            question: trimmedReply,
            intent: {
              intencion: 'anotar_precio_proveedor',
              confianza: 'alta',
              precioOferta: probePrice.precioOferta,
              monedaOferta: probePrice.monedaOferta,
              ...(canResolveSupplier
                ? { proveedorOferta: trimmedReply.replace(/^(?:en|del?|el|la)\s+/i, '').trim() }
                : {}),
            },
            expenses,
            observedPrices,
            suppliers,
            usdRate: rates.usd,
            pendingCandidate: pendingObs.candidate,
            allowBarePrice: true,
          });
          const answerHtml = formatObservedPriceSavedHtml(built);
          if (built.ok && built.entry) {
            pendingObservedDrafts.delete(String(chatId));
            const activeStorePreview = await getActiveStoreSession(String(chatId));
            const previewDraftId = generateObservedPreviewId();
            const previewHtml = formatObservedPricePreviewHtml({
              entries: [built.entry],
              fromPhoto: built.fromPhoto,
              tasaDolarBCV: built.tasaDolarBCV || rates.usd,
              monedaDetectada: built.monedaDetectada,
              mejorAlternativa: built.mejorAlternativa,
            });
            const kb = buildObservedPreviewKeyboard(
              previewDraftId,
              1,
              activeStorePreview?.proveedor,
              String(chatId)
            );
            const sent = await sendServerTelegramMessage(token, chatId, previewHtml, kb);
            await saveObservedPreviewDraft({
              id: previewDraftId,
              draftType: 'observed_price_preview',
              chatId: String(chatId),
              entries: [built.entry],
              fromPhoto: Boolean(built.fromPhoto),
              monedaDetectada: built.monedaDetectada,
              tasaDolarBCV: built.tasaDolarBCV || rates.usd,
              batchIdPrefix: built.batchIdPrefix,
              awaitingCorrection: false,
              statusMessageId: sent.messageId,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
            pushChatHistory(String(chatId), trimmedReply, previewHtml);
            setChatFollowUpState(String(chatId), {
              lastIntent: 'anotar_precio_proveedor',
              lastProducto: built.entry.nombre,
            });
            return null;
          }
          if (built.missingField === 'ambiguous_price' && built.ambiguousPriceOptions?.length) {
            pendingObservedDrafts.set(String(chatId), {
              candidate: built.pendingCandidate || pendingObs.candidate,
              missingField: 'ambiguous_price',
              ambiguousPriceOptions: built.ambiguousPriceOptions,
              createdAt: Date.now(),
            });
            await sendServerTelegramMessage(token, chatId, answerHtml, {
              inline_keyboard: [
                built.ambiguousPriceOptions.map((opt, idx) => ({
                  text: opt.label,
                  callback_data: `opp:${String(chatId)}:${idx}`,
                })),
                [{ text: 'Cancelar', callback_data: `opc:${String(chatId)}` }],
              ],
            });
            return null;
          }
        } else {
          pendingObservedDrafts.delete(String(chatId));
        }
      } else {
        pendingObservedDrafts.delete(String(chatId));
      }
    }

    // 3.6b. Respuesta a /proveedor pendiente (texto)
    const pendingSupText = await getPendingSupplierPrompt(String(chatId));
    if (pendingSupText && incomingText.trim().length > 0) {
      const trimmedSup = incomingText.trim();
      if (/^(?:cancelar|cancela|no|salir|\/cancelar)$/i.test(normalizeText(trimmedSup))) {
        await clearPendingSupplierPrompt(String(chatId));
        await sendServerTelegramMessage(token, chatId, '✅ Listo, cancelé el registro de proveedor.');
        return null;
      }
      if (!/^\/\w+/.test(trimmedSup)) {
        await clearPendingSupplierPrompt(String(chatId));
        await handleCreateSupplierFromInput({
          token,
          chatId,
          text: trimmedSup,
        });
        return null;
      }
      await clearPendingSupplierPrompt(String(chatId));
    }

    // 3.6c. Corrección / confirmación / descarte de una vista previa de precio observado pendiente
    if (incomingText.trim().length > 0 && !/^\/\w+/.test(incomingText.trim())) {
      const activePreview = await getActiveObservedPreviewForChat(String(chatId));
      if (activePreview) {
        const normPrevMsg = normalizeText(incomingText.trim());
        const isReplyToPreview =
          Boolean(msg.reply_to_message?.message_id && activePreview.statusMessageId && msg.reply_to_message.message_id === activePreview.statusMessageId);
        const looksLikeCorrection =
          activePreview.awaitingCorrection ||
          isReplyToPreview ||
          /\b(?:precio|cuesta|vale|son|es|quita|quitar|borra|borrar|elimina|eliminar|cambia|cambiar|corrige|corregir|agrega|ponle|mejor|en\s+[a-z]{2,}|bs|bolivar|dolar|usd|ml|gr|gramo|kilo|kg|litro|guardar|guardalo|guardala|confirmar|confirma|descarta|descartalo|cancela|cancelar|ok|dale|perfecto)\b/.test(
            normPrevMsg
          );
        const looksLikeNewOtherFlow =
          /\b(?:presupuesto|cotizar|cotizacion|factura|recibo|ticket|gaste|compre|pague|venta|ventas|pedido|pedidos|vendi|receta)\b/.test(
            normPrevMsg
          );
        if (looksLikeCorrection && !looksLikeNewOtherFlow) {
          const handled = await handleObservedDraftCorrectionTurn({
            token,
            chatId,
            preview: activePreview,
            correctionText: incomingText.trim(),
            audioBase64: voiceAudioBase64,
            audioMimeType: voiceAudioMimeType,
          });
          if (handled) return null;
        }
      }
    }

    // 3.7. Modo Ráfaga de supermercado ("Estoy en Saturno" / "Terminé" / audios sueltos con precio)
    const activeStoreNow = await getActiveStoreSession(String(chatId));
    const trimmedIncoming = incomingText.trim();
    if (trimmedIncoming.length > 0) {
      // Detectar salida explícita del modo ráfaga
      if (activeStoreNow && isStoreSessionExitPhrase(trimmedIncoming)) {
        await clearActiveStoreSession(String(chatId));
        pendingObservedDrafts.delete(String(chatId));
        await sendServerTelegramMessage(
          token,
          chatId,
          `✅ Listo, cerré el modo <b>${escapeTelegramHtml(activeStoreNow.proveedor)}</b>. Ya no se guardarán precios automáticamente ahí.`
        );
        return null;
      }

      // Detectar inicio o cambio de tienda ("Estoy en Saturno", "Ahora estoy en Fasto", "Llegué a Farmatodo")
      const storeStartName = parseStoreSessionStart(trimmedIncoming);
      if (storeStartName) {
        const [{ expenses, suppliers }, observedPrices] = await Promise.all([
          loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: true }),
          loadObservedPricesFromFirestore(),
        ]);
        const allKnownNames = Array.from(
          new Set([
            ...suppliers.map((s) => s.nombre || ''),
            ...expenses.map((e) => e.proveedor || ''),
            ...observedPrices.map((o) => o.proveedor || ''),
          ])
        ).filter((s) => s.trim().length >= 2);
        const matchedName =
          allKnownNames.find((n) => normalizeText(n) === normalizeText(storeStartName)) ||
          storeStartName.trim();
        await setActiveStoreSession(String(chatId), matchedName, false);
        pendingObservedDrafts.delete(String(chatId));
        const switchedNote =
          activeStoreNow && normalizeText(activeStoreNow.proveedor) !== normalizeText(matchedName)
            ? ` (cambié desde ${escapeTelegramHtml(activeStoreNow.proveedor)})`
            : '';
        await sendServerTelegramMessage(
          token,
          chatId,
          `🛒 <b>Modo ${escapeTelegramHtml(matchedName)} activo</b>${switchedNote}\n` +
            `Mándame fotos o notas de voz sueltas y las anoto directo en <b>${escapeTelegramHtml(matchedName)}</b> (sin sumar a gastos).\n` +
            `<i>Se apaga solo tras 25 min sin actividad o cuando toques el botón abajo.</i>`,
          {
            inline_keyboard: [
              [{ text: `✅ Terminé en ${matchedName}`, callback_data: `stend:${String(chatId)}` }],
            ],
          }
        );
        return null;
      }

      // Si hay sesión activa y manda un audio/texto suelto con precio (sin ser comando, presupuesto, venta, factura ni pregunta), anotarlo directo
      if (activeStoreNow) {
        const normActiveMsg = normalizeText(trimmedIncoming);
        const isOtherFlow =
          /^\/\w+/.test(trimmedIncoming) ||
          trimmedIncoming.includes('?') ||
          trimmedIncoming.includes('¿') ||
          /\b(?:presupuesto|cotizar|cotizacion|receta|torta|quesillo|ponque|galleta|comparar|compara|cuanto|ventas?|gaste|compre|pague|factura|recibo|pedido|encargo|vendi|deuda|resumen|finanzas|la\s+compro|lo\s+compro|conviene)\b/.test(
            normActiveMsg
          );
        if (!isOtherFlow) {
          const quickPriceProbe = parseOfferFallbackFromText(trimmedIncoming, { allowBarePrice: true });
          if (quickPriceProbe.precioOferta && quickPriceProbe.precioOferta > 0) {
            isReadOnlyQuery = true;
            await processQueryAndReplyOnTelegram({
              token,
              chatId,
              question: trimmedIncoming,
              fromUser,
              preDetectedIntent: {
                intencion: 'anotar_precio_proveedor',
                confianza: 'alta',
              },
            });
            return null;
          }
        }
      }
    }

    if (trimmedIncoming.length <= 3) {
      return null;
    }

    const activeAddOnNames = cachedAddOns
      .filter((a) => a.activo && a.nombre.trim().length > 0)
      .map((a) => a.nombre.trim());
    const intent = classifyTelegramMessageIntent(
      incomingText,
      activeAddOnNames,
      hasRecentChatContext(String(chatId))
    );
    const isComparisonCommand = /^\/(?:comparar|compara|comparativa)(?:@\w+)?\b/i.test(incomingText.trim())
      || /\b(?:comparar|compara|comparame|comparacion|comparativa)\b/i.test(incomingText);
    const isBudgetCommand = /^\/(?:presupuesto|presupuestar|cotizar|cotizacion)(?:@\w+)?\b/i.test(
      incomingText.trim()
    );
    const isAnnotateCommand = /^\/(?:anotar_?producto|anotarprecio|anotar_precio|guardarprecio|subirprecio|precioprov|anotar)(?:@\w+)?\b/i.test(
      incomingText.trim()
    );

    const cleanedText = incomingText
      .replace(
        /^\/(?:gasto|gastos|compra|compras|factura|pedido|pedidos|venta|ventas|consulta|pregunta|precio|precios|costo|costos|margen|margenes|tasa|bcv|comparar|compara|comparativa|presupuesto|presupuestar|cotizar|cotizacion|anotar_?producto|anotarprecio|anotar_precio|guardarprecio|subirprecio|precioprov|anotar)(?:@\w+)?\s*/i,
        ''
      )
      .trim();

    if (intent === 'query') {
      isReadOnlyQuery = true;
      let queryQuestion = isAnnotateCommand ? incomingText.trim() : cleanedText || incomingText;
      if (!isAnnotateCommand && cleanedText) {
        if (isComparisonCommand && !/\bcompar/i.test(cleanedText)) {
          queryQuestion = `Compara ${cleanedText}`;
        } else if (
          isBudgetCommand &&
          !/\b(?:presupuesto|presupuestar|presupuestame|cotizacion|cotizar|cotizame)\b/i.test(cleanedText)
        ) {
          queryQuestion = `Presupuesto: ${cleanedText}`;
        }
      }
      await processQueryAndReplyOnTelegram({
        token,
        chatId,
        question: queryQuestion,
        fromUser,
        isComparisonCommand,
        audioBase64: voiceAudioBase64,
        audioMimeType: voiceAudioMimeType,
      });
      return null;
    }

    if (intent === 'sale' && senderRole === 'mama') {
      await sendServerTelegramMessage(
        token,
        chatId,
        '🔒 El registro de ventas está reservado para el administrador. Puedes enviarme fotos de facturas, usar /anotar o abrir /asistente para presupuestos.'
      );
      return null;
    }

    if (intent === 'expense') {
      const statusSent = await sendServerTelegramMessage(
        token,
        chatId,
        '🧾 <i>Extrayendo insumos del gasto y consultando tasa BCV USD...</i>'
      );
      await processExpenseInputAndSendPreview({
        token,
        chatId,
        fromUser,
        rawInputType,
        text: cleanedText || incomingText,
        statusMessageId: statusSent.messageId,
      });
      return null;
    }

    if (intent === 'ambiguous') {
      const intentDraftId = generateShortDraftId();
      const intentDraft: TelegramExpenseDraft = {
        id: intentDraftId,
        draftKind: 'intent_resolution',
        chatId: String(chatId),
        fromUser,
        rawInputType,
        rawText: cleanedText || incomingText,
        fecha: getCaracasTodayDate(),
        tasaDolar: 928.55,
        proveedor: 'Por definir',
        metodoPago: 'pagomovil',
        items: [],
        estado: 'pendiente',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const sent = await sendServerTelegramMessage(
        token,
        chatId,
        `🤔 <b>¿Qué deseas hacer con este mensaje?</b>\n\n«<i>${escapeTelegramHtml(cleanedText || incomingText)}</i>»`,
        {
          inline_keyboard: [
            [
              { text: '🧾 Registrar Gasto', callback_data: `ir:${intentDraftId}:exp` },
              { text: '🎂 Registrar Pedido', callback_data: `ir:${intentDraftId}:sale` },
            ],
            [
              { text: '💬 Responder Consulta', callback_data: `ir:${intentDraftId}:query` },
              { text: '❌ Ignorar', callback_data: `ex:${intentDraftId}` },
            ],
          ],
        }
      );
      intentDraft.messageId = sent.messageId;
      await saveExpenseDraftToFirestore(intentDraft);
      return null;
    }

    // Intent === 'sale': Run existing cake order pipeline
    return await registerSaleFromTelegramText({
      orderText: cleanedText || incomingText,
      updateId,
      chatId,
      fromUser,
      token,
    });
  } finally {
    if (!(isServerlessRuntime && state.mode === 'webhook' && isReadOnlyQuery)) {
      await persistTelegramConfigToFirestore();
    }
  }
}

/**
 * Checks Telegram getUpdates directly from the server
 */
export async function checkTelegramUpdatesOnServer(): Promise<Sale[]> {
  if (!state.isConnected || !state.botToken) return [];
  if (isCheckingUpdates && Date.now() - isCheckingUpdatesSince < 90_000) return [];
  isCheckingUpdates = true;
  isCheckingUpdatesSince = Date.now();
  const createdSales: Sale[] = [];

  try {
    const token = state.botToken.trim();
    const allowedUpdates = encodeURIComponent(JSON.stringify(['message', 'callback_query']));
    const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${state.lastUpdateId + 1}&limit=10&timeout=1&allowed_updates=${allowedUpdates}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    const data: any = await res.json();

    if (!data.ok) {
      // If 409 Conflict (a webhook is currently registered on Telegram), switch mode cleanly
      if (data.error_code === 409) {
        const info = await fetchWebhookInfo(token);
        if (info?.url) {
          state.mode = 'webhook';
          state.webhookUrl = info.url;
          stopServerPollingLoop();
        }
      } else {
        state.lastError = data.description || 'Error al consultar Telegram';
      }
      return createdSales;
    }

    state.lastError = null;
    if (Array.isArray(data.result)) {
      for (const update of data.result) {
        const sale = await processTelegramUpdate(update);
        if (sale) createdSales.push(sale);
      }
    }
  } catch (err: any) {
    // Transient timeouts are harmless
  } finally {
    isCheckingUpdates = false;
  }

  return createdSales;
}

interface TelegramWebhookInfo {
  url?: string;
  pending_update_count?: number;
  last_error_date?: number;
  last_error_message?: string;
}

async function fetchWebhookInfo(token: string): Promise<TelegramWebhookInfo | null> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token.trim()}/getWebhookInfo`, {
      signal: AbortSignal.timeout(6000),
    });
    const data: any = await res.json();
    if (data.ok && data.result) {
      return data.result as TelegramWebhookInfo;
    }
  } catch {}
  return null;
}

function isGatedPreviewUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return (
      host.startsWith('ais-dev-') ||
      host.startsWith('ais-pre-') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

async function probeWebhookReachable(webhookUrl: string): Promise<{ ok: boolean; reason?: string }> {
  if (isGatedPreviewUrl(webhookUrl)) {
    return {
      ok: false,
      reason:
        'La URL de vista previa de desarrollo (ais-dev) exige sesión de usuario y devuelve 302 a Telegram. Usa el Modo Polling de Servidor o una URL pública desplegada.',
    };
  }

  try {
    const probeRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
    });

    if (probeRes.status >= 300 && probeRes.status < 400) {
      const loc = probeRes.headers.get('location') || '';
      return {
        ok: false,
        reason: `El servidor redirige peticiones externas (${probeRes.status} -> ${loc || 'auth'}). Telegram exige respuesta HTTP 200 directa.`,
      };
    }

    if (probeRes.status === 401 || probeRes.status === 403) {
      return {
        ok: false,
        reason: `El servidor bloquea peticiones externas sin autenticación (HTTP ${probeRes.status}).`,
      };
    }

    if (!probeRes.ok) {
      return {
        ok: false,
        reason: `El endpoint webhook respondió HTTP ${probeRes.status}.`,
      };
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      reason: `No se pudo alcanzar la URL pública (${err?.message || 'error de red'}).`,
    };
  }
}

function stopServerPollingLoop() {
  isPollingActive = false;
  if (pollingTimer) {
    clearTimeout(pollingTimer);
    pollingTimer = null;
  }
}

function startServerPollingLoop() {
  if (isServerlessRuntime) {
    state.mode = state.webhookUrl ? 'webhook' : 'idle';
    return;
  }
  if (isPollingActive || !state.isConnected || !state.botToken) return;
  isPollingActive = true;
  state.mode = 'polling';

  const tick = async () => {
    if (!isPollingActive || state.mode !== 'polling') return;
    await checkTelegramUpdatesOnServer();
    if (isPollingActive && state.mode === 'polling') {
      pollingTimer = setTimeout(tick, 3000);
    }
  };

  tick();
}

let lastCommandsSyncedToken = '';
const pendingAnnotatePhotoChats = new Map<string, number>();

interface PendingObservedDraftEntry {
  candidate: PendingObservedDraftCandidate;
  missingField: 'price' | 'supplier' | 'ambiguous_price';
  ambiguousPriceOptions?: Array<{ precio: number; moneda: 'USD' | 'Bs'; label: string }>;
  createdAt: number;
}

const pendingObservedDrafts = new Map<string, PendingObservedDraftEntry>();
const PENDING_OBSERVED_TTL_MS = 10 * 60 * 1000;

function getPendingObservedDraft(chatKey: string): PendingObservedDraftEntry | null {
  const entry = pendingObservedDrafts.get(chatKey);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > PENDING_OBSERVED_TTL_MS) {
    pendingObservedDrafts.delete(chatKey);
    return null;
  }
  return entry;
}

// ---------------------------------------------------------------------------
// Supermarket Burst Mode ("Modo Ráfaga"): 25-min Firestore-persisted session
// ---------------------------------------------------------------------------
const ACTIVE_STORE_TTL_MS = 25 * 60 * 1000;

interface ActiveStoreSession {
  proveedor: string;
  startedAt: number;
  updatedAt: number;
}

const activeStoreSessionsCache = new Map<string, ActiveStoreSession>();

async function getActiveStoreSession(chatKey: string): Promise<ActiveStoreSession | null> {
  const cached = activeStoreSessionsCache.get(chatKey);
  const now = Date.now();
  if (cached && now - cached.updatedAt <= ACTIVE_STORE_TTL_MS) {
    return cached;
  }
  if (cached && now - cached.updatedAt > ACTIVE_STORE_TTL_MS) {
    activeStoreSessionsCache.delete(chatKey);
  }
  const db = getServerDb();
  if (!db) return null;
  try {
    const snap = await getDoc(doc(db, 'settings', 'telegramActiveStores'));
    const data = snap.exists() ? (snap.data()?.sessions?.[chatKey] as ActiveStoreSession | undefined) : undefined;
    if (!data || !data.proveedor || typeof data.updatedAt !== 'number') {
      return null;
    }
    if (now - data.updatedAt > ACTIVE_STORE_TTL_MS) {
      await clearActiveStoreSession(chatKey);
      return null;
    }
    activeStoreSessionsCache.set(chatKey, data);
    return data;
  } catch (err: any) {
    console.warn('[ServerTelegram] getActiveStoreSession error:', err?.message || err);
    return null;
  }
}

async function setActiveStoreSession(
  chatKey: string,
  proveedor: string,
  isRefresh: boolean
): Promise<void> {
  const now = Date.now();
  const prev = activeStoreSessionsCache.get(chatKey);
  const next: ActiveStoreSession = {
    proveedor: proveedor.trim(),
    startedAt: isRefresh && prev?.startedAt ? prev.startedAt : now,
    updatedAt: now,
  };
  activeStoreSessionsCache.set(chatKey, next);
  const db = getServerDb();
  if (!db) return;
  try {
    await setDoc(
      doc(db, 'settings', 'telegramActiveStores'),
      { sessions: { [chatKey]: next } },
      { merge: true }
    );
  } catch (err: any) {
    console.warn('[ServerTelegram] setActiveStoreSession error:', err?.message || err);
  }
}

async function clearActiveStoreSession(chatKey: string): Promise<void> {
  activeStoreSessionsCache.delete(chatKey);
  const db = getServerDb();
  if (!db) return;
  try {
    await setDoc(
      doc(db, 'settings', 'telegramActiveStores'),
      { sessions: { [chatKey]: deleteField() } },
      { merge: true }
    );
  } catch (err: any) {
    console.warn('[ServerTelegram] clearActiveStoreSession error:', err?.message || err);
  }
}

// ==========================================
// VISTAS PREVIAS DE PRECIOS OBSERVADOS (Confirmar / Corregir / Descartar)
// Persistidas en Firestore para sobrevivir reinicios en serverless (Vercel)
// ==========================================
interface StoredObservedPreviewDraft {
  id: string;
  draftType: 'observed_price_preview';
  chatId: string;
  entries: SupplierObservedPrice[];
  fromPhoto: boolean;
  monedaDetectada?: 'USD' | 'Bs';
  tasaDolarBCV: number;
  batchIdPrefix?: string;
  awaitingCorrection: boolean;
  statusMessageId?: number;
  createdAt: number;
  updatedAt: number;
}

const OBSERVED_PREVIEW_TTL_MS = 30 * 60 * 1000;
const PENDING_SUPPLIER_TTL_MS = 10 * 60 * 1000;

function generateObservedPreviewId(): string {
  return `opd${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
}

function stripUndefinedFields<T>(val: T): T {
  if (Array.isArray(val)) return val.map(stripUndefinedFields) as any;
  if (val && typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, any>)) {
      if (v !== undefined) out[k] = stripUndefinedFields(v);
    }
    return out as T;
  }
  return val;
}

function buildObservedPreviewKeyboard(
  draftId: string,
  count: number,
  activeStoreName?: string,
  chatKey?: string
): TelegramInlineKeyboardMarkup {
  const rows: TelegramInlineKeyboardMarkup['inline_keyboard'] = [
    [
      { text: count > 1 ? `✅ Guardar todos (${count})` : '✅ Guardar', callback_data: `opok:${draftId}` },
      { text: '✏️ Corregir', callback_data: `opfx:${draftId}` },
    ],
    [{ text: '🗑️ Descartar', callback_data: `opno:${draftId}` }],
  ];
  if (activeStoreName && chatKey) {
    rows.push([{ text: `✅ Terminé en ${activeStoreName}`, callback_data: `stend:${chatKey}` }]);
  }
  return { inline_keyboard: rows };
}

async function saveObservedPreviewDraft(draft: StoredObservedPreviewDraft): Promise<void> {
  const db = getServerDb();
  if (!db) return;
  try {
    const cleanDraft = stripUndefinedFields(draft);
    await setDoc(doc(db, 'telegramExpenseDrafts', draft.id), cleanDraft);
    await setDoc(
      doc(db, 'settings', 'telegramObservedPreviews'),
      { activeByChat: { [draft.chatId]: { draftId: draft.id, updatedAt: Date.now() } } },
      { merge: true }
    );
  } catch (err: any) {
    console.warn('[ServerTelegram] saveObservedPreviewDraft error:', err?.message || err);
  }
}

async function getObservedPreviewById(draftId: string): Promise<StoredObservedPreviewDraft | null> {
  const db = getServerDb();
  if (!db || !draftId) return null;
  try {
    const snap = await getDoc(doc(db, 'telegramExpenseDrafts', draftId));
    if (!snap.exists()) return null;
    const data = snap.data() as StoredObservedPreviewDraft;
    if (data.draftType !== 'observed_price_preview') return null;
    if (Date.now() - (data.updatedAt || data.createdAt || 0) > OBSERVED_PREVIEW_TTL_MS) return null;
    return data;
  } catch (err: any) {
    console.warn('[ServerTelegram] getObservedPreviewById error:', err?.message || err);
    return null;
  }
}

async function getActiveObservedPreviewForChat(chatKey: string): Promise<StoredObservedPreviewDraft | null> {
  const db = getServerDb();
  if (!db || !chatKey) return null;
  try {
    const ptrSnap = await getDoc(doc(db, 'settings', 'telegramObservedPreviews'));
    const entry = ptrSnap.exists() ? ptrSnap.data()?.activeByChat?.[chatKey] : null;
    if (!entry?.draftId) return null;
    if (Date.now() - (entry.updatedAt || 0) > OBSERVED_PREVIEW_TTL_MS) return null;
    return getObservedPreviewById(String(entry.draftId));
  } catch (err: any) {
    console.warn('[ServerTelegram] getActiveObservedPreviewForChat error:', err?.message || err);
    return null;
  }
}

async function deleteObservedPreviewDraft(draftId: string, chatKey?: string): Promise<void> {
  const db = getServerDb();
  if (!db) return;
  try {
    if (draftId) await deleteDoc(doc(db, 'telegramExpenseDrafts', draftId));
    if (chatKey) {
      await setDoc(
        doc(db, 'settings', 'telegramObservedPreviews'),
        { activeByChat: { [chatKey]: deleteField() } },
        { merge: true }
      );
    }
  } catch (err: any) {
    console.warn('[ServerTelegram] deleteObservedPreviewDraft error:', err?.message || err);
  }
}

async function handleObservedDraftCorrectionTurn(params: {
  token: string;
  chatId: number | string;
  preview: StoredObservedPreviewDraft;
  correctionText?: string;
  audioBase64?: string;
  audioMimeType?: string;
  statusMessageId?: number;
}): Promise<boolean> {
  const { token, chatId, preview, correctionText, audioBase64, audioMimeType, statusMessageId } = params;
  const chatKey = String(chatId);
  const [{ expenses, suppliers }, observedPrices, rates] = await Promise.all([
    loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: true }),
    loadObservedPricesFromFirestore(),
    fetchBcvRatesTodayServer(),
  ]);
  const knownSupplierNames = Array.from(
    new Set([
      ...suppliers.map((s) => s.nombre || ''),
      ...expenses.map((e) => e.proveedor || ''),
      ...observedPrices.map((o) => o.proveedor || ''),
    ])
  ).filter((s) => s.trim().length >= 2);

  const corrected = await applyObservedDraftCorrectionWithGemini({
    currentEntries: preview.entries,
    correctionText,
    audioBase64,
    audioMimeType,
    knownSuppliers: knownSupplierNames,
    usdRate: rates.usd || preview.tasaDolarBCV,
  });

  if (corrected.accion === 'otro') {
    return false;
  }

  const sendOrEdit = async (html: string, kb?: TelegramInlineKeyboardMarkup) => {
    if (statusMessageId) {
      const ok = await editServerTelegramMessage(token, chatId, statusMessageId, html, kb ?? { inline_keyboard: [] });
      if (ok) return statusMessageId;
    }
    const sent = await sendServerTelegramMessage(token, chatId, html, kb);
    return sent.messageId;
  };

  if (corrected.accion === 'descartar') {
    await deleteObservedPreviewDraft(preview.id, chatKey);
    await sendOrEdit('🗑️ <i>Borrador descartado (no se guardó nada).</i>', { inline_keyboard: [] });
    return true;
  }

  if (corrected.accion === 'guardar') {
    const savedOk = await addObservedPricesBatchToFirestore(preview.entries);
    if (!savedOk) {
      await sendOrEdit('⏳ No pude guardar el precio en este momento. Intenta de nuevo.');
      return true;
    }
    await deleteObservedPreviewDraft(preview.id, chatKey);
    const activeStore = await getActiveStoreSession(chatKey);
    const savedHtml = formatObservedPriceSavedHtml({
      ok: true,
      entry: preview.entries[0],
      entries: preview.entries.map((entry) => ({ entry })),
      batchIdPrefix: preview.batchIdPrefix,
      fromPhoto: preview.fromPhoto,
      tasaDolarBCV: preview.tasaDolarBCV,
      monedaDetectada: preview.monedaDetectada,
    });
    const kbRows: TelegramInlineKeyboardMarkup['inline_keyboard'] =
      preview.entries.length === 1
        ? [[{ text: '🗑️ Borrar nota', callback_data: `op:${preview.entries[0].id}` }]]
        : preview.batchIdPrefix
        ? [[{ text: `🗑️ Borrar todos (${preview.entries.length})`, callback_data: `opa:${preview.batchIdPrefix}` }]]
        : [];
    if (activeStore) {
      kbRows.push([{ text: `✅ Terminé en ${activeStore.proveedor}`, callback_data: `stend:${chatKey}` }]);
    }
    await sendOrEdit(savedHtml, { inline_keyboard: kbRows });
    return true;
  }

  // accion === 'corregir'
  const activeStore = await getActiveStoreSession(chatKey);
  const updatedHtml = formatObservedPricePreviewHtml({
    entries: corrected.entries,
    fromPhoto: preview.fromPhoto,
    tasaDolarBCV: rates.usd || preview.tasaDolarBCV,
    monedaDetectada: corrected.monedaDetectada || preview.monedaDetectada,
    updatedByCorrection: true,
  });
  const kb = buildObservedPreviewKeyboard(preview.id, corrected.entries.length, activeStore?.proveedor, chatKey);
  const newMsgId = await sendOrEdit(updatedHtml, kb);
  await saveObservedPreviewDraft({
    ...preview,
    entries: corrected.entries,
    monedaDetectada: corrected.monedaDetectada || preview.monedaDetectada,
    tasaDolarBCV: rates.usd || preview.tasaDolarBCV,
    awaitingCorrection: false,
    statusMessageId: newMsgId,
    updatedAt: Date.now(),
  });
  return true;
}

// ==========================================
// COMANDO /proveedor -> CREAR PROVEEDOR NUEVO EN FIRESTORE
// ==========================================
async function setPendingSupplierPrompt(chatKey: string): Promise<void> {
  const db = getServerDb();
  if (!db) return;
  try {
    await setDoc(
      doc(db, 'settings', 'telegramPendingSuppliers'),
      { awaitingByChat: { [chatKey]: Date.now() } },
      { merge: true }
    );
  } catch (err: any) {
    console.warn('[ServerTelegram] setPendingSupplierPrompt error:', err?.message || err);
  }
}

async function getPendingSupplierPrompt(chatKey: string): Promise<boolean> {
  const db = getServerDb();
  if (!db) return false;
  try {
    const snap = await getDoc(doc(db, 'settings', 'telegramPendingSuppliers'));
    const ts = snap.exists() ? Number(snap.data()?.awaitingByChat?.[chatKey] || 0) : 0;
    return ts > 0 && Date.now() - ts <= PENDING_SUPPLIER_TTL_MS;
  } catch {
    return false;
  }
}

async function clearPendingSupplierPrompt(chatKey: string): Promise<void> {
  const db = getServerDb();
  if (!db) return;
  try {
    await setDoc(
      doc(db, 'settings', 'telegramPendingSuppliers'),
      { awaitingByChat: { [chatKey]: deleteField() } },
      { merge: true }
    );
  } catch {
    // Non-critical
  }
}

async function deleteSupplierInFirestore(supplierId: string): Promise<boolean> {
  const db = getServerDb();
  if (!db || !supplierId) return false;
  try {
    const ref = doc(db, 'suppliers', supplierId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    await deleteDoc(ref);
    return true;
  } catch (err: any) {
    console.warn('[ServerTelegram] deleteSupplierInFirestore error:', err?.message || err);
    return false;
  }
}

async function handleCreateSupplierFromInput(params: {
  token: string;
  chatId: number | string;
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  statusMessageId?: number;
}): Promise<void> {
  const { token, chatId, text, audioBase64, audioMimeType, statusMessageId } = params;
  const reply = async (html: string, kb?: TelegramInlineKeyboardMarkup) => {
    if (statusMessageId) {
      const ok = await editServerTelegramMessage(token, chatId, statusMessageId, html, kb ?? { inline_keyboard: [] });
      if (ok) return;
    }
    await sendServerTelegramMessage(token, chatId, html, kb);
  };

  const parsed = await parseNewSupplierWithGemini({ text, audioBase64, audioMimeType });
  if (!parsed || !parsed.nombre || parsed.nombre.trim().length < 2) {
    await reply('⚠️ No logré identificar el nombre del proveedor. Intenta así: <code>/proveedor Saturno</code>');
    return;
  }

  const db = getServerDb();
  if (!db) {
    await reply('⏳ No hay conexión con la base de datos en este momento. Intenta de nuevo.');
    return;
  }

  const { suppliers } = await loadExpensesRecipesSuppliersFromFirestore({
    includeSuppliers: true,
    includeExpenses: false,
  });
  const duplicate = suppliers.find(
    (s) => normalizeText(s.nombre || '') === normalizeText(parsed.nombre)
  );
  if (duplicate) {
    const dupLines = [
      `ℹ️ El proveedor <b>${escapeTelegramHtml(duplicate.nombre)}</b> ya existe en tu app.`,
      duplicate.telefono ? `• Teléfono: <code>${escapeTelegramHtml(duplicate.telefono)}</code>` : '',
      duplicate.productosPrincipales ? `• Productos: ${escapeTelegramHtml(duplicate.productosPrincipales)}` : '',
      duplicate.direccion ? `• Dirección: ${escapeTelegramHtml(duplicate.direccion)}` : '',
    ].filter(Boolean);
    await reply(dupLines.join('\n'));
    return;
  }

  const supplierId = `sup-tg-${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`;
  const newSupplier: Supplier = stripUndefinedFields({
    id: supplierId,
    nombre: parsed.nombre.trim(),
    ...(parsed.telefono ? { telefono: parsed.telefono } : {}),
    ...(parsed.contacto ? { contacto: parsed.contacto } : {}),
    ...(parsed.direccion ? { direccion: parsed.direccion } : {}),
    ...(parsed.productosPrincipales ? { productosPrincipales: parsed.productosPrincipales } : {}),
    ...(parsed.notas ? { notas: parsed.notas } : {}),
    createdAt: Date.now(),
  });

  try {
    await setDoc(doc(db, 'suppliers', supplierId), newSupplier);
  } catch (err: any) {
    console.warn('[ServerTelegram] Create supplier failed:', err?.message || err);
    await reply('⏳ No pude guardar el proveedor en la base de datos. Intenta de nuevo.');
    return;
  }

  const okLines = [
    `✅ <b>Proveedor registrado en Canelia</b>`,
    `• Nombre: <b>${escapeTelegramHtml(newSupplier.nombre)}</b>`,
    newSupplier.telefono ? `• Teléfono: <code>${escapeTelegramHtml(newSupplier.telefono)}</code>` : '',
    newSupplier.contacto ? `• Contacto: ${escapeTelegramHtml(newSupplier.contacto)}` : '',
    newSupplier.productosPrincipales ? `• Productos: ${escapeTelegramHtml(newSupplier.productosPrincipales)}` : '',
    newSupplier.direccion ? `• Dirección: ${escapeTelegramHtml(newSupplier.direccion)}` : '',
    newSupplier.notas ? `• Notas: <i>${escapeTelegramHtml(newSupplier.notas)}</i>` : '',
    '',
    `<i>Ya aparece en tu lista de proveedores y puedes usarlo diciendo "anota esto en ${escapeTelegramHtml(newSupplier.nombre)}".</i>`,
  ].filter((l) => l !== '');

  await reply(okLines.join('\n'), {
    inline_keyboard: [[{ text: '🗑️ Eliminar proveedor', callback_data: `spdel:${supplierId}` }]],
  });
}

function isStoreSessionExitPhrase(rawText: string): boolean {
  const norm = normalizeText(rawText || '').replace(/[.!,;:]+$/g, '').trim();
  if (!norm) return false;
  return /^(?:ya\s+)?(?:termine|terminamos|listo|listas?|ya\s+sali|sali|salimos|ya\s+me\s+fui|me\s+fui|cerrar|cierra|apagar|apaga|salir|dejar\s+de\s+anotar|fin|eso\s+es\s+todo|no\s+mas|nada\s+mas)(?:\s+(?:en|de|del|con)\s+[a-z0-9\s.&'-]{1,35})?$/.test(
    norm
  );
}

function parseStoreSessionStart(rawText: string): string | null {
  const cleaned = (rawText || '').trim().replace(/[.!,;:]+$/g, '').trim();
  if (!cleaned || cleaned.length > 65 || cleaned.includes('?') || cleaned.includes('¿')) return null;
  const norm = normalizeText(cleaned);

  // Si ya trae un precio, moneda o medida, NO es solo un mensaje de "estoy en Saturno"
  if (
    /\d/.test(norm) ||
    /\b(?:dolar(?:es)?|usd|bs\.?|bolivar(?:es)?|ref\.?|gramos?|kilos?|litros?|mililitros?|precio|cuesta|vale|compre|gaste|pague|factura|venta|pedido|presupuesto)\b/.test(
      norm
    )
  ) {
    return null;
  }

  const m = norm.match(
    /^(?:hola\s+)?(?:ya\s+)?(?:estoy|ando|llegue|estamos|me\s+encuentro|voy\s+a\s+anotar|anotar\s+precios|modo\s+(?:super|rafaga|tienda)?|cambiar\s+a|cambie\s+a|ahora\s+estoy|me\s+fui\s+a|vine\s+a)\s+(?:en\s+|a\s+|al\s+|para\s+|el\s+|la\s+)?([a-z][a-z\s.&'-]{1,35})$/
  );
  if (!m?.[1]) return null;
  const rawName = m[1].replace(/\s+(?:ahorita|ahora|hoy|un\s+rato|de\s+compras|comprando)$/i, '').trim();
  if (!rawName || rawName.length < 2) return null;
  if (/^(?:casa|mi\s+casa|aqui|aca|la\s+calle|eso|esta|este)$/.test(rawName)) return null;

  // Preservar capitalización original si el usuario la escribió
  const originalMatch = cleaned.match(new RegExp(rawName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  return (originalMatch?.[0] || rawName).trim();
}

async function syncTelegramBotCommands(token: string): Promise<void> {
  if (!token || lastCommandsSyncedToken === token) return;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commands: [
          { command: 'asistente', description: 'Abrir Asistente Inteligente (Mini App)' },
          { command: 'presupuesto', description: 'Sacar presupuesto por receta o ingredientes' },
          { command: 'anotar', description: 'Anotar producto en proveedor (con vista previa)' },
          { command: 'proveedor', description: 'Registrar un proveedor nuevo en la app' },
          { command: 'comparar', description: 'Comparar precios de un insumo' },
          { command: 'ayuda', description: 'Ver guía y ejemplos del asesor Canelia' },
          { command: 'cancelar', description: 'Reiniciar la consulta actual' },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (data?.ok) {
      lastCommandsSyncedToken = token;
    }
  } catch {
    // Non-critical; ignore transient errors
  }
}

async function syncWebhookOrStartPolling(): Promise<void> {
  const token = state.botToken.trim();
  if (!state.isConnected || !token) {
    stopServerPollingLoop();
    state.mode = 'idle';
    return;
  }

  syncTelegramBotCommands(token).catch(() => {});

  const info = await fetchWebhookInfo(token);
  if (info?.url) {
    state.pendingUpdateCount = info.pending_update_count || 0;
    state.webhookError = info.last_error_message || null;

    // Detect gated/broken webhooks (e.g., AI Studio ais-dev 302 cookie check) and auto-recover to Polling!
    const hasDeliveryError = Boolean(
      info.last_error_message &&
        /302|301|401|403|404|5\d\d|Wrong response|Connection|SSL|certificate|resolve host|timed out/i.test(
          info.last_error_message
        )
    );
    const probe = isGatedPreviewUrl(info.url)
      ? { ok: false, reason: 'ais-dev preview blocks external webhooks with 302' }
      : hasDeliveryError
      ? await probeWebhookReachable(info.url)
      : { ok: true };

    if (!probe.ok) {
      console.warn(
        `[ServerTelegram] ⚠️ Broken/unreachable webhook detected (${info.url}: ${info.last_error_message || probe.reason}). Deleting webhook (preserving pending updates) and switching to server polling...`
      );
      try {
        await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ drop_pending_updates: false }),
          signal: AbortSignal.timeout(8000),
        });
      } catch (err) {
        console.warn('[ServerTelegram] Failed to delete broken webhook:', err);
      }
      state.webhookUrl = undefined;
      state.webhookError = null;
      state.lastError = null;
      if (isServerlessRuntime) {
        state.mode = 'idle';
      } else {
        startServerPollingLoop();
      }
      return;
    }

    state.mode = 'webhook';
    state.webhookUrl = info.url;
    stopServerPollingLoop();
    console.log(`[ServerTelegram] 🌐 Webhook mode active: ${info.url}`);
  } else {
    state.webhookUrl = undefined;
    state.webhookError = null;
    state.pendingUpdateCount = info?.pending_update_count || 0;
    if (isServerlessRuntime) {
      state.mode = 'idle';
    } else {
      startServerPollingLoop();
      console.log(`[ServerTelegram] 🔄 Background server polling active for @${state.botUsername || 'bot'}`);
    }
  }
}

export async function ensureServerTelegramLoaded(): Promise<void> {
  const now = Date.now();
  const isCacheStale = now - lastFirestoreLoadAt > 120_000;
  if (!hasLoadedFirestoreState || !state.botToken || isCacheStale) {
    await loadStateFromFirestore();
    hasLoadedFirestoreState = true;
    lastFirestoreLoadAt = now;
    if (isServerlessRuntime && state.isConnected && state.botToken && !state.webhookUrl) {
      const info = await fetchWebhookInfo(state.botToken.trim());
      if (info?.url && !isGatedPreviewUrl(info.url)) {
        state.mode = 'webhook';
        state.webhookUrl = info.url;
        state.pendingUpdateCount = info.pending_update_count || 0;
        state.webhookError = info.last_error_message || null;
      }
    }
  }
}

export async function initServerTelegramEngine(): Promise<void> {
  await loadStateFromFirestore();
  hasLoadedFirestoreState = true;
  lastFirestoreLoadAt = Date.now();

  if (!state.isConnected || !state.botToken) {
    state.mode = 'idle';
    return;
  }

  await syncWebhookOrStartPolling();
}

export async function updateServerTelegramConfig(payload: {
  config?: {
    botToken?: string;
    botUsername?: string;
    botName?: string;
    authorizedChatId?: string;
    autoConfirmSale?: boolean;
    isConnected?: boolean;
  };
  explicitDisconnect?: boolean;
  catalog?: ProductCatalogItem[];
  addOns?: AddOn[];
  costConfig?: CostDistributionConfig;
  defaultTasa?: number;
  sheetsConfig?: { webhookUrl?: string; autoSync?: boolean };
}): Promise<ServerTelegramState> {
  if (payload.catalog && payload.catalog.length > 0) {
    cachedCatalog = payload.catalog;
  }
  if (Array.isArray(payload.addOns)) {
    cachedAddOns = payload.addOns;
  }
  if (payload.costConfig) {
    cachedCostConfig = payload.costConfig;
  }
  if (payload.defaultTasa && payload.defaultTasa > 0) {
    state.defaultTasa = payload.defaultTasa;
  }
  if (payload.sheetsConfig) {
    state.sheetsWebhookUrl = payload.sheetsConfig.webhookUrl;
    state.sheetsAutoSync = payload.sheetsConfig.autoSync;
  }

  let botConnectionChanged = false;
  if (payload.config) {
    const incomingToken = payload.config.botToken?.trim();
    const shouldAllowDisconnect = payload.explicitDisconnect === true;

    // Never allow a browser tab with empty localStorage to wipe an active server/Firestore bot token!
    if (incomingToken && incomingToken !== state.botToken) {
      state.botToken = incomingToken;
      botConnectionChanged = true;
    } else if (shouldAllowDisconnect && payload.config.botToken !== undefined) {
      state.botToken = '';
      botConnectionChanged = true;
    }

    if (payload.config.botUsername !== undefined && (payload.config.botUsername || shouldAllowDisconnect)) {
      state.botUsername = payload.config.botUsername;
    }
    if (payload.config.botName !== undefined && (payload.config.botName || shouldAllowDisconnect)) {
      state.botName = payload.config.botName;
    }
    if (payload.config.authorizedChatId !== undefined && (incomingToken || shouldAllowDisconnect || state.botToken)) {
      if (incomingToken || payload.config.isConnected || shouldAllowDisconnect) {
        state.authorizedChatId = payload.config.authorizedChatId;
      }
    }
    if (payload.config.autoConfirmSale !== undefined && (incomingToken || payload.config.isConnected || shouldAllowDisconnect)) {
      state.autoConfirmSale = payload.config.autoConfirmSale;
    }
    if (payload.config.isConnected !== undefined) {
      if ((payload.config.isConnected === true || shouldAllowDisconnect) && state.isConnected !== payload.config.isConnected) {
        state.isConnected = payload.config.isConnected;
        botConnectionChanged = true;
      }
    }
  }

  await persistTelegramConfigToFirestore();
  lastFirestoreLoadAt = Date.now();

  if (!state.isConnected || !state.botToken) {
    stopServerPollingLoop();
    state.mode = 'idle';
  } else if (botConnectionChanged || state.mode === 'idle') {
    await syncWebhookOrStartPolling();
  }

  return getServerTelegramStatus();
}

export async function enableTelegramWebhookOnServer(publicBaseUrl: string): Promise<{
  ok: boolean;
  webhookUrl?: string;
  error?: string;
}> {
  if (!state.botToken) {
    return { ok: false, error: 'Primero conecta tu bot con su token.' };
  }
  const cleanBase = publicBaseUrl.trim().replace(/\/+$/, '');
  if (!cleanBase.startsWith('https://')) {
    return {
      ok: false,
      error: 'Telegram exige una URL pública HTTPS (ej. la URL publicada de Cloud Run).',
    };
  }

  const webhookUrl = `${cleanBase}/api/telegram/webhook`;

  // Verify Telegram can actually reach this URL without hitting an auth/cookie redirect (e.g., 302)
  const reachability = await probeWebhookReachable(webhookUrl);
  if (!reachability.ok) {
    return {
      ok: false,
      error: reachability.reason || 'La URL no es accesible públicamente para los servidores de Telegram.',
    };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${state.botToken}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        allowed_updates: ['message', 'callback_query'],
      }),
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await res.json();
    if (data.ok) {
      stopServerPollingLoop();
      state.mode = 'webhook';
      state.webhookUrl = webhookUrl;
      state.webhookError = null;
      state.lastError = null;
      await persistTelegramConfigToFirestore();
      return { ok: true, webhookUrl };
    }
    return { ok: false, error: data.description || 'Telegram rechazó el webhook.' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error conectando con Telegram' };
  }
}

export async function disableTelegramWebhookOnServer(): Promise<{ ok: boolean; error?: string }> {
  if (!state.botToken) {
    return { ok: false, error: 'Bot no configurado.' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${state.botToken}/deleteWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drop_pending_updates: false }),
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await res.json();
    if (data.ok) {
      state.webhookUrl = undefined;
      state.webhookError = null;
      state.lastError = null;
      if (state.isConnected) {
        startServerPollingLoop();
        checkTelegramUpdatesOnServer().catch(() => {});
      } else {
        state.mode = 'idle';
      }
      await persistTelegramConfigToFirestore();
      return { ok: true };
    }
    return { ok: false, error: data.description || 'No se pudo desactivar el webhook.' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error de red' };
  }
}

export async function handleTelegramWebhookUpdate(update: any): Promise<Sale | null> {
  // Ensure Firestore state (catalog, costConfig, authorizedChatId, mode) is loaded on serverless cold start
  await ensureServerTelegramLoaded();
  return processTelegramUpdate(update);
}

export function getServerTelegramStatus(): ServerTelegramState & {
  backendActive: boolean;
  appUrl: string;
} {
  return {
    ...state,
    botToken: state.botToken ? '***configurado***' : '',
    backendActive: state.isConnected && Boolean(state.botToken) && (state.mode === 'polling' || state.mode === 'webhook'),
    appUrl: process.env.APP_URL || '',
  };
}

export function getRecentServerProcessedSales(): Sale[] {
  return recentProcessedSales;
}

export function getServerTelegramBotCredentials(): {
  botToken: string;
  authorizedChatId?: string;
  webhookUrl?: string;
  botUsername?: string;
} {
  return {
    botToken: state.botToken || '',
    authorizedChatId: state.authorizedChatId,
    webhookUrl: state.webhookUrl,
    botUsername: state.botUsername,
  };
}

export async function setTelegramMiniAppMenuButton(
  miniAppUrl: string
): Promise<{ ok: boolean; error?: string }> {
  const token = state.botToken.trim();
  if (!token) return { ok: false, error: 'El bot de Telegram no está conectado.' };
  if (!/^https:\/\//i.test(miniAppUrl)) {
    return { ok: false, error: 'La URL de la Mini App debe comenzar por https://.' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        menu_button: {
          type: 'web_app',
          text: 'Asistente',
          web_app: { url: miniAppUrl },
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (data?.ok) {
      lastCommandsSyncedToken = '';
      syncTelegramBotCommands(token).catch(() => {});
      return { ok: true };
    }
    return { ok: false, error: data?.description || 'Telegram rechazó el botón de menú.' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error conectando con Telegram.' };
  }
}

export async function sendTelegramMiniAppReadyNotice(params: {
  chatId: string;
  title: string;
  miniAppUrl?: string;
}): Promise<void> {
  const token = state.botToken.trim();
  if (!token || !params.chatId) return;
  const safeTitle = escapeTelegramHtml((params.title || 'Tu consulta').slice(0, 80));
  const replyMarkup =
    params.miniAppUrl && /^https:\/\//i.test(params.miniAppUrl)
      ? {
          inline_keyboard: [[{ text: 'Ver respuesta en Asistente', web_app: { url: params.miniAppUrl } } as any]],
        }
      : undefined;
  await sendServerTelegramMessage(
    token,
    params.chatId,
    `✅ <b>Lista tu respuesta:</b> ${safeTitle}`,
    replyMarkup
  );
}

