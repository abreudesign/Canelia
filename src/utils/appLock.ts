export type LockDelaySeconds = 0 | 60 | 300;

export interface AppLockConfig {
  enabled: boolean;
  pinHash: string;
  pinSalt: string;
  biometricEnabled: boolean;
  biometricCredentialId?: string;
  lockDelaySeconds: LockDelaySeconds;
  failedAttempts?: number;
  lockedUntil?: number;
  updatedAt: number;
}

const STORAGE_KEY = 'canelia_app_lock_v1';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 30_000;
export const PIN_LENGTH = 5;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLength));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function generateRandomHex(byteCount = 16): string {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function hashPin(pin: string, salt: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`canelia-lock:${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function loadAppLockConfig(): AppLockConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppLockConfig>;
    if (!parsed || typeof parsed.enabled !== 'boolean' || !parsed.pinHash || !parsed.pinSalt) {
      return null;
    }
    const validDelay: LockDelaySeconds =
      parsed.lockDelaySeconds === 60 || parsed.lockDelaySeconds === 300
        ? parsed.lockDelaySeconds
        : 0;
    return {
      enabled: parsed.enabled,
      pinHash: parsed.pinHash,
      pinSalt: parsed.pinSalt,
      biometricEnabled: Boolean(parsed.biometricEnabled && parsed.biometricCredentialId),
      biometricCredentialId: parsed.biometricCredentialId,
      lockDelaySeconds: validDelay,
      failedAttempts: typeof parsed.failedAttempts === 'number' ? parsed.failedAttempts : 0,
      lockedUntil: typeof parsed.lockedUntil === 'number' ? parsed.lockedUntil : 0,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function isAppLockEnabled(): boolean {
  const cfg = loadAppLockConfig();
  return Boolean(cfg && cfg.enabled && cfg.pinHash && cfg.pinSalt);
}

export function saveAppLockConfig(config: AppLockConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAppLockConfig(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function createOrUpdatePinConfig(
  pin: string,
  existing?: Partial<AppLockConfig>
): Promise<AppLockConfig> {
  if (!/^\d{5}$/.test(pin)) {
    throw new Error('El PIN debe tener exactamente 5 dígitos.');
  }
  const salt = generateRandomHex(16);
  const pinHash = await hashPin(pin, salt);
  const next: AppLockConfig = {
    enabled: true,
    pinHash,
    pinSalt: salt,
    biometricEnabled: Boolean(existing?.biometricEnabled && existing?.biometricCredentialId),
    biometricCredentialId: existing?.biometricCredentialId,
    lockDelaySeconds:
      existing?.lockDelaySeconds === 60 || existing?.lockDelaySeconds === 300
        ? existing.lockDelaySeconds
        : 0,
    failedAttempts: 0,
    lockedUntil: 0,
    updatedAt: Date.now(),
  };
  saveAppLockConfig(next);
  return next;
}

export async function verifyPin(
  pin: string
): Promise<{ ok: boolean; remainingAttempts?: number; lockedUntil?: number }> {
  const cfg = loadAppLockConfig();
  if (!cfg || !cfg.enabled) {
    return { ok: true };
  }

  const now = Date.now();
  if (cfg.lockedUntil && cfg.lockedUntil > now) {
    return { ok: false, remainingAttempts: 0, lockedUntil: cfg.lockedUntil };
  }

  const candidateHash = await hashPin(pin, cfg.pinSalt);
  if (candidateHash === cfg.pinHash) {
    if (cfg.failedAttempts || cfg.lockedUntil) {
      saveAppLockConfig({ ...cfg, failedAttempts: 0, lockedUntil: 0 });
    }
    return { ok: true };
  }

  const nextAttempts = (cfg.failedAttempts || 0) + 1;
  if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
    const lockedUntil = now + LOCKOUT_DURATION_MS;
    saveAppLockConfig({ ...cfg, failedAttempts: 0, lockedUntil });
    return { ok: false, remainingAttempts: 0, lockedUntil };
  }

  saveAppLockConfig({ ...cfg, failedAttempts: nextAttempts, lockedUntil: 0 });
  return { ok: false, remainingAttempts: MAX_FAILED_ATTEMPTS - nextAttempts };
}

export function getLockoutRemainingMs(): number {
  const cfg = loadAppLockConfig();
  if (!cfg?.lockedUntil) return 0;
  return Math.max(0, cfg.lockedUntil - Date.now());
}

export async function isBiometricAvailable(): Promise<boolean> {
  try {
    if (
      typeof window === 'undefined' ||
      !window.isSecureContext ||
      !window.PublicKeyCredential ||
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
    ) {
      return false;
    }
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function getBiometricLabel(): string {
  return isIOSDevice() ? 'Face ID' : 'Biometría / Huella';
}

function mapWebAuthnError(err: unknown, context: 'register' | 'verify'): {
  message: string;
  cancelled: boolean;
} {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return {
      message:
        context === 'register'
          ? 'No se completó el registro biométrico. Puedes volver a intentarlo.'
          : 'Verificación cancelada. Usa tu PIN de 5 dígitos.',
      cancelled: true,
    };
  }
  if (name === 'SecurityError') {
    return {
      message: 'El dominio actual no permite Face ID (requiere HTTPS válido).',
      cancelled: false,
    };
  }
  if (name === 'NotSupportedError') {
    return {
      message: 'Este navegador no soporta biometría / Face ID aquí.',
      cancelled: false,
    };
  }
  if (name === 'InvalidStateError') {
    return {
      message: 'Ya existe una llave registrada en este dispositivo.',
      cancelled: false,
    };
  }
  return {
    message:
      context === 'register'
        ? 'No se pudo activar Face ID en este dispositivo.'
        : 'No se pudo verificar Face ID. Usa tu PIN de 5 dígitos.',
    cancelled: false,
  };
}

export async function registerBiometricCredential(): Promise<{
  ok: boolean;
  credentialId?: string;
  error?: string;
}> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    return { ok: false, error: 'Tu navegador no soporta Face ID / WebAuthn.' };
  }

  try {
    const challenge = new Uint8Array(32);
    const userId = new Uint8Array(16);
    crypto.getRandomValues(challenge);
    crypto.getRandomValues(userId);

    const credential = (await navigator.credentials.create({
      publicKey: {
        rp: {
          name: 'Canelia',
          id: window.location.hostname,
        },
        user: {
          id: userId,
          name: 'canelia-owner',
          displayName: 'Propietario Canelia',
        },
        challenge,
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60_000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!credential || !credential.rawId) {
      return { ok: false, error: 'No se recibió la credencial biométrica.' };
    }

    const credentialId = bytesToBase64Url(new Uint8Array(credential.rawId));
    return { ok: true, credentialId };
  } catch (err) {
    const mapped = mapWebAuthnError(err, 'register');
    return { ok: false, error: mapped.message };
  }
}

export async function verifyBiometricCredential(credentialId: string): Promise<{
  ok: boolean;
  cancelled?: boolean;
  error?: string;
}> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    return { ok: false, error: 'Biometría no disponible en este navegador.' };
  }

  try {
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            id: base64UrlToBytes(credentialId),
            type: 'public-key',
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    });

    if (!assertion) {
      return { ok: false, cancelled: true, error: 'Verificación cancelada.' };
    }

    const cfg = loadAppLockConfig();
    if (cfg && (cfg.failedAttempts || cfg.lockedUntil)) {
      saveAppLockConfig({ ...cfg, failedAttempts: 0, lockedUntil: 0 });
    }

    return { ok: true };
  } catch (err) {
    const mapped = mapWebAuthnError(err, 'verify');
    return { ok: false, cancelled: mapped.cancelled, error: mapped.message };
  }
}

export function getLockDelayLabel(seconds: LockDelaySeconds): string {
  if (seconds === 0) return 'Siempre al entrar';
  if (seconds === 60) return 'Tras 1 minuto';
  return 'Tras 5 minutos';
}
