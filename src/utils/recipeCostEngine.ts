import { CakePortionConfig, ConsumptionUnit, ExpenseItem, MoldKey, MoldProjectionConfig, PriceScenarioConfig, Recipe, RecipeIngredient } from '../types.js';

/**
 * Normalizes text for reliable matching (removes accents, lowercase, removes symbols)
 */
export function normalizeText(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeKeepingDecimals(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[^a-z0-9.\s]/g, ' ')
    .replace(/(\d)\.(\d)/g, '$1__DEC__$2')
    .replace(/\./g, ' ')
    .replace(/__DEC__/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface UnitCostAnalysis {
  baseUnit: 'g' | 'ml' | 'unidad';
  costoBaseUSD: number; // Costo por gramo, por ml o por unidad
  unitReferenceCostUSD: number; // Precio unitario estándar: por 1 kg, por 1 L, o por 1 unidad
  unitReferenceLabel: 'kg' | 'L' | 'unidad';
  cantidadCompra: number;
  unidadCompra: string;
  costoCompraUSD: number; // Monto total de la factura/compra
  descripcionCompra: string;
  expenseId: string;
  fechaCompra: string;
  proveedor: string;
}

/**
 * Computes base unit cost (per gram, per ml, or per unit) and 1-unit reference price from an ExpenseItem
 */
export function analyzeExpenseUnitCost(expense: ExpenseItem): UnitCostAnalysis | null {
  if (!expense) return null;
  const totalUSD = expense.costoUSD > 0
    ? expense.costoUSD
    : (expense.tasaDolar > 0 && expense.costoBs > 0 ? expense.costoBs / expense.tasaDolar : 0);
  if (totalUSD <= 0) return null;

  const normUnit = normalizeText(expense.unidad || '');
  const normPeso = normalizeText(expense.pesoOContenido || '');
  const normNombre = normalizeText(expense.nombre || '');
  const decPeso = normalizeKeepingDecimals(expense.pesoOContenido || '');
  const decNombre = normalizeKeepingDecimals(expense.nombre || '');
  const cantidad = expense.cantidad > 0 ? expense.cantidad : 1;

  // 1. Check if pesoOContenido or nombre specifies packages or multipliers (e.g. "bulto de 50 kg", "carton de 30 unidades")
  let totalGrams = 0;
  let totalMl = 0;
  let totalUnits = 0;

  // Check eggs (cartón / unidades)
  if (normNombre.includes('huevo') || normNombre.includes('huevos') || normPeso.includes('huevo')) {
    const unitPackMatch = normUnit.match(/carton\s*(\d+)/);
    const packMatch =
      normPeso.match(/(\d+)\s*(?:unidades?|huevos?|u\b|pzas?|piezas?)/) ||
      normNombre.match(/(\d+)\s*(?:unidades?|huevos?|u\b|pzas?|piezas?)/) ||
      normPeso.match(/(?:de|x|con)\s*(\d+)\b/) ||
      normNombre.match(/(?:de|x|con)\s*(\d+)\b/) ||
      (normPeso.includes('medio carton') || normNombre.includes('medio carton') ? ['15', '15'] : null) ||
      normPeso.match(/(?:^|\s)(6|12|15|18|20|24|30|60)(?:\s|$)/) ||
      normNombre.match(/(?:^|\s)(6|12|15|18|20|24|30|60)(?:\s|$)/) ||
      unitPackMatch;
    const parsedPackSize = packMatch ? parseInt(packMatch[1], 10) : 0;
    const isMedioCarton =
      normPeso.includes('medio carton') ||
      normNombre.includes('medio carton') ||
      normUnit.includes('medio');
    const isCartonPack =
      normUnit.includes('carton') ||
      normUnit.includes('caja') ||
      normUnit.includes('paquete') ||
      normNombre.includes('carton') ||
      normPeso.includes('carton');

    const isUnitWord = normUnit.includes('unidad') || normUnit === 'u' || normUnit === '';
    const isWeightOrVol =
      normUnit === 'kg' ||
      normUnit.includes('kilo') ||
      normUnit === 'g' ||
      normUnit.includes('gramo') ||
      normUnit === 'l' ||
      normUnit.includes('litro') ||
      normUnit === 'ml';

    if (!isWeightOrVol && (isCartonPack || parsedPackSize > 0 || isUnitWord)) {
      const packSize = parsedPackSize > 1 ? parsedPackSize : (isMedioCarton ? 15 : 30);
      if (isUnitWord) {
        // When unit is "unidades": if cantidad <= 3 and a carton/pack size (> 1) is indicated (e.g. 1 carton of 30, or "HUEVOS DE 12"),
        // multiply cantidad * packSize; otherwise cantidad IS already the exact egg count (e.g. 6, 12, 15, 30, 60).
        totalUnits = cantidad <= 3 && (parsedPackSize > 1 || isCartonPack)
          ? cantidad * packSize
          : cantidad;
      } else {
        // Guard against double-multiplying when unit is 'carton30' / 'carton' / 'caja' AND cantidad already equals the individual egg count
        // (e.g. Telegram/manual entry: cantidad=30, unidad='carton30', costoUSD=4.25 -> 30 eggs, NOT 30 * 30 = 900 eggs!).
        const multipliedUnits = cantidad * packSize;
        const unitCostIfMultiplied = multipliedUnits > 0 ? totalUSD / multipliedUnits : 0;
        const alreadyIndividualCount = cantidad >= 6 && unitCostIfMultiplied < 0.06;
        totalUnits = alreadyIndividualCount ? cantidad : multipliedUnits;
      }
      const costPerUnit = totalUSD / totalUnits;
      return {
        baseUnit: 'unidad',
        costoBaseUSD: costPerUnit,
        unitReferenceCostUSD: Number(costPerUnit.toFixed(4)),
        unitReferenceLabel: 'unidad',
        cantidadCompra: cantidad,
        unidadCompra: totalUnits >= 30 && totalUnits % 30 === 0 ? 'cartón (30 unidades)' : 'unidades',
        costoCompraUSD: totalUSD,
        descripcionCompra: `${expense.nombre} ($${costPerUnit.toFixed(3)}/u • ${totalUnits} huevos por $${totalUSD.toFixed(2)})`,
        expenseId: expense.id,
        fechaCompra: expense.fecha,
        proveedor: expense.proveedor,
      };
    }
  }

  // Weight check in pesoOContenido or nombre (e.g. "50 kg", "0.56 kg", "0.445 kg", "500 g")
  const kgMatch = decPeso.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kilogramos?)\b/)
    || decNombre.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kilogramos?)\b/);
  if (kgMatch && kgMatch[1]) {
    const kgVal = parseFloat(kgMatch[1]);
    if (!isNaN(kgVal) && kgVal > 0) {
      // Avoid squaring when user/ticket enters cantidad=0.97, unidad='kg', pesoOContenido='0.97 kg'
      if ((normUnit === 'kg' || normUnit.includes('kilo')) && Math.abs(kgVal - cantidad) < 0.001) {
        totalGrams = cantidad * 1000;
      } else {
        totalGrams = cantidad * kgVal * 1000;
      }
    }
  }

  const gMatch = decPeso.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|gramos?)\b/)
    || decNombre.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|gramos?)\b/);
  if (gMatch && gMatch[1] && totalGrams === 0) {
    const gVal = parseFloat(gMatch[1]);
    if (!isNaN(gVal) && gVal > 0) {
      if ((normUnit === 'g' || normUnit.includes('gramo')) && Math.abs(gVal - cantidad) < 0.001) {
        totalGrams = cantidad;
      } else {
        totalGrams = cantidad * gVal;
      }
    }
  }

  // Volume check in pesoOContenido or nombre (e.g. "1 l", "1 litro", "500 ml")
  const literMatch = decPeso.match(/(\d+(?:\.\d+)?)\s*(?:l|litros?)\b/)
    || decNombre.match(/(\d+(?:\.\d+)?)\s*(?:l|litros?)\b/);
  if (literMatch && literMatch[1]) {
    const lVal = parseFloat(literMatch[1]);
    if (!isNaN(lVal) && lVal > 0) {
      if ((normUnit === 'litros' || normUnit === 'l' || normUnit.includes('litro')) && Math.abs(lVal - cantidad) < 0.001) {
        totalMl = cantidad * 1000;
      } else {
        totalMl = cantidad * lVal * 1000;
      }
    }
  }

  const mlMatch = decPeso.match(/(\d+(?:\.\d+)?)\s*(?:ml|mililitros?|cc)\b/)
    || decNombre.match(/(\d+(?:\.\d+)?)\s*(?:ml|mililitros?|cc)\b/);
  if (mlMatch && mlMatch[1] && totalMl === 0) {
    const mlVal = parseFloat(mlMatch[1]);
    if (!isNaN(mlVal) && mlVal > 0) {
      if ((normUnit === 'ml' || normUnit.includes('mililitro')) && Math.abs(mlVal - cantidad) < 0.001) {
        totalMl = cantidad;
      } else {
        totalMl = cantidad * mlVal;
      }
    }
  }

  // Direct unit check if no pesoOContenido parsed
  if (totalGrams === 0 && totalMl === 0) {
    if (normUnit === 'kg' || normUnit.includes('kilo')) {
      totalGrams = cantidad * 1000;
    } else if (normUnit === 'g' || normUnit.includes('gramo')) {
      totalGrams = cantidad;
    } else if (normUnit === 'litros' || normUnit === 'l' || normUnit.includes('litro')) {
      totalMl = cantidad * 1000;
    } else if (normUnit === 'ml' || normUnit.includes('mililitro')) {
      totalMl = cantidad;
    } else {
      const unitPackMatch =
        normPeso.match(/(\d+)\s*(?:piezas?|unidades?|pzas?|u\b|bolsas?|vasos?|tarrinas?|domos?|bases?)/) ||
        normNombre.match(/(\d+)\s*(?:piezas?|unidades?|pzas?|u\b|bolsas?|vasos?|tarrinas?|domos?|bases?)/) ||
        normPeso.match(/(?:^|\s)(?:de|x|con)\s*(\d+)(?!\s*(?:cm|mm|m\b|pulg|in\b|kg|g|gr|l|ml|cc|%))\b/) ||
        normNombre.match(/(?:^|\s)x\s*(\d+)(?!\s*(?:cm|mm|m\b|pulg|in\b|kg|g|gr|l|ml|cc|%))\b/);
      const packCount = unitPackMatch?.[1] ? parseInt(unitPackMatch[1], 10) : 0;
      const isDocena = normUnit.includes('docena');
      const docenaMultiplier = isDocena ? (normUnit.includes('media') ? 6 : 12) : 0;
      const isPackUnit =
        normUnit.includes('paquete') ||
        normUnit.includes('bulto') ||
        normUnit.includes('caja') ||
        normUnit.includes('bolsa') ||
        normUnit.includes('pack') ||
        isDocena;
      const isGenericUnitWord =
        normUnit.includes('unidad') ||
        normUnit === 'u' ||
        normUnit === 'pieza' ||
        normUnit === 'piezas' ||
        normUnit === 'pza' ||
        normUnit === '';

      if (packCount > 1 && isPackUnit) {
        totalUnits = Math.abs(packCount - cantidad) < 0.001 ? cantidad : cantidad * packCount;
      } else if (docenaMultiplier > 1 && packCount <= 1) {
        totalUnits = cantidad * docenaMultiplier;
      } else if (packCount > 1 && isGenericUnitWord && cantidad <= 3) {
        totalUnits = cantidad * packCount;
      } else {
        totalUnits = cantidad;
      }
    }
  }

  if (totalGrams > 0) {
    const costPerGram = totalUSD / totalGrams;
    const costPerKg = costPerGram * 1000;
    const totalKg = totalGrams / 1000;
    return {
      baseUnit: 'g',
      costoBaseUSD: costPerGram,
      unitReferenceCostUSD: Number(costPerKg.toFixed(4)),
      unitReferenceLabel: 'kg',
      cantidadCompra: cantidad,
      unidadCompra: expense.unidad || 'kg',
      costoCompraUSD: totalUSD,
      descripcionCompra: `${expense.nombre} ($${costPerKg.toFixed(2)}/kg • compra ${totalKg.toFixed(totalKg % 1 === 0 ? 0 : 2)} kg por $${totalUSD.toFixed(2)})`,
      expenseId: expense.id,
      fechaCompra: expense.fecha,
      proveedor: expense.proveedor,
    };
  }

  if (totalMl > 0) {
    const costPerMl = totalUSD / totalMl;
    const costPerLiter = costPerMl * 1000;
    const totalLiters = totalMl / 1000;
    return {
      baseUnit: 'ml',
      costoBaseUSD: costPerMl,
      unitReferenceCostUSD: Number(costPerLiter.toFixed(4)),
      unitReferenceLabel: 'L',
      cantidadCompra: cantidad,
      unidadCompra: expense.unidad || 'L',
      costoCompraUSD: totalUSD,
      descripcionCompra: `${expense.nombre} ($${costPerLiter.toFixed(2)}/L • compra ${totalLiters.toFixed(totalLiters % 1 === 0 ? 0 : 2)} L por $${totalUSD.toFixed(2)})`,
      expenseId: expense.id,
      fechaCompra: expense.fecha,
      proveedor: expense.proveedor,
    };
  }

  if (totalUnits > 0) {
    const costPerUnit = totalUSD / totalUnits;
    return {
      baseUnit: 'unidad',
      costoBaseUSD: costPerUnit,
      unitReferenceCostUSD: Number(costPerUnit.toFixed(4)),
      unitReferenceLabel: 'unidad',
      cantidadCompra: cantidad,
      unidadCompra: expense.unidad || 'unidad',
      costoCompraUSD: totalUSD,
      descripcionCompra: `${expense.nombre} ($${costPerUnit.toFixed(2)}/u • ${totalUnits} u por $${totalUSD.toFixed(2)})`,
      expenseId: expense.id,
      fechaCompra: expense.fecha,
      proveedor: expense.proveedor,
    };
  }

  return null;
}

