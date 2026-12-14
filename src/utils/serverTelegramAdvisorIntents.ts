import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { AddOn, ProductCatalogItem, Recipe } from '../types.js';
import { normalizeText } from './recipeCostEngine.js';

export type AdvisorIntentType =
  | 'presupuesto_pedido'
  | 'costo_receta'
  | 'nueva_receta'
  | 'consulta_insumo'
  | 'comparar_precios'
  | 'conviene_esta_compra'
  | 'anotar_precio_proveedor'
  | 'consultar_dato'
  | 'analisis_negocio'
  | 'ayuda'
  | 'otro';

export type IntentConfidence = 'alta' | 'media' | 'baja';

export interface ParsedIntentIngredient {
  nombre: string;
  cantidad?: number;
  unidad?: string;
}

export interface AdvisorIntentResult {
  intencion: AdvisorIntentType;
  receta?: string;
  ingredientes?: ParsedIntentIngredient[];
  producto?: string;
  adicionales?: string[];
  cantidad?: number;
  unidad?: string;
  precioOferta?: number;
  monedaOferta?: 'USD' | 'Bs';
  proveedorOferta?: string;
  notas?: string;
  confianza: IntentConfidence;
  preguntaAclaracion?: string;
}

const VALID_INTENTS: AdvisorIntentType[] = [
  'presupuesto_pedido',
  'costo_receta',
  'nueva_receta',
  'consulta_insumo',
  'comparar_precios',
  'conviene_esta_compra',
  'anotar_precio_proveedor',
  'consultar_dato',
  'analisis_negocio',
  'ayuda',
  'otro',
];

const VALID_CONFIDENCE: IntentConfidence[] = ['alta', 'media', 'baja'];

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

function cleanJsonText(rawText: string): string {
  const trimmed = (rawText || '').trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return trimmed;
}

function normalizeIntentPayload(raw: any): AdvisorIntentResult | null {
  if (!raw || typeof raw !== 'object') return null;

  const rawIntent = String(raw.intencion || '').trim() as AdvisorIntentType;
  const intencion: AdvisorIntentType = VALID_INTENTS.includes(rawIntent) ? rawIntent : 'otro';

  const rawConf = String(raw.confianza || '').trim().toLowerCase() as IntentConfidence;
  const confianza: IntentConfidence = VALID_CONFIDENCE.includes(rawConf)
    ? rawConf
    : intencion === 'otro'
    ? 'media'
    : 'alta';

  const normalizeIngredients = (list: any): ParsedIntentIngredient[] | undefined => {
    if (!Array.isArray(list) || list.length === 0) return undefined;
    const cleaned: ParsedIntentIngredient[] = [];
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) {
        cleaned.push({ nombre: item.trim() });
      } else if (item && typeof item === 'object' && typeof item.nombre === 'string' && item.nombre.trim()) {
        cleaned.push({
          nombre: item.nombre.trim(),
          cantidad: typeof item.cantidad === 'number' && item.cantidad > 0 ? item.cantidad : undefined,
          unidad: typeof item.unidad === 'string' && item.unidad.trim() ? item.unidad.trim() : undefined,
        });
      }
    }
    return cleaned.length > 0 ? cleaned : undefined;
  };

  const adicionales = Array.isArray(raw.adicionales)
    ? raw.adicionales
        .filter((a: any) => typeof a === 'string' && a.trim().length > 0)
        .map((a: string) => a.trim())
    : undefined;

  const monedaRaw = String(raw.monedaOferta || '').toUpperCase();
  const monedaOferta: 'USD' | 'Bs' | undefined =
    monedaRaw === 'USD' || monedaRaw === 'BS' ? (monedaRaw === 'USD' ? 'USD' : 'Bs') : undefined;

  return {
    intencion,
    receta: typeof raw.receta === 'string' && raw.receta.trim() ? raw.receta.trim() : undefined,
    ingredientes: normalizeIngredients(raw.ingredientes),
    producto: typeof raw.producto === 'string' && raw.producto.trim() ? raw.producto.trim() : undefined,
    adicionales: adicionales && adicionales.length > 0 ? adicionales : undefined,
    cantidad: typeof raw.cantidad === 'number' && raw.cantidad > 0 ? raw.cantidad : undefined,
    unidad: typeof raw.unidad === 'string' && raw.unidad.trim() ? raw.unidad.trim() : undefined,
    precioOferta:
      typeof raw.precioOferta === 'number' && raw.precioOferta > 0 ? raw.precioOferta : undefined,
    monedaOferta,
    proveedorOferta:
      typeof raw.proveedorOferta === 'string' && raw.proveedorOferta.trim()
        ? raw.proveedorOferta.trim()
        : undefined,
    notas: typeof raw.notas === 'string' && raw.notas.trim() ? raw.notas.trim() : undefined,
    confianza,
    preguntaAclaracion:
      typeof raw.preguntaAclaracion === 'string' && raw.preguntaAclaracion.trim()
        ? raw.preguntaAclaracion.trim()
        : undefined,
  };
}

