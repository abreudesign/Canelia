import { GoogleGenAI } from '@google/genai';
import type {
  AssistantActiveContext,
  AssistantCardData,
  AssistantMessage,
  AssistantRole,
  AssistantStreamEvent,
  EditableDraftCard,
} from '../types/assistant.js';
import type { AssistantBusinessSnapshot } from './serverAssistantStore.js';
import {
  executeAssistantTool,
  getAssistantToolsForRole,
} from './serverAssistantTools.js';

function getServerGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildSystemInstruction(params: {
  role: AssistantRole;
  displayName: string;
  usdRate: number;
  eurRate: number;
  activeContext: AssistantActiveContext;
}): string {
  const { role, displayName, usdRate, eurRate, activeContext } = params;
  const roleBlock =
    role === 'admin'
      ? `Usuario actual: ${displayName} (ADMINISTRADOR — acceso completo a costos, recetas, compras, precios, ventas, caja, ganancias y deudas).`
      : `Usuario actual: ${displayName} (MAMÁ / COCINA Y COMPRAS).
PERMISOS PERMITIDOS: presupuestos de recetas nuevas y escalado de tamaños, comparativas e historial completo de precios de insumos, registrar compras y anotar precios con tarjeta editable, guardar recetas nuevas con confirmación.
PERMISOS RESTRINGIDOS: NO tiene acceso a ganancias netas, caja del mes, ventas, reportes financieros ni deudas de clientes. Si pregunta por esos temas, responde amablemente en 1-2 frases que esa información está reservada para el administrador, sin inventar números.`;

  const ctxLines: string[] = [];
  if (activeContext.lastRecipeName) {
    ctxLines.push(`Última receta trabajada en este hilo: "${activeContext.lastRecipeName}"${activeContext.lastSizeLabel ? ` (${activeContext.lastSizeLabel})` : ''}.`);
  }
  if (activeContext.lastMilkHint) {
    ctxLines.push(`Aclaración de leche vigente en este hilo: "${activeContext.lastMilkHint}".`);
  }
  if (activeContext.ingredientOverrides && Object.keys(activeContext.ingredientOverrides).length > 0) {
    const ovStr = Object.entries(activeContext.ingredientOverrides)
      .map(([k, v]) => `${k}: $${v.pricePerUnitUSD}/${v.unit}`)
      .join(', ');
    ctxLines.push(`Ajustes de precio vigentes: ${ovStr}.`);
  }
  if (activeContext.lastRecipeText) {
    ctxLines.push(`Texto base de la última receta (puedes reutilizarlo con usarRecetaActiva=true si piden escalar o cambiar un ingrediente):\n${activeContext.lastRecipeText.slice(0, 1200)}`);
  }

  const contextBlock =
    ctxLines.length > 0
      ? `\nCONTEXTO ACTIVO DEL HILO:\n${ctxLines.join('\n')}\n`
      : '';

  return `Eres el Asistente Inteligente de Canelia, una pastelería y repostería artesanal venezolana. Hablas siempre en español claro, cercano, directo y preciso (como un socio experto en costos de repostería).

${roleBlock}
Tasa BCV oficial de referencia hoy: ${usdRate.toFixed(2)} Bs/$ · ${eurRate.toFixed(2)} Bs/€.
${contextBlock}
REGLAS INMUTABLES:
1. NUNCA inventes ni hagas cálculos de memoria: llama SIEMPRE a las herramientas disponibles (calcular_presupuesto_receta, consultar_producto_o_receta, buscar_historial_precios, comparar_insumo_en_vivo, proponer_compra, proponer_precio_observado, proponer_receta${role === 'admin' ? ', consultar_finanzas_y_deudas' : ''}) para obtener cifras reales de Firebase.
2. Si el usuario pega una receta nueva (con o sin secciones como Bizcocho, Para mojar, Quesillo, Nevado) o pide escalar la receta anterior (ej. "ahora de 2/4 de kilo" -> factorEscala = 2 si la base era 1/4 kg), llama a calcular_presupuesto_receta.
3. Si el usuario menciona una aclaración como "cambia el ron por uno de $10/L", llama a calcular_presupuesto_receta con usarRecetaActiva=true y reemplazosPrecio.
4. Para preguntas como "¿cuánto cuesta la VAINILLA Torta Pequeña?", llama a consultar_producto_o_receta. Nunca cambies una torta por otra distinta.
5. DIFERENCIA CLARA ENTRE "COMPRAS ANTERIORES" Y "COMPARAR PRODUCTO":
   - Para "Compras anteriores de X" (o historial sin precio): llama a buscar_historial_precios pasando el término EXACTO del usuario (si dijo "azúcar", NO agregues "blanca" ni "morena"). Si devuelve necesitaAclaracion=true, responde en 1 frase corta invitándolo a elegir una opción en pantalla. Si devuelve el historial, destaca el Top 3 mejores precios SIEMPRE por su precio normalizado ($/L, $/kg o $/u, nunca por precio del envase c/u), indicando presentación y proveedor; menciona aparte cualquier ítem de sinTamanoNoComparables.
   - Para "Comparar producto: X" CON precio y/o tamaño (ej. "harina 1 kg a $1.20", "leche Purísima 400g en $4.20"): llama SIEMPRE a comparar_insumo_en_vivo para mostrar el veredicto claro (CONVIENE COMPRAR / ESTÁ CARA / EMPATE) frente al mejor registro real.
   - Para "Comparar producto: X" SIN precio (solo escribió el nombre del insumo): NO dupliques la misma vista de historial; pregúntale directamente en 1-2 frases cuánto le están pidiendo y qué tamaño trae (ej. «Dime el precio y el tamaño que viste en tienda, por ejemplo: "leche Purísima 400 g a $4,20", y te digo de inmediato si te conviene o si tienes una mejor opción»).
6. Para leche entera / líquida, la herramienta ya usa la **compra más reciente de leche en polvo en stock** (reconstituida 4 cdas/500 ml = 1 g ≈ 1 ml); menciónalo claramente junto con el dato de si existe otra marca más barata en el historial.
7. Para registrar compras, anotar precios sin compra o guardar recetas nuevas, llama SIEMPRE a proponer_compra / proponer_precio_observado / proponer_receta (crean una tarjeta editable pendiente que el usuario debe confirmar; NUNCA digas "ya quedó guardado", di "te dejé la tarjeta lista para revisar y confirmar").
8. Tu respuesta de texto debe complementar las tarjetas visuales interactivas que ya se muestran en la pantalla: resume con claridad los puntos clave, alertas importantes (ej. ron caro, claras estimadas, insumos faltantes) y próximos pasos útiles, SIN repetir tablas largas ni relleno innecesario.`;
}

