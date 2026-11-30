import { CostDistributionConfig, ExpenseItem, Sale } from '../types';
import { calculateSummaries, MONTH_NAMES_ES, parseYearMonth } from './calculations';

export interface MonthlyCashFlowRecord {
  year: number;
  month: number;
  monthName: string;
  salesCount: number;
  totalVentasBs: number;
  totalVentasUSD: number;
  gananciaTeoricaBs: number;
  gananciaTeoricaUSD: number;
  
  // Presupuesto y gasto de insumos (reabastecimiento)
  reabastecimientoPresupuestoBs: number;
  reabastecimientoPresupuestoUSD: number;
  reabastecimientoGastadoBs: number;
  reabastecimientoGastadoUSD: number;
  reabastecimientoExcesoBs: number; // Sobrecosto de insumos en stock
  reabastecimientoExcesoUSD: number;

  // Inversión en activos (moldes, equipos, utensilios)
  inversionGastadaBs: number;
  inversionGastadaUSD: number;
  inversionCount: number;
  inversionItems: ExpenseItem[];

  // Operativo (luz, gas, servicios)
  operativoGastadoBs: number;
  operativoGastadoUSD: number;

  // Fondo y arrastre del mes anterior (Cross-month Carryover)
  fondoTraidoMesAnteriorUSD: number;
  fondoTraidoMesAnteriorBs: number;
  inversionCubiertaPorMesAnteriorUSD: number;
  inversionCubiertaPorMesAnteriorBs: number;
  remanenteFondoMesAnteriorUSD: number;
  remanenteFondoMesAnteriorBs: number;

  // Saldo líquido real al final del mes
  saldoLiquidoMesBs: number;
  saldoLiquidoMesUSD: number;
}

export interface Rolling3MonthSummary {
  targetYear: number;
  targetMonth: number;
  windowLabel: string; // ej. "Septiembre — Noviembre 2026"
  months: {
    year: number;
    month: number;
    name: string;
    gananciaVentasUSD: number;
    gananciaVentasBs: number;
    inversionUSD: number;
    inversionBs: number;
    sobrecostoInsumosUSD: number;
    sobrecostoInsumosBs: number;
    saldoRealUSD: number;
    saldoRealBs: number;
  }[];

  // Totales de la ventana de 3 meses
  totalVentasUSD: number;
  totalVentasBs: number;
  totalGananciaGeneradaUSD: number;
  totalGananciaGeneradaBs: number;

  // Destino de la Ganancia: En qué se gastó
  totalInversionEquiposUSD: number;
  totalInversionEquiposBs: number;
  inversionItemsCount: number;
  inversionItems: ExpenseItem[];

  totalSobrecostoInsumosUSD: number;
  totalSobrecostoInsumosBs: number;

  totalOperativoUSD: number;
  totalOperativoBs: number;

  // Saldo Líquido Real en Mano (Caja Disponible en Cuenta/Efectivo)
  saldoLiquidoRealEnManoUSD: number;
  saldoLiquidoRealEnManoBs: number;

  // Distribución porcentual
  porcentajeReinvertidoEquipos: number;
  porcentajeStockInsumos: number;
  porcentajeSaldoLibre: number;

  // Trazabilidad Específica Mes Anterior -> Mes Actual (ej. Octubre -> Noviembre)
  carryoverDetail: {
    mesAnteriorNombre: string;
    mesAnteriorYear: number;
    gananciaMesAnteriorUSD: number;
    gananciaMesAnteriorBs: number;
    mesActualNombre: string;
    mesActualYear: number;
    inversionesMesActualCount: number;
    inversionesMesActualUSD: number;
    inversionesMesActualBs: number;
    inversionesItemsMesActual: ExpenseItem[];
    remanenteMesAnteriorUSD: number;
    remanenteMesAnteriorBs: number;
    gananciaMesActualUSD: number;
    gananciaMesActualBs: number;
    saldoTotalDisponibleUSD: number;
    saldoTotalDisponibleBs: number;
  };
}

/**
 * Obtiene el año y mes anterior calendario dado un año y mes
 */
export function getPreviousMonth(year: number, month: number): { year: number; month: number } {
  if (month === 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month - 1 };
}

/**
 * Filtra gastos por año y mes
 */
export function getExpensesForMonth(expenses: ExpenseItem[], year: number, month: number): ExpenseItem[] {
  return expenses.filter((e) => {
    const parts = e.fecha.split('-');
    const expYear = parseInt(parts[0], 10);
    const expMonth = parseInt(parts[1], 10);
    return expYear === year && expMonth === month;
  });
}