/**
 * Fallback heurístico mínimo para cuando no hay API key o falla la red de Gemini.
 */
function deterministicFallbackIntent(message: string): AdvisorIntentResult {
  const norm = normalizeText(message);
  if (!norm) return { intencion: 'otro', confianza: 'baja' };

  if (/^(?:hola|buenos dias|buenas tardes|buenas noches|ayuda|que puedes hacer|menu|comandos)\b/.test(norm)) {
    return {
      intencion: /\b(ayuda|que puedes hacer|menu|comandos)\b/.test(norm) ? 'ayuda' : 'otro',
      confianza: 'alta',
    };
  }

  if (/\b(presupuesto|cotizacion|cotizar|cotizame|presupuestar|presupuestame)\b/.test(norm)) {
    return { intencion: 'presupuesto_pedido', confianza: 'media' };
  }

  if (/\b(nueva receta|crear receta|agregar receta|guardar receta)\b/.test(norm)) {
    return { intencion: 'nueva_receta', confianza: 'media' };
  }

  if (
    /^\/(?:anotarprecio|anotar_precio|guardarprecio|subirprecio|precioprov)\b/.test(norm) ||
    /\b(sin comprar|no l[oa] compre|no estoy comprando|no es compra|no es gasto|solo precio|solo referencia)\b/.test(norm) ||
    (/\b(anota|anotar|anotame|apunta|apuntame|guarda|guardar|guardame|sube|subir|subeme)\b/.test(norm) &&
      (/\bprecio\b/.test(norm) || /\ben\s+[a-z0-9]{2,}/.test(norm)) &&
      !/\b(gasto|compra|factura|venta|pedido|receta)\b/.test(
        norm.replace(/\b(?:sin comprar|no l[oa] compre|no es compra|no es gasto)\b/g, ' ')
      ))
  ) {
    return { intencion: 'anotar_precio_proveedor', confianza: 'media' };
  }

  if (/\b(estoy en el super|la compro|lo compro|conviene comprar|esta caro|esta barato|vale la pena comprar)\b/.test(norm)) {
    return { intencion: 'conviene_esta_compra', confianza: 'media' };
  }

  const hasRecipeWord = /\b(receta|torta|tartas?|quesillo|ponque|marquesa|brownie|galleta|cupcake|pay|pie|cheesecake|alfajor|bizcocho)\b/.test(
    norm
  );
  const hasExplicitInlineVsOrPrices =
    /\b(vs|versus|contra)\b/.test(norm) ||
    /\$\s*\d+|\d+(?:[.,]\d+)?\s*(?:\$|usd|dolares?|dolar|bs|bolivares)\b/.test(norm) ||
    /\bprecios?\s+(?:tengo|anotados?|guardados?|en)\b/.test(norm);

  if (hasExplicitInlineVsOrPrices || /\b(compara|comparar|comparame|comparacion|comparativa)\b/.test(norm)) {
    return { intencion: 'comparar_precios', confianza: 'media' };
  }

  if (
    /\b(donde\s+(?:compro|compre|comprar|conviene|consigo|esta\s+mas\s+barat)|quien.*barato|mejor precio)\b/.test(
      norm
    ) ||
    (!hasRecipeWord &&
      /\b(?:cual\s+(?:es|fue)\s+el\s+(?:precio|costo)|que\s+precio\s+tiene|(?:el\s+)?(?:precio|costo)\s+de(?:l|los|las)?|como\s+(?:estuvo|esta|salio)\s+(?:el\s+)?precio|cuanto\s+(?:me\s+)?(?:salio|costo|cuesta|sale|vale)|a\s+(?:cuanto|como)\s+esta)\b/.test(
        norm
      ))
  ) {
    return { intencion: 'consulta_insumo', confianza: 'media' };
  }

  if (/\b(deja mas ganancia|dejan mas ganancia|mas rentable|menos rentable|tendencia|(?:a?\s*donde|adonde) se va (?:la plata|el dinero)|analisis|margenes.*mes|mas dinero)\b/.test(norm)) {
    return { intencion: 'analisis_negocio', confianza: 'media' };
  }

  if (/\b(cuanto vendi|ventas de hoy|ventas de la semana|quienes me deben|me deben|deudores|fiado|gaste este mes|gastos del mes|top productos|mas vendido|tasa bcv|dolar bcv|euro bcv)\b/.test(norm)) {
    return { intencion: 'consultar_dato', confianza: 'media' };
  }

  if (/\b(cuanto me cuesta hacer|costo de|cuanto cuesta hacer|cuanto sale hacer|margen de la torta)\b/.test(norm)) {
    return { intencion: 'costo_receta', confianza: 'media' };
  }

  return { intencion: 'otro', confianza: 'media' };
}

