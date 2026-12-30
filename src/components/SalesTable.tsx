import React, { useState, useMemo } from 'react';
import { 
  Search, 
  Plus, 
  Edit3, 
  Trash2, 
  Truck,  
  ArrowUpDown, 
  Receipt,
  X,
  Phone,
  Columns3,
  LayoutList
} from 'lucide-react';
import { CostDistributionConfig, CustomerDebt, ProductCatalogItem, Sale, SummaryTotals } from '../types';
import { formatBs, formatPercent, formatUSD } from '../utils/calculations';
import { motion } from 'motion/react';
import {
  formatProducerLabel,
  loadSalesTableViewMode,
  saveSalesTableViewMode,
  SalesTableViewMode,
} from '../utils/storage';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';
import { CakeSizeIcon } from './CakeSizeIcon';
import { PendingDebtsSection } from './PendingDebtsSection';
import { ReceiptModal } from './ReceiptModal';
import { TableSkeleton } from './LoadingSkeletons';

interface SalesTableProps {
  sales: Sale[];
  config: CostDistributionConfig;
  currencyMode: 'Bs' | 'USD' | 'both';
  onEditSale: (sale: Sale) => void;
  onDeleteSale: (id: string) => void;
  onAddNewSale: () => void;
  summary: SummaryTotals;
  tasaDolarActual?: number;
  tasaEuroActual?: number;
  catalog?: ProductCatalogItem[];
  onRegisterSaleFromDebt?: (debt: CustomerDebt) => void;
  producerName?: string;
  isLoading?: boolean;
}

