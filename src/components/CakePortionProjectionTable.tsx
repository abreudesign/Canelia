import React, { useMemo } from 'react';
import { CakePortionConfig } from '../types';
import { computeCakePortionProjections } from '../utils/recipeCostEngine';
import { PieChart, RotateCcw, TrendingUp } from 'lucide-react';

interface CakePortionProjectionTableProps {
  subtotalMateriaPrimaUSD: number;
  costoEmpaqueUSD: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  precioVentaUSD: number;
  pesoFinalGramos?: number;
  tasaCambio: number;
  overrides?: CakePortionConfig[];
  onChangeOverrides?: (nextOverrides: CakePortionConfig[]) => void;
}

export const CakePortionProjectionTable: React.FC<CakePortionProjectionTableProps> = ({
  subtotalMateriaPrimaUSD,
  costoEmpaqueUSD,
  serviciosPorcentaje,
  manoObraUSD,
  precioVentaUSD,
  pesoFinalGramos = 0,
  tasaCambio,
  overrides = [],
  onChangeOverrides,
}) => {
  const rows = useMemo(
    () =>
      computeCakePortionProjections({
        subtotalMateriaPrimaUSD,
        costoEmpaqueUSD,
        serviciosPorcentaje,
        manoObraUSD,
        precioVentaUSD,
        pesoFinalGramos,
        tasaCambio,
        overrides,
      }),
    [
      subtotalMateriaPrimaUSD,
      costoEmpaqueUSD,
      serviciosPorcentaje,
      manoObraUSD,
      precioVentaUSD,
      pesoFinalGramos,
      tasaCambio,
      overrides,
    ]
  );

  const handlePriceChange = (portions: 4 | 8 | 16, rawVal: number) => {
    if (!onChangeOverrides) return;
    const cleanVal = Math.max(0, isNaN(rawVal) ? 0 : rawVal);
    const nextOverrides: CakePortionConfig[] = [
      ...overrides.filter((o) => o.portions !== portions),
      { portions, precioPorcionUSD: cleanVal },
    ];
    onChangeOverrides(nextOverrides);
  };

  const hasCustomOverrides = overrides.length > 0;

  return (
    <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-amber-50/40 dark:bg-slate-800/50 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-amber-200/70 dark:border-slate-700/80 bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <PieChart className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
              Cálculo por Porción Vendida (4 • 8 • 16 Pedazos)
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Costo unitario, precio por pedazo y ganancia neta según en cuántos pedazos dividas la torta
            </p>
          </div>
        </div>

        {onChangeOverrides && hasCustomOverrides && (
          <button
            type="button"
            onClick={() => onChangeOverrides([])}
            className="print:hidden px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1 transition-colors cursor-pointer"
            title="Restaurar precio lineal dividido entre 4, 8 y 16 pedazos"
          >
            <RotateCcw className="w-3 h-3 text-amber-500" />
            Restablecer lineal
          </button>
        )}
      </div>

      {/* Responsive Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-100/90 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="py-2.5 px-3 whitespace-nowrap">División</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Equiv. Lineal</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Precio / Pedazo</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Venta Total</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Costo / Pedazo</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Costo Tanda</th>
              <th className="py-2.5 px-3 text-right whitespace-nowrap">Ganancia Limpia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/60 bg-white/80 dark:bg-slate-900/30">
            {rows.map((row) => {
              const isHealthy = row.margenPct >= 45;
              const isModerate = row.margenPct >= 30 && row.margenPct < 45;

              return (
                <tr
                  key={row.portions}
                  className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors"
                >
                  {/* División */}
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="font-bold text-slate-900 dark:text-white">{row.label}</div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {row.pesoPorPorcionGramos > 0
                        ? `~${row.pesoPorPorcionGramos.toLocaleString('es-VE')} g c/u`
                        : `1/${row.portions} de torta`}
                    </div>
                  </td>

                  {/* Equivalente Lineal */}
                  <td className="py-2.5 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    ${row.precioLinealPorcionUSD.toFixed(2)}
                  </td>

                  {/* Precio por Pedazo (Editable) */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    {onChangeOverrides ? (
                      <div className="inline-flex flex-col items-end">
                        <div className="flex items-center gap-1">
                          <span className="text-slate-600 dark:text-slate-300 font-mono text-xs">$</span>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            value={row.precioPorcionUSD}
                            onChange={(e) => handlePriceChange(row.portions, parseFloat(e.target.value) || 0)}
                            className="w-16 px-1.5 py-1 text-right font-bold font-mono text-xs rounded-md bg-white dark:bg-slate-900 border border-amber-400/60 dark:border-amber-600/60 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500 print:border-0 print:bg-transparent print:p-0"
                            title={`Precio de venta por pedazo (${row.portions} pedazos)`}
                          />
                        </div>
                        <span className="text-[11px] text-slate-600 dark:text-slate-300 font-mono mt-0.5">
                          {row.precioPorcionBs.toLocaleString('es-VE')} Bs./u
                        </span>
                      </div>
                    ) : (
                      <div>
                        <span className="font-bold font-mono text-slate-900 dark:text-white">
                          ${row.precioPorcionUSD.toFixed(2)}
                        </span>
                        <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                          {row.precioPorcionBs.toLocaleString('es-VE')} Bs./u
                        </span>
                      </div>
                    )}
                  </td>

                  {/* Venta Total */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-bold font-mono text-slate-900 dark:text-white">
                      ${row.precioTotalTandaUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {row.precioTotalTandaBs.toLocaleString('es-VE')} Bs.
                    </span>
                  </td>

                  {/* Costo por Pedazo */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-bold font-mono text-amber-700 dark:text-amber-300">
                      ${row.costoPorPorcionUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {row.costoPorPorcionBs.toLocaleString('es-VE')} Bs./u
                    </span>
                  </td>

                  {/* Costo Total Tanda */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      ${row.costoTotalTandaUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {row.costoTotalTandaBs.toLocaleString('es-VE')} Bs.
                    </span>
                  </td>

                  {/* Ganancia Limpia */}
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-0.5 font-black font-mono ${
                        isHealthy
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isModerate
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      <TrendingUp className="w-3 h-3" />
                      {row.gananciaTotalTandaUSD >= 0 ? '+' : ''}${row.gananciaTotalTandaUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      {row.margenPct.toFixed(1)}% • +${row.gananciaPorPorcionUSD.toFixed(2)}/u
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