/**
 * Clasifica la intención administrativa del dueño en Telegram usando Gemini con few-shot.
 * Reintenta 1 vez con prompt estricto si el JSON no parsea; si falla, devuelve 'otro'.
 */
export async function detectAdvisorIntentWithGemini(params: {
  message: string;
  hasPhoto?: boolean;
  recipes: Recipe[];
  addOns: AddOn[];
  catalog: ProductCatalogItem[];
  recentHistory?: Array<{ role: 'user' | 'assistant'; text: string }>;
  followUpState?: {
    lastIntent?: string;
    lastReceta?: string;
    lastProducto?: string;
    lastAdicionales?: string[];
  };
}): Promise<AdvisorIntentResult> {
  const { message, hasPhoto = false, recipes, addOns, catalog, recentHistory = [], followUpState } = params;
  const cleanMsg = (message || '').trim();
  if (!cleanMsg && !hasPhoto) {
    return { intencion: 'otro', confianza: 'alta' };
  }

  if (!process.env.GEMINI_API_KEY) {
    return deterministicFallbackIntent(cleanMsg);
  }

  const recipeNames = recipes
    .map((r) => r.nombre)
    .filter(Boolean)
    .slice(0, 35)
    .join(', ');
  const activeAddOnNames = addOns
    .filter((a) => a.activo && a.nombre.trim().length > 0)
    .map((a) => a.nombre.trim())
    .slice(0, 25)
    .join(', ');
  const catalogNames = catalog
    .map((c) => c.nombre)
    .filter(Boolean)
    .slice(0, 30)
    .join(', ');

  const stateHints = followUpState
    ? [
        followUpState.lastIntent ? `última_intención=${followUpState.lastIntent}` : '',
        followUpState.lastReceta ? `última_receta=${followUpState.lastReceta}` : '',
        followUpState.lastProducto ? `último_insumo=${followUpState.lastProducto}` : '',
        followUpState.lastAdicionales?.length
          ? `últimos_adicionales=${followUpState.lastAdicionales.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' | ')
    : '';

  const historyContext =
    recentHistory.length > 0 || stateHints
      ? `\nContexto reciente de este chat (úsalos solo si es un follow-up corto como "¿y con nevado?" o "¿y en Maraplus?"):\n${
          stateHints ? `[Estado previo: ${stateHints}]\n` : ''
        }${recentHistory
          .slice(-4)
          .map((t) => `${t.role === 'user' ? 'Dueño' : 'Asesor'}: ${t.text.slice(0, 220)}`)
          .join('\n')}\n`
      : '';

  const systemInstruction = `Eres el motor de clasificación de intenciones del ASESOR ADMINISTRATIVO INTERNO de "Canelia" (pastelería artesanal venezolana).
Quien escribe es el dueño/emprendedor consultando su negocio (costos, presupuestos, compras, ventas, deudores, rentabilidad). NO es un cliente externo.

Devuelve EXCLUSIVAMENTE un objeto JSON válido con la intención detectada y sus entidades.

INTENCIONES PERMITIDAS:
1. "presupuesto_pedido": Pide calcular el presupuesto/costo de un pedido personalizado por ingredientes ("lleva X, Y, Z...") o escalar una receta existente ("presupuesto de torta de 1 kilo con nevado", "¿cuánto cobrar por...?").
2. "costo_receta": Pregunta cuánto cuesta hacer o qué margen tiene una RECETA, TORTA o POSTRE terminado ("¿Cuánto me cuesta hacer la torta de vainilla?", "¿Cuánto me cuesta la torta de piña con 12 pedazos?"). Si pregunta por el precio, costo o proveedor de un INGREDIENTE, INSUMO o MARCA DE PRODUCTO (ej. leche, azúcar, huevos, harina, leche en polvo catatumbo), usa SIEMPRE "consulta_insumo", NUNCA "costo_receta".
3. "nueva_receta": Pide guardar/crear/registrar una nueva receta dictando sus ingredientes.
4. "consulta_insumo": Pregunta por el costo, último precio, mejor precio, historial o dónde comprar/conviene un INSUMO o PRODUCTO específico ("¿Cuál fue el costo de la leche?", "¿Dónde compro el azúcar?", "¿Dónde compré la leche más barata?", "¿Cómo estuvo el precio de los huevos?", "Cuál es el costo de la leche en polvo catatumbo", "¿Cuánto me salió la leche?").
5. "comparar_precios": Compara ofertas explícitas con precios escritos en el mensaje ("compara harina a $1.20 vs 1kg a $1.40") O pide listar qué precios anotados hay guardados dentro de un proveedor específico ("¿Qué precios tengo anotados en Saturno?").
6. "conviene_esta_compra": Está en la tienda/supermercado evaluando si comprar un producto a un precio dado (texto o foto+caption: "Estoy en el super, el azúcar está a 3.50, ¿la compro?").
7. "anotar_precio_proveedor": Pide ANOTAR, GUARDAR o SUBIR un precio visto en un proveedor/comercio SIN comprarlo y SIN sumarlo a gastos/costos ("Anota precio: lata de maíz 300g en Saturno a 280 Bs", "Guarda sin comprar la mantequilla 500g en Maraplus a $4.50", "/anotarprecio ..."). NUNCA es un gasto real.
8. "consultar_dato": Pide un dato concreto de administración: ventas de hoy/semana/mes, quiénes deben/deudores, gastos del mes, tasa BCV.
9. "analisis_negocio": Pide análisis profundo o ranking: cuál torta deja más ganancia, tendencias de insumos, dónde se va la plata, márgenes bajando.
10. "ayuda": Pide saber qué hace el bot o comandos (/ayuda).
11. "otro": Saludo simple, tema ajeno al negocio o mensaje que no encaja arriba.

DATOS REALES DE REFERENCIA EN FIREBASE (úsalos para reconocer nombres exactos si coinciden):
- Recetas registradas: [${recipeNames || 'ninguna'}]
- Catálogo productos: [${catalogNames || 'ninguno'}]
- Adicionales activos: [${activeAddOnNames || 'ninguno'}]

EJEMPLOS FEW-SHOT REALES:
- "Necesito un presupuesto de torta tres leches: lleva fresa, 500g de azúcar, 400ml de leche, 400g de harina y nevado"
  -> {"intencion":"presupuesto_pedido","receta":"torta tres leches","ingredientes":[{"nombre":"fresa"},{"nombre":"azúcar","cantidad":500,"unidad":"g"},{"nombre":"leche","cantidad":400,"unidad":"ml"},{"nombre":"harina","cantidad":400,"unidad":"g"}],"adicionales":["nevado"],"confianza":"alta"}
- "¿Cuánto me cuesta hacer la torta de vainilla?"
  -> {"intencion":"costo_receta","receta":"torta de vainilla","confianza":"alta"}
- "¿Cuánto me cuesta la torta de piña con 12 pedazos?"
  -> {"intencion":"costo_receta","receta":"torta de piña","cantidad":12,"unidad":"porciones","confianza":"alta"}
- "Crea nueva receta torta de zanahoria: 300g harina, 250g azúcar, 4 huevos"
  -> {"intencion":"nueva_receta","receta":"torta de zanahoria","ingredientes":[{"nombre":"harina","cantidad":300,"unidad":"g"},{"nombre":"azúcar","cantidad":250,"unidad":"g"},{"nombre":"huevos","cantidad":4,"unidad":"unidad"}],"confianza":"alta"}
- "¿Cuál fue el costo de la leche?"
  -> {"intencion":"consulta_insumo","producto":"leche","confianza":"alta"}
- "¿Dónde compro el azúcar?"
  -> {"intencion":"consulta_insumo","producto":"azúcar","confianza":"alta"}
- "¿Dónde compré la leche más barata?"
  -> {"intencion":"consulta_insumo","producto":"leche","confianza":"alta"}
- "¿Cómo estuvo el precio de los huevos?"
  -> {"intencion":"consulta_insumo","producto":"huevos","confianza":"alta"}
- "¿Dónde me conviene comprar la harina?"
  -> {"intencion":"consulta_insumo","producto":"harina","confianza":"alta"}
- "Cuál es el precio de la leche"
  -> {"intencion":"consulta_insumo","producto":"leche","confianza":"alta"}
- "Cuál es el costo de la leche en polvo catatumbo"
  -> {"intencion":"consulta_insumo","producto":"leche en polvo catatumbo","confianza":"alta"}
- "¿Cuánto me salió la leche?"
  -> {"intencion":"consulta_insumo","producto":"leche","confianza":"alta"}
- "¿Qué precios tengo anotados en Saturno?"
  -> {"intencion":"comparar_precios","proveedorOferta":"Saturno","confianza":"alta"}
- "Compara harina 900g a $1.20 vs 1kg a $1.40"
  -> {"intencion":"comparar_precios","producto":"harina","confianza":"alta"}
- "Estoy en el super, el azúcar está a 3.50, ¿la compro?"
  -> {"intencion":"conviene_esta_compra","producto":"azúcar","cantidad":1,"unidad":"kg","precioOferta":3.5,"monedaOferta":"USD","confianza":"alta"}
- "Anota precio sin comprar: lata de maíz 300g en Saturno a 280 Bs"
  -> {"intencion":"anotar_precio_proveedor","producto":"lata de maíz 300g","cantidad":1,"unidad":"lata","precioOferta":280,"monedaOferta":"Bs","proveedorOferta":"Saturno","confianza":"alta"}
- "Guarda que en Maraplus el saco de harina 10kg está en $14.50, no lo compré"
  -> {"intencion":"anotar_precio_proveedor","producto":"harina 10kg","cantidad":10,"unidad":"kg","precioOferta":14.5,"monedaOferta":"USD","proveedorOferta":"Maraplus","confianza":"alta"}
- "¿Cuánto vendí hoy? ¿Quiénes me deben?"
  -> {"intencion":"consultar_dato","confianza":"alta"}
- "¿Cuál de mis tortas deja más ganancia?"
  -> {"intencion":"analisis_negocio","confianza":"alta"}
- "¿Cuánto sale?" (sin mencionar producto, receta ni historial previo claro)
  -> {"intencion":"costo_receta","confianza":"baja","preguntaAclaracion":"¿De qué torta o receta quieres ver el costo?"}

REGLAS CRÍTICAS DE CONFIANZA:
- Si el mensaje es ambiguo o le falta el sujeto principal y NO se deduce del historial reciente, marca "confianza": "baja" y redacta UNA sola "preguntaAclaracion" corta y directa en español criollo. Nunca adivines.
- Si es un follow-up corto (ej. "¿y con nevado?", "en polvo", "líquida") y el historial reciente aclara la receta/insumo, hereda el sujeto con confianza "media" o "alta".`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      intencion: {
        type: Type.STRING,
        description:
          'presupuesto_pedido | costo_receta | nueva_receta | consulta_insumo | comparar_precios | conviene_esta_compra | anotar_precio_proveedor | consultar_dato | analisis_negocio | ayuda | otro',
      },
      receta: { type: Type.STRING, description: 'Nombre de la receta si aplica.' },
      ingredientes: {
        type: Type.ARRAY,
        description: 'Lista de ingredientes con su cantidad y unidad si se mencionan.',
        items: {
          type: Type.OBJECT,
          properties: {
            nombre: { type: Type.STRING },
            cantidad: { type: Type.NUMBER },
            unidad: { type: Type.STRING },
          },
          required: ['nombre'],
        },
      },
      producto: { type: Type.STRING, description: 'Insumo o producto consultado (ej: harina, azúcar).' },
      adicionales: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Nombres de adicionales activos mencionados (ej: nevado, crema pastelera).',
      },
      cantidad: { type: Type.NUMBER, description: 'Cantidad general o peso solicitado (ej: 1, 0.5, 12).' },
      unidad: { type: Type.STRING, description: 'Unidad general (kg, porciones, unidad, L).' },
      precioOferta: { type: Type.NUMBER, description: 'Precio visto en tienda si aplica.' },
      monedaOferta: { type: Type.STRING, description: 'USD o Bs si aplica.' },
      proveedorOferta: { type: Type.STRING, description: 'Comercio/supermercado mencionado si aplica.' },
      notas: { type: Type.STRING, description: 'Detalle corto adicional o marca si se menciona.' },
      confianza: { type: Type.STRING, description: 'alta | media | baja' },
      preguntaAclaracion: {
        type: Type.STRING,
        description: 'Solo si confianza es baja: UNA sola pregunta corta para aclarar qué necesita el dueño.',
      },
    },
    required: ['intencion', 'confianza'],
  };

  const ai = getAI();
  const promptText = `${historyContext}Mensaje del emprendedor${hasPhoto ? ' [adjunta foto]' : ''}:\n"${cleanMsg}"`;

  // Intento 1: gemini-4-hydrogen con schema estricto (5s)
  try {
    const res = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptText,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      5000,
      'intent-primary'
    );
    const parsed = JSON.parse(cleanJsonText(res?.text || ''));
    const normalized = normalizeIntentPayload(parsed);
    if (normalized) return normalized;
  } catch (err: any) {
    console.warn('[AdvisorIntents] Primary parse/call failed, retrying strict:', err?.message || err);
  }

  // Reintento único estricto con gemini-3.5-flash-lite (3.5s -> 'otro')
  try {
    const strictPrompt = `${promptText}\n\nIMPORTANTE: Devuelve ÚNICAMENTE JSON válido que cumpla exactamente el esquema {intencion, confianza, receta?, ingredientes?, producto?, adicionales?, cantidad?, unidad?, preguntaAclaracion?}. Sin texto adicional.`;
    const retryRes = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: strictPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
        },
      }),
      3500,
      'intent-retry'
    );
    const parsed = JSON.parse(cleanJsonText(retryRes?.text || ''));
    const normalized = normalizeIntentPayload(parsed);
    if (normalized) return normalized;
  } catch (retryErr: any) {
    console.warn('[AdvisorIntents] Retry failed, falling back to otro:', retryErr?.message || retryErr);
    // Si la red/API falló por completo o superó el tiempo límite, devolver 'otro' según regla B6
    return { intencion: 'otro', confianza: 'media' };
  }

  return { intencion: 'otro', confianza: 'media' };
}

export function buildAdvisorClarificationMessage(intent: AdvisorIntentResult): string {
  if (intent.preguntaAclaracion) {
    return `🤔 ${intent.preguntaAclaracion}`;
  }
  return '🤔 ¿A cuál torta, receta o insumo te refieres exactamente? Dime el nombre para sacarte el dato exacto sin adivinar.';
}

export function buildAdvisorOtherMessage(): string {
  return (
    'Eso se sale un poco de los números del taller. Pregúntame directo por:\n' +
    '• Presupuestos por ingredientes o de una receta\n' +
    '• Costos reales, márgenes, ventas o deudores\n' +
    '• Comparar precios entre proveedores, evaluar compras o anotar precios sin comprar\n\n' +
    'Escribe /ayuda para ver ejemplos rápidos.'
  );
}

export function buildAdvisorInternalHelpHtml(chatId: number | string, ownerName: string): string {
  const safeName = (ownerName || 'emprendedor')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return (
    `👋 Qué más, <b>${safeName}</b>. Aquí tienes tu panel administrativo rápido de <b>Canelia</b> en Telegram:\n\n` +
    `🎂 <b>1. Presupuesto de pedido personalizado:</b>\n` +
    `• <i>"Necesito un presupuesto de torta tres leches: lleva fresa, 500g de azúcar, 400ml de leche, 400g de harina y nevado"</i>\n` +
    `• <i>"Presupuesto de torta de piña de 1 kilo con crema pastelera"</i>\n\n` +
    `📊 <b>2. Costos y nuevas recetas:</b>\n` +
    `• <i>"¿Cuánto me cuesta hacer la torta de vainilla?"</i>\n` +
    `• <i>"Nueva receta: torta de zanahoria con 300g harina, 250g azúcar y 4 huevos"</i>\n\n` +
    `🛒 <b>3. Compras, precios anotados y proveedores:</b>\n` +
    `• Foto de producto/hablador con caption <i>"anotar Saturno"</i> (saca marca, cantidad, capacidad, info y precio sin comprar)\n` +
    `• Texto/voz: <i>"Anota precio sin comprar: lata de maíz 300g en Saturno a 280 Bs"</i> (NO suma a gastos)\n` +
    `• <i>"¿Dónde me conviene comprar la harina?"</i> o <i>"¿Qué precios tengo en Saturno?"</i>\n` +
    `• Foto en el súper o texto: <i>"Estoy en el súper, el azúcar está a $3.50, ¿la compro?"</i>\n\n` +
    `📈 <b>4. Datos y análisis del negocio:</b>\n` +
    `• <i>"¿Cuánto vendí hoy? ¿Quiénes me deben?"</i>\n` +
    `• <i>"¿Cuál de mis tortas deja más ganancia?"</i>\n\n` +
    `🧾 <b>5. Registrar ventas y gastos:</b>\n` +
    `• Foto de factura/ticket o nota de voz: <i>"Gasté 5.915 Bs en 30 huevos en Saturno"</i>\n` +
    `• Pedido: <i>"Entró un pedido de torta de piña con nevado para María por 20$"</i>\n\n` +
    `Chat ID: <code>${chatId}</code>`
  );
}
