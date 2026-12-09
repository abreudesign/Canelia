import React, { useMemo } from 'react';
import { PriceScenarioConfig } from '../types';
import {
  computePriceScenarioProjections,
  DEFAULT_GALLETAS_PRICE_SCENARIOS,
} from '../utils/recipeCostEngine';
import { Package, RotateCcw, TrendingUp } from 'lucide-react';

interface PriceScenarioProjectionTableProps {
  scenarios: PriceScenarioConfig[];
  subtotalMateriaPrimaUSD: number;
  costoEmpaqueUSD: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  precioVentaActualUSD?: number;
  tasaCambio: number;
  onChangeScenarios?: (nextScenarios: PriceScenarioConfig[]) => void;
  defaultScenarios?: PriceScenarioConfig[];
  unitNoun?: string;
  unitShort?: string;
  titleSuffix?: string;
  subtitle?: string;
  resetLabel?: string;
  priceInputTooltip?: string;
  batchLabelSuffix?: string;
}

export const PriceScenarioProjectionTable: React.FC<PriceScenarioProjectionTableProps> = ({
  scenarios,
  subtotalMateriaPrimaUSD,
  costoEmpaqueUSD,
  serviciosPorcentaje,
  manoObraUSD,
  precioVentaActualUSD = 0,
  tasaCambio,
  onChangeScenarios,
  defaultScenarios = DEFAULT_GALLETAS_PRICE_SCENARIOS,
  unitNoun = 'Bolsa',
  unitShort = 'b',
  titleSuffix,
  subtitle = 'Comparativa exacta por tanda completa y por bolsa vendiendo a $1.00, $1.25 o $1.50',
  resetLabel = 'Restablecer ($1 / $1.25 / $1.50)',
  priceInputTooltip = 'Precio por bolsa de 3 galletas',
  batchLabelSuffix,
}) => {
  const rows = useMemo(
    () =>
      computePriceScenarioProjections({
        scenarios,
        subtotalMateriaPrimaUSD,
        costoEmpaqueUSD,
        serviciosPorcentaje,
        manoObraUSD,
        precioVentaActualUSD,
        tasaCambio,
      }),
    [
      scenarios,
      subtotalMateriaPrimaUSD,
      costoEmpaqueUSD,
      serviciosPorcentaje,
      manoObraUSD,
      precioVentaActualUSD,
      tasaCambio,
    ]
  );

  const handleUnitPriceChange = (id: string, rawVal: number) => {
    if (!onChangeScenarios) return;
    const cleanVal = Math.max(0, isNaN(rawVal) ? 0 : rawVal);
    const next = scenarios.map((sc) =>
      sc.id === id
        ? {
            ...sc,
            precioUnitarioUSD: cleanVal,
            label: `${unitNoun} a $${cleanVal.toFixed(2)}`,
            ...(batchLabelSuffix
              ? {
                  sublabel: `${sc.unidadesVenta} ${batchLabelSuffix} ($${(sc.unidadesVenta * cleanVal).toFixed(2)} bandeja)`,
                }
              : {}),
          }
        : sc
    );
    onChangeScenarios(next);
  };

  const hasCustomized = useMemo(() => {
    if (scenarios.length !== defaultScenarios.length) return true;
    return scenarios.some(
      (sc, idx) =>
        Math.abs((sc.precioUnitarioUSD || 0) - (defaultScenarios[idx]?.precioUnitarioUSD || 0)) > 0.001 ||
        sc.unidadesVenta !== defaultScenarios[idx]?.unidadesVenta
    );
  }, [scenarios, defaultScenarios]);

  const unidadesLabel = rows[0]?.unidadesVenta || 7;
  const resolvedTitle = titleSuffix
    ? `Proyección de Costos y Márgenes por Precio de Venta (${unidadesLabel} ${titleSuffix})`
    : `Proyección de Costos y Márgenes por Precio de Venta (${unidadesLabel} Bolsas • 3 galletas c/u)`;

  return (
    <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-amber-50/40 dark:bg-slate-800/50 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-amber-200/70 dark:border-slate-700/80 bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Package className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
              {resolvedTitle}
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          </div>
        </div>

        {onChangeScenarios && hasCustomized && (
          <button
            type="button"
            onClick={() => onChangeScenarios(defaultScenarios)}
            className="print:hidden px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1 transition-colors cursor-pointer"
            title={resetLabel}
          >
            <RotateCcw className="w-3 h-3 text-amber-500" />
            {resetLabel}
          </button>
        )}
      </div>

      {/* Responsive Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-100/90 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="py-2.5 px-3 whitespace-nowrap">Opción</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Precio / {unitNoun}</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Venta Tanda ({unidadesLabel} {unitShort})</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Reabast.</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Servicios</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Mano Obra</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Costo Total</th>
              <th className="py-2.5 px-3 text-right whitespace-nowrap">Ganancia Limpia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/60 bg-white/80 dark:bg-slate-900/30">
            {rows.map((row) => {
              const isHealthy = row.margenPct >= 45;
              const isModerate = row.margenPct >= 30 && row.margenPct < 45;

              return (
                <tr
                  key={row.id}
                  className={`transition-colors ${
                    row.esBase
                      ? 'bg-amber-50/60 dark:bg-amber-950/20'
                      : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/40'
                  }`}
                >
                  {/* Opción */}
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900 dark:text-white">{row.label}</span>
                      {row.esBase && (
                        <span className="text-[11px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300">
                          Base
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {row.sublabel}
                    </div>
                  </td>

                  {/* Precio / Unidad */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    {onChangeScenarios ? (
                      <div className="inline-flex flex-col items-end">
                        <div className="flex items-center gap-1">
                          <span className="text-slate-600 dark:text-slate-300 font-mono text-xs">$</span>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            value={row.precioUnitarioUSD}
                            onChange={(e) => handleUnitPriceChange(row.id, parseFloat(e.target.value) || 0)}
                            className="w-16 px-1.5 py-1 text-right font-bold font-mono text-xs rounded-md bg-white dark:bg-slate-900 border border-amber-400/60 dark:border-amber-600/60 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500 print:border-0 print:bg-transparent print:p-0"
                            title={priceInputTooltip}
                          />
                        </div>
                        <span className="text-[11px] text-slate-600 dark:text-slate-300 font-mono mt-0.5">
                          {row.precioUnitarioBs.toLocaleString('es-VE')} Bs./{unitShort}
                        </span>
                      </div>
                    ) : (
                      <div>
                        <span className="font-bold font-mono text-slate-900 dark:text-white">
                          ${row.precioUnitarioUSD.toFixed(2)}
                        </span>
                        <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                          {row.precioUnitarioBs.toLocaleString('es-VE')} Bs./{unitShort}
                        </span>
                      </div>
                    )}
                  </td>

                  {/* Venta Tanda */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-bold font-mono text-slate-900 dark:text-white">
                      ${row.precioTotalVentaUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {row.precioTotalVentaBs.toLocaleString('es-VE')} Bs.
                    </span>
                  </td>

                  {/* Reabastecimiento */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                      ${row.reabastecimientoUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      ${row.reabastecimientoPorUnidadUSD.toFixed(2)}/{unitShort}
                    </span>
                  </td>

                  {/* Servicios */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-mono text-sky-600 dark:text-sky-300">
                      ${row.serviciosUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {row.serviciosPct.toFixed(1)}%
                    </span>
                  </td>

                  {/* Mano de Obra */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-mono text-orange-600 dark:text-orange-300">
                      ${row.manoObraUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      ${row.manoObraPorUnidadUSD.toFixed(2)}/{unitShort}
                    </span>
                  </td>

                  {/* Costo Total */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-bold font-mono text-slate-900 dark:text-white">
                      ${row.costoTotalUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      ${row.costoPorUnidadUSD.toFixed(2)}/{unitShort} • {row.costoTotalBs.toLocaleString('es-VE')} Bs.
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
                      {row.gananciaUSD >= 0 ? '+' : ''}${row.gananciaUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      {row.margenPct.toFixed(1)}% • +${row.gananciaPorUnidadUSD.toFixed(2)}/{unitShort}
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
