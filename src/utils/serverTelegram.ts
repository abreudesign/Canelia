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
  getDocs,
  collection,
  runTransaction,
  Firestore,
} from 'firebase/firestore';
import {
  CostDistributionConfig,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  Sale,
  Supplier,
  TelegramExpenseDraft,
} from '../types.js';
import {
  DEFAULT_CATALOG,
  DEFAULT_COST_CONFIG,
  INITIAL_EXPENSES,
  INITIAL_RECIPES,
  INITIAL_SUPPLIERS,
} from '../data/initialData.js';
import { parseVoiceOrder, voiceOrderToDraftSale } from './voiceParser.js';
import { formatTelegramConfirmation } from './telegramFormatting.js';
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
  fetchBcvUsdRateForDateServer,
  formatTelegramExpenseConfirmationHtml,
  formatTelegramExpenseDraftHtml,
  generateShortDraftId,
  getCaracasTodayDate,
  selectExpenseDraftAll,
  selectExpenseDraftBakeryOnly,
  TelegramInlineKeyboardMarkup,
  toggleExpenseDraftItem,
} from './serverTelegramExpenses.js';
import {
  answerTelegramQueryWithGemini,
  tryAnswerTelegramQueryDirectlyFromDb,
} from './serverTelegramAdvisor.js';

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

const VENEZUELAN_TRANSCRIBE_PROMPT = `Transcribe este audio con máxima exactitud en español venezolano.
El audio es una nota de voz para una pastelería y repostería artesanal llamada Canelia. Puede ser un pedido de venta O un registro de gasto/compra de insumos.
Si es un pedido: el usuario dicta el producto (ej: torta vainilla grande, torta piña pequeña, torta de chocolate, marmoleada, tres leches, quesillo, galletas craqueladas, roles de canela), el cliente y el monto en Bolívares o dólares.
Si es un gasto o compra: el usuario dicta insumos, cantidades, pesos/presentaciones (ej: harina 900g, 30 huevos, leche 1L, azúcar, mantequilla, bolsas), proveedor/comercio (ej: Proveedor A, Distribuidora Ejemplo), método de pago (ej: pago móvil) y el monto en Bolívares o dólares.
Conserva fielmente las cifras numéricas, unidades, marcas, palabras monetarias y nombres propios tal como fueron pronunciados.
Devuelve exclusivamente el texto transcrito sin comillas, sin encabezados y sin explicaciones adicionales.`;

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

