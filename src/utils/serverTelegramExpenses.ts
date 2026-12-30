import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  AddOn,
  ExpenseCategory,
  ExpenseItem,
  ExpenseType,
  ProductCatalogItem,
  Recipe,
  Supplier,
  TelegramExpenseDraft,
  TelegramExpenseDraftItem,
} from '../types.js';
import {
  analyzeExpenseUnitCost,
  calculateIngredientCost,
  computeRecipeEscandalloSummary,
  detectRecipeIngredientForExpense,
  normalizeText,
} from './recipeCostEngine.js';

export interface GeminiExtractedExpenseLine {
  nombre: string;
  cantidad: number;
  unidad: string;
  pesoOContenido?: string;
  monto: number;
  moneda: 'Bs' | 'USD';
  categoriaInsumo: ExpenseCategory;
  tipo: ExpenseType;
  esReposteriaSugerido: boolean;
  ingredienteSugerido?: string;
  requiereVerificarPeso?: boolean;
  notaItem?: string;
}

export interface GeminiExpenseExtractionResult {
  proveedor: string;
  fecha: string;
  metodoPago: string;
  monedaFactura: 'Bs' | 'USD';
  totalFactura?: number;
  notasGenerales?: string;
  items: GeminiExtractedExpenseLine[];
}

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface RecipeIngredientDelta {
  nombre: string;
  prevCostUSD: number;
  newCostUSD: number;
  deltaUSD: number;
  expenseName?: string;
}

export interface RecipeChangeSummary {
  id: string;
  nombre: string;
  prevCostUSD: number;
  newCostUSD: number;
  prevMarginPct: number;
  newMarginPct: number;
  matchedIngredients: string[];
  ingredientDeltas?: RecipeIngredientDelta[];
}

const VALID_EXPENSE_TYPES: ExpenseType[] = ['reabastecimiento', 'inversion', 'operativo'];
const VALID_CATEGORIES: ExpenseCategory[] = [
  'ingredientes',
  'empaques',
  'decoracion',
  'equipamiento',
  'servicios',
  'otro',
];
const VALID_PAYMENT_METHODS = ['pagomovil', 'efectivo_bs', 'punto', 'efectivo_usd', 'transferencia'];

const usdRateCache = new Map<string, { rate: number; source: string; fetchedAt: number }>();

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

export function generateShortDraftId(): string {
  const ts = Date.now().toString(36).slice(-5);
  const rand = Math.random().toString(36).slice(2, 6);
  return `d_${ts}${rand}`;
}

export function escapeTelegramHtml(text: string): string {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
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

function withExpenseTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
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
 * Detecta si un mensaje de Telegram busca ANOTAR/GUARDAR un precio observado de proveedor
 * (sin realizar compra ni registrarlo como gasto de la empresa).
 */
export function isPriceWatchTelegramMessage(
  text: string,
  options?: { isPhotoCaption?: boolean }
): boolean {
  const raw = (text || '').trim();
  if (!raw) return false;
  if (/^\/(?:anotar_?producto|anotarprecio|anotar_precio|guardarprecio|subirprecio|precioprov)(?:@\w+)?\b/i.test(raw)) {
    return true;
  }

  const norm = normalizeText(raw);
  if (!norm) return false;

  // Ignorar preguntas tipo "¿cómo se anota un precio?"
  if (/\bcomo\s+(?:se\s+)?(?:registra|anota|guarda|sube|carga|hace)\b/.test(norm)) {
    return false;
  }

  const hasNonPurchasePhrase =
    /\b(sin\s+comprar(?:l[oa]s?)?|no\s+(?:l[oa]s?\s+)?compre|no\s+estoy\s+comprando|no\s+es\s+(?:una\s+)?compra|no\s+es\s+(?:un\s+)?gasto|sin\s+gastar|solo\s+(?:para\s+)?anotar|solo\s+precio|solo\s+referencia|para\s+tener\s+el\s+precio)\b/.test(
      norm
    );

  const cleanedNorm = norm.replace(
    /\b(?:sin\s+comprar(?:l[oa]s?)?|no\s+(?:l[oa]s?\s+)?compre|no\s+estoy\s+comprando|no\s+es\s+(?:una\s+)?compra|no\s+es\s+(?:un\s+)?gasto|sin\s+gastar)\b/g,
    ' '
  );

  const hasRealSpendOrSaleWord =
    /\b(gaste|gasto|compre|compra|pague|factura|recibo|boleta|ticket|venta|ventas|pedido|pedidos|encargo|vendi|vendio|vendimos)\b/.test(
      cleanedNorm
    );

  const hasAnnotateVerb =
    /\b(anota|anotar|anotame|anoteme|apunta|apuntar|apuntame|guarda|guardar|guardame|sube|subir|subeme|registra|registrar|registrame)\b/.test(
      norm
    );

  if (/^\/anotar(?:@\w+)?\b/i.test(raw) && !hasRealSpendOrSaleWord) {
    return true;
  }

  // En foto+caption, basta con "anotar <proveedor>" (o "anotar") siempre que no diga gasto/compra/factura/venta
  if (options?.isPhotoCaption && (hasAnnotateVerb || hasNonPurchasePhrase) && !hasRealSpendOrSaleWord) {
    return true;
  }

  const hasPriceKeyword = /\b(?:este\s+|un\s+|el\s+|ese\s+)?precios?\b/.test(norm);
  const hasStoreOrPriceSignal =
    /\b(?:en\s+[a-z0-9]{2,}|proveedor|supermercado|abasto|bodegon|esta\s+(?:a|en)\s+\$?\d|vale\s+\$?\d|cuesta\s+\$?\d|\d+(?:[.,]\d+)?\s*(?:bs|bolivares|usd|dolares|\$))\b/.test(
      norm
    ) || /\$\s*\d+/.test(raw);

  if (hasNonPurchasePhrase && (hasAnnotateVerb || hasPriceKeyword || hasStoreOrPriceSignal)) {
    return true;
  }
  if (hasAnnotateVerb && hasPriceKeyword && !hasRealSpendOrSaleWord) {
    return true;
  }
  if (hasAnnotateVerb && hasStoreOrPriceSignal && !hasRealSpendOrSaleWord) {
    return true;
  }
  return false;
}

/**
 * Detects multi-line culinary ingredient lists (e.g. "Bizcocho\n3 huevos\n240g de azucar\n2 tazas de leche...")
 * even when the user does not write the word "presupuesto", while rejecting receipts/expenses with money totals.
 */
export function looksLikeRecipeIngredientList(text: string): boolean {
  const raw = (text || '').trim();
  if (!raw) return false;
  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);
  if (lines.length < 2) return false;

  const normAll = normalizeText(raw);
  // Reject texts that clearly contain prices, currency amounts, payment methods, or explicit spend/sale actions
  if (
    /\$\s*\d|\d+(?:[.,]\d+)?\s*(?:bs|bolivares|usd|dolares?|dolar|\$|eur|euros?)\b/i.test(raw) ||
    /\b(gaste|gasto|compre|compra|pague|pagamos|pago\s*movil|debito|credito|transferencia|factura|recibo|ticket|boleta|nota\s+de\s+entrega|total\s*:|subtotal|iva|vendi|vendio|vendimos|me\s+pidio|me\s+encargo|entro\s+un\s+pedido)\b/.test(
      normAll
    )
  ) {
    return false;
  }

  const unitRe =
    /^(?:\d+(?:[.,]\d+)?(?:\s*\/\s*\d+(?:[.,]\d+)?)?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|medio|media)\s*(?:kg|kilos?|kilogramos?|g|gr|gramos?|ml|mililitros?|l|lt|litros?|cc|cdtas?|cditas?|cucharaditas?|cdas?|cucharadas?|tazas?|latas?|potes?|frascos?|sobres?|barras?|huevos?|pizcas?|rodajas?)\b\s*(?:de\s+)?[a-z]/i;
  const containerStartRe =
    /^(?:latas?|potes?|frascos?|sobres?|barras?|tazas?|cucharadas?|cdas?|cucharaditas?|cdtas?|cditas?)\s+(?:de\s+)?[a-z]/i;
  const bareDeQtyRe =
    /^(?:\d+(?:[.,]\d+)?(?:\s*\/\s*\d+(?:[.,]\d+)?)?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|medio|media)\s+de\s+[a-z]/i;
  const countableKitchenRe =
    /^(?:\d+|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce)\s+(?:huevos?|yemas?|claras?|limon(?:es)?|naranjas?|manzanas?|pinas?|fresas?)\b/i;

  let quantifiedLines = 0;
  let hasCulinaryUnitOrSection =
    /\b(bizcocho|quesillo|nevado|merengue|relleno|betun|frosting|ganache|crema\s+pastelera|para\s+mojar|ingredientes?|torta|tarta|ponque|marquesa)\b/.test(
      normAll
    );

  for (const line of lines) {
    const cleanLine = line.replace(/^[-•*]\s*/, '').trim();
    const normLine = normalizeText(cleanLine);
    if (!normLine) continue;

    if (
      containerStartRe.test(normLine) ||
      unitRe.test(normLine)
    ) {
      quantifiedLines += 1;
      hasCulinaryUnitOrSection = true;
    } else if (bareDeQtyRe.test(normLine) || countableKitchenRe.test(normLine)) {
      quantifiedLines += 1;
    }
  }

  return quantifiedLines >= 2 && (hasCulinaryUnitOrSection || quantifiedLines >= 3);
}

/**
 * Classifies incoming Telegram text/transcript as 'expense', 'sale', 'query', or 'ambiguous'.
 */
