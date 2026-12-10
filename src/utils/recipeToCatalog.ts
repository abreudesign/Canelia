import { CostDistributionConfig, ProductCatalogItem, Recipe } from '../types';
import { normalizeText } from './recipeCostEngine';
import { resolveProductSymbol } from '../components/ProductSymbolIcon';

export interface ComputedCatalogMargins {
  reabPct: number;
  mamaPct: number;
  gasPct: number;
  gananciaPct: number;
  costos: CostDistributionConfig;
  totalProductionCostUSD: number;
  usedFallback: boolean;
  warningReason?: string;
}

/**
 * Finds the linked ProductCatalogItem for a given Recipe by explicit ID first,
 * then by exact normalized name match.
 */
export function findLinkedCatalogProduct(
  recipe: Recipe,
  catalog: ProductCatalogItem[] = []
): ProductCatalogItem | undefined {
  if (!recipe || !catalog || catalog.length === 0) return undefined;

  if (recipe.catalogProductId) {
    const byId = catalog.find((c) => c.id === recipe.catalogProductId);
    if (byId) return byId;
  }

  const normRecipe = normalizeText(recipe.nombre || '');
  if (!normRecipe) return undefined;

  return catalog.find((c) => normalizeText(c.nombre || '') === normRecipe);
}

/**
 * Finds the linked Recipe for a given ProductCatalogItem.
 */
export function findLinkedRecipeForCatalogItem(
  item: ProductCatalogItem,
  recipes: Recipe[] = []
): Recipe | undefined {
  if (!item || !recipes || recipes.length === 0) return undefined;

  const byId = recipes.find((r) => r.catalogProductId === item.id);
  if (byId) return byId;

  const normItem = normalizeText(item.nombre || '');
  if (!normItem) return undefined;

  return recipes.find((r) => normalizeText(r.nombre || '') === normItem);
}

/**
 * Picks a sensible initial fixed selling price in USD from a recipe.
 * Returns 0 if no price or production cost baseline is available.
 */
export function getSuggestedRecipePriceUSD(recipe: Recipe): number {
  if (recipe.precioVentaUSD && recipe.precioVentaUSD > 0) {
    return Number(recipe.precioVentaUSD.toFixed(2));
  }

  if (recipe.proyeccionPrecios && recipe.proyeccionPrecios.length > 0) {
    const baseScenario =
      recipe.proyeccionPrecios.find((p) => p.esBase) || recipe.proyeccionPrecios[0];
    if (baseScenario && baseScenario.unidadesVenta > 0 && baseScenario.precioUnitarioUSD > 0) {
      return Number((baseScenario.unidadesVenta * baseScenario.precioUnitarioUSD).toFixed(2));
    }
  }

  if (recipe.costoTotalProduccionUSD && recipe.costoTotalProduccionUSD > 0) {
    return Math.max(1, Math.ceil(recipe.costoTotalProduccionUSD * 2));
  }

  return 0;
}

/**
 * Computes exact 4-way escandallo percentages (0-100) and normalized 0-1 CostDistributionConfig
 * summing to 1.0000 for a recipe at a fixed selling price in USD.
 */
