import React, { useState, useMemo, useEffect } from 'react';
import { 
  Plus, 
  Search, 
  Trash2, 
  Edit3, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  DollarSign, 
  Calendar, 
  Phone, 
  User, 
  Cake, 
  ArrowRight, 
  Receipt, 
  ChevronDown, 
  ChevronUp, 
  Share2, 
  Sparkles,
  ShoppingBag,
  ExternalLink,
  X
} from 'lucide-react';
import { CustomerDebt, DebtCakeItem, DebtPayment, ProductCatalogItem, Sale } from '../types';
import { formatBs, formatUSD, getCaracasTodayDate } from '../utils/calculations';
import { loadDebtsFromStorage, saveDebtsToStorage, markDebtAsDeleted, getDeletedDebtIds } from '../utils/storage';
import { saveDebtsToCloud, subscribeToCloudDebts } from '../utils/cloudSync';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface PendingDebtsSectionProps {
  tasaEuroActual?: number;
  tasaDolarActual?: number;
  catalog: ProductCatalogItem[];
  currencyMode: 'Bs' | 'USD' | 'both';
  onRegisterSaleFromDebt?: (debt: CustomerDebt) => void;
}

export const PendingDebtsSection: React.FC<PendingDebtsSectionProps> = ({
  tasaEuroActual = 865,
  tasaDolarActual = 804.81,
  catalog,
  currencyMode,
  onRegisterSaleFromDebt,
}) => {
  const [debts, setDebts] = useState<CustomerDebt[]>(() => loadDebtsFromStorage());
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending_or_partial' | 'paid'>('all');
  
  // Modals state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<CustomerDebt | null>(null);
  const [debtToPay, setDebtToPay] = useState<CustomerDebt | null>(null);
  const [debtToDelete, setDebtToDelete] = useState<CustomerDebt | null>(null);
  const [expandedDebtId, setExpandedDebtId] = useState<string | null>(null);

  const formA11y = useModalAccessibility({
    isOpen: isFormOpen,
    onClose: () => setIsFormOpen(false),
  });
  const payA11y = useModalAccessibility({
    isOpen: Boolean(debtToPay),
    onClose: () => setDebtToPay(null),
  });
  const deleteA11y = useModalAccessibility({
    isOpen: Boolean(debtToDelete),
    onClose: () => setDebtToDelete(null),
  });

  // Form State for Create/Edit
  const [formCliente, setFormCliente] = useState('');
  const [formTelefono, setFormTelefono] = useState('');
  const [formFecha, setFormFecha] = useState(() => getCaracasTodayDate());
  const [formNotas, setFormNotas] = useState('');
  const [formAbonoInicialUSD, setFormAbonoInicialUSD] = useState('');
  const [formTasaEuro, setFormTasaEuro] = useState<number>(tasaEuroActual || 865);
  const [formItems, setFormItems] = useState<DebtCakeItem[]>([
    { id: '1', nombre: 'Torta Pequeña', cantidad: 2, precioUnitarioUSD: 9, subtotalUSD: 18 },
    { id: '2', nombre: 'Torta Grande', cantidad: 1, precioUnitarioUSD: 14, subtotalUSD: 14 }
  ]);

  // Payment Modal State
  const [paymentAmountUSD, setPaymentAmountUSD] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('efectivo_usd');
  const [paymentDate, setPaymentDate] = useState(() => getCaracasTodayDate());
  const [paymentNote, setPaymentNote] = useState('');

  // Persist to storage whenever debts change
  useEffect(() => {
    saveDebtsToStorage(debts);
  }, [debts]);

  // Sync debts bidirectionally with Firestore settings/customerDebts so Telegram matches web exactly
  const persistDebtsToCloud = (nextList: CustomerDebt[], deletedIds?: string[]) => {
    saveDebtsToCloud(nextList, deletedIds ? { deletedIds } : undefined).catch((err) => {
      console.warn('[DebtsSync] Could not sync debts to cloud:', err);
    });
  };

  useEffect(() => {
    let cloudHasDoc = false;
    const unsubscribe = subscribeToCloudDebts((cloudDebts) => {
      cloudHasDoc = true;
      const deletedIds = getDeletedDebtIds();
      setDebts((prevLocal) => {
        const mergedMap = new Map<string, CustomerDebt>();
        for (const item of cloudDebts) {
          if (item && item.id && !deletedIds.has(item.id)) {
            mergedMap.set(item.id, item);
          }
        }
        let localHadNewerOrExtra = false;
        for (const localItem of prevLocal) {
          if (!localItem || !localItem.id || deletedIds.has(localItem.id)) continue;
          const existing = mergedMap.get(localItem.id);
          if (!existing || (localItem.updatedAt || 0) > (existing.updatedAt || 0)) {
            mergedMap.set(localItem.id, localItem);
            localHadNewerOrExtra = true;
          }
        }
        const merged = Array.from(mergedMap.values()).sort(
          (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
        );
        if (localHadNewerOrExtra) {
          saveDebtsToCloud(merged).catch(() => {});
        }
        return merged;
      });
    });

    const initialPushTimer = setTimeout(() => {
      if (!cloudHasDoc) {
        const localNow = loadDebtsFromStorage().filter((d) => d && d.id && !getDeletedDebtIds().has(d.id));
        if (localNow.length > 0) {
          saveDebtsToCloud(localNow).catch(() => {});
        }
      }
    }, 1500);

    return () => {
      clearTimeout(initialPushTimer);
      unsubscribe();
    };
  }, []);

  // Keep form exchange rate in sync with live Euro rate if not manually editing
  useEffect(() => {
    if (tasaEuroActual && !editingDebt) {
      setFormTasaEuro(tasaEuroActual);
    }
  }, [tasaEuroActual, editingDebt]);

  // Derived calculations for the form
  const formTotalTortas = useMemo(() => {
    return formItems.reduce((sum, item) => sum + (Number(item.cantidad) || 0), 0);
  }, [formItems]);

  const formTotalUSD = useMemo(() => {
    return formItems.reduce((sum, item) => {
      const qty = Number(item.cantidad) || 0;
      const price = Number(item.precioUnitarioUSD) || 0;
      return sum + (qty * price);
    }, 0);
  }, [formItems]);

  const formTotalBs = useMemo(() => {
    const rate = formTasaEuro > 0 ? formTasaEuro : (tasaEuroActual || 865);
    return Number((formTotalUSD * rate).toFixed(2));
  }, [formTotalUSD, formTasaEuro, tasaEuroActual]);

  const countPersonasDeben = useMemo(() => {
    return debts.filter((d) => d.estado !== 'pagado' && d.saldoPendienteUSD > 0.01).length;
  }, [debts]);

  const countSaldados = useMemo(() => {
    return debts.filter((d) => d.estado === 'pagado').length;
  }, [debts]);

  // Filtered debts without search bar
  const filteredDebts = useMemo(() => {
    return debts
      .filter((d) => {
        if (statusFilter === 'pending_or_partial') {
          return d.estado === 'pendiente' || d.estado === 'parcial';
        }
        if (statusFilter === 'paid') {
          return d.estado === 'pagado';
        }
        return true;
      })
      .sort((a, b) => {
        // Unpaid first, then by date descending
        if (a.estado !== 'pagado' && b.estado === 'pagado') return -1;
        if (a.estado === 'pagado' && b.estado !== 'pagado') return 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
  }, [debts, statusFilter]);

  // Handlers for Form Items
  const handleAddItem = () => {
    setFormItems((prev) => [
      ...prev,
      {
        id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
        nombre: 'Torta',
        cantidad: 1,
        precioUnitarioUSD: 10,
        subtotalUSD: 10,
      }
    ]);
  };

  const handleUpdateItem = (index: number, field: keyof DebtCakeItem, value: any) => {
    setFormItems((prev) => {
      const next = [...prev];
      const target = { ...next[index], [field]: value };
      if (field === 'cantidad' || field === 'precioUnitarioUSD') {
        const qty = field === 'cantidad' ? Number(value) : target.cantidad;
        const price = field === 'precioUnitarioUSD' ? Number(value) : target.precioUnitarioUSD;
        target.subtotalUSD = Number((qty * price).toFixed(2));
      }
      next[index] = target;
      return next;
    });
  };

  const handleRemoveItem = (index: number) => {
    setFormItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleOpenCreateModal = () => {
    setEditingDebt(null);
    setFormCliente('');
    setFormTelefono('');
    setFormFecha(getCaracasTodayDate());
    setFormNotas('');
    setFormAbonoInicialUSD('');
    setFormTasaEuro(tasaEuroActual || 865);
    // Default with the user's explicit example: 2 at $9 and 1 at $14
    setFormItems([
      { id: '1', nombre: 'Torta Pequeña', cantidad: 2, precioUnitarioUSD: 9, subtotalUSD: 18 },
      { id: '2', nombre: 'Torta Grande', cantidad: 1, precioUnitarioUSD: 14, subtotalUSD: 14 }
    ]);
    setIsFormOpen(true);
  };

  const handleOpenEditModal = (debt: CustomerDebt) => {
    setEditingDebt(debt);
    setFormCliente(debt.cliente);
    setFormTelefono(debt.telefonoCliente || '');
    setFormFecha(debt.fecha);
    setFormNotas(debt.notas || '');
    setFormAbonoInicialUSD(debt.montoAbonadoUSD ? debt.montoAbonadoUSD.toString() : '');
    setFormTasaEuro(debt.tasaCambio && debt.tasaCambio > 0 ? debt.tasaCambio : (tasaEuroActual || 1));
    setFormItems(
      debt.items && debt.items.length > 0
        ? debt.items
        : [{ id: '1', nombre: 'Torta', cantidad: 1, precioUnitarioUSD: debt.totalUSD, subtotalUSD: debt.totalUSD }]
    );
    setIsFormOpen(true);
  };

  const handleSaveDebt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCliente.trim()) return;
    if (formItems.length === 0) return;

    const tasa = formTasaEuro > 0 ? formTasaEuro : (tasaEuroActual || 1);
    const totalUSD = formTotalUSD;
    const totalBs = Number((totalUSD * tasa).toFixed(2));

    const abonoInicial = parseFloat(formAbonoInicialUSD) || 0;
    const initialPayments: DebtPayment[] = editingDebt
      ? [...(Array.isArray(editingDebt.pagos) ? editingDebt.pagos : [])]
      : [];

    let totalAbonadoUSD = 0;
    let totalAbonadoBs = 0;

    if (editingDebt) {
      totalAbonadoUSD = editingDebt.montoAbonadoUSD || 0;
      const historicalPaidBs = initialPayments.reduce((sum, p) => sum + (Number(p?.montoBs) || 0), 0);
      totalAbonadoBs =
        historicalPaidBs > 0
          ? Number(historicalPaidBs.toFixed(2))
          : Number((editingDebt.montoAbonadoBs ?? totalAbonadoUSD * tasa).toFixed(2));
    } else if (abonoInicial > 0) {
      totalAbonadoUSD = abonoInicial;
      totalAbonadoBs = Number((abonoInicial * tasa).toFixed(2));
      initialPayments.push({
        id: 'pay-' + Date.now(),
        fecha: formFecha,
        montoUSD: abonoInicial,
        montoBs: totalAbonadoBs,
        metodoPago: 'efectivo_usd',
        nota: 'Abono inicial al registrar la deuda',
        createdAt: Date.now(),
      });
    }

    const saldoUSD = Math.max(0, Number((totalUSD - totalAbonadoUSD).toFixed(2)));
    const saldoBs = Math.max(0, Number((saldoUSD * tasa).toFixed(2)));

    let estado: 'pendiente' | 'parcial' | 'pagado' = 'pendiente';
    if (saldoUSD <= 0.01) {
      estado = 'pagado';
    } else if (totalAbonadoUSD > 0) {
      estado = 'parcial';
    }

    const newRecord: CustomerDebt = {
      id: editingDebt ? editingDebt.id : 'debt-' + Date.now(),
      cliente: formCliente.trim(),
      telefonoCliente: formTelefono.trim() || undefined,
      fecha: formFecha,
      items: formItems.map((it) => ({
        ...it,
        cantidad: Number(it.cantidad) || 1,
        precioUnitarioUSD: Number(it.precioUnitarioUSD) || 0,
        subtotalUSD: Number((Number(it.cantidad || 1) * Number(it.precioUnitarioUSD || 0)).toFixed(2)),
      })),
      totalCantidadTortas: formTotalTortas,
      totalUSD,
      totalBs,
      tasaCambio: tasa,
      montoAbonadoUSD: totalAbonadoUSD,
      montoAbonadoBs: totalAbonadoBs,
      saldoPendienteUSD: saldoUSD,
      saldoPendienteBs: saldoBs,
      estado,
      notas: formNotas.trim() || undefined,
      pagos: initialPayments,
      createdAt: editingDebt ? editingDebt.createdAt : Date.now(),
      updatedAt: Date.now(),
    };

    setDebts((prev) => {
      const next = editingDebt
        ? prev.map((d) => (d.id === editingDebt.id ? newRecord : d))
        : [newRecord, ...prev];
      persistDebtsToCloud(next);
      return next;
    });

    setIsFormOpen(false);
  };

  const handleOpenPaymentModal = (debt: CustomerDebt) => {
    setDebtToPay(debt);
    setPaymentAmountUSD(debt.saldoPendienteUSD > 0 ? debt.saldoPendienteUSD.toString() : '');
    setPaymentMethod('efectivo_usd');
    setPaymentDate(getCaracasTodayDate());
    setPaymentNote('');
  };

  const handleSavePayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!debtToPay) return;
    const amountUSD = parseFloat(paymentAmountUSD);
    if (!amountUSD || amountUSD <= 0) return;

    const tasa = debtToPay.tasaCambio && debtToPay.tasaCambio > 0 ? debtToPay.tasaCambio : (tasaEuroActual || 1);
    const amountBs = Number((amountUSD * tasa).toFixed(2));

    const newPayment: DebtPayment = {
      id: 'pay-' + Date.now(),
      fecha: paymentDate,
      montoUSD: amountUSD,
      montoBs: amountBs,
      metodoPago: paymentMethod,
      nota: paymentNote.trim() || undefined,
      createdAt: Date.now(),
    };

    const existingPagos = Array.isArray(debtToPay.pagos) ? debtToPay.pagos : [];
    const updatedPagos = [...existingPagos, newPayment];
    const newTotalAbonadoUSD = Number(((debtToPay.montoAbonadoUSD || 0) + amountUSD).toFixed(2));
    const prevPaidBs =
      typeof debtToPay.montoAbonadoBs === 'number' && debtToPay.montoAbonadoBs >= 0
        ? debtToPay.montoAbonadoBs
        : existingPagos.reduce((sum, p) => sum + (Number(p?.montoBs) || 0), 0);
    const newTotalAbonadoBs = Number((prevPaidBs + amountBs).toFixed(2));
    const newSaldoUSD = Math.max(0, Number((debtToPay.totalUSD - newTotalAbonadoUSD).toFixed(2)));
    const newSaldoBs = Math.max(0, Number((newSaldoUSD * tasa).toFixed(2)));

    const newEstado: 'pendiente' | 'parcial' | 'pagado' =
      newSaldoUSD <= 0.01 ? 'pagado' : 'parcial';

    const updatedDebt: CustomerDebt = {
      ...debtToPay,
      pagos: updatedPagos,
      montoAbonadoUSD: newTotalAbonadoUSD,
      montoAbonadoBs: newTotalAbonadoBs,
      saldoPendienteUSD: newSaldoUSD,
      saldoPendienteBs: newSaldoBs,
      estado: newEstado,
      tasaCambio: tasa,
      updatedAt: Date.now(),
    };

    setDebts((prev) => {
      const next = prev.map((d) => (d.id === debtToPay.id ? updatedDebt : d));
      persistDebtsToCloud(next);
      return next;
    });
    setDebtToPay(null);
  };

  const handleDeleteDebt = (id: string) => {
    markDebtAsDeleted(id);
    setDebts((prev) => {
      const next = prev.filter((d) => d.id !== id);
      persistDebtsToCloud(next, [id]);
      return next;
    });
    setDebtToDelete(null);
  };

  const handleMarkAsFullyPaid = (debt: CustomerDebt) => {
    if (debt.saldoPendienteUSD <= 0.01) return;
    const tasa = debt.tasaCambio && debt.tasaCambio > 0 ? debt.tasaCambio : (tasaEuroActual || 1);
    const remainingUSD = debt.saldoPendienteUSD;
    const remainingBs = Number((remainingUSD * tasa).toFixed(2));

    const quickPayment: DebtPayment = {
      id: 'pay-' + Date.now(),
      fecha: getCaracasTodayDate(),
      montoUSD: remainingUSD,
      montoBs: remainingBs,
      metodoPago: 'efectivo_usd',
      nota: 'Pago total directo',
      createdAt: Date.now(),
    };

    const existingPagos = Array.isArray(debt.pagos) ? debt.pagos : [];
    const prevPaidBs =
      typeof debt.montoAbonadoBs === 'number' && debt.montoAbonadoBs >= 0
        ? debt.montoAbonadoBs
        : existingPagos.reduce((sum, p) => sum + (Number(p?.montoBs) || 0), 0);

    const updated: CustomerDebt = {
      ...debt,
      pagos: [...existingPagos, quickPayment],
      montoAbonadoUSD: debt.totalUSD,
      montoAbonadoBs: Number((prevPaidBs + remainingBs).toFixed(2)),
      saldoPendienteUSD: 0,
      saldoPendienteBs: 0,
      estado: 'pagado',
      tasaCambio: tasa,
      updatedAt: Date.now(),
    };

    setDebts((prev) => {
      const next = prev.map((d) => (d.id === debt.id ? updated : d));
      persistDebtsToCloud(next);
      return next;
    });
  };

  return (
    <section id="cuentas-por-cobrar-section" className="mt-10 pt-6 border-t-2 border-dashed border-slate-300 dark:border-[#2d3448] space-y-4">
      
      {/* Section Header */}
      <div className="card-interactive flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-[#151821] p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-[#292f42] shadow-xs">
        <div className="flex items-start gap-3.5">
          <div className="p-3 rounded-xl bg-amber-500/10 text-amber-600 dark:text-[#F8801D] border border-amber-500/20 shrink-0">
            <Receipt className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
                Cuentas por Cobrar & Deudores de Tortas
              </h2>
              <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800/40">
                Cobro a Tasa Euro: {tasaEuroActual.toFixed(2)} Bs.
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-normal">
              Lista de deudores y tortas pendientes de cobro calculadas a tasa Dólar Euro.
            </p>
          </div>
        </div>

        {/* Header Actions */}
        <div className="flex items-center gap-2 self-start sm:self-center">
          {/* Quick Filter Tabs */}
          <div className="flex items-center p-1 bg-slate-100 dark:bg-[#1a1e2a] rounded-xl border border-slate-200 dark:border-[#292f42] text-xs">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-2.5 py-1 rounded-lg font-medium text-[11px] transition-all cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-white dark:bg-[#252b3d] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Todos ({debts.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('pending_or_partial')}
              className={`px-2.5 py-1 rounded-lg font-medium text-[11px] transition-all cursor-pointer ${
                statusFilter === 'pending_or_partial'
                  ? 'bg-rose-500 text-white shadow-xs'
                  : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
              }`}
            >
              Pendientes ({countPersonasDeben})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('paid')}
              className={`px-2.5 py-1 rounded-lg font-medium text-[11px] transition-all cursor-pointer ${
                statusFilter === 'paid'
                  ? 'bg-emerald-500 text-white shadow-xs'
                  : 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
              }`}
            >
              Saldados ({countSaldados})
            </button>
          </div>

          {/* Action Button */}
          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-[#F8801D] hover:bg-[#ffa04d] rounded-xl shadow-md transition-all active:scale-95 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Anotar Deuda</span>
          </button>
        </div>
      </div>

      {/* Debts Table / List */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl border border-slate-200 dark:border-[#292f42] overflow-hidden shadow-xs">
        {filteredDebts.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-500 dark:text-[#F8801D] mx-auto flex items-center justify-center mb-3">
              <Cake className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1">
              {statusFilter !== 'all' ? 'No hay registros en este filtro' : 'No hay cuentas por cobrar registradas'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mb-4 font-normal">
              Anota a cualquier cliente que te deba tortas para llevar el control exacto de quién te debe, cuánto y qué tortas llevó.
            </p>
            <button
              type="button"
              onClick={handleOpenCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-[#F8801D] hover:bg-[#ffa04d] rounded-xl cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Anotar Primera Deuda</span>
            </button>
          </div>
        ) : (
          <>
          {/* Mobile Debt Cards (<=640px) */}
          <div className="min-[641px]:hidden p-3 space-y-3">
            {filteredDebts.map((debt) => {
              const isExpanded = expandedDebtId === debt.id;
              const isPaid = debt.estado === 'pagado';
              const isPartial = debt.estado === 'parcial';

              return (
                <article
                  key={debt.id}
                  className={`card-interactive rounded-2xl border overflow-hidden transition-colors ${
                    isPaid
                      ? 'opacity-80 bg-[#161a24]/50 border-[#292f42]'
                      : isPartial
                      ? 'bg-amber-950/15 border-amber-800/40'
                      : 'bg-rose-950/15 border-rose-800/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedDebtId(isExpanded ? null : debt.id)}
                    aria-expanded={isExpanded}
                    className="w-full text-left p-4 space-y-2.5 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[11px] font-medium text-slate-300">{debt.fecha}</span>
                          {isPaid && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-950/70 text-emerald-300 border border-emerald-700/60">
                              <CheckCircle2 className="w-3 h-3" />
                              Pagado ✓
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-white truncate">{debt.cliente}</div>
                        <div className="text-[11px] text-slate-300">
                          {debt.totalCantidadTortas} {debt.totalCantidadTortas === 1 ? 'torta' : 'tortas'} · Total {formatUSD(debt.totalUSD)}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-[11px] text-slate-400 block">
                          {isPaid ? 'Saldo' : 'Pendiente'}
                        </span>
                        <div
                          className={`text-base font-extrabold ${
                            isPaid
                              ? 'text-slate-400 line-through'
                              : isPartial
                              ? 'text-amber-300'
                              : 'text-rose-400'
                          }`}
                        >
                          {formatUSD(debt.saldoPendienteUSD)}
                        </div>
                        {!isPaid && (
                          <div className={`text-[11px] font-semibold ${isPartial ? 'text-amber-300/80' : 'text-rose-400/80'}`}>
                            {formatBs(debt.saldoPendienteBs)}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[11px] text-slate-300">
                      <span>Abonado: <strong className="text-emerald-400">{formatUSD(debt.montoAbonadoUSD)}</strong></span>
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <span>{isExpanded ? 'Ocultar' : 'Detalle'}</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-amber-300" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-4 pb-4 pt-3 border-t border-white/10 bg-[#10131c] space-y-3 text-xs">
                      {debt.telefonoCliente && (
                        <a
                          href={`https://wa.me/${debt.telefonoCliente.replace(/\D/g, '')}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-[#F8801D] hover:underline inline-flex items-center gap-1.5"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>{debt.telefonoCliente}</span>
                        </a>
                      )}
                      {debt.notas && (
                        <p className="text-xs text-slate-300 italic bg-[#151821] p-2.5 rounded-xl border border-[#292f42]">
                          "{debt.notas}"
                        </p>
                      )}
                      <div className="space-y-1">
                        {debt.items.map((item, idx) => (
                          <div key={idx} className="flex items-center justify-between text-xs text-slate-200">
                            <span>
                              <strong className="text-amber-300">{item.cantidad}x</strong> {item.nombre}
                            </span>
                            <span className="text-slate-300 font-semibold">${item.subtotalUSD}</span>
                          </div>
                        ))}
                      </div>
                      {debt.pagos && debt.pagos.length > 0 && (
                        <div className="pt-2 border-t border-white/10 space-y-1">
                          <span className="text-[11px] font-bold text-slate-300 block">Abonos registrados:</span>
                          {debt.pagos.map((p, pIdx) => (
                            <div key={p.id || pIdx} className="flex justify-between text-[11px] text-slate-300">
                              <span>{p.fecha} · {p.metodoPago?.replace('_', ' ') || 'Efectivo'}</span>
                              <span className="font-bold text-emerald-400">+{formatUSD(p.montoUSD)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                        {!isPaid && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenPaymentModal(debt)}
                              className="flex-1 min-h-[38px] px-3 py-1.5 text-xs font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl inline-flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <DollarSign className="w-3.5 h-3.5" />
                              <span>Abonar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMarkAsFullyPaid(debt)}
                              className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-emerald-300 bg-emerald-950/60 border border-emerald-700/50 rounded-xl inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Saldar</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenEditModal(debt)}
                          className="btn-ghost min-h-[38px] px-3 py-1.5 text-xs rounded-xl border border-[#2d3448] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDebtToDelete(debt)}
                          className="btn-danger min-h-[38px] px-3 py-1.5 text-xs rounded-xl inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Borrar</span>
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Desktop & Tablet Debts Table (>640px) */}
          <div className="hidden min-[641px]:block overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#191d28] border-b border-slate-200 dark:border-[#292f42] text-slate-500 dark:text-slate-400 text-[11px]">
                  <th className="py-3 px-4 font-medium">Fecha</th>
                  <th className="py-3 px-4 font-medium">Persona / Cliente</th>
                  <th className="py-3 px-4 font-medium">Tortas Debidas (Detalle)</th>
                  <th className="py-3 px-3 text-right font-medium">Total Deuda</th>
                  <th className="py-3 px-3 text-right font-medium">Abonado</th>
                  <th className="py-3 px-3 text-right font-medium">Saldo Pendiente</th>
                  <th className="py-3 px-3 text-center font-medium">Estado</th>
                  <th className="py-3 px-4 text-center font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#242938]">
                {filteredDebts.map((debt) => {
                  const isExpanded = expandedDebtId === debt.id;
                  const isPaid = debt.estado === 'pagado';
                  const isPartial = debt.estado === 'parcial';

                  return (
                    <React.Fragment key={debt.id}>
                      <tr className={`transition-colors ${
                        isPaid
                          ? 'opacity-75 bg-slate-50/40 dark:bg-[#161a24]/30 hover:bg-[#1b202c]/50'
                          : isPartial
                          ? 'bg-amber-950/15 hover:bg-amber-950/25'
                          : 'bg-rose-950/15 hover:bg-rose-950/25'
                      }`}>
                        
                        {/* Fecha */}
                        <td className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300 font-medium">
                          <div className="flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            <span>{debt.fecha}</span>
                          </div>
                        </td>

                        {/* Cliente */}
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{debt.cliente}</span>
                          </div>
                          {debt.telefonoCliente && (
                            <a
                              href={`https://wa.me/${debt.telefonoCliente.replace(/\D/g, '')}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-amber-600 dark:text-[#F8801D] hover:underline flex items-center gap-1 mt-0.5"
                              title="Contactar por WhatsApp"
                            >
                              <Phone className="w-3 h-3" />
                              <span>{debt.telefonoCliente}</span>
                            </a>
                          )}
                          {debt.notas && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 italic mt-0.5 line-clamp-1">
                              "{debt.notas}"
                            </div>
                          )}
                        </td>

                        {/* Detalle de Tortas (ej: 2 en 9 y 1 en 14) */}
                        <td className="py-3 px-4">
                          <div className="space-y-1">
                            {debt.items && debt.items.length > 0 ? (
                              debt.items.map((item, idx) => (
                                <div key={idx} className="flex items-center gap-1.5 text-xs">
                                  <span className="px-1.5 py-0.5 font-bold rounded bg-amber-100 dark:bg-[#252834] text-amber-900 dark:text-amber-200 text-[10px]">
                                    {item.cantidad}x
                                  </span>
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                                    {item.nombre}
                                  </span>
                                  <span className="text-slate-400 text-[11px]">
                                    (${item.precioUnitarioUSD} c/u = ${item.subtotalUSD})
                                  </span>
                                </div>
                              ))
                            ) : (
                              <span className="text-slate-500">Sin detalle</span>
                            )}
                            <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 pt-0.5">
                              Total: {debt.totalCantidadTortas} {debt.totalCantidadTortas === 1 ? 'torta' : 'tortas'}
                            </div>
                          </div>
                        </td>

                        {/* Total Deuda */}
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {formatUSD(debt.totalUSD)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatBs(debt.totalBs)}
                          </div>
                        </td>

                        {/* Monto Abonado */}
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {formatUSD(debt.montoAbonadoUSD)}
                          </div>
                          {debt.pagos && debt.pagos.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedDebtId(isExpanded ? null : debt.id)}
                              className="text-[10px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 inline-flex items-center gap-0.5 underline cursor-pointer"
                            >
                              <span>{debt.pagos.length} {debt.pagos.length === 1 ? 'pago' : 'pagos'}</span>
                              {isExpanded ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
                            </button>
                          )}
                        </td>

                        {/* Saldo Pendiente */}
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className={`font-black text-sm ${
                            isPaid
                              ? 'text-slate-400 line-through'
                              : isPartial
                              ? 'text-amber-300'
                              : 'text-rose-400'
                          }`}>
                            {formatUSD(debt.saldoPendienteUSD)}
                          </div>
                          {!isPaid && (
                            <div className={`text-[11px] font-bold ${
                              isPartial ? 'text-amber-300/80' : 'text-rose-400/80'
                            }`}>
                              {formatBs(debt.saldoPendienteBs)}
                            </div>
                          )}
                        </td>

                        {/* Estado Badge: solo aparece para "Pagado ✓"; pendiente se comunica con saldo y color de fila */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {isPaid ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800/40">
                              <CheckCircle2 className="w-3 h-3" />
                              Pagado ✓
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400" aria-label={isPartial ? 'Abono parcial pendiente' : 'Saldo pendiente'}>
                              —
                            </span>
                          )}
                        </td>

                        {/* Acciones */}
                        <td className="py-3 px-4 whitespace-nowrap text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            
                            {/* Registrar Abono */}
                            {!isPaid && (
                              <button
                                type="button"
                                onClick={() => handleOpenPaymentModal(debt)}
                                className="px-2 py-1 text-[11px] font-bold text-slate-900 bg-emerald-400 hover:bg-emerald-300 dark:bg-emerald-500 dark:hover:bg-emerald-400 rounded-lg shadow-xs transition-colors flex items-center gap-1 cursor-pointer"
                                title="Registrar abono de dinero"
                              >
                                <DollarSign className="w-3 h-3 stroke-[3]" />
                                <span>Abonar</span>
                              </button>
                            )}

                            {/* Saldar Directo */}
                            {!isPaid && (
                              <button
                                type="button"
                                onClick={() => handleMarkAsFullyPaid(debt)}
                                className="p-1.5 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg transition-colors cursor-pointer"
                                title="Marcar como totalmente pagado / saldado"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                              </button>
                            )}

                            {/* Editar */}
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(debt)}
                              className="p-1.5 text-slate-500 hover:text-amber-600 dark:hover:text-[#F8801D] hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-lg transition-colors cursor-pointer"
                              title="Editar cliente o tortas"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>

                            {/* Eliminar */}
                            <button
                              type="button"
                              onClick={() => setDebtToDelete(debt)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition-colors cursor-pointer"
                              title="Eliminar deudor"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>

                      </tr>

                      {/* Expandable Payment History Row */}
                      {isExpanded && debt.pagos && debt.pagos.length > 0 && (
                        <tr className="bg-slate-100/70 dark:bg-[#12151d]">
                          <td colSpan={8} className="p-3">
                            <div className="max-w-2xl mx-auto bg-white dark:bg-[#1a1e2a] rounded-xl p-3 border border-slate-200 dark:border-[#2d3448] text-xs space-y-2 shadow-inner">
                              <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center justify-between">
                                <span>Historial de abonos recibidos de {debt.cliente}:</span>
                                <span className="text-[10px] text-slate-500">Tasa de referencia: {debt.tasaCambio || tasaDolarActual} Bs./$</span>
                              </div>
                              <div className="divide-y divide-slate-100 dark:divide-[#2a3044]">
                                {debt.pagos.map((p, pIdx) => (
                                  <div key={p.id || pIdx} className="py-1.5 flex items-center justify-between text-slate-600 dark:text-slate-300">
                                    <div className="flex items-center gap-2">
                                      <span className="font-medium text-slate-500">{p.fecha}</span>
                                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 dark:bg-[#242938] font-bold text-slate-700 dark:text-slate-300 uppercase">
                                        {p.metodoPago?.replace('_', ' ') || 'Efectivo'}
                                      </span>
                                      {p.nota && <span className="text-[11px] text-slate-400 italic">({p.nota})</span>}
                                    </div>
                                    <div className="font-bold text-emerald-600 dark:text-emerald-400">
                                      +{formatUSD(p.montoUSD)} ({formatBs(p.montoBs)})
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Modal: Crear / Editar Deuda */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/70 backdrop-blur-xs overflow-y-auto overscroll-contain">
          <motion.div
            {...formA11y.dialogProps}
            {...modalPanelMotionProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-2xl w-full p-4 sm:p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] my-auto focus:outline-hidden"
          >
            
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-[#292f42]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-[#F8801D] border border-amber-500/20">
                  <Cake className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={formA11y.titleId} className="text-base font-black text-slate-900 dark:text-white">
                    {editingDebt ? 'Modificar Cuenta por Cobrar' : 'Anotar Nueva Deuda de Tortas'}
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Detalla quién te debe, qué tortas llevó y los precios pactados
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                aria-label="Cerrar"
                className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveDebt} className="space-y-4 pt-4">
              
              {/* Cliente y Teléfono */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Nombre de la Persona / Cliente *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. Cliente 1, Cliente 2, etc."
                    value={formCliente}
                    onChange={(e) => setFormCliente(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Teléfono / WhatsApp
                  </label>
                  <input
                    type="tel"
                    placeholder="0412-1234567"
                    value={formTelefono}
                    onChange={(e) => setFormTelefono(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Fecha */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Fecha de entrega o fiado
                  </label>
                  <input
                    type="date"
                    required
                    value={formFecha}
                    onChange={(e) => setFormFecha(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Tasa Cobro (Dólar Euro BCV)
                  </label>
                  <div className="px-3 py-2 text-xs bg-amber-50 dark:bg-[#1a1e2a] border border-amber-300 dark:border-amber-600/40 text-amber-900 dark:text-amber-300 rounded-xl font-bold flex items-center justify-between">
                    <span>{tasaEuroActual.toFixed(2)} Bs. / €</span>
                    <span className="text-[10px] uppercase font-black px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-900/50">Cobro Euro</span>
                  </div>
                </div>
              </div>

              {/* Desglose de Tortas (El requerimiento exacto: ej. 2 en 9 y 1 en 14) */}
              <div className="bg-slate-50 dark:bg-[#1a1e2a] p-4 rounded-xl border border-slate-200 dark:border-[#2d3448] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <Cake className="w-4 h-4 text-amber-500" />
                    <span>Detalle de Tortas Debidas</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddItem}
                    className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-[#F8801D] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[3]" />
                    <span>Agregar otra torta</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {formItems.map((item, idx) => (
                    <div key={item.id || idx} className="grid grid-cols-12 gap-2 items-center bg-white dark:bg-[#151821] p-2.5 rounded-xl border border-slate-200 dark:border-[#2d3448]">
                      
                      {/* Nombre / Tipo de torta */}
                      <div className="col-span-12 sm:col-span-6">
                        <label className="text-[10px] font-semibold text-slate-400 block mb-0.5">Torta o Producto</label>
                        <input
                          type="text"
                          required
                          placeholder="Ej. Torta Pequeña, Chocolate..."
                          value={item.nombre}
                          onChange={(e) => handleUpdateItem(idx, 'nombre', e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-lg"
                        />
                      </div>

                      {/* Cantidad */}
                      <div className="col-span-4 sm:col-span-2">
                        <label className="text-[10px] font-semibold text-slate-400 block mb-0.5">Cant.</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          required
                          value={item.cantidad}
                          onChange={(e) => handleUpdateItem(idx, 'cantidad', e.target.value)}
                          className="w-full px-2 py-1.5 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-lg text-center font-bold"
                        />
                      </div>

                      {/* Precio Unitario USD */}
                      <div className="col-span-6 sm:col-span-3">
                        <label className="text-[10px] font-semibold text-slate-400 block mb-0.5">Precio ($ c/u)</label>
                        <div className="relative">
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">$</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            required
                            placeholder="9"
                            value={item.precioUnitarioUSD}
                            onChange={(e) => handleUpdateItem(idx, 'precioUnitarioUSD', e.target.value)}
                            className="w-full pl-5 pr-2 py-1.5 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-lg font-bold"
                          />
                        </div>
                      </div>

                      {/* Botón eliminar item */}
                      <div className="col-span-2 sm:col-span-1 flex justify-end pt-3">
                        <button
                          type="button"
                          disabled={formItems.length === 1}
                          onClick={() => handleRemoveItem(idx)}
                          className="p-1.5 text-slate-400 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
                          title="Eliminar fila"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Subtotal del item */}
                      <div className="col-span-12 text-right text-[11px] font-semibold text-slate-500 dark:text-slate-400 pr-2">
                        Subtotal: <span className="font-bold text-slate-900 dark:text-white">${item.subtotalUSD} USD</span> ({formatBs(item.subtotalUSD * formTasaEuro)})
                      </div>
                    </div>
                  ))}
                </div>

                {/* Plantilla de sugerencia rápida */}
                <div className="flex items-center gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Atajo rápido:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setFormItems([
                        { id: '1', nombre: 'Torta Pequeña', cantidad: 2, precioUnitarioUSD: 9, subtotalUSD: 18 },
                        { id: '2', nombre: 'Torta Grande', cantidad: 1, precioUnitarioUSD: 14, subtotalUSD: 14 }
                      ]);
                    }}
                    className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-[#F8801D] font-bold border border-amber-500/30 hover:bg-amber-500/20 cursor-pointer"
                  >
                    2 a $9 y 1 a $14 (Ejemplo Canelia)
                  </button>
                </div>
              </div>

              {/* Abono Inicial (solo al crear) */}
              {!editingDebt && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ¿Dejó algún abono inicial pagado hoy? (Opcional)
                  </label>
                  <div className="relative max-w-xs">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">$</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max={formTotalUSD}
                      placeholder="0.00 (Si no ha pagado nada, deja 0)"
                      value={formAbonoInicialUSD}
                      onChange={(e) => setFormAbonoInicialUSD(e.target.value)}
                      className="w-full pl-7 pr-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl font-bold"
                    />
                  </div>
                </div>
              )}

              {/* Notas */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Notas adicionales (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Pasa a pagar el viernes, o entregar pedido en la tarde"
                  value={formNotas}
                  onChange={(e) => setFormNotas(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl"
                />
              </div>

              {/* Resumen Total del Cálculo */}
              <div className="p-3.5 bg-amber-500/10 dark:bg-[#1c2232] rounded-xl border border-amber-500/30 text-xs flex items-center justify-between">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    Total Deuda Calculada: {formTotalTortas} {formTotalTortas === 1 ? 'torta' : 'tortas'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tasa cobro: {formTasaEuro.toFixed(2)} Bs./€ (Dólar Euro)
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-base font-black text-[#F8801D]">
                    {formatUSD(formTotalUSD)}
                  </div>
                  <div className="font-bold text-slate-700 dark:text-slate-300 text-xs">
                    {formatBs(formTotalBs)}
                  </div>
                </div>
              </div>

              {/* Botones de acción */}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-black text-slate-950 bg-[#F8801D] hover:bg-[#ffa04d] rounded-xl transition-all shadow-md active:scale-95 cursor-pointer"
                >
                  {editingDebt ? 'Guardar Cambios' : 'Guardar Deuda'}
                </button>
              </div>

            </form>
          </motion.div>
        </div>
      )}

      {/* Modal: Registrar Abono / Pago */}
      {debtToPay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <motion.div
            {...payA11y.dialogProps}
            {...modalPanelMotionProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-4 sm:p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] focus:outline-hidden"
          >
            
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-[#292f42]">
              <div className="flex items-center gap-2.5 text-emerald-600 dark:text-emerald-400">
                <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                  <DollarSign className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={payA11y.titleId} className="text-base font-black text-slate-900 dark:text-white">
                    Registrar Abono
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Cliente: <strong>{debtToPay.cliente}</strong>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDebtToPay(null)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="my-3 p-3 bg-slate-50 dark:bg-[#1a1e2a] rounded-xl border border-slate-200 dark:border-[#2d3448] flex justify-between items-center text-xs">
              <div>
                <span className="text-slate-500 block">Saldo pendiente actual:</span>
                <span className="font-extrabold text-rose-600 dark:text-rose-400 text-sm">
                  {formatUSD(debtToPay.saldoPendienteUSD)} ({formatBs(debtToPay.saldoPendienteBs)})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPaymentAmountUSD(debtToPay.saldoPendienteUSD.toString())}
                className="px-2 py-1 text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 rounded-lg border border-emerald-300 dark:border-emerald-800/40 cursor-pointer"
              >
                Pagar todo
              </button>
            </div>

            <form onSubmit={handleSavePayment} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Monto a Abonar (en Dólares USD) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">$</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max={debtToPay.saldoPendienteUSD}
                    required
                    placeholder="Monto a abonar"
                    value={paymentAmountUSD}
                    onChange={(e) => setPaymentAmountUSD(e.target.value)}
                    className="w-full pl-7 pr-3 py-2 text-sm bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl font-black focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                </div>
                {Number(paymentAmountUSD) > 0 && (
                  <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                    Equivale a {formatBs(Number(paymentAmountUSD) * (debtToPay.tasaCambio && debtToPay.tasaCambio > 820 ? debtToPay.tasaCambio : tasaEuroActual))} Bs. (al cambio Euro)
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Método de Pago
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl font-medium"
                >
                  <option value="efectivo_usd">Efectivo en Dólares ($)</option>
                  <option value="pagomovil">Pago Móvil (Bs.)</option>
                  <option value="efectivo_bs">Efectivo en Bolívares (Bs.)</option>
                  <option value="punto">Punto de Venta (Tarjeta)</option>
                  <option value="transferencia">Transferencia Bancaria</option>
                  <option value="otro">Otro</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Fecha del Abono
                </label>
                <input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nota / Comprobante (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Referencia 4321 o billete entregado"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-[#1c202c] border border-slate-200 dark:border-[#2d3448] text-slate-900 dark:text-white rounded-xl"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setDebtToPay(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-black text-slate-950 bg-emerald-400 hover:bg-emerald-300 dark:bg-emerald-500 dark:hover:bg-emerald-400 rounded-xl transition-all shadow-md cursor-pointer"
                >
                  Registrar Abono
                </button>
              </div>
            </form>

          </motion.div>
        </div>
      )}

      {/* Modal: Confirmar Eliminación */}
      {debtToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <motion.div
            {...deleteA11y.dialogProps}
            {...modalPanelMotionProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 dark:border-[#292f42] focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={deleteA11y.titleId} className="text-sm font-bold text-slate-900 dark:text-white">
                    ¿Eliminar este registro de deuda?
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {debtToDelete.cliente} - {formatUSD(debtToDelete.totalUSD)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDebtToDelete(null)}
                aria-label="Cerrar"
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mb-4">
              Esta acción borrará la cuenta por cobrar y su historial de abonos.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDebtToDelete(null)}
                className="btn-ghost px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleDeleteDebt(debtToDelete.id)}
                className="btn-danger px-3.5 py-1.5 text-xs rounded-lg cursor-pointer"
              >
                Eliminar
              </button>
            </div>
          </motion.div>
        </div>
      )}

    </section>
  );
};