export function classifyTelegramMessageIntent(
  text: string,
  activeAddOnNames: string[] = [],
  hasRecentContext: boolean = false
): 'expense' | 'sale' | 'query' | 'ambiguous' {
  const raw = (text || '').trim();
  if (!raw) return 'ambiguous';

  if (isPriceWatchTelegramMessage(raw)) {
    return 'query';
  }
  if (/^\/(?:gasto|gastos|compra|compras|factura)\b/i.test(raw)) {
    return 'expense';
  }
  if (/^\/(?:pedido|pedidos|venta|ventas)\b/i.test(raw)) {
    return 'sale';
  }
  if (/^\/(?:consulta|pregunta|precio|precios|costo|costos|margen|margenes|tasa|bcv|comparar|compara|comparativa|presupuesto|presupuestar|cotizar|cotizacion|ayuda|start)\b/i.test(raw)) {
    return 'query';
  }

  const norm = normalizeText(raw);
  const hasQuestionMark = raw.includes('?') || raw.includes('¿');
  const isHowToQuestion = /\bcomo\s+(?:se\s+)?(?:registra|anota|guarda|carga|hace)\b/.test(norm);

  const isExplicitSaleLog =
    !isHowToQuestion &&
    !hasQuestionMark &&
    !/\b(?:cuant[oa]s?|quien(?:es)?)\b/.test(norm) &&
    (/\b(entro\s+un\s+pedido|me\s+pidio|me\s+encargo|me\s+compro|me\s+compraron|vendimos|vendi\s+\d*\s*\w+|vendio\s+\d*\s*\w+)\b/.test(
      norm
    ) ||
      /\b(?:registra|registrar|registrame|anota|anotar|anotame|guarda|guardar|guardame|agrega|agregar|ingresa|ingresar|carga|cargar|mete|meter)\s+(?:esta\s+|este\s+|la\s+|el\s+|una?\s+|un\s+)?(?:venta|pedido|encargo)\b/.test(
        norm
      ) ||
      /^(?:venta|pedido|encargo)\s+de\b/.test(norm));

  const isExplicitExpenseLog =
    !isHowToQuestion &&
    !hasQuestionMark &&
    (/\b(gaste\s+\d|compre\s+\d|pague\s+\d)\b/.test(norm) ||
      /\b(?:registra|registrar|registrame|anota|anotar|anotame|guarda|guardar|guardame|agrega|agregar|ingresa|ingresar|carga|cargar|mete|meter)\s+(?:esta\s+|este\s+|la\s+|el\s+|una?\s+|un\s+)?(?:gasto|compra|factura|boleta|recibo)\b/.test(
        norm
      ));

  const isExplicitTransactionLog = isExplicitSaleLog || isExplicitExpenseLog;

  const queryStrongPatterns = [
    /\b(compara|comparar|comparame|comparacion|comparativa)\b/,
    /\bprecios?\s+(?:tengo|anotados?|guardados?|observados?|en)\b/,
    /\b(que\s+precios?|cuales\s+precios?)\b/,
    /\b(historial(?:\s+completo)?\s+(?:de\s+)?(?:compras?|precios?)|meses?\s+anteriores?|que\s+dia\s+(?:l[oa]s?\s+)?compre|cuando\s+(?:y\s+donde\s+)?(?:l[oa]s?\s+)?compre|a\s+que\s+precio\s+(?:l[oa]s?\s+)?compre)\b/,
    /\b(presupuesto|presupuestar|presupuestame|cotizacion|cotizar|cotizame)\b/,
    /\b(nueva\s+receta|crear\s+receta|agregar\s+receta|guardar\s+receta|armar\s+receta)\b/,
    /\b(me\s+deben|quien(?:es)?\s+me\s+deben|deudores|fiados?|cuentas?\s+por\s+cobrar)\b/,
    /\b(tendencias?|mas\s+rentable|menos\s+rentable|rentabilidad|deja\s+mas\s+ganancia|dejan\s+mas\s+ganancia|(?:a?\s*donde|adonde)\s+se\s+va\s+(?:la\s+plata|el\s+dinero)|analisis\s+del?\s+negocio|top\s+(?:productos|tortas|ventas)|productos?\s+mas\s+vendidos?)\b/,
    /\b(estoy\s+en\s+el\s+super|la\s+compro|lo\s+compro|me\s+conviene|vale\s+la\s+pena\s+comprar)\b/,
    /\b(?:torta|tarta|receta|ponque|quesillo|marquesa)\b[^.!?\n]*\blleva\b\s+[^.!?\n]*\d+\s*(?:g|gr|gramos?|kg|ml|l|litros?|huevos?|u)\b/,
    /\b(sale\s+mejor|sale\s+mas\s+barato|es\s+mas\s+barat[oa]|cuesta\s+menos|cual\s+(?:conviene|es\s+mejor)|cuales?\s+(?:convienen|son\s+mejores)|mejor\s+precio|mejores\s+precios|donde\s+(?:es|sale|esta)\s+mas\s+barat[oa]|donde\s+(?:compro|compre|comprar|conviene|consigo|venden|se\s+consigue))\b/,
    /\bcomo\s+(?:estuvo|esta|salio|anda|va)\s+(?:el\s+)?(?:precio|costo|valor)\b/,
    /\b(vs\.?|versus|contra\s+(?:los?\s+)?(?:gastos?|insumos?|recetas?|proveedores?|precios?))\b/,
    /\b(en cuanto|a cuanto|a como|cuanto)\s+(puedo|debo|deberia|se puede|seria|vendo|vender|cobrar|poner|sale|salio|cuesta|costo|esta|estaba)\b/,
    /\bcuanto\s+(?:me\s+|nos\s+|se\s+)?(cuesta|costo|sale|salio|vale|valio|gano|ganaria|deberia|puedo\s+cobrar|seria|es\s+el\s+costo|es\s+el\s+precio|es\s+la\s+tasa|vendi|vendimos|se\s+vendio|he\s+vendido|gaste|gastamos|he\s+gastado|llevo|llevamos|deben|me\s+ahorro|ahorro)\b/,
    /\bcuantas?\s+(ventas|pedidos|gastos|recetas|porciones|pedazos)\b/,
    /\b(que|cual|cuales)\s+(?:(?:es|era|esta|fue|tiene|hay|sale)\s+)?(?:(?:el|la|los|las|un|una)\s+)?(precio|precios|margen|margenes|ganancia|costo|costos|valor|tasa|ingredientes|insumos|productos)\b/,
    /\b(?:el\s+|la\s+|los\s+|las\s+)?(costo|costos|precio|precios|valor|margen|margenes|ganancia|rentabilidad|rendimiento|receta|ingredientes)\s+(?:de|del|para)\s+[a-z0-9]/,
    /\b(dime|calcula|calculame|indicame|muestrame|pasame|dame|revisame|explicame|hazme|arma|armame|preparame|listame|recomiendame|sugiereme)\b/,
    /\b(lista\s+de\s+(?:ingredientes|insumos|compras)|que\s+(?:lleva|necesito|ingredientes\s+lleva)|comparar\s+precios|ver\s+la\s+diferencia|ir\s+al\s+supermercado|voy\s+a\s+un\s+supermercado)\b/,
    /\bsi\s+(la|lo|los|las)?\s*(pico|divido|corto|parto|vendo)\s+(en|a)\s+\d+/,
    /\b(precio\s+sugerido|precio\s+ideal|margen\s+de\s+ganancia|tasa\s+bcv|dolar\s+bcv|euro\s+bcv|a\s+bcv\s+hoy)\b/,
    /^(?:y\s+)?(en\s+bolivares|a\s+bcv|en\s+dolares|si\s+la\s+pico|si\s+lo\s+pico|si\s+vendo|por\s+pedazo|entera|y\s+a\s+\d)/,
    /\b(como\s+guardo|como\s+registro|como\s+(?:se\s+)?registra|puedo\s+preguntarte|que\s+puedes\s+hacer)\b/,
  ];

  const looksLikePurchaseReportWithMoney =
    /\b(gaste|compre|pague)\b/.test(norm) &&
    (/\b\d+(?:[.,]\d+)?\s*(?:bs|bolivares|dolares|dolar|usd|\$|mil)\b/.test(norm) || /\$\s*\d+/.test(raw));

  if (
    !isExplicitTransactionLog &&
    !looksLikePurchaseReportWithMoney &&
    (queryStrongPatterns.some((pat) => pat.test(norm)) || looksLikeRecipeIngredientList(raw))
  ) {
    return 'query';
  }

  const hasMoneyBeforeFollowUp =
    /\b\d+(?:[.,]\d+)?\s*(?:bs|bolivares|dolares|dolar|usd|\$|mil)\b/.test(norm) ||
    /\$\s*\d+/.test(raw);
  if (
    hasRecentContext &&
    !isExplicitTransactionLog &&
    !hasMoneyBeforeFollowUp &&
    (/^(?:y\s+|pero\s+|entonces\s+|o\s+(?:si\s+)?|y\s+si\s+|con\s+|sin\s+|tambien\s+)/.test(norm) ||
      (!/\b(gaste|gasto|compre|compra|pague|factura|recibo|ticket|boleta|pedido|encargo|vendi|vendio|anota|anotar|registra|registrar)\b/.test(norm) &&
        norm.split(/\s+/).length <= 5))
  ) {
    return 'query';
  }

  if (hasQuestionMark && !isExplicitTransactionLog) {
    return 'query';
  }

  // Strip dynamic active add-on phrases before checking expense keywords so ordering a cake
  // with an add-on named like an ingredient doesn't trigger expense classification.
  let normForExpenseCheck = norm;
  for (const addonName of activeAddOnNames) {
    const normAddon = normalizeText(addonName);
    if (normAddon && normForExpenseCheck.includes(normAddon)) {
      normForExpenseCheck = normForExpenseCheck.split(normAddon).join(' ').replace(/\s+/g, ' ').trim();
    }
  }

  const expenseStrongPatterns = [
    /\b(gaste|gasto|compre|compra|pague|factura|recibo|ticket|boleta|nota de entrega)\b/,
    /\b(supermercado|canta claro|de candido|mundo dulce|makro|farmatodo|automercado|distribuidora|abasto|bodegon)\b/,
    /\b(insumo|insumos|ingrediente|ingredientes|reabastecimiento|materia prima|equipamiento|bombona|gas comunal)\b/,
    /\b(harina|huevos?|huevo|leche|azucar|mantequilla|margarina|levadura|vainilla|polvo de hornear|cacao|aceite|nueces|nuez|canela|sal|colorante|vinagre|maicena|bicarbonato|esencia|bolsas?|domos?|envases?|cajas?|moldes?|espatula|batidora)\b/,
    /\b(carton|cartones|bulto|bultos|saco|sacos|paquete|paquetes|litro|litros|kilo|kilos|gramos?)\b/,
  ];

  const saleStrongPatterns = [
    /\b(pedido|encargo|venta|vendi|vendio|vendimos|entro un pedido|me pidio|me encargo|me compro|me compraron|cliente)\b/,
    /\b(torta|tortas|tarta|tartas|pie|pay|ponque|quesillo|marquesa|cheesecake|brownie|alfajor|cupcake|cupcakes|roles?|borek|galletas?|porcion|porciones|rebanada)\b/,
    /\b(cumpleanos|aniversario|bautizo|delivery|domicilio|retiro en tienda|para llevar)\b/,
    /\b(grande|mediana|pequena|cuarto|medio kilo|1\s*kg)\b/,
  ];

  let expenseScore = isExplicitExpenseLog ? 4 : 0;
  for (const pat of expenseStrongPatterns) {
    if (pat.test(normForExpenseCheck)) expenseScore += 2;
  }
  if (/\b(en|de)\s+[a-z\s]+\s+(?:por\s+)?pago\s*movil\b/.test(norm) && !/\b(torta|tarta|pie)\b/.test(norm)) {
    expenseScore += 1;
  }

  let saleScore = isExplicitSaleLog ? 4 : 0;
  for (const pat of saleStrongPatterns) {
    if (pat.test(norm)) saleScore += 2;
  }
  if (activeAddOnNames.some((n) => {
    const normAddon = normalizeText(n);
    return Boolean(normAddon && norm.includes(normAddon));
  }) && /\b(torta|tortas|tarta|tartas|pie|pay|quesillo|marquesa|galletas?|roles?|borek|porcion)\b/.test(norm)) {
    saleScore += 2;
  }

  const nonClientWords = new Set([
    'roles', 'rol', 'torta', 'tortas', 'tarta', 'tartas', 'pie', 'pay', 'galletas', 'galleta',
    'borek', 'quesillo', 'bazar', 'evento', 'hacer', 'preparar', 'vender', 'comparar', 'comprar',
    'hoy', 'manana', 'ayer', 'llevar', 'regalar', 'picar', 'dividir', 'reposteria',
  ]);
  const paraMatch = norm.match(/\bpara\s+([a-z]{3,})\b/);
  const hasRealClientPhrase =
    Boolean(paraMatch && !nonClientWords.has(paraMatch[1])) ||
    /\bcliente\s+[a-z]{2,}\b/.test(norm);
  if (hasRealClientPhrase && /\b(torta|tarta|pie|pay|quesillo|galletas?|roles?|borek|porcion|venta|pedido)\b/.test(norm)) {
    saleScore += 2;
  }

  const hasMoney =
    /\b\d+(?:[.,]\d+)?\s*(?:bs|bolivares|dolares|dolar|usd|\$|mil)\b/.test(norm) ||
    /\$\s*\d+/.test(raw);
  const hasOrderOpening =
    /^(?:una?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|\d+)\s+(?:tortas?|tartas?|pies?|pays?|quesillos?|marquesas?|galletas?|roles?|borek)\b/.test(norm);
  const hasExplicitSaleAction =
    isExplicitSaleLog ||
    hasOrderOpening ||
    /\b(pedido|encargo|venta|vendi|vendio|vendimos|entro un pedido|me pidio|me encargo|delivery|retiro en tienda)\b/.test(
      norm
    );

  if (isExplicitSaleLog && !isExplicitExpenseLog) {
    return 'sale';
  }
  if (isExplicitExpenseLog && !isExplicitSaleLog) {
    return 'expense';
  }

  if (saleScore > 0 && expenseScore === 0) {
    // Only auto-register a sale when there is actual sale intent (order verb, order opening, money, or explicit client)
    if (hasExplicitSaleAction || hasMoney || hasRealClientPhrase) {
      return 'sale';
    }
    return 'ambiguous';
  }
  if (expenseScore > 0 && saleScore === 0) {
    return 'expense';
  }
  if (expenseScore >= saleScore + 2) {
    return 'expense';
  }
  if (saleScore >= expenseScore + 2 && (hasExplicitSaleAction || hasMoney || hasRealClientPhrase)) {
    return 'sale';
  }

  if (expenseScore > 0 && saleScore > 0) {
    return 'ambiguous';
  }

  if (hasMoney) {
    return 'ambiguous';
  }

  // Conversational messages without money/order details route to Q&A advisor
  return 'query';
}

