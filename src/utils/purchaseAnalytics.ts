import { ExpenseItem, SupplierObservedPrice } from '../types.js';

export type NormalizedUnit = 'kg' | 'litro' | 'unidad';

export interface UnitPriceResult {
  precioBs: number; // Bs por unidad normalizada (kg, litro o unidad)
  precioUSD: number; // USD equivalente por unidad normalizada
  unidad: NormalizedUnit;
  cantidadNormalizada: number; // Cantidad total expresada en la unidad normalizada
}

export interface ProductSupplierComparison {
  producto: string; // Clave normalizada
  productoDisplay: string; // Nombre legible representativo
  proveedor: string; // Nombre legible del proveedor
  proveedorKey: string; // Clave normalizada del proveedor
  precioUnit: number; // Último precio unitario en Bs / unidad normalizada
  precioUnitUSD: number; // Último precio unitario en USD / unidad normalizada
  unidad: NormalizedUnit;
  ultimaFecha: string; // YYYY-MM-DD de la última compra con este proveedor
  nCompras: number;
  presentacionLabel?: string; // ej. "1 kg", "900 g", "1 bolsa · 400g"
  precioTotalBs?: number; // Monto total pagado en la última compra
  precioTotalUSD?: number; // Monto total en USD de la última compra
}

export interface CheaperAlternative {
  producto: string;
  productoDisplay: string;
  unidad: NormalizedUnit;
  miPrecioUnitBs: number;
  miPrecioUnitUSD: number;
  ultimaFechaCompra: string;
  mejorProveedor: string;
  mejorPrecioUnitBs: number;
  mejorPrecioUnitUSD: number;
  mejorUltimaFecha: string;
  ahorroUnitarioBs: number;
  ahorroUnitarioUSD: number;
  porcentajeMasBarato: number;
}

export interface SupplierSummary {
  proveedor: string;
  proveedorKey: string;
  gastoTotalBs: number;
  gastoTotalUSD: number;
  nCompras: number;
  nProductos: number;
  productos: string[];
  alternativasMasBaratas: CheaperAlternative[];
  ultimaFecha?: string;
}

export interface PriceTrendDetail {
  cambioPorcentaje: number;
  primeraFecha: string;
  ultimaFecha: string;
  primerPrecioBs: number;
  ultimoPrecioBs: number;
  unidad: NormalizedUnit;
  nCompras: number;
}

const NON_SINGULARIZABLE_WORDS = new Set([
  'gas',
  'mas',
  'dos',
  'tres',
  'seis',
  'gris',
  'mes',
  'res',
  'luz',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'antes',
  'despues',
  'menos',
  'lejos',
  'cerca',
  'simple',
  'simples',
]);

