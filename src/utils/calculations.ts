import { CostDistributionConfig, ProductCatalogItem, Sale, SaleItemDetail, SummaryTotals } from '../types.js';

export function formatBs(amount: number): string {
  if (isNaN(amount) || amount === null || amount === undefined) return '0.00 Bs.';
  return (
    new Intl.NumberFormat('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount) + ' Bs.'
  );
}

export function formatUSD(amount: number): string {
  if (isNaN(amount) || amount === null || amount === undefined) return '$0.00';
  return (
    '$' +
    new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount)
  );
}

export function formatPercent(value: number): string {
  if (isNaN(value) || value === null || value === undefined) return '0.0%';
  return (value * 100).toFixed(1) + '%';
}

/**
 * Intelligently find a matching product in the catalog by ID, exact name,
 * partial substring, or cake size keywords.
 */
export function matchProductInCatalog(
  productName: string,
  catalog: ProductCatalogItem[] = []
): ProductCatalogItem | undefined {
  if (!productName || !catalog || catalog.length === 0) return undefined;
  const clean = productName.trim().toLowerCase();

  // 1. Exact name match
  const exact = catalog.find((c) => c.nombre.trim().toLowerCase() === clean);
  if (exact) return exact;

  // 2. Contains match
  const contained = catalog.find((c) => {
    const cName = c.nombre.trim().toLowerCase();
    return clean.includes(cName) || cName.includes(clean);
  });
  if (contained) return contained;

  // 3. Keyword matching (pequeña / grande / porcion)
  const isPequena = clean.includes('pequeñ') || clean.includes('pequena') || clean.includes('mini');
  const isGrande = clean.includes('grande') || clean.includes('entera') || clean.includes('familiar');
  const isPorcion = clean.includes('porci') || clean.includes('slice');

  if (isPequena) {
    const foundWithCustom = catalog.find((c) => c.tipo === 'pequena' && c.personalizarCostos && c.costos);
    if (foundWithCustom) return foundWithCustom;
    const fallbackPequena = catalog.find((c) => c.tipo === 'pequena');
    if (fallbackPequena) return fallbackPequena;
  }
  if (isGrande) {
    const foundWithCustom = catalog.find((c) => c.tipo === 'grande' && c.personalizarCostos && c.costos);
    if (foundWithCustom) return foundWithCustom;
    const fallbackGrande = catalog.find((c) => c.tipo === 'grande');
    if (fallbackGrande) return fallbackGrande;
  }
  if (isPorcion) {
    const foundWithCustom = catalog.find((c) => c.tipo === 'porcion' && c.personalizarCostos && c.costos);
    if (foundWithCustom) return foundWithCustom;
    const fallbackPorcion = catalog.find((c) => c.tipo === 'porcion');
    if (fallbackPorcion) return fallbackPorcion;
  }

  return undefined;
}

export function getProductEffectiveConfig(
  product?: { personalizarCostos?: boolean; costos?: CostDistributionConfig } | null,
  globalConfig: CostDistributionConfig = {
    reabastecimiento: 0.453,
    pagoMama: 0.118,
    luzGas: 0.003,
    gananciaLimpia: 0.426,
  }
): { config: CostDistributionConfig; isCustom: boolean } {
  if (product && product.personalizarCostos && product.costos) {
    return {
      config: product.costos,
      isCustom: true,
    };
  }
  return {
    config: globalConfig,
    isCustom: false,
  };
}

export function computeSaleDistribution(
  totalVentaBs: number,
  config: CostDistributionConfig
) {
  const reabastecimientoBs = totalVentaBs * config.reabastecimiento;
  const pagoMamaBs = totalVentaBs * config.pagoMama;
  const luzGasBs = totalVentaBs * config.luzGas;
  const gananciaLimpiaBs = totalVentaBs * config.gananciaLimpia;

  return {
    reabastecimientoPorcentaje: config.reabastecimiento,
    reabastecimientoBs: Number(reabastecimientoBs.toFixed(2)),
    pagoMamaPorcentaje: config.pagoMama,
    pagoMamaBs: Number(pagoMamaBs.toFixed(2)),
    luzGasPorcentaje: config.luzGas,
    luzGasBs: Number(luzGasBs.toFixed(3)),
    gananciaLimpiaPorcentaje: config.gananciaLimpia,
    gananciaLimpiaBs: Number(gananciaLimpiaBs.toFixed(2)),
  };
}

