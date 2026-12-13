import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { CustomerDebt, ExpenseItem, Recipe, Sale } from '../types.js';
import {
  normalizarProducto,
  precioUnitario,
  resumenPorProveedor,
  tendenciaPrecioDetalle,
} from './purchaseAnalytics.js';
import { normalizeText, recalculateAllRecipes } from './recipeCostEngine.js';
import { escapeTelegramHtml, getCaracasTodayDate } from './serverTelegramExpenses.js';

export interface SalesPeriodStats {
  desde: string;
  hasta: string;
  pedidos: number;
  unidades: number;
  totalUSD: number;
  totalBs: number;
  gananciaLimpiaUSD: number;
  gananciaLimpiaBs: number;
  margenPromedioPct: number;
  ticketPromedioUSD: number;
}

export interface TopProductStat {
  nombre: string;
  unidades: number;
  ingresosUSD: number;
  ingresosBs: number;
}

export interface ExpenseCategoryBreakdown {
  tipo: string;
  etiqueta: string;
  totalUSD: number;
  totalBs: number;
  compras: number;
  pct: number;
}

export interface BusinessDataQueryResult {
  fechaHoy: string;
  mesActual: string;
  tasaDolarBCV: number;
  tasaEuroBCV: number;
  ventasHoy: SalesPeriodStats;
  ventasAyer: SalesPeriodStats;
  ventasSemana: SalesPeriodStats;
  ventasMes: SalesPeriodStats;
  topProductosMes: TopProductStat[];
  gastosMes: {
    totalUSD: number;
    totalBs: number;
    cantidadCompras: number;
    porTipo: ExpenseCategoryBreakdown[];
    porCategoriaInsumo: Array<{
      categoria: string;
      totalUSD: number;
      totalBs: number;
      compras: number;
    }>;
  };
  deudores: {
    sincronizado: boolean;
    cantidadDeudores: number;
    totalPendienteUSD: number;
    totalPendienteBs: number;
    lista: Array<{
      cliente: string;
      saldoPendienteUSD: number;
      saldoPendienteBs: number;
      cantidadTortas: number;
      estado: 'pendiente' | 'parcial';
      fecha: string;
    }>;
  };
  focosSolicitados: {
    ventasHoy: boolean;
    ventasAyer: boolean;
    ventasSemana: boolean;
    ventasMes: boolean;
    deudores: boolean;
    gastosMes: boolean;
    topProductos: boolean;
    tasasBcv: boolean;
    margenes: boolean;
  };
}

export interface RecipeProfitabilityRow {
  id: string;
  nombre: string;
  tipo: string;
  esTorta: boolean;
  costoTotalUSD: number;
  precioVentaUSD: number;
  gananciaUSD: number;
  margenPct: number;
  ingredientePrincipal?: {
    nombre: string;
    costoUSD: number;
    pctDelCosto: number;
  };
}

export interface KeyIngredientTrendRow {
  producto: string;
  unidad: string;
  ultimoPrecioUSD: number;
  ultimoPrecioBs: number;
  cambio90DiasPct: number | null;
  primerPrecioBs?: number;
  primeraFecha?: string;
  ultimaFecha?: string;
  compras90Dias: number;
  usadoEnRecetas: number;
}

export interface BusinessAnalysisResult {
  fechaHoy: string;
  mesActual: string;
  mesAnterior: string;
  tasaDolarBCV: number;
  tasaEuroBCV: number;
  enfoqueTortas: boolean;
  rankingRentabilidad: RecipeProfitabilityRow[];
  masRentablePorMargen?: RecipeProfitabilityRow;
  masRentablePorGananciaUSD?: RecipeProfitabilityRow;
  menosRentable?: RecipeProfitabilityRow;
  promedioMargenRecetasPct: number;
  dondeSeFueElDinero: {
    periodoEtiqueta: string;
    totalGastoUSD: number;
    totalGastoBs: number;
    cantidadCompras: number;
    top3Gastos: Array<{
      nombre: string;
      totalUSD: number;
      totalBs: number;
      pctDelTotal: number;
      proveedorPrincipal: string;
      compras: number;
    }>;
    porTipo: ExpenseCategoryBreakdown[];
  };
  tendencias5InsumosClave: KeyIngredientTrendRow[];
  margenVentasMesActualPct: number | null;
  margenVentasMesAnteriorPct: number | null;
  margenTortasMesActualPct: number | null;
  margenTortasMesAnteriorPct: number | null;
  alertas: string[];
}

