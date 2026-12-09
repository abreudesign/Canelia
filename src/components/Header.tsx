import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  Calendar, 
  Plus, 
  Settings, 
  FileSpreadsheet, 
  Sparkles,
  DollarSign,
  LayoutDashboard,
  Table,
  Layers,
  Cloud,
  CloudCheck,
  Smartphone,
  Package,
  ShoppingBag,
  TrendingUp,
  AlertTriangle,
  ChevronDown,
  Check,
  X,
  Menu
} from 'lucide-react';
import { MONTH_NAMES_ES } from '../utils/calculations';
import { ExpenseItem, Sale, ViewTab } from '../types';
import { ThemeMode } from '../utils/storage';
import { User } from '../firebase';

interface HeaderProps {
  selectedYear: number;
  selectedMonth: number | 'all'; // 1-12 or 'all'
  onSelectYear: (year: number) => void;
  onSelectMonth: (month: number | 'all') => void;
  availableYears: number[];
  activeTab: ViewTab;
  onSelectTab: (tab: ViewTab) => void;
  onOpenNewSale: () => void;
  onOpenSettings: () => void;
  onOpenSheetsSync: () => void;
  onOpenCloudSync: () => void;
  currentUser: User | null;
  cloudSyncStatus?: 'synced' | 'syncing' | 'offline' | 'disconnected' | 'quota-exhausted';
  currencyMode: 'Bs' | 'USD' | 'both';
  onChangeCurrencyMode: (mode: 'Bs' | 'USD' | 'both') => void;
  theme: ThemeMode;
  defaultTasa?: number;
  tasaDolarActual?: number;
  isSheetsConnected?: boolean;
  sales?: Sale[];
  expenses?: ExpenseItem[];
  onToggleSidebar?: () => void;
  isSidebarCollapsed?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  selectedYear,
  selectedMonth,
  onSelectYear,
  onSelectMonth,
  availableYears,
  activeTab,
  onSelectTab,
  onOpenNewSale,
  onOpenSettings,
  onOpenSheetsSync,
  onOpenCloudSync,
  currentUser,
  cloudSyncStatus,
  currencyMode,
  onChangeCurrencyMode,
  theme,
  defaultTasa,
  tasaDolarActual,
  isSheetsConnected,
  sales = [],
  expenses = [],
  onToggleSidebar,
  isSidebarCollapsed,
}) => {
  const isDark = theme === 'dark';

  // Calendar / Period Popover States (inspired by the reference image)
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [tempYear, setTempYear] = useState<number>(selectedYear);
  const [tempMonth, setTempMonth] = useState<number | 'all'>(selectedMonth);
  const datePickerRef = useRef<HTMLDivElement>(null);

  // Sync temporary state with props
  useEffect(() => {
    setTempYear(selectedYear);
  }, [selectedYear]);

  useEffect(() => {
    setTempMonth(selectedMonth);
  }, [selectedMonth]);

  // Click outside to close the calendar popup
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (datePickerRef.current && !datePickerRef.current.contains(event.target as Node)) {
        setIsDatePickerOpen(false);
      }
    };
    if (isDatePickerOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isDatePickerOpen]);

  // Activity map: tracks which month and year has recorded sales and expenses
  const activityMap = useMemo(() => {
    const map: Record<string, { salesCount: number; expensesCount: number }> = {};
    if (sales) {
      for (const s of sales) {
        if (!s.fecha) continue;
        const [yStr, mStr] = s.fecha.split('-');
        const y = parseInt(yStr, 10);
        const m = parseInt(mStr, 10);
        if (y && m) {
          const key = `${y}-${m}`;
          if (!map[key]) map[key] = { salesCount: 0, expensesCount: 0 };
          map[key].salesCount += 1;
        }
      }
    }
    if (expenses) {
      for (const e of expenses) {
        if (!e.fecha) continue;
        const [yStr, mStr] = e.fecha.split('-');
        const y = parseInt(yStr, 10);
        const m = parseInt(mStr, 10);
        if (y && m) {
          const key = `${y}-${m}`;
          if (!map[key]) map[key] = { salesCount: 0, expensesCount: 0 };
          map[key].expensesCount += 1;
        }
      }
    }
    return map;
  }, [sales, expenses]);

  // Active selected period activity check
  const currentKey = selectedMonth === 'all' ? null : `${selectedYear}-${selectedMonth}`;
  const currentActivity = currentKey ? activityMap[currentKey] : null;
  const currentHasData = Boolean(currentActivity && (currentActivity.salesCount > 0 || currentActivity.expensesCount > 0));

  return (
    <header className={`${isDark ? 'bg-[#181a20] border-[#F3E9DD]/10' : 'bg-white border-slate-200'} border-b sticky top-0 z-30 shadow-md backdrop-blur-md bg-opacity-95 transition-colors`}>
      <div className="max-w-[1720px] w-full mx-auto px-4 sm:px-6 lg:px-8">
        {/* Main top bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between py-3 gap-3">
          
          {/* Brand Logo & Sidebar Toggle */}
          <div className="flex items-center gap-2.5 py-0.5">
            {onToggleSidebar && (
              <button
                type="button"
                onClick={onToggleSidebar}
                className={`p-2 rounded-xl border transition-all cursor-pointer ${
                  isDark 
                    ? 'text-slate-300 hover:text-white bg-[#1a1e2b] hover:bg-[#252b3d] border-white/10' 
                    : 'text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border-slate-200'
                }`}
                title={isSidebarCollapsed ? "Expandir menú lateral" : "Colapsar menú lateral"}
                aria-label="Menú lateral"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}
            <img 
              id="header-brand-logo"
              src={isDark ? "/logo-canelia-white.png" : "/logo-canelia-dark.png"} 
              onError={(e) => {
                const target = e.currentTarget;
                if (!target.src.endsWith('/Logo white.png')) {
                  target.src = '/Logo white.png';
                }
              }}
              alt="Canelia" 
              style={{ height: '38px', width: '128px' }}
              className="object-contain select-none transition-all drop-shadow-xs"
            />
          </div>

          {/* Quick Actions */}
          <div className="flex items-center flex-wrap gap-2">
            
            {/* Live Dólar Rate Badge from dolarvzla.com */}
            {tasaDolarActual && tasaDolarActual > 0 && (
              <a
                href="https://www.dolarvzla.com"
                target="_blank"
                rel="noreferrer"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all shadow-xs ${
                  isDark
                    ? 'bg-emerald-950/70 hover:bg-emerald-900/70 text-emerald-200 border-emerald-500/40'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
                }`}
                title="Tasa oficial Dólar BCV obtenida de dolarvzla.com para compras de insumos"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className={`text-[11px] font-medium ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>Dólar BCV:</span>
                <span className={`font-extrabold ${isDark ? 'text-emerald-200' : 'text-emerald-950'}`}>
                  {tasaDolarActual.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                </span>
              </a>
            )}

            {/* Live Euro Rate Badge from dolarvzla.com */}
            {defaultTasa && defaultTasa > 0 && (
              <a
                href="https://www.dolarvzla.com"
                target="_blank"
                rel="noreferrer"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all shadow-xs ${
                  isDark
                    ? 'bg-[#242730] hover:bg-[#2e323e] text-[#F3E9DD] border-[#F3E9DD]/20'
                    : 'bg-amber-50/80 hover:bg-amber-100 text-amber-900 border-amber-200'
                }`}
                title="Tasa oficial Euro BCV obtenida de dolarvzla.com"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span className="text-[11px] font-medium text-slate-400">Euro BCV:</span>
                <span className="font-extrabold">{defaultTasa.toLocaleString('es-VE')} Bs.</span>
              </a>
            )}

            {/* Currency selector toggle */}
            <div className={`inline-flex p-0.5 rounded-lg border text-xs font-medium ${
              isDark ? 'bg-[#121316] border-[#F3E9DD]/15' : 'bg-slate-100 border-slate-200'
            }`}>
              <button
                type="button"
                onClick={() => onChangeCurrencyMode('Bs')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  currencyMode === 'Bs'
                    ? isDark ? 'bg-[#F8801D] text-slate-950 font-semibold shadow-xs' : 'bg-white text-slate-900 font-semibold shadow-xs'
                    : isDark ? 'text-[#c5bbae] hover:text-[#F3E9DD]' : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Mostrar valores en Bolívares (Bs.)"
              >
                Bs.
              </button>
              <button
                type="button"
                onClick={() => onChangeCurrencyMode('USD')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  currencyMode === 'USD'
                    ? isDark ? 'bg-[#F8801D] text-slate-950 font-semibold shadow-xs' : 'bg-white text-slate-900 font-semibold shadow-xs'
                    : isDark ? 'text-[#c5bbae] hover:text-[#F3E9DD]' : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Mostrar valores en Dólares ($)"
              >
                $ USD
              </button>
              <button
                type="button"
                onClick={() => onChangeCurrencyMode('both')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  currencyMode === 'both'
                    ? isDark ? 'bg-[#F8801D] text-slate-950 font-semibold shadow-xs' : 'bg-white text-slate-900 font-semibold shadow-xs'
                    : isDark ? 'text-[#c5bbae] hover:text-[#F3E9DD]' : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Mostrar ambos (Bs. y $)"
              >
                Ambos
              </button>
            </div>

            {/* Settings Gear Button */}
            <button
              type="button"
              onClick={onOpenSettings}
              className={`p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
                isDark 
                  ? 'text-slate-300 hover:text-white bg-[#242730] hover:bg-[#2e323e] border-[#F3E9DD]/15' 
                  : 'text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border-slate-200'
              }`}
              title="Configuración de tasas, catálogo y distribución"
              aria-label="Configuración"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* New Sale Main Action Button - Highly Prominent */}
            <button
              type="button"
              onClick={onOpenNewSale}
              className={`inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs font-semibold rounded-xl transition-all shadow-md active:scale-95 cursor-pointer transform hover:-translate-y-0.5 ${
                isDark 
                  ? 'text-slate-950 bg-[#F8801D] hover:bg-[#ffa04d] ring-1 ring-white/20 shadow-[#F8801D]/25 shadow-lg' 
                  : 'text-white bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 shadow-amber-600/30 shadow-lg'
              }`}
            >
              <div className={`p-1 rounded-lg ${isDark ? 'bg-slate-950/20' : 'bg-white/20'}`}>
                <Plus className="w-4 h-4 stroke-[2.5]" />
              </div>
              <span className="text-xs sm:text-sm tracking-tight font-semibold whitespace-nowrap">Registrar Venta</span>
            </button>
          </div>
        </div>

        {/* Navigation & Period Filter Sub-Bar (Hidden in Recetario y Costos) */}
        {activeTab !== 'recetas' && (
        <div className={`flex flex-col sm:flex-row sm:items-center sm:justify-between border-t py-2.5 gap-2 text-xs ${
          isDark ? 'border-white/[0.07]' : 'border-slate-100'
        }`}>
          
          {/* Current Active View Indicator */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.06] text-xs">
            {activeTab === 'ventas' && (
              <>
                <Table className="w-3.5 h-3.5 text-amber-500" />
                <span className="font-semibold text-slate-800 dark:text-slate-200">Registros Detallados</span>
                <span className="hidden sm:inline text-slate-400">• Control de ventas y pedidos</span>
              </>
            )}
            {activeTab === 'gastos' && (
              <>
                <Package className="w-3.5 h-3.5 text-sky-400" />
                <span className="font-semibold text-slate-800 dark:text-slate-200">Gastos e Insumos</span>
                <span className="hidden sm:inline text-slate-400">• Compras, insumos y proveedores</span>
              </>
            )}
            {activeTab === 'acumulado' && (
              <>
                <Layers className="w-3.5 h-3.5 text-amber-500" />
                <span className="font-semibold text-slate-800 dark:text-slate-200">Resumen Acumulado</span>
                <span className="hidden sm:inline text-slate-400">• Consolidado anual y meses</span>
              </>
            )}
            {activeTab === 'dashboard' && (
              <>
                <LayoutDashboard className="w-3.5 h-3.5 text-amber-500" />
                <span className="font-semibold text-slate-800 dark:text-slate-200">Dashboard & Gráficos</span>
                <span className="hidden sm:inline text-slate-400">• Métricas financieras y KPIs</span>
              </>
            )}
            {activeTab === 'productos' && (
              <>
                <ShoppingBag className="w-3.5 h-3.5 text-amber-500" />
                <span className="font-semibold text-slate-800 dark:text-slate-200">Catálogo y Productos</span>
                <span className="hidden sm:inline text-slate-400">• Precios, tamaños y márgenes</span>
              </>
            )}
            {activeTab === 'inversion' && (
              <>
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                <span className="font-semibold text-slate-800 dark:text-slate-200">Inversión Externa</span>
                <span className="hidden sm:inline text-slate-400">• Inversiones y amortizaciones</span>
              </>
            )}
          </div>

          {/* Calendar & Period Popover Selector (Inspired by reference image) */}
          <div className="relative self-end sm:self-auto" ref={datePickerRef}>
            {/* Trigger Button styled like a modern pill */}
            <button
              type="button"
              onClick={() => {
                setTempYear(selectedYear);
                setTempMonth(selectedMonth);
                setIsDatePickerOpen(!isDatePickerOpen);
              }}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all shadow-sm cursor-pointer select-none ${
                isDatePickerOpen
                  ? isDark
                    ? 'bg-gradient-to-b from-[#2a3044] to-[#1c2030] text-white border-[#F8801D] ring-2 ring-[#F8801D]/30 shadow-md'
                    : 'bg-amber-50 text-amber-900 border-amber-400 ring-2 ring-amber-400/20'
                  : isDark 
                    ? 'bg-gradient-to-b from-[#222736] to-[#171a24] hover:from-[#2a3042] hover:to-[#1e2230] text-white border-white/[0.12] hover:border-white/[0.2] shadow-sm' 
                    : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-200'
              }`}
              title="Seleccionar período o mes"
              aria-expanded={isDatePickerOpen}
            >
              <div className={`p-1 rounded-lg ${
                isDark ? 'bg-[#F8801D]/20 text-[#F8801D]' : 'bg-amber-100 text-amber-700'
              }`}>
                <Calendar className="w-3.5 h-3.5 stroke-[2.5]" />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-xs text-slate-900 dark:text-white">
                  {selectedMonth === 'all'
                    ? `Todo el Año ${selectedYear}`
                    : `${MONTH_NAMES_ES[(selectedMonth as number) - 1]} ${selectedYear}`}
                </span>
                
                {/* Status Dot on the header trigger button */}
                {selectedMonth !== 'all' && (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      currentHasData
                        ? 'bg-[#F8801D] ring-2 ring-amber-400/30 animate-pulse'
                        : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                    title={currentHasData ? 'Mes con actividad registrada' : 'Mes sin registros'}
                  />
                )}
              </div>

              <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${isDatePickerOpen ? 'rotate-180 text-amber-500' : ''}`} />
            </button>

            {/* Popover Card */}
            {isDatePickerOpen && (
              <div className={`absolute right-0 top-full mt-2 z-50 w-[330px] sm:w-[370px] p-4 sm:p-5 rounded-3xl shadow-2xl border transition-all animate-in fade-in zoom-in-95 duration-150 ${
                isDark 
                  ? 'bg-[#181a20] border-[#F3E9DD]/15 text-[#F3E9DD] shadow-black/60' 
                  : 'bg-white border-slate-200 text-slate-800 shadow-slate-900/15'
              }`}>
                {/* Header row: Title + Stylized Orange Calendar Icon (as in user reference image) */}
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-[#242838]">
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
                      Seleccionar Fecha
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Filtra ventas, gastos y finanzas por período
                    </p>
                  </div>

                  {/* Stylized Calendar Badge (Matches reference image with orange gradient & day/month) */}
                  <div className="relative w-11 h-11 rounded-2xl bg-gradient-to-b from-amber-500 to-orange-500 text-white shadow-md shadow-orange-500/25 flex flex-col items-center justify-center shrink-0 border border-orange-400/40">
                    <div className="absolute -top-1 left-2.5 w-1.5 h-2 bg-amber-800/80 rounded-full" />
                    <div className="absolute -top-1 right-2.5 w-1.5 h-2 bg-amber-800/80 rounded-full" />
                    <span className="text-[9px] font-black uppercase tracking-wider opacity-90 leading-none">
                      {tempMonth === 'all' ? 'AÑO' : (MONTH_NAMES_ES[(tempMonth as number) - 1] || '').slice(0, 3)}
                    </span>
                    <span className="text-sm font-black leading-tight">
                      {tempMonth === 'all' ? tempYear.toString().slice(-2) : String(tempMonth).padStart(2, '0')}
                    </span>
                  </div>
                </div>

                {/* Sub-header row: Year selector pill + 'Todo el Año' quick button */}
                <div className="my-3 flex items-center justify-between gap-2">
                  {/* Year selector pill with dropdown */}
                  <div className="relative">
                    <select
                      value={tempYear}
                      onChange={(e) => setTempYear(Number(e.target.value))}
                      className={`appearance-none pl-3 pr-7 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer outline-none ${
                        isDark
                          ? 'bg-[#242730] text-white border-[#F3E9DD]/15 hover:border-amber-500/50 [&>option]:bg-[#181a20]'
                          : 'bg-slate-100 text-slate-800 border-slate-200 hover:border-amber-400'
                      }`}
                    >
                      {availableYears.map((yr) => (
                        <option key={yr} value={yr}>
                          Año {yr}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>

                  {/* Quick 'Todo el Año' button */}
                  <button
                    type="button"
                    onClick={() => setTempMonth('all')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      tempMonth === 'all'
                        ? isDark 
                          ? 'bg-[#F8801D] text-slate-950 font-black shadow-xs border-[#F8801D]'
                          : 'bg-gradient-to-r from-amber-600 to-orange-600 text-white font-black shadow-xs border-amber-600'
                        : isDark
                          ? 'bg-[#242730] text-[#c5bbae] border-[#F3E9DD]/15 hover:bg-[#2d3240] hover:text-white'
                          : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                    }`}
                  >
                    Todo el Año {tempYear}
                  </button>
                </div>

                {/* 12 Months Visual Grid with Color Indicators */}
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 my-3">
                  {MONTH_NAMES_ES.map((name, idx) => {
                    const mNum = idx + 1;
                    const isSelected = tempMonth === mNum;
                    const activity = activityMap[`${tempYear}-${mNum}`];
                    const salesCount = activity?.salesCount || 0;
                    const expensesCount = activity?.expensesCount || 0;
                    const hasData = salesCount > 0 || expensesCount > 0;

                    return (
                      <button
                        key={mNum}
                        type="button"
                        onClick={() => setTempMonth(mNum)}
                        className={`p-2 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                          isSelected
                            ? isDark
                              ? 'bg-[#F8801D] text-slate-950 border-[#F8801D] font-black shadow-md shadow-orange-500/25 ring-2 ring-[#F8801D]/40'
                              : 'bg-gradient-to-r from-amber-500 to-orange-500 text-white border-amber-500 font-black shadow-md shadow-amber-500/30'
                            : hasData
                              ? isDark
                                ? 'bg-[#202534] hover:bg-[#282f42] border-amber-500/40 text-white'
                                : 'bg-amber-50/80 hover:bg-amber-100/90 border-amber-300 text-slate-900'
                              : isDark
                                ? 'bg-[#151720] hover:bg-[#1c1f2b] border-[#F3E9DD]/5 text-slate-500 opacity-60'
                                : 'bg-slate-50 hover:bg-slate-100 border-slate-200/60 text-slate-400 opacity-60'
                        }`}
                      >
                        {/* Month short name & dot indicator */}
                        <div className="flex items-center justify-between w-full">
                          <span className={`text-xs font-black ${
                            isSelected 
                              ? isDark ? 'text-slate-950' : 'text-white' 
                              : ''
                          }`}>
                            {name.slice(0, 3)}
                          </span>

                          {/* Distinct color dot showing if data exists */}
                          {hasData ? (
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                isSelected 
                                  ? isDark ? 'bg-slate-950' : 'bg-white' 
                                  : 'bg-amber-500 shadow-xs'
                              }`}
                              title={`${salesCount} ventas`}
                            />
                          ) : (
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 opacity-40 shrink-0" />
                          )}
                        </div>

                        {/* Subtext info */}
                        <div className="mt-1 text-[9px] leading-tight truncate">
                          {hasData ? (
                            <span className={`font-semibold ${
                              isSelected 
                                ? isDark ? 'text-slate-950/90' : 'text-white/90' 
                                : 'text-amber-700 dark:text-amber-300'
                            }`}>
                              {salesCount > 0 ? `${salesCount} vtas` : `${expensesCount} gts`}
                            </span>
                          ) : (
                            <span className="opacity-60">Sin datos</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Legend: Indicator of colors */}
                <div className="flex items-center justify-between pt-2 pb-3 border-t border-slate-100 dark:border-[#242838] text-[10px] text-slate-500 dark:text-slate-400">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#F8801D]" />
                    <span>Con información</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
                    <span>Sin registros</span>
                  </div>
                </div>

                {/* Bottom Confirm Button (Inspired by 'Confirm' button in reference image) */}
                <button
                  type="button"
                  onClick={() => {
                    onSelectYear(tempYear);
                    onSelectMonth(tempMonth);
                    setIsDatePickerOpen(false);
                  }}
                  className={`w-full py-2.5 rounded-2xl text-xs font-semibold transition-all shadow-md active:scale-95 cursor-pointer flex items-center justify-center gap-2 ${
                    isDark
                      ? 'bg-[#F8801D] hover:bg-[#ffa04d] text-slate-950 shadow-orange-500/25'
                      : 'bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white shadow-amber-600/30'
                  }`}
                >
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  <span>
                    Confirmar {tempMonth === 'all' ? `Todo ${tempYear}` : `${MONTH_NAMES_ES[(tempMonth as number) - 1]} ${tempYear}`}
                  </span>
                </button>
              </div>
            )}
          </div>

        </div>
        )}
      </div>
    </header>
  );
};
