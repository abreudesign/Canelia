import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { BookmarkPlus, Building2, CheckCircle2, Info, X } from 'lucide-react';
import { ExpenseItem, Supplier, SupplierObservedPrice } from '../types';
import { formatBs, formatUSD, getCaracasTodayDate } from '../utils/calculations';
import { calcularPrecioUnitarioObservado, normalizarProducto } from '../utils/purchaseAnalytics';
import { POPULAR_BAKERY_INGREDIENTS } from '../utils/recipeCostEngine';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface ObservedPriceModalProps {
  isOpen: boolean;
  defaultTasaDolar: number;
  suppliers: Supplier[];
  expenses: ExpenseItem[];
  observedPrices: SupplierObservedPrice[];
  initialSupplier?: string;
  initialObservedPrice?: SupplierObservedPrice | null;
  onClose: () => void;
  onSave: (item: SupplierObservedPrice) => void;
}

const UNIT_OPTIONS = [
  { value: 'unidad', label: 'Unidad' },
  { value: 'lata', label: 'Lata' },
  { value: 'kg', label: 'Kilogramos (kg)' },
  { value: 'g', label: 'Gramos (g)' },
  { value: 'l', label: 'Litros (L)' },
  { value: 'ml', label: 'Mililitros (ml)' },
  { value: 'paquete', label: 'Paquete' },
  { value: 'bolsa', label: 'Bolsa' },
  { value: 'frasco', label: 'Frasco' },
  { value: 'botella', label: 'Botella' },
  { value: 'carton30', label: 'Cartón (30 huevos)' },
  { value: 'caja', label: 'Caja' },
];

