import React, { useState, useMemo } from 'react';
import { 
  Layers, 
  TrendingUp, 
  Calendar, 
  Receipt, 
  ShoppingBag, 
  ChefHat, 
  Flame, 
  Wallet, 
  Download,
  FileSpreadsheet,
  ArrowRight,
  Sparkles,
  Wrench,
  Package,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  ArrowDownRight,
  ShieldCheck,
  Scale,
  Zap,
  Info,
  Coins
} from 'lucide-react';
import { CostDistributionConfig, ExpenseItem, Sale, SummaryTotals } from '../types';
import { calculateSummaries, formatBs, formatPercent, formatUSD, getMonthName, MONTH_NAMES_ES, parseYearMonth } from '../utils/calculations';
import { calculateRolling3MonthSummary, getExpensesForMonth, getSalesForMonth } from '../utils/cashFlowEngine';

interface AcumuladoSummaryViewProps {
  allSales: Sale[];
  expenses?: ExpenseItem[];
  selectedYear: number;
  selectedMonth?: number | 'all';
  config: CostDistributionConfig;
  currencyMode: 'Bs' | 'USD' | 'both';
  onSelectMonth: (month: number) => void;
  onOpenSheetsSync: () => void;
  summary?: SummaryTotals;
}

export const AcumuladoSummaryView: React.FC<AcumuladoSummaryViewProps> = ({
  allSales,
  expenses = [],
  selectedYear,
  selectedMonth = 'all',
  config,
  currencyMode,
  onSelectMonth,
  onOpenSheetsSync,
  summary,
}) => {
  const isUSD = currencyMode === 'USD';
  const isBs = currencyMode === 'Bs';
  const isBoth = currencyMode === 'both';

  // Target month for the 3-month rolling window (defaults to November [11] or current month)
  const defaultTargetMonth = useMemo(() => {
    if (typeof selectedMonth === 'number') return selectedMonth;
    // Look for latest month with sales or expenses in selectedYear
    const salesMonths = allSales
      .filter((s) => parseYearMonth(s.fecha).year === selectedYear)
      .map((s) => parseYearMonth(s.fecha).month);
    const expMonths = expenses
      .filter((e) => parseInt(e.fecha.split('-')[0], 10) === selectedYear)
      .map((e) => parseInt(e.fecha.split('-')[1], 10));
    const allKnown = [...salesMonths, ...expMonths];
    if (allKnown.length > 0) {
      return Math.max(...allKnown);
    }
    return 11; // Noviembre by default
  }, [selectedMonth, allSales, expenses, selectedYear]);

  const [activeTargetMonth, setActiveTargetMonth] = useState<number>(defaultTargetMonth);
  const [showInversionDetails, setShowInversionDetails] = useState<boolean>(true);

  // Compute the rolling 3-month summary
  const rolling3Summary = useMemo(() => {
    return calculateRolling3MonthSummary(allSales, expenses, selectedYear, activeTargetMonth);
  }, [allSales, expenses, selectedYear, activeTargetMonth]);

  // Compute monthly breakdown for selected year for the consolidated matrix
  const monthlySummaries = useMemo(() => {
    return Array.from({ length: 12 }, (_, i) => {
      const monthNum = i + 1;
      const monthSales = getSalesForMonth(allSales, selectedYear, monthNum);
      const monthExpenses = getExpensesForMonth(expenses, selectedYear, monthNum);
      const summary = calculateSummaries(monthSales);

      const invExpenses = monthExpenses.filter((e) => e.tipo === 'inversion');
      const invUSD = invExpenses.reduce((s, e) => s + e.costoUSD, 0);
      const invBs = invExpenses.reduce((s, e) => s + e.costoBs, 0);

      const reabExpenses = monthExpenses.filter((e) => e.tipo === 'reabastecimiento');
      const reabGastadoUSD = reabExpenses.reduce((s, e) => s + e.costoUSD, 0);
      const reabPresupuestoUSD = summary.totalReabastecimientoUSD || (summary.totalVentasUSD * config.reabastecimiento);
      const sobrecostoUSD = Math.max(0, reabGastadoUSD - reabPresupuestoUSD);

      const gananciaTeoricaUSD = summary.totalGananciaLimpiaUSD || (summary.totalVentasUSD * config.gananciaLimpia);
      const saldoLiquidoUSD = Math.max(0, gananciaTeoricaUSD - invUSD - sobrecostoUSD);

      return {
        monthNumber: monthNum,
        name: MONTH_NAMES_ES[i],
        salesCount: monthSales.length,
        summary,
        invUSD,
        invBs,
        invCount: invExpenses.length,
        sobrecostoUSD,
        saldoLiquidoUSD,
      };
    });
  }, [allSales, expenses, selectedYear, config]);

  // Compute total for the entire selected year
  const yearSales = useMemo(() => {
    return allSales.filter((s) => parseYearMonth(s.fecha).year === selectedYear);
  }, [allSales, selectedYear]);

  const yearSummary = useMemo(() => {
    return calculateSummaries(yearSales);
  }, [yearSales]);

  // Dynamic values based on currency mode
  const yearEffReab = yearSummary.totalVentasBs > 0 ? (yearSummary.totalReabastecimientoBs / yearSummary.totalVentasBs) : config.reabastecimiento;
  const yearEffMama = yearSummary.totalVentasBs > 0 ? (yearSummary.totalPagoMamaBs / yearSummary.totalVentasBs) : config.pagoMama;
  const yearEffLuz = yearSummary.totalVentasBs > 0 ? (yearSummary.totalLuzGasBs / yearSummary.totalVentasBs) : config.luzGas;
  const yearEffGan = yearSummary.totalVentasBs > 0 ? (yearSummary.totalGananciaLimpiaBs / yearSummary.totalVentasBs) : config.gananciaLimpia;

  const displayAmt = (bs: number, usd: number) => {
    if (isUSD) return formatUSD(usd);
    if (isBs) return formatBs(bs);
    return `${formatUSD(usd)} • ${formatBs(bs)}`;
  };

  return (
    <div className="space-y-6">
      
      {/* Header Banner */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-5 border border-slate-200 dark:border-[#292f42] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/40">
              <Layers className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Auditoría de Ganancias y Flujo de Inversión
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Ventana móvil de 3 meses: trazabilidad de ganancia generada vs. moldes, equipos y stock de insumos ({currencyMode === 'USD' ? '$ USD' : currencyMode === 'Bs' ? 'Bolívares (Bs.)' : 'Doble Moneda'})
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Target Month Selector for Rolling Window */}
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-[#1c202c] p-1 rounded-xl border border-slate-200 dark:border-[#292f42]">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 px-2">
              Ventana hasta:
            </span>
            <select
              value={activeTargetMonth}
              onChange={(e) => setActiveTargetMonth(parseInt(e.target.value, 10))}
              aria-label="Seleccionar mes de cierre para ventana de 3 meses"
              className="text-xs font-semibold bg-white dark:bg-[#151821] text-slate-900 dark:text-white px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#292f42] cursor-pointer focus:outline-none"
            >
              {MONTH_NAMES_ES.map((name, idx) => (
                <option key={idx + 1} value={idx + 1}>
                  {name} {selectedYear}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onOpenSheetsSync}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-700/50 rounded-xl transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="hidden sm:inline">Exportar Sheets</span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 1. SECCIÓN PRINCIPAL: ACUMULACIÓN GENERAL DE LOS ÚLTIMOS 3 MESES           */}
      {/* ========================================================================= */}
      <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-amber-950 text-white rounded-3xl p-5 sm:p-6 shadow-md border border-slate-800 relative overflow-hidden">
        {/* Glow ambient background decoration */}
        <div className="absolute -top-24 -right-24 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-80 h-80 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        {/* Section Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-white/10 relative z-10">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-400 text-slate-950">
                Trimestre Móvil
              </span>
              <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                Flujo de Ganancias y Destino de Capital ({rolling3Summary.windowLabel})
              </h3>
            </div>
            <p className="text-xs text-slate-300 mt-1">
              Consolidado de los últimos 3 meses: muestra cuánto dinero generaste en tortas y exactamente en qué se invirtió ese dinero.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300 bg-white/5 border border-white/10 px-3 py-1.5 rounded-xl">
            <Calendar className="w-3.5 h-3.5 text-amber-400" />
            <span>Meses: <strong>{rolling3Summary.months.map(m => m.name).join(' • ')}</strong></span>
          </div>
        </div>

        {/* Top 4 Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-5 relative z-10">
          
          {/* Card 1: Total Ganancia Generada */}
          <div className="bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl p-4 transition-all">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-slate-300 block">Ganancia Generada</span>
                <div className="text-2xl font-black text-emerald-400 mt-1.5">
                  {displayAmt(rolling3Summary.totalGananciaGeneradaBs, rolling3Summary.totalGananciaGeneradaUSD)}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Ventas: <span className="font-semibold text-slate-200">{displayAmt(rolling3Summary.totalVentasBs, rolling3Summary.totalVentasUSD)}</span>
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  <TrendingUp className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-lg whitespace-nowrap">
                  {rolling3Summary.totalVentasUSD > 0
                    ? `${Math.round((rolling3Summary.totalGananciaGeneradaUSD / rolling3Summary.totalVentasUSD) * 100)}%`
                    : '0%'}
                </span>
              </div>
            </div>
          </div>

          {/* Card 2: Inversión en Moldes y Equipos */}
          <div className="bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl p-4 transition-all">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-slate-300 block">Inversión (Moldes / Equipos)</span>
                <div className="text-2xl font-black text-amber-300 mt-1.5">
                  {displayAmt(rolling3Summary.totalInversionEquiposBs, rolling3Summary.totalInversionEquiposUSD)}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  {rolling3Summary.inversionItemsCount} compras de moldes y equipos
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span className="p-1.5 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30">
                  <Wrench className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-bold text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-lg whitespace-nowrap">
                  {rolling3Summary.porcentajeReinvertidoEquipos}%
                </span>
              </div>
            </div>
          </div>

          {/* Card 3: Sobrecosto / Stock de Insumos */}
          <div className="bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl p-4 transition-all">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-slate-300 block">Stock / Sobrecosto Insumos</span>
                <div className="text-2xl font-black text-purple-300 mt-1.5">
                  {displayAmt(rolling3Summary.totalSobrecostoInsumosBs, rolling3Summary.totalSobrecostoInsumosUSD)}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Harina, azúcar y empaques en almacén
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span className="p-1.5 rounded-lg bg-purple-500/20 text-purple-400 border border-purple-500/30">
                  <Package className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-bold text-purple-300 bg-purple-500/15 border border-purple-500/30 px-2 py-0.5 rounded-lg whitespace-nowrap">
                  {rolling3Summary.porcentajeStockInsumos}%
                </span>
              </div>
            </div>
          </div>

          {/* Card 4: Saldo Líquido Real en Mano */}
          <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-2xl p-4 transition-all">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-emerald-200 block">Saldo Líquido Real en Mano</span>
                <div className="text-2xl font-black text-emerald-300 mt-1.5">
                  {displayAmt(rolling3Summary.saldoLiquidoRealEnManoBs, rolling3Summary.saldoLiquidoRealEnManoUSD)}
                </div>
                <p className="text-[11px] text-emerald-200/80 mt-1">
                  Dinero libre disponible en caja
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span className="p-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold">
                  <Wallet className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-bold text-slate-950 bg-emerald-300 px-2 py-0.5 rounded-lg whitespace-nowrap">
                  {rolling3Summary.porcentajeSaldoLibre}%
                </span>
              </div>
            </div>
          </div>

        </div>

        {/* ========================================================================= */}
        {/* 2. CARD DE TRAZABILIDAD: OCTUBRE FINANCIA NOVIEMBRE                      */}
        {/* ========================================================================= */}
        <div className="mt-5 bg-white/5 border border-white/10 rounded-2xl p-4 sm:p-5 relative z-10">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="p-1 rounded-md bg-amber-500/20 text-amber-300">
                  <Zap className="w-3.5 h-3.5" />
                </span>
                <h4 className="text-sm font-bold text-white">
                  Trazabilidad de Fondos: {rolling3Summary.carryoverDetail.mesAnteriorNombre} financia las compras de {rolling3Summary.carryoverDetail.mesActualNombre}
                </h4>
              </div>
              <p className="text-xs text-slate-300 mt-1 max-w-3xl">
                Tus compras de moldes y equipamiento anotadas en {rolling3Summary.carryoverDetail.mesActualNombre} ({formatUSD(rolling3Summary.carryoverDetail.inversionesMesActualUSD)}) son financiadas con la ganancia líquida que dejó {rolling3Summary.carryoverDetail.mesAnteriorNombre} ({formatUSD(rolling3Summary.carryoverDetail.gananciaMesAnteriorUSD)}). Así tu ganancia propia de {rolling3Summary.carryoverDetail.mesActualNombre} se mantiene protegida.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowInversionDetails(!showInversionDetails)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white/10 hover:bg-white/20 text-amber-200 rounded-xl transition-colors cursor-pointer shrink-0 self-start md:self-auto"
            >
              <span>{showInversionDetails ? 'Ocultar Moldes' : 'Ver Moldes Comprados'}</span>
              {showInversionDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Stepper Flow of Funds */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 mt-4 pt-3 border-t border-white/10">
            <div className="bg-black/20 rounded-xl p-3 border border-white/5">
              <div className="text-[10px] uppercase font-bold text-slate-400">1. Ganancia {rolling3Summary.carryoverDetail.mesAnteriorNombre}</div>
              <div className="text-base font-bold text-emerald-400 mt-1">
                {displayAmt(rolling3Summary.carryoverDetail.gananciaMesAnteriorBs, rolling3Summary.carryoverDetail.gananciaMesAnteriorUSD)}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">Fondo base disponible</div>
            </div>

            <div className="bg-black/20 rounded-xl p-3 border border-amber-500/20">
              <div className="text-[10px] uppercase font-bold text-amber-300">2. Menos Moldes {rolling3Summary.carryoverDetail.mesActualNombre}</div>
              <div className="text-base font-bold text-amber-300 mt-1">
                -{displayAmt(rolling3Summary.carryoverDetail.inversionesMesActualBs, rolling3Summary.carryoverDetail.inversionesMesActualUSD)}
              </div>
              <div className="text-[10px] text-amber-200/70 mt-0.5">{rolling3Summary.carryoverDetail.inversionesMesActualCount} gastos de moldes y aros</div>
            </div>

            <div className="bg-black/20 rounded-xl p-3 border border-white/5">
              <div className="text-[10px] uppercase font-bold text-slate-400">3. Remanente de {rolling3Summary.carryoverDetail.mesAnteriorNombre}</div>
              <div className="text-base font-bold text-slate-200 mt-1">
                {displayAmt(rolling3Summary.carryoverDetail.remanenteMesAnteriorBs, rolling3Summary.carryoverDetail.remanenteMesAnteriorUSD)}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">Saldo que aún te sobró</div>
            </div>

            <div className="bg-emerald-950/60 rounded-xl p-3 border border-emerald-500/30">
              <div className="text-[10px] uppercase font-bold text-emerald-300">4. Total Caja Disponible Hoy</div>
              <div className="text-base font-black text-emerald-300 mt-1">
                {displayAmt(rolling3Summary.carryoverDetail.saldoTotalDisponibleBs, rolling3Summary.carryoverDetail.saldoTotalDisponibleUSD)}
              </div>
              <div className="text-[10px] text-emerald-200/80 mt-0.5">Remanente + Ganancia {rolling3Summary.carryoverDetail.mesActualNombre}</div>
            </div>
          </div>

          {/* ========================================================================= */}
          {/* 3. DESGLOSE DE LOS MOLDES Y EQUIPOS COMPRADOS                            */}
          {/* ========================================================================= */}
          {showInversionDetails && (
            <div className="mt-4 pt-4 border-t border-white/10 animate-in fade-in duration-200">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Detalle de los Moldes y Equipos Comprados con esta Ganancia ({rolling3Summary.inversionItemsCount} compras):</span>
                </span>
                <span className="text-[11px] text-slate-400">
                  Total Invertido: <strong>{displayAmt(rolling3Summary.totalInversionEquiposBs, rolling3Summary.totalInversionEquiposUSD)}</strong>
                </span>
              </div>

              {rolling3Summary.inversionItems.length === 0 ? (
                <div className="p-4 rounded-xl bg-black/20 text-center text-xs text-slate-400">
                  No hay gastos de tipo inversión registrados en este trimestre.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-white/10 bg-black/30">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-slate-400 text-[11px]">
                        <th className="py-2.5 px-3">Fecha</th>
                        <th className="py-2.5 px-3">Equipo / Molde</th>
                        <th className="py-2.5 px-3">Proveedor</th>
                        <th className="py-2.5 px-3">Contenido / Medida</th>
                        <th className="py-2.5 px-3 text-right">Costo USD</th>
                        <th className="py-2.5 px-3 text-right">Costo Bs.</th>
                        <th className="py-2.5 px-3 text-center">Estado de Fondo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-slate-200">
                      {rolling3Summary.inversionItems.map((item) => (
                        <tr key={item.id} className="hover:bg-white/5 transition-colors">
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                            {item.fecha}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-white">
                            {item.nombre}
                          </td>
                          <td className="py-2.5 px-3 text-slate-300">
                            {item.proveedor || 'Sin proveedor'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-400">
                            {item.pesoOContenido || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-amber-300">
                            {formatUSD(item.costoUSD)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-medium text-slate-300">
                            {formatBs(item.costoBs)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Pagado con Ganancia</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

        </div>

      </div>

      {/* ========================================================================= */}
      {/* 4. TABLA CONSOLIDADA MES POR MES DEL AÑO CON COLUMNAS DE FLUJO REAL       */}
      {/* ========================================================================= */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs overflow-hidden">
        <div className="p-4 bg-slate-50/80 dark:bg-[#1c202c] border-b border-slate-200 dark:border-[#292f42] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Desglose Mes por Mes ({selectedYear}) — Matriz Operativa y Flujo Real
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compara la ganancia de ventas, las compras de moldes/equipos y el saldo líquido real en caja
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-[#151821] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#292f42] self-start sm:self-auto">
            12 Meses del Período
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 dark:bg-[#1c202c] border-b border-slate-200 dark:border-[#292f42] text-slate-600 dark:text-slate-300 font-medium text-[11px]">
                <th className="py-3 px-4 font-medium">Mes</th>
                <th className="py-3 px-3 text-center font-medium">Ventas</th>
                <th className="py-3 px-3 text-center font-medium">Unid.</th>
                
                {/* Ventas Columns */}
                {isUSD ? (
                  <th className="py-3 px-3 text-right font-medium">Total Ventas ($ USD)</th>
                ) : isBs ? (
                  <th className="py-3 px-3 text-right font-medium">Total Ventas (Bs.)</th>
                ) : (
                  <>
                    <th className="py-3 px-3 text-right font-medium">Ventas (Bs.)</th>
                    <th className="py-3 px-3 text-right font-medium">Ventas ($)</th>
                  </>
                )}

                {/* Pillars */}
                <th className="py-3 px-3 text-right text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 font-medium">
                  Reabastecimiento ({formatPercent(config.reabastecimiento)})
                </th>
                <th className="py-3 px-3 text-right text-pink-800 dark:text-pink-300 bg-pink-50 dark:bg-pink-950/30 font-medium">
                  Mamá ({formatPercent(config.pagoMama)})
                </th>
                <th className="py-3 px-3 text-right text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 font-medium">
                  Ganancia Ventas
                </th>
                
                {/* Real Cash Flow Columns */}
                <th className="py-3 px-3 text-right text-amber-900 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-900/30 font-medium">
                  Inversión (Moldes)
                </th>
                <th className="py-3 px-3 text-right text-purple-900 dark:text-purple-200 bg-purple-100/70 dark:bg-purple-900/30 font-medium">
                  Stock Insumos
                </th>
                <th className="py-3 px-4 text-right text-emerald-950 dark:text-emerald-200 bg-emerald-100/80 dark:bg-emerald-900/40 font-bold">
                  Saldo Líquido Real
                </th>
                <th className="py-3 px-3 text-center font-medium">Ver</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#242938] text-slate-700 dark:text-slate-300">
              {monthlySummaries.map((m) => {
                const hasData = m.salesCount > 0 || m.invCount > 0;
                
                // Formatted values
                const rowVentasBs = m.summary.totalVentasBs > 0 ? formatBs(m.summary.totalVentasBs) : '—';
                const rowVentasUSD = m.summary.totalVentasUSD > 0 ? formatUSD(m.summary.totalVentasUSD) : '—';

                const mEffReab = m.summary.totalVentasBs > 0 ? m.summary.totalReabastecimientoBs / m.summary.totalVentasBs : config.reabastecimiento;
                const mEffMama = m.summary.totalVentasBs > 0 ? m.summary.totalPagoMamaBs / m.summary.totalVentasBs : config.pagoMama;
                const mEffGan = m.summary.totalVentasBs > 0 ? m.summary.totalGananciaLimpiaBs / m.summary.totalVentasBs : config.gananciaLimpia;

                const rowReab = isUSD
                  ? (m.summary.totalVentasUSD > 0 ? formatUSD(m.summary.totalVentasUSD * mEffReab) : '—')
                  : (m.summary.totalReabastecimientoBs > 0 ? formatBs(m.summary.totalReabastecimientoBs) : '—');

                const rowMama = isUSD
                  ? (m.summary.totalVentasUSD > 0 ? formatUSD(m.summary.totalVentasUSD * mEffMama) : '—')
                  : (m.summary.totalPagoMamaBs > 0 ? formatBs(m.summary.totalPagoMamaBs) : '—');

                const rowGanancia = isUSD
                  ? (m.summary.totalVentasUSD > 0 ? formatUSD(m.summary.totalVentasUSD * mEffGan) : '—')
                  : (m.summary.totalGananciaLimpiaBs > 0 ? formatBs(m.summary.totalGananciaLimpiaBs) : '—');

                return (
                  <tr 
                    key={m.monthNumber} 
                    className={`hover:bg-slate-50 dark:hover:bg-[#1e2332] transition-colors ${!hasData ? 'opacity-40' : ''}`}
                  >
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${hasData ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'}`} />
                      {m.name}
                    </td>
                    <td className="py-3 px-3 text-center font-medium dark:text-slate-300">
                      {m.salesCount > 0 ? `${m.salesCount} ventas` : '—'}
                    </td>
                    <td className="py-3 px-3 text-center font-semibold text-slate-800 dark:text-slate-200">
                      {m.summary.totalCantidad > 0 ? m.summary.totalCantidad : '—'}
                    </td>

                    {/* Ventas Values */}
                    {isUSD ? (
                      <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white">
                        {rowVentasUSD}
                      </td>
                    ) : isBs ? (
                      <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white">
                        {rowVentasBs}
                      </td>
                    ) : (
                      <>
                        <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white">
                          {rowVentasBs}
                        </td>
                        <td className="py-3 px-3 text-right font-medium text-slate-600 dark:text-slate-300">
                          {rowVentasUSD}
                        </td>
                      </>
                    )}

                    {/* Reabastecimiento */}
                    <td className="py-3 px-3 text-right font-semibold text-amber-900 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20">
                      {rowReab}
                    </td>

                    {/* Pago Mamá */}
                    <td className="py-3 px-3 text-right font-semibold text-pink-900 dark:text-pink-300 bg-pink-50/70 dark:bg-pink-950/20">
                      {rowMama}
                    </td>

                    {/* Ganancia Limpia */}
                    <td className="py-3 px-3 text-right font-bold text-emerald-900 dark:text-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/30">
                      {rowGanancia}
                    </td>

                    {/* Inversión Moldes */}
                    <td className="py-3 px-3 text-right font-semibold text-amber-950 dark:text-amber-200 bg-amber-100/50 dark:bg-amber-950/30">
                      {m.invUSD > 0 ? (
                        <div>
                          <span>{formatUSD(m.invUSD)}</span>
                          <span className="block text-[10px] text-amber-700 dark:text-amber-400 font-normal">
                            ({m.invCount} {m.invCount === 1 ? 'ítem' : 'ítems'})
                          </span>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>

                    {/* Sobrecosto Insumos */}
                    <td className="py-3 px-3 text-right font-semibold text-purple-950 dark:text-purple-200 bg-purple-100/50 dark:bg-purple-950/30">
                      {m.sobrecostoUSD > 0 ? formatUSD(m.sobrecostoUSD) : '—'}
                    </td>

                    {/* Saldo Líquido Real */}
                    <td className="py-3 px-4 text-right font-black text-emerald-950 dark:text-emerald-200 bg-emerald-100/80 dark:bg-emerald-950/50">
                      {m.saldoLiquidoUSD > 0 ? formatUSD(m.saldoLiquidoUSD) : '—'}
                    </td>

                    <td className="py-3 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => onSelectMonth(m.monthNumber)}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/50 rounded-md transition-colors cursor-pointer"
                        title={`Ir a ${m.name}`}
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-200 dark:bg-[#1c202c] font-semibold text-slate-900 dark:text-white text-xs border-t-2 border-slate-300 dark:border-[#38415a]">
                <td className="py-3.5 px-4 font-semibold">
                  Total Año {selectedYear}
                </td>
                <td className="py-3.5 px-3 text-center font-medium">
                  {yearSummary.totalPedidos} ventas
                </td>
                <td className="py-3.5 px-3 text-center font-medium">
                  {yearSummary.totalCantidad} unid.
                </td>

                {/* Footer Ventas */}
                {isUSD ? (
                  <td className="py-3.5 px-3 text-right font-semibold text-slate-900 dark:text-white">
                    {formatUSD(yearSummary.totalVentasUSD)}
                  </td>
                ) : isBs ? (
                  <td className="py-3.5 px-3 text-right font-semibold text-slate-900 dark:text-white">
                    {formatBs(yearSummary.totalVentasBs)}
                  </td>
                ) : (
                  <>
                    <td className="py-3.5 px-3 text-right font-semibold text-slate-900 dark:text-white">
                      {formatBs(yearSummary.totalVentasBs)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-medium text-slate-700 dark:text-slate-300">
                      {formatUSD(yearSummary.totalVentasUSD)}
                    </td>
                  </>
                )}

                {/* Footer Reabastecimiento */}
                <td className="py-3.5 px-3 text-right font-bold text-amber-950 dark:text-amber-200 bg-amber-100/90 dark:bg-amber-950/40">
                  {isUSD 
                    ? formatUSD(yearSummary.totalVentasUSD * yearEffReab)
                    : formatBs(yearSummary.totalReabastecimientoBs)}
                </td>

                {/* Footer Pago Mamá */}
                <td className="py-3.5 px-3 text-right font-bold text-pink-950 dark:text-pink-200 bg-pink-100/90 dark:bg-pink-950/40">
                  {isUSD 
                    ? formatUSD(yearSummary.totalVentasUSD * yearEffMama)
                    : formatBs(yearSummary.totalPagoMamaBs)}
                </td>

                {/* Footer Ganancia Limpia */}
                <td className="py-3.5 px-3 text-right font-extrabold text-emerald-950 dark:text-emerald-200 bg-emerald-100/90 dark:bg-emerald-950/50">
                  {isUSD 
                    ? formatUSD(yearSummary.totalVentasUSD * yearEffGan)
                    : formatBs(yearSummary.totalGananciaLimpiaBs)}
                </td>

                {/* Footer Inversión */}
                <td className="py-3.5 px-3 text-right font-bold text-amber-950 dark:text-amber-200 bg-amber-200/50 dark:bg-amber-900/40">
                  {formatUSD(monthlySummaries.reduce((acc, m) => acc + m.invUSD, 0))}
                </td>

                {/* Footer Sobrecosto */}
                <td className="py-3.5 px-3 text-right font-bold text-purple-950 dark:text-purple-200 bg-purple-200/50 dark:bg-purple-900/40">
                  {formatUSD(monthlySummaries.reduce((acc, m) => acc + m.sobrecostoUSD, 0))}
                </td>

                {/* Footer Saldo Líquido Real */}
                <td className="py-3.5 px-4 text-right font-black text-emerald-950 dark:text-emerald-200 bg-emerald-200/60 dark:bg-emerald-900/60">
                  {formatUSD(monthlySummaries.reduce((acc, m) => acc + m.saldoLiquidoUSD, 0))}
                </td>

                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Arqueo de Entradas en Caja (Efectivo USD, Efectivo Bs, Banco/Digital) */}
      <div className="bg-white dark:bg-[#151821] rounded-xl p-3.5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300/40">
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <span className="font-extrabold text-slate-900 dark:text-white text-xs block">
              Entradas en Efectivo y Banco (Arqueo de Caja)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
              Efectivo real en caja tras vueltos y pagos digitales
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          {/* Efectivo USD */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
            <span className="text-emerald-800 dark:text-emerald-300 font-bold text-xs">💵 Efectivo USD:</span>
            <span className="font-black text-emerald-900 dark:text-emerald-100 text-sm">
              {formatUSD((summary || yearSummary).totalEfectivoUSD || 0)}
            </span>
          </div>

          {/* Banco / Pago Móvil / Digital */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60">
            <span className="text-blue-800 dark:text-blue-300 font-bold text-xs">📲 Banco / Pago Móvil:</span>
            <span className="font-black text-blue-900 dark:text-blue-100 text-sm">
              {formatBs((summary || yearSummary).totalDigitalBs || 0)}
            </span>
          </div>
        </div>
      </div>

    </div>
  );
};