export const SalesTable: React.FC<SalesTableProps> = ({
  sales,
  config,
  currencyMode,
  onEditSale,
  onDeleteSale,
  onAddNewSale,
  summary,
  tasaDolarActual = 804.81,
  tasaEuroActual = 865,
  catalog = [],
  onRegisterSaleFromDebt,
  producerName = '',
  isLoading = false,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [deliveryFilter, setDeliveryFilter] = useState<'all' | 'delivery' | 'pickup'>('all');
  const [sortField, setSortField] = useState<'fecha' | 'totalVenta' | 'gananciaLimpiaBs' | 'cantidad'>('fecha');
  const [sortAsc, setSortAsc] = useState(false);
  const [viewMode, setViewMode] = useState<SalesTableViewMode>(() => loadSalesTableViewMode());
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  const deleteModalA11y = useModalAccessibility({
    isOpen: Boolean(saleToDelete),
    onClose: () => setSaleToDelete(null),
  });

  const producerLabel = formatProducerLabel(producerName);
  const isCompact = viewMode === 'compact';

  const handleChangeViewMode = (nextMode: SalesTableViewMode) => {
    setViewMode(nextMode);
    saveSalesTableViewMode(nextMode);
  };

  // Filter and sort sales
  const filteredSales = useMemo(() => {
    return sales
      .filter((s) => {
        const query = searchTerm.toLowerCase();
        const matchesSearch =
          s.cliente.toLowerCase().includes(query) ||
          s.nombreProducto.toLowerCase().includes(query) ||
          s.descripcion.toLowerCase().includes(query);

        const matchesDelivery =
          deliveryFilter === 'all' ||
          (deliveryFilter === 'delivery' && s.delivery) ||
          (deliveryFilter === 'pickup' && !s.delivery);

        return matchesSearch && matchesDelivery;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortField === 'fecha') {
          cmp = a.fecha.localeCompare(b.fecha);
        } else if (sortField === 'totalVenta') {
          cmp = a.totalVenta - b.totalVenta;
        } else if (sortField === 'gananciaLimpiaBs') {
          cmp = a.gananciaLimpiaBs - b.gananciaLimpiaBs;
        } else if (sortField === 'cantidad') {
          cmp = a.cantidad - b.cantidad;
        }
        return sortAsc ? cmp : -cmp;
      });
  }, [sales, searchTerm, deliveryFilter, sortField, sortAsc]);

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(false);
    }
  };

  const getSaleMetrics = (sale: Sale) => {
    const rate = sale.tasaCambio > 0 ? sale.tasaCambio : tasaDolarActual;
    const reabUSD = rate > 0 ? sale.reabastecimientoBs / rate : sale.totalVentaUSD * (sale.reabastecimientoPorcentaje || config.reabastecimiento);
    const mamaUSD = rate > 0 ? sale.pagoMamaBs / rate : sale.totalVentaUSD * (sale.pagoMamaPorcentaje || config.pagoMama);
    const luzGasUSD = rate > 0 ? sale.luzGasBs / rate : sale.totalVentaUSD * (sale.luzGasPorcentaje || config.luzGas);
    const gananciaUSD = rate > 0 ? sale.gananciaLimpiaBs / rate : sale.totalVentaUSD * (sale.gananciaLimpiaPorcentaje || config.gananciaLimpia);

    const reabPct =
      sale.reabastecimientoPorcentaje !== undefined && !isNaN(sale.reabastecimientoPorcentaje)
        ? sale.reabastecimientoPorcentaje
        : sale.totalVenta > 0
        ? sale.reabastecimientoBs / sale.totalVenta
        : config.reabastecimiento;

    const mamaPct =
      sale.pagoMamaPorcentaje !== undefined && !isNaN(sale.pagoMamaPorcentaje)
        ? sale.pagoMamaPorcentaje
        : sale.totalVenta > 0
        ? sale.pagoMamaBs / sale.totalVenta
        : config.pagoMama;

    const luzGasPct =
      sale.luzGasPorcentaje !== undefined && !isNaN(sale.luzGasPorcentaje)
        ? sale.luzGasPorcentaje
        : sale.totalVenta > 0
        ? sale.luzGasBs / sale.totalVenta
        : config.luzGas;

    const gananciaPct =
      sale.gananciaLimpiaPorcentaje !== undefined && !isNaN(sale.gananciaLimpiaPorcentaje)
        ? sale.gananciaLimpiaPorcentaje
        : sale.totalVenta > 0
        ? sale.gananciaLimpiaBs / sale.totalVenta
        : config.gananciaLimpia;

    return {
      rate,
      reabUSD,
      mamaUSD,
      luzGasUSD,
      gananciaUSD,
      reabPct,
      mamaPct,
      luzGasPct,
      gananciaPct,
    };
  };

  const renderProductBadges = (sale: Sale) => {
    const items = sale.items && sale.items.length > 0 ? sale.items : null;

    if (items && items.length > 1) {
      return (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            {items.map((it, idx) => {
              const itIsGrande = it.tipo === 'grande' || it.nombre.toLowerCase().includes('grande');
              const itIsPequena = it.tipo === 'pequena' || it.nombre.toLowerCase().includes('pequeñ') || it.nombre.toLowerCase().includes('mini');
              const itIsPorcion = it.tipo === 'porcion' || it.nombre.toLowerCase().includes('porci');
              const itTipo = it.tipo || (itIsGrande ? 'grande' : itIsPequena ? 'pequena' : itIsPorcion ? 'porcion' : undefined);
              const rate = sale.tasaCambio > 0 ? sale.tasaCambio : tasaDolarActual;

              return (
                <div key={it.id || idx} className="inline-flex flex-col gap-0.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold border ${
                      itIsGrande
                        ? 'bg-orange-950/60 text-orange-200 border-orange-700/60'
                        : itIsPequena
                        ? 'bg-amber-950/60 text-amber-200 border-amber-700/60'
                        : itIsPorcion
                        ? 'bg-pink-950/60 text-pink-200 border-pink-700/60'
                        : 'bg-slate-800 text-slate-200 border-slate-700'
                    }`}
                  >
                    {itTipo && (
                      <CakeSizeIcon
                        tipo={itTipo}
                        size="sm"
                        className={
                          itIsGrande
                            ? 'text-orange-300'
                            : itIsPequena
                            ? 'text-amber-300'
                            : 'text-pink-300'
                        }
                      />
                    )}
                    {it.cantidad > 1 ? `${it.cantidad}x ${it.nombre}` : it.nombre}
                  </span>
                  {it.addOns && it.addOns.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap pl-1">
                      {it.addOns.map((a, aIdx) => (
                        <span
                          key={a.id || aIdx}
                          className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-purple-950/60 text-purple-200 border border-purple-700/50"
                        >
                          + {a.nombre} {rate > 0 ? `(${formatUSD(a.precioBs / rate)})` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    const singleItem = items && items.length === 1 ? items[0] : null;
    const hasSingleAddOns = Boolean(singleItem?.addOns && singleItem.addOns.length > 0);
    const effectiveName = singleItem
      ? hasSingleAddOns ||
        sale.nombreProducto.includes('+') ||
        (sale.nombreProducto.toLowerCase().includes('grande') && !singleItem.nombre.toLowerCase().includes('grande'))
        ? singleItem.cantidad > 1
          ? `${singleItem.cantidad}x ${singleItem.nombre}`
          : singleItem.nombre
        : sale.nombreProducto
      : sale.nombreProducto;

    const isGrande = singleItem
      ? singleItem.tipo === 'grande' || singleItem.nombre.toLowerCase().includes('grande')
      : effectiveName.toLowerCase().includes('grande');
    const isPequena = singleItem
      ? singleItem.tipo === 'pequena' ||
        singleItem.nombre.toLowerCase().includes('pequeñ') ||
        singleItem.nombre.toLowerCase().includes('mini')
      : effectiveName.toLowerCase().includes('pequeñ') || effectiveName.toLowerCase().includes('mini');
    const isPorcion = singleItem
      ? singleItem.tipo === 'porcion' || singleItem.nombre.toLowerCase().includes('porci')
      : effectiveName.toLowerCase().includes('porci');
    const tipo = isGrande ? 'grande' : isPequena ? 'pequena' : isPorcion ? 'porcion' : undefined;
    const rate = sale.tasaCambio > 0 ? sale.tasaCambio : tasaDolarActual;

    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-semibold border ${
              isGrande
                ? 'bg-orange-950/60 text-orange-200 border-orange-700/60'
                : isPequena
                ? 'bg-amber-950/60 text-amber-200 border-amber-700/60'
                : isPorcion
                ? 'bg-pink-950/60 text-pink-200 border-pink-700/60'
                : 'bg-slate-800 text-slate-200 border-slate-700'
            }`}
          >
            {tipo && (
              <CakeSizeIcon
                tipo={tipo}
                size="sm"
                className={isGrande ? 'text-orange-300' : isPequena ? 'text-amber-300' : 'text-pink-300'}
              />
            )}
            {effectiveName}
          </span>
        </div>
        {singleItem?.addOns && singleItem.addOns.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap pl-1">
            {singleItem.addOns.map((a, aIdx) => (
              <span
                key={a.id || aIdx}
                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-purple-950/60 text-purple-200 border border-purple-700/50"
              >
                + {a.nombre} {rate > 0 ? `(${formatUSD(a.precioBs / rate)})` : ''}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  const totals = useMemo(() => {
    const totalVentaBs = filteredSales.reduce((a, c) => a + (c.totalVenta || 0), 0);
    const totalVentaUSD = filteredSales.reduce((a, c) => a + (c.totalVentaUSD || 0), 0);

    const totalReabBs = filteredSales.reduce((a, c) => a + (c.reabastecimientoBs || 0), 0);
    const totalReabUSD = filteredSales.reduce((a, c) => {
      const saleUSD = c.totalVentaUSD || 0;
      const pct = c.reabastecimientoPorcentaje !== undefined ? c.reabastecimientoPorcentaje : 0.453;
      return a + saleUSD * pct;
    }, 0);

    const totalMamaBs = filteredSales.reduce((a, c) => a + (c.pagoMamaBs || 0), 0);
    const totalMamaUSD = filteredSales.reduce((a, c) => {
      const saleUSD = c.totalVentaUSD || 0;
      const pct = c.pagoMamaPorcentaje !== undefined ? c.pagoMamaPorcentaje : 0.118;
      return a + saleUSD * pct;
    }, 0);

    const totalLuzGasBs = filteredSales.reduce((a, c) => a + (c.luzGasBs || 0), 0);
    const totalLuzGasUSD = filteredSales.reduce((a, c) => {
      const saleUSD = c.totalVentaUSD || 0;
      const pct = c.luzGasPorcentaje !== undefined ? c.luzGasPorcentaje : 0.003;
      return a + saleUSD * pct;
    }, 0);

    const totalGananciaBs = filteredSales.reduce((a, c) => a + (c.gananciaLimpiaBs || 0), 0);
    const totalGananciaUSD = filteredSales.reduce((a, c) => {
      const saleUSD = c.totalVentaUSD || 0;
      const pct = c.gananciaLimpiaPorcentaje !== undefined ? c.gananciaLimpiaPorcentaje : 0.426;
      return a + saleUSD * pct;
    }, 0);

    return {
      totalVentaBs,
      totalVentaUSD,
      totalReabBs,
      totalReabUSD,
      totalMamaBs,
      totalMamaUSD,
      totalLuzGasBs,
      totalLuzGasUSD,
      totalGananciaBs,
      totalGananciaUSD,
      totalCantidad: filteredSales.reduce((a, c) => a + (c.cantidad || 0), 0),
    };
  }, [filteredSales]);

  return (
    <div className="space-y-4">
      {/* Main View Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-100 tracking-tight">
            Registros
          </h1>
          <p className="text-xs text-slate-300">
            Historial de ventas, distribución financiera y cuentas por cobrar
          </p>
        </div>

        {/* Persisted Compact / Full Table View Toggle (Visible on >640px where table renders) */}
        <div
          className="hidden min-[641px]:inline-flex items-center bg-[#0f121a] p-1 rounded-xl border border-[#2d3448] text-xs gap-1 self-start sm:self-auto"
          role="group"
          aria-label="Modo de columnas de la tabla"
        >
          <button
            type="button"
            onClick={() => handleChangeViewMode('compact')}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              isCompact
                ? 'bg-[#222838] font-semibold text-amber-300 border border-amber-500/40 shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            <LayoutList className="w-3.5 h-3.5" />
            <span>Compacto</span>
          </button>
          <button
            type="button"
            onClick={() => handleChangeViewMode('full')}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              !isCompact
                ? 'bg-[#222838] font-semibold text-amber-300 border border-amber-500/40 shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            <Columns3 className="w-3.5 h-3.5" />
            <span>Completo</span>
          </button>
        </div>
      </div>

      {/* Controls and Search Toolbar */}
      <div className="bg-[#151821] rounded-xl p-4 border border-[#292f42] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        
        {/* Search input */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar por cliente, producto o descripción..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full min-h-[44px] pl-9 pr-3 py-2 text-xs bg-[#0f121a] border border-[#2d3448] text-slate-100 placeholder-slate-400 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 transition-all"
          />
        </div>

        {/* Filter & Action Buttons */}
        <div className="flex items-center flex-wrap gap-2">
          {/* Delivery filter */}
          <div className="inline-flex bg-[#0f121a] p-1 rounded-xl border border-[#2d3448] text-xs gap-1">
            <button
              type="button"
              onClick={() => setDeliveryFilter('all')}
              className={`min-h-[44px] px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                deliveryFilter === 'all'
                  ? 'bg-[#222838] font-semibold text-white border border-amber-500/40 shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              Todos ({sales.length})
            </button>
            <button
              type="button"
              onClick={() => setDeliveryFilter('delivery')}
              className={`min-h-[44px] px-3 py-2 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer ${
                deliveryFilter === 'delivery'
                  ? 'bg-[#222838] font-semibold text-white border border-emerald-500/40 shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <Truck className="w-3.5 h-3.5 text-emerald-400" />
              Delivery ({summary.totalDeliveryCount})
            </button>
            <button
              type="button"
              onClick={() => setDeliveryFilter('pickup')}
              className={`min-h-[44px] px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                deliveryFilter === 'pickup'
                  ? 'bg-[#222838] font-semibold text-white border border-amber-500/40 shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              Retiro ({sales.length - summary.totalDeliveryCount})
            </button>
          </div>

          {/* New Sale button */}
          <button
            type="button"
            onClick={onAddNewSale}
            className="btn-primary min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs rounded-xl"
          >
            <Plus className="w-4 h-4" />
            <span>Añadir Venta</span>
          </button>
        </div>

      </div>

      {/* Sales Content: Loading Skeleton, Mobile Card List (<=640px), or Desktop/Tablet Table (>640px) */}
      {isLoading ? (
        <TableSkeleton rows={6} />
      ) : (
        <>
          {/* MOBILE CARD LIST (<=640px) */}
          <div className="min-[641px]:hidden space-y-3">
            {filteredSales.length === 0 ? (
              <div className="bg-[#151821] rounded-2xl border border-[#292f42] py-10 px-4 text-center text-xs text-slate-300">
                No se encontraron ventas para los filtros seleccionados.
              </div>
            ) : (
              <>
                {filteredSales.map((sale) => {
                  const metrics = getSaleMetrics(sale);

                  return (
                    <article
                      key={sale.id}
                      className="card-interactive bg-[#151821] rounded-2xl border border-[#292f42] overflow-hidden shadow-xs"
                    >
                      <div className="p-4 space-y-3">
                        {/* Row 1: Fecha + Delivery Badge + Total Grande */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-slate-300">
                                {sale.fecha}
                              </span>
                              {sale.delivery ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-950/70 text-emerald-200 border border-emerald-700/60">
                                  <Truck className="w-3 h-3" />
                                  Delivery
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-[#1c202c] text-slate-300 border border-[#2d3448]">
                                  Retiro
                                </span>
                              )}
                            </div>
                            <div className="text-sm font-bold text-white truncate">
                              {sale.cliente}
                            </div>
                            {sale.telefonoCliente && (
                              <div className="text-[11px] text-emerald-300 font-medium flex items-center gap-1">
                                <Phone className="w-3 h-3 shrink-0" />
                                <span>{sale.telefonoCliente}</span>
                              </div>
                            )}
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-lg font-extrabold text-white leading-tight">
                              {currencyMode === 'USD'
                                ? formatUSD(sale.totalVentaUSD)
                                : formatBs(sale.totalVenta)}
                            </div>
                            {currencyMode === 'both' && sale.totalVentaUSD > 0 ? (
                              <div className="text-xs font-semibold text-amber-300">
                                {formatUSD(sale.totalVentaUSD)} (Tasa: {sale.tasaCambio})
                              </div>
                            ) : sale.tasaCambio > 0 ? (
                              <div className="text-[11px] font-medium text-slate-300">
                                (Tasa: {sale.tasaCambio})
                              </div>
                            ) : null}
                          </div>
                        </div>

                        {/* Row 2: Producto + Cantidad + Descripción */}
                        <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">{renderProductBadges(sale)}</div>
                            <span className="text-[11px] font-semibold text-slate-300 shrink-0">
                              {sale.cantidad} {sale.cantidad === 1 ? 'ud' : 'uds'}
                            </span>
                          </div>
                          {sale.descripcion && (
                            <p className="text-[11px] text-slate-300 leading-snug">
                              {sale.descripcion}
                            </p>
                          )}
                        </div>

                        {/* Row 3: Desglose financiero visible directamente */}
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="p-2 rounded-xl bg-amber-950/30 border border-amber-800/40">
                            <div className="text-[11px] text-amber-300 font-medium">
                              Reabastecimiento ({formatPercent(metrics.reabPct)})
                            </div>
                            <div className="font-bold text-amber-100 mt-0.5">
                              {currencyMode === 'USD'
                                ? formatUSD(metrics.reabUSD)
                                : formatBs(sale.reabastecimientoBs)}
                            </div>
                            {currencyMode === 'both' && (
                              <div className="text-[11px] text-amber-200/90">
                                {formatUSD(metrics.reabUSD)}
                              </div>
                            )}
                          </div>

                          <div className="p-2 rounded-xl bg-pink-950/30 border border-pink-800/40">
                            <div className="text-[11px] text-pink-300 font-medium truncate">
                              {producerLabel} ({formatPercent(metrics.mamaPct)})
                            </div>
                            <div className="font-bold text-pink-100 mt-0.5">
                              {currencyMode === 'USD'
                                ? formatUSD(metrics.mamaUSD)
                                : formatBs(sale.pagoMamaBs)}
                            </div>
                            {currencyMode === 'both' && (
                              <div className="text-[11px] text-pink-200/90">
                                {formatUSD(metrics.mamaUSD)}
                              </div>
                            )}
                          </div>

                          <div className="p-2 rounded-xl bg-purple-950/30 border border-purple-800/40">
                            <div className="text-[11px] text-purple-300 font-medium">
                              Luz y Gas ({(metrics.luzGasPct * 100).toFixed(2)}%)
                            </div>
                            <div className="font-bold text-purple-100 mt-0.5">
                              {currencyMode === 'USD'
                                ? formatUSD(metrics.luzGasUSD)
                                : formatBs(sale.luzGasBs)}
                            </div>
                            {currencyMode === 'both' && (
                              <div className="text-[11px] text-purple-200/90">
                                {formatUSD(metrics.luzGasUSD)}
                              </div>
                            )}
                          </div>

                          <div className="p-2 rounded-xl bg-emerald-950/30 border border-emerald-800/40">
                            <div className="text-[11px] text-emerald-300 font-medium">
                              Ganancia ({formatPercent(metrics.gananciaPct)})
                            </div>
                            <div className="font-bold text-emerald-100 mt-0.5">
                              {currencyMode === 'USD'
                                ? formatUSD(metrics.gananciaUSD)
                                : formatBs(sale.gananciaLimpiaBs)}
                            </div>
                            {currencyMode === 'both' && (
                              <div className="text-[11px] text-emerald-200/90">
                                {formatUSD(metrics.gananciaUSD)}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Row 4: Acciones directas */}
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                          <button
                            type="button"
                            onClick={() => setReceiptSale(sale)}
                            className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-amber-300 bg-amber-950/60 hover:bg-amber-900/60 border border-amber-700/60 transition-colors cursor-pointer"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            <span>Recibo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditSale(sale)}
                            className="btn-ghost min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border border-[#2d3448] cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSaleToDelete(sale)}
                            className="btn-danger min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs cursor-pointer"
                            aria-label="Eliminar venta"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Borrar</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}

                {/* Mobile Totals Summary Card */}
                <div className="bg-[#1c202c] rounded-2xl p-4 border border-[#2d3448] space-y-2 text-xs">
                  <div className="flex items-center justify-between font-bold text-white">
                    <span>TOTALES ({filteredSales.length} ventas · {totals.totalCantidad} uds)</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/10">
                    <div>
                      <span className="text-[11px] text-slate-300 block">Total Ventas</span>
                      <span className="font-extrabold text-white">
                        {currencyMode === 'USD' ? formatUSD(totals.totalVentaUSD) : formatBs(totals.totalVentaBs)}
                      </span>
                      {currencyMode === 'both' && (
                        <span className="block text-[11px] text-slate-300">{formatUSD(totals.totalVentaUSD)}</span>
                      )}
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] text-emerald-300 block">Ganancia Limpia</span>
                      <span className="font-extrabold text-emerald-200">
                        {currencyMode === 'USD' ? formatUSD(totals.totalGananciaUSD) : formatBs(totals.totalGananciaBs)}
                      </span>
                      {currencyMode === 'both' && (
                        <span className="block text-[11px] text-emerald-300">{formatUSD(totals.totalGananciaUSD)}</span>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* DESKTOP & TABLET TABLE (>640px) */}
          <div className="hidden min-[641px]:block bg-[#151821] rounded-xl border border-[#292f42] shadow-xs overflow-hidden relative">
            {/* Tablet horizontal scroll indicator only in full mode when <md */}
            {!isCompact && (
              <div className="md:hidden flex items-center justify-end px-3 py-1.5 bg-[#10131c] border-b border-[#292f42]">
                <span className="text-[11px] font-semibold text-amber-300 flex items-center gap-1">
                  desliza →
                </span>
              </div>
            )}
            <div className="relative">
              {!isCompact && (
                <div className="md:hidden pointer-events-none absolute top-0 right-0 bottom-0 w-8 bg-gradient-to-l from-[#151821] to-transparent z-10" />
              )}
              <div className="overflow-x-auto">
                <table className={`w-full ${isCompact ? 'min-w-full' : 'min-w-[960px]'} text-left text-xs border-collapse`}>
                  <thead>
                    <tr className="bg-[#1c202c] border-b border-[#292f42] text-slate-300 font-medium text-xs">
                      <th 
                        className="py-3 px-3.5 cursor-pointer hover:text-white transition-colors font-medium"
                        onClick={() => toggleSort('fecha')}
                      >
                        <div className="flex items-center gap-1">
                          <span>Fecha</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-300" />
                        </div>
                      </th>
                      <th className="py-3 px-3 font-medium">Producto</th>
                      {!isCompact && (
                        <th 
                          className="py-3 px-2 text-center cursor-pointer hover:text-white transition-colors font-medium"
                          onClick={() => toggleSort('cantidad')}
                        >
                          <div className="flex items-center justify-center gap-1">
                            <span>Cant.</span>
                            <ArrowUpDown className="w-3 h-3 text-slate-300" />
                          </div>
                        </th>
                      )}
                      <th className="py-3 px-3 font-medium">Cliente</th>
                      {!isCompact && (
                        <th className="py-3 px-3 font-medium">Descripción</th>
                      )}
                      <th className="py-3 px-2 text-center font-medium">Delivery</th>
                      {!isCompact && (
                        <th className="py-3 px-3 text-right font-medium">
                          Precio Unit. {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'}
                        </th>
                      )}
                      <th 
                        className="py-3 px-3.5 text-right cursor-pointer hover:text-white transition-colors font-medium"
                        onClick={() => toggleSort('totalVenta')}
                      >
                        <div className="flex items-center justify-end gap-1 font-semibold text-slate-100">
                          <span>Total Venta {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'}</span>
                          <ArrowUpDown className="w-3 h-3 text-slate-300" />
                        </div>
                      </th>
                      {!isCompact && (
                        <>
                          <th className="py-3 px-3 text-right text-amber-300 bg-amber-950/35 border-l border-amber-800/40 font-medium">
                            Reabastecimiento {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.reabastecimiento)})
                          </th>
                          <th className="py-3 px-3 text-right text-pink-300 bg-pink-950/35 border-l border-pink-800/40 font-medium">
                            {producerLabel} {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.pagoMama)})
                          </th>
                          <th className="py-3 px-2.5 text-right text-purple-300 bg-purple-950/35 border-l border-purple-800/40 font-medium">
                            Luz/Gas {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.luzGas)})
                          </th>
                        </>
                      )}
                      <th 
                        className="py-3 px-3.5 text-right text-emerald-300 bg-emerald-950/35 border-l border-emerald-800/40 font-medium cursor-pointer hover:text-emerald-200 transition-colors"
                        onClick={() => toggleSort('gananciaLimpiaBs')}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <span>
                            Ganancia {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'}
                            {!isCompact ? ` (${formatPercent(config.gananciaLimpia)})` : ''}
                          </span>
                          <ArrowUpDown className="w-3 h-3 text-emerald-300" />
                        </div>
                      </th>
                      <th className="py-3 px-3 text-center font-medium">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-slate-200">
                    {filteredSales.length === 0 ? (
                      <tr>
                        <td colSpan={isCompact ? 7 : 13} className="py-12 text-center text-slate-300 text-xs">
                          No se encontraron ventas para los filtros seleccionados.
                        </td>
                      </tr>
                    ) : (
                      filteredSales.map((sale) => {
                        const metrics = getSaleMetrics(sale);

                        return (
                            <tr key={sale.id} className="hover:bg-[#1a1e2a] transition-colors group">
                              {/* Fecha */}
                              <td className="py-2.5 px-3.5 font-medium text-slate-100 whitespace-nowrap">
                                {sale.fecha}
                              </td>

                              {/* Producto */}
                              <td className="py-2.5 px-3 font-semibold text-slate-100">
                                {renderProductBadges(sale)}
                              </td>

                              {/* Cantidad (Full only) */}
                              {!isCompact && (
                                <td className="py-2.5 px-2 text-center font-bold text-slate-100">
                                  {sale.cantidad}
                                </td>
                              )}

                              {/* Cliente */}
                              <td className="py-2.5 px-3 font-medium text-slate-100 whitespace-nowrap">
                                <div className="font-semibold text-white">{sale.cliente}</div>
                                {!isCompact && sale.telefonoCliente && (
                                  <div className="text-[11px] text-emerald-300 font-medium flex items-center gap-1 mt-0.5">
                                    <span>📞 {sale.telefonoCliente}</span>
                                  </div>
                                )}
                              </td>

                              {/* Descripción (Full only) */}
                              {!isCompact && (
                                <td className="py-2.5 px-3 text-slate-300 max-w-[140px] truncate" title={sale.descripcion}>
                                  {sale.descripcion || '—'}
                                </td>
                              )}

                              {/* Delivery */}
                              <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                {sale.delivery ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-950/70 text-emerald-200 border border-emerald-700/60">
                                    <Truck className="w-3 h-3" />
                                    Sí
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-300 font-medium">No</span>
                                )}
                              </td>

                              {/* Precio Unitario (Full only) */}
                              {!isCompact && (
                                <td className="py-2.5 px-3 text-right font-medium text-slate-200 whitespace-nowrap">
                                  {currencyMode === 'USD'
                                    ? formatUSD(sale.tasaCambio > 0 ? sale.precioUnitario / sale.tasaCambio : 0)
                                    : formatBs(sale.precioUnitario)}
                                </td>
                              )}

                              {/* Total Venta */}
                              <td className="py-2.5 px-3.5 text-right font-semibold text-white whitespace-nowrap">
                                <div>
                                  {currencyMode === 'USD'
                                    ? formatUSD(sale.totalVentaUSD)
                                    : formatBs(sale.totalVenta)}
                                </div>
                                {currencyMode === 'both' && sale.totalVentaUSD > 0 ? (
                                  <div className="text-xs font-medium text-slate-300">
                                    {isCompact
                                      ? formatUSD(sale.totalVentaUSD)
                                      : `${formatUSD(sale.totalVentaUSD)} (Tasa: ${sale.tasaCambio})`}
                                  </div>
                                ) : !isCompact && sale.tasaCambio > 0 ? (
                                  <div className="text-[11px] font-medium text-slate-400">
                                    (Tasa: {sale.tasaCambio})
                                  </div>
                                ) : null}
                              </td>

                              {/* Reabastecimiento, Mano de Obra, Luz y Gas (Full only) */}
                              {!isCompact && (
                                <>
                                  <td className="py-2.5 px-3 text-right text-amber-200 bg-amber-950/20 border-l border-amber-800/30 font-medium whitespace-nowrap">
                                    <div>
                                      {currencyMode === 'USD' ? formatUSD(metrics.reabUSD) : formatBs(sale.reabastecimientoBs)}
                                    </div>
                                    <div className="text-xs text-amber-300 font-medium">
                                      {currencyMode === 'both' ? (
                                        <span>{formatUSD(metrics.reabUSD)} <span className="text-amber-200 font-normal">({formatPercent(metrics.reabPct)})</span></span>
                                      ) : (
                                        formatPercent(metrics.reabPct)
                                      )}
                                    </div>
                                  </td>

                                  <td className="py-2.5 px-3 text-right text-pink-200 bg-pink-950/20 border-l border-pink-800/30 font-medium whitespace-nowrap">
                                    <div>
                                      {currencyMode === 'USD' ? formatUSD(metrics.mamaUSD) : formatBs(sale.pagoMamaBs)}
                                    </div>
                                    <div className="text-xs text-pink-300 font-medium">
                                      {currencyMode === 'both' ? (
                                        <span>{formatUSD(metrics.mamaUSD)} <span className="text-pink-200 font-normal">({formatPercent(metrics.mamaPct)})</span></span>
                                      ) : (
                                        formatPercent(metrics.mamaPct)
                                      )}
                                    </div>
                                  </td>

                                  <td className="py-2.5 px-2.5 text-right text-purple-200 bg-purple-950/20 border-l border-purple-800/30 font-medium whitespace-nowrap text-xs">
                                    <div>
                                      {currencyMode === 'USD' ? formatUSD(metrics.luzGasUSD) : formatBs(sale.luzGasBs)}
                                    </div>
                                    <div className="text-xs text-purple-300 font-medium">
                                      {currencyMode === 'both' ? (
                                        <span>{formatUSD(metrics.luzGasUSD)} <span className="text-purple-200 font-normal">({(metrics.luzGasPct * 100).toFixed(2)}%)</span></span>
                                      ) : (
                                        `${(metrics.luzGasPct * 100).toFixed(2)}%`
                                      )}
                                    </div>
                                  </td>
                                </>
                              )}

                              {/* Ganancia Limpia */}
                              <td className="py-2.5 px-3.5 text-right font-semibold text-emerald-200 bg-emerald-950/20 border-l border-emerald-800/30 whitespace-nowrap">
                                <div>
                                  {currencyMode === 'USD' ? formatUSD(metrics.gananciaUSD) : formatBs(sale.gananciaLimpiaBs)}
                                </div>
                                {!isCompact ? (
                                  <div className="text-xs text-emerald-300 font-medium">
                                    {currencyMode === 'both' ? (
                                      <span>{formatUSD(metrics.gananciaUSD)} <span className="text-emerald-200 font-normal">({formatPercent(metrics.gananciaPct)})</span></span>
                                    ) : (
                                      formatPercent(metrics.gananciaPct)
                                    )}
                                  </div>
                                ) : currencyMode === 'both' ? (
                                  <div className="text-xs text-emerald-300 font-medium">
                                    {formatUSD(metrics.gananciaUSD)}
                                  </div>
                                ) : null}
                              </td>

                              {/* Acciones: Recibo, Editar y Eliminar directamente visibles */}
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                <div className="inline-flex items-center gap-1 opacity-90 group-hover:opacity-100 transition-opacity">
                                  <button
                                    type="button"
                                    onClick={() => setReceiptSale(sale)}
                                    className="p-1.5 rounded-md text-amber-300 bg-amber-950/60 hover:bg-amber-900/60 border border-amber-700/60 transition-colors cursor-pointer"
                                    title="Generar Recibo / Factura para Cliente"
                                    aria-label="Ver recibo"
                                  >
                                    <Receipt className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onEditSale(sale)}
                                    className="p-1.5 rounded-md text-slate-300 hover:text-amber-300 hover:bg-amber-950/50 transition-colors cursor-pointer"
                                    title="Editar Venta"
                                    aria-label="Editar venta"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSaleToDelete(sale)}
                                    className="p-1.5 rounded-md text-slate-300 hover:text-rose-300 hover:bg-rose-950/50 transition-colors cursor-pointer"
                                    title="Eliminar Venta"
                                    aria-label="Eliminar venta"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                        );
                      })
                    )}
                  </tbody>

                  {/* Table Footer with Totals Row */}
                  {filteredSales.length > 0 && (
                    <tfoot>
                      <tr className="bg-[#1c202c] font-bold text-white border-t-2 border-[#2d3448] text-xs">
                        <td colSpan={2} className="py-3 px-3.5 font-extrabold uppercase">
                          TOTALES ({filteredSales.length} ventas)
                        </td>
                        {!isCompact && (
                          <td className="py-3 px-2 text-center text-white font-bold">
                            {totals.totalCantidad}
                          </td>
                        )}
                        <td
                          colSpan={isCompact ? 2 : 4}
                          className="py-3 px-3 text-slate-300 text-right font-semibold"
                        >
                          {isCompact ? `${totals.totalCantidad} uds · Subtotales:` : 'Subtotales Acumulados:'}
                        </td>
                        <td className="py-3 px-3.5 text-right text-white font-extrabold text-xs">
                          <div>
                            {currencyMode === 'USD' ? formatUSD(totals.totalVentaUSD) : formatBs(totals.totalVentaBs)}
                          </div>
                          {currencyMode === 'both' && totals.totalVentaUSD > 0 && (
                            <div className="text-xs font-medium text-slate-300">
                              ≈ {formatUSD(totals.totalVentaUSD)}
                            </div>
                          )}
                        </td>
                        {!isCompact && (
                          <>
                            <td className="py-3 px-3 text-right text-amber-200 bg-amber-950/35 border-l border-amber-800/40 font-bold">
                              <div>
                                {currencyMode === 'USD' ? formatUSD(totals.totalReabUSD) : formatBs(totals.totalReabBs)}
                              </div>
                              <div className="text-xs text-amber-300 font-bold">
                                {currencyMode === 'both' ? (
                                  <span>≈ {formatUSD(totals.totalReabUSD)} {totals.totalVentaBs > 0 ? `(${formatPercent(totals.totalReabBs / totals.totalVentaBs)})` : ''}</span>
                                ) : (
                                  totals.totalVentaBs > 0 ? formatPercent(totals.totalReabBs / totals.totalVentaBs) : ''
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right text-pink-200 bg-pink-950/35 border-l border-pink-800/40 font-bold">
                              <div>
                                {currencyMode === 'USD' ? formatUSD(totals.totalMamaUSD) : formatBs(totals.totalMamaBs)}
                              </div>
                              <div className="text-xs text-pink-300 font-bold">
                                {currencyMode === 'both' ? (
                                  <span>≈ {formatUSD(totals.totalMamaUSD)} {totals.totalVentaBs > 0 ? `(${formatPercent(totals.totalMamaBs / totals.totalVentaBs)})` : ''}</span>
                                ) : (
                                  totals.totalVentaBs > 0 ? formatPercent(totals.totalMamaBs / totals.totalVentaBs) : ''
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-2.5 text-right text-purple-200 bg-purple-950/35 border-l border-purple-800/40 font-bold">
                              <div>
                                {currencyMode === 'USD' ? formatUSD(totals.totalLuzGasUSD) : formatBs(totals.totalLuzGasBs)}
                              </div>
                              <div className="text-xs text-purple-300 font-bold">
                                {currencyMode === 'both' ? (
                                  <span>≈ {formatUSD(totals.totalLuzGasUSD)} {totals.totalVentaBs > 0 ? `(${((totals.totalLuzGasBs / totals.totalVentaBs) * 100).toFixed(2)}%)` : ''}</span>
                                ) : (
                                  totals.totalVentaBs > 0 ? `${((totals.totalLuzGasBs / totals.totalVentaBs) * 100).toFixed(2)}%` : ''
                                )}
                              </div>
                            </td>
                          </>
                        )}
                        <td className="py-3 px-3.5 text-right text-emerald-200 bg-emerald-950/35 border-l border-emerald-800/40 text-xs font-extrabold">
                          <div>
                            {currencyMode === 'USD' ? formatUSD(totals.totalGananciaUSD) : formatBs(totals.totalGananciaBs)}
                          </div>
                          {!isCompact ? (
                            <div className="text-xs text-emerald-300 font-bold">
                              {currencyMode === 'both' ? (
                                <span>≈ {formatUSD(totals.totalGananciaUSD)} {totals.totalVentaBs > 0 ? `(${formatPercent(totals.totalGananciaBs / totals.totalVentaBs)})` : ''}</span>
                              ) : (
                                totals.totalVentaBs > 0 ? formatPercent(totals.totalGananciaBs / totals.totalVentaBs) : ''
                              )}
                            </div>
                          ) : currencyMode === 'both' ? (
                            <div className="text-xs text-emerald-300 font-bold">
                              ≈ {formatUSD(totals.totalGananciaUSD)}
                            </div>
                          ) : null}
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Delete Sale Confirmation Modal */}
      {saleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <motion.div
            {...deleteModalA11y.dialogProps}
            {...modalPanelMotionProps}
            className="bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-[#292f42] focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="flex items-center gap-3 text-rose-400">
                <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-900/50">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={deleteModalA11y.titleId} className="text-base font-bold text-white">
                    ¿Eliminar este registro de venta?
                  </h3>
                  <span className="text-xs text-slate-300">
                    Esta acción eliminará la venta de forma permanente
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSaleToDelete(null)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="my-4 p-3.5 bg-[#1c202c] rounded-xl border border-[#2d3448] text-xs space-y-1.5 text-slate-200">
              <div className="flex justify-between">
                <span className="font-medium text-slate-300">Cliente:</span>
                <span className="font-semibold text-white">{saleToDelete.cliente}</span>
              </div>
              {saleToDelete.telefonoCliente && (
                <div className="flex justify-between">
                  <span className="font-medium text-slate-300">Teléfono:</span>
                  <span className="font-semibold text-white">{saleToDelete.telefonoCliente}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="font-medium text-slate-300">Producto:</span>
                <span className="font-semibold text-white">{saleToDelete.nombreProducto}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-300">Fecha:</span>
                <span className="font-semibold text-white">{saleToDelete.fecha}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-300">Cantidad:</span>
                <span className="font-semibold text-white">{saleToDelete.cantidad} {saleToDelete.cantidad === 1 ? 'unidad' : 'unidades'}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-[#2d3448]">
                <span className="font-bold text-slate-200">Total Venta:</span>
                <span className="font-extrabold text-amber-300">
                  {formatBs(saleToDelete.totalVenta)} ({formatUSD(saleToDelete.totalVentaUSD)})
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSaleToDelete(null)}
                className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteSale(saleToDelete.id);
                  setSaleToDelete(null);
                }}
                className="btn-danger px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Venta
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Sección Cuentas por Cobrar & Deudores de Tortas */}
      <PendingDebtsSection
        tasaEuroActual={tasaEuroActual}
        tasaDolarActual={tasaDolarActual}
        catalog={catalog}
        currencyMode={currencyMode}
        onRegisterSaleFromDebt={onRegisterSaleFromDebt}
      />

      {/* Modal de Mini Recibo / Factura para Cliente */}
      {receiptSale && (
        <ReceiptModal
          isOpen={Boolean(receiptSale)}
          onClose={() => setReceiptSale(null)}
          sale={receiptSale}
          tasaRefFallback={tasaDolarActual || tasaEuroActual}
        />
      )}

    </div>
  );
};
