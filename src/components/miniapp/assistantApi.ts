import type {
  AssistantMessage,
  AssistantRole,
  AssistantSessionUser,
  AssistantStreamEvent,
  AssistantThread,
  CatalogScalerProduct,
  EditableDraftCard,
  MissingPriceChecklistItem,
} from '../../types/assistant';

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData?: string;
        initDataUnsafe?: {
          user?: {
            id?: number;
            first_name?: string;
            last_name?: string;
            username?: string;
          };
          start_param?: string;
        };
        ready?: () => void;
        expand?: () => void;
        setHeaderColor?: (color: string) => void;
        setBackgroundColor?: (color: string) => void;
        HapticFeedback?: {
          impactOccurred?: (style: 'light' | 'medium' | 'heavy') => void;
          notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
        };
      };
    };
  }
}

export function getTelegramInitData(): string {
  try {
    return window.Telegram?.WebApp?.initData || '';
  } catch {
    return '';
  }
}

export function initTelegramWebAppShell(): void {
  try {
    const tg = window.Telegram?.WebApp;
    if (!tg) return;
    tg.ready?.();
    tg.expand?.();
    tg.setHeaderColor?.('#FBF1EB');
    tg.setBackgroundColor?.('#F3E9DD');
  } catch {
    // Non-Telegram browser environment
  }
}

export function triggerHaptic(type: 'light' | 'success' | 'error' = 'light'): void {
  try {
    const hf = window.Telegram?.WebApp?.HapticFeedback;
    if (!hf) return;
    if (type === 'light') hf.impactOccurred?.('light');
    else hf.notificationOccurred?.(type);
  } catch {
    // Ignore
  }
}

function buildHeaders(previewRole?: AssistantRole): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const initData = getTelegramInitData();
  if (initData) {
    headers['X-Telegram-Init-Data'] = initData;
  } else if (previewRole) {
    headers['X-Preview-Role'] = previewRole;
  }
  return headers;
}

export async function fetchAssistantSession(previewRole?: AssistantRole): Promise<{
  ok: boolean;
  user?: AssistantSessionUser;
  error?: string;
  telegramUserId?: string;
}> {
  const res = await fetch('/api/assistant/session', {
    headers: buildHeaders(previewRole),
  });
  return res.json();
}