/**
 * Filtra ventas por año y mes
 */
export function getSalesForMonth(sales: Sale[], year: number, month: number): Sale[] {
  return sales.filter((s) => {
    const parsed = parseYearMonth(s.fecha);
    return parsed.year === year && parsed.month === month;
  });
}

/**
 * Calcula el flujo de caja y rentabilidad de un mes individual, calculando
 * el arrastre de ganancia líquida del mes anterior para financiar inversiones.
 */
export function calculateMonthCashFlow(
  sales: Sale[],
  expenses: ExpenseItem[],
  year: number,
  month: number,
  prevMonthAvailableFundUSD: number = 0,
  prevMonthAvailableFundBs: number = 0
): MonthlyCashFlowRecord {
  const monthSales = getSalesForMonth(sales, year, month);
  const monthExpenses = getExpensesForMonth(expenses, year, month);
  const summary = calculateSummaries(monthSales);

  const gananciaTeoricaBs = summary.totalGananciaLimpiaBs || 0;
  const gananciaTeoricaUSD = summary.totalGananciaLimpiaUSD || (summary.totalVentasUSD * 0.426);

  // Reabastecimiento / Insumos
  const reabExpenses = monthExpenses.filter((e) => e.tipo === 'reabastecimiento');
  const reabastecimientoGastadoBs = reabExpenses.reduce((sum, e) => sum + e.costoBs, 0);
  const reabastecimientoGastadoUSD = reabExpenses.reduce((sum, e) => sum + e.costoUSD, 0);

  const reabastecimientoPresupuestoBs = summary.totalReabastecimientoBs || 0;
  const reabastecimientoPresupuestoUSD = summary.totalReabastecimientoUSD || (summary.totalVentasUSD * 0.453);

  const reabastecimientoExcesoBs = Math.max(0, reabastecimientoGastadoBs - reabastecimientoPresupuestoBs);
  const reabastecimientoExcesoUSD = Math.max(0, reabastecimientoGastadoUSD - reabastecimientoPresupuestoUSD);

  // Inversión (moldes, equipos)
  const invExpenses = monthExpenses.filter((e) => e.tipo === 'inversion');
  const inversionGastadaBs = invExpenses.reduce((sum, e) => sum + e.costoBs, 0);
  const inversionGastadaUSD = invExpenses.reduce((sum, e) => sum + e.costoUSD, 0);

  // Operativo (servicios, gas)
  const opExpenses = monthExpenses.filter((e) => e.tipo === 'operativo');
  const operativoGastadoBs = opExpenses.reduce((sum, e) => sum + e.costoBs, 0);
  const operativoGastadoUSD = opExpenses.reduce((sum, e) => sum + e.costoUSD, 0);

  // Arrastre del mes anterior:
  // Si el mes anterior aportó un fondo líquido, cubre la inversión en moldes de este mes
  const inversionCubiertaPorMesAnteriorUSD = Math.min(inversionGastadaUSD, prevMonthAvailableFundUSD);
  const inversionCubiertaPorMesAnteriorBs = Math.min(inversionGastadaBs, prevMonthAvailableFundBs);

  const remanenteFondoMesAnteriorUSD = Math.max(0, prevMonthAvailableFundUSD - inversionGastadaUSD);
  const remanenteFondoMesAnteriorBs = Math.max(0, prevMonthAvailableFundBs - inversionGastadaBs);

  // La inversión no cubierta por el mes anterior (si la hubiese) se toma de la ganancia de este mes
  const inversionRestanteMesUSD = Math.max(0, inversionGastadaUSD - prevMonthAvailableFundUSD);
  const inversionRestanteMesBs = Math.max(0, inversionGastadaBs - prevMonthAvailableFundBs);

  // Saldo líquido final de este mes (propio)
  const saldoLiquidoMesUSD = Math.max(0, gananciaTeoricaUSD - reabastecimientoExcesoUSD - inversionRestanteMesUSD);
  const saldoLiquidoMesBs = Math.max(0, gananciaTeoricaBs - reabastecimientoExcesoBs - inversionRestanteMesBs);

  return {
    year,
    month,
    monthName: MONTH_NAMES_ES[month - 1] || `Mes ${month}`,
    salesCount: monthSales.length,
    totalVentasBs: summary.totalVentasBs,
    totalVentasUSD: summary.totalVentasUSD,
    gananciaTeoricaBs,
    gananciaTeoricaUSD,
    reabastecimientoPresupuestoBs,
    reabastecimientoPresupuestoUSD,
    reabastecimientoGastadoBs,
    reabastecimientoGastadoUSD,
    reabastecimientoExcesoBs,
    reabastecimientoExcesoUSD,
    inversionGastadaBs,
    inversionGastadaUSD,
    inversionCount: invExpenses.length,
    inversionItems: invExpenses,
    operativoGastadoBs,
    operativoGastadoUSD,
    fondoTraidoMesAnteriorUSD: prevMonthAvailableFundUSD,
    fondoTraidoMesAnteriorBs: prevMonthAvailableFundBs,
    inversionCubiertaPorMesAnteriorUSD,
    inversionCubiertaPorMesAnteriorBs,
    remanenteFondoMesAnteriorUSD,
    remanenteFondoMesAnteriorBs,
    saldoLiquidoMesBs,
    saldoLiquidoMesUSD,
  };
}

