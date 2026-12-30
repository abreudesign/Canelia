import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Fingerprint,
  KeyRound,
  Lock,
  ScanFace,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  AppLockConfig,
  LockDelaySeconds,
  PIN_LENGTH,
  clearAppLockConfig,
  createOrUpdatePinConfig,
  getBiometricLabel,
  getLockDelayLabel,
  isBiometricAvailable,
  isIOSDevice,
  loadAppLockConfig,
  registerBiometricCredential,
  saveAppLockConfig,
  verifyBiometricCredential,
  verifyPin,
} from '../utils/appLock';

interface SecuritySettingsPanelProps {
  onConfigChanged?: (enabled: boolean) => void;
  onLockNow?: () => void;
  onBiometricBusyChange?: (busy: boolean) => void;
}

type FlowMode =
  | 'idle'
  | 'setup_pin'
  | 'setup_confirm'
  | 'verify_for_change'
  | 'change_pin'
  | 'change_confirm'
  | 'verify_for_disable';

const DELAY_OPTIONS: LockDelaySeconds[] = [0, 60, 300];

export const SecuritySettingsPanel: React.FC<SecuritySettingsPanelProps> = ({
  onConfigChanged,
  onLockNow,
  onBiometricBusyChange,
}) => {
  const [config, setConfig] = useState<AppLockConfig | null>(() => loadAppLockConfig());
  const [bioSupported, setBioSupported] = useState(false);
  const [flow, setFlow] = useState<FlowMode>('idle');
  const [draftPin, setDraftPin] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isIOS = isIOSDevice();
  const bioLabel = getBiometricLabel();
  const BioIcon = isIOS ? ScanFace : Fingerprint;

  useEffect(() => {
    let active = true;
    isBiometricAvailable().then((available) => {
      if (active) setBioSupported(available);
    });
    return () => {
      active = false;
    };
  }, []);

  const resetFlow = () => {
    setFlow('idle');
    setDraftPin('');
    setFirstPin('');
    setErrorMsg(null);
  };

  const handlePinInputChange = (raw: string) => {
    const cleaned = raw.replace(/\D/g, '').slice(0, PIN_LENGTH);
    setErrorMsg(null);
    setDraftPin(cleaned);
  };

  const handleSubmitFlow = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (draftPin.length !== PIN_LENGTH || busy) {
      setErrorMsg(`Ingresa exactamente ${PIN_LENGTH} dígitos.`);
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (flow === 'setup_pin') {
        setFirstPin(draftPin);
        setDraftPin('');
        setFlow('setup_confirm');
        return;
      }

      if (flow === 'setup_confirm') {
        if (draftPin !== firstPin) {
          setErrorMsg('Los PIN no coinciden. Vuelve a intentarlo.');
          setDraftPin('');
          return;
        }
        const saved = await createOrUpdatePinConfig(draftPin);
        setConfig(saved);
        onConfigChanged?.(true);
        resetFlow();
        setSuccessMsg(`Bloqueo activado con PIN de ${PIN_LENGTH} dígitos.`);
        return;
      }

      if (flow === 'verify_for_change') {
        const res = await verifyPin(draftPin);
        if (!res.ok) {
          setErrorMsg(
            res.lockedUntil
              ? 'Demasiados intentos. Espera 30 segundos.'
              : 'PIN actual incorrecto.'
          );
          setDraftPin('');
          return;
        }
        setDraftPin('');
        setFlow('change_pin');
        return;
      }

      if (flow === 'change_pin') {
        setFirstPin(draftPin);
        setDraftPin('');
        setFlow('change_confirm');
        return;
      }

      if (flow === 'change_confirm') {
        if (draftPin !== firstPin) {
          setErrorMsg('Los nuevos PIN no coinciden.');
          setDraftPin('');
          return;
        }
        const saved = await createOrUpdatePinConfig(draftPin, config || undefined);
        setConfig(saved);
        onConfigChanged?.(true);
        resetFlow();
        setSuccessMsg('PIN actualizado correctamente.');
        return;
      }

      if (flow === 'verify_for_disable') {
        const res = await verifyPin(draftPin);
        if (!res.ok) {
          setErrorMsg(
            res.lockedUntil
              ? 'Demasiados intentos. Espera 30 segundos.'
              : 'PIN actual incorrecto.'
          );
          setDraftPin('');
          return;
        }
        clearAppLockConfig();
        setConfig(null);
        onConfigChanged?.(false);
        resetFlow();
        setSuccessMsg('Bloqueo desactivado en este dispositivo.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleBiometric = async () => {
    if (!config || busy) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (config.biometricEnabled) {
      const updated: AppLockConfig = {
        ...config,
        biometricEnabled: false,
        biometricCredentialId: undefined,
        updatedAt: Date.now(),
      };
      saveAppLockConfig(updated);
      setConfig(updated);
      setSuccessMsg(`${bioLabel} desactivado. Seguirá pidiendo tu PIN.`);
      return;
    }

    setBusy(true);
    onBiometricBusyChange?.(true);
    try {
      const reg = await registerBiometricCredential();
      if (!reg.ok || !reg.credentialId) {
        setErrorMsg(reg.error || `No se pudo activar ${bioLabel}.`);
        return;
      }
      const updated: AppLockConfig = {
        ...config,
        biometricEnabled: true,
        biometricCredentialId: reg.credentialId,
        updatedAt: Date.now(),
      };
      saveAppLockConfig(updated);
      setConfig(updated);
      setSuccessMsg(`¡${bioLabel} activado! Ya puedes desbloquear al instante.`);
    } finally {
      setBusy(false);
      window.setTimeout(() => onBiometricBusyChange?.(false), 600);
    }
  };

  const handleVerifyWithBioForFlow = async (target: 'change' | 'disable') => {
    if (!config?.biometricCredentialId || busy) return;
    setBusy(true);
    setErrorMsg(null);
    onBiometricBusyChange?.(true);
    try {
      const res = await verifyBiometricCredential(config.biometricCredentialId);
      if (!res.ok) {
        setErrorMsg(res.error || 'No se pudo verificar.');
        return;
      }
      if (target === 'change') {
        setDraftPin('');
        setFlow('change_pin');
      } else {
        clearAppLockConfig();
        setConfig(null);
        onConfigChanged?.(false);
        resetFlow();
        setSuccessMsg('Bloqueo desactivado en este dispositivo.');
      }
    } finally {
      setBusy(false);
      window.setTimeout(() => onBiometricBusyChange?.(false), 600);
    }
  };

  const handleSelectDelay = (seconds: LockDelaySeconds) => {
    if (!config) return;
    const updated: AppLockConfig = {
      ...config,
      lockDelaySeconds: seconds,
      updatedAt: Date.now(),
    };
    saveAppLockConfig(updated);
    setConfig(updated);
    setSuccessMsg(`Frecuencia actualizada: ${getLockDelayLabel(seconds)}.`);
  };

  const isFlowActive = flow !== 'idle';
  const flowTitle =
    flow === 'setup_pin'
      ? `Crea tu PIN de ${PIN_LENGTH} dígitos`
      : flow === 'setup_confirm'
        ? 'Confirma tu nuevo PIN'
        : flow === 'verify_for_change'
          ? 'Ingresa tu PIN actual para cambiarlo'
          : flow === 'change_pin'
            ? `Nuevo PIN de ${PIN_LENGTH} dígitos`
            : flow === 'change_confirm'
              ? 'Confirma tu nuevo PIN'
              : 'Ingresa tu PIN actual para desactivar';

  return (
    <div className="space-y-4">
      {/* Status Banner */}
      <div
        className={`p-4 rounded-xl border flex items-start gap-3 ${
          config?.enabled
            ? 'bg-emerald-950/35 border-emerald-500/40'
            : 'bg-amber-950/30 border-amber-500/35'
        }`}
      >
        <div
          className={`p-2 rounded-lg shrink-0 ${
            config?.enabled
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'bg-amber-500/20 text-amber-300'
          }`}
        >
          {config?.enabled ? (
            <ShieldCheck className="w-5 h-5" />
          ) : (
            <Lock className="w-5 h-5" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <span
            className={`block font-bold text-sm ${
              config?.enabled ? 'text-emerald-200' : 'text-amber-200'
            }`}
          >
            {config?.enabled
              ? 'Bloqueo de App Activado'
              : 'Bloqueo de App Desactivado'}
          </span>
          <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
            {config?.enabled
              ? `Este dispositivo pedirá tu PIN de ${PIN_LENGTH} dígitos${config.biometricEnabled ? ` o ${bioLabel}` : ''} según tu frecuencia.`
              : `Protege el acceso en tu iPhone o computadora con un PIN de ${PIN_LENGTH} dígitos${bioSupported ? ` y ${bioLabel}` : ''}.`}
          </p>
        </div>
      </div>

      {/* Feedback messages */}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-200 flex items-center gap-2 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-200 flex items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Active PIN Input Sub-flow */}
      {isFlowActive && (
        <div className="p-4 rounded-xl bg-[#1a1e28] border border-[#F8801D]/40 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-sm text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#F8801D]" />
              {flowTitle}
            </span>
            <button
              type="button"
              onClick={resetFlow}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              maxLength={PIN_LENGTH}
              value={draftPin}
              onChange={(e) => handlePinInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmitFlow();
                }
              }}
              placeholder="•••••"
              autoFocus
              className="flex-1 px-4 py-2.5 text-center tracking-[0.55em] text-lg font-bold bg-[#0f121a] border border-[#353d54] rounded-xl text-white placeholder-slate-500 focus:outline-hidden focus:border-[#F8801D]"
            />
            <button
              type="button"
              disabled={draftPin.length !== PIN_LENGTH || busy}
              onClick={() => void handleSubmitFlow()}
              className="px-4 py-2.5 rounded-xl bg-[#F8801D] hover:bg-[#e57315] text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
            >
              {flow === 'setup_pin' || flow === 'change_pin' ? 'Siguiente' : 'Confirmar'}
            </button>
          </div>

          {(flow === 'verify_for_change' || flow === 'verify_for_disable') &&
            config?.biometricEnabled &&
            bioSupported && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void handleVerifyWithBioForFlow(
                    flow === 'verify_for_change' ? 'change' : 'disable'
                  )
                }
                className="w-full py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 text-amber-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <BioIcon className="w-4 h-4 text-[#F8801D]" />
                <span>O verificar con {bioLabel}</span>
              </button>
            )}
        </div>
      )}

      {/* When NOT enabled yet */}
      {!config?.enabled && !isFlowActive && (
        <div className="p-4 rounded-xl bg-[#1a1e28] border border-[#292f42] space-y-3">
          <div className="text-xs text-slate-300 space-y-1.5 leading-relaxed">
            <p>
              Ideal para tu <strong>PWA en iPhone</strong>: cada vez que abras o vuelvas a la app, te pedirá tu PIN de {PIN_LENGTH} dígitos{bioSupported ? ` o ${bioLabel}` : ''}.
            </p>
            <p className="text-[11px] text-slate-400">
              Nota: el bloqueo es local en cada dispositivo y no afecta el bot de Telegram ni la Mini App.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setSuccessMsg(null);
              setDraftPin('');
              setFlow('setup_pin');
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-[#F8801D] hover:bg-[#e57315] text-slate-950 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Lock className="w-4 h-4" />
            <span>Crear PIN de {PIN_LENGTH} dígitos</span>
          </button>
        </div>
      )}

      {/* When ENABLED */}
      {config?.enabled && !isFlowActive && (
        <div className="space-y-3">
          {/* Face ID / Biometric toggle */}
          <div className="p-4 rounded-xl bg-[#1a1e28] border border-[#292f42] flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="p-2 rounded-lg bg-[#0f121a] border border-[#292f42] text-[#F8801D] shrink-0">
                <BioIcon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="font-bold text-slate-100 block text-xs">
                  {bioLabel}
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5 leading-snug">
                  {bioSupported
                    ? config.biometricEnabled
                      ? 'Activo: desbloquea al instante con tu rostro o huella.'
                      : `Permite desbloquear con ${bioLabel} además del PIN.`
                    : 'Disponible en Safari/PWA en iPhone, iPad o dispositivos con biometría.'}
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={!bioSupported || busy}
              onClick={() => void handleToggleBiometric()}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                config.biometricEnabled
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/30'
                  : 'bg-[#F8801D]/15 border-[#F8801D]/45 text-amber-200 hover:bg-[#F8801D]/25'
              }`}
            >
              {config.biometricEnabled ? 'Activo' : 'Activar'}
            </button>
          </div>

          {/* Lock frequency */}
          <div className="p-4 rounded-xl bg-[#1a1e28] border border-[#292f42] space-y-2.5">
            <span className="font-bold text-slate-100 text-xs flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#F8801D]" />
              ¿Cuándo pedir bloqueo?
            </span>
            <div className="grid grid-cols-3 gap-2">
              {DELAY_OPTIONS.map((opt) => {
                const selected = config.lockDelaySeconds === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => handleSelectDelay(opt)}
                    className={`py-2 px-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#F8801D]/20 border-[#F8801D] text-amber-200'
                        : 'bg-[#0f121a] border-[#292f42] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {getLockDelayLabel(opt)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {onLockNow && (
              <button
                type="button"
                onClick={onLockNow}
                className="py-2.5 px-3 rounded-xl bg-[#F8801D]/15 border border-[#F8801D]/40 text-amber-200 hover:bg-[#F8801D]/25 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Bloquear ahora</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setSuccessMsg(null);
                setDraftPin('');
                setFlow('verify_for_change');
              }}
              className="py-2.5 px-3 rounded-xl bg-[#1a1e28] border border-[#292f42] text-slate-200 hover:bg-[#232938] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Cambiar PIN</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setSuccessMsg(null);
                setDraftPin('');
                setFlow('verify_for_disable');
              }}
              className="py-2.5 px-3 rounded-xl bg-rose-950/30 border border-rose-500/35 text-rose-300 hover:bg-rose-950/50 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Desactivar</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
