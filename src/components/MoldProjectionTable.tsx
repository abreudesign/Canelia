import React, { useMemo } from 'react';
import { MoldKey, MoldProjectionConfig } from '../types';
import { computeMoldProjections, FIXED_MOLDS, getDefaultMoldSuggestedPrice } from '../utils/recipeCostEngine';
import { Scale, RotateCcw, Tag, TrendingUp } from 'lucide-react';

interface MoldProjectionTableProps {
  subtotalMateriaPrimaUSD: number;
  costoEmpaqueUSD: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  precioVentaUSD: number;
  pesoFinalGramos?: number;
  tasaCambio: number;
  overrides?: MoldProjectionConfig[];
  onChangeOverrides?: (nextOverrides: MoldProjectionConfig[]) => void;
  compact?: boolean;
}

export const MoldProjectionTable: React.FC<MoldProjectionTableProps> = ({
  subtotalMateriaPrimaUSD,
  costoEmpaqueUSD,
  serviciosPorcentaje,
  manoObraUSD,
  precioVentaUSD,
  pesoFinalGramos = 0,
  tasaCambio,
  overrides = [],
  onChangeOverrides,
  compact = false,
}) => {
  const rows = useMemo(
    () =>
      computeMoldProjections({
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

  const handleFieldChange = (
    moldKey: MoldKey,
    field: 'precioVentaUSD' | 'empaqueUSD' | 'manoObraUSD',
    rawVal: number
  ) => {
    if (!onChangeOverrides) return;
    const cleanVal = Math.max(0, isNaN(rawVal) ? 0 : rawVal);
    const moldMeta = FIXED_MOLDS.find((m) => m.key === moldKey);
    if (!moldMeta || moldMeta.factor === 1) return;

    const existing = overrides.find((o) => o.moldKey === moldKey);
    const baseConfig: MoldProjectionConfig = existing
      ? { ...existing }
      : {
          moldKey,
          precioVentaUSD: getDefaultMoldSuggestedPrice(
            precioVentaUSD,
            moldMeta.factor,
            moldMeta.defaultDiscountPct
          ),
          empaqueUSD: Number((costoEmpaqueUSD * moldMeta.factor).toFixed(2)),
          manoObraUSD: Number((manoObraUSD * moldMeta.factor).toFixed(2)),
        };

    baseConfig[field] = cleanVal;

    const nextOverrides = [
      ...overrides.filter((o) => o.moldKey !== moldKey),
      baseConfig,
    ];
    onChangeOverrides(nextOverrides);
  };

  const handleResetSuggestions = () => {
    if (!onChangeOverrides) return;
    onChangeOverrides([]);
  };

  const hasCustomOverrides = overrides.length > 0;

  return (
    <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-amber-50/40 dark:bg-slate-800/50 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-amber-200/70 dark:border-slate-700/80 bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Scale className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
              Proyección de Costos y Precios por Molde (1/4 • 2/4 • 3/4 • 1 kg)
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Compara precio lineal vs. precio oferta con descuento; ajusta precio o mano de obra en moldes grandes
            </p>
          </div>
        </div>

        {onChangeOverrides && hasCustomOverrides && (
          <button
            type="button"
            onClick={handleResetSuggestions}
            className="print:hidden px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1 transition-colors cursor-pointer"
            title="Restaurar precios sugeridos con descuento automático"
          >
            <RotateCcw className="w-3 h-3 text-amber-500" />
            Restablecer sugeridos
          </button>
        )}
      </div>

      {/* Responsive Table */}
      <div className="overflow-x-auto">
        <table className={`w-full text-left ${compact ? 'text-[11px]' : 'text-xs'}`}>
          <thead className="bg-slate-100/90 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="py-2.5 px-3 whitespace-nowrap">Molde</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Precio Lineal</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Precio Venta ($)</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Mat. Prima</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Reabast.</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Servicios</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Mano Obra ($)</th>
              <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Costo Total</th>
              <th className="py-2.5 px-3 text-right whitespace-nowrap">Ganancia Limpia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/60 bg-white/80 dark:bg-slate-900/30">
            {rows.map((row) => {
              const isEditable = Boolean(onChangeOverrides) && !row.isBase;
              const isHealthy = row.margenPct >= 45;
              const isModerate = row.margenPct >= 30 && row.margenPct < 45;

              return (
                <tr
                  key={row.moldKey}
                  className={`transition-colors ${
                    row.isBase
                      ? 'bg-amber-50/60 dark:bg-amber-950/20'
                      : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/40'
                  }`}
                >
                  {/* Molde */}
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900 dark:text-white">{row.label}</span>
                      {row.isBase && (
                        <span className="text-[11px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300">
                          Base
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {row.sublabel}
                      {row.pesoEstimadoGramos > 0 ? ` • ${row.pesoEstimadoGramos.toLocaleString('es-VE')} g` : ''}
                    </div>
                  </td>

                  {/* Precio Lineal */}
                  <td className="py-2.5 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    <span className={row.descuentoUSD > 0 ? 'line-through decoration-slate-400/70' : ''}>
                      ${row.precioLinealUSD.toFixed(2)}
                    </span>
                  </td>

                  {/* Precio Venta (Editable for >1/4) */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    {isEditable ? (
                      <div className="inline-flex flex-col items-end">
                        <div className="flex items-center gap-1">
                          <span className="text-slate-600 dark:text-slate-300 font-mono text-xs">$</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={row.precioVentaUSD}
                            onChange={(e) =>
                              handleFieldChange(row.moldKey, 'precioVentaUSD', parseFloat(e.target.value) || 0)
                            }
                            className="w-16 px-1.5 py-1 text-right font-bold font-mono text-xs rounded-md bg-white dark:bg-slate-900 border border-amber-400/60 dark:border-amber-600/60 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500 print:border-0 print:bg-transparent print:p-0"
                            title="Precio de venta con descuento para este molde"
                          />
                        </div>
                        {row.descuentoUSD > 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">
                            <Tag className="w-2.5 h-2.5" />
                            -{row.descuentoPct.toFixed(1)}% (-${row.descuentoUSD.toFixed(2)})
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                            {row.precioVentaBs.toLocaleString('es-VE')} Bs.
                          </span>
                        )}
                      </div>
                    ) : (
                      <div>
                        <span className="font-bold font-mono text-slate-900 dark:text-white">
                          ${row.precioVentaUSD.toFixed(2)}
                        </span>
                        <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                          {row.precioVentaBs.toLocaleString('es-VE')} Bs.
                        </span>
                      </div>
                    )}
                  </td>

                  {/* Materia Prima */}
                  <td className="py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    ${row.materiaPrimaUSD.toFixed(2)}
                  </td>

                  {/* Reabastecimiento */}
                  <td className="py-2.5 px-2.5 text-right font-mono font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                    ${row.reabastecimientoUSD.toFixed(2)}
                  </td>

                  {/* Servicios */}
                  <td className="py-2.5 px-2.5 text-right font-mono text-sky-600 dark:text-sky-300 whitespace-nowrap">
                    ${row.serviciosUSD.toFixed(2)}
                  </td>

                  {/* Mano de Obra (Editable for >1/4) */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    {isEditable ? (
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        value={row.manoObraUSD}
                        onChange={(e) =>
                          handleFieldChange(row.moldKey, 'manoObraUSD', parseFloat(e.target.value) || 0)
                        }
                        className="w-16 px-1.5 py-1 text-right font-mono text-xs rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-orange-700 dark:text-orange-300 focus:outline-none focus:ring-2 focus:ring-amber-500 print:border-0 print:bg-transparent print:p-0"
                        title="Mano de obra estimada para este molde"
                      />
                    ) : (
                      <span className="font-mono text-orange-600 dark:text-orange-300">
                        ${row.manoObraUSD.toFixed(2)}
                      </span>
                    )}
                  </td>

                  {/* Costo Total */}
                  <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                    <span className="font-bold font-mono text-slate-900 dark:text-white">
                      ${row.costoTotalUSD.toFixed(2)}
                    </span>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      {row.costoTotalBs.toLocaleString('es-VE')} Bs.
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
                      {row.margenPct.toFixed(1)}% • {row.gananciaBs.toLocaleString('es-VE')} Bs.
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