/**
 * Searches expenses array for the CHEAPEST purchase of a given ingredient name.
 * Respects user rule: "siempre por beneficio voy a utilizar la más barata".
 */
export function findCheapestExpenseForIngredient(
  ingredientName: string,
  expenses: ExpenseItem[]
): UnitCostAnalysis | null {
  if (!ingredientName || !expenses || expenses.length === 0) return null;

  // Strip parenthetical descriptors like "(Mezcla)" or "(Caramelo/Molde)" before matching
  const strippedName = ingredientName.replace(/\([^)]*\)/g, ' ').trim() || ingredientName;
  const targetNorm = normalizeText(strippedName);
  const stopWords = new Set(['para', 'con', 'sin', 'uso', 'todo', 'mezcla', 'caramelo', 'molde', 'grandes']);
  const targetTokens = targetNorm.split(/\s+/).filter((t) => t.length > 2 && !stopWords.has(t));
  if (targetTokens.length === 0) return null;

  const hasWord = (haystack: string, word: string) => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(haystack);
  };

  const culinaryExpandedTarget = targetNorm
    .replace(/\bmaicena\b/g, 'maizina')
    .replace(/\bescencia\b/g, 'esencia');
  const expandedTokens = culinaryExpandedTarget
    .split(/\s+/)
    .filter((t) => t.length > 2 && !stopWords.has(t));

  const runSearch = (allowPowderedMilkWhenLiquidRequested: boolean): UnitCostAnalysis[] => {
    const found: UnitCostAnalysis[] = [];

    for (const exp of expenses) {
      if (!exp.nombre) continue;
      const expNorm = normalizeText(exp.nombre);

      // Prevent false cross-category matches
      if (hasWord(targetNorm, 'sal') && !targetNorm.includes('sin sal') && expNorm.includes('sin sal')) {
        continue;
      }
      if (targetNorm.includes('morena') && !expNorm.includes('morena')) {
        continue;
      }
      if ((targetNorm.includes('glass') || targetNorm.includes('pulverizada') || targetNorm.includes('impalpable')) && !expNorm.includes('glass') && !expNorm.includes('pulverizada') && !expNorm.includes('impalpable')) {
        continue;
      }
      if (targetNorm.includes('polvo') && !expNorm.includes('polvo')) {
        continue;
      }
      if ((targetNorm.includes('cacao') || targetNorm.includes('chocolate')) && expNorm.includes('hornear')) {
        continue;
      }
      if (targetNorm.includes('oliva') && !expNorm.includes('oliva')) {
        continue;
      }
      if (
        !allowPowderedMilkWhenLiquidRequested &&
        (targetNorm.includes('liquida') || targetNorm.includes('descremada') || targetNorm.includes('deslactosada')) &&
        expNorm.includes('en polvo')
      ) {
        continue;
      }
      if ((targetNorm.includes('de fuerza') || targetNorm.includes('panadera')) && expNorm.includes('leudante')) {
        continue;
      }
      const targetIsYemaClara = targetNorm.includes('yema') || targetNorm.includes('clara');
      const expIsYemaClara = expNorm.includes('yema') || expNorm.includes('clara');
      if (targetIsYemaClara !== expIsYemaClara) {
        continue;
      }
      if (expNorm.includes('anime') && !targetNorm.includes('anime')) {
        continue;
      }

      const normTargetsToTry =
        culinaryExpandedTarget !== targetNorm ? [targetNorm, culinaryExpandedTarget] : [targetNorm];
      const tokenSetsToTry =
        culinaryExpandedTarget !== targetNorm ? [targetTokens, expandedTokens] : [targetTokens];

      let matchedExp = false;
      for (let i = 0; i < normTargetsToTry.length; i++) {
        const tn = normTargetsToTry[i];
        const toks = tokenSetsToTry[i];
        const hasFullMatch = tn.length <= 4
          ? hasWord(expNorm, tn)
          : (expNorm.includes(tn) || (expNorm.length > 4 && tn.includes(expNorm)));
        const tokenMatchCount = toks.filter((token) =>
          token.length <= 4 ? hasWord(expNorm, token) : expNorm.includes(token)
        ).length;
        const isTokenMatch = toks.length > 0 && tokenMatchCount >= Math.min(2, toks.length);
        const targetIsWholeEgg = (hasWord(tn, 'huevo') || hasWord(tn, 'huevos')) && !targetIsYemaClara;
        const expIsWholeEgg = (hasWord(expNorm, 'huevo') || hasWord(expNorm, 'huevos')) && !expIsYemaClara;
        const isWholeEggMatch = targetIsWholeEgg && expIsWholeEgg;

        if (hasFullMatch || isTokenMatch || isWholeEggMatch) {
          matchedExp = true;
          break;
        }
      }

      if (matchedExp) {
        const analysis = analyzeExpenseUnitCost(exp);
        if (analysis && analysis.costoBaseUSD > 0) {
          found.push(analysis);
        }
      }
    }
    return found;
  };

  let matches = runSearch(false);

  // If user requested a specific brand of liquid milk (e.g. "leche liquida catatumbo") and either no liquid match
  // or no brand match was found, prefer powdered milk of that exact brand so calculateIngredientCost reconstitutes it.
  if (targetNorm.includes('leche') && targetNorm.includes('liquida')) {
    const brandTokens = targetTokens.filter(
      (t) => !['leche', 'liquida', 'completa', 'entera', 'descremada', 'deslactosada'].includes(t)
    );
    if (brandTokens.length > 0) {
      const hasBrandMatchInLiquid = matches.some((m) => {
        const dn = normalizeText(m.descripcionCompra);
        return brandTokens.some((bt) => dn.includes(bt));
      });
      if (!hasBrandMatchInLiquid) {
        const brandMatches = runSearch(true).filter((m) => {
          const dn = normalizeText(m.descripcionCompra);
          return brandTokens.some((bt) => dn.includes(bt));
        });
        if (brandMatches.length > 0) {
          matches = brandMatches;
        }
      }
    }
  }

  if (matches.length === 0) return null;

  // Sort by lowest costoBaseUSD ascending
  matches.sort((a, b) => a.costoBaseUSD - b.costoBaseUSD);

  return matches[0];
}

