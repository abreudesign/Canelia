import React, { useMemo, useState } from 'react';
import { MessageSquare, Scale, Search } from 'lucide-react';
import type { CatalogScalerProduct } from '../../types/assistant';

const fmtUSD = (n: number) => `$${Number(n || 0).toFixed(2).replace('.', ',')}`;
const fmtBs = (n: number) => `${Math.round(Number(n || 0)).toLocaleString('es-VE')} Bs`;

const SIZE_MULTIPLIERS = [
  { key: '1/4', label: '1/4 kg', sub: 'Base', factor: 1 },
  { key: '1/2', label: '1/2 kg', sub: '2/4', factor: 2 },
  { key: '3/4', label: '3/4 kg', sub: '3/4', factor: 3 },
  { key: '1kg', label: '1 kg', sub: '4/4', factor: 4 },
] as const;

export const ScalerView: React.FC<{
  items: CatalogScalerProduct[];
  usdRate: number;
  loading: boolean;
  onAskInChat: (prompt: string) => void;
}> = ({ items, usdRate, loading, onAskInChat }) => {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeSize, setActiveSize] = useState<string>('1/2');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.nombre.toLowerCase().includes(q) || i.categoria.toLowerCase().includes(q)
    );
  }, [items, search]);

  const activeMultiplier =
    SIZE_MULTIPLIERS.find((s) => s.key === activeSize) || SIZE_MULTIPLIERS[1];

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-white">Cambiar tamaño o porciones</h2>
        <p className="text-xs text-slate-400 leading-relaxed">
          Selecciona una torta del catálogo para ver al instante el precio escalado de 1/4 kg, 1/2 kg (2/4), 3/4 kg y 1 kg a tasa BCV {usdRate.toFixed(2).replace('.', ',')} Bs/$.
        </p>
      </div>

      {/* Size selector segmented bar */}
      <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-white/[0.04]">
        {SIZE_MULTIPLIERS.map((sz) => (
          <button
            key={sz.key}
            type="button"
            onClick={() => setActiveSize(sz.key)}
            className={`min-h-[48px] rounded-lg px-2 py-1.5 text-center transition-colors cursor-pointer ${
              activeSize === sz.key
                ? 'bg-[#F8801D] text-[#040508]'
                : 'text-slate-300 hover:bg-white/[0.05]'
            }`}
          >
            <div className="text-xs font-semibold whitespace-nowrap">{sz.label}</div>
            <div
              className={`text-[10px] tabular-nums ${
                activeSize === sz.key ? 'text-[#040508]/80' : 'text-slate-400'
              }`}
            >
              {sz.factor === 1 ? 'Base' : `${sz.sub} · ×${sz.factor}`}
            </div>
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar torta o postre del catálogo..."
          className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl bg-[#0d1018] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-hidden focus:border-[#F8801D]"
        />
      </div>

      {loading ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0d1018] p-8 text-center text-xs text-slate-400">
          Cargando tortas del catálogo...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0d1018] p-8 text-center text-xs text-slate-400">
          No encontré productos con «{search}».
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((item) => {
            const isExpanded = selectedId === item.id;
            const scaledPriceUSD = Number((item.precioBaseUSD * activeMultiplier.factor).toFixed(2));
            const scaledPriceBs = Math.round(scaledPriceUSD * usdRate);
            const scaledCostUSD = item.costoBaseUSD
              ? Number((item.costoBaseUSD * activeMultiplier.factor).toFixed(2))
              : undefined;
            const scaledPortions = (item.porcionesBase || 12) * activeMultiplier.factor;

            return (
              <div
                key={item.id}
                className={`rounded-2xl border transition-colors ${
                  isExpanded
                    ? 'border-[#F8801D]/45 bg-[#111520]'
                    : 'border-white/[0.08] bg-[#0d1018] hover:border-white/20'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(isExpanded ? null : item.id)}
                  className="w-full min-h-[64px] px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-medium text-white leading-snug break-words">
                      {item.nombre}
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {item.baseLabel} · {fmtUSD(item.precioBaseUSD)}
                      {item.hasRecipe ? ` · ~${scaledPortions} porc.` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-base font-bold text-[#F8801D]">{fmtUSD(scaledPriceUSD)}</div>
                    <div className="text-[11px] text-slate-400">{fmtBs(scaledPriceBs)}</div>
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-4 pb-4 pt-2 border-t border-white/[0.07] space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                      {SIZE_MULTIPLIERS.map((sz) => {
                        const pUSD = Number((item.precioBaseUSD * sz.factor).toFixed(2));
                        const pBs = Math.round(pUSD * usdRate);
                        const cUSD = item.costoBaseUSD
                          ? Number((item.costoBaseUSD * sz.factor).toFixed(2))
                          : undefined;
                        return (
                          <div
                            key={sz.key}
                            className={`rounded-xl p-2.5 border ${
                              sz.key === activeSize
                                ? 'border-[#F8801D]/50 bg-[#F8801D]/[0.08]'
                                : 'border-white/[0.07] bg-white/[0.02]'
                            }`}
                          >
                            <div className="text-xs font-semibold text-white">
                              {sz.label}
                              {sz.factor === 2 ? ' (2/4)' : ''}
                            </div>
                            <div className="text-sm font-bold text-[#F8801D] mt-0.5">{fmtUSD(pUSD)}</div>
                            <div className="text-[11px] text-slate-400">{fmtBs(pBs)}</div>
                            {cUSD !== undefined && (
                              <div className="text-[10px] text-slate-400 mt-1">
                                Costo est.: {fmtUSD(cUSD)}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onAskInChat(
                          `Sácame el presupuesto detallado y precios sugeridos de ${item.nombre} en tamaño ${activeMultiplier.label} (escala ×${activeMultiplier.factor} desde la base ${item.baseLabel})`
                        )
                      }
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F8801D] hover:bg-[#ff943a] text-[#040508] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>Ver desglose de {activeMultiplier.label} en el chat</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 flex items-start gap-2.5 text-xs text-slate-400">
        <Scale className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
        <span className="leading-relaxed">
          ¿Necesitas otro tamaño (ej. 1/8, 1.5 kg o molde de 28 cm)? Toca una torta para llevarla al chat o escríbelo directamente.
        </span>
      </div>
    </div>
  );
};