function stripAccentsLower(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function singularizeSpanishToken(token: string): string {
  if (!token || token.length < 4 || NON_SINGULARIZABLE_WORDS.has(token)) {
    return token;
  }
  // Common Spanish -ones / -anes / -ines -> -on / -an / -in (limones -> limon, cartones -> carton)
  if (/(?:on|an|in|en)es$/.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  // -ces -> -z (nueces -> nuez)
  if (/ces$/.test(token) && token.length >= 5) {
    return token.slice(0, -3) + 'z';
  }
  // Trivial plural -es after r/l/d/n (azucares -> azucar, pasteles -> pastel)
  if (/(?:ar|er|ir|or|ur|al|el|il|ol|ul|ad|ed|id|od|ud)es$/.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  // Trivial plural ending in vowel + s (huevos -> huevo, harinas -> harina, tortas -> torta, bases -> base)
  if (/[aeiou]s$/.test(token) && token.length >= 4) {
    return token.slice(0, -1);
  }
  return token;
}

/**
 * Normaliza el nombre de un producto/insumo para agrupar variantes triviales
 * (ignora mayúsculas, acentos, empaques de peso/volumen explícitos y plurales triviales).
 */
export function normalizarProducto(nombre: string): string {
  if (!nombre) return '';

  let cleaned = stripAccentsLower(nombre);

  // Eliminar anotaciones entre paréntesis que solo describen empaque/peso/cantidad, ej: "(Bulto 50kg)", "(900 g)", "(30 unidades)"
  cleaned = cleaned.replace(/\(([^)]*)\)/g, (full, inner: string) => {
    const strippedInner = inner
      .replace(
        /\b(?:bulto|bultos|saco|sacos|paquete|paquetes|carton|cartones|caja|cajas|lata|latas|botella|botellas|frasco|frascos|bolsa|bolsas|pote|potes|envase|envases|de|con|x|aprox|neto|contenido|peso|kg|g|gr|gramo|gramos|kilo|kilos|kilogramo|kilogramos|l|lt|litro|litros|ml|mililitro|mililitros|cc|u|ud|uds|unid|unidad|unidades|pza|pzas|pieza|piezas)\b/g,
        ' '
      )
      .replace(/[\d.,/\-\s]+/g, '')
      .trim();
    return strippedInner.length === 0 ? ' ' : ` ${inner} `;
  });

  // Eliminar sufijos o menciones de peso/volumen estándar (ej: "1kg", "900 g", "1.5 L", "500ml")
  cleaned = cleaned.replace(
    /\b\d+(?:[.,]\d+)?\s*(?:kg|g|gr|gramos?|kilos?|kilogramos?|l|lt|litros?|ml|mililitros?|cc)\b/g,
    ' '
  );

  // Limpiar símbolos no alfanuméricos conservando palabras y números relevantes (ej: 24cm)
  cleaned = cleaned
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const tokens = cleaned
    .split(' ')
    .map((t) => singularizeSpanishToken(t))
    .filter(Boolean);

  return tokens.join(' ').trim();
}

function normalizeForParsing(text: string): string {
  if (!text) return '';
  return stripAccentsLower(text)
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[^a-z0-9.\s]/g, ' ')
    .replace(/(\d)\.(\d)/g, '$1__DEC__$2')
    .replace(/\./g, ' ')
    .replace(/__DEC__/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSupplierKey(proveedor: string): string {
  return stripAccentsLower(proveedor).replace(/\s+/g, ' ').trim();
}

function isValidSupplierName(proveedor?: string): boolean {
  const key = normalizeSupplierKey(proveedor || '');
  return key.length > 0 && key !== 'sin proveedor' && key !== 'n/a' && key !== 'na';
}

function parseDateTimestamp(fecha?: string, fallbackCreatedAt?: number): number {
  if (fecha && /^\d{4}-\d{2}-\d{2}/.test(fecha.trim())) {
    const parsed = Date.parse(`${fecha.trim().slice(0, 10)}T12:00:00Z`);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallbackCreatedAt || 0;
}

/**
 * Calcula el costo en Bs por unidad normalizada ('kg', 'litro', 'unidad') usando
 * cantidad, unidad y pesoOContenido ya guardados en el gasto.
 * Si la unidad no es parseable o no se puede inferir una unidad estándar, devuelve null.
 */
export function precioUnitario(expense: ExpenseItem): UnitPriceResult | null {
  if (!expense) return null;

  const cantidad = Number(expense.cantidad);
  if (!Number.isFinite(cantidad) || cantidad <= 0) return null;

  const totalBs =
    expense.costoBs > 0
      ? expense.costoBs
      : expense.costoUSD > 0 && expense.tasaDolar > 0
      ? expense.costoUSD * expense.tasaDolar
      : 0;

  if (!Number.isFinite(totalBs) || totalBs <= 0) return null;

  const totalUSD =
    expense.costoUSD > 0
      ? expense.costoUSD
      : expense.tasaDolar > 0
      ? totalBs / expense.tasaDolar
      : 0;

  const normUnit = normalizeForParsing(expense.unidad || '');
  const normPeso = normalizeForParsing(expense.pesoOContenido || '');
  const normNombre = normalizeForParsing(expense.nombre || '');

  // 1. Huevos (cartón / medio cartón / unidades)
  if (
    /\bhuevos?\b/.test(normNombre) ||
    /\bhuevos?\b/.test(normPeso) ||
    normUnit.includes('carton')
  ) {
    const isMassOrVolUnit =
      normUnit === 'kg' ||
      normUnit === 'g' ||
      normUnit === 'gr' ||
      normUnit.includes('kilo') ||
      normUnit.includes('gramo') ||
      normUnit === 'l' ||
      normUnit === 'lt' ||
      normUnit.includes('litro') ||
      normUnit === 'ml' ||
      normUnit.includes('mililitro');

    if (!isMassOrVolUnit) {
      const unitCartonMatch = normUnit.match(/carton\s*(\d+)/);
      const packMatch =
        normPeso.match(/(\d+)\s*(?:unidades?|huevos?|u\b|pzas?|piezas?)/) ||
        normNombre.match(/(\d+)\s*(?:unidades?|huevos?|u\b|pzas?|piezas?)/) ||
        normPeso.match(/(?:de|x|con)\s*(\d+)\b/) ||
        normNombre.match(/(?:de|x|con)\s*(\d+)\b/) ||
        unitCartonMatch ||
        normPeso.match(/(?:^|\s)(6|12|15|18|20|24|30|60)(?:\s|$)/) ||
        normNombre.match(/(?:^|\s)(6|12|15|18|20|24|30|60)(?:\s|$)/);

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
      const isUnitWord =
        normUnit === 'unidad' ||
        normUnit === 'unidades' ||
        normUnit === 'u' ||
        normUnit === 'ud' ||
        normUnit === 'uds' ||
        normUnit === 'pza' ||
        normUnit === 'pzas' ||
        normUnit === 'pieza' ||
        normUnit === 'piezas';

      if (isCartonPack || parsedPackSize > 0 || isUnitWord) {
        const packSize = parsedPackSize > 1 ? parsedPackSize : isMedioCarton ? 15 : 30;
        let totalUnits = 0;

        if (isUnitWord) {
          totalUnits =
            cantidad <= 3 && (parsedPackSize > 1 || isCartonPack)
              ? cantidad * packSize
              : cantidad;
        } else {
          const multiplied = cantidad * packSize;
          const usdPerUnitIfMultiplied = multiplied > 0 && totalUSD > 0 ? totalUSD / multiplied : 1;
          const alreadyIndividualCount = cantidad >= 6 && usdPerUnitIfMultiplied < 0.06;
          totalUnits = alreadyIndividualCount ? cantidad : multiplied;
        }

        if (totalUnits > 0) {
          return {
            precioBs: totalBs / totalUnits,
            precioUSD: totalUSD > 0 ? totalUSD / totalUnits : 0,
            unidad: 'unidad',
            cantidadNormalizada: totalUnits,
          };
        }
      }
    }
  }

  // 2. Peso explícito en pesoOContenido o nombre (prioritario sobre empaques como "bulto", "unidades", etc.)
  const kgMatch =
    normPeso.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kilogramos?)\b/) ||
    normNombre.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kilogramos?)\b/);
  if (kgMatch && kgMatch[1]) {
    const kgVal = parseFloat(kgMatch[1]);
    if (Number.isFinite(kgVal) && kgVal > 0) {
      const isKgUnit = normUnit === 'kg' || normUnit.includes('kilo');
      const totalKg = isKgUnit && Math.abs(kgVal - cantidad) < 0.001 ? cantidad : cantidad * kgVal;
      return {
        precioBs: totalBs / totalKg,
        precioUSD: totalUSD > 0 ? totalUSD / totalKg : 0,
        unidad: 'kg',
        cantidadNormalizada: totalKg,
      };
    }
  }

  const gMatch =
    normPeso.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|gramos?)\b/) ||
    normNombre.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|gramos?)\b/);
  if (gMatch && gMatch[1]) {
    const gVal = parseFloat(gMatch[1]);
    if (Number.isFinite(gVal) && gVal > 0) {
      const isGramUnit = normUnit === 'g' || normUnit === 'gr' || normUnit.includes('gramo');
      const totalGrams =
        isGramUnit && Math.abs(gVal - cantidad) < 0.001 ? cantidad : cantidad * gVal;
      const totalKg = totalGrams / 1000;
      if (totalKg > 0) {
        return {
          precioBs: totalBs / totalKg,
          precioUSD: totalUSD > 0 ? totalUSD / totalKg : 0,
          unidad: 'kg',
          cantidadNormalizada: totalKg,
        };
      }
    }
  }

  const lbMatch =
    normPeso.match(/(\d+(?:\.\d+)?)\s*(?:lb|lbs|libras?)\b/) ||
    normNombre.match(/(\d+(?:\.\d+)?)\s*(?:lb|lbs|libras?)\b/);
  if (lbMatch && lbMatch[1]) {
    const lbVal = parseFloat(lbMatch[1]);
    if (Number.isFinite(lbVal) && lbVal > 0) {
      const totalKg = cantidad * lbVal * 0.45359237;
      return {
        precioBs: totalBs / totalKg,
        precioUSD: totalUSD > 0 ? totalUSD / totalKg : 0,
        unidad: 'kg',
        cantidadNormalizada: totalKg,
      };
    }
  }

  const ozMatch =
    normPeso.match(/(\d+(?:\.\d+)?)\s*(?:oz|onzas?)\b/) ||
    normNombre.match(/(\d+(?:\.\d+)?)\s*(?:oz|onzas?)\b/);
  if (ozMatch && ozMatch[1]) {
    const ozVal = parseFloat(ozMatch[1]);
    if (Number.isFinite(ozVal) && ozVal > 0) {
      const totalKg = cantidad * ozVal * 0.02834952;
      return {
        precioBs: totalBs / totalKg,
        precioUSD: totalUSD > 0 ? totalUSD / totalKg : 0,
        unidad: 'kg',
        cantidadNormalizada: totalKg,
      };
    }
  }

  // 3. Volumen explícito en pesoOContenido o nombre
  const lMatch =
    normPeso.match(/(\d+(?:\.\d+)?)\s*(?:l|lt|lts|litros?)\b/) ||
    normNombre.match(/(\d+(?:\.\d+)?)\s*(?:l|lt|lts|litros?)\b/);
  if (lMatch && lMatch[1]) {
    const lVal = parseFloat(lMatch[1]);
    if (Number.isFinite(lVal) && lVal > 0) {
      const isLiterUnit =
        normUnit === 'l' || normUnit === 'lt' || normUnit === 'lts' || normUnit.includes('litro');
      const totalLiters =
        isLiterUnit && Math.abs(lVal - cantidad) < 0.001 ? cantidad : cantidad * lVal;
      return {
        precioBs: totalBs / totalLiters,
        precioUSD: totalUSD > 0 ? totalUSD / totalLiters : 0,
        unidad: 'litro',
        cantidadNormalizada: totalLiters,
      };
    }
  }

  const mlMatch =
    normPeso.match(/(\d+(?:\.\d+)?)\s*(?:ml|mililitros?|cc)\b/) ||
    normNombre.match(/(\d+(?:\.\d+)?)\s*(?:ml|mililitros?|cc)\b/);
  if (mlMatch && mlMatch[1]) {
    const mlVal = parseFloat(mlMatch[1]);
    if (Number.isFinite(mlVal) && mlVal > 0) {
      const isMlUnit = normUnit === 'ml' || normUnit === 'cc' || normUnit.includes('mililitro');
      const totalMl = isMlUnit && Math.abs(mlVal - cantidad) < 0.001 ? cantidad : cantidad * mlVal;
      const totalLiters = totalMl / 1000;
      if (totalLiters > 0) {
        return {
          precioBs: totalBs / totalLiters,
          precioUSD: totalUSD > 0 ? totalUSD / totalLiters : 0,
          unidad: 'litro',
          cantidadNormalizada: totalLiters,
        };
      }
    }
  }

  // 4. Unidad directa guardada en expense.unidad (solo unidades explícitamente parseables)
  if (normUnit === 'kg' || normUnit === 'kilo' || normUnit === 'kilos' || normUnit === 'kilogramo' || normUnit === 'kilogramos') {
    return {
      precioBs: totalBs / cantidad,
      precioUSD: totalUSD > 0 ? totalUSD / cantidad : 0,
      unidad: 'kg',
      cantidadNormalizada: cantidad,
    };
  }

  if (normUnit === 'g' || normUnit === 'gr' || normUnit === 'gramo' || normUnit === 'gramos') {
    const totalKg = cantidad / 1000;
    return {
      precioBs: totalBs / totalKg,
      precioUSD: totalUSD > 0 ? totalUSD / totalKg : 0,
      unidad: 'kg',
      cantidadNormalizada: totalKg,
    };
  }

  if (normUnit === 'lb' || normUnit === 'lbs' || normUnit === 'libra' || normUnit === 'libras') {
    const totalKg = cantidad * 0.45359237;
    return {
      precioBs: totalBs / totalKg,
      precioUSD: totalUSD > 0 ? totalUSD / totalKg : 0,
      unidad: 'kg',
      cantidadNormalizada: totalKg,
    };
  }

  if (normUnit === 'oz' || normUnit === 'onza' || normUnit === 'onzas') {
    const totalKg = cantidad * 0.02834952;
    return {
      precioBs: totalBs / totalKg,
      precioUSD: totalUSD > 0 ? totalUSD / totalKg : 0,
      unidad: 'kg',
      cantidadNormalizada: totalKg,
    };
  }

  if (normUnit === 'l' || normUnit === 'lt' || normUnit === 'lts' || normUnit === 'litro' || normUnit === 'litros') {
    return {
      precioBs: totalBs / cantidad,
      precioUSD: totalUSD > 0 ? totalUSD / cantidad : 0,
      unidad: 'litro',
      cantidadNormalizada: cantidad,
    };
  }

  if (normUnit === 'ml' || normUnit === 'cc' || normUnit === 'mililitro' || normUnit === 'mililitros') {
    const totalLiters = cantidad / 1000;
    return {
      precioBs: totalBs / totalLiters,
      precioUSD: totalUSD > 0 ? totalUSD / totalLiters : 0,
      unidad: 'litro',
      cantidadNormalizada: totalLiters,
    };
  }

  if (normUnit === 'docena' || normUnit === 'docenas') {
    const totalUnits = cantidad * 12;
    return {
      precioBs: totalBs / totalUnits,
      precioUSD: totalUSD > 0 ? totalUSD / totalUnits : 0,
      unidad: 'unidad',
      cantidadNormalizada: totalUnits,
    };
  }

  if (normUnit === 'media docena') {
    const totalUnits = cantidad * 6;
    return {
      precioBs: totalBs / totalUnits,
      precioUSD: totalUSD > 0 ? totalUSD / totalUnits : 0,
      unidad: 'unidad',
      cantidadNormalizada: totalUnits,
    };
  }

  // Conteo de unidades explícito en pesoOContenido para paquetes/cajas/bolsas (ej. "Paquete de 50 unidades")
  const explicitUnitCountMatch =
    normPeso.match(/(\d+)\s*(?:unidades?|pzas?|piezas?|u\b|uds?\b)/) ||
    normNombre.match(/(\d+)\s*(?:unidades?|pzas?|piezas?|u\b|uds?\b)/);

  const isUnitDeclared =
    normUnit === 'unidad' ||
    normUnit === 'unidades' ||
    normUnit === 'u' ||
    normUnit === 'ud' ||
    normUnit === 'uds' ||
    normUnit === 'pza' ||
    normUnit === 'pzas' ||
    normUnit === 'pieza' ||
    normUnit === 'piezas';

  if (explicitUnitCountMatch && explicitUnitCountMatch[1]) {
    const packUnits = parseInt(explicitUnitCountMatch[1], 10);
    if (packUnits > 0) {
      const totalUnits =
        isUnitDeclared && Math.abs(packUnits - cantidad) < 0.001 ? cantidad : cantidad * packUnits;
      return {
        precioBs: totalBs / totalUnits,
        precioUSD: totalUSD > 0 ? totalUSD / totalUnits : 0,
        unidad: 'unidad',
        cantidadNormalizada: totalUnits,
      };
    }
  }

  if (isUnitDeclared) {
    return {
      precioBs: totalBs / cantidad,
      precioUSD: totalUSD > 0 ? totalUSD / cantidad : 0,
      unidad: 'unidad',
      cantidadNormalizada: cantidad,
    };
  }

  // Unidades ambiguas o no convertibles sin contenido explícito (ej: 'bulto', 'paquete', 'lata', 'otro', '')
  return null;
}

