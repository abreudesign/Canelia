import React, { useState, useMemo } from 'react';
import {
  TrendingUp,
  Plus,
  DollarSign,
  Calendar,
  User,
  ShoppingBag,
  FileSpreadsheet,
  Edit2,
  Trash2,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Clock,
  Sparkles,
  ArrowDownRight,
  Wallet,
  Building,
  HelpCircle,
  Receipt,
  X,
  AlertTriangle,
  ArrowRight,
  Percent
} from 'lucide-react';
import { ExternalInvestment, InvestmentExpenseItem } from '../types';
import { formatBs, formatUSD, formatPercent, getCaracasTodayDate } from '../utils/calculations';
import { useModalAccessibility } from '../hooks/useModalAccessibility';

interface ExternalInvestmentsViewProps {
  investments: ExternalInvestment[];
  tasaDolarActual: number;
  currencyMode: 'Bs' | 'USD' | 'both';
  onSaveInvestment: (investment: ExternalInvestment) => void;
  onDeleteInvestment: (investmentId: string) => void;
}

export const ExternalInvestmentsView: React.FC<ExternalInvestmentsViewProps> = ({
  investments,
  tasaDolarActual,
  currencyMode,
  onSaveInvestment,
  onDeleteInvestment,
}) => {
  // Filters & Search
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'disponible' | 'parcial' | 'agotado'>('todos');
  const [expandedInvestmentIds, setExpandedInvestmentIds] = useState<Set<string>>(() => {
    // Expand all by default
    return new Set(investments.map((inv) => inv.id));
  });

  // Modals state
  const [isInvestmentModalOpen, setIsInvestmentModalOpen] = useState(false);
  const [editingInvestment, setEditingInvestment] = useState<ExternalInvestment | null>(null);

  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [targetInvestmentForExpense, setTargetInvestmentForExpense] = useState<ExternalInvestment | null>(null);
  const [editingExpenseItem, setEditingExpenseItem] = useState<{
    investmentId: string;
    expense: InvestmentExpenseItem;
  } | null>(null);

  const [investmentToDelete, setInvestmentToDelete] = useState<ExternalInvestment | null>(null);
  const [expenseToDelete, setExpenseToDelete] = useState<{
    investment: ExternalInvestment;
    expenseId: string;
    expenseConcepto: string;
  } | null>(null);

  const deleteInvA11y = useModalAccessibility({
    isOpen: Boolean(investmentToDelete),
    onClose: () => setInvestmentToDelete(null),
  });
  const deleteExpA11y = useModalAccessibility({
    isOpen: Boolean(expenseToDelete),
    onClose: () => setExpenseToDelete(null),
  });

  // Toggle expand
  const toggleExpand = (id: string) => {
    setExpandedInvestmentIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Metrics calculation
  const metrics = useMemo(() => {
    let totalInvertidoUSD = 0;
    let totalInvertidoBs = 0;
    let totalGastadoUSD = 0;
    let totalGastadoBs = 0;
    let totalGastosCount = 0;

    investments.forEach((inv) => {
      totalInvertidoUSD += inv.montoUSD || 0;
      totalInvertidoBs += inv.montoBs || 0;
      totalGastadoUSD += inv.totalGastadoUSD || 0;
      totalGastadoBs += inv.totalGastadoBs || 0;
      totalGastosCount += (inv.gastos || []).length;
    });

    const saldoDisponibleUSD = totalInvertidoUSD - totalGastadoUSD;
    const saldoDisponibleBs = totalInvertidoBs - totalGastadoBs;
    const porcentajeGastado = totalInvertidoUSD > 0 ? (totalGastadoUSD / totalInvertidoUSD) * 100 : 0;

    return {
      totalInvertidoUSD,
      totalInvertidoBs,
      totalGastadoUSD,
      totalGastadoBs,
      saldoDisponibleUSD,
      saldoDisponibleBs,
      porcentajeGastado,
      totalAportesCount: investments.length,
      totalGastosCount,
    };
  }, [investments]);

  // Filtered investments
  const filteredInvestments = useMemo(() => {
    return investments.filter((inv) => {
      // Status filter
      if (statusFilter !== 'todos' && inv.estado !== statusFilter) {
        return false;
      }
      // Search term
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const matchesInvestor = (inv.inversionista || '').toLowerCase().includes(query);
        const matchesDestino = (inv.destino || '').toLowerCase().includes(query);
        const matchesDesc = (inv.descripcion || '').toLowerCase().includes(query);
        const matchesExpenses = (inv.gastos || []).some(
          (g) =>
            g.concepto.toLowerCase().includes(query) ||
            (g.proveedor || '').toLowerCase().includes(query)
        );
        if (!matchesInvestor && !matchesDestino && !matchesDesc && !matchesExpenses) {
          return false;
        }
      }
      return true;
    });
  }, [investments, statusFilter, searchTerm]);

  // Export CSV
  const handleExportCSV = () => {
    if (investments.length === 0) return;
    const headers = [
      'ID Inversion',
      'Fecha Aporte',
      'Inversionista',
      'Monto Aportado USD',
      'Monto Aportado Bs',
      'Tasa Cambio',
      'Metodo Entrada',
      'Destino / Proposito',
      'Descripcion',
      'Total Gastado USD',
      'Total Gastado Bs',
      'Saldo Disponible USD',
      'Saldo Disponible Bs',
      'Estado',
      'Detalle Gastos',
    ];

    const rows = investments.map((inv) => {
      const gastosStr = (inv.gastos || [])
        .map((g) => `${g.fecha}: ${g.concepto} ($${g.montoUSD})`)
        .join(' | ');

      return [
        inv.id,
        inv.fecha,
        `"${(inv.inversionista || '').replace(/"/g, '""')}"`,
        inv.montoUSD.toFixed(2),
        inv.montoBs.toFixed(2),
        inv.tasaCambio.toFixed(2),
        inv.metodoEntrada,
        `"${(inv.destino || '').replace(/"/g, '""')}"`,
        `"${(inv.descripcion || '').replace(/"/g, '""')}"`,
        inv.totalGastadoUSD.toFixed(2),
        inv.totalGastadoBs.toFixed(2),
        inv.saldoDisponibleUSD.toFixed(2),
        inv.saldoDisponibleBs.toFixed(2),
        inv.estado,
        `"${gastosStr.replace(/"/g, '""')}"`,
      ].join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `canelia_inversiones_externas_${getCaracasTodayDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Helper format based on currencyMode
  const renderDualAmount = (bs: number, usd: number) => {
    if (currencyMode === 'Bs') return formatBs(bs);
    if (currencyMode === 'USD') return formatUSD(usd);
    return (
      <span className="inline-flex items-center gap-1.5 flex-wrap">
        <span>{formatUSD(usd)}</span>
        <span className="text-xs font-normal opacity-75">({formatBs(bs)})</span>
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-[#292f42] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/20 mb-2">
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Capital y Socios de Canelia</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Inversión Externa
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-2xl font-normal">
            Control de entradas de capital del inversionista / hermano calculado en Dólares y Bolívares, con desglose de para qué fue el dinero y en qué se gastó.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={investments.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#292f42] bg-slate-50 dark:bg-[#1a1e2b] hover:bg-slate-100 dark:hover:bg-[#242938] text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
            title="Descargar reporte en formato Excel/CSV"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Exportar CSV</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingInvestment(null);
              setIsInvestmentModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] text-white dark:text-slate-950 text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Registrar Nueva Inversión</span>
          </button>
        </div>
      </div>

      {/* 4 Summary Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Inversión Recibida */}
        <div className="bg-white dark:bg-[#151821] p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                Total Invertido (Entrada)
              </span>
              <div className="mt-1.5">
                <div className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  {formatUSD(metrics.totalInvertidoUSD)}
                </div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                  {formatBs(metrics.totalInvertidoBs)}
                </div>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2 rounded-xl bg-blue-500/10 text-blue-700 dark:text-blue-300">
                <Wallet className="w-4 h-4" />
              </div>
              <span className="font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200/60 dark:border-blue-800/40 px-2 py-0.5 rounded-lg text-[11px] whitespace-nowrap">
                {metrics.totalAportesCount} {metrics.totalAportesCount === 1 ? 'aporte' : 'aportes'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Total Gastado / Ejecutado */}
        <div className="bg-white dark:bg-[#151821] p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                Total Gastado / Ejecutado
              </span>
              <div className="mt-1.5">
                <div className="text-xl sm:text-2xl font-bold text-amber-700 dark:text-amber-400">
                  {formatUSD(metrics.totalGastadoUSD)}
                </div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                  {formatBs(metrics.totalGastadoBs)}
                </div>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300">
                <ShoppingBag className="w-4 h-4" />
              </div>
              <span className="font-semibold text-amber-800 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-950/70 px-2 py-0.5 rounded-lg border border-amber-200 dark:border-amber-800/60 text-[11px] whitespace-nowrap">
                {metrics.porcentajeGastado.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Saldo Disponible */}
        <div className="bg-white dark:bg-[#151821] p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                Saldo Restante Libre
              </span>
              <div className="mt-1.5">
                <div className="text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                  {formatUSD(metrics.saldoDisponibleUSD)}
                </div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                  {formatBs(metrics.saldoDisponibleBs)}
                </div>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <span className={`font-semibold px-2 py-0.5 rounded-lg text-[11px] whitespace-nowrap ${
                metrics.saldoDisponibleUSD > 0
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60'
                  : 'bg-slate-100 text-slate-700 dark:bg-[#202533] dark:text-slate-300 border border-slate-200 dark:border-[#292f42]'
              }`}>
                {metrics.totalInvertidoUSD > 0 ? `${Math.max(0, 100 - metrics.porcentajeGastado).toFixed(1)}%` : '0%'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 4: Tasa del Día y Compras Realizadas */}
        <div className="bg-white dark:bg-[#151821] p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                Tasa Referencial Actual
              </span>
              <div className="mt-1.5">
                <div className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  {tasaDolarActual > 0 ? formatBs(tasaDolarActual) : '805,00 Bs'}
                </div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                  Tasa BCV oficial / USD
                </div>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="p-2 rounded-xl bg-purple-500/10 text-purple-700 dark:text-purple-300">
                <DollarSign className="w-4 h-4" />
              </div>
              <span className="font-semibold text-purple-800 dark:text-purple-300 bg-purple-100/90 dark:bg-purple-950/70 px-2 py-0.5 rounded-lg border border-purple-200 dark:border-purple-800/60 text-[11px] whitespace-nowrap">
                {metrics.totalGastosCount} gastos
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-[#151821] p-3.5 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
        {/* Search */}
        <div className="relative flex-1">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por inversionista, destino, descripción o gasto..."
            className="w-full pl-9 pr-4 py-2 bg-slate-50 dark:bg-[#1a1e2b] border border-slate-200 dark:border-[#2d3448] rounded-xl text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
          />
          <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-2.5 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              ✕
            </button>
          )}
        </div>

        {/* Status Filter Buttons */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setStatusFilter('todos')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              statusFilter === 'todos'
                ? 'bg-amber-500 text-white dark:bg-[#F8801D] dark:text-slate-950 font-bold'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#202533]'
            }`}
          >
            Todos ({investments.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('disponible')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              statusFilter === 'disponible'
                ? 'bg-amber-500 text-white dark:bg-[#F8801D] dark:text-slate-950 font-bold'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#202533]'
            }`}
          >
            Sin Gastar
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('parcial')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              statusFilter === 'parcial'
                ? 'bg-amber-500 text-white dark:bg-[#F8801D] dark:text-slate-950 font-bold'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#202533]'
            }`}
          >
            Con Saldo Libre
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('agotado')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              statusFilter === 'agotado'
                ? 'bg-amber-500 text-white dark:bg-[#F8801D] dark:text-slate-950 font-bold'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#202533]'
            }`}
          >
            Agotados
          </button>
        </div>
      </div>

      {/* Investments List */}
      <div className="space-y-4">
        {filteredInvestments.length === 0 ? (
          <div className="bg-white dark:bg-[#151821] rounded-2xl p-10 border border-slate-200 dark:border-[#292f42] text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-700 dark:text-amber-300 mx-auto flex items-center justify-center">
              <TrendingUp className="w-6 h-6" />
            </div>
            <h3 className="text-base font-extrabold text-slate-800 dark:text-slate-100">
              No hay inversiones registradas en esta vista
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Registra la entrada de dinero de tu hermano o inversionista indicando el monto en dólares, bolívares y para qué fue ese dinero.
            </p>
            <button
              type="button"
              onClick={() => {
                setEditingInvestment(null);
                setIsInvestmentModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-600 text-white dark:bg-[#F8801D] dark:text-slate-950 text-xs sm:text-sm font-bold shadow-xs hover:opacity-90 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar Primera Inversión</span>
            </button>
          </div>
        ) : (
          filteredInvestments.map((inv) => {
            const isExpanded = expandedInvestmentIds.has(inv.id);
            const gastos = inv.gastos || [];
            const percentSpent = inv.montoUSD > 0 ? (inv.totalGastadoUSD / inv.montoUSD) * 100 : 0;

            return (
              <div
                key={inv.id}
                className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs overflow-hidden transition-all"
              >
                {/* Investment Card Header */}
                <div className="p-4 sm:p-5">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    {/* Left: Investor & Details */}
                    <div className="space-y-2 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {/* Investor Badge */}
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-300/40">
                          <User className="w-3.5 h-3.5" />
                          <span>{inv.inversionista || 'Hermano (Inversionista)'}</span>
                        </span>

                        {/* Date */}
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#1c202c]">
                          <Calendar className="w-3 h-3" />
                          <span>{inv.fecha}</span>
                        </span>

                        {/* Payment Method */}
                        <span className="px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-[#1c202c]">
                          {inv.metodoEntrada.replace('_', ' ')}
                        </span>

                        {/* Status Badge */}
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                            inv.estado === 'disponible'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : inv.estado === 'parcial'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                              : 'bg-slate-100 text-slate-700 dark:bg-[#202533] dark:text-slate-300'
                          }`}
                        >
                          {inv.estado === 'disponible'
                            ? '● Totalmente Disponible'
                            : inv.estado === 'parcial'
                            ? `● Saldo Libre (${(100 - percentSpent).toFixed(0)}%)`
                            : '● Totalmente Ejecutado'}
                        </span>
                      </div>

                      {/* Destino / Propósito */}
                      <div>
                        <h4 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                          {inv.destino || 'Inversión en Negocio'}
                        </h4>
                      </div>

                      {/* Detailed Description (Para qué fue ese dinero) */}
                      {inv.descripcion && (
                        <div className="p-3 rounded-xl bg-amber-500/5 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                          <span className="font-bold text-amber-950 dark:text-amber-200 block mb-1">
                            📋 Descripción / Para qué fue este dinero:
                          </span>
                          {inv.descripcion}
                        </div>
                      )}
                    </div>

                    {/* Right: Amounts & Financial Balance */}
                    <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 lg:gap-2 bg-slate-50 dark:bg-[#1a1e2b] p-3.5 rounded-xl border border-slate-200 dark:border-[#2d3448] min-w-[260px]">
                      <div>
                        <div className="text-[11px] uppercase font-bold text-slate-500 dark:text-slate-400">
                          Aporte Recibido
                        </div>
                        <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                          {formatUSD(inv.montoUSD)}
                        </div>
                        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          {formatBs(inv.montoBs)}
                        </div>
                        <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
                          Tasa: {formatBs(inv.tasaCambio)} / USD
                        </div>
                      </div>

                      <div className="w-full sm:w-auto lg:w-full pt-2 sm:pt-0 lg:pt-2 border-t sm:border-t-0 lg:border-t border-slate-200 dark:border-[#292f42] text-left sm:text-right lg:text-right">
                        <div className="text-[11px] uppercase font-bold text-emerald-700 dark:text-emerald-400">
                          Saldo Disponible
                        </div>
                        <div className="text-base sm:text-lg font-black text-emerald-700 dark:text-emerald-400">
                          {formatUSD(inv.saldoDisponibleUSD)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBs(inv.saldoDisponibleBs)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Progress Bar of Spent Funds */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-[#202533] space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
                      <span>
                        Gastado:{' '}
                        <strong className="text-slate-800 dark:text-slate-200 font-bold">
                          {formatUSD(inv.totalGastadoUSD)} ({formatBs(inv.totalGastadoBs)})
                        </strong>
                      </span>
                      <span>
                        Disponible:{' '}
                        <strong className="text-emerald-700 dark:text-emerald-400 font-bold">
                          {formatUSD(inv.saldoDisponibleUSD)} ({formatBs(inv.saldoDisponibleBs)})
                        </strong>
                      </span>
                    </div>

                    <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#1a1e2b] overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 rounded-full ${
                          percentSpent >= 100
                            ? 'bg-slate-400 dark:bg-slate-600'
                            : percentSpent > 70
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(percentSpent, 100)}%` }}
                      />
                    </div>
                  </div>

                  {/* Action Buttons Toolbar */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 pt-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Register Expense button */}
                      <button
                        type="button"
                        onClick={() => {
                          setTargetInvestmentForExpense(inv);
                          setEditingExpenseItem(null);
                          setIsExpenseModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] text-white dark:text-slate-950 text-xs font-bold shadow-2xs transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Registrar Gasto con este Dinero</span>
                      </button>

                      {/* Expand / Collapse Expenses Details */}
                      <button
                        type="button"
                        onClick={() => toggleExpand(inv.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1a1e2b] hover:bg-slate-100 dark:hover:bg-[#242938] text-slate-700 dark:text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <ShoppingBag className="w-3.5 h-3.5 text-amber-500" />
                        <span>
                          {isExpanded
                            ? `Ocultar Gastos (${gastos.length})`
                            : `Ver Gastos Realizados (${gastos.length})`}
                        </span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    </div>

                    {/* Edit & Delete investment */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingInvestment(inv);
                          setIsInvestmentModalOpen(true);
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#202533] transition-colors cursor-pointer"
                        title="Editar esta inversión"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setInvestmentToDelete(inv)}
                        className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        title="Eliminar esta inversión"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Sub-Table: Expenses Detail (Accordion) */}
                {isExpanded && (
                  <div className="border-t border-slate-200 dark:border-[#292f42] bg-slate-50/60 dark:bg-[#11141c] p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-xs sm:text-sm text-slate-900 dark:text-white">
                          Detalle de en qué se gastó el dinero ({gastos.length} compras)
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Total:{' '}
                        <strong className="text-amber-700 dark:text-amber-400">
                          {formatUSD(inv.totalGastadoUSD)}
                        </strong>{' '}
                        / {formatBs(inv.totalGastadoBs)}
                      </span>
                    </div>

                    {gastos.length === 0 ? (
                      <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-[#2d3448] bg-white/50 dark:bg-[#151821]/50 space-y-2">
                        <ShoppingBag className="w-6 h-6 text-slate-400 mx-auto" />
                        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Aún no has registrado en qué se utilizó este dinero.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setTargetInvestmentForExpense(inv);
                            setEditingExpenseItem(null);
                            setIsExpenseModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Anotar Primer Gasto</span>
                        </button>
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#292f42] bg-white dark:bg-[#151821]">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="bg-slate-100 dark:bg-[#1c202c] text-slate-600 dark:text-slate-300 font-extrabold uppercase tracking-wider border-b border-slate-200 dark:border-[#292f42]">
                              <th className="py-2.5 px-3">Fecha</th>
                              <th className="py-2.5 px-3">Concepto / En qué se gastó</th>
                              <th className="py-2.5 px-3">Categoría</th>
                              <th className="py-2.5 px-3">Proveedor / Comercio</th>
                              <th className="py-2.5 px-3 text-right">Monto ($ USD)</th>
                              <th className="py-2.5 px-3 text-right">Monto (Bs.)</th>
                              <th className="py-2.5 px-3 text-center">Acciones</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-[#202533]">
                            {gastos.map((gasto) => (
                              <tr
                                key={gasto.id}
                                className="hover:bg-slate-50 dark:hover:bg-[#1a1e2b] transition-colors"
                              >
                                <td className="py-2.5 px-3 font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {gasto.fecha}
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-bold text-slate-900 dark:text-white">
                                    {gasto.concepto}
                                  </div>
                                  {gasto.notas && (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                                      {gasto.notas}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3">
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase bg-slate-100 dark:bg-[#1c202c] text-slate-700 dark:text-slate-300">
                                    {gasto.categoria || 'equipamiento'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                                  {gasto.proveedor || '-'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-black text-amber-700 dark:text-amber-400 whitespace-nowrap">
                                  {formatUSD(gasto.montoUSD)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                  {formatBs(gasto.montoBs)}
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setTargetInvestmentForExpense(inv);
                                        setEditingExpenseItem({ investmentId: inv.id, expense: gasto });
                                        setIsExpenseModalOpen(true);
                                      }}
                                      className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                                      title="Editar gasto"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setExpenseToDelete({
                                          investment: inv,
                                          expenseId: gasto.id,
                                          expenseConcepto: gasto.concepto,
                                        });
                                      }}
                                      className="p-1 rounded-md text-rose-400 hover:text-rose-600 cursor-pointer"
                                      title="Eliminar gasto"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* MODAL: Nueva / Editar Inversión */}
      {isInvestmentModalOpen && (
        <InvestmentFormModal
          isOpen={isInvestmentModalOpen}
          initialData={editingInvestment}
          tasaDolarActual={tasaDolarActual}
          onClose={() => {
            setIsInvestmentModalOpen(false);
            setEditingInvestment(null);
          }}
          onSave={(saved) => {
            onSaveInvestment(saved);
            setIsInvestmentModalOpen(false);
            setEditingInvestment(null);
          }}
        />
      )}

      {/* MODAL: Registrar Gasto con Inversión */}
      {isExpenseModalOpen && targetInvestmentForExpense && (
        <ExpenseItemModal
          isOpen={isExpenseModalOpen}
          investment={targetInvestmentForExpense}
          initialExpense={editingExpenseItem?.expense}
          tasaDolarActual={tasaDolarActual}
          onClose={() => {
            setIsExpenseModalOpen(false);
            setTargetInvestmentForExpense(null);
            setEditingExpenseItem(null);
          }}
          onSaveExpense={(savedExpense) => {
            // Update investment with new or updated expense
            const inv = targetInvestmentForExpense;
            const currentGastos = inv.gastos || [];
            let updatedGastos: InvestmentExpenseItem[];

            if (editingExpenseItem) {
              updatedGastos = currentGastos.map((g) => (g.id === savedExpense.id ? savedExpense : g));
            } else {
              updatedGastos = [savedExpense, ...currentGastos];
            }

            // Recalculate totals
            const totalGastadoUSD = updatedGastos.reduce((sum, g) => sum + g.montoUSD, 0);
            const totalGastadoBs = updatedGastos.reduce((sum, g) => sum + g.montoBs, 0);
            const saldoDisponibleUSD = Math.max(0, inv.montoUSD - totalGastadoUSD);
            const saldoDisponibleBs = Math.max(0, inv.montoBs - totalGastadoBs);

            let estado: 'disponible' | 'parcial' | 'agotado' = 'disponible';
            if (saldoDisponibleUSD <= 0) estado = 'agotado';
            else if (totalGastadoUSD > 0) estado = 'parcial';

            const updatedInv: ExternalInvestment = {
              ...inv,
              gastos: updatedGastos,
              totalGastadoUSD,
              totalGastadoBs,
              saldoDisponibleUSD,
              saldoDisponibleBs,
              estado,
              updatedAt: Date.now(),
            };

            onSaveInvestment(updatedInv);
            setIsExpenseModalOpen(false);
            setTargetInvestmentForExpense(null);
            setEditingExpenseItem(null);
          }}
        />
      )}

      {/* MODAL: Confirmar Eliminación de Inversión */}
      {investmentToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div
            {...deleteInvA11y.dialogProps}
            className="relative bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-5 sm:p-6 border border-slate-200 dark:border-[#292f42] shadow-2xl space-y-4 focus:outline-hidden"
          >
            <button
              type="button"
              onClick={() => setInvestmentToDelete(null)}
              aria-label="Cerrar"
              className="absolute right-4 top-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#242938] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="w-12 h-12 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1">
              <h3 id={deleteInvA11y.titleId} className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                ¿Eliminar esta inversión?
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Se eliminará el registro de <strong>{investmentToDelete.inversionista}</strong> ({formatUSD(investmentToDelete.montoUSD)}) y todos los {investmentToDelete.gastos?.length || 0} gastos asociados a este capital.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setInvestmentToDelete(null)}
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-semibold hover:bg-slate-100 dark:hover:bg-[#1c202c] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteInvestment(investmentToDelete.id);
                  setInvestmentToDelete(null);
                }}
                className="flex-1 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-bold shadow-xs cursor-pointer"
              >
                Sí, Eliminar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Confirmar Eliminación de Gasto Individual */}
      {expenseToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div
            {...deleteExpA11y.dialogProps}
            className="relative bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-5 sm:p-6 border border-slate-200 dark:border-[#292f42] shadow-2xl space-y-4 focus:outline-hidden"
          >
            <button
              type="button"
              onClick={() => setExpenseToDelete(null)}
              aria-label="Cerrar"
              className="absolute right-4 top-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#242938] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="w-12 h-12 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1">
              <h3 id={deleteExpA11y.titleId} className="text-base font-extrabold text-slate-900 dark:text-white">
                ¿Eliminar este gasto?
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Se eliminará <strong>"{expenseToDelete.expenseConcepto}"</strong> y el dinero volverá a sumarse al saldo disponible de la inversión.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setExpenseToDelete(null)}
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-semibold hover:bg-slate-100 dark:hover:bg-[#1c202c] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const { investment, expenseId } = expenseToDelete;
                  const updatedGastos = (investment.gastos || []).filter((g) => g.id !== expenseId);
                  const totalGastadoUSD = updatedGastos.reduce((sum, g) => sum + g.montoUSD, 0);
                  const totalGastadoBs = updatedGastos.reduce((sum, g) => sum + g.montoBs, 0);
                  const saldoDisponibleUSD = Math.max(0, investment.montoUSD - totalGastadoUSD);
                  const saldoDisponibleBs = Math.max(0, investment.montoBs - totalGastadoBs);

                  let estado: 'disponible' | 'parcial' | 'agotado' = 'disponible';
                  if (saldoDisponibleUSD <= 0) estado = 'agotado';
                  else if (totalGastadoUSD > 0) estado = 'parcial';

                  onSaveInvestment({
                    ...investment,
                    gastos: updatedGastos,
                    totalGastadoUSD,
                    totalGastadoBs,
                    saldoDisponibleUSD,
                    saldoDisponibleBs,
                    estado,
                    updatedAt: Date.now(),
                  });
                  setExpenseToDelete(null);
                }}
                className="flex-1 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-bold shadow-xs cursor-pointer"
              >
                Eliminar Gasto
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// -------------------------------------------------------------
// SUB-MODAL 1: FORMULARIO DE INVERSIÓN (CREAR / EDITAR)
// -------------------------------------------------------------
interface InvestmentFormModalProps {
  isOpen: boolean;
  initialData: ExternalInvestment | null;
  tasaDolarActual: number;
  onClose: () => void;
  onSave: (investment: ExternalInvestment) => void;
}

const InvestmentFormModal: React.FC<InvestmentFormModalProps> = ({
  isOpen,
  initialData,
  tasaDolarActual,
  onClose,
  onSave,
}) => {
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });
  const [inversionista, setInversionista] = useState(initialData?.inversionista || 'Hermano (Socio Inversionista)');
  const [fecha, setFecha] = useState(initialData?.fecha || getCaracasTodayDate());
  const [tasaCambio, setTasaCambio] = useState<number>(initialData?.tasaCambio || tasaDolarActual || 805);
  const [montoUSD, setMontoUSD] = useState<number | string>(initialData?.montoUSD || '');
  const [montoBs, setMontoBs] = useState<number | string>(initialData?.montoBs || '');
  const [metodoEntrada, setMetodoEntrada] = useState(initialData?.metodoEntrada || 'zelle');
  const [destino, setDestino] = useState(initialData?.destino || 'Equipamiento de repostería y fondo de materia prima');
  const [descripcion, setDescripcion] = useState(initialData?.descripcion || '');
  const [notas, setNotas] = useState(initialData?.notas || '');
  const [formError, setFormError] = useState<string | null>(null);

  // Keep currency conversion in sync
  const handleUSDChange = (valStr: string) => {
    setFormError(null);
    setMontoUSD(valStr);
    const parsed = parseFloat(valStr);
    if (!isNaN(parsed) && parsed >= 0 && tasaCambio > 0) {
      setMontoBs((parsed * tasaCambio).toFixed(2));
    } else {
      setMontoBs('');
    }
  };

  const handleBsChange = (valStr: string) => {
    setFormError(null);
    setMontoBs(valStr);
    const parsed = parseFloat(valStr);
    if (!isNaN(parsed) && parsed >= 0 && tasaCambio > 0) {
      setMontoUSD((parsed / tasaCambio).toFixed(2));
    } else {
      setMontoUSD('');
    }
  };

  const handleTasaChange = (valStr: string) => {
    const rate = parseFloat(valStr) || 0;
    setTasaCambio(rate);
    const usd = parseFloat(String(montoUSD));
    if (!isNaN(usd) && usd >= 0 && rate > 0) {
      setMontoBs((usd * rate).toFixed(2));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalUSD = parseFloat(String(montoUSD)) || 0;
    const finalBs = parseFloat(String(montoBs)) || 0;

    if (finalUSD <= 0) {
      setFormError('Por favor introduce un monto de inversión válido mayor a 0.');
      return;
    }
    setFormError(null);

    const existingGastos = initialData?.gastos || [];
    const totalGastadoUSD = existingGastos.reduce((sum, g) => sum + g.montoUSD, 0);
    const totalGastadoBs = existingGastos.reduce((sum, g) => sum + g.montoBs, 0);
    const saldoDisponibleUSD = Math.max(0, finalUSD - totalGastadoUSD);
    const saldoDisponibleBs = Math.max(0, finalBs - totalGastadoBs);

    let estado: 'disponible' | 'parcial' | 'agotado' = 'disponible';
    if (saldoDisponibleUSD <= 0) estado = 'agotado';
    else if (totalGastadoUSD > 0) estado = 'parcial';

    const savedInvestment: ExternalInvestment = {
      id: initialData?.id || `inv-${Date.now()}`,
      fecha,
      inversionista: inversionista.trim() || 'Hermano (Inversionista)',
      montoUSD: finalUSD,
      montoBs: finalBs,
      tasaCambio: tasaCambio > 0 ? tasaCambio : 805,
      metodoEntrada,
      destino: destino.trim() || 'Aporte de Inversión',
      descripcion: descripcion.trim(),
      gastos: existingGastos,
      totalGastadoUSD,
      totalGastadoBs,
      saldoDisponibleUSD,
      saldoDisponibleBs,
      estado,
      notas: notas.trim(),
      createdAt: initialData?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };

    onSave(savedInvestment);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain">
      <div
        {...dialogProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-xl w-full border border-slate-200 dark:border-[#292f42] shadow-2xl overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#292f42] flex items-center justify-between bg-slate-50/80 dark:bg-[#1a1e2b]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-300">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h3 id={titleId} className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                {initialData ? 'Editar Inversión Externa' : 'Registrar Entrada de Inversión'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Aporte de capital para Canelia calculado en dólares y bolívares
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#242938]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {formError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          {/* Inversionista + Shortcuts */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Inversionista / Hermano *
            </label>
            <input
              type="text"
              required
              value={inversionista}
              onChange={(e) => setInversionista(e.target.value)}
              placeholder="Ej: Hermano (Socio Inversionista), Juan Abreu..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
            />
            {/* Quick shortcuts */}
            <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
              <span className="text-[11px] text-slate-400">Sugerencias:</span>
              {['Hermano (Socio Inversionista)', 'Socio Familiar', 'Inversionista Externo'].map((label) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setInversionista(label)}
                  className="px-2 py-0.5 rounded-md text-[11px] bg-slate-100 dark:bg-[#202533] text-slate-600 dark:text-slate-300 hover:bg-amber-100 dark:hover:bg-amber-950/40 transition-colors"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Fecha y Tasa de Cambio */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                Fecha del Aporte *
              </label>
              <input
                type="date"
                required
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                Tasa de Cambio (Bs./USD) *
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={tasaCambio}
                onChange={(e) => handleTasaChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
              />
            </div>
          </div>

          {/* Montos Duales (USD y Bs.) con conversión automática */}
          <div className="p-3.5 rounded-xl bg-amber-500/5 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950 dark:text-amber-200">
              <DollarSign className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Monto de la Entrada de Dinero (Conversión Instantánea)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Monto en Dólares ($ USD) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-sm font-bold text-slate-400">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={montoUSD}
                    onChange={(e) => handleUSDChange(e.target.value)}
                    placeholder="Ej: 300.00"
                    className="w-full pl-8 pr-3.5 py-2 rounded-lg border border-slate-300 dark:border-[#2d3448] bg-white dark:bg-[#151821] text-sm font-black text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Equivalente en Bolívares (Bs.) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs font-bold text-slate-400">Bs.</span>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={montoBs}
                    onChange={(e) => handleBsChange(e.target.value)}
                    placeholder="Ej: 241500.00"
                    className="w-full pl-9 pr-3.5 py-2 rounded-lg border border-slate-300 dark:border-[#2d3448] bg-white dark:bg-[#151821] text-sm font-black text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Método de Entrada */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Método de Entrada del Dinero
            </label>
            <select
              value={metodoEntrada}
              onChange={(e) => setMetodoEntrada(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
            >
              <option value="efectivo_usd">💵 Efectivo Dólares ($ USD)</option>
              <option value="zelle">📱 Zelle (Dólares Digitales)</option>
              <option value="pagomovil">📲 Pago Móvil (Bolívares)</option>
              <option value="transferencia">🏦 Transferencia Bancaria</option>
              <option value="efectivo_bs">💵 Efectivo Bolívares (Bs.)</option>
              <option value="binance">🪙 Binance / Cripto (USDT)</option>
              <option value="otro">📦 Otro método</option>
            </select>
          </div>

          {/* Destino o Propósito */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Destino / Propósito General *
            </label>
            <input
              type="text"
              required
              value={destino}
              onChange={(e) => setDestino(e.target.value)}
              placeholder="Ej: Equipamiento de repostería, Insumos, Horno nuevo, Fondo de caja..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
            />
          </div>

          {/* Descripción Detallada: Para qué fue ese dinero */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Descripción Detallada (¿Para qué fue ese dinero y en qué se acordó usarlo?) *
            </label>
            <textarea
              required
              rows={3}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Describe detalladamente el destino de los fondos. Ej: Mi hermano aportó este dinero para comprar una batidora industrial, 6 moldes nuevos y dejar un remanente para bultos de harina..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
            />
          </div>

          {/* Notas Adicionales */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Notas u Observaciones Adicionales (Opcional)
            </label>
            <input
              type="text"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder="Ej: Acordamos revisar rendimientos a final de mes..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white"
            />
          </div>

          {/* Submit buttons */}
          <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-200 dark:border-[#292f42]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-semibold hover:bg-slate-100 dark:hover:bg-[#1c202c] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] text-white dark:text-slate-950 text-xs sm:text-sm font-bold shadow-xs cursor-pointer"
            >
              {initialData ? 'Guardar Cambios' : 'Registrar Inversión'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// -------------------------------------------------------------
// SUB-MODAL 2: FORMULARIO DE GASTO REALIZADO CON LA INVERSIÓN
// -------------------------------------------------------------
interface ExpenseItemModalProps {
  isOpen: boolean;
  investment: ExternalInvestment;
  initialExpense?: InvestmentExpenseItem;
  tasaDolarActual: number;
  onClose: () => void;
  onSaveExpense: (expense: InvestmentExpenseItem) => void;
}

const ExpenseItemModal: React.FC<ExpenseItemModalProps> = ({
  isOpen,
  investment,
  initialExpense,
  tasaDolarActual,
  onClose,
  onSaveExpense,
}) => {
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });
  const [fecha, setFecha] = useState(initialExpense?.fecha || getCaracasTodayDate());
  const [concepto, setConcepto] = useState(initialExpense?.concepto || '');
  const [categoria, setCategoria] = useState<any>(initialExpense?.categoria || 'equipamiento');
  const [tasaCambio, setTasaCambio] = useState<number>(initialExpense?.tasaCambio || investment.tasaCambio || tasaDolarActual || 805);
  const [montoUSD, setMontoUSD] = useState<number | string>(initialExpense?.montoUSD || '');
  const [montoBs, setMontoBs] = useState<number | string>(initialExpense?.montoBs || '');
  const [proveedor, setProveedor] = useState(initialExpense?.proveedor || '');
  const [comprobante, setComprobante] = useState(initialExpense?.comprobante || '');
  const [notas, setNotas] = useState(initialExpense?.notas || '');
  const [formError, setFormError] = useState<string | null>(null);

  // Conversions
  const handleUSDChange = (valStr: string) => {
    setFormError(null);
    setMontoUSD(valStr);
    const parsed = parseFloat(valStr);
    if (!isNaN(parsed) && parsed >= 0 && tasaCambio > 0) {
      setMontoBs((parsed * tasaCambio).toFixed(2));
    } else {
      setMontoBs('');
    }
  };

  const handleBsChange = (valStr: string) => {
    setFormError(null);
    setMontoBs(valStr);
    const parsed = parseFloat(valStr);
    if (!isNaN(parsed) && parsed >= 0 && tasaCambio > 0) {
      setMontoUSD((parsed / tasaCambio).toFixed(2));
    } else {
      setMontoUSD('');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalUSD = parseFloat(String(montoUSD)) || 0;
    const finalBs = parseFloat(String(montoBs)) || 0;

    if (!concepto.trim()) {
      setFormError('Por favor indica en qué se gastó el dinero.');
      return;
    }

    if (finalUSD <= 0) {
      setFormError('Por favor introduce un monto de gasto válido mayor a 0.');
      return;
    }
    setFormError(null);

    const savedExpense: InvestmentExpenseItem = {
      id: initialExpense?.id || `inv-exp-${Date.now()}`,
      fecha,
      concepto: concepto.trim(),
      montoUSD: finalUSD,
      montoBs: finalBs,
      tasaCambio: tasaCambio > 0 ? tasaCambio : 805,
      proveedor: proveedor.trim(),
      categoria,
      comprobante: comprobante.trim(),
      notas: notas.trim(),
      createdAt: initialExpense?.createdAt || Date.now(),
    };

    onSaveExpense(savedExpense);
  };

  // Remaining budget preview
  const numUSD = parseFloat(String(montoUSD)) || 0;
  const currentAvailable = investment.saldoDisponibleUSD + (initialExpense?.montoUSD || 0);
  const isExceeding = numUSD > currentAvailable;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs overflow-y-auto overscroll-contain">
      <div
        {...dialogProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-lg w-full border border-slate-200 dark:border-[#292f42] shadow-2xl overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#292f42] flex items-center justify-between bg-slate-50/80 dark:bg-[#1a1e2b]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-300">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h3 id={titleId} className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                {initialExpense ? 'Editar Gasto de Inversión' : 'Registrar en qué se Gastó el Dinero'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Inversión: <strong>{investment.inversionista}</strong> (Saldo disponible: {formatUSD(currentAvailable)})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#242938]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {formError && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          {/* Concepto / En qué se gastó */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Concepto / ¿En qué se gastó? *
            </label>
            <input
              type="text"
              required
              value={concepto}
              onChange={(e) => setConcepto(e.target.value)}
              placeholder="Ej: Batidora industrial 7L, 5 Sacos de Harina, Moldes de aluminio..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
            />
          </div>

          {/* Fecha & Categoría */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                Fecha de la Compra *
              </label>
              <input
                type="date"
                required
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                Categoría del Gasto
              </label>
              <select
                value={categoria}
                onChange={(e) => setCategoria(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
              >
                <option value="equipamiento">🍳 Maquinaria & Equipamiento</option>
                <option value="insumos">🌾 Materia Prima & Insumos</option>
                <option value="infraestructura">🏠 Remodelación & Espacio</option>
                <option value="marketing">📸 Publicidad & Empaque</option>
                <option value="otro">📦 Otro gasto</option>
              </select>
            </div>
          </div>

          {/* Montos Duales con Conversión */}
          <div className="p-3.5 rounded-xl bg-amber-500/5 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-amber-950 dark:text-amber-200">
              <span className="flex items-center gap-1.5">
                <DollarSign className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>Monto del Gasto (USD y Bolívares)</span>
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-normal">
                Tasa: {formatBs(tasaCambio)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Monto ($ USD) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2 text-sm font-bold text-slate-400">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={montoUSD}
                    onChange={(e) => handleUSDChange(e.target.value)}
                    placeholder="Ej: 150.00"
                    className="w-full pl-8 pr-3.5 py-2 rounded-lg border border-slate-300 dark:border-[#2d3448] bg-white dark:bg-[#151821] text-sm font-black text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Monto en Bolívares (Bs.) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2 text-xs font-bold text-slate-400">Bs.</span>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={montoBs}
                    onChange={(e) => handleBsChange(e.target.value)}
                    placeholder="Ej: 120750.00"
                    className="w-full pl-9 pr-3.5 py-2 rounded-lg border border-slate-300 dark:border-[#2d3448] bg-white dark:bg-[#151821] text-sm font-black text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 focus:outline-hidden"
                  />
                </div>
              </div>
            </div>

            {/* Warning if exceeding available balance */}
            {isExceeding && (
              <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>
                  Atención: El monto ingresado (${numUSD.toFixed(2)}) supera el saldo disponible actual (${currentAvailable.toFixed(2)}).
                </span>
              </div>
            )}
          </div>

          {/* Proveedor & Comprobante */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                Proveedor / Comercio
              </label>
              <input
                type="text"
                value={proveedor}
                onChange={(e) => setProveedor(e.target.value)}
                placeholder="Ej: Equipos del Centro C.A."
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                N° Factura / Comprobante
              </label>
              <input
                type="text"
                value={comprobante}
                onChange={(e) => setComprobante(e.target.value)}
                placeholder="Ej: Fact #10294 o Ref Pago"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Notas */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Notas u Observaciones del Gasto (Opcional)
            </label>
            <input
              type="text"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder="Ej: Incluye garantía de 1 año y accesorios de amasado..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#2d3448] bg-slate-50 dark:bg-[#1c202c] text-xs sm:text-sm text-slate-900 dark:text-white"
            />
          </div>

          {/* Submit buttons */}
          <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-200 dark:border-[#292f42]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448] text-slate-700 dark:text-slate-300 text-xs sm:text-sm font-semibold hover:bg-slate-100 dark:hover:bg-[#1c202c] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] text-white dark:text-slate-950 text-xs sm:text-sm font-bold shadow-xs cursor-pointer"
            >
              {initialExpense ? 'Guardar Cambios' : 'Registrar Gasto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
