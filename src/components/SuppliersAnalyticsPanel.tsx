import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Building2,
  ChevronDown,
  ChevronUp,
  Edit3,
  Package,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { CurrencyMode, ExpenseItem, Supplier, SupplierObservedPrice } from '../types';
import { formatBs, formatUSD } from '../utils/calculations';
import {
  CheaperAlternative,
  CombinedSupplierPriceEntry,
  NormalizedUnit,
  SupplierSummary,
  agruparObservadosPorProveedor,
  combinarPreciosRealesYObservados,
  normalizarProducto,
  precioUnitario,
  resumenPorProveedor,
  tendenciaPrecioDetalle,
} from '../utils/purchaseAnalytics';

interface SuppliersAnalyticsPanelProps {
  suppliers: Supplier[];
  expenses: ExpenseItem[];
  periodExpenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  monthLabel: string;
  currencyMode: CurrencyMode;
  onEdit: (supplier: Supplier) => void;
  onRequestDelete: (supplier: Supplier) => void;
  onOpenManager: () => void;
  onAddNewSupplier: () => void;
  onNewExpenseForSupplier: (supplier: { id?: string; nombre: string }) => void;
  onNewExpense: () => void;
  onAddObservedPrice?: (prefillSupplier?: string) => void;
  onEditObservedPrice?: (item: SupplierObservedPrice) => void;
  onDeleteObservedPrice?: (id: string) => void;
}

type AnalyticsInnerTab = 'por_producto' | 'por_proveedor';