/**
 * Calculates the exact monetary cost of a consumed ingredient in USD and Bs.
 * ALWAYS uses the 1-unit / 1-kg / 1-L unit price (never the bulk purchase total).
 */
export function calculateIngredientCost(
  cantidadConsumo: number,
  unidadConsumo: ConsumptionUnit,
  unitCostAnalysis: UnitCostAnalysis | null,
  fallbackCostoCompraUSD?: number,
  tasaCambio: number = 865,
  treatAsLiquid: boolean = false
): {
  costoTotalUSD: number;
  costoTotalBs: number;
  costoUnitarioBaseUSD: number;
  insumoGastoDetalle: string;
  matchedExpenseId?: string;
  cantidadCompraReferencia: number;
  unidadCompraReferencia: string;
  costoCompraUSD: number;
  origenPrecio: 'menor_precio' | 'manual';
} {
  let costoUnitarioBaseUSD = 0;
  let insumoGastoDetalle = 'Precio estimado manual';
  let matchedExpenseId: string | undefined = undefined;
  let cantidadCompraReferencia = 1;
  let unidadCompraReferencia = 'kg';
  let costoCompraUSD = fallbackCostoCompraUSD ?? 1.0;
  let origenPrecio: 'menor_precio' | 'manual' = 'manual';

  const isWeightOrVolumeConsumption =
    unidadConsumo === 'g' ||
    unidadConsumo === 'kg' ||
    unidadConsumo === 'ml' ||
    unidadConsumo === 'l' ||
    unidadConsumo === 'cucharada' ||
    unidadConsumo === 'taza' ||
    unidadConsumo === 'pizca';

  const isLiquidBaseUnit = unitCostAnalysis?.baseUnit === 'ml' || treatAsLiquid;

  if (unitCostAnalysis) {
    const normDesc = normalizeText(unitCostAnalysis.descripcionCompra || '');
    const isDiscreteUnitItem =
      normDesc.includes('huevo') ||
      normDesc.includes('rodaja') ||
      normDesc.includes('ciruela') ||
      normDesc.includes('empaque') ||
      normDesc.includes('domo') ||
      normDesc.includes('caja') ||
      normDesc.includes('base') ||
      normDesc.includes('molde') ||
      normDesc.includes('juego');

    const isPowderedMilk =
      unitCostAnalysis.baseUnit === 'g' &&
      normDesc.includes('leche') &&
      normDesc.includes('polvo');
    const isLiquidConsumption =
      unidadConsumo === 'ml' ||
      unidadConsumo === 'l' ||
      (treatAsLiquid && (unidadConsumo === 'taza' || unidadConsumo === 'cucharada' || unidadConsumo === 'pizca'));

    // Reconstituted powdered milk conversion: 4 tbsp (48 g) yields 500 ml -> 0.096 g per ml (96 g per L)
    if (isPowderedMilk && isLiquidConsumption) {
      const gramsPerMl = 48 / 500; // 0.096 g/ml
      const costPerReconstitutedMl = unitCostAnalysis.costoBaseUSD * gramsPerMl;
      const costPerReconstitutedLiter = costPerReconstitutedMl * 1000;
      costoUnitarioBaseUSD = costPerReconstitutedMl;
      insumoGastoDetalle = `${unitCostAnalysis.descripcionCompra} → Reconstituida (4 cdas/500ml: $${costPerReconstitutedLiter.toFixed(2)}/L)`;
      matchedExpenseId = unitCostAnalysis.expenseId;
      cantidadCompraReferencia = 1;
      unidadCompraReferencia = 'L';
      costoCompraUSD = Number(costPerReconstitutedLiter.toFixed(2));
      origenPrecio = 'menor_precio';
    } else {
      // If bulk-packaged dry/liquid goods were stored as generic "unidad" (e.g. 9 bags of 1 kg) while recipe uses g/ml,
      // treat 1 unit as 1000 g/ml. NEVER divide discrete pieces (eggs, fruit slices, packaging) by 1000!
      if (unitCostAnalysis.baseUnit === 'unidad' && isWeightOrVolumeConsumption && !isDiscreteUnitItem) {
        costoUnitarioBaseUSD = unitCostAnalysis.costoBaseUSD / 1000;
      } else {
        costoUnitarioBaseUSD = unitCostAnalysis.costoBaseUSD;
      }
      insumoGastoDetalle = unitCostAnalysis.descripcionCompra;
      matchedExpenseId = unitCostAnalysis.expenseId;
      // ALWAYS store the 1-unit / 1-kg / 1-L price in costoCompraUSD (never bulk total like 9 kg)
      cantidadCompraReferencia = 1;
      unidadCompraReferencia = unitCostAnalysis.unitReferenceLabel;
      costoCompraUSD = Number(unitCostAnalysis.unitReferenceCostUSD.toFixed(2));
      origenPrecio = 'menor_precio';
    }
  } else if (fallbackCostoCompraUSD !== undefined && fallbackCostoCompraUSD >= 0) {
    costoCompraUSD = fallbackCostoCompraUSD;
    // Treat fallback as price per 1 kg, 1 L, or 1 unit
    if (unidadConsumo === 'g' || unidadConsumo === 'kg' || unidadConsumo === 'cucharada' || unidadConsumo === 'taza' || unidadConsumo === 'pizca') {
      costoUnitarioBaseUSD = fallbackCostoCompraUSD / 1000;
      unidadCompraReferencia = 'kg';
      insumoGastoDetalle = `Manual: $${fallbackCostoCompraUSD.toFixed(2)} por 1 kg`;
    } else if (unidadConsumo === 'ml' || unidadConsumo === 'l') {
      costoUnitarioBaseUSD = fallbackCostoCompraUSD / 1000;
      unidadCompraReferencia = 'L';
      insumoGastoDetalle = `Manual: $${fallbackCostoCompraUSD.toFixed(2)} por 1 L`;
    } else {
      costoUnitarioBaseUSD = fallbackCostoCompraUSD;
      unidadCompraReferencia = 'unidad';
      insumoGastoDetalle = `Manual: $${fallbackCostoCompraUSD.toFixed(2)} por unidad`;
    }
  }

  // Convert consumption amount to base units:
  let consumptionInBaseUnits = 0;

  switch (unidadConsumo) {
    case 'g':
      consumptionInBaseUnits = cantidadConsumo;
      break;
    case 'kg':
      consumptionInBaseUnits = cantidadConsumo * 1000;
      break;
    case 'ml':
      consumptionInBaseUnits = cantidadConsumo;
      break;
    case 'l':
      consumptionInBaseUnits = cantidadConsumo * 1000;
      break;
    case 'cucharada':
      // 1 tablespoon ≈ 15 g / 15 ml
      consumptionInBaseUnits = cantidadConsumo * 15;
      break;
    case 'taza':
      // 1 cup ≈ 240 ml for liquids / 200 g for dry ingredients
      consumptionInBaseUnits = cantidadConsumo * (isLiquidBaseUnit ? 240 : 200);
      break;
    case 'pizca':
      consumptionInBaseUnits = cantidadConsumo * 1;
      break;
    case 'rodaja':
    case 'unidad':
    default:
      consumptionInBaseUnits = cantidadConsumo;
      break;
  }

  const costoTotalUSD = Number((consumptionInBaseUnits * costoUnitarioBaseUSD).toFixed(4));
  const costoTotalBs = Number((costoTotalUSD * tasaCambio).toFixed(2));

  return {
    costoTotalUSD,
    costoTotalBs,
    costoUnitarioBaseUSD,
    insumoGastoDetalle,
    matchedExpenseId,
    cantidadCompraReferencia,
    unidadCompraReferencia,
    costoCompraUSD,
    origenPrecio,
  };
}

/**
 * Helper to detect if a recipe is an auxiliary preparation/topping rather than a standalone main product
 */
export function isPreparationRecipe(recipe: Pick<Recipe, 'id' | 'nombre' | 'tipo'>): boolean {
  const id = (recipe.id || '').toLowerCase();
  if (id.startsWith('prep-')) return true;
  const normName = normalizeText(recipe.nombre || '');
  if (/^preparacion\b/.test(normName)) return true;
  if (recipe.tipo === 'otro') return true;
  return false;
}

/**
 * Helper to detect if an ingredient belongs to packaging (empaque)
 */
export function isPackagingItem(ing: Pick<RecipeIngredient, 'nombreInsumo' | 'categoriaItem'>): boolean {
  if (ing.categoriaItem === 'empaque') return true;
  if (ing.categoriaItem === 'materia_prima') return false;
  const norm = normalizeText(ing.nombreInsumo || '');
  return (
    norm.includes('empaque') ||
    norm.includes('domo') ||
    norm.includes('caja') ||
    norm.includes('base de carton') ||
    norm.includes('bases de torta')
  );
}

/**
 * Computes complete escandallo summary (Materia Prima + Empaque = Reabastecimiento, Servicios %, Mano de Obra, Ganancia Limpia)
 */
