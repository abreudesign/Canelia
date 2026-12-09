import { CostDistributionConfig, ExpenseItem, Sale } from '../types.js';
import { calculateSummaries, MONTH_NAMES_ES, parseYearMonth } from './calculations.js';

export interface MonthlyCashFlowRecord {
  year: number;
  month: number;
  monthName: string;
  salesCount: number;
  totalCantidad: number;
  totalEfectivoUSD: number;
  totalEfectivoBs: number;
  totalDigitalBs: number;

  // Ingresos por ventas reales
  totalVentasBs: number;
  totalVentasUSD: number;

  // Distribución referencial de ventas
  pagoMamaBs: number;
  pagoMamaUSD: number;
  gananciaVentasBs: number;
  gananciaVentasUSD: number;

  // Salidas reales registradas en Gastos
  insumosGastadoBs: number;
  insumosGastadoUSD: number;
  insumosCount: number;

  operativoGastadoBs: number;
  operativoGastadoUSD: number;
  operativoCount: number;

  inversionGastadaBs: number;
  inversionGastadaUSD: number;
  inversionCount: number;
  inversionItems: ExpenseItem[];

  totalEgresosBs: number;
  totalEgresosUSD: number;

  // Flujo Operativo = Ventas - Insumos - Operativos (antes de compra de activos)
  flujoOperativoBs: number;
  flujoOperativoUSD: number;

  // Balance Neto Real = Ventas - Todos los Egresos (Insumos + Operativos + Inversión)
  balanceNetoBs: number;
  balanceNetoUSD: number;
}

export interface PeriodCashFlowSummary {
  label: string;
  monthsCount: number;
  months: MonthlyCashFlowRecord[];
  salesCount: number;
  totalCantidad: number;

  totalVentasUSD: number;
  totalVentasBs: number;

  totalPagoMamaUSD: number;
  totalPagoMamaBs: number;

  totalInsumosUSD: number;
  totalInsumosBs: number;
  insumosCount: number;

  totalOperativoUSD: number;
  totalOperativoBs: number;
  operativoCount: number;

  totalInversionUSD: number;
  totalInversionBs: number;
  inversionCount: number;
  inversionItems: ExpenseItem[];

  totalEgresosUSD: number;
  totalEgresosBs: number;

  flujoOperativoUSD: number;
  flujoOperativoBs: number;

  balanceNetoUSD: number;
  balanceNetoBs: number;

  // Distribución porcentual sobre Ventas Totales
  pctInsumosSobreVentas: number;
  pctOperativoSobreVentas: number;
  pctInversionSobreVentas: number;
  pctBalanceNetoSobreVentas: number;

  // Arqueo de entradas del período
  totalEfectivoUSD: number;
  totalEfectivoBs: number;
  totalDigitalBs: number;
}

export function getPreviousMonth(year: number, month: number): { year: number; month: number } {
  if (month === 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month - 1 };
}

export function getExpensesForMonth(expenses: ExpenseItem[], year: number, month: number): ExpenseItem[] {
  return expenses.filter((e) => {
    const parts = (e.fecha || '').split('-');
    const expYear = parseInt(parts[0], 10);
    const expMonth = parseInt(parts[1], 10);
    return expYear === year && expMonth === month;
  });
}

export function getSalesForMonth(sales: Sale[], year: number, month: number): Sale[] {
  return sales.filter((s) => {
    const parsed = parseYearMonth(s.fecha);
    return parsed.year === year && parsed.month === month;
  });
}

function getExpenseUSD(item: ExpenseItem): number {
  if (item.costoUSD && item.costoUSD > 0) return item.costoUSD;
  if (item.tasaDolar && item.tasaDolar > 0 && item.costoBs > 0) return item.costoBs / item.tasaDolar;
  return 0;
}

/**
 * Calcula el flujo de caja real de un mes individual cruzando ventas reales
 * contra los egresos reales registrados (insumos, operativos e inversión en moldes/equipos).
 */
