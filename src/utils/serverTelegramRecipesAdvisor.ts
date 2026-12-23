import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  AddOn,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  RecipeIngredient,
} from '../types.js';
import {
  calculateIngredientCost,
  computeCakePortionProjections,
  computePriceScenarioProjections,
  computeRecipeEscandalloSummary,
  findCheapestExpenseForIngredient,
  getNormalizedIngredientUnitRef,
  normalizeText,
  recalculateAllRecipes,
} from './recipeCostEngine.js';
import { escapeTelegramHtml, getCaracasTodayDate } from './serverTelegramExpenses.js';
import type { AdvisorIntentResult, ParsedIntentIngredient } from './serverTelegramAdvisorIntents.js';
import {
  fallbackParseIngredientsFromText,
  findBestCatalogMatch,
  findFallbackIngredientPriceInRecipes,
  mapConsumptionUnit,
  resolveProductFirst,
} from './serverTelegramBudget.js';

export interface RecipeCostAdvisorResult {
  encontrada: boolean;
  soloEnCatalogo?: boolean;
  catalogoProductoNombre?: string;
  catalogoPrecioVentaUSD?: number;
  recetaNombre?: string;
  recetaId?: string;
  tipo?: string;
  rinde?: string;
  tasaDolarBCV: number;
  tasaEuroBCV: number;
  costos?: {
    materiaPrimaUSD: number;
    empaqueUSD: number;
    manoObraUSD: number;
    manoObraDetalle?: string;
    serviciosPorcentaje: number;
    serviciosUSD: number;
    costoTotalUSD: number;
    costoTotalBs: number;
    costoPorPorcionUSD: number;
    costoPorPorcionBs: number;
  };
  rentabilidad?: {
    precioVentaUSD: number;
    precioVentaBs: number;
    gananciaNetaUSD: number;
    gananciaNetaBs: number;
    margenPct: number;
    diagnosticoMargen: string;
  };
  pesoFinalGramos?: number;
  topIngredientesCostosos: Array<{
    nombre: string;
    cantidad: number;
    unidad: string;
    costoUSD: number;
    porcentajeDelCosto: number;
  }>;
  ingredientesCompletos?: Array<{
    nombre: string;
    cantidad: number;
    unidad: string;
    categoria: string;
    costoRefUSD: number;
    unidadRef: string;
    costoUSD: number;
    costoBs: number;
    porcentajeDelCosto: number;
    origenPrecio?: string;
  }>;
  cortesPedazos?: Array<{
    pedazos: number;
    pesoPorPorcionGramos?: number;
    costoPedazoUSD: number;
    costoPedazoBs: number;
    precioPedazoUSD: number;
    precioPedazoBs: number;
    costoTotalTandaUSD?: number;
    precioTotalTandaUSD?: number;
    gananciaTotalTandaUSD?: number;
    margenPct: number;
  }>;
  escenariosPrecio?: Array<{
    etiqueta: string;
    precioUnitarioUSD: number;
    precioUnitarioBs: number;
    gananciaTandaUSD: number;
    margenPct: number;
  }>;
  advertencias: string[];
  recetasDisponibles?: string[];
}

