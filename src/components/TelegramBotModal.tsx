import React, { useState, useEffect } from 'react';
import { 
  X, 
  Send, 
  Bot, 
  CheckCircle2, 
  AlertCircle, 
  ExternalLink, 
  Sparkles, 
  ShieldCheck, 
  Play, 
  RefreshCw, 
  MessageSquare,
  KeyRound,
  Check,
  Cloud,
  Server,
  Globe,
  Camera,
  Receipt,
  Copy,
  Users
} from 'lucide-react';
import { AddOn, ProductCatalogItem, Recipe, Sale } from '../types';
import { 
  TelegramBotConfig, 
  testTelegramBot, 
  saveTelegramConfig, 
  syncTelegramConfigToBackend,
  triggerServerTelegramSync,
  fetchServerTelegramStatus,
  enableServerTelegramWebhook,
  disableServerTelegramWebhook,
  ServerTelegramStatusResponse
} from '../utils/telegramBot';
import { parseVoiceOrder, voiceOrderToDraftSale } from '../utils/voiceParser';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface TelegramBotModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: TelegramBotConfig;
  onSaveConfig: (newConfig: TelegramBotConfig) => void;
  catalog: ProductCatalogItem[];
  addOns?: AddOn[];
  recipes?: Recipe[];
  defaultTasa: number;
  onOrderCreatedFromBot: (sale: Sale) => void;
}