export function computeCatalogMarginsForRecipe(
  recipe: Recipe,
  targetPriceUSD: number,
  fallbackConfig: CostDistributionConfig
): ComputedCatalogMargins {
  const reabFromIngredients = (recipe.ingredientes || []).reduce(
    (sum, ing) => sum + (ing.costoTotalUSD || 0),
    0
  );
  const reabCostUSD =
    recipe.costoReabastecimientoUSD !== undefined && recipe.costoReabastecimientoUSD > 0
      ? recipe.costoReabastecimientoUSD
      : reabFromIngredients > 0
      ? Number(reabFromIngredients.toFixed(2))
      : recipe.costoTotalProduccionUSD > 0 && !recipe.manoObraUSD && !recipe.costoServiciosUSD
      ? recipe.costoTotalProduccionUSD
      : 0;

  const manoObraUSD = recipe.manoObraUSD && recipe.manoObraUSD > 0 ? recipe.manoObraUSD : 0;
  const serviciosPctBase =
    recipe.serviciosPorcentaje && recipe.serviciosPorcentaje > 0
      ? recipe.serviciosPorcentaje
      : targetPriceUSD > 0 && recipe.costoServiciosUSD && recipe.costoServiciosUSD > 0
      ? (recipe.costoServiciosUSD / targetPriceUSD) * 100
      : 0;

  const servicesUSD = targetPriceUSD > 0 ? targetPriceUSD * (serviciosPctBase / 100) : 0;
  const totalProductionCostUSD = Number((reabCostUSD + manoObraUSD + servicesUSD).toFixed(2));

  // If targetPriceUSD matches recipe.precioVentaUSD and recipe already stores valid percentages
  const sameAsRecipePrice =
    recipe.precioVentaUSD &&
    recipe.precioVentaUSD > 0 &&
    Math.abs(targetPriceUSD - recipe.precioVentaUSD) < 0.01;

  if (
    sameAsRecipePrice &&
    recipe.reabastecimientoPorcentaje !== undefined &&
    recipe.reabastecimientoPorcentaje > 0
  ) {
    const reabPct = Number(recipe.reabastecimientoPorcentaje.toFixed(1));
    const mamaPct = Number((recipe.manoObraPorcentaje ?? 0).toFixed(1));
    const gasPct = Number((recipe.serviciosPorcentaje ?? 0).toFixed(1));
    const gananciaPct = Number((100 - reabPct - mamaPct - gasPct).toFixed(1));

    if (reabPct >= 0 && mamaPct >= 0 && gasPct >= 0 && gananciaPct >= 0) {
      const reab = Number((reabPct / 100).toFixed(4));
      const mama = Number((mamaPct / 100).toFixed(4));
      const gas = Number((gasPct / 100).toFixed(4));
      const gan = Number((1 - reab - mama - gas).toFixed(4));

      return {
        reabPct,
        mamaPct,
        gasPct,
        gananciaPct,
        costos: {
          reabastecimiento: reab,
          pagoMama: mama,
          luzGas: gas,
          gananciaLimpia: gan,
        },
        totalProductionCostUSD: recipe.costoTotalProduccionUSD || totalProductionCostUSD,
        usedFallback: false,
      };
    }
  }

  // Compute margins dynamically for the chosen fixed price
  if (targetPriceUSD > 0 && (reabCostUSD > 0 || manoObraUSD > 0)) {
    const reabPct = Number(((reabCostUSD / targetPriceUSD) * 100).toFixed(1));
    const mamaPct = Number(((manoObraUSD / targetPriceUSD) * 100).toFixed(1));
    const gasPct = Number(serviciosPctBase.toFixed(1));
    const gananciaPct = Number((100 - reabPct - mamaPct - gasPct).toFixed(1));

    if (reabPct >= 0 && mamaPct >= 0 && gasPct >= 0 && gananciaPct >= 0) {
      const reab = Number((reabPct / 100).toFixed(4));
      const mama = Number((mamaPct / 100).toFixed(4));
      const gas = Number((gasPct / 100).toFixed(4));
      const gan = Number((1 - reab - mama - gas).toFixed(4));

      return {
        reabPct,
        mamaPct,
        gasPct,
        gananciaPct,
        costos: {
          reabastecimiento: reab,
          pagoMama: mama,
          luzGas: gas,
          gananciaLimpia: gan,
        },
        totalProductionCostUSD,
        usedFallback: false,
      };
    }

    return {
      reabPct: Number((fallbackConfig.reabastecimiento * 100).toFixed(1)),
      mamaPct: Number((fallbackConfig.pagoMama * 100).toFixed(1)),
      gasPct: Number((fallbackConfig.luzGas * 100).toFixed(1)),
      gananciaPct: Number((fallbackConfig.gananciaLimpia * 100).toFixed(1)),
      costos: { ...fallbackConfig },
      totalProductionCostUSD,
      usedFallback: true,
      warningReason:
        'El precio es menor al costo de producción; se aplicarán los márgenes globales por defecto.',
    };
  }

  return {
    reabPct: Number((fallbackConfig.reabastecimiento * 100).toFixed(1)),
    mamaPct: Number((fallbackConfig.pagoMama * 100).toFixed(1)),
    gasPct: Number((fallbackConfig.luzGas * 100).toFixed(1)),
    gananciaPct: Number((fallbackConfig.gananciaLimpia * 100).toFixed(1)),
    costos: { ...fallbackConfig },
    totalProductionCostUSD,
    usedFallback: true,
    warningReason:
      targetPriceUSD <= 0
        ? 'Define un precio de venta válido (> $0).'
        : 'La receta no tiene costos detallados; se usarán los márgenes globales.',
  };
}

