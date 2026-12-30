import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  appendAssistantMessage,
  createAssistantThread,
  deleteAssistantThread,
  getAssistantFirestore,
  getAssistantThread,
  getAssistantThreadMessages,
  getEditableDraftCard,
  invalidateBusinessSnapshotCache,
  listAssistantThreads,
  listEditableDraftCards,
  loadAssistantUsersConfig,
  loadBusinessSnapshotForRole,
  saveAssistantUsersConfig,
  saveEditableDraftCard,
  saveThreadActiveContext,
  stripUndefinedForFirestore,
  updateAssistantThread,
} from '../utils/serverAssistantStore.js';
import {
  resolveAssistantRequestAuth,
  type ResolvedAssistantAuth,
} from '../utils/serverAssistantAuth.js';
import { runAssistantTurn } from '../utils/serverAssistantOrchestrator.js';
import { fetchBcvUsdRateForDateServer, applyConfirmedExpensesToRecipes } from '../utils/serverTelegramExpenses.js';
import {
  getServerTelegramBotCredentials,
  setTelegramMiniAppMenuButton,
  sendTelegramMiniAppReadyNotice,
  ensureServerTelegramLoaded,
} from '../utils/serverTelegram.js';
import { getCaracasTodayDate } from '../utils/calculations.js';
import { calcularPrecioUnitarioObservado, normalizarProducto } from '../utils/purchaseAnalytics.js';
import { normalizeText } from '../utils/recipeCostEngine.js';
import type {
  AssistantStreamEvent,
  CatalogScalerProduct,
  EditableDraftCard,
  MissingPriceChecklistItem,
} from '../types/assistant.js';
import type { ExpenseItem, Recipe, SupplierObservedPrice } from '../types.js';

// Audio transcription (gemini-3.5-transcribe) requires v1beta on @google/genai 3.x.
let cachedAudioAi: GoogleGenAI | null = null;
function getAudioAiClient(): GoogleGenAI {
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAi;
}

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
]);

type CachedRates = {
  usd: number;
  eur: number;
  source: string;
  eurSource: string;
};

const RATES_CACHE_TTL_MS = 5 * 60_000;
let cachedRatesEntry: { data: CachedRates; expiresAt: number } | null = null;
let cachedRatesInFlight: Promise<CachedRates> | null = null;

function invalidateRatesCache(): void {
  cachedRatesEntry = null;
}

async function fetchLiveBcvRates(options?: { force?: boolean }): Promise<CachedRates> {
  const now = Date.now();
  if (!options?.force && cachedRatesEntry && cachedRatesEntry.expiresAt > now) {
    return cachedRatesEntry.data;
  }
  if (!options?.force && cachedRatesInFlight) {
    return cachedRatesInFlight;
  }

  const promise = (async (): Promise<CachedRates> => {
    let cfgUsd = 0;
    let cfgEur = 0;
    try {
      const db = getAssistantFirestore();
      if (db) {
        const cfgSnap = await getDoc(doc(db, 'settings', 'costConfig'));
        if (cfgSnap.exists()) {
          const cfg = cfgSnap.data() || {};
          cfgUsd = Number(cfg.tasaBCV || 0);
          cfgEur = Number(cfg.tasaEuro || 0);
        }
      }
    } catch {
      // Ignore config read errors, rely on live API / fallback
    }

    let result: CachedRates | null = null;
    try {
      const res = await fetch('https://rates.dolarvzla.com/bcv/current.json', {
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data: any = await res.json();
        const usd = Number(data?.current?.usd || data?.usd || 0);
        const eur = Number(data?.current?.eur || data?.eur || 0);
        if (usd > 0) {
          const resolvedEur = eur > 0 ? Number(eur.toFixed(2)) : cfgEur > 0 ? Number(cfgEur.toFixed(2)) : 0;
          result = {
            usd: Number(usd.toFixed(2)),
            eur: resolvedEur,
            source: 'BCV Oficial',
            eurSource: eur > 0 ? 'BCV Oficial' : cfgEur > 0 ? 'Configuración (costConfig)' : 'No cargada',
          };
        }
      }
    } catch {
      // Fallback below
    }

    if (!result) {
      const info = await fetchBcvUsdRateForDateServer(getCaracasTodayDate(), cfgUsd > 0 ? cfgUsd : 949.22);
      const resolvedUsd = Number((info.rate || cfgUsd || 949.22).toFixed(2));
      result = {
        usd: resolvedUsd,
        eur: cfgEur > 0 ? Number(cfgEur.toFixed(2)) : 0,
        source: info.source || (cfgUsd > 0 ? 'Configuración (costConfig)' : 'BCV referencia'),
        eurSource: cfgEur > 0 ? 'Configuración (costConfig)' : 'No cargada',
      };
    }

    cachedRatesEntry = { data: result, expiresAt: Date.now() + RATES_CACHE_TTL_MS };
    return result;
  })();

  cachedRatesInFlight = promise;
  try {
    return await promise;
  } finally {
    if (cachedRatesInFlight === promise) {
      cachedRatesInFlight = null;
    }
  }
}

async function authenticateAssistant(req: Request): Promise<ResolvedAssistantAuth> {
  await ensureServerTelegramLoaded().catch(() => {});
  const creds = getServerTelegramBotCredentials();
  const usersConfig = await loadAssistantUsersConfig();
  return resolveAssistantRequestAuth({
    req,
    botToken: creds.botToken,
    usersConfig,
    legacyAuthorizedChatId: creds.authorizedChatId,
  });
}

function resolveMiniAppUrl(usersMiniAppUrl?: string, req?: Request): string {
  if (usersMiniAppUrl && /^https:\/\//i.test(usersMiniAppUrl)) {
    return usersMiniAppUrl;
  }
  const creds = getServerTelegramBotCredentials();
  if (creds.webhookUrl && /^https:\/\//i.test(creds.webhookUrl)) {
    return creds.webhookUrl.replace(/\/api\/telegram\/webhook\/?$/, '/miniapp');
  }
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercelHost) {
    return `https://${vercelHost}/miniapp`;
  }
  const envAppUrl = process.env.APP_URL;
  if (envAppUrl && /^https:\/\//i.test(envAppUrl)) {
    return `${envAppUrl.replace(/\/+$/, '')}/miniapp`;
  }
  const reqHost = req?.header('x-forwarded-host') || req?.header('host') || '';
  if (reqHost && !reqHost.startsWith('localhost')) {
    return `https://${reqHost}/miniapp`;
  }
  return '';
}

