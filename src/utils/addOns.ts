import { AddOn, ProductCatalogItem, Recipe } from '../types.js';

export interface AddOnCostCalculation {
  costoPorcionUSD: number;
  costoPorcionBs: number;
  sourceName: string;
  sourceDetail: string;
  isValid: boolean;
}

/**
 * Derives the real-time portion cost and source label for an AddOn.
 * - If fuente === 'receta': derives from the recipe's cost per portion.
 * - If fuente === 'insumo': derives from the catalog item price multiplied by the quantity used.
 */
export function calculateAddOnDerivedCost(
  addon: Pick<AddOn, 'fuente' | 'refId' | 'cantidadInsumo' | 'costoPorcionBs'>,
  recipes: Recipe[] = [],
  catalog: ProductCatalogItem[] = [],
  tasaCambio: number = 938.4
): AddOnCostCalculation {
  const safeTasa = tasaCambio > 0 ? tasaCambio : 938.4;

  if (addon.fuente === 'receta') {
    const recipe = recipes.find((r) => r.id === addon.refId);
    if (recipe) {
      const portions = recipe.rendimientoPorciones > 0 ? recipe.rendimientoPorciones : 1;
      const costoUSD = recipe.costoPorPorcionUSD && recipe.costoPorPorcionUSD > 0
        ? recipe.costoPorPorcionUSD
        : Number(((recipe.costoTotalProduccionUSD || 0) / portions).toFixed(2));
      const effectiveTasa = recipe.tasaCambioAplicada && recipe.tasaCambioAplicada > 0
        ? recipe.tasaCambioAplicada
        : safeTasa;
      const costoBs = recipe.costoPorPorcionBs && recipe.costoPorPorcionBs > 0
        ? recipe.costoPorPorcionBs
        : Math.round(costoUSD * effectiveTasa);

      return {
        costoPorcionUSD: costoUSD,
        costoPorcionBs: costoBs,
        sourceName: recipe.nombre,
        sourceDetail: `Receta • Rinde ${portions} porc.`,
        isValid: true,
      };
    }
  } else if (addon.fuente === 'insumo') {
    const item = catalog.find((c) => c.id === addon.refId);
    if (item) {
      const unitPriceUSD = item.precioSugeridoUSD || 0;
      const qty = addon.cantidadInsumo !== undefined && addon.cantidadInsumo > 0 ? addon.cantidadInsumo : 1;
      const costoUSD = Number((unitPriceUSD * qty).toFixed(2));
      const costoBs = Math.round(costoUSD * safeTasa);

      return {
        costoPorcionUSD: costoUSD,
        costoPorcionBs: costoBs,
        sourceName: item.nombre,
        sourceDetail: `Insumo • ${qty} ${addon.fuente === 'insumo' ? 'unid/kg' : ''}`,
        isValid: true,
      };
    }
  }

  // Fallback if reference record not found
  const fallbackBs = addon.costoPorcionBs || 0;
  const fallbackUSD = Number((fallbackBs / safeTasa).toFixed(2));

  return {
    costoPorcionUSD: fallbackUSD,
    costoPorcionBs: fallbackBs,
    sourceName: addon.fuente === 'receta' ? 'Receta no encontrada' : 'Insumo no encontrado',
    sourceDetail: 'Referencia fija',
    isValid: false,
  };
}

/**
 * Calculates net profit and percentage margin in real time:
 * Margen % = ((precio - costo) / precio) * 100
 */
export function calculateAddOnMargin(costoBs: number, precioBs: number) {
  const gananciaBs = precioBs - costoBs;
  const margenPct = precioBs > 0 ? Number(((gananciaBs / precioBs) * 100).toFixed(1)) : 0;
  return {
    gananciaBs,
    margenPct,
    isProfitable: gananciaBs >= 0,
  };
}
