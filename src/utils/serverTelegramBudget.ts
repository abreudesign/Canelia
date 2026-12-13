import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  AddOn,
  ConsumptionUnit,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  SupplierObservedPrice,
} from '../types.js';
import { calculateAddOnDerivedCost } from './addOns.js';
import {
  analyzeExpenseUnitCost,
  calculateIngredientCost,
  findCheapestExpenseForIngredient,
  normalizeText,
  recalculateAllRecipes,
  UnitCostAnalysis,
} from './recipeCostEngine.js';
import { escapeTelegramHtml } from './serverTelegramExpenses.js';
import type { AdvisorIntentResult, ParsedIntentIngredient } from './serverTelegramAdvisorIntents.js';

export interface BudgetIngredientBreakdown {
  nombreSolicitado: string;
  cantidad?: number;
  unidad?: string;
  estado: 'calculado' | 'falta_cantidad' | 'falta_precio' | 'unidad_incompatible';
  insumoEncontrado?: string;
  proveedor?: string;
  fechaCompra?: string;
  precioReferenciaLabel?: string;
  costoUSD: number;
  costoBs: number;
  nota?: string;
}

export interface BudgetAddOnBreakdown {
  id: string;
  nombre: string;
  fuente: 'receta' | 'insumo';
  origen: string;
  multiplicador: number;
  costoPorcionUSD: number;
  costoTotalUSD: number;
  costoTotalBs: number;
  precioVentaPorcionUSD: number;
  precioVentaTotalUSD: number;
  precioVentaTotalBs: number;
}

export interface BudgetPriceOption {
  etiqueta: string;
  margenObjetivoPct: number;
  margenRealPct: number;
  precioBaseUSD: number;
  precioTotalUSD: number;
  precioTotalBs: number;
  gananciaNetaUSD: number;
  gananciaNetaBs: number;
  precioPorPorcionUSD?: number;
  precioPorPorcionBs?: number;
}