/**
 * Fetches official BCV USD (Dólar BCV) exchange rate for a YYYY-MM-DD date.
 */
export async function fetchBcvUsdRateForDateServer(
  dateStr: string,
  fallbackRate: number = 926.36
): Promise<{ rate: number; source: string }> {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getCaracasTodayDate();
  const cached = usdRateCache.get(cleanDate);
  if (cached && Date.now() - cached.fetchedAt < 30 * 60 * 1000 && cached.rate > 0) {
    return { rate: cached.rate, source: cached.source };
  }

  const today = getCaracasTodayDate();
  const [yearStr, monthStr, dayStr] = cleanDate.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);

  // 1. If today, check current.json and exchange-rate (skip redundant historical calls)
  if (cleanDate === today) {
    try {
      const res = await fetch('https://rates.dolarvzla.com/bcv/current.json', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const data: any = await res.json();
        const usd = Number(data?.current?.usd || data?.usd || 0);
        if (usd > 0) {
          const val = { rate: Number(usd.toFixed(2)), source: 'BCV Dólar (hoy)' };
          usdRateCache.set(cleanDate, { ...val, fetchedAt: Date.now() });
          return val;
        }
      }
    } catch {}
  } else {
    // 2. Day-specific historical endpoint (only needed for past dates)
    try {
      const res = await fetch(`https://rates.dolarvzla.com/bcv/${year}/${month}/${day}.json`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const data: any = await res.json();
        const usd = Number(data?.usd || data?.current?.usd || 0);
        if (usd > 0) {
          const val = { rate: Number(usd.toFixed(2)), source: `BCV Dólar (${cleanDate})` };
          usdRateCache.set(cleanDate, { ...val, fetchedAt: Date.now() });
          return val;
        }
      }
    } catch {}

    // 3. Monthly list fallback (weekends/holidays)
    try {
      const res = await fetch(`https://rates.dolarvzla.com/bcv/${year}/${month}/list.json`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const listData: any = await res.json();
        if (Array.isArray(listData) && listData.length > 0) {
          const targetMs = new Date(`${cleanDate}T12:00:00Z`).getTime();
          let best: any = null;
          let bestDiff = Infinity;
          for (const item of listData) {
            const d = item.date || item.fecha;
            if (!d) continue;
            if (d === cleanDate) {
              best = item;
              break;
            }
            const diff = targetMs - new Date(`${d}T12:00:00Z`).getTime();
            if (diff >= 0 && diff < bestDiff) {
              bestDiff = diff;
              best = item;
            }
          }
          const usd = Number(best?.usd || best?.current?.usd || 0);
          if (usd > 0) {
            const val = {
              rate: Number(usd.toFixed(2)),
              source: `BCV Dólar (${best.date || cleanDate})`,
            };
            usdRateCache.set(cleanDate, { ...val, fetchedAt: Date.now() });
            return val;
          }
        }
      }
    } catch {}
  }

  // 4. Current API fallback
  try {
    const res = await fetch('https://api.dolarvzla.com/public/exchange-rate', {
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const json: any = await res.json();
      const usd = Number(json?.current?.usd || json?.usd || 0);
      if (usd > 0) {
        const val = { rate: Number(usd.toFixed(2)), source: 'BCV Dólar vigente' };
        usdRateCache.set(cleanDate, { ...val, fetchedAt: Date.now() });
        return val;
      }
    }
  } catch {}

  return {
    rate: fallbackRate > 0 ? Number(fallbackRate.toFixed(2)) : 926.36,
    source: 'Tasa de respaldo',
  };
}

/**
 * Downloads a Telegram photo or document image into base64 on the server.
 */
export async function downloadTelegramImageAsBase64(
  token: string,
  fileId: string,
  fallbackMime: string = 'image/jpeg'
): Promise<{ base64: string; mimeType: string }> {
  const fileInfoRes = await fetch(
    `https://api.telegram.org/bot${token.trim()}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { signal: AbortSignal.timeout(15000) }
  );
  const fileInfo: any = await fileInfoRes.json();
  if (!fileInfo.ok || !fileInfo.result?.file_path) {
    throw new Error(fileInfo.description || 'No se pudo localizar la imagen en Telegram');
  }

  const filePath: string = fileInfo.result.file_path;
  const imgRes = await fetch(`https://api.telegram.org/file/bot${token.trim()}/${filePath}`, {
    signal: AbortSignal.timeout(25000),
  });
  if (!imgRes.ok) {
    throw new Error(`No se pudo descargar la imagen (${imgRes.status})`);
  }

  const buf = Buffer.from(await imgRes.arrayBuffer());
  const lower = filePath.toLowerCase();
  const mimeType = lower.endsWith('.png')
    ? 'image/png'
    : lower.endsWith('.webp')
    ? 'image/webp'
    : fallbackMime || 'image/jpeg';

  return {
    base64: buf.toString('base64'),
    mimeType,
  };
}

function cleanJsonText(rawText: string): string {
  const trimmed = (rawText || '').trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return trimmed;
}

export function normalizeExpenseCurrencyTag(raw?: string): 'Bs' | 'USD' | undefined {
  const s = String(raw || '').toUpperCase().trim();
  if (!s) return undefined;
  if (/\b(?:BS\.?[DFSV]?|BSD|BSS|BSF|VES|VEF|BOLIVAR(?:ES)?)\b/.test(s)) {
    return 'Bs';
  }
  if (/(?:^|\b)(?:USD|REF\.?|DOLAR(?:ES)?|DIVISAS?|R\.?)(?:\b|$)|\$/.test(s)) {
    return 'USD';
  }
  return undefined;
}

/**
 * Uses Gemini (gemini-4-hydrogen) server-side with strict Type JSON schema
 * to extract purchase items from receipt photos, voice transcripts, or text.
 */
