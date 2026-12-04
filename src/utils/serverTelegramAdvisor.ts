import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { ExpenseItem, ProductCatalogItem, Recipe, Sale } from '../types.js';
import {
  analyzeExpenseUnitCost,
  computeCakePortionProjections,
  computePriceScenarioProjections,
  normalizeText,
  recalculateAllRecipes,
} from './recipeCostEngine.js';
import { escapeTelegramHtml, getCaracasTodayDate } from './serverTelegramExpenses.js';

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
    if (/\banime\b/.test(normalizeText(exp.nombre || ''))) continue;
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
    .filter((exp) => exp.tipo === 'reabastecimiento' && !/\banime\b/.test(normalizeText(exp.nombre || '')))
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

export interface TelegramQueryInput {
  chatId: string;
  question: string;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  catalog: ProductCatalogItem[];
  sales: Sale[];
  usdRate: number;
  eurRate: number;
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

/**
 * Fast, zero-AI direct responder for deterministic DB lookups:
 * BCV rate, monthly sales/expenses summary, direct expense/ingredient cost,
 * and recipe/portion-cut cost calculations.
 */
export function tryAnswerTelegramQueryDirectlyFromDb(params: TelegramQueryInput): string | null {
  const { chatId, question, expenses, recipes, catalog, sales, usdRate, eurRate } = params;
  const normQ = normalizeText(question);
  if (!normQ) return null;

  // Always let AI handle shopping lists, open-ended advice, or short follow-ups that rely on conversation history
  const needsAiReasoning =
    /\b(lista\s+de|supermercado|que\s+lleva|sugiereme|recomiendame|idea|ideas|estrategia|porque|por\s+que|como\s+hago|preparo|hornear|bazar|ganar\s+mas|mejorar)\b/.test(normQ) ||
    /^(?:y\s+|pero\s+|entonces\s+)/.test(normQ);

  if (needsAiReasoning) return null;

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

  const directHtml = buildLocalAdvisorFallbackReply({
    question,
    expenses,
    recipes,
    snapshot,
    isDirectFastPath: true,
  });

  if (!directHtml) return null;
  pushChatHistory(chatId, question, directHtml);
  return directHtml;
}

export async function answerTelegramQueryWithGemini(params: TelegramQueryInput): Promise<string> {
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

  const directFastReply = tryAnswerTelegramQueryDirectlyFromDb(params);
  if (directFastReply) {
    return directFastReply;
  }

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
   - Indica claramente el ganador, la diferencia exacta ($/Bs y %), si reemplaza al costo más barato actual del recetario y cuánto ahorra por unidad/kg y en las recetas afectadas.
8. EMPAQUE EN ENTREGA DE PRODUCTOS: Canelia entrega sus tortas únicamente en Domo Alta Visión (o el empaque propio de cada receta); NUNCA agregues base de anime al calcular costos de entrega o empaque.`;

  const prompt = `${historyBlock}
Datos actuales reales de Canelia (${todayDate}):
${JSON.stringify(snapshot)}

Pregunta actual de la usuaria en Telegram:
"${question.trim()}"`;

  const isFatalAuthError = (err: any): boolean => {
    const msg = String(err?.message || err || '').toLowerCase();
    return (
      msg.includes('api_key_invalid') ||
      msg.includes('api key not valid') ||
      msg.includes('permission_denied') ||
      msg.includes('401') ||
      msg.includes('403')
    );
  };

  const ai = getAI();
  let response: any;
  let lastErr: any;

  const attempts: Array<{ model: string; useThinking: boolean; delayMs: number }> = [
    { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 0 },
    { model: 'gemini-3.1-flash-lite', useThinking: false, delayMs: 500 },
    { model: 'gemini-4-hydrogen', useThinking: false, delayMs: 1200 },
    { model: 'gemini-3.1-flash-lite', useThinking: false, delayMs: 2200 },
  ];

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      response = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: prompt,
          config: {
            systemInstruction,
            ...(attempt.useThinking
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
        9500,
        attempt.model
      );
      if ((response?.text || '').trim()) break;
    } catch (err: any) {
      lastErr = err;
      console.warn(
        `[Telegram Advisor] Model ${attempt.model} (thinking=${attempt.useThinking}) failed:`,
        err?.message || err
      );
      if (isFatalAuthError(err)) {
        break;
      }
    }
  }

  const rawAnswer = (response?.text || '').trim();
  if (!rawAnswer) {
    const localFallback = buildLocalAdvisorFallbackReply({
      question,
      expenses,
      recipes,
      snapshot,
      isDirectFastPath: false,
    });
    if (localFallback) {
      pushChatHistory(chatId, question, localFallback);
      return localFallback;
    }
    throw lastErr || new Error('No se obtuvo respuesta del asistente.');
  }

  const sanitized = sanitizeTelegramHtmlResponse(rawAnswer);
  pushChatHistory(chatId, question, sanitized);
  return sanitized;
}

function normalizeFuzzyToken(token: string): string {
  return normalizeText(token)
    .replace(/([a-z])\1+/g, '$1')
    .replace(/z/g, 's')
    .replace(/(?:es|s)$/i, '');
}

function tokenizeAdvisorQuery(question: string): string[] {
  const stopWords = new Set([
    'dime', 'calcula', 'calculame', 'indicame', 'muestrame', 'pasame', 'dame', 'revisame',
    'explicame', 'hazme', 'arma', 'armame', 'compara', 'comparar', 'comparame', 'comparacion',
    'comparativa', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al',
    'a', 'en', 'por', 'para', 'con', 'sin', 'que', 'cual', 'cuales', 'como', 'cuanto', 'cuanta',
    'cuantos', 'cuantas', 'costo', 'costos', 'precio', 'precios', 'margen', 'margenes', 'ganancia',
    'valor', 'vale', 'cuesta', 'sale', 'salio', 'compre', 'compro', 'gaste', 'gasto', 'pague',
    'pago', 'vendi', 'vendido', 'gastado', 'resumen', 'me', 'mi', 'mis', 'tu', 'tus', 'hoy',
    'ayer', 'este', 'esta', 'estos', 'estas', 'mes', 'tasa', 'bcv', 'dolar', 'dolares',
    'bolivares', 'bs', 'usd', 'mejor', 'mas', 'barato', 'barata', 'conviene', 'receta',
    'recetas', 'ingrediente', 'ingredientes', 'insumo', 'insumos', 'gastos', 'compras',
    'ventas', 'proveedores', 'proveedor', 'contra', 'porfa', 'favor', 'hola', 'si', 'pico',
    'divido', 'corto', 'pedazo', 'pedazos', 'porcion', 'porciones', 'unidad', 'unidades',
    'tengo', 'registrado', 'registrada', 'registrados', 'registradas',
  ]);
  return normalizeText(question)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w) && !/^\d+(?:g|gr|kg|ml|l|u)?$/.test(w));
}

function formatVeNum(n: number, decimals: number = 2): string {
  return Number(n || 0).toLocaleString('es-VE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

interface ParsedCompareCandidate {
  raw: string;
  nameTokens: string[];
  label: string;
  storeHint?: string;
  presentationHint: string;
  totalUSD: number;
  originalMoneyLabel: string;
  baseUnit: 'g' | 'ml' | 'unidad';
  amountInBaseUnit: number;
  refUnit: 'kg' | 'L' | 'unidad';
  unitRefUSD: number;
}

function detectKnownStoreHint(rawText: string): string | undefined {
  const n = normalizeText(rawText);
  if (/\bsaturno\b/.test(n)) return 'Saturno';
  if (/\b(?:de\s*candido|decandido)\b/.test(n)) return 'De Candido';
  if (/\b(?:mara\s*plus|maraplus)\b/.test(n)) return 'Maraplus';
  if (/\bcanta\s*claro\b/.test(n)) return 'Canta Claro';
  if (/\bmundo\s*dulce\b/.test(n)) return 'Mundo Dulce';
  if (/\bfarmatodo\b/.test(n)) return 'Farmatodo';
  if (/\bmakro\b/.test(n)) return 'Makro';
  if (/\bolano\b/.test(n)) return 'Olano';
  if (/\bclary\b/.test(n)) return 'Clary';
  return undefined;
}

function parseComparisonCandidate(
  segment: string,
  usdRate: number,
  fallbackNameTokens?: string[]
): ParsedCompareCandidate | null {
  const cleanSeg = segment
    .replace(/(\d),(\d)/g, '$1.$2')
    .trim();
  if (!cleanSeg || cleanSeg.length < 4) return null;

  // Detect price + currency (no trailing \b on literal $ because $ is non-word!)
  const bsMatch =
    cleanSeg.match(/(\d+(?:\.\d+)?)\s*(?:bs|bolivares|bsf)\b/i);
  const usdMatch =
    cleanSeg.match(/\$\s*(\d+(?:\.\d+)?)/) ||
    cleanSeg.match(/(\d+(?:\.\d+)?)\s*(?:\$|(?:usd|dolares?|dolar)\b)/i);

  let totalUSD = 0;
  let originalMoneyLabel = '';
  let textWithoutPrice = cleanSeg;

  if (bsMatch && bsMatch[1]) {
    const bs = parseFloat(bsMatch[1]);
    if (bs > 0 && usdRate > 0) {
      totalUSD = bs / usdRate;
      originalMoneyLabel = `${formatVeNum(bs, 0)} Bs ($${formatVeNum(totalUSD)})`;
      textWithoutPrice = cleanSeg.replace(bsMatch[0], ' ');
    }
  } else if (usdMatch && usdMatch[1]) {
    const usd = parseFloat(usdMatch[1]);
    if (usd > 0) {
      totalUSD = usd;
      originalMoneyLabel = `$${formatVeNum(usd)}`;
      textWithoutPrice = cleanSeg.replace(usdMatch[0], ' ');
    }
  } else {
    // Trailing bare number if clearly price-like at end (e.g. "azucar konfit 1kg 1.26")
    const trailingNum = cleanSeg.match(/\b(\d+(?:\.\d+)?)\s*$/);
    if (trailingNum && trailingNum[1]) {
      const val = parseFloat(trailingNum[1]);
      if (val > 0 && val < 500) {
        totalUSD = val;
        originalMoneyLabel = `$${formatVeNum(val)}`;
        textWithoutPrice = cleanSeg.slice(0, cleanSeg.length - trailingNum[0].length);
      }
    }
  }

  if (totalUSD <= 0) return null;

  const storeHint = detectKnownStoreHint(cleanSeg);
  const lower = textWithoutPrice.toLowerCase();
  const isEgg = /\bhuevos?\b/.test(lower);

  let baseUnit: 'g' | 'ml' | 'unidad' = 'unidad';
  let amountInBaseUnit = 1;
  let refUnit: 'kg' | 'L' | 'unidad' = 'unidad';
  let presentationHint = '1 u';
  let textClean = textWithoutPrice;

  const kgM = lower.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kilogramos?)\b/);
  const gM = lower.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|gramos?)\b/);
  const lM = lower.match(/(\d+(?:\.\d+)?)\s*(?:l|litros?)\b/);
  const mlM = lower.match(/(\d+(?:\.\d+)?)\s*(?:ml|mililitros?)\b/);
  const cartonM = lower.match(/\b(?:carton|cartones|bandeja)\s*(?:de\s*)?(\d+)?\b/);
  const uM = lower.match(/(\d+)\s*(?:huevos?|unidades?|u|unid\.?|paquetes?)\b/);

  if (isEgg) {
    baseUnit = 'unidad';
    refUnit = 'unidad';
    const isMedio = /\bmedio\s+carton\b/.test(lower);
    const count = uM?.[1]
      ? parseInt(uM[1], 10)
      : isMedio
      ? 15
      : cartonM
      ? parseInt(cartonM[1] || '30', 10)
      : 30;
    amountInBaseUnit = count > 0 ? count : 30;
    presentationHint = `${amountInBaseUnit} huevos`;
    if (uM) textClean = textClean.replace(uM[0], ' ');
  } else if (kgM && kgM[1]) {
    baseUnit = 'g';
    refUnit = 'kg';
    const kgVal = parseFloat(kgM[1]);
    amountInBaseUnit = kgVal * 1000;
    presentationHint = `${kgM[1]} kg`;
    textClean = textClean.replace(kgM[0], ' ');
  } else if (gM && gM[1]) {
    baseUnit = 'g';
    refUnit = 'kg';
    amountInBaseUnit = parseFloat(gM[1]);
    presentationHint = `${gM[1]} g`;
    textClean = textClean.replace(gM[0], ' ');
  } else if (lM && lM[1]) {
    baseUnit = 'ml';
    refUnit = 'L';
    amountInBaseUnit = parseFloat(lM[1]) * 1000;
    presentationHint = `${lM[1]} L`;
    textClean = textClean.replace(lM[0], ' ');
  } else if (mlM && mlM[1]) {
    baseUnit = 'ml';
    refUnit = 'L';
    amountInBaseUnit = parseFloat(mlM[1]);
    presentationHint = `${mlM[1]} ml`;
    textClean = textClean.replace(mlM[0], ' ');
  } else if (uM && uM[1]) {
    baseUnit = 'unidad';
    refUnit = 'unidad';
    amountInBaseUnit = parseInt(uM[1], 10) || 1;
    presentationHint = `${amountInBaseUnit} u`;
    textClean = textClean.replace(uM[0], ' ');
  } else if (/\bharina\b/.test(lower)) {
    // Standard Venezuelan harina pack is 900g unless specified otherwise
    baseUnit = 'g';
    refUnit = 'kg';
    amountInBaseUnit = 900;
    presentationHint = '900 g';
  } else if (/\bazucar\b/.test(lower)) {
    baseUnit = 'g';
    refUnit = 'kg';
    amountInBaseUnit = 1000;
    presentationHint = '1 kg';
  }

  if (amountInBaseUnit <= 0) amountInBaseUnit = 1;
  const multiplier = refUnit === 'unidad' ? 1 : 1000;
  const unitRefUSD = (totalUSD / amountInBaseUnit) * multiplier;

  const ignoreWords = new Set([
    'compara', 'comparar', 'comparame', 'comparacion', 'comparativa', 'precios', 'precio',
    'contra', 'con', 'mis', 'gastos', 'insumos', 'recetas', 'en', 'de', 'del', 'la', 'el',
    'los', 'las', 'un', 'una', 'unos', 'unas', 'por', 'para', 'saturno', 'maraplus',
    'candido', 'decandido', 'canta', 'claro', 'olano', 'clary', 'bcv', 'dolar', 'dolares',
    'farmatodo', 'makro', 'mundo', 'dulce', 'este', 'esta', 'estos', 'estas',
  ]);

  let tokens = normalizeText(textClean)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !ignoreWords.has(w) && !/^\d+$/.test(w));

  if (isEgg && !tokens.some((t) => t.startsWith('huevo'))) {
    tokens.unshift('huevos');
  }

  if (tokens.length === 0 && fallbackNameTokens && fallbackNameTokens.length > 0) {
    tokens = [...fallbackNameTokens];
  }

  if (tokens.length === 0) return null;

  return {
    raw: segment.trim(),
    nameTokens: tokens,
    label: tokens.join(' '),
    storeHint,
    presentationHint,
    totalUSD,
    originalMoneyLabel,
    baseUnit,
    amountInBaseUnit,
    refUnit,
    unitRefUSD,
  };
}

function tryDirectComparisonFallback(params: {
  question: string;
  expenses: ExpenseItem[];
  snapshotRecipes?: ReturnType<typeof buildAdvisorContextSnapshot>['recetas'];
  safeUsd: number;
}): string | null {
  const { question, expenses, snapshotRecipes = [], safeUsd } = params;
  const normQ = normalizeText(question);
  if (!/\b(compara|comparar|comparame|comparacion|comparativa|vs|versus)\b/.test(normQ)) {
    return null;
  }

  // Split safely without breaking decimal commas (e.g. "0,97"), keeping separator type
  const protectedText = question
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/^(?:compara(?:r|me)?\s+(?:estos\s+precios\s+contra\s+mis\s+gastos\s+registrados(?:\s*,?\s*proveedores(?:\s+y\s+recetas)?)?\s*:?\s*)?)/i, '');

  const parts = protectedText.split(/(\n+|,|;|\bvs\.?\b|\bversus\b|\bcontra\b)/i);
  const candidates: ParsedCompareCandidate[] = [];
  let lastNameTokens: string[] | undefined;
  let lastSepWasVs = false;

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/^(?:\n+|,|;|vs\.?|versus|contra)$/i.test(trimmed)) {
      lastSepWasVs = /^(?:vs\.?|versus|contra)$/i.test(trimmed);
      if (!lastSepWasVs) {
        lastNameTokens = undefined;
      }
      continue;
    }
    const parsed = parseComparisonCandidate(trimmed, safeUsd, lastSepWasVs ? lastNameTokens : undefined);
    if (parsed) {
      candidates.push(parsed);
      lastNameTokens = parsed.nameTokens;
    }
    lastSepWasVs = false;
  }

  const findExpenseMatches = (searchTokens: string[]) => {
    const fuzzyCand = searchTokens.map(normalizeFuzzyToken);
    const wantsAnime = searchTokens.some((t) => t.includes('anime'));
    return expenses
      .filter((e) => e.tipo === 'reabastecimiento' && (wantsAnime || !/\banime\b/.test(normalizeText(e.nombre || ''))))
      .map((exp) => {
        const expWords = normalizeText(exp.nombre).split(/\s+/).filter(Boolean);
        let hits = 0;
        for (let i = 0; i < searchTokens.length; i++) {
          const t = searchTokens[i];
          const ft = fuzzyCand[i];
          if (
            expWords.some((w) => {
              const fw = normalizeFuzzyToken(w);
              return w === t || (t.length >= 4 && w.startsWith(t)) || (ft.length >= 4 && fw.startsWith(ft));
            })
          ) {
            hits++;
          }
        }
        return { exp, hits, analysis: analyzeExpenseUnitCost(exp) };
      })
      .filter((m) => m.hits > 0 && m.analysis && m.analysis.unitReferenceCostUSD > 0)
      .sort((a, b) => {
        if (b.hits !== a.hits) return b.hits - a.hits;
        return a.analysis!.unitReferenceCostUSD - b.analysis!.unitReferenceCostUSD;
      });
  };

  // Mode A: Ingredient comparison without new inline prices (e.g. "/comparar nueces" or "compara piña")
  if (candidates.length === 0) {
    const queryTokens = tokenizeAdvisorQuery(question);
    if (queryTokens.length === 0) return null;

    const dbMatches = findExpenseMatches(queryTokens);
    if (dbMatches.length === 0) return null;

    const topHits = dbMatches[0].hits;
    const focused = dbMatches.filter((m) => m.hits === topHits).slice(0, 6);
    const lines: string[] = [
      `⚖️ <b>Comparativa en tus compras registradas (${escapeTelegramHtml(queryTokens.join(' ').toUpperCase())})</b> <i>(BCV: ${formatVeNum(safeUsd)} Bs/$)</i>:`,
    ];

    focused.forEach((m, idx) => {
      const a = m.analysis!;
      const bsUnit = Math.round(a.unitReferenceCostUSD * safeUsd);
      const badge = idx === 0 ? '🏆 ' : '• ';
      const prov = m.exp.proveedor ? ` • ${escapeTelegramHtml(m.exp.proveedor)}` : '';
      lines.push(
        `${badge}<b>$${formatVeNum(a.unitReferenceCostUSD)}/${escapeTelegramHtml(a.unitReferenceLabel)}</b> (${formatVeNum(bsUnit, 0)} Bs) — ${escapeTelegramHtml(m.exp.nombre)} (${escapeTelegramHtml(m.exp.fecha)}${prov})`
      );
    });

    if (focused.length >= 2 && focused[0].analysis!.unitReferenceLabel === focused[1].analysis!.unitReferenceLabel) {
      const best = focused[0].analysis!.unitReferenceCostUSD;
      const second = focused[1].analysis!.unitReferenceCostUSD;
      const pct = second > 0 ? ((second - best) / second) * 100 : 0;
      lines.push(
        `\n✅ La mejor opción registrada ahorra <b>${pct.toFixed(1)}%</b> ($${formatVeNum(second - best)}/${focused[0].analysis!.unitReferenceLabel}).`
      );
    }

    return lines.join('\n').trim();
  }

  const lines: string[] = [`⚖️ <b>Comparativa directa vs. tus gastos registrados</b> <i>(BCV: ${formatVeNum(safeUsd)} Bs/$)</i>:`];

  for (const cand of candidates.slice(0, 8)) {
    const matches = findExpenseMatches(cand.nameTokens);
    const candUnitStr = `$${formatVeNum(cand.unitRefUSD)}/${cand.refUnit}`;
    const storeTag = cand.storeHint ? ` · ${escapeTelegramHtml(cand.storeHint)}` : '';
    lines.push(
      `\n• <b>${escapeTelegramHtml(cand.label.toUpperCase())}</b> (${escapeTelegramHtml(cand.presentationHint)}${storeTag}) → <b>${cand.originalMoneyLabel}</b> (<b>${candUnitStr}</b>)`
    );

    const sameUnitMatches = matches.filter((m) => m.analysis!.unitReferenceLabel === cand.refUnit);
    const bestMatch = sameUnitMatches[0] || matches[0];

    if (!bestMatch || !bestMatch.analysis) {
      lines.push(`   <i>No hay compra registrada en la misma unidad para comparar exacto.</i>`);
      continue;
    }

    const refCost = bestMatch.analysis.unitReferenceCostUSD;
    const provLabel = bestMatch.exp.proveedor ? ` (${escapeTelegramHtml(bestMatch.exp.proveedor)}, ${escapeTelegramHtml(bestMatch.exp.fecha)})` : ` (${escapeTelegramHtml(bestMatch.exp.fecha)})`;

    if (bestMatch.analysis.unitReferenceLabel === cand.refUnit) {
      const diff = cand.unitRefUSD - refCost;
      const pct = refCost > 0 ? Math.abs((diff / refCost) * 100) : 0;
      const diffBs = Math.round(Math.abs(diff) * safeUsd);
      const verdict =
        Math.abs(diff) < 0.01
          ? `🟰 Empate frente a`
          : diff < 0
          ? `✅ <b>-${pct.toFixed(1)}% más barato</b> (-$${formatVeNum(Math.abs(diff))}/${cand.refUnit} • -${formatVeNum(diffBs, 0)} Bs) vs.`
          : `⚠️ <b>+${pct.toFixed(1)}% más caro</b> (+$${formatVeNum(diff)}/${cand.refUnit} • +${formatVeNum(diffBs, 0)} Bs) vs.`;

      lines.push(
        `   ${verdict} <b>${escapeTelegramHtml(bestMatch.exp.nombre)}</b>${provLabel}: <b>$${formatVeNum(refCost)}/${bestMatch.analysis.unitReferenceLabel}</b>`
      );

      // Show recipe impact if new option beats DB cheapest
      if (diff < -0.02 && snapshotRecipes.length > 0) {
        const fuzzyCand = cand.nameTokens.map(normalizeFuzzyToken);
        const affected = snapshotRecipes.filter((rec) =>
          (rec.ingredientes || []).some((ing) => {
            const ingWords = normalizeText(ing.nombre).split(/\s+/).filter(Boolean);
            return cand.nameTokens.some((t, idx) =>
              ingWords.some((w) => w === t || (t.length >= 4 && w.startsWith(t)) || (fuzzyCand[idx].length >= 4 && normalizeFuzzyToken(w).startsWith(fuzzyCand[idx])))
            );
          })
        );
        if (affected.length > 0) {
          lines.push(
            `   🎂 Aplica en: <i>${escapeTelegramHtml(affected.slice(0, 3).map((r) => r.nombre).join(', '))}</i>`
          );
        }
      }
    } else {
      lines.push(
        `   📌 Ref. registrada: <b>${escapeTelegramHtml(bestMatch.exp.nombre)}</b>${provLabel} a <b>$${formatVeNum(refCost)}/${bestMatch.analysis.unitReferenceLabel}</b>`
      );
    }
  }

  // Head-to-head winner when comparing 2+ options of the same item & unit
  if (candidates.length >= 2) {
    const first = candidates[0];
    const sameGroup = candidates.filter(
      (c) => c.refUnit === first.refUnit && c.nameTokens[0] === first.nameTokens[0]
    );
    if (sameGroup.length >= 2) {
      const sorted = [...sameGroup].sort((a, b) => a.unitRefUSD - b.unitRefUSD);
      const win = sorted[0];
      const lose = sorted[sorted.length - 1];
      const diff = lose.unitRefUSD - win.unitRefUSD;
      const pct = lose.unitRefUSD > 0 ? (diff / lose.unitRefUSD) * 100 : 0;
      if (diff > 0.01) {
        const winTag = `${win.presentationHint}${win.storeHint ? ` (${win.storeHint})` : ''}`;
        const loseTag = `${lose.presentationHint}${lose.storeHint ? ` (${lose.storeHint})` : ''}`;
        lines.push(
          `\n🏆 <b>Ganador entre opciones:</b> ${escapeTelegramHtml(winTag)} a <b>$${formatVeNum(win.unitRefUSD)}/${win.refUnit}</b> — ahorra <b>${pct.toFixed(1)}%</b> ($${formatVeNum(diff)}/${win.refUnit}) frente a ${escapeTelegramHtml(loseTag)}.`
        );
      }
    }
  }

  return lines.join('\n').trim();
}

function buildLocalAdvisorFallbackReply(params: {
  question: string;
  expenses: ExpenseItem[];
  recipes: Recipe[];
  snapshot: ReturnType<typeof buildAdvisorContextSnapshot>;
  isDirectFastPath?: boolean;
}): string | null {
  const { question, expenses, snapshot, isDirectFastPath = false } = params;
  const normQ = normalizeText(question);
  const safeUsd = snapshot.tasasOficialesBCV.dolarBCV_Bs;
  const safeEur = snapshot.tasasOficialesBCV.euroBCV_Bs;
  const tokens = tokenizeAdvisorQuery(question);
  const fuzzyTokens = tokens.map(normalizeFuzzyToken).filter((t) => t.length >= 3);

  // 0. Deterministic comparison engine (handles /comparar & "compara ... vs ..." directly from DB)
  const compHtml = tryDirectComparisonFallback({
    question,
    expenses,
    snapshotRecipes: snapshot.recetas,
    safeUsd,
  });
  if (compHtml) {
    return `${compHtml}\n\n<i>⚡ Comparación directa desde tus datos Canelia.</i>`;
  }

  // 1. Exchange rate query
  if (
    tokens.length === 0 &&
    /\b(tasa|bcv|dolar|euro)\b/.test(normQ)
  ) {
    return (
      `💱 <b>Tasas oficiales BCV (${escapeTelegramHtml(snapshot.fechaHoy)}):</b>\n` +
      `• <b>Dólar BCV:</b> <code>${formatVeNum(safeUsd)} Bs/$</code>\n` +
      `• <b>Euro BCV:</b> <code>${formatVeNum(safeEur)} Bs/€</code>`
    );
  }

  // 2. Monthly sales / expenses summary
  if (
    tokens.length === 0 &&
    /\b(vendi|vendido|ventas|gastado|gastos|resumen|mes)\b/.test(normQ)
  ) {
    const m = snapshot.resumenMesActual;
    return (
      `📊 <b>Resumen de ${escapeTelegramHtml(m.mes)}:</b>\n` +
      `• <b>Ventas (${m.cantidadVentas}):</b> $${formatVeNum(m.totalVentasUSD)} (<code>${formatVeNum(m.totalVentasBs, 0)} Bs</code>)\n` +
      `• <b>Gastos (${m.cantidadGastos}):</b> $${formatVeNum(m.totalGastosUSD)}`
    );
  }

  if (fuzzyTokens.length === 0) return null;

  const genericFoodWords = new Set(['torta', 'tortas', 'tarta', 'tartas', 'pie', 'pay', 'grande', 'pequena', 'bolsa', 'bandeja']);
  const specificTokens = tokens.filter((t) => !genericFoodWords.has(t));

  const tokenMatchesWords = (words: string[], rawTok: string, fuzzyTok: string): boolean => {
    for (const w of words) {
      if (w === rawTok || (rawTok.length >= 4 && w.startsWith(rawTok))) return true;
      const fw = normalizeFuzzyToken(w);
      if (fuzzyTok && (fw === fuzzyTok || (fuzzyTok.length >= 4 && fw.startsWith(fuzzyTok)))) {
        return true;
      }
    }
    return false;
  };

  const scoreText = (haystack: string): number => {
    const words = normalizeText(haystack).split(/\s+/).filter(Boolean);
    let score = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const fTok = fuzzyTokens[i];
      if (tokenMatchesWords(words, tok, fTok)) {
        score += genericFoodWords.has(tok) ? 1 : 3;
      }
    }
    return score;
  };

  // 3. Match expenses
  const expenseSearchTokens = specificTokens.length > 0 ? specificTokens : tokens;
  const expenseFuzzyTokens = expenseSearchTokens.map(normalizeFuzzyToken);
  const matchedExpenses = expenses
    .map((exp) => {
      const words = normalizeText(`${exp.nombre} ${exp.proveedor || ''} ${exp.pesoOContenido || ''}`)
        .split(/\s+/)
        .filter(Boolean);
      let score = 0;
      for (let i = 0; i < expenseSearchTokens.length; i++) {
        if (tokenMatchesWords(words, expenseSearchTokens[i], expenseFuzzyTokens[i])) {
          score += 3;
        }
      }
      return {
        exp,
        score,
        analysis: analyzeExpenseUnitCost(exp),
      };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return String(b.exp.fecha || '').localeCompare(String(a.exp.fecha || ''));
    });

  // 4. Match recipes
  const matchedRecipes = snapshot.recetas
    .map((rec) => {
      const nameScore = scoreText(rec.nombre);
      const matchedIngredients = (rec.ingredientes || []).filter((ing) => scoreText(ing.nombre) > 0);
      return {
        rec,
        nameScore,
        matchedIngredients,
      };
    })
    .filter((m) => m.nameScore > 0 || m.matchedIngredients.length > 0)
    .sort((a, b) => b.nameScore - a.nameScore || b.matchedIngredients.length - a.matchedIngredients.length);

  if (matchedExpenses.length === 0 && matchedRecipes.length === 0) {
    return null;
  }

  const maxRecipeScore = matchedRecipes.length > 0 ? matchedRecipes[0].nameScore : 0;
  const directRecipeMatches = maxRecipeScore > 0
    ? matchedRecipes.filter((m) => m.nameScore === maxRecipeScore)
    : [];
  const isSpecificRecipeQuery =
    directRecipeMatches.length > 0 &&
    tokens.some((t) => genericFoodWords.has(t) || /\b(roles|borek|galletas|quesillo|marmoleada|leches)\b/.test(t));

  // If on fast-path, only answer directly if we clearly matched expenses OR a specific recipe query
  if (isDirectFastPath && matchedExpenses.length === 0 && !isSpecificRecipeQuery) {
    return null;
  }

  // Extract requested portion slice counts like "pico en 8 o en 16", "10 pedazos"
  const requestedSliceCounts = Array.from(
    new Set(
      Array.from(normQ.matchAll(/\b(\d{1,2})\s*(?:pedazos?|porciones?)\b|\b(?:pico|divido|corto|parto)\s+(?:en\s+)?(\d{1,2})(?:\s*(?:o|y|,)\s*(?:en\s+)?(\d{1,2}))?/g))
        .flatMap((m) => [m[1], m[2], m[3]].filter(Boolean).map((n) => parseInt(n, 10)))
        .filter((n) => n >= 2 && n <= 32)
    )
  );

  // Extract custom selling price like "a $1.25" or "a 2 dolares"
  const customPriceMatch =
    question.match(/(?:a|en)\s*\$\s*(\d+(?:[.,]\d+)?)/i) ||
    question.match(/(?:a|en)\s*(\d+(?:[.,]\d+)?)\s*(?:\$|usd|dolares?|dolar)\b/i);
  const customPriceUSD = customPriceMatch?.[1]
    ? parseFloat(customPriceMatch[1].replace(',', '.'))
    : 0;

  const lines: string[] = [];

  if (matchedExpenses.length > 0 && !isSpecificRecipeQuery) {
    lines.push(`🧾 <b>Compras registradas encontradas:</b>`);
    const topExpScore = matchedExpenses[0].score;
    const topExpenses = matchedExpenses
      .filter((m) => m.score === topExpScore || matchedExpenses.length <= 3)
      .slice(0, 5);
    for (const { exp, analysis } of topExpenses) {
      const usdStr = `$${formatVeNum(exp.costoUSD)}`;
      const bsStr = `${formatVeNum(exp.costoBs, 0)} Bs`;
      const baseQty = `${exp.cantidad} ${exp.unidad}`;
      const qtyStr =
        exp.pesoOContenido && normalizeText(exp.pesoOContenido) !== normalizeText(baseQty)
          ? `${baseQty} (${exp.pesoOContenido})`
          : baseQty;
      const provStr = exp.proveedor ? ` • ${escapeTelegramHtml(exp.proveedor)}` : '';
      let unitLine = '';
      if (analysis && analysis.unitReferenceCostUSD > 0) {
        const refBs = Math.round(analysis.unitReferenceCostUSD * safeUsd);
        unitLine = `\n   ↳ Costo unitario: <b>$${formatVeNum(analysis.unitReferenceCostUSD)}/${escapeTelegramHtml(analysis.unitReferenceLabel)}</b> (~${formatVeNum(refBs, 0)} Bs BCV)`;
      }
      lines.push(
        `• <b>${escapeTelegramHtml(exp.nombre)}</b> (${escapeTelegramHtml(exp.fecha)}${provStr})\n` +
          `   Pagado: <b>${usdStr}</b> (${bsStr}) por ${escapeTelegramHtml(qtyStr)}${unitLine}`
      );
    }
  }

  const ingredientRecipeMatches = matchedRecipes.filter((m) => m.nameScore === 0 && m.matchedIngredients.length > 0);

  if (directRecipeMatches.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(`🎂 <b>${directRecipeMatches.length === 1 ? 'Receta' : 'Recetas'} encontrada${directRecipeMatches.length === 1 ? '' : 's'}:</b>`);
    for (const { rec } of directRecipeMatches.slice(0, 3)) {
      lines.push(
        `• <b>${escapeTelegramHtml(rec.nombre)}</b> (${escapeTelegramHtml(rec.rinde)})\n` +
          `   Costo producción: <b>$${formatVeNum(rec.costoTotalProduccionUSD)}</b> (${formatVeNum(rec.costoTotalBsUSD_BCV, 0)} Bs BCV)\n` +
          `   Por porción: <b>$${formatVeNum(rec.costoPorPorcionUSD)}</b> • Venta catálogo: <b>$${formatVeNum(rec.precioVentaCatalogoUSD)}</b> (Margen ${rec.margenActualPct}%)`
      );

      if (customPriceUSD > 0) {
        const units = rec.rinde.includes('unidad') ? 1 : (parseInt(rec.rinde, 10) || 1);
        const totalIngreso = customPriceUSD * units;
        const ganancia = totalIngreso - rec.costoTotalProduccionUSD;
        const margen = totalIngreso > 0 ? (ganancia / totalIngreso) * 100 : 0;
        const unitBs = Math.round(customPriceUSD * safeUsd);
        lines.push(
          `   💡 A <b>$${formatVeNum(customPriceUSD)}</b> c/u (${formatVeNum(unitBs, 0)} Bs BCV): ingreso <b>$${formatVeNum(totalIngreso)}</b> • ganancia <b>$${formatVeNum(ganancia)}</b> (<b>${margen.toFixed(1)}%</b>)`
        );
      }

      if (requestedSliceCounts.length > 0) {
        for (const n of requestedSliceCounts) {
          const preset = rec.divisionPorPedazos?.find((d) => d.pedazos === n);
          if (preset) {
            lines.push(
              `   🍰 En <b>${n} pedazos</b>: costo <b>$${formatVeNum(preset.costoPedazoUSD)}</b> • sugerido <b>$${formatVeNum(preset.precioPedazoUSD)}</b> (${formatVeNum(preset.precioPedazoBsUSD_BCV, 0)} Bs BCV, margen ${preset.margenPct}%)`
            );
          } else {
            const costoSlice = rec.costoTotalProduccionUSD / n;
            const p50 = Math.ceil((costoSlice / 0.5) * 4) / 4; // clean $0.25 step ~50% margin
            const p60 = Math.ceil((costoSlice / 0.4) * 4) / 4; // clean $0.25 step ~60% margin
            lines.push(
              `   🍰 En <b>${n} pedazos</b>: costo <b>$${formatVeNum(costoSlice)}</b> • opciones: <b>$${formatVeNum(p50)}</b> (${formatVeNum(p50 * safeUsd, 0)} Bs) o <b>$${formatVeNum(p60)}</b> (${formatVeNum(p60 * safeUsd, 0)} Bs)`
            );
          }
        }
      } else if (rec.divisionPorPedazos && rec.divisionPorPedazos.length > 0) {
        const cuts = rec.divisionPorPedazos
          .map((d) => `${d.pedazos} pedazos: costo $${formatVeNum(d.costoPedazoUSD)} / sug. $${formatVeNum(d.precioPedazoUSD)}`)
          .join(' · ');
        lines.push(`   Porciones: <i>${escapeTelegramHtml(cuts)}</i>`);
      } else if (rec.opcionesPrecio && rec.opcionesPrecio.length > 0) {
        const opts = rec.opcionesPrecio
          .map((o) => `${o.opcion} (${formatVeNum(o.precioUnitarioBsUSD_BCV, 0)} Bs, margen ${o.margenPct}%)`)
          .join(' · ');
        lines.push(`   Opciones: <i>${escapeTelegramHtml(opts)}</i>`);
      }
    }
  } else if (ingredientRecipeMatches.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push(`🥣 <b>Uso en tus recetas:</b>`);
    for (const { rec, matchedIngredients } of ingredientRecipeMatches.slice(0, 4)) {
      const ingDesc = matchedIngredients
        .map((i) => `${i.nombre}: ${i.cantidad} ${i.unidad} ($${formatVeNum(i.costoRecetaUSD)})`)
        .join(', ');
      lines.push(`• <b>${escapeTelegramHtml(rec.nombre)}</b>: ${escapeTelegramHtml(ingDesc)}`);
    }
  }

  if (lines.length === 0) return null;

  lines.push('');
  lines.push(`<i>⚡ Respuesta directa desde tus datos Canelia (Dólar BCV: ${formatVeNum(safeUsd)} Bs/$).</i>`);

  const output = lines.join('\n').trim();
  return output.length > 3950 ? `${output.slice(0, 3900)}…` : output;
}