export interface CustomOrderBudgetCalculation {
  modo: 'custom_ingredients' | 'existing_recipe' | 'receta_no_encontrada';
  titulo: string;
  recetaBaseNombre?: string;
  escalaDescripcion?: string;
  factorEscala: number;
  porcionesEvaluadas?: number;
  tasaDolarBCV: number;
  tasaEuroBCV: number;
  ingredientes: BudgetIngredientBreakdown[];
  adicionales: BudgetAddOnBreakdown[];
  desgloseRecetaBase?: {
    materiaPrimaUSD: number;
    empaqueUSD: number;
    manoObraUSD: number;
    serviciosUSD: number;
    serviciosPorcentaje: number;
    subtotalRecetaUSD: number;
    precioCatalogoEscaladoUSD: number;
  };
  resumenTotales: {
    costoInsumosCalculadosUSD: number;
    costoAdicionalesUSD: number;
    costoTotalCalculadoUSD: number;
    costoTotalCalculadoBs: number;
    precioAdicionalesVentaUSD: number;
    precioAdicionalesVentaBs: number;
    precioCatalogoConAdicionalesUSD?: number;
    precioCatalogoConAdicionalesBs?: number;
    margenCatalogoPct?: number;
    gananciaCatalogoUSD?: number;
    gananciaCatalogoBs?: number;
  };
  opcionesPrecioSugerido: BudgetPriceOption[];
  faltantes: string[];
  advertencias: string[];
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

function sanitizeHtml(raw: string): string {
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

  return text.length > 3700 ? `${text.slice(0, 3650)}…` : text.trim();
}

export function mapConsumptionUnit(rawUnit?: string): ConsumptionUnit {
  const u = normalizeText(rawUnit || '');
  if (!u || u === 'u' || /^unid/.test(u) || /^huevo/.test(u) || /^pza/.test(u) || /^pieza/.test(u)) {
    return 'unidad';
  }
  if (u === 'g' || u === 'gr' || u.startsWith('gramo')) return 'g';
  if (u === 'kg' || u.startsWith('kilo')) return 'kg';
  if (u === 'ml' || u === 'cc' || u.startsWith('mililitro')) return 'ml';
  if (u === 'l' || u === 'lt' || u.startsWith('litro')) return 'l';
  if (u.startsWith('cda') || u.startsWith('cucharad')) return 'cucharada';
  if (u.startsWith('taza')) return 'taza';
  if (u.startsWith('pizca')) return 'pizca';
  if (u.startsWith('rodaja')) return 'rodaja';
  return 'unidad';
}

function matchActiveAddOns(
  question: string,
  intentAddOns: string[] | undefined,
  addOns: AddOn[]
): AddOn[] {
  const active = (addOns || []).filter((a) => a.activo && a.nombre.trim().length > 0);
  if (active.length === 0) return [];

  const matched = new Map<string, AddOn>();
  const normQuestion = normalizeText(question);

  for (const nameHint of intentAddOns || []) {
    const normHint = normalizeText(nameHint);
    if (!normHint) continue;
    for (const addon of active) {
      const normAddon = normalizeText(addon.nombre);
      if (
        normAddon === normHint ||
        normAddon.includes(normHint) ||
        normHint.includes(normAddon)
      ) {
        matched.set(addon.id, addon);
      }
    }
  }

  for (const addon of active) {
    const normAddon = normalizeText(addon.nombre);
    if (normAddon && normQuestion.includes(normAddon)) {
      matched.set(addon.id, addon);
    }
  }

  return Array.from(matched.values());
}

function isAddOnToken(name: string, activeAddOns: AddOn[]): AddOn | undefined {
  const norm = normalizeText(name);
  if (!norm) return undefined;
  return activeAddOns.find((a) => {
    const na = normalizeText(a.nombre);
    return na === norm || na.includes(norm) || (norm.length >= 4 && norm.includes(na));
  });
}

export function fallbackParseIngredientsFromText(
  question: string,
  activeAddOns: AddOn[]
): ParsedIntentIngredient[] {
  const clean = question.replace(/(\d),(\d)/g, '$1.$2');
  const bodyMatch = clean.match(/(?::|\blleva\b|\bcon\b(?=\s+\d|\s+[a-z]+,)|\bingredientes\b:?)\s*(.+)$/i);
  const body = bodyMatch?.[1] || '';
  if (!body) return [];

  const segments = body
    .split(/(?:,|\n|\s+y\s+)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const parsed: ParsedIntentIngredient[] = [];
  for (const seg of segments) {
    const withoutFiller = seg
      .replace(/^(?:lleva|con|de|un|una|unos|unas)\s+/i, '')
      .trim();
    if (!withoutFiller) continue;

    // Skip if this token without quantity is an active add-on
    const qtyUnitMatch = withoutFiller.match(
      /^(\d+(?:\.\d+)?)\s*(kg|kilos?|g|gr|gramos?|ml|mililitros?|l|lt|litros?|cc|cdas?|cucharadas?|tazas?|unidades?|unid\.?|u|huevos?|pzas?|rodajas?)\s+(?:de\s+)?(.+)$/i
    );
    if (qtyUnitMatch) {
      parsed.push({
        cantidad: parseFloat(qtyUnitMatch[1]),
        unidad: qtyUnitMatch[2],
        nombre: qtyUnitMatch[3].trim(),
      });
      continue;
    }

    const bareNumMatch = withoutFiller.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);
    if (bareNumMatch) {
      parsed.push({
        cantidad: parseFloat(bareNumMatch[1]),
        unidad: 'unidad',
        nombre: bareNumMatch[2].trim(),
      });
      continue;
    }

    if (isAddOnToken(withoutFiller, activeAddOns)) {
      continue;
    }

    parsed.push({ nombre: withoutFiller });
  }

  return parsed;
}

export function findFallbackIngredientPriceInRecipes(
  ingredientName: string,
  recipes: Recipe[]
): UnitCostAnalysis | null {
  const targetNorm = normalizeText(ingredientName);
  if (!targetNorm) return null;
  const targetTokens = targetNorm.split(/\s+/).filter((t) => t.length >= 3);

  let best: { analysis: UnitCostAnalysis; score: number } | null = null;
  for (const rec of recipes) {
    for (const ing of rec.ingredientes || []) {
      if (!ing.costoUnitarioBaseUSD || ing.costoUnitarioBaseUSD <= 0) continue;
      const ingNorm = normalizeText(ing.nombreInsumo || '');
      let score = 0;
      if (ingNorm === targetNorm) score = 10;
      else if (ingNorm.includes(targetNorm) || targetNorm.includes(ingNorm)) score = 6;
      else if (targetTokens.length > 0 && targetTokens.every((t) => ingNorm.includes(t))) score = 4;

      if (score > 0) {
        const uRef = (ing.unidadCompraReferencia || 'kg').toLowerCase();
        const baseUnit: 'g' | 'ml' | 'unidad' =
          uRef === 'l' || uRef === 'ml'
            ? 'ml'
            : uRef === 'unidad' || uRef === 'unidades'
            ? 'unidad'
            : 'g';
        const refLabel: 'kg' | 'L' | 'unidad' =
          baseUnit === 'ml' ? 'L' : baseUnit === 'unidad' ? 'unidad' : 'kg';
        const refCost =
          ing.costoCompraUSD && ing.costoCompraUSD > 0
            ? ing.costoCompraUSD
            : baseUnit === 'unidad'
            ? ing.costoUnitarioBaseUSD
            : ing.costoUnitarioBaseUSD * 1000;

        const analysis: UnitCostAnalysis = {
          baseUnit,
          costoBaseUSD: ing.costoUnitarioBaseUSD,
          unitReferenceCostUSD: Number(refCost.toFixed(4)),
          unitReferenceLabel: refLabel,
          cantidadCompra: ing.cantidadCompraReferencia || 1,
          unidadCompra: refLabel,
          costoCompraUSD: refCost,
          descripcionCompra: `${ing.nombreInsumo} (ref. receta "${rec.nombre}": $${refCost.toFixed(2)}/${refLabel})`,
          expenseId: ing.matchedExpenseId || rec.id,
          fechaCompra: '',
          proveedor: `Receta: ${rec.nombre}`,
        };

        if (!best || score > best.score || analysis.costoBaseUSD < best.analysis.costoBaseUSD) {
          best = { analysis, score };
        }
      }
    }
  }

  return best ? best.analysis : null;
}

export function findFallbackObservedIngredientPrice(
  ingredientName: string,
  observedPrices: SupplierObservedPrice[],
  usdRate: number
): UnitCostAnalysis | null {
  if (!observedPrices || observedPrices.length === 0) return null;
  const targetNorm = normalizeText(ingredientName);
  if (!targetNorm) return null;
  const targetTokens = targetNorm.split(/\s+/).filter((t) => t.length >= 3);

  let best: { analysis: UnitCostAnalysis; score: number } | null = null;
  for (const obs of observedPrices) {
    if (!obs || (obs.precioBs <= 0 && obs.precioUSD <= 0)) continue;
    const obsNorm = normalizeText(obs.nombre || '');
    let score = 0;
    if (obsNorm === targetNorm) score = 10;
    else if (obsNorm.includes(targetNorm) || targetNorm.includes(obsNorm)) score = 6;
    else if (targetTokens.length > 0 && targetTokens.every((t) => obsNorm.includes(t))) score = 4;
    if (score === 0) continue;

    const costoUSD =
      obs.precioUSD > 0
        ? obs.precioUSD
        : usdRate > 0
        ? obs.precioBs / usdRate
        : 0;
    if (costoUSD <= 0) continue;

    const virtualExp: ExpenseItem = {
      id: obs.id,
      fecha: obs.fecha || '',
      tipo: 'reabastecimiento',
      nombre: obs.nombre,
      cantidad: obs.cantidad || 1,
      unidad: obs.unidad || 'unidad',
      pesoOContenido: obs.pesoOContenido,
      costoBs: obs.precioBs,
      tasaDolar: obs.tasaDolar || usdRate,
      costoUSD,
      proveedor: obs.proveedor,
      createdAt: obs.createdAt || 0,
    };

    const analysis = analyzeExpenseUnitCost(virtualExp);
    if (!analysis || analysis.costoBaseUSD <= 0) continue;

    const annotated: UnitCostAnalysis = {
      ...analysis,
      descripcionCompra: `${obs.nombre} (precio anotado sin compra${obs.proveedor ? ` en ${obs.proveedor}` : ''})`,
      proveedor: obs.proveedor ? `${obs.proveedor} (anotado)` : 'Anotado sin compra',
    };

    if (!best || score > best.score || annotated.costoBaseUSD < best.analysis.costoBaseUSD) {
      best = { analysis: annotated, score };
    }
  }

  return best ? best.analysis : null;
}

export function matchExistingRecipeForBudget(
  recetaHint: string | undefined,
  question: string,
  recipes: Recipe[]
): Recipe | null {
  if (!recipes || recipes.length === 0) return null;

  const stop = new Set([
    'necesito', 'presupuesto', 'presupuestar', 'presupuestame', 'cotizacion', 'cotizar',
    'cotizame', 'pedido', 'para', 'con', 'sin', 'de', 'del', 'la', 'el', 'un', 'una',
    'por', 'kilo', 'kilos', 'kg', 'gramos', 'gr', 'medio', 'cuarto', 'porciones', 'pedazos',
    'unidad', 'unidades', 'tortas', 'lleva', 'hacer', 'cuanto', 'cuesta', 'sale', 'cobrar',
  ]);

  const rawQuery = normalizeText(recetaHint || question);
  const queryTokens = rawQuery
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w) && !/^\d+$/.test(w));

  let bestRecipe: Recipe | null = null;
  let bestScore = 0;

  for (const rec of recipes) {
    const normRec = normalizeText(rec.nombre);
    const recTokens = normRec.split(/\s+/).filter((w) => w.length >= 2);
    let score = 0;

    if (recetaHint && normRec === normalizeText(recetaHint)) {
      score += 20;
    } else if (recetaHint && normRec.includes(normalizeText(recetaHint))) {
      score += 10;
    }

    for (const qt of queryTokens) {
      if (recTokens.some((rt) => rt === qt || (qt.length >= 4 && rt.startsWith(qt)))) {
        score += qt === 'torta' ? 1 : 4;
      }
    }

    // Penalize generic "torta"-only match when the flavor word doesn't match at all
    const flavorTokens = queryTokens.filter((t) => t !== 'torta' && t !== 'grande' && t !== 'pequena');
    if (flavorTokens.length > 0) {
      const matchedFlavor = flavorTokens.some((ft) =>
        recTokens.some((rt) => rt === ft || (ft.length >= 4 && rt.startsWith(ft)))
      );
      if (!matchedFlavor && !normRec.includes(flavorTokens.join(' '))) {
        score = Math.min(score, 1);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestRecipe = rec;
    }
  }

  return bestScore >= 3 ? bestRecipe : null;
}