export interface NewDraftRecipeBuildResult {
  valido: boolean;
  preguntaAclaracion?: string;
  draftRecipe?: Recipe;
  ingredientesDetalle: Array<{
    nombre: string;
    cantidad?: number;
    unidad?: string;
    estado: 'calculado' | 'falta_cantidad' | 'falta_precio' | 'unidad_incompatible';
    costoUSD: number;
    costoBs: number;
    nota?: string;
  }>;
  faltantes: string[];
  tasaDolarBCV: number;
  tasaEuroBCV: number;
  costoMateriaPrimaUSD: number;
  costoMateriaPrimaBs: number;
  precioSugerido50USD: number;
  precioSugerido50Bs: number;
  precioSugerido55USD: number;
  precioSugerido55Bs: number;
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

/**
 * TAREA B3 — Handler 1: `costo_receta`
 * Calcula en código el costo real de una receta existente desde gastos de Firebase.
 */
export function computeRecipeCostBreakdown(params: {
  question: string;
  intent: AdvisorIntentResult;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  usdRate: number;
  eurRate: number;
  catalog?: ProductCatalogItem[];
}): RecipeCostAdvisorResult {
  const { question, intent, recipes, expenses, usdRate, eurRate, catalog = [] } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;

  const recalculated = recalculateAllRecipes(recipes, expenses, safeEur);
  const resolved = resolveProductFirst({
    query: question || intent.receta || '',
    recetaHint: intent.receta,
    recipes: recalculated,
    catalog,
  });

  if (resolved.kind === 'catalog_only') {
    const matchedCat = resolved.catalogItem;
    return {
      encontrada: false,
      soloEnCatalogo: true,
      catalogoProductoNombre: matchedCat.nombre,
      catalogoPrecioVentaUSD: matchedCat.precioSugeridoUSD,
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      topIngredientesCostosos: [],
      advertencias: [],
    };
  }

  const matched = resolved.kind === 'recipe' ? resolved.recipe : null;

  if (!matched) {
    const matchedCat = findBestCatalogMatch(question || intent.receta || '', catalog);
    if (matchedCat) {
      return {
        encontrada: false,
        soloEnCatalogo: true,
        catalogoProductoNombre: matchedCat.nombre,
        catalogoPrecioVentaUSD: matchedCat.precioSugeridoUSD,
        tasaDolarBCV: safeUsd,
        tasaEuroBCV: safeEur,
        topIngredientesCostosos: [],
        advertencias: [],
      };
    }

    return {
      encontrada: false,
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      topIngredientesCostosos: [],
      advertencias: [],
      recetasDisponibles: recalculated.slice(0, 12).map((r) => r.nombre),
    };
  }

  const mpUSD = Number((matched.subtotalMateriaPrimaUSD || 0).toFixed(2));
  const empUSD = Number((matched.costoEmpaqueUSD || 0).toFixed(2));
  const moUSD = Number((matched.manoObraUSD || 0).toFixed(2));
  const servPct = Number((matched.serviciosPorcentaje || 0).toFixed(1));
  const servUSD = Number((matched.costoServiciosUSD || 0).toFixed(2));
  const totalUSD = Number((matched.costoTotalProduccionUSD || 0).toFixed(2));
  const totalBs = Math.round(totalUSD * safeUsd);
  const porciones = matched.rendimientoPorciones > 0 ? matched.rendimientoPorciones : 1;
  const porcionUSD = Number((totalUSD / porciones).toFixed(2));
  const porcionBs = Math.round(porcionUSD * safeUsd);

  const linkedCat =
    (catalog.length > 0 && matched.catalogProductId
      ? catalog.find((c) => c.id === matched.catalogProductId)
      : undefined) ||
    (catalog.length > 0
      ? catalog.find((c) => normalizeText(c.nombre) === normalizeText(matched.nombre))
      : undefined);

  const precioUSD = Number(((linkedCat ? linkedCat.precioSugeridoUSD : matched.precioVentaUSD) || 0).toFixed(2));
  const precioBs = Math.round(precioUSD * safeUsd);
  const gananciaUSD = precioUSD > 0 ? Number((precioUSD - totalUSD).toFixed(2)) : 0;
  const gananciaBs = Math.round(gananciaUSD * safeUsd);
  const margenPct = precioUSD > 0 ? Number(((gananciaUSD / precioUSD) * 100).toFixed(1)) : 0;

  let diagnosticoMargen = 'Sin precio de venta fijado aún en el catálogo';
  if (precioUSD > 0) {
    if (margenPct < 30) {
      diagnosticoMargen = `Margen crítico (${margenPct}%): estás dejando muy poca ganancia neta; revisa subir precio o bajar costo de insumos`;
    } else if (margenPct < 42) {
      diagnosticoMargen = `Margen justo (${margenPct}%): funciona, pero cualquier subida de insumos te lo come rápido`;
    } else if (margenPct < 52) {
      diagnosticoMargen = `Margen sano (${margenPct}%): buen equilibrio para Canelia`;
    } else {
      diagnosticoMargen = `Margen excelente (${margenPct}%): de tus recetas más rentables`;
    }
  }

  const baseForPct = totalUSD > 0 ? totalUSD : 1;
  const ingredientesCompletos = (matched.ingredientes || []).map((ing) => {
    const ingUsd = Number((ing.costoTotalUSD || 0).toFixed(2));
    const unitRef = getNormalizedIngredientUnitRef(ing);
    return {
      nombre: ing.nombreInsumo,
      cantidad: ing.cantidadConsumo,
      unidad: ing.unidadConsumo,
      categoria: ing.categoriaItem || 'materia_prima',
      costoRefUSD: Number(unitRef.unitReferenceCostUSD.toFixed(2)),
      unidadRef: unitRef.unitReferenceLabel,
      costoUSD: ingUsd,
      costoBs: Math.round(ingUsd * safeUsd),
      porcentajeDelCosto: Number((((ing.costoTotalUSD || 0) / baseForPct) * 100).toFixed(1)),
      origenPrecio: ing.origenPrecio,
    };
  });

  const topIngredientesCostosos = [...ingredientesCompletos]
    .sort((a, b) => b.costoUSD - a.costoUSD)
    .slice(0, 4)
    .map((ing) => ({
      nombre: ing.nombre,
      cantidad: ing.cantidad,
      unidad: ing.unidad,
      costoUSD: ing.costoUSD,
      porcentajeDelCosto: ing.porcentajeDelCosto,
    }));

  const advertencias: string[] = [];
  const manualOrZero = (matched.ingredientes || []).filter(
    (i) => (i.costoTotalUSD || 0) <= 0 || i.origenPrecio === 'manual'
  );
  if (manualOrZero.length > 0) {
    advertencias.push(
      `Ojo: ${manualOrZero.map((i) => i.nombreInsumo).slice(0, 3).join(', ')} tiene precio manual o $0 (no ligado a una factura reciente).`
    );
  }

  const tasaReceta = matched.tasaCambioAplicada && matched.tasaCambioAplicada > 0 ? matched.tasaCambioAplicada : safeEur;
  const requestedSlices = Array.from(
    new Set(
      Array.from(
        normalizeText(question).matchAll(
          /\b(\d{1,2})\s*(?:pedazos?|porciones?)\b|\b(?:pico|divido|corto|parto)\s+(?:en\s+)?(\d{1,2})(?:\s*(?:o|y|,)\s*(?:en\s+)?(\d{1,2}))?/g
        )
      )
        .flatMap((m) => [m[1], m[2], m[3]].filter(Boolean).map((x) => parseInt(x, 10)))
        .filter((n) => n >= 2 && n <= 32)
    )
  );
  const isCakeLike =
    porciones === 1 ||
    requestedSlices.length > 0 ||
    /torta|tarta|ponque|quesillo/i.test(`${matched.nombre} ${matched.tipo || ''}`);

  let cortesPedazos: RecipeCostAdvisorResult['cortesPedazos'] = undefined;
  if (isCakeLike) {
    const standardCuts = computeCakePortionProjections({
      subtotalMateriaPrimaUSD: mpUSD,
      costoEmpaqueUSD: empUSD,
      serviciosPorcentaje: servPct,
      manoObraUSD: moUSD,
      precioVentaUSD: precioUSD,
      pesoFinalGramos: matched.pesoFinalGramos || 0,
      tasaCambio: tasaReceta,
      overrides: matched.proyeccionPorciones || [],
    });

    if (requestedSlices.length > 0) {
      cortesPedazos = requestedSlices.map((n) => {
        const hit = standardCuts.find((c) => c.portions === n);
        if (hit) {
          return {
            pedazos: hit.portions,
            pesoPorPorcionGramos: hit.pesoPorPorcionGramos || undefined,
            costoPedazoUSD: hit.costoPorPorcionUSD,
            costoPedazoBs: Math.round(hit.costoPorPorcionUSD * safeUsd),
            precioPedazoUSD: hit.precioPorcionUSD,
            precioPedazoBs: Math.round(hit.precioPorcionUSD * safeUsd),
            costoTotalTandaUSD: hit.costoTotalTandaUSD,
            precioTotalTandaUSD: hit.precioTotalTandaUSD,
            gananciaTotalTandaUSD: hit.gananciaTotalTandaUSD,
            margenPct: hit.margenPct,
          };
        }

        // Calcular exactamente igual al motor de la web para N pedazos personalizados (ej. 12 pedazos)
        const precioSliceUSD =
          precioUSD > 0
            ? Number((precioUSD / n).toFixed(2))
            : Number(((totalUSD / n) / 0.5).toFixed(2));
        const customProj = computePriceScenarioProjections({
          scenarios: [
            {
              id: `cut-${n}`,
              label: `${n} pedazos`,
              unidadesVenta: n,
              precioUnitarioUSD: precioSliceUSD,
              esBase: true,
            },
          ],
          subtotalMateriaPrimaUSD: mpUSD,
          costoEmpaqueUSD: empUSD,
          serviciosPorcentaje: servPct,
          manoObraUSD: moUSD,
          precioVentaActualUSD: precioUSD,
          tasaCambio: tasaReceta,
        })[0];

        return {
          pedazos: n,
          pesoPorPorcionGramos:
            matched.pesoFinalGramos && matched.pesoFinalGramos > 0
              ? Math.round(matched.pesoFinalGramos / n)
              : undefined,
          costoPedazoUSD: customProj.costoPorUnidadUSD,
          costoPedazoBs: Math.round(customProj.costoPorUnidadUSD * safeUsd),
          precioPedazoUSD: customProj.precioUnitarioUSD,
          precioPedazoBs: Math.round(customProj.precioUnitarioUSD * safeUsd),
          costoTotalTandaUSD: customProj.costoTotalUSD,
          precioTotalTandaUSD: customProj.precioTotalVentaUSD,
          gananciaTotalTandaUSD: customProj.gananciaUSD,
          margenPct: customProj.margenPct,
        };
      });
    } else {
      cortesPedazos = standardCuts.map((c) => ({
        pedazos: c.portions,
        pesoPorPorcionGramos: c.pesoPorPorcionGramos || undefined,
        costoPedazoUSD: c.costoPorPorcionUSD,
        costoPedazoBs: Math.round(c.costoPorPorcionUSD * safeUsd),
        precioPedazoUSD: c.precioPorcionUSD,
        precioPedazoBs: Math.round(c.precioPorcionUSD * safeUsd),
        costoTotalTandaUSD: c.costoTotalTandaUSD,
        precioTotalTandaUSD: c.precioTotalTandaUSD,
        gananciaTotalTandaUSD: c.gananciaTotalTandaUSD,
        margenPct: c.margenPct,
      }));
    }
  }

  let escenariosPrecio: RecipeCostAdvisorResult['escenariosPrecio'] = undefined;
  if (Array.isArray(matched.proyeccionPrecios) && matched.proyeccionPrecios.length > 0) {
    escenariosPrecio = computePriceScenarioProjections({
      scenarios: matched.proyeccionPrecios,
      subtotalMateriaPrimaUSD: mpUSD,
      costoEmpaqueUSD: empUSD,
      serviciosPorcentaje: servPct,
      manoObraUSD: moUSD,
      precioVentaActualUSD: precioUSD,
      tasaCambio: tasaReceta,
    }).map((s) => ({
      etiqueta: s.label,
      precioUnitarioUSD: s.precioUnitarioUSD,
      precioUnitarioBs: Math.round(s.precioUnitarioUSD * safeUsd),
      gananciaTandaUSD: s.gananciaUSD,
      margenPct: s.margenPct,
    }));
  }

  return {
    encontrada: true,
    recetaNombre: matched.nombre,
    recetaId: matched.id,
    tipo: matched.tipo || 'general',
    rinde: `${porciones} ${porciones === 1 ? 'unidad entera' : 'porciones'}`,
    tasaDolarBCV: safeUsd,
    tasaEuroBCV: safeEur,
    pesoFinalGramos: matched.pesoFinalGramos || undefined,
    costos: {
      materiaPrimaUSD: mpUSD,
      empaqueUSD: empUSD,
      manoObraUSD: moUSD,
      manoObraDetalle: matched.manoObraDetalle,
      serviciosPorcentaje: servPct,
      serviciosUSD: servUSD,
      costoTotalUSD: totalUSD,
      costoTotalBs: totalBs,
      costoPorPorcionUSD: porcionUSD,
      costoPorPorcionBs: porcionBs,
    },
    rentabilidad: {
      precioVentaUSD: precioUSD,
      precioVentaBs: precioBs,
      gananciaNetaUSD: gananciaUSD,
      gananciaNetaBs: gananciaBs,
      margenPct,
      diagnosticoMargen,
    },
    topIngredientesCostosos,
    ingredientesCompletos,
    cortesPedazos,
    escenariosPrecio,
    advertencias,
  };
}

export function formatRecipeCostDeterministicHtml(res: RecipeCostAdvisorResult): string {
  if (res.soloEnCatalogo) {
    const pUSD = formatVe(res.catalogoPrecioVentaUSD || 0);
    const pBs = formatVe(Math.round((res.catalogoPrecioVentaUSD || 0) * res.tasaDolarBCV), 0);
    return (
      `🏷️ <b>${escapeTelegramHtml(res.catalogoProductoNombre || '')}</b> tiene un precio de venta de <b>$${pUSD}</b> (<code>${pBs} Bs</code> a BCV ${formatVe(res.tasaDolarBCV)}) <i>(precio según Catálogo: $${pUSD})</i>, pero <b>no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?</b>\n\n` +
      `Pásame los ingredientes con sus cantidades (ej: <i>"500g harina, 300g azúcar..."</i>) para registrarla.`
    );
  }

  if (!res.encontrada || !res.costos || !res.rentabilidad) {
    const avail = res.recetasDisponibles?.length
      ? `\n\nRecetas que tienes registradas:\n• ${res.recetasDisponibles.map(escapeTelegramHtml).join('\n• ')}`
      : '';
    return `🤔 No encontré esa receta en tu recetario.${avail}`;
  }

  const c = res.costos;
  const r = res.rentabilidad;
  const lines: string[] = [
    `🎂 <b>Costo real: ${escapeTelegramHtml(res.recetaNombre || '')}</b> <i>(${escapeTelegramHtml(res.rinde || '')})</i>`,
    '',
    `• Materia prima: <b>$${formatVe(c.materiaPrimaUSD)}</b>`,
    `• Empaque: <b>$${formatVe(c.empaqueUSD)}</b>`,
    `• Mano de obra: <b>$${formatVe(c.manoObraUSD)}</b>`,
  ];

  if (c.serviciosUSD > 0 || c.serviciosPorcentaje > 0) {
    lines.push(`• Servicios (${c.serviciosPorcentaje}%): <b>$${formatVe(c.serviciosUSD)}</b>`);
  }

  lines.push(
    `\n💰 <b>Costo total producción:</b> <b>$${formatVe(c.costoTotalUSD)}</b> (<code>${formatVe(c.costoTotalBs, 0)} Bs</code> a BCV ${formatVe(res.tasaDolarBCV)}) <i>(costo según Recetario: ${escapeTelegramHtml(res.recetaNombre || '')})</i>`
  );

  if (r.precioVentaUSD > 0) {
    lines.push(
      `🏷️ <b>Precio venta actual:</b> <b>$${formatVe(r.precioVentaUSD)}</b> (<code>${formatVe(r.precioVentaBs, 0)} Bs</code>) <i>(precio según Catálogo: $${formatVe(r.precioVentaUSD)})</i> → ganancia <b>$${formatVe(r.gananciaNetaUSD)}</b> (<b>${r.margenPct}%</b>)`
    );
    lines.push(`📌 <i>${escapeTelegramHtml(r.diagnosticoMargen)}</i>`);
  }

  if (res.topIngredientesCostosos.length > 0) {
    lines.push('\n🔥 <b>Lo que más pesa en el costo:</b>');
    for (const ing of res.topIngredientesCostosos.slice(0, 3)) {
      lines.push(
        `• ${escapeTelegramHtml(ing.nombre)} (${ing.cantidad} ${escapeTelegramHtml(ing.unidad)}): <b>$${formatVe(ing.costoUSD)}</b> (${ing.porcentajeDelCosto}%)`
      );
    }
  }

  if (res.cortesPedazos && res.cortesPedazos.length > 0) {
    lines.push('\n🍰 <b>Si la picas por pedazos:</b>');
    for (const cut of res.cortesPedazos) {
      lines.push(
        `• <b>${cut.pedazos} pedazos:</b> costo <b>$${formatVe(cut.costoPedazoUSD)}</b> (<code>${formatVe(cut.costoPedazoBs, 0)} Bs</code>) • venta <b>$${formatVe(cut.precioPedazoUSD)}</b> (<code>${formatVe(cut.precioPedazoBs, 0)} Bs</code>, margen ${cut.margenPct}%)`
      );
    }
  } else if (res.escenariosPrecio && res.escenariosPrecio.length > 0) {
    lines.push('\n📈 <b>Opciones de venta:</b>');
    for (const sc of res.escenariosPrecio) {
      lines.push(
        `• ${escapeTelegramHtml(sc.etiqueta)}: <b>$${formatVe(sc.precioUnitarioUSD)}</b> (<code>${formatVe(sc.precioUnitarioBs, 0)} Bs</code>) — ganancia tanda <b>$${formatVe(sc.gananciaTandaUSD)}</b> (${sc.margenPct}%)`
      );
    }
  }

  if (res.advertencias.length > 0) {
    lines.push(`\n⚠️ <i>${escapeTelegramHtml(res.advertencias.join(' '))}</i>`);
  }

  return sanitizeHtml(lines.join('\n'));
}

export async function formatRecipeCostWithGeminiOrFallback(
  res: RecipeCostAdvisorResult,
  question: string
): Promise<string> {
  const deterministic = formatRecipeCostDeterministicHtml(res);
  if (!res.encontrada || res.soloEnCatalogo || !process.env.GEMINI_API_KEY) {
    return deterministic;
  }

  const contextJson = JSON.stringify(res);
  console.log('[RecipeAdvisor B0] Contexto completo receta enviado a Gemini:', {
    receta: res.recetaNombre,
    ingredientesCompletos: res.ingredientesCompletos?.length || 0,
    cortesPedazos: res.cortesPedazos?.map((c) => c.pedazos) || [],
    contextChars: contextJson.length,
  });

  const systemInstruction = `Eres el ASESOR ADMINISTRATIVO INTERNO de "Canelia" (pastelería artesanal venezolana).
Hablas de TÚ a TÚ al dueño de Canelia (directo, franco, criollo, breve). Nunca uses lenguaje de atención al cliente.
REGLA ABSOLUTA: PROHIBIDO calcular, dividir, multiplicar o inventar números. Usa EXACTAMENTE las cifras ya cerradas en el JSON (incluyendo costoPedazoUSD y costoPedazoBs dentro de "cortesPedazos").
Cita SIEMPRE las fuentes: "(costo según Recetario: [Receta])" para costos y "(precio según Catálogo: $[P])" para precios de venta.
Muestra montos en $ USD y en Bolívares BCV cuando apliquen. Usa SOLO HTML simple de Telegram (<b>, <i>, <code>) y viñetas "•".`;

  try {
    const ai = getAI();
    const out = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Pregunta del dueño: "${question}"\n\nFicha completa cerrada de la receta:\n${contextJson}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      6000,
      'costo-receta-gemini'
    );
    const text = sanitizeHtml(out?.text || '');
    if (text && text.length >= 40) return text;
  } catch (err: any) {
    console.warn('[RecipeAdvisor] costo_receta fallback to deterministic:', err?.message || err);
  }