export function mountAssistantRoutes(app: Express): void {
  // 1) Session & user role check
  app.get('/api/assistant/session', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({
        ok: false,
        error: auth.error || 'No autorizado',
        telegramUserId: auth.telegramUserId,
      });
    }
    const rates = await fetchLiveBcvRates();
    return res.json({
      ok: true,
      user: {
        telegramUserId: auth.telegramUserId,
        displayName: auth.displayName || 'Usuario',
        role: auth.role,
        isTelegramVerified: auth.isTelegramVerified,
        isPreviewMode: Boolean(auth.isPreviewMode),
        usdRate: rates.usd,
        eurRate: rates.eur,
        bcvSource: rates.source,
        eurSource: rates.eurSource,
      },
    });
  });

  // 1b) Persist custom BCV / Euro reference rates in settings/costConfig
  app.post('/api/assistant/rates', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const rawEur = Number(String(req.body?.tasaEuro ?? '').replace(',', '.'));
    const rawUsd = Number(String(req.body?.tasaBCV ?? '').replace(',', '.'));
    const patch: Record<string, number> = {};
    if (Number.isFinite(rawEur) && rawEur > 0) patch.tasaEuro = Number(rawEur.toFixed(2));
    if (Number.isFinite(rawUsd) && rawUsd > 0) patch.tasaBCV = Number(rawUsd.toFixed(2));
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ ok: false, error: 'Ingresa una tasa válida mayor a 0.' });
    }
    const db = getAssistantFirestore();
    if (!db) {
      return res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
    }
    await setDoc(doc(db, 'settings', 'costConfig'), stripUndefinedForFirestore(patch), {
      merge: true,
    });
    invalidateRatesCache();
    invalidateBusinessSnapshotCache();
    return res.json({ ok: true, ...patch });
  });

  // 2) List threads
  app.get('/api/assistant/threads', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const threads = await listAssistantThreads(auth.telegramUserId, auth.role, 30);
    return res.json({ ok: true, threads });
  });

  // 3) Create thread
  app.post('/api/assistant/threads', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : undefined;
    const thread = await createAssistantThread({
      ownerTelegramId: auth.telegramUserId,
      ownerRole: auth.role,
      ownerName: auth.displayName || 'Usuario',
      title,
    });
    return res.json({ ok: true, thread });
  });

  // 4) Get thread + messages (enforces ownership for non-admin)
  app.get('/api/assistant/threads/:id', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const thread = await getAssistantThread(req.params.id);
    if (!thread) {
      return res.status(404).json({ ok: false, error: 'Conversación no encontrada' });
    }
    if (auth.role !== 'admin' && thread.ownerTelegramId !== auth.telegramUserId) {
      return res.status(403).json({ ok: false, error: 'No tienes permiso para ver esta conversación.' });
    }
    const messages = await getAssistantThreadMessages(thread.id, 60);
    return res.json({ ok: true, thread, messages });
  });

  // 5) Delete thread
  app.delete('/api/assistant/threads/:id', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const thread = await getAssistantThread(req.params.id);
    if (!thread) {
      return res.status(404).json({ ok: false, error: 'Conversación no encontrada' });
    }
    if (auth.role !== 'admin' && thread.ownerTelegramId !== auth.telegramUserId) {
      return res.status(403).json({ ok: false, error: 'Sin permiso para eliminar esta conversación.' });
    }
    await deleteAssistantThread(thread.id);
    return res.json({ ok: true });
  });

  // 6) Streaming SSE Chat Endpoint
  app.post('/api/assistant/chat', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }

    const messageText = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const requestedThreadId = typeof req.body?.threadId === 'string' ? req.body.threadId.trim() : '';
    if (!messageText) {
      return res.status(400).json({ ok: false, error: 'Escribe un mensaje para comenzar.' });
    }
    if (messageText.length > 8000) {
      return res.status(400).json({ ok: false, error: 'El mensaje es demasiado largo (máx. 8.000 caracteres).' });
    }

    // Track whether client disconnected mid-flight using res.on('close') (NOT req.on('close'),
    // which fires immediately after express.json() reads the POST body on Node 18+/Vercel).
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const keepAliveTimer = setInterval(() => {
      if (clientClosed || res.writableEnded) {
        clearInterval(keepAliveTimer);
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        clientClosed = true;
        clearInterval(keepAliveTimer);
      }
    }, 10000);

    const emit = (ev: AssistantStreamEvent) => {
      if (clientClosed || res.writableEnded) return;
      try {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      } catch {
        clientClosed = true;
      }
    };

    try {
      let thread = requestedThreadId ? await getAssistantThread(requestedThreadId) : null;
      if (thread && auth.role !== 'admin' && thread.ownerTelegramId !== auth.telegramUserId) {
        emit({ type: 'error', error: 'Sin permiso para continuar este hilo.' });
        return res.end();
      }
      if (!thread) {
        const autoTitle = messageText.split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 56) || 'Nueva consulta';
        thread = await createAssistantThread({
          ownerTelegramId: auth.telegramUserId,
          ownerRole: auth.role,
          ownerName: auth.displayName || 'Usuario',
          title: autoTitle,
        });
      }

      const history = await getAssistantThreadMessages(thread.id, 14);
      const userSaved = await appendAssistantMessage(thread.id, {
        role: 'user',
        text: messageText,
      });

      // Update title cleanly if it was default
      const nextTitle =
        thread.messageCount === 0 && (!thread.title || thread.title === 'Nueva conversación')
          ? messageText.split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 56) || thread.title
          : thread.title;

      await updateAssistantThread(thread.id, {
        title: nextTitle,
        lastMessagePreview: messageText.slice(0, 120),
        messageCount: (thread.messageCount || 0) + 1,
        updatedAt: Date.now(),
      });

      emit({ type: 'status', text: 'Leyendo tus datos en vivo de Firebase...' });

      const [snapshot, rates] = await Promise.all([
        loadBusinessSnapshotForRole(auth.role),
        fetchLiveBcvRates(),
      ]);

      const result = await runAssistantTurn({
        userMessage: messageText,
        history,
        role: auth.role,
        displayName: auth.displayName || 'Usuario',
        telegramUserId: auth.telegramUserId,
        snapshot,
        usdRate: rates.usd,
        eurRate: rates.eur,
        activeContext: thread.activeContext || {},
        emit,
      });

      const assistantSaved = await appendAssistantMessage(thread.id, {
        role: 'assistant',
        text: result.text,
        cards: result.cards,
        draftIds: result.drafts.map((d) => d.id),
        toolsUsed: result.toolsUsed,
      });

      await saveThreadActiveContext(thread.id, result.nextActiveContext);
      const disambigCard = result.cards.find((c) => c.kind === 'disambiguation');
      const previewSource =
        result.text || (disambigCard && disambigCard.kind === 'disambiguation' ? disambigCard.pregunta : '');
      const updatedThread = {
        ...thread,
        title: nextTitle,
        lastMessagePreview: previewSource.slice(0, 120),
        messageCount: (thread.messageCount || 0) + 2,
        updatedAt: Date.now(),
        activeContext: result.nextActiveContext,
      };
      await updateAssistantThread(thread.id, {
        lastMessagePreview: updatedThread.lastMessagePreview,
        messageCount: updatedThread.messageCount,
        updatedAt: updatedThread.updatedAt,
      });

      emit({
        type: 'done',
        message: assistantSaved,
        thread: updatedThread,
      });

      // Keep user's background expectation fulfilled: if they closed Mini App while a response finished, ping them on Telegram!
      const usersCfg = await loadAssistantUsersConfig();
      if (
        clientClosed &&
        usersCfg.notifyOnBackgroundFinish !== false &&
        /^\d+$/.test(auth.telegramUserId)
      ) {
        const miniUrl = resolveMiniAppUrl(usersCfg.miniAppUrl, req);
        await sendTelegramMiniAppReadyNotice({
          chatId: auth.telegramUserId,
          title: updatedThread.title || 'Consulta lista',
          miniAppUrl: miniUrl ? `${miniUrl}?thread=${encodeURIComponent(thread.id)}` : '',
        }).catch(() => {});
      }

      void userSaved;
      res.end();
    } catch (err: any) {
      console.error('[AssistantRoutes] Error in /api/assistant/chat:', err);
      emit({
        type: 'error',
        error: err?.message || 'Error procesando tu consulta en este momento.',
      });
      if (!res.writableEnded) res.end();
    } finally {
      clearInterval(keepAliveTimer);
    }
  });

  // 6b) Voice note transcription endpoint (gemini-3.5-transcribe on v1beta)
  app.post('/api/assistant/transcribe', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error || 'No autorizado' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        ok: false,
        error: 'El servicio de transcripción no está disponible en el servidor.',
      });
    }

    const rawBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'audio/webm';
    const strippedBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() || '' : rawBase64;

    if (!strippedBase64 || strippedBase64.length < 100) {
      return res.status(400).json({ ok: false, error: 'El audio está vacío o es demasiado corto.' });
    }
    // ~12MB base64 ≈ ~9MB audio file
    if (strippedBase64.length > 12_000_000) {
      return res.status(413).json({ ok: false, error: 'La nota de voz es demasiado larga. Intenta grabaciones más cortas.' });
    }

    let cleanMime = rawMime.split(';')[0].trim();
    if (cleanMime === 'audio/x-m4a' || cleanMime === 'audio/m4a' || cleanMime === 'video/mp4') {
      cleanMime = 'audio/mp4';
    } else if (cleanMime === 'video/webm') {
      cleanMime = 'audio/webm';
    } else if (cleanMime === 'audio/x-wav') {
      cleanMime = 'audio/wav';
    }
    if (!ALLOWED_AUDIO_MIME_TYPES.has(cleanMime)) {
      cleanMime = 'audio/webm';
    }

    try {
      const audioAi = getAudioAiClient();
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: strippedBase64,
            mime_type: cleanMime,
          },
          {
            type: 'text',
            text: 'Transcribe fielmente este audio en español. Devuelve únicamente el texto transcrito, sin comillas ni comentarios adicionales. Respeta ingredientes, proveedores, medidas (g, kg, ml, 1/4, 1/2, 3/4) y precios.',
          },
        ],
        store: false,
      });

      const transcript = (interaction.output_text || '').trim();
      if (!transcript) {
        return res.status(422).json({
          ok: false,
          error: 'No se detectó voz clara en la grabación. Intenta hablar más cerca del micrófono.',
        });
      }

      return res.json({ ok: true, text: transcript });
    } catch (err: any) {
      console.error('[AssistantRoutes] Error in /api/assistant/transcribe:', err?.message || err);
      return res.status(502).json({
        ok: false,
        error: 'No se pudo transcribir el audio en este momento. Intenta de nuevo.',
      });
    }
  });

  // 7) List shared editable drafts (from both Telegram photos & Mini App)
  app.get('/api/assistant/drafts', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const drafts = await listEditableDraftCards(30);
    return res.json({ ok: true, drafts });
  });

  // 8) Confirm editable draft (writes transactionally to expenses / supplierPriceWatch / recipes)
  app.post('/api/assistant/drafts/:id/confirm', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role || !auth.telegramUserId) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }

    const draftId = req.params.id;
    const existing = await getEditableDraftCard(draftId);
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Borrador no encontrado' });
    }
    if (existing.status === 'confirmed') {
      return res.status(409).json({ ok: false, error: 'Este borrador ya fue confirmado anteriormente.' });
    }

    const db = getAssistantFirestore();
    if (!db) {
      return res.status(500).json({ ok: false, error: 'Base de datos Firebase no disponible.' });
    }

    const edited = (req.body?.draft || {}) as Partial<EditableDraftCard>;
    const rates = await fetchLiveBcvRates();
    const tasaDolar = Number(edited.tasaDolar || existing.tasaDolar || rates.usd) || rates.usd;
    const fecha = typeof edited.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(edited.fecha)
      ? edited.fecha
      : existing.fecha || getCaracasTodayDate();
    const proveedor = typeof edited.proveedor === 'string' ? edited.proveedor.trim() : existing.proveedor || '';

    try {
      if (existing.tipo === 'expense') {
        const items = Array.isArray(edited.expenseItems)
          ? edited.expenseItems
          : existing.expenseItems || [];
        const selected = items.filter((it) => it && it.selected !== false && String(it.nombre || '').trim());
        if (selected.length === 0) {
          return res.status(400).json({ ok: false, error: 'Selecciona al menos un producto para guardar.' });
        }

        const createdExpenses: ExpenseItem[] = [];
        for (let i = 0; i < selected.length; i++) {
          const it = selected[i];
          const costoUSD = Number(Number(it.costoUSD || 0).toFixed(2));
          const costoBs = Number((Number(it.costoBs || 0) > 0 ? Number(it.costoBs) : costoUSD * tasaDolar).toFixed(2));
          const exp: ExpenseItem = {
            id: `exp-ma-${Date.now().toString(36)}-${i}`,
            fecha,
            tipo: 'reabastecimiento',
            nombre: String(it.nombre).trim(),
            cantidad: Math.max(0.01, Number(it.cantidad || 1)),
            unidad: String(it.unidad || 'unidad').trim(),
            ...(it.pesoOContenido ? { pesoOContenido: String(it.pesoOContenido).trim() } : {}),
            costoBs,
            tasaDolar,
            costoUSD,
            proveedor: proveedor || '',
            ...(edited.notas || existing.notas ? { notas: String(edited.notas || existing.notas).trim() } : {}),
            source: 'telegram-server',
            createdAt: Date.now(),
          };
          await setDoc(doc(db, 'expenses', exp.id), stripUndefinedForFirestore(exp), { merge: true });
          createdExpenses.push(exp);
        }

        // Recalculate affected recipes automatically
        const snap = await loadBusinessSnapshotForRole('mama', { force: true });
        const updated = applyConfirmedExpensesToRecipes({
          recipes: snap.recipes,
          newExpenses: createdExpenses,
          draftItems: [],
          euroRate: rates.eur,
        });
        for (const rec of updated.modifiedRecipeDocs || updated.updatedRecipes) {
          await setDoc(doc(db, 'recipes', rec.id), stripUndefinedForFirestore(rec), { merge: true });
        }
        invalidateBusinessSnapshotCache();

        const totalUSD = Number(createdExpenses.reduce((a, e) => a + e.costoUSD, 0).toFixed(2));
        const confirmedSummary = `Compra guardada: ${createdExpenses.length} insumo(s) por $${totalUSD.toFixed(2)}${proveedor ? ` en ${proveedor}` : ''}.`;
        const updatedDraft: EditableDraftCard = {
          ...existing,
          status: 'confirmed',
          fecha,
          proveedor,
          tasaDolar,
          expenseItems: items,
          confirmedSummary,
          updatedAt: Date.now(),
        };
        await saveEditableDraftCard(updatedDraft);
        return res.json({ ok: true, draft: updatedDraft, summary: confirmedSummary });
      }

      if (existing.tipo === 'observed_price') {
        const obsIn = edited.observedPrice || existing.observedPrice;
        if (!obsIn || !obsIn.nombre?.trim() || !obsIn.proveedor?.trim()) {
          return res.status(400).json({ ok: false, error: 'Nombre de producto y proveedor son obligatorios.' });
        }
        const precioUSD = Number(Number(obsIn.precioUSD || 0).toFixed(2));
        const precioBs = Number((Number(obsIn.precioBs || 0) > 0 ? Number(obsIn.precioBs) : precioUSD * tasaDolar).toFixed(2));
        if (precioUSD <= 0 && precioBs <= 0) {
          return res.status(400).json({ ok: false, error: 'El precio debe ser mayor que 0.' });
        }

        const unitInfo = calcularPrecioUnitarioObservado({
          nombre: obsIn.nombre.trim(),
          precioBs,
          precioUSD,
          tasaDolar,
          cantidad: Math.max(0.01, Number(obsIn.cantidad || 1)),
          unidad: String(obsIn.unidad || 'unidad'),
          pesoOContenido: obsIn.pesoOContenido,
        });

        const entry: SupplierObservedPrice = {
          id: `obs-ma-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          fecha,
          nombre: obsIn.nombre.trim(),
          productoNormalizado: normalizarProducto(obsIn.nombre.trim()),
          proveedor: obsIn.proveedor.trim(),
          cantidad: Math.max(0.01, Number(obsIn.cantidad || 1)),
          unidad: String(obsIn.unidad || 'unidad').trim(),
          ...(obsIn.pesoOContenido ? { pesoOContenido: obsIn.pesoOContenido.trim() } : {}),
          precioBs,
          precioUSD,
          tasaDolar,
          ...(unitInfo
            ? {
                unitPriceBs: unitInfo.precioBs,
                unitPriceUSD: unitInfo.precioUSD,
                unitLabel: unitInfo.unidad,
              }
            : {}),
          esCompraReal: false,
          fuente: 'telegram',
          ...(obsIn.notas ? { notas: obsIn.notas.trim() } : {}),
          createdAt: Date.now(),
        };

        const watchRef = doc(db, 'settings', 'supplierPriceWatch');
        const watchSnap = await getDoc(watchRef);
        const currentItems: SupplierObservedPrice[] = watchSnap.exists() && Array.isArray(watchSnap.data()?.items)
          ? watchSnap.data()!.items
          : [];
        await setDoc(
          watchRef,
          stripUndefinedForFirestore({ items: [entry, ...currentItems], updatedAt: Date.now() }),
          { merge: true }
        );
        invalidateBusinessSnapshotCache();

        const confirmedSummary = `Precio anotado (sin compra): ${entry.nombre} a $${precioUSD.toFixed(2)} en ${entry.proveedor}.`;
        const updatedDraft: EditableDraftCard = {
          ...existing,
          status: 'confirmed',
          fecha,
          proveedor: entry.proveedor,
          tasaDolar,
          observedPrice: obsIn,
          confirmedSummary,
          updatedAt: Date.now(),
        };
        await saveEditableDraftCard(updatedDraft);
        return res.json({ ok: true, draft: updatedDraft, summary: confirmedSummary });
      }

      if (existing.tipo === 'recipe') {
        const recIn = edited.recipe || existing.recipe;
        if (!recIn || !recIn.nombre?.trim() || !Array.isArray(recIn.ingredientes) || recIn.ingredientes.length === 0) {
          return res.status(400).json({ ok: false, error: 'La receta necesita un nombre y al menos un ingrediente.' });
        }

        const recipeId = `recipe-ma-${Date.now().toString(36)}`;
        const rendimientoPorciones = Math.max(1, Number(recIn.rendimientoPorciones || 12));
        const manoObraUSD = Math.max(0, Number(recIn.manoObraUSD || 0));
        const serviciosPorcentaje = Math.max(0, Number(recIn.serviciosPorcentaje || 0));
        const precioVentaUSD = Math.max(0, Number(recIn.precioVentaUSD || 0));
        const subtotalMPUSD = Number(
          recIn.ingredientes
            .reduce((acc, ing) => acc + Math.max(0, Number(ing.costoTotalUSD || 0)), 0)
            .toFixed(2)
        );
        const costoServiciosUSD = Number(((subtotalMPUSD * serviciosPorcentaje) / 100).toFixed(2));
        const costoTotalProduccionUSD = Number((subtotalMPUSD + manoObraUSD + costoServiciosUSD).toFixed(2));
        const costoTotalProduccionBs = Math.round(costoTotalProduccionUSD * tasaDolar);
        const costoPorPorcionUSD = Number((costoTotalProduccionUSD / rendimientoPorciones).toFixed(2));
        const costoPorPorcionBs = Math.round(costoTotalProduccionBs / rendimientoPorciones);
        const now = Date.now();

        const newRecipe: Recipe = {
          id: recipeId,
          nombre: recIn.nombre.trim(),
          rendimientoPorciones,
          subtotalMateriaPrimaUSD: subtotalMPUSD,
          costoServiciosUSD,
          manoObraUSD,
          serviciosPorcentaje,
          costoTotalProduccionUSD,
          costoTotalProduccionBs,
          costoPorPorcionUSD,
          costoPorPorcionBs,
          precioVentaUSD,
          ingredientes: recIn.ingredientes.map((ing, idx) => ({
            id: ing.id || `ing-ma-${idx}-${now.toString(36)}`,
            seccion: ing.seccion || undefined,
            nombreInsumo: String(ing.nombreInsumo || 'Insumo').trim(),
            categoriaItem: 'materia_prima',
            cantidadConsumo: Math.max(0.01, Number(ing.cantidadConsumo || 1)),
            unidadConsumo: (['g', 'kg', 'ml', 'l', 'unidad', 'cucharada', 'taza', 'rodaja', 'pizca'].includes(
              String(ing.unidadConsumo || '').toLowerCase()
            )
              ? String(ing.unidadConsumo).toLowerCase()
              : 'unidad') as any,
            origenPrecio: 'manual',
            costoCompraUSD: 0,
            cantidadCompraReferencia: 1,
            unidadCompraReferencia: 'unidad',
            costoUnitarioBaseUSD: 0,
            costoTotalUSD: Math.max(0, Number(Number(ing.costoTotalUSD || 0).toFixed(2))),
            costoTotalBs: Math.round(Math.max(0, Number(ing.costoTotalUSD || 0)) * tasaDolar),
            insumoGastoDetalle: ing.insumoGastoDetalle || 'Guardado desde Asistente Mini App',
          })),
          tasaCambioAplicada: rates.eur,
          createdAt: now,
          updatedAt: now,
        };

        await setDoc(doc(db, 'recipes', recipeId), stripUndefinedForFirestore(newRecipe), { merge: true });
        invalidateBusinessSnapshotCache();

        const confirmedSummary = `Receta "${newRecipe.nombre}" guardada en el Recetario (${newRecipe.ingredientes.length} ingredientes).`;
        const updatedDraft: EditableDraftCard = {
          ...existing,
          status: 'confirmed',
          recipe: recIn,
          confirmedSummary,
          updatedAt: Date.now(),
        };
        await saveEditableDraftCard(updatedDraft);
        return res.json({ ok: true, draft: updatedDraft, summary: confirmedSummary });
      }

      return res.status(400).json({ ok: false, error: 'Tipo de borrador no soportado.' });
    } catch (err: any) {
      console.error('[AssistantRoutes] Error confirming draft:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'Error guardando en Firebase.' });
    }
  });

  // 9) Cancel draft
  app.post('/api/assistant/drafts/:id/cancel', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const existing = await getEditableDraftCard(req.params.id);
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Borrador no encontrado' });
    }
    const updated: EditableDraftCard = {
      ...existing,
      status: 'cancelled',
      updatedAt: Date.now(),
    };
    await saveEditableDraftCard(updated);
    return res.json({ ok: true, draft: updated });
  });

  // 9b) Live Catalog Cake Size / Portion Scaler (1/4 kg, 1/2 kg, 3/4 kg, 1 kg)
  app.get('/api/assistant/scaler', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    try {
      const [snapshot, rates] = await Promise.all([
        loadBusinessSnapshotForRole(auth.role),
        fetchLiveBcvRates(),
      ]);

      const sellableCatalog = snapshot.catalog.filter((c) => {
        const nom = (c.nombre || '').toLowerCase();
        const cat = (c.categoria || '').toLowerCase();
        if (cat === 'insumos' || nom.includes('preparación:') || nom.includes('preparacion:') || nom.includes('(insumo')) {
          return false;
        }
        return Number(c.precioSugeridoUSD || 0) > 0;
      });

      const items: CatalogScalerProduct[] = sellableCatalog.map((c) => {
        const matchedRecipe = snapshot.recipes.find(
          (r) => r.catalogProductId === c.id || normalizeText(r.nombre) === normalizeText(c.nombre)
        );
        const nom = c.nombre || '';
        const isSmall = /peque[ñn]a/i.test(nom);
        const isGenericTorta = /torta|tarta|tres leches|marmoleada/i.test(nom) && !isSmall;
        const baseLabel = isSmall
          ? 'Pequeña (base actual)'
          : isGenericTorta
          ? '1/4 kg (base actual)'
          : 'Base actual';

        return {
          id: c.id,
          nombre: c.nombre,
          categoria: c.categoria || 'Tortas',
          baseLabel,
          precioBaseUSD: Number(Number(c.precioSugeridoUSD || 0).toFixed(2)),
          costoBaseUSD: matchedRecipe?.costoTotalProduccionUSD
            ? Number(Number(matchedRecipe.costoTotalProduccionUSD).toFixed(2))
            : undefined,
          porcionesBase: matchedRecipe?.rendimientoPorciones || 12,
          hasRecipe: Boolean(matchedRecipe),
        };
      });

      // Sort Tortas first, then Postres/Recetario alphabetically
      items.sort((a, b) => {
        const aTorta = /torta|tarta|tres leches|marmoleada/i.test(a.nombre) ? 0 : 1;
        const bTorta = /torta|tarta|tres leches|marmoleada/i.test(b.nombre) ? 0 : 1;
        if (aTorta !== bTorta) return aTorta - bTorta;
        return a.nombre.localeCompare(b.nombre, 'es');
      });

      return res.json({
        ok: true,
        usdRate: rates.usd,
        items,
      });
    } catch (err: any) {
      console.error('[AssistantRoutes] Error loading scaler:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'Error cargando catálogo.' });
    }
  });

  // 9c) Missing / Unconfirmed Price Checklist (supermarket helper synced to Firestore)
  const CHECKLIST_DOC_PATH = ['settings', 'missingPriceChecklist'] as const;

  const isUnconfirmedDetail = (det?: string) => {
    const d = (det || '').toLowerCase();
    return (
      !d ||
      d.includes('manual:') ||
      d.includes('ref.') ||
      d.includes('ref temporal') ||
      d.includes('por confirmar') ||
      d.includes('sin precio')
    );
  };

  app.get('/api/assistant/checklist', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    try {
      const db = getAssistantFirestore();
      const [snapshot, rates, checklistSnap] = await Promise.all([
        loadBusinessSnapshotForRole(auth.role),
        fetchLiveBcvRates(),
        db ? getDoc(doc(db, CHECKLIST_DOC_PATH[0], CHECKLIST_DOC_PATH[1])) : Promise.resolve(null),
      ]);

      const storedItems: MissingPriceChecklistItem[] =
        checklistSnap && checklistSnap.exists() && Array.isArray(checklistSnap.data()?.items)
          ? (checklistSnap.data()!.items as MissingPriceChecklistItem[])
          : [];

      const byNormName = new Map<string, MissingPriceChecklistItem>();
      for (const item of storedItems) {
        const key = normalizeText(item.nombre);
        if (key) byNormName.set(key, { ...item, recetas: Array.isArray(item.recetas) ? item.recetas : [] });
      }

      // Skip already-derived sub-preparations, plain water, and generic packaging names
      const SKIP_RE = /\b(agua|bizcocho base|crema pastelera|nevado para torta|empaque|bolsas para|bandeja|domo|envase|bases de torta)\b/i;

      for (const rec of snapshot.recipes) {
        for (const ing of rec.ingredientes || []) {
          const rawName = String(ing.nombreInsumo || '').trim();
          if (!rawName || SKIP_RE.test(rawName)) continue;

          // Clean parenthetical hints for cleaner supermarket checklist names
          const cleanName = rawName.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
          const normKey = normalizeText(cleanName);
          if (!normKey || normKey.length < 3) continue;

          const missingOrEstimated =
            Number(ing.costoTotalUSD || 0) <= 0 ||
            (!ing.matchedExpenseId && isUnconfirmedDetail(ing.insumoGastoDetalle));

          if (!missingOrEstimated) continue;

          // Check if user already recorded an observed price or expense after saving
          const alreadyObserved = snapshot.observedPrices.some((o) => {
            const on = normalizeText(o.nombre || '');
            return on && (on.includes(normKey) || normKey.includes(on)) && Number(o.precioUSD || o.precioBs || 0) > 0;
          });

          const existing = byNormName.get(normKey);
          if (existing) {
            if (!existing.recetas.includes(rec.nombre)) {
              existing.recetas.push(rec.nombre);
            }
            continue;
          }

          byNormName.set(normKey, {
            id: `chk-rec-${normKey.replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
            nombre: cleanName,
            origen: 'receta',
            recetas: [rec.nombre],
            nota:
              Number(ing.costoTotalUSD || 0) <= 0
                ? 'Sin precio registrado'
                : 'Precio estimado / referencia por confirmar',
            status: alreadyObserved ? 'resolved' : 'pending',
            createdAt: Date.now(),
          });
        }
      }

      const merged = Array.from(byNormName.values()).sort((a, b) => {
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        if (a.origen !== b.origen) return a.origen === 'manual' ? -1 : 1;
        return a.nombre.localeCompare(b.nombre, 'es');
      });

      return res.json({
        ok: true,
        usdRate: rates.usd,
        items: merged,
      });
    } catch (err: any) {
      console.error('[AssistantRoutes] Error loading checklist:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'Error cargando faltantes.' });
    }
  });

  app.post('/api/assistant/checklist', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
    const nota = typeof req.body?.nota === 'string' ? req.body.nota.trim() : undefined;
    if (!nombre) {
      return res.status(400).json({ ok: false, error: 'Escribe el nombre del producto.' });
    }
    const db = getAssistantFirestore();
    if (!db) {
      return res.status(500).json({ ok: false, error: 'Firebase no disponible.' });
    }
    const ref = doc(db, CHECKLIST_DOC_PATH[0], CHECKLIST_DOC_PATH[1]);
    const snap = await getDoc(ref);
    const current: MissingPriceChecklistItem[] =
      snap.exists() && Array.isArray(snap.data()?.items) ? snap.data()!.items : [];

    const newItem: MissingPriceChecklistItem = {
      id: `chk-man-${Date.now().toString(36)}`,
      nombre,
      origen: 'manual',
      recetas: [],
      nota: nota || 'Agregado para buscar en el supermercado',
      status: 'pending',
      createdAt: Date.now(),
    };
    const next = [newItem, ...current];
    await setDoc(ref, stripUndefinedForFirestore({ items: next, updatedAt: Date.now() }), { merge: true });
    return res.json({ ok: true, item: newItem });
  });

  app.post('/api/assistant/checklist/resolve', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const db = getAssistantFirestore();
    if (!db) {
      return res.status(500).json({ ok: false, error: 'Firebase no disponible.' });
    }

    const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
    const proveedor =
      typeof req.body?.proveedor === 'string' && req.body.proveedor.trim()
        ? req.body.proveedor.trim()
        : 'Supermercado';
    const pesoOContenido =
      typeof req.body?.pesoOContenido === 'string' ? req.body.pesoOContenido.trim() : '';
    const moneda: 'USD' | 'Bs' = req.body?.moneda === 'Bs' ? 'Bs' : 'USD';
    const rawMonto = Number(String(req.body?.precio || '').replace(',', '.'));

    if (!nombre || !Number.isFinite(rawMonto) || rawMonto <= 0) {
      return res.status(400).json({ ok: false, error: 'Indica el nombre y un precio válido mayor a 0.' });
    }

    const rates = await fetchLiveBcvRates();
    const tasaDolar = rates.usd > 0 ? rates.usd : 949.22;
    const precioUSD = moneda === 'USD' ? Number(rawMonto.toFixed(2)) : Number((rawMonto / tasaDolar).toFixed(2));
    const precioBs = moneda === 'Bs' ? Math.round(rawMonto) : Math.round(rawMonto * tasaDolar);
    const fecha = getCaracasTodayDate();

    const unitInfo = calcularPrecioUnitarioObservado({
      cantidad: 1,
      unidad: 'unidad',
      pesoOContenido: pesoOContenido || undefined,
      precioBs,
      precioUSD,
      tasaDolar,
      nombre,
    });

    const obsEntry: SupplierObservedPrice = {
      id: `obs-chk-${Date.now().toString(36)}`,
      fecha,
      nombre,
      productoNormalizado: normalizarProducto(nombre),
      proveedor,
      cantidad: 1,
      unidad: 'unidad',
      ...(pesoOContenido ? { pesoOContenido } : {}),
      precioBs,
      precioUSD,
      tasaDolar,
      ...(unitInfo
        ? {
            unitPriceBs: unitInfo.precioBs,
            unitPriceUSD: unitInfo.precioUSD,
            unitLabel: unitInfo.unidad,
          }
        : {}),
      esCompraReal: false,
      fuente: 'telegram',
      notas: 'Anotado desde Checklist de faltantes (Mini App)',
      createdAt: Date.now(),
    };

    const watchRef = doc(db, 'settings', 'supplierPriceWatch');
    const watchSnap = await getDoc(watchRef);
    const watchItems: SupplierObservedPrice[] =
      watchSnap.exists() && Array.isArray(watchSnap.data()?.items) ? watchSnap.data()!.items : [];
    await setDoc(
      watchRef,
      stripUndefinedForFirestore({ items: [obsEntry, ...watchItems], updatedAt: Date.now() }),
      { merge: true }
    );
    invalidateBusinessSnapshotCache();

    const chkRef = doc(db, CHECKLIST_DOC_PATH[0], CHECKLIST_DOC_PATH[1]);
    const chkSnap = await getDoc(chkRef);
    const stored: MissingPriceChecklistItem[] =
      chkSnap.exists() && Array.isArray(chkSnap.data()?.items) ? chkSnap.data()!.items : [];

    const normName = normalizeText(nombre);
    const updatedItem: MissingPriceChecklistItem = {
      id: id || `chk-rec-${normName.replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
      nombre,
      origen: id.startsWith('chk-man-') ? 'manual' : 'receta',
      recetas: Array.isArray(req.body?.recetas) ? req.body.recetas : [],
      status: 'resolved',
      resolvedPriceUSD: precioUSD,
      resolvedPriceBs: precioBs,
      resolvedSize: pesoOContenido || undefined,
      resolvedSupplier: proveedor,
      resolvedAt: fecha,
      createdAt: Date.now(),
    };

    const foundIdx = stored.findIndex((x) => x.id === updatedItem.id || normalizeText(x.nombre) === normName);
    const nextStored =
      foundIdx >= 0
        ? stored.map((x, i) => (i === foundIdx ? { ...x, ...updatedItem } : x))
        : [updatedItem, ...stored];

    await setDoc(
      chkRef,
      stripUndefinedForFirestore({ items: nextStored, updatedAt: Date.now() }),
      { merge: true }
    );

    return res.json({ ok: true, item: updatedItem, observedPrice: obsEntry });
  });

  app.delete('/api/assistant/checklist/:id', async (req: Request, res: Response) => {
    const auth = await authenticateAssistant(req);
    if (!auth.ok || !auth.role) {
      return res.status(auth.statusCode).json({ ok: false, error: auth.error });
    }
    const db = getAssistantFirestore();
    if (!db) {
      return res.status(500).json({ ok: false, error: 'Firebase no disponible.' });
    }
    const chkRef = doc(db, CHECKLIST_DOC_PATH[0], CHECKLIST_DOC_PATH[1]);
    const chkSnap = await getDoc(chkRef);
    const stored: MissingPriceChecklistItem[] =
      chkSnap.exists() && Array.isArray(chkSnap.data()?.items) ? chkSnap.data()!.items : [];
    const next = stored.filter((x) => x.id !== req.params.id);
    await setDoc(
      chkRef,
      stripUndefinedForFirestore({ items: next, updatedAt: Date.now() }),
      { merge: true }
    );
    return res.json({ ok: true });
  });

  // 10) Settings for Admin Panel (`TelegramBotModal.tsx` — same-origin admin config)
  app.get('/api/assistant/settings', async (req: Request, res: Response) => {
    await ensureServerTelegramLoaded().catch(() => {});
    const cfg = await loadAssistantUsersConfig(true);
    const creds = getServerTelegramBotCredentials();
    return res.json({
      ok: true,
      config: {
        adminChatId: cfg.adminChatId || creds.authorizedChatId || '',
        adminName: cfg.adminName || 'Admin',
        mamaChatId: cfg.mamaChatId || '',
        mamaName: cfg.mamaName || 'Mamá',
        miniAppUrl: resolveMiniAppUrl(cfg.miniAppUrl, req),
        notifyOnBackgroundFinish: cfg.notifyOnBackgroundFinish !== false,
      },
    });
  });

  app.post('/api/assistant/settings', async (req: Request, res: Response) => {
    await ensureServerTelegramLoaded().catch(() => {});
    const body = req.body || {};
    const adminChatId = typeof body.adminChatId === 'string' ? body.adminChatId.trim() : undefined;
    const mamaChatId = typeof body.mamaChatId === 'string' ? body.mamaChatId.trim() : undefined;
    const adminName = typeof body.adminName === 'string' ? body.adminName.trim() : undefined;
    const mamaName = typeof body.mamaName === 'string' ? body.mamaName.trim() : undefined;
    const miniAppUrl = typeof body.miniAppUrl === 'string' ? body.miniAppUrl.trim() : undefined;
    const notifyOnBackgroundFinish =
      typeof body.notifyOnBackgroundFinish === 'boolean' ? body.notifyOnBackgroundFinish : undefined;

    if (adminChatId && !/^\d+$/.test(adminChatId)) {
      return res.status(400).json({ ok: false, error: 'El Chat ID de Admin debe ser solo números.' });
    }
    if (mamaChatId && !/^\d+$/.test(mamaChatId)) {
      return res.status(400).json({ ok: false, error: 'El Chat ID de Mamá debe ser solo números.' });
    }
    if (miniAppUrl && !/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?(\/.*)?$/.test(miniAppUrl)) {
      return res.status(400).json({ ok: false, error: 'La URL del Mini App debe comenzar con https://.' });
    }

    const saved = await saveAssistantUsersConfig({
      ...(adminChatId !== undefined ? { adminChatId } : {}),
      ...(adminName !== undefined ? { adminName } : {}),
      ...(mamaChatId !== undefined ? { mamaChatId } : {}),
      ...(mamaName !== undefined ? { mamaName } : {}),
      ...(miniAppUrl !== undefined ? { miniAppUrl } : {}),
      ...(notifyOnBackgroundFinish !== undefined ? { notifyOnBackgroundFinish } : {}),
    });

    const targetUrl = resolveMiniAppUrl(saved.miniAppUrl, req);
    let menuButtonResult: { ok: boolean; error?: string } | undefined;
    if (body.activateMenuButton && targetUrl) {
      menuButtonResult = await setTelegramMiniAppMenuButton(targetUrl);
    }

    return res.json({
      ok: true,
      config: {
        ...saved,
        miniAppUrl: targetUrl,
      },
      menuButtonResult,
    });
  });
}
