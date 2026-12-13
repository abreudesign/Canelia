import { AddOn, CostDistributionConfig, ProductCatalogItem, Recipe, Sale } from '../types';
import { parseVoiceOrder, voiceOrderToDraftSale } from './voiceParser';
import { DEFAULT_COST_CONFIG } from '../data/initialData';
import { formatTelegramConfirmation } from './telegramFormatting';

export { formatTelegramConfirmation };

export interface TelegramBotConfig {
  botToken: string;
  botUsername?: string;
  botName?: string;
  authorizedChatId?: string; // If set, only process messages from this user/chat
  autoConfirmSale: boolean;  // If true, automatically saves to database; if false, opens modal for review
  isConnected: boolean;
  lastSyncedAt?: number;
}

const STORAGE_KEY = 'canelia_telegram_bot_config_v1';
const UPDATE_ID_KEY = 'canelia_telegram_last_update_id_v2';

export function loadTelegramConfig(): TelegramBotConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        botToken: '',
        autoConfirmSale: true,
        isConnected: false,
      };
    }
    return JSON.parse(raw);
  } catch {
    return {
      botToken: '',
      autoConfirmSale: true,
      isConnected: false,
    };
  }
}

export function saveTelegramConfig(config: TelegramBotConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch (e) {
    console.error('Error saving telegram config:', e);
  }
}

/**
 * Validates a bot token with Telegram's getMe endpoint
 */
export async function testTelegramBot(token: string): Promise<{
  ok: boolean;
  username?: string;
  name?: string;
  error?: string;
}> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return { ok: false, error: 'Por favor ingresa el token de tu bot de Telegram.' };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`https://api.telegram.org/bot${cleanToken}/getMe`, {
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data = await res.json();
    if (data.ok && data.result) {
      return {
        ok: true,
        username: data.result.username,
        name: data.result.first_name,
      };
    } else {
      return {
        ok: false,
        error: data.description || 'El token proporcionado no es válido.',
      };
    }
  } catch (err: any) {
    return {
      ok: false,
      error: `Error de conexión con Telegram: ${err.message || 'Verifica tu conexión a internet.'}`,
    };
  }
}

/**
 * Sends an HTML formatted message back to the user on Telegram
 */
