import React, { useState, useMemo } from 'react';
import {
  Layers,
  TrendingUp,
  ShoppingBag,
  Flame,
  Wallet,
  FileSpreadsheet,
  ArrowRight,
  Wrench,
  ChevronDown,
  ChevronUp,
  Coins,
  ArrowUpRight,
  Calendar,
  HandCoins,
} from 'lucide-react';
import { CostDistributionConfig, ExpenseItem, Sale, SummaryTotals } from '../types';
import { formatBs, formatUSD, MONTH_NAMES_ES, parseYearMonth } from '../utils/calculations';
import { formatProducerLabel } from '../utils/storage';
import {
  aggregateCashFlowMonths,
  calculateMonthCashFlow,
  getPreviousMonth,
} from '../utils/cashFlowEngine';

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
  producerName?: string;
}

type AuditScope = 'year' | 'quarter' | 'month';

export const AcumuladoSummaryView: React.FC<AcumuladoSummaryViewProps> = ({
  allSales,
  expenses = [],
  selectedYear,
  selectedMonth = 'all',
  config,
  currencyMode,
  onSelectMonth,
  onOpenSheetsSync,
  producerName = '',
}) => {
  const producerLabel = formatProducerLabel(producerName);
  const isUSD = currencyMode === 'USD';
  const isBs = currencyMode === 'Bs';

  const latestActiveMonth = useMemo(() => {
    if (typeof selectedMonth === 'number') return selectedMonth;
    const salesMonths = allSales
      .filter((s) => parseYearMonth(s.fecha).year === selectedYear)
      .map((s) => parseYearMonth(s.fecha).month);
    const expMonths = expenses
      .filter((e) => parseInt((e.fecha || '').split('-')[0], 10) === selectedYear)
      .map((e) => parseInt((e.fecha || '').split('-')[1], 10));
    const known = [...salesMonths, ...expMonths].filter((m) => !isNaN(m) && m >= 1 && m <= 12);
    if (known.length > 0) return Math.max(...known);
    return new Date().getMonth() + 1;
  }, [selectedMonth, allSales, expenses, selectedYear]);

  const [auditScope, setAuditScope] = useState<AuditScope>(
    typeof selectedMonth === 'number' ? 'month' : 'year'
  );
  const [focusMonth, setFocusMonth] = useState<number>(latestActiveMonth);
  const [showInversionDetails, setShowInversionDetails] = useState<boolean>(false);

  // Sync focusMonth when parent selectedMonth changes explicitly
  React.useEffect(() => {
    if (typeof selectedMonth === 'number') {
      setFocusMonth(selectedMonth);
      setAuditScope('month');
    }
  }, [selectedMonth]);

  // 12-month cash flow breakdown for selectedYear
  const monthlyRecords = useMemo(() => {
    return Array.from({ length: 12 }, (_, idx) =>
      calculateMonthCashFlow(allSales, expenses, selectedYear, idx + 1, config)
    );
  }, [allSales, expenses, selectedYear, config]);

  // Active audit summary based on chosen scope (Año Completo / Últimos 3 Meses / Mes Puntual)
  const auditSummary = useMemo(() => {
    if (auditScope === 'year') {
      return aggregateCashFlowMonths(monthlyRecords, `Año Completo ${selectedYear}`);
    }
    if (auditScope === 'month') {
      const rec = monthlyRecords[focusMonth - 1] || calculateMonthCashFlow(allSales, expenses, selectedYear, focusMonth, config);
      return aggregateCashFlowMonths([rec], `${rec.monthName} ${selectedYear}`);
    }
    // Rolling 3-month window ending at focusMonth
    const m3 = { year: selectedYear, month: focusMonth };
    const m2 = getPreviousMonth(m3.year, m3.month);
    const m1 = getPreviousMonth(m2.year, m2.month);
    const recs = [m1, m2, m3].map((p) =>
      p.year === selectedYear && monthlyRecords[p.month - 1]
        ? monthlyRecords[p.month - 1]
        : calculateMonthCashFlow(allSales, expenses, p.year, p.month, config)
    );
    const label = `${recs[0].monthName} — ${recs[2].monthName} ${selectedYear}`;
    return aggregateCashFlowMonths(recs, label);
  }, [auditScope, monthlyRecords, selectedYear, focusMonth, allSales, expenses, config]);

  // Year summary for table footer
  const yearSummary = useMemo(
    () => aggregateCashFlowMonths(monthlyRecords, `Total Año ${selectedYear}`),
    [monthlyRecords, selectedYear]
  );

  const displayAmt = (bs: number, usd: number) => {
    if (isUSD) return formatUSD(usd);
    if (isBs) return formatBs(bs);
    return `${formatUSD(usd)} • ${formatBs(bs)}`;
  };

  const displayCompactCell = (bs: number, usd: number, zeroDash = true) => {
    if (zeroDash && Math.abs(usd) < 0.005 && Math.abs(bs) < 0.01) return '—';
    if (isUSD) return formatUSD(usd);
    if (isBs) return formatBs(bs);
    return (
      <div className="leading-tight">
        <div>{formatUSD(usd)}</div>
        <div className="text-xs font-medium text-slate-600 dark:text-slate-300">{formatBs(bs)}</div>
      </div>
    );
  };

  const isPositiveNet = auditSummary.balanceNetoUSD >= 0;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-[#292f42] shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/40">
              <Layers className="w-4 h-4" />
            </span>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Auditoría de Caja y Flujo de Inversión
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Ingresos reales por ventas vs. egresos registrados (insumos, operativos y equipamiento) en{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {currencyMode === 'USD' ? '$ USD' : currencyMode === 'Bs' ? 'Bolívares (Bs.)' : 'Doble Moneda'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Scope Selector */}
          <div className="flex items-center bg-slate-100 dark:bg-[#1c202c] p-1 rounded-xl border border-slate-200 dark:border-[#292f42] text-xs">
            {(
              [
                { id: 'year', label: `Año ${selectedYear}` },
                { id: 'quarter', label: '3 Meses' },
                { id: 'month', label: 'Mes' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAuditScope(opt.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  auditScope === opt.id
                    ? 'bg-white dark:bg-[#252b3d] text-amber-700 dark:text-amber-300 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {auditScope !== 'year' && (
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-[#1c202c] p-1 rounded-xl border border-slate-200 dark:border-[#292f42]">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 pl-2">
                {auditScope === 'quarter' ? 'Hasta:' : 'Mes:'}
              </span>
              <select
                value={focusMonth}
                onChange={(e) => setFocusMonth(parseInt(e.target.value, 10))}
                aria-label="Seleccionar mes para auditoría"
                className="text-xs font-semibold bg-white dark:bg-[#151821] text-slate-900 dark:text-white px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#292f42] cursor-pointer focus:outline-none"
              >
                {MONTH_NAMES_ES.map((name, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {name} {selectedYear}
                  </option>
                ))}
              </select>
            </div>
          )}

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

      {/* ===================================================================== */}
      {/* 1. RESUMEN REAL DE FLUJO DE CAJA DEL PERÍODO                          */}
      {/* ===================================================================== */}
      <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-amber-950 text-white rounded-3xl p-5 sm:p-6 shadow-md border border-slate-800 relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-80 h-80 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/10 relative z-10">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-400 text-slate-950">
                Flujo Real
              </span>
              <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                Resumen de Entradas, Salidas e Inversión ({auditSummary.label})
              </h3>
            </div>
            <p className="text-xs text-slate-300 mt-1">
              Balance real calculado únicamente con ventas registradas y compras efectivas de insumos, servicios y equipamiento.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300 bg-white/5 border border-white/10 px-3 py-1.5 rounded-xl shrink-0">
            <Calendar className="w-3.5 h-3.5 text-amber-400" />
            <span>
              <strong>{auditSummary.salesCount}</strong> ventas • <strong>{auditSummary.totalCantidad}</strong> unid.
            </span>
          </div>
        </div>

        {/* 4 Core KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-5 relative z-10">
          {/* Card 1: Ingresos por Ventas */}
          <div className="bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl p-4 transition-all">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-slate-300 block">Ingresos por Ventas</span>
                <div className="text-xl sm:text-2xl font-black text-emerald-400 mt-1.5">
                  {displayAmt(auditSummary.totalVentasBs, auditSummary.totalVentasUSD)}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  {auditSummary.salesCount} pedidos • {auditSummary.totalCantidad} productos
                </p>
              </div>
              <span className="p-2 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
          </div>

          {/* Card 2: Salidas Operativas (Insumos + Servicios) */}
          <div className="bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl p-4 transition-all">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-slate-300 block">Compras Insumos + Operativo</span>
                <div className="text-xl sm:text-2xl font-black text-sky-300 mt-1.5">
                  {displayAmt(
                    auditSummary.totalInsumosBs + auditSummary.totalOperativoBs,
                    auditSummary.totalInsumosUSD + auditSummary.totalOperativoUSD
                  )}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Insumos: {displayAmt(auditSummary.totalInsumosBs, auditSummary.totalInsumosUSD)}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span className="p-2 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-500/30">
                  <ShoppingBag className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-bold text-sky-300 bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 rounded-lg">
                  {(auditSummary.pctInsumosSobreVentas + auditSummary.pctOperativoSobreVentas).toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          {/* Card 3: Inversión en Moldes y Equipos */}
          <div className="bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl p-4 transition-all">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-slate-300 block">Inversión (Moldes / Equipos)</span>
                <div className="text-xl sm:text-2xl font-black text-amber-300 mt-1.5">
                  {displayAmt(auditSummary.totalInversionBs, auditSummary.totalInversionUSD)}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  {auditSummary.inversionCount} {auditSummary.inversionCount === 1 ? 'compra de activo' : 'compras de activos'}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span className="p-2 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30">
                  <Wrench className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-bold text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-lg">
                  {auditSummary.pctInversionSobreVentas}%
                </span>
              </div>
            </div>
          </div>

          {/* Card 4: Balance Neto Real */}
          <div
            className={`rounded-2xl p-4 transition-all border ${
              isPositiveNet
                ? 'bg-emerald-950/40 border-emerald-500/40'
                : 'bg-rose-950/35 border-rose-500/40'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span
                  className={`text-xs font-medium block ${
                    isPositiveNet ? 'text-emerald-200' : 'text-rose-200'
                  }`}
                >
                  Balance Neto Real
                </span>
                <div
                  className={`text-xl sm:text-2xl font-black mt-1.5 ${
                    isPositiveNet ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {displayAmt(auditSummary.balanceNetoBs, auditSummary.balanceNetoUSD)}
                </div>
                <p
                  className={`text-xs mt-1 ${
                    isPositiveNet ? 'text-emerald-100' : 'text-rose-100'
                  }`}
                >
                  Ingresos menos todas las salidas
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span
                  className={`p-2 rounded-lg font-bold ${
                    isPositiveNet ? 'bg-emerald-500 text-slate-950' : 'bg-rose-500 text-white'
                  }`}
                >
                  <Wallet className="w-4 h-4" />
                </span>
                <span
                  className={`text-xs font-bold px-2 py-0.5 rounded-lg ${
                    isPositiveNet
                      ? 'text-slate-950 bg-emerald-300'
                      : 'text-white bg-rose-500/80'
                  }`}
                >
                  {auditSummary.pctBalanceNetoSobreVentas}%
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Visual Distribution Bar + Stepper */}
        <div className="mt-5 bg-white/5 border border-white/10 rounded-2xl p-4 sm:p-5 relative z-10 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-black/25 rounded-xl p-3 border border-white/5">
              <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
                <span>1. Compras de Insumos</span>
                <ShoppingBag className="w-3.5 h-3.5 text-amber-400" />
              </div>
              <div className="text-base font-bold text-white mt-1">
                {displayAmt(auditSummary.totalInsumosBs, auditSummary.totalInsumosUSD)}
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                {auditSummary.insumosCount} compras ({auditSummary.pctInsumosSobreVentas}% de ventas)
              </div>
            </div>

            <div className="bg-black/25 rounded-xl p-3 border border-white/5">
              <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
                <span>2. Gastos Operativos</span>
                <Flame className="w-3.5 h-3.5 text-purple-400" />
              </div>
              <div className="text-base font-bold text-white mt-1">
                {displayAmt(auditSummary.totalOperativoBs, auditSummary.totalOperativoUSD)}
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                {auditSummary.operativoCount} registros ({auditSummary.pctOperativoSobreVentas}% de ventas)
              </div>
            </div>

            <div className="bg-black/25 rounded-xl p-3 border border-white/5">
              <div className="flex items-center justify-between text-xs text-slate-300 font-semibold">
                <span>3. Flujo Operativo Neto</span>
                <TrendingUp className="w-3.5 h-3.5 text-sky-400" />
              </div>
              <div className="text-base font-bold text-sky-300 mt-1">
                {displayAmt(auditSummary.flujoOperativoBs, auditSummary.flujoOperativoUSD)}
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                Ventas menos insumos y operativos
              </div>
            </div>

            <div className="bg-black/25 rounded-xl p-3 border border-pink-500/20">
              <div className="flex items-center justify-between text-xs text-pink-300 font-semibold">
                <span>4. {producerLabel} (Ref.)</span>
                <HandCoins className="w-3.5 h-3.5 text-pink-400" />
              </div>
              <div className="text-base font-bold text-pink-200 mt-1">
                {displayAmt(auditSummary.totalPagoMamaBs, auditSummary.totalPagoMamaUSD)}
              </div>
              <div className="text-xs text-pink-200 mt-0.5">
                Calculado sobre ventas del período
              </div>
            </div>
          </div>

          {/* Toggleable Equipment / Molds Breakdown */}
          <div className="pt-3 border-t border-white/10">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
                <Wrench className="w-3.5 h-3.5" />
                <span>
                  Detalle de Equipos y Moldes Adquiridos ({auditSummary.inversionCount} compras •{' '}
                  {displayAmt(auditSummary.totalInversionBs, auditSummary.totalInversionUSD)})
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowInversionDetails((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white/10 hover:bg-white/20 text-amber-200 rounded-xl transition-colors cursor-pointer self-start sm:self-auto"
              >
                <span>{showInversionDetails ? 'Ocultar Detalle' : 'Ver Equipos Comprados'}</span>
                {showInversionDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {showInversionDetails && (
              <div className="mt-3">
                {auditSummary.inversionItems.length === 0 ? (
                  <div className="p-4 rounded-xl bg-black/20 text-center text-xs text-slate-400">
                    No hay compras de moldes o equipos registradas en este período.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-white/10 bg-black/30">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-white/10 text-slate-400 text-[11px]">
                          <th className="py-2.5 px-3">Fecha</th>
                          <th className="py-2.5 px-3">Equipo / Molde</th>
                          <th className="py-2.5 px-3">Proveedor</th>
                          <th className="py-2.5 px-3">Medida / Detalle</th>
                          <th className="py-2.5 px-3 text-right">Monto</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 text-slate-200">
                        {auditSummary.inversionItems.map((item) => (
                          <tr key={item.id} className="hover:bg-white/5 transition-colors">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                              {item.fecha}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-white">{item.nombre}</td>
                            <td className="py-2.5 px-3 text-slate-300">{item.proveedor || 'Sin proveedor'}</td>
                            <td className="py-2.5 px-3 text-slate-400">{item.pesoOContenido || '—'}</td>
                            <td className="py-2.5 px-3 text-right font-bold text-amber-300 whitespace-nowrap">
                              {displayAmt(item.costoBs, item.costoUSD)}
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
      </div>

      {/* ===================================================================== */}
      {/* 2. TABLA ANUAL UNIFICADA MES POR MES (MONEDA COHERENTE)               */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs overflow-hidden">
        <div className="p-4 bg-slate-50/80 dark:bg-[#1c202c] border-b border-slate-200 dark:border-[#292f42] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Desglose Mes por Mes ({selectedYear}) — Flujo Real Unificado
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Todas las columnas expresadas en {isUSD ? 'USD' : isBs ? 'Bolívares (Bs.)' : 'USD y Bs.'}: Ingresos vs. Egresos reales
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-[#151821] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#292f42] self-start sm:self-auto">
            12 Meses • {selectedYear}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 dark:bg-[#1c202c] border-b border-slate-200 dark:border-[#292f42] text-slate-600 dark:text-slate-300 font-medium text-[11px]">
                <th className="py-3 px-4 font-semibold">Mes</th>
                <th className="py-3 px-3 text-center font-medium">Ventas</th>
                <th className="py-3 px-3 text-center font-medium">Unid.</th>
                <th className="py-3 px-3 text-right font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30">
                  Ingresos Ventas
                </th>
                <th className="py-3 px-3 text-right font-medium text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20">
                  Compras Insumos
                </th>
                <th className="py-3 px-3 text-right font-medium text-purple-800 dark:text-purple-300 bg-purple-50/70 dark:bg-purple-950/20">
                  Operativos
                </th>
                <th className="py-3 px-3 text-right font-medium text-orange-800 dark:text-orange-300 bg-orange-50/70 dark:bg-orange-950/20">
                  Inversión (Moldes)
                </th>
                <th className="py-3 px-3 text-right font-medium text-pink-800 dark:text-pink-300 bg-pink-50/70 dark:bg-pink-950/20">
                  {producerLabel} ({Math.round(config.pagoMama * 100)}%)
                </th>
                <th className="py-3 px-4 text-right font-bold text-slate-900 dark:text-white bg-slate-200/70 dark:bg-slate-800/70">
                  Balance Neto
                </th>
                <th className="py-3 px-3 text-center font-medium">Ver</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#242938] text-slate-700 dark:text-slate-300">
              {monthlyRecords.map((m) => {
                const hasData = m.salesCount > 0 || m.totalEgresosUSD > 0 || m.totalEgresosBs > 0;
                const rowPos = m.balanceNetoUSD >= 0;

                return (
                  <tr
                    key={m.month}
                    className={`hover:bg-slate-50 dark:hover:bg-[#1e2332] transition-colors ${
                      !hasData ? 'text-slate-400' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            hasData ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
                          }`}
                        />
                        {m.monthName}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center font-medium">
                      {m.salesCount > 0 ? m.salesCount : '—'}
                    </td>
                    <td className="py-3 px-3 text-center font-semibold text-slate-800 dark:text-slate-200">
                      {m.totalCantidad > 0 ? m.totalCantidad : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/15 whitespace-nowrap">
                      {displayCompactCell(m.totalVentasBs, m.totalVentasUSD)}
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-amber-800 dark:text-amber-300 bg-amber-50/40 dark:bg-amber-950/15 whitespace-nowrap">
                      {displayCompactCell(m.insumosGastadoBs, m.insumosGastadoUSD)}
                    </td>
                    <td className="py-3 px-3 text-right font-medium text-purple-800 dark:text-purple-300 bg-purple-50/40 dark:bg-purple-950/15 whitespace-nowrap">
                      {displayCompactCell(m.operativoGastadoBs, m.operativoGastadoUSD)}
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-orange-800 dark:text-orange-300 bg-orange-50/40 dark:bg-orange-950/15 whitespace-nowrap">
                      {displayCompactCell(m.inversionGastadaBs, m.inversionGastadaUSD)}
                    </td>
                    <td className="py-3 px-3 text-right font-medium text-pink-800 dark:text-pink-300 bg-pink-50/40 dark:bg-pink-950/15 whitespace-nowrap">
                      {displayCompactCell(m.pagoMamaBs, m.pagoMamaUSD)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-extrabold whitespace-nowrap ${
                        !hasData
                          ? 'text-slate-400 bg-slate-100/50 dark:bg-slate-800/30'
                          : rowPos
                          ? 'text-emerald-800 dark:text-emerald-300 bg-emerald-100/60 dark:bg-emerald-950/40'
                          : 'text-rose-700 dark:text-rose-300 bg-rose-100/60 dark:bg-rose-950/40'
                      }`}
                    >
                      {hasData ? displayCompactCell(m.balanceNetoBs, m.balanceNetoUSD, false) : '—'}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => onSelectMonth(m.month)}
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/50 rounded-md transition-colors cursor-pointer"
                        title={`Ir a ${m.monthName}`}
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-200 dark:bg-[#1c202c] font-bold text-slate-900 dark:text-white text-xs border-t-2 border-slate-300 dark:border-[#38415a]">
                <td className="py-3.5 px-4">Total {selectedYear}</td>
                <td className="py-3.5 px-3 text-center">{yearSummary.salesCount}</td>
                <td className="py-3.5 px-3 text-center">{yearSummary.totalCantidad}</td>
                <td className="py-3.5 px-3 text-right text-emerald-900 dark:text-emerald-200 bg-emerald-100/70 dark:bg-emerald-950/40 whitespace-nowrap">
                  {displayCompactCell(yearSummary.totalVentasBs, yearSummary.totalVentasUSD, false)}
                </td>
                <td className="py-3.5 px-3 text-right text-amber-900 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-950/40 whitespace-nowrap">
                  {displayCompactCell(yearSummary.totalInsumosBs, yearSummary.totalInsumosUSD, false)}
                </td>
                <td className="py-3.5 px-3 text-right text-purple-900 dark:text-purple-200 bg-purple-100/70 dark:bg-purple-950/40 whitespace-nowrap">
                  {displayCompactCell(yearSummary.totalOperativoBs, yearSummary.totalOperativoUSD, false)}
                </td>
                <td className="py-3.5 px-3 text-right text-orange-900 dark:text-orange-200 bg-orange-100/70 dark:bg-orange-950/40 whitespace-nowrap">
                  {displayCompactCell(yearSummary.totalInversionBs, yearSummary.totalInversionUSD, false)}
                </td>
                <td className="py-3.5 px-3 text-right text-pink-900 dark:text-pink-200 bg-pink-100/70 dark:bg-pink-950/40 whitespace-nowrap">
                  {displayCompactCell(yearSummary.totalPagoMamaBs, yearSummary.totalPagoMamaUSD, false)}
                </td>
                <td
                  className={`py-3.5 px-4 text-right font-black whitespace-nowrap ${
                    yearSummary.balanceNetoUSD >= 0
                      ? 'text-emerald-950 dark:text-emerald-200 bg-emerald-200/70 dark:bg-emerald-900/50'
                      : 'text-rose-950 dark:text-rose-200 bg-rose-200/70 dark:bg-rose-900/50'
                  }`}
                >
                  {displayCompactCell(yearSummary.balanceNetoBs, yearSummary.balanceNetoUSD, false)}
                </td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 3. ARQUEO DE ENTRADAS DEL PERÍODO SELECCIONADO                         */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-[#151821] rounded-xl p-3.5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300/40">
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <span className="font-extrabold text-slate-900 dark:text-white text-xs block">
              Entradas por Método de Pago ({auditSummary.label})
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
              Distribución de cobros en efectivo USD, efectivo Bs. y pagos digitales/banco
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
            <span className="text-emerald-800 dark:text-emerald-300 font-bold text-xs">Efectivo USD:</span>
            <span className="font-black text-emerald-900 dark:text-emerald-100 text-sm">
              {formatUSD(auditSummary.totalEfectivoUSD)}
            </span>
          </div>

          {Math.abs(auditSummary.totalEfectivoBs) > 0.01 && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
              <span className="text-amber-800 dark:text-amber-300 font-bold text-xs">Efectivo Bs.:</span>
              <span className="font-black text-amber-900 dark:text-amber-100 text-sm">
                {formatBs(auditSummary.totalEfectivoBs)}
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60">
            <span className="text-blue-800 dark:text-blue-300 font-bold text-xs">Banco / Pago Móvil:</span>
            <span className="font-black text-blue-900 dark:text-blue-100 text-sm">
              {formatBs(auditSummary.totalDigitalBs)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