function normalizeModalUnit(rawUnit?: string): string {
  const u = (rawUnit || '').trim().toLowerCase();
  if (!u) return 'unidad';
  if (u === 'unidades' || u === 'u' || u === 'ud' || u === 'uds' || u === 'pieza' || u === 'piezas') return 'unidad';
  if (u === 'latas') return 'lata';
  if (u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos') return 'kg';
  if (u === 'gr' || u === 'gramo' || u === 'gramos') return 'g';
  if (u === 'lt' || u === 'lts' || u === 'litro' || u === 'litros') return 'l';
  if (u === 'cc' || u === 'mililitro' || u === 'mililitros') return 'ml';
  if (u === 'paquetes') return 'paquete';
  if (u === 'bolsas') return 'bolsa';
  if (u === 'frascos') return 'frasco';
  if (u === 'botellas') return 'botella';
  if (u === 'cajas') return 'caja';
  return u;
}

export const ObservedPriceModal: React.FC<ObservedPriceModalProps> = ({
  isOpen,
  defaultTasaDolar,
  suppliers,
  expenses,
  observedPrices,
  initialSupplier = '',
  initialObservedPrice = null,
  onClose,
  onSave,
}) => {
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });
  const isEditing = Boolean(initialObservedPrice);

  const [nombre, setNombre] = useState(initialObservedPrice?.nombre || '');
  const [proveedor, setProveedor] = useState(initialObservedPrice?.proveedor || initialSupplier);
  const [cantidad, setCantidad] = useState(
    initialObservedPrice ? String(initialObservedPrice.cantidad || 1) : '1'
  );
  const [unidad, setUnidad] = useState(
    initialObservedPrice ? normalizeModalUnit(initialObservedPrice.unidad) : 'unidad'
  );
  const [pesoOContenido, setPesoOContenido] = useState(initialObservedPrice?.pesoOContenido || '');
  const [currencyInput, setCurrencyInput] = useState<'Bs' | 'USD'>('Bs');
  const [montoBs, setMontoBs] = useState(
    initialObservedPrice && initialObservedPrice.precioBs > 0 ? String(initialObservedPrice.precioBs) : ''
  );
  const [montoUSD, setMontoUSD] = useState(
    initialObservedPrice && initialObservedPrice.precioUSD > 0 ? String(initialObservedPrice.precioUSD) : ''
  );
  const [fecha, setFecha] = useState(initialObservedPrice?.fecha || getCaracasTodayDate);
  const [notas, setNotas] = useState(initialObservedPrice?.notas || '');
  const [errorMsg, setErrorMsg] = useState('');

  React.useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    if (initialObservedPrice) {
      setNombre(initialObservedPrice.nombre || '');
      setProveedor(initialObservedPrice.proveedor || initialSupplier || '');
      setCantidad(String(initialObservedPrice.cantidad || 1));
      setUnidad(normalizeModalUnit(initialObservedPrice.unidad));
      setPesoOContenido(initialObservedPrice.pesoOContenido || '');
      setMontoBs(initialObservedPrice.precioBs > 0 ? String(initialObservedPrice.precioBs) : '');
      setMontoUSD(initialObservedPrice.precioUSD > 0 ? String(initialObservedPrice.precioUSD) : '');
      setCurrencyInput(
        initialObservedPrice.precioBs <= 0 && initialObservedPrice.precioUSD > 0 ? 'USD' : 'Bs'
      );
      setFecha(initialObservedPrice.fecha || getCaracasTodayDate());
      setNotas(initialObservedPrice.notas || '');
    } else {
      setNombre('');
      setProveedor(initialSupplier || '');
      setCantidad('1');
      setUnidad('unidad');
      setPesoOContenido('');
      setMontoBs('');
      setMontoUSD('');
      setCurrencyInput('Bs');
      setFecha(getCaracasTodayDate());
      setNotas('');
    }
  }, [isOpen, initialObservedPrice, initialSupplier]);

  const safeTasa =
    initialObservedPrice?.tasaDolar && initialObservedPrice.tasaDolar > 0
      ? initialObservedPrice.tasaDolar
      : defaultTasaDolar > 0
      ? defaultTasaDolar
      : 928.55;

  const supplierSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const s of suppliers) if (s.nombre?.trim()) names.add(s.nombre.trim());
    for (const e of expenses) if (e.proveedor?.trim()) names.add(e.proveedor.trim());
    for (const o of observedPrices) if (o.proveedor?.trim()) names.add(o.proveedor.trim());
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [suppliers, expenses, observedPrices]);

  const productSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const o of observedPrices) if (o.nombre?.trim()) names.add(o.nombre.trim());
    for (const e of expenses) {
      if (e.tipo === 'reabastecimiento' && e.nombre?.trim()) names.add(e.nombre.trim());
    }
    for (const p of POPULAR_BAKERY_INGREDIENTS) names.add(p.nombre);
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [observedPrices, expenses]);

  const parsedBs = parseFloat(montoBs) || 0;
  const parsedUSD = parseFloat(montoUSD) || 0;
  const parsedQty = Math.max(0.001, parseFloat(cantidad) || 1);

  const unitPreview = useMemo(() => {
    if (!nombre.trim() || (parsedBs <= 0 && parsedUSD <= 0)) return null;
    return calcularPrecioUnitarioObservado({
      nombre: nombre.trim(),
      cantidad: parsedQty,
      unidad,
      pesoOContenido: pesoOContenido.trim() || undefined,
      precioBs: parsedBs,
      precioUSD: parsedUSD,
      tasaDolar: safeTasa,
    });
  }, [nombre, parsedQty, unidad, pesoOContenido, parsedBs, parsedUSD, safeTasa]);

  if (!isOpen) return null;

  const handleBsChange = (val: string) => {
    setMontoBs(val);
    const num = parseFloat(val);
    if (!Number.isNaN(num) && num >= 0) {
      setMontoUSD((num / safeTasa).toFixed(2));
    } else {
      setMontoUSD('');
    }
  };

  const handleUsdChange = (val: string) => {
    setMontoUSD(val);
    const num = parseFloat(val);
    if (!Number.isNaN(num) && num >= 0) {
      setMontoBs((num * safeTasa).toFixed(2));
    } else {
      setMontoBs('');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanName = nombre.trim();
    const cleanSupplier = proveedor.trim();

    if (!cleanName) {
      setErrorMsg('Escribe el nombre del producto (ej. Lata de maíz).');
      return;
    }
    if (!cleanSupplier) {
      setErrorMsg('Indica el proveedor o comercio donde viste el precio.');
      return;
    }
    if (parsedBs <= 0 && parsedUSD <= 0) {
      setErrorMsg('Ingresa un precio mayor a 0.');
      return;
    }

    const finalBs = parsedBs > 0 ? Number(parsedBs.toFixed(2)) : Number((parsedUSD * safeTasa).toFixed(2));
    const finalUSD = parsedUSD > 0 ? Number(parsedUSD.toFixed(2)) : Number((finalBs / safeTasa).toFixed(2));

    const matchedSup = suppliers.find(
      (s) => s.nombre.trim().toLowerCase() === cleanSupplier.toLowerCase()
    );

    const record: SupplierObservedPrice = {
      id: initialObservedPrice?.id || `obs-web-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      nombre: cleanName,
      productoNormalizado: normalizarProducto(cleanName) || cleanName.toLowerCase(),
      proveedor: matchedSup?.nombre || cleanSupplier,
      proveedorId: matchedSup?.id,
      cantidad: parsedQty,
      unidad,
      pesoOContenido: pesoOContenido.trim() || undefined,
      precioBs: finalBs,
      precioUSD: finalUSD,
      tasaDolar: safeTasa,
      unitPriceBs: unitPreview ? Number(unitPreview.precioBs.toFixed(2)) : undefined,
      unitPriceUSD: unitPreview ? Number(unitPreview.precioUSD.toFixed(4)) : undefined,
      unitLabel: unitPreview?.unidad,
      fecha: fecha || getCaracasTodayDate(),
      notas: notas.trim() || undefined,
      fuente: initialObservedPrice?.fuente || 'web',
      esCompraReal: false,
      createdAt: initialObservedPrice?.createdAt || Date.now(),
    };

    onSave(record);
  };

  const unitShort =
    unitPreview?.unidad === 'litro' ? 'L' : unitPreview?.unidad === 'unidad' ? 'u' : 'kg';

  const hasSelectedUnitOption = UNIT_OPTIONS.some((opt) => opt.value === unidad);

  const modalContent = (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/65 backdrop-blur-xs">
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-[#292f42] overflow-hidden focus:outline-hidden"
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-slate-100 dark:border-[#292f42] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="p-2 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 border border-sky-200 dark:border-sky-800/50 shrink-0">
              <BookmarkPlus className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 id={titleId} className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                {isEditing ? 'Editar Precio Anotado' : 'Anotar Precio de Proveedor'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Solo referencia · sin comprar producto
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-[#252b3d] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Hard separation guarantee banner */}
          <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800/50 flex items-start gap-2.5 text-xs text-sky-900 dark:text-sky-200">
            <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">
              Este precio queda guardado <strong>únicamente para comparar proveedores</strong>. No se suma a tus gastos, flujo de caja, Google Sheets ni costos de recetas.
            </span>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 text-xs font-medium text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <form id="observed-price-form" onSubmit={handleSubmit} className="space-y-3.5">
            {/* Producto y Proveedor */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Producto / Insumo *
                </label>
                <input
                  type="text"
                  list="observed-product-suggestions"
                  placeholder="ej. Lata de maíz, Harina..."
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                  autoFocus
                />
                <datalist id="observed-product-suggestions">
                  {productSuggestions.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Proveedor / Comercio *
                </label>
                <div className="relative">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                  <input
                    type="text"
                    list="observed-supplier-suggestions"
                    placeholder="ej. Saturno, Familia, Maraplus"
                    value={proveedor}
                    onChange={(e) => setProveedor(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                  />
                </div>
                <datalist id="observed-supplier-suggestions">
                  {supplierSuggestions.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Cantidad, Unidad, Presentación */}
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Cantidad *
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  value={cantidad}
                  onChange={(e) => setCantidad(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs font-mono tabular-nums focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Unidad
                </label>
                <select
                  value={unidad}
                  onChange={(e) => setUnidad(e.target.value)}
                  className="w-full px-2.5 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                >
                  {!hasSelectedUnitOption && unidad && (
                    <option value={unidad}>{unidad}</option>
                  )}
                  {UNIT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Contenido (opc.)
                </label>
                <input
                  type="text"
                  placeholder="ej. 300 g, 1 kg"
                  value={pesoOContenido}
                  onChange={(e) => setPesoOContenido(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>
            </div>

            {/* Precio Bs / USD */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#292f42] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Precio visto ({currencyInput === 'Bs' ? 'Bolívares' : 'Dólares'}) *
                </span>
                <div className="inline-flex bg-white dark:bg-[#0f121a] p-0.5 rounded-lg border border-slate-200 dark:border-[#353d54] text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setCurrencyInput('Bs')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      currencyInput === 'Bs'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Bs
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrencyInput('USD')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      currencyInput === 'USD'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    USD ($)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Monto en Bs
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={montoBs}
                    onChange={(e) => handleBsChange(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl text-xs font-mono tabular-nums outline-none border ${
                      currencyInput === 'Bs'
                        ? 'bg-white dark:bg-[#0f121a] border-sky-500/70 text-slate-900 dark:text-white font-bold'
                        : 'bg-slate-100/70 dark:bg-[#141822] border-slate-200 dark:border-[#2d3448] text-slate-600 dark:text-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Equivalente USD (BCV {safeTasa.toFixed(2)})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={montoUSD}
                    onChange={(e) => handleUsdChange(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl text-xs font-mono tabular-nums outline-none border ${
                      currencyInput === 'USD'
                        ? 'bg-white dark:bg-[#0f121a] border-sky-500/70 text-slate-900 dark:text-white font-bold'
                        : 'bg-slate-100/70 dark:bg-[#141822] border-slate-200 dark:border-[#2d3448] text-slate-600 dark:text-slate-300'
                    }`}
                  />
                </div>
              </div>

              {unitPreview && (
                <div className="pt-2 border-t border-slate-200 dark:border-[#2d3448] flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Precio unitario comparable:
                  </span>
                  <span className="font-bold font-mono tabular-nums text-sky-700 dark:text-sky-300">
                    {formatUSD(unitPreview.precioUSD)}/{unitShort} · {formatBs(unitPreview.precioBs)}/{unitShort}
                  </span>
                </div>
              )}
            </div>

            {/* Fecha y Notas */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Fecha observado
                </label>
                <input
                  type="date"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Nota / Marca (opc.)
                </label>
                <input
                  type="text"
                  placeholder="ej. Marca Del Monte, en oferta"
                  value={notas}
                  onChange={(e) => setNotas(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3.5 bg-slate-50 dark:bg-[#151821] border-t border-slate-100 dark:border-[#292f42] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="observed-price-form"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white rounded-xl transition-colors cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {isEditing ? 'Guardar cambios' : 'Guardar precio observado'}
          </button>
        </div>
      </motion.div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
