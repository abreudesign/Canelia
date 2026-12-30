import React, { useState } from 'react';
import { 
  X, 
  Settings as SettingsIcon, 
  Save, 
  RotateCcw, 
  CheckCircle2, 
  AlertCircle,
  Sparkles,
  Globe,
  ShieldCheck
} from 'lucide-react';
import { CostDistributionConfig } from '../types';
import { DEFAULT_COST_CONFIG } from '../data/initialData';
import { UIStyleMode, formatProducerLabel } from '../utils/storage';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';
import { SecuritySettingsPanel } from './SecuritySettingsPanel';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: CostDistributionConfig;
  onSaveConfig: (config: CostDistributionConfig) => void;
  producerName?: string;
  onSaveProducerName?: (name: string) => void;
  defaultTasa?: number;
  onSaveDefaultTasa?: (tasa: number) => void;
  uiStyle?: UIStyleMode;
  onToggleUIStyle?: () => void;
  initialTab?: 'porcentajes' | 'general' | 'seguridad';
  onLockNow?: () => void;
  onLockConfigChanged?: (enabled: boolean) => void;
  onBiometricBusyChange?: (busy: boolean) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  onSaveConfig,
  producerName = '',
  onSaveProducerName,
  uiStyle = 'luminous',
  onToggleUIStyle,
  initialTab = 'porcentajes',
  onLockNow,
  onLockConfigChanged,
  onBiometricBusyChange,
}) => {
  const [activeTab, setActiveTab] = useState<'porcentajes' | 'general' | 'seguridad'>(initialTab);
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  // Percentage states (as 0-100 values for easy user editing)
  const [reabastecimientoPct, setReabastecimientoPct] = useState((config.reabastecimiento * 100).toFixed(1));
  const [pagoMamaPct, setPagoMamaPct] = useState((config.pagoMama * 100).toFixed(1));
  const [luzGasPct, setLuzGasPct] = useState((config.luzGas * 100).toFixed(1));
  const [gananciaLimpiaPct, setGananciaLimpiaPct] = useState((config.gananciaLimpia * 100).toFixed(1));
  const [draftProducerName, setDraftProducerName] = useState(producerName);

  // Synchronize when modal opens
  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setReabastecimientoPct((config.reabastecimiento * 100).toFixed(1));
      setPagoMamaPct((config.pagoMama * 100).toFixed(1));
      setLuzGasPct((config.luzGas * 100).toFixed(1));
      setGananciaLimpiaPct((config.gananciaLimpia * 100).toFixed(1));
      setDraftProducerName(producerName || '');
    }
  }, [isOpen, initialTab, config, producerName]);

  if (!isOpen) return null;

  // Global Sum check
  const sumPct = 
    parseFloat(reabastecimientoPct || '0') +
    parseFloat(pagoMamaPct || '0') +
    parseFloat(luzGasPct || '0') +
    parseFloat(gananciaLimpiaPct || '0');

  const isSumValid = Math.abs(sumPct - 100) < 0.1;

  const handleSavePercentages = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSumValid) {
      return;
    }

    const newConfig: CostDistributionConfig = {
      reabastecimiento: parseFloat(reabastecimientoPct) / 100,
      pagoMama: parseFloat(pagoMamaPct) / 100,
      luzGas: parseFloat(luzGasPct) / 100,
      gananciaLimpia: parseFloat(gananciaLimpiaPct) / 100,
    };

    onSaveConfig(newConfig);
    if (onSaveProducerName) {
      onSaveProducerName(draftProducerName.trim());
    }
    onClose();
  };

  const handleResetDefaults = () => {
    setReabastecimientoPct((DEFAULT_COST_CONFIG.reabastecimiento * 100).toFixed(1));
    setPagoMamaPct((DEFAULT_COST_CONFIG.pagoMama * 100).toFixed(1));
    setLuzGasPct((DEFAULT_COST_CONFIG.luzGas * 100).toFixed(1));
    setGananciaLimpiaPct((DEFAULT_COST_CONFIG.gananciaLimpia * 100).toFixed(1));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/75 backdrop-blur-xs overscroll-contain">
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-[#151821] rounded-2xl max-w-2xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-[#292f42] overflow-hidden outline-none"
      >
        
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 bg-[#0f121a] text-white flex items-center justify-between border-b border-[#292f42] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-500 text-slate-950 font-bold rounded-xl">
              <SettingsIcon className="w-4 h-4" />
            </div>
            <div>
              <h3 id={titleId} className="font-bold text-base text-white">Configuración del Negocio</h3>
              <p className="text-xs text-slate-300">
                Matriz de porcentajes de costos y apariencia del sistema
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab switcher */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0f121a] px-5 sm:px-6 pt-2 gap-4 text-xs font-semibold shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('porcentajes')}
            className={`pb-2.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'porcentajes'
                ? 'border-amber-600 text-amber-700 dark:border-[#F8801D] dark:text-[#F8801D]'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Matriz de Costos (%)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('general')}
            className={`pb-2.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'general'
                ? 'border-amber-600 text-amber-700 dark:border-[#F8801D] dark:text-[#F8801D]'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Apariencia y Sistema
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('seguridad')}
            className={`pb-2.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
              activeTab === 'seguridad'
                ? 'border-amber-600 text-amber-700 dark:border-[#F8801D] dark:text-[#F8801D]'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Seguridad (PIN)</span>
          </button>
        </div>

        {/* Modal Body (Single internal scroller) */}
        <form
          id="settings-modal-form"
          onSubmit={handleSavePercentages}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6 space-y-5 text-xs"
        >
          
          {/* TAB 1: Matriz de Costos */}
          {activeTab === 'porcentajes' && (
            <div className="space-y-4">
              <div className="p-3 bg-amber-950/35 rounded-xl border border-amber-500/35 text-amber-100">
                <p className="font-semibold text-amber-200 mb-1">
                  Distribución Automática por Cada Venta:
                </p>
                <p className="text-[11px] text-amber-200/90">
                  Al registrar cualquier venta, el sistema divide el monto según estos porcentajes exactos. La suma debe dar 100%.
                </p>
              </div>

              <div className="space-y-3">
                {/* Reabastecimiento */}
                <div className="p-3 bg-[#1a1e28] rounded-xl border border-[#292f42] flex items-center justify-between gap-3">
                  <div>
                    <span className="font-bold text-slate-100 block">Reabastecimiento de Ingredientes</span>
                    <span className="text-[11px] text-slate-300">Costo directo de materia prima e insumos</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      step="0.1"
                      value={reabastecimientoPct}
                      onChange={(e) => setReabastecimientoPct(e.target.value)}
                      className="w-16 px-2 py-1.5 text-right bg-[#0f121a] border border-[#353d54] rounded-md font-bold text-white"
                    />
                    <span className="font-bold text-slate-300">%</span>
                  </div>
                </div>

                {/* Mano de Obra */}
                <div className="p-3 bg-[#1a1e28] rounded-xl border border-[#292f42] space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="font-bold text-slate-100 block">{formatProducerLabel(draftProducerName)}</span>
                      <span className="text-[11px] text-slate-300">Pago fijo asignado a la elaboración</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <input
                        type="number"
                        step="0.1"
                        value={pagoMamaPct}
                        onChange={(e) => setPagoMamaPct(e.target.value)}
                        className="w-16 px-2 py-1.5 text-right bg-[#0f121a] border border-[#353d54] rounded-md font-bold text-white"
                      />
                      <span className="font-bold text-slate-300">%</span>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-[#292f42] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label htmlFor="producer-name-input" className="text-[11px] font-medium text-slate-300">
                      Nombre de quien produce (opcional)
                    </label>
                    <input
                      id="producer-name-input"
                      type="text"
                      value={draftProducerName}
                      onChange={(e) => setDraftProducerName(e.target.value)}
                      placeholder="Ej. Ana, Repostero/a (vacío = Mano de Obra)"
                      className="w-full sm:w-64 px-2.5 py-1.5 text-xs bg-[#0f121a] border border-[#353d54] rounded-md text-white placeholder-slate-400 focus:outline-hidden focus:border-amber-500"
                    />
                  </div>
                </div>

                {/* Fondo Luz y Gas */}
                <div className="p-3 bg-[#1a1e28] rounded-xl border border-[#292f42] flex items-center justify-between gap-3">
                  <div>
                    <span className="font-bold text-slate-100 block">Fondo para Luz y Gas</span>
                    <span className="text-[11px] text-slate-300">Fondo operativo para servicios básicos</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      step="0.1"
                      value={luzGasPct}
                      onChange={(e) => setLuzGasPct(e.target.value)}
                      className="w-16 px-2 py-1.5 text-right bg-[#0f121a] border border-[#353d54] rounded-md font-bold text-white"
                    />
                    <span className="font-bold text-slate-300">%</span>
                  </div>
                </div>

                {/* Ganancia Limpia */}
                <div className="p-3 bg-emerald-950/35 rounded-xl border border-emerald-500/40 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-bold text-emerald-200 block">Ganancia Limpia Negocio</span>
                    <span className="text-[11px] text-emerald-300/90">Margen neto para el negocio / empresa</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      step="0.1"
                      value={gananciaLimpiaPct}
                      onChange={(e) => setGananciaLimpiaPct(e.target.value)}
                      className="w-16 px-2 py-1.5 text-right bg-[#0f121a] border border-emerald-500/50 rounded-md font-bold text-emerald-200"
                    />
                    <span className="font-bold text-emerald-300">%</span>
                  </div>
                </div>
              </div>

              {/* Sum Status */}
              <div className={`p-3 rounded-xl border flex items-center justify-between ${
                isSumValid 
                  ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' 
                  : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
              }`}>
                <div className="flex items-center gap-2">
                  {isSumValid ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-400" />
                  )}
                  <span className="font-semibold">
                    {isSumValid ? 'Total porcentajes balanceado (100%)' : `Total actual: ${sumPct.toFixed(1)}% (Debe sumar 100%)`}
                  </span>
                </div>
                <span className="font-bold text-sm">{sumPct.toFixed(1)}%</span>
              </div>
            </div>
          )}

          {/* TAB 2: General & Apariencia */}

          {/* TAB 3: General & Apariencia */}
          {activeTab === 'general' && (
            <div className="space-y-4">
              {/* Live Tasa BCV Info Banner */}
              <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800/60 flex items-start gap-3">
                <div className="p-2 bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 rounded-lg shrink-0">
                  <Globe className="w-5 h-5" />
                </div>
                <div>
                  <span className="block font-bold text-emerald-950 dark:text-emerald-200 text-sm">
                    Tasa Oficial Euro BCV en Tiempo Real
                  </span>
                  <p className="text-[11px] text-emerald-800 dark:text-emerald-300 mt-0.5 leading-relaxed">
                    La tasa se sincroniza de forma automática y oficial desde <strong>dolarvzla.com</strong> para el día de cada venta, por lo que ya no requiere configuración manual.
                  </p>
                </div>
              </div>

              {/* Acabado Visual: Luminous Gradients vs. Flat Classic */}
              <div className="p-4 bg-slate-800/40 rounded-xl border border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <label className="block font-bold text-slate-800 dark:text-slate-200 text-sm">
                    Acabado de Interfaz & Segmentación:
                  </label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {uiStyle === 'luminous'
                      ? 'Degradés sutiles, micro-iluminación de bordes, sombras de profundidad y alto contraste.'
                      : 'Estilo clásico 100% plano original (sin degradés ni sombras acentuadas).'}
                  </p>
                </div>
                {onToggleUIStyle && (
                  <button
                    type="button"
                    onClick={onToggleUIStyle}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-bold transition-all shadow-xs cursor-pointer ${
                      uiStyle === 'luminous'
                        ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                    title="Alternar entre estilo luminoso con degradés o estilo plano clásico"
                  >
                    <Sparkles className={`w-4 h-4 ${uiStyle === 'luminous' ? 'text-amber-500 animate-pulse' : 'text-slate-400'}`} />
                    <span>{uiStyle === 'luminous' ? '✨ Moderno Luminoso' : '⬛ Clásico Plano'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Seguridad (PIN / Face ID) */}
          {activeTab === 'seguridad' && (
            <SecuritySettingsPanel
              onConfigChanged={onLockConfigChanged}
              onLockNow={() => {
                onClose();
                onLockNow?.();
              }}
              onBiometricBusyChange={onBiometricBusyChange}
            />
          )}

        </form>

        {/* Pinned Footer Actions */}
        {activeTab === 'seguridad' ? (
          <div className="px-5 sm:px-6 py-3.5 border-t border-[#292f42] bg-[#0f121a] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-200 bg-[#1a1e28] hover:bg-[#242a38] border border-[#292f42] rounded-lg transition-colors cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        ) : (
          <div className="px-5 sm:px-6 py-3.5 border-t border-[#292f42] bg-[#0f121a] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restablecer Valores
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="settings-modal-form"
                disabled={!isSumValid}
                className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs rounded-lg disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Guardar Configuración
              </button>
            </div>
          </div>
        )}

      </motion.div>
    </div>
  );
};