export interface ItemCalculationInput {
  id: string;
  catalogId?: string;
  nombre: string;
  subtotalBs: number;
  personalizarCostos?: boolean;
  costos?: CostDistributionConfig;
}

export interface DetailedSaleDistribution {
  reabastecimientoPorcentaje: number;
  reabastecimientoBs: number;
  pagoMamaPorcentaje: number;
  pagoMamaBs: number;
  luzGasPorcentaje: number;
  luzGasBs: number;
  gananciaLimpiaPorcentaje: number;
  gananciaLimpiaBs: number;
  hasCustomMargins: boolean;
  itemsBreakdown: Array<{
    id: string;
    nombre: string;
    subtotalBs: number;
    costos: CostDistributionConfig;
    isCustom: boolean;
    reabastecimientoBs: number;
    pagoMamaBs: number;
    luzGasBs: number;
    gananciaLimpiaBs: number;
  }>;
}

export function computeSaleDistributionWithItems(
  items: ItemCalculationInput[],
  globalConfig: CostDistributionConfig,
  catalogMap?: Map<string, { personalizarCostos?: boolean; costos?: CostDistributionConfig; nombre?: string }>,
  catalogList?: ProductCatalogItem[]
): DetailedSaleDistribution {
  if (!items || items.length === 0) {
    return {
      ...computeSaleDistribution(0, globalConfig),
      hasCustomMargins: false,
      itemsBreakdown: [],
    };
  }

  let totalReabastecimientoBs = 0;
  let totalPagoMamaBs = 0;
  let totalLuzGasBs = 0;
  let totalGananciaLimpiaBs = 0;
  let totalSubtotalBs = 0;
  let hasCustom = false;

  const itemsBreakdown = items.map((item) => {
    // If the item itself has specific costos, use them
    let effectiveConfig: CostDistributionConfig = globalConfig;
    let isCustom = false;

    if (item.personalizarCostos && item.costos) {
      effectiveConfig = item.costos;
      isCustom = true;
    } else if (item.catalogId && catalogMap && catalogMap.has(item.catalogId)) {
      const catProd = catalogMap.get(item.catalogId);
      if (catProd?.personalizarCostos && catProd?.costos) {
        effectiveConfig = catProd.costos;
        isCustom = true;
      }
    } else if (catalogList && catalogList.length > 0) {
      const matched = matchProductInCatalog(item.nombre, catalogList);
      if (matched?.personalizarCostos && matched?.costos) {
        effectiveConfig = matched.costos;
        isCustom = true;
      }
    }

    if (isCustom) {
      hasCustom = true;
    }

    const sub = item.subtotalBs || 0;
    const reab = Number((sub * effectiveConfig.reabastecimiento).toFixed(2));
    const mama = Number((sub * effectiveConfig.pagoMama).toFixed(2));
    const luz = Number((sub * effectiveConfig.luzGas).toFixed(3));
    const gan = Number((sub * effectiveConfig.gananciaLimpia).toFixed(2));

    totalSubtotalBs += sub;
    totalReabastecimientoBs += reab;
    totalPagoMamaBs += mama;
    totalLuzGasBs += luz;
    totalGananciaLimpiaBs += gan;

    return {
      id: item.id,
      nombre: item.nombre,
      subtotalBs: sub,
      costos: effectiveConfig,
      isCustom,
      reabastecimientoBs: reab,
      pagoMamaBs: mama,
      luzGasBs: luz,
      gananciaLimpiaBs: gan,
    };
  });

  const effectiveReabastecimientoPct =
    totalSubtotalBs > 0 ? totalReabastecimientoBs / totalSubtotalBs : globalConfig.reabastecimiento;
  const effectivePagoMamaPct =
    totalSubtotalBs > 0 ? totalPagoMamaBs / totalSubtotalBs : globalConfig.pagoMama;
  const effectiveLuzGasPct =
    totalSubtotalBs > 0 ? totalLuzGasBs / totalSubtotalBs : globalConfig.luzGas;
  const effectiveGananciaLimpiaPct =
    totalSubtotalBs > 0 ? totalGananciaLimpiaBs / totalSubtotalBs : globalConfig.gananciaLimpia;

  return {
    reabastecimientoPorcentaje: effectiveReabastecimientoPct,
    reabastecimientoBs: Number(totalReabastecimientoBs.toFixed(2)),
    pagoMamaPorcentaje: effectivePagoMamaPct,
    pagoMamaBs: Number(totalPagoMamaBs.toFixed(2)),
    luzGasPorcentaje: effectiveLuzGasPct,
    luzGasBs: Number(totalLuzGasBs.toFixed(3)),
    gananciaLimpiaPorcentaje: effectiveGananciaLimpiaPct,
    gananciaLimpiaBs: Number(totalGananciaLimpiaBs.toFixed(2)),
    hasCustomMargins: hasCustom,
    itemsBreakdown,
  };
}