function buildPriceOption(params: {
  etiqueta: string;
  margenObjetivoPct: number;
  baseCostUSD: number;
  addOnsCostUSD: number;
  addOnsPriceUSD: number;
  usdRate: number;
  porciones?: number;
}): BudgetPriceOption {
  const {
    etiqueta,
    margenObjetivoPct,
    baseCostUSD,
    addOnsCostUSD,
    addOnsPriceUSD,
    usdRate,
    porciones,
  } = params;
  const targetRatio = Math.min(0.85, Math.max(0.1, margenObjetivoPct / 100));
  const precioBaseUSD = baseCostUSD > 0 ? Number((baseCostUSD / (1 - targetRatio)).toFixed(2)) : 0;
  const precioTotalUSD = Number((precioBaseUSD + addOnsPriceUSD).toFixed(2));
  const totalCostUSD = Number((baseCostUSD + addOnsCostUSD).toFixed(2));
  const gananciaNetaUSD = Number((precioTotalUSD - totalCostUSD).toFixed(2));
  const margenRealPct = precioTotalUSD > 0 ? Number(((gananciaNetaUSD / precioTotalUSD) * 100).toFixed(1)) : 0;

  return {
    etiqueta,
    margenObjetivoPct,
    margenRealPct,
    precioBaseUSD,
    precioTotalUSD,
    precioTotalBs: Math.round(precioTotalUSD * usdRate),
    gananciaNetaUSD,
    gananciaNetaBs: Math.round(gananciaNetaUSD * usdRate),
    ...(porciones && porciones > 1
      ? {
          precioPorPorcionUSD: Number((precioTotalUSD / porciones).toFixed(2)),
          precioPorPorcionBs: Math.round((precioTotalUSD / porciones) * usdRate),
        }
      : {}),
  };
}

/**
 * Pure deterministic calculator for TAREA B2 (presupuesto_pedido).
 * Computes ALL costs, margins, totals, and add-ons in TypeScript using live Firebase data.
 */
