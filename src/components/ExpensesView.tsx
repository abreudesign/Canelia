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
  Check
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
  Supplier 
} from '../types';
import { formatBs, formatPercent, formatUSD, getCaracasTodayDate, MONTH_NAMES_ES } from '../utils/calculations';
import { calculateMonthCashFlow, getPreviousMonth } from '../utils/cashFlowEngine';
import { fetchCurrentDolarVzlaRate } from '../utils/dolarVzlaApi';
import { 
  detectRecipeIngredientForExpense, 
  doesIngredientMatchTarget,
  getAllUniqueRecipeIngredients, 
  analyzeExpenseUnitCost,
  POPULAR_BAKERY_INGREDIENTS,
  normalizeText
} from '../utils/recipeCostEngine';
import { SupplierManagerModal } from './SupplierManagerModal';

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
  onSaveExpense,
  onDeleteExpense,
  onSaveSupplier,
  onDeleteSupplier,
  onDeleteMultipleSuppliers,
  onUpdateTasaDolar,
  onUpdateRecipesWithExpense,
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
      const [yStr, mStr] = item.fecha.split('-');
      const itemYear = parseInt(yStr, 10);
      const itemMonth = parseInt(mStr, 10);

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

  // Aggregated totals for filtered expenses
  const metrics = useMemo(() => {
    // Current period total for each type
    const periodExpenses = expenses.filter((item) => {
      const [yStr, mStr] = item.fecha.split('-');
      const itemYear = parseInt(yStr, 10);
      const itemMonth = parseInt(mStr, 10);
      if (itemYear !== selectedYear) return false;
      if (selectedMonth !== 'all' && itemMonth !== selectedMonth) return false;
      return true;
    });

    const totalGastosBs = periodExpenses.reduce((acc, curr) => acc + curr.costoBs, 0);
    const totalGastosUSD = periodExpenses.reduce((acc, curr) => acc + curr.costoUSD, 0);

    const reabastecimientoBs = periodExpenses
      .filter((e) => e.tipo === 'reabastecimiento')
      .reduce((acc, curr) => acc + curr.costoBs, 0);
    const reabastecimientoUSD = periodExpenses
      .filter((e) => e.tipo === 'reabastecimiento')
      .reduce((acc, curr) => acc + curr.costoUSD, 0);

    const inversionBs = periodExpenses
      .filter((e) => e.tipo === 'inversion')
      .reduce((acc, curr) => acc + curr.costoBs, 0);
    const inversionUSD = periodExpenses
      .filter((e) => e.tipo === 'inversion')
      .reduce((acc, curr) => acc + curr.costoUSD, 0);

    const operativoBs = periodExpenses
      .filter((e) => e.tipo === 'operativo')
      .reduce((acc, curr) => acc + curr.costoBs, 0);
    const operativoUSD = periodExpenses
      .filter((e) => e.tipo === 'operativo')
      .reduce((acc, curr) => acc + curr.costoUSD, 0);

    const fondoReabastecimientoBs = summary.totalReabastecimientoBs || 0;
    const fondoReabastecimientoUSD = summary.totalReabastecimientoUSD ?? (summary.totalVentasUSD * 0.453);
    const saldoReabastecimientoBs = fondoReabastecimientoBs - reabastecimientoBs;
    const saldoReabastecimientoUSD = fondoReabastecimientoUSD - reabastecimientoUSD;

    // Verificar si se excedió el fondo de insumos (reabastecimiento)
    const tieneExcesoInsumos = saldoReabastecimientoBs < -0.01 || saldoReabastecimientoUSD < -0.01;
    const excesoInsumosBs = Math.max(0, -saldoReabastecimientoBs);
    const excesoInsumosUSD = Math.max(0, -saldoReabastecimientoUSD);

    // Ganancia teórica generada por las ventas
    const gananciaTeoricaBs = summary.totalGananciaLimpiaBs || 0;
    const gananciaTeoricaUSD = summary.totalGananciaLimpiaUSD ?? (summary.totalVentasUSD * 0.426);

    // Cuánto se tomó de ganancia limpia para cubrir el exceso de reabastecimiento
    const tomadoDeGananciaParaInsumosBs = Math.min(excesoInsumosBs, gananciaTeoricaBs);
    const tomadoDeGananciaParaInsumosUSD = Math.min(excesoInsumosUSD, gananciaTeoricaUSD);

    // Si el exceso superó incluso la ganancia teórica
    const excesoNoCubiertoBs = Math.max(0, excesoInsumosBs - gananciaTeoricaBs);
    const excesoNoCubiertoUSD = Math.max(0, excesoInsumosUSD - gananciaTeoricaUSD);

    // Ganancia limpia tras cubrir insumos
    const gananciaDespuesInsumosBs = Math.max(0, gananciaTeoricaBs - tomadoDeGananciaParaInsumosBs);
    const gananciaDespuesInsumosUSD = Math.max(0, gananciaTeoricaUSD - tomadoDeGananciaParaInsumosUSD);

    // Arrastre del mes anterior (por ejemplo, la ganancia de Octubre financia Noviembre)
    let fondoMesAnteriorUSD = 0;
    let fondoMesAnteriorBs = 0;
    let mesAnteriorNombre = '';

    if (typeof selectedMonth === 'number' && allSales && allSales.length > 0) {
      const prev = getPreviousMonth(selectedYear, selectedMonth);
      const prevFlow = calculateMonthCashFlow(allSales, expenses, prev.year, prev.month);
      fondoMesAnteriorUSD = prevFlow.saldoLiquidoMesUSD;
      fondoMesAnteriorBs = prevFlow.saldoLiquidoMesBs;
      mesAnteriorNombre = prevFlow.monthName;
    }

    // Inversiones (moldes/equipos) cubiertas con la ganancia líquida del mes anterior
    const inversionCubiertaPorMesAnteriorUSD = Math.min(inversionUSD, fondoMesAnteriorUSD);
    const inversionCubiertaPorMesAnteriorBs = Math.min(inversionBs, fondoMesAnteriorBs);
    const remanenteFondoMesAnteriorUSD = Math.max(0, fondoMesAnteriorUSD - inversionUSD);
    const remanenteFondoMesAnteriorBs = Math.max(0, fondoMesAnteriorBs - inversionBs);

    // Inversión restante no cubierta por el mes anterior (si la hubiese)
    const inversionRestanteMesUSD = Math.max(0, inversionUSD - inversionCubiertaPorMesAnteriorUSD);
    const inversionRestanteMesBs = Math.max(0, inversionBs - inversionCubiertaPorMesAnteriorBs);

    // Inversiones tomadas de la ganancia del mes actual
    const tomadoDeGananciaParaInversionBs = Math.min(inversionRestanteMesBs, gananciaDespuesInsumosBs);
    const tomadoDeGananciaParaInversionUSD = Math.min(inversionRestanteMesUSD, gananciaDespuesInsumosUSD);

    // Ganancia Limpia Real en Mano (Líquida Disponible de este mes)
    const gananciaRealDisponibleBs = Math.max(0, gananciaDespuesInsumosBs - tomadoDeGananciaParaInversionBs);
    const gananciaRealDisponibleUSD = Math.max(0, gananciaDespuesInsumosUSD - tomadoDeGananciaParaInversionUSD);

    // Porcentajes para la distribución visual de Ganancia Limpia
    const porcentajeGananciaUsadaEnInsumos = gananciaTeoricaUSD > 0
      ? Math.min(100, Number(((tomadoDeGananciaParaInsumosUSD / gananciaTeoricaUSD) * 100).toFixed(1)))
      : 0;
    const porcentajeGananciaUsadaEnInversion = gananciaTeoricaUSD > 0
      ? Math.min(100 - porcentajeGananciaUsadaEnInsumos, Number(((tomadoDeGananciaParaInversionUSD / gananciaTeoricaUSD) * 100).toFixed(1)))
      : 0;
    const porcentajeGananciaLibre = Math.max(
      0,
      Number((100 - porcentajeGananciaUsadaEnInsumos - porcentajeGananciaUsadaEnInversion).toFixed(1))
    );

    return {
      totalGastosBs,
      totalGastosUSD,
      reabastecimientoBs,
      reabastecimientoUSD,
      fondoReabastecimientoBs,
      fondoReabastecimientoUSD,
      saldoReabastecimientoBs,
      saldoReabastecimientoUSD,
      tieneExcesoInsumos,
      excesoInsumosBs,
      excesoInsumosUSD,
      gananciaTeoricaBs,
      gananciaTeoricaUSD,
      tomadoDeGananciaParaInsumosBs,
      tomadoDeGananciaParaInsumosUSD,
      excesoNoCubiertoBs,
      excesoNoCubiertoUSD,
      gananciaDespuesInsumosBs,
      gananciaDespuesInsumosUSD,
      inversionCubiertaPorMesAnteriorUSD,
      inversionCubiertaPorMesAnteriorBs,
      remanenteFondoMesAnteriorUSD,
      remanenteFondoMesAnteriorBs,
      fondoMesAnteriorUSD,
      fondoMesAnteriorBs,
      mesAnteriorNombre,
      tomadoDeGananciaParaInversionBs,
      tomadoDeGananciaParaInversionUSD,
      gananciaRealDisponibleBs,
      gananciaRealDisponibleUSD,
      porcentajeGananciaUsadaEnInsumos,
      porcentajeGananciaUsadaEnInversion,
      porcentajeGananciaLibre,
      inversionBs,
      inversionUSD,
      operativoBs,
      operativoUSD,
      count: periodExpenses.length,
    };
  }, [expenses, selectedYear, selectedMonth, summary, allSales]);

  // Currency display helper
  const displayAmount = (amountBs: number, amountUSD: number) => {
    if (currencyMode === 'USD') return formatUSD(amountUSD);
    if (currencyMode === 'Bs') return formatBs(amountBs);
    return `${formatBs(amountBs)} (${formatUSD(amountUSD)})`;
  };

  const monthLabel = selectedMonth === 'all' 
    ? `Todo el Año ${selectedYear}` 
    : `${MONTH_NAMES_ES[(selectedMonth as number) - 1]} ${selectedYear}`;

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
            <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
              Control de Gastos, Insumos e Inversión
            </h2>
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
            className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 px-3 py-1.5 rounded-xl text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Registrar Gasto</span>
          </button>

          {/* New Supplier Button */}
          <button
            type="button"
            onClick={() => {
              setEditingSupplier(null);
              setIsSupplierModalOpen(true);
            }}
            className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-[#1c202c] dark:hover:bg-[#252b3d] dark:text-slate-200 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors border border-slate-200 dark:border-[#2d3448] cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Nuevo Proveedor</span>
          </button>

          {/* Manage / Delete Suppliers Button */}
          <button
            type="button"
            onClick={() => setIsSupplierManagerOpen(true)}
            className="flex items-center gap-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-300 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors border border-rose-200 dark:border-rose-900/60 cursor-pointer shadow-2xs"
            title="Ver lista de proveedores, seleccionar cuáles eliminar o limpiar proveedores de prueba"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
            <span>Proveedores ({suppliers.length})</span>
          </button>
        </div>
      </div>

      {/* KPI Cards: Insumos, Inversión, Operativo & Fondos Disponibles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Reabastecimiento de Insumos */}
        <div className={`p-4 rounded-2xl border shadow-xs transition-all ${
          metrics.tieneExcesoInsumos 
            ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-300 dark:border-amber-700/60' 
            : 'bg-white dark:bg-[#151821] border-slate-200 dark:border-[#292f42]'
        }`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Reabastecimiento Insumos</span>
            <span className={`p-1.5 rounded-lg border ${
              metrics.tieneExcesoInsumos
                ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700/50'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800/40'
            }`}>
              <ShoppingBag className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl font-semibold text-slate-900 dark:text-white mt-2">
            {displayAmount(metrics.reabastecimientoBs, metrics.reabastecimientoUSD)}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-[#292f42] space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
              <span>Fondo Reabast. (Ventas):</span>
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                {displayAmount(metrics.fondoReabastecimientoBs, metrics.fondoReabastecimientoUSD)}
              </span>
            </div>
            <div className="flex items-center justify-between font-medium pt-1 border-t border-dashed border-slate-100 dark:border-[#292f42]">
              <span className={!metrics.tieneExcesoInsumos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                {!metrics.tieneExcesoInsumos ? 'Saldo a Favor Restante:' : 'Excedido (Tomado de Ganancia):'}
              </span>
              <span className={!metrics.tieneExcesoInsumos ? 'text-emerald-700 dark:text-emerald-300 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                {displayAmount(
                  !metrics.tieneExcesoInsumos ? metrics.saldoReabastecimientoBs : metrics.tomadoDeGananciaParaInsumosBs,
                  !metrics.tieneExcesoInsumos ? metrics.saldoReabastecimientoUSD : metrics.tomadoDeGananciaParaInsumosUSD
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Inversión Única (Moldes y Equipos) */}
        <div className="bg-white dark:bg-[#151821] p-4 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Inversión (Moldes/Equipos)</span>
            <span className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/40">
              <Wrench className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl font-semibold text-emerald-700 dark:text-emerald-400 mt-2">
            {displayAmount(metrics.inversionBs, metrics.inversionUSD)}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-[#292f42] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>De Ganancia Limpia:</span>
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
              {displayAmount(summary.totalGananciaLimpiaBs, summary.totalVentasUSD * 0.426)}
            </span>
          </div>
        </div>

        {/* Card 3: Gastos Operativos */}
        <div className="bg-white dark:bg-[#151821] p-4 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Gastos Operativos (Gas/Servicios)</span>
            <span className="p-1.5 rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800/40">
              <Flame className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl font-semibold text-slate-900 dark:text-white mt-2">
            {displayAmount(metrics.operativoBs, metrics.operativoUSD)}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-[#292f42] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Fondo Luz/Gas:</span>
            <span className="font-semibold text-purple-700 dark:text-purple-400">
              {displayAmount(summary.totalLuzGasBs, summary.totalVentasUSD * 0.003)}
            </span>
          </div>
        </div>

        {/* Card 4: Total Gastado */}
        <div className="bg-white dark:bg-[#151821] p-4 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Compras del Período</span>
            <span className="p-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800/40">
              <Layers className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl font-semibold text-slate-900 dark:text-white mt-2">
            {displayAmount(metrics.totalGastosBs, metrics.totalGastosUSD)}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-[#292f42] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Registros:</span>
            <span className="font-semibold text-slate-700 dark:text-slate-300">{metrics.count} compras</span>
          </div>
        </div>
      </div>

      {/* Banner de Arrastre de Fondo: Octubre financia Noviembre */}
      {typeof selectedMonth === 'number' && metrics.inversionUSD > 0 && metrics.fondoMesAnteriorUSD > 0 && (
        <div className="p-4 bg-gradient-to-r from-amber-50 via-amber-50/50 to-emerald-50/60 dark:from-amber-950/40 dark:via-slate-900 dark:to-emerald-950/30 border border-amber-300 dark:border-amber-700/60 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <span className="p-2 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-300 mt-0.5 shrink-0 border border-amber-500/30">
              <Zap className="w-4 h-4" />
            </span>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                <span>Inversión en Moldes y Equipos Financiada con la Ganancia de {metrics.mesAnteriorNombre}</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/40">
                  {formatUSD(metrics.inversionCubiertaPorMesAnteriorUSD)} Cubierto por {metrics.mesAnteriorNombre}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 max-w-3xl leading-relaxed">
                Tus compras de moldes y equipamiento de este mes ({displayAmount(metrics.inversionBs, metrics.inversionUSD)}) se están cubriendo con el fondo de ganancia líquida que dejó <strong>{metrics.mesAnteriorNombre}</strong> ({formatUSD(metrics.fondoMesAnteriorUSD)} disponibles). Queda un remanente de <strong>{formatUSD(metrics.remanenteFondoMesAnteriorUSD)}</strong> de {metrics.mesAnteriorNombre}, y tu ganancia limpia generada por las ventas de este mes ({formatUSD(metrics.gananciaRealDisponibleUSD)}) se mantiene libre e intacta.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Resumen Compacto: Ganancia Teórica, Sobrecosto y Ganancia Real en Mano */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {/* 1. Ganancia Teórica */}
        <div className="p-3.5 rounded-xl bg-white dark:bg-[#131622]/90 border border-slate-200 dark:border-white/[0.08] shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
              Ganancia Teórica
            </span>
            <div className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
              {displayAmount(metrics.gananciaTeoricaBs, metrics.gananciaTeoricaUSD)}
            </div>
            <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
              Proyectada por ventas
            </span>
          </div>
          <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-white/[0.06] px-2 py-0.5 rounded-md">
            42.6%
          </span>
        </div>

        {/* 2. Sobrecosto */}
        <div className={`p-3.5 rounded-xl border shadow-xs flex items-center justify-between transition-colors ${
          metrics.tieneExcesoInsumos
            ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/50'
            : 'bg-white dark:bg-[#131622]/90 border-slate-200 dark:border-white/[0.08]'
        }`}>
          <div>
            <span className={`text-[11px] font-medium block ${
              metrics.tieneExcesoInsumos ? 'text-rose-700 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
            }`}>
              Sobrecosto Insumos
            </span>
            <div className={`text-base font-semibold mt-0.5 ${
              metrics.tieneExcesoInsumos ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'
            }`}>
              {metrics.tieneExcesoInsumos
                ? `-${displayAmount(metrics.tomadoDeGananciaParaInsumosBs, metrics.tomadoDeGananciaParaInsumosUSD)}`
                : '$0.00 (0.00 Bs.)'}
            </div>
            <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 block">
              {metrics.tieneExcesoInsumos ? 'Tomado de ganancia' : 'Insumos dentro del fondo'}
            </span>
          </div>
          <span className={`text-[10px] font-medium px-2 py-0.5 rounded-md ${
            metrics.tieneExcesoInsumos
              ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
          }`}>
            {metrics.tieneExcesoInsumos ? `-${metrics.porcentajeGananciaUsadaEnInsumos}%` : 'Cubierto'}
          </span>
        </div>

        {/* 3. Ganancia Real en Mano */}
        <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-600/50 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300 block">
              Ganancia Real en Mano
            </span>
            <div className="text-base font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">
              {displayAmount(metrics.gananciaRealDisponibleBs, metrics.gananciaRealDisponibleUSD)}
            </div>
            <span className="text-[10px] text-emerald-800/80 dark:text-emerald-400/80 mt-0.5 block">
              Líquido neto disponible
            </span>
          </div>
          <span className="text-[10px] font-medium text-emerald-900 dark:text-emerald-100 bg-emerald-200/90 dark:bg-emerald-800/60 px-2.5 py-0.5 rounded-md">
            {metrics.porcentajeGananciaLibre}% libre
          </span>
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
            Proveedores ({suppliers.length})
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

      {/* View Content: Expenses Table OR Suppliers Directory */}
      {subTab === 'proveedores' ? (
        <SuppliersDirectory
          suppliers={suppliers}
          expenses={expenses}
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
          fondoReabastecimientoBs={metrics.fondoReabastecimientoBs}
          fondoReabastecimientoUSD={metrics.fondoReabastecimientoUSD}
          tieneExcesoInsumos={metrics.tieneExcesoInsumos}
          excesoInsumosBs={metrics.excesoInsumosBs}
          excesoInsumosUSD={metrics.excesoInsumosUSD}
          tomadoDeGananciaParaInsumosBs={metrics.tomadoDeGananciaParaInsumosBs}
          tomadoDeGananciaParaInsumosUSD={metrics.tomadoDeGananciaParaInsumosUSD}
          porcentajeGananciaUsadaEnInsumos={metrics.porcentajeGananciaUsadaEnInsumos}
          gananciaRealDisponibleUSD={metrics.gananciaRealDisponibleUSD}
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
          <div className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  ¿Eliminar este gasto / insumo?
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Esta acción eliminará el registro permanentemente
                </span>
              </div>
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
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteExpense(itemToDelete.id);
                  setItemToDelete(null);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Gasto
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Supplier Confirmation Modal */}
      {supplierToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  ¿Eliminar este proveedor?
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {supplierToDelete.nombre}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 my-4 leading-relaxed">
              El proveedor será removido de tu directorio de proveedores de repostería. Las compras anteriores registradas no serán alteradas.
            </p>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSupplierToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteSupplier(supplierToDelete.id);
                  setSupplierToDelete(null);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Proveedor
              </button>
            </div>
          </div>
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
  fondoReabastecimientoBs: number;
  fondoReabastecimientoUSD: number;
  tieneExcesoInsumos?: boolean;
  excesoInsumosBs?: number;
  excesoInsumosUSD?: number;
  tomadoDeGananciaParaInsumosBs?: number;
  tomadoDeGananciaParaInsumosUSD?: number;
  porcentajeGananciaUsadaEnInsumos?: number;
  gananciaRealDisponibleUSD?: number;
  onEdit: (item: ExpenseItem) => void;
  onRequestDelete: (item: ExpenseItem) => void;
  onOpenUpdateRecipe?: (item: ExpenseItem) => void;
}

const ExpensesTable: React.FC<ExpensesTableProps> = ({
  expenses,
  currencyMode,
  subTab,
  fondoReabastecimientoBs,
  fondoReabastecimientoUSD,
  tieneExcesoInsumos,
  excesoInsumosBs,
  excesoInsumosUSD,
  tomadoDeGananciaParaInsumosBs,
  tomadoDeGananciaParaInsumosUSD,
  porcentajeGananciaUsadaEnInsumos,
  gananciaRealDisponibleUSD,
  onEdit,
  onRequestDelete,
  onOpenUpdateRecipe,
}) => {
  if (expenses.length === 0) {
    return (
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-12 text-center border border-slate-200 dark:border-[#292f42]">
        <Package className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-700 dark:text-slate-200">No hay gastos registrados</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1">
          {subTab === 'reabastecimiento'
            ? 'Añade tus compras de materia prima (azúcar, harina, bases de torta, envases) para calcular tus costos reales.'
            : subTab === 'inversion'
            ? 'Registra tus moldes de aluminio, aros y equipos financiados con la ganancia limpia.'
            : 'Registra tus compras y gastos para mantener control total de tu repostería.'}
        </p>
      </div>
    );
  }

  const getTypeBadge = (tipo: ExpenseType) => {
    switch (tipo) {
      case 'reabastecimiento':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
            <ShoppingBag className="w-3 h-3" /> Reabastecimiento
          </span>
        );
      case 'inversion':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50">
            <Wrench className="w-3 h-3" /> Inversión Única (Ganancia)
          </span>
        );
      case 'operativo':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/50">
            <Flame className="w-3 h-3" /> Gasto Operativo
          </span>
        );
    }
  };

  return (
    <div className="space-y-3">
      {/* Banner de aviso contextual si hay exceso en reabastecimiento */}
      {subTab === 'reabastecimiento' && tieneExcesoInsumos && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 dark:bg-amber-950/40 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Sobrecosto en Insumos:</strong> Este período supera el fondo asignado por{' '}
              <strong className="text-rose-600 dark:text-rose-400">
                {formatUSD(excesoInsumosUSD || 0)} ({formatBs(excesoInsumosBs || 0)})
              </strong>
              . Dicho exceso está siendo cubierto automáticamente desde tu <strong>Ganancia Limpia</strong>.
            </span>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50/80 dark:bg-[#1c202c] border-b border-slate-200 dark:border-[#292f42] text-slate-600 dark:text-slate-300 font-semibold">
              <th className="py-3 px-4">Fecha</th>
              <th className="py-3 px-4">Insumo / Descripción</th>
              <th className="py-3 px-4">Tipo & Categoría</th>
              <th className="py-3 px-4">Cantidad / Peso</th>
              <th className="py-3 px-4">Proveedor</th>
              <th className="py-3 px-4 text-right">Precio en Bs.</th>
              <th className="py-3 px-4 text-right">Tasa Dólar</th>
              <th className="py-3 px-4 text-right">Total ($ USD)</th>
              <th className="py-3 px-4 text-center">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#242938]">
            {expenses.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-[#1c202c]/60 transition-colors">
                <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                  {item.fecha}
                </td>
                <td className="py-3 px-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-900 dark:text-white">{item.nombre}</span>
                    {item.source === 'telegram-server' && (
                      <span
                        title="Registrado desde el Bot de Telegram"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800/50"
                      >
                        <Send className="w-2.5 h-2.5 -rotate-12" /> Telegram
                      </span>
                    )}
                  </div>
                  {item.notas && <div className="text-[11px] text-slate-400 dark:text-slate-400 mt-0.5">{item.notas}</div>}
                </td>
                <td className="py-3 px-4 whitespace-nowrap">
                  <div className="space-y-1">
                    {getTypeBadge(item.tipo)}
                    {item.categoriaInsumo && (
                      <span className="block text-[10px] text-slate-400 dark:text-slate-400 capitalize">
                        {item.categoriaInsumo}
                      </span>
                    )}
                  </div>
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
                <td className="py-3 px-4 whitespace-nowrap text-right text-slate-500 dark:text-slate-400">
                  {item.tasaDolar ? `${item.tasaDolar.toFixed(2)}` : '-'}
                </td>
                <td className="py-3 px-4 whitespace-nowrap text-right font-bold text-amber-700 dark:text-amber-400">
                  {(() => {
                    const totalUSD = item.costoUSD > 0 ? item.costoUSD : (item.tasaDolar > 0 ? item.costoBs / item.tasaDolar : 0);
                    const unitUSD = item.cantidad > 0 ? totalUSD / item.cantidad : 0;
                    return (
                      <>
                        <div className="font-bold text-amber-700 dark:text-amber-400">
                          {formatUSD(totalUSD)}
                        </div>
                        {unitUSD > 0 && (
                          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                            {unitUSD < 0.01 ? `$${unitUSD.toFixed(3)}` : formatUSD(unitUSD)} C/U
                          </div>
                        )}
                      </>
                    );
                  })()}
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
            ))}
          </tbody>
          <tfoot className="bg-slate-50 dark:bg-[#1c202c] border-t-2 border-slate-200 dark:border-[#292f42] text-xs">
            {/* Total general de compras filtradas */}
            <tr className="font-bold text-slate-800 dark:text-slate-100">
              <td colSpan={5} className="py-3 px-4 text-right">
                Total Gastado ({expenses.length} compras):
              </td>
              <td className="py-3 px-4 text-right text-slate-900 dark:text-white font-extrabold text-sm">
                {formatBs(expenses.reduce((a, c) => a + c.costoBs, 0))}
              </td>
              <td className="py-3 px-4 text-right text-slate-400 font-normal">
                -
              </td>
              <td className="py-3 px-4 text-right text-amber-700 dark:text-amber-400 font-extrabold text-sm">
                {formatUSD(expenses.reduce((a, c) => a + (c.costoUSD > 0 ? c.costoUSD : (c.tasaDolar > 0 ? c.costoBs / c.tasaDolar : 0)), 0))}
              </td>
              <td className="py-3 px-4"></td>
            </tr>

            {/* Fila especial de Resta al Fondo de Reabastecimiento si subTab es reabastecimiento o todos */}
            {(subTab === 'reabastecimiento' || subTab === 'todos') && (() => {
              const totalReabBs = expenses
                .filter(e => e.tipo === 'reabastecimiento')
                .reduce((a, c) => a + c.costoBs, 0);
              const totalReabUSD = expenses
                .filter(e => e.tipo === 'reabastecimiento')
                .reduce((a, c) => a + (c.costoUSD > 0 ? c.costoUSD : (c.tasaDolar > 0 ? c.costoBs / c.tasaDolar : 0)), 0);
              const saldoBs = fondoReabastecimientoBs - totalReabBs;
              const saldoUSD = fondoReabastecimientoUSD - totalReabUSD;

              return (
                <>
                  <tr className="bg-amber-50/60 dark:bg-amber-950/20 text-slate-600 dark:text-slate-300 font-medium border-t border-dashed border-amber-200 dark:border-amber-800/40">
                    <td colSpan={5} className="py-2.5 px-4 text-right">
                      <span className="font-semibold text-amber-900 dark:text-amber-300">Fondo Total en Ventas para Reabastecimiento:</span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold text-amber-800 dark:text-amber-300">
                      {formatBs(fondoReabastecimientoBs)}
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-400 font-normal">
                      -
                    </td>
                    <td className="py-2.5 px-4 text-right font-bold text-amber-800 dark:text-amber-300">
                      {formatUSD(fondoReabastecimientoUSD)}
                    </td>
                    <td className="py-2.5 px-4"></td>
                  </tr>

                  <tr className="bg-amber-50/60 dark:bg-amber-950/20 text-slate-600 dark:text-slate-300 font-medium">
                    <td colSpan={5} className="py-2 px-4 text-right">
                      <span className="text-slate-700 dark:text-slate-300">(-) Total Comprado en Reabastecimiento:</span>
                    </td>
                    <td className="py-2 px-4 text-right font-semibold text-slate-800 dark:text-slate-200">
                      - {formatBs(totalReabBs)}
                    </td>
                    <td className="py-2 px-4 text-right text-slate-400 font-normal">
                      -
                    </td>
                    <td className="py-2 px-4 text-right font-semibold text-slate-800 dark:text-slate-200">
                      - {formatUSD(totalReabUSD)}
                    </td>
                    <td className="py-2.5 px-4"></td>
                  </tr>

                  <tr className={`border-t font-extrabold ${
                    saldoBs >= 0 
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/50' 
                      : 'bg-rose-50/80 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800/50'
                  }`}>
                    <td colSpan={5} className="py-3 px-4 text-right text-xs">
                      {saldoBs >= 0 
                        ? '(=) Saldo Restante a Favor en Fondo de Reabastecimiento:' 
                        : '(=) Presupuesto Excedido en Fondo de Reabastecimiento:'}
                    </td>
                    <td className="py-3 px-4 text-right font-extrabold text-sm">
                      {formatBs(saldoBs)}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-400 font-normal">
                      -
                    </td>
                    <td className="py-3 px-4 text-right font-extrabold text-sm">
                      {formatUSD(saldoUSD)}
                    </td>
                    <td className="py-3 px-4"></td>
                  </tr>
                </>
              );
            })()}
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
            <div key={sup.id} className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] p-5 shadow-xs flex flex-col justify-between">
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
  recipes = [],
  onClose,
  onSave,
  onQuickAddSupplier,
  onOpenSupplierManager,
  onUpdateRecipesWithExpense,
  onNotifyRecipeUpdated,
}) => {
  const isEditing = Boolean(initialExpense && initialExpense.id);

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
  const backdropTouchYRef = useRef<number | null>(null);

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

  useEffect(() => {
    if (isOpen && scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [isOpen, initialExpense?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const origOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = origOverflow;
    };
  }, [isOpen]);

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
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs overscroll-contain"
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => {
        if (scrollBodyRef.current && !scrollBodyRef.current.contains(e.target as Node)) {
          scrollBodyRef.current.scrollTop += e.deltaY;
        }
      }}
      onTouchStart={(e) => {
        if (e.touches.length === 1 && scrollBodyRef.current && !scrollBodyRef.current.contains(e.target as Node)) {
          backdropTouchYRef.current = e.touches[0].clientY;
        } else {
          backdropTouchYRef.current = null;
        }
      }}
      onTouchMove={(e) => {
        if (backdropTouchYRef.current !== null && e.touches.length === 1 && scrollBodyRef.current) {
          const currentY = e.touches[0].clientY;
          const deltaY = backdropTouchYRef.current - currentY;
          scrollBodyRef.current.scrollTop += deltaY;
          backdropTouchYRef.current = currentY;
        }
      }}
      onTouchEnd={() => {
        backdropTouchYRef.current = null;
      }}
    >
      <div
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-2xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 dark:border-[#292f42] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-[#292f42] bg-white dark:bg-[#151821] shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {isEditing ? 'Editar Gasto / Insumo' : 'Registrar Nuevo Gasto o Insumo'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cálculo automático de costo en Bolívares y Dólares a tasa oficial
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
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
          <form id="expense-modal-form" onSubmit={handleSubmit} className="p-5 space-y-5">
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
                  placeholder="Nombre del proveedor (ej: Distribuidora La Repostera)"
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
            className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="expense-modal-form"
            className="px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {isEditing ? 'Guardar Cambios' : 'Registrar Compra'}
          </button>
        </div>
      </div>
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
  if (!isOpen || !expense) return null;

  // Extract all known ingredients from current recipes
  const knownIngredients = useMemo(() => getAllUniqueRecipeIngredients(recipes), [recipes]);

  // Auto-detect best match from expense name
  const detectedIngredient = useMemo(
    () => detectRecipeIngredientForExpense(expense.nombre, knownIngredients),
    [expense.nombre, knownIngredients]
  );

  const [selectedIngredient, setSelectedIngredient] = useState<string>(
    detectedIngredient || (knownIngredients.length > 0 ? knownIngredients[0] : 'Azúcar blanca')
  );
  const [customIngredient, setCustomIngredient] = useState<string>('');
  const [isCustomMode, setIsCustomMode] = useState<boolean>(!detectedIngredient && knownIngredients.length === 0);

  // Unit cost calculation (always per 1 kg, 1 L, or 1 unit — never bulk total)
  const totalUSD = expense.costoUSD > 0 ? expense.costoUSD : (expense.tasaDolar > 0 ? expense.costoBs / expense.tasaDolar : 0);
  const qty = expense.cantidad > 0 ? expense.cantidad : 1;
  const fallbackUnitUSD = totalUSD / qty;

  const analysis = useMemo(() => analyzeExpenseUnitCost(expense), [expense]);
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

  const handleUpdate = () => {
    if (!effectiveTarget) return;
    onConfirm(effectiveTarget);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain flex items-start justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white dark:bg-[#151821] rounded-2xl max-w-lg w-full p-6 my-auto shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-[#292f42]">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60">
              <ChefHat className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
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
                          ${matchingIng?.costoCompraUSD ? matchingIng.costoCompraUSD.toFixed(2) : '0.00'}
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
      </div>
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
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain flex items-start justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white dark:bg-[#151821] rounded-2xl max-w-lg w-full my-auto shadow-2xl border border-slate-200 dark:border-[#292f42]">
        <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-[#292f42] sticky top-0 bg-white dark:bg-[#151821] z-10">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {isEditing ? 'Editar Proveedor' : 'Registrar Proveedor'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Directorio de distribuidores para compras de repostería
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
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
              placeholder="ej: Distribuidora La Repostera C.A."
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
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isEditing ? 'Guardar Cambios' : 'Registrar Proveedor'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