function normalizeSupplierKey(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function unitShortLabel(unidad: NormalizedUnit): string {
  if (unidad === 'litro') return 'L';
  if (unidad === 'unidad') return 'u';
  return 'kg';
}

function formatUnitValue(
  precioBs: number,
  precioUSD: number,
  unidad: NormalizedUnit,
  currencyMode: CurrencyMode
): { primary: string; secondary: string | null } {
  const unit = unitShortLabel(unidad);
  const usdStr =
    precioUSD > 0
      ? `$${precioUSD >= 1 ? precioUSD.toFixed(2) : precioUSD.toFixed(3)}/${unit}`
      : null;
  const bsStr = `${formatBs(precioBs)}/${unit}`;

  if (currencyMode === 'USD' && usdStr) {
    return { primary: usdStr, secondary: bsStr };
  }
  if (currencyMode === 'Bs' || !usdStr) {
    return { primary: bsStr, secondary: usdStr };
  }
  return { primary: usdStr, secondary: bsStr };
}

function formatCompactUnitChipPrice(
  precioBs: number,
  precioUSD: number,
  unidad: NormalizedUnit,
  currencyMode: CurrencyMode
): string {
  const unit = unitShortLabel(unidad);
  if (currencyMode === 'Bs' || precioUSD <= 0) {
    return `${Math.round(precioBs).toLocaleString('es-VE')} Bs/${unit}`;
  }
  const usdFormatted = precioUSD >= 1 ? precioUSD.toFixed(2) : precioUSD.toFixed(3);
  return `$${usdFormatted}/${unit}`;
}

interface ProductAnalyticsRow {
  productKey: string;
  productoDisplay: string;
  unidad: NormalizedUnit;
  best: CombinedSupplierPriceEntry;
  others: CombinedSupplierPriceEntry[];
  savingsBs: number;
  savingsUSD: number;
  savingsPct: number;
  latestDate: string;
  trendPct: number | null;
  trendTooltip: string | null;
}

interface MergedSupplierCard {
  proveedorKey: string;
  nombre: string;
  supplierRecord?: Supplier;
  gastoPeriodoBs: number;
  gastoPeriodoUSD: number;
  comprasPeriodo: number;
  productosPeriodo: number;
  productosHistoricos: number;
  ultimaFecha?: string;
  alternativasMasBaratas: CheaperAlternative[];
  observedItems: SupplierObservedPrice[];
}

export const SuppliersAnalyticsPanel: React.FC<SuppliersAnalyticsPanelProps> = ({
  suppliers,
  expenses,
  periodExpenses,
  observedPrices = [],
  monthLabel,
  currencyMode,
  onEdit,
  onRequestDelete,
  onOpenManager,
  onAddNewSupplier,
  onNewExpenseForSupplier,
  onNewExpense,
  onAddObservedPrice,
  onEditObservedPrice,
  onDeleteObservedPrice,
}) => {
  const [innerTab, setInnerTab] = useState<AnalyticsInnerTab>('por_producto');
  const [productSearch, setProductSearch] = useState('');
  const [expandedSupplierKey, setExpandedSupplierKey] = useState<string | null>(null);
  const [expandedObservedSupplierKey, setExpandedObservedSupplierKey] = useState<string | null>(null);

  const productRows = useMemo<ProductAnalyticsRow[]>(() => {
    const compMap = combinarPreciosRealesYObservados(expenses, observedPrices);
    const rows: ProductAnalyticsRow[] = [];

    for (const [productKey, list] of compMap.entries()) {
      if (list.length === 0) continue;
      const best = list[0];
      const others = list.slice(1);
      const worst = list[list.length - 1];

      const savingsBs = others.length > 0 ? Math.max(0, worst.precioUnitBs - best.precioUnitBs) : 0;
      const savingsUSD =
        others.length > 0 ? Math.max(0, worst.precioUnitUSD - best.precioUnitUSD) : 0;
      const savingsPct =
        others.length > 0 && worst.precioUnitBs > 0
          ? (savingsBs / worst.precioUnitBs) * 100
          : 0;

      const latestDate = list.reduce(
        (acc, cur) => (cur.ultimaFecha && cur.ultimaFecha > acc ? cur.ultimaFecha : acc),
        best.ultimaFecha || ''
      );

      const trend = tendenciaPrecioDetalle(expenses, productKey);
      const trendPct =
        trend && Math.abs(trend.cambioPorcentaje) >= 0.5 ? trend.cambioPorcentaje : null;
      const trendTooltip = trend
        ? `90d: ${formatBs(trend.primerPrecioBs)} (${trend.primeraFecha}) → ${formatBs(
            trend.ultimoPrecioBs
          )} (${trend.ultimaFecha})`
        : null;

      rows.push({
        productKey,
        productoDisplay: best.productoDisplay,
        unidad: best.unidad,
        best,
        others,
        savingsBs,
        savingsUSD,
        savingsPct,
        latestDate,
        trendPct,
        trendTooltip,
      });
    }

    rows.sort((a, b) => {
      const aComparable = a.others.length > 0 ? 1 : 0;
      const bComparable = b.others.length > 0 ? 1 : 0;
      if (aComparable !== bComparable) return bComparable - aComparable;
      if (aComparable === 1 && Math.abs(b.savingsPct - a.savingsPct) > 0.5) {
        return b.savingsPct - a.savingsPct;
      }
      return b.latestDate.localeCompare(a.latestDate);
    });

    return rows;
  }, [expenses, observedPrices]);

  const unparseableCount = useMemo(() => {
    let count = 0;
    for (const exp of expenses) {
      if (!exp || !(exp.proveedor || '').trim()) continue;
      if (precioUnitario(exp) === null) count += 1;
    }
    return count;
  }, [expenses]);

  const filteredProductRows = useMemo(() => {
    const q = normalizarProducto(productSearch) || productSearch.trim().toLowerCase();
    if (!q) return productRows;
    const rawQ = productSearch.trim().toLowerCase();
    return productRows.filter((row) => {
      if (row.productoDisplay.toLowerCase().includes(rawQ)) return true;
      if (row.productKey.includes(q)) return true;
      if (row.best.proveedor.toLowerCase().includes(rawQ)) return true;
      return row.others.some((o) => o.proveedor.toLowerCase().includes(rawQ));
    });
  }, [productRows, productSearch]);

  const supplierCards = useMemo<MergedSupplierCard[]>(() => {
    const overallList = resumenPorProveedor(expenses);
    const periodList = resumenPorProveedor(periodExpenses);
    const observedBySupplier = agruparObservadosPorProveedor(observedPrices);

    const overallByKey = new Map<string, SupplierSummary>();
    for (const s of overallList) overallByKey.set(s.proveedorKey, s);

    const periodByKey = new Map<string, SupplierSummary>();
    for (const s of periodList) periodByKey.set(s.proveedorKey, s);

    const recordByKey = new Map<string, Supplier>();
    for (const sup of suppliers) {
      const key = normalizeSupplierKey(sup.nombre);
      if (key) recordByKey.set(key, sup);
    }

    const allKeys = new Set<string>([
      ...overallByKey.keys(),
      ...periodByKey.keys(),
      ...recordByKey.keys(),
      ...observedBySupplier.keys(),
    ]);

    const merged: MergedSupplierCard[] = [];
    for (const key of allKeys) {
      const overall = overallByKey.get(key);
      const period = periodByKey.get(key);
      const record = recordByKey.get(key);
      const obsList = observedBySupplier.get(key) || [];
      const displayName =
        record?.nombre ||
        overall?.proveedor ||
        period?.proveedor ||
        obsList[0]?.proveedor ||
        key;

      merged.push({
        proveedorKey: key,
        nombre: displayName,
        supplierRecord: record,
        gastoPeriodoBs: period?.gastoTotalBs ?? 0,
        gastoPeriodoUSD: period?.gastoTotalUSD ?? 0,
        comprasPeriodo: period?.nCompras ?? 0,
        productosPeriodo: period?.nProductos ?? 0,
        productosHistoricos: overall?.nProductos ?? 0,
        ultimaFecha: period?.ultimaFecha || overall?.ultimaFecha,
        alternativasMasBaratas: overall?.alternativasMasBaratas ?? [],
        observedItems: obsList,
      });
    }

    merged.sort((a, b) => {
      if (Math.abs(b.gastoPeriodoBs - a.gastoPeriodoBs) > 0.01) {
        return b.gastoPeriodoBs - a.gastoPeriodoBs;
      }
      if (b.alternativasMasBaratas.length !== a.alternativasMasBaratas.length) {
        return b.alternativasMasBaratas.length - a.alternativasMasBaratas.length;
      }
      if (b.productosHistoricos !== a.productosHistoricos) {
        return b.productosHistoricos - a.productosHistoricos;
      }
      return b.observedItems.length - a.observedItems.length;
    });

    return merged;
  }, [expenses, periodExpenses, suppliers, observedPrices]);

  const hasAnyExpenseData =
    (expenses.length > 0 && (productRows.length > 0 || supplierCards.some((s) => s.productosHistoricos > 0))) ||
    observedPrices.length > 0;

  if (!hasAnyExpenseData && suppliers.length === 0) {
    return (
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-10 sm:p-12 text-center border border-slate-200 dark:border-[#292f42] space-y-4">
        <Building2 className="w-11 h-11 text-slate-400 dark:text-slate-600 mx-auto" />
        <div className="space-y-1.5 max-w-md mx-auto">
          <h3 className="text-base font-bold text-slate-800 dark:text-white">
            Registra compras y aquí verás dónde conviene cada insumo
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Al guardar gastos con proveedor, cantidad y unidad (kg, L o unidades), compararemos precios unitarios y tendencias automáticamente sin pasos extra.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onNewExpense}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 rounded-xl transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Registrar Primera Compra
          </button>
          {onAddObservedPrice && (
            <button
              type="button"
              onClick={() => onAddObservedPrice()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 border border-sky-200 dark:border-sky-800/50 rounded-xl transition-colors cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Anotar Precio (sin comprar)
            </button>
          )}
          <button
            type="button"
            onClick={onAddNewSupplier}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-[#1c202c] dark:hover:bg-[#252b3d] border border-slate-200 dark:border-[#292f42] rounded-xl transition-colors cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5" />
            Agregar Proveedor
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar: Pestañas internas ("Por producto" / "Por proveedor") + búsqueda + acciones */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-3.5 sm:p-4 border border-slate-200 dark:border-[#292f42] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Modo de análisis de proveedores"
            className="inline-flex items-center gap-1 bg-slate-100 dark:bg-[#1c202c] p-1 rounded-xl border border-slate-200/70 dark:border-[#292f42]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={innerTab === 'por_producto'}
              onClick={() => setInnerTab('por_producto')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                innerTab === 'por_producto'
                  ? 'bg-white dark:bg-[#252b3d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Por producto ({productRows.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={innerTab === 'por_proveedor'}
              onClick={() => setInnerTab('por_proveedor')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                innerTab === 'por_proveedor'
                  ? 'bg-white dark:bg-[#252b3d] text-amber-700 dark:text-amber-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Por proveedor ({supplierCards.length})</span>
            </button>
          </div>

          {innerTab === 'por_producto' && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Buscar insumo o proveedor..."
                aria-label="Buscar insumo por nombre"
                className="w-full pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#292f42] rounded-xl text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:ring-2 focus:ring-amber-500 focus:border-transparent outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onAddObservedPrice && (
            <button
              type="button"
              onClick={() => onAddObservedPrice()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Anotar precio visto en un proveedor sin registrarlo como gasto ni costo"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Anotar Precio (sin comprar)</span>
            </button>
          )}
          {suppliers.length > 0 && (
            <button
              type="button"
              onClick={onOpenManager}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Gestionar o eliminar proveedores guardados"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Gestionar ({suppliers.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onAddNewSupplier}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nuevo Proveedor</span>
          </button>
        </div>
      </div>

      {/* TAB 1: POR PRODUCTO */}
      {innerTab === 'por_producto' ? (
        productRows.length === 0 ? (
          <div className="bg-white dark:bg-[#151821] rounded-2xl p-10 text-center border border-slate-200 dark:border-[#292f42] space-y-3">
            <Package className="w-10 h-10 text-slate-400 dark:text-slate-600 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800 dark:text-white">
              Registra compras y aquí verás dónde conviene cada insumo
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Solo se comparan insumos con unidades medibles (kg, gramos, litros, ml o unidades) y proveedor identificado.
            </p>
            <button
              type="button"
              onClick={onNewExpense}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Registrar Compra
            </button>
          </div>
        ) : filteredProductRows.length === 0 ? (
          <div className="bg-white dark:bg-[#151821] rounded-2xl p-8 text-center border border-slate-200 dark:border-[#292f42] space-y-2">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              No se encontraron insumos para "{productSearch}"
            </p>
            <button
              type="button"
              onClick={() => setProductSearch('')}
              className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
            >
              Limpiar búsqueda
            </button>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#292f42] bg-slate-50 dark:bg-[#1c202c] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Insumo</th>
                    <th className="py-3 px-4">Mejor precio</th>
                    <th className="py-3 px-4">Otros proveedores</th>
                    <th className="py-3 px-4">Ahorro si compras al mejor</th>
                    <th className="py-3 px-4">Última compra</th>
                    <th className="py-3 px-4 text-right">Tendencia 90d</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#292f42] text-xs">
                  {filteredProductRows.map((row) => {
                    const bestFormatted = formatUnitValue(
                      row.best.precioUnitBs,
                      row.best.precioUnitUSD,
                      row.unidad,
                      currencyMode
                    );
                    const totalPurchasesForBest = row.best.nCompras;
                    const unit = unitShortLabel(row.unidad);

                    return (
                      <tr
                        key={row.productKey}
                        className="hover:bg-slate-50/70 dark:hover:bg-[#1c202c]/60 transition-colors"
                      >
                        {/* Insumo */}
                        <td className="py-3 px-4 align-top">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {row.productoDisplay}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Unidad base: {row.unidad === 'litro' ? 'litro' : row.unidad}
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            {1 + row.others.length}{' '}
                            {1 + row.others.length === 1 ? 'proveedor' : 'proveedores'}
                          </div>
                        </td>

                        {/* Mejor precio destacado en verde (o sky si es solo anotación) */}
                        <td className="py-3 px-4 align-top">
                          <div className={`inline-flex flex-col gap-0.5 px-2.5 py-1.5 rounded-lg border ${
                            row.best.fuenteTipo === 'observado'
                              ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800/60'
                              : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/60'
                          }`}>
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-[11px] font-bold ${
                                row.best.fuenteTipo === 'observado'
                                  ? 'text-sky-800 dark:text-sky-300'
                                  : 'text-emerald-800 dark:text-emerald-300'
                              }`}>
                                {row.best.proveedor}
                              </span>
                              {row.best.fuenteTipo === 'observado' && row.best.observedRecord && (onEditObservedPrice || onDeleteObservedPrice) && (
                                <div className="flex items-center gap-1 shrink-0">
                                  {onEditObservedPrice && (
                                    <button
                                      type="button"
                                      onClick={() => onEditObservedPrice(row.best.observedRecord!)}
                                      title="Editar precio anotado"
                                      aria-label="Editar precio anotado"
                                      className="text-slate-400 hover:text-sky-400 transition-colors cursor-pointer"
                                    >
                                      <Edit3 className="w-3 h-3" />
                                    </button>
                                  )}
                                  {onDeleteObservedPrice && (
                                    <button
                                      type="button"
                                      onClick={() => onDeleteObservedPrice(row.best.observedRecord!.id)}
                                      title="Eliminar precio anotado"
                                      aria-label="Eliminar precio anotado"
                                      className="text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                            <span className={`text-xs font-extrabold font-mono tabular-nums ${
                              row.best.fuenteTipo === 'observado'
                                ? 'text-sky-700 dark:text-sky-300'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}>
                              {bestFormatted.primary}
                            </span>
                            {bestFormatted.secondary && (
                              <span className={`text-[10px] font-mono tabular-nums ${
                                row.best.fuenteTipo === 'observado'
                                  ? 'text-sky-700/80 dark:text-sky-300/75'
                                  : 'text-emerald-700/80 dark:text-emerald-300/75'
                              }`}>
                                {bestFormatted.secondary}
                              </span>
                            )}
                            {row.best.fuenteTipo === 'observado' && (
                              <span className="text-[10px] text-sky-700/90 dark:text-sky-300/80">
                                Anotado · sin compra ({row.best.presentacionLabel})
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Otros proveedores */}
                        <td className="py-3 px-4 align-top">
                          {row.others.length === 0 ? (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              {row.best.fuenteTipo === 'observado'
                                ? 'Solo referencia anotada (sin compra)'
                                : `Sin otras cotizaciones (${totalPurchasesForBest} ${
                                    totalPurchasesForBest === 1 ? 'compra' : 'compras'
                                  })`}
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {row.others.map((other, idx) => (
                                <React.Fragment key={other.id}>
                                  <span
                                    title={`${
                                      other.fuenteTipo === 'observado'
                                        ? `Anotado sin compra (${other.presentacionLabel})`
                                        : 'Última compra'
                                    }: ${other.ultimaFecha} · ${formatBs(other.precioUnitBs)}/${unit}`}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-[11px] text-slate-700 dark:text-slate-200 font-medium tabular-nums"
                                  >
                                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                                      {other.proveedor}
                                    </span>
                                    <span className="font-mono text-amber-700 dark:text-amber-300">
                                      {formatCompactUnitChipPrice(
                                        other.precioUnitBs,
                                        other.precioUnitUSD,
                                        row.unidad,
                                        currencyMode
                                      )}
                                    </span>
                                    {other.fuenteTipo === 'observado' && (
                                      <span className="text-[10px] text-sky-600 dark:text-sky-300">
                                        · anotado
                                      </span>
                                    )}
                                    {other.fuenteTipo === 'observado' && other.observedRecord && onEditObservedPrice && (
                                      <button
                                        type="button"
                                        onClick={() => onEditObservedPrice(other.observedRecord!)}
                                        title="Editar precio anotado"
                                        aria-label="Editar precio anotado"
                                        className="ml-0.5 text-slate-400 hover:text-sky-400 transition-colors cursor-pointer"
                                      >
                                        <Edit3 className="w-3 h-3" />
                                      </button>
                                    )}
                                    {other.fuenteTipo === 'observado' && other.observedRecord && onDeleteObservedPrice && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteObservedPrice(other.observedRecord!.id)}
                                        title="Eliminar precio anotado"
                                        aria-label="Eliminar precio anotado"
                                        className="ml-0.5 text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </span>
                                  {idx < row.others.length - 1 && (
                                    <span className="text-slate-400 dark:text-slate-600 text-[11px]" aria-hidden="true">
                                      ·
                                    </span>
                                  )}
                                </React.Fragment>
                              ))}
                            </div>
                          )}
                        </td>

                        {/* Ahorro si compras al mejor */}
                        <td className="py-3 px-4 align-top tabular-nums">
                          {row.others.length === 0 ? (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              Único proveedor
                            </span>
                          ) : row.savingsBs < 0.01 ? (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              Mismo precio
                            </span>
                          ) : (
                            <div>
                              <span className="font-bold text-emerald-700 dark:text-emerald-400 font-mono">
                                {currencyMode !== 'Bs' && row.savingsUSD > 0
                                  ? `${formatUSD(row.savingsUSD)}/${unit}`
                                  : `${formatBs(row.savingsBs)}/${unit}`}
                              </span>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {Math.round(row.savingsPct)}% menos vs {row.others[row.others.length - 1].proveedor}
                                {currencyMode !== 'Bs' && row.savingsUSD > 0 && (
                                  <span> · {formatBs(row.savingsBs)}</span>
                                )}
                              </div>
                            </div>
                          )}
                        </td>

                        {/* Última compra */}
                        <td className="py-3 px-4 align-top font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {row.latestDate || '—'}
                        </td>

                        {/* Tendencia 90d */}
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          {row.trendPct === null ? (
                            <span
                              className="text-[11px] text-slate-400 dark:text-slate-500"
                              title="Requiere al menos 2 compras en los últimos 90 días con variación de precio"
                            >
                              —
                            </span>
                          ) : row.trendPct > 0 ? (
                            <span
                              title={row.trendTooltip || undefined}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/50 text-[11px] font-bold text-rose-700 dark:text-rose-300 font-mono tabular-nums"
                            >
                              <TrendingUp className="w-3 h-3" aria-hidden="true" />
                              ▲ {Math.abs(Math.round(row.trendPct))}%
                            </span>
                          ) : (
                            <span
                              title={row.trendTooltip || undefined}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/50 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 font-mono tabular-nums"
                            >
                              <TrendingDown className="w-3 h-3" aria-hidden="true" />
                              ▼ {Math.abs(Math.round(row.trendPct))}%
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {unparseableCount > 0 && (
              <div className="px-4 py-2.5 border-t border-slate-100 dark:border-[#292f42] bg-slate-50/70 dark:bg-[#1c202c]/60 text-[11px] text-slate-500 dark:text-slate-400">
                {unparseableCount}{' '}
                {unparseableCount === 1
                  ? 'compra histórica sin unidad estándar (kg, L, u) se conserva en el historial pero no entra en comparaciones unitarias.'
                  : 'compras históricas sin unidad estándar (kg, L, u) se conservan en el historial pero no entran en comparaciones unitarias.'}
              </div>
            )}
          </div>
        )
      ) : (
        /* TAB 2: POR PROVEEDOR */
        supplierCards.length === 0 ? (
          <div className="bg-white dark:bg-[#151821] rounded-2xl p-10 text-center border border-slate-200 dark:border-[#292f42] space-y-3">
            <Building2 className="w-10 h-10 text-slate-400 dark:text-slate-600 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800 dark:text-white">
              Registra compras y aquí verás dónde conviene cada insumo
            </h3>
            <button
              type="button"
              onClick={onNewExpense}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Registrar Compra
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
            {supplierCards.map((card) => {
              const cheaperCount = card.alternativasMasBaratas.length;
              const isExpanded = expandedSupplierKey === card.proveedorKey;
              const isObsExpanded = expandedObservedSupplierKey === card.proveedorKey;
              const observedCount = card.observedItems.length;

              return (
                <div
                  key={card.proveedorKey}
                  className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3.5">
                    {/* Header: Nombre proveedor + acciones editar/borrar si es ficha registrada */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="font-bold text-slate-900 dark:text-white text-sm truncate">
                          {card.nombre}
                        </h4>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                          {card.supplierRecord?.contacto && (
                            <span>{card.supplierRecord.contacto}</span>
                          )}
                          {card.supplierRecord?.telefono && (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="w-3 h-3" aria-hidden="true" />
                              {card.supplierRecord.telefono}
                            </span>
                          )}
                          {!card.supplierRecord && (
                            <span>
                              {card.productosHistoricos > 0
                                ? 'Detectado en compras registradas'
                                : 'Solo precios anotados (sin compras)'}
                            </span>
                          )}
                        </div>
                      </div>

                      {card.supplierRecord && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onEdit(card.supplierRecord!)}
                            className="p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-lg transition-colors cursor-pointer"
                            title="Editar datos del proveedor"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestDelete(card.supplierRecord!)}
                            className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-lg transition-colors cursor-pointer"
                            title="Eliminar este proveedor"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Métricas del período: Gasto total + Nº de productos */}
                    <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-[#292f42]">
                      <div className="min-w-0">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                          Gasto ({monthLabel})
                        </span>
                        <span className="text-sm font-extrabold text-slate-900 dark:text-white font-mono tabular-nums block mt-0.5 truncate">
                          {currencyMode === 'USD'
                            ? formatUSD(card.gastoPeriodoUSD)
                            : formatBs(card.gastoPeriodoBs)}
                        </span>
                        {currencyMode === 'both' && card.gastoPeriodoUSD > 0 && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {formatUSD(card.gastoPeriodoUSD)} · {card.comprasPeriodo}{' '}
                            {card.comprasPeriodo === 1 ? 'compra' : 'compras'}
                          </span>
                        )}
                        {(currencyMode !== 'both' || card.gastoPeriodoUSD === 0) && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {card.comprasPeriodo} {card.comprasPeriodo === 1 ? 'compra' : 'compras'}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                          Productos
                        </span>
                        <span className="text-sm font-extrabold text-slate-900 dark:text-white font-mono tabular-nums block mt-0.5">
                          {card.productosPeriodo > 0
                            ? card.productosPeriodo
                            : card.productosHistoricos}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                          {card.productosPeriodo > 0
                            ? `en período (${card.productosHistoricos} total)`
                            : card.productosHistoricos > 0
                            ? 'en historial'
                            : 'sin compras aún'}
                        </span>
                      </div>
                    </div>

                    {/* Aviso clicable si hay productos más baratos en otro lado */}
                    {cheaperCount > 0 ? (
                      <div className="pt-2 border-t border-slate-100 dark:border-[#292f42]">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedSupplierKey(isExpanded ? null : card.proveedorKey)
                          }
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/65 border border-amber-200 dark:border-amber-700/50 text-left transition-colors cursor-pointer"
                        >
                          <span className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {cheaperCount === 1
                                ? '1 producto te sale más barato en otro lado'
                                : `${cheaperCount} productos te salen más baratos en otro lado`}
                            </span>
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
                          )}
                        </button>

                        {isExpanded && (
                          <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-[#292f42] space-y-2.5">
                            {card.alternativasMasBaratas.map((alt) => {
                              const unit = unitShortLabel(alt.unidad);
                              const minePrice =
                                currencyMode !== 'Bs' && alt.miPrecioUnitUSD > 0
                                  ? `${formatUSD(alt.miPrecioUnitUSD)}/${unit}`
                                  : `${formatBs(alt.miPrecioUnitBs)}/${unit}`;
                              const bestPrice =
                                currencyMode !== 'Bs' && alt.mejorPrecioUnitUSD > 0
                                  ? `${formatUSD(alt.mejorPrecioUnitUSD)}/${unit}`
                                  : `${formatBs(alt.mejorPrecioUnitBs)}/${unit}`;
                              const saveStr =
                                currencyMode !== 'Bs' && alt.ahorroUnitarioUSD > 0
                                  ? `${formatUSD(alt.ahorroUnitarioUSD)}/${unit}`
                                  : `${formatBs(alt.ahorroUnitarioBs)}/${unit}`;

                              return (
                                <div
                                  key={alt.producto}
                                  className="text-xs flex items-start justify-between gap-2 pb-2 border-b last:border-b-0 last:pb-0 border-slate-100 dark:border-[#242a3b]"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                      {alt.productoDisplay}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                      Aquí: {minePrice} →{' '}
                                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                        {alt.mejorProveedor} {bestPrice}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0 font-mono tabular-nums">
                                    <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 block">
                                      -{saveStr}
                                    </span>
                                    <span className="text-[10px] text-slate-400">
                                      (-{Math.round(alt.porcentajeMasBarato)}%)
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : card.productosHistoricos > 0 ? (
                      <div className="pt-2 border-t border-slate-100 dark:border-[#292f42] text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                        Mejor precio registrado en sus insumos comparables
                      </div>
                    ) : null}

                    {/* Precios anotados sin compra para este proveedor */}
                    {observedCount > 0 && (
                      <div className="pt-2 border-t border-slate-100 dark:border-[#292f42]">
                        <button
                          type="button"
                          aria-expanded={isObsExpanded}
                          onClick={() =>
                            setExpandedObservedSupplierKey(
                              isObsExpanded ? null : card.proveedorKey
                            )
                          }
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/35 dark:hover:bg-sky-950/55 border border-sky-200 dark:border-sky-800/50 text-left transition-colors cursor-pointer"
                        >
                          <span className="flex items-center gap-2 text-xs font-semibold text-sky-800 dark:text-sky-300">
                            <BookmarkPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {observedCount === 1
                                ? '1 precio anotado (sin compra)'
                                : `${observedCount} precios anotados (sin compra)`}
                            </span>
                          </span>
                          {isObsExpanded ? (
                            <ChevronUp className="w-4 h-4 text-sky-700 dark:text-sky-300 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-sky-700 dark:text-sky-300 shrink-0" />
                          )}
                        </button>

                        {isObsExpanded && (
                          <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-[#292f42] space-y-2">
                            {card.observedItems.map((obs) => {
                              const pres = obs.pesoOContenido
                                ? obs.cantidad > 1 || (obs.unidad && obs.unidad !== 'unidad')
                                  ? `${obs.cantidad} ${obs.unidad} · ${obs.pesoOContenido}`
                                  : obs.pesoOContenido
                                : `${obs.cantidad} ${obs.unidad}`;
                              const unitLbl = obs.unitLabel ? unitShortLabel(obs.unitLabel) : null;
                              const mainPrice =
                                currencyMode === 'USD'
                                  ? formatUSD(obs.precioUSD)
                                  : currencyMode === 'Bs'
                                  ? formatBs(obs.precioBs)
                                  : `${formatUSD(obs.precioUSD)} · ${formatBs(obs.precioBs)}`;
                              const unitRef =
                                unitLbl && obs.unitPriceUSD && obs.unitPriceBs
                                  ? currencyMode === 'Bs'
                                    ? `${formatBs(obs.unitPriceBs)}/${unitLbl}`
                                    : `${formatUSD(obs.unitPriceUSD)}/${unitLbl}`
                                  : null;

                              return (
                                <div
                                  key={obs.id}
                                  className="text-xs flex items-start justify-between gap-2 pb-2 border-b last:border-b-0 last:pb-0 border-slate-100 dark:border-[#242a3b]"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                      {obs.nombre}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                                      {pres} · {obs.fecha}
                                      {obs.notas ? ` · ${obs.notas}` : ''}
                                    </div>
                                  </div>
                                  <div className="flex items-start gap-2 shrink-0">
                                    <div className="text-right font-mono tabular-nums">
                                      <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 block">
                                        {mainPrice}
                                      </span>
                                      {unitRef && (
                                        <span className="text-[10px] text-slate-400 block">
                                          {unitRef}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      {onEditObservedPrice && (
                                        <button
                                          type="button"
                                          onClick={() => onEditObservedPrice(obs)}
                                          title="Editar precio anotado"
                                          aria-label="Editar precio anotado"
                                          className="p-1 text-slate-400 hover:text-sky-400 rounded transition-colors cursor-pointer"
                                        >
                                          <Edit3 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                      {onDeleteObservedPrice && (
                                        <button
                                          type="button"
                                          onClick={() => onDeleteObservedPrice(obs.id)}
                                          title="Eliminar precio anotado"
                                          aria-label="Eliminar precio anotado"
                                          className="p-1 text-slate-400 hover:text-rose-400 rounded transition-colors cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Footer: Última compra + acciones Anotar / Compra */}
                  <div className="pt-3 border-t border-slate-100 dark:border-[#292f42] flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                      {card.ultimaFecha ? `Última: ${card.ultimaFecha}` : 'Sin compras'}
                    </span>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onAddObservedPrice && (
                        <button
                          type="button"
                          onClick={() => onAddObservedPrice(card.nombre)}
                          className="flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 dark:hover:bg-sky-900/60 px-2.5 py-1.5 rounded-lg transition-colors border border-sky-200/70 dark:border-sky-800/50 whitespace-nowrap cursor-pointer"
                          title="Anotar precio sin gastar"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          <span>Anotar</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onNewExpenseForSupplier({
                            id: card.supplierRecord?.id,
                            nombre: card.nombre,
                          })
                        }
                        className="flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:text-amber-800 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 px-2.5 py-1.5 rounded-lg transition-colors border border-amber-200/60 dark:border-amber-800/40 whitespace-nowrap cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Compra</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
};
