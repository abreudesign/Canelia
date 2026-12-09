import React from 'react';
import { 
  ShoppingBag, 
  ChefHat, 
  Flame, 
  Wallet, 
  ReceiptText,
  Coins
} from 'lucide-react';
import { CostDistributionConfig, SummaryTotals } from '../types';
import { formatBs, formatPercent, formatUSD } from '../utils/calculations';
import { formatProducerLabel } from '../utils/storage';

interface SummaryCardsProps {
  summary: SummaryTotals;
  config: CostDistributionConfig;
  currencyMode: 'Bs' | 'USD' | 'both';
  averageExchangeRate?: number;
  showArqueo?: boolean;
  producerName?: string;
}

export const SummaryCards: React.FC<SummaryCardsProps> = ({
  summary,
  config,
  currencyMode,
  averageExchangeRate = 865,
  showArqueo = true,
  producerName = '',
}) => {
  // Helpers to format according to selected currency mode
  const renderAmount = (amountBs: number, customUsd?: number) => {
    const usdVal = customUsd !== undefined ? customUsd : (averageExchangeRate > 0 ? amountBs / averageExchangeRate : 0);
    
    if (currencyMode === 'Bs') {
      return <div className="text-lg sm:text-xl xl:text-2xl font-bold text-slate-900 dark:text-white tracking-tight break-words">{formatBs(amountBs)}</div>;
    }
    if (currencyMode === 'USD') {
      return <div className="text-lg sm:text-xl xl:text-2xl font-bold text-slate-900 dark:text-white tracking-tight break-words">{formatUSD(usdVal)}</div>;
    }
    return (
      <div className="min-w-0">
        <div className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-tight tracking-tight break-words">{formatBs(amountBs)}</div>
        <div className="text-xs font-medium text-slate-500 dark:text-slate-300 mt-0.5 truncate">{formatUSD(usdVal)}</div>
      </div>
    );
  };

  // Calculate effective weighted percentages based on current sales, falling back to config
  const effectiveReab = summary.totalVentasBs > 0 ? summary.totalReabastecimientoBs / summary.totalVentasBs : config.reabastecimiento;
  const effectiveMama = summary.totalVentasBs > 0 ? summary.totalPagoMamaBs / summary.totalVentasBs : config.pagoMama;
  const effectiveLuzGas = summary.totalVentasBs > 0 ? summary.totalLuzGasBs / summary.totalVentasBs : config.luzGas;
  const effectiveGanancia = summary.totalVentasBs > 0 ? summary.totalGananciaLimpiaBs / summary.totalVentasBs : config.gananciaLimpia;

  return (
    <div className="space-y-4">
      {/* 5 Primary Financial Pillar Cards with Ambient Glow & Micro-Lighting */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        
        {/* Card 1: Total Ventas */}
        <div className="bg-white dark:bg-gradient-to-b dark:from-[#181d2c] dark:to-[#10121b] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-white/[0.08] dark:border-t-blue-400/50 shadow-xs dark:shadow-[0_12px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(96,165,250,0.15)] relative overflow-hidden flex flex-col justify-between group transition-all hover:-translate-y-0.5">
          {/* Subtle Ambient Light */}
          <div className="pointer-events-none absolute -top-10 -right-10 w-28 h-28 rounded-full bg-blue-500/10 dark:bg-blue-500/15 blur-2xl group-hover:scale-125 transition-transform" />
          
          <div className="flex items-start justify-between gap-2 relative z-10">
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                Total Ventas
              </span>
              <div className="mt-1">
                {renderAmount(summary.totalVentasBs, summary.totalVentasUSD)}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 border border-blue-100 dark:border-blue-800/50 shadow-2xs">
                <ReceiptText className="w-5 h-5" />
              </div>
              <span className="font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200/60 dark:border-blue-800/40 px-2 py-0.5 rounded-lg text-[11px] whitespace-nowrap">
                100% Ingreso
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Reabastecimiento de Ingredientes (Warm Amber Ambient Lighting) */}
        <div className="bg-white dark:bg-gradient-to-b dark:from-[#1d1f2b] dark:to-[#11131c] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-white/[0.08] dark:border-t-amber-400/60 shadow-xs dark:shadow-[0_12px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(245,158,11,0.2)] relative overflow-hidden flex flex-col justify-between group transition-all hover:-translate-y-0.5">
          {/* Warm Amber/Copper Ambient Lighting */}
          <div className="pointer-events-none absolute -top-10 -right-10 w-28 h-28 rounded-full bg-amber-500/10 dark:bg-amber-500/20 blur-2xl group-hover:scale-125 transition-transform" />

          <div className="flex items-start justify-between gap-2 relative z-10">
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                Reabastecimiento
              </span>
              <div className="mt-1">
                {renderAmount(summary.totalReabastecimientoBs, summary.totalReabastecimientoUSD)}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 shadow-2xs">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <span className="font-semibold text-amber-800 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-950/70 px-2.5 py-0.5 rounded-lg border border-amber-200 dark:border-amber-800/60 text-[11px] whitespace-nowrap">
                {formatPercent(effectiveReab)}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Mano de Obra */}
        <div className="bg-white dark:bg-gradient-to-b dark:from-[#1c1d2d] dark:to-[#11131c] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-white/[0.08] dark:border-t-pink-400/60 shadow-xs dark:shadow-[0_12px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(236,72,153,0.2)] relative overflow-hidden flex flex-col justify-between group transition-all hover:-translate-y-0.5">
          {/* Subtle Pink Ambient Lighting */}
          <div className="pointer-events-none absolute -top-10 -right-10 w-28 h-28 rounded-full bg-pink-500/10 dark:bg-pink-500/15 blur-2xl group-hover:scale-125 transition-transform" />

          <div className="flex items-start justify-between gap-2 relative z-10">
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-300 block">
                {formatProducerLabel(producerName)}
              </span>
              <div className="mt-1">
                {renderAmount(summary.totalPagoMamaBs, summary.totalPagoMamaUSD)}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2.5 rounded-xl bg-pink-50 dark:bg-pink-950/60 text-pink-600 dark:text-pink-300 border border-pink-200 dark:border-pink-800/50 shadow-2xs">
                <ChefHat className="w-5 h-5" />
              </div>
              <span className="font-semibold text-pink-800 dark:text-pink-300 bg-pink-100/90 dark:bg-pink-950/70 px-2.5 py-0.5 rounded-lg border border-pink-200 dark:border-pink-800/60 text-[11px] whitespace-nowrap">
                {formatPercent(effectiveMama)}
              </span>
            </div>
          </div>
        </div>

        {/* Card 4: Fondo Luz y Gas */}
        <div className="bg-white dark:bg-gradient-to-b dark:from-[#1b1c2d] dark:to-[#11131c] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-white/[0.08] dark:border-t-purple-400/60 shadow-xs dark:shadow-[0_12px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(168,85,247,0.2)] relative overflow-hidden flex flex-col justify-between group transition-all hover:-translate-y-0.5">
          {/* Subtle Purple Ambient Lighting */}
          <div className="pointer-events-none absolute -top-10 -right-10 w-28 h-28 rounded-full bg-purple-500/10 dark:bg-purple-500/15 blur-2xl group-hover:scale-125 transition-transform" />

          <div className="flex items-start justify-between gap-2 relative z-10">
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                Fondo Luz y Gas
              </span>
              <div className="mt-1">
                {renderAmount(summary.totalLuzGasBs, summary.totalLuzGasUSD)}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2.5 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-300 border border-purple-200 dark:border-purple-800/50 shadow-2xs">
                <Flame className="w-5 h-5" />
              </div>
              <span className="font-semibold text-purple-800 dark:text-purple-300 bg-purple-100/90 dark:bg-purple-950/70 px-2.5 py-0.5 rounded-lg border border-purple-200 dark:border-purple-800/60 text-[11px] whitespace-nowrap">
                {((effectiveLuzGas) * 100).toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        {/* Card 5: Ganancia Limpia Negocio (Luminous Hero Card) */}
        <div className="bg-gradient-to-br from-[#064e3b] via-[#043729] to-[#021f17] text-white rounded-2xl p-4 sm:p-5 shadow-xl shadow-emerald-950/40 dark:shadow-[0_14px_34px_rgba(6,78,59,0.35),inset_0_1px_0_rgba(52,211,153,0.4)] border border-emerald-500/60 dark:border-emerald-400/60 dark:border-t-emerald-300/80 relative overflow-hidden flex flex-col justify-between group transition-all hover:-translate-y-0.5">
          {/* Radiant Emerald Ambient Lighting */}
          <div className="pointer-events-none absolute -top-10 -right-10 w-32 h-32 rounded-full bg-emerald-400/25 blur-2xl group-hover:scale-125 transition-transform" />

          <div className="flex items-start justify-between gap-2 relative z-10">
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-medium text-emerald-300 block">
                Ganancia Limpia
              </span>
              <div className="mt-1">
                {currencyMode === 'Bs' ? (
                  <div className="text-lg sm:text-xl xl:text-2xl font-bold text-white tracking-tight break-words">{formatBs(summary.totalGananciaLimpiaBs)}</div>
                ) : currencyMode === 'USD' ? (
                  <div className="text-lg sm:text-xl xl:text-2xl font-bold text-white tracking-tight break-words">
                    {formatUSD(summary.totalGananciaLimpiaUSD || (averageExchangeRate > 0 ? summary.totalGananciaLimpiaBs / averageExchangeRate : 0))}
                  </div>
                ) : (
                  <div className="min-w-0">
                    <div className="text-lg sm:text-xl font-bold text-white leading-tight tracking-tight break-words">{formatBs(summary.totalGananciaLimpiaBs)}</div>
                    <div className="text-xs font-medium text-emerald-200 mt-0.5 truncate">
                      {formatUSD(summary.totalGananciaLimpiaUSD || (averageExchangeRate > 0 ? summary.totalGananciaLimpiaBs / averageExchangeRate : 0))}
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2.5 rounded-xl bg-emerald-800/80 text-emerald-200 border border-emerald-500/60 shadow-xs">
                <Wallet className="w-5 h-5" />
              </div>
              <span className="font-semibold text-slate-950 bg-emerald-300 px-2.5 py-0.5 rounded-lg shadow-xs text-[11px] whitespace-nowrap">
                {formatPercent(effectiveGanancia)}
              </span>
            </div>
          </div>
        </div>

      </div>

      {/* Arqueo de Entradas en Caja (Efectivo USD, Efectivo Bs, Banco/Digital) */}
      {showArqueo && (
        <div className="bg-white dark:bg-gradient-to-b dark:from-[#171a26] dark:to-[#11131b] rounded-2xl p-4 border border-slate-200 dark:border-white/[0.08] shadow-xs dark:shadow-[0_8px_20px_rgba(0,0,0,0.3)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300/40 shrink-0">
              <Coins className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <span className="font-semibold text-slate-900 dark:text-white text-xs block">
                Entradas en Efectivo y Banco (Arqueo de Caja)
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-normal block">
                Efectivo real en caja tras vueltos y pagos digitales
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 flex-wrap">
            {/* Efectivo USD */}
            <div className="flex items-center justify-between sm:justify-start gap-2 px-3.5 py-2 sm:py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 shadow-2xs">
              <span className="text-emerald-800 dark:text-emerald-300 font-medium text-xs">💵 Efectivo USD:</span>
              <span className="font-semibold text-emerald-950 dark:text-emerald-100 text-sm">
                {formatUSD(summary.totalEfectivoUSD || 0)}
              </span>
            </div>

            {/* Banco / Pago Móvil / Digital */}
            <div className="flex items-center justify-between sm:justify-start gap-2 px-3.5 py-2 sm:py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800/60 shadow-2xs">
              <span className="text-blue-800 dark:text-blue-300 font-medium text-xs">📲 Banco / Pago Móvil:</span>
              <span className="font-semibold text-blue-950 dark:text-blue-100 text-sm">
                {formatBs(summary.totalDigitalBs || 0)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
