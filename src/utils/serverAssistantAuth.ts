import crypto from 'crypto';
import type { Request } from 'express';
import type { AssistantRole, AssistantUsersConfig } from '../types/assistant.js';

export interface VerifiedTelegramInitUser {
  id: string;
  firstName: string;
  lastName?: string;
  username?: string;
  displayName: string;
  authDate: number;
}

export interface ResolvedAssistantAuth {
  ok: boolean;
  statusCode: number;
  error?: string;
  telegramUserId?: string;
  displayName?: string;
  role?: AssistantRole;
  isTelegramVerified: boolean;
  isPreviewMode?: boolean;
}

const INIT_DATA_MAX_AGE_SECONDS = 86400; // 24 hours

/**
 * Verifies Telegram Mini App `initData` strictly using HMAC-SHA256
 * with the secret key `HMAC_SHA256("WebAppData", botToken)` as specified by Telegram.
 */
export function verifyTelegramInitData(
  initDataRaw: string,
  botToken: string,
  nowUnixSec: number = Math.floor(Date.now() / 1000)
): { ok: true; user: VerifiedTelegramInitUser } | { ok: false; error: string } {
  const cleanRaw = (initDataRaw || '').trim();
  const cleanToken = (botToken || '').trim();

  if (!cleanRaw) {
    return { ok: false, error: 'Falta la credencial initData de Telegram.' };
  }
  if (!cleanToken) {
    return { ok: false, error: 'El bot de Telegram no está configurado en el servidor.' };
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(cleanRaw);
  } catch {
    return { ok: false, error: 'Formato inválido de initData.' };
  }

  const receivedHash = (params.get('hash') || '').trim().toLowerCase();
  if (!receivedHash || !/^[0-9a-f]{64}$/.test(receivedHash)) {
    return { ok: false, error: 'Firma de Telegram inválida o ausente.' };
  }

  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key !== 'hash') {
      pairs.push(`${key}=${value}`);
    }
  });
  pairs.sort((a, b) => a.localeCompare(b));
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(cleanToken).digest();
  const computedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex')
    .toLowerCase();

  const receivedBuf = Buffer.from(receivedHash, 'hex');
  const computedBuf = Buffer.from(computedHash, 'hex');
  if (
    receivedBuf.length !== computedBuf.length ||
    !crypto.timingSafeEqual(receivedBuf, computedBuf)
  ) {
    return { ok: false, error: 'La firma de seguridad de Telegram no coincide.' };
  }

  const authDate = Number(params.get('auth_date') || '0');
  if (!Number.isFinite(authDate) || authDate <= 0) {
    return { ok: false, error: 'Fecha de autenticación de Telegram inválida.' };
  }
  if (nowUnixSec - authDate > INIT_DATA_MAX_AGE_SECONDS) {
    return { ok: false, error: 'Tu sesión de Telegram expiró. Cierra y vuelve a abrir la Mini App.' };
  }

  const userStr = params.get('user');
  if (!userStr) {
    return { ok: false, error: 'Faltan datos del usuario de Telegram.' };
  }

  let parsedUser: any;
  try {
    parsedUser = JSON.parse(userStr);
  } catch {
    return { ok: false, error: 'Datos de usuario de Telegram corruptos.' };
  }

  const id = parsedUser?.id !== undefined ? String(parsedUser.id).trim() : '';
  if (!id || !/^\d+$/.test(id)) {
    return { ok: false, error: 'ID de Telegram inválido.' };
  }

  const firstName = typeof parsedUser.first_name === 'string' ? parsedUser.first_name.trim() : '';
  const lastName = typeof parsedUser.last_name === 'string' ? parsedUser.last_name.trim() : undefined;
  const username = typeof parsedUser.username === 'string' ? parsedUser.username.trim() : undefined;
  const displayName = [firstName, lastName].filter(Boolean).join(' ').trim() || username || `Usuario ${id}`;

  return {
    ok: true,
    user: {
      id,
      firstName,
      lastName,
      username,
      displayName,
      authDate,
    },
  };
}

