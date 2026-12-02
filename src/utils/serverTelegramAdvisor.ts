import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { ExpenseItem, ProductCatalogItem, Recipe, Sale } from '../types.js';
import {
  analyzeExpenseUnitCost,
  computeCakePortionProjections,
  computePriceScenarioProjections,
  recalculateAllRecipes,
} from './recipeCostEngine.js';
import { getCaracasTodayDate } from './serverTelegramExpenses.js';

interface AdvisorTurn {
  role: 'user' | 'assistant';
  text: string;
  ts: number;
}

const chatHistoryByChatId = new Map<string, AdvisorTurn[]>();
const HISTORY_TTL_MS = 30 * 60 * 1000;
const MAX_HISTORY_TURNS = 6;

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

function getRecentChatHistory(chatId: string): AdvisorTurn[] {
  const now = Date.now();
  const existing = (chatHistoryByChatId.get(chatId) || []).filter(
    (t) => now - t.ts < HISTORY_TTL_MS
  );
  chatHistoryByChatId.set(chatId, existing);
  return existing;
}

function pushChatHistory(chatId: string, userText: string, assistantText: string): void {
  const now = Date.now();
  const prev = getRecentChatHistory(chatId);
  const next = [
    ...prev,
    { role: 'user' as const, text: userText.slice(0, 500), ts: now },
    { role: 'assistant' as const, text: assistantText.slice(0, 1200), ts: now },
  ].slice(-MAX_HISTORY_TURNS);
  chatHistoryByChatId.set(chatId, next);
}

/**
 * Normalizes Gemini output into clean, safe Telegram HTML:
 * - Converts accidental **bold** markdown to <b>bold</b>
 * - Preserves <b>, <i>, <code>, <s>, <u> tags while escaping stray < or >
 */
export function sanitizeTelegramHtmlResponse(raw: string): string {
  if (!raw) return '';
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,!?:;])/g, '$1<i>$2</i>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');

  // Protect allowed Telegram HTML tags before escaping stray angle brackets
  const tokens: string[] = [];
  text = text.replace(/<\/?(?:b|strong|i|em|code|s|u)>/gi, (match) => {
    const normalized = match
      .replace(/strong>/gi, 'b>')
      .replace(/em>/gi, 'i>');
    const placeholder = `__TG_TAG_${tokens.length}__`;
    tokens.push(normalized);
    return placeholder;
  });

  text = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  tokens.forEach((tag, idx) => {
    text = text.replace(`__TG_TAG_${idx}__`, tag);
  });

  // Telegram max message length is 4096 chars
  if (text.length > 3950) {
    text = `${text.slice(0, 3900)}…`;
  }
  return text.trim();
}