interface ParsedPurchaseEntry {
  expense: ExpenseItem;
  productKey: string;
  productDisplay: string;
  supplierName: string;
  supplierKey: string;
  unitPrice: UnitPriceResult;
  ts: number;
}

function getDominantUnit(entries: ParsedPurchaseEntry[]): NormalizedUnit {
  const counts: Record<NormalizedUnit, number> = { kg: 0, litro: 0, unidad: 0 };
  for (const e of entries) {
    counts[e.unitPrice.unidad] += 1;
  }
  const order: NormalizedUnit[] = ['kg', 'litro', 'unidad'];
  return order.sort((a, b) => counts[b] - counts[a])[0];
}

/**
 * Compara proveedores por producto normalizado ordenando de menor a mayor precio unitario (Bs).
 * Excluye gastos cuya unidad no es parseable o sin proveedor identificado.
 */
export function compararPorProducto(
  expenses: ExpenseItem[]
): Map<string, ProductSupplierComparison[]> {
  const result = new Map<string, ProductSupplierComparison[]>();
  if (!Array.isArray(expenses) || expenses.length === 0) return result;

  const byProduct = new Map<string, ParsedPurchaseEntry[]>();

  for (const exp of expenses) {
    if (!exp || !isValidSupplierName(exp.proveedor)) continue;
    const productKey = normalizarProducto(exp.nombre || '');
    if (!productKey) continue;

    const unitPrice = precioUnitario(exp);
    if (!unitPrice) continue;

    const entry: ParsedPurchaseEntry = {
      expense: exp,
      productKey,
      productDisplay: (exp.nombre || '').trim(),
      supplierName: (exp.proveedor || '').trim(),
      supplierKey: normalizeSupplierKey(exp.proveedor || ''),
      unitPrice,
      ts: parseDateTimestamp(exp.fecha, exp.createdAt),
    };

    const existing = byProduct.get(productKey);
    if (existing) {
      existing.push(entry);
    } else {
      byProduct.set(productKey, [entry]);
    }
  }

  for (const [productKey, entries] of byProduct.entries()) {
    // Asegurar comparación homogénea en la misma unidad normalizada dominante del insumo
    const dominantUnit = getDominantUnit(entries);
    const comparable = entries.filter((e) => e.unitPrice.unidad === dominantUnit);
    if (comparable.length === 0) continue;

    // Elegir nombre representativo de la compra más reciente
    const sortedChrono = [...comparable].sort((a, b) => a.ts - b.ts);
    const productoDisplay = sortedChrono[sortedChrono.length - 1].productDisplay;

    // Agrupar por proveedor tomando el precio de la compra más reciente en ese proveedor
    const bySupplier = new Map<
      string,
      {
        proveedor: string;
        proveedorKey: string;
        nCompras: number;
        latestEntry: ParsedPurchaseEntry;
      }
    >();

    for (const entry of sortedChrono) {
      const prev = bySupplier.get(entry.supplierKey);
      if (!prev) {
        bySupplier.set(entry.supplierKey, {
          proveedor: entry.supplierName,
          proveedorKey: entry.supplierKey,
          nCompras: 1,
          latestEntry: entry,
        });
      } else {
        prev.nCompras += 1;
        if (entry.ts >= prev.latestEntry.ts) {
          prev.latestEntry = entry;
          prev.proveedor = entry.supplierName;
        }
      }
    }

    const comparisons: ProductSupplierComparison[] = Array.from(bySupplier.values()).map((item) => {
      const exp = item.latestEntry.expense;
      const totalBs =
        exp.costoBs > 0
          ? exp.costoBs
          : exp.costoUSD > 0 && exp.tasaDolar > 0
          ? exp.costoUSD * exp.tasaDolar
          : item.latestEntry.unitPrice.precioBs;
      const totalUSD =
        exp.costoUSD > 0
          ? exp.costoUSD
          : exp.tasaDolar > 0
          ? totalBs / exp.tasaDolar
          : item.latestEntry.unitPrice.precioUSD;
      const presentacionLabel = buildPresentationLabel(
        exp.cantidad,
        exp.unidad,
        exp.pesoOContenido,
        exp.nombre
      );

      return {
        producto: productKey,
        productoDisplay,
        proveedor: item.proveedor,
        proveedorKey: item.proveedorKey,
        precioUnit: item.latestEntry.unitPrice.precioBs,
        precioUnitUSD: item.latestEntry.unitPrice.precioUSD,
        unidad: dominantUnit,
        ultimaFecha: exp.fecha || '',
        nCompras: item.nCompras,
        presentacionLabel,
        precioTotalBs: totalBs,
        precioTotalUSD: totalUSD,
      };
    });

    comparisons.sort((a, b) => {
      if (Math.abs(a.precioUnit - b.precioUnit) > 0.0001) {
        return a.precioUnit - b.precioUnit;
      }
      return b.ultimaFecha.localeCompare(a.ultimaFecha);
    });

    result.set(productKey, comparisons);
  }

  return result;
}

