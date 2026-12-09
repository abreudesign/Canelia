import React, { useState, useMemo } from 'react';
import { 
  Search, 
  Download, 
  Plus, 
  Edit3, 
  Trash2, 
  Truck,  
  ArrowUpDown, 
  Receipt,
  X
} from 'lucide-react';
import { CostDistributionConfig, CustomerDebt, ProductCatalogItem, Sale, SummaryTotals } from '../types';
import { formatBs, formatPercent, formatUSD, generateCSV, getCaracasTodayDate } from '../utils/calculations';
import { formatProducerLabel } from '../utils/storage';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import { CakeSizeIcon } from './CakeSizeIcon';
import { PendingDebtsSection } from './PendingDebtsSection';
import { ReceiptModal } from './ReceiptModal';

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
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [deliveryFilter, setDeliveryFilter] = useState<'all' | 'delivery' | 'pickup'>('all');
  const [sortField, setSortField] = useState<'fecha' | 'totalVenta' | 'gananciaLimpiaBs' | 'cantidad'>('fecha');
  const [sortAsc, setSortAsc] = useState(false);
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  const deleteModalA11y = useModalAccessibility({
    isOpen: Boolean(saleToDelete),
    onClose: () => setSaleToDelete(null),
  });

  const producerLabel = formatProducerLabel(producerName);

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

  const handleExportCSV = () => {
    const csvContent = generateCSV(sales, config, producerName);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `ventas_registro_${getCaracasTodayDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Main View Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-100 tracking-tight">
            Registros
          </h1>
          <p className="text-xs text-slate-300">
            Historial de ventas, distribución financiera y cuentas por cobrar
          </p>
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

          {/* Export CSV button */}
          <button
            type="button"
            onClick={handleExportCSV}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#1c202c] hover:bg-[#252b3d] border border-[#2d3448] rounded-xl transition-colors shadow-xs cursor-pointer"
            title="Descargar archivo CSV compatible con Google Sheets y Excel"
          >
            <Download className="w-3.5 h-3.5 text-slate-300" />
            <span>Exportar CSV</span>
          </button>

          {/* New Sale button */}
          <button
            type="button"
            onClick={onAddNewSale}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-xl transition-colors shadow-xs cursor-pointer active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>Añadir Venta</span>
          </button>
        </div>

      </div>

      {/* Sales Table Container */}
      <div className="bg-[#151821] rounded-xl border border-[#292f42] shadow-xs overflow-hidden relative">
        {/* Mobile scroll indicator */}
        <div className="md:hidden flex items-center justify-end px-3 py-1.5 bg-[#10131c] border-b border-[#292f42]">
          <span className="text-[11px] font-semibold text-amber-300 flex items-center gap-1">
            desliza →
          </span>
        </div>
        <div className="relative">
          <div className="md:hidden pointer-events-none absolute top-0 right-0 bottom-0 w-8 bg-gradient-to-l from-[#151821] to-transparent z-10" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-xs border-collapse">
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
                  <th 
                    className="py-3 px-2 text-center cursor-pointer hover:text-white transition-colors font-medium"
                    onClick={() => toggleSort('cantidad')}
                  >
                    <div className="flex items-center justify-center gap-1">
                      <span>Cant.</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-300" />
                    </div>
                  </th>
                  <th className="py-3 px-3 font-medium">Cliente</th>
                  <th className="py-3 px-3 font-medium">Descripción</th>
                  <th className="py-3 px-2 text-center font-medium">Delivery</th>
                  <th className="py-3 px-3 text-right font-medium">
                    Precio Unit. {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'}
                  </th>
                  <th 
                    className="py-3 px-3.5 text-right cursor-pointer hover:text-white transition-colors font-medium"
                    onClick={() => toggleSort('totalVenta')}
                  >
                    <div className="flex items-center justify-end gap-1 font-semibold text-slate-100">
                      <span>Total Venta {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'}</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-300" />
                    </div>
                  </th>
                  <th className="py-3 px-3 text-right text-amber-300 bg-amber-950/35 border-l border-amber-800/40 font-medium">
                    Reabastecimiento {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.reabastecimiento)})
                  </th>
                  <th className="py-3 px-3 text-right text-pink-300 bg-pink-950/35 border-l border-pink-800/40 font-medium">
                    {producerLabel} {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.pagoMama)})
                  </th>
                  <th className="py-3 px-2.5 text-right text-purple-300 bg-purple-950/35 border-l border-purple-800/40 font-medium">
                    Luz/Gas {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.luzGas)})
                  </th>
                  <th 
                    className="py-3 px-3.5 text-right text-emerald-300 bg-emerald-950/35 border-l border-emerald-800/40 font-medium cursor-pointer hover:text-emerald-200 transition-colors"
                    onClick={() => toggleSort('gananciaLimpiaBs')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Ganancia {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.gananciaLimpia)})</span>
                      <ArrowUpDown className="w-3 h-3 text-emerald-300" />
                    </div>
                  </th>
                  <th className="py-3 px-3 text-center font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-slate-200">
                {filteredSales.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="py-12 text-center text-slate-300 text-xs">
                      No se encontraron ventas para los filtros seleccionados.
                    </td>
                  </tr>
                ) : (
                  filteredSales.map((sale) => (
                    <tr key={sale.id} className="hover:bg-[#1a1e2a] transition-colors group">
                      {/* Fecha */}
                      <td className="py-2.5 px-3.5 font-medium text-slate-100 whitespace-nowrap">
                        {sale.fecha}
                      </td>

                      {/* Producto */}
                      <td className="py-2.5 px-3 font-semibold text-slate-100">
                        {(() => {
                          const items = sale.items && sale.items.length > 0 ? sale.items : null;
                          
                          // If sale has multiple distinct items in the cart, render them as individual badges
                          if (items && items.length > 1) {
                            return (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {items.map((it, idx) => {
                                  const itIsGrande = it.tipo === 'grande' || it.nombre.toLowerCase().includes('grande');
                                  const itIsPequena = it.tipo === 'pequena' || it.nombre.toLowerCase().includes('pequeñ') || it.nombre.toLowerCase().includes('mini');
                                  const itIsPorcion = it.tipo === 'porcion' || it.nombre.toLowerCase().includes('porci');
                                  const itTipo = it.tipo || (itIsGrande ? 'grande' : itIsPequena ? 'pequena' : itIsPorcion ? 'porcion' : undefined);

                                  return (
                                    <span
                                      key={it.id || idx}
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
                                  );
                                })}
                              </div>
                            );
                          }

                          // Single item or legacy sale
                          const singleItem = items && items.length === 1 ? items[0] : null;
                          const effectiveName = singleItem
                            ? (sale.nombreProducto.includes('+') || (sale.nombreProducto.toLowerCase().includes('grande') && !singleItem.nombre.toLowerCase().includes('grande'))
                                ? (singleItem.cantidad > 1 ? `${singleItem.cantidad}x ${singleItem.nombre}` : singleItem.nombre)
                                : sale.nombreProducto)
                            : sale.nombreProducto;

                          const isGrande = singleItem
                            ? singleItem.tipo === 'grande' || singleItem.nombre.toLowerCase().includes('grande')
                            : effectiveName.toLowerCase().includes('grande');
                          const isPequena = singleItem
                            ? singleItem.tipo === 'pequena' || singleItem.nombre.toLowerCase().includes('pequeñ') || singleItem.nombre.toLowerCase().includes('mini')
                            : effectiveName.toLowerCase().includes('pequeñ') || effectiveName.toLowerCase().includes('mini');
                          const isPorcion = singleItem
                            ? singleItem.tipo === 'porcion' || singleItem.nombre.toLowerCase().includes('porci')
                            : effectiveName.toLowerCase().includes('porci');
                          const tipo = isGrande ? 'grande' : isPequena ? 'pequena' : isPorcion ? 'porcion' : undefined;

                          return (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-semibold border ${
                                isGrande
                                  ? 'bg-orange-950/60 text-orange-200 border-orange-700/60'
                                  : isPequena
                                  ? 'bg-amber-950/60 text-amber-200 border-amber-700/60'
                                  : isPorcion
                                  ? 'bg-pink-950/60 text-pink-200 border-pink-700/60'
                                  : 'bg-slate-800 text-slate-200 border-slate-700'
                              }`}>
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
                          );
                        })()}
                      </td>

                      {/* Cantidad */}
                      <td className="py-2.5 px-2 text-center font-bold text-slate-100">
                        {sale.cantidad}
                      </td>

                      {/* Cliente */}
                      <td className="py-2.5 px-3 font-medium text-slate-100 whitespace-nowrap">
                        <div className="font-semibold text-white">{sale.cliente}</div>
                        {sale.telefonoCliente && (
                          <div className="text-[11px] text-emerald-300 font-medium flex items-center gap-1 mt-0.5">
                            <span>📞 {sale.telefonoCliente}</span>
                          </div>
                        )}
                      </td>

                      {/* Descripcion */}
                      <td className="py-2.5 px-3 text-slate-300 max-w-[140px] truncate" title={sale.descripcion}>
                        {sale.descripcion || '—'}
                      </td>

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

                      {/* Precio Unitario */}
                      <td className="py-2.5 px-3 text-right font-medium text-slate-200 whitespace-nowrap">
                        {currencyMode === 'USD' ? (
                          formatUSD(sale.tasaCambio > 0 ? sale.precioUnitario / sale.tasaCambio : 0)
                        ) : (
                          formatBs(sale.precioUnitario)
                        )}
                      </td>

                      {/* Total Venta */}
                      <td className="py-2.5 px-3.5 text-right font-semibold text-white whitespace-nowrap">
                        <div>
                          {currencyMode === 'USD'
                            ? formatUSD(sale.totalVentaUSD)
                            : formatBs(sale.totalVenta)}
                        </div>
                        {currencyMode === 'both' && sale.totalVentaUSD > 0 && (
                          <div className="text-xs font-medium text-slate-300">
                            {formatUSD(sale.totalVentaUSD)} (Tasa: {sale.tasaCambio})
                          </div>
                        )}
                      </td>

                      {/* Variables para conversión a USD y porcentajes de las 4 columnas financieras */}
                      {(() => {
                        const rate = sale.tasaCambio > 0 ? sale.tasaCambio : tasaDolarActual;
                        const reabUSD = rate > 0 ? sale.reabastecimientoBs / rate : (sale.totalVentaUSD * (sale.reabastecimientoPorcentaje || config.reabastecimiento));
                        const mamaUSD = rate > 0 ? sale.pagoMamaBs / rate : (sale.totalVentaUSD * (sale.pagoMamaPorcentaje || config.pagoMama));
                        const luzGasUSD = rate > 0 ? sale.luzGasBs / rate : (sale.totalVentaUSD * (sale.luzGasPorcentaje || config.luzGas));
                        const gananciaUSD = rate > 0 ? sale.gananciaLimpiaBs / rate : (sale.totalVentaUSD * (sale.gananciaLimpiaPorcentaje || config.gananciaLimpia));

                        const reabPct = sale.reabastecimientoPorcentaje !== undefined && !isNaN(sale.reabastecimientoPorcentaje)
                          ? sale.reabastecimientoPorcentaje
                          : sale.totalVenta > 0
                          ? sale.reabastecimientoBs / sale.totalVenta
                          : config.reabastecimiento;

                        const mamaPct = sale.pagoMamaPorcentaje !== undefined && !isNaN(sale.pagoMamaPorcentaje)
                          ? sale.pagoMamaPorcentaje
                          : sale.totalVenta > 0
                          ? sale.pagoMamaBs / sale.totalVenta
                          : config.pagoMama;

                        const luzGasPct = sale.luzGasPorcentaje !== undefined && !isNaN(sale.luzGasPorcentaje)
                          ? sale.luzGasPorcentaje
                          : sale.totalVenta > 0
                          ? sale.luzGasBs / sale.totalVenta
                          : config.luzGas;

                        const gananciaPct = sale.gananciaLimpiaPorcentaje !== undefined && !isNaN(sale.gananciaLimpiaPorcentaje)
                          ? sale.gananciaLimpiaPorcentaje
                          : sale.totalVenta > 0
                          ? sale.gananciaLimpiaBs / sale.totalVenta
                          : config.gananciaLimpia;

                        return (
                          <>
                            {/* Reabastecimiento */}
                            <td className="py-2.5 px-3 text-right text-amber-200 bg-amber-950/20 border-l border-amber-800/30 font-medium whitespace-nowrap">
                              <div>
                                {currencyMode === 'USD' ? formatUSD(reabUSD) : formatBs(sale.reabastecimientoBs)}
                              </div>
                              <div className="text-xs text-amber-300 font-medium">
                                {currencyMode === 'both' ? (
                                  <span>{formatUSD(reabUSD)} <span className="text-amber-200 font-normal">({formatPercent(reabPct)})</span></span>
                                ) : (
                                  formatPercent(reabPct)
                                )}
                              </div>
                            </td>

                            {/* Mano de Obra */}
                            <td className="py-2.5 px-3 text-right text-pink-200 bg-pink-950/20 border-l border-pink-800/30 font-medium whitespace-nowrap">
                              <div>
                                {currencyMode === 'USD' ? formatUSD(mamaUSD) : formatBs(sale.pagoMamaBs)}
                              </div>
                              <div className="text-xs text-pink-300 font-medium">
                                {currencyMode === 'both' ? (
                                  <span>{formatUSD(mamaUSD)} <span className="text-pink-200 font-normal">({formatPercent(mamaPct)})</span></span>
                                ) : (
                                  formatPercent(mamaPct)
                                )}
                              </div>
                            </td>

                            {/* Luz y Gas */}
                            <td className="py-2.5 px-2.5 text-right text-purple-200 bg-purple-950/20 border-l border-purple-800/30 font-medium whitespace-nowrap text-xs">
                              <div>
                                {currencyMode === 'USD' ? formatUSD(luzGasUSD) : formatBs(sale.luzGasBs)}
                              </div>
                              <div className="text-xs text-purple-300 font-medium">
                                {currencyMode === 'both' ? (
                                  <span>{formatUSD(luzGasUSD)} <span className="text-purple-200 font-normal">({(luzGasPct * 100).toFixed(2)}%)</span></span>
                                ) : (
                                  `${(luzGasPct * 100).toFixed(2)}%`
                                )}
                              </div>
                            </td>

                            {/* Ganancia Limpia */}
                            <td className="py-2.5 px-3.5 text-right font-semibold text-emerald-200 bg-emerald-950/20 border-l border-emerald-800/30 whitespace-nowrap">
                              <div>
                                {currencyMode === 'USD' ? formatUSD(gananciaUSD) : formatBs(sale.gananciaLimpiaBs)}
                              </div>
                              <div className="text-xs text-emerald-300 font-medium">
                                {currencyMode === 'both' ? (
                                  <span>{formatUSD(gananciaUSD)} <span className="text-emerald-200 font-normal">({formatPercent(gananciaPct)})</span></span>
                                ) : (
                                  formatPercent(gananciaPct)
                                )}
                              </div>
                            </td>
                          </>
                        );
                      })()}

                      {/* Acciones */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 opacity-90 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => setReceiptSale(sale)}
                            className="p-1.5 rounded-md text-amber-300 bg-amber-950/60 hover:bg-amber-900/60 border border-amber-700/60 transition-colors cursor-pointer"
                            title="Generar Recibo / Factura para Cliente"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditSale(sale)}
                            className="p-1.5 rounded-md text-slate-300 hover:text-amber-300 hover:bg-amber-950/50 transition-colors cursor-pointer"
                            title="Editar Venta"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setSaleToDelete(sale)}
                            className="p-1.5 rounded-md text-slate-300 hover:text-rose-300 hover:bg-rose-950/50 transition-colors cursor-pointer"
                            title="Eliminar Venta"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              {/* Table Footer with Totals Row */}
              {filteredSales.length > 0 && (() => {
                const totalVentaBs = filteredSales.reduce((a, c) => a + c.totalVenta, 0);
                const totalVentaUSD = filteredSales.reduce((a, c) => a + (c.totalVentaUSD || 0), 0);

                const totalReabBs = filteredSales.reduce((a, c) => a + c.reabastecimientoBs, 0);
                const totalReabUSD = filteredSales.reduce((a, c) => {
                  const r = c.tasaCambio > 0 ? c.tasaCambio : tasaDolarActual;
                  return a + (r > 0 ? c.reabastecimientoBs / r : 0);
                }, 0);

                const totalMamaBs = filteredSales.reduce((a, c) => a + c.pagoMamaBs, 0);
                const totalMamaUSD = filteredSales.reduce((a, c) => {
                  const r = c.tasaCambio > 0 ? c.tasaCambio : tasaDolarActual;
                  return a + (r > 0 ? c.pagoMamaBs / r : 0);
                }, 0);

                const totalLuzGasBs = filteredSales.reduce((a, c) => a + c.luzGasBs, 0);
                const totalLuzGasUSD = filteredSales.reduce((a, c) => {
                  const r = c.tasaCambio > 0 ? c.tasaCambio : tasaDolarActual;
                  return a + (r > 0 ? c.luzGasBs / r : 0);
                }, 0);

                const totalGananciaBs = filteredSales.reduce((a, c) => a + c.gananciaLimpiaBs, 0);
                const totalGananciaUSD = filteredSales.reduce((a, c) => {
                  const r = c.tasaCambio > 0 ? c.tasaCambio : tasaDolarActual;
                  return a + (r > 0 ? c.gananciaLimpiaBs / r : 0);
                }, 0);

                return (
                  <tfoot>
                    <tr className="bg-[#1c202c] font-bold text-white border-t-2 border-[#2d3448] text-xs">
                      <td colSpan={2} className="py-3 px-3.5 font-extrabold uppercase">
                        TOTALES ({filteredSales.length} ventas)
                      </td>
                      <td className="py-3 px-2 text-center text-white font-bold">
                        {filteredSales.reduce((a, c) => a + c.cantidad, 0)}
                      </td>
                      <td colSpan={4} className="py-3 px-3 text-slate-300 text-right font-semibold">
                        Subtotales Acumulados:
                      </td>
                      <td className="py-3 px-3.5 text-right text-white font-extrabold text-xs">
                        <div>
                          {currencyMode === 'USD' ? formatUSD(totalVentaUSD) : formatBs(totalVentaBs)}
                        </div>
                        {currencyMode === 'both' && totalVentaUSD > 0 && (
                          <div className="text-xs font-medium text-slate-300">
                            ≈ {formatUSD(totalVentaUSD)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right text-amber-200 bg-amber-950/35 border-l border-amber-800/40 font-bold">
                        <div>
                          {currencyMode === 'USD' ? formatUSD(totalReabUSD) : formatBs(totalReabBs)}
                        </div>
                        <div className="text-xs text-amber-300 font-bold">
                          {currencyMode === 'both' ? (
                            <span>≈ {formatUSD(totalReabUSD)} {totalVentaBs > 0 ? `(${formatPercent(totalReabBs / totalVentaBs)})` : ''}</span>
                          ) : (
                            totalVentaBs > 0 ? formatPercent(totalReabBs / totalVentaBs) : ''
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right text-pink-200 bg-pink-950/35 border-l border-pink-800/40 font-bold">
                        <div>
                          {currencyMode === 'USD' ? formatUSD(totalMamaUSD) : formatBs(totalMamaBs)}
                        </div>
                        <div className="text-xs text-pink-300 font-bold">
                          {currencyMode === 'both' ? (
                            <span>≈ {formatUSD(totalMamaUSD)} {totalVentaBs > 0 ? `(${formatPercent(totalMamaBs / totalVentaBs)})` : ''}</span>
                          ) : (
                            totalVentaBs > 0 ? formatPercent(totalMamaBs / totalVentaBs) : ''
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-2.5 text-right text-purple-200 bg-purple-950/35 border-l border-purple-800/40 font-bold">
                        <div>
                          {currencyMode === 'USD' ? formatUSD(totalLuzGasUSD) : formatBs(totalLuzGasBs)}
                        </div>
                        <div className="text-xs text-purple-300 font-bold">
                          {currencyMode === 'both' ? (
                            <span>≈ {formatUSD(totalLuzGasUSD)} {totalVentaBs > 0 ? `(${((totalLuzGasBs / totalVentaBs) * 100).toFixed(2)}%)` : ''}</span>
                          ) : (
                            totalVentaBs > 0 ? `${((totalLuzGasBs / totalVentaBs) * 100).toFixed(2)}%` : ''
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3.5 text-right text-emerald-200 bg-emerald-950/35 border-l border-emerald-800/40 text-xs font-extrabold">
                        <div>
                          {currencyMode === 'USD' ? formatUSD(totalGananciaUSD) : formatBs(totalGananciaBs)}
                        </div>
                        <div className="text-xs text-emerald-300 font-bold">
                          {currencyMode === 'both' ? (
                            <span>≈ {formatUSD(totalGananciaUSD)} {totalVentaBs > 0 ? `(${formatPercent(totalGananciaBs / totalVentaBs)})` : ''}</span>
                          ) : (
                            totalVentaBs > 0 ? formatPercent(totalGananciaBs / totalVentaBs) : ''
                          )}
                        </div>
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                );
              })()}
            </table>
          </div>
        </div>
      </div>

      {/* Delete Sale Confirmation Modal */}
      {saleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div
            {...deleteModalA11y.dialogProps}
            className="bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-[#292f42] animate-in fade-in zoom-in-95 duration-150 focus:outline-none"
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
                className="px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteSale(saleToDelete.id);
                  setSaleToDelete(null);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Venta
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sección Cuentas por Cobrar & Deudores de Tortas (abajo de todo en Registro Detallado) */}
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