/**
 * Reconciles a recorded sale with the current product catalog so that
 * products with custom margins (like Torta Pequeña at 39.9%) are strictly
 * respected and never overwritten by global defaults.
 */
export function reconcileSaleWithCatalog(
  sale: Sale,
  catalog: ProductCatalogItem[] = [],
  globalConfig: CostDistributionConfig
): Sale {
  // If sale has line items
  if (sale.items && sale.items.length > 0) {
    const updatedItems: SaleItemDetail[] = sale.items.map((it) => {
      // Find catalog matching
      let matched = it.catalogId ? catalog.find((c) => c.id === it.catalogId) : undefined;
      if (!matched) {
        matched = matchProductInCatalog(it.nombre, catalog);
      }

      const itemAddOnsPerUnit = (it.addOns || []).reduce((sum, a) => sum + (a.precioBs || 0), 0);
      const itemSubtotal = it.subtotalBs || (((it.precioUnitarioBs || 0) + itemAddOnsPerUnit) * (it.cantidad || 1));

      if (matched?.personalizarCostos && matched?.costos) {
        return {
          ...it,
          catalogId: it.catalogId || matched.id,
          tipo: it.tipo || matched.tipo,
          personalizarCostos: true,
          costos: matched.costos,
          reabastecimientoBs: Number((itemSubtotal * matched.costos.reabastecimiento).toFixed(2)),
          pagoMamaBs: Number((itemSubtotal * matched.costos.pagoMama).toFixed(2)),
          luzGasBs: Number((itemSubtotal * matched.costos.luzGas).toFixed(3)),
          gananciaLimpiaBs: Number((itemSubtotal * matched.costos.gananciaLimpia).toFixed(2)),
        };
      }
      if (matched) {
        return {
          ...it,
          catalogId: it.catalogId || matched.id,
          tipo: it.tipo || matched.tipo,
        };
      }
      return it;
    });

    const catalogMap = new Map(catalog.map((c) => [c.id, c]));
    const dist = computeSaleDistributionWithItems(
      updatedItems.map((it) => {
        const itemAddOnsPerUnit = (it.addOns || []).reduce((sum, a) => sum + (a.precioBs || 0), 0);
        return {
          id: it.id,
          catalogId: it.catalogId,
          nombre: it.nombre,
          subtotalBs: it.subtotalBs || (((it.precioUnitarioBs || 0) + itemAddOnsPerUnit) * (it.cantidad || 1)),
          personalizarCostos: it.personalizarCostos,
          costos: it.costos,
        };
      }),
      globalConfig,
      catalogMap,
      catalog
    );

    const formatItemWithAddOns = (it: SaleItemDetail) => {
      const base = it.cantidad > 1 ? `${it.cantidad}x ${it.nombre}` : it.nombre;
      if (it.addOns && it.addOns.length > 0) {
        return `${base} (+ ${it.addOns.map((a) => a.nombre).join(' + ')})`;
      }
      return base;
    };

    let reconciledNombre = sale.nombreProducto;
    if (updatedItems.length === 1) {
      const onlyItem = updatedItems[0];
      const hasAddOns = Boolean(onlyItem.addOns && onlyItem.addOns.length > 0);
      const singleItemName = formatItemWithAddOns(onlyItem);
      // If previous nombreProducto has '+' (and no addOns) or mentions products not in this single item (e.g. was previously multi-item), update it
      const prevLower = (sale.nombreProducto || '').toLowerCase();
      const onlyLower = (onlyItem.nombre || '').toLowerCase();
      if (
        (!hasAddOns && sale.nombreProducto.includes('+')) ||
        (prevLower.includes('grande') && !onlyLower.includes('grande')) ||
        ((prevLower.includes('pequeñ') || prevLower.includes('mini')) && !onlyLower.includes('pequeñ') && !onlyLower.includes('mini'))
      ) {
        reconciledNombre = singleItemName;
      }
    } else if (updatedItems.length > 1) {
      // If previous name had '+' but parts count doesn't match current items count (and no addOns), regenerate composite name
      const anyAddOns = updatedItems.some((it) => it.addOns && it.addOns.length > 0);
      const parts = sale.nombreProducto.split('+');
      if (!anyAddOns && parts.length !== updatedItems.length) {
        reconciledNombre = updatedItems.map(formatItemWithAddOns).join(' + ');
      }
    }

    return {
      ...sale,
      nombreProducto: reconciledNombre,
      items: updatedItems,
      reabastecimientoPorcentaje: dist.reabastecimientoPorcentaje,
      reabastecimientoBs: dist.reabastecimientoBs,
      pagoMamaPorcentaje: dist.pagoMamaPorcentaje,
      pagoMamaBs: dist.pagoMamaBs,
      luzGasPorcentaje: dist.luzGasPorcentaje,
      luzGasBs: dist.luzGasBs,
      gananciaLimpiaPorcentaje: dist.gananciaLimpiaPorcentaje,
      gananciaLimpiaBs: dist.gananciaLimpiaBs,
    };
  }

  // If sale does not have line items (single product sale)
  const matched = matchProductInCatalog(sale.nombreProducto, catalog);
  if (matched?.personalizarCostos && matched?.costos) {
    const dist = computeSaleDistribution(sale.totalVenta, matched.costos);
    const createdItem: SaleItemDetail = {
      id: `item-${sale.id}-1`,
      catalogId: matched.id,
      nombre: sale.nombreProducto || matched.nombre,
      cantidad: sale.cantidad || 1,
      precioUnitarioUSD: Number(((sale.totalVentaUSD || 0) / (sale.cantidad || 1)).toFixed(2)),
      precioUnitarioBs: Number(((sale.totalVenta || 0) / (sale.cantidad || 1)).toFixed(2)),
      subtotalBs: sale.totalVenta,
      tipo: matched.tipo || 'otro',
      personalizarCostos: true,
      costos: matched.costos,
      reabastecimientoBs: dist.reabastecimientoBs,
      pagoMamaBs: dist.pagoMamaBs,
      luzGasBs: dist.luzGasBs,
      gananciaLimpiaBs: dist.gananciaLimpiaBs,
    };

    return {
      ...sale,
      items: [createdItem],
      reabastecimientoPorcentaje: dist.reabastecimientoPorcentaje,
      reabastecimientoBs: dist.reabastecimientoBs,
      pagoMamaPorcentaje: dist.pagoMamaPorcentaje,
      pagoMamaBs: dist.pagoMamaBs,
      luzGasPorcentaje: dist.luzGasPorcentaje,
      luzGasBs: dist.luzGasBs,
      gananciaLimpiaPorcentaje: dist.gananciaLimpiaPorcentaje,
      gananciaLimpiaBs: dist.gananciaLimpiaBs,
    };
  }

  // If no catalog product with custom costs matched, preserve existing sale percentages
  return sale;
}