/**
 * Resume el gasto total, número de productos y oportunidades de ahorro frente a otros proveedores
 * más económicos para cada proveedor con compras registradas.
 */
export function resumenPorProveedor(expenses: ExpenseItem[]): SupplierSummary[] {
  if (!Array.isArray(expenses) || expenses.length === 0) return [];

  const comparisonMap = compararPorProducto(expenses);
  const supplierMap = new Map<
    string,
    {
      proveedor: string;
      proveedorKey: string;
      gastoTotalBs: number;
      gastoTotalUSD: number;
      nCompras: number;
      productNamesByKey: Map<string, string>;
      ultimaFecha: string;
      ultimaTs: number;
    }
  >();

  for (const exp of expenses) {
    if (!exp || !isValidSupplierName(exp.proveedor)) continue;
    const supplierKey = normalizeSupplierKey(exp.proveedor);
    const supplierDisplay = exp.proveedor.trim();
    const productKey = normalizarProducto(exp.nombre || '');
    const ts = parseDateTimestamp(exp.fecha, exp.createdAt);

    let bucket = supplierMap.get(supplierKey);
    if (!bucket) {
      bucket = {
        proveedor: supplierDisplay,
        proveedorKey: supplierKey,
        gastoTotalBs: 0,
        gastoTotalUSD: 0,
        nCompras: 0,
        productNamesByKey: new Map<string, string>(),
        ultimaFecha: exp.fecha || '',
        ultimaTs: ts,
      };
      supplierMap.set(supplierKey, bucket);
    }

    bucket.gastoTotalBs += exp.costoBs || 0;
    bucket.gastoTotalUSD += exp.costoUSD || 0;
    bucket.nCompras += 1;

    if (ts >= bucket.ultimaTs) {
      bucket.ultimaTs = ts;
      if (exp.fecha) bucket.ultimaFecha = exp.fecha;
      bucket.proveedor = supplierDisplay;
    }

    if (productKey && exp.nombre) {
      bucket.productNamesByKey.set(productKey, exp.nombre.trim());
    }
  }

  const summaries: SupplierSummary[] = [];

  for (const bucket of supplierMap.values()) {
    const alternativasMasBaratas: CheaperAlternative[] = [];

    for (const productKey of bucket.productNamesByKey.keys()) {
      const comparisons = comparisonMap.get(productKey);
      if (!comparisons || comparisons.length < 2) continue;

      const best = comparisons[0];
      const mine = comparisons.find((c) => c.proveedorKey === bucket.proveedorKey);
      if (!mine) continue;

      if (best.proveedorKey !== bucket.proveedorKey && best.precioUnit < mine.precioUnit - 0.01) {
        const ahorroUnitarioBs = mine.precioUnit - best.precioUnit;
        const ahorroUnitarioUSD = Math.max(0, mine.precioUnitUSD - best.precioUnitUSD);
        const porcentajeMasBarato = (ahorroUnitarioBs / mine.precioUnit) * 100;

        alternativasMasBaratas.push({
          producto: productKey,
          productoDisplay: best.productoDisplay || mine.productoDisplay,
          unidad: best.unidad,
          miPrecioUnitBs: mine.precioUnit,
          miPrecioUnitUSD: mine.precioUnitUSD,
          ultimaFechaCompra: mine.ultimaFecha,
          mejorProveedor: best.proveedor,
          mejorPrecioUnitBs: best.precioUnit,
          mejorPrecioUnitUSD: best.precioUnitUSD,
          mejorUltimaFecha: best.ultimaFecha,
          ahorroUnitarioBs,
          ahorroUnitarioUSD,
          porcentajeMasBarato,
        });
      }
    }

    alternativasMasBaratas.sort((a, b) => b.porcentajeMasBarato - a.porcentajeMasBarato);

    summaries.push({
      proveedor: bucket.proveedor,
      proveedorKey: bucket.proveedorKey,
      gastoTotalBs: bucket.gastoTotalBs,
      gastoTotalUSD: bucket.gastoTotalUSD,
      nCompras: bucket.nCompras,
      nProductos: bucket.productNamesByKey.size,
      productos: Array.from(bucket.productNamesByKey.values()),
      alternativasMasBaratas,
      ultimaFecha: bucket.ultimaFecha || undefined,
    });
  }

  summaries.sort((a, b) => b.gastoTotalBs - a.gastoTotalBs);
  return summaries;
}

