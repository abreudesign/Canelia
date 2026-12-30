import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  Plus, 
  Search, 
  Send,
  Filter, 
  Trash2, 
  Edit3, 
  ShoppingBag, 
  Wrench, 
  Flame, 
  Truck, 
  Building2, 
  DollarSign, 
  RefreshCw, 
  Calendar, 
  FileText, 
  CheckCircle2, 
  AlertCircle, 
  Package, 
  Scale, 
  Phone, 
  MapPin, 
  ArrowRight,
  TrendingDown,
  Layers,
  Sparkles,
  ExternalLink,
  HelpCircle,
  X,
  Wallet,
  Calculator,
  Receipt,
  AlertTriangle,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Info,
  ArrowDownRight,
  ChefHat,
  Zap,
  Check,
  BookmarkPlus
} from 'lucide-react';
import { 
  CostDistributionConfig,
  CurrencyMode, 
  ExpenseCategory, 
  ExpenseItem, 
  ExpenseType, 
  Recipe,
  Sale,
  SummaryTotals, 
  Supplier,
  SupplierObservedPrice
} from '../types';
import { formatBs, formatPercent, formatUSD, getCaracasTodayDate, MONTH_NAMES_ES, parseYearMonth } from '../utils/calculations';
import { fetchCurrentDolarVzlaRate } from '../utils/dolarVzlaApi';
import { 
  detectRecipeIngredientForExpense, 
  doesIngredientMatchTarget,
  getAllUniqueRecipeIngredients, 
  getNormalizedIngredientUnitRef,
  analyzeExpenseUnitCost,
  POPULAR_BAKERY_INGREDIENTS,
  normalizeText
} from '../utils/recipeCostEngine';
import { motion } from 'motion/react';
import { SupplierManagerModal } from './SupplierManagerModal';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';
import { ExpensesSkeleton } from './LoadingSkeletons';
import { SuppliersAnalyticsPanel } from './SuppliersAnalyticsPanel';
import { ObservedPriceModal } from './ObservedPriceModal';
import { compararPorProducto, normalizarProducto, precioUnitario, resumenPorProveedor } from '../utils/purchaseAnalytics';