export function computeRecipeEscandalloSummary(params: {
  ingredientes: RecipeIngredient[];
  precioVentaUSD: number;
  rendimientoPorciones: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  tasaCambio: number;
}) {
  const {
    ingredientes,
    precioVentaUSD,
    rendimientoPorciones,
    serviciosPorcentaje,
    manoObraUSD,
    tasaCambio,
  } = params;

  const rawMateriaPrima = ingredientes
    .filter((it) => !isPackagingItem(it))
    .reduce((acc, it) => acc + (it.costoTotalUSD || 0), 0);
  const rawEmpaque = ingredientes
    .filter((it) => isPackagingItem(it))
    .reduce((acc, it) => acc + (it.costoTotalUSD || 0), 0);

  const subtotalMateriaPrimaUSD = Number(rawMateriaPrima.toFixed(2));
  const costoEmpaqueUSD = Number(rawEmpaque.toFixed(2));
  const costoReabastecimientoUSD = Number((subtotalMateriaPrimaUSD + costoEmpaqueUSD).toFixed(2));

  const rawServicios = precioVentaUSD > 0 ? precioVentaUSD * (serviciosPorcentaje / 100) : 0;
  const costoServiciosUSD = Number(rawServicios.toFixed(2));
  const cleanManoObraUSD = Number((manoObraUSD || 0).toFixed(2));

  const costoTotalProduccionUSD = Number(
    (costoReabastecimientoUSD + costoServiciosUSD + cleanManoObraUSD).toFixed(2)
  );
  const costoTotalProduccionBs = Math.round(costoTotalProduccionUSD * tasaCambio);

  const porciones = rendimientoPorciones > 0 ? rendimientoPorciones : 1;
  const costoPorPorcionUSD = Number((costoTotalProduccionUSD / porciones).toFixed(2));
  const costoPorPorcionBs = Math.round(costoTotalProduccionBs / porciones);

  const gananciaEstimadaUSD = precioVentaUSD > 0
    ? Number((precioVentaUSD - costoTotalProduccionUSD).toFixed(2))
    : 0;

  const reabastecimientoPorcentaje = precioVentaUSD > 0
    ? Number(((costoReabastecimientoUSD / precioVentaUSD) * 100).toFixed(1))
    : 0;
  const cleanServiciosPct = Number((serviciosPorcentaje || 0).toFixed(1));
  const manoObraPorcentaje = precioVentaUSD > 0
    ? Number(((cleanManoObraUSD / precioVentaUSD) * 100).toFixed(1))
    : 0;
  const margenGananciaPorcentaje = precioVentaUSD > 0
    ? Number((100 - reabastecimientoPorcentaje - cleanServiciosPct - manoObraPorcentaje).toFixed(1))
    : 0;

  return {
    subtotalMateriaPrimaUSD,
    costoEmpaqueUSD,
    costoReabastecimientoUSD,
    reabastecimientoPorcentaje,
    serviciosPorcentaje: cleanServiciosPct,
    costoServiciosUSD,
    manoObraUSD: cleanManoObraUSD,
    manoObraPorcentaje,
    costoTotalProduccionUSD,
    costoTotalProduccionBs,
    costoPorPorcionUSD,
    costoPorPorcionBs,
    gananciaEstimadaUSD,
    margenGananciaPorcentaje,
  };
}

/**
 * Normalizes any saved RecipeIngredient's reference cost to a canonical 1-unit / 1-kg / 1-L price.
 * Never returns raw bulk purchase totals (costoCompraUSD) when cantidadCompraReferencia > 1.
 */
export function getNormalizedIngredientUnitRef(ing: RecipeIngredient): {
  baseUnit: 'g' | 'ml' | 'unidad';
  unitReferenceLabel: 'kg' | 'L' | 'unidad';
  costoBaseUSD: number;
  unitReferenceCostUSD: number;
} {
  const normRef = normalizeText(ing.unidadCompraReferencia || '');
  const consUnit = ing.unidadConsumo;

  const isLiquidRef =
    normRef === 'l' ||
    normRef === 'lt' ||
    normRef === 'lts' ||
    normRef === 'litro' ||
    normRef === 'litros' ||
    normRef === 'ml' ||
    normRef === 'cc' ||
    normRef === 'mililitro' ||
    normRef === 'mililitros';
  const isWeightRef =
    normRef === 'g' ||
    normRef === 'gr' ||
    normRef === 'gramo' ||
    normRef === 'gramos' ||
    normRef === 'kg' ||
    normRef === 'kilo' ||
    normRef === 'kilos' ||
    normRef === 'kilogramo' ||
    normRef === 'kilogramos';

  let baseUnit: 'g' | 'ml' | 'unidad';
  let unitReferenceLabel: 'kg' | 'L' | 'unidad';

  if (isLiquidRef) {
    baseUnit = 'ml';
    unitReferenceLabel = 'L';
  } else if (isWeightRef) {
    baseUnit = 'g';
    unitReferenceLabel = 'kg';
  } else if (normRef) {
    baseUnit = 'unidad';
    unitReferenceLabel = 'unidad';
  } else if (consUnit === 'ml' || consUnit === 'l') {
    baseUnit = 'ml';
    unitReferenceLabel = 'L';
  } else if (
    consUnit === 'g' ||
    consUnit === 'kg' ||
    consUnit === 'cucharada' ||
    consUnit === 'taza' ||
    consUnit === 'pizca'
  ) {
    baseUnit = 'g';
    unitReferenceLabel = 'kg';
  } else {
    baseUnit = 'unidad';
    unitReferenceLabel = 'unidad';
  }

  const rawQtyRef = Number(ing.cantidadCompraReferencia);
  const qtyRef = Number.isFinite(rawQtyRef) && rawQtyRef > 0 ? rawQtyRef : 1;
  const packMatch = normRef.match(/(\d+)\s*(?:unidades?|huevos?|pzas?|piezas?|u\b|bases?|domos?|bolsas?)/);
  const packSizeFromRef = packMatch?.[1] ? parseInt(packMatch[1], 10) : 0;
  const effectiveQtyRef = baseUnit === 'unidad' && qtyRef === 1 && packSizeFromRef > 1 ? packSizeFromRef : qtyRef;

  let refQtyInBase = effectiveQtyRef;
  if (baseUnit === 'g') {
    const isGramRef = normRef === 'g' || normRef === 'gr' || normRef === 'gramo' || normRef === 'gramos';
    refQtyInBase = isGramRef ? effectiveQtyRef : effectiveQtyRef * 1000;
  } else if (baseUnit === 'ml') {
    const isMlRef = normRef === 'ml' || normRef === 'cc' || normRef === 'mililitro' || normRef === 'mililitros';
    refQtyInBase = isMlRef ? effectiveQtyRef : effectiveQtyRef * 1000;
  }

  const savedBase = Number(ing.costoUnitarioBaseUSD) || 0;
  const purchaseTotal = Number(ing.costoCompraUSD) || 0;
  const computedBase = purchaseTotal > 0 && refQtyInBase > 0 ? purchaseTotal / refQtyInBase : 0;

  let costoBaseUSD = 0;
  if (savedBase > 0) {
    // Guard against stale multi-unit rows where costoUnitarioBaseUSD accidentally stored the un-divided bulk purchase total
    const looksInflatedFromBulk =
      ing.origenPrecio !== 'manual' &&
      effectiveQtyRef > 1 &&
      computedBase > 0 &&
      savedBase > computedBase * 1.1;
    costoBaseUSD = looksInflatedFromBulk ? computedBase : savedBase;
  } else if (computedBase > 0) {
    costoBaseUSD = computedBase;
  }

  const unitReferenceCostUSD =
    baseUnit === 'unidad' ? costoBaseUSD : costoBaseUSD * 1000;

  return {
    baseUnit,
    unitReferenceLabel,
    costoBaseUSD,
    unitReferenceCostUSD,
  };
}

/**
 * Builds a canonical UnitCostAnalysis from an already-saved RecipeIngredient when no matching ExpenseItem is in memory.
 * Guarantees purchase-linked multi-unit ingredients keep their per-unit cost (costoCompraUSD / cantidadCompraReferencia).
 */
export function buildFallbackAnalysisFromSavedIngredient(ing: RecipeIngredient): UnitCostAnalysis | null {
  const norm = getNormalizedIngredientUnitRef(ing);
  if (norm.costoBaseUSD <= 0 && (ing.costoCompraUSD || 0) <= 0) {
    return null;
  }

  const unitRefRounded = Number(norm.unitReferenceCostUSD.toFixed(4));
  return {
    baseUnit: norm.baseUnit,
    costoBaseUSD: norm.costoBaseUSD,
    unitReferenceCostUSD: unitRefRounded,
    unitReferenceLabel: norm.unitReferenceLabel,
    cantidadCompra: 1,
    unidadCompra: norm.unitReferenceLabel,
    costoCompraUSD: unitRefRounded,
    descripcionCompra:
      ing.insumoGastoDetalle ||
      `${ing.nombreInsumo} ($${norm.unitReferenceCostUSD.toFixed(2)}/${norm.unitReferenceLabel})`,
    expenseId: ing.matchedExpenseId || '',
    fechaCompra: '',
    proveedor: '',
  };
}

/**
 * Recalculates a recipe's ingredient costs and production totals against the latest expenses
 * Preserves explicit 'manual' ingredient entries while updating Bs conversion using recipe's applied rate or Euro base rate.
 */