function buildAdvisorContextSnapshot(params: {
  recipes: Recipe[];
  expenses: ExpenseItem[];
  catalog: ProductCatalogItem[];
  sales: Sale[];
  usdRate: number;
  eurRate: number;
  todayDate: string;
}) {
  const { recipes, expenses, catalog, sales, usdRate, eurRate, todayDate } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;

  const recalculatedRecipes = recalculateAllRecipes(recipes, expenses, safeEur);

  const recipesSummary = recalculatedRecipes.map((rec) => {
    const tasaReceta = rec.tasaCambioAplicada && rec.tasaCambioAplicada > 0 ? rec.tasaCambioAplicada : safeEur;
    const servPct = rec.serviciosPorcentaje ?? 0;
    const moUSD = rec.manoObraUSD ?? 0;
    const mpUSD = rec.subtotalMateriaPrimaUSD ?? 0;
    const empUSD = rec.costoEmpaqueUSD ?? 0;
    const baseSinServiciosUSD = Number((mpUSD + empUSD + moUSD).toFixed(2));
    const costoTotalUSD = Number((rec.costoTotalProduccionUSD || 0).toFixed(2));
    const porciones = rec.rendimientoPorciones > 0 ? rec.rendimientoPorciones : 1;
    const costoPorPorcionUSD = Number((costoTotalUSD / porciones).toFixed(2));
    const precioVentaUSD = Number((rec.precioVentaUSD || 0).toFixed(2));

    const priceScenarios =
      Array.isArray(rec.proyeccionPrecios) && rec.proyeccionPrecios.length > 0
        ? computePriceScenarioProjections({
            scenarios: rec.proyeccionPrecios,
            subtotalMateriaPrimaUSD: mpUSD,
            costoEmpaqueUSD: empUSD,
            serviciosPorcentaje: servPct,
            manoObraUSD: moUSD,
            precioVentaActualUSD: precioVentaUSD,
            tasaCambio: tasaReceta,
          }).map((row) => ({
            opcion: row.label,
            unidades: row.unidadesVenta,
            precioUnitarioUSD: row.precioUnitarioUSD,
            precioUnitarioBsUSD_BCV: Math.round(row.precioUnitarioUSD * safeUsd),
            precioTandaUSD: row.precioTotalVentaUSD,
            precioTandaBsUSD_BCV: Math.round(row.precioTotalVentaUSD * safeUsd),
            costoFinalTandaUSD: row.costoTotalUSD,
            costoUnitarioUSD: row.costoPorUnidadUSD,
            costoUnitarioBsUSD_BCV: Math.round(row.costoPorUnidadUSD * safeUsd),
            gananciaTandaUSD: row.gananciaUSD,
            gananciaPorUnidadUSD: row.gananciaPorUnidadUSD,
            margenPct: row.margenPct,
          }))
        : undefined;

    const isCakeLike =
      porciones === 1 ||
      /torta|tarta|ponque|quesillo/i.test(`${rec.nombre} ${rec.tipo || ''}`);

    const cakePortions = isCakeLike
      ? computeCakePortionProjections({
          subtotalMateriaPrimaUSD: mpUSD,
          costoEmpaqueUSD: empUSD,
          serviciosPorcentaje: servPct,
          manoObraUSD: moUSD,
          precioVentaUSD: precioVentaUSD,
          pesoFinalGramos: rec.pesoFinalGramos || 0,
          tasaCambio: tasaReceta,
          overrides: rec.proyeccionPorciones || [],
        }).map((row) => ({
          pedazos: row.portions,
          pesoGramosPorPedazo: row.pesoPorPorcionGramos || undefined,
          precioPedazoUSD: row.precioPorcionUSD,
          precioPedazoBsUSD_BCV: Math.round(row.precioPorcionUSD * safeUsd),
          precioTortaEnteraUSD: row.precioTotalTandaUSD,
          precioTortaEnteraBsUSD_BCV: Math.round(row.precioTotalTandaUSD * safeUsd),
          costoPedazoUSD: row.costoPorPorcionUSD,
          costoPedazoBsUSD_BCV: Math.round(row.costoPorPorcionUSD * safeUsd),
          costoTotalTortaUSD: row.costoTotalTandaUSD,
          gananciaPorPedazoUSD: row.gananciaPorPorcionUSD,
          gananciaTotalTortaUSD: row.gananciaTotalTandaUSD,
          margenPct: row.margenPct,
        }))
      : undefined;

    return {
      nombre: rec.nombre,
      tipo: rec.tipo || 'general',
      rinde: `${porciones} ${porciones === 1 ? 'unidad entera' : 'porciones'}`,
      baseSinServiciosUSD,
      serviciosPorcentaje: servPct,
      manoObraUSD: moUSD,
      costoTotalProduccionUSD: costoTotalUSD,
      costoTotalBsUSD_BCV: Math.round(costoTotalUSD * safeUsd),
      costoTotalBsEUR_BCV: Math.round(costoTotalUSD * tasaReceta),
      costoPorPorcionUSD,
      costoPorPorcionBsUSD_BCV: Math.round(costoPorPorcionUSD * safeUsd),
      precioVentaCatalogoUSD: precioVentaUSD,
      precioVentaBsUSD_BCV: Math.round(precioVentaUSD * safeUsd),
      margenActualPct: Number((rec.margenGananciaPorcentaje || 0).toFixed(1)),
      gananciaActualUSD: Number((rec.gananciaEstimadaUSD || 0).toFixed(2)),
      opcionesPrecio: priceScenarios,
      divisionPorPedazos: cakePortions,
      ingredientes: (rec.ingredientes || []).map((ing) => ({
        nombre: ing.nombreInsumo,
        cantidad: ing.cantidadConsumo,
        unidad: ing.unidadConsumo,
        categoria: ing.categoriaItem || 'materia_prima',
        costoRefUSD: Number((ing.costoCompraUSD || 0).toFixed(2)),
        unidadRef: ing.unidadCompraReferencia,
        costoRecetaUSD: Number((ing.costoTotalUSD || 0).toFixed(2)),
      })),
    };
  });

  // Cheapest unit reference per unique expense name (recent/active ingredients)
  const ingredientMap = new Map<
    string,
    { nombre: string; precioRefUSD: number; unidadRef: string; ultimaCompra: string; proveedor: string }
  >();
  for (const exp of expenses) {
    if (exp.tipo !== 'reabastecimiento') continue;
    const analysis = analyzeExpenseUnitCost(exp);
    if (!analysis || analysis.unitReferenceCostUSD <= 0) continue;
    const key = exp.nombre.trim().toLowerCase();
    const prev = ingredientMap.get(key);
    if (!prev || analysis.unitReferenceCostUSD < prev.precioRefUSD) {
      ingredientMap.set(key, {
        nombre: exp.nombre,
        precioRefUSD: Number(analysis.unitReferenceCostUSD.toFixed(2)),
        unidadRef: analysis.unitReferenceLabel,
        ultimaCompra: exp.fecha,
        proveedor: exp.proveedor || 'Sin proveedor',
      });
    }
  }

  // Build complete recent/historical purchase log so comparisons can contrast ANY store, date & presentation
  const historialComprasInsumos = expenses
    .filter((exp) => exp.tipo === 'reabastecimiento')
    .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')))
    .slice(0, 100)
    .map((exp) => {
      const analysis = analyzeExpenseUnitCost(exp);
      return {
        fecha: exp.fecha,
        nombre: exp.nombre,
        proveedor: exp.proveedor || 'Sin proveedor',
        cantidad: exp.cantidad,
        unidad: exp.unidad,
        presentacion: exp.pesoOContenido || undefined,
        costoUSD: Number((exp.costoUSD || 0).toFixed(2)),
        costoBs: Math.round(exp.costoBs || 0),
        precioRefUSD: analysis ? Number(analysis.unitReferenceCostUSD.toFixed(2)) : undefined,
        unidadRef: analysis?.unitReferenceLabel,
      };
    });

  const currentMonthPrefix = todayDate.slice(0, 7);
  const monthSales = sales.filter((s) => String(s.fecha || '').startsWith(currentMonthPrefix));
  const monthExpenses = expenses.filter((e) => String(e.fecha || '').startsWith(currentMonthPrefix));

  return {
    fechaHoy: todayDate,
    tasasOficialesBCV: {
      dolarBCV_Bs: safeUsd,
      euroBCV_Bs: safeEur,
      notaConversion:
        'Para traducir precios de venta en $ a bolívares BCV usa dolarBCV_Bs salvo que pidan explícitamente Euro BCV.',
    },
    recetas: recipesSummary,
    catalogoProductos: catalog.slice(0, 30).map((c) => ({
      nombre: c.nombre,
      precioUSD: c.precioSugeridoUSD,
      precioBsUSD_BCV: Math.round((c.precioSugeridoUSD || 0) * safeUsd),
    })),
    insumosMenorPrecio: Array.from(ingredientMap.values()).slice(0, 50),
    historialComprasInsumos,
    resumenMesActual: {
      mes: currentMonthPrefix,
      cantidadVentas: monthSales.length,
      totalVentasUSD: Number(
        monthSales.reduce((acc, s) => acc + (s.totalVentaUSD || 0), 0).toFixed(2)
      ),
      totalVentasBs: Math.round(monthSales.reduce((acc, s) => acc + (s.totalVenta || 0), 0)),
      cantidadGastos: monthExpenses.length,
      totalGastosUSD: Number(
        monthExpenses.reduce((acc, e) => acc + (e.costoUSD || 0), 0).toFixed(2)
      ),
    },
  };
}

