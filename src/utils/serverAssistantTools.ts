import {
  computeOrderBudgetFromFirebase,
  resolveProductFirst,
} from './serverTelegramBudget.js';
import {
  detectAdvisorIntentDeterministic,
} from './serverTelegramAdvisorIntents.js';
import {
  analyzeSupplierPriceComparison,
  evaluateSupermarketOffer,
} from './serverTelegramPurchasesAdvisor.js';
import {
  recalculateAllRecipes,
  findCheapestExpenseForIngredient,
  normalizeText,
} from './recipeCostEngine.js';
import { getCaracasTodayDate } from './calculations.js';
import type {
  AssistantActiveContext,
  AssistantBudgetCardData,
  AssistantBudgetSection,
  AssistantBudgetSectionRow,
  AssistantCardData,
  AssistantDisambiguationCardData,
  AssistantFinanceCardData,
  AssistantFollowUpSuggestion,
  AssistantMarginOption,
  AssistantOfferVerdictCardData,
  AssistantPriceHistoryCardData,
  AssistantRole,
  EditableDraftCard,
  EditableDraftExpenseItem,
  EditableDraftRecipeIngredient,
} from '../types/assistant.js';
import type { AssistantBusinessSnapshot } from './serverAssistantStore.js';
import { saveEditableDraftCard } from './serverAssistantStore.js';
import type { ExpenseItem, Recipe } from '../types.js';

export interface ToolDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
}

export function getAssistantToolsForRole(role: AssistantRole): ToolDeclaration[] {
  const shared: ToolDeclaration[] = [
    {
      type: 'function',
      name: 'calcular_presupuesto_receta',
      description:
        'Calcula de forma exacta el presupuesto y precio sugerido de venta (USD y Bs a tasa BCV) de una receta existente o una lista personalizada de ingredientes (multi-sección como Bizcocho, Para mojar, Quesillo, Nevado). Soporta escalar tamaños (ej. si la base es 1/4 kg y piden 2/4 kg -> factorEscala = 2), especificar qué leche usar (ej. "leche liquida catatumbo"), y aplicar reemplazos de precio pedidos por el usuario (ej. ron a $10/L o claras como huevos).',
      parameters: {
        type: 'object',
        properties: {
          textoRecetaOPedido: {
            type: 'string',
            description:
              'Texto completo con nombre de receta e ingredientes/cantidades o consulta de tamaño (ej. "Torta Beso de Ángel\\nBizcocho\\n3 huevos..."). Si el usuario pide escalar la receta anterior, incluye aquí la receta anterior o usa usarRecetaActiva = true.',
          },
          tituloReceta: {
            type: 'string',
            description: 'Nombre limpio de la receta o producto (ej. "Torta Beso de Ángel").',
          },
          tamanoEtiqueta: {
            type: 'string',
            description: 'Etiqueta legible del tamaño final (ej. "1/4 kilo", "2/4 kilo (1/2 kilo)", "1 kilo").',
          },
          factorEscala: {
            type: 'number',
            description:
              'Factor multiplicador de ingredientes cuando el usuario escala una receta personalizada (ej. 2 si pasa de 1/4 kg a 2/4 kg, 4 si pasa a 1 kg). Por defecto 1.',
          },
          usarRecetaActiva: {
            type: 'boolean',
            description: 'True si el usuario está modificando/escalando la receta calculada en el turno anterior.',
          },
          lechePreferida: {
            type: 'string',
            description: 'Tipo/marca de leche indicada por el usuario (ej. "leche liquida catatumbo").',
          },
          incluirEmpaqueUSD: {
            type: 'number',
            description: 'Costo de empaque (ej. 1.52 para Domo Alta Visión, 2.20 para Envase Especial, 0 si pide solo materia prima).',
          },
          manoObraUSD: {
            type: 'number',
            description: 'Costo de mano de obra en USD (por defecto 1.25 para tortas).',
          },
          reemplazosPrecio: {
            type: 'array',
            description: 'Precios unitarios temporales indicados por el usuario para sustituir algún insumo (ej. ron a $10 por l).',
            items: {
              type: 'object',
              properties: {
                insumo: { type: 'string', description: 'Nombre del insumo (ej. "ron", "claras").' },
                precioPorUnidadUSD: { type: 'number', description: 'Precio en USD por la unidad indicada (ej. 10).' },
                unidad: {
                  type: 'string',
                  description: 'Unidad del precio: "kg", "g", "l", "ml", "unidad".',
                },
              },
              required: ['insumo', 'precioPorUnidadUSD', 'unidad'],
            },
          },
          convertirClarasAHuevos: {
            type: 'boolean',
            description: 'Si true (por defecto true), cuando no hay compra de claras sueltas estima ~30g de clara = 1 huevo usando el precio real de huevos.',
          },
        },
        required: ['textoRecetaOPedido'],
      },
    },
    {
      type: 'function',
      name: 'consultar_producto_o_receta',
      description:
        'Busca un producto o receta específica usando coincidencia estricta producto-primero en Catálogo y Recetario (nunca sustituye una torta por otra sin tokens en común). Úsalo para preguntas como "¿cuánto cuesta la VAINILLA Torta Pequeña?" o "¿qué lleva la torta de zanahoria?".',
      parameters: {
        type: 'object',
        properties: {
          consulta: {
            type: 'string',
            description: 'Nombre del producto o pregunta exacta del usuario.',
          },
        },
        required: ['consulta'],
      },
    },
    {
      type: 'function',
      name: 'buscar_historial_precios',
      description:
        'Busca el historial COMPLETO multi-mes (todas las compras reales + precios anotados sin compra) de un insumo o variedad. Pasa el término exacto que escribió el usuario sin asumir variedades (ej. si dice "azúcar", pasa "azúcar", NO "azúcar blanca"; la herramienta detecta automáticamente si hay varias subcategorías como blanca/morena/glass y le pregunta al usuario). Devuelve fecha DD/MM/YYYY, proveedor, marca, presentación, Top 3 mejores precios y sugerencias de seguimiento.',
      parameters: {
        type: 'object',
        properties: {
          insumo: {
            type: 'string',
            description: 'Término exacto del insumo indicado por el usuario (ej. "azúcar", "azúcar blanca", "harina", "margarina mavesa").',
          },
        },
        required: ['insumo'],
      },
    },
    {
      type: 'function',
      name: 'comparar_insumo_en_vivo',
      description:
        'Evalúa si conviene comprar un producto en un precio específico (USD/REF o Bs) comparándolo con el mejor precio histórico real y anotado en Firebase.',
      parameters: {
        type: 'object',
        properties: {
          producto: { type: 'string', description: 'Nombre del producto evaluado.' },
          precio: { type: 'number', description: 'Monto numérico de la oferta.' },
          moneda: { type: 'string', description: '"USD" (o REF) o "Bs".' },
          cantidad: { type: 'number', description: 'Cantidad o peso (ej. 900, 30, 1).' },
          unidad: { type: 'string', description: 'Unidad: "g", "kg", "ml", "l", "unidad".' },
          proveedor: { type: 'string', description: 'Comercio o proveedor si lo mencionaron.' },
        },
        required: ['producto', 'precio', 'moneda'],
      },
    },
    {
      type: 'function',
      name: 'proponer_compra',
      description:
        'Crea una TARJETA EDITABLE de borrador de compra/gasto (NO guarda todavía en Firebase; el usuario debe pulsar Confirmar). Úsalo cuando el usuario quiera registrar una compra real de insumos.',
      parameters: {
        type: 'object',
        properties: {
          proveedor: { type: 'string', description: 'Nombre del proveedor o tienda (ej. SATURNO, MARAPLUS).' },
          fecha: { type: 'string', description: 'Fecha YYYY-MM-DD (si no indica, hoy).' },
          notas: { type: 'string', description: 'Notas opcionales.' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                nombre: { type: 'string' },
                cantidad: { type: 'number' },
                unidad: { type: 'string' },
                pesoOContenido: { type: 'string' },
                monto: { type: 'number' },
                moneda: { type: 'string', description: '"USD" o "Bs".' },
              },
              required: ['nombre', 'cantidad', 'monto', 'moneda'],
            },
          },
        },
        required: ['items'],
      },
    },
    {
      type: 'function',
      name: 'proponer_precio_observado',
      description:
        'Crea una TARJETA EDITABLE para anotar el precio de un producto en un proveedor SIN registrar compra real (NO guarda hasta que el usuario confirme).',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', description: 'Nombre del producto y marca.' },
          proveedor: { type: 'string', description: 'Proveedor o tienda (ej. SATURNO, RIVAS, FAMILIA, MARAPLUS).' },
          cantidad: { type: 'number' },
          unidad: { type: 'string' },
          pesoOContenido: { type: 'string', description: 'Ej. "395 g", "500 ml", "1 kg".' },
          monto: { type: 'number' },
          moneda: { type: 'string', description: '"USD" o "Bs".' },
          notas: { type: 'string' },
        },
        required: ['nombre', 'proveedor', 'monto', 'moneda'],
      },
    },
    {
      type: 'function',
      name: 'proponer_receta',
      description:
        'Crea una TARJETA EDITABLE para guardar una nueva receta en el Recetario (NO guarda hasta que el usuario confirme). Úsalo cuando el usuario pida guardar la receta calculada.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', description: 'Nombre de la receta nueva.' },
          rendimientoPorciones: { type: 'number', description: 'Cantidad de porciones que rinde (ej. 12).' },
          precioVentaUSD: { type: 'number', description: 'Precio de venta sugerido en USD.' },
          manoObraUSD: { type: 'number', description: 'Mano de obra en USD (ej. 1.25).' },
          serviciosPorcentaje: { type: 'number', description: 'Porcentaje de luz/gas (ej. 3.1).' },
          ingredientes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                seccion: { type: 'string' },
                nombreInsumo: { type: 'string' },
                cantidadConsumo: { type: 'number' },
                unidadConsumo: { type: 'string' },
                costoTotalUSD: { type: 'number' },
              },
              required: ['nombreInsumo', 'cantidadConsumo', 'unidadConsumo', 'costoTotalUSD'],
            },
          },
        },
        required: ['nombre', 'ingredientes'],
      },
    },
  ];

  if (role === 'admin') {
    shared.push({
      type: 'function',
      name: 'consultar_finanzas_y_deudas',
      description:
        'SOLO ADMIN: Obtiene el resumen real de ventas, gastos, distribución por pilares (Reabastecimiento, Mamá, Luz/Gas, Ganancia Limpia), productos más vendidos y deudas pendientes de clientes.',
      parameters: {
        type: 'object',
        properties: {
          periodo: {
            type: 'string',
            description: '"mes_actual", "mes_anterior", "hoy", o "historico".',
          },
        },
      },
    });
  }

  return shared;
}

