import type { Express, Request, Response } from 'express';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  appendAssistantMessage,
  createAssistantThread,
  deleteAssistantThread,
  getAssistantFirestore,
  getAssistantThread,
  getAssistantThreadMessages,
  getEditableDraftCard,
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
import type { AssistantStreamEvent, EditableDraftCard } from '../types/assistant.js';
import type { ExpenseItem, Recipe, SupplierObservedPrice } from '../types.js';

async function fetchLiveBcvRates(): Promise<{ usd: number; eur: number; source: string }> {
  try {
    const res = await fetch('https://rates.dolarvzla.com/bcv/current.json', {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data: any = await res.json();
      const usd = Number(data?.current?.usd || data?.usd || 0);
      const eur = Number(data?.current?.eur || data?.eur || 0);
      if (usd > 0) {
        return {
          usd: Number(usd.toFixed(2)),
          eur: eur > 0 ? Number(eur.toFixed(2)) : Number((usd * 1.07).toFixed(2)),
          source: 'BCV Oficial',
        };
      }
    }
  } catch {
    // Fallback below
  }
  const info = await fetchBcvUsdRateForDateServer(getCaracasTodayDate(), 949.22);
  return {
    usd: Number((info.rate || 949.22).toFixed(2)),
    eur: Number(((info.rate || 949.22) * 1.067).toFixed(2)),
    source: info.source || 'BCV referencia',
  };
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
      },
    });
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
      const updatedThread = {
        ...thread,
        title: nextTitle,
        lastMessagePreview: result.text.slice(0, 120),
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
        const snap = await loadBusinessSnapshotForRole('mama');
        const updated = applyConfirmedExpensesToRecipes({
          recipes: snap.recipes,
          newExpenses: createdExpenses,
          draftItems: [],
          euroRate: rates.eur,
        });
        for (const rec of updated.modifiedRecipeDocs || updated.updatedRecipes) {
          await setDoc(doc(db, 'recipes', rec.id), stripUndefinedForFirestore(rec), { merge: true });
        }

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