  return deterministic;
}

/**
 * TAREA B3 — Handler 2: `nueva_receta`
 * Construye una receta borrador lista para Firestore con precios reales de insumos de Firebase.
 */
export function buildNewDraftRecipeFromTelegram(params: {
  question: string;
  intent: AdvisorIntentResult;
  recipes: Recipe[];
  expenses: ExpenseItem[];
  addOns: AddOn[];
  usdRate: number;
  eurRate: number;
  draftRecipeId: string;
}): NewDraftRecipeBuildResult {
  const { question, intent, recipes, expenses, addOns, usdRate, eurRate, draftRecipeId } = params;
  const safeUsd = usdRate > 0 ? usdRate : 928.55;
  const safeEur = eurRate > 0 ? eurRate : 1016.3;

  const activeAddOns = (addOns || []).filter((a) => a.activo && a.nombre.trim().length > 0);
  const recalculated = recalculateAllRecipes(recipes, expenses, safeEur);

  // Resolve recipe title
  let recipeTitle = (intent.receta || '').trim();
  if (!recipeTitle) {
    const nameMatch = question.match(
      /(?:nueva\s+receta|crear\s+receta|agregar\s+receta|guardar\s+receta)\s*:?\s*(?:de\s+)?([^:\n,]+?)(?::|\s+con\b|\s+lleva\b|$)/i
    );
    if (nameMatch?.[1]) {
      recipeTitle = nameMatch[1].trim();
    }
  }

  const parsedIngredients: ParsedIntentIngredient[] =
    intent.ingredientes && intent.ingredientes.length > 0
      ? [...intent.ingredientes]
      : fallbackParseIngredientsFromText(question, activeAddOns);

  if (!recipeTitle) {
    return {
      valido: false,
      preguntaAclaracion: '🤔 ¿Qué nombre le pongo a esa nueva receta? Dime el nombre junto con los ingredientes.',
      ingredientesDetalle: [],
      faltantes: [],
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      costoMateriaPrimaUSD: 0,
      costoMateriaPrimaBs: 0,
      precioSugerido50USD: 0,
      precioSugerido50Bs: 0,
      precioSugerido55USD: 0,
      precioSugerido55Bs: 0,
    };
  }

  if (parsedIngredients.length === 0) {
    return {
      valido: false,
      preguntaAclaracion: `🤔 ¿Qué ingredientes y cantidades lleva "${recipeTitle}"? Pásamelos para armarte el borrador con los costos reales.`,
      ingredientesDetalle: [],
      faltantes: [],
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: safeEur,
      costoMateriaPrimaUSD: 0,
      costoMateriaPrimaBs: 0,
      precioSugerido50USD: 0,
      precioSugerido50Bs: 0,
      precioSugerido55USD: 0,
      precioSugerido55Bs: 0,
    };
  }

  const builtIngredients: RecipeIngredient[] = [];
  const ingredientesDetalle: NewDraftRecipeBuildResult['ingredientesDetalle'] = [];
  const faltantes: string[] = [];

  parsedIngredients.forEach((ing, idx) => {
    const cleanUnit = mapConsumptionUnit(ing.unidad);
    const qty = ing.cantidad && ing.cantidad > 0 ? ing.cantidad : 0;
    const cheapest =
      findCheapestExpenseForIngredient(ing.nombre, expenses) ||
      findFallbackIngredientPriceInRecipes(ing.nombre, recalculated);

    const ingId = `${draftRecipeId}-ing-${idx + 1}`;

    if (!cheapest) {
      faltantes.push(`${ing.nombre}: sin precio registrado en gastos`);
      ingredientesDetalle.push({
        nombre: ing.nombre,
        cantidad: qty > 0 ? qty : undefined,
        unidad: qty > 0 ? cleanUnit : undefined,
        estado: 'falta_precio',
        costoUSD: 0,
        costoBs: 0,
        nota: 'Sin precio en gastos',
      });
      builtIngredients.push({
        id: ingId,
        nombreInsumo: ing.nombre,
        categoriaItem: 'materia_prima',
        cantidadConsumo: qty > 0 ? qty : 1,
        unidadConsumo: qty > 0 ? cleanUnit : 'unidad',
        cantidadCompraReferencia: 1,
        unidadCompraReferencia: cleanUnit,
        costoCompraUSD: 0,
        costoUnitarioBaseUSD: 0,
        costoTotalUSD: 0,
        costoTotalBs: 0,
        origenPrecio: 'manual',
        insumoGastoDetalle: 'Sin precio en gastos (completar en Recetario)',
      });
      return;
    }

    const refLabel = `$${cheapest.unitReferenceCostUSD.toFixed(2)}/${cheapest.unitReferenceLabel}`;
    if (qty <= 0) {
      faltantes.push(`${ing.nombre}: falta cantidad (ref ${refLabel})`);
      ingredientesDetalle.push({
        nombre: ing.nombre,
        estado: 'falta_cantidad',
        costoUSD: 0,
        costoBs: 0,
        nota: `Falta cantidad (ref ${refLabel})`,
      });
      builtIngredients.push({
        id: ingId,
        nombreInsumo: ing.nombre,
        categoriaItem: 'materia_prima',
        matchedExpenseId: cheapest.expenseId,
        cantidadConsumo: 0,
        unidadConsumo: cleanUnit,
        cantidadCompraReferencia: 1,
        unidadCompraReferencia: cheapest.unitReferenceLabel,
        costoCompraUSD: Number(cheapest.unitReferenceCostUSD.toFixed(2)),
        costoUnitarioBaseUSD: cheapest.costoBaseUSD,
        costoTotalUSD: 0,
        costoTotalBs: 0,
        origenPrecio: 'manual',
        insumoGastoDetalle: `${cheapest.descripcionCompra} (falta cantidad)`,
      });
      return;
    }

    const isWeightCons =
      cleanUnit === 'g' || cleanUnit === 'kg' || cleanUnit === 'cucharada' || cleanUnit === 'taza' || cleanUnit === 'pizca';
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
      faltantes.push(
        `${ing.nombre} (${qty} ${ing.unidad || cleanUnit}): está comprado por ${cheapest.unitReferenceLabel} (${refLabel}), falta medida compatible`
      );
      ingredientesDetalle.push({
        nombre: ing.nombre,
        cantidad: qty,
        unidad: ing.unidad || cleanUnit,
        estado: 'unidad_incompatible',
        costoUSD: 0,
        costoBs: 0,
        nota: `Comprado por ${cheapest.unitReferenceLabel} (${refLabel})`,
      });
      builtIngredients.push({
        id: ingId,
        nombreInsumo: ing.nombre,
        categoriaItem: 'materia_prima',
        matchedExpenseId: cheapest.expenseId,
        cantidadConsumo: qty,
        unidadConsumo: cleanUnit,
        cantidadCompraReferencia: 1,
        unidadCompraReferencia: cheapest.unitReferenceLabel,
        costoCompraUSD: Number(cheapest.unitReferenceCostUSD.toFixed(2)),
        costoUnitarioBaseUSD: cheapest.costoBaseUSD,
        costoTotalUSD: 0,
        costoTotalBs: 0,
        origenPrecio: 'manual',
        insumoGastoDetalle: `${cheapest.descripcionCompra} (verificar unidad)`,
      });
      return;
    }

    const calc = calculateIngredientCost(qty, cleanUnit, cheapest, undefined, safeEur);
    const costoUSD = Number(calc.costoTotalUSD.toFixed(2));
    const costoBs = Math.round(calc.costoTotalUSD * safeUsd);

    ingredientesDetalle.push({
      nombre: ing.nombre,
      cantidad: qty,
      unidad: cleanUnit,
      estado: 'calculado',
      costoUSD,
      costoBs,
    });

    builtIngredients.push({
      id: ingId,
      nombreInsumo: ing.nombre,
      categoriaItem: 'materia_prima',
      matchedExpenseId: calc.matchedExpenseId,
      cantidadConsumo: qty,
      unidadConsumo: cleanUnit,
      cantidadCompraReferencia: calc.cantidadCompraReferencia,
      unidadCompraReferencia: calc.unidadCompraReferencia,
      costoCompraUSD: calc.costoCompraUSD,
      costoUnitarioBaseUSD: calc.costoUnitarioBaseUSD,
      costoTotalUSD: calc.costoTotalUSD,
      costoTotalBs: calc.costoTotalBs,
      origenPrecio: calc.origenPrecio,
      insumoGastoDetalle: calc.insumoGastoDetalle,
    });
  });

  const porciones =
    intent.cantidad && intent.cantidad > 1 && /porcion|unidad|galleta|rol/i.test(intent.unidad || '')
      ? Math.round(intent.cantidad)
      : 1;

  const baseSummary = computeRecipeEscandalloSummary({
    ingredientes: builtIngredients,
    precioVentaUSD: 0,
    rendimientoPorciones: porciones,
    serviciosPorcentaje: 0,
    manoObraUSD: 0,
    tasaCambio: safeEur,
  });

  const costoMateriaPrimaUSD = baseSummary.subtotalMateriaPrimaUSD;
  const costoMateriaPrimaBs = Math.round(costoMateriaPrimaUSD * safeUsd);
  const precioSugerido50USD = costoMateriaPrimaUSD > 0 ? Number((costoMateriaPrimaUSD / 0.5).toFixed(2)) : 0;
  const precioSugerido50Bs = Math.round(precioSugerido50USD * safeUsd);
  const precioSugerido55USD = costoMateriaPrimaUSD > 0 ? Number((costoMateriaPrimaUSD / 0.45).toFixed(2)) : 0;
  const precioSugerido55Bs = Math.round(precioSugerido55USD * safeUsd);

  const finalSummary = computeRecipeEscandalloSummary({
    ingredientes: builtIngredients,
    precioVentaUSD: precioSugerido50USD,
    rendimientoPorciones: porciones,
    serviciosPorcentaje: 0,
    manoObraUSD: 0,
    tasaCambio: safeEur,
  });

  const formattedTitle =
    recipeTitle.charAt(0).toUpperCase() + recipeTitle.slice(1);
  const today = getCaracasTodayDate();
  const draftRecipe: Recipe = {
    id: draftRecipeId,
    nombre: `[BORRADOR] ${formattedTitle}`,
    tipo: porciones > 1 ? 'porcion' : 'grande',
    rendimientoPorciones: porciones,
    tasaCambioAplicada: safeEur,
    ingredientes: builtIngredients,
    subtotalMateriaPrimaUSD: finalSummary.subtotalMateriaPrimaUSD,
    costoEmpaqueUSD: finalSummary.costoEmpaqueUSD,
    costoReabastecimientoUSD: finalSummary.costoReabastecimientoUSD,
    reabastecimientoPorcentaje: finalSummary.reabastecimientoPorcentaje,
    serviciosPorcentaje: finalSummary.serviciosPorcentaje,
    costoServiciosUSD: finalSummary.costoServiciosUSD,
    manoObraUSD: finalSummary.manoObraUSD,
    manoObraDetalle: 'Pendiente por definir en Recetario',
    manoObraPorcentaje: finalSummary.manoObraPorcentaje,
    costoTotalProduccionUSD: finalSummary.costoTotalProduccionUSD,
    costoTotalProduccionBs: finalSummary.costoTotalProduccionBs,
    costoPorPorcionUSD: finalSummary.costoPorPorcionUSD,
    costoPorPorcionBs: finalSummary.costoPorPorcionBs,
    precioVentaUSD: precioSugerido50USD,
    margenGananciaPorcentaje: finalSummary.margenGananciaPorcentaje,
    gananciaEstimadaUSD: finalSummary.gananciaEstimadaUSD,
    notas: `📝 Borrador creado por Telegram (${today}). Completa empaque, mano de obra, servicios y revisa insumos faltantes en tu Recetario.`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  return {
    valido: true,
    draftRecipe,
    ingredientesDetalle,
    faltantes,
    tasaDolarBCV: safeUsd,
    tasaEuroBCV: safeEur,
    costoMateriaPrimaUSD,
    costoMateriaPrimaBs,
    precioSugerido50USD,
    precioSugerido50Bs,
    precioSugerido55USD,
    precioSugerido55Bs,
  };
}