/**
 * Calcula el detalle de cambio de precio en Bs entre la primera y última compra
 * dentro de una ventana de 90 días para un producto (y opcionalmente un proveedor específico).
 */
export function tendenciaPrecioDetalle(
  expenses: ExpenseItem[],
  producto: string,
  proveedor?: string,
  referenceDate?: Date | string
): PriceTrendDetail | null {
  if (!Array.isArray(expenses) || expenses.length < 2) return null;

  const targetProductKey = normalizarProducto(producto);
  if (!targetProductKey) return null;

  const targetSupplierKey = proveedor ? normalizeSupplierKey(proveedor) : '';

  const refTs =
    referenceDate instanceof Date
      ? referenceDate.getTime()
      : typeof referenceDate === 'string' && referenceDate
      ? parseDateTimestamp(referenceDate)
      : Date.now();
  const windowStartTs = refTs - 90 * 24 * 60 * 60 * 1000;

  const matching: ParsedPurchaseEntry[] = [];

  for (const exp of expenses) {
    if (!exp) continue;
    const pKey = normalizarProducto(exp.nombre || '');
    if (pKey !== targetProductKey) continue;

    if (targetSupplierKey) {
      if (normalizeSupplierKey(exp.proveedor || '') !== targetSupplierKey) continue;
    }

    const ts = parseDateTimestamp(exp.fecha, exp.createdAt);
    if (ts < windowStartTs || ts > refTs + 24 * 60 * 60 * 1000) continue;

    const up = precioUnitario(exp);
    if (!up) continue;

    matching.push({
      expense: exp,
      productKey: pKey,
      productDisplay: (exp.nombre || '').trim(),
      supplierName: (exp.proveedor || '').trim(),
      supplierKey: normalizeSupplierKey(exp.proveedor || ''),
      unitPrice: up,
      ts,
    });
  }

  if (matching.length < 2) return null;

  const dominantUnit = getDominantUnit(matching);
  const compatible = matching
    .filter((m) => m.unitPrice.unidad === dominantUnit)
    .sort((a, b) => {
      if (a.ts !== b.ts) return a.ts - b.ts;
      return (a.expense.createdAt || 0) - (b.expense.createdAt || 0);
    });

  if (compatible.length < 2) return null;

  const first = compatible[0];
  const last = compatible[compatible.length - 1];
  if (first.unitPrice.precioBs <= 0) return null;

  const pctChange =
    ((last.unitPrice.precioBs - first.unitPrice.precioBs) / first.unitPrice.precioBs) * 100;

  return {
    cambioPorcentaje: Number(pctChange.toFixed(1)),
    primeraFecha: first.expense.fecha || '',
    ultimaFecha: last.expense.fecha || '',
    primerPrecioBs: first.unitPrice.precioBs,
    ultimoPrecioBs: last.unitPrice.precioBs,
    unidad: dominantUnit,
    nCompras: compatible.length,
  };
}