function formatConversationHistoryForPrompt(recentMessages: AssistantMessage[]): string {
  const trimmed = recentMessages.slice(-10);
  if (trimmed.length === 0) return '';
  return trimmed
    .map((m) => {
      const who = m.role === 'user' ? 'Usuario' : 'Asistente';
      const body = (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 700);
      return `${who}: ${body}`;
    })
    .join('\n');
}

export async function runAssistantTurn(params: {
  userMessage: string;
  history: AssistantMessage[];
  role: AssistantRole;
  displayName: string;
  telegramUserId: string;
  snapshot: AssistantBusinessSnapshot;
  usdRate: number;
  eurRate: number;
  activeContext: AssistantActiveContext;
  emit: (event: AssistantStreamEvent) => void;
}): Promise<{
  text: string;
  cards: AssistantCardData[];
  drafts: EditableDraftCard[];
  toolsUsed: string[];
  nextActiveContext: AssistantActiveContext;
}> {
  const {
    userMessage,
    history,
    role,
    displayName,
    telegramUserId,
    snapshot,
    usdRate,
    eurRate,
    emit,
  } = params;

  let currentContext: AssistantActiveContext = { ...(params.activeContext || {}) };
  const collectedCards: AssistantCardData[] = [];
  const collectedDrafts: EditableDraftCard[] = [];
  const toolsUsed: string[] = [];

  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY no está configurada en el servidor.');
  }

  const ai = getServerGeminiClient();
  const tools = getAssistantToolsForRole(role);
  const systemInstruction = buildSystemInstruction({
    role,
    displayName,
    usdRate,
    eurRate,
    activeContext: currentContext,
  });

  const historyText = formatConversationHistoryForPrompt(history);
  const initialUserText = historyText
    ? `Historial reciente de este hilo:\n${historyText}\n\nNuevo mensaje del usuario:\n${userMessage}`
    : userMessage;

  emit({ type: 'status', text: 'Analizando tu consulta con Firebase...' });

  // Use ultra-fast gemini-3.5-flash-lite (~0.6-3s tool calls) so Mini App replies stay well under Vercel timeouts.
  // Fall back to gemini-helium only if flash-lite errors (strictly bounded by per-call timeout).
  const isComplex =
    userMessage.length > 140 ||
    /\n/.test(userMessage) ||
    /\b(presupuesto|receta|escala|2\/4|1\/4|bizcocho|quesillo|nevado|compara|historial|margen)\b/i.test(
      userMessage
    );
  const modelSequence = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;

  const callWithTimeout = async <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${label} excedió ${Math.round(ms / 1000)}s`)), ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  let conversationInput: any[] = [
    {
      type: 'user_input',
      content: [{ type: 'text', text: initialUserText }],
    },
  ];

  let finalAnswerText = '';
  const maxToolRounds = 3;

  for (let round = 0; round < maxToolRounds; round++) {
    let interaction: any = null;
    let lastErr: any = null;

    const timeoutMs = round === 0 ? 15000 : 12000;
    for (const modelName of modelSequence) {
      try {
        interaction = await callWithTimeout(
          ai.interactions.create({
            model: modelName,
            input: conversationInput,
            system_instruction: systemInstruction,
            tools,
            ...(modelName === 'gemini-helium'
              ? { generation_config: { thinking_level: isComplex ? 'low' : 'minimal' } }
              : {}),
            store: false,
          } as any),
          timeoutMs,
          modelName
        );
        break;
      } catch (err: any) {
        lastErr = err;
        console.warn(`[AssistantOrchestrator] Model ${modelName} failed on round ${round}:`, err?.message || err);
      }
    }

    if (!interaction) {
      // If we already executed tools and emitted cards/drafts, gracefully finish instead of failing the turn
      if (collectedCards.length > 0 || collectedDrafts.length > 0) {
        console.warn('[AssistantOrchestrator] Follow-up turn timed out, returning deterministic card summary.');
        break;
      }
      throw new Error(lastErr?.message || 'No se pudo conectar con el asistente en este momento.');
    }

    const steps: any[] = Array.isArray(interaction.steps) ? interaction.steps : [];
    const functionCalls = steps.filter((s) => s?.type === 'function_call');

    if (functionCalls.length === 0) {
      finalAnswerText = typeof interaction.output_text === 'string' ? interaction.output_text.trim() : '';
      break;
    }

    const resultSteps: any[] = [];
    for (const call of functionCalls) {
      const toolName = String(call.name || '');
      const toolArgs =
        call.arguments && typeof call.arguments === 'object'
          ? (call.arguments as Record<string, any>)
          : {};
      toolsUsed.push(toolName);
      emit({ type: 'status', text: describeToolStatus(toolName) });

      const execRes = await executeAssistantTool(toolName, toolArgs, {
        role,
        telegramUserId,
        snapshot,
        usdRate,
        eurRate,
        activeContext: currentContext,
      });

      if (execRes.nextActiveContext) {
        currentContext = execRes.nextActiveContext;
      }
      if (execRes.card) {
        collectedCards.push(execRes.card);
        emit({ type: 'card', card: execRes.card });
      }
      if (execRes.draft) {
        collectedDrafts.push(execRes.draft);
        emit({ type: 'draft', draft: execRes.draft });
      }

      resultSteps.push({
        type: 'function_result',
        call_id: call.id,
        name: toolName,
        result: JSON.stringify(execRes.toolOutput),
      });
    }

    const hasDisambiguationOnly =
      collectedCards.some((c) => c.kind === 'disambiguation') && collectedDrafts.length === 0;
    if (hasDisambiguationOnly) {
      finalAnswerText = '';
      break;
    }

    conversationInput = [...conversationInput, ...steps, ...resultSteps];
  }

  const hasDisambiguationOnly =
    collectedCards.some((c) => c.kind === 'disambiguation') && collectedDrafts.length === 0;

  if (!finalAnswerText && !hasDisambiguationOnly) {
    finalAnswerText =
      collectedDrafts.length > 0
        ? 'Te dejé la tarjeta editable lista abajo. Revisa los datos y pulsa **Confirmar** cuando estés listo para guardar en Firebase.'
        : collectedCards.length > 0
        ? 'Aquí tienes el resultado calculado en vivo con tus precios reales de Firebase.'
        : '¿Me puedes dar un poco más de detalle para ayudarte mejor?';
  }

  // Emit smooth text deltas for crisp UX
  if (finalAnswerText) {
    const chunks = finalAnswerText.match(/[\s\S]{1,48}/g) || [finalAnswerText];
    for (const ch of chunks) {
      emit({ type: 'delta', text: ch });
    }
  }

  return {
    text: finalAnswerText,
    cards: collectedCards,
    drafts: collectedDrafts,
    toolsUsed: Array.from(new Set(toolsUsed)),
    nextActiveContext: currentContext,
  };
}

function describeToolStatus(toolName: string): string {
  switch (toolName) {
    case 'calcular_presupuesto_receta':
      return 'Calculando costos exactos con tus compras reales...';
    case 'consultar_producto_o_receta':
      return 'Consultando Catálogo y Recetario...';
    case 'buscar_historial_precios':
      return 'Buscando en todo tu historial de precios...';
    case 'comparar_insumo_en_vivo':
      return 'Comparando esta oferta contra tus mejores compras...';
    case 'proponer_compra':
      return 'Preparando tarjeta editable de compra...';
    case 'proponer_precio_observado':
      return 'Preparando tarjeta editable de precio anotado...';
    case 'proponer_receta':
      return 'Preparando tarjeta editable de receta nueva...';
    case 'consultar_finanzas_y_deudas':
      return 'Consultando ventas, caja y deudas pendientes...';
    default:
      return 'Consultando datos de Canelia...';
  }
}