export function computeOrderBudgetFromFirebase(params: {
  question: string;
  intent: AdvisorIntentResult;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  observedPrices?: SupplierObservedPrice[];
  catalog: ProductCatalogItem[];
  addOns: AddOn[];
  usdRate: number;
  eurRate: number;
}): CustomOrderBudgetCalculation {
  const {
    question,
    intent,
    recipes,
    expenses,
    observedPrices = [],
    catalog,
    addOns,
    usdRate,
    eurRate,
  } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;

  const recalculatedRecipes = recalculateAllRecipes(recipes, expenses, safeEur);
  const activeAddOns = (addOns || []).filter((a) => a.activo && a.nombre.trim().length > 0);
  const matchedAddOns = matchActiveAddOns(question, intent.adicionales, activeAddOns);
  const matchedAddOnIds = new Set(matchedAddOns.map((a) => a.id));

  // Build ingredient list (combining Gemini extracted ingredients + fallback only when Gemini omitted them)
  let rawIngredients: ParsedIntentIngredient[] =
    intent.ingredientes && intent.ingredientes.length > 0
      ? [...intent.ingredientes]
      : fallbackParseIngredientsFromText(question, activeAddOns);

  // Move any ingredient that is actually an active add-on without raw weight/volume into matchedAddOns
  const filteredIngredients: ParsedIntentIngredient[] = [];
  for (const ing of rawIngredients) {
    const addOnHit = isAddOnToken(ing.nombre, activeAddOns);
    if (addOnHit && (ing.cantidad === undefined || ing.cantidad <= 0)) {
      if (!matchedAddOnIds.has(addOnHit.id)) {
        matchedAddOns.push(addOnHit);
        matchedAddOnIds.add(addOnHit.id);
      }
      continue;
    }
    filteredIngredients.push(ing);
  }

  const faltantes: string[] = [];
  const advertencias: string[] = [];

  const computeAddOnsSummary = (multiplier: number): BudgetAddOnBreakdown[] =>
    matchedAddOns.map((addon) => {
      const derived = calculateAddOnDerivedCost(addon, recalculatedRecipes, catalog, safeEur);
      const precioUnitUSD = Number(((addon.precioVentaBs || 0) / safeUsd).toFixed(2));
      const costoUnitBs =
        derived.isValid && derived.costoPorcionBs > 0 ? derived.costoPorcionBs : addon.costoPorcionBs || 0;
      const costoUnitUSD =
        derived.isValid && derived.costoPorcionUSD > 0
          ? derived.costoPorcionUSD
          : Number((costoUnitBs / safeUsd).toFixed(2));

      const costoTotalUSD = Number((costoUnitUSD * multiplier).toFixed(2));
      const precioVentaTotalUSD = Number((precioUnitUSD * multiplier).toFixed(2));

      return {
        id: addon.id,
        nombre: addon.nombre,
        fuente: addon.fuente,
        origen: derived.sourceName,
        multiplicador: multiplier,
        costoPorcionUSD: costoUnitUSD,
        costoTotalUSD,
        costoTotalBs: Math.round(costoTotalUSD * safeUsd),
        precioVentaPorcionUSD: precioUnitUSD,
        precioVentaTotalUSD,
        precioVentaTotalBs: Math.round(precioVentaTotalUSD * safeUsd),
      };
    });

  // ═══════════════════════════════════════════════════════
  // CASO 1 — Pedido descrito ingrediente por ingrediente
  // ═══════════════════════════════════════════════════════
  if (filteredIngredients.length > 0) {
    const matchedBaseRecipe = intent.receta
      ? matchExistingRecipeForBudget(intent.receta, question, recalculatedRecipes)
      : null;

    const ingredientRows: BudgetIngredientBreakdown[] = [];

    for (const ing of filteredIngredients) {
      const cheapest =
        findCheapestExpenseForIngredient(ing.nombre, expenses) ||
        findFallbackIngredientPriceInRecipes(ing.nombre, recalculatedRecipes) ||
        findFallbackObservedIngredientPrice(ing.nombre, observedPrices, safeUsd);

      if (!cheapest) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          cantidad: ing.cantidad,
          unidad: ing.unidad,
          estado: 'falta_precio',
          costoUSD: 0,
          costoBs: 0,
          nota: 'Sin precio registrado en gastos ni recetas',
        });
        faltantes.push(
          `${ing.nombre}${ing.cantidad ? ` (${ing.cantidad}${ing.unidad ? ' ' + ing.unidad : ''})` : ''}: no tiene precio registrado en tus gastos`
        );
        continue;
      }

      const refLabel = `$${cheapest.unitReferenceCostUSD.toFixed(2)}/${cheapest.unitReferenceLabel}`;
      if (ing.cantidad === undefined || ing.cantidad <= 0) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          estado: 'falta_cantidad',
          insumoEncontrado: cheapest.descripcionCompra,
          proveedor: cheapest.proveedor || undefined,
          fechaCompra: cheapest.fechaCompra || undefined,
          precioReferenciaLabel: refLabel,
          costoUSD: 0,
          costoBs: 0,
          nota: `Falta cantidad (ref: ${refLabel}${cheapest.proveedor ? ` en ${cheapest.proveedor}` : ''})`,
        });
        faltantes.push(
          `${ing.nombre}: falta la cantidad exacta (tu última/mejor ref es ${refLabel}${cheapest.proveedor ? ` en ${cheapest.proveedor}` : ''})`
        );
        continue;
      }

      const cleanUnit = mapConsumptionUnit(ing.unidad);
      const isWeightCons = cleanUnit === 'g' || cleanUnit === 'kg' || cleanUnit === 'cucharada' || cleanUnit === 'taza' || cleanUnit === 'pizca';
      const isLiquidCons = cleanUnit === 'ml' || cleanUnit === 'l';
      const isUnitCons = cleanUnit === 'unidad' || cleanUnit === 'rodaja';
      const isPowderedMilk =
        cheapest.baseUnit === 'g' &&
        normalizeText(cheapest.descripcionCompra).includes('leche') &&
        normalizeText(cheapest.descripcionCompra).includes('polvo');

      const incompatible =
        (cheapest.baseUnit === 'g' && isLiquidCons && !isPowderedMilk) ||
        (cheapest.baseUnit === 'ml' && isWeightCons) ||
        ((cheapest.baseUnit === 'g' || cheapest.baseUnit === 'ml') && isUnitCons);

      if (incompatible) {
        ingredientRows.push({
          nombreSolicitado: ing.nombre,
          cantidad: ing.cantidad,
          unidad: ing.unidad || cleanUnit,
          estado: 'unidad_incompatible',
          insumoEncontrado: cheapest.descripcionCompra,
          proveedor: cheapest.proveedor || undefined,
          fechaCompra: cheapest.fechaCompra || undefined,
          precioReferenciaLabel: refLabel,
          costoUSD: 0,
          costoBs: 0,
          nota: `Registrado por ${cheapest.unitReferenceLabel} (${refLabel}); especifica cantidad en ${cheapest.baseUnit === 'ml' ? 'ml/L' : 'g/kg'}`,
        });
        faltantes.push(
          `${ing.nombre} (${ing.cantidad} ${ing.unidad || cleanUnit}): está comprado por ${cheapest.unitReferenceLabel} (${refLabel}), dime cuántos ${cheapest.baseUnit === 'ml' ? 'ml o L' : 'g o kg'} lleva para calcularlo exacto`
        );
        continue;
      }

      const calc = calculateIngredientCost(ing.cantidad, cleanUnit, cheapest, undefined, safeEur);
      const costoUSD = Number(calc.costoTotalUSD.toFixed(2));
      const costoBs = Math.round(calc.costoTotalUSD * safeUsd);

      ingredientRows.push({
        nombreSolicitado: ing.nombre,
        cantidad: ing.cantidad,
        unidad: cleanUnit,
        estado: 'calculado',
        insumoEncontrado: calc.insumoGastoDetalle,
        proveedor: cheapest.proveedor || undefined,
        fechaCompra: cheapest.fechaCompra || undefined,
        precioReferenciaLabel: refLabel,
        costoUSD,
        costoBs,
      });
    }

    const addOnRows = computeAddOnsSummary(1);
    const costoInsumosUSD = Number(
      ingredientRows.reduce((acc, row) => acc + row.costoUSD, 0).toFixed(2)
    );
    const costoAdicionalesUSD = Number(
      addOnRows.reduce((acc, a) => acc + a.costoTotalUSD, 0).toFixed(2)
    );
    const precioAdicionalesUSD = Number(
      addOnRows.reduce((acc, a) => acc + a.precioVentaTotalUSD, 0).toFixed(2)
    );
    const costoTotalCalculadoUSD = Number((costoInsumosUSD + costoAdicionalesUSD).toFixed(2));
    const costoTotalCalculadoBs = Math.round(costoTotalCalculadoUSD * safeUsd);

    const hasPackagingMention = ingredientRows.some((r) =>
      /\b(empaque|domo|caja|base|molde)\b/.test(normalizeText(r.nombreSolicitado))
    );
    if (!hasPackagingMention) {
      advertencias.push(
        'Este cálculo suma solo los ingredientes y adicionales cotizados; no incluye empaque (Domo), mano de obra ni servicios de horno.'
      );
    }

    const opcionesPrecioSugerido: BudgetPriceOption[] =
      costoInsumosUSD > 0 || costoAdicionalesUSD > 0
        ? [
            buildPriceOption({
              etiqueta: 'Mínimo recomendado (45% margen)',
              margenObjetivoPct: 45,
              baseCostUSD: costoInsumosUSD,
              addOnsCostUSD: costoAdicionalesUSD,
              addOnsPriceUSD: precioAdicionalesUSD,
              usdRate: safeUsd,
            }),
            buildPriceOption({
              etiqueta: 'Ideal Canelia (50% margen)',
              margenObjetivoPct: 50,
              baseCostUSD: costoInsumosUSD,
              addOnsCostUSD: costoAdicionalesUSD,
              addOnsPriceUSD: precioAdicionalesUSD,
              usdRate: safeUsd,
            }),
            buildPriceOption({
              etiqueta: 'Rentable / Personalizado (55% margen)',
              margenObjetivoPct: 55,
              baseCostUSD: costoInsumosUSD,
              addOnsCostUSD: costoAdicionalesUSD,
              addOnsPriceUSD: precioAdicionalesUSD,
              usdRate: safeUsd,
            }),
          ]
        : [];

    const tituloBase = intent.receta
      ? `Presupuesto: ${intent.receta}`
      : matchedBaseRecipe
      ? `Presupuesto personalizado (${matchedBaseRecipe.nombre})`
      : 'Presupuesto de pedido personalizado';

    return {
      modo: 'custom_ingredients',
      titulo: tituloBase,
      recetaBaseNombre: matchedBaseRecipe?.nombre,
      factorEscala: 1,
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      ingredientes: ingredientRows,
      adicionales: addOnRows,
      resumenTotales: {
        costoInsumosCalculadosUSD: costoInsumosUSD,
        costoAdicionalesUSD,
        costoTotalCalculadoUSD,
        costoTotalCalculadoBs,
        precioAdicionalesVentaUSD: precioAdicionalesUSD,
        precioAdicionalesVentaBs: Math.round(precioAdicionalesUSD * safeUsd),
      },
      opcionesPrecioSugerido,
      faltantes,
      advertencias,
    };
  }

  // ═══════════════════════════════════════════════════════
  // CASO 2 — Receta existente (con posible escalado + adicionales)
  // ═══════════════════════════════════════════════════════
  const matchedRecipe = matchExistingRecipeForBudget(intent.receta, question, recalculatedRecipes);

  if (!matchedRecipe) {
    return {
      modo: 'receta_no_encontrada',
      titulo: 'Presupuesto sin receta coincidente',
      factorEscala: 1,
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      ingredientes: [],
      adicionales: computeAddOnsSummary(1),
      resumenTotales: {
        costoInsumosCalculadosUSD: 0,
        costoAdicionalesUSD: 0,
        costoTotalCalculadoUSD: 0,
        costoTotalCalculadoBs: 0,
        precioAdicionalesVentaUSD: 0,
        precioAdicionalesVentaBs: 0,
      },
      opcionesPrecioSugerido: [],
      faltantes: [
        `No encontré una receta llamada "${intent.receta || question.slice(0, 60)}" en tu recetario ni una lista de ingredientes con cantidades.`,
      ],
      advertencias: [],
    };
  }

  const normQ = normalizeText(question);
  let requestedQty = intent.cantidad && intent.cantidad > 0 ? intent.cantidad : 0;
  let requestedUnit = normalizeText(intent.unidad || '');

  if (requestedQty <= 0) {
    if (/\bmedio\s+kilo\b/.test(normQ)) {
      requestedQty = 0.5;
      requestedUnit = 'kg';
    } else if (/\bun\s+cuarto\s+de\s+kilo\b/.test(normQ)) {
      requestedQty = 0.25;
      requestedUnit = 'kg';
    } else {
      const m = question
        .replace(/(\d),(\d)/g, '$1.$2')
        .match(/(\d+(?:\.\d+)?)\s*(kg|kilos?|g|gr|gramos?|porciones?|pedazos?|tortas?|unidades?)\b/i);
      if (m) {
        requestedQty = parseFloat(m[1]);
        requestedUnit = normalizeText(m[2]);
      }
    }
  }

  let factorEscala = 1;
  let addOnMultiplier = 1;
  let escalaDescripcion = `1 tanda base (${matchedRecipe.rendimientoPorciones === 1 ? '1 unidad entera' : `${matchedRecipe.rendimientoPorciones} porciones`})`;
  let porcionesEvaluadas: number | undefined = undefined;

  const isWeightUnit = /^(?:kg|kilo|kilos|kilogramos?|g|gr|gramos?)$/.test(requestedUnit);
  const isPortionUnit = /^(?:porcion|porciones|pedazo|pedazos|rebanada|rebanadas)$/.test(requestedUnit);

  if (requestedQty > 0 && isWeightUnit) {
    const reqGrams = /^(?:kg|kilo)/.test(requestedUnit) ? requestedQty * 1000 : requestedQty;
    if (matchedRecipe.pesoFinalGramos && matchedRecipe.pesoFinalGramos > 0) {
      factorEscala = Number((reqGrams / matchedRecipe.pesoFinalGramos).toFixed(4));
      escalaDescripcion = `${reqGrams >= 1000 ? `${(reqGrams / 1000).toFixed(2).replace(/\.00$/, '')} kg` : `${reqGrams} g`} (escala ${factorEscala.toFixed(2)}x vs receta base de ${matchedRecipe.pesoFinalGramos} g)`;
    } else {
      factorEscala = 1;
      escalaDescripcion = `1 receta base (sin peso registrado para escalar a ${requestedQty} ${requestedUnit})`;
      advertencias.push(
        `La receta "${matchedRecipe.nombre}" no tiene peso final en gramos registrado en el recetario; usé la tanda base completa sin adivinar el escalado.`
      );
    }
  } else if (requestedQty > 0 && isPortionUnit) {
    if (matchedRecipe.rendimientoPorciones > 1) {
      factorEscala = Number((requestedQty / matchedRecipe.rendimientoPorciones).toFixed(4));
      addOnMultiplier = Math.max(1, requestedQty);
      porcionesEvaluadas = requestedQty;
      escalaDescripcion = `${requestedQty} porciones (${factorEscala.toFixed(2)}x de tanda de ${matchedRecipe.rendimientoPorciones})`;
    } else {
      factorEscala = 1;
      porcionesEvaluadas = requestedQty;
      escalaDescripcion = `1 torta dividida en ${requestedQty} pedazos`;
    }
  } else if (requestedQty > 0) {
    factorEscala = requestedQty;
    addOnMultiplier = requestedQty;
    escalaDescripcion = `${requestedQty} × ${matchedRecipe.nombre}`;
  }

  const mpUSD = Number(((matchedRecipe.subtotalMateriaPrimaUSD || 0) * factorEscala).toFixed(2));
  const empUSD = Number(((matchedRecipe.costoEmpaqueUSD || 0) * factorEscala).toFixed(2));
  const moUSD = Number(((matchedRecipe.manoObraUSD || 0) * factorEscala).toFixed(2));
  const servPct = matchedRecipe.serviciosPorcentaje || 0;
  const precioCatalogoEscaladoUSD = Number(((matchedRecipe.precioVentaUSD || 0) * factorEscala).toFixed(2));
  const serviciosUSD =
    precioCatalogoEscaladoUSD > 0
      ? Number((precioCatalogoEscaladoUSD * (servPct / 100)).toFixed(2))
      : Number(((matchedRecipe.costoServiciosUSD || 0) * factorEscala).toFixed(2));
  const subtotalRecetaUSD = Number((mpUSD + empUSD + moUSD + serviciosUSD).toFixed(2));

  const addOnRows = computeAddOnsSummary(addOnMultiplier);
  const costoAdicionalesUSD = Number(
    addOnRows.reduce((acc, a) => acc + a.costoTotalUSD, 0).toFixed(2)
  );
  const precioAdicionalesUSD = Number(
    addOnRows.reduce((acc, a) => acc + a.precioVentaTotalUSD, 0).toFixed(2)
  );

  const costoTotalCalculadoUSD = Number((subtotalRecetaUSD + costoAdicionalesUSD).toFixed(2));
  const costoTotalCalculadoBs = Math.round(costoTotalCalculadoUSD * safeUsd);

  const precioCatalogoConAdicionalesUSD =
    precioCatalogoEscaladoUSD > 0
      ? Number((precioCatalogoEscaladoUSD + precioAdicionalesUSD).toFixed(2))
      : undefined;
  const precioCatalogoConAdicionalesBs =
    precioCatalogoConAdicionalesUSD !== undefined
      ? Math.round(precioCatalogoConAdicionalesUSD * safeUsd)
      : undefined;
  const gananciaCatalogoUSD =
    precioCatalogoConAdicionalesUSD !== undefined
      ? Number((precioCatalogoConAdicionalesUSD - costoTotalCalculadoUSD).toFixed(2))
      : undefined;
  const margenCatalogoPct =
    precioCatalogoConAdicionalesUSD !== undefined && precioCatalogoConAdicionalesUSD > 0 && gananciaCatalogoUSD !== undefined
      ? Number(((gananciaCatalogoUSD / precioCatalogoConAdicionalesUSD) * 100).toFixed(1))
      : undefined;

  if (margenCatalogoPct !== undefined && margenCatalogoPct < 38) {
    advertencias.push(
      `Ojo: al precio de catálogo actual el margen real queda en ${margenCatalogoPct}%, por debajo del 40%. Considera ajustar el precio.`
    );
  }

  const opcionesPrecioSugerido: BudgetPriceOption[] = [
    buildPriceOption({
      etiqueta: 'Mínimo saludable (45% margen)',
      margenObjetivoPct: 45,
      baseCostUSD: subtotalRecetaUSD,
      addOnsCostUSD: costoAdicionalesUSD,
      addOnsPriceUSD: precioAdicionalesUSD,
      usdRate: safeUsd,
      porciones: porcionesEvaluadas,
    }),
    buildPriceOption({
      etiqueta: 'Ideal Canelia (50% margen)',
      margenObjetivoPct: 50,
      baseCostUSD: subtotalRecetaUSD,
      addOnsCostUSD: costoAdicionalesUSD,
      addOnsPriceUSD: precioAdicionalesUSD,
      usdRate: safeUsd,
      porciones: porcionesEvaluadas,
    }),
    buildPriceOption({
      etiqueta: 'Margen alto (55% margen)',
      margenObjetivoPct: 55,
      baseCostUSD: subtotalRecetaUSD,
      addOnsCostUSD: costoAdicionalesUSD,
      addOnsPriceUSD: precioAdicionalesUSD,
      usdRate: safeUsd,
      porciones: porcionesEvaluadas,
    }),
  ];

  const scaledIngredients: BudgetIngredientBreakdown[] = (matchedRecipe.ingredientes || []).map((ing) => {
    const scaledQty = Number(((ing.cantidadConsumo || 0) * factorEscala).toFixed(2));
    const costoUSD = Number(((ing.costoTotalUSD || 0) * factorEscala).toFixed(2));
    return {
      nombreSolicitado: ing.nombreInsumo,
      cantidad: scaledQty,
      unidad: ing.unidadConsumo,
      estado: 'calculado',
      insumoEncontrado: ing.insumoGastoDetalle,
      costoUSD,
      costoBs: Math.round(costoUSD * safeUsd),
    };
  });

  return {
    modo: 'existing_recipe',
    titulo: `Presupuesto: ${matchedRecipe.nombre}`,
    recetaBaseNombre: matchedRecipe.nombre,
    escalaDescripcion,
    factorEscala,
    porcionesEvaluadas,
    tasaDolarBCV: safeUsd,
    tasaEuroBCV: safeEur,
    ingredientes: scaledIngredients,
    adicionales: addOnRows,
    desgloseRecetaBase: {
      materiaPrimaUSD: mpUSD,
      empaqueUSD: empUSD,
      manoObraUSD: moUSD,
      serviciosUSD,
      serviciosPorcentaje: servPct,
      subtotalRecetaUSD,
      precioCatalogoEscaladoUSD,
    },
    resumenTotales: {
      costoInsumosCalculadosUSD: mpUSD + empUSD,
      costoAdicionalesUSD,
      costoTotalCalculadoUSD,
      costoTotalCalculadoBs,
      precioAdicionalesVentaUSD: precioAdicionalesUSD,
      precioAdicionalesVentaBs: Math.round(precioAdicionalesUSD * safeUsd),
      precioCatalogoConAdicionalesUSD,
      precioCatalogoConAdicionalesBs,
      margenCatalogoPct,
      gananciaCatalogoUSD,
      gananciaCatalogoBs:
        gananciaCatalogoUSD !== undefined ? Math.round(gananciaCatalogoUSD * safeUsd) : undefined,
    },
    opcionesPrecioSugerido,
    faltantes,
    advertencias,
  };
}