function getAI(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function formatVe(n: number, decimals: number = 2): string {
  return Number(n || 0).toLocaleString('es-VE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parts = (isoDate || '').split('-').map((p) => parseInt(p, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return isoDate;
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getPreviousMonthPrefix(monthPrefix: string): string {
  const parts = monthPrefix.split('-').map((p) => parseInt(p, 10));
  if (parts.length !== 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) {
    return monthPrefix;
  }
  let y = parts[0];
  let m = parts[1] - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function sanitizeTelegramOutput(raw: string): string {
  if (!raw) return '';
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,!?:;])/g, '$1<i>$2</i>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');

  const tokens: string[] = [];
  text = text.replace(/<\/?(?:b|strong|i|em|code|s|u)>/gi, (match) => {
    const normalized = match.replace(/strong>/gi, 'b>').replace(/em>/gi, 'i>');
    const placeholder = `__TG_TAG_${tokens.length}__`;
    tokens.push(normalized);
    return placeholder;
  });

  text = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  tokens.forEach((tag, idx) => {
    text = text.replace(`__TG_TAG_${idx}__`, tag);
  });

  if (text.length > 3950) {
    text = `${text.slice(0, 3900)}…`;
  }
  return text.trim();
}

function summarizeSalesList(
  list: Sale[],
  desde: string,
  hasta: string
): SalesPeriodStats {
  let unidades = 0;
  let totalUSD = 0;
  let totalBs = 0;
  let gananciaLimpiaUSD = 0;
  let gananciaLimpiaBs = 0;

  for (const s of list) {
    const qty = Number(s.cantidad) || 0;
    const usd = Number(s.totalVentaUSD) || 0;
    const bs = Number(s.totalVenta) || 0;
    const gBs = Number(s.gananciaLimpiaBs) || 0;
    const gPct =
      s.gananciaLimpiaPorcentaje !== undefined
        ? s.gananciaLimpiaPorcentaje
        : bs > 0
        ? gBs / bs
        : 0.426;

    unidades += qty;
    totalUSD += usd;
    totalBs += bs;
    gananciaLimpiaBs += gBs;
    gananciaLimpiaUSD += usd * gPct;
  }

  const pedidos = list.length;
  const margenPromedioPct = totalBs > 0 ? (gananciaLimpiaBs / totalBs) * 100 : 0;
  const ticketPromedioUSD = pedidos > 0 ? totalUSD / pedidos : 0;

  return {
    desde,
    hasta,
    pedidos,
    unidades,
    totalUSD: Number(totalUSD.toFixed(2)),
    totalBs: Math.round(totalBs),
    gananciaLimpiaUSD: Number(gananciaLimpiaUSD.toFixed(2)),
    gananciaLimpiaBs: Math.round(gananciaLimpiaBs),
    margenPromedioPct: Number(margenPromedioPct.toFixed(1)),
    ticketPromedioUSD: Number(ticketPromedioUSD.toFixed(2)),
  };
}

function aggregateTopProducts(list: Sale[]): TopProductStat[] {
  const byKey = new Map<
    string,
    { nombre: string; unidades: number; ingresosUSD: number; ingresosBs: number }
  >();

  for (const s of list) {
    if (Array.isArray(s.items) && s.items.length > 0) {
      for (const it of s.items) {
        const rawName = (it.nombre || s.nombreProducto || 'Producto').trim();
        const key = normalizeText(rawName) || 'producto';
        const qty = Number(it.cantidad) || 1;
        const bs = Number(it.subtotalBs) || Number(it.precioUnitarioBs || 0) * qty;
        const usd =
          s.tasaCambio > 0
            ? bs / s.tasaCambio
            : Number(it.precioUnitarioUSD || 0) * qty;

        const prev = byKey.get(key);
        if (prev) {
          prev.unidades += qty;
          prev.ingresosUSD += usd;
          prev.ingresosBs += bs;
        } else {
          byKey.set(key, {
            nombre: rawName,
            unidades: qty,
            ingresosUSD: usd,
            ingresosBs: bs,
          });
        }
      }
    } else {
      const rawName = (s.nombreProducto || 'Producto').trim();
      const key = normalizeText(rawName) || 'producto';
      const qty = Number(s.cantidad) || 1;
      const bs = Number(s.totalVenta) || 0;
      const usd = Number(s.totalVentaUSD) || 0;

      const prev = byKey.get(key);
      if (prev) {
        prev.unidades += qty;
        prev.ingresosUSD += usd;
        prev.ingresosBs += bs;
      } else {
        byKey.set(key, {
          nombre: rawName,
          unidades: qty,
          ingresosUSD: usd,
          ingresosBs: bs,
        });
      }
    }
  }

  return Array.from(byKey.values())
    .map((p) => ({
      nombre: p.nombre,
      unidades: p.unidades,
      ingresosUSD: Number(p.ingresosUSD.toFixed(2)),
      ingresosBs: Math.round(p.ingresosBs),
    }))
    .sort((a, b) => b.ingresosUSD - a.ingresosUSD || b.unidades - a.unidades);
}

function summarizeExpensesBreakdown(list: ExpenseItem[]): {
  totalUSD: number;
  totalBs: number;
  cantidadCompras: number;
  porTipo: ExpenseCategoryBreakdown[];
  porCategoriaInsumo: Array<{
    categoria: string;
    totalUSD: number;
    totalBs: number;
    compras: number;
  }>;
} {
  let totalUSD = 0;
  let totalBs = 0;
  const tipoLabels: Record<string, string> = {
    reabastecimiento: 'Insumos y empaques',
    operativo: 'Operativos y servicios',
    inversion: 'Inversión / equipamiento',
  };
  const byTipo = new Map<string, { usd: number; bs: number; count: number }>();
  const byCat = new Map<string, { usd: number; bs: number; count: number }>();

  for (const e of list) {
    const usd =
      e.costoUSD > 0
        ? e.costoUSD
        : e.tasaDolar > 0 && e.costoBs > 0
        ? e.costoBs / e.tasaDolar
        : 0;
    const bs = Number(e.costoBs) || 0;
    totalUSD += usd;
    totalBs += bs;

    const tKey = e.tipo || 'reabastecimiento';
    const prevT = byTipo.get(tKey) || { usd: 0, bs: 0, count: 0 };
    prevT.usd += usd;
    prevT.bs += bs;
    prevT.count += 1;
    byTipo.set(tKey, prevT);

    const cKey = e.categoriaInsumo || 'otros';
    const prevC = byCat.get(cKey) || { usd: 0, bs: 0, count: 0 };
    prevC.usd += usd;
    prevC.bs += bs;
    prevC.count += 1;
    byCat.set(cKey, prevC);
  }

  const porTipo: ExpenseCategoryBreakdown[] = Array.from(byTipo.entries())
    .map(([tipo, v]) => ({
      tipo,
      etiqueta: tipoLabels[tipo] || tipo,
      totalUSD: Number(v.usd.toFixed(2)),
      totalBs: Math.round(v.bs),
      compras: v.count,
      pct: totalUSD > 0 ? Number(((v.usd / totalUSD) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.totalUSD - a.totalUSD);

  const porCategoriaInsumo = Array.from(byCat.entries())
    .map(([categoria, v]) => ({
      categoria,
      totalUSD: Number(v.usd.toFixed(2)),
      totalBs: Math.round(v.bs),
      compras: v.count,
    }))
    .sort((a, b) => b.totalUSD - a.totalUSD);

  return {
    totalUSD: Number(totalUSD.toFixed(2)),
    totalBs: Math.round(totalBs),
    cantidadCompras: list.length,
    porTipo,
    porCategoriaInsumo,
  };
}

/**
 * Calcula en código todas las cifras cerradas de ventas, deudores, gastos y top productos
 * para el handler 'consultar_dato' (TAREA B5).
 */
export function computeBusinessDataQuery(params: {
  question: string;
  sales: Sale[];
  expenses: ExpenseItem[];
  debts: CustomerDebt[];
  debtsSynced: boolean;
  usdRate: number;
  eurRate: number;
  todayDate?: string;
}): BusinessDataQueryResult {
  const {
    question,
    sales,
    expenses,
    debts,
    debtsSynced,
    usdRate,
    eurRate,
    todayDate = getCaracasTodayDate(),
  } = params;

  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;
  const yesterdayDate = shiftIsoDate(todayDate, -1);
  const weekStartDate = shiftIsoDate(todayDate, -6);
  const currentMonth = todayDate.slice(0, 7);

  const todaySalesList = sales.filter((s) => String(s.fecha || '').slice(0, 10) === todayDate);
  const yesterdaySalesList = sales.filter(
    (s) => String(s.fecha || '').slice(0, 10) === yesterdayDate
  );
  const weekSalesList = sales.filter((s) => {
    const f = String(s.fecha || '').slice(0, 10);
    return f >= weekStartDate && f <= todayDate;
  });
  const monthSalesList = sales.filter((s) => String(s.fecha || '').startsWith(currentMonth));

  const topProductosMes = aggregateTopProducts(
    monthSalesList.length > 0 ? monthSalesList : sales
  );

  const monthExpensesList = expenses.filter((e) =>
    String(e.fecha || '').startsWith(currentMonth)
  );
  const gastosMes = summarizeExpensesBreakdown(monthExpensesList);

  const activeDebtors = (debts || [])
    .filter((d) => d && d.estado !== 'pagado' && Number(d.saldoPendienteUSD) > 0.01)
    .sort((a, b) => (b.saldoPendienteUSD || 0) - (a.saldoPendienteUSD || 0));

  const totalPendienteUSD = Number(
    activeDebtors.reduce((sum, d) => sum + (Number(d.saldoPendienteUSD) || 0), 0).toFixed(2)
  );
  const totalPendienteBs = Math.round(
    activeDebtors.reduce(
      (sum, d) =>
        sum +
        (Number(d.saldoPendienteBs) > 0
          ? Number(d.saldoPendienteBs)
          : (Number(d.saldoPendienteUSD) || 0) * safeEur),
      0
    )
  );

  const normQ = normalizeText(question);
  const asksToday = /\b(hoy|del dia|este dia)\b/.test(normQ);
  const asksYesterday = /\bayer\b/.test(normQ);
  const asksWeek = /\b(semana|semanal|7 dias|ultimos dias)\b/.test(normQ);
  const asksMonth = /\b(mes|mensual|resumen)\b/.test(normQ);
  const asksSalesVerb = /\b(vendi|vendido|ventas|facturado|ingresos|pedidos)\b/.test(normQ);
  const asksDebtors = /\b(deben|debe|deudor|deudores|fiado|fiados|cobrar|cxc)\b/.test(normQ);
  const asksExpenses = /\b(gaste|gasto|gastos|compre|compras)\b/.test(normQ);
  const asksTopProducts = /\b(top|mas vendido|mas vendidos|mas se vende|estrella|producto.*vende|que se vende mas)\b/.test(
    normQ
  );
  const asksRates = /\b(tasa|bcv|dolar|euro)\b/.test(normQ);
  const asksMargins = /\b(margen|margenes|ganancia neta|ganancia limpia)\b/.test(normQ);

  const ventasHoy = asksToday || (asksSalesVerb && !asksYesterday && !asksWeek && !asksMonth);
  const ventasAyer = asksYesterday;
  const ventasSemana = asksWeek;
  const ventasMes =
    asksMonth ||
    (asksMargins && !asksToday && !asksWeek) ||
    (!asksToday &&
      !asksYesterday &&
      !asksWeek &&
      !asksDebtors &&
      !asksExpenses &&
      !asksTopProducts &&
      !asksRates);

  return {
    fechaHoy: todayDate,
    mesActual: currentMonth,
    tasaDolarBCV: safeUsd,
    tasaEuroBCV: safeEur,
    ventasHoy: summarizeSalesList(todaySalesList, todayDate, todayDate),
    ventasAyer: summarizeSalesList(yesterdaySalesList, yesterdayDate, yesterdayDate),
    ventasSemana: summarizeSalesList(weekSalesList, weekStartDate, todayDate),
    ventasMes: summarizeSalesList(monthSalesList, `${currentMonth}-01`, todayDate),
    topProductosMes,
    gastosMes,
    deudores: {
      sincronizado: debtsSynced,
      cantidadDeudores: activeDebtors.length,
      totalPendienteUSD,
      totalPendienteBs,
      lista: activeDebtors.map((d) => ({
        cliente: d.cliente,
        saldoPendienteUSD: Number((d.saldoPendienteUSD || 0).toFixed(2)),
        saldoPendienteBs:
          Number(d.saldoPendienteBs) > 0
            ? Math.round(d.saldoPendienteBs)
            : Math.round((d.saldoPendienteUSD || 0) * safeEur),
        cantidadTortas: Number(d.totalCantidadTortas) || 0,
        estado: d.estado === 'parcial' ? 'parcial' : 'pendiente',
        fecha: d.fecha,
      })),
    },
    focosSolicitados: {
      ventasHoy,
      ventasAyer,
      ventasSemana,
      ventasMes,
      deudores: asksDebtors,
      gastosMes: asksExpenses,
      topProductos: asksTopProducts,
      tasasBcv: asksRates,
      margenes: asksMargins,
    },
  };
}

/**
 * Formatea la respuesta cerrada de 'consultar_dato' en máx 6 líneas claras (tono directo criollo).
 */
export function formatBusinessDataQueryHtml(data: BusinessDataQueryResult): string {
  const lines: string[] = [];
  const f = data.focosSolicitados;

  if (f.tasasBcv) {
    lines.push(
      `💱 <b>BCV (${escapeTelegramHtml(data.fechaHoy)}):</b> Dólar <code>${formatVe(data.tasaDolarBCV)} Bs</code> · Euro <code>${formatVe(data.tasaEuroBCV)} Bs</code>`
    );
  }

  if (f.ventasHoy) {
    const v = data.ventasHoy;
    lines.push(
      v.pedidos > 0
        ? `💵 <b>Hoy (${escapeTelegramHtml(data.fechaHoy)}):</b> <b>$${formatVe(v.totalUSD)}</b> (<code>${formatVe(v.totalBs, 0)} Bs</code>) en ${v.pedidos} pedido${v.pedidos === 1 ? '' : 's'} · ganancia neta ~$${formatVe(v.gananciaLimpiaUSD)} (${v.margenPromedioPct.toFixed(1)}%)`
        : `💵 <b>Hoy (${escapeTelegramHtml(data.fechaHoy)}):</b> $0,00 (sin pedidos cargados hoy aún).`
    );
  }

  if (f.ventasAyer) {
    const v = data.ventasAyer;
    lines.push(
      v.pedidos > 0
        ? `📅 <b>Ayer (${escapeTelegramHtml(v.desde)}):</b> <b>$${formatVe(v.totalUSD)}</b> (<code>${formatVe(v.totalBs, 0)} Bs</code>) en ${v.pedidos} pedido${v.pedidos === 1 ? '' : 's'}.`
        : `📅 <b>Ayer (${escapeTelegramHtml(v.desde)}):</b> $0,00 (0 pedidos).`
    );
  }

  if (f.ventasSemana) {
    const v = data.ventasSemana;
    lines.push(
      `📆 <b>Últimos 7 días:</b> <b>$${formatVe(v.totalUSD)}</b> (<code>${formatVe(v.totalBs, 0)} Bs</code>) en ${v.pedidos} pedido${v.pedidos === 1 ? '' : 's'} · margen ${v.margenPromedioPct.toFixed(1)}%`
    );
  }

  if (f.ventasMes) {
    const v = data.ventasMes;
    lines.push(
      `📊 <b>Ventas ${escapeTelegramHtml(data.mesActual)}:</b> <b>$${formatVe(v.totalUSD)}</b> (<code>${formatVe(v.totalBs, 0)} Bs</code>) · ${v.pedidos} pedidos · neta ~$${formatVe(v.gananciaLimpiaUSD)} (${v.margenPromedioPct.toFixed(1)}%)`
    );
  }

  if (f.gastosMes) {
    const g = data.gastosMes;
    const catResume = g.porTipo
      .slice(0, 3)
      .map((c) => `${c.etiqueta}: $${formatVe(c.totalUSD)} (${c.pct.toFixed(0)}%)`)
      .join(' · ');
    lines.push(
      g.cantidadCompras > 0
        ? `🧾 <b>Gastos ${escapeTelegramHtml(data.mesActual)}:</b> <b>$${formatVe(g.totalUSD)}</b> (<code>${formatVe(g.totalBs, 0)} Bs</code>, ${g.cantidadCompras} compras)${catResume ? `\n   ${escapeTelegramHtml(catResume)}` : ''}`
        : `🧾 <b>Gastos ${escapeTelegramHtml(data.mesActual)}:</b> $0,00 registrados este mes.`
    );
  }

  if (f.topProductos) {
    if (data.topProductosMes.length > 0) {
      const topList = data.topProductosMes
        .slice(0, 3)
        .map((p, i) => `${i + 1}. ${escapeTelegramHtml(p.nombre)} (${p.unidades}u · $${formatVe(p.ingresosUSD)})`)
        .join(' · ');
      lines.push(`🏆 <b>Top vendidos:</b> ${topList}`);
    } else {
      lines.push(`🏆 <b>Top vendidos:</b> Sin ventas registradas todavía para armar el top.`);
    }
  }

  if (f.deudores) {
    const d = data.deudores;
    if (!d.sincronizado) {
      lines.push(
        `📒 <b>Deudores:</b> Todavía no tengo la lista sincronizada desde la web. Abre la pestaña Ventas → Cuentas por Cobrar una vez para subir tus fiados y verlos aquí idénticos.`
      );
    } else if (d.cantidadDeudores === 0) {
      lines.push(`✅ <b>Deudores:</b> Estás al día, nadie te debe en Cuentas por Cobrar ($0,00 pendiente).`);
    } else {
      lines.push(
        `📒 <b>Por cobrar (${d.cantidadDeudores}):</b> <b>$${formatVe(d.totalPendienteUSD)}</b> (<code>${formatVe(d.totalPendienteBs, 0)} Bs</code>)`
      );
      const maxClientLines = Math.max(1, 6 - lines.length);
      const shown = d.lista.slice(0, maxClientLines);
      for (const item of shown) {
        const tag = item.estado === 'parcial' ? 'abono parcial' : 'pendiente';
        const cakeTag = item.cantidadTortas > 0 ? ` · ${item.cantidadTortas}t` : '';
        lines.push(
          `• <b>${escapeTelegramHtml(item.cliente)}</b>: $${formatVe(item.saldoPendienteUSD)} (<code>${formatVe(item.saldoPendienteBs, 0)} Bs</code>${cakeTag}, ${tag})`
        );
      }
      if (d.lista.length > shown.length) {
        const extraCount = d.lista.length - shown.length;
        lines[lines.length - 1] += ` <i>(+${extraCount} más en la web)</i>`;
      }
    }
  }

  if (lines.length === 0) {
    const v = data.ventasMes;
    const g = data.gastosMes;
    lines.push(
      `📊 <b>Pulso ${escapeTelegramHtml(data.mesActual)}:</b> Ventas <b>$${formatVe(v.totalUSD)}</b> (${v.pedidos} pedidos) · Gastos <b>$${formatVe(g.totalUSD)}</b> (${g.cantidadCompras} compras)`
    );
  }

  return lines.slice(0, 6).join('\n');
}

function computeWeightedSalesMargin(list: Sale[]): number | null {
  if (!list || list.length === 0) return null;
  let totalBs = 0;
  let gainBs = 0;
  for (const s of list) {
    totalBs += Number(s.totalVenta) || 0;
    gainBs += Number(s.gananciaLimpiaBs) || 0;
  }
  if (totalBs <= 0) return null;
  return Number(((gainBs / totalBs) * 100).toFixed(1));
}

function isCakeRecipe(rec: Recipe): boolean {
  const name = (rec.nombre || '').trim();
  if (/^preparaci[oó]n\s*:/i.test(name) || rec.tipo === 'otro') {
    return false;
  }
  return (
    rec.tipo === 'grande' ||
    rec.tipo === 'pequena' ||
    /\b(torta|tarta|ponque|quesillo|tres leches)\b/i.test(name)
  );
}

/**
 * Calcula en código el análisis profundo del negocio para 'analisis_negocio' (TAREA B5).
 * Ninguna cifra queda a cargo del modelo: el LLM solo redacta con estilo criollo directo.
 */
export function computeBusinessAnalysis(params: {
  question: string;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  sales: Sale[];
  usdRate: number;
  eurRate: number;
  todayDate?: string;
}): BusinessAnalysisResult {
  const {
    question,
    recipes,
    expenses,
    sales,
    usdRate,
    eurRate,
    todayDate = getCaracasTodayDate(),
  } = params;

  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;
  const mesActual = todayDate.slice(0, 7);
  const mesAnterior = getPreviousMonthPrefix(mesActual);
  const normQ = normalizeText(question);
  const enfoqueTortas = /\b(torta|tortas|ponque|quesillo)\b/.test(normQ);

  // 1. Ranking real de rentabilidad usando recipeCostEngine
  const recalculated = recalculateAllRecipes(recipes, expenses, safeEur);
  const allRows: RecipeProfitabilityRow[] = recalculated
    .filter((r) => (r.precioVentaUSD || 0) > 0 && (r.costoTotalProduccionUSD || 0) > 0)
    .map((r) => {
      const ings = [...(r.ingredientes || [])]
        .filter((i) => (i.costoTotalUSD || 0) > 0)
        .sort((a, b) => (b.costoTotalUSD || 0) - (a.costoTotalUSD || 0));
      const topIng = ings[0];
      const costoTotalUSD = Number((r.costoTotalProduccionUSD || 0).toFixed(2));
      const precioVentaUSD = Number((r.precioVentaUSD || 0).toFixed(2));
      const gananciaUSD = Number(
        (r.gananciaEstimadaUSD ?? precioVentaUSD - costoTotalUSD).toFixed(2)
      );
      const margenPct = Number(
        (
          r.margenGananciaPorcentaje ??
          (precioVentaUSD > 0 ? (gananciaUSD / precioVentaUSD) * 100 : 0)
        ).toFixed(1)
      );

      return {
        id: r.id,
        nombre: r.nombre,
        tipo: r.tipo || 'general',
        esTorta: isCakeRecipe(r),
        costoTotalUSD,
        precioVentaUSD,
        gananciaUSD,
        margenPct,
        ingredientePrincipal: topIng
          ? {
              nombre: topIng.nombreInsumo,
              costoUSD: Number((topIng.costoTotalUSD || 0).toFixed(2)),
              pctDelCosto:
                costoTotalUSD > 0
                  ? Number((((topIng.costoTotalUSD || 0) / costoTotalUSD) * 100).toFixed(0))
                  : 0,
            }
          : undefined,
      };
    });

  const cakeRows = allRows.filter((r) => r.esTorta);
  const targetPool = enfoqueTortas && cakeRows.length >= 2 ? cakeRows : allRows;

  const rankingRentabilidad = [...targetPool].sort(
    (a, b) => b.margenPct - a.margenPct || b.gananciaUSD - a.gananciaUSD
  );
  const sortedByGain = [...targetPool].sort(
    (a, b) => b.gananciaUSD - a.gananciaUSD || b.margenPct - a.margenPct
  );

  const masRentablePorMargen = rankingRentabilidad[0];
  const masRentablePorGananciaUSD = sortedByGain[0];
  const menosRentable =
    rankingRentabilidad.length > 1
      ? rankingRentabilidad[rankingRentabilidad.length - 1]
      : undefined;

  const promedioMargenRecetasPct =
    rankingRentabilidad.length > 0
      ? Number(
          (
            rankingRentabilidad.reduce((s, r) => s + r.margenPct, 0) /
            rankingRentabilidad.length
          ).toFixed(1)
        )
      : 0;

  // 2. Adónde se fue el dinero este mes (top 3 gastos)
  const monthExpenses = expenses.filter((e) => String(e.fecha || '').startsWith(mesActual));
  const last30Start = shiftIsoDate(todayDate, -30);
  const recent30Expenses = expenses.filter((e) => {
    const f = String(e.fecha || '').slice(0, 10);
    return f >= last30Start && f <= todayDate;
  });

  const spendScope = monthExpenses.length > 0 ? monthExpenses : recent30Expenses;
  const periodoEtiqueta =
    monthExpenses.length > 0 ? `mes ${mesActual}` : 'últimos 30 días';

  const breakdown = summarizeExpensesBreakdown(spendScope);
  const spendByProduct = new Map<
    string,
    {
      nombre: string;
      totalUSD: number;
      totalBs: number;
      compras: number;
      bySupplier: Map<string, number>;
    }
  >();

  for (const e of spendScope) {
    const key = normalizarProducto(e.nombre || '') || normalizeText(e.nombre || '') || 'otros';
    const usd =
      e.costoUSD > 0
        ? e.costoUSD
        : e.tasaDolar > 0 && e.costoBs > 0
        ? e.costoBs / e.tasaDolar
        : 0;
    const bs = Number(e.costoBs) || 0;
    const sup = (e.proveedor || 'Sin proveedor').trim();

    let bucket = spendByProduct.get(key);
    if (!bucket) {
      bucket = {
        nombre: (e.nombre || key).trim(),
        totalUSD: 0,
        totalBs: 0,
        compras: 0,
        bySupplier: new Map<string, number>(),
      };
      spendByProduct.set(key, bucket);
    }
    bucket.totalUSD += usd;
    bucket.totalBs += bs;
    bucket.compras += 1;
    bucket.bySupplier.set(sup, (bucket.bySupplier.get(sup) || 0) + usd);
  }

  const top3Gastos = Array.from(spendByProduct.values())
    .sort((a, b) => b.totalUSD - a.totalUSD)
    .slice(0, 3)
    .map((item) => {
      const topSup = Array.from(item.bySupplier.entries()).sort((a, b) => b[1] - a[1])[0];
      return {
        nombre: item.nombre,
        totalUSD: Number(item.totalUSD.toFixed(2)),
        totalBs: Math.round(item.totalBs),
        pctDelTotal:
          breakdown.totalUSD > 0
            ? Number(((item.totalUSD / breakdown.totalUSD) * 100).toFixed(1))
            : 0,
        proveedorPrincipal: topSup?.[0] || 'Sin proveedor',
        compras: item.compras,
      };
    });

  // 3. Tendencia de los 5 insumos clave (combinando frecuencia en recetas + frecuencia/gasto en compras)
  const ingredientScoreMap = new Map<
    string,
    {
      displayName: string;
      recipeCount: number;
      expenseCount: number;
      totalSpendUSD: number;
      latestTs: number;
      latestUnitPriceUSD: number;
      latestUnitPriceBs: number;
      latestUnitLabel: string;
    }
  >();

  for (const r of recalculated) {
    for (const ing of r.ingredientes || []) {
      const pKey = normalizarProducto(ing.nombreInsumo || '');
      if (!pKey) continue;
      const cur = ingredientScoreMap.get(pKey) || {
        displayName: ing.nombreInsumo.trim(),
        recipeCount: 0,
        expenseCount: 0,
        totalSpendUSD: 0,
        latestTs: 0,
        latestUnitPriceUSD: 0,
        latestUnitPriceBs: 0,
        latestUnitLabel: 'kg',
      };
      cur.recipeCount += 1;
      ingredientScoreMap.set(pKey, cur);
    }
  }

  for (const e of expenses) {
    if (e.tipo !== 'reabastecimiento') continue;
    if (/\banime\b/.test(normalizeText(e.nombre || ''))) continue;
    const pKey = normalizarProducto(e.nombre || '');
    if (!pKey) continue;
    const up = precioUnitario(e);
    const ts = Date.parse(`${(e.fecha || '').slice(0, 10)}T12:00:00Z`) || e.createdAt || 0;
    const cur = ingredientScoreMap.get(pKey) || {
      displayName: (e.nombre || pKey).trim(),
      recipeCount: 0,
      expenseCount: 0,
      totalSpendUSD: 0,
      latestTs: 0,
      latestUnitPriceUSD: 0,
      latestUnitPriceBs: 0,
      latestUnitLabel: 'kg',
    };
    cur.expenseCount += 1;
    cur.totalSpendUSD += e.costoUSD || 0;
    if (up && ts >= cur.latestTs) {
      cur.latestTs = ts;
      cur.latestUnitPriceUSD = up.precioUSD > 0 ? up.precioUSD : up.precioBs / safeUsd;
      cur.latestUnitPriceBs = up.precioBs;
      cur.latestUnitLabel = up.unidad === 'litro' ? 'L' : up.unidad;
      cur.displayName = (e.nombre || cur.displayName).trim();
    }
    ingredientScoreMap.set(pKey, cur);
  }

  const candidateIngredients = Array.from(ingredientScoreMap.entries())
    .filter(([, v]) => v.expenseCount > 0 && v.latestUnitPriceBs > 0)
    .map(([pKey, v]) => {
      const trend = tendenciaPrecioDetalle(expenses, v.displayName, undefined, todayDate);
      const priorityScore =
        (trend ? 25 : 0) + v.recipeCount * 4 + v.expenseCount * 3 + Math.min(20, v.totalSpendUSD / 5);
      return {
        pKey,
        v,
        trend,
        priorityScore,
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 5);

  const tendencias5InsumosClave: KeyIngredientTrendRow[] = candidateIngredients.map(
    ({ v, trend }) => ({
      producto: v.displayName,
      unidad: trend ? (trend.unidad === 'litro' ? 'L' : trend.unidad) : v.latestUnitLabel,
      ultimoPrecioUSD: Number(v.latestUnitPriceUSD.toFixed(2)),
      ultimoPrecioBs: Math.round(v.latestUnitPriceBs),
      cambio90DiasPct: trend ? trend.cambioPorcentaje : null,
      primerPrecioBs: trend ? Math.round(trend.primerPrecioBs) : undefined,
      primeraFecha: trend?.primeraFecha,
      ultimaFecha: trend?.ultimaFecha,
      compras90Dias: trend ? trend.nCompras : v.expenseCount,
      usadoEnRecetas: v.recipeCount,
    })
  );

  // 4. Márgenes de ventas mes actual vs mes anterior y alertas reales
  const curMonthSales = sales.filter((s) => String(s.fecha || '').startsWith(mesActual));
  const prevMonthSales = sales.filter((s) => String(s.fecha || '').startsWith(mesAnterior));
  const curMonthCakes = curMonthSales.filter((s) =>
    /\b(torta|tarta|ponque|quesillo|tres leches)\b/i.test(s.nombreProducto || '')
  );
  const prevMonthCakes = prevMonthSales.filter((s) =>
    /\b(torta|tarta|ponque|quesillo|tres leches)\b/i.test(s.nombreProducto || '')
  );

  const margenVentasMesActualPct = computeWeightedSalesMargin(curMonthSales);
  const margenVentasMesAnteriorPct = computeWeightedSalesMargin(prevMonthSales);
  const margenTortasMesActualPct = computeWeightedSalesMargin(curMonthCakes);
  const margenTortasMesAnteriorPct = computeWeightedSalesMargin(prevMonthCakes);

  const alertas: string[] = [];

  if (
    margenTortasMesActualPct !== null &&
    margenTortasMesAnteriorPct !== null &&
    margenTortasMesAnteriorPct - margenTortasMesActualPct >= 1.5
  ) {
    alertas.push(
      `El margen real de tus tortas bajó de ${margenTortasMesAnteriorPct.toFixed(1)}% (${mesAnterior}) a ${margenTortasMesActualPct.toFixed(1)}% (${mesActual}).`
    );
  } else if (
    margenVentasMesActualPct !== null &&
    margenVentasMesAnteriorPct !== null &&
    margenVentasMesAnteriorPct - margenVentasMesActualPct >= 1.5
  ) {
    alertas.push(
      `El margen promedio de tus ventas bajó de ${margenVentasMesAnteriorPct.toFixed(1)}% (${mesAnterior}) a ${margenVentasMesActualPct.toFixed(1)}% (${mesActual}).`
    );
  }

  for (const r of rankingRentabilidad) {
    if (r.margenPct < 40) {
      const driver = r.ingredientePrincipal
        ? ` (peso fuerte: ${r.ingredientePrincipal.nombre}, ${r.ingredientePrincipal.pctDelCosto}% del costo)`
        : '';
      alertas.push(
        `${r.nombre} está con margen apretado (${r.margenPct.toFixed(1)}%, gana $${formatVe(r.gananciaUSD)})${driver}.`
      );
      if (alertas.length >= 4) break;
    }
  }

  const bigRise = tendencias5InsumosClave.find(
    (t) => t.cambio90DiasPct !== null && t.cambio90DiasPct >= 8
  );
  if (bigRise && bigRise.cambio90DiasPct !== null) {
    alertas.push(
      `${bigRise.producto} subió ${bigRise.cambio90DiasPct.toFixed(1)}% en Bs en los últimos 90 días (hoy $${formatVe(bigRise.ultimoPrecioUSD)}/${bigRise.unidad}).`
    );
  }

  const supplierSummaries = resumenPorProveedor(expenses);
  const bestSavingOpp = supplierSummaries
    .flatMap((s) =>
      s.alternativasMasBaratas.map((alt) => ({
        caroProveedor: s.proveedor,
        ...alt,
      }))
    )
    .sort((a, b) => b.porcentajeMasBarato - a.porcentajeMasBarato)[0];

  if (bestSavingOpp && bestSavingOpp.porcentajeMasBarato >= 10) {
    alertas.push(
      `${bestSavingOpp.productoDisplay} te salió ${bestSavingOpp.porcentajeMasBarato.toFixed(0)}% más barato en ${bestSavingOpp.mejorProveedor} que en ${bestSavingOpp.caroProveedor}.`
    );
  }

  return {
    fechaHoy: todayDate,
    mesActual,
    mesAnterior,
    tasaDolarBCV: safeUsd,
    tasaEuroBCV: safeEur,
    enfoqueTortas,
    rankingRentabilidad,
    masRentablePorMargen,
    masRentablePorGananciaUSD,
    menosRentable,
    promedioMargenRecetasPct,
    dondeSeFueElDinero: {
      periodoEtiqueta,
      totalGastoUSD: breakdown.totalUSD,
      totalGastoBs: breakdown.totalBs,
      cantidadCompras: breakdown.cantidadCompras,
      top3Gastos,
      porTipo: breakdown.porTipo,
    },
    tendencias5InsumosClave,
    margenVentasMesActualPct,
    margenVentasMesAnteriorPct,
    margenTortasMesActualPct,
    margenTortasMesAnteriorPct,
    alertas,
  };
}

export function formatBusinessAnalysisDeterministicHtml(a: BusinessAnalysisResult): string {
  const lines: string[] = [];

  lines.push(
    `📈 <b>Radiografía de Canelia (${escapeTelegramHtml(a.mesActual)} · BCV ${formatVe(a.tasaDolarBCV)} Bs/$):</b>`
  );

  if (a.rankingRentabilidad.length > 0) {
    lines.push(`\n🏆 <b>Rentabilidad real del recetario${a.enfoqueTortas ? ' (tortas)' : ''}:</b>`);
    a.rankingRentabilidad.slice(0, 4).forEach((r, idx) => {
      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : '•';
      lines.push(
        `${medal} <b>${escapeTelegramHtml(r.nombre)}</b>: margen <b>${r.margenPct.toFixed(1)}%</b> · ganas <b>$${formatVe(r.gananciaUSD)}</b> (venta $${formatVe(r.precioVentaUSD)} vs costo $${formatVe(r.costoTotalUSD)})`
      );
    });
    if (a.menosRentable && a.rankingRentabilidad.length > 2) {
      const m = a.menosRentable;
      lines.push(
        `⚠️ <b>Menor margen:</b> ${escapeTelegramHtml(m.nombre)} (${m.margenPct.toFixed(1)}%, gana $${formatVe(m.gananciaUSD)})`
      );
    }
  } else {
    lines.push(`\n⚠️ No hay recetas con precio de venta configurado para rankear rentabilidad.`);
  }

  lines.push(
    `\n💸 <b>Adónde se fue la plata (${escapeTelegramHtml(a.dondeSeFueElDinero.periodoEtiqueta)} — $${formatVe(a.dondeSeFueElDinero.totalGastoUSD)}):</b>`
  );
  if (a.dondeSeFueElDinero.top3Gastos.length > 0) {
    a.dondeSeFueElDinero.top3Gastos.forEach((g, idx) => {
      lines.push(
        `${idx + 1}. <b>${escapeTelegramHtml(g.nombre)}</b>: $${formatVe(g.totalUSD)} (${g.pctDelTotal.toFixed(0)}% · ${escapeTelegramHtml(g.proveedorPrincipal)})`
      );
    });
  } else {
    lines.push(`• Sin gastos registrados en ese período.`);
  }

  if (a.tendencias5InsumosClave.length > 0) {
    lines.push(`\n📊 <b>Tendencia de insumos clave (90 días, Bs):</b>`);
    for (const t of a.tendencias5InsumosClave) {
      const badge =
        t.cambio90DiasPct === null
          ? 'sin cambio (1 compra)'
          : t.cambio90DiasPct > 0.5
          ? `▲ +${t.cambio90DiasPct.toFixed(1)}%`
          : t.cambio90DiasPct < -0.5
          ? `▼ ${t.cambio90DiasPct.toFixed(1)}%`
          : 'estable';
      lines.push(
        `• <b>${escapeTelegramHtml(t.producto)}</b>: $${formatVe(t.ultimoPrecioUSD)}/${escapeTelegramHtml(t.unidad)} — <b>${badge}</b>`
      );
    }
  }

  if (a.alertas.length > 0) {
    lines.push(`\n🚨 <b>Alertas del asesor:</b>`);
    a.alertas.slice(0, 3).forEach((al) => {
      lines.push(`• ${escapeTelegramHtml(al)}`);
    });
  }

  return lines.join('\n').trim();
}

export async function formatBusinessAnalysisWithGeminiOrFallback(
  analysis: BusinessAnalysisResult,
  question: string
): Promise<string> {
  const deterministic = formatBusinessAnalysisDeterministicHtml(analysis);
  if (!process.env.GEMINI_API_KEY) {
    return deterministic;
  }

  const systemInstruction = `Eres el ASESOR ADMINISTRATIVO INTERNO de "Canelia" (pastelería artesanal venezolana) hablando por Telegram.
Quien te escribe es el dueño/emprendedor. Habla de TÚ a TÚ: directo, criollo, franco y sin rodeos (si algo deja poco margen o subió demasiado, dilo claro). JAMÁS uses tono de atención al cliente ("estimado cliente", "con gusto le atendemos").

REGLA DE ORO: Todas las cifras YA ESTÁN CALCULADAS EN EL JSON.
- PROHIBIDO inventar, redondear distinto o calcular números nuevos.
- Usa Telegram HTML estricto: SOLO <b>, <i>, <code>. NUNCA Markdown (** o ###).
- Cubre de forma compacta y fácil de leer en celular (máx ~15 líneas):
  1. Respuesta directa a lo que preguntó primero (ej. cuál torta/producto deja más ganancia vs cuál deja menos, con margen % y $).
  2. Adónde se fue la plata este mes (top 3 gastos con $ y %).
  3. Tendencia de los insumos clave (con ▲/▼ %).
  4. Alertas reales si existen en "alertas" (sin inventar alertas nuevas).`;

  const prompt = `Pregunta del emprendedor: "${question.trim()}"

Bloque numérico cerrado (única fuente de verdad):
${JSON.stringify({
  fechaHoy: analysis.fechaHoy,
  mesActual: analysis.mesActual,
  tasaDolarBCV: analysis.tasaDolarBCV,
  enfoqueTortas: analysis.enfoqueTortas,
  masRentablePorMargen: analysis.masRentablePorMargen,
  masRentablePorGananciaUSD: analysis.masRentablePorGananciaUSD,
  menosRentable: analysis.menosRentable,
  rankingRentabilidadTop5: analysis.rankingRentabilidad.slice(0, 5),
  dondeSeFueElDinero: analysis.dondeSeFueElDinero,
  tendencias5InsumosClave: analysis.tendencias5InsumosClave,
  margenVentasMesActualPct: analysis.margenVentasMesActualPct,
  margenVentasMesAnteriorPct: analysis.margenVentasMesAnteriorPct,
  margenTortasMesActualPct: analysis.margenTortasMesActualPct,
  margenTortasMesAnteriorPct: analysis.margenTortasMesAnteriorPct,
  alertas: analysis.alertas,
})}`;

  try {
    const ai = getAI();
    const res = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      6000,
      'business-analysis'
    );
    const sanitized = sanitizeTelegramOutput(res?.text || '');
    if (sanitized.length >= 40) {
      return sanitized;
    }
  } catch (err: any) {
    console.warn(
      '[InsightsAdvisor] Gemini formatting failed, using deterministic HTML:',
      err?.message || err
    );
  }

  return deterministic;
}
