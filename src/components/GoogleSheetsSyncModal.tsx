import React, { useState } from 'react';
import { 
  X, 
  FileSpreadsheet, 
  Download, 
  Upload, 
  Copy, 
  Check, 
  Cloud, 
  Sparkles, 
  Link2, 
  Code,
  FileText,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Layers,
  ArrowRight,
  RefreshCw,
  Zap,
  Info
} from 'lucide-react';
import { CostDistributionConfig, ExpenseItem, Sale } from '../types';
import { generateCSV, getCaracasTodayDate } from '../utils/calculations';
import { SheetsSyncConfig } from '../utils/storage';
import { 
  GOOGLE_APPS_SCRIPT_CODE, 
  syncAllToGoogleSheets, 
  testGoogleSheetsWebhook 
} from '../utils/googleSheetsSync';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface GoogleSheetsSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  sales: Sale[];
  expenses: ExpenseItem[];
  config: CostDistributionConfig;
  onImportSales: (newSales: Sale[]) => void;
  sheetsConfig: SheetsSyncConfig;
  onSaveSheetsConfig: (cfg: SheetsSyncConfig) => void;
}

export const GoogleSheetsSyncModal: React.FC<GoogleSheetsSyncModalProps> = ({
  isOpen,
  onClose,
  sales,
  expenses,
  config,
  onImportSales,
  sheetsConfig,
  onSaveSheetsConfig,
}) => {
  const [activeTab, setActiveTab] = useState<'webhook' | 'export' | 'import'>('webhook');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedCSV, setCopiedCSV] = useState(false);
  const [pastedCSV, setPastedCSV] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);
  
  const [webhookUrl, setWebhookUrl] = useState(sheetsConfig.webhookUrl || '');
  const [autoSync, setAutoSync] = useState(sheetsConfig.autoSync ?? true);
  
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  if (!isOpen) return null;

  const fullCSV = generateCSV(sales, config);

  const handleCopyAppsScript = () => {
    navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2500);
  };

  const handleCopyClipboardCSV = () => {
    navigator.clipboard.writeText(fullCSV);
    setCopiedCSV(true);
    setTimeout(() => setCopiedCSV(false), 2500);
  };

  const handleDownloadCSV = () => {
    const blob = new Blob([fullCSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `canelia_ventas_${getCaracasTodayDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleTestConnection = async () => {
    if (!webhookUrl.trim()) {
      setTestResult({ ok: false, message: 'Ingresa primero la URL de la aplicación web de Google Apps Script.' });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    const res = await testGoogleSheetsWebhook(webhookUrl);
    setIsTesting(false);
    setTestResult(res);

    if (res.ok) {
      onSaveSheetsConfig({
        ...sheetsConfig,
        webhookUrl: webhookUrl.trim(),
        autoSync,
        lastSyncedAt: Date.now(),
      });
    }
  };

  const handleSyncAllNow = async () => {
    if (!webhookUrl.trim()) {
      setSyncStatus({ ok: false, message: 'Configura primero la URL de tu Webhook de Google Apps Script.' });
      return;
    }

    setIsSyncingAll(true);
    setSyncStatus(null);

    const ok = await syncAllToGoogleSheets(webhookUrl.trim(), sales, expenses, config);
    setIsSyncingAll(false);

    if (ok) {
      const now = Date.now();
      onSaveSheetsConfig({
        ...sheetsConfig,
        webhookUrl: webhookUrl.trim(),
        autoSync,
        lastSyncedAt: now,
      });
      setSyncStatus({
        ok: true,
        message: `¡Sincronización enviada con éxito! Se transmitieron ${sales.length} ventas a la pestaña "Ventas" y ${expenses.length} gastos a la pestaña "Gastos de Insumos".`,
      });
    } else {
      setSyncStatus({
        ok: false,
        message: 'Hubo un error de red al contactar Google Sheets. Verifica la URL y tus permisos.',
      });
    }
  };

  const handleToggleAutoSync = (enabled: boolean) => {
    setAutoSync(enabled);
    onSaveSheetsConfig({
      ...sheetsConfig,
      webhookUrl: webhookUrl.trim(),
      autoSync: enabled,
    });
  };

  const handleProcessImport = () => {
    if (!pastedCSV.trim()) return;
    try {
      const lines = pastedCSV.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
      const parsedSales: Sale[] = [];
      let inSalesSection = false;

      for (const line of lines) {
        if (line.includes('Fecha') && line.includes('Producto')) {
          inSalesSection = true;
          continue;
        }
        if (line.includes('RESUMEN') || line.includes('MATRIZ')) {
          inSalesSection = false;
          continue;
        }

        if (inSalesSection) {
          const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
          if (cols.length >= 7 && cols[0].match(/^\d{4}-\d{2}-\d{2}$/)) {
            const fecha = cols[0];
            const nombreProducto = cols[1] || 'PRODUCTO';
            const cantidad = parseInt(cols[2] || '1', 10) || 1;
            const cliente = cols[3] || 'CLIENTE';
            const descripcion = cols[4] || '';
            const delivery = (cols[5] || '').toLowerCase() === 'sí' || (cols[5] || '').toLowerCase() === 'si' || cols[5] === 'true';
            const precioUnitario = parseFloat(cols[6] || '0') || 0;
            const totalVenta = parseFloat(cols[7] || (precioUnitario * cantidad).toString()) || (precioUnitario * cantidad);
            const tasaCambio = parseFloat(cols[8] || '865') || 865;
            const totalVentaUSD = parseFloat(cols[9] || (tasaCambio > 0 ? (totalVenta / tasaCambio).toFixed(2) : '0')) || 0;
            
            const reab = parseFloat(cols[10] || (totalVenta * config.reabastecimiento).toFixed(2)) || (totalVenta * config.reabastecimiento);
            const mama = parseFloat(cols[11] || (totalVenta * config.pagoMama).toFixed(2)) || (totalVenta * config.pagoMama);
            const luz = parseFloat(cols[12] || (totalVenta * config.luzGas).toFixed(3)) || (totalVenta * config.luzGas);
            const gan = parseFloat(cols[13] || (totalVenta * config.gananciaLimpia).toFixed(2)) || (totalVenta * config.gananciaLimpia);

            parsedSales.push({
              id: `sale-import-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
              fecha,
              nombreProducto,
              cantidad,
              cliente,
              descripcion,
              delivery,
              precioUnitario,
              totalVenta,
              tasaCambio,
              totalVentaUSD,
              reabastecimientoPorcentaje: config.reabastecimiento,
              reabastecimientoBs: reab,
              pagoMamaPorcentaje: config.pagoMama,
              pagoMamaBs: mama,
              luzGasPorcentaje: config.luzGas,
              luzGasBs: luz,
              gananciaLimpiaPorcentaje: config.gananciaLimpia,
              gananciaLimpiaBs: gan,
              createdAt: Date.now(),
            });
          }
        }
      }

      if (parsedSales.length > 0) {
        onImportSales(parsedSales);
        setImportStatus(`¡Éxito! Se importaron ${parsedSales.length} ventas correctamente.`);
        setPastedCSV('');
      } else {
        setImportStatus('No se detectaron filas válidas de ventas. Asegúrate de copiar las columnas de Fecha, Producto, Cliente, etc.');
      }
    } catch (err) {
      setImportStatus('Error al procesar los datos CSV. Revisa el formato.');
    }
  };

  const isConfigured = Boolean(sheetsConfig.webhookUrl && sheetsConfig.webhookUrl.trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-slate-900/70 backdrop-blur-xs overscroll-contain">
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-[#181a20] rounded-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden outline-hidden"
      >
        
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-emerald-700 via-emerald-800 to-teal-900 text-white flex items-center justify-between shadow-md shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white/15 backdrop-blur-xs rounded-xl text-white font-bold ring-1 ring-white/20">
              <FileSpreadsheet className="w-6 h-6 text-emerald-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 id={titleId} className="font-extrabold text-lg text-white tracking-tight">Conexión con Google Sheets</h3>
                {isConfigured ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 border border-emerald-400/30">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Conectado
                  </span>
                ) : (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-400/30">
                    Por Configurar
                  </span>
                )}
              </div>
              <p className="text-xs text-emerald-100/80">
                Pestañas dedicadas en tu hoja: <strong className="text-white">"Ventas"</strong> y <strong className="text-white">"Gastos de Insumos"</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-emerald-200 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#121316] px-5 sm:px-6 pt-2 gap-4 text-xs font-semibold shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('webhook')}
            className={`pb-2.5 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'webhook'
                ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            Conexión Webhook (Opción A)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className={`pb-2.5 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'export'
                ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            Exportar CSV Manual
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className={`pb-2.5 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'import'
                ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            Importar desde CSV
          </button>
        </div>

        {/* Modal Body (Single internal scroller) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6 space-y-5 text-xs text-slate-700 dark:text-slate-300">
          
          {/* TAB 1: WEBHOOK (OPCIÓN A) */}
          {activeTab === 'webhook' && (
            <div className="space-y-5">
              
              {/* Info Banner */}
              <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200 flex items-start gap-3">
                <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-bold text-emerald-900 dark:text-emerald-100">
                    Tu base de datos maestra en tu propio Google Sheet (100% Gratis)
                  </p>
                  <p className="text-slate-600 dark:text-emerald-200/80 leading-relaxed text-[11px]">
                    El script crea y gestiona automáticamente dos hojas independientes con formato profesional: 
                    una pestaña de <strong className="text-amber-800 dark:text-amber-300">"Ventas"</strong> con desglose de fondos y otra de <strong className="text-teal-800 dark:text-teal-300">"Gastos de Insumos"</strong>.
                  </p>
                </div>
              </div>

              {/* URL & Action Control */}
              <div className="p-4 bg-slate-50 dark:bg-[#121316] rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                <div>
                  <label className="block font-bold text-slate-900 dark:text-slate-100 mb-1">
                    URL de la Aplicación Web (Google Apps Script Webhook):
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      className="flex-1 px-3 py-2 bg-white dark:bg-[#181a20] border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={handleTestConnection}
                      disabled={isTesting || !webhookUrl.trim()}
                      className="px-3.5 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white font-bold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                    >
                      {isTesting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                      {isTesting ? 'Probando...' : 'Probar Conexión'}
                    </button>
                  </div>
                </div>

                {/* Test Feedback */}
                {testResult && (
                  <div className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                    testResult.ok 
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200' 
                      : 'bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-950/60 dark:border-rose-700 dark:text-rose-200'
                  }`}>
                    {testResult.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" /> : <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />}
                    <span>{testResult.message}</span>
                  </div>
                )}

                {/* Auto Sync Toggle */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoSync}
                      onChange={(e) => handleToggleAutoSync(e.target.checked)}
                      className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer"
                    />
                    <span className="font-semibold text-slate-800 dark:text-slate-200 text-xs">
                      Sincronización en tiempo real al registrar ventas o gastos
                    </span>
                  </label>

                  {sheetsConfig.lastSyncedAt && (
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      Último envío: {new Date(sheetsConfig.lastSyncedAt).toLocaleString('es-VE')}
                    </span>
                  )}
                </div>
              </div>

              {/* Big Sync All Button */}
              <div className="p-4 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/30 dark:to-teal-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 text-xs">
                    Sincronizar Todo el Registro a Google Sheets
                  </h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Transmite todas tus ventas ({sales.length}) a la hoja <strong>"Ventas"</strong> y todos tus insumos ({expenses.length}) a la hoja <strong>"Gastos de Insumos"</strong>.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleSyncAllNow}
                  disabled={isSyncingAll || !webhookUrl.trim()}
                  className="w-full sm:w-auto px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {isSyncingAll ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Sincronizando...</span>
                    </>
                  ) : (
                    <>
                      <Cloud className="w-4 h-4" />
                      <span>Sincronizar Ventas y Gastos</span>
                    </>
                  )}
                </button>
              </div>

              {/* Sync Status Banner */}
              {syncStatus && (
                <div className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 ${
                  syncStatus.ok 
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200' 
                    : 'bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-950/60 dark:border-rose-700 dark:text-rose-200'
                }`}>
                  {syncStatus.ok ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" /> : <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />}
                  <span className="font-medium leading-relaxed">{syncStatus.message}</span>
                </div>
              )}

              {/* Step-by-Step Instructions */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-extrabold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <span>Instrucciones: Cómo activarlo en tu Google Sheet (1 sola vez)</span>
                  </h4>
                  <button
                    type="button"
                    onClick={handleCopyAppsScript}
                    className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] transition-colors cursor-pointer shadow-xs"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedCode ? '¡Código Copiado!' : 'Copiar Código de Google Apps Script'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                  <div className="p-3 bg-slate-50 dark:bg-[#121316] rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                    <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 font-black text-[10px]">
                      Paso 1
                    </span>
                    <p className="font-bold text-slate-800 dark:text-slate-200">Abre Apps Script</p>
                    <p className="text-slate-600 dark:text-slate-400">
                      En tu Google Sheet, haz clic en el menú superior: <strong>Extensiones &gt; Apps Script</strong>.
                    </p>
                  </div>

                  <div className="p-3 bg-slate-50 dark:bg-[#121316] rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                    <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 font-black text-[10px]">
                      Paso 2
                    </span>
                    <p className="font-bold text-slate-800 dark:text-slate-200">Pega el Código</p>
                    <p className="text-slate-600 dark:text-slate-400">
                      Borra el código que aparezca, pega el código copiado con el botón de arriba y dale al ícono de <strong>Guardar</strong>.
                    </p>
                  </div>

                  <div className="p-3 bg-slate-50 dark:bg-[#121316] rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                    <span className="inline-block px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-900 dark:text-blue-200 font-black text-[10px]">
                      Paso 3
                    </span>
                    <p className="font-bold text-slate-800 dark:text-slate-200">Implementa la Web</p>
                    <p className="text-slate-600 dark:text-slate-400">
                      Clic en <strong>Implementar &gt; Nueva implementación</strong>, selecciona tipo <strong>Aplicación web</strong>, acceso <strong>"Cualquier usuario"</strong> y copia la URL aquí.
                    </p>
                  </div>
                </div>

                {/* Collapsible/Viewable Code */}
                <details className="group p-3 bg-slate-900 rounded-xl border border-slate-800 text-slate-200">
                  <summary className="cursor-pointer font-bold text-[11px] flex items-center justify-between text-slate-300 hover:text-white select-none">
                    <div className="flex items-center gap-2">
                      <Code className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Ver código completo de Apps Script para Google Sheets</span>
                    </div>
                    <span className="text-[10px] text-slate-400 group-open:rotate-180 transition-transform">▼</span>
                  </summary>
                  <div className="mt-3 pt-3 border-t border-slate-800">
                    <pre className="font-mono text-[10px] text-slate-300 overflow-x-auto max-h-48 leading-relaxed">
                      {GOOGLE_APPS_SCRIPT_CODE}
                    </pre>
                  </div>
                </details>
              </div>

            </div>
          )}

          {/* TAB 2: MANUAL CSV EXPORT */}
          {activeTab === 'export' && (
            <div className="space-y-4">
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200">
                <p className="font-bold text-xs mb-1">Exportación en formato CSV estándar:</p>
                <p className="text-[11px] text-slate-600 dark:text-emerald-200/80">
                  Ideal para descargar un respaldo manual en Excel o importar datos en lote. Incluye porcentajes y divisiones exactas.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-3">
                <button
                  type="button"
                  onClick={handleDownloadCSV}
                  className="w-full sm:w-auto flex-1 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Descargar Archivo CSV
                </button>
                <button
                  type="button"
                  onClick={handleCopyClipboardCSV}
                  className="w-full sm:w-auto px-4 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold rounded-xl border border-slate-200 dark:border-slate-700 transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {copiedCSV ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-slate-500" />}
                  {copiedCSV ? '¡Copiado al Portapapeles!' : 'Copiar Texto CSV'}
                </button>
              </div>

              {/* Preview */}
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Vista Previa CSV:</label>
                <pre className="p-3 bg-slate-900 text-slate-200 rounded-xl font-mono text-[10px] overflow-x-auto max-h-48 border border-slate-800">
                  {fullCSV}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 3: IMPORT CSV */}
          {activeTab === 'import' && (
            <div className="space-y-4">
              <div className="p-3 bg-blue-50 dark:bg-blue-950/40 rounded-xl border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200">
                <p className="font-bold text-xs mb-1">Pegar datos desde Google Sheets:</p>
                <p className="text-[11px] text-slate-600 dark:text-blue-200/80">
                  Copia las filas desde tu Google Sheet y pégalas aquí abajo. El sistema detectará automáticamente las columnas y registrará las ventas.
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Pega aquí el contenido copiado:</label>
                <textarea
                  rows={6}
                  value={pastedCSV}
                  onChange={(e) => setPastedCSV(e.target.value)}
                  placeholder="2026-08-01,PIÑA,1,CLIENTE DEMO 1,Torta entera,10332,10332,862,12,4680.40,1219.2,30.996,4401.4..."
                  className="w-full p-3 font-mono text-[11px] bg-slate-50 dark:bg-[#121316] border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
              </div>

              {importStatus && (
                <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {importStatus}
                </div>
              )}

              <button
                type="button"
                onClick={handleProcessImport}
                disabled={!pastedCSV.trim()}
                className="w-full px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Procesar e Importar Ventas
              </button>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-5 sm:px-6 py-3 bg-slate-50 dark:bg-[#121316] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Las ventas van a la hoja <strong>"Ventas"</strong> y las compras a <strong>"Gastos de Insumos"</strong>.</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            Listo / Cerrar
          </button>
        </div>

      </motion.div>
    </div>
  );
};
