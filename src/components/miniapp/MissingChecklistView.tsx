import React, { useMemo, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import type { MissingPriceChecklistItem } from '../../types/assistant';

const fmtUSD = (n: number) => `$${Number(n || 0).toFixed(2).replace('.', ',')}`;
const fmtBs = (n: number) => `${Math.round(Number(n || 0)).toLocaleString('es-VE')} Bs`;

export const MissingChecklistView: React.FC<{
  items: MissingPriceChecklistItem[];
  usdRate: number;
  loading: boolean;
  onAdd: (payload: { nombre: string; nota?: string }) => Promise<void>;
  onResolve: (payload: {
    id: string;
    nombre: string;
    precio: string;
    moneda: 'USD' | 'Bs';
    pesoOContenido?: string;
    proveedor?: string;
    recetas?: string[];
  }) => Promise<boolean>;
  onDelete: (id: string) => Promise<void>;
}> = ({ items, usdRate, loading, onAdd, onResolve, onDelete }) => {
  const [filter, setFilter] = useState<'pending' | 'resolved' | 'all'>('pending');
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [priceInput, setPriceInput] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'Bs'>('USD');
  const [sizeInput, setSizeInput] = useState('');
  const [supplierInput, setSupplierInput] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const pendingCount = items.filter((i) => i.status === 'pending').length;
  const resolvedCount = items.filter((i) => i.status === 'resolved').length;

  const visibleItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((i) => i.status === filter);
  }, [items, filter]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newName.trim();
    if (!cleaned || adding) return;
    setAdding(true);
    await onAdd({ nombre: cleaned });
    setNewName('');
    setAdding(false);
    setFilter('pending');
  };

  const handleStartResolve = (item: MissingPriceChecklistItem) => {
    setEditingId(item.id);
    setPriceInput('');
    setCurrency('USD');
    setSizeInput(item.resolvedSize || '');
    setSupplierInput(item.resolvedSupplier || '');
    setFeedback(null);
  };

  const handleSaveResolve = async (item: MissingPriceChecklistItem) => {
    if (!priceInput.trim()) return;
    setSavingId(item.id);
    const ok = await onResolve({
      id: item.id,
      nombre: item.nombre,
      precio: priceInput,
      moneda: currency,
      pesoOContenido: sizeInput.trim() || undefined,
      proveedor: supplierInput.trim() || undefined,
      recetas: item.recetas,
    });
    setSavingId(null);
    if (ok) {
      setEditingId(null);
      setPriceInput('');
      setSizeInput('');
      setSupplierInput('');
      setFeedback(`Precio de "${item.nombre}" guardado en tu historial.`);
      setTimeout(() => setFeedback(null), 3000);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold text-white">Checklist de faltantes</h2>
        <p className="text-xs text-slate-400 leading-relaxed">
          Insumos sin precio confirmado en tus recetas o agregados por ti. Cuando estés en el supermercado, anota su precio, tamaño y tienda para guardarlos en Firebase.
        </p>
      </div>

      {/* Quick add bar */}
      <form onSubmit={handleAdd} className="flex items-center gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Agregar insumo para buscar (ej. vainilla, canela...)"
          className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#0d1018] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-hidden focus:border-[#F8801D]"
        />
        <button
          type="submit"
          disabled={!newName.trim() || adding}
          className="min-h-[44px] px-4 rounded-xl bg-[#F8801D] hover:bg-[#ff943a] disabled:opacity-40 text-[#040508] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Agregar</span>
        </button>
      </form>

      {/* Segmented filter */}
      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/[0.04] tabular-nums">
        <button
          type="button"
          onClick={() => setFilter('pending')}
          className={`min-h-[40px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            filter === 'pending' ? 'bg-white/12 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Pendientes · {pendingCount}
        </button>
        <button
          type="button"
          onClick={() => setFilter('resolved')}
          className={`min-h-[40px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            filter === 'resolved' ? 'bg-white/12 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Listos · {resolvedCount}
        </button>
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`min-h-[40px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            filter === 'all' ? 'bg-white/12 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Todos · {items.length}
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] px-3.5 py-2.5 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0d1018] p-8 text-center text-xs text-slate-400">
          Revisando insumos sin precio confirmado...
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0d1018] p-8 text-center text-xs text-slate-400">
          {filter === 'pending'
            ? 'No tienes faltantes pendientes por anotar.'
            : 'No hay elementos en esta vista.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleItems.map((item) => {
            const isEditing = editingId === item.id;
            const isResolved = item.status === 'resolved';

            return (
              <div
                key={item.id}
                className={`rounded-2xl border p-3.5 space-y-3 transition-colors ${
                  isResolved
                    ? 'border-emerald-500/20 bg-emerald-500/[0.03]'
                    : isEditing
                    ? 'border-[#F8801D]/45 bg-[#111520]'
                    : 'border-white/[0.08] bg-[#0d1018]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      {isResolved && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                      <span
                        className={`text-sm font-medium leading-snug break-words ${
                          isResolved ? 'text-slate-300 line-through decoration-slate-500/60' : 'text-white'
                        }`}
                      >
                        {item.nombre}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 leading-snug">
                      {isResolved && item.resolvedPriceUSD
                        ? `${fmtUSD(item.resolvedPriceUSD)}${item.resolvedSize ? ` · ${item.resolvedSize}` : ''}${item.resolvedSupplier ? ` · ${item.resolvedSupplier}` : ''} (${fmtBs(item.resolvedPriceBs || item.resolvedPriceUSD * usdRate)})`
                        : item.nota || 'Por verificar precio en tienda'}
                    </div>
                    {item.recetas.length > 0 && (
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Usado en: {item.recetas.slice(0, 3).join(', ')}
                        {item.recetas.length > 3 ? ` (+${item.recetas.length - 3})` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => handleStartResolve(item)}
                        className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          isResolved
                            ? 'border border-white/12 text-slate-300 hover:bg-white/[0.05]'
                            : 'bg-[#F8801D]/15 border border-[#F8801D]/45 text-[#F8801D] hover:bg-[#F8801D]/25'
                        }`}
                      >
                        {isResolved ? 'Actualizar' : 'Anotar precio'}
                      </button>
                    )}
                    {item.origen === 'manual' && (
                      <button
                        type="button"
                        onClick={() => onDelete(item.id)}
                        aria-label="Eliminar faltante"
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-400 hover:bg-white/[0.04] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {isEditing && (
                  <div className="pt-2 border-t border-white/[0.07] space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2">
                        <label className="block text-[11px] text-slate-400 mb-1">Precio</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          autoFocus
                          value={priceInput}
                          onChange={(e) => setPriceInput(e.target.value)}
                          placeholder={currency === 'USD' ? 'Ej: 1.45' : 'Ej: 1380'}
                          className="w-full min-h-[44px] px-3 rounded-xl bg-[#090c12] border border-white/12 text-sm text-white placeholder-slate-500 tabular-nums focus:outline-hidden focus:border-[#F8801D]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Moneda</label>
                        <div className="grid grid-cols-2 p-0.5 rounded-xl bg-white/[0.05] h-[44px]">
                          {(['USD', 'Bs'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setCurrency(m)}
                              className={`rounded-lg text-xs font-semibold cursor-pointer ${
                                currency === m ? 'bg-[#F8801D] text-[#040508]' : 'text-slate-300'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Tamaño / peso</label>
                        <input
                          type="text"
                          value={sizeInput}
                          onChange={(e) => setSizeInput(e.target.value)}
                          placeholder="Ej: 395 g, 1 kg, 500 ml"
                          className="w-full min-h-[44px] px-3 rounded-xl bg-[#090c12] border border-white/12 text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-[#F8801D]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Tienda / proveedor</label>
                        <input
                          type="text"
                          value={supplierInput}
                          onChange={(e) => setSupplierInput(e.target.value)}
                          placeholder="Ej: SATURNO"
                          className="w-full min-h-[44px] px-3 rounded-xl bg-[#090c12] border border-white/12 text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-[#F8801D]"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={!priceInput.trim() || savingId === item.id}
                        onClick={() => handleSaveResolve(item)}
                        className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#F8801D] hover:bg-[#ff943a] disabled:opacity-40 text-[#040508] text-xs font-semibold cursor-pointer"
                      >
                        {savingId === item.id ? 'Guardando...' : 'Guardar precio en Firebase'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