/**
 * Devuelve el % de cambio de precio unitario en Bs entre la primera y última compra
 * registrada en los últimos 90 días (null si no hay al menos 2 compras comparables).
 */
export function tendenciaPrecio(
  expenses: ExpenseItem[],
  producto: string,
  proveedor?: string,
  referenceDate?: Date | string
): number | null {
  const detail = tendenciaPrecioDetalle(expenses, producto, proveedor, referenceDate);
  return detail ? detail.cambioPorcentaje : null;
}

const OBSERVED_RETAIL_PACK_UNITS = new Set([
  'lata',
  'latas',
  'frasco',
  'frascos',
  'botella',
  'botellas',
  'sobre',
  'sobres',
  'pote',
  'potes',
  'paquete',
  'paquetes',
  'bolsa',
  'bolsas',
  'caja',
  'cajas',
  'bandeja',
  'bandejas',
  'rollo',
  'rollos',
]);

/**
 * Normaliza el precio unitario de un precio observado (sin compra) en memoria,
 * reutilizando `precioUnitario` cuando hay peso/volumen/unidades estándar, y usando
 * `'unidad'` (envase/presentación) si es una presentación minorista como "1 lata" sin peso.
 */
export function calcularPrecioUnitarioObservado(
  item: Pick<
    SupplierObservedPrice,
    'nombre' | 'cantidad' | 'unidad' | 'pesoOContenido' | 'precioBs' | 'precioUSD' | 'tasaDolar'
  >
): UnitPriceResult | null {
  if (!item) return null;
  const qty = Number(item.cantidad);
  const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
  const tasa = Number(item.tasaDolar) > 0 ? Number(item.tasaDolar) : 0;
  const precioBs =
    Number(item.precioBs) > 0
      ? Number(item.precioBs)
      : Number(item.precioUSD) > 0 && tasa > 0
      ? Number(item.precioUSD) * tasa
      : 0;
  const precioUSD =
    Number(item.precioUSD) > 0
      ? Number(item.precioUSD)
      : precioBs > 0 && tasa > 0
      ? precioBs / tasa
      : 0;

  if (precioBs <= 0 && precioUSD <= 0) return null;

  const virtualExpense: ExpenseItem = {
    id: 'obs-virtual',
    fecha: '',
    tipo: 'reabastecimiento',
    nombre: item.nombre,
    cantidad: safeQty,
    unidad: item.unidad || 'unidad',
    pesoOContenido: item.pesoOContenido,
    costoBs: precioBs,
    tasaDolar: tasa,
    costoUSD: precioUSD,
    proveedor: '',
    createdAt: 0,
  };

  const standard = precioUnitario(virtualExpense);
  if (standard) return standard;

  const normUnit = normalizeForParsing(item.unidad || '');
  if (!normUnit || OBSERVED_RETAIL_PACK_UNITS.has(normUnit) || normUnit === 'otro') {
    return {
      precioBs: precioBs / safeQty,
      precioUSD: precioUSD > 0 ? precioUSD / safeQty : 0,
      unidad: 'unidad',
      cantidadNormalizada: safeQty,
    };
  }

  return null;
}