export function formatNewRecipeDraftDeterministicHtml(res: NewDraftRecipeBuildResult): string {
  if (!res.valido || !res.draftRecipe) {
    return escapeTelegramHtml(
      res.preguntaAclaracion || '🤔 Pásame el nombre y los ingredientes de la receta para guardarte el borrador.'
    );
  }

  const lines: string[] = [
    `📝 <b>Borrador guardado en Recetario: ${escapeTelegramHtml(res.draftRecipe.nombre)}</b>`,
    `📐 Rinde: <i>${res.draftRecipe.rendimientoPorciones} ${res.draftRecipe.rendimientoPorciones === 1 ? 'unidad' : 'porciones'}</i>`,
    '\n🥣 <b>Desglose de ingredientes:</b>',
  ];

  for (const ing of res.ingredientesDetalle) {
    if (ing.estado === 'calculado') {
      lines.push(
        `• <b>${escapeTelegramHtml(ing.nombre)}</b> (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')}): <b>$${formatVe(ing.costoUSD)}</b> (<code>${formatVe(ing.costoBs, 0)} Bs</code>)`
      );
    } else {
      lines.push(
        `• ⚠️ <b>${escapeTelegramHtml(ing.nombre)}</b>${ing.cantidad ? ` (${ing.cantidad} ${escapeTelegramHtml(ing.unidad || '')})` : ''}: <i>${escapeTelegramHtml(ing.nota || 'sin precio')}</i>`
      );
    }
  }

  lines.push(
    `\n💰 <b>Materia prima calculada:</b> <b>$${formatVe(res.costoMateriaPrimaUSD)}</b> (<code>${formatVe(res.costoMateriaPrimaBs, 0)} Bs</code> a BCV ${formatVe(res.tasaDolarBCV)})`
  );

  if (res.precioSugerido50USD > 0) {
    lines.push(
      `📈 <b>Referencia sugerida (solo insumos):</b> 50% → <b>$${formatVe(res.precioSugerido50USD)}</b> (<code>${formatVe(res.precioSugerido50Bs, 0)} Bs</code>) · 55% → <b>$${formatVe(res.precioSugerido55USD)}</b>`
    );
  }

  if (res.faltantes.length > 0) {
    lines.push(`\n⚠️ <b>Faltantes en el borrador:</b>\n• ${res.faltantes.map(escapeTelegramHtml).join('\n• ')}`);
  }

  lines.push(
    `\n💡 <i>Ojo: todavía falta agregar empaque, mano de obra y servicios en el Recetario. Si quieres deshacer este borrador usa el botón de abajo.</i>`
  );

  return sanitizeHtml(lines.join('\n'));
}