export function calculateMonthCashFlow(
  sales: Sale[],
  expenses: ExpenseItem[],
  year: number,
  month: number,
  config?: CostDistributionConfig
): MonthlyCashFlowRecord {
  const monthSales = getSalesForMonth(sales, year, month);
  const monthExpenses = getExpensesForMonth(expenses, year, month);
  const summary = calculateSummaries(monthSales);

  const fallbackGanPct = config?.gananciaLimpia ?? 0.426;
  const fallbackMamaPct = config?.pagoMama ?? 0.118;

  const gananciaVentasBs = summary.totalGananciaLimpiaBs || 0;
  const gananciaVentasUSD = summary.totalGananciaLimpiaUSD ?? summary.totalVentasUSD * fallbackGanPct;
  const pagoMamaBs = summary.totalPagoMamaBs || 0;
  const pagoMamaUSD = summary.totalPagoMamaUSD ?? summary.totalVentasUSD * fallbackMamaPct;

  const insItems = monthExpenses.filter((e) => e.tipo === 'reabastecimiento');
  const insumosGastadoBs = insItems.reduce((sum, e) => sum + (e.costoBs || 0), 0);
  const insumosGastadoUSD = insItems.reduce((sum, e) => sum + getExpenseUSD(e), 0);

  const opItems = monthExpenses.filter((e) => e.tipo === 'operativo');
  const operativoGastadoBs = opItems.reduce((sum, e) => sum + (e.costoBs || 0), 0);
  const operativoGastadoUSD = opItems.reduce((sum, e) => sum + getExpenseUSD(e), 0);

  const invItems = monthExpenses.filter((e) => e.tipo === 'inversion');
  const inversionGastadaBs = invItems.reduce((sum, e) => sum + (e.costoBs || 0), 0);
  const inversionGastadaUSD = invItems.reduce((sum, e) => sum + getExpenseUSD(e), 0);

  const totalEgresosBs = insumosGastadoBs + operativoGastadoBs + inversionGastadaBs;
  const totalEgresosUSD = insumosGastadoUSD + operativoGastadoUSD + inversionGastadaUSD;

  const flujoOperativoBs = summary.totalVentasBs - insumosGastadoBs - operativoGastadoBs;
  const flujoOperativoUSD = summary.totalVentasUSD - insumosGastadoUSD - operativoGastadoUSD;

  const balanceNetoBs = summary.totalVentasBs - totalEgresosBs;
  const balanceNetoUSD = summary.totalVentasUSD - totalEgresosUSD;

  return {
    year,
    month,
    monthName: MONTH_NAMES_ES[month - 1] || `Mes ${month}`,
    salesCount: monthSales.length,
    totalCantidad: summary.totalCantidad,
    totalEfectivoUSD: summary.totalEfectivoUSD,
    totalEfectivoBs: summary.totalEfectivoBs,
    totalDigitalBs: summary.totalDigitalBs,
    totalVentasBs: Number(summary.totalVentasBs.toFixed(2)),
    totalVentasUSD: Number(summary.totalVentasUSD.toFixed(2)),
    pagoMamaBs: Number(pagoMamaBs.toFixed(2)),
    pagoMamaUSD: Number(pagoMamaUSD.toFixed(2)),
    gananciaVentasBs: Number(gananciaVentasBs.toFixed(2)),
    gananciaVentasUSD: Number(gananciaVentasUSD.toFixed(2)),
    insumosGastadoBs: Number(insumosGastadoBs.toFixed(2)),
    insumosGastadoUSD: Number(insumosGastadoUSD.toFixed(2)),
    insumosCount: insItems.length,
    operativoGastadoBs: Number(operativoGastadoBs.toFixed(2)),
    operativoGastadoUSD: Number(operativoGastadoUSD.toFixed(2)),
    operativoCount: opItems.length,
    inversionGastadaBs: Number(inversionGastadaBs.toFixed(2)),
    inversionGastadaUSD: Number(inversionGastadaUSD.toFixed(2)),
    inversionCount: invItems.length,
    inversionItems: invItems,
    totalEgresosBs: Number(totalEgresosBs.toFixed(2)),
    totalEgresosUSD: Number(totalEgresosUSD.toFixed(2)),
    flujoOperativoBs: Number(flujoOperativoBs.toFixed(2)),
    flujoOperativoUSD: Number(flujoOperativoUSD.toFixed(2)),
    balanceNetoBs: Number(balanceNetoBs.toFixed(2)),
    balanceNetoUSD: Number(balanceNetoUSD.toFixed(2)),
  };
}

/**
 * Consolida un conjunto de meses (por ejemplo: todo el año, un trimestre móvil, o un mes puntual)
 * en métricas claras y reales de flujo de caja e inversión.
 */