export function recalculateRecipeCosts(
  recipe: Recipe,
  expenses: ExpenseItem[],
  tasaCambio: number = 865
): Recipe {
  const effectiveTasa = recipe.tasaCambioAplicada && recipe.tasaCambioAplicada > 0
    ? recipe.tasaCambioAplicada
    : tasaCambio;

  const updatedIngredients: RecipeIngredient[] = recipe.ingredientes.map((ing) => {
    // Preserve exact manual entries unless explicitly synced via expense
    if (ing.origenPrecio === 'manual') {
      return {
        ...ing,
        costoTotalBs: Number(((ing.costoTotalUSD || 0) * effectiveTasa).toFixed(2)),
      };
    }

    // Respect explicitly linked expense first; fall back to cheapest matching expense only if not linked or missing
    let expenseAnalysis: UnitCostAnalysis | null = null;
    if (ing.matchedExpenseId) {
      const linkedExp = expenses.find((e) => e.id === ing.matchedExpenseId);
      if (linkedExp) {
        expenseAnalysis = analyzeExpenseUnitCost(linkedExp);
      }
    }
    if (!expenseAnalysis) {
      expenseAnalysis = findCheapestExpenseForIngredient(ing.nombreInsumo, expenses);
    }

    // If no live expense matched, fall back to the saved ingredient's normalized unit cost
    // (NEVER pass raw bulk costoCompraUSD as a 1-unit price)
    const effectiveAnalysis = expenseAnalysis || buildFallbackAnalysisFromSavedIngredient(ing);

    const calculated = calculateIngredientCost(
      ing.cantidadConsumo,
      ing.unidadConsumo,
      effectiveAnalysis,
      effectiveAnalysis ? undefined : getNormalizedIngredientUnitRef(ing).unitReferenceCostUSD,
      effectiveTasa
    );

    return {
      ...ing,
      matchedExpenseId: calculated.matchedExpenseId || ing.matchedExpenseId,
      cantidadCompraReferencia: calculated.cantidadCompraReferencia,
      unidadCompraReferencia: calculated.unidadCompraReferencia,
      costoCompraUSD: calculated.costoCompraUSD,
      costoUnitarioBaseUSD: calculated.costoUnitarioBaseUSD,
      costoTotalUSD: calculated.costoTotalUSD,
      costoTotalBs: calculated.costoTotalBs,
      origenPrecio: effectiveAnalysis ? 'menor_precio' : calculated.origenPrecio,
      insumoGastoDetalle: calculated.insumoGastoDetalle,
    };
  });

  const summary = computeRecipeEscandalloSummary({
    ingredientes: updatedIngredients,
    precioVentaUSD: recipe.precioVentaUSD || 0,
    rendimientoPorciones: recipe.rendimientoPorciones || 1,
    serviciosPorcentaje: recipe.serviciosPorcentaje ?? 0,
    manoObraUSD: recipe.manoObraUSD ?? 0,
    tasaCambio: effectiveTasa,
  });

  const hasAnyIngredientChange =
    updatedIngredients.length !== recipe.ingredientes.length ||
    updatedIngredients.some((nextIng, idx) => {
      const prevIng = recipe.ingredientes[idx];
      if (!prevIng) return true;
      return (
        nextIng.matchedExpenseId !== prevIng.matchedExpenseId ||
        nextIng.cantidadCompraReferencia !== prevIng.cantidadCompraReferencia ||
        nextIng.unidadCompraReferencia !== prevIng.unidadCompraReferencia ||
        nextIng.costoCompraUSD !== prevIng.costoCompraUSD ||
        nextIng.costoUnitarioBaseUSD !== prevIng.costoUnitarioBaseUSD ||
        nextIng.costoTotalUSD !== prevIng.costoTotalUSD ||
        nextIng.costoTotalBs !== prevIng.costoTotalBs ||
        nextIng.origenPrecio !== prevIng.origenPrecio ||
        nextIng.insumoGastoDetalle !== prevIng.insumoGastoDetalle
      );
    });

  const hasSummaryChange =
    recipe.tasaCambioAplicada !== effectiveTasa ||
    recipe.subtotalMateriaPrimaUSD !== summary.subtotalMateriaPrimaUSD ||
    recipe.costoEmpaqueUSD !== summary.costoEmpaqueUSD ||
    recipe.costoReabastecimientoUSD !== summary.costoReabastecimientoUSD ||
    recipe.reabastecimientoPorcentaje !== summary.reabastecimientoPorcentaje ||
    recipe.serviciosPorcentaje !== summary.serviciosPorcentaje ||
    recipe.costoServiciosUSD !== summary.costoServiciosUSD ||
    recipe.manoObraUSD !== summary.manoObraUSD ||
    recipe.manoObraPorcentaje !== summary.manoObraPorcentaje ||
    recipe.costoTotalProduccionUSD !== summary.costoTotalProduccionUSD ||
    recipe.costoTotalProduccionBs !== summary.costoTotalProduccionBs ||
    recipe.costoPorPorcionUSD !== summary.costoPorPorcionUSD ||
    recipe.costoPorPorcionBs !== summary.costoPorPorcionBs ||
    recipe.margenGananciaPorcentaje !== summary.margenGananciaPorcentaje ||
    recipe.gananciaEstimadaUSD !== summary.gananciaEstimadaUSD;

  if (!hasAnyIngredientChange && !hasSummaryChange) {
    return recipe;
  }

  return {
    ...recipe,
    tasaCambioAplicada: effectiveTasa,
    ingredientes: updatedIngredients,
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
}

/**
 * Recalculates all recipes in batch whenever expenses or exchange rate change
 */
export function recalculateAllRecipes(
  recipes: Recipe[],
  expenses: ExpenseItem[],
  tasaCambio: number = 865
): Recipe[] {
  let anyChanged = false;
  const next = recipes.map((r) => {
    const recalculated = recalculateRecipeCosts(r, expenses, tasaCambio);
    if (recalculated !== r) {
      anyChanged = true;
    }
    return recalculated;
  });
  return anyChanged ? next : recipes;
}

/**
 * Standard Torta Grande (Piña) Escandallo Template matching exact production costs & margins ($14.00 / $6.83 / 51.2%)
 */
export function buildTortaGrandePinaTemplate(tasaCambio: number = 865): {
  nombre: string;
  tipo: 'grande';
  rendimientoPorciones: number;
  pesoFinalGramos: number;
  precioVentaUSD: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  manoObraDetalle: string;
  notas: string;
  ingredientes: RecipeIngredient[];
} {
  const mk = (
    id: string,
    nombreInsumo: string,
    cantidadConsumo: number,
    unidadConsumo: ConsumptionUnit,
    costoTotalUSDExact: number,
    costoCompraRefUSD: number,
    unidadCompraReferencia: string,
    categoriaItem: 'materia_prima' | 'empaque',
    detalle: string
  ): RecipeIngredient => {
    const baseDiv = unidadConsumo === 'g' || unidadConsumo === 'ml' ? cantidadConsumo : cantidadConsumo;
    const costoUnitarioBaseUSD = baseDiv > 0 ? Number((costoTotalUSDExact / baseDiv).toFixed(6)) : 0;
    return {
      id,
      nombreInsumo,
      categoriaItem,
      cantidadConsumo,
      unidadConsumo,
      cantidadCompraReferencia: 1,
      unidadCompraReferencia,
      costoCompraUSD: costoCompraRefUSD,
      costoUnitarioBaseUSD,
      costoTotalUSD: costoTotalUSDExact,
      costoTotalBs: Number((costoTotalUSDExact * tasaCambio).toFixed(2)),
      origenPrecio: 'manual',
      insumoGastoDetalle: detalle,
    };
  };

  return {
    nombre: 'Torta de Piña (Torta Grande)',
    tipo: 'grande',
    rendimientoPorciones: 12,
    pesoFinalGramos: 1300,
    precioVentaUSD: 14.00,
    serviciosPorcentaje: 3.1,
    manoObraUSD: 1.25,
    manoObraDetalle: '1 hora ($1,25 / h)',
    notas: '800 g de mezcla + cubierta (peso final 1.300 g). Preparar caramelo con margarina y azúcar en el molde, colocar rodaja grande de piña y ciruelas pasas antes de verter la mezcla.',
    ingredientes: [
      mk('ing-tg-1', 'Margarina Mavesa (Mezcla)', 119.28, 'g', 0.584, 4.90, 'kg', 'materia_prima', 'Manual: $0,58 (119,28 g)'),
      mk('ing-tg-2', 'Azúcar Blanca (Mezcla)', 238.56, 'g', 0.294, 1.23, 'kg', 'materia_prima', 'Manual: $0,29 (238,56 g)'),
      mk('ing-tg-3', 'Huevos (Mezcla)', 2.86, 'unidad', 0.484, 0.17, 'unidad', 'materia_prima', 'Manual: $0,48 (2,86 unidades)'),
      mk('ing-tg-4', 'Harina Todo Uso (Mezcla)', 238.56, 'g', 0.234, 0.98, 'kg', 'materia_prima', 'Manual: $0,23 (238,56 g)'),
      mk('ing-tg-5', 'Polvo de Hornear (Mezcla)', 1.19, 'g', 0.012, 10.08, 'kg', 'materia_prima', 'Manual: $0,01 (1,19 g)'),
      mk('ing-tg-6', 'Jugo de Piña (Mezcla)', 119.28, 'ml', 0.00, 0.00, 'L', 'materia_prima', 'Manual: $0,00 (119,28 ml)'),
      mk('ing-tg-7', 'Margarina (Caramelo/Molde)', 29.50, 'g', 0.144, 4.88, 'kg', 'materia_prima', 'Manual: $0,14 (29,50 g)'),
      mk('ing-tg-8', 'Azúcar Blanca (Caramelo/Molde)', 50.00, 'g', 0.062, 1.24, 'kg', 'materia_prima', 'Manual: $0,06 (50,00 g)'),
      mk('ing-tg-9', 'Piña en Rodajas', 1, 'rodaja', 0.294, 0.29, 'rodaja', 'materia_prima', 'Manual: $0,29 (1 rodaja grande)'),
      mk('ing-tg-10', 'Ciruelas Pasas', 1.25, 'unidad', 0.172, 0.14, 'unidad', 'materia_prima', 'Manual: $0,17 (1,25 unidades)'),
      mk('ing-tg-11', 'Empaque Domo Grande + Base', 1, 'unidad', 2.87, 2.87, 'juego completo', 'empaque', 'Manual: $2,87 (1 juego completo)'),
    ],
  };
}

/**
 * Standard suggested ingredients list for fast recipe building in a bakery
 */
export const POPULAR_BAKERY_INGREDIENTS = [
  { nombre: 'Azúcar blanca', unidadConsumo: 'g' as const, cantidadDefault: 900 },
  { nombre: 'Harina de trigo todo uso', unidadConsumo: 'g' as const, cantidadDefault: 1000 },
  { nombre: 'Huevos', unidadConsumo: 'unidad' as const, cantidadDefault: 6 },
  { nombre: 'Mantequilla sin sal', unidadConsumo: 'g' as const, cantidadDefault: 250 },
  { nombre: 'Leche líquida completa', unidadConsumo: 'ml' as const, cantidadDefault: 500 },
  { nombre: 'Polvo de hornear', unidadConsumo: 'cucharada' as const, cantidadDefault: 2 },
  { nombre: 'Esencia de vainilla negra', unidadConsumo: 'cucharada' as const, cantidadDefault: 2 },
  { nombre: 'Piña en rodajas', unidadConsumo: 'rodaja' as const, cantidadDefault: 8 },
  { nombre: 'Cacao en polvo alcalino', unidadConsumo: 'g' as const, cantidadDefault: 150 },
  { nombre: 'Leche condensada', unidadConsumo: 'g' as const, cantidadDefault: 395 },
  { nombre: 'Leche evaporada', unidadConsumo: 'g' as const, cantidadDefault: 380 },
  { nombre: 'Crema de leche', unidadConsumo: 'ml' as const, cantidadDefault: 250 },
  { nombre: 'Arequipe / Dulce de leche', unidadConsumo: 'g' as const, cantidadDefault: 300 },
  { nombre: 'Aceite vegetal', unidadConsumo: 'ml' as const, cantidadDefault: 200 },
  { nombre: 'Canela en polvo', unidadConsumo: 'cucharada' as const, cantidadDefault: 1 },
  { nombre: 'Base de cartón dorada 24cm', unidadConsumo: 'unidad' as const, cantidadDefault: 1 },
  { nombre: 'Caja protectora para torta', unidadConsumo: 'unidad' as const, cantidadDefault: 1 },
];

/**
 * Returns all unique ingredient names present across all current recipes
 */
export function getAllUniqueRecipeIngredients(recipes: Recipe[]): string[] {
  const set = new Set<string>();
  recipes.forEach((r) => {
    r.ingredientes.forEach((i) => {
      if (i.nombreInsumo && i.nombreInsumo.trim()) {
        set.add(i.nombreInsumo.trim());
      }
    });
  });
  return Array.from(set).sort();
}

function isWholeEggText(text: string): boolean {
  const norm = normalizeText(text);
  if (!norm) return false;
  if (norm.includes('yema') || norm.includes('clara')) return false;
  return /\bhuevos?\b/.test(norm);
}

/**
 * Checks whether a recipe ingredient name matches a target ingredient filter (including singular/plural egg variants),
 * while guarding against cross-category mismatches like "yema de huevo" vs whole "huevos".
 */
export function doesIngredientMatchTarget(ingredientName: string, targetName: string): boolean {
  const ingNorm = normalizeText(ingredientName || '');
  const normTarget = normalizeText(targetName || '');
  if (!ingNorm || !normTarget) return false;

  const ingIsYemaClara = ingNorm.includes('yema') || ingNorm.includes('clara');
  const targetIsYemaClara = normTarget.includes('yema') || normTarget.includes('clara');
  if (ingIsYemaClara !== targetIsYemaClara) {
    return false;
  }

  if (isWholeEggText(ingNorm) && isWholeEggText(normTarget)) {
    return true;
  }

  return ingNorm.includes(normTarget) || normTarget.includes(ingNorm);
}

/**
 * Intelligent detector: maps an expense name (e.g. "5 Azúcar blanca Montalbán", "Margarina Mavesa 500g", "Huevos Cartón 30")
 * to the most likely recipe ingredient in the system.
 */
export function detectRecipeIngredientForExpense(
  expenseName: string,
  knownIngredients: string[] = []
): string | null {
  if (!expenseName) return null;
  const normExpense = normalizeText(expenseName);
  if (normExpense.includes('anime')) return null;
  const expIsYemaClara = normExpense.includes('yema') || normExpense.includes('clara');

  // 1. Direct or partial match against known recipe ingredients
  for (const ing of knownIngredients) {
    const normIng = normalizeText(ing);
    const ingIsYemaClara = normIng.includes('yema') || normIng.includes('clara');
    if (expIsYemaClara !== ingIsYemaClara) continue;
    if (normExpense.includes(normIng) || normIng.includes(normExpense)) {
      return ing;
    }
  }

  // 2. Whole-egg equivalence against known ingredients (e.g. "Huevos Tipo A El Tunal" -> "Huevo (Masa)", "30 HUEVOS")
  if (isWholeEggText(normExpense)) {
    const wholeEggMatch = knownIngredients.find((k) => isWholeEggText(k));
    if (wholeEggMatch) return wholeEggMatch;
  }

  // 3. Keyword rules for bakery essentials with Venezuelan brand recognition
  const keywordRules: Array<{ keywords: string[]; targetCandidate: string }> = [
    { keywords: ['azucar glass', 'azucar pulverizada', 'glass', 'impalpable'], targetCandidate: 'Azúcar Glass' },
    { keywords: ['azucar', 'sugar', 'montalban', 'azucar refinada', 'azucar blanca', 'refinada', 'papelon', 'konfit'], targetCandidate: 'Azúcar blanca' },
    { keywords: ['harina', 'leudante', 'todo uso', 'flour', 'blanca flor', 'oro', 'trigo'], targetCandidate: 'Harina de trigo todo uso' },
    { keywords: ['huevo', 'huevos', 'eggs', 'carton de huevo', 'carton huevos', 'postura'], targetCandidate: 'Huevos' },
    { keywords: ['mantequilla', 'margarina', 'butter', 'mavesa', 'mirasol', 'chiguire', 'coronado', 'manteca'], targetCandidate: 'Mantequilla sin sal' },
    { keywords: ['pina', 'piña', 'rodajas de pina', 'pina en lata'], targetCandidate: 'Piña en rodajas' },
    { keywords: ['leche condensada', 'condensada', 'natulac condensada'], targetCandidate: 'Leche condensada' },
    { keywords: ['leche evaporada', 'evaporada', 'carnation'], targetCandidate: 'Leche evaporada' },
    { keywords: ['crema de leche', 'crema para batir', 'chantilly'], targetCandidate: 'Crema de leche' },
    { keywords: ['leche en polvo', 'catatumbo'], targetCandidate: 'Leche en Polvo Catatumbo (Reconstituida)' },
    { keywords: ['leche', 'milk', 'leche liquida', 'leche completa', 'campestre', 'parmalat', 'inlat', 'san simon'], targetCandidate: 'Leche líquida completa' },
    { keywords: ['cacao', 'cocoa', 'chocolate', 'cacao alcalino', 'el rey', 'savoy'], targetCandidate: 'Cacao en polvo alcalino' },
    { keywords: ['arequipe', 'dulce de leche', 'manjar'], targetCandidate: 'Arequipe / Dulce de leche' },
    { keywords: ['vainilla', 'vanilla', 'esencia', 'vainillin'], targetCandidate: 'Esencia de vainilla negra' },
    { keywords: ['polvo de hornear', 'royal', 'levadura', 'polvo hornear', 'polvo para hornear'], targetCandidate: 'Polvo de hornear' },
    { keywords: ['aceite de oliva', 'oliva'], targetCandidate: 'Aceite de oliva' },
    { keywords: ['aceite', 'vatel', 'mazeite', 'diana', 'amanecer', 'soya'], targetCandidate: 'Aceite vegetal' },
    { keywords: ['ricota', 'ricotta', 'la hacienda'], targetCandidate: 'Ricotta' },
    { keywords: ['espinaca', 'espinacas'], targetCandidate: 'Espinaca' },
    { keywords: ['cebolla', 'cebollas'], targetCandidate: 'Cebolla Blanca' },
    { keywords: ['zanahoria', 'zanahorias'], targetCandidate: 'Zanahoria' },
    { keywords: ['ajo'], targetCandidate: 'Ajo' },
    { keywords: ['pimienta'], targetCandidate: 'Pimienta negra molida' },
    { keywords: ['sal corona', 'sal refinada'], targetCandidate: 'Sal' },
    { keywords: ['canela', 'canela en polvo', 'canela molida'], targetCandidate: 'Canela en polvo' },
    { keywords: ['base de carton', 'carton dorado', 'bases de torta'], targetCandidate: 'Base de cartón dorada 24cm' },
    { keywords: ['domo', 'domos'], targetCandidate: 'Domo' },
    { keywords: ['acetato'], targetCandidate: 'Acetato' },
    { keywords: ['caja de carton', 'cajas de carton', 'caja protectora', 'caja de torta', 'cajas de torta'], targetCandidate: 'Caja protectora para torta' },
  ];

  for (const rule of keywordRules) {
    for (const kw of rule.keywords) {
      if (normExpense.includes(kw)) {
        // If knownIngredients has a similar item, return that exact name
        const found = knownIngredients.find((k) => {
          const normK = normalizeText(k);
          const kIsYemaClara = normK.includes('yema') || normK.includes('clara');
          if (expIsYemaClara !== kIsYemaClara) return false;
          return normK.includes(kw);
        });
        return found || rule.targetCandidate;
      }
    }
  }

  return null;
}

/**
 * Applies a specific expense unit price directly to all recipes containing the target ingredient.
 * Calculates unit cost based on expense quantity and pesoOContenido (e.g. 5 azúcares a $6 = $1.20 c/u).
 */
export function applyExpensePriceToRecipes(
  recipes: Recipe[],
  expense: ExpenseItem,
  targetIngredientName: string,
  tasaCambio: number = 865
): {
  updatedRecipes: Recipe[];
  affectedCount: number;
  affectedRecipeNames: string[];
  unitCostFormatted: string;
} {
  const analysis = analyzeExpenseUnitCost(expense);
  
  // Calculate unit cost in USD
  const totalUSD = expense.costoUSD > 0 ? expense.costoUSD : (expense.tasaDolar > 0 ? expense.costoBs / expense.tasaDolar : 0);
  const qty = expense.cantidad > 0 ? expense.cantidad : 1;
  
  // Price per reference package/unit (e.g. $6 total / 5 units = $1.20 each)
  const unitCostPerItem = totalUSD / qty;

  // Reference cost per standard commercial unit (1 kg, 1 L, or 1 unit — never bulk total)
  const referenceUnitCostUSD = analysis ? analysis.unitReferenceCostUSD : unitCostPerItem;

  const unitCostDisplay = analysis?.baseUnit === 'g'
    ? `$${referenceUnitCostUSD.toFixed(2)}/kg`
    : analysis?.baseUnit === 'ml'
    ? `$${referenceUnitCostUSD.toFixed(2)}/L`
    : `$${referenceUnitCostUSD.toFixed(2)} c/u`;

  const affectedRecipeNames: string[] = [];

  const updatedRecipes = recipes.map((recipe) => {
    const effectiveTasa = recipe.tasaCambioAplicada && recipe.tasaCambioAplicada > 0 ? recipe.tasaCambioAplicada : tasaCambio;
    let hasTarget = false;
    const updatedIngredients = recipe.ingredientes.map((ing) => {
      if (doesIngredientMatchTarget(ing.nombreInsumo, targetIngredientName)) {
        hasTarget = true;
        const calc = calculateIngredientCost(
          ing.cantidadConsumo,
          ing.unidadConsumo,
          analysis,
          referenceUnitCostUSD,
          effectiveTasa
        );

        return {
          ...ing,
          matchedExpenseId: expense.id,
          cantidadCompraReferencia: 1,
          unidadCompraReferencia: calc.unidadCompraReferencia || analysis?.unitReferenceLabel,
          costoCompraUSD: calc.costoCompraUSD,
          costoUnitarioBaseUSD: calc.costoUnitarioBaseUSD,
          costoTotalUSD: calc.costoTotalUSD,
          costoTotalBs: calc.costoTotalBs,
          origenPrecio: 'menor_precio' as const,
          insumoGastoDetalle: calc.insumoGastoDetalle || analysis?.descripcionCompra || `${expense.nombre} (${unitCostDisplay})`,
        };
      }
      return ing;
    });

    if (hasTarget) {
      affectedRecipeNames.push(recipe.nombre);
      const effectiveTasa = recipe.tasaCambioAplicada && recipe.tasaCambioAplicada > 0 ? recipe.tasaCambioAplicada : tasaCambio;
      const summary = computeRecipeEscandalloSummary({
        ingredientes: updatedIngredients,
        precioVentaUSD: recipe.precioVentaUSD || 0,
        rendimientoPorciones: recipe.rendimientoPorciones || 1,
        serviciosPorcentaje: recipe.serviciosPorcentaje ?? 0,
        manoObraUSD: recipe.manoObraUSD ?? 0,
        tasaCambio: effectiveTasa,
      });

      return {
        ...recipe,
        tasaCambioAplicada: effectiveTasa,
        ingredientes: updatedIngredients,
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
    }
    return recipe;
  });

  return {
    updatedRecipes,
    affectedCount: affectedRecipeNames.length,
    affectedRecipeNames,
    unitCostFormatted: unitCostDisplay,
  };
}

export const FIXED_MOLDS: {
  key: MoldKey;
  label: string;
  sublabel: string;
  factor: number;
  defaultDiscountPct: number;
}[] = [
  { key: '1/4', label: '1/4', sublabel: '1 cuarto (Base)', factor: 1, defaultDiscountPct: 0 },
  { key: '2/4', label: '2/4 (1/2 kg)', sublabel: '2 cuartos', factor: 2, defaultDiscountPct: 7.14 },
  { key: '3/4', label: '3/4', sublabel: '3 cuartos', factor: 3, defaultDiscountPct: 9.5 },
  { key: '1kg', label: '1 Kilo', sublabel: '4 cuartos', factor: 4, defaultDiscountPct: 10.7 },
];

export interface MoldProjectionRow {
  moldKey: MoldKey;
  label: string;
  sublabel: string;
  factor: number;
  isBase: boolean;
  pesoEstimadoGramos: number;
  precioLinealUSD: number;
  precioVentaUSD: number;
  precioVentaBs: number;
  descuentoUSD: number;
  descuentoPct: number;
  materiaPrimaUSD: number;
  empaqueUSD: number;
  reabastecimientoUSD: number;
  serviciosUSD: number;
  manoObraUSD: number;
  costoTotalUSD: number;
  costoTotalBs: number;
  gananciaUSD: number;
  gananciaBs: number;
  margenPct: number;
}

export function getDefaultMoldSuggestedPrice(basePrecioVentaUSD: number, factor: number, defaultDiscountPct: number): number {
  if (basePrecioVentaUSD <= 0) return 0;
  if (factor === 1) return Number(basePrecioVentaUSD.toFixed(2));
  const raw = basePrecioVentaUSD * factor * (1 - defaultDiscountPct / 100);
  return basePrecioVentaUSD >= 5 ? Math.round(raw) : Number(raw.toFixed(2));
}

/**
 * Computes fixed 1/4, 2/4, 3/4, 1kg projections for a given recipe's base escandallo.
 */
export function computeMoldProjections(params: {
  subtotalMateriaPrimaUSD: number;
  costoEmpaqueUSD: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  precioVentaUSD: number;
  pesoFinalGramos?: number;
  tasaCambio: number;
  overrides?: MoldProjectionConfig[];
}): MoldProjectionRow[] {
  const {
    subtotalMateriaPrimaUSD,
    costoEmpaqueUSD,
    serviciosPorcentaje,
    manoObraUSD,
    precioVentaUSD,
    pesoFinalGramos = 0,
    tasaCambio,
    overrides = [],
  } = params;

  return FIXED_MOLDS.map((m) => {
    const isBase = m.factor === 1;
    const override = !isBase ? overrides.find((o) => o.moldKey === m.key) : undefined;

    const precioLinealUSD = Number((precioVentaUSD * m.factor).toFixed(2));
    const resolvedPrecioVentaUSD = isBase
      ? Number(precioVentaUSD.toFixed(2))
      : override
      ? Number(Math.max(0, override.precioVentaUSD).toFixed(2))
      : getDefaultMoldSuggestedPrice(precioVentaUSD, m.factor, m.defaultDiscountPct);

    const descuentoUSD = Math.max(0, Number((precioLinealUSD - resolvedPrecioVentaUSD).toFixed(2)));
    const descuentoPct = precioLinealUSD > 0 ? Number(((descuentoUSD / precioLinealUSD) * 100).toFixed(1)) : 0;

    const materiaPrimaUSD = Number((subtotalMateriaPrimaUSD * m.factor).toFixed(2));
    const empaqueUSD = isBase
      ? Number(costoEmpaqueUSD.toFixed(2))
      : override
      ? Number(Math.max(0, override.empaqueUSD).toFixed(2))
      : Number((costoEmpaqueUSD * m.factor).toFixed(2));

    const reabastecimientoUSD = Number((materiaPrimaUSD + empaqueUSD).toFixed(2));
    const serviciosUSD = resolvedPrecioVentaUSD > 0
      ? Number((resolvedPrecioVentaUSD * ((serviciosPorcentaje || 0) / 100)).toFixed(2))
      : 0;
    const resolvedManoObraUSD = isBase
      ? Number(manoObraUSD.toFixed(2))
      : override
      ? Number(Math.max(0, override.manoObraUSD).toFixed(2))
      : Number((manoObraUSD * m.factor).toFixed(2));

    const costoTotalUSD = Number((reabastecimientoUSD + serviciosUSD + resolvedManoObraUSD).toFixed(2));
    const costoTotalBs = Math.round(costoTotalUSD * tasaCambio);
    const precioVentaBs = Math.round(resolvedPrecioVentaUSD * tasaCambio);
    const gananciaUSD = resolvedPrecioVentaUSD > 0 ? Number((resolvedPrecioVentaUSD - costoTotalUSD).toFixed(2)) : 0;
    const gananciaBs = Math.round(gananciaUSD * tasaCambio);
    const margenPct = resolvedPrecioVentaUSD > 0 ? Number(((gananciaUSD / resolvedPrecioVentaUSD) * 100).toFixed(1)) : 0;

    return {
      moldKey: m.key,
      label: m.label,
      sublabel: m.sublabel,
      factor: m.factor,
      isBase,
      pesoEstimadoGramos: Math.round((pesoFinalGramos || 0) * m.factor),
      precioLinealUSD,
      precioVentaUSD: resolvedPrecioVentaUSD,
      precioVentaBs,
      descuentoUSD,
      descuentoPct,
      materiaPrimaUSD,
      empaqueUSD,
      reabastecimientoUSD,
      serviciosUSD,
      manoObraUSD: resolvedManoObraUSD,
      costoTotalUSD,
      costoTotalBs,
      gananciaUSD,
      gananciaBs,
      margenPct,
    };
  });
}

export const DEFAULT_GALLETAS_PRICE_SCENARIOS: PriceScenarioConfig[] = [
  {
    id: 'galletas-100',
    label: 'Bolsa a $1.00',
    sublabel: '7 bolsas × 3 galletas',
    unidadesVenta: 7,
    precioUnitarioUSD: 1.00,
  },
  {
    id: 'galletas-125',
    label: 'Bolsa a $1.25',
    sublabel: '7 bolsas × 3 galletas',
    unidadesVenta: 7,
    precioUnitarioUSD: 1.25,
  },
  {
    id: 'galletas-150',
    label: 'Bolsa a $1.50',
    sublabel: '7 bolsas × 3 galletas',
    unidadesVenta: 7,
    precioUnitarioUSD: 1.50,
    esBase: true,
  },
];

export const DEFAULT_BOREK_PRICE_SCENARIOS: PriceScenarioConfig[] = [
  {
    id: 'borek-225',
    label: 'Porción a $2.25',
    sublabel: '8 porciones ($18.00 bandeja)',
    unidadesVenta: 8,
    precioUnitarioUSD: 2.25,
  },
  {
    id: 'borek-250',
    label: 'Porción a $2.50',
    sublabel: '8 porciones ($20.00 bandeja)',
    unidadesVenta: 8,
    precioUnitarioUSD: 2.50,
    esBase: true,
  },
  {
    id: 'borek-300',
    label: 'Porción a $3.00',
    sublabel: '8 porciones ($24.00 bandeja)',
    unidadesVenta: 8,
    precioUnitarioUSD: 3.00,
  },
];

export const DEFAULT_ROLES_PRICE_SCENARIOS: PriceScenarioConfig[] = [
  {
    id: 'roles-100',
    label: 'Rol a $1.00',
    sublabel: '16 roles ($16.00 bandeja)',
    unidadesVenta: 16,
    precioUnitarioUSD: 1.00,
  },
  {
    id: 'roles-125',
    label: 'Rol a $1.25',
    sublabel: '16 roles ($20.00 bandeja)',
    unidadesVenta: 16,
    precioUnitarioUSD: 1.25,
    esBase: true,
  },
  {
    id: 'roles-150',
    label: 'Rol a $1.50',
    sublabel: '16 roles ($24.00 bandeja)',
    unidadesVenta: 16,
    precioUnitarioUSD: 1.50,
  },
];

export interface PriceScenarioProjectionRow {
  id: string;
  label: string;
  sublabel: string;
  unidadesVenta: number;
  precioUnitarioUSD: number;
  precioUnitarioBs: number;
  precioTotalVentaUSD: number;
  precioTotalVentaBs: number;
  materiaPrimaUSD: number;
  empaqueUSD: number;
  reabastecimientoUSD: number;
  reabastecimientoPorUnidadUSD: number;
  serviciosUSD: number;
  serviciosPct: number;
  manoObraUSD: number;
  manoObraPorUnidadUSD: number;
  costoTotalUSD: number;
  costoTotalBs: number;
  costoPorUnidadUSD: number;
  costoPorUnidadBs: number;
  gananciaUSD: number;
  gananciaBs: number;
  gananciaPorUnidadUSD: number;
  gananciaPorUnidadBs: number;
  margenPct: number;
  esBase: boolean;
}

/**
 * Computes escandallo margins across multiple unit selling price scenarios (e.g., 7 bags of cookies at $1.00, $1.25, $1.50).
 * Keeps batch production costs exact and matches computeRecipeEscandalloSummary margin formula.
 */
export function computePriceScenarioProjections(params: {
  scenarios: PriceScenarioConfig[];
  subtotalMateriaPrimaUSD: number;
  costoEmpaqueUSD: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  precioVentaActualUSD?: number;
  tasaCambio: number;
}): PriceScenarioProjectionRow[] {
  const {
    scenarios,
    subtotalMateriaPrimaUSD,
    costoEmpaqueUSD,
    serviciosPorcentaje,
    manoObraUSD,
    precioVentaActualUSD = 0,
    tasaCambio,
  } = params;

  const cleanMP = Number((subtotalMateriaPrimaUSD || 0).toFixed(2));
  const cleanEmp = Number((costoEmpaqueUSD || 0).toFixed(2));
  const reabastecimientoUSD = Number((cleanMP + cleanEmp).toFixed(2));
  const cleanMO = Number((manoObraUSD || 0).toFixed(2));
  const cleanServPct = Number((serviciosPorcentaje || 0).toFixed(1));

  return scenarios.map((sc) => {
    const unidades = sc.unidadesVenta > 0 ? sc.unidadesVenta : 1;
    const precioUnitarioUSD = Number(Math.max(0, sc.precioUnitarioUSD || 0).toFixed(2));
    const precioTotalVentaUSD = Number((precioUnitarioUSD * unidades).toFixed(2));
    const precioUnitarioBs = Math.round(precioUnitarioUSD * tasaCambio);
    const precioTotalVentaBs = Math.round(precioTotalVentaUSD * tasaCambio);

    const serviciosUSD = precioTotalVentaUSD > 0
      ? Number((precioTotalVentaUSD * (cleanServPct / 100)).toFixed(2))
      : 0;

    const costoTotalUSD = Number((reabastecimientoUSD + serviciosUSD + cleanMO).toFixed(2));
    const costoTotalBs = Math.round(costoTotalUSD * tasaCambio);
    const costoPorUnidadUSD = Number((costoTotalUSD / unidades).toFixed(2));
    const costoPorUnidadBs = Math.round(costoPorUnidadUSD * tasaCambio);

    const gananciaUSD = precioTotalVentaUSD > 0
      ? Number((precioTotalVentaUSD - costoTotalUSD).toFixed(2))
      : 0;
    const gananciaBs = Math.round(gananciaUSD * tasaCambio);
    const gananciaPorUnidadUSD = Number((gananciaUSD / unidades).toFixed(2));
    const gananciaPorUnidadBs = Math.round(gananciaPorUnidadUSD * tasaCambio);

    const reabastPct = precioTotalVentaUSD > 0
      ? Number(((reabastecimientoUSD / precioTotalVentaUSD) * 100).toFixed(1))
      : 0;
    const moPct = precioTotalVentaUSD > 0
      ? Number(((cleanMO / precioTotalVentaUSD) * 100).toFixed(1))
      : 0;
    const margenPct = precioTotalVentaUSD > 0
      ? Number((100 - reabastPct - cleanServPct - moPct).toFixed(1))
      : 0;

    const matchesCurrentPrice =
      precioVentaActualUSD > 0 && Math.abs(precioTotalVentaUSD - precioVentaActualUSD) < 0.05;

    return {
      id: sc.id,
      label: sc.label,
      sublabel: sc.sublabel || `${unidades} unidades`,
      unidadesVenta: unidades,
      precioUnitarioUSD,
      precioUnitarioBs,
      precioTotalVentaUSD,
      precioTotalVentaBs,
      materiaPrimaUSD: cleanMP,
      empaqueUSD: cleanEmp,
      reabastecimientoUSD,
      reabastecimientoPorUnidadUSD: Number((reabastecimientoUSD / unidades).toFixed(2)),
      serviciosUSD,
      serviciosPct: cleanServPct,
      manoObraUSD: cleanMO,
      manoObraPorUnidadUSD: Number((cleanMO / unidades).toFixed(2)),
      costoTotalUSD,
      costoTotalBs,
      costoPorUnidadUSD,
      costoPorUnidadBs,
      gananciaUSD,
      gananciaBs,
      gananciaPorUnidadUSD,
      gananciaPorUnidadBs,
      margenPct,
      esBase: Boolean(sc.esBase) || matchesCurrentPrice,
    };
  });
}

export const CAKE_PORTION_SPLITS: readonly (4 | 8 | 16)[] = [4, 8, 16];

export interface CakePortionProjectionRow {
  portions: 4 | 8 | 16;
  label: string;
  pesoPorPorcionGramos: number;
  precioLinealPorcionUSD: number;
  precioPorcionUSD: number;
  precioPorcionBs: number;
  precioTotalTandaUSD: number;
  precioTotalTandaBs: number;
  costoPorPorcionUSD: number;
  costoPorPorcionBs: number;
  costoTotalTandaUSD: number;
  costoTotalTandaBs: number;
  gananciaPorPorcionUSD: number;
  gananciaPorPorcionBs: number;
  gananciaTotalTandaUSD: number;
  gananciaTotalTandaBs: number;
  margenPct: number;
}

/**
 * Computes per-slice and full-cake metrics when a cake is cut into 4, 8, or 16 portions.
 */
export function computeCakePortionProjections(params: {
  subtotalMateriaPrimaUSD: number;
  costoEmpaqueUSD: number;
  serviciosPorcentaje: number;
  manoObraUSD: number;
  precioVentaUSD: number;
  pesoFinalGramos?: number;
  tasaCambio: number;
  overrides?: CakePortionConfig[];
}): CakePortionProjectionRow[] {
  const {
    subtotalMateriaPrimaUSD,
    costoEmpaqueUSD,
    serviciosPorcentaje,
    manoObraUSD,
    precioVentaUSD,
    pesoFinalGramos = 0,
    tasaCambio,
    overrides = [],
  } = params;

  const cleanMP = Number((subtotalMateriaPrimaUSD || 0).toFixed(2));
  const cleanEmp = Number((costoEmpaqueUSD || 0).toFixed(2));
  const reabastecimientoUSD = Number((cleanMP + cleanEmp).toFixed(2));
  const cleanMO = Number((manoObraUSD || 0).toFixed(2));
  const cleanServPct = Number((serviciosPorcentaje || 0).toFixed(1));

  return CAKE_PORTION_SPLITS.map((portions) => {
    const override = overrides.find((o) => o.portions === portions);
    const precioLinealPorcionUSD = precioVentaUSD > 0
      ? Number((precioVentaUSD / portions).toFixed(2))
      : 0;
    const resolvedPrecioPorcionUSD = override
      ? Number(Math.max(0, override.precioPorcionUSD || 0).toFixed(2))
      : precioLinealPorcionUSD;

    const precioTotalTandaUSD = Number((resolvedPrecioPorcionUSD * portions).toFixed(2));
    const precioPorcionBs = Math.round(resolvedPrecioPorcionUSD * tasaCambio);
    const precioTotalTandaBs = Math.round(precioTotalTandaUSD * tasaCambio);

    const serviciosUSD = precioTotalTandaUSD > 0
      ? Number((precioTotalTandaUSD * (cleanServPct / 100)).toFixed(2))
      : 0;

    const costoTotalTandaUSD = Number((reabastecimientoUSD + serviciosUSD + cleanMO).toFixed(2));
    const costoTotalTandaBs = Math.round(costoTotalTandaUSD * tasaCambio);
    const costoPorPorcionUSD = Number((costoTotalTandaUSD / portions).toFixed(2));
    const costoPorPorcionBs = Math.round(costoPorPorcionUSD * tasaCambio);

    const gananciaTotalTandaUSD = precioTotalTandaUSD > 0
      ? Number((precioTotalTandaUSD - costoTotalTandaUSD).toFixed(2))
      : 0;
    const gananciaTotalTandaBs = Math.round(gananciaTotalTandaUSD * tasaCambio);
    const gananciaPorPorcionUSD = Number((gananciaTotalTandaUSD / portions).toFixed(2));
    const gananciaPorPorcionBs = Math.round(gananciaPorPorcionUSD * tasaCambio);

    const reabastPct = precioTotalTandaUSD > 0
      ? Number(((reabastecimientoUSD / precioTotalTandaUSD) * 100).toFixed(1))
      : 0;
    const moPct = precioTotalTandaUSD > 0
      ? Number(((cleanMO / precioTotalTandaUSD) * 100).toFixed(1))
      : 0;
    const margenPct = precioTotalTandaUSD > 0
      ? Number((100 - reabastPct - cleanServPct - moPct).toFixed(1))
      : 0;

    return {
      portions,
      label: `${portions} pedazos`,
      pesoPorPorcionGramos: pesoFinalGramos > 0 ? Math.round(pesoFinalGramos / portions) : 0,
      precioLinealPorcionUSD,
      precioPorcionUSD: resolvedPrecioPorcionUSD,
      precioPorcionBs,
      precioTotalTandaUSD,
      precioTotalTandaBs,
      costoPorPorcionUSD,
      costoPorPorcionBs,
      costoTotalTandaUSD,
      costoTotalTandaBs,
      gananciaPorPorcionUSD,
      gananciaPorPorcionBs,
      gananciaTotalTandaUSD,
      gananciaTotalTandaBs,
      margenPct,
    };
  });
}

