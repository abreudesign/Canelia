import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Delete,
  Fingerprint,
  HelpCircle,
  Lock,
  ScanFace,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  PIN_LENGTH,
  getBiometricLabel,
  getLockoutRemainingMs,
  isBiometricAvailable,
  isIOSDevice,
  loadAppLockConfig,
  verifyBiometricCredential,
  verifyPin,
} from '../utils/appLock';

interface AppLockScreenProps {
  onUnlock: () => void;
  onBiometricBusyChange?: (busy: boolean) => void;
}

const KEYPAD_ROWS: Array<Array<'1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'bio' | '0' | 'del'>> = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['bio', '0', 'del'],
];

export const AppLockScreen: React.FC<AppLockScreenProps> = ({
  onUnlock,
  onBiometricBusyChange,
}) => {
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isUnlockedAnim, setIsUnlockedAnim] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const [lockoutSec, setLockoutSec] = useState(() => Math.ceil(getLockoutRemainingMs() / 1000));
  const [showHelp, setShowHelp] = useState(false);
  const [canUseBiometric, setCanUseBiometric] = useState(false);
  const [credentialId, setCredentialId] = useState<string | null>(null);
  const [biometricLoading, setBiometricLoading] = useState(false);
  const autoTriedRef = useRef(false);
  const verifyingRef = useRef(false);

  const isIOS = isIOSDevice();
  const biometricLabel = getBiometricLabel();
  const BioIcon = isIOS ? ScanFace : Fingerprint;

  const triggerSuccessUnlock = useCallback(() => {
    setErrorMsg(null);
    setIsUnlockedAnim(true);
    navigator.vibrate?.([12, 30, 12]);
    window.setTimeout(() => {
      onUnlock();
    }, 220);
  }, [onUnlock]);

  const handleBiometricUnlock = useCallback(
    async (silentIfCancelled = false) => {
      if (!credentialId || biometricLoading || isUnlockedAnim) return;
      setBiometricLoading(true);
      setErrorMsg(null);
      onBiometricBusyChange?.(true);
      try {
        const result = await verifyBiometricCredential(credentialId);
        if (result.ok) {
          triggerSuccessUnlock();
          return;
        }
        if (!silentIfCancelled && result.error) {
          setErrorMsg(result.error);
        }
      } finally {
        setBiometricLoading(false);
        // Keep brief grace window so iOS Face ID sheet dismissal doesn't re-lock
        window.setTimeout(() => {
          onBiometricBusyChange?.(false);
        }, 600);
      }
    },
    [credentialId, biometricLoading, isUnlockedAnim, onBiometricBusyChange, triggerSuccessUnlock]
  );

  // Load biometric availability and credential on mount
  useEffect(() => {
    let active = true;
    const cfg = loadAppLockConfig();
    if (!cfg || !cfg.enabled) {
      onUnlock();
      return;
    }
    if (cfg.biometricEnabled && cfg.biometricCredentialId) {
      isBiometricAvailable().then((available) => {
        if (!active) return;
        if (available) {
          setCredentialId(cfg.biometricCredentialId || null);
          setCanUseBiometric(true);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [onUnlock]);

  // Soft automatic biometric trigger once ready (if not locked out)
  useEffect(() => {
    if (!canUseBiometric || !credentialId || autoTriedRef.current || lockoutSec > 0) return;
    autoTriedRef.current = true;
    const timer = window.setTimeout(() => {
      void handleBiometricUnlock(true);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [canUseBiometric, credentialId, lockoutSec, handleBiometricUnlock]);

  // Lockout countdown timer
  useEffect(() => {
    if (lockoutSec <= 0) return;
    const id = window.setInterval(() => {
      const remaining = Math.ceil(getLockoutRemainingMs() / 1000);
      setLockoutSec(remaining);
      if (remaining <= 0) {
        setErrorMsg(null);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [lockoutSec]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (verifyingRef.current || candidate.length !== PIN_LENGTH || isUnlockedAnim) return;
      verifyingRef.current = true;
      setIsVerifying(true);
      try {
        const result = await verifyPin(candidate);
        if (result.ok) {
          triggerSuccessUnlock();
          return;
        }
        navigator.vibrate?.([35, 45, 35]);
        setShakeKey((prev) => prev + 1);
        setPin('');
        if (result.lockedUntil && result.lockedUntil > Date.now()) {
          const secs = Math.max(1, Math.ceil((result.lockedUntil - Date.now()) / 1000));
          setLockoutSec(secs);
          setErrorMsg(`Demasiados intentos. Espera ${secs}s para reintentar.`);
        } else {
          const left = result.remainingAttempts ?? 0;
          setErrorMsg(
            left > 0
              ? `PIN incorrecto · quedan ${left} ${left === 1 ? 'intento' : 'intentos'}`
              : 'PIN incorrecto'
          );
        }
      } finally {
        verifyingRef.current = false;
        setIsVerifying(false);
      }
    },
    [isUnlockedAnim, triggerSuccessUnlock]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (lockoutSec > 0 || isVerifying || isUnlockedAnim) return;
      if (pin.length >= PIN_LENGTH) return;
      navigator.vibrate?.(10);
      setErrorMsg(null);
      const nextPin = pin + digit;
      setPin(nextPin);
      if (nextPin.length === PIN_LENGTH) {
        void submitPin(nextPin);
      }
    },
    [lockoutSec, isVerifying, isUnlockedAnim, pin, submitPin]
  );

  const handleDelete = useCallback(() => {
    if (lockoutSec > 0 || isVerifying || isUnlockedAnim) return;
    if (!pin.length) return;
    navigator.vibrate?.(8);
    setErrorMsg(null);
    setPin((prev) => prev.slice(0, -1));
  }, [lockoutSec, isVerifying, isUnlockedAnim, pin.length]);

  // Desktop keyboard support
  useEffect(() => {
    if (showHelp) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleDelete();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showHelp, handleDigit, handleDelete]);

  const isDisabled = lockoutSec > 0 || isVerifying || isUnlockedAnim;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: isUnlockedAnim ? 0 : 1, scale: isUnlockedAnim ? 1.03 : 1 }}
      transition={{ duration: 0.22 }}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-between bg-[#040508] text-white select-none overflow-hidden px-6"
      style={{
        paddingTop: 'max(env(safe-area-inset-top), 2.25rem)',
        paddingBottom: 'max(env(safe-area-inset-bottom), 1.75rem)',
      }}
    >
      {/* Subtle warm ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[520px] h-[340px] rounded-full bg-[#F8801D]/12 blur-[110px]" />
        <div className="absolute -bottom-32 left-1/2 -translate-x-1/2 w-[420px] h-[260px] rounded-full bg-amber-600/10 blur-[100px]" />
      </div>

      {/* Top brand & lock badge */}
      <div className="relative z-10 flex flex-col items-center pt-4">
        <img
          src="/logo-canelia-white.png"
          alt="Canelia"
          className="h-9 sm:h-10 w-auto object-contain opacity-95 mb-7"
          draggable={false}
        />

        <div
          className={`w-12 h-12 rounded-2xl border flex items-center justify-center mb-4 transition-colors duration-200 ${
            isUnlockedAnim
              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
              : 'bg-[#151821]/90 border-[#292f42] text-[#F8801D]'
          }`}
        >
          {isUnlockedAnim ? (
            <ShieldCheck className="w-6 h-6" />
          ) : (
            <Lock className="w-5 h-5" />
          )}
        </div>

        <h1 className="text-lg font-bold tracking-tight text-white">
          {isUnlockedAnim ? 'Acceso concedido' : 'Ingresa tu PIN'}
        </h1>
        <p className="text-xs text-slate-400 mt-1 text-center">
          {canUseBiometric
            ? `PIN de ${PIN_LENGTH} dígitos o ${biometricLabel}`
            : `Código de ${PIN_LENGTH} dígitos para continuar`}
        </p>

        {/* 5-digit PIN indicator dots */}
        <motion.div
          key={shakeKey}
          animate={shakeKey > 0 ? { x: [0, -10, 10, -7, 7, -3, 3, 0] } : { x: 0 }}
          transition={{ duration: 0.36 }}
          className="flex items-center justify-center gap-4 mt-7"
          aria-label={`Dígitos ingresados: ${pin.length} de ${PIN_LENGTH}`}
        >
          {Array.from({ length: PIN_LENGTH }).map((_, index) => {
            const filled = index < pin.length;
            return (
              <motion.span
                key={index}
                animate={{
                  scale: filled ? 1.15 : 1,
                }}
                transition={{ duration: 0.14 }}
                className={`w-3.5 h-3.5 rounded-full border-2 transition-all duration-150 ${
                  isUnlockedAnim
                    ? 'bg-emerald-400 border-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.7)]'
                    : filled
                      ? 'bg-[#F8801D] border-[#F8801D] shadow-[0_0_12px_rgba(248,128,29,0.65)]'
                      : errorMsg
                        ? 'border-rose-400/70 bg-transparent'
                        : 'border-slate-600 bg-transparent'
                }`}
              />
            );
          })}
        </motion.div>

        {/* Status / error feedback line */}
        <div className="h-6 mt-4 flex items-center justify-center">
          <AnimatePresence mode="wait">
            {lockoutSec > 0 ? (
              <motion.span
                key="lockout"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="text-xs font-medium text-rose-300"
              >
                Bloqueado temporalmente · espera {lockoutSec}s
              </motion.span>
            ) : errorMsg ? (
              <motion.span
                key={errorMsg}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="text-xs font-medium text-rose-400 text-center"
              >
                {errorMsg}
              </motion.span>
            ) : biometricLoading ? (
              <motion.span
                key="bio-wait"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="text-xs font-medium text-amber-300"
              >
                Verificando {biometricLabel}...
              </motion.span>
            ) : null}
          </AnimatePresence>
        </div>
      </div>

      {/* Center / Bottom numeric keypad */}
      <div className="relative z-10 w-full max-w-[296px] flex flex-col items-center gap-5">
        {canUseBiometric && (
          <button
            type="button"
            disabled={biometricLoading || lockoutSec > 0 || isUnlockedAnim}
            onClick={() => void handleBiometricUnlock(false)}
            className="w-full py-2.5 px-4 rounded-xl bg-[#151821] border border-[#292f42] hover:border-[#F8801D]/60 active:scale-[0.98] text-xs font-semibold text-amber-300 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            <BioIcon className="w-4 h-4 text-[#F8801D]" />
            <span>Desbloquear con {biometricLabel}</span>
          </button>
        )}

        <div className="grid grid-cols-3 gap-x-6 gap-y-4 w-full place-items-center">
          {KEYPAD_ROWS.flat().map((key) => {
            if (key === 'bio') {
              if (!canUseBiometric) {
                return <div key="spacer" className="w-[74px] h-[74px]" aria-hidden="true" />;
              }
              return (
                <button
                  key="bio"
                  type="button"
                  disabled={biometricLoading || lockoutSec > 0 || isUnlockedAnim}
                  onClick={() => void handleBiometricUnlock(false)}
                  aria-label={`Desbloquear con ${biometricLabel}`}
                  className="w-[74px] h-[74px] rounded-full flex items-center justify-center text-[#F8801D] bg-[#151821]/70 border border-[#292f42] hover:bg-[#1e2330] active:scale-95 transition-all cursor-pointer disabled:opacity-40"
                >
                  <BioIcon className="w-7 h-7" />
                </button>
              );
            }

            if (key === 'del') {
              return (
                <button
                  key="del"
                  type="button"
                  disabled={isDisabled || pin.length === 0}
                  onClick={handleDelete}
                  aria-label="Borrar último dígito"
                  className="w-[74px] h-[74px] rounded-full flex items-center justify-center text-slate-300 hover:bg-white/[0.06] active:scale-95 transition-all cursor-pointer disabled:opacity-30"
                >
                  <Delete className="w-6 h-6" />
                </button>
              );
            }

            return (
              <button
                key={key}
                type="button"
                disabled={isDisabled}
                onClick={() => handleDigit(key)}
                className="w-[74px] h-[74px] rounded-full flex items-center justify-center text-2xl font-semibold text-white bg-[#151821]/85 border border-white/[0.08] hover:bg-[#1f2433] active:bg-[#F8801D]/25 active:border-[#F8801D]/60 active:scale-95 transition-all cursor-pointer disabled:opacity-40"
              >
                {key}
              </button>
            );
          })}
        </div>

        {/* Forgot PIN help link */}
        <button
          type="button"
          onClick={() => setShowHelp(true)}
          className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-300 transition-colors cursor-pointer pt-1"
        >
          <HelpCircle className="w-3.5 h-3.5" />
          <span>¿Olvidaste tu PIN?</span>
        </button>
      </div>

      {/* Help modal */}
      <AnimatePresence>
        {showHelp && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-xs flex items-center justify-center p-5"
            onClick={() => setShowHelp(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-[#151821] border border-[#292f42] p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white">Recuperar acceso</h2>
                <button
                  type="button"
                  onClick={() => setShowHelp(false)}
                  aria-label="Cerrar ayuda"
                  className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Por seguridad, tu PIN de {PIN_LENGTH} dígitos se guarda únicamente cifrado en este dispositivo (no se envía a la nube).
              </p>
              <ul className="text-xs text-slate-300 space-y-2 list-disc pl-4 leading-relaxed">
                {canUseBiometric && (
                  <li>
                    Desbloquea con <strong>{biometricLabel}</strong> y luego cambia tu PIN en <strong>Configuración → Seguridad</strong>.
                  </li>
                )}
                <li>
                  Si no tienes {biometricLabel} activo, borra los datos del sitio en Safari (o elimina y vuelve a agregar la app al inicio). Tus ventas e historial en la nube <strong>no se borran</strong>.
                </li>
              </ul>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="w-full py-2.5 rounded-xl bg-[#F8801D] hover:bg-[#e37215] text-slate-950 font-bold text-xs cursor-pointer transition-colors"
              >
                Entendido
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