function buildMarginOptions(baseCostUSD: number, usdRate: number, porciones?: number): AssistantMarginOption[] {
  return [
    { pct: 45, etiqueta: 'Mínimo recomendado (45%)' },
    { pct: 50, etiqueta: 'Ideal Canelia (50%)' },
    { pct: 55, etiqueta: 'Rentable / Personalizado (55%)' },
  ].map(({ pct, etiqueta }) => {
    const ratio = pct / 100;
    const precioUSD = baseCostUSD > 0 ? Number((baseCostUSD / (1 - ratio)).toFixed(2)) : 0;
    const gananciaUSD = Number((precioUSD - baseCostUSD).toFixed(2));
    return {
      pct,
      etiqueta,
      precioUSD,
      precioBs: Math.round(precioUSD * usdRate),
      gananciaUSD,
      gananciaBs: Math.round(gananciaUSD * usdRate),
      ...(porciones && porciones > 1
        ? {
            porPorcionUSD: Number((precioUSD / porciones).toFixed(2)),
            porPorcionBs: Math.round((precioUSD / porciones) * usdRate),
          }
        : {}),
    };
  });
}

function getLatestEggUnitPriceUSD(expenses: ExpenseItem[]): { unitUSD: number; label: string; proveedor?: string; fecha?: string } | null {
  const eggExpenses = expenses
    .filter((e) => /\bhuevos?\b/i.test(e.nombre || '') && (e.costoUSD || 0) > 0)
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  for (const exp of eggExpenses) {
    let units = 0;
    const uNorm = normalizeText(exp.unidad || '');
    const pRaw = `${exp.pesoOContenido || ''} ${exp.nombre || ''}`;
    if (uNorm.includes('carton30')) units = (exp.cantidad || 1) * 30;
    else if (uNorm.includes('unidad') && exp.cantidad >= 6) units = exp.cantidad;
    else {
      const m = pRaw.match(/(\d+)\s*(?:unidades?|huevos?|u\b)/i);
      if (m) units = parseInt(m[1], 10) * (exp.cantidad > 1 && uNorm.includes('paquete') ? exp.cantidad : 1);
    }
    if (units >= 6) {
      return {
        unitUSD: exp.costoUSD / units,
        label: `${exp.nombre} ($${(exp.costoUSD / units).toFixed(3)}/u · ${units} u por $${exp.costoUSD.toFixed(2)})`,
        proveedor: exp.proveedor,
        fecha: exp.fecha,
      };
    }
  }
  return null;
}

function findPackagingCostUSD(expenses: ExpenseItem[]): number {
  const domo = findCheapestExpenseForIngredient('domo alta vision', expenses);
  if (domo && domo.baseUnit === 'unidad' && domo.costoBaseUSD > 0 && domo.costoBaseUSD < 5) {
    return Number(domo.costoBaseUSD.toFixed(2));
  }
  return 1.52;
}

function convertQtyToOverrideUnit(qty: number, rawUnit: string, targetUnit: 'g' | 'kg' | 'ml' | 'l' | 'unidad'): number | null {
  const u = normalizeText(rawUnit || '');
  const toGrams: Record<string, number> = {
    g: 1, gr: 1, gramo: 1, gramos: 1, kg: 1000, kilo: 1000, kilos: 1000,
    taza: 200, tazas: 200, cucharada: 15, cucharadas: 15, cda: 15, cdas: 15,
    cucharadita: 5, cucharaditas: 5, cdta: 5, cdtas: 5, cdita: 5,
  };
  const toMl: Record<string, number> = {
    ml: 1, cc: 1, mililitro: 1, mililitros: 1, l: 1000, lt: 1000, litro: 1000, litros: 1000,
    taza: 240, tazas: 240, cucharada: 15, cucharadas: 15, cda: 15, cdas: 15,
    cucharadita: 5, cucharaditas: 5, cdta: 5, cdtas: 5, cdita: 5,
  };
  if (targetUnit === 'g' || targetUnit === 'kg') {
    const f = toGrams[u];
    if (!f) return null;
    const g = qty * f;
    return targetUnit === 'g' ? g : g / 1000;
  }
  if (targetUnit === 'ml' || targetUnit === 'l') {
    const f = toMl[u];
    if (!f) return null;
    const ml = qty * f;
    return targetUnit === 'ml' ? ml : ml / 1000;
  }
  return qty;
}

export interface ToolExecutionContext {
  role: AssistantRole;
  telegramUserId: string;
  snapshot: AssistantBusinessSnapshot;
  usdRate: number;
  eurRate: number;
  activeContext: AssistantActiveContext;
}

export interface ToolExecutionResult {
  toolOutput: Record<string, any>;
  card?: AssistantCardData;
  draft?: EditableDraftCard;
  nextActiveContext?: AssistantActiveContext;
  statusLabel?: string;
}