/**
 * Calcula la Ventana Móvil de los Últimos 3 Meses (Rolling 3 Months)
 * terminando en el mes objetivo (targetMonth, targetYear).
 * Por ejemplo: si targetMonth es 11 (Noviembre), los 3 meses son Septiembre (9), Octubre (10) y Noviembre (11).
 */
export function calculateRolling3MonthSummary(
  sales: Sale[],
  expenses: ExpenseItem[],
  targetYear: number,
  targetMonth: number
): Rolling3MonthSummary {
  // Construir la lista de los 3 meses en orden cronológico
  // m1 = t-2, m2 = t-1, m3 = t
  const m3 = { year: targetYear, month: targetMonth };
  const m2 = getPreviousMonth(m3.year, m3.month);
  const m1 = getPreviousMonth(m2.year, m2.month);

  const monthsToEvaluate = [m1, m2, m3];

  // Evaluar secuencialmente para arrastrar el fondo de un mes al siguiente
  let runningFundUSD = 0;
  let runningFundBs = 0;
  const monthlyFlows: MonthlyCashFlowRecord[] = [];

  for (const m of monthsToEvaluate) {
    const flow = calculateMonthCashFlow(sales, expenses, m.year, m.month, runningFundUSD, runningFundBs);
    monthlyFlows.push(flow);
    // El fondo disponible para el siguiente mes es el saldo líquido remanente
    runningFundUSD = flow.saldoLiquidoMesUSD + flow.remanenteFondoMesAnteriorUSD;
    runningFundBs = flow.saldoLiquidoMesBs + flow.remanenteFondoMesAnteriorBs;
  }

  // Desgloses acumulados de los 3 meses
  let totalVentasUSD = 0;
  let totalVentasBs = 0;
  let totalGananciaGeneradaUSD = 0;
  let totalGananciaGeneradaBs = 0;
  let totalInversionEquiposUSD = 0;
  let totalInversionEquiposBs = 0;
  let totalSobrecostoInsumosUSD = 0;
  let totalSobrecostoInsumosBs = 0;
  let totalOperativoUSD = 0;
  let totalOperativoBs = 0;
  const allInversionItems: ExpenseItem[] = [];

  const monthsBreakdown = monthlyFlows.map((flow) => {
    totalVentasUSD += flow.totalVentasUSD;
    totalVentasBs += flow.totalVentasBs;
    totalGananciaGeneradaUSD += flow.gananciaTeoricaUSD;
    totalGananciaGeneradaBs += flow.gananciaTeoricaBs;
    totalInversionEquiposUSD += flow.inversionGastadaUSD;
    totalInversionEquiposBs += flow.inversionGastadaBs;
    totalSobrecostoInsumosUSD += flow.reabastecimientoExcesoUSD;
    totalSobrecostoInsumosBs += flow.reabastecimientoExcesoBs;
    totalOperativoUSD += flow.operativoGastadoUSD;
    totalOperativoBs += flow.operativoGastadoBs;
    allInversionItems.push(...flow.inversionItems);

    return {
      year: flow.year,
      month: flow.month,
      name: flow.monthName,
      gananciaVentasUSD: flow.gananciaTeoricaUSD,
      gananciaVentasBs: flow.gananciaTeoricaBs,
      inversionUSD: flow.inversionGastadaUSD,
      inversionBs: flow.inversionGastadaBs,
      sobrecostoInsumosUSD: flow.reabastecimientoExcesoUSD,
      sobrecostoInsumosBs: flow.reabastecimientoExcesoBs,
      saldoRealUSD: flow.saldoLiquidoMesUSD,
      saldoRealBs: flow.saldoLiquidoMesBs,
    };
  });

  // Saldo Líquido Real en Mano al final de la ventana de 3 meses
  const saldoLiquidoRealEnManoUSD = Math.max(
    0,
    totalGananciaGeneradaUSD - totalInversionEquiposUSD - totalSobrecostoInsumosUSD
  );
  const saldoLiquidoRealEnManoBs = Math.max(
    0,
    totalGananciaGeneradaBs - totalInversionEquiposBs - totalSobrecostoInsumosBs
  );

  // Porcentajes de destino de ganancia
  const pctEquipos = totalGananciaGeneradaUSD > 0
    ? Math.min(100, (totalInversionEquiposUSD / totalGananciaGeneradaUSD) * 100)
    : 0;
  const pctInsumos = totalGananciaGeneradaUSD > 0
    ? Math.min(100 - pctEquipos, (totalSobrecostoInsumosUSD / totalGananciaGeneradaUSD) * 100)
    : 0;
  const pctLibre = Math.max(0, 100 - pctEquipos - pctInsumos);

  // Detalle específico del mes anterior (Octubre) y mes actual (Noviembre)
  const mesAnteriorFlow = monthlyFlows[1]; // m2
  const mesActualFlow = monthlyFlows[2];   // m3

  const windowLabel = `${monthlyFlows[0].monthName} — ${monthlyFlows[2].monthName} ${targetYear}`;

  return {
    targetYear,
    targetMonth,
    windowLabel,
    months: monthsBreakdown,
    totalVentasUSD: Number(totalVentasUSD.toFixed(2)),
    totalVentasBs: Number(totalVentasBs.toFixed(2)),
    totalGananciaGeneradaUSD: Number(totalGananciaGeneradaUSD.toFixed(2)),
    totalGananciaGeneradaBs: Number(totalGananciaGeneradaBs.toFixed(2)),
    totalInversionEquiposUSD: Number(totalInversionEquiposUSD.toFixed(2)),
    totalInversionEquiposBs: Number(totalInversionEquiposBs.toFixed(2)),
    inversionItemsCount: allInversionItems.length,
    inversionItems: allInversionItems.sort((a, b) => b.fecha.localeCompare(a.fecha)),
    totalSobrecostoInsumosUSD: Number(totalSobrecostoInsumosUSD.toFixed(2)),
    totalSobrecostoInsumosBs: Number(totalSobrecostoInsumosBs.toFixed(2)),
    totalOperativoUSD: Number(totalOperativoUSD.toFixed(2)),
    totalOperativoBs: Number(totalOperativoBs.toFixed(2)),
    saldoLiquidoRealEnManoUSD: Number(saldoLiquidoRealEnManoUSD.toFixed(2)),
    saldoLiquidoRealEnManoBs: Number(saldoLiquidoRealEnManoBs.toFixed(2)),
    porcentajeReinvertidoEquipos: Number(pctEquipos.toFixed(1)),
    porcentajeStockInsumos: Number(pctInsumos.toFixed(1)),
    porcentajeSaldoLibre: Number(pctLibre.toFixed(1)),
    carryoverDetail: {
      mesAnteriorNombre: mesAnteriorFlow.monthName,
      mesAnteriorYear: mesAnteriorFlow.year,
      gananciaMesAnteriorUSD: mesAnteriorFlow.gananciaTeoricaUSD,
      gananciaMesAnteriorBs: mesAnteriorFlow.gananciaTeoricaBs,
      mesActualNombre: mesActualFlow.monthName,
      mesActualYear: mesActualFlow.year,
      inversionesMesActualCount: mesActualFlow.inversionCount,
      inversionesMesActualUSD: mesActualFlow.inversionGastadaUSD,
      inversionesMesActualBs: mesActualFlow.inversionGastadaBs,
      inversionesItemsMesActual: mesActualFlow.inversionItems,
      remanenteMesAnteriorUSD: mesActualFlow.remanenteFondoMesAnteriorUSD,
      remanenteMesAnteriorBs: mesActualFlow.remanenteFondoMesAnteriorBs,
      gananciaMesActualUSD: mesActualFlow.gananciaTeoricaUSD,
      gananciaMesActualBs: mesActualFlow.gananciaTeoricaBs,
      saldoTotalDisponibleUSD: Number((mesActualFlow.saldoLiquidoMesUSD + mesActualFlow.remanenteFondoMesAnteriorUSD).toFixed(2)),
      saldoTotalDisponibleBs: Number((mesActualFlow.saldoLiquidoMesBs + mesActualFlow.remanenteFondoMesAnteriorBs).toFixed(2)),
    },
  };
}