export async function extractExpensesWithGemini(params: {
  imageBase64?: string;
  mimeType?: string;
  text?: string;
  caption?: string;
  knownIngredients: string[];
  knownSuppliers: Supplier[];
  todayDate: string;
}): Promise<GeminiExpenseExtractionResult> {
  const {
    imageBase64,
    mimeType,
    text,
    caption,
    knownIngredients,
    knownSuppliers,
    todayDate,
  } = params;

  const supplierListStr = knownSuppliers
    .map((s) => s.nombre)
    .filter(Boolean)
    .slice(0, 30)
    .join(', ');

  const ingredientListStr = knownIngredients.slice(0, 45).join(', ');

  const systemInstruction = `Eres el asistente contable experto de "Canelia", una repostería artesanal en Venezuela.
Tu trabajo es analizar fotos de facturas/tickets venezolanos, notas de voz transcritas o mensajes de gasto y devolver un JSON exacto con cada artículo comprado.

Reglas estrictas:
1. FECHA: Fecha de hoy en Venezuela es ${todayDate}. Si la factura muestra fecha o el usuario dice "ayer", normalízala a YYYY-MM-DD. Si no hay fecha visible, usa ${todayDate}.
2. PROVEEDOR: Si la usuaria escribió un comentario/caption en la imagen o mensaje, úsalo como fuente PRIORITARIA para identificar el proveedor. Si coincide o es similar a alguno de los proveedores registrados [${supplierListStr || 'ninguno'}], usa ese nombre exacto registrado. Si no aparece proveedor ni en el caption ni en la factura, escribe "Sin proveedor".
3. MÉTODO DE PAGO: Elige uno de: 'pagomovil', 'efectivo_bs', 'punto', 'efectivo_usd', 'transferencia'. Si el ticket o mensaje dice débito/tarjeta/biopago usa 'punto'; si dice pago móvil usa 'pagomovil'; si no se indica usa 'pagomovil'.
4. MONTOS Y MONEDA (VENEZUELA):
   - En Venezuela las facturas suelen usar punto para miles y coma para decimales (ej. "1.682,00" = 1682, "5.915,00" = 5915, "841,00" = 841). Extrae el monto TOTAL pagado por esa línea (si compró 2 unidades a 841 Bs c/u, cantidad=2 y monto=1682).
   - Si un precio o total dice **"Ref"**, **"REF"**, **"Ref."**, **"R."**, **"Divisa"** o **"$"** (aunque no tenga "$"), es **USD** ("moneda": "USD").
   - Si un precio o total dice **"Bs"**, **"Bs."**, **"Bs.D"**, **"Bs.S"** o **"VES"**, son **Bolívares** ("moneda": "Bs"), que el sistema dividirá automáticamente entre la tasa BCV del día.
   - Si muestra ambos (REF y Bs), usa "Bs" cuando sea un ticket pagado en Bs (pago móvil/punto) o "USD" si la nota/factura está emitida en dólares/REF.
5. NOMBRE CORTO, CANTIDAD Y UNIDAD:
   - En "nombre", escribe SOLO un nombre corto, limpio y directo (ej. "Harina Mary Todo Uso", "Huevos Tipo A El Tunal", "Leche San Simón"). NO incluyas códigos de barras, precios, descripciones largas ni textos de relleno del ticket.
   - Usa "unidad" en ['kg', 'g', 'litros', 'ml', 'unidades', 'paquete', 'carton30', 'bulto', 'pieza'].
   - REGLA PARA PRODUCTOS EMPAQUETADOS EN TICKETS (CRÍTICA): si la factura dice "Unidades" o muestra un empaque con peso fijo (ej. "3,000 MAJAGUAS AZUCAR BLANCA 1KG · 3,000 Unidades x 940,55", "2,000 HARINA LEUDANTE 900GR · 2,000 Unidades", "2,000 LECHE EN POLVO 380 GR"), usa SIEMPRE cantidad=3, unidad="unidades", pesoOContenido="1 kg" (o cantidad=2, unidad="unidades", pesoOContenido="900 g"). NUNCA pongas unidad="kg" para empaques de 1 kg contados por unidad; reserva unidad="kg" o "g" solo para compras a granel/pesadas en balanza.
   - REGLA PARA HUEVOS (CRÍTICA): NUNCA pongas cantidad=30 junto con unidad="carton30" (eso significaría 30 cartones). Si compró 1 cartón de 30 huevos, usa cantidad=30 y unidad="unidades" con pesoOContenido="cartón (30 unidades)" (o bien cantidad=1 y unidad="carton30"). Si compró medio cartón, usa cantidad=15 y unidad="unidades" con pesoOContenido="medio cartón (15 u)". Si compró 12 huevos, usa cantidad=12 y unidad="unidades".
   - Extrae SIEMPRE el contenido neto en "pesoOContenido" cuando se vea en la factura o se indique (ej. "900 g", "380 g", "1 kg", "1 L", "cartón (30 unidades)").
   - Deja "notaItem" y "notasGenerales" vacíos a menos que exista un dato crítico (ej. "Sin IVA").
   - Si es un ingrediente cuyo peso/volumen exacto NO se distingue y hace falta confirmarlo, pon requiereVerificarPeso = true.
6. CLASIFICACIÓN REPOSTERÍA VS COMPRA PERSONAL (esReposteriaSugerido):
   - Marca esReposteriaSugerido = true para insumos, ingredientes, empaques, decoración o utensilios de repostería.
   - Marca esReposteriaSugerido = false para artículos personales o del hogar no ligados al negocio (jabón de baño, detergente, champú, carne, pollo, refresco, papel higiénico, etc.).
   - NUNCA omitas artículos visibles en la factura: inclúyelos todos para que la usuaria los marque o desmarque en Telegram.
7. VINCULACIÓN AL RECETARIO (ingredienteSugerido): SOLO si categoriaInsumo === 'ingredientes', sugiere el nombre más cercano de: [${ingredientListStr || 'Harina de trigo todo uso, Azúcar blanca, Huevos, Mantequilla sin sal, Leche líquida completa, Esencia de vainilla negra, Aceite vegetal'}]. Si es empaque (caja, domo, bolsa, base de cartón, acetato, servilleta), decoración, equipamiento o servicio, deja ingredienteSugerido VACÍO ("").`;

  const parts: any[] = [];
  if (imageBase64) {
    parts.push({
      inlineData: {
        mimeType: mimeType || 'image/jpeg',
        data: imageBase64,
      },
    });
  }

  const promptLines: string[] = [];
  if (imageBase64) {
    promptLines.push('Analiza esta foto de factura o ticket de compra y extrae todos los artículos, comercio, fecha, método de pago y montos.');
  } else {
    promptLines.push('Analiza este mensaje de compra/gasto y extrae todos los artículos, comercio, fecha, método de pago y montos.');
  }
  if (caption && caption.trim()) {
    promptLines.push(`Caption/comentario de la usuaria (PRIORIDAD para proveedor/datos): "${caption.trim()}"`);
  }
  if (text && text.trim()) {
    promptLines.push(`Mensaje / transcripción: "${text.trim()}"`);
  }

  parts.push({ text: promptLines.join('\n') });

  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Clave de Gemini API no configurada en el servidor');
  }

  const ai = getAI();
  const baseExpenseSchemaConfig = {
    systemInstruction,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        proveedor: { type: Type.STRING, description: 'Nombre del comercio o proveedor, o "Sin proveedor".' },
        fecha: { type: Type.STRING, description: 'Fecha de compra en formato YYYY-MM-DD.' },
        metodoPago: { type: Type.STRING, description: 'pagomovil | efectivo_bs | punto | efectivo_usd | transferencia' },
        monedaFactura: { type: Type.STRING, description: 'USD (incluye REF/Ref./$) o Bs (para Bs/Bs.D/Bs.S/VES)' },
        totalFactura: { type: Type.NUMBER, description: 'Total impreso o mencionado en la compra.' },
        notasGenerales: { type: Type.STRING, description: 'Vacío salvo observación muy breve e indispensable.' },
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nombre: { type: Type.STRING, description: 'Nombre corto y limpio del producto (ej. Harina Mary Todo Uso).' },
              cantidad: { type: Type.NUMBER, description: 'Cantidad comprada (ej. 1, 2, 30).' },
              unidad: { type: Type.STRING, description: 'kg | g | litros | ml | unidades | paquete | carton30 | bulto | pieza' },
              pesoOContenido: { type: Type.STRING, description: 'Presentación o peso por unidad, ej: 900 g, 1 L, cartón (30 unidades).' },
              monto: { type: Type.NUMBER, description: 'Monto total pagado por este renglón.' },
              moneda: { type: Type.STRING, description: 'USD (para $, USD o REF/Ref.) o Bs (para Bs/Bs.D/Bs.S/VES)' },
              categoriaInsumo: { type: Type.STRING, description: 'ingredientes | empaques | decoracion | equipamiento | servicios | otro' },
              tipo: { type: Type.STRING, description: 'reabastecimiento | inversion | operativo' },
              esReposteriaSugerido: { type: Type.BOOLEAN, description: 'true si es insumo o artículo de repostería, false si es compra personal.' },
              ingredienteSugerido: { type: Type.STRING, description: 'Ingrediente del recetario más cercano si aplica, o vacío.' },
              requiereVerificarPeso: { type: Type.BOOLEAN, description: 'true si falta confirmar el peso/volumen neto del empaque.' },
              notaItem: { type: Type.STRING, description: 'Detalle breve del renglón.' },
            },
            required: ['nombre', 'cantidad', 'unidad', 'monto', 'moneda', 'categoriaInsumo', 'tipo', 'esReposteriaSugerido'],
          },
        },
      },
      required: ['proveedor', 'fecha', 'metodoPago', 'monedaFactura', 'items'],
    },
  };

  const modelsToTry: Array<{ model: string; thinkingLevel?: ThinkingLevel; timeoutMs: number }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 14000 },
    { model: 'gemini-helium', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 14000 },
    { model: 'gemini-3.5-flash-lite', timeoutMs: 12000 },
  ];

  let parsed: any = null;
  let lastErr: any;
  for (let i = 0; i < modelsToTry.length; i++) {
    const attempt = modelsToTry[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 300));
    try {
      const response = await withExpenseTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: { parts },
          config: {
            ...baseExpenseSchemaConfig,
            ...(attempt.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
              : {}),
          },
        }),
        attempt.timeoutMs,
        `expense-extract-${attempt.model}`
      );

      const rawText = cleanJsonText(response?.text || '');
      if (!rawText) {
        lastErr = new Error(`Respuesta vacía de ${attempt.model}`);
        continue;
      }
      try {
        const candidate = JSON.parse(rawText);
        if (candidate && typeof candidate === 'object') {
          parsed = candidate;
          break;
        }
      } catch (parseErr: any) {
        console.warn(`[ExpenseExtract] JSON inválido en ${attempt.model}:`, parseErr?.message || parseErr);
        lastErr = new Error('No se pudo interpretar la respuesta estructurada de la factura.');
      }
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || err || '').toLowerCase();
      console.warn(`[ExpenseExtract] Falló ${attempt.model}:`, err?.message || err);
      const isFatalAuth = msg.includes('api_key_invalid') || msg.includes('permission_denied');
      if (isFatalAuth) throw err;
    }
  }
  if (!parsed) {
    throw lastErr || new Error('El servicio de análisis está ocupado temporalmente.');
  }

  const monedaFactura: 'Bs' | 'USD' = normalizeExpenseCurrencyTag(parsed.monedaFactura) || 'Bs';
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const normalizedItems: GeminiExtractedExpenseLine[] = rawItems
    .filter((it: any) => it && typeof it.nombre === 'string' && it.nombre.trim().length > 0)
    .map((it: any) => {
      const cat = VALID_CATEGORIES.includes(it.categoriaInsumo) ? it.categoriaInsumo : 'ingredientes';
      const tipo = VALID_EXPENSE_TYPES.includes(it.tipo)
        ? it.tipo
        : cat === 'equipamiento'
        ? 'inversion'
        : cat === 'servicios'
        ? 'operativo'
        : 'reabastecimiento';
      const moneda: 'Bs' | 'USD' =
        normalizeExpenseCurrencyTag(it.moneda) ||
        normalizeExpenseCurrencyTag(it.notaItem) ||
        monedaFactura;
      const normalizedEgg = normalizeEggExtractionFields({
        nombre: String(it.nombre).trim(),
        cantidad: Number(it.cantidad) > 0 ? Number(it.cantidad) : 1,
        unidad: String(it.unidad || 'unidades').trim(),
        pesoOContenido: it.pesoOContenido ? String(it.pesoOContenido).trim() : undefined,
      });
      return {
        nombre: String(it.nombre).trim(),
        cantidad: normalizedEgg.cantidad,
        unidad: normalizedEgg.unidad,
        pesoOContenido: normalizedEgg.pesoOContenido,
        monto: Number(it.monto) >= 0 ? Number(it.monto) : 0,
        moneda,
        categoriaInsumo: cat,
        tipo,
        esReposteriaSugerido: Boolean(it.esReposteriaSugerido),
        ingredienteSugerido: it.ingredienteSugerido ? String(it.ingredienteSugerido).trim() : undefined,
        requiereVerificarPeso: Boolean(it.requiereVerificarPeso),
        notaItem: it.notaItem ? String(it.notaItem).trim() : undefined,
      };
    });

  const rawDate = String(parsed.fecha || todayDate).trim();
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayDate;
  const metodoPago = VALID_PAYMENT_METHODS.includes(parsed.metodoPago) ? parsed.metodoPago : 'pagomovil';

  const cleanProveedor = String(parsed.proveedor || '').trim();
  const isUnknownProv = !cleanProveedor || /^(?:por definir|sin proveedor|desconocido|no especificado|n\/a)$/i.test(cleanProveedor);

  return {
    proveedor: isUnknownProv ? 'Sin proveedor' : cleanProveedor,
    fecha: safeDate,
    metodoPago,
    monedaFactura,
    totalFactura: typeof parsed.totalFactura === 'number' ? parsed.totalFactura : undefined,
    notasGenerales: parsed.notasGenerales ? String(parsed.notasGenerales).trim() : undefined,
    items: normalizedItems,
  };
}

export interface GeminiExtractedOrderLine {
  nombre: string;
  cantidad: number;
  precioUnitarioUSD?: number;
  precioUnitarioBs?: number;
  adicional: boolean;
  addOnId?: string;
  catalogId?: string;
}