export interface CombinedSupplierPriceEntry {
  id: string;
  productoKey: string;
  productoDisplay: string;
  proveedor: string;
  proveedorKey: string;
  precioUnitBs: number;
  precioUnitUSD: number;
  precioTotalBs: number;
  precioTotalUSD: number;
  unidad: NormalizedUnit;
  presentacionLabel: string;
  ultimaFecha: string;
  fuenteTipo: 'compra_real' | 'observado';
  nCompras: number;
  notas?: string;
  observedRecord?: SupplierObservedPrice;
}

export function buildPresentationLabel(
  cantidad: number,
  unidad: string,
  pesoOContenido?: string,
  nombre?: string
): string {
  const q = Number.isFinite(cantidad) && cantidad > 0 ? cantidad : 1;
  const u = (unidad || 'unidad').trim();
  let cap = (pesoOContenido || '').trim();

  if (!cap && nombre) {
    const normU = normalizeForParsing(u);
    const isAlreadyMassOrVol =
      normU === 'kg' ||
      normU === 'g' ||
      normU === 'gr' ||
      normU === 'l' ||
      normU === 'lt' ||
      normU === 'ml' ||
      normU.includes('kilo') ||
      normU.includes('gramo') ||
      normU.includes('litro') ||
      normU.includes('mililitro');
    if (!isAlreadyMassOrVol) {
      const m = nombre.match(
        /\b(\d+(?:[.,]\d+)?\s*(?:kg|kilos?|g|gr|gramos?|l|lt|lts|litros?|ml|mililitros?|lb|lbs|oz))\b/i
      );
      if (m?.[1]) {
        cap = m[1].trim();
      }
    }
  }

  if (cap) {
    const normCap = normalizeForParsing(cap).replace(/\s+/g, '');
    const normQtyUnit = normalizeForParsing(`${q} ${u}`).replace(/\s+/g, '');
    if (normCap === normQtyUnit) {
      return `${q} ${u}`;
    }
    if (q > 1 || (u && !/^(?:unidad|unidades|u|ud|uds)$/i.test(u))) {
      return `${q} ${u} · ${cap}`;
    }
    return cap;
  }
  return `${q} ${u}`;
}

/**
 * Combina compras reales (`expenses`) y precios anotados sin compra (`observedPrices`)
 * ÚNICAMENTE para comparación/consulta de precios entre proveedores.
 * Nunca modifica ni mezcla gastos reales en estadísticas financieras.
 */
