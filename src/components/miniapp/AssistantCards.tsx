import React, { useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AssistantBudgetCardData,
  AssistantDisambiguationCardData,
  AssistantFinanceCardData,
  AssistantOfferVerdictCardData,
  AssistantPriceHistoryCardData,
  EditableDraftCard,
  EditableDraftExpenseItem,
} from '../../types/assistant';

const fmtUSD = (n: number) => `$${Number(n || 0).toFixed(2).replace('.', ',')}`;
const fmtBs = (n: number) => `${Math.round(Number(n || 0)).toLocaleString('es-VE')} Bs`;

// ---------------------------------------------------------------------------
// 1. Budget Card (collapsible sections, 45/50/55% margin toggle, WhatsApp copy)
// ---------------------------------------------------------------------------
export const BudgetCardView: React.FC<{
  data: AssistantBudgetCardData;
  onQuickPrompt?: (text: string) => void;
}> = ({ data, onQuickPrompt }) => {
  const [selectedMargin, setSelectedMargin] = useState<number>(50);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  // Manual prices added directly by the user on unpriced (or editable) items: key = `${sec.titulo}::${idx}`
  const [manualPrices, setManualPrices] = useState<Record<string, number>>({});
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftPriceInput, setDraftPriceInput] = useState('');

  if (data.modo === 'solo_en_catalogo' && data.catalogoSolo) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#0d1018] p-4 space-y-3">
        <div className="space-y-1">
          <div className="text-xs text-slate-400">Producto en Catálogo sin receta</div>
          <h3 className="text-base font-semibold text-white">{data.catalogoSolo.nombre}</h3>
        </div>
        <div className="flex items-baseline justify-between py-2.5 border-y border-white/[0.08]">
          <span className="text-xs text-slate-400">Precio de venta actual</span>
          <div className="text-right tabular-nums">
            <span className="text-lg font-bold text-[#F8801D]">{fmtUSD(data.catalogoSolo.precioVentaUSD)}</span>
            <span className="text-xs text-slate-400 ml-2">{fmtBs(data.catalogoSolo.precioVentaBs)}</span>
          </div>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          No tiene receta cargada en el Recetario, por lo que no puedo calcular su costo real de producción.
        </p>
        {onQuickPrompt && (
          <button
            type="button"
            onClick={() => onQuickPrompt(`Quiero agregar la receta para ${data.catalogoSolo?.nombre}`)}
            className="w-full min-h-[44px] rounded-xl bg-[#F8801D] hover:bg-[#ff943a] text-[#040508] text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <BookmarkPlus className="w-4 h-4" />
            <span>Agregar receta a este producto</span>
          </button>
        )}
      </div>
    );
  }

  // Recompute sections, raw material, services, total cost, and margin options live with any manual prices entered
  const tasa = data.tasaDolarBCV > 0 ? data.tasaDolarBCV : 1;
  const serviceRatio =
    data.costoMateriaPrimaUSD > 0 && data.serviciosUSD > 0
      ? data.serviciosUSD / data.costoMateriaPrimaUSD
      : data.serviciosUSD > 0
      ? 0.031
      : 0;

  const computedSections = data.secciones.map((sec) => {
    const items = sec.items.map((it, idx) => {
      const key = `${sec.titulo}::${idx}`;
      const manualVal = manualPrices[key];
      const hasManual = typeof manualVal === 'number' && Number.isFinite(manualVal) && manualVal >= 0;
      if (hasManual) {
        return {
          ...it,
          _key: key,
          _isManual: true,
          estado: 'calculado' as const,
          costoUSD: manualVal,
          costoBs: Math.round(manualVal * tasa),
          nota: 'Precio agregado manualmente por ti',
        };
      }
      return {
        ...it,
        _key: key,
        _isManual: false,
      };
    });
    const subtotalUSD = Number(items.reduce((acc, it) => acc + (it.costoUSD || 0), 0).toFixed(2));
    return {
      ...sec,
      items,
      subtotalUSD,
      subtotalBs: Math.round(subtotalUSD * tasa),
    };
  });

  const hasManualEdits = Object.keys(manualPrices).length > 0;
  const liveMPUSD = hasManualEdits
    ? Number(computedSections.reduce((acc, s) => acc + s.subtotalUSD, 0).toFixed(2))
    : data.costoMateriaPrimaUSD;
  const liveMPBs = hasManualEdits ? Math.round(liveMPUSD * tasa) : data.costoMateriaPrimaBs;
  const liveServiciosUSD = hasManualEdits
    ? Number((liveMPUSD * serviceRatio).toFixed(2))
    : data.serviciosUSD;
  const liveTotalOpUSD = hasManualEdits
    ? Number((liveMPUSD + data.empaqueUSD + data.manoObraUSD + liveServiciosUSD + data.costoAdicionalesUSD).toFixed(2))
    : data.costoTotalOperativoUSD;
  const liveTotalOpBs = hasManualEdits ? Math.round(liveTotalOpUSD * tasa) : data.costoTotalOperativoBs;

  const liveOpcionesMargen = hasManualEdits
    ? data.opcionesMargen.map((opt) => {
        const marginDec = opt.pct / 100;
        const priceUSD = Number((liveTotalOpUSD / Math.max(0.1, 1 - marginDec)).toFixed(2));
        const gananciaUSD = Number((priceUSD - liveTotalOpUSD).toFixed(2));
        return {
          ...opt,
          precioUSD: priceUSD,
          precioBs: Math.round(priceUSD * tasa),
          gananciaUSD,
          gananciaBs: Math.round(gananciaUSD * tasa),
          ...(data.porciones ? { porPorcionUSD: Number((priceUSD / data.porciones).toFixed(2)) } : {}),
        };
      })
    : data.opcionesMargen;

  const activeOpt =
    liveOpcionesMargen.find((o) => o.pct === selectedMargin) ||
    liveOpcionesMargen[1] ||
    liveOpcionesMargen[0];

  const remainingFaltantes = data.faltantes.filter((f) => {
    const fLow = f.toLowerCase();
    for (const sec of computedSections) {
      for (const it of sec.items) {
        if (it._isManual && fLow.includes(it.nombre.toLowerCase())) {
          return false;
        }
      }
    }
    return true;
  });

  const handleCommitManualPrice = (key: string) => {
    const cleaned = draftPriceInput.replace(',', '.').replace(/[^0-9.]/g, '');
    const parsed = parseFloat(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setManualPrices((prev) => ({ ...prev, [key]: Number(parsed.toFixed(2)) }));
    setEditingKey(null);
    setDraftPriceInput('');
  };

  const handleRemoveManualPrice = (key: string) => {
    setManualPrices((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleCopyQuote = async () => {
    if (!activeOpt) return;
    const lines = [
      `Hola! Con gusto te comparto el presupuesto de:`,
      `• ${data.whatsappQuoteBase.producto}${data.whatsappQuoteBase.tamano ? ` (${data.whatsappQuoteBase.tamano})` : ''}`,
      ...(data.whatsappQuoteBase.notas || []).map((n) => `• ${n}`),
      ``,
      `Precio: ${fmtUSD(activeOpt.precioUSD)} (${fmtBs(activeOpt.precioBs)} a tasa BCV)`,
      `¡Avísame si deseas apartar fecha!`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const toggleSection = (title: string) => {
    setOpenSections((prev) => ({ ...prev, [title]: !(prev[title] ?? false) }));
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0d1018] p-4 space-y-4">
      {/* Header */}
      <div className="space-y-1">
        <div className="text-xs text-slate-400">
          Presupuesto en vivo · BCV {data.tasaDolarBCV.toFixed(2).replace('.', ',')} Bs/$
          {data.factorEscala !== 1 ? ` · Escala ×${data.factorEscala}` : ''}
        </div>
        <h3 className="text-base font-semibold text-white">{data.titulo}</h3>
      </div>

      {/* Collapsible sections (clearly interactive accordion cards) */}
      {computedSections.length > 0 && (
        <div className="space-y-2">
          {computedSections.map((sec) => {
            const isOpen = openSections[sec.titulo] ?? false;
            const unpricedCount = sec.items.filter(
              (i) => i.estado === 'falta_precio' || i.estado === 'no_identificado'
            ).length;
            return (
              <div
                key={sec.titulo}
                className={`rounded-xl border transition-colors ${
                  isOpen
                    ? 'border-[#F8801D]/40 bg-[#121622]'
                    : 'border-white/10 bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.04]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleSection(sec.titulo)}
                  aria-expanded={isOpen}
                  className="w-full min-h-[54px] px-3.5 py-2.5 flex items-center justify-between text-left gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{sec.titulo}</div>
                    <div className="text-xs text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span>
                        {sec.items.length} {sec.items.length === 1 ? 'ingrediente' : 'ingredientes'}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-[#F8801D] font-medium">
                        {isOpen ? 'Ocultar detalle' : 'Ver detalle'}
                      </span>
                      {unpricedCount > 0 && (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="text-amber-400">{unpricedCount} sin precio</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                    <div className="text-right">
                      <div className="text-sm font-semibold text-white">{fmtUSD(sec.subtotalUSD)}</div>
                      <div className="text-[11px] text-slate-400">{fmtBs(sec.subtotalBs)}</div>
                    </div>
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                        isOpen ? 'bg-[#F8801D]/20 text-[#F8801D]' : 'bg-white/[0.06] text-slate-300'
                      }`}
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                      />
                    </span>
                  </div>
                </button>
                {isOpen && (
                  <div className="px-3.5 pb-3 pt-1 border-t border-white/[0.07] space-y-2">
                    {sec.items.map((it) => {
                      const isMissingPrice =
                        !it._isManual && (it.estado === 'falta_precio' || it.estado === 'no_identificado');
                      const isEditing = editingKey === it._key;

                      return (
                        <div
                          key={it._key}
                          className="py-1.5 border-b last:border-b-0 border-white/[0.05] space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <div className="text-slate-100 font-medium">
                                {it.cantidad !== undefined ? `${it.cantidad} ${it.unidad || ''} ` : ''}
                                {it.nombre}
                              </div>
                              {(it.proveedor || it.nota) && (
                                <div className="text-[11px] text-slate-400 leading-snug">
                                  {it.nota ||
                                    `${it.proveedor || ''}${it.precioReferenciaLabel ? ` · ${it.precioReferenciaLabel}` : ''}`}
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0 tabular-nums">
                              {isMissingPrice ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingKey(it._key);
                                    setDraftPriceInput('');
                                  }}
                                  className="min-h-[32px] px-2.5 rounded-lg border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-amber-300 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  + Poner precio
                                </button>
                              ) : (
                                <div className="flex items-start gap-2">
                                  <div>
                                    <div className="text-slate-100 font-medium">{fmtUSD(it.costoUSD)}</div>
                                    <div className="text-[11px] text-slate-500">{fmtBs(it.costoBs)}</div>
                                  </div>
                                  {it._isManual && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveManualPrice(it._key)}
                                      aria-label="Quitar precio manual"
                                      title="Quitar precio manual"
                                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          {isEditing && (
                            <div className="flex items-center gap-2 pt-1">
                              <div className="relative flex-1 min-w-0">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">$</span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  autoFocus
                                  value={draftPriceInput}
                                  onChange={(e) => setDraftPriceInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleCommitManualPrice(it._key);
                                    } else if (e.key === 'Escape') {
                                      setEditingKey(null);
                                    }
                                  }}
                                  placeholder="Ej: 0.45 (costo USD)"
                                  className="w-full min-h-[38px] pl-6 pr-2.5 rounded-lg border border-[#F8801D]/60 bg-[#090c12] text-xs text-white placeholder-slate-500 tabular-nums focus:outline-hidden"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => handleCommitManualPrice(it._key)}
                                className="min-h-[38px] px-3 rounded-lg bg-[#F8801D] hover:bg-[#ff943a] text-[#040508] text-xs font-semibold cursor-pointer"
                              >
                                Sumar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingKey(null)}
                                className="min-h-[38px] px-2.5 rounded-lg bg-white/[0.06] text-slate-300 text-xs cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Cost Totals */}
      <div className="space-y-1.5 text-xs tabular-nums">
        <div className="flex justify-between text-slate-300">
          <span>
            Materia prima{hasManualEdits ? ' (con ajuste manual)' : ''}
          </span>
          <span>
            {fmtUSD(liveMPUSD)} · {fmtBs(liveMPBs)}
          </span>
        </div>
        {data.empaqueUSD > 0 && (
          <div className="flex justify-between text-slate-400">
            <span>Empaque (Domo)</span>
            <span>{fmtUSD(data.empaqueUSD)}</span>
          </div>
        )}
        {data.manoObraUSD > 0 && (
          <div className="flex justify-between text-slate-400">
            <span>Mano de obra</span>
            <span>{fmtUSD(data.manoObraUSD)}</span>
          </div>
        )}
        {liveServiciosUSD > 0 && (
          <div className="flex justify-between text-slate-400">
            <span>Servicios (luz y gas)</span>
            <span>{fmtUSD(liveServiciosUSD)}</span>
          </div>
        )}
        <div className="flex justify-between pt-2 border-t border-white/[0.08] text-sm font-semibold text-white">
          <span>Costo total operativo</span>
          <span>
            {fmtUSD(liveTotalOpUSD)} · {fmtBs(liveTotalOpBs)}
          </span>
        </div>
      </div>

      {/* Margin Segmented Selector */}
      {liveOpcionesMargen.length > 0 && activeOpt && (
        <div className="space-y-2.5 pt-1">
          <div className="text-xs text-slate-400">Precio sugerido según margen</div>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/[0.04]">
            {liveOpcionesMargen.map((opt) => (
              <button
                key={opt.pct}
                type="button"
                onClick={() => setSelectedMargin(opt.pct)}
                className={`min-h-[44px] rounded-lg text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                  selectedMargin === opt.pct
                    ? 'bg-[#F8801D] text-[#040508]'
                    : 'text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                {opt.pct}%
              </button>
            ))}
          </div>
          <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 flex items-center justify-between gap-3 tabular-nums">
            <div>
              <div className="text-xs text-slate-400">{activeOpt.etiqueta}</div>
              <div className="text-xl font-bold text-white">{fmtUSD(activeOpt.precioUSD)}</div>
              <div className="text-xs text-slate-400">{fmtBs(activeOpt.precioBs)}</div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-400">Ganancia</div>
              <div className="text-sm font-semibold text-emerald-400">{fmtUSD(activeOpt.gananciaUSD)}</div>
              {activeOpt.porPorcionUSD && (
                <div className="text-[11px] text-slate-400">{fmtUSD(activeOpt.porPorcionUSD)} / porción</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Warnings / Missing */}
      {(remainingFaltantes.length > 0 || data.advertencias.length > 0) && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.07] p-3 space-y-1.5 text-xs text-amber-200">
          <div className="flex items-center gap-1.5 font-medium text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Detalles a revisar antes de cotizar</span>
          </div>
          {remainingFaltantes.map((f, i) => (
            <div key={`f-${i}`} className="text-[11px] leading-relaxed text-amber-100/90">• {f}</div>
          ))}
          {data.advertencias.map((w, i) => (
            <div key={`w-${i}`} className="text-[11px] leading-relaxed text-amber-100/80">• {w}</div>
          ))}
        </div>
      )}

      {/* Actions */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={handleCopyQuote}
          className="min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
        >
          {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
          <span>{copied ? 'Copiado' : 'Copiar cotización'}</span>
        </button>
        {onQuickPrompt && (
          <button
            type="button"
            onClick={() => {
              const manualNote = hasManualEdits
                ? ` (incluye ajustes manuales: materia prima total ${fmtUSD(liveMPUSD)}, costo operativo ${fmtUSD(liveTotalOpUSD)})`
                : '';
              onQuickPrompt(
                `Guarda "${data.whatsappQuoteBase.producto}" como receta nueva en el Recetario con precio sugerido ${activeOpt ? fmtUSD(activeOpt.precioUSD) : ''}${manualNote}`
              );
            }}
            className="min-h-[44px] px-3 rounded-xl bg-[#F8801D] hover:bg-[#ff943a] text-[#040508] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <BookmarkPlus className="w-4 h-4" />
            <span>Guardar receta</span>
          </button>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Price History Card (all months chronological)
// ---------------------------------------------------------------------------
export const PriceHistoryCardView: React.FC<{
  data: AssistantPriceHistoryCardData;
  onQuickPrompt?: (text: string) => void;
  disabled?: boolean;
}> = ({ data, onQuickPrompt, disabled }) => {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? data.historialCompleto : data.historialCompleto.slice(0, 6);

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0d1018] p-4 space-y-3">
      <div className="space-y-1">
        <div className="text-xs text-slate-400">
          Historial completo · {data.historialCompleto.length} registros
        </div>
        <h3 className="text-base font-semibold text-white">{data.productoConsultado}</h3>
      </div>

      {data.proveedores.length > 0 && (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-3 space-y-2">
          <div className="text-xs font-semibold text-emerald-300">
            Top {Math.min(3, data.proveedores.length)} mejores precios
          </div>
          <div className="divide-y divide-white/[0.06]">
            {data.proveedores.slice(0, 3).map((p, idx) => {
              const splitFallback = p.proveedor.split(' · ');
              const prodLine = p.productoNombre || splitFallback[0] || p.proveedor;
              const storeLine =
                p.proveedorNombre || (splitFallback.length > 1 ? splitFallback.slice(1).join(' · ') : '');
              const rowUnit = p.unitTag || data.unidad || 'kg';
              const priceSuffix = rowUnit === 'c/u' ? ' c/u' : `/${rowUnit}`;

              return (
                <div
                  key={`${p.proveedor}-${idx}`}
                  className="py-2 first:pt-0 last:pb-0 flex items-start justify-between gap-3 text-xs tabular-nums"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-bold shrink-0 ${
                        idx === 0
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-white/[0.06] text-slate-300'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-slate-100 font-medium leading-snug break-words">
                        {prodLine}
                        {p.presentacionLabel && !prodLine.toLowerCase().includes(p.presentacionLabel.toLowerCase()) ? (
                          <span className="text-slate-400 font-normal"> · {p.presentacionLabel}</span>
                        ) : null}
                      </div>
                      {storeLine && (
                        <div className="text-[11px] font-medium text-[#F8801D]/90 leading-snug break-words">
                          {storeLine}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-400 leading-snug">
                        {p.ultimaFecha} · {p.fuenteTipo === 'compra_real' ? 'Compra' : 'Anotado'}
                        {p.totalCompraLabel && p.totalCompraLabel !== p.presentacionLabel
                          ? ` · ${p.totalCompraLabel}`
                          : ''}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <div className={idx === 0 ? 'text-emerald-300 font-bold text-[13px]' : 'text-white font-semibold'}>
                      {fmtUSD(p.precioUnitUSD)}
                      <span className="text-[11px] font-normal">{priceSuffix}</span>
                    </div>
                    {p.precioSecundarioLabel && (
                      <div className="text-[10px] text-slate-400">{p.precioSecundarioLabel}</div>
                    )}
                    {idx > 0 && p.diferenciaPct > 0 ? (
                      <div className="text-[10px] text-slate-400">+{Math.round(p.diferenciaPct)}% vs mejor</div>
                    ) : idx === 0 ? (
                      <div className="text-[10px] text-emerald-400/90">Mejor opción</div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-1">
        <div className="text-[11px] text-slate-400 font-medium">
          Historial por fecha (más reciente primero)
        </div>
        <div className="divide-y divide-white/[0.06]">
          {rows.map((r, i) => {
            const rowUnit = r.unitTag || 'u';
            const rowUnitSuffix = rowUnit === 'c/u' ? ' c/u' : `/${rowUnit}`;
            return (
              <div key={`${r.fecha}-${r.nombre}-${i}`} className="py-2 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-slate-100 font-medium leading-snug break-words">{r.nombre}</div>
                  <div className="text-[11px] text-slate-400 leading-snug break-words">
                    {r.fechaDDMMYYYY} · <span className="text-slate-300">{r.proveedor}</span> · {r.fuenteTipo === 'compra_real' ? 'Compra' : 'Anotado'}
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-white font-semibold">{fmtUSD(r.precioTotalUSD)}</div>
                  {r.precioUnitUSD ? (
                    <div className="text-[11px] text-slate-400">
                      {fmtUSD(r.precioUnitUSD)}{rowUnitSuffix}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {data.historialCompleto.length > 6 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="w-full min-h-[44px] rounded-xl border border-white/10 text-xs text-slate-300 hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          {showAll ? 'Mostrar menos' : `Ver los ${data.historialCompleto.length} registros`}
        </button>
      )}

      {onQuickPrompt && data.sugerencias && data.sugerencias.length > 0 && (
        <div className="pt-2 border-t border-white/[0.07] space-y-2">
          <div className="text-xs text-slate-400">
            ¿Quieres comparar otro insumo?
          </div>
          <div className="flex flex-wrap gap-2">
            {data.sugerencias.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={disabled}
                onClick={() => onQuickPrompt(s.prompt)}
                className="min-h-[44px] px-3.5 rounded-xl border border-white/12 bg-white/[0.03] hover:border-[#F8801D]/55 hover:bg-[#F8801D]/10 disabled:opacity-45 text-xs font-medium text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2b. Disambiguation Card (guides broad ingredient queries before calculating)
// ---------------------------------------------------------------------------
export const DisambiguationCardView: React.FC<{
  data: AssistantDisambiguationCardData;
  onQuickPrompt?: (text: string) => void;
  disabled?: boolean;
}> = ({ data, onQuickPrompt, disabled }) => {
  return (
    <div className="rounded-2xl border border-white/10 bg-[#0d1018] p-4 space-y-3">
      <div className="space-y-1">
        <div className="text-xs text-slate-400">
          Aclaración rápida · {data.consultaOriginal}
        </div>
        <h3 className="text-sm font-semibold text-white leading-snug">
          {data.pregunta}
        </h3>
      </div>

      <div className="space-y-2">
        {data.opciones.map((opt) => (
          <button
            key={opt.label}
            type="button"
            disabled={disabled}
            onClick={() => onQuickPrompt?.(opt.prompt)}
            className="w-full min-h-[56px] px-3.5 py-2.5 rounded-xl border border-white/10 bg-white/[0.025] hover:border-[#F8801D]/55 hover:bg-[#F8801D]/[0.08] disabled:opacity-45 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-sm font-medium text-white truncate">{opt.label}</div>
              <div className="text-xs text-slate-400 tabular-nums mt-0.5">
                {opt.count} {opt.count === 1 ? 'registro' : 'registros'}
                {opt.bestPriceLabel ? ` · ${opt.bestPriceLabel}` : ''}
              </div>
            </div>
            <span className="w-8 h-8 rounded-lg bg-white/[0.06] text-slate-300 flex items-center justify-center shrink-0">
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. Offer Verdict Card
// ---------------------------------------------------------------------------
export const OfferVerdictCardView: React.FC<{ data: AssistantOfferVerdictCardData }> = ({ data }) => {
  const verdictText =
    data.veredicto === 'COMPRAR'
      ? 'Conviene comprar'
      : data.veredicto === 'NO_CONVIENE'
      ? 'Está cara frente a tu historial'
      : data.veredicto === 'EMPATE'
      ? 'Precio en línea con tu historial'
      : 'Sin referencia previa';
  const verdictColor =
    data.veredicto === 'COMPRAR'
      ? 'text-emerald-400'
      : data.veredicto === 'NO_CONVIENE'
      ? 'text-rose-400'
      : 'text-amber-400';

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0d1018] p-4 space-y-2.5 text-xs">
      <div className={`text-sm font-semibold ${verdictColor}`}>{verdictText}</div>
      <div className="text-white font-medium">{data.producto} ({data.presentacionLabel})</div>
      <div className="flex justify-between py-2 border-y border-white/[0.08] tabular-nums">
        <span className="text-slate-400">Oferta evaluada</span>
        <span className="text-white font-semibold">
          {fmtUSD(data.ofertaTotalUSD)} · {fmtUSD(data.ofertaUnitUSD)}/{data.unidad}
        </span>
      </div>
      {data.mejorHistorico && (
        <div className="text-slate-300 tabular-nums">
          Mejor referencia: {data.mejorHistorico.proveedor} ({data.mejorHistorico.fecha}) a{' '}
          <span className="text-white font-semibold">{fmtUSD(data.mejorHistorico.precioUnitUSD)}/{data.unidad}</span>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Finance Summary Card (Admin Only)
// ---------------------------------------------------------------------------
export const FinanceSummaryCardView: React.FC<{ data: AssistantFinanceCardData }> = ({ data }) => (
  <div className="rounded-2xl border border-white/10 bg-[#0d1018] p-4 space-y-3 text-xs tabular-nums">
    <div>
      <div className="text-xs text-slate-400">Resumen exclusivo Admin · {data.periodo}</div>
      <div className="grid grid-cols-2 gap-3 mt-2 pt-2 border-t border-white/[0.08]">
        <div>
          <div className="text-slate-400">Ventas ({data.ventasCount})</div>
          <div className="text-lg font-bold text-white">{fmtUSD(data.totalVentasUSD)}</div>
          <div className="text-[11px] text-slate-400">{fmtBs(data.totalVentasBs)}</div>
        </div>
        <div>
          <div className="text-slate-400">Gastos ({data.gastosCount})</div>
          <div className="text-lg font-bold text-amber-400">{fmtUSD(data.totalGastosUSD)}</div>
          <div className="text-[11px] text-slate-400">{fmtBs(data.totalGastosBs)}</div>
        </div>
      </div>
    </div>

    <div className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
      {data.pilares.map((p) => (
        <div key={p.nombre} className="py-1.5 flex justify-between">
          <span className="text-slate-300">{p.nombre} ({p.porcentaje}%)</span>
          <span className="text-white font-medium">{fmtUSD(p.montoUSD)}</span>
        </div>
      ))}
    </div>

    {data.deudasPendientesCount > 0 && (
      <div className="flex justify-between text-rose-300 font-medium">
        <span>Deudas pendientes ({data.deudasPendientesCount})</span>
        <span>{fmtUSD(data.deudasPendientesUSD)} · {fmtBs(data.deudasPendientesBs)}</span>
      </div>
    )}
  </div>
);

// ---------------------------------------------------------------------------
// 5. Editable Draft Card (ALWAYS confirm before writing to Firebase!)
// ---------------------------------------------------------------------------
export const EditableDraftCardView: React.FC<{
  draft: EditableDraftCard;
  onConfirm: (draftId: string, edited: Partial<EditableDraftCard>) => Promise<void>;
  onCancel: (draftId: string) => Promise<void>;
}> = ({ draft, onConfirm, onCancel }) => {
  const [proveedor, setProveedor] = useState(draft.proveedor || draft.observedPrice?.proveedor || '');
  const [fecha, setFecha] = useState(draft.fecha || '');
  const [expenseItems, setExpenseItems] = useState<EditableDraftExpenseItem[]>(draft.expenseItems || []);
  const [obsNombre, setObsNombre] = useState(draft.observedPrice?.nombre || '');
  const [obsUSD, setObsUSD] = useState(String(draft.observedPrice?.precioUSD ?? ''));
  const [obsPeso, setObsPeso] = useState(draft.observedPrice?.pesoOContenido || '');
  const [recNombre, setRecNombre] = useState(draft.recipe?.nombre || '');
  const [recPorciones, setRecPorciones] = useState(String(draft.recipe?.rendimientoPorciones ?? 12));
  const [recVentaUSD, setRecVentaUSD] = useState(String(draft.recipe?.precioVentaUSD ?? 0));
  const [recManoObra, setRecManoObra] = useState(String(draft.recipe?.manoObraUSD ?? 1.25));
  const [busy, setBusy] = useState(false);

  const isDone = draft.status !== 'pending';

  const handleConfirmClick = async () => {
    if (busy || isDone) return;
    setBusy(true);
    try {
      const payload: Partial<EditableDraftCard> = {
        proveedor,
        fecha,
        tasaDolar: draft.tasaDolar,
      };
      if (draft.tipo === 'expense') {
        payload.expenseItems = expenseItems;
      } else if (draft.tipo === 'observed_price' && draft.observedPrice) {
        const usdVal = parseFloat(obsUSD) || 0;
        payload.observedPrice = {
          ...draft.observedPrice,
          nombre: obsNombre,
          proveedor,
          pesoOContenido: obsPeso,
          precioUSD: usdVal,
          precioBs: Math.round(usdVal * (draft.tasaDolar || 949.22)),
        };
      } else if (draft.tipo === 'recipe' && draft.recipe) {
        payload.recipe = {
          ...draft.recipe,
          nombre: recNombre,
          rendimientoPorciones: Math.max(1, parseInt(recPorciones, 10) || 12),
          precioVentaUSD: parseFloat(recVentaUSD) || 0,
          manoObraUSD: parseFloat(recManoObra) || 0,
        };
      }
      await onConfirm(draft.id, payload);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelClick = async () => {
    if (busy || isDone) return;
    setBusy(true);
    try {
      await onCancel(draft.id);
    } finally {
      setBusy(false);
    }
  };

  const selectedTotal = expenseItems
    .filter((i) => i.selected)
    .reduce((acc, i) => acc + (Number(i.costoUSD) || 0), 0);

  return (
    <div className="rounded-2xl border border-[#F8801D]/35 bg-[#12100d] p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs text-[#F8801D]">
            {draft.tipo === 'expense'
              ? 'Borrador de compra'
              : draft.tipo === 'observed_price'
              ? 'Precio anotado (sin compra)'
              : 'Receta nueva por guardar'}
            {draft.source === 'telegram' ? ' · Desde Telegram' : ''}
          </div>
          <h4 className="text-sm font-semibold text-white">{draft.title}</h4>
        </div>
        {isDone && (
          <span className="text-xs font-medium text-emerald-400">
            {draft.status === 'confirmed' ? 'Confirmado' : 'Cancelado'}
          </span>
        )}
      </div>

      {isDone && draft.confirmedSummary ? (
        <p className="text-xs text-slate-300">{draft.confirmedSummary}</p>
      ) : (
        <>
          {(draft.tipo === 'expense' || draft.tipo === 'observed_price') && (
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-slate-400">
                <span>Proveedor</span>
                <input
                  value={proveedor}
                  onChange={(e) => setProveedor(e.target.value)}
                  disabled={isDone}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white"
                  placeholder="Ej. SATURNO"
                />
              </label>
              <label className="space-y-1 text-[11px] text-slate-400">
                <span>Fecha</span>
                <input
                  type="date"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                  disabled={isDone}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white"
                />
              </label>
            </div>
          )}

          {draft.tipo === 'expense' && (
            <div className="space-y-2">
              {expenseItems.map((it, idx) => (
                <div
                  key={it.id}
                  className="flex items-center gap-2 p-2 rounded-lg bg-white/[0.03] border border-white/[0.07]"
                >
                  <input
                    type="checkbox"
                    checked={it.selected}
                    onChange={(e) =>
                      setExpenseItems((prev) =>
                        prev.map((row, rIdx) => (rIdx === idx ? { ...row, selected: e.target.checked } : row))
                      )
                    }
                    className="w-4 h-4 accent-[#F8801D] shrink-0"
                  />
                  <div className="flex-1 min-w-0 grid grid-cols-[1fr_72px] gap-1.5">
                    <input
                      value={it.nombre}
                      onChange={(e) =>
                        setExpenseItems((prev) =>
                          prev.map((row, rIdx) => (rIdx === idx ? { ...row, nombre: e.target.value } : row))
                        )
                      }
                      className="px-2 py-1 rounded bg-[#090b10] border border-white/10 text-xs text-white"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={it.costoUSD}
                      onChange={(e) => {
                        const usd = parseFloat(e.target.value) || 0;
                        setExpenseItems((prev) =>
                          prev.map((row, rIdx) =>
                            rIdx === idx
                              ? { ...row, costoUSD: usd, costoBs: Math.round(usd * (draft.tasaDolar || 949.22)) }
                              : row
                          )
                        );
                      }}
                      className="px-2 py-1 rounded bg-[#090b10] border border-white/10 text-xs text-white text-right tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    aria-label="Quitar ítem"
                    onClick={() => setExpenseItems((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                    className="p-2 text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex justify-between text-xs font-semibold text-white pt-1 tabular-nums">
                <span>Total seleccionado</span>
                <span>{fmtUSD(selectedTotal)} · {fmtBs(selectedTotal * (draft.tasaDolar || 949.22))}</span>
              </div>
            </div>
          )}

          {draft.tipo === 'observed_price' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="space-y-1 text-[11px] text-slate-400 sm:col-span-2">
                <span>Producto</span>
                <input
                  value={obsNombre}
                  onChange={(e) => setObsNombre(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white"
                />
              </label>
              <label className="space-y-1 text-[11px] text-slate-400">
                <span>Precio USD</span>
                <input
                  type="number"
                  step="0.01"
                  value={obsUSD}
                  onChange={(e) => setObsUSD(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white tabular-nums"
                />
              </label>
              <label className="space-y-1 text-[11px] text-slate-400 sm:col-span-3">
                <span>Presentación (ej. 395 g, 500 ml)</span>
                <input
                  value={obsPeso}
                  onChange={(e) => setObsPeso(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white"
                />
              </label>
            </div>
          )}

          {draft.tipo === 'recipe' && draft.recipe && (
            <div className="space-y-2">
              <label className="block space-y-1 text-[11px] text-slate-400">
                <span>Nombre de receta</span>
                <input
                  value={recNombre}
                  onChange={(e) => setRecNombre(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white"
                />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Porciones</span>
                  <input
                    type="number"
                    value={recPorciones}
                    onChange={(e) => setRecPorciones(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Mano obra $</span>
                  <input
                    type="number"
                    step="0.01"
                    value={recManoObra}
                    onChange={(e) => setRecManoObra(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Venta $</span>
                  <input
                    type="number"
                    step="0.01"
                    value={recVentaUSD}
                    onChange={(e) => setRecVentaUSD(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-lg bg-[#090b10] border border-white/15 text-xs text-white tabular-nums"
                  />
                </label>
              </div>
              <div className="text-[11px] text-slate-400">
                {draft.recipe.ingredientes.length} ingredientes vinculados listos para guardar.
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleCancelClick}
              className="min-h-[44px] rounded-xl border border-white/15 text-slate-200 hover:bg-white/[0.06] text-xs font-medium flex items-center justify-center gap-1.5"
            >
              <X className="w-4 h-4" />
              <span>Cancelar</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmClick}
              className="min-h-[44px] rounded-xl bg-[#F8801D] hover:bg-[#ff943a] text-[#040508] text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>{busy ? 'Guardando...' : 'Confirmar y guardar'}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};