export async function transcribeTelegramVoiceFile(token: string, fileId: string): Promise<string> {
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
  const base64Audio = Buffer.from(arrayBuffer).toString('base64');
  const mimeType = filePath.endsWith('.mp3')
    ? 'audio/mp3'
    : filePath.endsWith('.wav')
    ? 'audio/wav'
    : filePath.endsWith('.m4a')
    ? 'audio/m4a'
    : 'audio/ogg';

  let transcript = '';
  let lastTranscriptionErr: any = null;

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
            text: VENEZUELAN_TRANSCRIBE_PROMPT,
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
                text: VENEZUELAN_TRANSCRIBE_PROMPT,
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
let cachedCostConfig: CostDistributionConfig = { ...DEFAULT_COST_CONFIG };
let recentProcessedSales: Sale[] = [];
const processedUpdateIds = new Set<number>();

let pollingTimer: ReturnType<typeof setTimeout> | null = null;
let isPollingActive = false;
let isCheckingUpdates = false;
let lastTasaFetchAt = 0;

let cachedUsdRate = 928.55;
let lastUsdRateFetchAt = 0;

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
    const [botSnap, cfgSnap, prodSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'telegramBot')),
      getDoc(doc(db, 'settings', 'costConfig')),
      getDocs(collection(db, 'products')),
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
}): Promise<{
  expenses: ExpenseItem[];
  recipes: Recipe[];
  suppliers: Supplier[];
}> {
  const includeSuppliers = options?.includeSuppliers !== false;
  const db = getServerDb();
  let expenses: ExpenseItem[] = [...INITIAL_EXPENSES];
  let recipes: Recipe[] = [...INITIAL_RECIPES];
  let suppliers: Supplier[] = [...INITIAL_SUPPLIERS];

  if (!db) {
    return { expenses, recipes, suppliers };
  }

  try {
    const [expSnap, recSnap, supSnap] = await Promise.all([
      getDocs(collection(db, 'expenses')),
      getDocs(collection(db, 'recipes')),
      includeSuppliers ? getDocs(collection(db, 'suppliers')) : Promise.resolve(null),
    ]);

    if (!expSnap.empty) {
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

async function saveExpenseDraftToFirestore(draft: TelegramExpenseDraft): Promise<boolean> {
  const db = getServerDb();
  if (!db) return false;
  try {
    const clean = sanitizeForFirestore(draft);
    await setDoc(doc(db, 'telegramExpenseDrafts', draft.id), clean, { merge: true });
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
    const acquired = await runTransaction(db, async (tx) => {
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
    });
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

async function refreshCatalogAndCostConfigFromFirestore(): Promise<void> {
  const db = getServerDb();
  if (!db) return;
  try {
    const [cfgSnap, prodSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'costConfig')),
      getDocs(collection(db, 'products')),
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
}): Promise<Sale> {
  const { orderText, updateId, chatId, fromUser, token, replaceMessageId } = params;
  const [currentTasa] = await Promise.all([
    fetchLiveTasa(),
    refreshCatalogAndCostConfigFromFirestore(),
  ]);
  const parsed = parseVoiceOrder(orderText, cachedCatalog, currentTasa);
  const draftSale = voiceOrderToDraftSale(
    parsed,
    cachedCatalog,
    currentTasa,
    cachedCostConfig,
    fromUser
  );

  const finalSale: Sale = {
    ...draftSale,
    id: `telegram-${updateId}`,
    createdAt: Date.now(),
  };

  await persistSaleToFirestore(finalSale);
  recentProcessedSales = [finalSale, ...recentProcessedSales.filter((s) => s.id !== finalSale.id)].slice(0, 50);
  state.lastProcessedAt = Date.now();
  state.lastError = null;

  await syncSaleToGoogleSheetsServer(finalSale);

  const replyHtml = formatTelegramConfirmation(finalSale, parsed.tasaCalculada);
  if (replaceMessageId) {
    await editServerTelegramMessage(token, chatId, replaceMessageId, replyHtml, { inline_keyboard: [] });
  } else {
    await sendServerTelegramMessage(token, chatId, replyHtml);
  }

  console.log(`[ServerTelegram] ✅ Sale ${finalSale.id} saved & confirmed (${finalSale.nombreProducto} - $${finalSale.totalVentaUSD})`);
  return finalSale;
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

  try {
    const { recipes, suppliers } = await loadExpensesRecipesSuppliersFromFirestore();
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
      if (statusMessageId) {
        await editServerTelegramMessage(token, chatId, statusMessageId, noItemsMsg, { inline_keyboard: [] });
      } else {
        await sendServerTelegramMessage(token, chatId, noItemsMsg);
      }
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
      await saveExpenseDraftToFirestore(draft);
      await editServerTelegramMessage(token, chatId, statusMessageId, previewHtml, keyboard);
    } else {
      const sent = await sendServerTelegramMessage(token, chatId, previewHtml, keyboard);
      draft.messageId = sent.messageId;
      await saveExpenseDraftToFirestore(draft);
    }

    state.lastProcessedAt = Date.now();
    state.lastError = null;
  } catch (err: any) {
    console.error('[ServerTelegram] Expense extraction error:', err?.message || err);
    const friendlyReason = formatFriendlyGeminiError(err);
    const errMsg = `⏳ No se pudo analizar la factura o gasto por ${friendlyReason}. Intenta de nuevo en unos segundos.`;
    if (statusMessageId) {
      await editServerTelegramMessage(token, chatId, statusMessageId, errMsg, { inline_keyboard: [] });
    } else {
      await sendServerTelegramMessage(token, chatId, errMsg);
    }
  }
}

async function processQueryAndReplyOnTelegram(params: {
  token: string;
  chatId: number | string;
  question: string;
  statusMessageId?: number;
  isComparisonCommand?: boolean;
}): Promise<void> {
  const { token, chatId, question, statusMessageId, isComparisonCommand = false } = params;
  let activeMessageId = statusMessageId;

  try {
    if (!activeMessageId) {
      sendServerTelegramChatAction(token, chatId, 'typing').catch(() => {});
    }

    const [{ expenses, recipes }, sales, rates] = await Promise.all([
      loadExpensesRecipesSuppliersFromFirestore({ includeSuppliers: false }),
      loadSalesFromFirestore(),
      fetchBcvRatesTodayServer(),
    ]);

    const queryPayload = {
      chatId: String(chatId),
      question,
      recipes,
      expenses,
      catalog: cachedCatalog,
      sales,
      usdRate: rates.usd,
      eurRate: rates.eur,
    };

    // Fast-path direct DB answer without waking Gemini or creating a temporary placeholder
    const directDbAnswer = tryAnswerTelegramQueryDirectlyFromDb(queryPayload);
    if (directDbAnswer) {
      if (activeMessageId) {
        const edited = await editServerTelegramMessage(token, chatId, activeMessageId, directDbAnswer, {
          inline_keyboard: [],
        });
        if (!edited) {
          await sendServerTelegramMessage(token, chatId, directDbAnswer);
        }
      } else {
        await sendServerTelegramMessage(token, chatId, directDbAnswer);
      }
      state.lastProcessedAt = Date.now();
      state.lastError = null;
      return;
    }

    // Complex query or comparison -> show progress placeholder only if needed before invoking AI
    if (!activeMessageId) {
      const placeholder = await sendServerTelegramMessage(
        token,
        chatId,
        isComparisonCommand
          ? '⚖️ <i>Comparando precios contra tu historial de gastos, proveedores y recetas...</i>'
          : '💬 <i>Consultando tus costos, recetas y tasa BCV...</i>'
      );
      activeMessageId = placeholder.messageId;
    }

    const answerHtml = await answerTelegramQueryWithGemini(queryPayload);

    if (activeMessageId) {
      const edited = await editServerTelegramMessage(token, chatId, activeMessageId, answerHtml, {
        inline_keyboard: [],
      });
      if (!edited) {
        await sendServerTelegramMessage(token, chatId, answerHtml);
      }
    } else {
      await sendServerTelegramMessage(token, chatId, answerHtml);
    }

    state.lastProcessedAt = Date.now();
    state.lastError = null;
  } catch (err: any) {
    const rawMsg = String(err?.message || err || '');
    console.error('[ServerTelegram] Query advisor error:', rawMsg);
    const friendlyReason = formatFriendlyGeminiError(err);
    const errMsg = `⏳ No pude responder esa consulta en este momento por ${friendlyReason}. Intenta de nuevo en unos segundos.`;
    if (activeMessageId) {
      await editServerTelegramMessage(token, chatId, activeMessageId, errMsg, { inline_keyboard: [] });
    } else {
      await sendServerTelegramMessage(token, chatId, errMsg);
    }
  }
}

async function handleTelegramCallbackQuery(update: any): Promise<void> {
  const cb = update.callback_query;
  const token = state.botToken.trim();
  if (!cb || !token) return;

  const callbackId: string = cb.id;
  const data: string = String(cb.data || '');
  const chatId = cb.message?.chat?.id;
  const messageId: number | undefined = cb.message?.message_id;
  const senderName = [cb.from?.first_name, cb.from?.last_name].filter(Boolean).join(' ').trim() || cb.from?.username || 'Usuario';

  if (state.authorizedChatId && chatId && String(chatId) !== String(state.authorizedChatId)) {
    await answerTelegramCallbackQuery(token, callbackId, 'Chat no autorizado para modificar Canelia.', true);
    return;
  }

  const parts = data.split(':');
  const action = parts[0];
  const draftId = parts[1];

  if (!draftId) {
    await answerTelegramCallbackQuery(token, callbackId, 'Acción no reconocida.');
    return;
  }

  const draft = await getExpenseDraftFromFirestore(draftId);
  if (!draft) {
    await answerTelegramCallbackQuery(token, callbackId, 'Este borrador ya expiró o no existe.', true);
    return;
  }

  // Handle ambiguous intent resolution buttons
  if (action === 'ir') {
    const choice = parts[2];
    if (draft.estado !== 'pendiente') {
      await answerTelegramCallbackQuery(token, callbackId, 'Este mensaje ya fue clasificado.');
      return;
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
      return;
    }

    if (choice === 'sale') {
      await answerTelegramCallbackQuery(token, callbackId, 'Registrando como pedido...');
      await registerSaleFromTelegramText({
        orderText: draft.rawText || '',
        updateId: update.update_id,
        chatId: chatId || draft.chatId,
        fromUser: draft.fromUser || senderName,
        token,
        replaceMessageId: messageId,
      });
      return;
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
        statusMessageId: messageId,
      });
      return;
    }
  }

  if (draft.estado !== 'pendiente') {
    await answerTelegramCallbackQuery(
      token,
      callbackId,
      draft.estado === 'confirmado' ? 'Esta factura ya fue confirmada y guardada.' : 'Este borrador fue cancelado.'
    );
    return;
  }

  if (action === 'et') {
    const idx = parseInt(parts[2] || '-1', 10);
    if (isNaN(idx) || idx < 0 || idx >= draft.items.length) {
      await answerTelegramCallbackQuery(token, callbackId, 'Artículo inválido.');
      return;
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
    return;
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
    return;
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
    return;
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
    return;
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
      return;
    }

    // Atomically lock draft in Firestore before writing expenses to prevent duplicate double-tap saves
    const claimedDraft = await claimExpenseDraftForConfirmation(draft.id);
    if (!claimedDraft) {
      await answerTelegramCallbackQuery(token, callbackId, 'Esta factura ya fue confirmada y guardada.');
      return;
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
      await handleTelegramCallbackQuery(update);
      return null;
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

    // Authorized Chat ID restriction
    if (state.authorizedChatId && String(chatId) !== String(state.authorizedChatId)) {
      await sendServerTelegramMessage(
        token,
        chatId,
        `🔒 Hola ${escapeTelegramHtml(fromUser)}. Este bot es privado para la administración de Canelia. Tu Chat ID es <code>${chatId}</code>.`
      );
      return null;
    }

    // Commands /start or /ayuda
    if (msg.text && (msg.text.startsWith('/start') || msg.text.startsWith('/ayuda'))) {
      await sendServerTelegramMessage(
        token,
        chatId,
        `👋 ¡Hola <b>${escapeTelegramHtml(fromUser)}</b>!\n\nSoy el asistente inteligente de <b>Canelia</b> 🎂.\n\nPuedes usarme para 4 cosas desde tu teléfono:\n\n💬 <b>1. Preguntar Costos, Precios y Márgenes:</b>\n• <i>"¿En cuánto puedo vender un pedazo de torta de piña si la pico en 8 o en 16?"</i>\n• <i>"Costo de la torta de piña"</i> o <i>"¿A cómo está el dólar BCV hoy?"</i>\n• <i>También puedes usar <code>/consulta ...</code> o <code>/precio ...</code></i>\n\n⚖️ <b>2. Comparar Precios vs. Tus Gastos y Recetas:</b>\n• <code>/comparar</code> <i>30 huevos $4,23 y nueces 100g $2,67 en Proveedor A</i>\n• O escribe natural: <i>"Compara ciruelas 200g $1,60 contra Proveedor B"</i>\n\n🧾 <b>3. Gastos y Facturas (Con vista previa y confirmación):</b>\n• <b>Foto de factura o ticket:</b> Envíame la foto y escribe el proveedor en el comentario/caption (ej. <i>"Distribuidora Ejemplo"</i>).\n• <b>Nota de voz o texto:</b> <i>"Gasté 5.915 Bs en 30 huevos en Proveedor A por pago móvil"</i>\n\n🎂 <b>4. Pedidos de Tortas y Postres:</b>\n• <i>"Entró un pedido de torta vainilla grande de Cliente 1 por 21.625 bolívares"</i>\n• <i>"Una torta de piña para Cliente 2 10.380 Bs"</i>\n\nTu Chat ID es: <code>${chatId}</code>`
      );
      return null;
    }

    // 2. Photo or image document -> Always route to Invoice/Receipt Expense Preview!
    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    const hasImageDoc = Boolean(msg.document?.file_id && String(msg.document?.mime_type || '').startsWith('image/'));

    if (hasPhoto || hasImageDoc) {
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
        console.error('[ServerTelegram] Image download failed:', imgErr?.message || imgErr);
        const errHtml = '⏳ No se pudo descargar la imagen desde Telegram en este momento. Intenta enviarla de nuevo.';
        if (statusSent.messageId) {
          await editServerTelegramMessage(token, chatId, statusSent.messageId, errHtml, { inline_keyboard: [] });
        } else {
          await sendServerTelegramMessage(token, chatId, errHtml);
        }
      }

      return null;
    }

    // 3. Voice/Audio or Text -> Transcribe if audio, then classify intent (Expense vs Sale vs Ambiguous)
    let incomingText = '';
    let rawInputType: TelegramExpenseDraft['rawInputType'] = 'text';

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

      await sendServerTelegramMessage(
        token,
        chatId,
        `🎙️ <i>Escuchando y transcribiendo tu nota de voz (${voiceObj.duration || 1}s)...</i>`
      );

      let voiceTranscribedError: any = null;
      try {
        incomingText = await transcribeTelegramVoiceFile(token, fileId);
        if (incomingText && incomingText.trim().length > 3) {
          await sendServerTelegramMessage(
            token,
            chatId,
            `✍️ <i>Audio transcrito:</i> «<b>${escapeTelegramHtml(incomingText)}</b>»`
          );
        }
      } catch (err: any) {
        voiceTranscribedError = err;
        console.error('[ServerTelegram] Voice transcription error:', err?.message || err);
      }

      if (!incomingText || incomingText.trim().length <= 3) {
        const voiceErrMsg = voiceTranscribedError
          ? `⏳ No pude transcribir tu nota de voz en este momento por ${formatFriendlyGeminiError(voiceTranscribedError)}. Intenta de nuevo en unos segundos o envíalo en texto.`
          : `⚠️ No se pudo escuchar con claridad la nota de voz. Por favor envía el pedido, consulta o gasto en texto o graba más cerca del micrófono.`;
        await sendServerTelegramMessage(token, chatId, voiceErrMsg);
        return null;
      }
    }

    if (incomingText.trim().length <= 3) {
      return null;
    }

    const intent = classifyTelegramMessageIntent(incomingText);
    const isComparisonCommand = /^\/(?:comparar|compara|comparativa)\b/i.test(incomingText.trim())
      || /\b(?:comparar|compara|comparame|comparacion|comparativa)\b/i.test(incomingText);

    const cleanedText = incomingText
      .replace(/^\/(?:gasto|gastos|compra|compras|factura|pedido|pedidos|venta|ventas|consulta|pregunta|precio|precios|costo|costos|margen|margenes|tasa|bcv|comparar|compara|comparativa)\s*/i, '')
      .trim();

    if (intent === 'query') {
      isReadOnlyQuery = true;
      await processQueryAndReplyOnTelegram({
        token,
        chatId,
        question: cleanedText
          ? (isComparisonCommand && !/\bcompar/i.test(cleanedText)
              ? `Compara ${cleanedText}`
              : cleanedText)
          : incomingText,
        isComparisonCommand,
      });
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
  if (!state.isConnected || !state.botToken || isCheckingUpdates) return [];
  isCheckingUpdates = true;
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

async function syncWebhookOrStartPolling(): Promise<void> {
  const token = state.botToken.trim();
  if (!state.isConnected || !token) {
    stopServerPollingLoop();
    state.mode = 'idle';
    return;
  }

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
  costConfig?: CostDistributionConfig;
  defaultTasa?: number;
  sheetsConfig?: { webhookUrl?: string; autoSync?: boolean };
}): Promise<ServerTelegramState> {
  if (payload.catalog && payload.catalog.length > 0) {
    cachedCatalog = payload.catalog;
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