export function resolveTelegramRole(
  telegramUserId: string,
  usersConfig: AssistantUsersConfig,
  legacyAuthorizedChatId?: string
): AssistantRole | null {
  const cleanId = String(telegramUserId || '').trim();
  if (!cleanId) return null;

  const adminId = String(usersConfig.adminChatId || legacyAuthorizedChatId || '').trim();
  const mamaId = String(usersConfig.mamaChatId || '').trim();

  if (adminId && cleanId === adminId) return 'admin';
  if (mamaId && cleanId === mamaId) return 'mama';

  // If NO admin ID has ever been configured anywhere yet, do NOT grant open access in production
  return null;
}

export function isTelegramUserAuthorized(
  telegramUserId: string,
  usersConfig: AssistantUsersConfig,
  legacyAuthorizedChatId?: string
): boolean {
  return resolveTelegramRole(telegramUserId, usersConfig, legacyAuthorizedChatId) !== null;
}

/**
 * Resolves the caller's role & identity for every `/api/assistant/*` request.
 * - In all environments: if `X-Telegram-Init-Data` is present, strictly verifies HMAC-SHA256 + 2-user allowlist.
 * - Outside Vercel production (local dev / AI Studio preview ONLY): allows an explicit preview Admin session
 *   when the developer tests `/miniapp` directly in the browser without wrapping inside Telegram.
 */
export function resolveAssistantRequestAuth(params: {
  req: Request;
  botToken: string;
  usersConfig: AssistantUsersConfig;
  legacyAuthorizedChatId?: string;
}): ResolvedAssistantAuth {
  const { req, botToken, usersConfig, legacyAuthorizedChatId } = params;
  const initDataHeader = req.header('x-telegram-init-data') || '';
  const bodyInitData = typeof (req.body as any)?.initData === 'string' ? (req.body as any).initData : '';
  const queryInitData = typeof req.query?.initData === 'string' ? req.query.initData : '';
  const initData = initDataHeader || bodyInitData || queryInitData;

  if (initData) {
    const verification = verifyTelegramInitData(initData, botToken);
    if (!verification.ok) {
      return {
        ok: false,
        statusCode: 401,
        error: (verification as { ok: false; error: string }).error,
        isTelegramVerified: false,
      };
    }

    const role = resolveTelegramRole(
      verification.user.id,
      usersConfig,
      legacyAuthorizedChatId
    );
    if (!role) {
      return {
        ok: false,
        statusCode: 403,
        error: `Acceso restringido. Tu ID de Telegram (${verification.user.id}) no está autorizado. Pídele al administrador que lo agregue en Canelia → Bot de Telegram.`,
        telegramUserId: verification.user.id,
        displayName: verification.user.displayName,
        isTelegramVerified: true,
      };
    }

    const resolvedName =
      role === 'admin'
        ? usersConfig.adminName?.trim() || verification.user.displayName
        : usersConfig.mamaName?.trim() || verification.user.displayName;

    return {
      ok: true,
      statusCode: 200,
      telegramUserId: verification.user.id,
      displayName: resolvedName,
      role,
      isTelegramVerified: true,
    };
  }

  // Non-Vercel local / AI Studio preview fallback so the owner can test `/miniapp` from the browser
  const isProdVercel = Boolean(process.env.VERCEL && process.env.VERCEL_ENV === 'production');
  if (!isProdVercel) {
    const host = (req.header('x-forwarded-host') || req.header('host') || '').toLowerCase();
    const isLocalOrPreviewHost =
      host.startsWith('localhost') ||
      host.startsWith('127.0.0.1') ||
      host.includes('.run.app') ||
      host.includes('.googleusercontent.com');
    if (isLocalOrPreviewHost) {
      const requestedRole = req.header('x-preview-role') === 'mama' ? 'mama' : 'admin';
      const adminId = String(usersConfig.adminChatId || legacyAuthorizedChatId || 'preview-admin').trim();
      const mamaId = String(usersConfig.mamaChatId || 'preview-mama').trim();
      return {
        ok: true,
        statusCode: 200,
        telegramUserId: requestedRole === 'admin' ? adminId : mamaId,
        displayName:
          requestedRole === 'admin'
            ? usersConfig.adminName?.trim() || 'Admin (Vista previa)'
            : usersConfig.mamaName?.trim() || 'Mamá (Vista previa)',
        role: requestedRole,
        isTelegramVerified: false,
        isPreviewMode: true,
      };
    }
  }

  return {
    ok: false,
    statusCode: 401,
    error: 'Abre este asistente desde el botón "Asistente" dentro de @CaneliaveBot en Telegram.',
    isTelegramVerified: false,
  };
}