export function aggregateCashFlowMonths(
  records: MonthlyCashFlowRecord[],
  label: string
): PeriodCashFlowSummary {
  let salesCount = 0;
  let totalCantidad = 0;
  let totalVentasUSD = 0;
  let totalVentasBs = 0;
  let totalPagoMamaUSD = 0;
  let totalPagoMamaBs = 0;
  let totalInsumosUSD = 0;
  let totalInsumosBs = 0;
  let insumosCount = 0;
  let totalOperativoUSD = 0;
  let totalOperativoBs = 0;
  let operativoCount = 0;
  let totalInversionUSD = 0;
  let totalInversionBs = 0;
  let totalEfectivoUSD = 0;
  let totalEfectivoBs = 0;
  let totalDigitalBs = 0;
  const allInversionItems: ExpenseItem[] = [];

  for (const r of records) {
    salesCount += r.salesCount;
    totalCantidad += r.totalCantidad;
    totalVentasUSD += r.totalVentasUSD;
    totalVentasBs += r.totalVentasBs;
    totalPagoMamaUSD += r.pagoMamaUSD;
    totalPagoMamaBs += r.pagoMamaBs;
    totalInsumosUSD += r.insumosGastadoUSD;
    totalInsumosBs += r.insumosGastadoBs;
    insumosCount += r.insumosCount;
    totalOperativoUSD += r.operativoGastadoUSD;
    totalOperativoBs += r.operativoGastadoBs;
    operativoCount += r.operativoCount;
    totalInversionUSD += r.inversionGastadaUSD;
    totalInversionBs += r.inversionGastadaBs;
    totalEfectivoUSD += r.totalEfectivoUSD;
    totalEfectivoBs += r.totalEfectivoBs;
    totalDigitalBs += r.totalDigitalBs;
    allInversionItems.push(...r.inversionItems);
  }

  const totalEgresosUSD = totalInsumosUSD + totalOperativoUSD + totalInversionUSD;
  const totalEgresosBs = totalInsumosBs + totalOperativoBs + totalInversionBs;

  const flujoOperativoUSD = totalVentasUSD - totalInsumosUSD - totalOperativoUSD;
  const flujoOperativoBs = totalVentasBs - totalInsumosBs - totalOperativoBs;

  const balanceNetoUSD = totalVentasUSD - totalEgresosUSD;
  const balanceNetoBs = totalVentasBs - totalEgresosBs;

  const pct = (val: number) =>
    totalVentasUSD > 0 ? Number(((val / totalVentasUSD) * 100).toFixed(1)) : 0;

  return {
    label,
    monthsCount: records.length,
    months: records,
    salesCount,
    totalCantidad,
    totalVentasUSD: Number(totalVentasUSD.toFixed(2)),
    totalVentasBs: Number(totalVentasBs.toFixed(2)),
    totalPagoMamaUSD: Number(totalPagoMamaUSD.toFixed(2)),
    totalPagoMamaBs: Number(totalPagoMamaBs.toFixed(2)),
    totalInsumosUSD: Number(totalInsumosUSD.toFixed(2)),
    totalInsumosBs: Number(totalInsumosBs.toFixed(2)),
    insumosCount,
    totalOperativoUSD: Number(totalOperativoUSD.toFixed(2)),
    totalOperativoBs: Number(totalOperativoBs.toFixed(2)),
    operativoCount,
    totalInversionUSD: Number(totalInversionUSD.toFixed(2)),
    totalInversionBs: Number(totalInversionBs.toFixed(2)),
    inversionCount: allInversionItems.length,
    inversionItems: allInversionItems.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')),
    totalEgresosUSD: Number(totalEgresosUSD.toFixed(2)),
    totalEgresosBs: Number(totalEgresosBs.toFixed(2)),
    flujoOperativoUSD: Number(flujoOperativoUSD.toFixed(2)),
    flujoOperativoBs: Number(flujoOperativoBs.toFixed(2)),
    balanceNetoUSD: Number(balanceNetoUSD.toFixed(2)),
    balanceNetoBs: Number(balanceNetoBs.toFixed(2)),
    pctInsumosSobreVentas: pct(totalInsumosUSD),
    pctOperativoSobreVentas: pct(totalOperativoUSD),
    pctInversionSobreVentas: pct(totalInversionUSD),
    pctBalanceNetoSobreVentas: pct(balanceNetoUSD),
    totalEfectivoUSD: Number(totalEfectivoUSD.toFixed(2)),
    totalEfectivoBs: Number(totalEfectivoBs.toFixed(2)),
    totalDigitalBs: Number(totalDigitalBs.toFixed(2)),
  };
}