export async function sendTelegramMessage(
  token: string,
  chatId: number | string,
  text: string
): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`https://api.telegram.org/bot${token.trim()}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const data = await res.json();
    return Boolean(data.ok);
  } catch (err) {
    console.warn('Failed to send telegram message:', err);
    return false;
  }
}

export interface ServerTelegramStatusResponse {
  ok: boolean;
  isConnected: boolean;
  backendActive: boolean;
  mode: 'idle' | 'polling' | 'webhook';
  webhookUrl?: string;
  webhookError?: string | null;
  pendingUpdateCount?: number;
  botUsername?: string;
  botName?: string;
  authorizedChatId?: string;
  autoConfirmSale?: boolean;
  lastProcessedAt?: number;
  lastError?: string | null;
  appUrl?: string;
}

export async function fetchServerTelegramStatus(): Promise<ServerTelegramStatusResponse | null> {
  try {
    const res = await fetch('/api/telegram/status', { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function syncTelegramConfigToBackend(payload: {
  config: TelegramBotConfig;
  explicitDisconnect?: boolean;
  catalog?: ProductCatalogItem[];
  addOns?: AddOn[];
  costConfig?: CostDistributionConfig;
  defaultTasa?: number;
  sheetsConfig?: { webhookUrl?: string; autoSync?: boolean };
}): Promise<ServerTelegramStatusResponse | null> {
  try {
    const res = await fetch('/api/telegram/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function triggerServerTelegramSync(): Promise<{
  ok: boolean;
  newSales?: Sale[];
  status?: ServerTelegramStatusResponse;
  error?: string;
}> {
  try {
    const res = await fetch('/api/telegram/sync-now', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { ok: false };
    return await res.json();
  } catch {
    return { ok: false };
  }
}

export async function fetchRecentServerSales(): Promise<Sale[]> {
  try {
    const res = await fetch('/api/telegram/recent-sales', { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.sales) ? data.sales : [];
  } catch {
    return [];
  }
}

export async function enableServerTelegramWebhook(baseUrl?: string): Promise<{
  ok: boolean;
  webhookUrl?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/telegram/enable-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl }),
      signal: AbortSignal.timeout(10000),
    });
    return await res.json();
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error activando webhook en el servidor' };
  }
}

export async function disableServerTelegramWebhook(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/telegram/disable-webhook', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
    });
    return await res.json();
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error desactivando webhook' };
  }
}

// Global active trigger for on-demand instant check
let globalTriggerPoll: (() => void) | null = null;

export function triggerImmediateTelegramCheck() {
  triggerServerTelegramSync().catch(() => {});
  if (globalTriggerPoll) {
    globalTriggerPoll();
  }
}

/**
 * Ultra-fast, resilient polling loop for Telegram updates:
 * - Uses short-polling (timeout=1s) with 3.5s AbortController so it NEVER hangs
 * - Persists lastUpdateId in localStorage to avoid re-fetching or skipping
 * - Wakes up instantly on tab visibility/focus
 * - Processes both text and voice captions seamlessly
 */
export function startTelegramPolling(
  config: TelegramBotConfig,
  catalog: ProductCatalogItem[],
  defaultTasa: number,
  onOrderProcessed: (sale: Sale, rawText: string) => Promise<void>,
  costConfig: CostDistributionConfig = DEFAULT_COST_CONFIG,
  addOns: AddOn[] = [],
  recipes: Recipe[] = []
): () => void {
  let isRunning = true;
  let isFetching = false;
  const token = config.botToken.trim();

  if (!token || !config.isConnected) {
    return () => {};
  }

  // Restore last update ID from localStorage if available
  let lastUpdateId = 0;
  try {
    const savedId = localStorage.getItem(UPDATE_ID_KEY);
    if (savedId) {
      lastUpdateId = parseInt(savedId, 10) || 0;
    }
  } catch {}

  const checkUpdates = async () => {
    if (!isRunning || isFetching) return;
    isFetching = true;

    try {
      // Use offset and short timeout (timeout=1) so the server never holds connection open
      const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${lastUpdateId + 1}&limit=10&timeout=1`;
      
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000); // 4s strict ceiling

      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);

      const data = await res.json();

      if (data.ok && Array.isArray(data.result)) {
        for (const update of data.result) {
          lastUpdateId = Math.max(lastUpdateId, update.update_id);
          try {
            localStorage.setItem(UPDATE_ID_KEY, String(lastUpdateId));
          } catch {}

          const msg = update.message;
          if (!msg) continue;

          // Prevent processing ancient backlogs from days ago on cold start (skip messages older than 2 hours)
          const nowSec = Math.floor(Date.now() / 1000);
          if (msg.date && (nowSec - msg.date) > 7200) {
            continue;
          }

          const chatId = msg.chat?.id;
          const senderFirstName = msg.from?.first_name || '';
          const senderLastName = msg.from?.last_name || '';
          const senderFullName = [senderFirstName, senderLastName].filter(Boolean).join(' ').trim();
          const fromUser = senderFullName || msg.from?.username || 'Usuario';

          // Authorized Chat ID check if configured
          if (config.authorizedChatId && String(chatId) !== String(config.authorizedChatId)) {
            await sendTelegramMessage(
              token,
              chatId,
              `🔒 Hola ${fromUser}. Este bot es privado para la administración de Canelia. Tu Chat ID es <code>${chatId}</code>.`
            );
            continue;
          }

          // Command /start or /ayuda
          if (msg.text && (msg.text.startsWith('/start') || msg.text.startsWith('/ayuda'))) {
            await sendTelegramMessage(
              token,
              chatId,
              `👋 ¡Hola <b>${fromUser}</b>!\n\nSoy el asistente inteligente de <b>Canelia</b> 🎂.\n\nPuedes enviarme <b>pedidos de ventas</b> o <b>compras/facturas de insumos</b> (fotos de facturas, notas de voz o texto).\n\n<b>Ejemplos:</b>\n• <i>"Entró un pedido de torta vainilla grande de Cliente 1 por 21.625 bolívares"</i>\n• <i>"Gasté 5.915 Bs en 30 huevos en Proveedor A por pago móvil"</i>\n\nTu Chat ID es: <code>${chatId}</code>`
            );
            continue;
          }

          // Skip photo/image receipt messages in browser fallback (handled exclusively by server engine)
          const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
          const hasImageDoc = Boolean(msg.document?.file_id && String(msg.document?.mime_type || '').startsWith('image/'));
          if (hasPhoto || hasImageDoc) {
            continue;
          }

          // Extract order text from message or voice caption
          let orderText = '';
          if (msg.text) {
            orderText = msg.text;
          } else if (msg.caption) {
            orderText = msg.caption;
          } else if (msg.voice || msg.audio) {
            // Audio note received in Telegram (voice message or audio file)
            const voiceObj = msg.voice || msg.audio;
            const fileId = voiceObj.file_id;

            // Inform user that audio is being processed
            await sendTelegramMessage(
              token,
              chatId,
              `🎙️ <i>Escuchando y transcribiendo tu nota de voz (${voiceObj.duration || 1}s)...</i>`
            );

            try {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 40000); // 40s generous timeout for download + transcription
              const transcribeRes = await fetch('/api/telegram/transcribe-voice', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token, fileId }),
                signal: controller.signal,
              });
              clearTimeout(timeoutId);

              if (transcribeRes.ok) {
                const transcribeData = await transcribeRes.json();
                if (transcribeData.ok && transcribeData.transcript) {
                  orderText = transcribeData.transcript;
                  // Provide feedback of what was heard
                  await sendTelegramMessage(
                    token,
                    chatId,
                    `✍️ <i>Audio transcrito:</i> «<b>${orderText}</b>»`
                  );
                }
              } else {
                const errData = await transcribeRes.json().catch(() => ({}));
                console.warn('Transcription API error:', errData);
              }
            } catch (transcribeErr: any) {
              console.error('Error contacting transcribe-voice endpoint:', transcribeErr);
            }

            if (!orderText || orderText.trim().length <= 3) {
              await sendTelegramMessage(
                token,
                chatId,
                `⚠️ No se pudo escuchar con claridad la nota de voz. Por favor envía el pedido en texto (ej. <i>"Torta vainilla grande de Cliente 1 por 21.625 bolívares"</i>) o graba más cerca del micrófono.`
              );
              continue;
            }
          }

          if (orderText.trim().length > 3) {
            // 1. Parse order text with intelligent name extraction, catalog & active add-ons matcher
            const parsed = parseVoiceOrder(orderText, catalog, defaultTasa, addOns, recipes);
            
            // 2. Convert to Draft Sale with linked catalog item, client, and cost percentages
            const draftSale = voiceOrderToDraftSale(
              parsed,
              catalog,
              defaultTasa,
              costConfig,
              fromUser // Fallback if no specific customer name was said in text
            );

            // 3. Generate definitive ID and timestamp
            const finalSale: Sale = {
              ...draftSale,
              id: `telegram-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
              createdAt: Date.now(),
            };

            // 4. Save into Canelia database & storage
            await onOrderProcessed(finalSale, orderText);

            // 5. Send detailed confirmation receipt back to Telegram chat
            const replyHtml = formatTelegramConfirmation(finalSale, parsed.tasaCalculada);
            await sendTelegramMessage(token, chatId, replyHtml);
          }
        }
      }
    } catch (err: any) {
      // Abort errors or transient network blips are harmless, continue quickly
    } finally {
      isFetching = false;
    }
  };

  // Register immediate trigger
  globalTriggerPoll = () => {
    checkUpdates().catch(() => {});
  };

  // Fast loop using setTimeout
  let timerId: any = null;
  const loop = async () => {
    if (!isRunning) return;
    await checkUpdates();

    if (isRunning) {
      // When page is visible, check every 2 seconds. When hidden, check every 8 seconds.
      const interval = typeof document !== 'undefined' && document.visibilityState === 'visible' ? 2000 : 8000;
      timerId = setTimeout(loop, interval);
    }
  };

  loop();

  // Instant poll when user returns to the app from Telegram
  const onVisibilityOrFocus = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      checkUpdates().catch(() => {});
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onVisibilityOrFocus);
  }

  return () => {
    isRunning = false;
    if (timerId) clearTimeout(timerId);
    if (globalTriggerPoll === checkUpdates) {
      globalTriggerPoll = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onVisibilityOrFocus);
    }
  };
}
