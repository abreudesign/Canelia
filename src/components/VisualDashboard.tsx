import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
} from 'recharts';
import { 
  TrendingUp, 
  PieChart as PieIcon, 
  BarChart3, 
  Calendar,
  Sparkles,
  Award,
  Users,
  Clock,
  ArrowUpRight
} from 'lucide-react';
import { CostDistributionConfig, Sale, SummaryTotals } from '../types';
import { formatBs, formatPercent, formatUSD, getMonthName, MONTH_NAMES_ES, parseYearMonth } from '../utils/calculations';
import { formatProducerLabel } from '../utils/storage';

interface VisualDashboardProps {
  sales: Sale[];
  allSales: Sale[];
  selectedYear: number;
  selectedMonth: number | 'all';
  summary: SummaryTotals;
  config: CostDistributionConfig;
  currencyMode: 'Bs' | 'USD' | 'both';
  onSelectMonth: (month: number | 'all') => void;
  producerName?: string;
  embedded?: boolean;
}

const PIE_COLORS = ['#f59e0b', '#ec4899', '#a855f7', '#059669'];

export const VisualDashboard: React.FC<VisualDashboardProps> = ({
  sales,
  allSales,
  selectedYear,
  selectedMonth,
  summary,
  config,
  currencyMode,
  onSelectMonth,
  producerName = '',
  embedded = false,
}) => {
  const isUSD = currencyMode === 'USD';
  const isBs = currencyMode === 'Bs';

  // Helper formatter for any amount
  const formatVal = (amountBs: number, amountUSD?: number) => {
    const usd = amountUSD !== undefined ? amountUSD : (summary.totalVentasBs > 0 ? (amountBs / summary.totalVentasBs) * summary.totalVentasUSD : amountBs / 804.81);
    if (isUSD) return formatUSD(usd);
    if (isBs) return formatBs(amountBs);
    return `${formatBs(amountBs)} (${formatUSD(usd)})`;
  };

  // 1. Monthly trend data for the selected year
  const monthlyTrendData = useMemo(() => {
    const yearSales = allSales.filter((s) => parseYearMonth(s.fecha).year === selectedYear);
    const monthsData = Array.from({ length: 12 }, (_, i) => {
      const monthNum = i + 1;
      const mSales = yearSales.filter((s) => parseYearMonth(s.fecha).month === monthNum);
      const totalVentasBs = mSales.reduce((acc, curr) => acc + curr.totalVenta, 0);
      const gananciaBs = mSales.reduce((acc, curr) => acc + curr.gananciaLimpiaBs, 0);
      const reabastecimientoBs = mSales.reduce((acc, curr) => acc + curr.reabastecimientoBs, 0);
      const pagoMamaBs = mSales.reduce((acc, curr) => acc + curr.pagoMamaBs, 0);
      const luzGasBs = mSales.reduce((acc, curr) => acc + curr.luzGasBs, 0);
      const cantidad = mSales.reduce((acc, curr) => acc + curr.cantidad, 0);
      const totalUSD = mSales.reduce((acc, curr) => acc + (curr.totalVentaUSD || 0), 0);
      const gananciaUSD = mSales.reduce((acc, curr) => {
        const rate = curr.totalVenta > 0 ? curr.gananciaLimpiaBs / curr.totalVenta : (curr.gananciaLimpiaPorcentaje || config.gananciaLimpia);
        return acc + (curr.totalVentaUSD || 0) * rate;
      }, 0);
      const costosTotalesBs = reabastecimientoBs + pagoMamaBs + luzGasBs;
      const costosTotalesUSD = totalUSD - gananciaUSD;

      return {
        monthNumber: monthNum,
        name: MONTH_NAMES_ES[i].substring(0, 3),
        fullName: MONTH_NAMES_ES[i],
        // Primary values for chart rendering based on active currency
        ventas: isUSD ? totalUSD : totalVentasBs,
        ganancia: isUSD ? gananciaUSD : gananciaBs,
        ventasBs: totalVentasBs,
        gananciaBs,
        reabastecimientoBs,
        pagoMamaBs,
        luzGasBs,
        costosTotales: isUSD ? costosTotalesUSD : costosTotalesBs,
        cantidad,
        totalUSD,
        gananciaUSD,
      };
    });
    return monthsData;
  }, [allSales, selectedYear, isUSD, config]);

  // 2. Cost Distribution Donut Data (Calculated dynamically from the actual sales mix)
  const pieCostData = useMemo(() => {
    const effReab = summary.totalVentasBs > 0 ? summary.totalReabastecimientoBs / summary.totalVentasBs : config.reabastecimiento;
    const effMama = summary.totalVentasBs > 0 ? summary.totalPagoMamaBs / summary.totalVentasBs : config.pagoMama;
    const effLuz = summary.totalVentasBs > 0 ? summary.totalLuzGasBs / summary.totalVentasBs : config.luzGas;
    const effGan = summary.totalVentasBs > 0 ? summary.totalGananciaLimpiaBs / summary.totalVentasBs : config.gananciaLimpia;

    return [
      {
        name: 'Reabastecimiento',
        value: isUSD ? Number((summary.totalVentasUSD * effReab).toFixed(2)) : summary.totalReabastecimientoBs,
        valueBs: summary.totalReabastecimientoBs,
        valueUSD: summary.totalVentasUSD * effReab,
        percentage: effReab,
        color: '#f59e0b', // amber-500
      },
      {
        name: formatProducerLabel(producerName),
        value: isUSD ? Number((summary.totalVentasUSD * effMama).toFixed(2)) : summary.totalPagoMamaBs,
        valueBs: summary.totalPagoMamaBs,
        valueUSD: summary.totalVentasUSD * effMama,
        percentage: effMama,
        color: '#ec4899', // pink-500
      },
      {
        name: 'Fondo Luz y Gas',
        value: isUSD ? Number((summary.totalVentasUSD * effLuz).toFixed(2)) : summary.totalLuzGasBs,
        valueBs: summary.totalLuzGasBs,
        valueUSD: summary.totalVentasUSD * effLuz,
        percentage: effLuz,
        color: '#a855f7', // purple-500
      },
      {
        name: 'Ganancia Limpia',
        value: isUSD ? Number((summary.totalVentasUSD * effGan).toFixed(2)) : summary.totalGananciaLimpiaBs,
        valueBs: summary.totalGananciaLimpiaBs,
        valueUSD: summary.totalVentasUSD * effGan,
        percentage: effGan,
        color: '#059669', // emerald-600
      },
    ];
  }, [summary, config, isUSD]);

  // 3. Product breakdown data with profit tracking
  const productPerformance = useMemo(() => {
    const map = new Map<string, { name: string; totalBs: number; totalUSD: number; gananciaBs: number; gananciaUSD: number; cantidad: number; pedidos: number }>();
    
    sales.forEach((s) => {
      const pName = s.nombreProducto.trim().toUpperCase() || 'OTRO';
      const existing = map.get(pName) || { name: pName, totalBs: 0, totalUSD: 0, gananciaBs: 0, gananciaUSD: 0, cantidad: 0, pedidos: 0 };
      existing.totalBs += s.totalVenta;
      existing.totalUSD += s.totalVentaUSD || 0;
      existing.gananciaBs += s.gananciaLimpiaBs;
      const sRate = s.totalVenta > 0 ? s.gananciaLimpiaBs / s.totalVenta : (s.gananciaLimpiaPorcentaje || config.gananciaLimpia);
      existing.gananciaUSD += (s.totalVentaUSD || 0) * sRate;
      existing.cantidad += s.cantidad;
      existing.pedidos += 1;
      map.set(pName, existing);
    });

    return Array.from(map.values()).sort((a, b) => isUSD ? (b.totalUSD - a.totalUSD) : (b.totalBs - a.totalBs));
  }, [sales, isUSD, config]);

  // 4. Daily timeline data for current view
  const dailyTimelineData = useMemo(() => {
    const map = new Map<string, { fecha: string; ventasBs: number; ventasUSD: number; gananciaBs: number; gananciaUSD: number; cantidad: number }>();
    
    // Sort sales chronologically
    const sorted = [...sales].sort((a, b) => a.fecha.localeCompare(b.fecha));
    
    sorted.forEach((s) => {
      const existing = map.get(s.fecha) || { fecha: s.fecha, ventasBs: 0, ventasUSD: 0, gananciaBs: 0, gananciaUSD: 0, cantidad: 0 };
      existing.ventasBs += s.totalVenta;
      existing.ventasUSD += s.totalVentaUSD || 0;
      existing.gananciaBs += s.gananciaLimpiaBs;
      const sRate = s.totalVenta > 0 ? s.gananciaLimpiaBs / s.totalVenta : (s.gananciaLimpiaPorcentaje || config.gananciaLimpia);
      existing.gananciaUSD += (s.totalVentaUSD || 0) * sRate;
      existing.cantidad += s.cantidad;
      map.set(s.fecha, existing);
    });

    return Array.from(map.values()).map((d) => ({
      ...d,
      displayDate: d.fecha.slice(5), // MM-DD
      ventas: isUSD ? d.ventasUSD : d.ventasBs,
      ganancia: isUSD ? d.gananciaUSD : d.gananciaBs,
    }));
  }, [sales, isUSD, config]);

  // Custom Recharts Tooltip for financial values
  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-slate-900/95 backdrop-blur-xs text-white p-3 rounded-xl shadow-lg border border-slate-700 text-xs space-y-1.5 z-50">
          <p className="font-bold text-slate-200 border-b border-slate-700 pb-1">{label}</p>
          {payload.map((entry: any, index: number) => {
            const rawVal = entry.value;
            let displayVal = '';
            if (typeof rawVal === 'number') {
              displayVal = isUSD ? formatUSD(rawVal) : isBs ? formatBs(rawVal) : `${formatBs(rawVal)}`;
            } else {
              displayVal = String(rawVal);
            }

            return (
              <div key={`item-${index}`} className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-1.5" style={{ color: entry.color || entry.fill }}>
                  <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: entry.color || entry.fill }} />
                  {entry.name}:
                </span>
                <span className="font-semibold text-slate-100">
                  {displayVal}
                </span>
              </div>
            );
          })}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-6">
      
      {/* Top Banner with Period Context and Quick Insights */}
      <div className="bg-[#151821] rounded-2xl p-5 border border-[#292f42] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <Calendar className="w-4 h-4" />
            </span>
            {embedded ? (
              <h2 className="text-base font-semibold text-white">
                {selectedMonth === 'all'
                  ? `Análisis Anual Consolidado (${selectedYear})`
                  : `Dashboard Financiero: ${getMonthName(selectedMonth)} ${selectedYear}`}
              </h2>
            ) : (
              <h1 className="text-base font-semibold text-white">
                {selectedMonth === 'all'
                  ? `Análisis Anual Consolidado (${selectedYear})`
                  : `Dashboard Financiero: ${getMonthName(selectedMonth)} ${selectedYear}`}
              </h1>
            )}
          </div>
          <p className="text-xs text-slate-300 mt-1 font-normal">
            {sales.length} transacciones registradas • Ganancia limpia neta: {formatPercent(config.gananciaLimpia)} ({formatVal(summary.totalGananciaLimpiaBs, summary.totalVentasUSD * config.gananciaLimpia)})
          </p>
        </div>

        {/* Quick Month Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
          <button
            type="button"
            onClick={() => onSelectMonth('all')}
            className={`px-3 py-1.5 text-xs rounded-xl font-medium transition-all ${
              selectedMonth === 'all'
                ? 'bg-amber-600 text-slate-950 font-semibold shadow-xs ring-1 ring-white/20'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.1]'
            }`}
          >
            Todo {selectedYear}
          </button>
          {MONTH_NAMES_ES.map((name, i) => {
            const mNum = i + 1;
            const hasData = allSales.some(
              (s) => parseYearMonth(s.fecha).year === selectedYear && parseYearMonth(s.fecha).month === mNum
            );
            return (
              <button
                key={mNum}
                type="button"
                onClick={() => onSelectMonth(mNum)}
                className={`px-2.5 py-1.5 text-xs rounded-xl font-medium transition-all flex items-center gap-1 ${
                  selectedMonth === mNum
                    ? 'bg-amber-600 text-slate-950 font-semibold shadow-xs ring-1 ring-white/20'
                    : hasData
                    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 border border-amber-500/30'
                    : 'bg-slate-100 text-slate-400 hover:bg-slate-200 dark:bg-white/[0.04] dark:text-slate-500 dark:hover:bg-white/[0.08]'
                }`}
              >
                {name.substring(0, 3)}
                {hasData && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 1: Tendencia Anual (Area Chart) + Distribución de Costos (Donut Chart) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Trend Area Chart (2 Cols on LG) */}
        <div className="lg:col-span-2 bg-[#151821] rounded-2xl p-5 border border-[#292f42] shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
            <div>
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-semibold text-white">
                  Evolución Mensual: Ventas vs Ganancia Neta ({isUSD ? '$ USD' : 'Bs.'})
                </h2>
              </div>
              <p className="text-xs text-slate-300 mt-0.5 font-normal">
                Crecimiento de ingresos y rentabilidad a lo largo del año {selectedYear}
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1 text-slate-200">
                <span className="w-3 h-1 bg-amber-400 rounded-full inline-block"></span> Ventas Totales
              </span>
              <span className="flex items-center gap-1 text-slate-200">
                <span className="w-3 h-1 bg-emerald-400 rounded-full inline-block"></span> Ganancia Limpia
              </span>
            </div>
          </div>

          <div className="h-64 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={monthlyTrendData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorVentas" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="colorGanancia" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#059669" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#292f42" />
                <XAxis dataKey="name" stroke="#cbd5e1" fontSize={12} tickLine={false} />
                <YAxis 
                  stroke="#cbd5e1" 
                  fontSize={12} 
                  tickLine={false} 
                  tickFormatter={(v) => isUSD ? `$${v.toFixed(0)}` : `${(v / 1000).toFixed(0)}k`} 
                />
                <Tooltip content={<CustomTooltip />} />
                <Area
                  type="monotone"
                  dataKey="ventas"
                  name={isUSD ? "Ventas Totales ($)" : "Ventas Totales (Bs.)"}
                  stroke="#f59e0b"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#colorVentas)"
                />
                <Area
                  type="monotone"
                  dataKey="ganancia"
                  name={isUSD ? "Ganancia Limpia ($)" : "Ganancia Limpia (Bs.)"}
                  stroke="#059669"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#colorGanancia)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Cost Distribution Donut (1 Col on LG) */}
        <div className="bg-[#151821] rounded-2xl p-5 border border-[#292f42] shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <PieIcon className="w-4 h-4 text-amber-400" />
              <h2 className="text-sm font-bold text-white">
                Distribución de Costos y Ganancia
              </h2>
            </div>
            <p className="text-xs text-slate-300">
              Desglose porcentual del total recaudado ({isUSD ? '$ USD' : 'Bs.'})
            </p>
          </div>

          <div className="h-56 w-full relative flex items-center justify-center my-2">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieCostData}
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={80}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {pieCostData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
              </PieChart>
            </ResponsiveContainer>
            
            {/* Center Label in Donut */}
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center">
              <span className="text-xs text-slate-300 font-medium">Margen</span>
              <span className="text-base font-bold text-emerald-400">{formatPercent(config.gananciaLimpia)}</span>
              <span className="text-[11px] text-slate-300">Ganancia</span>
            </div>
          </div>

          {/* Legend Items with amounts */}
          <div className="space-y-1.5 pt-2 border-t border-[#292f42] text-xs">
            {pieCostData.map((item) => (
              <div key={item.name} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 min-w-0">
                <span className="flex items-center gap-1.5 text-slate-200 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                  <span className="truncate max-w-[140px]">{item.name}</span>
                </span>
                <span className="font-semibold text-white break-words text-right">
                  {formatPercent(item.percentage)} ({isUSD ? formatUSD(item.valueUSD) : isBs ? formatBs(item.valueBs) : `${formatBs(item.valueBs)} / ${formatUSD(item.valueUSD)}`})
                </span>
              </div>
            ))}
          </div>
        </div>

      </div>

      {/* Row 2: Desglose por Producto & Línea de Tiempo Diaria */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Top Products Bar Chart */}
        <div className="bg-[#151821] rounded-2xl p-5 border border-[#292f42] shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-white">
                Rendimiento por Producto ({isUSD ? '$ USD' : 'Bs.'})
              </h2>
            </div>
            <span className="text-xs font-medium text-slate-200 bg-white/[0.06] px-2 py-0.5 rounded-md">
              {productPerformance.length} productos vendidos
            </span>
          </div>

          {productPerformance.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-slate-300 text-xs">
              No hay ventas registradas en este período.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={productPerformance} layout="vertical" margin={{ top: 5, right: 20, left: 30, bottom: 5 }}>
                  <defs>
                    <linearGradient id="barGradientProduct" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#EA580C" stopOpacity={0.9} />
                      <stop offset="60%" stopColor="#F8801D" stopOpacity={0.95} />
                      <stop offset="100%" stopColor="#FFB366" stopOpacity={1} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#292f42" />
                  <XAxis 
                    type="number" 
                    stroke="#cbd5e1" 
                    fontSize={11} 
                    tickFormatter={(v) => isUSD ? `$${v.toFixed(0)}` : `${(v / 1000).toFixed(0)}k`} 
                  />
                  <YAxis type="category" dataKey="name" stroke="#cbd5e1" fontSize={11} width={80} />
                  <Tooltip content={<CustomTooltip />} />
                  <Bar 
                    dataKey={isUSD ? "totalUSD" : "totalBs"} 
                    name={isUSD ? "Total Ventas ($)" : "Total Ventas (Bs.)"} 
                    fill="url(#barGradientProduct)" 
                    barSize={12}
                    radius={[0, 4, 4, 0]} 
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Product Quick List */}
          <div className="mt-4 pt-3 border-t border-[#292f42] grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {productPerformance.map((p) => {
              const productMargin = p.totalBs > 0 ? (p.gananciaBs / p.totalBs) : 0;
              return (
                <div key={p.name} className="p-2.5 bg-[#1c202c] rounded-lg border border-[#2d3448] flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <div className="font-semibold text-white truncate" title={p.name}>{p.name}</div>
                      <span className="text-[11px] font-bold text-emerald-200 bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-500/40 shrink-0">
                        {formatPercent(productMargin)}
                      </span>
                    </div>
                    <div className="text-slate-300 text-[11px] mt-0.5">{p.cantidad} unidades ({p.pedidos} pedidos)</div>
                  </div>
                  <div className="font-bold text-amber-300 mt-1">
                    {isUSD ? formatUSD(p.totalUSD) : isBs ? formatBs(p.totalBs) : `${formatBs(p.totalBs)} (${formatUSD(p.totalUSD)})`}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Timeline of Sales in Selected Month */}
        <div className="bg-[#151821] rounded-2xl p-5 border border-[#292f42] shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-white">
                Actividad Diaria de Ventas ({isUSD ? '$ USD' : 'Bs.'})
              </h2>
            </div>
            <span className="text-xs font-medium text-emerald-200 bg-emerald-950/50 px-2 py-0.5 rounded-md border border-emerald-700/50">
              {summary.totalPedidos} transacciones
            </span>
          </div>

          {dailyTimelineData.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-slate-300 text-xs">
              No hay datos para mostrar en este rango.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyTimelineData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="barGradientVentas" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FFA048" stopOpacity={1} />
                      <stop offset="100%" stopColor="#EA580C" stopOpacity={0.85} />
                    </linearGradient>
                    <linearGradient id="barGradientGanancia" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#34D399" stopOpacity={1} />
                      <stop offset="100%" stopColor="#059669" stopOpacity={0.85} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#292f42" />
                  <XAxis dataKey="displayDate" stroke="#cbd5e1" fontSize={11} />
                  <YAxis 
                    stroke="#cbd5e1" 
                    fontSize={11} 
                    tickFormatter={(v) => isUSD ? `$${v.toFixed(0)}` : `${(v / 1000).toFixed(0)}k`} 
                  />
                  <Tooltip content={<CustomTooltip />} />
                  <Bar 
                    dataKey="ventas" 
                    name={isUSD ? "Venta del Día ($)" : "Venta del Día (Bs.)"} 
                    fill="url(#barGradientVentas)" 
                    barSize={9}
                    radius={[3, 3, 0, 0]} 
                  />
                  <Bar 
                    dataKey="ganancia" 
                    name={isUSD ? "Ganancia Neta ($)" : "Ganancia Neta (Bs.)"} 
                    fill="url(#barGradientGanancia)" 
                    barSize={9}
                    radius={[3, 3, 0, 0]} 
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Quick Metrics Footer */}
          <div className="mt-4 pt-3 border-t border-[#292f42] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span className="min-w-0 break-words">Ticket Promedio: <strong className="text-white">
              {isUSD 
                ? formatUSD(summary.totalPedidos > 0 ? summary.totalVentasUSD / summary.totalPedidos : 0) 
                : isBs 
                ? formatBs(summary.promedioTicketBs) 
                : `${formatBs(summary.promedioTicketBs)} (${formatUSD(summary.totalPedidos > 0 ? summary.totalVentasUSD / summary.totalPedidos : 0)})`}
            </strong></span>
            <span className="shrink-0">Envíos con Delivery: <strong className="text-white">{summary.totalDeliveryCount}</strong></span>
          </div>
        </div>

      </div>

    </div>
  );
};