interface ExpensesViewProps {
  expenses: ExpenseItem[];
  suppliers: Supplier[];
  recipes?: Recipe[];
  allSales?: Sale[];
  config?: CostDistributionConfig;
  currencyMode: CurrencyMode;
  selectedYear: number;
  selectedMonth: number | 'all';
  summary: SummaryTotals;
  tasaDolarActual: number;
  isLoading?: boolean;
  onSaveExpense: (expense: ExpenseItem) => void;
  onDeleteExpense: (expenseId: string) => void;
  onSaveSupplier: (supplier: Supplier) => void;
  onDeleteSupplier: (supplierId: string) => void;
  onDeleteMultipleSuppliers?: (supplierIds: string[]) => void;
  onUpdateTasaDolar: (tasa: number) => void;
  onUpdateRecipesWithExpense?: (
    expense: ExpenseItem, 
    targetIngredientName: string
  ) => { affectedCount: number; affectedRecipeNames: string[]; unitCostFormatted: string };
  observedPrices?: SupplierObservedPrice[];
  onSaveObservedPrice?: (item: SupplierObservedPrice) => void;
  onDeleteObservedPrice?: (id: string) => void;
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  expenses,
  suppliers,
  recipes = [],
  allSales = [],
  config,
  currencyMode,
  selectedYear,
  selectedMonth,
  summary,
  tasaDolarActual,
  isLoading = false,
  onSaveExpense,
  onDeleteExpense,
  onSaveSupplier,
  onDeleteSupplier,
  onDeleteMultipleSuppliers,
  onUpdateTasaDolar,
  onUpdateRecipesWithExpense,
  observedPrices = [],
  onSaveObservedPrice,
  onDeleteObservedPrice,
}) => {
  // Navigation inside Expenses view
  const [subTab, setSubTab] = useState<'todos' | 'reabastecimiento' | 'inversion' | 'operativo' | 'proveedores'>('reabastecimiento');
  
  // Search and filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterSupplier, setFilterSupplier] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');

  // Modals state
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseItem | null>(null);
  const [itemToDelete, setItemToDelete] = useState<ExpenseItem | null>(null);

  // Recipe cost update modal & toast state
  const [expenseForRecipeModal, setExpenseForRecipeModal] = useState<ExpenseItem | null>(null);
  const [toastFeedback, setToastFeedback] = useState<string | null>(null);

  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [supplierToDelete, setSupplierToDelete] = useState<Supplier | null>(null);
  const [isSupplierManagerOpen, setIsSupplierManagerOpen] = useState(false);

  // Observed price modal (sin comprar)
  const [isObservedModalOpen, setIsObservedModalOpen] = useState(false);
  const [observedPrefillSupplier, setObservedPrefillSupplier] = useState<string>('');
  const [editingObservedPrice, setEditingObservedPrice] = useState<SupplierObservedPrice | null>(null);

  const deleteExpenseA11y = useModalAccessibility({
    isOpen: Boolean(itemToDelete),
    onClose: () => setItemToDelete(null),
  });
  const deleteSupplierA11y = useModalAccessibility({
    isOpen: Boolean(supplierToDelete),
    onClose: () => setSupplierToDelete(null),
  });

  // Auto-clear toast
  useEffect(() => {
    if (toastFeedback) {
      const timer = setTimeout(() => setToastFeedback(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [toastFeedback]);



  // Filter expenses by selected period (month & year)
  const filteredExpenses = useMemo(() => {
    return expenses.filter((item) => {
      // Date filter
      const { year: itemYear, month: itemMonth } = parseYearMonth(item.fecha);

      if (itemYear !== selectedYear) return false;
      if (selectedMonth !== 'all' && itemMonth !== selectedMonth) return false;

      // Sub-tab filter
      if (subTab === 'reabastecimiento' && item.tipo !== 'reabastecimiento') return false;
      if (subTab === 'inversion' && item.tipo !== 'inversion') return false;
      if (subTab === 'operativo' && item.tipo !== 'operativo') return false;

      // Category filter
      if (filterCategory !== 'all' && item.categoriaInsumo !== filterCategory) return false;

      // Supplier filter
      if (filterSupplier !== 'all') {
        const matchesName = item.proveedor?.toLowerCase() === filterSupplier.toLowerCase();
        const matchesId = item.proveedorId === filterSupplier;
        if (!matchesName && !matchesId) return false;
      }

      // Search query
      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase();
        const inName = item.nombre.toLowerCase().includes(q);
        const inNotes = (item.notas || '').toLowerCase().includes(q);
        const inSupplier = (item.proveedor || '').toLowerCase().includes(q);
        const inPeso = (item.pesoOContenido || '').toLowerCase().includes(q);
        if (!inName && !inNotes && !inSupplier && !inPeso) return false;
      }

      return true;
    });
  }, [expenses, selectedYear, selectedMonth, subTab, filterCategory, filterSupplier, searchQuery]);

  // Expenses filtered strictly by selected period (month & year)
  const periodExpenses = useMemo(() => {
    return expenses.filter((item) => {
      const { year: itemYear, month: itemMonth } = parseYearMonth(item.fecha);
      if (itemYear !== selectedYear) return false;
      if (selectedMonth !== 'all' && itemMonth !== selectedMonth) return false;
      return true;
    });
  }, [expenses, selectedYear, selectedMonth]);

  const uniqueSuppliersCount = useMemo(() => {
    const keys = new Set<string>();
    for (const s of suppliers) {
      const k = normalizeText(s.nombre || '');
      if (k) keys.add(k);
    }
    for (const summaryItem of resumenPorProveedor(expenses)) {
      const k = normalizeText(summaryItem.proveedor || '');
      if (k) keys.add(k);
    }
    for (const obs of observedPrices) {
      const k = normalizeText(obs.proveedor || '');
      if (k) keys.add(k);
    }
    return keys.size;
  }, [suppliers, expenses, observedPrices]);

  // Aggregated totals for filtered expenses
  const metrics = useMemo(() => {
    const getSafeUSD = (curr: ExpenseItem) =>
      curr.costoUSD > 0 ? curr.costoUSD : curr.tasaDolar > 0 ? curr.costoBs / curr.tasaDolar : 0;

    const totalGastosBs = periodExpenses.reduce((acc, curr) => acc + (curr.costoBs || 0), 0);
    const totalGastosUSD = periodExpenses.reduce((acc, curr) => acc + getSafeUSD(curr), 0);

    const reabItems = periodExpenses.filter((e) => e.tipo === 'reabastecimiento');
    const reabastecimientoBs = reabItems.reduce((acc, curr) => acc + (curr.costoBs || 0), 0);
    const reabastecimientoUSD = reabItems.reduce((acc, curr) => acc + getSafeUSD(curr), 0);

    const invItems = periodExpenses.filter((e) => e.tipo === 'inversion');
    const inversionBs = invItems.reduce((acc, curr) => acc + (curr.costoBs || 0), 0);
    const inversionUSD = invItems.reduce((acc, curr) => acc + getSafeUSD(curr), 0);

    const opItems = periodExpenses.filter((e) => e.tipo === 'operativo');
    const operativoBs = opItems.reduce((acc, curr) => acc + (curr.costoBs || 0), 0);
    const operativoUSD = opItems.reduce((acc, curr) => acc + getSafeUSD(curr), 0);

    return {
      totalGastosBs,
      totalGastosUSD,
      reabastecimientoBs,
      reabastecimientoUSD,
      reabastecimientoCount: reabItems.length,
      inversionBs,
      inversionUSD,
      inversionCount: invItems.length,
      operativoBs,
      operativoUSD,
      operativoCount: opItems.length,
      count: periodExpenses.length,
    };
  }, [periodExpenses]);

  // Currency display helper
  const displayAmount = (amountBs: number, amountUSD: number) => {
    if (currencyMode === 'USD') return formatUSD(amountUSD);
    if (currencyMode === 'Bs') return formatBs(amountBs);
    return `${formatBs(amountBs)} (${formatUSD(amountUSD)})`;
  };

  const monthLabel = selectedMonth === 'all' 
    ? `Todo el Año ${selectedYear}` 
    : `${MONTH_NAMES_ES[(selectedMonth as number) - 1]} ${selectedYear}`;

  if (isLoading) {
    return <ExpensesSkeleton />;
  }

  return (
    <div className="space-y-4">
      {/* Toast Feedback for Recipe Cost Update */}
      {toastFeedback && (
        <div className="p-3.5 bg-amber-500/15 dark:bg-amber-950/70 border border-amber-500/40 text-amber-950 dark:text-amber-200 text-xs rounded-xl flex items-center justify-between gap-2 shadow-xs animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-400">
              <ChefHat className="w-4 h-4" />
            </span>
            <span className="font-semibold">{toastFeedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastFeedback(null)}
            className="p-1 text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 rounded-md transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Banner: Action buttons & section heading (compact height) */}
      <div className="bg-white dark:bg-[#151821] rounded-xl py-2 px-3 sm:py-2 sm:px-4 border border-slate-200 dark:border-[#292f42] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <span className="p-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-400 border border-amber-200 dark:border-amber-800/50 shrink-0">
            <Package className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
              Control de Gastos, Insumos e Inversión
            </h1>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              Compras de repostería ({monthLabel})
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {/* New Expense Button */}
          <button
            type="button"
            onClick={() => {
              setEditingExpense(null);
              setIsExpenseModalOpen(true);
            }}
            className="btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Registrar Gasto</span>
          </button>

          {onSaveObservedPrice && (
            <button
              type="button"
              onClick={() => {
                setEditingObservedPrice(null);
                setObservedPrefillSupplier('');
                setIsObservedModalOpen(true);
              }}
              className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-sky-200 dark:border-sky-800/60 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40"
              title="Anotar precio visto en proveedor sin comprar ni sumar a gastos"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Anotar Precio</span>
            </button>
          )}

          {/* New Supplier Button */}
          <button
            type="button"
            onClick={() => {
              setEditingSupplier(null);
              setIsSupplierModalOpen(true);
            }}
            className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium"
          >
            <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Nuevo Proveedor</span>
          </button>

          {/* Manage / Delete Suppliers Button */}
          <button
            type="button"
            onClick={() => setIsSupplierManagerOpen(true)}
            className="btn-danger flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium"
            title="Ver lista de proveedores, seleccionar cuáles eliminar o limpiar proveedores de prueba"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Proveedores ({suppliers.length})</span>
          </button>
        </div>
      </div>

      {/* Unified Summary Banner: Total del Período + Interactive Category Filter Cards */}
      <div className="bg-[#151821] rounded-2xl p-3.5 sm:p-4 border border-[#292f42] shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Left: Total del Período (Click to show Todos) */}
        <button
          type="button"
          onClick={() => setSubTab('todos')}
          title="Ver todos los gastos del período"
          className={`flex items-center gap-3.5 text-left rounded-xl p-1.5 -m-1.5 transition-colors cursor-pointer ${
            subTab === 'todos' ? 'bg-blue-950/25 ring-1 ring-blue-500/30' : 'hover:bg-white/[0.03]'
          }`}
        >
          <span className="p-2.5 rounded-xl bg-blue-950/60 text-blue-400 border border-blue-800/50 shrink-0">
            <Layers className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-400">
              Total del Período • {monthLabel}
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-white tracking-tight leading-tight mt-0.5">
              {displayAmount(metrics.totalGastosBs, metrics.totalGastosUSD)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {metrics.count} {metrics.count === 1 ? 'compra' : 'compras'} • toca una categoría para filtrar
            </div>
          </div>
        </button>

        {/* Right: 3 Interactive Category Cards synced with subTab */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1 lg:max-w-[780px]">
          {/* Card 1: Reabastecimiento */}
          <button
            type="button"
            onClick={() => setSubTab('reabastecimiento')}
            aria-pressed={subTab === 'reabastecimiento'}
            className={`card-interactive text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer ${
              subTab === 'reabastecimiento'
                ? 'bg-[#361b08]/85 border-amber-500/80 ring-1 ring-amber-400/20 shadow-lg shadow-amber-950/40'
                : 'bg-[#1a1e2a] hover:bg-[#202534] border-[#292f42] hover:border-amber-700/40'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <ShoppingBag
                className={`w-3.5 h-3.5 shrink-0 ${
                  subTab === 'reabastecimiento' ? 'text-amber-400' : 'text-slate-400'
                }`}
              />
              <span
                className={`text-xs font-bold truncate ${
                  subTab === 'reabastecimiento' ? 'text-amber-300' : 'text-slate-200'
                }`}
              >
                Reabastecimiento
              </span>
            </div>
            <div
              className={`text-sm sm:text-base font-extrabold mt-1 truncate ${
                subTab === 'reabastecimiento' ? 'text-amber-200' : 'text-white'
              }`}
            >
              {displayAmount(metrics.reabastecimientoBs, metrics.reabastecimientoUSD)}
            </div>
            <div
              className={`text-[11px] mt-0.5 ${
                subTab === 'reabastecimiento' ? 'text-amber-300/85 font-medium' : 'text-slate-400'
              }`}
            >
              {metrics.reabastecimientoCount} {metrics.reabastecimientoCount === 1 ? 'registro' : 'registros'}
            </div>
          </button>

          {/* Card 2: Inversión */}
          <button
            type="button"
            onClick={() => setSubTab('inversion')}
            aria-pressed={subTab === 'inversion'}
            className={`card-interactive text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer ${
              subTab === 'inversion'
                ? 'bg-[#062d22]/85 border-emerald-500/80 ring-1 ring-emerald-400/20 shadow-lg shadow-emerald-950/40'
                : 'bg-[#1a1e2a] hover:bg-[#202534] border-[#292f42] hover:border-emerald-700/40'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Wrench
                className={`w-3.5 h-3.5 shrink-0 ${
                  subTab === 'inversion' ? 'text-emerald-400' : 'text-slate-400'
                }`}
              />
              <span
                className={`text-xs font-bold truncate ${
                  subTab === 'inversion' ? 'text-emerald-300' : 'text-slate-200'
                }`}
              >
                Inversión
              </span>
            </div>
            <div
              className={`text-sm sm:text-base font-extrabold mt-1 truncate ${
                subTab === 'inversion' ? 'text-emerald-200' : 'text-white'
              }`}
            >
              {displayAmount(metrics.inversionBs, metrics.inversionUSD)}
            </div>
            <div
              className={`text-[11px] mt-0.5 ${
                subTab === 'inversion' ? 'text-emerald-300/85 font-medium' : 'text-slate-400'
              }`}
            >
              {metrics.inversionCount} {metrics.inversionCount === 1 ? 'registro' : 'registros'}
            </div>
          </button>

          {/* Card 3: Operativo */}
          <button
            type="button"
            onClick={() => setSubTab('operativo')}
            aria-pressed={subTab === 'operativo'}
            className={`card-interactive text-left px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer ${
              subTab === 'operativo'
                ? 'bg-[#221238]/85 border-purple-500/80 ring-1 ring-purple-400/20 shadow-lg shadow-purple-950/40'
                : 'bg-[#1a1e2a] hover:bg-[#202534] border-[#292f42] hover:border-purple-700/40'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Flame
                className={`w-3.5 h-3.5 shrink-0 ${
                  subTab === 'operativo' ? 'text-purple-400' : 'text-slate-400'
                }`}
              />
              <span
                className={`text-xs font-bold truncate ${
                  subTab === 'operativo' ? 'text-purple-300' : 'text-slate-200'
                }`}
              >
                Operativo
              </span>
            </div>
            <div
              className={`text-sm sm:text-base font-extrabold mt-1 truncate ${
                subTab === 'operativo' ? 'text-purple-200' : 'text-white'
              }`}
            >
              {displayAmount(metrics.operativoBs, metrics.operativoUSD)}
            </div>
            <div
              className={`text-[11px] mt-0.5 ${
                subTab === 'operativo' ? 'text-purple-300/85 font-medium' : 'text-slate-400'
              }`}
            >
              {metrics.operativoCount} {metrics.operativoCount === 1 ? 'registro' : 'registros'}
            </div>
          </button>
        </div>
      </div>

      {/* Sub-Tabs Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#292f42] pb-3">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-[#1c202c] p-1 rounded-xl text-xs font-medium">
          <button
            type="button"
            onClick={() => setSubTab('reabastecimiento')}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              subTab === 'reabastecimiento'
                ? 'bg-white dark:bg-[#252b3d] text-amber-800 dark:text-amber-300 font-bold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            Reabastecimiento de Insumos
          </button>
          <button
            type="button"
            onClick={() => setSubTab('inversion')}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              subTab === 'inversion'
                ? 'bg-white dark:bg-[#252b3d] text-emerald-800 dark:text-emerald-300 font-bold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Wrench className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Inversión Única (Moldes)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('operativo')}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              subTab === 'operativo'
                ? 'bg-white dark:bg-[#252b3d] text-purple-800 dark:text-purple-300 font-bold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Flame className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
            Gastos Operativos
          </button>
          <button
            type="button"
            onClick={() => setSubTab('todos')}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              subTab === 'todos'
                ? 'bg-white dark:bg-[#252b3d] text-slate-900 dark:text-white font-bold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Todos los Gastos
          </button>
          <button
            type="button"
            onClick={() => setSubTab('proveedores')}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              subTab === 'proveedores'
                ? 'bg-white dark:bg-[#252b3d] text-blue-800 dark:text-blue-300 font-bold shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Proveedores ({uniqueSuppliersCount})
          </button>
        </div>

        {/* Search bar */}
        {subTab !== 'proveedores' && (
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Buscar insumo, proveedor, nota..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] rounded-xl text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:border-transparent outline-none"
            />
          </div>
        )}
      </div>

      {/* View Content: Expenses Table OR Suppliers Analytics */}
      {subTab === 'proveedores' ? (
        <SuppliersAnalyticsPanel
          suppliers={suppliers}
          expenses={expenses}
          periodExpenses={periodExpenses}
          observedPrices={observedPrices}
          monthLabel={monthLabel}
          currencyMode={currencyMode}
          onEdit={(sup) => {
            setEditingSupplier(sup);
            setIsSupplierModalOpen(true);
          }}
          onRequestDelete={(sup) => setSupplierToDelete(sup)}
          onOpenManager={() => setIsSupplierManagerOpen(true)}
          onAddNewSupplier={() => {
            setEditingSupplier(null);
            setIsSupplierModalOpen(true);
          }}
          onNewExpense={() => {
            setEditingExpense(null);
            setIsExpenseModalOpen(true);
          }}
          onAddObservedPrice={
            onSaveObservedPrice
              ? (prefillSupplier) => {
                  setEditingObservedPrice(null);
                  setObservedPrefillSupplier(prefillSupplier || '');
                  setIsObservedModalOpen(true);
                }
              : undefined
          }
          onEditObservedPrice={
            onSaveObservedPrice
              ? (item) => {
                  setEditingObservedPrice(item);
                  setObservedPrefillSupplier(item.proveedor || '');
                  setIsObservedModalOpen(true);
                }
              : undefined
          }
          onDeleteObservedPrice={onDeleteObservedPrice}
          onNewExpenseForSupplier={(sup) => {
            setEditingExpense({
              id: '',
              fecha: getCaracasTodayDate(),
              tipo: 'reabastecimiento',
              nombre: '',
              categoriaInsumo: 'ingredientes',
              cantidad: 1,
              unidad: 'unidades',
              costoBs: 0,
              tasaDolar: tasaDolarActual,
              costoUSD: 0,
              proveedor: sup.nombre,
              proveedorId: sup.id,
              createdAt: Date.now(),
            });
            setIsExpenseModalOpen(true);
          }}
        />
      ) : (
        <ExpensesTable
          expenses={filteredExpenses}
          currencyMode={currencyMode}
          subTab={subTab}
          onEdit={(item) => {
            setEditingExpense(item);
            setIsExpenseModalOpen(true);
          }}
          onRequestDelete={(item) => setItemToDelete(item)}
          onOpenUpdateRecipe={(item) => setExpenseForRecipeModal(item)}
        />
      )}

      {/* Modal: Add/Edit Expense */}
      {isExpenseModalOpen && (
        <ExpenseFormModal
          isOpen={isExpenseModalOpen}
          initialExpense={editingExpense}
          defaultTasaDolar={tasaDolarActual}
          suppliers={suppliers}
          expenses={expenses}
          recipes={recipes}
          onUpdateRecipesWithExpense={onUpdateRecipesWithExpense}
          onNotifyRecipeUpdated={(msg) => setToastFeedback(msg)}
          onClose={() => {
            setIsExpenseModalOpen(false);
            setEditingExpense(null);
          }}
          onSave={(exp) => {
            onSaveExpense(exp);
            setIsExpenseModalOpen(false);
            setEditingExpense(null);
          }}
          onQuickAddSupplier={() => {
            setEditingSupplier(null);
            setIsSupplierModalOpen(true);
          }}
          onOpenSupplierManager={() => {
            setIsSupplierManagerOpen(true);
          }}
        />
      )}

      {/* Modal: Add/Edit Observed Price (sin comprar) */}
      {isObservedModalOpen && onSaveObservedPrice && (
        <ObservedPriceModal
          isOpen={isObservedModalOpen}
          defaultTasaDolar={tasaDolarActual}
          suppliers={suppliers}
          expenses={expenses}
          observedPrices={observedPrices}
          initialSupplier={observedPrefillSupplier}
          initialObservedPrice={editingObservedPrice}
          onClose={() => {
            setIsObservedModalOpen(false);
            setObservedPrefillSupplier('');
            setEditingObservedPrice(null);
          }}
          onSave={(item) => {
            const wasEditing = Boolean(editingObservedPrice);
            onSaveObservedPrice(item);
            setIsObservedModalOpen(false);
            setObservedPrefillSupplier('');
            setEditingObservedPrice(null);
            setToastFeedback(
              wasEditing
                ? `Precio anotado actualizado para ${item.nombre} en ${item.proveedor} (sin sumarse a gastos ni costos).`
                : `Precio anotado para ${item.nombre} en ${item.proveedor} (sin sumarse a gastos ni costos).`
            );
          }}
        />
      )}

      {/* Modal: Update Recipe Price from Expense */}
      {expenseForRecipeModal && (
        <UpdateRecipePriceModal
          isOpen={Boolean(expenseForRecipeModal)}
          expense={expenseForRecipeModal}
          recipes={recipes}
          onClose={() => setExpenseForRecipeModal(null)}
          onConfirm={(targetIngredientName) => {
            if (onUpdateRecipesWithExpense && expenseForRecipeModal) {
              const res = onUpdateRecipesWithExpense(expenseForRecipeModal, targetIngredientName);
              if (res.affectedCount > 0) {
                setToastFeedback(
                  `🎉 ¡${res.affectedCount} ${res.affectedCount === 1 ? 'receta actualizada' : 'recetas actualizadas'} (${res.affectedRecipeNames.join(', ')}) con el nuevo precio de ${targetIngredientName} (${res.unitCostFormatted})!`
                );
              } else {
                setToastFeedback(
                  `⚠️ No se encontraron recetas que contengan "${targetIngredientName}". Cuando crees una receta con ese ingrediente se calculará con este precio.`
                );
              }
            }
            setExpenseForRecipeModal(null);
          }}
        />
      )}

      {/* Modal: Add/Edit Supplier */}
      {isSupplierModalOpen && (
        <SupplierFormModal
          isOpen={isSupplierModalOpen}
          initialSupplier={editingSupplier}
          onClose={() => {
            setIsSupplierModalOpen(false);
            setEditingSupplier(null);
          }}
          onSave={(sup) => {
            onSaveSupplier(sup);
            setIsSupplierModalOpen(false);
            setEditingSupplier(null);
          }}
          onRequestDelete={(sup) => {
            setSupplierToDelete(sup);
          }}
        />
      )}

      {/* Modal: Full Supplier Manager with single & batch delete */}
      {isSupplierManagerOpen && (
        <SupplierManagerModal
          isOpen={isSupplierManagerOpen}
          suppliers={suppliers}
          expenses={expenses}
          currencyMode={currencyMode}
          onClose={() => setIsSupplierManagerOpen(false)}
          onEditSupplier={(sup) => {
            setIsSupplierManagerOpen(false);
            setEditingSupplier(sup);
            setIsSupplierModalOpen(true);
          }}
          onDeleteSupplier={(id) => {
            onDeleteSupplier(id);
          }}
          onDeleteMultipleSuppliers={onDeleteMultipleSuppliers}
          onNewSupplier={() => {
            setIsSupplierManagerOpen(false);
            setEditingSupplier(null);
            setIsSupplierModalOpen(true);
          }}
        />
      )}

      {/* Delete Expense Confirmation Modal */}
      {itemToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <motion.div
            {...deleteExpenseA11y.dialogProps}
            {...modalPanelMotionProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={deleteExpenseA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Eliminar este gasto / insumo?
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Esta acción eliminará el registro permanentemente
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setItemToDelete(null)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-[#252b3d] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="my-4 p-3.5 bg-slate-50 dark:bg-[#1c202c] rounded-xl border border-slate-200 dark:border-[#2d3448] text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
              <div className="flex justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">Insumo:</span>
                <span className="font-semibold text-slate-900 dark:text-white">{itemToDelete.nombre}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">Fecha:</span>
                <span className="font-semibold text-slate-900 dark:text-white">{itemToDelete.fecha}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">Categoría:</span>
                <span className="font-semibold text-slate-900 dark:text-white capitalize">{itemToDelete.tipo}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-[#2d3448]">
                <span className="font-bold text-slate-700 dark:text-slate-200">Costo:</span>
                <span className="font-extrabold text-amber-600 dark:text-amber-400">
                  {formatBs(itemToDelete.costoBs)} ({formatUSD(itemToDelete.costoUSD)})
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setItemToDelete(null)}
                className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteExpense(itemToDelete.id);
                  setItemToDelete(null);
                }}
                className="btn-danger px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Gasto
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Delete Supplier Confirmation Modal */}
      {supplierToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <motion.div
            {...deleteSupplierA11y.dialogProps}
            {...modalPanelMotionProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={deleteSupplierA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Eliminar este proveedor?
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {supplierToDelete.nombre}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSupplierToDelete(null)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-[#252b3d] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 my-4 leading-relaxed">
              El proveedor será removido de tu directorio de proveedores de repostería. Las compras anteriores registradas no serán alteradas.
            </p>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSupplierToDelete(null)}
                className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteSupplier(supplierToDelete.id);
                  setSupplierToDelete(null);
                }}
                className="btn-danger px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Proveedor
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------
 * EXPENSES TABLE COMPONENT
 * ------------------------------------------------------------------------- */
interface ExpensesTableProps {
  expenses: ExpenseItem[];
  currencyMode: CurrencyMode;
  subTab: string;
  onEdit: (item: ExpenseItem) => void;
  onRequestDelete: (item: ExpenseItem) => void;
  onOpenUpdateRecipe?: (item: ExpenseItem) => void;
}

const formatExpenseDateBanner = (fecha: string): string => {
  const { year, month, day } = parseYearMonth(fecha);
  const monthName = MONTH_NAMES_ES[month - 1];
  if (!year || !monthName || !day) return fecha;
  return `${day} ${monthName.toUpperCase()} ${year}`;
};

const ExpensesTable: React.FC<ExpensesTableProps> = ({
  expenses,
  subTab,
  onEdit,
  onRequestDelete,
  onOpenUpdateRecipe,
}) => {
  const groupedByDate = useMemo(() => {
    const map = new Map<string, ExpenseItem[]>();
    const sorted = [...expenses].sort((a, b) => b.fecha.localeCompare(a.fecha));
    for (const item of sorted) {
      const list = map.get(item.fecha) || [];
      list.push(item);
      map.set(item.fecha, list);
    }
    return Array.from(map.entries());
  }, [expenses]);

  if (expenses.length === 0) {
    return (
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-12 text-center border border-slate-200 dark:border-[#292f42]">
        <Package className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-700 dark:text-slate-200">No hay gastos registrados</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1">
          {subTab === 'reabastecimiento'
            ? 'Añade tus compras de materia prima (azúcar, harina, bases de torta, envases) para calcular tus costos reales.'
            : subTab === 'inversion'
            ? 'Registra tus moldes de aluminio, aros y equipos para llevar el control de tu equipamiento.'
            : 'Registra tus compras y gastos para mantener control total de tu repostería.'}
        </p>
      </div>
    );
  }

  const getTypeBadge = (tipo: ExpenseType) => {
    switch (tipo) {
      case 'reabastecimiento':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-950/60 text-amber-300 border border-amber-800/50">
            <ShoppingBag className="w-2.5 h-2.5" /> Reabastecimiento
          </span>
        );
      case 'inversion':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-950/60 text-emerald-300 border border-emerald-800/50">
            <Wrench className="w-2.5 h-2.5" /> Inversión
          </span>
        );
      case 'operativo':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-purple-950/60 text-purple-300 border border-purple-800/50">
            <Flame className="w-2.5 h-2.5" /> Operativo
          </span>
        );
    }
  };

  return (
    <div className="space-y-3">
      <div className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-[#1c202c] border-b border-slate-200 dark:border-[#292f42] text-slate-600 dark:text-slate-300 font-semibold">
                <th className="py-3 px-4">Insumo / Descripción</th>
                <th className="py-3 px-4">Cantidad / Peso</th>
                <th className="py-3 px-4">Proveedor</th>
                <th className="py-3 px-4 text-right">Precio en Bs.</th>
                <th className="py-3 px-4 text-right">Total ($ USD)</th>
                <th className="py-3 px-4 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#242938]">
              {groupedByDate.map(([fecha, groupItems]) => (
                <React.Fragment key={fecha}>
                  {/* Date Segment Banner */}
                  <tr className="bg-[#10131c] border-y border-[#242938]">
                    <td colSpan={6} className="py-2 px-4">
                      <div className="flex items-center gap-2 text-xs">
                        <Calendar className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="font-extrabold text-amber-300 uppercase tracking-wide">
                          {formatExpenseDateBanner(fecha)}
                        </span>
                        <span className="text-slate-400 font-medium">
                          • {groupItems.length} {groupItems.length === 1 ? 'compra' : 'compras'}
                        </span>
                      </div>
                    </td>
                  </tr>

                  {groupItems.map((item) => {
                    const totalUSD = item.costoUSD > 0 ? item.costoUSD : (item.tasaDolar > 0 ? item.costoBs / item.tasaDolar : 0);
                    const unitUSD = item.cantidad > 0 ? totalUSD / item.cantidad : 0;

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-[#1c202c]/60 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-slate-900 dark:text-white">{item.nombre}</span>
                            {item.source === 'telegram-server' && (
                              <span
                                title="Registrado desde el Bot de Telegram"
                                aria-label="Registrado desde Telegram"
                                className="inline-flex items-center justify-center p-1 rounded-md bg-sky-950/70 text-sky-400 border border-sky-700/60 shrink-0"
                              >
                                <Send className="w-3 h-3 -rotate-12" />
                              </span>
                            )}
                            {subTab === 'todos' && getTypeBadge(item.tipo)}
                          </div>
                          {item.notas ? (
                            <div className="text-[11px] text-slate-400 mt-0.5">{item.notas}</div>
                          ) : item.categoriaInsumo ? (
                            <div className="text-[11px] text-slate-400 mt-0.5 capitalize">{item.categoriaInsumo}</div>
                          ) : null}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-slate-700 dark:text-slate-300">
                          <span className="font-semibold text-slate-900 dark:text-white">{item.cantidad}</span> {item.unidad || 'unidades'}
                          {item.pesoOContenido && (
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                              ({item.pesoOContenido})
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {item.proveedor ? (
                            <span className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-200">
                              <Building2 className="w-3 h-3 text-slate-400" />
                              {item.proveedor}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">No especificado</span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-right font-bold text-slate-900 dark:text-white">
                          <div>{formatBs(item.costoBs)}</div>
                          {item.cantidad > 0 && item.costoBs > 0 && (
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                              {formatBs(item.costoBs / item.cantidad)} C/U
                            </div>
                          )}
                        </td>
                        <td
                          className="py-3 px-4 whitespace-nowrap text-right font-bold text-amber-700 dark:text-amber-400"
                          title={item.tasaDolar ? `Tasa aplicada: ${item.tasaDolar.toFixed(2)} Bs./$` : undefined}
                        >
                          <div className="font-bold text-amber-700 dark:text-amber-400">
                            {formatUSD(totalUSD)}
                          </div>
                          {unitUSD > 0 && (
                            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                              {unitUSD < 0.01 ? `$${unitUSD.toFixed(3)}` : formatUSD(unitUSD)} C/U
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            {onOpenUpdateRecipe && (
                              <button
                                type="button"
                                onClick={() => onOpenUpdateRecipe(item)}
                                title="Actualizar precio de este insumo en Recetario y Costos"
                                className="px-2 py-1 text-amber-700 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 dark:text-amber-300 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800/60 rounded-lg transition-colors flex items-center gap-1 cursor-pointer shadow-2xs"
                              >
                                <ChefHat className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                                <span className="hidden sm:inline text-[10px] font-bold">Recetas</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onEdit(item)}
                              title="Editar compra"
                              className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 dark:hover:text-amber-300 dark:hover:bg-amber-950/50 rounded-lg transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onRequestDelete(item)}
                              title="Eliminar compra"
                              className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/50 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 dark:bg-[#1c202c] border-t-2 border-slate-200 dark:border-[#292f42] text-xs">
              {/* Total general de compras filtradas */}
              <tr className="font-bold text-slate-800 dark:text-slate-100">
                <td colSpan={3} className="py-3 px-4 text-right">
                  Total Gastado ({expenses.length} compras):
                </td>
                <td className="py-3 px-4 text-right text-slate-900 dark:text-white font-extrabold text-sm">
                  {formatBs(expenses.reduce((a, c) => a + c.costoBs, 0))}
                </td>
                <td className="py-3 px-4 text-right text-amber-700 dark:text-amber-400 font-extrabold text-sm">
                  {formatUSD(expenses.reduce((a, c) => a + (c.costoUSD > 0 ? c.costoUSD : (c.tasaDolar > 0 ? c.costoBs / c.tasaDolar : 0)), 0))}
                </td>
                <td className="py-3 px-4"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------
 * SUPPLIERS DIRECTORY COMPONENT
 * ------------------------------------------------------------------------- */
interface SuppliersDirectoryProps {
  suppliers: Supplier[];
  expenses: ExpenseItem[];
  currencyMode: CurrencyMode;
  onEdit: (supplier: Supplier) => void;
  onRequestDelete: (supplier: Supplier) => void;
  onOpenManager: () => void;
  onAddNewSupplier: () => void;
  onNewExpenseForSupplier: (supplier: Supplier) => void;
}

const SuppliersDirectory: React.FC<SuppliersDirectoryProps> = ({
  suppliers,
  expenses,
  currencyMode,
  onEdit,
  onRequestDelete,
  onOpenManager,
  onAddNewSupplier,
  onNewExpenseForSupplier,
}) => {
  if (suppliers.length === 0) {
    return (
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-12 text-center border border-slate-200 dark:border-[#292f42] space-y-4">
        <Building2 className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto" />
        <div>
          <h3 className="text-base font-bold text-slate-700 dark:text-slate-200">No hay proveedores registrados</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1">
            Registra tus distribuidores de harina, bases de torta, moldes y empaques para comparar precios y agilizar compras.
          </p>
        </div>
        <button
          type="button"
          onClick={onAddNewSupplier}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 rounded-xl transition-colors shadow-xs cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Crear Primer Proveedor
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top action & info banner */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-4 border border-slate-200 dark:border-[#292f42] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-900/50">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              Directorio de Proveedores
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 dark:bg-[#252b3d] text-slate-700 dark:text-slate-300 font-semibold">
                {suppliers.length} {suppliers.length === 1 ? 'registrado' : 'registrados'}
              </span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Gestiona, edita o elimina proveedores individuales o en lote según tus necesidades.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenManager}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 transition-colors cursor-pointer shadow-2xs"
            title="Seleccionar y eliminar proveedores en lote o individuales"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
            Gestionar / Eliminar en Lote
          </button>
          <button
            type="button"
            onClick={onAddNewSupplier}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 transition-colors shadow-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Nuevo Proveedor
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {suppliers.map((sup) => {
          // Purchases made with this supplier
          const supplierPurchases = expenses.filter(
            (e) => e.proveedorId === sup.id || e.proveedor?.toLowerCase() === sup.nombre.toLowerCase()
          );
          const totalPurchasedBs = supplierPurchases.reduce((acc, curr) => acc + curr.costoBs, 0);
          const totalPurchasedUSD = supplierPurchases.reduce((acc, curr) => acc + curr.costoUSD, 0);

          return (
            <div key={sup.id} className="card-interactive bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] p-5 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900/40 font-bold">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900 dark:text-white text-sm">{sup.nombre}</h4>
                      {sup.contacto && <p className="text-xs text-slate-500 dark:text-slate-400">{sup.contacto}</p>}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onEdit(sup)}
                      className="p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-lg transition-colors cursor-pointer"
                      title="Editar datos del proveedor"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRequestDelete(sup)}
                      className="flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 px-2 py-1 rounded-lg transition-colors border border-rose-200 dark:border-rose-900/50 cursor-pointer"
                      title="Eliminar este proveedor"
                    >
                      <Trash2 className="w-3 h-3" />
                      Eliminar
                    </button>
                  </div>
                </div>

                {/* Details: phone, address, products */}
                <div className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  {sup.telefono && (
                    <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{sup.telefono}</span>
                    </div>
                  )}
                  {sup.direccion && (
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{sup.direccion}</span>
                    </div>
                  )}
                  {sup.productosPrincipales && (
                    <div className="mt-2 p-2 bg-slate-50 dark:bg-[#1c202c] rounded-xl border border-slate-100 dark:border-[#2d3448] text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-200 block mb-0.5">Insumos que surte:</span>
                      <span className="text-slate-600 dark:text-slate-300">{sup.productosPrincipales}</span>
                    </div>
                  )}
                  {sup.notas && (
                    <p className="text-[11px] text-slate-400 italic mt-1">"{sup.notas}"</p>
                  )}
                </div>
              </div>

              {/* Bottom: total purchased & action */}
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-[#292f42] flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">Total Comprado</span>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {currencyMode === 'USD' 
                      ? formatUSD(totalPurchasedUSD) 
                      : formatBs(totalPurchasedBs)}
                  </span>
                  <span className="text-[10px] text-slate-400 block">({supplierPurchases.length} compras)</span>
                </div>

                <button
                  type="button"
                  onClick={() => onNewExpenseForSupplier(sup)}
                  className="flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:text-amber-800 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 px-2.5 py-1.5 rounded-lg transition-colors border border-amber-200/60 dark:border-amber-800/40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Registrar Compra
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------
 * EXPENSE FORM MODAL
 * ------------------------------------------------------------------------- */
interface ExpenseFormModalProps {
  isOpen: boolean;
  initialExpense: ExpenseItem | null;
  defaultTasaDolar: number;
  suppliers: Supplier[];
  expenses?: ExpenseItem[];
  recipes?: Recipe[];
  onClose: () => void;
  onSave: (expense: ExpenseItem) => void;
  onQuickAddSupplier: () => void;
  onOpenSupplierManager?: () => void;
  onUpdateRecipesWithExpense?: (
    expense: ExpenseItem, 
    targetIngredientName: string
  ) => { affectedCount: number; affectedRecipeNames: string[]; unitCostFormatted: string };
  onNotifyRecipeUpdated?: (message: string) => void;
}

const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  isOpen,
  initialExpense,
  defaultTasaDolar,
  suppliers,
  expenses = [],
  recipes = [],
  onClose,
  onSave,
  onQuickAddSupplier,
  onOpenSupplierManager,
  onUpdateRecipesWithExpense,
  onNotifyRecipeUpdated,
}) => {
  const isEditing = Boolean(initialExpense && initialExpense.id);
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  const [fecha, setFecha] = useState(initialExpense?.fecha || getCaracasTodayDate());
  const [tipo, setTipo] = useState<ExpenseType>(initialExpense?.tipo || 'reabastecimiento');
  const [nombre, setNombre] = useState(initialExpense?.nombre || '');
  const [categoriaInsumo, setCategoriaInsumo] = useState<ExpenseCategory>(initialExpense?.categoriaInsumo || 'ingredientes');
  const [cantidad, setCantidad] = useState<string | number>(initialExpense?.cantidad ?? 1);
  const [unidad, setUnidad] = useState(initialExpense?.unidad || 'unidades');
  const [pesoOContenido, setPesoOContenido] = useState(initialExpense?.pesoOContenido || '');

  // Recipe cost sync options
  const knownIngredients = useMemo(() => getAllUniqueRecipeIngredients(recipes), [recipes]);
  const recipeIngredientsList = useMemo(() => {
    const fromPopular = POPULAR_BAKERY_INGREDIENTS.map((p) => p.nombre);
    return Array.from(new Set([...knownIngredients, ...fromPopular]));
  }, [knownIngredients]);

  const detectedIngredient = useMemo(() => {
    return detectRecipeIngredientForExpense(nombre, knownIngredients);
  }, [nombre, knownIngredients]);

  // Which recipe ingredient is currently selected in the dropdown
  const [selectedRecipeIng, setSelectedRecipeIng] = useState<string>(() => {
    if (initialExpense?.nombre) {
      const match = knownIngredients.find(
        (i) => normalizeText(i) === normalizeText(initialExpense.nombre)
      ) || recipeIngredientsList.find(
        (i) => normalizeText(i) === normalizeText(initialExpense.nombre)
      );
      return match || '__custom__';
    }
    return '';
  });

  const [actualizarEnRecetas, setActualizarEnRecetas] = useState<boolean>(
    initialExpense ? false : true
  );
  const [selectedTargetIngredient, setSelectedTargetIngredient] = useState<string>(
    detectedIngredient || (knownIngredients.length > 0 ? knownIngredients[0] : 'Azúcar blanca')
  );

  const handleSelectRecipeIngredient = (chosenIng: string) => {
    setSelectedRecipeIng(chosenIng);
    setFormError(null);

    if (chosenIng && chosenIng !== '__custom__') {
      setNombre(chosenIng);
      setSelectedTargetIngredient(chosenIng);
      setActualizarEnRecetas(true);
      setTipo('reabastecimiento');

      // Auto-populate sensible unit & content presets
      const norm = normalizeText(chosenIng);
      if (norm.includes('azucar') || norm.includes('harina')) {
        setCategoriaInsumo('ingredientes');
        if (!unidad || unidad === 'unidades') setUnidad('kg');
        if (!pesoOContenido) setPesoOContenido('1 kg');
      } else if (norm.includes('huevo')) {
        setCategoriaInsumo('ingredientes');
        if (!unidad || unidad === 'unidades') setUnidad('unidades');
        if (!pesoOContenido) setPesoOContenido('cartón (30 unidades)');
      } else if (norm.includes('mantequilla') || norm.includes('margarina')) {
        setCategoriaInsumo('ingredientes');
        if (!pesoOContenido) setPesoOContenido('500 g');
      } else if (norm.includes('pina')) {
        setCategoriaInsumo('ingredientes');
        if (!pesoOContenido) setPesoOContenido('rodajas');
      } else if (norm.includes('leche condensada') || norm.includes('leche evaporada')) {
        setCategoriaInsumo('ingredientes');
        if (!pesoOContenido) setPesoOContenido('lata 395g');
      } else if (norm.includes('cacao')) {
        setCategoriaInsumo('ingredientes');
        if (!pesoOContenido) setPesoOContenido('500 g');
      } else if (norm.includes('base')) {
        setCategoriaInsumo('empaques');
        if (!pesoOContenido) setPesoOContenido('24 cm');
      } else if (norm.includes('caja')) {
        setCategoriaInsumo('empaques');
      }
    } else if (chosenIng === '__custom__') {
      // Keep manual editing
    }
  };

  useEffect(() => {
    if (detectedIngredient) {
      setSelectedTargetIngredient(detectedIngredient);
    }
  }, [detectedIngredient]);
  
  // Financial values
  const [costoBs, setCostoBs] = useState(initialExpense?.costoBs || 0);
  const [tasaDolar, setTasaDolar] = useState(initialExpense?.tasaDolar || defaultTasaDolar || 804.81);
  const [costoUSD, setCostoUSD] = useState(initialExpense?.costoUSD || 0);

  // Supplier
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(initialExpense?.proveedorId || '');
  const [supplierCustomName, setSupplierCustomName] = useState<string>(initialExpense?.proveedor || '');
  const [metodoPago, setMetodoPago] = useState(initialExpense?.metodoPago || 'pagomovil');
  const [notas, setNotas] = useState(initialExpense?.notas || '');

  // Live rate status
  const [isFetchingRate, setIsFetchingRate] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);

  const modalUnitAnalysis = useMemo(() => {
    const qtyNum = Number(cantidad) || 0;
    const usdNum = Number(costoUSD) || 0;
    const bsNum = Number(costoBs) || 0;
    const rateNum = Number(tasaDolar) || 1;
    if (qtyNum <= 0 || (usdNum <= 0 && bsNum <= 0)) return null;
    return analyzeExpenseUnitCost({
      id: initialExpense?.id || 'preview',
      fecha,
      tipo,
      nombre: nombre.trim() || selectedTargetIngredient || 'Insumo',
      categoriaInsumo: categoriaInsumo || 'ingredientes',
      cantidad: qtyNum,
      unidad: unidad || 'unidades',
      pesoOContenido: pesoOContenido.trim(),
      costoBs: bsNum,
      tasaDolar: rateNum,
      costoUSD: usdNum,
      proveedor: supplierCustomName.trim(),
      metodoPago: metodoPago || 'pagomovil',
      createdAt: initialExpense?.createdAt || 0,
    });
  }, [
    initialExpense?.id,
    initialExpense?.createdAt,
    fecha,
    tipo,
    nombre,
    selectedTargetIngredient,
    categoriaInsumo,
    cantidad,
    unidad,
    pesoOContenido,
    costoBs,
    tasaDolar,
    costoUSD,
    supplierCustomName,
    metodoPago,
  ]);

  const supplierCheaperHint = useMemo(() => {
    if (!expenses || expenses.length === 0) return null;
    const productKey = normalizarProducto(nombre.trim());
    if (!productKey) return null;

    const selectedSupFromId =
      selectedSupplierId && selectedSupplierId !== 'custom'
        ? suppliers.find((s) => s.id === selectedSupplierId)?.nombre || ''
        : '';
    const effectiveSupplier = (supplierCustomName.trim() || selectedSupFromId).trim();
    if (!effectiveSupplier) return null;

    const supplierKey = effectiveSupplier
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!supplierKey) return null;

    const historicalExpenses = initialExpense?.id
      ? expenses.filter((e) => e.id !== initialExpense.id)
      : expenses;
    const compMap = compararPorProducto(historicalExpenses);
    const comparisons = compMap.get(productKey);
    if (!comparisons || comparisons.length === 0) return null;

    const best = comparisons[0];
    if (best.proveedorKey === supplierKey) return null;

    const currentSupplierEntry = comparisons.find((c) => c.proveedorKey === supplierKey);

    const qtyNum = Number(cantidad) || 0;
    const bsNum = Number(costoBs) || 0;
    const usdNum = Number(costoUSD) || 0;
    const rateNum = Number(tasaDolar) || 1;
    let typedUnitPriceBs: number | null = null;
    if (qtyNum > 0 && (bsNum > 0 || usdNum > 0)) {
      const previewPrice = precioUnitario({
        id: 'preview-hint',
        fecha,
        tipo,
        nombre: nombre.trim(),
        categoriaInsumo,
        cantidad: qtyNum,
        unidad: unidad || 'unidades',
        pesoOContenido: pesoOContenido.trim(),
        costoBs: bsNum,
        tasaDolar: rateNum,
        costoUSD: usdNum,
        proveedor: effectiveSupplier,
        createdAt: 0,
      });
      if (previewPrice && previewPrice.unidad === best.unidad) {
        typedUnitPriceBs = previewPrice.precioBs;
      }
    }

    const isKnownMoreExpensive =
      Boolean(currentSupplierEntry && best.precioUnit < currentSupplierEntry.precioUnit - 0.01) ||
      Boolean(typedUnitPriceBs !== null && best.precioUnit < typedUnitPriceBs - 0.01);

    if (!isKnownMoreExpensive) return null;

    const unit = best.unidad === 'litro' ? 'L' : best.unidad === 'unidad' ? 'u' : 'kg';
    const bestPriceLabel =
      best.precioUnitUSD > 0
        ? `$${best.precioUnitUSD >= 1 ? best.precioUnitUSD.toFixed(2) : best.precioUnitUSD.toFixed(3)}/${unit}`
        : `${formatBs(best.precioUnit)}/${unit}`;

    return {
      bestSupplier: best.proveedor,
      bestPriceLabel,
      bestPriceBs: best.precioUnit,
      bestDate: best.ultimaFecha,
      unit,
    };
  }, [
    expenses,
    nombre,
    selectedSupplierId,
    supplierCustomName,
    suppliers,
    initialExpense?.id,
    cantidad,
    costoBs,
    costoUSD,
    tasaDolar,
    fecha,
    tipo,
    categoriaInsumo,
    unidad,
    pesoOContenido,
  ]);

  useEffect(() => {
    if (isOpen && scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [isOpen, initialExpense?.id]);

  // When costoBs or tasaDolar changes, auto-calculate costoUSD
  const handleBsChange = (newBs: number) => {
    setCostoBs(newBs);
    setFormError(null);
    if (tasaDolar > 0) {
      const calcUSD = Number((newBs / tasaDolar).toFixed(2));
      setCostoUSD(calcUSD);
    }
  };

  // When costoUSD changes, auto-calculate costoBs
  const handleUSDChange = (newUSD: number) => {
    setCostoUSD(newUSD);
    setFormError(null);
    if (tasaDolar > 0) {
      const calcBs = Number((newUSD * tasaDolar).toFixed(2));
      setCostoBs(calcBs);
    }
  };

  // When tasaDolar changes, recalculate USD from Bs
  const handleTasaChange = (newTasa: number) => {
    setTasaDolar(newTasa);
    if (newTasa > 0 && costoBs > 0) {
      const calcUSD = Number((costoBs / newTasa).toFixed(2));
      setCostoUSD(calcUSD);
    }
  };

  // Sync when selecting registered supplier
  const handleSupplierSelect = (id: string) => {
    setSelectedSupplierId(id);
    if (id === 'custom' || id === '') {
      // keep current custom name
    } else {
      const sup = suppliers.find((s) => s.id === id);
      if (sup) {
        setSupplierCustomName(sup.nombre);
      }
    }
  };

  // Quick preset buttons for common bakery ingredients & equipment
  const applyPreset = (preset: {
    nombre: string;
    tipo: ExpenseType;
    cat: ExpenseCategory;
    unidad: string;
    peso: string;
  }) => {
    setNombre(preset.nombre);
    setTipo(preset.tipo);
    setCategoriaInsumo(preset.cat);
    setUnidad(preset.unidad);
    setPesoOContenido(preset.peso);
    setFormError(null);
  };

  // Quick refresh rate
  const fetchLiveRate = async () => {
    setIsFetchingRate(true);
    try {
      const res = await fetchCurrentDolarVzlaRate();
      if (res && res.usd && res.usd > 0) {
        handleTasaChange(res.usd);
      }
    } finally {
      setIsFetchingRate(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!nombre.trim()) {
      setFormError('Por favor ingrese el nombre del insumo o compra.');
      return;
    }
    if (costoBs <= 0 && costoUSD <= 0) {
      setFormError('Por favor ingrese el costo en Bolívares o en Dólares.');
      return;
    }

    const parsedQty = Number(cantidad) || 1;
    const normExpName = normalizeText(nombre);
    const normExpUnit = normalizeText(unidad);
    const isEggWithRedundantCarton =
      (normExpName.includes('huevo') || normExpName.includes('huevos')) &&
      (normExpUnit === 'carton30' || normExpUnit === 'carton') &&
      parsedQty >= 6;
    const normalizedUnidad = isEggWithRedundantCarton ? 'unidades' : (unidad || 'unidades');
    const normalizedPeso = isEggWithRedundantCarton && !pesoOContenido.trim()
      ? (parsedQty === 30 ? 'cartón (30 unidades)' : `${parsedQty} unidades`)
      : pesoOContenido.trim();

    const payload: ExpenseItem = {
      id: initialExpense?.id || `exp-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      fecha,
      tipo,
      nombre: nombre.trim(),
      categoriaInsumo: categoriaInsumo || 'ingredientes',
      cantidad: parsedQty,
      unidad: normalizedUnidad,
      pesoOContenido: normalizedPeso,
      costoBs: Number(costoBs) || 0,
      tasaDolar: Number(tasaDolar) || 1,
      costoUSD: Number(costoUSD) || 0,
      proveedor: supplierCustomName.trim(),
      proveedorId: selectedSupplierId && selectedSupplierId !== 'custom' ? selectedSupplierId : '',
      metodoPago: metodoPago || 'pagomovil',
      notas: notas.trim(),
      createdAt: initialExpense?.createdAt || Date.now(),
    };

    onSave(payload);

    if (actualizarEnRecetas && selectedTargetIngredient && onUpdateRecipesWithExpense) {
      const res = onUpdateRecipesWithExpense(payload, selectedTargetIngredient);
      if (res && res.affectedCount > 0 && onNotifyRecipeUpdated) {
        onNotifyRecipeUpdated(
          `🎉 ¡${res.affectedCount} ${res.affectedCount === 1 ? 'receta actualizada' : 'recetas actualizadas'} (${res.affectedRecipeNames.join(', ')}) con el nuevo precio de ${selectedTargetIngredient} (${res.unitCostFormatted})!`
        );
      }
    }
  };

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overscroll-contain"
      onClick={(e) => e.stopPropagation()}
    >
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-2xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 dark:border-[#292f42] overflow-hidden focus:outline-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-[#292f42] bg-white dark:bg-[#151821] shrink-0">
          <div>
            <h3 id={titleId} className="text-base font-bold text-slate-900 dark:text-white">
              {isEditing ? 'Editar Gasto / Insumo' : 'Registrar Nuevo Gasto o Insumo'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cálculo automático de costo en Bolívares y Dólares a tasa oficial
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-[#252b3d] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Dedicated Scrollable Form Body */}
        <div
          ref={scrollBodyRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {/* Form Body */}
          <form id="expense-modal-form" onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-5">
          {formError && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-200 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Quick Presets Bar: Insumos de tus Recetas */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <ChefHat className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                Insumos de tus Recetas (Clic para autocompletar directo):
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-800/40 max-h-24 overflow-y-auto">
              {(knownIngredients.length > 0 ? knownIngredients : POPULAR_BAKERY_INGREDIENTS.map(p => p.nombre)).map((ing) => {
                const isSelected = selectedRecipeIng === ing || nombre.toLowerCase() === ing.toLowerCase();
                return (
                  <button
                    key={ing}
                    type="button"
                    onClick={() => handleSelectRecipeIngredient(ing)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 cursor-pointer ${
                      isSelected
                        ? 'bg-amber-600 text-white dark:bg-[#F8801D] dark:text-slate-950 shadow-xs ring-2 ring-amber-400'
                        : 'bg-white dark:bg-[#1a1e2b] text-slate-700 dark:text-slate-200 hover:bg-amber-100 dark:hover:bg-amber-950/60 hover:text-amber-800 dark:hover:text-amber-300 border border-slate-200 dark:border-[#2d3448]'
                    }`}
                  >
                    <span>{isSelected ? '✓' : '+'} {ing}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => applyPreset({ nombre: 'Molde de Torta de Aluminio', tipo: 'inversion', cat: 'equipamiento', unidad: 'pieza', peso: 'Diámetro 24cm' })}
                className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 rounded-lg text-xs font-medium border border-emerald-200/60 dark:border-emerald-800/50 transition-colors cursor-pointer"
              >
                + Moldes (Inversión)
              </button>
              <button
                type="button"
                onClick={() => applyPreset({ nombre: 'Bombona de Gas 10kg', tipo: 'operativo', cat: 'servicios', unidad: 'unidades', peso: '10 kg' })}
                className="px-2.5 py-1 bg-purple-50 dark:bg-purple-950/60 hover:bg-purple-100 dark:hover:bg-purple-900/60 text-purple-800 dark:text-purple-200 rounded-lg text-xs font-medium border border-purple-200/60 dark:border-purple-800/50 transition-colors cursor-pointer"
              >
                + Gas para Horno
              </button>
            </div>
          </div>

          {/* Classification: Tipo de Gasto */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setTipo('reabastecimiento')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                tipo === 'reabastecimiento'
                  ? 'border-2 border-amber-500 bg-amber-500/15 dark:bg-amber-950/80 text-amber-950 dark:text-amber-100 ring-2 ring-amber-500/40 shadow-xs'
                  : 'border border-slate-200 dark:border-[#2d3448] bg-white dark:bg-[#1a1e2b] hover:bg-slate-50 dark:hover:bg-[#222736] text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <ShoppingBag className={`w-4 h-4 ${tipo === 'reabastecimiento' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`} />
                <span className={tipo === 'reabastecimiento' ? 'text-amber-950 dark:text-amber-100' : 'text-slate-800 dark:text-slate-200'}>
                  Reabastecimiento
                </span>
              </div>
              <p className={`text-[11px] mt-1 ${tipo === 'reabastecimiento' ? 'text-amber-800 dark:text-amber-300 font-medium' : 'text-slate-500 dark:text-slate-400'}`}>
                Materia prima recurrente (harina, azúcar, bases, empaques).
              </p>
            </button>

            <button
              type="button"
              onClick={() => setTipo('inversion')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                tipo === 'inversion'
                  ? 'border-2 border-emerald-500 bg-emerald-500/15 dark:bg-emerald-950/80 text-emerald-950 dark:text-emerald-100 ring-2 ring-emerald-500/40 shadow-xs'
                  : 'border border-slate-200 dark:border-[#2d3448] bg-white dark:bg-[#1a1e2b] hover:bg-slate-50 dark:hover:bg-[#222736] text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <Wrench className={`w-4 h-4 ${tipo === 'inversion' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`} />
                <span className={tipo === 'inversion' ? 'text-emerald-950 dark:text-emerald-100' : 'text-slate-800 dark:text-slate-200'}>
                  Inversión Única
                </span>
              </div>
              <p className={`text-[11px] mt-1 ${tipo === 'inversion' ? 'text-emerald-800 dark:text-emerald-300 font-medium' : 'text-slate-500 dark:text-slate-400'}`}>
                Moldes, aros, batidoras. Se descuenta de la ganancia limpia.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setTipo('operativo')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                tipo === 'operativo'
                  ? 'border-2 border-purple-500 bg-purple-500/15 dark:bg-purple-950/80 text-purple-950 dark:text-purple-100 ring-2 ring-purple-500/40 shadow-xs'
                  : 'border border-slate-200 dark:border-[#2d3448] bg-white dark:bg-[#1a1e2b] hover:bg-slate-50 dark:hover:bg-[#222736] text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <Flame className={`w-4 h-4 ${tipo === 'operativo' ? 'text-purple-600 dark:text-purple-400' : 'text-slate-400'}`} />
                <span className={tipo === 'operativo' ? 'text-purple-950 dark:text-purple-100' : 'text-slate-800 dark:text-slate-200'}>
                  Gasto Operativo
                </span>
              </div>
              <p className={`text-[11px] mt-1 ${tipo === 'operativo' ? 'text-purple-800 dark:text-purple-300 font-medium' : 'text-slate-500 dark:text-slate-400'}`}>
                Servicios del taller (luz, gas de hornos, transporte).
              </p>
            </button>
          </div>

          {/* Form Fields: Insumo, Fecha, Categoría */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                  Nombre del Insumo / Producto *
                </label>
                <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/80 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-800/60 flex items-center gap-1 shadow-2xs">
                  <ChefHat className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                  Menú de tus Recetas
                </span>
              </div>

              {/* Menú desplegable con los ingredientes de las recetas */}
              <select
                value={selectedRecipeIng}
                onChange={(e) => handleSelectRecipeIngredient(e.target.value)}
                className="w-full px-3 py-2 bg-amber-50/70 dark:bg-[#1c2130] border-2 border-amber-400/80 dark:border-amber-600/70 text-slate-900 dark:text-white rounded-xl text-xs font-bold focus:ring-2 focus:ring-amber-500 outline-none cursor-pointer"
              >
                <option value="">-- Selecciona el ingrediente de tu receta --</option>
                {knownIngredients.length > 0 && (
                  <optgroup label="Ingredientes en tus Recetas">
                    {knownIngredients.map((ing) => (
                      <option key={ing} value={ing}>
                        🧁 {ing}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Otros Insumos Reposteros Frecuentes">
                  {POPULAR_BAKERY_INGREDIENTS.filter((p) => !knownIngredients.includes(p.nombre)).map((p) => (
                    <option key={p.nombre} value={p.nombre}>
                      ✨ {p.nombre}
                    </option>
                  ))}
                </optgroup>
                <option value="__custom__">✏️ Otro insumo o marca (Escribir nombre manual...)</option>
              </select>

              {/* Campo de texto para ver o personalizar el nombre del producto */}
              <div className="relative">
                <input
                  type="text"
                  required
                  placeholder="ej: Azúcar Blanca, Margarina Mavesa, Harina..."
                  value={nombre}
                  onChange={(e) => {
                    setNombre(e.target.value);
                    setFormError(null);
                    if (selectedRecipeIng !== '__custom__' && e.target.value !== selectedRecipeIng) {
                      setSelectedRecipeIng('__custom__');
                    }
                  }}
                  className="w-full pl-3 pr-24 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs font-medium focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
                />
                {selectedRecipeIng && selectedRecipeIng !== '__custom__' && (
                  <span className="absolute right-2 top-1.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/70 px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-800/60 flex items-center gap-1">
                    <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                    Vinculado
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Fecha de Compra
              </label>
              <input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
              />
            </div>
          </div>

          {/* Cantidad, Unidad, Peso/Contenido */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Cantidad Comprada
              </label>
              <input
                type="number"
                min="0.01"
                step="any"
                placeholder="1"
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                onFocus={(e) => e.target.select()}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Unidad de Medida
              </label>
              <select
                value={unidad}
                onChange={(e) => setUnidad(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
              >
                <option value="unidades">Unidades (Piezas)</option>
                <option value="carton30">Cartón (30 huevos)</option>
                <option value="bulto">Bulto (Saco)</option>
                <option value="kg">Kilogramos (kg)</option>
                <option value="gramos">Gramos (g)</option>
                <option value="litros">Litros / Galón</option>
                <option value="caja">Caja / Paquete</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Peso / Contenido Específico
              </label>
              <input
                type="text"
                placeholder="ej: 50 kg, 24 cm, 100 piezas"
                value={pesoOContenido}
                onChange={(e) => setPesoOContenido(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
              />
            </div>
          </div>

          {/* Financial Calculation Box: Bs, Tasa Dólar, USD */}
          <div className="bg-amber-50/60 dark:bg-[#1b1913] border border-amber-200 dark:border-amber-800/50 p-4 rounded-2xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <DollarSign className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                Cálculo de Costo & Conversión en Bolívares / Dólares
              </span>
              <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                Tasa Dólar DolarVZLA (BCV)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Costo en Bs. */}
              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1">
                  Precio Total en Bs. (Pagado) *
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={costoBs || ''}
                    onChange={(e) => handleBsChange(parseFloat(e.target.value) || 0)}
                    className="w-full pl-3 pr-8 py-2 bg-white dark:bg-[#0f121a] border border-amber-300 dark:border-amber-700/60 rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 outline-none"
                  />
                  <span className="absolute right-2.5 top-2 text-xs font-bold text-slate-400">
                    Bs.
                  </span>
                </div>
              </div>

              {/* Tasa Dólar */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Tasa Dólar (Bs/$)
                  </label>
                  <button
                    type="button"
                    onClick={fetchLiveRate}
                    disabled={isFetchingRate}
                    className="text-[10px] text-amber-800 dark:text-amber-300 hover:underline flex items-center gap-0.5 font-medium cursor-pointer"
                  >
                    <RefreshCw className={`w-2.5 h-2.5 ${isFetchingRate ? 'animate-spin' : ''}`} />
                    Actualizar
                  </button>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={tasaDolar || ''}
                    onChange={(e) => handleTasaChange(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 bg-white dark:bg-[#0f121a] border border-amber-300 dark:border-amber-700/60 rounded-xl text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 outline-none"
                  />
                </div>
              </div>

              {/* Costo Calculado en USD */}
              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1">
                  Calculado en Dólares ($ USD)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={costoUSD || ''}
                    onChange={(e) => handleUSDChange(parseFloat(e.target.value) || 0)}
                    className="w-full pl-6 pr-3 py-2 bg-white dark:bg-[#0f121a] border border-amber-300 dark:border-amber-700/60 rounded-xl text-xs font-bold text-amber-900 dark:text-amber-300 focus:ring-2 focus:ring-amber-500 outline-none"
                  />
                  <span className="absolute left-2.5 top-2 text-xs font-bold text-amber-700 dark:text-amber-400">
                    $
                  </span>
                </div>
              </div>
            </div>

            <p className="text-[11px] text-amber-800/90 dark:text-amber-300/80">
              💡 Ingresa el monto en Bolívares y se calculará automáticamente el equivalente en Dólares a la tasa especificada (ej. 804.81 Bs/$).
            </p>

            {Number(cantidad) > 0 && (Number(costoUSD) > 0 || Number(costoBs) > 0) && (
              <div className="mt-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/50 flex flex-wrap items-center justify-between gap-1 text-xs">
                <span className="text-amber-800 dark:text-amber-300 font-medium">
                  Precio unitario calculado ({cantidad} {unidad || 'unidades'}):
                </span>
                <span className="font-extrabold text-amber-950 dark:text-amber-100">
                  {modalUnitAnalysis ? (
                    <>
                      <span>
                        {modalUnitAnalysis.unitReferenceCostUSD < 0.01
                          ? `$${modalUnitAnalysis.unitReferenceCostUSD.toFixed(3)}`
                          : formatUSD(modalUnitAnalysis.unitReferenceCostUSD)}{' '}
                        / {modalUnitAnalysis.unitReferenceLabel}
                      </span>
                      {Number(tasaDolar) > 0 && (
                        <>
                          <span className="mx-1 text-amber-400">•</span>
                          <span>
                            {formatBs(modalUnitAnalysis.unitReferenceCostUSD * Number(tasaDolar))} /{' '}
                            {modalUnitAnalysis.unitReferenceLabel}
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {Number(costoUSD) > 0 && (
                        <span>
                          {(Number(costoUSD) / Number(cantidad)) < 0.01
                            ? `$${(Number(costoUSD) / Number(cantidad)).toFixed(3)}`
                            : formatUSD(Number(costoUSD) / Number(cantidad))}{' '}
                          C/U
                        </span>
                      )}
                      {Number(costoBs) > 0 && Number(costoUSD) > 0 && <span className="mx-1 text-amber-400">•</span>}
                      {Number(costoBs) > 0 && (
                        <span>{formatBs(Number(costoBs) / Number(cantidad))} C/U</span>
                      )}
                    </>
                  )}
                </span>
              </div>
            )}
          </div>

          {/* Proveedor Selector & Método de Pago */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Proveedor
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onQuickAddSupplier}
                    className="text-[10px] text-amber-700 dark:text-amber-400 hover:underline flex items-center gap-0.5 font-semibold cursor-pointer"
                  >
                    <Plus className="w-2.5 h-2.5" />
                    Nuevo
                  </button>
                  {onOpenSupplierManager && suppliers.length > 0 && (
                    <>
                      <span className="text-slate-300 dark:text-slate-600">|</span>
                      <button
                        type="button"
                        onClick={onOpenSupplierManager}
                        className="text-[10px] text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-0.5 font-semibold cursor-pointer"
                        title="Gestionar o eliminar proveedores existentes"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                        Eliminar proveedores
                      </button>
                    </>
                  )}
                </div>
              </div>

              {suppliers.length > 0 ? (
                <div className="space-y-2">
                  <select
                    value={selectedSupplierId}
                    onChange={(e) => handleSupplierSelect(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
                  >
                    <option value="">-- Seleccionar de mis proveedores ({suppliers.length}) --</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nombre}
                      </option>
                    ))}
                    <option value="custom">Otro (Escribir nombre manual)</option>
                  </select>

                  {(!selectedSupplierId || selectedSupplierId === 'custom') && (
                    <input
                      type="text"
                      placeholder="Nombre del proveedor o negocio"
                      value={supplierCustomName}
                      onChange={(e) => setSupplierCustomName(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
                    />
                  )}
                </div>
              ) : (
                <input
                  type="text"
                  placeholder="Nombre del proveedor (ej: Distribuidora Ejemplo)"
                  value={supplierCustomName}
                  onChange={(e) => setSupplierCustomName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Método de Pago
              </label>
              <select
                value={metodoPago}
                onChange={(e) => setMetodoPago(e.target.value as any)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
              >
                <option value="pagomovil">Pago Móvil (Bs.)</option>
                <option value="transferencia">Transferencia Bancaria (Bs.)</option>
                <option value="efectivo_bs">Efectivo en Bolívares</option>
                <option value="divisas_usd">Divisas en Efectivo ($ USD)</option>
                <option value="binance_zelle">Zelle / Binance / Zinli</option>
              </select>
            </div>
          </div>

          {supplierCheaperHint && (
            <div
              role="status"
              aria-live="polite"
              className="px-3 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/45 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2"
            >
              <span>
                💡 Este insumo te salió más barato en{' '}
                <strong className="font-bold">{supplierCheaperHint.bestSupplier}</strong>{' '}
                <span className="font-mono tabular-nums">
                  ({supplierCheaperHint.bestPriceLabel})
                </span>{' '}
                la última vez
              </span>
              {supplierCheaperHint.bestDate && (
                <span className="text-[11px] text-emerald-700/80 dark:text-emerald-300/75 font-mono tabular-nums shrink-0">
                  {supplierCheaperHint.bestDate}
                </span>
              )}
            </div>
          )}

          {/* Actualizar en Recetario y Costos Card */}
          <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/40 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={actualizarEnRecetas}
                  onChange={(e) => setActualizarEnRecetas(e.target.checked)}
                  className="w-4 h-4 mt-0.5 text-amber-600 rounded-md border-amber-300 focus:ring-amber-500 cursor-pointer shrink-0"
                />
                <div className="min-w-0">
                  <span className="text-xs font-bold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                    <ChefHat className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    ⚡ Actualizar precio en Recetario y Costos
                  </span>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                    Actualiza el costo de las recetas que lleven este ingrediente al precio unitario de esta compra ({modalUnitAnalysis ? `$${modalUnitAnalysis.unitReferenceCostUSD.toFixed(2)} / ${modalUnitAnalysis.unitReferenceLabel}` : Number(cantidad) > 0 && Number(costoUSD) > 0 ? `$${(Number(costoUSD) / Number(cantidad)).toFixed(2)} c/u` : 'calculado'}).
                  </p>
                </div>
              </label>
              <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-200/80 dark:bg-amber-900/60 px-2 py-0.5 rounded-md shrink-0">
                Tu Elección
              </span>
            </div>

            {actualizarEnRecetas && (
              <div className="pt-2 border-t border-amber-200/70 dark:border-amber-800/40 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <span>Vincular con ingrediente:</span>
                    {detectedIngredient && (
                      <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800/40 flex items-center gap-1">
                        <Sparkles className="w-2.5 h-2.5" />
                        Detectado
                      </span>
                    )}
                  </label>

                  <select
                    value={selectedTargetIngredient}
                    onChange={(e) => setSelectedTargetIngredient(e.target.value)}
                    className="px-2.5 py-1.5 bg-white dark:bg-[#0f121a] border border-amber-300 dark:border-amber-700/60 rounded-lg text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    {knownIngredients.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                    {!knownIngredients.includes(selectedTargetIngredient) && selectedTargetIngredient && (
                      <option value={selectedTargetIngredient}>{selectedTargetIngredient}</option>
                    )}
                  </select>
                </div>

                {Number(cantidad) > 0 && Number(costoUSD) > 0 && (
                  <div className="p-2 rounded-lg bg-white/80 dark:bg-[#0f121a]/80 border border-amber-200 dark:border-amber-800/40 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <span className="text-slate-600 dark:text-slate-400">
                      Cálculo: ${Number(costoUSD).toFixed(2)} ÷ {cantidad} {unidad || 'unidades'} =
                    </span>
                    <span className="font-extrabold text-amber-700 dark:text-amber-300 text-xs">
                      ${(Number(costoUSD) / Number(cantidad)).toFixed(2)} c/u para {selectedTargetIngredient}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Notas */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Notas Adicionales
            </label>
            <textarea
              rows={2}
              placeholder="Detalles de la compra, calidad, lote..."
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
            />
          </div>

          </form>
        </div>

        {/* Fixed Modal Footer */}
        <div className="shrink-0 px-5 py-3.5 bg-slate-50 dark:bg-[#151821] border-t border-slate-100 dark:border-[#292f42] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="expense-modal-form"
            className="btn-primary px-5 py-2 text-xs rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {isEditing ? 'Guardar Cambios' : 'Registrar Compra'}
          </button>
        </div>
      </motion.div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};

/* -------------------------------------------------------------------------
 * UPDATE RECIPE PRICE MODAL
 * ------------------------------------------------------------------------- */
interface UpdateRecipePriceModalProps {
  isOpen: boolean;
  expense: ExpenseItem;
  recipes: Recipe[];
  onClose: () => void;
  onConfirm: (targetIngredientName: string) => void;
}

export const UpdateRecipePriceModal: React.FC<UpdateRecipePriceModalProps> = ({
  isOpen,
  expense,
  recipes,
  onClose,
  onConfirm,
}) => {
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  // Extract all known ingredients from current recipes
  const knownIngredients = useMemo(() => getAllUniqueRecipeIngredients(recipes), [recipes]);

  // Auto-detect best match from expense name
  const detectedIngredient = useMemo(
    () => detectRecipeIngredientForExpense(expense?.nombre || '', knownIngredients),
    [expense?.nombre, knownIngredients]
  );

  const [selectedIngredient, setSelectedIngredient] = useState<string>(
    detectedIngredient || (knownIngredients.length > 0 ? knownIngredients[0] : 'Azúcar blanca')
  );
  const [customIngredient, setCustomIngredient] = useState<string>('');
  const [isCustomMode, setIsCustomMode] = useState<boolean>(!detectedIngredient && knownIngredients.length === 0);

  // Unit cost calculation (always per 1 kg, 1 L, or 1 unit — never bulk total)
  const totalUSD = expense
    ? (expense.costoUSD > 0 ? expense.costoUSD : (expense.tasaDolar > 0 ? expense.costoBs / expense.tasaDolar : 0))
    : 0;
  const qty = expense && expense.cantidad > 0 ? expense.cantidad : 1;
  const fallbackUnitUSD = totalUSD / qty;

  const analysis = useMemo(() => (expense ? analyzeExpenseUnitCost(expense) : null), [expense]);
  const unitRefUSD = analysis ? analysis.unitReferenceCostUSD : fallbackUnitUSD;
  const unitRefLabel = analysis ? analysis.unitReferenceLabel : 'unidad';

  const unitCostDisplay = analysis?.baseUnit === 'g'
    ? `$${unitRefUSD.toFixed(2)} / kg`
    : analysis?.baseUnit === 'ml'
    ? `$${unitRefUSD.toFixed(2)} / L`
    : `$${unitRefUSD.toFixed(2)} c/u`;

  // Find affected recipes based on selected ingredient
  const effectiveTarget = isCustomMode ? customIngredient.trim() : selectedIngredient;

  const affectedRecipes = useMemo(() => {
    if (!effectiveTarget) return [];
    return recipes.filter((r) =>
      r.ingredientes.some((ing) => doesIngredientMatchTarget(ing.nombreInsumo, effectiveTarget))
    );
  }, [recipes, effectiveTarget]);

  if (!isOpen || !expense) return null;

  const handleUpdate = () => {
    if (!effectiveTarget) return;
    onConfirm(effectiveTarget);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain flex items-start justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/60 backdrop-blur-xs">
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-lg w-full p-4 sm:p-6 my-auto shadow-2xl border border-slate-200 dark:border-[#292f42] focus:outline-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-[#292f42]">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60">
              <ChefHat className="w-5 h-5" />
            </span>
            <div>
              <h3 id={titleId} className="text-base font-bold text-slate-900 dark:text-white">
                Actualizar en Recetario y Costos
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Aplica este costo de compra a tus recetas de pastelería
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-[#252b3d] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Expense Summary Card */}
        <div className="my-4 p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                Insumo Registrado
              </span>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {expense.nombre}
              </h4>
              <span className="text-xs text-slate-600 dark:text-slate-300">
                Comprado: <strong>{expense.cantidad} {expense.unidad || 'unidades'}</strong> {expense.pesoOContenido ? `(${expense.pesoOContenido})` : ''}
              </span>
            </div>
            <div className="text-right">
              <span className="text-xs font-bold text-slate-900 dark:text-white block">
                {formatUSD(totalUSD)}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {formatBs(expense.costoBs)}
              </span>
            </div>
          </div>

          {/* Unit calculation pill */}
          <div className="pt-2 border-t border-amber-200/70 dark:border-amber-800/40 flex items-center justify-between text-xs">
            <span className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1">
              <Calculator className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Precio unitario calculado:
            </span>
            <span className="font-extrabold text-amber-800 dark:text-amber-300 text-sm">
              {unitCostDisplay}
            </span>
          </div>
          <p className="text-[10px] text-amber-800/80 dark:text-amber-300/80">
            Se aplicará el precio unitario de <strong>${unitRefUSD.toFixed(2)} por 1 {unitRefLabel}</strong>{analysis?.descripcionCompra ? ` (${analysis.descripcionCompra})` : ` (calculado desde ${formatUSD(totalUSD)} ÷ ${expense.cantidad} ${expense.unidad || 'unidades'})`}.
          </p>
        </div>

        {/* Target Ingredient Selection */}
        <div className="space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                Ingrediente a Vincular en las Recetas
              </label>
              {detectedIngredient && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800/50">
                  <Sparkles className="w-2.5 h-2.5" />
                  Detectado automáticamente
                </span>
              )}
            </div>

            {!isCustomMode ? (
              <div className="space-y-2">
                <select
                  value={selectedIngredient}
                  onChange={(e) => {
                    if (e.target.value === '__custom__') {
                      setIsCustomMode(true);
                    } else {
                      setSelectedIngredient(e.target.value);
                    }
                  }}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs font-semibold focus:ring-2 focus:ring-amber-500 outline-none"
                >
                  {knownIngredients.map((ing) => (
                    <option key={ing} value={ing}>
                      {ing}
                    </option>
                  ))}
                  <option value="__custom__">+ Otro ingrediente (Escribir nombre manual)</option>
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <input
                  type="text"
                  placeholder="ej: Azúcar blanca, Margarina, Huevos"
                  value={customIngredient}
                  onChange={(e) => setCustomIngredient(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs font-semibold focus:ring-2 focus:ring-amber-500 outline-none"
                  autoFocus
                />
                {knownIngredients.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsCustomMode(false)}
                    className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    ← Elegir de la lista de ingredientes conocidos ({knownIngredients.length})
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Affected Recipes Preview */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1a1e2b] border border-slate-200 dark:border-[#2d3448] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Recetas que se actualizarán:
              </span>
              <span className={`font-bold px-2 py-0.5 rounded-md text-[11px] ${
                affectedRecipes.length > 0
                  ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                  : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
              }`}>
                {affectedRecipes.length} {affectedRecipes.length === 1 ? 'receta' : 'recetas'}
              </span>
            </div>

            {affectedRecipes.length > 0 ? (
              <ul className="divide-y divide-slate-200/60 dark:divide-slate-700/60 text-xs text-slate-800 dark:text-slate-200">
                {affectedRecipes.map((r) => {
                  const matchingIng = r.ingredientes.find((i) =>
                    doesIngredientMatchTarget(i.nombreInsumo, effectiveTarget)
                  );
                  const prevUnitRef = matchingIng ? getNormalizedIngredientUnitRef(matchingIng) : null;
                  return (
                    <li key={r.id} className="py-2 flex items-center justify-between">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white block">{r.nombre}</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Usa {matchingIng?.cantidadConsumo} {matchingIng?.unidadConsumo} de {matchingIng?.nombreInsumo}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[11px] text-slate-400 block line-through">
                          ${prevUnitRef && prevUnitRef.unitReferenceCostUSD > 0 ? `${prevUnitRef.unitReferenceCostUSD.toFixed(2)} / ${prevUnitRef.unitReferenceLabel}` : '0.00'}
                        </span>
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                          → ${unitRefUSD.toFixed(2)} / {unitRefLabel}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                Ninguna receta actual contiene "{effectiveTarget}". Si continúas, cuando crees una receta con este ingrediente tomará este precio.
              </p>
            )}
          </div>
        </div>

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 mt-4 border-t border-slate-100 dark:border-[#292f42]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleUpdate}
            disabled={!effectiveTarget}
            className="px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <ChefHat className="w-4 h-4" />
            <span>
              Actualizar {affectedRecipes.length > 0 ? `en ${affectedRecipes.length} Recetas` : 'en Recetario'}
            </span>
          </button>
        </div>
      </motion.div>
    </div>
  );
};

/* -------------------------------------------------------------------------
 * SUPPLIER FORM MODAL
 * ------------------------------------------------------------------------- */
interface SupplierFormModalProps {
  isOpen: boolean;
  initialSupplier: Supplier | null;
  onClose: () => void;
  onSave: (supplier: Supplier) => void;
  onRequestDelete?: (supplier: Supplier) => void;
}

const SupplierFormModal: React.FC<SupplierFormModalProps> = ({
  isOpen,
  initialSupplier,
  onClose,
  onSave,
  onRequestDelete,
}) => {
  const isEditing = Boolean(initialSupplier && initialSupplier.id);
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  const [nombre, setNombre] = useState(initialSupplier?.nombre || '');
  const [telefono, setTelefono] = useState(initialSupplier?.telefono || '');
  const [contacto, setContacto] = useState(initialSupplier?.contacto || '');
  const [direccion, setDireccion] = useState(initialSupplier?.direccion || '');
  const [productosPrincipales, setProductosPrincipales] = useState(initialSupplier?.productosPrincipales || '');
  const [notas, setNotas] = useState(initialSupplier?.notas || '');
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!nombre.trim()) {
      setFormError('Por favor ingrese el nombre del proveedor.');
      return;
    }

    const payload: Supplier = {
      id: initialSupplier?.id || `supp-${Date.now()}`,
      nombre: nombre.trim(),
      telefono: telefono.trim(),
      contacto: contacto.trim(),
      direccion: direccion.trim(),
      productosPrincipales: productosPrincipales.trim(),
      notas: notas.trim(),
      createdAt: initialSupplier?.createdAt || Date.now(),
    };

    onSave(payload);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain flex items-start justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/60 backdrop-blur-xs">
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-lg w-full my-auto shadow-2xl border border-slate-200 dark:border-[#292f42] focus:outline-hidden"
      >
        <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-[#292f42] sticky top-0 bg-white dark:bg-[#151821] z-10">
          <div>
            <h3 id={titleId} className="text-base font-bold text-slate-900 dark:text-white">
              {isEditing ? 'Editar Proveedor' : 'Registrar Proveedor'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Directorio de distribuidores para compras de repostería
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-[#252b3d] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {formError && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-200 text-xs rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Nombre de la Empresa o Proveedor *
            </label>
            <input
              type="text"
              required
              placeholder="ej: Distribuidora Ejemplo C.A."
              value={nombre}
              onChange={(e) => {
                setNombre(e.target.value);
                setFormError(null);
              }}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Teléfono / WhatsApp
              </label>
              <input
                type="text"
                placeholder="ej: 0414-1234567"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Persona de Contacto
              </label>
              <input
                type="text"
                placeholder="ej: Lic. Carlos Pérez"
                value={contacto}
                onChange={(e) => setContacto(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Dirección / Local / Galpón
            </label>
            <input
              type="text"
              placeholder="ej: Calle Miranda con Bolívar, Galpón 4"
              value={direccion}
              onChange={(e) => setDireccion(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Insumos o Productos Principales
            </label>
            <input
              type="text"
              placeholder="ej: Harina leudante, Bases doradas de 24cm, Cajas de acetato"
              value={productosPrincipales}
              onChange={(e) => setProductosPrincipales(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Notas / Horarios / Condiciones
            </label>
            <textarea
              rows={2}
              placeholder="ej: Tasa BCV oficial, delivery gratis por compras mayores a 30$"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-amber-500 focus:bg-white dark:focus:bg-[#0f121a] outline-none"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-[#292f42]">
            {isEditing && onRequestDelete && initialSupplier ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestDelete(initialSupplier);
                }}
                className="px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors border border-rose-200 dark:border-rose-900/50 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Proveedor
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="btn-primary px-5 py-2 text-xs rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isEditing ? 'Guardar Cambios' : 'Registrar Proveedor'}
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  );
};