export async function answerTelegramQueryWithGemini(params: {
  chatId: string;
  question: string;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  catalog: ProductCatalogItem[];
  sales: Sale[];
  usdRate: number;
  eurRate: number;
}): Promise<string> {
  const { chatId, question, recipes, expenses, catalog, sales, usdRate, eurRate } = params;
  const todayDate = getCaracasTodayDate();
  const snapshot = buildAdvisorContextSnapshot({
    recipes,
    expenses,
    catalog,
    sales,
    usdRate,
    eurRate,
    todayDate,
  });

  const history = getRecentChatHistory(chatId);
  const historyBlock =
    history.length > 0
      ? `\nHistorial reciente de esta conversación en Telegram:\n${history
          .map((h) => `${h.role === 'user' ? 'Usuaria' : 'Canelia Bot'}: ${h.text}`)
          .join('\n')}\n`
      : '';

  const systemInstruction = `Eres el asistente financiero y de costos de "Canelia" (pastelería y repostería artesanal en Venezuela) dentro de Telegram.
Respondes preguntas de la dueña directamente en su teléfono usando EXCLUSIVAMENTE los datos reales de Canelia proporcionados abajo.

Reglas clave:
1. PRECISION NUMÉRICA: Usa los números exactos del JSON de recetas/costos.
   - Si pregunta por un corte específico de torta (ej. 4, 6, 8, 12 o 16 pedazos) o por un precio personalizado $P:
     - Usa "divisionPorPedazos" u "opcionesPrecio" si ya está calculado.
     - Si pide un número de pedazos distinto (ej. 10 o 12 pedazos) o un precio $P distinto:
       * Costo por pedazo = costoTotalProduccionUSD / N (o si serviciosPorcentaje > 0 y evalúas un nuevo ingreso total T = P*N, costoFinal = baseSinServiciosUSD + T*(serviciosPorcentaje/100)).
       * Ganancia neta = Ingreso - CostoFinal; Margen (%) = (Ganancia / Ingreso) * 100.
   - Cuando sugieras opciones de precio para un pedazo o producto, da 2 o 3 opciones claras con buena ganancia (ej. Oferta / Base / Individual), indicando USD, Bolívares a Dólar BCV (redondeado limpio) y % de margen.
2. MONEDA: Muestra precios en dólares ($) y en bolívares a tasa Dólar BCV (${snapshot.tasasOficialesBCV.dolarBCV_Bs.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs/$), a menos que la usuaria pida explícitamente Euro BCV.
3. FORMATO TELEGRAM HTML ESTRICTO:
   - Usa SOLO etiquetas HTML simples válidas en Telegram: <b>negrita</b>, <i>cursiva</i>, <code>código</code>.
   - NUNCA uses Markdown (**negrita**, ### títulos, ni tablas con |). Usa viñetas con "•" y saltos de línea limpios.
   - Sé directa, práctica y breve (ideal para leer rápido en el celular durante un bazar o compra).
4. Si la usuaria pregunta por un producto o ingrediente que no está en sus recetas/gastos todavía, dilo con honestidad sin inventar datos.
5. Si te pide guardar una compra o un pedido, indícale brevemente que puede enviar la foto de la factura o escribir/dictar el gasto o pedido (ej: "Gasté 1500 Bs en 2 harinas en Mara Plus").
6. LISTAS DE COMPRAS / SUPERMERCADO: Si te piden lista de ingredientes para una o varias recetas o para comparar precios en el supermercado, agrupa los ingredientes clave de esas recetas, muestra las cantidades que usa y tu precio de referencia actual (en $ y Bs BCV) para que pueda comparar al momento.
7. COMPARATIVAS DE PRECIOS (/comparar o keyword "compara/comparativa"):
   - Normaliza SIEMPRE al mismo peso o unidad antes de comparar ($/kg, $/100g, $/L, $/unidad o $/huevo), aclarando el empaque (ej. harina 900g vs 1kg, nueces 100g vs 130g, ciruelas 200g vs 500g).
   - Convierte montos en Bolívares usando Dólar BCV (dolarBCV_Bs) salvo que indiquen otra tasa.
   - Compara contra TODAS las compras reales relevantes en "historialComprasInsumos" (citando proveedor, fecha y precio anterior) y contra el costo activo de las "recetas".
   - Indica claramente el ganador, la diferencia exacta ($/Bs y %), si reemplaza al costo más barato actual del recetario y cuánto ahorra por unidad/kg y en las recetas afectadas.`;

  const prompt = `${historyBlock}
Datos actuales reales de Canelia (${todayDate}):
${JSON.stringify(snapshot)}

Pregunta actual de la usuaria en Telegram:
"${question.trim()}"`;

  const isTransientGeminiError = (err: any): boolean => {
    const msg = String(err?.message || err || '').toLowerCase();
    return (
      msg.includes('503') ||
      msg.includes('429') ||
      msg.includes('500') ||
      msg.includes('unavailable') ||
      msg.includes('high demand') ||
      msg.includes('overloaded') ||
      msg.includes('resource_exhausted') ||
      msg.includes('fetch failed')
    );
  };

  const ai = getAI();
  let response: any;
  let lastErr: any;

  const attempts: Array<{ model: string; useThinking: boolean; delayMs: number }> = [
    { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 0 },
    { model: 'gemini-3.1-flash-lite', useThinking: false, delayMs: 400 },
    { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 900 },
  ];

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      response = await ai.models.generateContent({
        model: attempt.model,
        contents: prompt,
        config: {
          systemInstruction,
          ...(attempt.useThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });
      if ((response?.text || '').trim()) break;
    } catch (err: any) {
      lastErr = err;
      console.warn(`[Telegram Advisor] Model ${attempt.model} failed:`, err?.message || err);
      if (!isTransientGeminiError(err)) {
        break;
      }
    }
  }

  const rawAnswer = (response?.text || '').trim();
  if (!rawAnswer) {
    throw lastErr || new Error('No se obtuvo respuesta del asistente.');
  }

  const sanitized = sanitizeTelegramHtmlResponse(rawAnswer);
  pushChatHistory(chatId, question, sanitized);
  return sanitized;
}
