import React, { useState, useMemo } from 'react';
import { 
  Search, 
  Filter, 
  Download, 
  Plus, 
  Edit3, 
  Trash2, 
  Truck,  
  ArrowUpDown, 
  CheckCircle2,
  Calendar,
  FileSpreadsheet,
  Receipt
} from 'lucide-react';
import { CostDistributionConfig, CustomerDebt, ProductCatalogItem, Sale, SummaryTotals } from '../types';
import { formatBs, formatPercent, formatUSD, generateCSV, getCaracasTodayDate } from '../utils/calculations';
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
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [deliveryFilter, setDeliveryFilter] = useState<'all' | 'delivery' | 'pickup'>('all');
  const [sortField, setSortField] = useState<'fecha' | 'totalVenta' | 'gananciaLimpiaBs' | 'cantidad'>('fecha');
  const [sortAsc, setSortAsc] = useState(false);
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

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
    const csvContent = generateCSV(sales, config);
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
      
      {/* Controls and Search Toolbar */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        
        {/* Search input */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar por cliente, producto o descripción..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
          />
        </div>

        {/* Filter & Action Buttons */}
        <div className="flex items-center flex-wrap gap-2">
          {/* Delivery filter */}
          <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setDeliveryFilter('all')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                deliveryFilter === 'all'
                  ? 'bg-white font-semibold text-slate-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todos ({sales.length})
            </button>
            <button
              type="button"
              onClick={() => setDeliveryFilter('delivery')}
              className={`px-2.5 py-1 rounded-md transition-colors flex items-center gap-1 ${
                deliveryFilter === 'delivery'
                  ? 'bg-white font-semibold text-slate-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Truck className="w-3 h-3 text-emerald-600" />
              Delivery ({summary.totalDeliveryCount})
            </button>
            <button
              type="button"
              onClick={() => setDeliveryFilter('pickup')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                deliveryFilter === 'pickup'
                  ? 'bg-white font-semibold text-slate-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Retiro ({sales.length - summary.totalDeliveryCount})
            </button>
          </div>

          {/* Export CSV button */}
          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors shadow-xs"
            title="Descargar archivo CSV compatible con Google Sheets y Excel"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            <span>Exportar CSV</span>
          </button>

          {/* New Sale button */}
          <button
            type="button"
            onClick={onAddNewSale}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors shadow-xs cursor-pointer active:scale-95"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Añadir Venta</span>
          </button>
        </div>

      </div>

      {/* Sales Table Container */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-slate-600 dark:text-slate-300 font-medium text-[11px]">
                <th 
                  className="py-3 px-3.5 cursor-pointer hover:text-slate-900 transition-colors font-medium"
                  onClick={() => toggleSort('fecha')}
                >
                  <div className="flex items-center gap-1">
                    <span>Fecha</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>
                <th className="py-3 px-3 font-medium">Producto</th>
                <th 
                  className="py-3 px-2 text-center cursor-pointer hover:text-slate-900 transition-colors font-medium"
                  onClick={() => toggleSort('cantidad')}
                >
                  <div className="flex items-center justify-center gap-1">
                    <span>Cant.</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>
                <th className="py-3 px-3 font-medium">Cliente</th>
                <th className="py-3 px-3 font-medium">Descripción</th>
                <th className="py-3 px-2 text-center font-medium">Delivery</th>
                <th className="py-3 px-3 text-right font-medium">
                  Precio Unit. {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'}
                </th>
                <th 
                  className="py-3 px-3.5 text-right cursor-pointer hover:text-slate-900 transition-colors font-medium"
                  onClick={() => toggleSort('totalVenta')}
                >
                  <div className="flex items-center justify-end gap-1 font-semibold text-slate-800 dark:text-slate-200">
                    <span>Total Venta {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'}</span>
                    <ArrowUpDown className="w-3 h-3 text-slate-400" />
                  </div>
                </th>
                <th className="py-3 px-3 text-right text-amber-800 bg-amber-50 border-l border-amber-200 font-medium">
                  Reabastecimiento {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.reabastecimiento)})
                </th>
                <th className="py-3 px-3 text-right text-pink-800 bg-pink-50 border-l border-pink-200 font-medium">
                  Mamá {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.pagoMama)})
                </th>
                <th className="py-3 px-2.5 text-right text-purple-800 bg-purple-50 border-l border-purple-200 font-medium">
                  Luz/Gas {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.luzGas)})
                </th>
                <th 
                  className="py-3 px-3.5 text-right text-emerald-800 bg-emerald-50 border-l border-emerald-200 font-medium cursor-pointer hover:text-emerald-950 transition-colors"
                  onClick={() => toggleSort('gananciaLimpiaBs')}
                >
                  <div className="flex items-center justify-end gap-1">
                    <span>Ganancia {currencyMode === 'USD' ? '($)' : currencyMode === 'Bs' ? '(Bs)' : '($/Bs)'} ({formatPercent(config.gananciaLimpia)})</span>
                    <ArrowUpDown className="w-3 h-3 text-emerald-600" />
                  </div>
                </th>
                <th className="py-3 px-3 text-center font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-slate-700 dark:text-slate-300">
              {filteredSales.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-slate-400 text-xs">
                    No se encontraron ventas para los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                filteredSales.map((sale) => (
                  <tr key={sale.id} className="hover:bg-slate-50 transition-colors group">
                    {/* Fecha */}
                    <td className="py-2.5 px-3.5 font-medium text-slate-900 whitespace-nowrap">
                      {sale.fecha}
                    </td>

                    {/* Producto */}
                    <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200">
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
                                        ? 'bg-orange-50 text-orange-950 border-orange-300 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-800'
                                        : itIsPequena
                                        ? 'bg-amber-50 text-amber-950 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800'
                                        : itIsPorcion
                                        ? 'bg-pink-50 text-pink-950 border-pink-300 dark:bg-pink-950/60 dark:text-pink-200 dark:border-pink-800'
                                        : 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    {itTipo && (
                                      <CakeSizeIcon
                                        tipo={itTipo}
                                        size="sm"
                                        className={
                                          itIsGrande
                                            ? 'text-orange-600 dark:text-orange-400'
                                            : itIsPequena
                                            ? 'text-amber-600 dark:text-amber-400'
                                            : 'text-pink-600 dark:text-pink-400'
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
                                ? 'bg-orange-50 text-orange-950 border-orange-300 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-800'
                                : isPequena
                                ? 'bg-amber-50 text-amber-950 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800'
                                : isPorcion
                                ? 'bg-pink-50 text-pink-950 border-pink-300 dark:bg-pink-950/60 dark:text-pink-200 dark:border-pink-800'
                                : 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                            }`}>
                              {tipo && (
                                <CakeSizeIcon 
                                  tipo={tipo} 
                                  size="sm" 
                                  className={isGrande ? 'text-orange-600 dark:text-orange-400' : isPequena ? 'text-amber-600 dark:text-amber-400' : 'text-pink-600 dark:text-pink-400'} 
                                />
                              )}
                              {effectiveName}
                            </span>
                          </div>
                        );
                      })()}
                    </td>

                    {/* Cantidad */}
                    <td className="py-2.5 px-2 text-center font-bold text-slate-900">
                      {sale.cantidad}
                    </td>

                    {/* Cliente */}
                    <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                      <div className="font-semibold text-slate-900 dark:text-white">{sale.cliente}</div>
                      {sale.telefonoCliente && (
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1 mt-0.5">
                          <span>📞 {sale.telefonoCliente}</span>
                        </div>
                      )}
                    </td>

                    {/* Descripcion */}
                    <td className="py-2.5 px-3 text-slate-500 max-w-[140px] truncate" title={sale.descripcion}>
                      {sale.descripcion || '—'}
                    </td>

                    {/* Delivery */}
                    <td className="py-2.5 px-2 text-center whitespace-nowrap">
                      {sale.delivery ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <Truck className="w-2.5 h-2.5" />
                          Sí
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400 font-medium">No</span>
                      )}
                    </td>

                    {/* Precio Unitario */}
                    <td className="py-2.5 px-3 text-right font-medium text-slate-600 whitespace-nowrap">
                      {currencyMode === 'USD' ? (
                        formatUSD(sale.tasaCambio > 0 ? sale.precioUnitario / sale.tasaCambio : 0)
                      ) : (
                        formatBs(sale.precioUnitario)
                      )}
                    </td>

                    {/* Total Venta */}
                    <td className="py-2.5 px-3.5 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      <div>
                        {currencyMode === 'USD'
                          ? formatUSD(sale.totalVentaUSD)
                          : formatBs(sale.totalVenta)}
                      </div>
                      {currencyMode === 'both' && sale.totalVentaUSD > 0 && (
                        <div className="text-[10px] font-normal text-slate-400">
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
                          <td className="py-2.5 px-3 text-right text-amber-800 bg-amber-50 border-l border-amber-200 font-medium whitespace-nowrap">
                            <div>
                              {currencyMode === 'USD' ? formatUSD(reabUSD) : formatBs(sale.reabastecimientoBs)}
                            </div>
                            <div className="text-[10px] text-amber-700/90 font-medium">
                              {currencyMode === 'both' ? (
                                <span>{formatUSD(reabUSD)} <span className="text-amber-700/70 font-normal">({formatPercent(reabPct)})</span></span>
                              ) : (
                                formatPercent(reabPct)
                              )}
                            </div>
                          </td>

                          {/* Pago Mamá */}
                          <td className="py-2.5 px-3 text-right text-pink-800 bg-pink-50 border-l border-pink-200 font-medium whitespace-nowrap">
                            <div>
                              {currencyMode === 'USD' ? formatUSD(mamaUSD) : formatBs(sale.pagoMamaBs)}
                            </div>
                            <div className="text-[10px] text-pink-700/90 font-medium">
                              {currencyMode === 'both' ? (
                                <span>{formatUSD(mamaUSD)} <span className="text-pink-700/70 font-normal">({formatPercent(mamaPct)})</span></span>
                              ) : (
                                formatPercent(mamaPct)
                              )}
                            </div>
                          </td>

                          {/* Luz y Gas */}
                          <td className="py-2.5 px-2.5 text-right text-purple-800 bg-purple-50 border-l border-purple-200 font-medium whitespace-nowrap text-[11px]">
                            <div>
                              {currencyMode === 'USD' ? formatUSD(luzGasUSD) : formatBs(sale.luzGasBs)}
                            </div>
                            <div className="text-[10px] text-purple-700/90 font-medium">
                              {currencyMode === 'both' ? (
                                <span>{formatUSD(luzGasUSD)} <span className="text-purple-700/70 font-normal">({(luzGasPct * 100).toFixed(2)}%)</span></span>
                              ) : (
                                `${(luzGasPct * 100).toFixed(2)}%`
                              )}
                            </div>
                          </td>

                          {/* Ganancia Limpia */}
                          <td className="py-2.5 px-3.5 text-right font-semibold text-emerald-800 bg-emerald-50 border-l border-emerald-200 whitespace-nowrap">
                            <div>
                              {currencyMode === 'USD' ? formatUSD(gananciaUSD) : formatBs(sale.gananciaLimpiaBs)}
                            </div>
                            <div className="text-[10px] text-emerald-700/90 font-medium">
                              {currencyMode === 'both' ? (
                                <span>{formatUSD(gananciaUSD)} <span className="text-emerald-700/70 font-normal">({formatPercent(gananciaPct)})</span></span>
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
                          className="p-1 rounded-md text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 border border-amber-300 dark:border-amber-700/60 transition-colors cursor-pointer"
                          title="Generar Recibo / Factura para Cliente"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditSale(sale)}
                          className="p-1 rounded-md text-slate-500 hover:text-amber-600 hover:bg-amber-100 transition-colors cursor-pointer"
                          title="Editar Venta"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaleToDelete(sale)}
                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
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
                  <tr className="bg-slate-200 font-bold text-slate-900 border-t-2 border-slate-300 text-[11px]">
                    <td colSpan={2} className="py-3 px-3.5 font-extrabold uppercase">
                      TOTALES ({filteredSales.length} ventas)
                    </td>
                    <td className="py-3 px-2 text-center text-slate-900 font-bold">
                      {filteredSales.reduce((a, c) => a + c.cantidad, 0)}
                    </td>
                    <td colSpan={4} className="py-3 px-3 text-slate-600 text-right font-semibold">
                      Subtotales Acumulados:
                    </td>
                    <td className="py-3 px-3.5 text-right text-slate-900 font-extrabold text-xs">
                      <div>
                        {currencyMode === 'USD' ? formatUSD(totalVentaUSD) : formatBs(totalVentaBs)}
                      </div>
                      {currencyMode === 'both' && totalVentaUSD > 0 && (
                        <div className="text-[10px] font-normal text-slate-600">
                          ≈ {formatUSD(totalVentaUSD)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right text-amber-900 bg-amber-100 border-l border-amber-200 font-bold">
                      <div>
                        {currencyMode === 'USD' ? formatUSD(totalReabUSD) : formatBs(totalReabBs)}
                      </div>
                      <div className="text-[10px] text-amber-800/80 font-bold">
                        {currencyMode === 'both' ? (
                          <span>≈ {formatUSD(totalReabUSD)} {totalVentaBs > 0 ? `(${formatPercent(totalReabBs / totalVentaBs)})` : ''}</span>
                        ) : (
                          totalVentaBs > 0 ? formatPercent(totalReabBs / totalVentaBs) : ''
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right text-pink-900 bg-pink-100 border-l border-pink-200 font-bold">
                      <div>
                        {currencyMode === 'USD' ? formatUSD(totalMamaUSD) : formatBs(totalMamaBs)}
                      </div>
                      <div className="text-[10px] text-pink-800/80 font-bold">
                        {currencyMode === 'both' ? (
                          <span>≈ {formatUSD(totalMamaUSD)} {totalVentaBs > 0 ? `(${formatPercent(totalMamaBs / totalVentaBs)})` : ''}</span>
                        ) : (
                          totalVentaBs > 0 ? formatPercent(totalMamaBs / totalVentaBs) : ''
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-2.5 text-right text-purple-900 bg-purple-100 border-l border-purple-200 font-bold">
                      <div>
                        {currencyMode === 'USD' ? formatUSD(totalLuzGasUSD) : formatBs(totalLuzGasBs)}
                      </div>
                      <div className="text-[10px] text-purple-800/80 font-bold">
                        {currencyMode === 'both' ? (
                          <span>≈ {formatUSD(totalLuzGasUSD)} {totalVentaBs > 0 ? `(${((totalLuzGasBs / totalVentaBs) * 100).toFixed(2)}%)` : ''}</span>
                        ) : (
                          totalVentaBs > 0 ? `${((totalLuzGasBs / totalVentaBs) * 100).toFixed(2)}%` : ''
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3.5 text-right text-emerald-900 bg-emerald-100 border-l border-emerald-200 text-xs font-extrabold">
                      <div>
                        {currencyMode === 'USD' ? formatUSD(totalGananciaUSD) : formatBs(totalGananciaBs)}
                      </div>
                      <div className="text-[10px] text-emerald-800/80 font-bold">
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

      {/* Delete Sale Confirmation Modal */}
      {saleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  ¿Eliminar este registro de venta?
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Esta acción eliminará la venta de forma permanente
                </span>
              </div>
            </div>

            <div className="my-4 p-3.5 bg-slate-50 dark:bg-[#1c202c] rounded-xl border border-slate-200 dark:border-[#2d3448] text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
              <div className="flex justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">Cliente:</span>
                <span className="font-semibold text-slate-900 dark:text-white">{saleToDelete.cliente}</span>
              </div>
              {saleToDelete.telefonoCliente && (
                <div className="flex justify-between">
                  <span className="font-medium text-slate-500 dark:text-slate-400">Teléfono:</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{saleToDelete.telefonoCliente}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">Producto:</span>
                <span className="font-semibold text-slate-900 dark:text-white">{saleToDelete.nombreProducto}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">Fecha:</span>
                <span className="font-semibold text-slate-900 dark:text-white">{saleToDelete.fecha}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-medium text-slate-500 dark:text-slate-400">Cantidad:</span>
                <span className="font-semibold text-slate-900 dark:text-white">{saleToDelete.cantidad} {saleToDelete.cantidad === 1 ? 'unidad' : 'unidades'}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-[#2d3448]">
                <span className="font-bold text-slate-700 dark:text-slate-200">Total Venta:</span>
                <span className="font-extrabold text-amber-600 dark:text-amber-400">
                  {formatBs(saleToDelete.totalVenta)} ({formatUSD(saleToDelete.totalVentaUSD)})
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSaleToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteSale(saleToDelete.id);
                  setSaleToDelete(null);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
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