/**
 * Renders deterministic Telegram HTML directly from closed numeric budget results (used both directly and as Gemini fallback).
 */
export function formatOrderBudgetDeterministicHtml(budget: CustomOrderBudgetCalculation): string {
  const safeUsd = budget.tasaDolarBCV;

  if (budget.modo === 'receta_no_encontrada') {
    return (
      `🤔 No conseguí esa receta exacta en tu recetario.\n\n` +
      `${budget.faltantes.map((f) => `• ${escapeTelegramHtml(f)}`).join('\n')}\n\n` +
      `Dime el nombre exacto de la receta o pásame los ingredientes con sus cantidades (ej: <i>"500g azúcar, 400ml leche, 400g harina"</i>).`
    );
  }

  const lines: string[] = [
    `🧾 <b>${escapeTelegramHtml(budget.titulo)}</b>`,
    budget.escalaDescripcion ? `📐 <i>${escapeTelegramHtml(budget.escalaDescripcion)}</i>` : '',
  ].filter(Boolean);

  if (budget.modo === 'custom_ingredients') {
    lines.push('\n🥣 <b>Ingredientes revisados:</b>');
    for (const ing of budget.ingredientes) {
      if (ing.estado === 'calculado') {
        lines.push(
          `• <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b> (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')}): <b>$${formatVe(ing.costoUSD)}</b> (<code>${formatVe(ing.costoBs, 0)} Bs</code>)`
        );
      } else if (ing.estado === 'falta_cantidad') {
        lines.push(
          `• ⚠️ <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b>: falta cantidad <i>(ref: ${escapeTelegramHtml(ing.precioReferenciaLabel || '')})</i>`
        );
      } else if (ing.estado === 'unidad_incompatible') {
        lines.push(
          `• ⚠️ <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b> (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')}): <i>${escapeTelegramHtml(ing.nota || '')}</i>`
        );
      } else {
        lines.push(
          `• ❌ <b>${escapeTelegramHtml(ing.nombreSolicitado)}</b>${ing.cantidad ? ` (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')})` : ''}: <i>sin precio en gastos</i>`
        );
      }
    }
  } else if (budget.desgloseRecetaBase) {
    const d = budget.desgloseRecetaBase;
    lines.push('\n📦 <b>Costos de producción escalados:</b>');
    lines.push(`• Materia prima: <b>$${formatVe(d.materiaPrimaUSD)}</b>`);
    lines.push(`• Empaque: <b>$${formatVe(d.empaqueUSD)}</b>`);
    lines.push(`• Mano de obra: <b>$${formatVe(d.manoObraUSD)}</b>`);
    if (d.serviciosUSD > 0) {
      lines.push(`• Servicios (${d.serviciosPorcentaje}%): <b>$${formatVe(d.serviciosUSD)}</b>`);
    }
  }

  if (budget.adicionales.length > 0) {
    lines.push('\n✨ <b>Adicionales incluidos:</b>');
    for (const add of budget.adicionales) {
      lines.push(
        `• <b>${escapeTelegramHtml(add.nombre)}</b>${add.multiplicador > 1 ? ` (×${add.multiplicador})` : ''}: costo <b>$${formatVe(add.costoTotalUSD)}</b> • venta <b>$${formatVe(add.precioVentaTotalUSD)}</b> (<code>${formatVe(add.precioVentaTotalBs, 0)} Bs</code>)`
      );
    }
  }

  const t = budget.resumenTotales;
  lines.push(
    `\n💰 <b>Costo total calculado:</b> <b>$${formatVe(t.costoTotalCalculadoUSD)}</b> (<code>${formatVe(t.costoTotalCalculadoBs, 0)} Bs</code> a BCV ${formatVe(safeUsd)})`
  );

  if (
    budget.modo === 'existing_recipe' &&
    t.precioCatalogoConAdicionalesUSD !== undefined &&
    t.margenCatalogoPct !== undefined &&
    t.gananciaCatalogoUSD !== undefined
  ) {
    lines.push(
      `🏷️ <b>Precio catálogo (+ adicionales):</b> <b>$${formatVe(t.precioCatalogoConAdicionalesUSD)}</b> (<code>${formatVe(t.precioCatalogoConAdicionalesBs || 0, 0)} Bs</code>) → ganancia <b>$${formatVe(t.gananciaCatalogoUSD)}</b> (<b>${t.margenCatalogoPct}%</b> margen)`
    );
  }

  if (budget.opcionesPrecioSugerido.length > 0) {
    lines.push('\n📈 <b>Opciones para cobrar:</b>');
    for (const opt of budget.opcionesPrecioSugerido) {
      const sliceInfo =
        opt.precioPorPorcionUSD !== undefined
          ? ` [<code>$${formatVe(opt.precioPorPorcionUSD)} c/u</code>]`
          : '';
      lines.push(
        `• ${escapeTelegramHtml(opt.etiqueta)}: <b>$${formatVe(opt.precioTotalUSD)}</b> (<code>${formatVe(opt.precioTotalBs, 0)} Bs</code>)${sliceInfo} — ganas <b>$${formatVe(opt.gananciaNetaUSD)}</b> (${opt.margenRealPct}%)`
      );
    }
  }

  if (budget.faltantes.length > 0) {
    lines.push('\n⚠️ <b>Datos que faltan (no los sumé al costo):</b>');
    for (const f of budget.faltantes) {
      lines.push(`• ${escapeTelegramHtml(f)}`);
    }
  }

  if (budget.advertencias.length > 0) {
    lines.push(`\n💡 <i>${escapeTelegramHtml(budget.advertencias.join(' '))}</i>`);
  }

  return sanitizeHtml(lines.join('\n'));
}

/**
 * Formats a closed numeric budget with Gemini using strict internal Venezuelan advisor tone.
 * Never lets Gemini compute or modify any numbers; falls back cleanly to deterministic HTML on timeout/error.
 */
export async function formatOrderBudgetWithGeminiOrFallback(
  budget: CustomOrderBudgetCalculation,
  question: string
): Promise<string> {
  const deterministicHtml = formatOrderBudgetDeterministicHtml(budget);

  if (budget.modo === 'receta_no_encontrada' || !process.env.GEMINI_API_KEY) {
    return deterministicHtml;
  }

  const systemInstruction = `Eres el ASESOR ADMINISTRATIVO INTERNO de "Canelia" (pastelería artesanal venezolana) en Telegram.
Hablas de TÚ a TÚ al emprendedor/dueño de Canelia: tono venezolano directo, franco y práctico (cero lenguaje de atención al cliente; jamás digas "estimado cliente").

REGLA DE ORO (PROHIBIDO CALCULAR):
- Todos los números ya fueron calculados en código dentro del JSON cerrado.
- PROHIBIDO sumar, multiplicar, redondear distinto, inventar precios o completar datos faltantes.
- Si "faltantes" tiene elementos, dilo claramente (qué falta y por qué no se sumó).
- Muestra SIEMPRE las cifras en $ USD y en Bolívares BCV tal como vienen en el JSON.
- Respuesta concisa (ideal para leer en el teléfono), usando SOLO HTML simple de Telegram (<b>, <i>, <code>) y viñetas "•". Cero Markdown (** o ###).`;

  // Send compact closed payload (omit massive ingredient lists if > 15 items on CASO 2)
  const compactPayload = {
    ...budget,
    ingredientes:
      budget.modo === 'existing_recipe' && budget.ingredientes.length > 10
        ? budget.ingredientes.slice(0, 8)
        : budget.ingredientes,
  };

  try {
    const ai = getAI();
    const res = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Pregunta del dueño: "${question}"\n\nContexto numérico CERRADO de Canelia:\n${JSON.stringify(compactPayload)}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      6000,
      'budget-format-gemini'
    );
    const text = sanitizeHtml(res?.text || '');
    if (text && text.length >= 40) {
      return text;
    }
  } catch (err: any) {
    console.warn('[BudgetAdvisor] Gemini format fallback to deterministic HTML:', err?.message || err);
  }

  return deterministicHtml;
}