export function combinarPreciosRealesYObservados(
  expenses: ExpenseItem[],
  observedPrices: SupplierObservedPrice[] = []
): Map<string, CombinedSupplierPriceEntry[]> {
  const result = new Map<string, CombinedSupplierPriceEntry[]>();

  type InternalCombined = {
    entry: CombinedSupplierPriceEntry;
    ts: number;
  };

  const byProduct = new Map<string, InternalCombined[]>();

  // 1. Compras reales desde `compararPorProducto` (respeta exactamente la lógica existente)
  const realMap = compararPorProducto(expenses);
  for (const [productKey, rows] of realMap.entries()) {
    const list: InternalCombined[] = rows.map((row) => ({
      entry: {
        id: `real-${productKey}-${row.proveedorKey}`,
        productoKey: productKey,
        productoDisplay: row.productoDisplay,
        proveedor: row.proveedor,
        proveedorKey: row.proveedorKey,
        precioUnitBs: row.precioUnit,
        precioUnitUSD: row.precioUnitUSD,
        precioTotalBs: row.precioTotalBs ?? row.precioUnit,
        precioTotalUSD: row.precioTotalUSD ?? row.precioUnitUSD,
        unidad: row.unidad,
        presentacionLabel:
          row.presentacionLabel ||
          `1 ${row.unidad === 'litro' ? 'L' : row.unidad === 'unidad' ? 'u' : 'kg'}`,
        ultimaFecha: row.ultimaFecha,
        fuenteTipo: 'compra_real',
        nCompras: row.nCompras,
      },
      ts: parseDateTimestamp(row.ultimaFecha),
    }));
    byProduct.set(productKey, list);
  }

  // 2. Precios observados (sin compra) -> jamás suman compras ni gastos
  for (const obs of observedPrices || []) {
    if (!obs || !isValidSupplierName(obs.proveedor)) continue;
    const productKey = normalizarProducto(obs.productoNormalizado || obs.nombre || '');
    if (!productKey) continue;

    const unitRes =
      obs.unitPriceBs && obs.unitPriceBs > 0 && obs.unitLabel
        ? {
            precioBs: obs.unitPriceBs,
            precioUSD: obs.unitPriceUSD || 0,
            unidad: obs.unitLabel,
            cantidadNormalizada: 1,
          }
        : calcularPrecioUnitarioObservado(obs);
    if (!unitRes) continue;

    const supplierName = obs.proveedor.trim();
    const supplierKey = normalizeSupplierKey(supplierName);
    const ts = parseDateTimestamp(obs.fecha, obs.createdAt);

    const bucket = byProduct.get(productKey) || [];
    bucket.push({
      entry: {
        id: obs.id,
        productoKey: productKey,
        productoDisplay: (obs.nombre || '').trim(),
        proveedor: supplierName,
        proveedorKey: supplierKey,
        precioUnitBs: unitRes.precioBs,
        precioUnitUSD: unitRes.precioUSD,
        precioTotalBs: obs.precioBs,
        precioTotalUSD: obs.precioUSD,
        unidad: unitRes.unidad,
        presentacionLabel: buildPresentationLabel(obs.cantidad, obs.unidad, obs.pesoOContenido),
        ultimaFecha: obs.fecha || '',
        fuenteTipo: 'observado',
        nCompras: 0,
        notas: obs.notas,
        observedRecord: obs,
      },
      ts,
    });
    byProduct.set(productKey, bucket);
  }

  for (const [productKey, items] of byProduct.entries()) {
    if (items.length === 0) continue;

    // Priorizar unidad dominante de compras reales si existe, sino dominante general
    const realItems = items.filter((i) => i.entry.fuenteTipo === 'compra_real');
    const unitSource = realItems.length > 0 ? realItems : items;
    const counts: Record<NormalizedUnit, number> = { kg: 0, litro: 0, unidad: 0 };
    for (const it of unitSource) counts[it.entry.unidad] += 1;
    const dominantUnit = (['kg', 'litro', 'unidad'] as NormalizedUnit[]).sort(
      (a, b) => counts[b] - counts[a]
    )[0];

    const comparable = items.filter((i) => i.entry.unidad === dominantUnit);
    if (comparable.length === 0) continue;

    // Por proveedor: quedarnos con la entrada más reciente del proveedor (y si hay compra real y observado del mismo día, o en general el registro más reciente)
    const bySupplier = new Map<string, InternalCombined>();
    const sortedChrono = [...comparable].sort((a, b) => a.ts - b.ts);
    const productoDisplay = sortedChrono[sortedChrono.length - 1].entry.productoDisplay;

    for (const item of sortedChrono) {
      const prev = bySupplier.get(item.entry.proveedorKey);
      if (!prev) {
        bySupplier.set(item.entry.proveedorKey, item);
      } else if (item.ts > prev.ts) {
        bySupplier.set(item.entry.proveedorKey, item);
      } else if (item.ts === prev.ts) {
        // Mismo día: priorizar observación más reciente si es observado más nuevo, o compra real si tienen mismo ts
        if (item.entry.fuenteTipo === 'observado' && (item.entry.observedRecord?.createdAt || 0) >= (prev.entry.observedRecord?.createdAt || 0)) {
          bySupplier.set(item.entry.proveedorKey, item);
        }
      }
    }

    const entries = Array.from(bySupplier.values()).map((x) => ({
      ...x.entry,
      productoDisplay: productoDisplay || x.entry.productoDisplay,
    }));

    entries.sort((a, b) => {
      if (Math.abs(a.precioUnitBs - b.precioUnitBs) > 0.0001) {
        return a.precioUnitBs - b.precioUnitBs;
      }
      return b.ultimaFecha.localeCompare(a.ultimaFecha);
    });

    result.set(productKey, entries);
  }

  return result;
}

export function agruparObservadosPorProveedor(
  observedPrices: SupplierObservedPrice[] = []
): Map<string, SupplierObservedPrice[]> {
  const map = new Map<string, SupplierObservedPrice[]>();
  for (const item of observedPrices) {
    if (!item || !isValidSupplierName(item.proveedor)) continue;
    const key = normalizeSupplierKey(item.proveedor);
    const list = map.get(key) || [];
    list.push(item);
    map.set(key, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || (b.createdAt || 0) - (a.createdAt || 0));
  }
  return map;
}

