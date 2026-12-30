import React, { useState } from 'react';
import { 
  Cloud, 
  CloudCheck, 
  CloudOff, 
  RefreshCw, 
  Smartphone, 
  Lock, 
  Mail, 
  LogOut, 
  CheckCircle2, 
  AlertCircle, 
  AlertTriangle,
  X, 
  Copy, 
  ArrowUpCircle,
  ExternalLink,
  Sparkles
} from 'lucide-react';
import { 
  auth, 
  googleProvider, 
  signInWithPopup, 
  signInWithRedirect,
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut,
  signInAnonymously,
  User 
} from '../firebase';
import { Sale } from '../types';
import { bulkUploadSalesToCloud } from '../utils/cloudSync';
import { getDeletedSaleIds } from '../utils/storage';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface CloudSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  cloudSyncStatus: 'synced' | 'syncing' | 'offline' | 'disconnected' | 'quota-exhausted';
  salesCount: number;
  localSales: Sale[];
  onForceSync: () => void;
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  cloudSyncStatus,
  salesCount,
  localSales,
  onForceSync
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isUploadingLocal, setIsUploadingLocal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  if (!isOpen) return null;

  const appUrl = window.location.href;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(appUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleGoogleLogin = async () => {
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setSuccessMsg('¡Sesión iniciada con éxito! Tus datos ahora se sincronizan en la nube.');
    } catch (err: any) {
      console.error('Google login error:', err);
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/cancelled-popup-request') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr: any) {
          setErrorMsg(redirectErr?.message || 'El navegador bloqueó el inicio de sesión con Google.');
        }
      } else if (err.code === 'auth/popup-closed-by-user') {
        setErrorMsg('La ventana de inicio de sesión fue cerrada.');
      } else if (err.code === 'auth/operation-not-allowed') {
        setErrorMsg('El proveedor de Google no está habilitado en Firebase.');
      } else {
        setErrorMsg(err.message || 'Error al iniciar sesión con Google.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setErrorMsg('Por favor ingresa tu correo y contraseña.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (isRegistering) {
        await createUserWithEmailAndPassword(auth, email, password);
        setSuccessMsg('¡Cuenta creada y conectada exitosamente!');
      } else {
        await signInWithEmailAndPassword(auth, email, password);
        setSuccessMsg('¡Bienvenido! Sesión iniciada correctamente.');
      }
    } catch (err: any) {
      console.error('Email auth error:', err);
      if (err.code === 'auth/operation-not-allowed') {
        setErrorMsg('El acceso con correo/contraseña está desactivado en Firebase. Usa "Continuar con cuenta de Google".');
      } else if (err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        setErrorMsg('Correo o contraseña incorrectos.');
      } else if (err.code === 'auth/email-already-in-use') {
        setErrorMsg('Este correo ya tiene una cuenta. Elige "Iniciar Sesión".');
      } else if (err.code === 'auth/weak-password') {
        setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
      } else {
        setErrorMsg(err.message || 'Error en la autenticación.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAnonymousAuth = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await signInAnonymously(auth);
      setSuccessMsg('¡Conectado a la nube en modo rápido!');
    } catch (err: any) {
      if (err?.code === 'auth/operation-not-allowed') {
        setErrorMsg('El acceso como invitado está desactivado en Firebase. Usa "Continuar con cuenta de Google".');
      } else {
        setErrorMsg(err.message || 'Error al conectar.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    setLoading(true);
    try {
      await signOut(auth);
      setSuccessMsg('Has cerrado sesión en la nube.');
    } catch (err: any) {
      setErrorMsg('Error al cerrar sesión.');
    } finally {
      setLoading(false);
    }
  };

  const handleUploadLocalToCloud = async () => {
    if (!currentUser) return;
    setIsUploadingLocal(true);
    setErrorMsg(null);
    try {
      const deletedSaleIds = getDeletedSaleIds();
      const validSales = localSales.filter((s) => !deletedSaleIds.has(s.id));
      const count = await bulkUploadSalesToCloud(validSales, currentUser.uid);
      setSuccessMsg(`¡${count} ventas locales han sido respaldadas y subidas a la nube!`);
      onForceSync();
    } catch (err: any) {
      setErrorMsg('Error al subir ventas a la nube: ' + err.message);
    } finally {
      setIsUploadingLocal(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-slate-900/70 backdrop-blur-xs overscroll-contain">
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg max-h-[92dvh] overflow-hidden flex flex-col outline-hidden"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-4 py-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 bg-linear-to-r from-amber-500/10 via-orange-500/5 to-transparent">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 shrink-0">
              <Cloud className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h3 id={titleId} className="font-bold text-base sm:text-lg text-slate-800 dark:text-slate-100 truncate">
                Sincronización en la Nube
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-300">
                Conecta tu celular y computadora para compartir tus ventas en vivo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-300 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 p-4 sm:p-6 overflow-y-auto space-y-6">
          {/* Status Banner */}
          <div className={`p-4 rounded-xl border flex items-start gap-3.5 ${
            currentUser || cloudSyncStatus === 'synced'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-300' 
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-300'
          }`}>
            {currentUser || cloudSyncStatus === 'synced' ? (
              <CloudCheck className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <CloudOff className="w-6 h-6 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 text-sm">
              <div className="font-semibold flex items-center justify-between">
                <span>{currentUser || cloudSyncStatus === 'synced' ? 'Conectado a la Nube (Firebase)' : 'Desconectado de la Nube'}</span>
                {(currentUser || cloudSyncStatus === 'synced') && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200 font-medium">
                    En Vivo
                  </span>
                )}
              </div>
              <p className="text-xs mt-1 opacity-90">
                {currentUser 
                  ? `Sesión activa: ${currentUser.email || 'Usuario Conectado'} • ${salesCount} ventas sincronizadas.`
                  : cloudSyncStatus === 'synced'
                  ? `Sincronización automática activa • ${salesCount} ventas en tiempo real.`
                  : 'Inicia sesión para que cualquier venta que registres aparezca al instante en tu teléfono y viceversa.'}
              </p>
            </div>
          </div>

          {/* Messages */}
          {cloudSyncStatus === 'quota-exhausted' && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-1.5">
              <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Cuota Diaria de Firestore Alcanzada</span>
              </div>
              <p className="text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-300/90">
                Google Cloud ha alcanzado el límite diario de operaciones gratuitas (20.000 escrituras).
                <strong className="font-semibold block mt-0.5 text-amber-900 dark:text-amber-100">
                  ¡No te preocupes! Todos tus datos están 100% guardados y seguros en este navegador (LocalStorage).
                </strong>
              </p>
              <p className="text-[10px] text-amber-700/80 dark:text-amber-400/80">
                Las operaciones de escritura en la nube se reanudarán automáticamente cuando se restablezca el límite diario.
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {currentUser ? (
            /* Logged in state */
            <div className="space-y-4">
              {/* How to access on phone guide */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 space-y-3">
                <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-semibold text-sm">
                  <Smartphone className="w-4 h-4 text-amber-500" />
                  <span>¿Cómo abrir esta app en tu celular?</span>
                </div>
                <ol className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 list-decimal list-inside">
                  <li>Copia el enlace de abajo o envíatelo por WhatsApp.</li>
                  <li>Ábrelo en Chrome o Safari en tu teléfono.</li>
                  <li>Inicia sesión con la misma cuenta: <strong className="text-slate-800 dark:text-slate-200">{currentUser.email || 'tu cuenta'}</strong>.</li>
                  <li>¡Listo! Podrás registrar ventas desde la calle o la cocina en tiempo real.</li>
                </ol>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    readOnly
                    value={appUrl}
                    className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 select-all font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="flex items-center gap-1.5 px-3 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg transition-colors shrink-0"
                  >
                    {copiedLink ? <CheckCircle2 className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedLink ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
              </div>

              {/* Upload local sales button if needed */}
              {localSales.length > 0 && (
                <div className="p-4 rounded-xl bg-amber-500/5 border border-amber-500/20 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Subir ventas de este equipo a la nube
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Tienes {localSales.length} ventas guardadas en este dispositivo.
                      </p>
                    </div>
                    <button
                      onClick={handleUploadLocalToCloud}
                      disabled={isUploadingLocal}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors"
                    >
                      <ArrowUpCircle className={`w-4 h-4 ${isUploadingLocal ? 'animate-spin' : ''}`} />
                      <span>{isUploadingLocal ? 'Subiendo...' : 'Respaldar en Nube'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={onForceSync}
                  className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 hover:text-amber-600 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sincronizar ahora</span>
                </button>

                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg font-medium transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Cerrar Sesión</span>
                </button>
              </div>
            </div>
          ) : (
            /* Not logged in: Show Login Options */
            <div className="space-y-4">
              {/* Google Button */}
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading}
                className="w-full flex items-center justify-center gap-3 py-2.5 px-4 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 font-semibold text-sm hover:bg-slate-50 dark:hover:bg-slate-700/50 shadow-xs transition-colors disabled:opacity-60"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>Continuar con cuenta de Google</span>
              </button>

              <div className="relative flex items-center justify-center my-3">
                <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
                <span className="bg-white dark:bg-slate-900 px-3 text-xs text-slate-400 font-medium uppercase tracking-wider">
                  O con Correo y Contraseña
                </span>
              </div>

              {/* Email Form */}
              <form onSubmit={handleEmailAuth} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Correo Electrónico
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="email"
                      required
                      placeholder="ejemplo@tortas.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Contraseña
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="password"
                      required
                      placeholder="Mínimo 6 caracteres"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setIsRegistering(!isRegistering)}
                    className="text-xs text-amber-600 dark:text-amber-400 hover:underline font-medium"
                  >
                    {isRegistering ? '¿Ya tienes cuenta? Inicia sesión' : '¿No tienes cuenta? Regístrate'}
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white font-semibold text-xs rounded-lg shadow-xs transition-colors disabled:opacity-50"
                  >
                    {loading ? 'Cargando...' : isRegistering ? 'Crear Cuenta' : 'Iniciar Sesión'}
                  </button>
                </div>
              </form>

              {/* Fast Guest Access */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleAnonymousAuth}
                  disabled={loading}
                  className="w-full py-2 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors text-center"
                >
                  ⚡ Conexión rápida como invitado (para probar en este momento)
                </button>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