export async function saveAssistantRates(
  payload: { tasaEuro?: number; tasaBCV?: number },
  previewRole?: AssistantRole
): Promise<{ ok: boolean; tasaEuro?: number; tasaBCV?: number; error?: string }> {
  const res = await fetch('/api/assistant/rates', {
    method: 'POST',
    headers: buildHeaders(previewRole),
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function fetchAssistantThreads(previewRole?: AssistantRole): Promise<AssistantThread[]> {
  const res = await fetch('/api/assistant/threads', {
    headers: buildHeaders(previewRole),
  });
  const data = await res.json();
  return data.ok && Array.isArray(data.threads) ? data.threads : [];
}

export async function createNewAssistantThread(
  title?: string,
  previewRole?: AssistantRole
): Promise<AssistantThread | null> {
  const res = await fetch('/api/assistant/threads', {
    method: 'POST',
    headers: buildHeaders(previewRole),
    body: JSON.stringify({ title }),
  });
  const data = await res.json();
  return data.ok ? data.thread : null;
}

export async function fetchThreadDetail(
  threadId: string,
  previewRole?: AssistantRole
): Promise<{ thread: AssistantThread; messages: AssistantMessage[] } | null> {
  const res = await fetch(`/api/assistant/threads/${encodeURIComponent(threadId)}`, {
    headers: buildHeaders(previewRole),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.ok ? { thread: data.thread, messages: data.messages || [] } : null;
}

export async function removeAssistantThread(
  threadId: string,
  previewRole?: AssistantRole
): Promise<boolean> {
  const res = await fetch(`/api/assistant/threads/${encodeURIComponent(threadId)}`, {
    method: 'DELETE',
    headers: buildHeaders(previewRole),
  });
  return res.ok;
}

export async function fetchEditableDrafts(previewRole?: AssistantRole): Promise<EditableDraftCard[]> {
  const res = await fetch('/api/assistant/drafts', {
    headers: buildHeaders(previewRole),
  });
  const data = await res.json();
  return data.ok && Array.isArray(data.drafts) ? data.drafts : [];
}

export async function confirmEditableDraft(
  draftId: string,
  edited: Partial<EditableDraftCard>,
  previewRole?: AssistantRole
): Promise<{ ok: boolean; draft?: EditableDraftCard; summary?: string; error?: string }> {
  const res = await fetch(`/api/assistant/drafts/${encodeURIComponent(draftId)}/confirm`, {
    method: 'POST',
    headers: buildHeaders(previewRole),
    body: JSON.stringify({ draft: edited }),
  });
  return res.json();
}

export async function cancelEditableDraft(
  draftId: string,
  previewRole?: AssistantRole
): Promise<{ ok: boolean; draft?: EditableDraftCard; error?: string }> {
  const res = await fetch(`/api/assistant/drafts/${encodeURIComponent(draftId)}/cancel`, {
    method: 'POST',
    headers: buildHeaders(previewRole),
  });
  return res.json();
}

export async function fetchCatalogScaler(
  previewRole?: AssistantRole
): Promise<{ ok: boolean; usdRate: number; items: CatalogScalerProduct[]; error?: string }> {
  const res = await fetch('/api/assistant/scaler', {
    headers: buildHeaders(previewRole),
  });
  return res.json();
}

export async function fetchMissingChecklist(
  previewRole?: AssistantRole
): Promise<{ ok: boolean; usdRate: number; items: MissingPriceChecklistItem[]; error?: string }> {
  const res = await fetch('/api/assistant/checklist', {
    headers: buildHeaders(previewRole),
  });
  return res.json();
}

export async function addChecklistItem(
  payload: { nombre: string; nota?: string },
  previewRole?: AssistantRole
): Promise<{ ok: boolean; item?: MissingPriceChecklistItem; error?: string }> {
  const res = await fetch('/api/assistant/checklist', {
    method: 'POST',
    headers: buildHeaders(previewRole),
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function resolveChecklistItem(
  payload: {
    id: string;
    nombre: string;
    precio: string | number;
    moneda: 'USD' | 'Bs';
    pesoOContenido?: string;
    proveedor?: string;
    recetas?: string[];
  },
  previewRole?: AssistantRole
): Promise<{ ok: boolean; item?: MissingPriceChecklistItem; error?: string }> {
  const res = await fetch('/api/assistant/checklist/resolve', {
    method: 'POST',
    headers: buildHeaders(previewRole),
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function deleteChecklistItem(
  id: string,
  previewRole?: AssistantRole
): Promise<boolean> {
  const res = await fetch(`/api/assistant/checklist/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildHeaders(previewRole),
  });
  return res.ok;
}

export async function transcribeVoiceNote(
  payload: { audioBase64: string; mimeType: string },
  previewRole?: AssistantRole
): Promise<{ ok: boolean; text?: string; error?: string }> {
  const res = await fetch('/api/assistant/transcribe', {
    method: 'POST',
    headers: buildHeaders(previewRole),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      error: data?.error || `Error al transcribir audio (${res.status})`,
    };
  }
  return data;
}

export async function streamAssistantChat(params: {
  message: string;
  threadId?: string;
  previewRole?: AssistantRole;
  signal?: AbortSignal;
  onEvent: (event: AssistantStreamEvent) => void;
}): Promise<void> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 45000);
  const externalSignal = params.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let sawTerminalEvent = false;
  const emitSafe = (ev: AssistantStreamEvent) => {
    if (ev.type === 'done' || ev.type === 'error') sawTerminalEvent = true;
    params.onEvent(ev);
  };

  try {
    const res = await fetch('/api/assistant/chat', {
      method: 'POST',
      headers: buildHeaders(params.previewRole),
      body: JSON.stringify({
        message: params.message,
        threadId: params.threadId,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      emitSafe({
        type: 'error',
        error: errJson?.error || `Error de servidor (${res.status})`,
      });
      return;
    }

    const reader = res.body?.getReader();
    if (!reader) {
      emitSafe({ type: 'error', error: 'No se pudo abrir la conexión de respuesta.' });
      return;
    }

    const decoder = new TextDecoder();
    let buffer = '';

    const processChunkText = (chunkText: string) => {
      const line = chunkText.trim();
      if (!line.startsWith('data:')) return;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) return;
      try {
        const parsed = JSON.parse(jsonStr) as AssistantStreamEvent;
        emitSafe(parsed);
      } catch {
        // Skip malformed partial frame
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        processChunkText(part);
      }
    }

    if (buffer.trim()) {
      processChunkText(buffer);
    }

    if (!sawTerminalEvent) {
      emitSafe({
        type: 'error',
        error: 'La conexión se cerró antes de completar la respuesta. Intenta nuevamente.',
      });
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      emitSafe({
        type: 'error',
        error: 'La consulta tardó demasiado y fue cancelada. Intenta nuevamente o simplifica el mensaje.',
      });
    } else {
      emitSafe({
        type: 'error',
        error: err?.message || 'Error de conexión con el servidor.',
      });
    }
  } finally {
    window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
