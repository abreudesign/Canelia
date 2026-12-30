import React, { useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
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
const fmtRate = (n: number) =>
  Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CUSTOM_EUR_STORAGE_KEY = 'canelia_custom_eur_rate';

function readStoredEurRate(): number {
  try {
    const raw = localStorage.getItem(CUSTOM_EUR_STORAGE_KEY);
    const val = raw ? parseFloat(raw) : NaN;
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

function storeEurRate(val: number): void {
  try {
    if (Number.isFinite(val) && val > 0) {
      localStorage.setItem(CUSTOM_EUR_STORAGE_KEY, String(val));
    }
  } catch {
    // ignore storage errors
  }
}

type RateMode = 'bcv' | 'euro' | 'promedio';

// ---------------------------------------------------------------------------
// 1. Budget Card (collapsible sections, 45/50/55% margin toggle, BCV/Euro/Promedio, WhatsApp copy)
// ---------------------------------------------------------------------------
export const BudgetCardView = React.memo(function BudgetCardView({ data, usdRate, eurRate, eurSource, onSaveEurRate, onQuickPrompt }: {
  data: AssistantBudgetCardData;
  usdRate?: number;
  eurRate?: number;
  eurSource?: string;
  onSaveEurRate?: (newEurRate: number) => Promise<void>;
  onQuickPrompt?: (text: string) => void;
}) {
  const [selectedMargin, setSelectedMargin] = useState<number>(50);
  const [rateMode, setRateMode] = useState<RateMode>('bcv');
  const [eurOverride, setEurOverride] = useState<number | null>(null);
  const [editingEur, setEditingEur] = useState<boolean>(false);
  const [eurInput, setEurInput] = useState<string>('');
  const [savingEur, setSavingEur] = useState<boolean>(false);
  const [eurSaveError, setEurSaveError] = useState<string>('');
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  // Manual prices added directly by the user on unpriced items: key = `${sec.titulo}::${idx}`
  const [manualPrices, setManualPrices] = useState<Record<string, number>>({});
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftPriceInput, setDraftPriceInput] = useState('');

  if (data.modo === 'solo_en_catalogo' && data.catalogoSolo) {
    return (
      <div className="rounded-2xl border border-[#E2C7A6] bg-[#FFFBF7] p-4 space-y-3 shadow-[0_2px_12px_rgba(65,35,15,0.05)]">
        <div className="space-y-1">
          <div className="text-xs text-[#734A2D]">Producto en Catálogo sin receta</div>
          <h3 className="text-base font-semibold text-[#41230F]">{data.catalogoSolo.nombre}</h3>
        </div>
        <div className="flex items-baseline justify-between py-2.5 border-y border-[#EAD2B5]">
          <span className="text-xs text-[#734A2D]">Precio de venta actual</span>
          <div className="text-right tabular-nums">
            <span className="text-lg font-bold text-[#B84D04]">{fmtUSD(data.catalogoSolo.precioVentaUSD)}</span>
            <span className="text-xs text-[#734A2D] ml-2">{fmtBs(data.catalogoSolo.precioVentaBs)}</span>
          </div>
        </div>
        <p className="text-xs text-[#5E3A20] leading-relaxed">
          No tiene receta cargada en el Recetario, por lo que no puedo calcular su costo real de producción.
        </p>
        {onQuickPrompt && (
          <button
            type="button"
            onClick={() => onQuickPrompt(`Quiero agregar la receta para ${data.catalogoSolo?.nombre}`)}
            className="w-full min-h-[44px] rounded-xl bg-[#F8801D] hover:bg-[#E87114] text-[#41230F] text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <BookmarkPlus className="w-4 h-4" />
            <span>Agregar receta a este producto</span>
          </button>
        )}
      </div>
    );
  }

  const tasa =
    data.tasaDolarBCV > 0
      ? data.tasaDolarBCV
      : usdRate && usdRate > 0
      ? usdRate
      : 1;
  const storedEur = readStoredEurRate();
  const baseEurRate =
    data.tasaEuroBCV && data.tasaEuroBCV > 0
      ? data.tasaEuroBCV
      : eurRate && eurRate > 0
      ? eurRate
      : storedEur > 0
      ? storedEur
      : 0;
  const effectiveEurRate = eurOverride && eurOverride > 0 ? eurOverride : baseEurRate;
  const hasEurRate = effectiveEurRate > 0;
  const promRate = hasEurRate ? (tasa + effectiveEurRate) / 2 : tasa;
  const effectiveEurSource =
    eurOverride && eurOverride > 0
      ? 'Editada manualmente'
      : data.tasaEuroSource || eurSource || (storedEur > 0 ? 'Guardada local' : '');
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

  const activeBasePriceUSD = activeOpt ? activeOpt.precioUSD : 0;
  const activeRate =
    rateMode === 'bcv' ? tasa : rateMode === 'euro' ? (hasEurRate ? effectiveEurRate : 0) : hasEurRate ? promRate : 0;
  const needsEurRate = rateMode !== 'bcv' && !hasEurRate;

  const displayPrecioBs = !needsEurRate ? Math.round(activeBasePriceUSD * activeRate) : 0;
  const displayPrecioUSD = needsEurRate
    ? 0
    : rateMode === 'bcv'
    ? activeBasePriceUSD
    : Number((displayPrecioBs / tasa).toFixed(2));
  const displayGananciaBs = !needsEurRate ? displayPrecioBs - liveTotalOpBs : 0;
  const displayGananciaUSD = !needsEurRate ? Number((displayPrecioUSD - liveTotalOpUSD).toFixed(2)) : 0;
  const displayPorPorcionUSD =
    !needsEurRate && activeOpt?.porPorcionUSD && activeBasePriceUSD > 0
      ? Number((displayPrecioUSD * (activeOpt.porPorcionUSD / activeBasePriceUSD)).toFixed(2))
      : undefined;
  const displayPorPorcionBs =
    !needsEurRate && activeOpt?.porPorcionUSD && activeBasePriceUSD > 0
      ? Math.round(displayPrecioBs * (activeOpt.porPorcionUSD / activeBasePriceUSD))
      : undefined;

  const handleSelectRateMode = (mode: RateMode) => {
    setRateMode(mode);
    setEurSaveError('');
    if (mode !== 'bcv' && !hasEurRate) {
      setEurInput('');
      setEditingEur(true);
    }
  };

  const handleSaveEur = async () => {
    const cleaned = eurInput.replace(/\s+/g, '').replace(',', '.').replace(/[^0-9.]/g, '');
    const parsed = parseFloat(cleaned);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setEurSaveError('Ingresa una tasa válida mayor a 0.');
      return;
    }
    setEurSaveError('');
    setSavingEur(true);
    try {
      const normalized = Number(parsed.toFixed(2));
      setEurOverride(normalized);
      storeEurRate(normalized);
      if (onSaveEurRate) {
        await onSaveEurRate(normalized);
      }
      setEditingEur(false);
    } catch {
      // Still kept locally so calculation works immediately
      setEditingEur(false);
    } finally {
      setSavingEur(false);
    }
  };

  const handleCopyQuote = async () => {
    if (!activeOpt || needsEurRate) return;
    const rateLabel =
      rateMode === 'bcv'
        ? `a tasa BCV ${fmtRate(tasa)}`
        : rateMode === 'euro'
        ? `a tasa Euro ${fmtRate(effectiveEurRate)}`
        : `a tasa promedio ${fmtRate(promRate)}`;
    const lines = [
      `Hola! Con gusto te comparto el presupuesto de:`,
      `• ${data.whatsappQuoteBase.producto}${data.whatsappQuoteBase.tamano ? ` (${data.whatsappQuoteBase.tamano})` : ''}`,
      ...(data.whatsappQuoteBase.notas || []).map((n) => `• ${n}`),
      ``,
      `Precio: ${fmtUSD(displayPrecioUSD)} (${fmtBs(displayPrecioBs)} ${rateLabel})`,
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
    <div className="rounded-2xl border border-[#E2C7A6] bg-[#FFFBF7] p-4 space-y-4 shadow-[0_2px_12px_rgba(65,35,15,0.05)]">
      {/* Header */}
      <div className="space-y-1">
        <div className="text-xs text-[#734A2D]">
          Presupuesto en vivo · BCV {fmtRate(tasa)} Bs/$
          {hasEurRate ? ` · Euro ${fmtRate(effectiveEurRate)} Bs/€` : ''}
          {data.factorEscala !== 1 ? ` · Escala ×${data.factorEscala}` : ''}
        </div>
        <h3 className="text-base font-semibold text-[#41230F]">{data.titulo}</h3>
      </div>

      {/* Collapsible sections */}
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
                    ? 'border-[#D5BFA5] bg-[#FFFDF9] shadow-[0_2px_10px_rgba(65,35,15,0.06)]'
                    : 'border-[#EAD2B5] bg-[#FBF1EB] hover:border-[#D5BFA5]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleSection(sec.titulo)}
                  aria-expanded={isOpen}
                  className="w-full min-h-[54px] px-3.5 py-2.5 flex items-center justify-between text-left gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#41230F] truncate">{sec.titulo}</div>
                    <div className="text-xs text-[#734A2D] flex items-center gap-1.5 flex-wrap">
                      <span>
                        {sec.items.length} {sec.items.length === 1 ? 'ingrediente' : 'ingredientes'}
                      </span>
                      <span className="text-[#CBB092]">·</span>
                      <span className="text-[#B84D04] font-semibold">
                        {isOpen ? 'Ocultar detalle' : 'Ver detalle'}
                      </span>
                      {unpricedCount > 0 && (
                        <>
                          <span className="text-[#CBB092]">·</span>
                          <span className="text-[#9A5200] font-medium">{unpricedCount} sin precio</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                    <div className="text-right">
                      <div className="text-sm font-semibold text-[#41230F]">{fmtUSD(sec.subtotalUSD)}</div>
                      <div className="text-[11px] text-[#734A2D]">{fmtBs(sec.subtotalBs)}</div>
                    </div>
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                        isOpen ? 'bg-[#F8801D] text-[#41230F]' : 'bg-[#EAD2B5]/70 text-[#5E3A20]'
                      }`}
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                      />
                    </span>
                  </div>
                </button>
                {isOpen && (
                  <div className="px-3.5 pb-3 pt-1 border-t border-[#EAD2B5] space-y-2">
                    {sec.items.map((it) => {
                      const isMissingPrice =
                        !it._isManual && (it.estado === 'falta_precio' || it.estado === 'no_identificado');
                      const isEditing = editingKey === it._key;

                      return (
                        <div
                          key={it._key}
                          className="py-1.5 border-b last:border-b-0 border-[#EAD2B5]/70 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <div className="text-[#41230F] font-medium">
                                {it.cantidad !== undefined ? `${it.cantidad} ${it.unidad || ''} ` : ''}
                                {it.nombre}
                              </div>
                              {(it.proveedor || it.nota) && (
                                <div className="text-[11px] text-[#734A2D] leading-snug">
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
                                  className="min-h-[32px] px-2.5 rounded-lg border border-[#F0CFA0] bg-[#FFF4E5] hover:bg-[#F8801D]/20 text-[#9A5200] text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  + Poner precio
                                </button>
                              ) : (
                                <div className="flex items-start gap-2">
                                  <div>
                                    <div className="text-[#41230F] font-semibold">{fmtUSD(it.costoUSD)}</div>
                                    <div className="text-[11px] text-[#734A2D]">{fmtBs(it.costoBs)}</div>
                                  </div>
                                  {it._isManual && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveManualPrice(it._key)}
                                      aria-label="Quitar precio manual"
                                      title="Quitar precio manual"
                                      className="p-1 text-[#734A2D] hover:text-[#B42318] cursor-pointer"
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
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[#734A2D]">$</span>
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
                                  className="w-full min-h-[38px] pl-6 pr-2.5 rounded-lg border border-[#D5BFA5] bg-[#FFFFFF] text-xs text-[#41230F] placeholder-[#734A2D]/70 tabular-nums focus:outline-hidden focus:border-[#B84D04]"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => handleCommitManualPrice(it._key)}
                                className="min-h-[38px] px-3 rounded-lg bg-[#F8801D] hover:bg-[#E87114] text-[#41230F] text-xs font-bold cursor-pointer"
                              >
                                Sumar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingKey(null)}
                                className="min-h-[38px] px-2.5 rounded-lg bg-[#EAD2B5]/70 text-[#41230F] text-xs font-medium cursor-pointer"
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
        <div className="flex justify-between text-[#5E3A20]">
          <span>
            Materia prima{hasManualEdits ? ' (con ajuste manual)' : ''}
          </span>
          <span>
            {fmtUSD(liveMPUSD)} · {fmtBs(liveMPBs)}
          </span>
        </div>
        {data.empaqueUSD > 0 && (
          <div className="flex justify-between text-[#734A2D]">
            <span>Empaque (Domo)</span>
            <span>{fmtUSD(data.empaqueUSD)}</span>
          </div>
        )}
        {data.manoObraUSD > 0 && (
          <div className="flex justify-between text-[#734A2D]">
            <span>Mano de obra</span>
            <span>{fmtUSD(data.manoObraUSD)}</span>
          </div>
        )}
        {liveServiciosUSD > 0 && (
          <div className="flex justify-between text-[#734A2D]">
            <span>Servicios (luz y gas)</span>
            <span>{fmtUSD(liveServiciosUSD)}</span>
          </div>
        )}
        <div className="flex justify-between pt-2 border-t border-[#EAD2B5] text-sm font-bold text-[#41230F]">
          <span>Costo total operativo</span>
          <span>
            {fmtUSD(liveTotalOpUSD)} · {fmtBs(liveTotalOpBs)}
          </span>
        </div>
      </div>

      {/* Margin & Rate Segmented Selectors */}
      {liveOpcionesMargen.length > 0 && activeOpt && (
        <div className="space-y-2.5 pt-1">
          <div className="text-xs text-[#734A2D]">Precio sugerido según margen</div>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#EAD2B5]/60">
            {liveOpcionesMargen.map((opt) => (
              <button
                key={opt.pct}
                type="button"
                onClick={() => setSelectedMargin(opt.pct)}
                className={`min-h-[44px] rounded-lg text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                  selectedMargin === opt.pct
                    ? 'bg-[#F8801D] text-[#41230F] shadow-xs'
                    : 'text-[#5E3A20] hover:bg-[#FFFBF7]/70'
                }`}
              >
                {opt.pct}%
              </button>
            ))}
          </div>

          {/* 3-button rate selector: BCV / Euro / Promedio */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#734A2D]">Tasa de referencia</span>
              <button
                type="button"
                onClick={() => {
                  setEurInput(hasEurRate ? String(effectiveEurRate) : '');
                  setEurSaveError('');
                  setEditingEur((v) => !v);
                }}
                className="text-[11px] font-semibold text-[#B84D04] hover:text-[#41230F] flex items-center gap-1 cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                <span>{hasEurRate ? 'Editar tasa Euro' : 'Configurar tasa Euro'}</span>
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#EAD2B5]/60" role="group" aria-label="Selector de tasa">
              {([
                { id: 'bcv', label: 'BCV', sub: `${fmtRate(tasa)}` },
                { id: 'euro', label: 'Euro', sub: hasEurRate ? `${fmtRate(effectiveEurRate)}` : 'Sin tasa' },
                { id: 'promedio', label: 'Promedio', sub: hasEurRate ? `${fmtRate(promRate)}` : 'Sin tasa' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectRateMode(opt.id)}
                  className={`min-h-[44px] px-1.5 py-1 rounded-lg transition-colors cursor-pointer tabular-nums flex flex-col items-center justify-center leading-tight ${
                    rateMode === opt.id
                      ? 'bg-[#F8801D] text-[#41230F] shadow-xs'
                      : 'text-[#5E3A20] hover:bg-[#FFFBF7]/70'
                  }`}
                >
                  <span className="text-xs font-bold">{opt.label}</span>
                  <span className={`text-[10px] ${rateMode === opt.id ? 'text-[#41230F]/85' : 'text-[#734A2D]'}`}>
                    {opt.sub}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Inline editable fallback for Euro rate */}
          {editingEur && (
            <div className="rounded-xl border border-[#F0CFA0] bg-[#FFF4E5] p-2.5 space-y-2">
              <div className="text-[11px] font-medium text-[#5E3A20]">
                Tasa Euro (Bs/€) · Se guarda en la configuración de tasas
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={eurInput}
                  onChange={(e) => setEurInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveEur();
                    } else if (e.key === 'Escape') {
                      setEditingEur(false);
                    }
                  }}
                  placeholder={`Ej: ${fmtRate(tasa * 1.07)}`}
                  className="flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg border border-[#D5BFA5] bg-[#FFFFFF] text-xs text-[#41230F] placeholder-[#734A2D]/70 tabular-nums focus:outline-hidden focus:border-[#B84D04]"
                />
                <button
                  type="button"
                  disabled={savingEur}
                  onClick={handleSaveEur}
                  className="min-h-[38px] px-3 rounded-lg bg-[#F8801D] hover:bg-[#E87114] disabled:opacity-60 text-[#41230F] text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  {savingEur ? 'Guardando...' : 'Guardar'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingEur(false)}
                  className="min-h-[38px] px-2.5 rounded-lg bg-[#EAD2B5]/70 text-[#41230F] text-xs font-medium cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
              {eurSaveError && <div className="text-[11px] text-[#B42318]">{eurSaveError}</div>}
            </div>
          )}

          <div className="rounded-xl bg-[#FBF1EB] border border-[#EAD2B5] p-3 space-y-1.5 tabular-nums">
            {needsEurRate ? (
              <div className="text-xs text-[#9A5200] font-medium py-1">
                Ingresa la tasa Euro arriba para calcular el monto en USD y Bs con{' '}
                {rateMode === 'euro' ? 'tasa Euro' : 'tasa Promedio'}.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-[#734A2D]">
                      {activeOpt.etiqueta} ·{' '}
                      <span className="font-semibold text-[#5E3A20]">
                        {rateMode === 'bcv' ? 'BCV' : rateMode === 'euro' ? 'Euro' : 'Promedio'}
                      </span>
                    </div>
                    <div className="text-xl font-bold text-[#41230F]">{fmtUSD(displayPrecioUSD)}</div>
                    <div className="text-xs text-[#734A2D]">{fmtBs(displayPrecioBs)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-[#734A2D]">Ganancia</div>
                    <div className={`text-sm font-bold ${displayGananciaUSD >= 0 ? 'text-[#178A3E]' : 'text-[#B42318]'}`}>
                      {fmtUSD(displayGananciaUSD)}
                    </div>
                    <div className="text-[11px] text-[#734A2D]">{fmtBs(displayGananciaBs)}</div>
                    {displayPorPorcionUSD !== undefined && (
                      <div className="text-[11px] text-[#734A2D]">
                        {fmtUSD(displayPorPorcionUSD)} / porción
                        {displayPorPorcionBs !== undefined ? ` · ${fmtBs(displayPorPorcionBs)}` : ''}
                      </div>
                    )}
                  </div>
                </div>
                {rateMode !== 'bcv' && (
                  <div className="pt-1.5 border-t border-[#EAD2B5]/80 text-[11px] text-[#734A2D] leading-snug">
                    Base {fmtUSD(activeBasePriceUSD)} × tasa{' '}
                    {rateMode === 'euro' ? `Euro (${fmtRate(effectiveEurRate)} Bs/€)` : `promedio (${fmtRate(promRate)} Bs)`}
                    {' '}→ equiv. a {fmtUSD(displayPrecioUSD)} a tasa BCV ({fmtRate(tasa)})
                    {effectiveEurSource ? ` · ${effectiveEurSource}` : ''}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Warnings / Missing */}
      {(remainingFaltantes.length > 0 || data.advertencias.length > 0) && (
        <div className="rounded-xl border border-[#F0CFA0] bg-[#FFF4E5] p-3 space-y-1.5 text-xs text-[#734A2D]">
          <div className="flex items-center gap-1.5 font-semibold text-[#9A5200]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Detalles a revisar antes de cotizar</span>
          </div>
          {remainingFaltantes.map((f, i) => (
            <div key={`f-${i}`} className="text-[11px] leading-relaxed text-[#5E3A20]">• {f}</div>
          ))}
          {data.advertencias.map((w, i) => (
            <div key={`w-${i}`} className="text-[11px] leading-relaxed text-[#5E3A20]">• {w}</div>
          ))}
        </div>
      )}

      {/* Actions */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={needsEurRate}
          onClick={handleCopyQuote}
          className="min-h-[44px] px-3 rounded-xl border border-[#D5BFA5] bg-[#FFFBF7] hover:bg-[#F3E9DD] disabled:opacity-45 disabled:cursor-not-allowed text-[#41230F] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
        >
          {copied ? <Check className="w-4 h-4 text-[#178A3E]" /> : <Copy className="w-4 h-4" />}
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
                `Guarda "${data.whatsappQuoteBase.producto}" como receta nueva en el Recetario con precio sugerido ${activeOpt ? fmtUSD(needsEurRate ? activeBasePriceUSD : displayPrecioUSD) : ''}${manualNote}`
              );
            }}
            className="min-h-[44px] px-3 rounded-xl bg-[#F8801D] hover:bg-[#E87114] text-[#41230F] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <BookmarkPlus className="w-4 h-4" />
            <span>Guardar receta</span>
          </button>
        )}
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// 2. Price History Card (normalized Top 3 + separate unsized + chronological)
// ---------------------------------------------------------------------------
const SIZE_MENTION_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:ml|cc|l|lt|lts|litro|litros|g|gr|grs|gramo|gramos|kg|kilo|kilos|cart[oó]n|docena|media\s+docena|unid(?:ad|ades)?)\b/i;

function isLegacyUnsizedEntry(entry: {
  sinTamano?: boolean;
  unitTag?: string;
  presentacionLabel?: string;
  presentacion?: string;
  nombre?: string;
}): boolean {
  if (entry.sinTamano === true) return true;
  if (entry.sinTamano === false) return false;
  if (entry.unitTag !== 'c/u') return false;
  const text = `${entry.presentacionLabel || ''} ${entry.presentacion || ''} ${entry.nombre || ''}`;
  return !SIZE_MENTION_RE.test(text);
}

export const PriceHistoryCardView = React.memo(function PriceHistoryCardView({ data, onQuickPrompt, disabled }: {
  data: AssistantPriceHistoryCardData;
  onQuickPrompt?: (text: string) => void;
  disabled?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);

  const hasSizedProvider = data.proveedores.some((p) => !isLegacyUnsizedEntry({
    unitTag: p.unitTag,
    presentacionLabel: p.presentacionLabel,
    nombre: p.productoNombre || p.proveedor,
  }));

  const comparableProviders = hasSizedProvider
    ? data.proveedores.filter(
        (p) =>
          !isLegacyUnsizedEntry({
            unitTag: p.unitTag,
            presentacionLabel: p.presentacionLabel,
            nombre: p.productoNombre || p.proveedor,
          })
      )
    : data.proveedores;

  const sinTamanoRows = (() => {
    const out: Array<{
      key: string;
      nombre: string;
      proveedor: string;
      fechaDDMMYYYY: string;
      precioTotalUSD: number;
      fuenteTipo: 'compra_real' | 'observado';
    }> = [];
    const seen = new Set<string>();
    const pushItem = (item: {
      nombre: string;
      proveedor: string;
      fechaDDMMYYYY: string;
      precioTotalUSD: number;
      fuenteTipo: 'compra_real' | 'observado';
    }) => {
      const k = `${item.nombre.toLowerCase().trim()}|${item.proveedor.toLowerCase().trim()}|${item.fechaDDMMYYYY}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ key: k, ...item });
    };
    if (Array.isArray(data.sinTamano)) {
      data.sinTamano.forEach((r) =>
        pushItem({
          nombre: r.nombre,
          proveedor: r.proveedor,
          fechaDDMMYYYY: r.fechaDDMMYYYY,
          precioTotalUSD: r.precioEnvaseUSD ?? r.precioTotalUSD,
          fuenteTipo: r.fuenteTipo,
        })
      );
    }
    if (hasSizedProvider) {
      data.historialCompleto.forEach((r) => {
        if (isLegacyUnsizedEntry(r)) {
          pushItem({
            nombre: r.nombre,
            proveedor: r.proveedor,
            fechaDDMMYYYY: r.fechaDDMMYYYY,
            precioTotalUSD: r.precioEnvaseUSD ?? r.precioTotalUSD,
            fuenteTipo: r.fuenteTipo,
          });
        }
      });
    }
    return out;
  })();

  const rows = showAll ? data.historialCompleto : data.historialCompleto.slice(0, 6);

  return (
    <div className="rounded-2xl border border-[#E2C7A6] bg-[#FFFBF7] p-4 space-y-3 shadow-[0_2px_12px_rgba(65,35,15,0.05)]">
      <div className="space-y-1">
        <div className="text-xs text-[#734A2D]">
          Historial completo · {data.historialCompleto.length} registros
        </div>
        <h3 className="text-base font-semibold text-[#41230F]">{data.productoConsultado}</h3>
      </div>

      {comparableProviders.length > 0 && (
        <div className="rounded-xl border border-[#B8DFC5] bg-[#EAF6EE] p-3 space-y-2.5">
          <div className="text-xs font-bold text-[#178A3E]">
            Top {Math.min(3, comparableProviders.length)} mejores precios
            {data.unidad && data.unidad !== 'c/u' ? ` (normalizado por ${data.unidad})` : ''}
          </div>
          <div className="divide-y divide-[#B8DFC5]/70">
            {comparableProviders.slice(0, 3).map((p, idx) => {
              const splitFallback = p.proveedor.split(' · ');
              const prodLine = p.productoNombre || splitFallback[0] || p.proveedor;
              const storeLine =
                p.proveedorNombre || (splitFallback.length > 1 ? splitFallback.slice(1).join(' · ') : '');
              const rowUnit = p.unitTag || data.unidad || 'kg';
              const priceSuffix = rowUnit === 'c/u' ? ' c/u' : ` / ${rowUnit}`;
              const secondaryText =
                p.precioSecundarioLabel ||
                (p.precioEnvaseUSD && p.presentacionLabel
                  ? `${fmtUSD(p.precioEnvaseUSD)} · ${p.presentacionLabel}${p.esEquivalencia1a1 ? ' (equiv. 1:1)' : ''}`
                  : p.presentacionLabel || '');
              const showTotalCompra =
                Boolean(p.cantidadEnvases && p.cantidadEnvases > 1 && p.totalCompraLabel) &&
                p.totalCompraLabel !== p.presentacionLabel;

              return (
                <div
                  key={`${p.proveedor}-${idx}`}
                  className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3 text-xs tabular-nums"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-0.5 w-6 h-6 rounded-md flex items-center justify-center text-xs font-bold shrink-0 ${
                        idx === 0
                          ? 'bg-[#178A3E] text-white'
                          : 'bg-[#FFFBF7] border border-[#B8DFC5] text-[#41230F]'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[#41230F] font-semibold leading-snug break-words">
                        {prodLine}
                      </div>
                      {storeLine && (
                        <div className="text-[11px] font-semibold text-[#B84D04] leading-snug break-words">
                          {storeLine}
                        </div>
                      )}
                      <div className="text-[11px] text-[#5E3A20] leading-snug">
                        {p.ultimaFecha} · {p.fuenteTipo === 'compra_real' ? 'Compra' : 'Anotado'}
                        {showTotalCompra ? ` · ${p.totalCompraLabel}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <div
                      className={
                        idx === 0
                          ? 'text-[#178A3E] font-bold text-[15px] leading-tight'
                          : 'text-[#41230F] font-bold text-[14px] leading-tight'
                      }
                    >
                      {fmtUSD(p.precioUnitUSD)}
                      <span className="text-[11px] font-semibold">{priceSuffix}</span>
                    </div>
                    {secondaryText && (
                      <div className="text-[11px] text-[#5E3A20] leading-tight">{secondaryText}</div>
                    )}
                    {idx > 0 && p.diferenciaPct > 0 ? (
                      <div className="text-[10px] font-medium text-[#5E3A20]">
                        +{Math.round(p.diferenciaPct)}% vs mejor
                      </div>
                    ) : idx === 0 ? (
                      <div className="text-[10px] font-semibold text-[#178A3E]">Mejor opción</div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {sinTamanoRows.length > 0 && (
        <div className="rounded-xl border border-[#E2C7A6] bg-[#FBF1EB] p-3 space-y-2">
          <div className="text-[11px] font-bold text-[#9A5200]">
            Sin tamaño registrado — no comparable
          </div>
          <div className="divide-y divide-[#EAD2B5]">
            {sinTamanoRows.slice(0, 5).map((r) => (
              <div
                key={r.key}
                className="py-1.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3 text-xs tabular-nums"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[#41230F] font-medium leading-snug break-words">{r.nombre}</div>
                  <div className="text-[11px] text-[#734A2D] leading-snug">
                    {r.fechaDDMMYYYY} · <span className="text-[#5E3A20] font-medium">{r.proveedor}</span> ·{' '}
                    {r.fuenteTipo === 'compra_real' ? 'Compra' : 'Anotado'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[#41230F] font-semibold">{fmtUSD(r.precioTotalUSD)} c/u</div>
                  <div className="text-[10px] text-[#9A5200]">Sin peso/vol.</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1">
        <div className="text-[11px] text-[#734A2D] font-semibold">
          Historial por fecha (más reciente primero)
        </div>
        <div className="divide-y divide-[#EAD2B5]">
          {rows.map((r, i) => {
            const unsized = isLegacyUnsizedEntry(r);
            const rowUnit = r.unitTag || 'u';
            const rowUnitSuffix = rowUnit === 'c/u' ? ' c/u' : ` / ${rowUnit}`;
            return (
              <div key={`${r.fecha}-${r.nombre}-${i}`} className="py-2 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[#41230F] font-medium leading-snug break-words">{r.nombre}</div>
                  <div className="text-[11px] text-[#734A2D] leading-snug break-words">
                    {r.fechaDDMMYYYY} · <span className="text-[#5E3A20] font-medium">{r.proveedor}</span> ·{' '}
                    {r.fuenteTipo === 'compra_real' ? 'Compra' : 'Anotado'}
                    {r.presentacionLabel && !r.nombre.toLowerCase().includes(r.presentacionLabel.toLowerCase())
                      ? ` · ${r.presentacionLabel}`
                      : ''}
                    {r.esEquivalencia1a1 ? ' (equiv. 1:1)' : ''}
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-[#41230F] font-bold">{fmtUSD(r.precioTotalUSD)}</div>
                  {unsized ? (
                    <div className="text-[10px] text-[#9A5200]">Sin tamaño</div>
                  ) : r.precioUnitUSD ? (
                    <div className="text-[11px] text-[#734A2D]">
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
          className="w-full min-h-[44px] rounded-xl border border-[#D5BFA5] bg-[#FBF1EB] text-xs font-semibold text-[#41230F] hover:bg-[#F3E9DD] transition-colors cursor-pointer"
        >
          {showAll ? 'Mostrar menos' : `Ver los ${data.historialCompleto.length} registros`}
        </button>
      )}

      {onQuickPrompt && data.sugerencias && data.sugerencias.length > 0 && (
        <div className="pt-2 border-t border-[#EAD2B5] space-y-2">
          <div className="text-xs text-[#734A2D]">
            ¿Quieres comparar otro insumo?
          </div>
          <div className="flex flex-wrap gap-2">
            {data.sugerencias.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={disabled}
                onClick={() => onQuickPrompt(s.prompt)}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#FFEAD5] hover:bg-[#FFE0C1] disabled:opacity-45 text-xs font-semibold text-[#7C3300] transition-colors cursor-pointer whitespace-nowrap"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

// ---------------------------------------------------------------------------
// 2b. Disambiguation Card
// ---------------------------------------------------------------------------
export const DisambiguationCardView = React.memo(function DisambiguationCardView({ data, onQuickPrompt, disabled }: {
  data: AssistantDisambiguationCardData;
  onQuickPrompt?: (text: string) => void;
  disabled?: boolean;
}) {
  const questionMatches = (data.pregunta || '').match(/¿[^?]+\?/g);
  const cleanQuestion =
    questionMatches && questionMatches.length > 0
      ? questionMatches[questionMatches.length - 1]
      : data.pregunta || '¿Cuál quieres revisar?';

  return (
    <div className="rounded-2xl border border-[#E2C7A6] bg-[#FFFBF7] p-4 space-y-3 shadow-[0_2px_12px_rgba(65,35,15,0.05)]">
      <h3 className="text-sm font-semibold text-[#41230F] leading-snug">
        {cleanQuestion}
      </h3>

      <div className="space-y-2">
        {data.opciones.map((opt) => (
          <button
            key={opt.label}
            type="button"
            disabled={disabled}
            onClick={() => onQuickPrompt?.(opt.prompt)}
            className="w-full min-h-[56px] px-3.5 py-2.5 rounded-xl bg-[#FBF1EB] hover:bg-[#FFEAD5] disabled:opacity-45 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#41230F] truncate">{opt.label}</div>
              <div className="text-xs text-[#734A2D] tabular-nums mt-0.5">
                {opt.count} {opt.count === 1 ? 'registro' : 'registros'}
                {opt.bestPriceLabel ? ` · ${opt.bestPriceLabel}` : ''}
              </div>
            </div>
            <span className="w-8 h-8 rounded-lg bg-[#EAD2B5]/70 text-[#41230F] flex items-center justify-center shrink-0">
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------
// 3. Offer Verdict Card
// ---------------------------------------------------------------------------
export const OfferVerdictCardView = React.memo(function OfferVerdictCardView({ data }: { data: AssistantOfferVerdictCardData }) {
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
      ? 'text-[#178A3E]'
      : data.veredicto === 'NO_CONVIENE'
      ? 'text-[#B42318]'
      : 'text-[#9A5200]';

  return (
    <div className="rounded-2xl border border-[#E2C7A6] bg-[#FFFBF7] p-4 space-y-2.5 text-xs shadow-[0_2px_12px_rgba(65,35,15,0.05)]">
      <div className={`text-sm font-bold ${verdictColor}`}>{verdictText}</div>
      <div className="text-[#41230F] font-semibold">{data.producto} ({data.presentacionLabel})</div>
      <div className="flex justify-between py-2 border-y border-[#EAD2B5] tabular-nums">
        <span className="text-[#734A2D]">Oferta evaluada</span>
        <span className="text-[#41230F] font-bold">
          {fmtUSD(data.ofertaTotalUSD)} · {fmtUSD(data.ofertaUnitUSD)}/{data.unidad}
        </span>
      </div>
      {data.mejorHistorico && (
        <div className="text-[#5E3A20] tabular-nums">
          Mejor referencia: {data.mejorHistorico.proveedor} ({data.mejorHistorico.fecha}) a{' '}
          <span className="text-[#41230F] font-bold">{fmtUSD(data.mejorHistorico.precioUnitUSD)}/{data.unidad}</span>
        </div>
      )}
    </div>
  );
});

// ---------------------------------------------------------------------------
// 4. Finance Summary Card (Admin Only)
// ---------------------------------------------------------------------------
export const FinanceSummaryCardView = React.memo(function FinanceSummaryCardView({ data }: { data: AssistantFinanceCardData }) {
  return (
  <div className="rounded-2xl border border-[#E2C7A6] bg-[#FFFBF7] p-4 space-y-3 text-xs tabular-nums shadow-[0_2px_12px_rgba(65,35,15,0.05)]">
    <div>
      <div className="text-xs text-[#734A2D]">Resumen exclusivo Admin · {data.periodo}</div>
      <div className="grid grid-cols-2 gap-3 mt-2 pt-2 border-t border-[#EAD2B5]">
        <div>
          <div className="text-[#734A2D]">Ventas ({data.ventasCount})</div>
          <div className="text-lg font-bold text-[#41230F]">{fmtUSD(data.totalVentasUSD)}</div>
          <div className="text-[11px] text-[#734A2D]">{fmtBs(data.totalVentasBs)}</div>
        </div>
        <div>
          <div className="text-[#734A2D]">Gastos ({data.gastosCount})</div>
          <div className="text-lg font-bold text-[#B84D04]">{fmtUSD(data.totalGastosUSD)}</div>
          <div className="text-[11px] text-[#734A2D]">{fmtBs(data.totalGastosBs)}</div>
        </div>
      </div>
    </div>

    <div className="divide-y divide-[#EAD2B5] border-y border-[#EAD2B5]">
      {data.pilares.map((p) => (
        <div key={p.nombre} className="py-1.5 flex justify-between">
          <span className="text-[#5E3A20]">{p.nombre} ({p.porcentaje}%)</span>
          <span className="text-[#41230F] font-semibold">{fmtUSD(p.montoUSD)}</span>
        </div>
      ))}
    </div>

    {data.deudasPendientesCount > 0 && (
      <div className="flex justify-between text-[#B42318] font-semibold">
        <span>Deudas pendientes ({data.deudasPendientesCount})</span>
        <span>{fmtUSD(data.deudasPendientesUSD)} · {fmtBs(data.deudasPendientesBs)}</span>
      </div>
    )}
  </div>
  );
});

// ---------------------------------------------------------------------------
// 5. Editable Draft Card (ALWAYS confirm before writing to Firebase!)
// ---------------------------------------------------------------------------
export const EditableDraftCardView = React.memo(function EditableDraftCardView({ draft, onConfirm, onCancel }: {
  draft: EditableDraftCard;
  onConfirm: (draftId: string, edited: Partial<EditableDraftCard>) => Promise<void>;
  onCancel: (draftId: string) => Promise<void>;
}) {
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
    <div className="rounded-2xl border border-[#E2C7A6] bg-[#FFF8F1] p-4 space-y-3 shadow-[0_2px_12px_rgba(65,35,15,0.06)]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[#B84D04]">
            {draft.tipo === 'expense'
              ? 'Borrador de compra'
              : draft.tipo === 'observed_price'
              ? 'Precio anotado (sin compra)'
              : 'Receta nueva por guardar'}
            {draft.source === 'telegram' ? ' · Desde Telegram' : ''}
          </div>
          <h4 className="text-sm font-semibold text-[#41230F]">{draft.title}</h4>
        </div>
        {isDone && (
          <span className="text-xs font-bold text-[#178A3E]">
            {draft.status === 'confirmed' ? 'Confirmado' : 'Cancelado'}
          </span>
        )}
      </div>

      {isDone && draft.confirmedSummary ? (
        <p className="text-xs text-[#5E3A20]">{draft.confirmedSummary}</p>
      ) : (
        <>
          {(draft.tipo === 'expense' || draft.tipo === 'observed_price') && (
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] font-medium text-[#5E3A20]">
                <span>Proveedor</span>
                <input
                  value={proveedor}
                  onChange={(e) => setProveedor(e.target.value)}
                  disabled={isDone}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F]"
                  placeholder="Ej. SATURNO"
                />
              </label>
              <label className="space-y-1 text-[11px] font-medium text-[#5E3A20]">
                <span>Fecha</span>
                <input
                  type="date"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                  disabled={isDone}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F]"
                />
              </label>
            </div>
          )}

          {draft.tipo === 'expense' && (
            <div className="space-y-2">
              {expenseItems.map((it, idx) => (
                <div
                  key={it.id}
                  className="flex items-center gap-2 p-2 rounded-lg bg-[#FFFBF7] border border-[#EAD2B5]"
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
                      className="px-2 py-1 rounded bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F]"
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
                      className="px-2 py-1 rounded bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F] text-right tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    aria-label="Quitar ítem"
                    onClick={() => setExpenseItems((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                    className="p-2 text-[#734A2D] hover:text-[#B42318] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="flex justify-between text-xs font-bold text-[#41230F] pt-1 tabular-nums">
                <span>Total seleccionado</span>
                <span>{fmtUSD(selectedTotal)} · {fmtBs(selectedTotal * (draft.tasaDolar || 949.22))}</span>
              </div>
            </div>
          )}

          {draft.tipo === 'observed_price' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="space-y-1 text-[11px] font-medium text-[#5E3A20] sm:col-span-2">
                <span>Producto</span>
                <input
                  value={obsNombre}
                  onChange={(e) => setObsNombre(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F]"
                />
              </label>
              <label className="space-y-1 text-[11px] font-medium text-[#5E3A20]">
                <span>Precio USD</span>
                <input
                  type="number"
                  step="0.01"
                  value={obsUSD}
                  onChange={(e) => setObsUSD(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F] tabular-nums"
                />
              </label>
              <label className="space-y-1 text-[11px] font-medium text-[#5E3A20] sm:col-span-3">
                <span>Presentación (ej. 395 g, 500 ml)</span>
                <input
                  value={obsPeso}
                  onChange={(e) => setObsPeso(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F]"
                />
              </label>
            </div>
          )}

          {draft.tipo === 'recipe' && draft.recipe && (
            <div className="space-y-2">
              <label className="block space-y-1 text-[11px] font-medium text-[#5E3A20]">
                <span>Nombre de receta</span>
                <input
                  value={recNombre}
                  onChange={(e) => setRecNombre(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F]"
                />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1 text-[11px] font-medium text-[#5E3A20]">
                  <span>Porciones</span>
                  <input
                    type="number"
                    value={recPorciones}
                    onChange={(e) => setRecPorciones(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F] tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-[11px] font-medium text-[#5E3A20]">
                  <span>Mano obra $</span>
                  <input
                    type="number"
                    step="0.01"
                    value={recManoObra}
                    onChange={(e) => setRecManoObra(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F] tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-[11px] font-medium text-[#5E3A20]">
                  <span>Venta $</span>
                  <input
                    type="number"
                    step="0.01"
                    value={recVentaUSD}
                    onChange={(e) => setRecVentaUSD(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-lg bg-[#FFFFFF] border border-[#D5BFA5] text-xs text-[#41230F] tabular-nums"
                  />
                </label>
              </div>
              <div className="text-[11px] text-[#734A2D]">
                {draft.recipe.ingredientes.length} ingredientes vinculados listos para guardar.
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleCancelClick}
              className="min-h-[44px] rounded-xl border border-[#D5BFA5] bg-[#FFFBF7] text-[#5E3A20] hover:bg-[#F3E9DD] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span>Cancelar</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmClick}
              className="min-h-[44px] rounded-xl bg-[#F8801D] hover:bg-[#E87114] text-[#41230F] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{busy ? 'Guardando...' : 'Confirmar y guardar'}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
});