export async function executeAssistantTool(
  name: string,
  args: Record<string, any>,
  ctx: ToolExecutionContext
): Promise<ToolExecutionResult> {
  const { role, snapshot, usdRate, eurRate, activeContext, telegramUserId } = ctx;
  const safeUsd = usdRate > 0 ? usdRate : 949.22;
  const safeEur = eurRate > 0 ? eurRate : 1012.83;

  // Hard RBAC block
  if (name === 'consultar_finanzas_y_deudas' && role !== 'admin') {
    return {
      toolOutput: {
        error: 'Acceso denegado: la información financiera, ventas, ganancias y deudas está reservada exclusivamente para el administrador.',
      },
    };
  }

  // -------------------------------------------------------------------------
  // 1) calcular_presupuesto_receta
  // -------------------------------------------------------------------------
  if (name === 'calcular_presupuesto_receta') {
    const usarActiva = Boolean(args.usarRecetaActiva);
    const baseText =
      usarActiva && activeContext.lastRecipeText
        ? activeContext.lastRecipeText
        : String(args.textoRecetaOPedido || '');
    const lecheHint =
      typeof args.lechePreferida === 'string' && args.lechePreferida.trim()
        ? args.lechePreferida.trim()
        : activeContext.lastMilkHint;
    const factor =
      typeof args.factorEscala === 'number' && Number.isFinite(args.factorEscala) && args.factorEscala > 0
        ? args.factorEscala
        : 1;
    const convertClaras = args.convertirClarasAHuevos !== false;

    const overrides: Record<string, { pricePerUnitUSD: number; unit: 'g' | 'kg' | 'ml' | 'l' | 'unidad'; label: string }> = {
      ...(usarActiva ? activeContext.ingredientOverrides || {} : {}),
    };
    if (Array.isArray(args.reemplazosPrecio)) {
      for (const r of args.reemplazosPrecio) {
        const key = normalizeText(String(r?.insumo || ''));
        const price = Number(r?.precioPorUnidadUSD || 0);
        const unitRaw = normalizeText(String(r?.unidad || 'unidad'));
        const unit: 'g' | 'kg' | 'ml' | 'l' | 'unidad' =
          unitRaw === 'kg' || unitRaw === 'g' || unitRaw === 'ml' || unitRaw === 'l'
            ? unitRaw
            : 'unidad';
        if (key && price > 0) {
          overrides[key] = {
            pricePerUnitUSD: price,
            unit,
            label: `$${price.toFixed(2)}/${unit} (ajuste indicado)`,
          };
        }
      }
    }

    const enrichedPrompt =
      lecheHint && !normalizeText(baseText).includes(normalizeText(lecheHint))
        ? `${baseText}\nLa taza de leche es ${lecheHint}`
        : baseText;

    const detIntent = detectAdvisorIntentDeterministic({
      message: enrichedPrompt,
      recipes: snapshot.recipes,
      addOns: snapshot.addOns,
      catalog: snapshot.catalog,
    }) || {
      intencion: 'presupuesto_pedido' as const,
      confianza: 'media' as const,
      receta: typeof args.tituloReceta === 'string' ? args.tituloReceta : undefined,
    };

    const budget = computeOrderBudgetFromFirebase({
      question: enrichedPrompt,
      intent: detIntent,
      recipes: snapshot.recipes,
      expenses: snapshot.expenses,
      observedPrices: snapshot.observedPrices,
      catalog: snapshot.catalog,
      addOns: snapshot.addOns,
      usdRate: safeUsd,
      eurRate: safeEur,
    });

    if (budget.modo === 'solo_en_catalogo' && budget.catalogoProductoNombre) {
      const catPrice = budget.catalogoPrecioUSD || 0;
      const card: AssistantBudgetCardData = {
        kind: 'budget',
        titulo: budget.catalogoProductoNombre,
        modo: 'solo_en_catalogo',
        factorEscala: 1,
        tasaDolarBCV: safeUsd,
        tasaEuroBCV: eurRate > 0 ? Number(eurRate.toFixed(2)) : undefined,
        secciones: [],
        costoMateriaPrimaUSD: 0,
        costoMateriaPrimaBs: 0,
        empaqueUSD: 0,
        manoObraUSD: 0,
        serviciosUSD: 0,
        costoAdicionalesUSD: 0,
        costoTotalOperativoUSD: 0,
        costoTotalOperativoBs: 0,
        opcionesMargen: [],
        faltantes: [],
        advertencias: [
          'Este producto está en el Catálogo sin receta en el Recetario, así que no es posible calcular su costo real de producción.',
        ],
        whatsappQuoteBase: { producto: budget.catalogoProductoNombre },
        catalogoSolo: {
          nombre: budget.catalogoProductoNombre,
          precioVentaUSD: catPrice,
          precioVentaBs: Math.round(catPrice * safeUsd),
        },
      };
      return {
        card,
        toolOutput: {
          modo: 'solo_en_catalogo',
          producto: budget.catalogoProductoNombre,
          precioCatalogoUSD: catPrice,
          precioCatalogoBs: Math.round(catPrice * safeUsd),
          mensaje: `${budget.catalogoProductoNombre} cuesta $${catPrice.toFixed(2)} en el Catálogo, pero no tiene receta en el Recetario para calcular su costo real.`,
        },
      };
    }

    const eggInfo = convertClaras ? getLatestEggUnitPriceUSD(snapshot.expenses) : null;
    const sectionMap = new Map<string, AssistantBudgetSectionRow[]>();
    const warnings = [...budget.advertencias];
    const faltantes: string[] = [];
    const appliedOverrides: Array<{ insumo: string; precioUSD: number; unidad: string; nota?: string }> = [];

    for (const row of budget.ingredientes) {
      const secTitle = row.seccion?.trim() || 'Ingredientes';
      if (!sectionMap.has(secTitle)) sectionMap.set(secTitle, []);

      const normName = normalizeText(row.nombreSolicitado || '');
      const scaledQty = row.cantidad !== undefined ? Number((row.cantidad * factor).toFixed(2)) : undefined;

      let costUSD = Number(((row.costoUSD || 0) * factor).toFixed(2));
      let estado: AssistantBudgetSectionRow['estado'] = row.estado;
      let insumoEncontrado = row.insumoEncontrado;
      let nota = row.nota;
      let refLabel = row.precioReferenciaLabel;

      // Apply explicit user price override (e.g. ron = $10/L)
      const overrideHit = Object.entries(overrides).find(([k]) => normName.includes(k) || k.includes(normName));
      if (overrideHit && scaledQty !== undefined && row.unidad) {
        const [, ov] = overrideHit;
        const converted = convertQtyToOverrideUnit(scaledQty, row.unidad.split(' ')[0], ov.unit);
        if (converted !== null) {
          costUSD = Number((converted * ov.pricePerUnitUSD).toFixed(2));
          estado = 'calculado';
          refLabel = ov.label;
          insumoEncontrado = `${row.nombreSolicitado} (${ov.label})`;
          nota = 'Precio ajustado por ti';
          appliedOverrides.push({ insumo: row.nombreSolicitado, precioUSD: ov.pricePerUnitUSD, unidad: ov.unit });
        }
      } else if (estado === 'falta_precio' && convertClaras && /\bclaras?\b/.test(normName) && eggInfo && scaledQty) {
        // Estimate egg whites from real eggs (1 egg ≈ 30g white)
        const equivEggs = Math.max(1, Math.round(scaledQty / 30));
        costUSD = Number((equivEggs * eggInfo.unitUSD).toFixed(2));
        estado = 'derivado';
        insumoEncontrado = eggInfo.label;
        nota = `Estimado como ${equivEggs} huevo(s) (~30 g clara c/u)`;
        warnings.push(`Claras (${scaledQty} g) estimadas como ${equivEggs} huevo(s) usando tu precio real de huevos.`);
      } else if (estado === 'falta_precio' || estado === 'falta_cantidad' || estado === 'unidad_incompatible' || estado === 'no_identificado') {
        faltantes.push(
          `${row.nombreSolicitado}${scaledQty ? ` (${scaledQty} ${row.unidad || ''})` : ''}: ${nota || 'sin precio registrado'}`
        );
      }

      // Flag unusually expensive manual references (e.g. ron from Tarta de Manzana = $38.67/L)
      if (/\bron\b/.test(normName) && !overrideHit && scaledQty && costUSD > 0.75 * factor) {
        warnings.push(
          `Atención: "${row.nombreSolicitado}" usa la referencia manual de Tarta de Manzana (~$38,67/L = $${costUSD.toFixed(2)}). Si usas un ron más económico (ej. $10/L), indícamelo y lo recalculo.`
        );
      }

      // Flag abnormally cheap flour anomalies (e.g. <$0.55/kg)
      if (/\bharina\b/.test(normName) && refLabel && /\$0\.(?:[0-4]\d|5[0-4])\/kg/i.test(refLabel)) {
        warnings.push(
          `Ojo con "${row.nombreSolicitado}": tomó un registro histórico muy bajo (${refLabel}). Revisa si ese gasto en Firebase tiene la unidad mal cargada.`
        );
      }

      sectionMap.get(secTitle)!.push({
        nombre: row.nombreSolicitado,
        cantidad: scaledQty,
        unidad: row.unidad,
        estado,
        insumoEncontrado,
        proveedor: row.proveedor,
        fechaCompra: row.fechaCompra,
        precioReferenciaLabel: refLabel,
        costoUSD: costUSD,
        costoBs: Math.round(costUSD * safeUsd),
        nota,
      });
    }

    const secciones: AssistantBudgetSection[] = Array.from(sectionMap.entries()).map(
      ([titulo, items]) => {
        const subtotalUSD = Number(items.reduce((acc, it) => acc + it.costoUSD, 0).toFixed(2));
        return {
          titulo,
          subtotalUSD,
          subtotalBs: Math.round(subtotalUSD * safeUsd),
          items,
        };
      }
    );

    const costoMPUSD = Number(secciones.reduce((acc, s) => acc + s.subtotalUSD, 0).toFixed(2));
    const costoAdicUSD = Number((budget.resumenTotales.costoAdicionalesUSD || 0).toFixed(2));

    const isCustomMode = budget.modo === 'custom_ingredients';
    const baseBreak = budget.desgloseRecetaBase;
    const defaultEmpaque = isCustomMode ? findPackagingCostUSD(snapshot.expenses) : (baseBreak?.empaqueUSD || 0);
    const empaqueUSD =
      typeof args.incluirEmpaqueUSD === 'number' && args.incluirEmpaqueUSD >= 0
        ? Number(args.incluirEmpaqueUSD.toFixed(2))
        : defaultEmpaque;
    const manoObraUSD =
      typeof args.manoObraUSD === 'number' && args.manoObraUSD >= 0
        ? Number(args.manoObraUSD.toFixed(2))
        : isCustomMode
        ? 1.25
        : Number((baseBreak?.manoObraUSD || 0).toFixed(2));
    const serviciosPct = Number(((snapshot.costConfig?.luzGas ?? 0.031) * 100).toFixed(1));
    const serviciosUSD = isCustomMode
      ? Number(((costoMPUSD * serviciosPct) / 100).toFixed(2))
      : Number((baseBreak?.serviciosUSD || 0).toFixed(2));

    const costoTotalOpUSD = Number(
      (costoMPUSD + empaqueUSD + manoObraUSD + serviciosUSD + costoAdicUSD).toFixed(2)
    );
    const porcionesPedidas = baseBreak?.porcionesPedidas ?? budget.porcionesEvaluadas;
    const opcionesMargen = buildMarginOptions(costoTotalOpUSD, safeUsd, porcionesPedidas);
    const tamanoLabel =
      typeof args.tamanoEtiqueta === 'string' && args.tamanoEtiqueta.trim()
        ? args.tamanoEtiqueta.trim()
        : budget.tamanoResueltoLabel || (factor !== 1 ? `Escala ×${factor}` : undefined);

    const finalTitle =
      (typeof args.tituloReceta === 'string' && args.tituloReceta.trim()) ||
      activeContext.lastRecipeName ||
      budget.recetaBaseNombre ||
      budget.titulo.replace(/^Presupuesto:\s*/i, '');

    const card: AssistantBudgetCardData = {
      kind: 'budget',
      titulo: tamanoLabel ? `${finalTitle} · ${tamanoLabel}` : finalTitle,
      modo:
        budget.modo === 'receta_no_encontrada'
          ? 'receta_no_encontrada'
          : isCustomMode
          ? 'custom_ingredients'
          : 'existing_recipe',
      recetaBaseNombre: budget.recetaBaseNombre,
      tamanoLabel,
      factorEscala: factor !== 1 ? factor : budget.factorEscala,
      escalaDescripcion:
        factor !== 1
          ? `Escalado ×${factor} sobre la receta base (${tamanoLabel || 'tamaño solicitado'})`
          : budget.escalaDescripcion,
      porciones: porcionesPedidas,
      tasaDolarBCV: safeUsd,
      tasaEuroBCV: eurRate > 0 ? Number(eurRate.toFixed(2)) : undefined,
      secciones,
      costoMateriaPrimaUSD: costoMPUSD,
      costoMateriaPrimaBs: Math.round(costoMPUSD * safeUsd),
      empaqueUSD,
      manoObraUSD,
      serviciosUSD,
      costoAdicionalesUSD: costoAdicUSD,
      costoTotalOperativoUSD: costoTotalOpUSD,
      costoTotalOperativoBs: Math.round(costoTotalOpUSD * safeUsd),
      opcionesMargen,
      faltantes,
      advertencias: Array.from(new Set(warnings)),
      whatsappQuoteBase: {
        producto: finalTitle,
        tamano: tamanoLabel,
        notas: lecheHint ? [`Elaborada con ${lecheHint}`] : undefined,
      },
      ...(appliedOverrides.length > 0 ? { overridesAplicados: appliedOverrides } : {}),
    };

    const nextActiveContext: AssistantActiveContext = {
      lastRecipeName: finalTitle,
      lastRecipeText: usarActiva && activeContext.lastRecipeText ? activeContext.lastRecipeText : baseText,
      lastSizeLabel: tamanoLabel,
      lastMilkHint: lecheHint,
      ingredientOverrides: overrides,
      lastPackagingUSD: empaqueUSD,
      lastLaborUSD: manoObraUSD,
      lastBudgetCard: card,
    };

    return {
      card,
      nextActiveContext,
      statusLabel: `Calculando presupuesto de ${finalTitle}...`,
      toolOutput: {
        titulo: card.titulo,
        factorEscala: card.factorEscala,
        tasaBCV: safeUsd,
        secciones: secciones.map((s) => ({
          seccion: s.titulo,
          subtotalUSD: s.subtotalUSD,
          items: s.items.map((i) => ({
            nombre: i.nombre,
            cantidad: i.cantidad,
            unidad: i.unidad,
            costoUSD: i.costoUSD,
            costoBs: i.costoBs,
            estado: i.estado,
            nota: i.nota,
          })),
        })),
        costoMateriaPrimaUSD: costoMPUSD,
        empaqueUSD,
        manoObraUSD,
        serviciosUSD,
        costoTotalOperativoUSD: costoTotalOpUSD,
        costoTotalOperativoBs: card.costoTotalOperativoBs,
        opcionesMargen,
        faltantes,
        advertencias: card.advertencias,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 2) consultar_producto_o_receta
  // -------------------------------------------------------------------------
  if (name === 'consultar_producto_o_receta') {
    const queryStr = String(args.consulta || '');
    const recalcRecipes = recalculateAllRecipes(snapshot.recipes, snapshot.expenses, safeEur);
    const resolved = resolveProductFirst({
      query: queryStr,
      recipes: recalcRecipes,
      catalog: snapshot.catalog,
      activeAddOns: snapshot.addOns,
    });

    if (resolved.kind === 'catalog_only') {
      const cat = resolved.catalogItem;
      const card: AssistantBudgetCardData = {
        kind: 'budget',
        titulo: cat.nombre,
        modo: 'solo_en_catalogo',
        factorEscala: 1,
        tasaDolarBCV: safeUsd,
        tasaEuroBCV: eurRate > 0 ? Number(eurRate.toFixed(2)) : undefined,
        secciones: [],
        costoMateriaPrimaUSD: 0,
        costoMateriaPrimaBs: 0,
        empaqueUSD: 0,
        manoObraUSD: 0,
        serviciosUSD: 0,
        costoAdicionalesUSD: 0,
        costoTotalOperativoUSD: 0,
        costoTotalOperativoBs: 0,
        opcionesMargen: [],
        faltantes: [],
        advertencias: ['No tiene receta en el Recetario; no se puede calcular costo real ni márgenes.'],
        whatsappQuoteBase: { producto: cat.nombre },
        catalogoSolo: {
          nombre: cat.nombre,
          precioVentaUSD: cat.precioSugeridoUSD,
          precioVentaBs: Math.round(cat.precioSugeridoUSD * safeUsd),
        },
      };
      return {
        card,
        toolOutput: {
          encontrado: true,
          tipo: 'solo_en_catalogo',
          nombre: cat.nombre,
          precioVentaCatalogoUSD: cat.precioSugeridoUSD,
          precioVentaCatalogoBs: Math.round(cat.precioSugeridoUSD * safeUsd),
          mensaje: 'No tiene receta registrada en el Recetario. Ofrece agregarla.',
        },
      };
    }

    if (resolved.kind === 'recipe') {
      return executeAssistantTool(
        'calcular_presupuesto_receta',
        { textoRecetaOPedido: resolved.recipe.nombre, tituloReceta: resolved.recipe.nombre },
        ctx
      );
    }

    return {
      toolOutput: {
        encontrado: false,
        consulta: queryStr,
        mensaje: 'No encontré ningún producto ni receta con ese nombre en el Catálogo ni en el Recetario.',
      },
    };
  }

  // -------------------------------------------------------------------------
  // 3) buscar_historial_precios
  // -------------------------------------------------------------------------
  if (name === 'buscar_historial_precios') {
    const insumo = String(args.insumo || '').trim();
    const normQuery = normalizeText(insumo);
    const fmtDDMMYYYY = (iso?: string) => {
      if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
      const [y, m, d] = iso.split('-');
      return `${d}/${m}/${y}`;
    };

    type SubtypeSpec = {
      id: string;
      label: string;
      queryValue: string;
      prompt: string;
      unitFallback: 'kg' | 'L' | 'u';
      preferScale?: 'L' | 'kg' | 'u';
      match: (normName: string) => boolean;
    };

    type FamilySpec = {
      id: string;
      displayName: string;
      question: string;
      isBroadQuery: (normQ: string) => boolean;
      subtypes: SubtypeSpec[];
    };

    const PRODUCT_FAMILIES: FamilySpec[] = [
      {
        id: 'azucar',
        displayName: 'azúcar',
        question: '¿Cuál quieres revisar?',
        isBroadQuery: (q) =>
          /\bazucar\b/.test(q) &&
          !/\b(blanca|refinada|morena|glass|glas|pulverizada|impalpable|majaguas|konfi|konfit|alvarigua|riopaila|bulto)\b/.test(q),
        subtypes: [
          {
            id: 'azucar_blanca',
            label: 'Azúcar blanca',
            queryValue: 'azúcar blanca',
            prompt: 'Compras anteriores de azúcar blanca',
            unitFallback: 'kg',
            match: (n) =>
              /\bazucar\b/.test(n) &&
              !/\b(morena|glass|glas|pulverizada|impalpable|leche\s+condensada|azucarada)\b/.test(n),
          },
          {
            id: 'azucar_morena',
            label: 'Azúcar morena',
            queryValue: 'azúcar morena',
            prompt: 'Compras anteriores de azúcar morena',
            unitFallback: 'kg',
            match: (n) => /\bazucar\b/.test(n) && /\bmorena\b/.test(n),
          },
          {
            id: 'azucar_glass',
            label: 'Azúcar glass / pulverizada',
            queryValue: 'azúcar glass',
            prompt: 'Compras anteriores de azúcar glass',
            unitFallback: 'kg',
            match: (n) =>
              /\bazucar\b/.test(n) && /\b(glass|glas|pulverizada|impalpable)\b/.test(n),
          },
        ],
      },
      {
        id: 'harina',
        displayName: 'harina',
        question: '¿Cuál quieres revisar?',
        isBroadQuery: (q) =>
          /\bharina\b/.test(q) &&
          !/\b(leudante|todo\s*uso|morada|verde|mary|robin\s*hood|aveiro|maiz|almendra|trigo\s+sarraceno)\b/.test(q),
        subtypes: [
          {
            id: 'harina_leudante',
            label: 'Harina leudante',
            queryValue: 'harina leudante',
            prompt: 'Compras anteriores de harina leudante',
            unitFallback: 'kg',
            match: (n) => /\bharina\b/.test(n) && /\b(leudante|morada|morado)\b/.test(n),
          },
          {
            id: 'harina_todo_uso',
            label: 'Harina todo uso',
            queryValue: 'harina todo uso',
            prompt: 'Compras anteriores de harina todo uso',
            unitFallback: 'kg',
            match: (n) => /\bharina\b/.test(n) && /\b(todo\s*uso|verde)\b/.test(n),
          },
          {
            id: 'harina_otras',
            label: 'Harina de trigo (sin especificar tipo)',
            queryValue: 'harina de trigo',
            prompt: 'Compras anteriores de harina de trigo general',
            unitFallback: 'kg',
            match: (n) =>
              /\bharina\b/.test(n) &&
              !/\b(leudante|morada|morado|todo\s*uso|verde|maiz|almendra)\b/.test(n),
          },
        ],
      },
      {
        id: 'leche',
        displayName: 'leche',
        question: '¿Cuál quieres revisar?',
        isBroadQuery: (q) =>
          /\bleche\b/.test(q) &&
          !/\b(polvo|condensada|evaporada|liquida|deslactosada|descremada|entera|crema|purisima|catatumbo|tigo|san\s*simon)\b/.test(q),
        subtypes: [
          {
            id: 'leche_polvo',
            label: 'Leche en polvo',
            queryValue: 'leche en polvo',
            prompt: 'Compras anteriores de leche en polvo',
            unitFallback: 'kg',
            match: (n) => /\bleche\b/.test(n) && /\b(polvo|purisima|catatumbo)\b/.test(n),
          },
          {
            id: 'leche_condensada',
            label: 'Leche condensada',
            queryValue: 'leche condensada',
            prompt: 'Compras anteriores de leche condensada',
            unitFallback: 'kg',
            preferScale: 'kg',
            match: (n) => /\bleche\b/.test(n) && /\bcondensada\b/.test(n),
          },
          {
            id: 'leche_liquida',
            label: 'Leche líquida (deslactosada / descremada)',
            queryValue: 'leche líquida',
            prompt: 'Compras anteriores de leche líquida',
            unitFallback: 'L',
            preferScale: 'L',
            match: (n) =>
              /\bleche\b/.test(n) &&
              !/\b(polvo|condensada|evaporada|crema|tres\s*leches|purisima|catatumbo|tigo)\b/.test(n),
          },
          {
            id: 'crema_leche',
            label: 'Crema de leche',
            queryValue: 'crema de leche',
            prompt: 'Compras anteriores de crema de leche',
            unitFallback: 'L',
            preferScale: 'L',
            match: (n) => /\bcrema\b/.test(n) && /\bleche\b/.test(n),
          },
        ],
      },
      {
        id: 'crema',
        displayName: 'crema',
        question: '¿Cuál quieres revisar?',
        isBroadQuery: (q) =>
          /\bcrema\b/.test(q) && !/\b(leche|queso|tres\s*leches|natulac|pastorena|agua\s*linda)\b/.test(q),
        subtypes: [
          {
            id: 'crema_leche',
            label: 'Crema de leche',
            queryValue: 'crema de leche',
            prompt: 'Compras anteriores de crema de leche',
            unitFallback: 'L',
            preferScale: 'L',
            match: (n) => /\bcrema\b/.test(n) && /\b(leche|tres\s*leches|natulac|pastorena)\b/.test(n),
          },
          {
            id: 'queso_crema',
            label: 'Queso crema',
            queryValue: 'queso crema',
            prompt: 'Compras anteriores de queso crema',
            unitFallback: 'kg',
            preferScale: 'kg',
            match: (n) => /\bqueso\b/.test(n) && /\bcrema\b/.test(n),
          },
        ],
      },
    ];

    type EnrichedHistoryRow = AssistantPriceHistoryCardData['historialCompleto'][number] & {
      rawUnitUSD?: number;
      rawUnitBs?: number;
      baseScale?: 'L' | 'kg' | 'u' | 'none';
      cantidadEnvases?: number;
      precioSecundarioLabel?: string;
      totalCompraLabel?: string;
      hasExplicitCountUnit?: boolean;
    };

    const fmtSizeNum = (raw: string | number): string => {
      const n = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(',', '.'));
      if (!Number.isFinite(n)) return String(raw);
      return Number.isInteger(n) ? String(n) : String(n).replace('.', ',');
    };

    const parseNormalizedUnitCost = (
      entry: {
        nombre: string;
        cantidad: number;
        unidad: string;
        pesoOContenido?: string;
        totalUSD: number;
        totalBs: number;
      },
      opts: { forceKgFallback?: boolean; preferScale?: 'L' | 'kg' | 'u' } = {}
    ): {
      rawUnitUSD: number;
      rawUnitBs: number;
      unitUSD: number;
      unitBs: number;
      unitTag: 'kg' | 'L' | 'u' | 'c/u';
      baseScale: 'L' | 'kg' | 'u' | 'none';
      presentacion: string;
      presentacionLabel?: string;
      precioEnvaseUSD: number;
      precioEnvaseBs: number;
      cantidadEnvases: number;
      sinTamano: boolean;
      hasExplicitCountUnit: boolean;
      totalCompraLabel?: string;
    } | null => {
      const { preferScale } = opts;
      const qty = Math.max(0.001, Number(entry.cantidad || 1));
      const uRaw = normalizeText(String(entry.unidad || 'unidad'));
      const pesoFieldRaw = String(entry.pesoOContenido || '').trim();
      const pesoFieldNorm = normalizeText(pesoFieldRaw);
      const nameNorm = normalizeText(entry.nombre || '');
      const combinedSizeRaw = `${pesoFieldRaw} ${entry.nombre || ''}`.toLowerCase();
      const totalUSD = Number(entry.totalUSD || 0);
      const totalBsRaw = Number(entry.totalBs || 0);
      const totalBs = totalBsRaw > 0 ? totalBsRaw : totalUSD * safeUsd;
      if (totalUSD <= 0 && totalBs <= 0) return null;
      const effTotalUSD = totalUSD > 0 ? totalUSD : totalBs / safeUsd;

      // Match explicit weight/volume sizes first inside pesoOContenido, then fallback to nombre
      const matchSizeIn = (text: string) => {
        const lower = (text || '').toLowerCase();
        const lMatch = lower.match(/(?:^|[\s(·×x-])(\d+(?:[.,]\d+)?)\s*(?:litros?|lts?|lt|l)(?=$|[\s).,;/-])/);
        const mlMatch = lower.match(/(?:^|[\s(·×x-])(\d+(?:[.,]\d+)?)\s*(?:mililitros?|ml|cc)(?=$|[\s).,;/-])/);
        const kgMatch = lower.match(/(?:^|[\s(·×x-])(\d+(?:[.,]\d+)?)\s*(?:kilos?|kilogramos?|kg)(?=$|[\s).,;/-])/);
        const gMatch = lower.match(/(?:^|[\s(·×x-])(\d+(?:[.,]\d+)?)\s*(?:gramos?|grs?|gr|g)(?=$|[\s).,;/-])/);
        return { lMatch, mlMatch, kgMatch, gMatch };
      };

      const pesoSizes = matchSizeIn(pesoFieldRaw);
      const nameSizes = matchSizeIn(entry.nombre || '');
      const lM = pesoSizes.lMatch || nameSizes.lMatch;
      const mlM = pesoSizes.mlMatch || nameSizes.mlMatch;
      const kgM = pesoSizes.kgMatch || nameSizes.kgMatch;
      const gM = pesoSizes.gMatch || nameSizes.gMatch;

      const bareNumPeso =
        !lM && !mlM && !kgM && !gM ? pesoFieldRaw.match(/^(\d+(?:[.,]\d+)?)$/) : null;

      const isWeightUnit = /^(?:kg|kilo|kilos|kilogramo|kilogramos)$/.test(uRaw);
      const isGramUnit = /^(?:g|gr|grs|gramo|gramos)$/.test(uRaw);
      const isLiterUnit = /^(?:l|lt|lts|litro|litros)$/.test(uRaw);
      const isMlUnit = /^(?:ml|cc|mililitro|mililitros)$/.test(uRaw);

      // Explicit count packs (cartón, docena, or explicit unit count for eggs/etc.)
      const isCartonUnit = /carton/.test(uRaw);
      const isDocenaUnit = /docena/.test(uRaw);
      const countPackMatch = combinedSizeRaw.match(/(\d+)\s*(?:unidades?|unid\.?|huevos?|pzas?|piezas?)\b/);
      const hasCountUnit = isCartonUnit || isDocenaUnit || Boolean(countPackMatch);

      let normAmount = 0;
      let baseScale: 'L' | 'kg' | 'u' | 'none' = 'none';
      let unitTag: 'kg' | 'L' | 'u' | 'c/u' = 'c/u';
      let presentacionLabel: string | undefined;
      let presentacion = `${fmtSizeNum(qty)} ${entry.unidad || 'u'}`;
      let cantidadEnvases = qty;
      let sinTamano = false;

      if (isLiterUnit) {
        const pkgL = lM?.[1] ? parseFloat(lM[1].replace(',', '.')) : 0;
        const pkgMl = mlM?.[1] ? parseFloat(mlM[1].replace(',', '.')) / 1000 : 0;
        if (pkgL > 0 && qty === 1) {
          normAmount = pkgL;
          presentacionLabel = `${fmtSizeNum(pkgL)} L`;
        } else if (pkgMl > 0 && qty === 1) {
          normAmount = pkgMl;
          presentacionLabel = `${fmtSizeNum(mlM![1])} ml`;
        } else {
          normAmount = qty;
          presentacionLabel = `${fmtSizeNum(qty)} L`;
        }
        baseScale = 'L';
        unitTag = 'L';
        presentacion = presentacionLabel;
      } else if (isMlUnit) {
        const pkgMl = mlM?.[1] ? parseFloat(mlM[1].replace(',', '.')) : 0;
        if (qty === 1 && pkgMl > 0) {
          normAmount = pkgMl / 1000;
          presentacionLabel = `${fmtSizeNum(pkgMl)} ml`;
        } else {
          normAmount = qty / 1000;
          presentacionLabel = `${fmtSizeNum(qty)} ml`;
        }
        baseScale = 'L';
        unitTag = 'L';
        presentacion = presentacionLabel;
      } else if (isWeightUnit) {
        const pkgKg = kgM?.[1] ? parseFloat(kgM[1].replace(',', '.')) : 0;
        const pkgG = gM?.[1] ? parseFloat(gM[1].replace(',', '.')) / 1000 : 0;
        if (pkgKg > 0 && qty === 1) {
          normAmount = pkgKg;
          presentacionLabel = `${fmtSizeNum(pkgKg)} kg`;
        } else if (pkgG > 0 && qty === 1) {
          normAmount = pkgG;
          presentacionLabel = `${fmtSizeNum(gM![1])} g`;
        } else {
          normAmount = qty;
          presentacionLabel = `${fmtSizeNum(qty)} kg`;
        }
        baseScale = 'kg';
        unitTag = 'kg';
        presentacion = presentacionLabel;
      } else if (isGramUnit) {
        const pkgG = gM?.[1] ? parseFloat(gM[1].replace(',', '.')) : 0;
        if (qty === 1 && pkgG > 0) {
          normAmount = pkgG / 1000;
          presentacionLabel = `${fmtSizeNum(pkgG)} g`;
        } else {
          normAmount = qty / 1000;
          presentacionLabel = `${fmtSizeNum(qty)} g`;
        }
        baseScale = 'kg';
        unitTag = 'kg';
        presentacion = presentacionLabel;
      } else if (lM?.[1]) {
        const pkgL = parseFloat(lM[1].replace(',', '.'));
        const isAlreadyTotal = qty > 1 && Math.abs(pkgL - qty) < 0.01;
        normAmount = isAlreadyTotal ? qty : qty * pkgL;
        presentacionLabel = `${fmtSizeNum(pkgL)} L`;
        baseScale = 'L';
        unitTag = 'L';
        presentacion = qty > 1 && !isAlreadyTotal ? `${fmtSizeNum(qty)} × ${presentacionLabel}` : presentacionLabel;
      } else if (mlM?.[1]) {
        const pkgMl = parseFloat(mlM[1].replace(',', '.'));
        normAmount = (qty * pkgMl) / 1000;
        presentacionLabel = `${fmtSizeNum(pkgMl)} ml`;
        baseScale = 'L';
        unitTag = 'L';
        presentacion = qty > 1 ? `${fmtSizeNum(qty)} × ${presentacionLabel}` : presentacionLabel;
      } else if (kgM?.[1]) {
        const pkgKg = parseFloat(kgM[1].replace(',', '.'));
        const isAlreadyTotal = qty > 1 && Math.abs(pkgKg - qty) < 0.01;
        normAmount = isAlreadyTotal ? qty : qty * pkgKg;
        presentacionLabel = `${fmtSizeNum(pkgKg)} kg`;
        baseScale = 'kg';
        unitTag = 'kg';
        presentacion = qty > 1 && !isAlreadyTotal ? `${fmtSizeNum(qty)} × ${presentacionLabel}` : presentacionLabel;
      } else if (gM?.[1]) {
        const pkgG = parseFloat(gM[1].replace(',', '.'));
        normAmount = (qty * pkgG) / 1000;
        presentacionLabel = `${fmtSizeNum(pkgG)} g`;
        baseScale = 'kg';
        unitTag = 'kg';
        presentacion = qty > 1 ? `${fmtSizeNum(qty)} × ${presentacionLabel}` : presentacionLabel;
      } else if (bareNumPeso?.[1] && !/^(19|20)\d{2}$/.test(bareNumPeso[1])) {
        const val = parseFloat(bareNumPeso[1].replace(',', '.'));
        if (val > 0 && val <= 25000) {
          const isLiquidHint = preferScale === 'L' || /\b(crema|leche liquida|aceite|agua|esencia|vinagre|jugo|ron|vino|sirope)\b/.test(nameNorm);
          if (val <= 20) {
            normAmount = qty * val;
            baseScale = isLiquidHint ? 'L' : 'kg';
            unitTag = baseScale;
            presentacionLabel = `${fmtSizeNum(val)} ${baseScale}`;
          } else {
            normAmount = (qty * val) / 1000;
            baseScale = isLiquidHint ? 'L' : 'kg';
            unitTag = baseScale;
            presentacionLabel = `${fmtSizeNum(val)} ${isLiquidHint ? 'ml' : 'g'}`;
          }
          presentacion = qty > 1 ? `${fmtSizeNum(qty)} × ${presentacionLabel}` : presentacionLabel;
        }
      }

      if (baseScale === 'none') {
        if (isCartonUnit) {
          const cartonSizeM = `${uRaw} ${pesoFieldNorm}`.match(/(\d{1,2})\b/);
          const unitsPerCarton =
            cartonSizeM && [6, 12, 15, 18, 20, 24, 30, 60].includes(parseInt(cartonSizeM[1], 10))
              ? parseInt(cartonSizeM[1], 10)
              : 30;
          normAmount = qty * unitsPerCarton;
          baseScale = 'u';
          unitTag = 'u';
          presentacionLabel = `${unitsPerCarton} u`;
          presentacion = qty > 1 ? `${fmtSizeNum(qty)} × cartón (${unitsPerCarton} u)` : `Cartón (${unitsPerCarton} u)`;
        } else if (isDocenaUnit) {
          normAmount = qty * 12;
          baseScale = 'u';
          unitTag = 'u';
          presentacionLabel = '12 u';
          presentacion = qty > 1 ? `${fmtSizeNum(qty)} docenas` : '1 docena (12 u)';
        } else if (countPackMatch?.[1]) {
          const packUnits = parseInt(countPackMatch[1], 10);
          if (packUnits >= 2) {
            normAmount = qty * packUnits;
            baseScale = 'u';
            unitTag = 'u';
            presentacionLabel = `${packUnits} u`;
            presentacion = qty > 1 ? `${fmtSizeNum(qty)} × ${packUnits} u` : `${packUnits} u`;
          }
        }
      }

      // No weight/volume/pack size found -> mark as non-comparable unless the whole product query is strictly unit-based
      if (baseScale === 'none') {
        const isPureUnitUnit = /^(?:u|ud|uds|unid|unidad|unidades|pza|pzas|pieza|piezas)$/.test(uRaw);
        sinTamano = true;
        normAmount = qty;
        unitTag = 'c/u';
        presentacionLabel = isPureUnitUnit ? 'Sin tamaño' : entry.unidad || 'Sin tamaño';
        presentacion = qty > 1 ? `${fmtSizeNum(qty)} u · sin tamaño` : 'Sin tamaño registrado';
      }

      if (normAmount <= 0) return null;
      const rawUnitUSD = effTotalUSD / normAmount;
      const rawUnitBs = totalBs / normAmount;
      const precioEnvaseUSD = Number((effTotalUSD / cantidadEnvases).toFixed(2));
      const precioEnvaseBs = Math.round(totalBs / cantidadEnvases);
      const totalCompraLabel =
        cantidadEnvases > 1
          ? `${fmtSizeNum(cantidadEnvases)} × $${precioEnvaseUSD.toFixed(2)} = $${effTotalUSD.toFixed(2)}`
          : undefined;

      return {
        rawUnitUSD,
        rawUnitBs,
        unitUSD: Number(rawUnitUSD.toFixed(2)),
        unitBs: Math.round(rawUnitBs),
        unitTag,
        baseScale,
        presentacion,
        presentacionLabel,
        precioEnvaseUSD,
        precioEnvaseBs,
        cantidadEnvases,
        sinTamano,
        hasExplicitCountUnit: hasCountUnit,
        totalCompraLabel,
      };
    };

    /**
     * Separates comparable rows vs unsized ("sin tamaño") rows and normalizes mixed g/kg + ml/L
     * rows using 1:1 equivalence so everything in the Top 3 ranks strictly on a single base scale!
     */
    const normalizeAndSplitComparable = (
      rows: EnrichedHistoryRow[],
      preferScale?: 'L' | 'kg' | 'u'
    ): {
      comparable: EnrichedHistoryRow[];
      sinTamanoRows: EnrichedHistoryRow[];
      dominantScale: 'L' | 'kg' | 'u';
    } => {
      const lCount = rows.filter((r) => r.baseScale === 'L').length;
      const kgCount = rows.filter((r) => r.baseScale === 'kg').length;
      const uCount = rows.filter((r) => r.baseScale === 'u').length;

      let dominantScale: 'L' | 'kg' | 'u';
      if (lCount > 0 || kgCount > 0) {
        if (preferScale === 'L' && lCount > 0) dominantScale = 'L';
        else if (preferScale === 'kg' && kgCount > 0) dominantScale = 'kg';
        else dominantScale = lCount >= kgCount ? 'L' : 'kg';
      } else if (uCount > 0) {
        dominantScale = 'u';
      } else {
        dominantScale = preferScale || 'u';
      }

      const comparable: EnrichedHistoryRow[] = [];
      const sinTamanoRows: EnrichedHistoryRow[] = [];

      for (const row of rows) {
        if (row.sinTamano || row.baseScale === 'none') {
          // If the entire category has NO weight/volume/pack sizes at all (e.g. "domo alta vision"), allow unit-based comparison by $/u
          if (lCount === 0 && kgCount === 0 && uCount === 0 && (row.precioEnvaseUSD || 0) > 0 && !preferScale) {
            comparable.push({
              ...row,
              unitTag: 'u',
              sinTamano: false,
            });
          } else {
            sinTamanoRows.push({
              ...row,
              sinTamano: true,
              unitTag: 'c/u',
            });
          }
          continue;
        }

        // Convert mixed continuous units (g/kg <-> ml/L) 1:1 into the dominant scale with explicit note
        if (
          (dominantScale === 'L' && row.baseScale === 'kg') ||
          (dominantScale === 'kg' && row.baseScale === 'L')
        ) {
          comparable.push({
            ...row,
            unitTag: dominantScale,
            esEquivalencia1a1: true,
            sinTamano: false,
          });
          continue;
        }

        if (row.baseScale === dominantScale) {
          comparable.push({
            ...row,
            unitTag: dominantScale,
            sinTamano: false,
          });
          continue;
        }

        // Different incompatible scale (e.g. a lone carton in a kg/L query) -> separate non-comparable list
        sinTamanoRows.push({
          ...row,
          sinTamano: true,
        });
      }

      return { comparable, sinTamanoRows, dominantScale };
    };

    const collectMatchingRows = (
      matcher: (normName: string) => boolean,
      opts: { forceKgFallback?: boolean; preferScale?: 'L' | 'kg' | 'u' } = {}
    ): EnrichedHistoryRow[] => {
      const rows: EnrichedHistoryRow[] = [];
      for (const e of snapshot.expenses) {
        if (!matcher(normalizeText(e.nombre || ''))) continue;
        const normCost = parseNormalizedUnitCost(
          {
            nombre: e.nombre,
            cantidad: e.cantidad,
            unidad: e.unidad,
            pesoOContenido: e.pesoOContenido,
            totalUSD: Number(e.costoUSD || 0),
            totalBs: Number(e.costoBs || 0),
          },
          opts
        );
        if (!normCost) continue;
        rows.push({
          fecha: e.fecha || '',
          fechaDDMMYYYY: fmtDDMMYYYY(e.fecha),
          nombre: e.nombre,
          presentacion: normCost.presentacion,
          presentacionLabel: normCost.presentacionLabel,
          precioEnvaseUSD: normCost.precioEnvaseUSD,
          precioEnvaseBs: normCost.precioEnvaseBs,
          cantidadEnvases: normCost.cantidadEnvases,
          totalCompraLabel: normCost.totalCompraLabel,
          proveedor: e.proveedor || 'Sin proveedor',
          precioTotalUSD: Number(Number(e.costoUSD || 0).toFixed(2)),
          precioTotalBs: Math.round(Number(e.costoBs || 0) || Number(e.costoUSD || 0) * safeUsd),
          rawUnitUSD: normCost.rawUnitUSD,
          rawUnitBs: normCost.rawUnitBs,
          precioUnitUSD: normCost.unitUSD,
          precioUnitBs: normCost.unitBs,
          unitTag: normCost.unitTag,
          baseScale: normCost.baseScale,
          sinTamano: normCost.sinTamano,
          hasExplicitCountUnit: normCost.hasExplicitCountUnit,
          fuenteTipo: 'compra_real',
        });
      }
      for (const o of snapshot.observedPrices) {
        if (!matcher(normalizeText(o.nombre || ''))) continue;
        const normCost = parseNormalizedUnitCost(
          {
            nombre: o.nombre,
            cantidad: o.cantidad,
            unidad: o.unidad,
            pesoOContenido: o.pesoOContenido,
            totalUSD: Number(o.precioUSD || 0),
            totalBs: Number(o.precioBs || 0),
          },
          opts
        );
        if (!normCost) continue;
        rows.push({
          fecha: o.fecha || '',
          fechaDDMMYYYY: fmtDDMMYYYY(o.fecha),
          nombre: o.nombre,
          presentacion: normCost.presentacion,
          presentacionLabel: normCost.presentacionLabel,
          precioEnvaseUSD: normCost.precioEnvaseUSD,
          precioEnvaseBs: normCost.precioEnvaseBs,
          cantidadEnvases: normCost.cantidadEnvases,
          totalCompraLabel: normCost.totalCompraLabel,
          proveedor: o.proveedor || 'Sin proveedor',
          precioTotalUSD: Number(Number(o.precioUSD || 0).toFixed(2)),
          precioTotalBs: Math.round(Number(o.precioBs || 0) || Number(o.precioUSD || 0) * safeUsd),
          rawUnitUSD: normCost.rawUnitUSD,
          rawUnitBs: normCost.rawUnitBs,
          precioUnitUSD: normCost.unitUSD,
          precioUnitBs: normCost.unitBs,
          unitTag: normCost.unitTag,
          baseScale: normCost.baseScale,
          sinTamano: normCost.sinTamano,
          hasExplicitCountUnit: normCost.hasExplicitCountUnit,
          fuenteTipo: 'observado',
        });
      }
      rows.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
      return rows;
    };

    const countMatchingRecords = (matcher: (normName: string) => boolean): number => {
      let count = 0;
      for (const e of snapshot.expenses) {
        if (matcher(normalizeText(e.nombre || '')) && Number(e.costoUSD || e.costoBs || 0) > 0) count++;
      }
      for (const o of snapshot.observedPrices) {
        if (matcher(normalizeText(o.nombre || '')) && Number(o.precioUSD || o.precioBs || 0) > 0) count++;
      }
      return count;
    };

    // STEP A: Check if query is broad/ambiguous and has 2+ distinct subtypes in Firebase
    const broadFamily = PRODUCT_FAMILIES.find((fam) => fam.isBroadQuery(normQuery));
    if (broadFamily) {
      const optionsWithCounts = broadFamily.subtypes
        .map((sub) => {
          const rows = collectMatchingRows(sub.match, {
            preferScale: sub.preferScale || sub.unitFallback,
          });
          if (rows.length === 0) return null;
          const { comparable, dominantScale } = normalizeAndSplitComparable(
            rows,
            sub.preferScale || sub.unitFallback
          );
          const validPrices = comparable.filter((r) => (r.rawUnitUSD ?? r.precioUnitUSD ?? 0) > 0);
          validPrices.sort((a, b) => {
            const diff = (a.rawUnitUSD ?? a.precioUnitUSD ?? 9999) - (b.rawUnitUSD ?? b.precioUnitUSD ?? 9999);
            if (Math.abs(diff) > 0.0001) return diff;
            return (b.fecha || '').localeCompare(a.fecha || '');
          });
          const cheapest = validPrices[0];
          const unitDisplay = cheapest?.unitTag || dominantScale;
          const bestPriceLabel = cheapest
            ? `desde $${cheapest.precioUnitUSD!.toFixed(2).replace('.', ',')}/${unitDisplay}`
            : undefined;
          return {
            label: sub.label,
            count: rows.length,
            bestPriceLabel,
            prompt: sub.prompt,
          };
        })
        .filter((o): o is NonNullable<typeof o> => Boolean(o));

      if (optionsWithCounts.length >= 2) {
        const disambigCard: AssistantDisambiguationCardData = {
          kind: 'disambiguation',
          consultaOriginal: insumo,
          pregunta: broadFamily.question,
          opciones: optionsWithCounts,
        };
        return {
          card: disambigCard,
          statusLabel: `Revisando variedades de ${broadFamily.displayName}...`,
          toolOutput: {
            necesitaAclaracion: true,
            consultaOriginal: insumo,
            pregunta: broadFamily.question,
            opciones: optionsWithCounts,
          },
        };
      }
    }

    // STEP B: Check exact subtype matchers first (e.g. "azúcar blanca", "azúcar morena", "harina leudante", "leche en polvo", "crema de leche")
    let matchedFamily: FamilySpec | undefined;
    let matchedSubtype: SubtypeSpec | undefined;
    if (/\bazucar\b/.test(normQuery)) {
      matchedFamily = PRODUCT_FAMILIES.find((f) => f.id === 'azucar');
      if (/\bmorena\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'azucar_morena');
      } else if (/\b(glass|glas|pulverizada|impalpable)\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'azucar_glass');
      } else {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'azucar_blanca');
      }
    } else if (/\bharina\b/.test(normQuery)) {
      matchedFamily = PRODUCT_FAMILIES.find((f) => f.id === 'harina');
      if (/\b(leudante|morada|morado)\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'harina_leudante');
      } else if (/\b(todo\s*uso|verde)\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'harina_todo_uso');
      } else if (/\bgeneral\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'harina_otras');
      }
    } else if (/\bcrema\b/.test(normQuery) && /\bleche\b/.test(normQuery)) {
      matchedFamily = PRODUCT_FAMILIES.find((f) => f.id === 'crema');
      matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'crema_leche');
    } else if (/\bqueso\b/.test(normQuery) && /\bcrema\b/.test(normQuery)) {
      matchedFamily = PRODUCT_FAMILIES.find((f) => f.id === 'crema');
      matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'queso_crema');
    } else if (/\bleche\b/.test(normQuery)) {
      matchedFamily = PRODUCT_FAMILIES.find((f) => f.id === 'leche');
      if (/\b(polvo|purisima|catatumbo)\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'leche_polvo');
      } else if (/\bcondensada\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'leche_condensada');
      } else if (/\b(liquida|deslactosada|descremada|entera|san\s*simon)\b/.test(normQuery)) {
        matchedSubtype = matchedFamily?.subtypes.find((s) => s.id === 'leche_liquida');
      }
    }

    const res = analyzeSupplierPriceComparison({
      question: insumo,
      intent: {
        intencion: 'comparar_precios',
        producto: insumo,
        confianza: 'alta',
      },
      expenses: snapshot.expenses,
      observedPrices: snapshot.observedPrices,
      usdRate: safeUsd,
    });

    const isSugarSubtype = matchedFamily?.id === 'azucar';
    const preferScaleHint = matchedSubtype?.preferScale || matchedSubtype?.unitFallback;
    const queryTokens = normQuery
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !['del', 'las', 'los', 'para', 'con', 'sin', 'por', 'todo', 'todos', 'historial', 'precio', 'precios', 'tengo', 'cuanto', 'mejores', 'top', 'muestrame', 'dame', 'quiero', 'saber'].includes(t));

    const genericMatcher = (n: string): boolean => {
      if (!n) return false;
      if (queryTokens.length === 0) return false;
      return queryTokens.every((t) => n.includes(t));
    };

    const combinedRows = collectMatchingRows(
      matchedSubtype ? matchedSubtype.match : genericMatcher,
      {
        forceKgFallback: isSugarSubtype,
        preferScale: preferScaleHint,
      }
    );

    // Always prefer our strictly normalized combinedRows when matches exist
    const useComprehensive =
      combinedRows.length > 0 ||
      !res.encontrado;
    const finalHistory: EnrichedHistoryRow[] = useComprehensive
      ? combinedRows
      : (res.historialCompleto || []).map((h) => ({ ...h, baseScale: h.unitTag === 'L' ? 'L' : h.unitTag === 'kg' ? 'kg' : h.unitTag === 'u' ? 'u' : 'none', sinTamano: !h.unitTag || h.unitTag === 'c/u' }));

    if (finalHistory.length === 0) {
      return {
        toolOutput: {
          encontrado: false,
          insumo,
          mensaje: `No encontré compras reales ni precios anotados para "${insumo}".`,
        },
      };
    }

    // Separate comparable records (with weight/volume/pack size) vs non-comparable ("Sin tamaño registrado")
    const {
      comparable: comparableRows,
      sinTamanoRows,
      dominantScale,
    } = normalizeAndSplitComparable(finalHistory, preferScaleHint);

    // Deduplicate comparable entries by (normalized product name + supplier + package presentation)
    // keeping the MOST RECENT entry for each distinct product+store+size,
    // then sort STRICTLY ASCENDING by unrounded normalized unit price ($/L, $/kg, or $/u)!
    const latestByProductSupplierSize = new Map<string, EnrichedHistoryRow>();
    for (const row of comparableRows) {
      const unitVal = row.rawUnitUSD ?? row.precioUnitUSD ?? 0;
      if (unitVal <= 0) continue;
      const sizeKey = normalizeText(row.presentacionLabel || row.presentacion || '');
      const key = `${normalizeText(row.nombre)}::${normalizeText(row.proveedor)}::${sizeKey}`;
      const prev = latestByProductSupplierSize.get(key);
      if (!prev || (row.fecha || '').localeCompare(prev.fecha || '') > 0) {
        latestByProductSupplierSize.set(key, row);
      }
    }

    const rankedBest = Array.from(latestByProductSupplierSize.values()).sort((a, b) => {
      const aVal = a.rawUnitUSD ?? a.precioUnitUSD ?? 9999;
      const bVal = b.rawUnitUSD ?? b.precioUnitUSD ?? 9999;
      const diff = aVal - bVal;
      if (Math.abs(diff) > 0.0001) return diff;
      return (b.fecha || '').localeCompare(a.fecha || '');
    });
    const bestRow = rankedBest[0];
    const bestRawUnitUSD = bestRow ? (bestRow.rawUnitUSD ?? bestRow.precioUnitUSD ?? 0) : 0;
    const worstRow = rankedBest[rankedBest.length - 1];
    const worstRawUnitUSD = worstRow ? (worstRow.rawUnitUSD ?? worstRow.precioUnitUSD ?? 0) : 0;
    const topUnit = bestRow?.unitTag || dominantScale || matchedSubtype?.unitFallback || res.unidad || 'kg';
    const ahorroPct =
      bestRawUnitUSD > 0 && worstRawUnitUSD > bestRawUnitUSD
        ? Number((((worstRawUnitUSD - bestRawUnitUSD) / worstRawUnitUSD) * 100).toFixed(1))
        : 0;

    // Build contextual follow-up suggestions strictly from products that actually have records in Firebase
    const sugerencias: AssistantFollowUpSuggestion[] = [];
    const seenLabels = new Set<string>();
    const addSuggestion = (label: string, queryText: string, checkFn: (n: string) => boolean) => {
      if (sugerencias.length >= 4) return;
      const normLbl = normalizeText(label);
      const normQText = normalizeText(queryText);
      const normResolved = normalizeText(matchedSubtype ? matchedSubtype.label : res.productoConsultado || insumo);
      if (seenLabels.has(normLbl)) return;
      if (matchedSubtype && normalizeText(matchedSubtype.label) === normLbl) return;
      if (
        normQuery &&
        (normLbl === normQuery ||
          normQuery.includes(normLbl) ||
          normLbl.includes(normQuery) ||
          normQText.includes(normQuery) ||
          normQuery.includes(normQText))
      ) {
        return;
      }
      if (normResolved && (normLbl === normResolved || normResolved.includes(normQText) || normLbl.includes(normResolved))) {
        return;
      }
      if (countMatchingRecords(checkFn) === 0) return;
      seenLabels.add(normLbl);
      sugerencias.push({
        label,
        prompt: `Compras anteriores de ${queryText}`,
      });
    };

    // 1. Sibling variants first (e.g., on Azúcar blanca -> suggest Azúcar morena / Azúcar glass)
    if (matchedFamily) {
      for (const sib of matchedFamily.subtypes) {
        if (sib.id === matchedSubtype?.id || sib.id === 'harina_otras') continue;
        addSuggestion(sib.label, sib.queryValue, sib.match);
        if (sugerencias.length >= 2) break;
      }
    }

    // 2. Popular real baking staples present in Firebase
    const STAPLES: Array<{ label: string; query: string; match: (n: string) => boolean }> = [
      { label: 'Margarina Mavesa', query: 'mavesa', match: (n) => /\bmavesa\b/.test(n) },
      { label: 'Azúcar blanca', query: 'azúcar blanca', match: (n) => /\bazucar\b/.test(n) && !/\b(morena|glass|glas|pulverizada|condensada)\b/.test(n) },
      { label: 'Leche en polvo', query: 'leche en polvo', match: (n) => /\bleche\b/.test(n) && /\b(polvo|purisima|catatumbo)\b/.test(n) },
      { label: 'Harina leudante', query: 'harina leudante', match: (n) => /\bharina\b/.test(n) && /\b(leudante|morada|morado)\b/.test(n) },
      { label: 'Crema de leche', query: 'crema de leche', match: (n) => /\bcrema\b/.test(n) && /\bleche\b/.test(n) },
      { label: 'Leche condensada', query: 'leche condensada', match: (n) => /\bleche\b/.test(n) && /\bcondensada\b/.test(n) },
      { label: 'Chocolate', query: 'chocolate', match: (n) => /\bchocolate\b/.test(n) },
      { label: 'Cacao en polvo', query: 'cacao', match: (n) => /\bcacao\b/.test(n) },
      { label: 'Queso crema', query: 'queso crema', match: (n) => /\bqueso\b/.test(n) && /\bcrema\b/.test(n) },
      { label: 'Huevos', query: 'huevos', match: (n) => /\bhuevo/.test(n) },
    ];
    for (const st of STAPLES) {
      if (matchedFamily?.id === 'azucar' && st.query.includes('azúcar')) continue;
      if (matchedFamily?.id === 'leche' && (st.query.includes('leche') || st.query.includes('crema'))) continue;
      if (matchedFamily?.id === 'harina' && st.query.includes('harina')) continue;
      addSuggestion(st.label, st.query, st.match);
    }

    const mapHistoryOut = (h: EnrichedHistoryRow) => ({
      fecha: h.fecha,
      fechaDDMMYYYY: h.fechaDDMMYYYY,
      nombre: h.nombre,
      presentacion: h.presentacion,
      presentacionLabel: h.presentacionLabel,
      proveedor: h.proveedor,
      precioTotalUSD: h.precioTotalUSD,
      precioTotalBs: h.precioTotalBs,
      precioEnvaseUSD: h.precioEnvaseUSD,
      precioEnvaseBs: h.precioEnvaseBs,
      precioUnitUSD: h.precioUnitUSD,
      precioUnitBs: h.precioUnitBs,
      esEquivalencia1a1: h.esEquivalencia1a1,
      sinTamano: h.sinTamano,
      unitTag: h.unitTag,
      fuenteTipo: h.fuenteTipo,
    });

    const mergedDisplayHistory = [...comparableRows, ...sinTamanoRows].sort((a, b) =>
      (b.fecha || '').localeCompare(a.fecha || '')
    );

    const card: AssistantPriceHistoryCardData = {
      kind: 'price_history',
      productoConsultado: matchedSubtype ? matchedSubtype.label : res.productoConsultado || insumo,
      unidad: topUnit,
      mejorProveedor: bestRow ? `${bestRow.nombre} · ${bestRow.proveedor}` : undefined,
      mejorPrecioUSD: bestRow?.precioUnitUSD,
      mejorPrecioBs: bestRow?.precioUnitBs,
      ahorroVsMasCaroPct: ahorroPct,
      tasaDolarBCV: safeUsd,
      proveedores: rankedBest.slice(0, 3).map((r) => {
        const rowRawUnit = r.rawUnitUSD ?? r.precioUnitUSD ?? 0;
        const diffVsBestPct =
          bestRawUnitUSD > 0 && rowRawUnit > 0
            ? Number((((rowRawUnit - bestRawUnitUSD) / bestRawUnitUSD) * 100).toFixed(1))
            : 0;
        const envaseLabel =
          r.precioEnvaseUSD !== undefined && r.presentacionLabel
            ? `$${r.precioEnvaseUSD.toFixed(2).replace('.', ',')} · ${r.presentacionLabel}${r.esEquivalencia1a1 ? ' (equiv. 1:1)' : ''}`
            : r.presentacionLabel;

        return {
          proveedor: `${r.nombre} · ${r.proveedor}`,
          productoNombre: r.nombre,
          proveedorNombre: r.proveedor,
          unitTag: r.unitTag || topUnit,
          presentacionLabel: r.presentacionLabel,
          precioEnvaseUSD: r.precioEnvaseUSD,
          precioEnvaseBs: r.precioEnvaseBs,
          cantidadEnvases: r.cantidadEnvases,
          esEquivalencia1a1: r.esEquivalencia1a1,
          precioSecundarioLabel: envaseLabel,
          totalCompraLabel: r.totalCompraLabel,
          precioUnitUSD: r.precioUnitUSD || 0,
          precioUnitBs: r.precioUnitBs || 0,
          ultimaFecha: r.fechaDDMMYYYY || r.fecha,
          fuenteTipo: r.fuenteTipo,
          diferenciaPct: diffVsBestPct,
        };
      }),
      sinTamano: sinTamanoRows.map(mapHistoryOut),
      historialCompleto: mergedDisplayHistory.map(mapHistoryOut),
      sugerencias,
    };

    return {
      card,
      statusLabel: `Buscando mejores precios e historial de ${card.productoConsultado}...`,
      toolOutput: {
        encontrado: true,
        producto: card.productoConsultado,
        unidadBaseRanking: topUnit,
        criterioRanking: `Ordenado estrictamente por precio normalizado ($/${topUnit}) de menor a mayor. Registros sin tamaño fueron excluidos del Top 3.`,
        top3MejoresOpciones: card.proveedores,
        sinTamanoNoComparables: card.sinTamano,
        totalRegistros: card.historialCompleto.length,
        ultimosRegistros: card.historialCompleto.slice(0, 10),
        sugerenciasContinuar: sugerencias.map((s) => s.label),
      },
    };
  }

  // -------------------------------------------------------------------------
  // 4) comparar_insumo_en_vivo
  // -------------------------------------------------------------------------
  if (name === 'comparar_insumo_en_vivo') {
    const moneda = String(args.moneda || 'USD').toUpperCase() === 'BS' ? 'Bs' : 'USD';
    const monto = Number(args.precio || 0);
    const ev = await evaluateSupermarketOffer({
      question: `${args.producto} ${args.cantidad || 1} ${args.unidad || ''} ${monto} ${moneda} ${args.proveedor || ''}`,
      intent: {
        intencion: 'conviene_esta_compra',
        producto: String(args.producto || ''),
        precioOferta: monto,
        monedaOferta: moneda,
        cantidad: args.cantidad ? Number(args.cantidad) : 1,
        unidad: args.unidad ? String(args.unidad) : undefined,
        proveedorOferta: args.proveedor ? String(args.proveedor) : undefined,
        confianza: 'alta',
      },
      expenses: snapshot.expenses,
      observedPrices: snapshot.observedPrices,
      recipes: snapshot.recipes,
      usdRate: safeUsd,
      eurRate: safeEur,
    });

    const card: AssistantOfferVerdictCardData = {
      kind: 'offer_verdict',
      veredicto: ev.veredicto,
      producto: ev.producto,
      comercioOferta: ev.comercioOferta,
      presentacionLabel: ev.presentacionLabel,
      ofertaTotalUSD: ev.ofertaTotalUSD,
      ofertaTotalBs: ev.ofertaTotalBs,
      ofertaUnitUSD: ev.ofertaUnitUSD,
      ofertaUnitBs: ev.ofertaUnitBs,
      unidad: ev.unidadNormalizada,
      mejorHistorico: ev.mejorHistorico
        ? {
            productoNombre: ev.mejorHistorico.productoNombre,
            proveedor: ev.mejorHistorico.proveedor,
            fecha: ev.mejorHistorico.fecha,
            precioUnitUSD: ev.mejorHistorico.precioUnitUSD,
            precioUnitBs: ev.mejorHistorico.precioUnitBs,
          }
        : undefined,
      diferenciaPct: ev.diferenciaVsMejorPct,
      recetasAfectadas: ev.recetasAfectadas,
      tasaDolarBCV: safeUsd,
    };

    return {
      card,
      toolOutput: ev,
    };
  }

  // -------------------------------------------------------------------------
  // 5) proponer_compra (EDITABLE DRAFT — never writes directly to expenses)
  // -------------------------------------------------------------------------
  if (name === 'proponer_compra') {
    const rawItems = Array.isArray(args.items) ? args.items : [];
    const items: EditableDraftExpenseItem[] = rawItems.map((it: any, idx: number) => {
      const monto = Number(it.monto || 0);
      const isBs = String(it.moneda || 'USD').toUpperCase() === 'BS';
      const costoUSD = isBs ? Number((monto / safeUsd).toFixed(2)) : Number(monto.toFixed(2));
      const costoBs = isBs ? Number(monto.toFixed(2)) : Number((monto * safeUsd).toFixed(2));
      return {
        id: `exp-it-${idx}-${Date.now().toString(36)}`,
        nombre: String(it.nombre || 'Insumo'),
        cantidad: Number(it.cantidad || 1),
        unidad: String(it.unidad || 'unidad'),
        pesoOContenido: it.pesoOContenido ? String(it.pesoOContenido) : undefined,
        costoUSD,
        costoBs,
        selected: true,
      };
    });

    const draft: EditableDraftCard = {
      id: `ma-exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tipo: 'expense',
      source: 'miniapp',
      status: 'pending',
      title: args.proveedor ? `Compra · ${args.proveedor}` : 'Borrador de compra',
      createdByTelegramId: telegramUserId,
      createdByRole: role,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      fecha: typeof args.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.fecha) ? args.fecha : getCaracasTodayDate(),
      proveedor: args.proveedor ? String(args.proveedor) : undefined,
      tasaDolar: safeUsd,
      notas: args.notas ? String(args.notas) : undefined,
      expenseItems: items,
    };

    await saveEditableDraftCard(draft);
    return {
      draft,
      toolOutput: {
        borradorCreado: true,
        draftId: draft.id,
        itemsCount: items.length,
        mensaje: 'Se creó una tarjeta editable pendiente. Pídele al usuario que revise y pulse Confirmar para guardar.',
      },
    };
  }

  // -------------------------------------------------------------------------
  // 6) proponer_precio_observado (EDITABLE DRAFT)
  // -------------------------------------------------------------------------
  if (name === 'proponer_precio_observado') {
    const monto = Number(args.monto || 0);
    const isBs = String(args.moneda || 'USD').toUpperCase() === 'BS';
    const precioUSD = isBs ? Number((monto / safeUsd).toFixed(2)) : Number(monto.toFixed(2));
    const precioBs = isBs ? Number(monto.toFixed(2)) : Number((monto * safeUsd).toFixed(2));

    const draft: EditableDraftCard = {
      id: `ma-obs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tipo: 'observed_price',
      source: 'miniapp',
      status: 'pending',
      title: `Anotar precio · ${args.nombre}`,
      createdByTelegramId: telegramUserId,
      createdByRole: role,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      fecha: getCaracasTodayDate(),
      proveedor: String(args.proveedor || ''),
      tasaDolar: safeUsd,
      observedPrice: {
        nombre: String(args.nombre || ''),
        proveedor: String(args.proveedor || ''),
        cantidad: Number(args.cantidad || 1),
        unidad: String(args.unidad || 'unidad'),
        pesoOContenido: args.pesoOContenido ? String(args.pesoOContenido) : undefined,
        precioUSD,
        precioBs,
        monedaOriginal: isBs ? 'Bs' : 'USD',
        notas: args.notas ? String(args.notas) : undefined,
      },
    };

    await saveEditableDraftCard(draft);
    return {
      draft,
      toolOutput: {
        borradorCreado: true,
        draftId: draft.id,
        mensaje: 'Se creó la tarjeta editable para anotar el precio sin compra. El usuario debe pulsar Confirmar.',
      },
    };
  }

  // -------------------------------------------------------------------------
  // 7) proponer_receta (EDITABLE DRAFT)
  // -------------------------------------------------------------------------
  if (name === 'proponer_receta') {
    const rawIngs = Array.isArray(args.ingredientes) ? args.ingredientes : [];
    const ingredientes: EditableDraftRecipeIngredient[] = rawIngs.map((ing: any, idx: number) => ({
      id: `rec-ing-${idx}-${Date.now().toString(36)}`,
      seccion: ing.seccion ? String(ing.seccion) : undefined,
      nombreInsumo: String(ing.nombreInsumo || 'Insumo'),
      cantidadConsumo: Number(ing.cantidadConsumo || 1),
      unidadConsumo: String(ing.unidadConsumo || 'unidad'),
      costoTotalUSD: Number(Number(ing.costoTotalUSD || 0).toFixed(2)),
    }));

    const draft: EditableDraftCard = {
      id: `ma-rec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tipo: 'recipe',
      source: 'miniapp',
      status: 'pending',
      title: `Nueva receta · ${args.nombre}`,
      createdByTelegramId: telegramUserId,
      createdByRole: role,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      fecha: getCaracasTodayDate(),
      tasaDolar: safeUsd,
      recipe: {
        nombre: String(args.nombre || 'Receta nueva'),
        rendimientoPorciones: Number(args.rendimientoPorciones || 12),
        manoObraUSD: Number(args.manoObraUSD ?? 1.25),
        serviciosPorcentaje: Number(args.serviciosPorcentaje ?? (snapshot.costConfig?.luzGas ?? 0.031) * 100),
        precioVentaUSD: Number(args.precioVentaUSD || 0),
        ingredientes,
      },
    };

    await saveEditableDraftCard(draft);
    return {
      draft,
      toolOutput: {
        borradorCreado: true,
        draftId: draft.id,
        mensaje: 'Se creó la tarjeta editable de receta nueva. Solo se guardará en el Recetario cuando el usuario pulse Confirmar.',
      },
    };
  }

  // -------------------------------------------------------------------------
  // 8) consultar_finanzas_y_deudas (SOLO ADMIN)
  // -------------------------------------------------------------------------
  if (name === 'consultar_finanzas_y_deudas') {
    const periodo = String(args.periodo || 'mes_actual');
    const today = getCaracasTodayDate(); // YYYY-MM-DD
    const thisMonth = today.slice(0, 7);
    const prevDate = new Date(`${thisMonth}-01T12:00:00Z`);
    prevDate.setUTCMonth(prevDate.getUTCMonth() - 1);
    const prevMonth = prevDate.toISOString().slice(0, 7);

    const matchDate = (f?: string) => {
      if (!f) return false;
      if (periodo === 'hoy') return f === today;
      if (periodo === 'mes_anterior') return f.startsWith(prevMonth);
      if (periodo === 'historico') return true;
      return f.startsWith(thisMonth);
    };

    const filteredSales = snapshot.sales.filter((s) => matchDate(s.fecha));
    const filteredExpenses = snapshot.expenses.filter((e) => matchDate(e.fecha));

    const totalVentasUSD = Number(
      filteredSales.reduce((acc, s) => acc + Number(s.totalVentaUSD || (s.tasaCambio > 0 ? s.totalVenta / s.tasaCambio : 0)), 0).toFixed(2)
    );
    const totalGastosUSD = Number(
      filteredExpenses.reduce((acc, e) => acc + Number(e.costoUSD || 0), 0).toFixed(2)
    );

    const cfg = snapshot.costConfig;
    const pilares = [
      { nombre: 'Reabastecimiento', pct: cfg.reabastecimiento },
      { nombre: 'Mano de obra Mamá', pct: cfg.pagoMama },
      { nombre: 'Luz y Gas', pct: cfg.luzGas },
      { nombre: 'Ganancia Limpia', pct: cfg.gananciaLimpia },
    ].map((p) => {
      const montoUSD = Number((totalVentasUSD * p.pct).toFixed(2));
      return {
        nombre: p.nombre,
        porcentaje: Number((p.pct * 100).toFixed(1)),
        montoUSD,
        montoBs: Math.round(montoUSD * safeUsd),
      };
    });

    const prodMap = new Map<string, { unidades: number; totalUSD: number }>();
    for (const s of filteredSales) {
      const key = s.nombreProducto || 'Otro';
      const prev = prodMap.get(key) || { unidades: 0, totalUSD: 0 };
      prev.unidades += Number(s.cantidad || 1);
      prev.totalUSD += Number(s.totalVentaUSD || (s.tasaCambio > 0 ? s.totalVenta / s.tasaCambio : 0));
      prodMap.set(key, prev);
    }
    const topProductos = Array.from(prodMap.entries())
      .map(([nombre, v]) => ({ nombre, unidades: v.unidades, totalUSD: Number(v.totalUSD.toFixed(2)) }))
      .sort((a, b) => b.totalUSD - a.totalUSD)
      .slice(0, 6);

    const pendingDebts = snapshot.debts.filter((d: any) => d && !d.pagada && !d.saldada && Number(d.montoUSD || d.montoRestanteUSD || 0) > 0);
    const deudasDetalle = pendingDebts.slice(0, 8).map((d: any) => {
      const usd = Number(d.montoRestanteUSD ?? d.montoUSD ?? 0);
      return {
        cliente: String(d.cliente || d.nombreCliente || 'Cliente'),
        concepto: String(d.descripcion || d.concepto || 'Pendiente'),
        montoUSD: Number(usd.toFixed(2)),
        montoBs: Math.round(usd * safeUsd),
      };
    });
    const deudasPendientesUSD = Number(deudasDetalle.reduce((a, d) => a + d.montoUSD, 0).toFixed(2));

    const periodoLabel =
      periodo === 'hoy'
        ? `Hoy (${today})`
        : periodo === 'mes_anterior'
        ? `Mes anterior (${prevMonth})`
        : periodo === 'historico'
        ? 'Histórico completo'
        : `Mes actual (${thisMonth})`;

    const card: AssistantFinanceCardData = {
      kind: 'finance_summary',
      periodo: periodoLabel,
      ventasCount: filteredSales.length,
      totalVentasUSD,
      totalVentasBs: Math.round(totalVentasUSD * safeUsd),
      gastosCount: filteredExpenses.length,
      totalGastosUSD,
      totalGastosBs: Math.round(totalGastosUSD * safeUsd),
      pilares,
      deudasPendientesCount: pendingDebts.length,
      deudasPendientesUSD,
      deudasPendientesBs: Math.round(deudasPendientesUSD * safeUsd),
      topProductos,
      deudasDetalle,
      tasaDolarBCV: safeUsd,
    };

    return {
      card,
      statusLabel: `Consultando finanzas (${periodoLabel})...`,
      toolOutput: card,
    };
  }

  return { toolOutput: { error: `Herramienta desconocida: ${name}` } };
}