export interface GeminiSaleOrderExtractionResult {
  cliente: string;
  delivery: boolean;
  metodoPago?: 'pagomovil' | 'efectivo_usd' | 'mixto';
  totalBs?: number;
  totalUSD?: number;
  descripcion?: string;
  lineas: GeminiExtractedOrderLine[];
}

/**
 * Uses Gemini with dynamic catalog + active add-ons list (never hardcoded)
 * to extract customer order lines, marking any active add-ons with `adicional: true`.
 */
export async function extractSaleOrderWithGemini(params: {
  orderText: string;
  catalog: ProductCatalogItem[];
  activeAddOns: AddOn[];
  defaultTasa: number;
}): Promise<GeminiSaleOrderExtractionResult | null> {
  const { orderText, catalog, activeAddOns, defaultTasa } = params;
  if (!orderText.trim() || !process.env.GEMINI_API_KEY) return null;

  const safeTasa = defaultTasa > 0 ? defaultTasa : 865;
  const activeCatalogSummary = catalog.slice(0, 40).map((c) => ({
    id: c.id,
    nombre: c.nombre,
    tipo: c.tipo || 'otro',
    precioUSD: c.precioSugeridoUSD || 0,
  }));

  const activeAddOnsList = activeAddOns
    .filter((a) => a.activo && a.nombre.trim().length > 0)
    .map((a) => ({
      id: a.id,
      nombre: a.nombre,
      precioBs: a.precioVentaBs || 0,
      precioUSD: Number(((a.precioVentaBs || 0) / safeTasa).toFixed(2)),
    }));

  const activeAddOnNamesStr = activeAddOnsList.map((a) => a.nombre).join(', ');

  const systemInstruction = `Eres el asistente de pedidos de "Canelia" (pastelería y repostería artesanal en Venezuela).
Extrae las líneas del pedido dictado o escrito en Telegram y devuelve un JSON exacto.

Productos del catálogo:
${JSON.stringify(activeCatalogSummary)}

Adicionales activos disponibles (lista dinámica, NUNCA uses otros adicionales que no estén aquí):
${JSON.stringify(activeAddOnsList)}

Reglas estrictas:
1. PRODUCTOS PRINCIPALES: Identifica el producto o los productos del catálogo pedidos (ej. torta, tarta, quesillo, galletas, roles, etc.) e inclúyelos en "lineas" con "adicional": false, "catalogId" exacto si coincide, "nombre", "cantidad" y precio si fue indicado o el del catálogo.
2. ADICIONALES (CRÍTICO): Si el pedido menciona alguno de los adicionales activos [${activeAddOnNamesStr || 'ninguno'}] (por ejemplo "con <adicional>" o "y <adicional>"), inclúyelos como líneas separadas en "lineas" con "adicional": true, "addOnId" exacto de la lista de adicionales activos, "nombre" exacto de esa lista, "cantidad" igual al producto que acompaña, y "precioUnitarioBs" / "precioUnitarioUSD" tomados de la lista de adicionales activos. NUNCA incluyas ni inventes adicionales que no estén en esa lista activa.
3. CLIENTE: Extrae el nombre del cliente si se menciona ("para Maria", "de Carlos", "Cliente 1"). NUNCA confundas el nombre de un producto o de un adicional con el nombre del cliente; si no se menciona cliente, devuelve "".
4. MONTOS: Si el usuario indicó un total en Bolívares o USD, colócalo en totalBs / totalUSD. Si no indicó montos, omítelos o déjalos en 0 para usar los precios del catálogo + adicionales activos (tasa ref: ${safeTasa} Bs/$).
5. DELIVERY Y PAGO: Detecta delivery (true/false) y metodoPago ('pagomovil' | 'efectivo_usd' | 'mixto').`;

  const ai = getAI();
  const config = {
    systemInstruction,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        cliente: { type: Type.STRING, description: 'Nombre del cliente o vacío si no se mencionó.' },
        delivery: { type: Type.BOOLEAN, description: 'true si solicita delivery/domicilio.' },
        metodoPago: { type: Type.STRING, description: 'pagomovil | efectivo_usd | mixto' },
        totalBs: { type: Type.NUMBER, description: 'Total en Bolívares solo si fue dictado explícitamente.' },
        totalUSD: { type: Type.NUMBER, description: 'Total en USD solo si fue dictado explícitamente.' },
        descripcion: { type: Type.STRING, description: 'Notas o detalles adicionales de decoración si los hubo.' },
        lineas: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nombre: { type: Type.STRING, description: 'Nombre del producto o del adicional activo.' },
              cantidad: { type: Type.NUMBER, description: 'Cantidad pedida (default 1).' },
              precioUnitarioUSD: { type: Type.NUMBER, description: 'Precio unitario en USD.' },
              precioUnitarioBs: { type: Type.NUMBER, description: 'Precio unitario en Bs.' },
              adicional: { type: Type.BOOLEAN, description: 'true si es un adicional de la lista de adicionales activos; false si es producto principal.' },
              addOnId: { type: Type.STRING, description: 'ID exacto del adicional activo cuando adicional=true.' },
              catalogId: { type: Type.STRING, description: 'ID exacto del producto del catálogo cuando adicional=false.' },
            },
            required: ['nombre', 'cantidad', 'adicional'],
          },
        },
      },
      required: ['cliente', 'delivery', 'lineas'],
    },
  };

  const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  for (const model of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Pedido: "${orderText.trim()}"`,
        config,
      });
      const jsonStr = cleanJsonText(response?.text || '{}');
      const parsed = JSON.parse(jsonStr);
      if (parsed && Array.isArray(parsed.lineas)) {
        return {
          cliente: typeof parsed.cliente === 'string' ? parsed.cliente.trim() : '',
          delivery: Boolean(parsed.delivery),
          metodoPago:
            parsed.metodoPago === 'efectivo_usd' || parsed.metodoPago === 'mixto' || parsed.metodoPago === 'pagomovil'
              ? parsed.metodoPago
              : undefined,
          totalBs: typeof parsed.totalBs === 'number' && parsed.totalBs > 0 ? parsed.totalBs : undefined,
          totalUSD: typeof parsed.totalUSD === 'number' && parsed.totalUSD > 0 ? parsed.totalUSD : undefined,
          descripcion: typeof parsed.descripcion === 'string' ? parsed.descripcion.trim() : '',
          lineas: parsed.lineas
            .filter((l: any) => l && typeof l.nombre === 'string' && l.nombre.trim().length > 0)
            .map((l: any) => ({
              nombre: String(l.nombre).trim(),
              cantidad: Number(l.cantidad) > 0 ? Number(l.cantidad) : 1,
              precioUnitarioUSD: typeof l.precioUnitarioUSD === 'number' ? l.precioUnitarioUSD : undefined,
              precioUnitarioBs: typeof l.precioUnitarioBs === 'number' ? l.precioUnitarioBs : undefined,
              adicional: Boolean(l.adicional),
              addOnId: typeof l.addOnId === 'string' && l.addOnId.trim() ? l.addOnId.trim() : undefined,
              catalogId: typeof l.catalogId === 'string' && l.catalogId.trim() ? l.catalogId.trim() : undefined,
            })),
        };
      }
    } catch (err: any) {
      console.warn(`[ServerTelegram] extractSaleOrderWithGemini (${model}) fallback:`, err?.message || err);
    }
  }

  return null;
}

const SUPPLIER_FILLER_TOKENS = new Set([
  'en', 'de', 'del', 'la', 'el', 'los', 'las', 'por', 'con', 'para', 'un', 'una',
  'ayer', 'hoy', 'antier', 'anteayer', 'pago', 'pagomovil', 'movil', 'efectivo',
  'punto', 'debito', 'tarjeta', 'transferencia', 'bs', 'bolivares', 'usd', 'dolares',
  'dolar', 'factura', 'ticket', 'compra', 'gasto', 'recibo', 'ca', 'sa', 'srl',
  'proveedor', 'tienda', 'supermercado', 'automercado',
]);

function stripSupplierNoise(raw: string): string {
  return normalizeText(raw)
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\b/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok && !SUPPLIER_FILLER_TOKENS.has(tok))
    .join(' ')
    .trim();
}

export function matchSupplierFromList(proveedorName: string, suppliers: Supplier[]): Supplier | undefined {
  const normRaw = normalizeText(proveedorName);
  if (!normRaw || /^(?:por definir|sin proveedor|desconocido|no especificado|na)$/.test(normRaw)) {
    return undefined;
  }

  const normTarget = stripSupplierNoise(proveedorName) || normRaw;
  if (!normTarget) return undefined;

  // 1. Exact or direct substring match
  for (const sup of suppliers) {
    const normSup = normalizeText(sup.nombre);
    const cleanSup = stripSupplierNoise(sup.nombre) || normSup;
    if (!cleanSup) continue;
    if (normSup === normRaw || cleanSup === normTarget) {
      return sup;
    }
    if (
      normTarget.length >= 4 &&
      (normSup.includes(normTarget) || cleanSup.includes(normTarget) || normTarget.includes(cleanSup))
    ) {
      return sup;
    }
  }

  // 2. Compressed (space-stripped) match: "super ejemplo" -> "superejemplo" in "superejemploa"
  const compressedTarget = normTarget.replace(/\s+/g, '');
  if (compressedTarget.length >= 4) {
    for (const sup of suppliers) {
      const compressedSup = normalizeText(sup.nombre).replace(/\s+/g, '');
      const compressedCleanSup = (stripSupplierNoise(sup.nombre) || '').replace(/\s+/g, '');
      if (
        compressedSup.includes(compressedTarget) ||
        compressedTarget.includes(compressedSup) ||
        (compressedCleanSup.length >= 4 &&
          (compressedCleanSup.includes(compressedTarget) || compressedTarget.includes(compressedCleanSup)))
      ) {
        return sup;
      }
    }
  }

  // 3. Token overlap match (e.g. "Ejemplo" -> "Distribuidora Ejemplo C.A.")
  const targetTokens = normTarget.split(/\s+/).filter((t) => t.length >= 3);
  if (targetTokens.length > 0) {
    let bestSup: Supplier | undefined;
    let bestScore = 0;
    for (const sup of suppliers) {
      const supTokens = (stripSupplierNoise(sup.nombre) || normalizeText(sup.nombre))
        .split(/\s+/)
        .filter((t) => t.length >= 3);
      if (supTokens.length === 0) continue;

      let matches = 0;
      let hasStrongToken = false;
      for (const tt of targetTokens) {
        if (supTokens.some((st) => st === tt || (tt.length >= 5 && st.includes(tt)) || (st.length >= 5 && tt.includes(st)))) {
          matches += 1;
          if (tt.length >= 5) hasStrongToken = true;
        }
      }

      if (matches >= 2 || (matches === 1 && hasStrongToken)) {
        if (matches > bestScore) {
          bestScore = matches;
          bestSup = sup;
        }
      }
    }
    if (bestSup) return bestSup;
  }

  return undefined;
}

export function resolveDraftSupplier(params: {
  caption?: string;
  extractionProveedor?: string;
  suppliers: Supplier[];
}): { proveedor: string; proveedorId?: string; hasSupplier: boolean } {
  const { caption, extractionProveedor, suppliers } = params;

  // Priority 1: Direct match from photo caption (e.g. "Proveedor A" -> Proveedor A)
  if (caption && caption.trim()) {
    const captionMatched = matchSupplierFromList(caption, suppliers);
    if (captionMatched) {
      return {
        proveedor: captionMatched.nombre,
        proveedorId: captionMatched.id,
        hasSupplier: true,
      };
    }
  }

  // Priority 2: Match from Gemini's extracted proveedor against saved suppliers
  if (extractionProveedor && extractionProveedor.trim()) {
    const extMatched = matchSupplierFromList(extractionProveedor, suppliers);
    if (extMatched) {
      return {
        proveedor: extMatched.nombre,
        proveedorId: extMatched.id,
        hasSupplier: true,
      };
    }
  }

  // Priority 3: Check if caption itself contains a clean non-saved supplier name
  if (caption && caption.trim()) {
    const cleanedCaption = stripSupplierNoise(caption);
    if (cleanedCaption.length >= 3 && cleanedCaption.length <= 45 && !/\b(harina|huevo|leche|azucar|mantequilla|aceite|vainilla|cacao)\b/.test(cleanedCaption)) {
      const formattedCap = caption
        .replace(/\b(ayer|hoy|antier|pago\s*m[oó]vil|pagom[oó]vil|efectivo|punto|transferencia)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (formattedCap.length >= 3) {
        return {
          proveedor: formattedCap,
          proveedorId: undefined,
          hasSupplier: true,
        };
      }
    }
  }

  // Priority 4: Unlinked real store name extracted from the receipt
  const cleanExt = String(extractionProveedor || '').trim();
  if (cleanExt && !/^(?:por definir|sin proveedor|desconocido|no especificado|n\/a)$/i.test(cleanExt)) {
    return {
      proveedor: cleanExt,
      proveedorId: undefined,
      hasSupplier: true,
    };
  }

  return {
    proveedor: 'Sin proveedor',
    proveedorId: undefined,
    hasSupplier: false,
  };
}

function normalizeEggExtractionFields(params: {
  nombre: string;
  cantidad: number;
  unidad: string;
  pesoOContenido?: string;
}): { cantidad: number; unidad: string; pesoOContenido?: string } {
  const normNombre = normalizeText(params.nombre || '');
  const normPeso = normalizeText(params.pesoOContenido || '');
  const normUnit = normalizeText(params.unidad || 'unidades');
  let cantidad = Number(params.cantidad) > 0 ? Number(params.cantidad) : 1;
  let unidad = (params.unidad || 'unidades').trim();
  let pesoOContenido = params.pesoOContenido?.trim() || undefined;

  if (!normNombre.includes('huevo') && !normNombre.includes('huevos') && !normPeso.includes('huevo')) {
    return { cantidad, unidad, pesoOContenido };
  }

  const isCartonOrBox =
    normUnit === 'carton30' ||
    normUnit === 'carton' ||
    normUnit === 'cartones' ||
    normUnit === 'caja' ||
    normUnit === 'paquete';

  // If Gemini or user combined cantidad=30 (or 12, 15, 24, 60) with unidad='carton30'/'carton',
  // normalize to individual egg units so it is never multiplied 30 * 30 = 900.
  if (isCartonOrBox && cantidad >= 6) {
    unidad = 'unidades';
    if (!pesoOContenido || /^carton\s*30\s*u?$/i.test(normPeso)) {
      pesoOContenido = cantidad === 30
        ? 'cartón (30 unidades)'
        : cantidad === 15
        ? 'medio cartón (15 u)'
        : `${cantidad} unidades`;
    }
  } else if (normUnit === 'carton30' && cantidad >= 1 && cantidad <= 5 && !pesoOContenido) {
    pesoOContenido = 'cartón (30 unidades)';
  }

  return { cantidad, unidad, pesoOContenido };
}

export function formatExpenseUnitsLabel(
  cantidad: number,
  unidad?: string,
  pesoOContenido?: string
): string {
  const qty = Number(cantidad) > 0 ? Number(cantidad) : 1;
  const qtyStr = Number.isInteger(qty) ? String(qty) : Number(qty.toFixed(2)).toString();
  const u = normalizeText(unidad || 'unidades');
  const pesoClean = (pesoOContenido || '').trim();

  // Si la factura guardó "3 kg" con pesoOContenido "1 kg", mostrar "3 unidades · 1 kg" para claridad
  if (pesoClean && (u === 'kg' || u === 'litros' || u === 'litro' || u === 'l')) {
    const pesoNorm = normalizeText(pesoClean);
    const isOneKgPack = u === 'kg' && /^1(?:\.0+)?\s*(?:kg|kilo)/.test(pesoNorm) && qty > 1;
    const isOneLPack = (u === 'litros' || u === 'litro' || u === 'l') && /^1(?:\.0+)?\s*(?:l|lt|litro)/.test(pesoNorm) && qty > 1;
    if (isOneKgPack || isOneLPack) {
      return `${qtyStr} unidades · ${pesoClean}`;
    }
  }

  let base = `${qtyStr} ${unidad || 'u'}`;
  if (!u || u === 'unidades' || u === 'unidad' || u === 'u') {
    base = qty === 1 ? '1 unidad' : `${qtyStr} unidades`;
  } else if (u === 'paquete' || u === 'paquetes') {
    base = qty === 1 ? '1 paquete' : `${qtyStr} paquetes`;
  } else if (u === 'bulto' || u === 'bultos') {
    base = qty === 1 ? '1 bulto' : `${qtyStr} bultos`;
  } else if (u === 'pieza' || u === 'piezas') {
    base = qty === 1 ? '1 pieza' : `${qtyStr} piezas`;
  } else if (u === 'carton30' || u === 'carton') {
    base = qty >= 6
      ? `${qtyStr} unidades`
      : qty === 1
      ? '1 cartón (30 u)'
      : `${qtyStr} cartones (30 u)`;
  } else if (u === 'litros' || u === 'litro' || u === 'l') {
    base = qty === 1 ? '1 litro' : `${qtyStr} litros`;
  } else if (u === 'kg' || u === 'g' || u === 'ml') {
    base = `${qtyStr} ${u}`;
  }

  if (pesoClean && !normalizeText(base).includes(normalizeText(pesoClean))) {
    return `${base} · ${pesoClean}`;
  }
  return base;
}

export function buildConciseExpenseSummaryNote(params: {
  cantidad: number;
  unidad?: string;
  proveedor?: string;
  proveedorId?: string;
}): string {
  const unitsText = formatExpenseUnitsLabel(params.cantidad, params.unidad);
  const cleanProv = (params.proveedor || '').trim();
  const hasSupplier =
    Boolean(params.proveedorId) ||
    (Boolean(cleanProv) && !/^(?:por definir|sin proveedor|desconocido|no especificado|n\/a)$/i.test(cleanProv));

  return hasSupplier
    ? `${unitsText} • Proveedor: ${cleanProv}`
    : `${unitsText} • Sin proveedor`;
}

export function buildExpenseDraftFromExtraction(params: {
  draftId?: string;
  chatId: string;
  fromUser?: string;
  rawInputType: TelegramExpenseDraft['rawInputType'];
  rawText?: string;
  caption?: string;
  extraction: GeminiExpenseExtractionResult;
  tasaDolar: number;
  tasaFuente: string;
  suppliers: Supplier[];
  knownIngredients: string[];
}): TelegramExpenseDraft {
  const {
    draftId = generateShortDraftId(),
    chatId,
    fromUser,
    rawInputType,
    rawText,
    caption,
    extraction,
    tasaDolar,
    tasaFuente,
    suppliers,
    knownIngredients,
  } = params;

  const resolvedSup = resolveDraftSupplier({
    caption,
    extractionProveedor: extraction.proveedor,
    suppliers,
  });
  const safeRate = tasaDolar > 0 ? tasaDolar : 926.36;

  const items: TelegramExpenseDraftItem[] = extraction.items.map((raw, idx) => {
    const normalizedEgg = normalizeEggExtractionFields({
      nombre: raw.nombre,
      cantidad: raw.cantidad,
      unidad: raw.unidad,
      pesoOContenido: raw.pesoOContenido,
    });
    const costoBs = raw.moneda === 'Bs'
      ? Number(raw.monto.toFixed(2))
      : Number((raw.monto * safeRate).toFixed(2));
    const costoUSD = raw.moneda === 'USD'
      ? Number(raw.monto.toFixed(2))
      : Number((raw.monto / safeRate).toFixed(2));

    const detectedIng =
      raw.ingredienteSugerido && raw.ingredienteSugerido.trim()
        ? raw.ingredienteSugerido.trim()
        : detectRecipeIngredientForExpense(raw.nombre, knownIngredients) || undefined;

    return {
      index: idx,
      nombre: raw.nombre,
      tipo: raw.tipo,
      categoriaInsumo: raw.categoriaInsumo,
      cantidad: normalizedEgg.cantidad,
      unidad: normalizedEgg.unidad,
      pesoOContenido: normalizedEgg.pesoOContenido,
      montoOriginal: raw.monto,
      monedaOriginal: raw.moneda,
      costoBs,
      costoUSD,
      esReposteriaSugerido: raw.esReposteriaSugerido,
      seleccionado: raw.esReposteriaSugerido,
      ingredienteSugerido: detectedIng,
      requiereVerificarPeso: raw.requiereVerificarPeso,
    };
  });

  // If NONE were suggested as bakery (e.g. user manually typed a custom non-standard purchase),
  // pre-select all items when there are <= 2 items so user can simply confirm or cancel.
  const anySelected = items.some((it) => it.seleccionado);
  if (!anySelected && items.length > 0 && items.length <= 2) {
    items.forEach((it) => {
      it.seleccionado = true;
    });
  }

  return {
    id: draftId,
    draftKind: 'expense',
    chatId: String(chatId),
    fromUser,
    rawInputType,
    rawText,
    fecha: extraction.fecha,
    tasaDolar: safeRate,
    tasaFuente,
    proveedor: resolvedSup.proveedor,
    proveedorId: resolvedSup.proveedorId,
    metodoPago: extraction.metodoPago || 'pagomovil',
    notasGenerales: undefined,
    items,
    estado: 'pendiente',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function formatPaymentMethodLabel(metodoPago: string): string {
  switch (metodoPago) {
    case 'pagomovil':
      return 'Pago Móvil';
    case 'efectivo_bs':
      return 'Efectivo Bs.';
    case 'punto':
      return 'Punto / Débito';
    case 'efectivo_usd':
      return 'Efectivo USD ($)';
    case 'transferencia':
      return 'Transferencia';
    default:
      return metodoPago || 'Pago Móvil';
  }
}

export function formatTelegramExpenseDraftHtml(draft: TelegramExpenseDraft): string {
  const selected = draft.items.filter((i) => i.seleccionado);
  const totalBs = selected.reduce((acc, it) => acc + (it.costoBs || 0), 0);
  const totalUSD = selected.reduce((acc, it) => acc + (it.costoUSD || 0), 0);

  const tasaStr = draft.tasaDolar.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totalBsStr = totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totalUSDStr = totalUSD.toFixed(2);

  const buildLines = (includeLinks: boolean) =>
    draft.items.map((it, i) => {
      const icon = it.seleccionado ? '✅' : '⬜';
      const bsStr = it.costoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const usdStr = it.costoUSD.toFixed(2);
      const unitsLabel = formatExpenseUnitsLabel(it.cantidad, it.unidad);
      const pesoPart = it.pesoOContenido ? ` (${it.pesoOContenido})` : '';
      const personalTag = !it.esReposteriaSugerido ? ' <i>[Personal]</i>' : '';
      const linkShort =
        includeLinks && it.seleccionado && it.ingredienteSugerido
          ? ` · <i>Recetario: ${escapeTelegramHtml(it.ingredienteSugerido)}</i>`
          : '';
      return `${icon} <b>${i + 1}. ${escapeTelegramHtml(it.nombre)}</b>${personalTag} — ${escapeTelegramHtml(unitsLabel + pesoPart)} • <b>${bsStr} Bs.</b> ($${usdStr})${linkShort}`;
    });

  const hasMixed = draft.items.some((i) => i.esReposteriaSugerido) && draft.items.some((i) => !i.esReposteriaSugerido);
  const mixedNotice = hasMixed
    ? `\n\n🛍️ <i>Artículos mixtos detectados: toca los botones si quieres incluir/quitar alguno.</i>`
    : `\n\n👇 <i>Toca <b>Confirmar y Guardar</b> o ajusta los artículos:</i>`;

  const hasSupplier = Boolean(draft.proveedorId) || (Boolean(draft.proveedor) && draft.proveedor !== 'Sin proveedor' && draft.proveedor !== 'Por definir');
  const supplierLabel = draft.proveedorId
    ? `${escapeTelegramHtml(draft.proveedor)} <i>(Vinculado)</i>`
    : hasSupplier
    ? escapeTelegramHtml(draft.proveedor)
    : '<i>Sin proveedor</i>';

  const header = `🧾 <b>Vista Previa de Factura</b>

🏪 <b>Proveedor:</b> ${supplierLabel}
📅 <b>Fecha:</b> ${escapeTelegramHtml(draft.fecha)} • 💳 ${escapeTelegramHtml(formatPaymentMethodLabel(draft.metodoPago))}
📈 <b>BCV USD:</b> ${tasaStr} Bs/$

📦 <b>Artículos (${selected.length}/${draft.items.length}):</b>`;
  const footer = `\n\n💵 <b>Total Seleccionado:</b> <b>${totalBsStr} Bs.</b> (<b>$${totalUSDStr} USD</b>)${mixedNotice}`;

  let lines = buildLines(true);
  let fullMsg = `${header}\n${lines.join('\n')}${footer}`;
  if (fullMsg.length > 3900) {
    lines = buildLines(false);
    fullMsg = `${header}\n${lines.join('\n')}${footer}`;
  }
  if (fullMsg.length > 3900) {
    const budget = Math.max(400, 3820 - header.length - footer.length);
    const kept: string[] = [];
    let used = 0;
    for (const line of lines) {
      if (used + line.length + 1 > budget) break;
      kept.push(line);
      used += line.length + 1;
    }
    const omitted = lines.length - kept.length;
    if (omitted > 0) {
      kept.push(`<i>…y ${omitted} artículos adicionales en la factura (toca los botones para ajustarlos).</i>`);
    }
    fullMsg = `${header}\n${kept.join('\n')}${footer}`;
  }
  return fullMsg;
}

export function buildExpenseDraftKeyboard(draft: TelegramExpenseDraft): TelegramInlineKeyboardMarkup {
  const rows: TelegramInlineKeyboardButton[][] = [];

  for (let i = 0; i < Math.min(draft.items.length, 20); i++) {
    const it = draft.items[i];
    const icon = it.seleccionado ? '✅' : '⬜';
    const cleanName = it.nombre.length > 22 ? `${it.nombre.slice(0, 20)}…` : it.nombre;
    const bsShort = Math.round(it.costoBs).toLocaleString('es-VE');
    rows.push([
      {
        text: `${icon} ${i + 1}. ${cleanName} (${bsShort} Bs)`,
        callback_data: `et:${draft.id}:${i}`,
      },
    ]);
  }

  if (draft.items.length > 1) {
    rows.push([
      { text: '🧁 Solo Repostería', callback_data: `eb:${draft.id}` },
      { text: '☑️ Marcar Todos', callback_data: `ea:${draft.id}` },
    ]);
  }

  const selectedCount = draft.items.filter((i) => i.seleccionado).length;
  rows.push([
    { text: `💾 Confirmar y Guardar (${selectedCount})`, callback_data: `ec:${draft.id}` },
    { text: '❌ Cancelar', callback_data: `ex:${draft.id}` },
  ]);

  return { inline_keyboard: rows };
}

export function toggleExpenseDraftItem(draft: TelegramExpenseDraft, itemIndex: number): TelegramExpenseDraft {
  const nextItems = draft.items.map((it, idx) =>
    idx === itemIndex ? { ...it, seleccionado: !it.seleccionado } : it
  );
  return {
    ...draft,
    items: nextItems,
    updatedAt: Date.now(),
  };
}

export function selectExpenseDraftBakeryOnly(draft: TelegramExpenseDraft): TelegramExpenseDraft {
  const nextItems = draft.items.map((it) => ({
    ...it,
    seleccionado: Boolean(it.esReposteriaSugerido),
  }));
  return {
    ...draft,
    items: nextItems,
    updatedAt: Date.now(),
  };
}

export function selectExpenseDraftAll(draft: TelegramExpenseDraft): TelegramExpenseDraft {
  const nextItems = draft.items.map((it) => ({
    ...it,
    seleccionado: true,
  }));
  return {
    ...draft,
    items: nextItems,
    updatedAt: Date.now(),
  };
}

function passesCrossCategoryGuard(expenseNorm: string, ingNorm: string): boolean {
  const hasWord = (haystack: string, word: string) =>
    new RegExp(`(?:^|\\s)${word}(?:\\s|$)`).test(haystack);

  if (hasWord(ingNorm, 'sal') && !ingNorm.includes('sin sal') && expenseNorm.includes('sin sal')) {
    return false;
  }
  if (ingNorm.includes('morena') && !expenseNorm.includes('morena')) {
    return false;
  }
  if (!ingNorm.includes('morena') && expenseNorm.includes('morena') && ingNorm.includes('azucar')) {
    return false;
  }
  if (
    (ingNorm.includes('glass') || ingNorm.includes('pulverizada') || ingNorm.includes('impalpable')) &&
    !expenseNorm.includes('glass') &&
    !expenseNorm.includes('pulverizada') &&
    !expenseNorm.includes('impalpable')
  ) {
    return false;
  }
  if ((ingNorm.includes('cacao') || ingNorm.includes('chocolate')) && expenseNorm.includes('hornear')) {
    return false;
  }
  if (ingNorm.includes('oliva') && !expenseNorm.includes('oliva')) {
    return false;
  }
  if (ingNorm.includes('en polvo') && !expenseNorm.includes('en polvo')) {
    return false;
  }
  if (!ingNorm.includes('en polvo') && expenseNorm.includes('en polvo') && ingNorm.includes('leche')) {
    return false;
  }
  if ((ingNorm.includes('condensada') || ingNorm.includes('evaporada')) && !expenseNorm.includes('condensada') && !expenseNorm.includes('evaporada')) {
    return false;
  }
  if (
    (ingNorm.includes('de fuerza') || ingNorm.includes('panadera')) &&
    (expenseNorm.includes('todo uso') || expenseNorm.includes('leudante'))
  ) {
    return false;
  }
  const packagingTerms = ['caja', 'domo', 'empaque', 'bolsa', 'acetato', 'base de carton', 'carton', 'tarrina', 'vaso', 'bandeja', 'cinta', 'etiqueta', 'servilleta'];
  const expIsPack = packagingTerms.some((t) => expenseNorm.includes(t));
  const ingIsPack = packagingTerms.some((t) => ingNorm.includes(t));
  if (expIsPack !== ingIsPack) {
    return false;
  }
  if (expIsPack && ingIsPack) {
    // Subtipo exacto de empaque: nunca mezclar caja con domo, base, bolsa o acetato
    const packSubtype = ['caja', 'domo', 'acetato', 'bolsa', 'base', 'tarrina', 'vaso', 'cinta', 'etiqueta', 'servilleta'];
    const expSub = packSubtype.find((t) => hasWord(expenseNorm, t) || hasWord(expenseNorm, `${t}s`));
    const ingSub = packSubtype.find((t) => hasWord(ingNorm, t) || hasWord(ingNorm, `${t}s`));
    if (expSub !== ingSub) {
      return false;
    }
  }
  const ingIsYemaClara = ingNorm.includes('yema') || ingNorm.includes('clara');
  const expIsYemaClara = expenseNorm.includes('yema') || expenseNorm.includes('clara');
  if (ingIsYemaClara !== expIsYemaClara) {
    return false;
  }
  if (expenseNorm.includes('anime') && !ingNorm.includes('anime')) {
    return false;
  }
  return true;
}

/**
 * Applies newly confirmed Telegram expenses to matching linked ingredients in recipes,
 * recalculates totals & margins, and returns only the recipes whose data changed.
 */
export function applyConfirmedExpensesToRecipes(params: {
  recipes: Recipe[];
  newExpenses: ExpenseItem[];
  draftItems: TelegramExpenseDraftItem[];
  euroRate: number;
}): {
  updatedRecipes: Recipe[];
  changedRecipes: RecipeChangeSummary[];
  modifiedRecipeDocs: Recipe[];
} {
  const { recipes, newExpenses, draftItems, euroRate } = params;
  const safeEuro = euroRate > 0 ? euroRate : 865;

  // Map expenseId -> target ingredient hint
  const hintsByExpenseId = new Map<string, string>();
  newExpenses.forEach((exp, idx) => {
    const draftItem = draftItems[idx];
    if (draftItem?.ingredienteSugerido) {
      hintsByExpenseId.set(exp.id, draftItem.ingredienteSugerido);
    }
  });

  const beforeMap = new Map<string, { prevCostUSD: number; prevMarginPct: number }>();
  recipes.forEach((r) => {
    beforeMap.set(r.id, {
      prevCostUSD: Number((r.costoTotalProduccionUSD || 0).toFixed(2)),
      prevMarginPct: Number((r.margenGananciaPorcentaje || 0).toFixed(1)),
    });
  });

  const matchedIngredientsByRecipeId = new Map<string, Set<string>>();
  const ingredientDeltasByRecipeId = new Map<string, RecipeIngredientDelta[]>();

  const updatedRecipes = recipes.map((recipe) => {
    const effectiveTasa =
      recipe.tasaCambioAplicada && recipe.tasaCambioAplicada > 0 ? recipe.tasaCambioAplicada : safeEuro;
    let recipeTouched = false;

    const nextIngredients = (recipe.ingredientes || []).map((ing) => {
      // Protect manually locked ingredients unless already linked via matchedExpenseId
      if (ing.origenPrecio === 'manual' && !ing.matchedExpenseId) {
        return ing;
      }
      // Never auto-overwrite packaging items inside recipes from general expense tickets (e.g. a single cake box purchase != cake dome/packaging cost)
      if (ing.categoriaItem === 'empaque') {
        return ing;
      }

      const ingNorm = normalizeText(ing.nombreInsumo || '');
      if (!ingNorm) return ing;

      // Find matching new expense (take the most relevant / cheapest if multiple in same receipt)
      let winningExpense: ExpenseItem | null = null;
      let winningAnalysis: ReturnType<typeof analyzeExpenseUnitCost> = null;

      for (const exp of newExpenses) {
        if (exp.tipo !== 'reabastecimiento') continue;
        // Only raw edible/bakery ingredients should auto-update saved recipes (skip empaques, decoracion, equipamiento, servicios, otro)
        if (exp.categoriaInsumo && exp.categoriaInsumo !== 'ingredientes') continue;
        const expNorm = normalizeText(exp.nombre || '');
        if (!expNorm || !passesCrossCategoryGuard(expNorm, ingNorm)) continue;

        const hint = hintsByExpenseId.get(exp.id);
        const hintNorm = hint ? normalizeText(hint) : '';

        const directMatch =
          ingNorm.includes(expNorm) ||
          (expNorm.length > 4 && expNorm.includes(ingNorm));
        const hintMatch =
          Boolean(hintNorm) &&
          (ingNorm.includes(hintNorm) || hintNorm.includes(ingNorm));
        const familyMatch =
          detectRecipeIngredientForExpense(exp.nombre, [ing.nombreInsumo]) === ing.nombreInsumo;

        if (directMatch || hintMatch || familyMatch) {
          const analysis = analyzeExpenseUnitCost(exp);
          if (analysis && analysis.costoBaseUSD > 0) {
            if (!winningAnalysis || analysis.costoBaseUSD < winningAnalysis.costoBaseUSD) {
              winningExpense = exp;
              winningAnalysis = analysis;
            }
          }
        }
      }

      if (!winningExpense || !winningAnalysis) {
        return ing;
      }

      recipeTouched = true;
      if (!matchedIngredientsByRecipeId.has(recipe.id)) {
        matchedIngredientsByRecipeId.set(recipe.id, new Set());
      }
      matchedIngredientsByRecipeId.get(recipe.id)!.add(ing.nombreInsumo);

      const calc = calculateIngredientCost(
        ing.cantidadConsumo,
        ing.unidadConsumo,
        winningAnalysis,
        winningAnalysis.unitReferenceCostUSD,
        effectiveTasa
      );

      const prevIngCost = Number(ing.costoTotalUSD || 0);
      const newIngCost = Number(calc.costoTotalUSD || 0);
      const ingDelta = Number((newIngCost - prevIngCost).toFixed(4));
      if (!ingredientDeltasByRecipeId.has(recipe.id)) {
        ingredientDeltasByRecipeId.set(recipe.id, []);
      }
      ingredientDeltasByRecipeId.get(recipe.id)!.push({
        nombre: ing.nombreInsumo,
        prevCostUSD: Number(prevIngCost.toFixed(2)),
        newCostUSD: Number(newIngCost.toFixed(2)),
        deltaUSD: ingDelta,
        expenseName: winningExpense.nombre,
      });

      return {
        ...ing,
        matchedExpenseId: winningExpense.id,
        cantidadCompraReferencia: 1,
        unidadCompraReferencia: calc.unidadCompraReferencia || winningAnalysis.unitReferenceLabel,
        costoCompraUSD: calc.costoCompraUSD,
        costoUnitarioBaseUSD: calc.costoUnitarioBaseUSD,
        costoTotalUSD: calc.costoTotalUSD,
        costoTotalBs: calc.costoTotalBs,
        origenPrecio: 'menor_precio' as const,
        insumoGastoDetalle: calc.insumoGastoDetalle || winningAnalysis.descripcionCompra,
      };
    });

    if (!recipeTouched) {
      return recipe;
    }

    const summary = computeRecipeEscandalloSummary({
      ingredientes: nextIngredients,
      precioVentaUSD: recipe.precioVentaUSD || 0,
      rendimientoPorciones: recipe.rendimientoPorciones || 1,
      serviciosPorcentaje: recipe.serviciosPorcentaje ?? 0,
      manoObraUSD: recipe.manoObraUSD ?? 0,
      tasaCambio: effectiveTasa,
    });

    return {
      ...recipe,
      tasaCambioAplicada: effectiveTasa,
      ingredientes: nextIngredients,
      subtotalMateriaPrimaUSD: summary.subtotalMateriaPrimaUSD,
      costoEmpaqueUSD: summary.costoEmpaqueUSD,
      costoReabastecimientoUSD: summary.costoReabastecimientoUSD,
      reabastecimientoPorcentaje: summary.reabastecimientoPorcentaje,
      serviciosPorcentaje: summary.serviciosPorcentaje,
      costoServiciosUSD: summary.costoServiciosUSD,
      manoObraUSD: summary.manoObraUSD,
      manoObraPorcentaje: summary.manoObraPorcentaje,
      costoTotalProduccionUSD: summary.costoTotalProduccionUSD,
      costoTotalProduccionBs: summary.costoTotalProduccionBs,
      costoPorPorcionUSD: summary.costoPorPorcionUSD,
      costoPorPorcionBs: summary.costoPorPorcionBs,
      margenGananciaPorcentaje: summary.margenGananciaPorcentaje,
      gananciaEstimadaUSD: summary.gananciaEstimadaUSD,
      updatedAt: Date.now(),
    };
  });

  const changedRecipes: RecipeChangeSummary[] = [];
  const modifiedRecipeDocs: Recipe[] = [];

  for (const r of updatedRecipes) {
    const matched = matchedIngredientsByRecipeId.get(r.id);
    if (!matched || matched.size === 0) continue;
    const prev = beforeMap.get(r.id) || { prevCostUSD: 0, prevMarginPct: 0 };
    const newCostUSD = Number((r.costoTotalProduccionUSD || 0).toFixed(2));
    const newMarginPct = Number((r.margenGananciaPorcentaje || 0).toFixed(1));
    const deltas = (ingredientDeltasByRecipeId.get(r.id) || []).filter(
      (d) => Math.abs(d.deltaUSD) >= 0.005
    );
    deltas.sort((a, b) => Math.abs(b.deltaUSD) - Math.abs(a.deltaUSD));

    // Guardar siempre el enlace actualizado en Firestore...
    modifiedRecipeDocs.push(r);

    // ...pero SOLO mostrar en el mensaje de Telegram recetas que realmente variaron de costo o margen
    const hasRealChange =
      Math.abs(newCostUSD - prev.prevCostUSD) >= 0.01 ||
      Math.abs(newMarginPct - prev.prevMarginPct) >= 0.1;
    if (!hasRealChange) continue;

    changedRecipes.push({
      id: r.id,
      nombre: r.nombre,
      prevCostUSD: prev.prevCostUSD,
      newCostUSD,
      prevMarginPct: prev.prevMarginPct,
      newMarginPct,
      matchedIngredients: Array.from(matched),
      ingredientDeltas: deltas,
    });
  }

  return {
    updatedRecipes,
    changedRecipes,
    modifiedRecipeDocs,
  };
}

export function formatTelegramExpenseConfirmationHtml(params: {
  draft: TelegramExpenseDraft;
  savedExpenses: ExpenseItem[];
  changedRecipes: RecipeChangeSummary[];
}): string {
  const { draft, savedExpenses, changedRecipes } = params;
  const totalBs = savedExpenses.reduce((acc, e) => acc + (e.costoBs || 0), 0);
  const totalUSD = savedExpenses.reduce((acc, e) => acc + (e.costoUSD || 0), 0);

  const itemsText = savedExpenses
    .map((e) => {
      const bsStr = e.costoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const usdStr = e.costoUSD.toFixed(2);
      const unitsLabel = formatExpenseUnitsLabel(e.cantidad, e.unidad, e.pesoOContenido);
      return `• <b>${escapeTelegramHtml(e.nombre)}</b> (${escapeTelegramHtml(unitsLabel)}) — <b>${bsStr} Bs.</b> ($${usdStr})`;
    })
    .join('\n');

  const visibleChanges = changedRecipes.filter(
    (r) =>
      Math.abs(r.newCostUSD - r.prevCostUSD) >= 0.01 ||
      Math.abs(r.newMarginPct - r.prevMarginPct) >= 0.1
  );

  let recipesSection = '';
  if (visibleChanges.length > 0) {
    const recipeLines = visibleChanges.map((r) => {
      const diff = Number((r.newCostUSD - r.prevCostUSD).toFixed(2));
      const arrow = diff > 0 ? '📈' : '📉';
      const costComparison = `$${r.prevCostUSD.toFixed(2)} → <b>$${r.newCostUSD.toFixed(2)}</b>`;
      const marginDiff = Number((r.newMarginPct - r.prevMarginPct).toFixed(1));
      const marginText =
        Math.abs(marginDiff) >= 0.1
          ? `Margen ${r.prevMarginPct.toFixed(1)}% → ${r.newMarginPct.toFixed(1)}%`
          : `Margen ${r.newMarginPct.toFixed(1)}%`;

      const deltas = (r.ingredientDeltas || []).filter((d) => Math.abs(d.deltaUSD) >= 0.005);
      let causeLine = '';
      if (deltas.length > 0) {
        const parts = deltas.slice(0, 3).map((d) => {
          const sign = d.deltaUSD > 0 ? '+' : '-';
          const tag = d.deltaUSD > 0 ? 'sube costo' : 'baja costo';
          return `${escapeTelegramHtml(d.nombre)}: ${sign}$${Math.abs(d.deltaUSD).toFixed(2)} (${tag})`;
        });
        causeLine = `\n   <i>└ ${parts.join(' · ')}</i>`;
      } else if (r.matchedIngredients.length > 0) {
        const names = r.matchedIngredients.slice(0, 3).map((n) => escapeTelegramHtml(n)).join(', ');
        causeLine = `\n   <i>└ Por: ${names}</i>`;
      }

      return `${arrow} <b>${escapeTelegramHtml(r.nombre)}</b>: ${costComparison} <i>(${marginText})</i>${causeLine}`;
    });
    recipesSection = `\n\n👩‍🍳 <b>Recetario Actualizado (${visibleChanges.length}):</b>\n${recipeLines.join('\n')}`;
  } else {
    recipesSection = `\n\n📒 <i>Sin variación de costos en el Recetario.</i>`;
  }

  const hasSupplier = Boolean(draft.proveedorId) || (Boolean(draft.proveedor) && draft.proveedor !== 'Sin proveedor' && draft.proveedor !== 'Por definir');
  const supplierLine = draft.proveedorId
    ? `${escapeTelegramHtml(draft.proveedor)} <i>(Vinculado)</i>`
    : hasSupplier
    ? escapeTelegramHtml(draft.proveedor)
    : 'Sin proveedor';

  return `✅ <b>¡Gastos Registrados en Canelia!</b>

🏪 <b>Proveedor:</b> ${supplierLine}
📅 <b>Fecha:</b> ${escapeTelegramHtml(draft.fecha)} • 💳 ${escapeTelegramHtml(formatPaymentMethodLabel(draft.metodoPago))}

📦 <b>Guardado (${savedExpenses.length}):</b>
${itemsText}

💵 <b>Total:</b> <b>${totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.</b> (<b>$${totalUSD.toFixed(2)} USD</b>)${recipesSection}`;
}