export function calculateSummaries(sales: Sale[]): SummaryTotals {
  let totalVentasBs = 0;
  let totalVentasUSD = 0;
  let totalCantidad = 0;
  let totalReabastecimientoBs = 0;
  let totalReabastecimientoUSD = 0;
  let totalPagoMamaBs = 0;
  let totalPagoMamaUSD = 0;
  let totalLuzGasBs = 0;
  let totalLuzGasUSD = 0;
  let totalGananciaLimpiaBs = 0;
  let totalGananciaLimpiaUSD = 0;
  let totalDeliveryCount = 0;
  let totalEfectivoUSD = 0;
  let totalEfectivoBs = 0;
  let totalDigitalBs = 0;

  for (const sale of sales) {
    totalVentasBs += sale.totalVenta || 0;
    const saleUSD = sale.totalVentaUSD || 0;
    totalVentasUSD += saleUSD;
    totalCantidad += sale.cantidad || 0;
    totalReabastecimientoBs += sale.reabastecimientoBs || 0;
    totalReabastecimientoUSD += saleUSD * (sale.reabastecimientoPorcentaje !== undefined ? sale.reabastecimientoPorcentaje : 0.453);
    totalPagoMamaBs += sale.pagoMamaBs || 0;
    totalPagoMamaUSD += saleUSD * (sale.pagoMamaPorcentaje !== undefined ? sale.pagoMamaPorcentaje : 0.118);
    totalLuzGasBs += sale.luzGasBs || 0;
    totalLuzGasUSD += saleUSD * (sale.luzGasPorcentaje !== undefined ? sale.luzGasPorcentaje : 0.003);
    totalGananciaLimpiaBs += sale.gananciaLimpiaBs || 0;
    totalGananciaLimpiaUSD += saleUSD * (sale.gananciaLimpiaPorcentaje !== undefined ? sale.gananciaLimpiaPorcentaje : 0.426);
    if (sale.delivery) totalDeliveryCount++;

    // Calculate cash vs digital funds
    if (sale.montoEfectivoUSD !== undefined || sale.montoEfectivoBs !== undefined || sale.montoDigitalBs !== undefined) {
      totalEfectivoUSD += sale.montoEfectivoUSD || 0;
      totalEfectivoBs += sale.montoEfectivoBs || 0;
      totalDigitalBs += sale.montoDigitalBs || 0;
    } else if (sale.metodoPago === 'efectivo_usd') {
      const netUSD = (sale.pagoConUSD && sale.vueltoUSD !== undefined)
        ? Math.max(0, sale.pagoConUSD - sale.vueltoUSD)
        : (sale.totalVentaUSD || 0);
      totalEfectivoUSD += netUSD;
      if (sale.vueltoBs) {
        totalEfectivoBs -= sale.vueltoBs;
      }
    } else if (sale.metodoPago === 'efectivo_bs') {
      totalEfectivoBs += sale.totalVenta || 0;
    } else {
      totalDigitalBs += sale.totalVenta || 0;
    }
  }

  const totalPedidos = sales.length;
  const promedioTicketBs = totalPedidos > 0 ? totalVentasBs / totalPedidos : 0;
  const margenGananciaPorcentaje = totalVentasBs > 0 ? totalGananciaLimpiaBs / totalVentasBs : 0;

  return {
    totalVentasBs: Number(totalVentasBs.toFixed(2)),
    totalVentasUSD: Number(totalVentasUSD.toFixed(2)),
    totalCantidad,
    totalPedidos,
    totalReabastecimientoBs: Number(totalReabastecimientoBs.toFixed(2)),
    totalReabastecimientoUSD: Number(totalReabastecimientoUSD.toFixed(2)),
    totalPagoMamaBs: Number(totalPagoMamaBs.toFixed(2)),
    totalPagoMamaUSD: Number(totalPagoMamaUSD.toFixed(2)),
    totalLuzGasBs: Number(totalLuzGasBs.toFixed(2)),
    totalLuzGasUSD: Number(totalLuzGasUSD.toFixed(2)),
    totalGananciaLimpiaBs: Number(totalGananciaLimpiaBs.toFixed(2)),
    totalGananciaLimpiaUSD: Number(totalGananciaLimpiaUSD.toFixed(2)),
    totalDeliveryCount,
    promedioTicketBs: Number(promedioTicketBs.toFixed(2)),
    margenGananciaPorcentaje,
    totalEfectivoUSD: Number(totalEfectivoUSD.toFixed(2)),
    totalEfectivoBs: Number(totalEfectivoBs.toFixed(2)),
    totalDigitalBs: Number(totalDigitalBs.toFixed(2)),
  };
}