export async function formatNewRecipeDraftWithGeminiOrFallback(
  res: NewDraftRecipeBuildResult,
  question: string
): Promise<string> {
  const deterministic = formatNewRecipeDraftDeterministicHtml(res);
  if (!res.valido || !res.draftRecipe || !process.env.GEMINI_API_KEY) {
    return deterministic;
  }

  const systemInstruction = `Eres el ASESOR ADMINISTRATIVO INTERNO de "Canelia" en Telegram.
Hablas de TÚ a TÚ al dueño (tono venezolano directo y claro).
Confirma que el borrador de receta YA quedó guardado en su Recetario de Firebase y resume el desglose usando EXACTAMENTE las cifras cerradas del JSON (PROHIBIDO calcular o inventar datos). Recuérdale con franqueza qué falta completar (empaque, mano de obra, servicios o insumos faltantes).
Usa SOLO HTML simple de Telegram (<b>, <i>, <code>) y viñetas "•".`;

  const closedContext = {
    nombreBorrador: res.draftRecipe.nombre,
    rinde: res.draftRecipe.rendimientoPorciones,
    ingredientesDetalle: res.ingredientesDetalle,
    costoMateriaPrimaUSD: res.costoMateriaPrimaUSD,
    costoMateriaPrimaBs: res.costoMateriaPrimaBs,
    precioSugerido50USD: res.precioSugerido50USD,
    precioSugerido50Bs: res.precioSugerido50Bs,
    precioSugerido55USD: res.precioSugerido55USD,
    precioSugerido55Bs: res.precioSugerido55Bs,
    faltantes: res.faltantes,
    tasaDolarBCV: res.tasaDolarBCV,
  };

  try {
    const ai = getAI();
    const out = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Mensaje del dueño: "${question}"\n\nJSON cerrado de borrador:\n${JSON.stringify(closedContext)}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      6000,
      'nueva-receta-gemini'
    );
    const text = sanitizeHtml(out?.text || '');
    if (text && text.length >= 40) return text;
  } catch (err: any) {
    console.warn('[RecipeAdvisor] nueva_receta fallback to deterministic:', err?.message || err);
  }

  return deterministic;
}