export const TelegramBotModal: React.FC<TelegramBotModalProps> = ({
  isOpen,
  onClose,
  config,
  onSaveConfig,
  catalog,
  addOns = [],
  recipes = [],
  defaultTasa,
  onOrderCreatedFromBot,
}) => {
  const [tokenInput, setTokenInput] = useState(config.botToken || '');
  const [authorizedChatIdInput, setAuthorizedChatIdInput] = useState(config.authorizedChatId || '');
  const [autoConfirm, setAutoConfirm] = useState(config.autoConfirmSale ?? true);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  
  // Simulator state with realistic Bolívares order
  const [simulationText, setSimulationText] = useState('Entró un pedido de torta vainilla grande de Cliente 1 por 21.625 bolívares');
  const [simulationSuccess, setSimulationSuccess] = useState<string | null>(null);

  // Server-side 24/7 status & webhook controls
  const [serverStatus, setServerStatus] = useState<ServerTelegramStatusResponse | null>(null);
  const [webhookUrlInput, setWebhookUrlInput] = useState('');
  const [isWebhookLoading, setIsWebhookLoading] = useState(false);
  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const [webhookFeedback, setWebhookFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Mini App Assistant & 2-user allowlist settings
  const [assistantAdminChatId, setAssistantAdminChatId] = useState(config.authorizedChatId || '');
  const [assistantMamaChatId, setAssistantMamaChatId] = useState('');
  const [assistantMamaName, setAssistantMamaName] = useState('Mamá');
  const [assistantMiniAppUrl, setAssistantMiniAppUrl] = useState('');
  const [notifyOnBackgroundFinish, setNotifyOnBackgroundFinish] = useState(true);
  const [isSavingAssistant, setIsSavingAssistant] = useState(false);
  const [assistantFeedback, setAssistantFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [copiedMiniAppUrl, setCopiedMiniAppUrl] = useState(false);

  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  useEffect(() => {
    if (!isOpen) return;
    setTokenInput(config.botToken || '');
    setAuthorizedChatIdInput(config.authorizedChatId || '');
    setAutoConfirm(config.autoConfirmSale ?? true);
    setAssistantFeedback(null);
    fetchServerTelegramStatus().then((st) => {
      if (st) {
        setServerStatus(st);
        const browserOrigin = typeof window !== 'undefined' ? window.location.origin : '';
        const candidateUrl = st.webhookUrl
          ? st.webhookUrl.replace(/\/api\/telegram\/webhook$/, '')
          : st.appUrl || browserOrigin || '';
        // Do not prefill ais-dev / ais-pre / localhost URLs since Telegram receives 302 cookie check on them
        const isGatedOrLocal = /^https?:\/\/(?:ais-dev-|ais-pre-|localhost\b|127\.0\.0\.1\b)/i.test(candidateUrl);
        if (!isGatedOrLocal) {
          setWebhookUrlInput(candidateUrl);
        } else {
          const isPublicBrowser = browserOrigin && !/^https?:\/\/(?:ais-dev-|ais-pre-|localhost\b|127\.0\.0\.1\b)/i.test(browserOrigin);
          setWebhookUrlInput(isPublicBrowser ? browserOrigin : '');
        }
      }
    });
    fetch('/api/assistant/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ok && data?.config) {
          setAssistantAdminChatId(data.config.adminChatId || config.authorizedChatId || '');
          setAssistantMamaChatId(data.config.mamaChatId || '');
          setAssistantMamaName(data.config.mamaName || 'Mamá');
          setAssistantMiniAppUrl(data.config.miniAppUrl || '');
          setNotifyOnBackgroundFinish(data.config.notifyOnBackgroundFinish !== false);
        }
      })
      .catch(() => {});
  }, [isOpen, config.isConnected, config.botToken, config.authorizedChatId, config.autoConfirmSale]);

  if (!isOpen) return null;

  const handleEnableWebhook = async () => {
    setIsWebhookLoading(true);
    setWebhookFeedback(null);
    const res = await enableServerTelegramWebhook(webhookUrlInput);
    setIsWebhookLoading(false);
    if (res.ok) {
      setWebhookFeedback({
        ok: true,
        msg: `Webhook 24/7 activado en ${res.webhookUrl}`,
      });
      const st = await fetchServerTelegramStatus();
      if (st) setServerStatus(st);
    } else {
      setWebhookFeedback({
        ok: false,
        msg: res.error || 'No se pudo activar el webhook.',
      });
    }
  };

  const handleDisableWebhook = async () => {
    setIsWebhookLoading(true);
    setWebhookFeedback(null);
    const res = await disableServerTelegramWebhook();
    setIsWebhookLoading(false);
    if (res.ok) {
      setWebhookFeedback({
        ok: true,
        msg: 'Modo Polling de Servidor activado.',
      });
      const st = await fetchServerTelegramStatus();
      if (st) setServerStatus(st);
    } else {
      setWebhookFeedback({
        ok: false,
        msg: res.error || 'Error desactivando webhook.',
      });
    }
  };

  const handleTestAndSave = async () => {
    setIsTesting(true);
    setTestResult(null);

    const res = await testTelegramBot(tokenInput);
    setIsTesting(false);

    if (res.ok) {
      const updatedConfig: TelegramBotConfig = {
        ...config,
        botToken: tokenInput.trim(),
        botUsername: res.username,
        botName: res.name,
        authorizedChatId: authorizedChatIdInput.trim() || undefined,
        autoConfirmSale: autoConfirm,
        isConnected: true,
        lastSyncedAt: Date.now(),
      };
      onSaveConfig(updatedConfig);
      saveTelegramConfig(updatedConfig);
      setTestResult({
        ok: true,
        message: `¡Conexión exitosa! El bot @${res.username} está enlazado a Canelia.`,
      });
    } else {
      setTestResult({
        ok: false,
        message: res.error || 'Error al conectar con el bot. Verifica el token.',
      });
    }
  };

  const handleDisconnect = async () => {
    const updatedConfig: TelegramBotConfig = {
      ...config,
      isConnected: false,
    };
    await syncTelegramConfigToBackend({
      config: updatedConfig,
      explicitDisconnect: true,
    });
    onSaveConfig(updatedConfig);
    saveTelegramConfig(updatedConfig);
    const st = await fetchServerTelegramStatus();
    if (st) setServerStatus(st);
    setTestResult({
      ok: false,
      message: 'Bot desconectado.',
    });
  };

  const handleManualSync = async () => {
    if (isSyncingNow) return;
    setIsSyncingNow(true);
    setWebhookFeedback(null);
    const res = await triggerServerTelegramSync();
    setIsSyncingNow(false);

    if (res.status) {
      setServerStatus(res.status);
    } else {
      const st = await fetchServerTelegramStatus();
      if (st) setServerStatus(st);
    }

    if (res.ok) {
      const salesList = res.newSales || [];
      for (const s of salesList) {
        onOrderCreatedFromBot(s);
      }
      setWebhookFeedback({
        ok: true,
        msg:
          salesList.length > 0
            ? `¡Sincronizado! Se procesaron ${salesList.length} pedido(s) nuevo(s) desde Telegram.`
            : 'Sincronizado al día: no hay mensajes nuevos pendientes en Telegram.',
      });
    } else {
      setWebhookFeedback({
        ok: false,
        msg: res.error || 'No se pudo consultar Telegram en este momento.',
      });
    }
  };

  const handleSaveAssistantSettings = async (activateMenuButton: boolean) => {
    setIsSavingAssistant(true);
    setAssistantFeedback(null);
    try {
      const effectiveAdminId = assistantAdminChatId.trim() || authorizedChatIdInput.trim();
      const res = await fetch('/api/assistant/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminChatId: effectiveAdminId,
          mamaChatId: assistantMamaChatId.trim(),
          mamaName: assistantMamaName.trim() || 'Mamá',
          miniAppUrl: assistantMiniAppUrl.trim(),
          notifyOnBackgroundFinish,
          activateMenuButton,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setAssistantFeedback({
          ok: false,
          msg: data?.error || 'No se pudo guardar la configuración del Asistente.',
        });
      } else {
        if (data.config?.miniAppUrl) {
          setAssistantMiniAppUrl(data.config.miniAppUrl);
        }
        if (activateMenuButton) {
          if (data.menuButtonResult?.ok) {
            setAssistantFeedback({
              ok: true,
              msg: 'Configuración guardada y botón "Asistente" activado en @CaneliaveBot.',
            });
          } else {
            setAssistantFeedback({
              ok: false,
              msg: `Configuración guardada, pero no se pudo activar el botón en Telegram: ${data.menuButtonResult?.error || 'verifica la URL HTTPS pública del Mini App'}.`,
            });
          }
        } else {
          setAssistantFeedback({
            ok: true,
            msg: 'Accesos del Asistente guardados correctamente.',
          });
        }
      }
    } catch {
      setAssistantFeedback({
        ok: false,
        msg: 'Error de red al guardar la configuración del Asistente.',
      });
    } finally {
      setIsSavingAssistant(false);
    }
  };

  const handleCopyMiniAppUrl = () => {
    const urlToCopy =
      assistantMiniAppUrl.trim() ||
      (typeof window !== 'undefined' ? `${window.location.origin}/miniapp` : '/miniapp');
    navigator.clipboard?.writeText(urlToCopy).catch(() => {});
    setCopiedMiniAppUrl(true);
    setTimeout(() => setCopiedMiniAppUrl(false), 2000);
  };

  const handleRunSimulation = () => {
    if (!simulationText.trim()) return;

    const parsed = parseVoiceOrder(simulationText, catalog, defaultTasa, addOns, recipes);
    const draftSale = voiceOrderToDraftSale(parsed, catalog, defaultTasa);

    const finalSale: Sale = {
      ...draftSale,
      id: `telegram-sim-${Date.now()}`,
      createdAt: Date.now(),
    };

    onOrderCreatedFromBot(finalSale);
    const tasaInfo = parsed.tasaCalculada ? ` (Tasa calculada: ${finalSale.tasaCambio} Bs/$)` : '';
    setSimulationSuccess(`¡Pedido de ${finalSale.cliente || 'cliente'} ($${(finalSale.totalVentaUSD || 0).toFixed(2)} USD • ${finalSale.totalVenta.toLocaleString('es-VE')} Bs)${tasaInfo} registrado con producto "${finalSale.nombreProducto}" y detalle "${finalSale.descripcion}"!`);
    setTimeout(() => setSimulationSuccess(null), 7000);
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-slate-950/80 backdrop-blur-sm overscroll-contain"
      onClick={(e) => e.stopPropagation()}
    >
      <motion.div 
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-[#12151e] rounded-3xl max-w-2xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden text-slate-800 dark:text-slate-100 outline-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-sky-600 via-sky-500 to-blue-600 text-white flex items-center justify-between shrink-0 shadow-md">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-white/20 backdrop-blur-xs text-white shadow-inner">
              <Send className="w-5 h-5 -rotate-12 translate-x-0.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 id={titleId} className="font-bold text-base sm:text-lg">Bot de Canelia por Telegram</h3>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-black tracking-wider uppercase bg-white/20 text-white border border-white/30">
                  Pedidos, Facturas &amp; Costos
                </span>
              </div>
              <p className="text-xs text-sky-100">
                Envía facturas, notas de voz o pregunta precios, porciones y márgenes directo desde tu teléfono
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 text-white/80 hover:text-white rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
            title="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body (Single internal scroller) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-6 text-xs sm:text-sm">
          
          {/* Status banner */}
          {(() => {
            const isBotConnected = Boolean(config.isConnected || serverStatus?.isConnected);
            const activeBotUsername = config.botUsername || serverStatus?.botUsername || 'CaneliaBot';
            return (
              <>
          <div className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
            isBotConnected
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700/60 text-emerald-900 dark:text-emerald-200'
              : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200'
          }`}>
            <div className="flex items-center gap-3">
              <span className={`w-3 h-3 rounded-full shrink-0 ${
                isBotConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
              }`} />
              <div>
                <span className="font-bold block">
                  {isBotConnected
                    ? `Bot Activo: @${activeBotUsername}`
                    : 'Bot Desconectado'}
                </span>
                <span className="text-[11px] opacity-80">
                  {isBotConnected
                    ? 'Listo para recibir fotos de facturas, notas de voz de gastos y pedidos en Telegram.'
                    : 'Configura tu Token a continuación para activarlo.'}
                </span>
              </div>
            </div>

            {isBotConnected && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleManualSync}
                  disabled={isSyncingNow}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-300 border border-sky-500/30 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                  title="Comprobar mensajes nuevos de Telegram ahora"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingNow ? 'animate-spin' : ''}`} />
                  <span>{isSyncingNow ? 'Sincronizando...' : 'Sincronizar Ahora'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Desconectar
                </button>
              </div>
            )}
          </div>

          {/* 24/7 Server & Cloud Webhook Mode Card */}
          {isBotConnected && (
            <div className="p-4 rounded-2xl bg-sky-50/70 dark:bg-sky-950/25 border border-sky-200 dark:border-sky-800/50 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 rounded-lg bg-sky-500/20 text-sky-600 dark:text-sky-400">
                    {serverStatus?.mode === 'webhook' ? <Cloud className="w-4 h-4" /> : <Server className="w-4 h-4" />}
                  </span>
                  <div>
                    <h4 className="font-bold text-xs text-slate-900 dark:text-white">
                      Escucha en Servidor (Sin Navegador Abierto)
                    </h4>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      {serverStatus?.mode === 'webhook'
                        ? 'Modo Webhook 24/7 activo: Telegram avisa directo al servidor.'
                        : serverStatus?.mode === 'polling'
                        ? 'Modo Servidor Activo: el backend consulta tus notas de voz y texto cada 3s.'
                        : 'Sincronizando motor del servidor...'}
                    </span>
                  </div>
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${
                  serverStatus?.mode === 'webhook'
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                    : 'bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/40'
                }`}>
                  {serverStatus?.mode === 'webhook' ? 'Webhook 24/7' : 'Servidor Polling'}
                </span>
              </div>

              {(serverStatus?.lastError || serverStatus?.webhookError) && (
                <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[11px] font-medium flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{serverStatus.lastError || serverStatus.webhookError}</span>
                </div>
              )}

              <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-white/80 dark:bg-black/25 p-3 rounded-xl border border-sky-200/70 dark:border-white/10 space-y-1.5 leading-relaxed">
                <p>
                  <strong>Modo recomendado aquí:</strong> <strong>Servidor Polling</strong>. El servidor consulta directamente a Telegram cada 3 segundos y funciona de inmediato en AI Studio.
                </p>
                <p className="text-amber-700 dark:text-amber-300">
                  <strong>Importante sobre Webhooks:</strong> Los enlaces de vista previa privada (<code>ais-dev-*</code>) exigen sesión de Google y responden <code>302 Found</code> a Telegram, bloqueando la entrega de mensajes. Usa Webhook solo con una URL pública sin login obligatorio.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1 flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5">
                  <Globe className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <input
                    type="text"
                    value={webhookUrlInput}
                    onChange={(e) => setWebhookUrlInput(e.target.value)}
                    placeholder="https://tu-app-publica.run.app"
                    className="w-full bg-transparent text-xs font-mono text-slate-900 dark:text-white focus:outline-hidden"
                  />
                </div>
                {serverStatus?.mode === 'webhook' ? (
                  <button
                    type="button"
                    onClick={handleDisableWebhook}
                    disabled={isWebhookLoading}
                    className="px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-semibold text-xs cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isWebhookLoading ? 'Cambiando...' : 'Pasar a Modo Servidor'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleEnableWebhook}
                    disabled={isWebhookLoading || !webhookUrlInput.trim()}
                    className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isWebhookLoading ? 'Activando...' : 'Activar Webhook 24/7'}
                  </button>
                )}
              </div>

              {webhookFeedback && (
                <div className={`p-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1.5 ${
                  webhookFeedback.ok
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                }`}>
                  {webhookFeedback.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                  <span className="break-all">{webhookFeedback.msg}</span>
                </div>
              )}
            </div>
          )}
              </>
            );
          })()}

          {/* Asistente Inteligente (Mini App) & Access Control (Admin + Mamá) */}
          <div className="p-4 rounded-2xl bg-[#151821] border border-[#F8801D]/30 space-y-3.5 text-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-[#F8801D]/15 text-[#F8801D]">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-xs sm:text-sm text-white">
                    Asistente Inteligente (Mini App)
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Presupuestos complejos, escalado de recetas, historial de insumos y borradores confirmables
                  </p>
                </div>
              </div>
              <a
                href="/miniapp"
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
              >
                <span>Abrir vista previa</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  ID de Telegram Admin (tú)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={assistantAdminChatId}
                  onChange={(e) => setAssistantAdminChatId(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder={authorizedChatIdInput || 'Ej: 123456789'}
                  className="w-full px-3 py-2 rounded-xl border border-white/10 bg-[#0b0d13] text-white placeholder-slate-500 font-mono text-xs focus:border-[#F8801D] focus:outline-hidden"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Nombre de tu mamá
                </label>
                <input
                  type="text"
                  value={assistantMamaName}
                  onChange={(e) => setAssistantMamaName(e.target.value)}
                  placeholder="Mamá"
                  className="w-full px-3 py-2 rounded-xl border border-white/10 bg-[#0b0d13] text-white placeholder-slate-500 text-xs focus:border-[#F8801D] focus:outline-hidden"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  ID de Telegram de tu mamá
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={assistantMamaChatId}
                  onChange={(e) => setAssistantMamaChatId(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="Ej: 987654321 (le dice /start al bot)"
                  className="w-full px-3 py-2 rounded-xl border border-white/10 bg-[#0b0d13] text-white placeholder-slate-500 font-mono text-xs focus:border-[#F8801D] focus:outline-hidden"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Solo tendrá acceso a recetas, presupuestos, historial de insumos y compras con confirmación. Sin acceso a ventas, caja ni deudas.
                </p>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  URL pública del Mini App (HTTPS)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={assistantMiniAppUrl}
                    onChange={(e) => setAssistantMiniAppUrl(e.target.value)}
                    placeholder="https://canelia.vercel.app/miniapp"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-white/10 bg-[#0b0d13] text-white placeholder-slate-500 font-mono text-xs focus:border-[#F8801D] focus:outline-hidden"
                  />
                  <button
                    type="button"
                    onClick={handleCopyMiniAppUrl}
                    className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 transition-colors cursor-pointer shrink-0"
                    title="Copiar enlace Mini App"
                  >
                    {copiedMiniAppUrl ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={notifyOnBackgroundFinish}
                onChange={(e) => setNotifyOnBackgroundFinish(e.target.checked)}
                className="rounded border-white/20 bg-[#0b0d13] accent-[#F8801D]"
              />
              <span>Avisarme por mensaje en Telegram si cierro la Mini App antes de que termine un cálculo</span>
            </label>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSaveAssistantSettings(true)}
                disabled={isSavingAssistant}
                className="px-4 py-2 rounded-xl bg-[#F8801D] hover:bg-[#ff943b] disabled:opacity-50 text-slate-950 font-bold text-xs transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                {isSavingAssistant ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>Guardar y activar botón en Telegram</span>
              </button>
              <button
                type="button"
                onClick={() => handleSaveAssistantSettings(false)}
                disabled={isSavingAssistant}
                className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-50 text-white font-semibold text-xs transition-colors cursor-pointer"
              >
                Solo guardar accesos
              </button>
            </div>

            {assistantFeedback && (
              <div className={`p-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1.5 ${
                assistantFeedback.ok
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
              }`}>
                {assistantFeedback.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                <span>{assistantFeedback.msg}</span>
              </div>
            )}
          </div>

          {/* Quick Guide: Facturas, Gastos & Consultas Inteligentes */}
          <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 space-y-2.5">
            <h4 className="font-bold text-xs uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Todo lo que puedes hacer desde Telegram:</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px] text-slate-700 dark:text-slate-300">
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#1a1e2b] border border-amber-200/70 dark:border-white/5 space-y-1">
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-500" /> Consultar y Comparar Precios
                </span>
                <p className="leading-snug">
                  Pregunta o compara con <i>/comparar</i> o <i>"compara 30 huevos $4,23 y harina $0,97"</i>, o consulta <i>"Costo de la torta de piña"</i>.
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#1a1e2b] border border-amber-200/70 dark:border-white/5 space-y-1">
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-amber-500" /> Fotos de Facturas y Tickets
                </span>
                <p className="leading-snug">
                  Envía la foto y escribe el proveedor en el comentario/caption (ej. <i>"Proveedor A"</i>) para vincularlo automáticamente antes de confirmar.
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-[#1a1e2b] border border-amber-200/70 dark:border-white/5 space-y-1">
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-sky-500" /> Notas de Voz de Gastos o Pedidos
                </span>
                <p className="leading-snug">
                  Ej: <i>"Gasté 5.915 Bs en 30 huevos en Proveedor A"</i> o <i>"Torta vainilla grande para Cliente 1 21.625 Bs"</i>.
                </p>
              </div>
            </div>
          </div>

          {/* Tutorial: How to get token in 3 steps */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] space-y-3">
            <h4 className="font-bold text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-2">
              <Bot className="w-4 h-4 text-sky-500" />
              <span>Cómo crear tu Bot en Telegram en 1 minuto (Gratis):</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-white dark:bg-[#1a1e2b] border border-slate-200 dark:border-white/5 space-y-1">
                <span className="font-extrabold text-sky-500 block">Paso 1</span>
                <p className="text-slate-700 dark:text-slate-300 leading-snug">
                  Abre Telegram y busca el usuario oficial <b>@BotFather</b> (tiene check azul).
                </p>
                <a 
                  href="https://t.me/BotFather" 
                  target="_blank" 
                  rel="noreferrer" 
                  className="inline-flex items-center gap-1 text-[11px] text-sky-500 hover:underline font-semibold pt-1"
                >
                  Abrir @BotFather <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-[#1a1e2b] border border-slate-200 dark:border-white/5 space-y-1">
                <span className="font-extrabold text-sky-500 block">Paso 2</span>
                <p className="text-slate-700 dark:text-slate-300 leading-snug">
                  Escribe el comando <code>/newbot</code>. Dale un nombre (ej. <i>Canelia Pedidos</i>) y un usuario (ej. <i>Canelia_pedidos_bot</i>).
                </p>
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-[#1a1e2b] border border-slate-200 dark:border-white/5 space-y-1">
                <span className="font-extrabold text-sky-500 block">Paso 3</span>
                <p className="text-slate-700 dark:text-slate-300 leading-snug">
                  BotFather te dará un <b>HTTP API Token</b> largo (números y letras). Cópialo y pégalo abajo.
                </p>
              </div>
            </div>
          </div>

          {/* Token Input Form */}
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                <span>Token HTTP de tu Bot de Telegram:</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Ej: 123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_1234567"
                  className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 font-mono text-xs focus:ring-2 focus:ring-sky-500 focus:outline-hidden"
                />
                <button
                  type="button"
                  onClick={handleTestAndSave}
                  disabled={isTesting || !tokenInput.trim()}
                  className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-bold text-xs shadow-md transition-all cursor-pointer whitespace-nowrap active:scale-95 flex items-center gap-1.5"
                >
                  {isTesting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>{isTesting ? 'Verificando...' : 'Conectar Bot'}</span>
                </button>
              </div>
            </div>

            {/* Test result message */}
            {testResult && (
              <div className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                testResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700'
                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border-rose-300 dark:border-rose-700'
              }`}>
                {testResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" /> : <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />}
                <span>{testResult.message}</span>
              </div>
            )}

            {/* Optional Security: Authorized Chat ID */}
            <div className="pt-2 border-t border-slate-200 dark:border-white/10">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <span>Seguridad: Restringir a tu Chat ID (Opcional):</span>
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                Si colocas tu Chat ID, el bot solo aceptará pedidos que tú le envíes y rechazará a personas desconocidas. (Cuando le escribes <code>/start</code> a tu bot, te dice tu Chat ID).
              </p>
              <input
                type="text"
                value={authorizedChatIdInput}
                onChange={(e) => setAuthorizedChatIdInput(e.target.value)}
                placeholder="Ej: 987654321 (o déjalo vacío para permitir a tus administradores)"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-white/5 text-slate-900 dark:text-white placeholder-slate-400 font-mono text-xs focus:ring-2 focus:ring-sky-500 focus:outline-hidden"
              />
            </div>
          </div>

          {/* Interactive Tester / Simulator */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-sky-500/10 via-blue-500/10 to-transparent border border-sky-500/20 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-xs text-sky-800 dark:text-sky-300 flex items-center gap-1.5">
                <Play className="w-3.5 h-3.5 text-sky-500" />
                <span>Simulador de Prueba (Pruébalo ahora mismo):</span>
              </h4>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Sin necesidad de abrir Telegram
              </span>
            </div>

            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              Escribe cualquier mensaje como si lo hubieras enviado por Telegram o como si fuera una nota de voz transcrita:
            </p>

            <div className="space-y-2">
              <textarea
                value={simulationText}
                onChange={(e) => setSimulationText(e.target.value)}
                rows={2}
                className="w-full px-3 py-2 rounded-xl border border-sky-300 dark:border-sky-500/30 bg-white dark:bg-[#151926] text-slate-900 dark:text-white text-xs resize-none focus:outline-hidden"
                placeholder="Escribe el pedido aquí..."
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Torta vainilla grande Cliente 1 25 dólares y 21.625 bolívares decorada con merengue para cumpleaños',
                    'Torta piña grande para Cliente 2 12$ en 10.380 Bs con cerezas',
                    'Torta chocolate grande Cliente 3 18 dólares y 15.570 bolívares rellena de arequipe',
                    'Torta tres leches Cliente 4 15$ que en bolívares fueron 12.975 con merengue',
                    '25 mil bolívares torta marmoleada de Cliente 5'
                  ].map((chip, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSimulationText(chip)}
                      className="text-[11px] px-2.5 py-1 rounded-md bg-slate-800/80 dark:bg-white/10 border border-sky-500/30 dark:border-white/15 text-sky-200 hover:bg-sky-900/50 dark:hover:bg-white/20 transition-colors cursor-pointer text-left"
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleRunSimulation}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-sky-600 to-blue-600 hover:from-sky-500 hover:to-blue-500 text-white font-bold text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 ml-auto"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Procesar Simulación</span>
                </button>
              </div>

              {simulationSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-400 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-2 animate-in fade-in">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{simulationSuccess}</span>
                </div>
              )}
            </div>
          </div>

        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 dark:bg-black/30 border-t border-slate-200 dark:border-white/10 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Sincronización en tiempo real vía Firebase Cloud Firestore
          </span>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-200 dark:bg-white/10 hover:bg-slate-300 dark:hover:bg-white/20 text-slate-800 dark:text-white font-semibold text-xs transition-colors cursor-pointer"
          >
            Cerrar
          </button>
        </div>

      </motion.div>
    </div>
  );
};