export const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function getMonthName(monthNumber: number): string {
  return MONTH_NAMES_ES[monthNumber - 1] || `Mes ${monthNumber}`;
}

export function parseYearMonth(dateStr?: string): { year: number; month: number; day: number } {
  const clean = (dateStr || '').trim();
  if (!clean) return { year: 0, month: 0, day: 0 };

  const isoMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    return {
      year: parseInt(isoMatch[1], 10),
      month: parseInt(isoMatch[2], 10),
      day: parseInt(isoMatch[3], 10),
    };
  }

  const latamMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (latamMatch) {
    return {
      year: parseInt(latamMatch[3], 10),
      month: parseInt(latamMatch[2], 10),
      day: parseInt(latamMatch[1], 10),
    };
  }

  return { year: 0, month: 0, day: 0 };
}

export function generateCSV(sales: Sale[], config: CostDistributionConfig, producerName?: string): string {
  const producerLabel = producerName && producerName.trim()
    ? `Mano de Obra (${producerName.trim()})`
    : 'Mano de Obra';

  const headers = [
    'Fecha',
    'Nombre del Producto',
    'Cantidad',
    'Cliente',
    'Descripción de la Venta',
    'Delivery',
    'Precio Unitario (Bs.)',
    'Total Venta (Bs.)',
    'Tasa Euro/Dólar del Día (Bs.)',
    'Total Venta ($)',
    'Reabastecimiento Ingredientes (Bs.)',
    `Pago ${producerLabel} (Bs.)`,
    'Fondo Luz y Gas (Bs.)',
    'Ganancia Limpia Negocio (Bs.)',
  ];

  const rows = sales.map((s) => [
    s.fecha,
    `"${(s.nombreProducto || '').replace(/"/g, '""')}"`,
    s.cantidad,
    `"${(s.cliente || '').replace(/"/g, '""')}"`,
    `"${(s.descripcion || '').replace(/"/g, '""')}"`,
    s.delivery ? 'Sí' : 'No',
    s.precioUnitario,
    s.totalVenta,
    s.tasaCambio,
    s.totalVentaUSD,
    s.reabastecimientoBs,
    s.pagoMamaBs,
    s.luzGasBs,
    s.gananciaLimpiaBs,
  ]);

  const summary = calculateSummaries(sales);

  const summaryRows = [
    [],
    ['MATRIZ DE CONFIGURACIÓN Y PORCENTAJES DE COSTOS'],
    ['Concepto', 'Porcentaje', 'Descripción / Destino'],
    ['Reabastecimiento de Ingredientes', config.reabastecimiento, `(${formatPercent(config.reabastecimiento)})`],
    [producerLabel, config.pagoMama, `(${formatPercent(config.pagoMama)})`],
    ['Fondo para Luz y Gas', config.luzGas, `(${formatPercent(config.luzGas)})`],
    ['Ganancia Limpia Negocio', config.gananciaLimpia, `(${formatPercent(config.gananciaLimpia)})`],
    [],
    ['RESUMEN Y TOTALES ACUMULADOS'],
    ['Total Ventas Registradas (Bs.)', summary.totalVentasBs],
    ['Total Ventas Registradas ($)', summary.totalVentasUSD],
    ['Total Reabastecimiento Ingredientes (Bs.)', summary.totalReabastecimientoBs],
    [`Total Pago ${producerLabel} (Bs.)`, summary.totalPagoMamaBs],
    ['Total Fondo Luz y Gas (Bs.)', summary.totalLuzGasBs],
    ['Total Ganancia Limpia Empresa (Bs.)', summary.totalGananciaLimpiaBs],
  ];

  const content = [
    headers.join(','),
    ...rows.map((r) => r.join(',')),
    ...summaryRows.map((r) => r.join(',')),
  ].join('\n');

  return content;
}

/**
 * Returns today's YYYY-MM-DD date in Venezuela (America/Caracas, UTC-4),
 * avoiding UTC day-rollover shifts after 8:00 PM local time.
 */
export function getCaracasTodayDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const vetNow = new Date(Date.now() - 4 * 60 * 60 * 1000);
    return vetNow.toISOString().slice(0, 10);
  }
}