export function buildRecipeCatalogDescription(recipe: Recipe): string {
  const parts: string[] = [];
  if (recipe.rendimientoPorciones && recipe.rendimientoPorciones > 0) {
    parts.push(`${recipe.rendimientoPorciones} porc.`);
  }
  if (recipe.pesoFinalGramos && recipe.pesoFinalGramos > 0) {
    parts.push(`${recipe.pesoFinalGramos} g`);
  }
  const metaPrefix = parts.length > 0 ? parts.join(' • ') : '';

  const rawNotas = (recipe.notas || '').trim();
  if (rawNotas) {
    const firstSentence = rawNotas.split(/[.!?\n]/)[0]?.trim() || '';
    if (firstSentence && firstSentence.length <= 75) {
      return metaPrefix ? `${metaPrefix} — ${firstSentence}` : firstSentence;
    }
  }

  if (metaPrefix) {
    return `Receta artesanal (${metaPrefix})`;
  }
  return 'Producto adaptado desde el recetario';
}

/**
 * Adapts a Recipe into a standalone ProductCatalogItem with a fixed precioSugeridoUSD
 * and frozen escandallo margins (does NOT auto-vary later when recipe costs change).
 */
export function buildCatalogItemFromRecipe(params: {
  recipe: Recipe;
  fallbackConfig: CostDistributionConfig;
  fixedPriceUSD?: number;
  customName?: string;
  customDescription?: string;
  existingItem?: ProductCatalogItem;
}): {
  catalogItem: ProductCatalogItem;
  margins: ComputedCatalogMargins;
} {
  const {
    recipe,
    fallbackConfig,
    fixedPriceUSD,
    customName,
    customDescription,
    existingItem,
  } = params;

  const resolvedPrice =
    fixedPriceUSD !== undefined && fixedPriceUSD > 0
      ? Number(fixedPriceUSD.toFixed(2))
      : getSuggestedRecipePriceUSD(recipe);

  const safePrice = resolvedPrice > 0 ? resolvedPrice : 1;
  const margins = computeCatalogMarginsForRecipe(recipe, safePrice, fallbackConfig);

  const generatedId =
    existingItem?.id ||
    recipe.catalogProductId ||
    `prod-rec-${recipe.id.replace(/^rec(ipe)?-/, '')}`;

  const resolvedIcon =
    recipe.icono || resolveProductSymbol(recipe.nombre, recipe.icono, recipe.id);

  const catalogItem: ProductCatalogItem = {
    id: generatedId,
    nombre: (customName || recipe.nombre || 'PRODUCTO').trim().toUpperCase(),
    precioSugeridoUSD: safePrice,
    descripcion:
      customDescription !== undefined
        ? customDescription.trim()
        : existingItem?.descripcion || buildRecipeCatalogDescription(recipe),
    categoria: existingItem?.categoria || 'Recetario',
    tipo: recipe.tipo || existingItem?.tipo || 'grande',
    icono: existingItem?.icono || resolvedIcon,
    personalizarCostos: true,
    costos: margins.costos,
  };

  return { catalogItem, margins };
}
