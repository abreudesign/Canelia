import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { GenerateContentResponse } from '@google/genai';
import {
  DEFAULT_CATALOG,
  INITIAL_ADDONS,
  INITIAL_EXPENSES,
  INITIAL_RECIPES,
} from '../src/data/initialData.js';
import { ExpenseItem, Recipe, Sale } from '../src/types.js';
import {
  analyzeExpenseUnitCost,
  computeMoldProjections,
  computePriceScenarioProjections,
  computeRecipeEscandalloSummary,
  getNormalizedIngredientUnitRef,
  recalculateAllRecipes,
  recalculateRecipeCosts,
} from '../src/utils/recipeCostEngine.js';
import {
  buildExpenseDraftFromExtraction,
  classifyTelegramMessageIntent,
  formatTelegramExpenseDraftHtml,
  isPriceWatchTelegramMessage,
  normalizeExpenseCurrencyTag,
} from '../src/utils/serverTelegramExpenses.js';
import {
  formatNumberedClarificationHtml,
  buildAdvisorContextSnapshot,
  clearPendingClarification,
  getPendingClarification,
  handlePendingClarificationTurn,
  setPendingClarification,
} from '../src/utils/serverTelegramAdvisor.js';
import {
  extractProductFamilyKey,
  scoreFuzzyProductSimilarity,
} from '../src/utils/fuzzyProductMatcher.js';
import {
  computeRecipeCostBreakdown,
  formatRecipeCostDeterministicHtml,
} from '../src/utils/serverTelegramRecipesAdvisor.js';
import {
  analyzeIngredientQuery,
  analyzeSupplierPriceComparison,
  cleanProductHintForObserved,
  evaluateAndBuildObservedPrice,
  extractSupplierFallbackFromObservedText,
  formatIngredientQueryHtml,
  formatObservedPriceSavedHtml,
  formatSupplierComparisonHtml,
  normalizeObservedCurrencyTag,
  normalizeVeNumericTokens,
} from '../src/utils/serverTelegramPurchasesAdvisor.js';
import {
  ADVISOR_TOOL_DECLARATIONS,
  buildAdvisorInternalHelpHtml,
  buildAnnotateCommandGuideHtml,
  buildBudgetCommandGuideHtml,
  buildCanonicalSizeClarificationOptions,
  buildClarificationInlineKeyboard,
  buildResolvedClarificationDispatch,
  collectCloseRecipeCandidates,
  detectAdvisorIntentDeterministic,
  detectAdvisorIntentWithGemini,
  executeAdvisorToolCall,
} from '../src/utils/serverTelegramAdvisorIntents.js';
import {
  computeOrderBudgetFromFirebase,
  findBestCatalogMatch,
  formatOrderBudgetDeterministicHtml,
  matchExistingRecipeForBudget,
} from '../src/utils/serverTelegramBudget.js';
import {
  buildSaleDraftKeyboard,
  formatTelegramConfirmation,
  formatTelegramSaleDraftPreviewHtml,
} from '../src/utils/telegramFormatting.js';

const USD_RATE = 928.55;
const EUR_RATE = 995.12;
const TODAY = '2026-12-14';

function makeExpense(overrides: Partial<ExpenseItem>): ExpenseItem {
  return {
    id: `exp-${Math.random().toString(36).slice(2, 8)}`,
    nombre: 'Insumo',
    tipo: 'reabastecimiento',
    categoriaInsumo: 'ingredientes',
    cantidad: 1,
    unidad: 'kg',
    costoBs: 1000,
    costoUSD: Number((1000 / USD_RATE).toFixed(4)),
    tasaDolar: USD_RATE,
    proveedor: 'SATURNO',
    fecha: TODAY,
    createdAt: Date.now(),
    ...overrides,
  };
}

// 1. Intent pre-classification checks (with and without question marks)
const b4aQueries = [
  '¿Cuál fue el costo de la leche?',
  'Cual fue el costo de la leche',
  '¿Dónde compro el azúcar?',
  'Donde compro el azucar',
  '¿Dónde compré la leche más barata?',
  'Donde compre la leche mas barata',
  '¿Cómo estuvo el precio de los huevos?',
  'Como estuvo el precio de los huevos',
  'Cuál es el costo de la leche en polvo catatumbo',
];

for (const q of b4aQueries) {
  const cls = classifyTelegramMessageIntent(q, [], false);
  assert.equal(cls, 'query', `Expected '${q}' to classify as 'query', got '${cls}'`);
}

// Follow-up clarification check ("en polvo" / "leche en polvo" with active context)
assert.equal(classifyTelegramMessageIntent('en polvo', [], true), 'query');
assert.equal(classifyTelegramMessageIntent('leche en polvo', [], true), 'query');

// 2. B4-A Regression Question 1: "¿Cuál fue el costo de la leche?"
const lecheExpenses: ExpenseItem[] = [
  makeExpense({
    id: 'l-1',
    nombre: 'Leche',
    proveedor: 'SATURNO',
    cantidad: 1,
    unidad: 'L',
    pesoOContenido: '1 L',
    costoUSD: 1.4,
    costoBs: 1.4 * USD_RATE,
    fecha: '2026-12-12',
    createdAt: 1765540800000,
  }),
  makeExpense({
    id: 'l-2',
    nombre: 'Leche',
    proveedor: 'MARAPLUS',
    cantidad: 1,
    unidad: 'L',
    pesoOContenido: '1 L',
    costoUSD: 1.3,
    costoBs: 1.3 * USD_RATE,
    fecha: '2026-12-06',
    createdAt: 1765022400000,
  }),
];

const lecheRes = analyzeIngredientQuery({
  question: '¿Cuál fue el costo de la leche?',
  intent: { intencion: 'consulta_insumo', producto: 'leche', confianza: 'alta' },
  expenses: lecheExpenses,
  usdRate: USD_RATE,
  todayDate: TODAY,
});
assert.equal(lecheRes.encontrado, true);
assert.equal(lecheRes.modo, 'costo_historial');
assert.equal(lecheRes.unitTag, 'L');
assert.equal(lecheRes.ultimaCompra?.proveedor, 'SATURNO');
assert.equal(lecheRes.ultimaCompra?.precioUnitUSD, 1.4);
assert.equal(lecheRes.mejorHistorico?.proveedor, 'MARAPLUS');
assert.equal(lecheRes.mejorHistorico?.precioUnitUSD, 1.3);
assert.equal(lecheRes.mejorHistorico?.haceDias, 8);
assert.equal(lecheRes.veredicto?.diferenciaPct, 7.7);

const lecheHtml = formatIngredientQueryHtml(lecheRes);
assert.ok(lecheHtml.includes('12/12') && lecheHtml.includes('SATURNO'), 'Latest purchase details missing');
assert.ok(lecheHtml.includes('1,40/L') || lecheHtml.includes('1.40/L'), 'Normalized $/L missing');
assert.ok(lecheHtml.includes('MARAPLUS') && lecheHtml.includes('hace 8 días'), 'Best historical missing');
assert.ok(lecheHtml.includes('7,7%') || lecheHtml.includes('7.7%'), 'Percentage verdict missing');
assert.ok(lecheHtml.split('\n').length <= 6, 'Exceeded 6-line limit');

// Ambiguous variants check (no exact "Leche", two variants: líquido vs en polvo)
const ambigLecheExpenses: ExpenseItem[] = [
  makeExpense({
    nombre: 'Leche Entera Líquida',
    proveedor: 'SATURNO',
    cantidad: 1,
    unidad: 'L',
    pesoOContenido: '1 L',
    costoUSD: 1.4,
    costoBs: 1.4 * USD_RATE,
    fecha: '2026-12-12',
  }),
  makeExpense({
    nombre: 'Leche en Polvo Catatumbo',
    proveedor: 'SATURNO',
    cantidad: 1,
    unidad: 'kg',
    pesoOContenido: '900 g',
    costoUSD: 7.7,
    costoBs: 7.7 * USD_RATE,
    fecha: '2026-12-09',
  }),
];
const ambigRes = analyzeIngredientQuery({
  question: '¿Cuál fue el costo de la leche?',
  intent: { intencion: 'consulta_insumo', producto: 'leche', confianza: 'alta' },
  expenses: ambigLecheExpenses,
  usdRate: USD_RATE,
  todayDate: TODAY,
});
assert.equal(ambigRes.necesitaAclaracion, true);
assert.ok(
  ambigRes.preguntaAclaracion?.toLowerCase().includes('líquida') &&
    ambigRes.preguntaAclaracion?.toLowerCase().includes('polvo'),
  `Unexpected clarification question: ${ambigRes.preguntaAclaracion}`
);

// 3. B4-A Regression Question 2: "¿Dónde compro el azúcar?" (including mixed units kg + g)
const azucarExpenses: ExpenseItem[] = [
  makeExpense({
    nombre: 'Azúcar',
    proveedor: 'SATURNO',
    cantidad: 1,
    unidad: 'kg',
    pesoOContenido: '1 kg',
    costoUSD: 0.7,
    costoBs: 0.7 * USD_RATE,
    fecha: '2026-12-10',
  }),
  makeExpense({
    nombre: 'Azúcar',
    proveedor: 'SATURNO',
    cantidad: 2,
    unidad: 'kg',
    pesoOContenido: '1 kg',
    costoUSD: 1.4,
    costoBs: 1.4 * USD_RATE,
    fecha: '2026-12-01',
  }),
  makeExpense({
    nombre: 'Azúcar',
    proveedor: 'SATURNO',
    cantidad: 1,
    unidad: 'g',
    pesoOContenido: '500 g',
    costoUSD: 0.35,
    costoBs: 0.35 * USD_RATE,
    fecha: '2026-11-20',
  }),
  makeExpense({
    nombre: 'Azúcar',
    proveedor: 'FAMILIA',
    cantidad: 1,
    unidad: 'kg',
    pesoOContenido: '1 kg',
    costoUSD: 0.78,
    costoBs: 0.78 * USD_RATE,
    fecha: '2026-12-08',
  }),
  makeExpense({
    nombre: 'Azúcar',
    proveedor: 'MARAPLUS',
    cantidad: 1,
    unidad: 'kg',
    pesoOContenido: '1 kg',
    costoUSD: 0.85,
    costoBs: 0.85 * USD_RATE,
    fecha: '2026-12-05',
  }),
];

const azucarRes = analyzeIngredientQuery({
  question: '¿Dónde compro el azúcar?',
  intent: { intencion: 'consulta_insumo', producto: 'azúcar', confianza: 'alta' },
  expenses: azucarExpenses,
  usdRate: USD_RATE,
  todayDate: TODAY,
});
assert.equal(azucarRes.encontrado, true);
assert.equal(azucarRes.modo, 'ranking_proveedores');
assert.equal(azucarRes.unitTag, 'kg');
assert.equal(azucarRes.rankingProveedores.length, 3);
assert.equal(azucarRes.rankingProveedores[0].proveedor, 'SATURNO');
assert.equal(azucarRes.rankingProveedores[0].nCompras, 3);
assert.equal(azucarRes.rankingProveedores[0].precioUnitUSD, 0.7);
assert.equal(azucarRes.rankingProveedores[1].proveedor, 'FAMILIA');
assert.equal(azucarRes.rankingProveedores[2].proveedor, 'MARAPLUS');
assert.equal(azucarRes.ahorroMejorVsPeorUSD, 0.15);

const azucarHtml = formatIngredientQueryHtml(azucarRes);
assert.ok(azucarHtml.includes('1. <b>SATURNO</b>'));
assert.ok(azucarHtml.includes('3 compras'));
assert.ok(azucarHtml.includes('2. <b>FAMILIA</b>'));
assert.ok(azucarHtml.includes('3. <b>MARAPLUS</b>'));
assert.ok(azucarHtml.includes('0,15/kg') || azucarHtml.includes('0.15/kg'));
assert.ok(azucarHtml.split('\n').length <= 6);

// Missing ingredient fallback check
const missingRes = analyzeIngredientQuery({
  question: '¿Cuál fue el costo del pistacho?',
  intent: { intencion: 'consulta_insumo', producto: 'pistacho', confianza: 'alta' },
  expenses: azucarExpenses,
  usdRate: USD_RATE,
  todayDate: TODAY,
});
assert.equal(missingRes.encontrado, false);
const missingHtml = formatIngredientQueryHtml(missingRes);
assert.ok(missingHtml.includes('No tengo compras registradas de'));
assert.ok(missingHtml.includes('Regístralo (foto de factura o mensaje de gasto)'));

// 4. B0 Regression: "¿cuánto me cuesta la torta de piña con 12 pedazos?"
const recipes: Recipe[] = INITIAL_RECIPES;
const pinaRecipe = recipes.find((r) => /pina|piña/i.test(r.nombre));
assert.ok(pinaRecipe, 'Expected Torta de Piña in INITIAL_RECIPES');

const question12 = '¿cuánto me cuesta la torta de piña con 12 pedazos?';
const b0Snapshot = buildAdvisorContextSnapshot({
  recipes,
  expenses: azucarExpenses,
  observedPrices: [],
  catalog: [],
  addOns: [],
  sales: [],
  debts: [],
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  todayDate: TODAY,
  question: question12,
  detectedIntent: {
    intencion: 'costo_receta',
    receta: 'torta de piña',
    cantidad: 12,
    unidad: 'porciones',
    confianza: 'alta',
  },
});

assert.equal(b0Snapshot.recetas.length, 1, 'B0 snapshot must load only targeted matched recipe');
assert.equal(b0Snapshot.recetas[0].nombre, pinaRecipe.nombre);
assert.equal(
  b0Snapshot.recetas[0].ingredientes.length,
  pinaRecipe.ingredientes.length,
  'B0 recipe must include ALL ingredients without slice truncation'
);

const b0AdvisorCost = computeRecipeCostBreakdown({
  question: question12,
  intent: {
    intencion: 'costo_receta',
    receta: 'torta de piña',
    cantidad: 12,
    unidad: 'porciones',
    confianza: 'alta',
  },
  recipes,
  expenses: azucarExpenses,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});

// Compare against web cost engine directly
const recalc = recalculateRecipeCosts(pinaRecipe, azucarExpenses, EUR_RATE);
const engineRes = computeRecipeEscandalloSummary({
  ingredientes: recalc.ingredientes,
  precioVentaUSD: recalc.precioVentaUSD,
  rendimientoPorciones: recalc.rendimientoPorciones || 1,
  serviciosPorcentaje: recalc.serviciosPorcentaje ?? 15,
  manoObraUSD: recalc.manoObraUSD || 0,
  tasaCambio: recalc.tasaCambioAplicada || EUR_RATE,
});
const webProjection12 = computePriceScenarioProjections({
  scenarios: [
    {
      id: 'slice-12',
      label: '12 pedazos',
      unidadesVenta: 12,
      precioUnitarioUSD: recalc.precioVentaUSD / 12,
    },
  ],
  subtotalMateriaPrimaUSD: engineRes.subtotalMateriaPrimaUSD,
  costoEmpaqueUSD: engineRes.costoEmpaqueUSD,
  serviciosPorcentaje: recalc.serviciosPorcentaje ?? 15,
  manoObraUSD: recalc.manoObraUSD || 0,
  precioVentaActualUSD: recalc.precioVentaUSD,
  tasaCambio: USD_RATE,
})[0];

const advisorSlice12 = b0AdvisorCost.cortesPedazos.find((c) => c.pedazos === 12);
assert.ok(advisorSlice12, '12 pedazos projection must be calculated in code');
assert.equal(
  advisorSlice12.costoPedazoUSD,
  webProjection12.costoPorUnidadUSD,
  '12-slice cost per piece must match web recipeCostEngine exactly'
);

// 5. B1.5 Regression Checks
// 5a) Word order & trivial plurals: "mavesa margarina" == "Margarina Mavesa 1KG" == "Margarina Mavesa 500g"
assert.equal(
  extractProductFamilyKey('mavesa margarina'),
  extractProductFamilyKey('Margarina Mavesa 1KG')
);
assert.equal(
  extractProductFamilyKey('margarinas mavesa'),
  extractProductFamilyKey('Margarina Mavesa 500g')
);
assert.ok(
  scoreFuzzyProductSimilarity('mavesa margarina', 'Margarina Mavesa 1KG').exactFamilyMatch,
  'Inverted word order must count as exact family match'
);

const margarinaExpenses: ExpenseItem[] = [
  makeExpense({
    id: 'm-1kg',
    nombre: 'Margarina Mavesa 1KG',
    proveedor: 'SATURNO',
    cantidad: 1,
    unidad: 'kg',
    pesoOContenido: '1 kg',
    costoUSD: 3.5,
    costoBs: 3.5 * USD_RATE,
    fecha: '2026-12-12',
    createdAt: 1765540800000,
  }),
  makeExpense({
    id: 'm-500g',
    nombre: 'Margarina Mavesa 500g',
    proveedor: 'MARAPLUS',
    cantidad: 1,
    unidad: 'g',
    pesoOContenido: '500 g',
    costoUSD: 2.3, // $4.60/kg vs $3.50/kg -> +31.4% (>15%)
    costoBs: 2.3 * USD_RATE,
    fecha: '2026-12-10',
    createdAt: 1765368000000,
  }),
  makeExpense({
    id: 'm-estancia',
    nombre: 'Margarina La Estancia 1KG',
    proveedor: 'FAMILIA',
    cantidad: 1,
    unidad: 'kg',
    pesoOContenido: '1 kg',
    costoUSD: 3.1,
    costoBs: 3.1 * USD_RATE,
    fecha: '2026-12-09',
  }),
];

// Criterion a): "Donde compro la mavesa margarina?" -> resolves directly without clarification, AND shows both >15% divergent variants
assert.equal(classifyTelegramMessageIntent('Donde compro la mavesa margarina?', [], false), 'query');
const mavesaRes = analyzeIngredientQuery({
  question: 'Donde compro la mavesa margarina?',
  intent: { intencion: 'consulta_insumo', producto: 'mavesa margarina', confianza: 'alta' },
  expenses: margarinaExpenses,
  usdRate: USD_RATE,
  todayDate: TODAY,
});
assert.equal(Boolean(mavesaRes.necesitaAclaracion), false, 'Same family Margarina Mavesa must NOT ask clarification');
assert.equal(mavesaRes.encontrado, true);
assert.equal(mavesaRes.rankingProveedores[0].proveedor, 'SATURNO');
assert.ok(
  mavesaRes.variantesMismaFamilia && mavesaRes.variantesMismaFamilia.length === 2,
  'Variants differing by >15% in same family must both be reported'
);
const mavesaHtml = formatIngredientQueryHtml(mavesaRes);
assert.ok(mavesaHtml.includes('Margarina Mavesa 1KG') && mavesaHtml.includes('Margarina Mavesa 500g'));

// Criterion b): Clarification asked -> reply "1" -> resolves directly & NEVER repeats question
const chatTestB = 'test-chat-b';
clearPendingClarification(chatTestB);
assert.equal(ambigRes.necesitaAclaracion, true);
assert.ok(ambigRes.opcionesAclaracionDetalle && ambigRes.opcionesAclaracionDetalle.length === 2);

setPendingClarification(chatTestB, {
  intencionOriginal: 'consulta_insumo',
  preguntaTexto: formatIngredientQueryHtml(ambigRes),
  originalQuestion: '¿Cuál fue el costo de la leche?',
  originalIntent: { intencion: 'consulta_insumo', producto: 'leche', confianza: 'alta' },
  opciones: ambigRes.opcionesAclaracionDetalle!,
});

const resolvedByOrdinal = handlePendingClarificationTurn(chatTestB, '1');
assert.equal(resolvedByOrdinal.action, 'resolved');
if (resolvedByOrdinal.action === 'resolved') {
  assert.equal(resolvedByOrdinal.matchedBy, 'ordinal');
  assert.equal(resolvedByOrdinal.chosenOption.nombre, ambigRes.opcionesAclaracionDetalle![0].nombre);
  const directFollowUp = analyzeIngredientQuery({
    question: resolvedByOrdinal.originalQuestion,
    intent: { ...resolvedByOrdinal.originalIntent, producto: resolvedByOrdinal.chosenOption.nombre },
    expenses: ambigLecheExpenses,
    usdRate: USD_RATE,
    todayDate: TODAY,
    resolvedCandidate: resolvedByOrdinal.chosenOption,
  });
  assert.equal(Boolean(directFollowUp.necesitaAclaracion), false, 'Must NEVER repeat clarification after resolving option 1');
  assert.equal(directFollowUp.encontrado, true);
}
assert.equal(getPendingClarification(chatTestB), undefined, 'Pending clarification must clear once resolved');

// Also test fuzzy name & ordinal "la segunda"
setPendingClarification(chatTestB, {
  intencionOriginal: 'consulta_insumo',
  preguntaTexto: '¿Margarina 1KG o Mavesa?',
  originalQuestion: '¿Cuánto salió?',
  originalIntent: { intencion: 'consulta_insumo', confianza: 'baja' },
  opciones: [
    { id: 'id-1', nombre: 'MARGARINA LA ESTANCIA 1KG', tipo: 'insumo' },
    { id: 'id-2', nombre: 'Margarina Mavesa', tipo: 'insumo' },
  ],
});
const byName = handlePendingClarificationTurn(chatTestB, 'mavesa');
assert.equal(byName.action, 'resolved');
if (byName.action === 'resolved') {
  assert.equal(byName.chosenOption.id, 'id-2');
}

// Test retry exhaustion (2 retries -> lists numbered options + /cancelar) and /cancelar
setPendingClarification(chatTestB, {
  intencionOriginal: 'consulta_insumo',
  preguntaTexto: '¿Cuál leche?',
  originalQuestion: '¿Costo leche?',
  originalIntent: { intencion: 'consulta_insumo', confianza: 'alta' },
  opciones: ambigRes.opcionesAclaracionDetalle!,
});
const r1 = handlePendingClarificationTurn(chatTestB, 'esa');
assert.equal(r1.action, 'retry');
const r2 = handlePendingClarificationTurn(chatTestB, 'hmm');
assert.equal(r2.action, 'exhausted');
if (r2.action === 'exhausted') {
  assert.ok(r2.replyHtml.includes('/cancelar'));
}
const rCancel = handlePendingClarificationTurn(chatTestB, '/cancelar');
assert.equal(rCancel.action, 'cancelled');
assert.equal(getPendingClarification(chatTestB), undefined);

// Criterion c): "¿Cuál fue el costo de la leche?" with ONLY ONE milk family (even 2 pack sizes) -> direct answer, NO clarification
const singleFamilyMilkExpenses: ExpenseItem[] = [
  makeExpense({
    id: 'lm-1',
    nombre: 'Leche Entera 1L',
    proveedor: 'SATURNO',
    cantidad: 1,
    unidad: 'L',
    pesoOContenido: '1 L',
    costoUSD: 1.4,
    costoBs: 1.4 * USD_RATE,
    fecha: '2026-12-12',
  }),
  makeExpense({
    id: 'lm-2',
    nombre: 'Leche Entera 900ml',
    proveedor: 'MARAPLUS',
    cantidad: 1,
    unidad: 'ml',
    pesoOContenido: '900 ml',
    costoUSD: 1.25,
    costoBs: 1.25 * USD_RATE,
    fecha: '2026-12-08',
  }),
];
const singleMilkRes = analyzeIngredientQuery({
  question: '¿Cuál fue el costo de la leche?',
  intent: { intencion: 'consulta_insumo', producto: 'leche', confianza: 'alta' },
  expenses: singleFamilyMilkExpenses,
  usdRate: USD_RATE,
  todayDate: TODAY,
});
assert.equal(Boolean(singleMilkRes.necesitaAclaracion), false, 'Single milk family must NEVER trigger clarification');
assert.equal(singleMilkRes.encontrado, true);
assert.equal(singleMilkRes.ultimaCompra?.proveedor, 'SATURNO');

// Criterion d): Topic change mid-clarification ("¿cuánto vendí hoy?") -> clears pending state & lets new topic proceed
const chatTestD = 'test-chat-d';
setPendingClarification(chatTestD, {
  intencionOriginal: 'consulta_insumo',
  preguntaTexto: '¿Leche líquida o en polvo?',
  originalQuestion: '¿Cuál fue el costo de la leche?',
  originalIntent: { intencion: 'consulta_insumo', producto: 'leche', confianza: 'alta' },
  opciones: ambigRes.opcionesAclaracionDetalle!,
});
const topicChangeRes = handlePendingClarificationTurn(chatTestD, '¿cuánto vendí hoy?');
assert.equal(topicChangeRes.action, 'topic_changed');
assert.equal(getPendingClarification(chatTestD), undefined, 'Topic change must clear pending clarification state');

// 6. B9 Regression Checks: Native Function Calling + B1.3 Deterministic First-Line + sin_registro + B6 Retry
// 6a) Schema contract: max 6 active tools & zero JSON.parse in serverTelegramAdvisorIntents.ts
assert.equal(ADVISOR_TOOL_DECLARATIONS.length, 6, 'Must declare exactly 6 active advisor tools');
assert.deepEqual(
  ADVISOR_TOOL_DECLARATIONS.map((t) => t.name),
  ['get_recipe_cost', 'compare_prices', 'check_purchase', 'get_business_stats', 'business_analysis', 'save_quote']
);
const intentsSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/utils/serverTelegramAdvisorIntents.ts'),
  'utf8'
);
assert.equal(
  /JSON\.parse\s*\(/.test(intentsSource),
  false,
  'Intent engine must NOT use JSON.parse (migrated to native Function Calling)'
);

// 6b) B1.3 Deterministic first-line resolves crisp queries without calling Gemini,
//     and returns null on nuanced/ambiguous queries so Function Calling handles them
const detAzucar = detectAdvisorIntentDeterministic({
  message: '¿Dónde compro el azúcar?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detAzucar?.intencion, 'consulta_insumo');
assert.equal(detAzucar?.resolutionSource, 'deterministic');

const detPina12 = detectAdvisorIntentDeterministic({
  message: question12,
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detPina12?.intencion, 'costo_receta');
assert.equal(detPina12?.cantidad, 12);

const detAmbiguous = detectAdvisorIntentDeterministic({
  message: '¿Cuánto me sale?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detAmbiguous, null, 'Ambiguous query without subject must delegate to Function Calling');

const detSaveQuote = detectAdvisorIntentDeterministic({
  message: 'Guarda esa cotización de torta de piña',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detSaveQuote, null, 'Explicit quote save must delegate to native save_quote tool');

// If deterministic resolves, Gemini override is NOT invoked at all
let geminiCalledCount = 0;
const detFastResult = await detectAdvisorIntentWithGemini({
  message: '¿Dónde compro el azúcar?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
  expenses: azucarExpenses,
  _generateContentOverride: async () => {
    geminiCalledCount += 1;
    return {} as GenerateContentResponse;
  },
});
assert.equal(geminiCalledCount, 0, 'B1.3 deterministic hit must skip Gemini Function Calling');
assert.equal(detFastResult.intencion, 'consulta_insumo');

// 6c) Direct execution of all 6 native tools in code using live Firebase-shaped data
const sampleSales: Sale[] = [
  {
    id: 'sale-1',
    fecha: TODAY,
    cliente: 'María',
    nombreProducto: pinaRecipe.nombre,
    cantidad: 1,
    descripcion: 'Pedido de prueba',
    delivery: false,
    precioUnitario: 25 * USD_RATE,
    totalVenta: 25 * USD_RATE,
    totalVentaUSD: 25,
    tasaCambio: USD_RATE,
    reabastecimientoPorcentaje: 0.4,
    reabastecimientoBs: 10 * USD_RATE,
    pagoMamaPorcentaje: 0.15,
    pagoMamaBs: 3.75 * USD_RATE,
    luzGasPorcentaje: 0.05,
    luzGasBs: 1.25 * USD_RATE,
    gananciaLimpiaPorcentaje: 0.4,
    gananciaLimpiaBs: 10 * USD_RATE,
    metodoPago: 'pagomovil',
    createdAt: Date.now(),
  },
];

// Tool 1: get_recipe_cost
const fcRecipeRes = await detectAdvisorIntentWithGemini({
  message: '¿En cuánto me salen 12 porciones de piña?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
  expenses: azucarExpenses,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  forceToolCalling: true,
  _generateContentOverride: async () =>
    ({
      functionCalls: [
        {
          id: 'call-1',
          name: 'get_recipe_cost',
          args: { receta: 'torta de piña', pedazos: 12 },
        },
      ],
    } as unknown as GenerateContentResponse),
});
assert.equal(fcRecipeRes.intencion, 'costo_receta');
assert.equal(fcRecipeRes.resolutionSource, 'function_calling');
assert.equal(fcRecipeRes.precomputed?.recipeCost?.cortesPedazos.find((c) => c.pedazos === 12)?.costoPedazoUSD, webProjection12.costoPorUnidadUSD);

// Tool 2: compare_prices
const fcCompareRes = await executeAdvisorToolCall(
  'compare_prices',
  { insumo: 'azúcar' },
  {
    message: 'donde consigo mejor precio del azúcar?',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: azucarExpenses,
    usdRate: USD_RATE,
    todayDate: TODAY,
  }
);
assert.equal(fcCompareRes.status, 'ok');
assert.equal(fcCompareRes.intent.precomputed?.ingredientQuery?.rankingProveedores[0]?.proveedor, 'SATURNO');

// Tool 3: check_purchase
const fcCheckRes = await executeAdvisorToolCall(
  'check_purchase',
  { producto: 'azúcar', precio: 0.65, cantidad: 1, unidad: 'kg' },
  {
    message: 'vi el azúcar en 0.65$ el kilo, la llevo?',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: azucarExpenses,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
  }
);
assert.equal(fcCheckRes.status, 'ok');
assert.equal(fcCheckRes.intent.precomputed?.purchaseEval?.veredicto, 'COMPRAR');

// Tool 4: get_business_stats
const fcStatsRes = await executeAdvisorToolCall(
  'get_business_stats',
  { metrica: 'ventas_hoy' },
  {
    message: 'resumen de ventas de hoy',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: azucarExpenses,
    sales: sampleSales,
    debts: [],
    debtsSynced: true,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
    todayDate: TODAY,
  }
);
assert.equal(fcStatsRes.status, 'ok');
assert.equal(fcStatsRes.intent.precomputed?.businessStats?.ventasHoy.totalUSD, 25);

// Tool 5: business_analysis
const fcAnalysisRes = await executeAdvisorToolCall(
  'business_analysis',
  { tipo: 'rentabilidad_productos' },
  {
    message: 'dime qué producto me conviene empujar por margen',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: azucarExpenses,
    sales: sampleSales,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
    todayDate: TODAY,
  }
);
assert.equal(fcAnalysisRes.status, 'ok');
assert.ok((fcAnalysisRes.intent.precomputed?.businessAnalysis?.rankingRentabilidad.length || 0) > 0);

// Tool 6: save_quote (computes real Firebase prices & sets autoSaveQuote when owner asks to save)
const fcQuoteRes = await executeAdvisorToolCall(
  'save_quote',
  {
    receta: pinaRecipe.nombre,
    adicionales: ['nevado'],
    items: [{ nombre: 'azúcar', cantidad: 500, unidad: 'g' }],
  },
  {
    message: 'Guarda esta cotización de torta de piña con 500g de azúcar y nevado',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: azucarExpenses,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
  }
);
assert.equal(fcQuoteRes.status, 'ok');
assert.equal(fcQuoteRes.intent.precomputed?.autoSaveQuote, true);
assert.ok((fcQuoteRes.intent.precomputed?.orderBudget?.resumenTotales.costoTotalCalculadoUSD || 0) > 0);

// 6d) Doubtful args -> returns "sin_registro" to model via functionResponse
//     Unrelated flavor ("pistacho") returns 0 close recipe suggestions (zero-reassignment rule);
//     when inline buttons exist, numbered list is stripped from message text.
let turnCalls = 0;
let receivedSinRegistroStatus = false;
const sinRegistroFlow = await detectAdvisorIntentWithGemini({
  message: '¿Cuánto me cuesta hacer una torta de pistacho?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
  expenses: azucarExpenses,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  forceToolCalling: true,
  _generateContentOverride: async (req) => {
    turnCalls += 1;
    if (turnCalls === 1) {
      return {
        functionCalls: [{ id: 'call-sr-1', name: 'get_recipe_cost', args: { receta: 'torta de pistacho' } }],
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { id: 'call-sr-1', name: 'get_recipe_cost', args: { receta: 'torta de pistacho' } } }],
            },
          },
        ],
      } as unknown as GenerateContentResponse;
    }
    const contentsArr = Array.isArray(req.contents) ? req.contents : [];
    const fnRespPart = (contentsArr[2] as any)?.parts?.[0]?.functionResponse;
    if (fnRespPart?.response?.status === 'sin_registro') {
      receivedSinRegistroStatus = true;
    }
    return {
      text: 'No encontré "torta de pistacho" en tu Recetario ni en el Catálogo.',
    } as unknown as GenerateContentResponse;
  },
});
assert.equal(turnCalls, 2, 'sin_registro must execute a Turn-2 functionResponse round-trip');
assert.equal(receivedSinRegistroStatus, true, 'Model must receive status: "sin_registro" in functionResponse');
assert.equal(sinRegistroFlow.confianza, 'baja');
assert.equal(
  sinRegistroFlow.precomputed?.clarificationOptions?.length || 0,
  0,
  'Unrelated flavor "pistacho" must NOT suggest unrelated recipes like Tres Leches'
);

// 6e) B6 Timeout + Single Retry: primary fails -> retry with gemini-3.5-flash-lite succeeds
let retryAttemptedModel = '';
const b6RetryRes = await detectAdvisorIntentWithGemini({
  message: 'revisame cuánto he vendido esta semana',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
  expenses: azucarExpenses,
  sales: sampleSales,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  todayDate: TODAY,
  forceToolCalling: true,
  _generateContentOverride: async (req) => {
    if (req.model === 'gemini-4-hydrogen') {
      throw new Error('intent-primary timeout after 5000ms');
    }
    retryAttemptedModel = req.model;
    return {
      functionCalls: [{ id: 'call-retry', name: 'get_business_stats', args: { metrica: 'ventas_semana' } }],
    } as unknown as GenerateContentResponse;
  },
});
assert.equal(retryAttemptedModel, 'gemini-3.5-flash-lite');
assert.equal(b6RetryRes.intencion, 'consultar_dato');
assert.equal(b6RetryRes.precomputed?.businessStats?.ventasSemana.totalUSD, 25);

// 7. Regression Suite: Ajustes de presupuesto del asesor (botones + tamaños + cifras correctas)
// 7a) Bug "¿en cuánto las vendo?" + priority resolution ("VAINILLA (Torta Grande)" over "PREPARACIÓN: Nevado para Torta")
const vanillaVendoMsg = 'torta de vainilla de 1 kilo con nevado, ¿en cuánto las vendo?';
const detVanillaVendo = detectAdvisorIntentDeterministic({
  message: vanillaVendoMsg,
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.ok(detVanillaVendo, 'Expected deterministic intent for cake budget with question phrase');
assert.equal(detVanillaVendo?.intencion, 'presupuesto_pedido');
assert.equal(detVanillaVendo?.receta, 'VAINILLA (Torta Grande)');
assert.ok(
  detVanillaVendo?.adicionales?.some((a) => /nevado/i.test(a)),
  'Nevado must be parsed as add-on rather than primary recipe'
);

const vanillaBudget = computeOrderBudgetFromFirebase({
  question: vanillaVendoMsg,
  intent: detVanillaVendo!,
  recipes,
  expenses: INITIAL_EXPENSES,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(vanillaBudget.modo, 'existing_recipe');
assert.equal(vanillaBudget.recetaBaseNombre, 'VAINILLA (Torta Grande)');
assert.ok(vanillaBudget.adicionales.some((a) => /nevado/i.test(a.nombre)));
assert.equal(
  vanillaBudget.ingredientes.some((i) => /cu[aá]nto|vendo/i.test(i.nombreSolicitado)),
  false,
  'Question clause "¿en cuánto las vendo?" must NEVER appear as an ingredient'
);
assert.equal(
  vanillaBudget.faltantes.some((f) => /cu[aá]nto|vendo/i.test(f)),
  false,
  'Question clause "¿en cuánto las vendo?" must NEVER appear in faltantes'
);
assert.ok(
  vanillaBudget.escalaDescripcion?.includes('Receta base: 1 tanda (12 porciones) → pediste 1 kilo (≈12 porciones) → factor 1,00'),
  `Expected explicit scaling formula, got: ${vanillaBudget.escalaDescripcion}`
);

const vanillaHtml = formatOrderBudgetDeterministicHtml(vanillaBudget);
assert.ok(vanillaHtml.includes('MO: sin configurar — mírala en el Recetario'));
assert.ok(vanillaHtml.includes('× 1,00 ='));
assert.ok(vanillaHtml.includes('Ingredientes (×1,00)'));

// Sole preparation query DOES still match PREPARATION recipe
const detNevadoSolo = detectAdvisorIntentDeterministic({
  message: '¿cuánto cuesta el nevado solo?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detNevadoSolo?.receta, 'PREPARACIÓN: Nevado para Torta');

// Custom ingredients with unmatched gibberish marks "no_identificado" with $0 (never summed)
const customGibberishBudget = computeOrderBudgetFromFirebase({
  question: 'presupuesto personalizado: lleva 500g de azúcar y xyzinventado',
  intent: {
    intencion: 'presupuesto_pedido',
    ingredientes: [
      { nombre: 'azúcar', cantidad: 500, unidad: 'g' },
      { nombre: 'xyzinventado' },
    ],
    confianza: 'alta',
  },
  recipes,
  expenses: INITIAL_EXPENSES,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(customGibberishBudget.modo, 'custom_ingredients');
const noIdRow = customGibberishBudget.ingredientes.find((i) => /xyzinventado/i.test(i.nombreSolicitado));
assert.equal(noIdRow?.estado, 'no_identificado');
assert.equal(noIdRow?.costoUSD, 0);

// 7b) Follow-up "¿y con crema pastelera?" + Packaging 50 piezas ($0.40) + >20% absurd packaging guard ($20)
const followUpCremaMsg = '¿y con crema pastelera?';
const followUpStateVanilla = {
  lastIntent: 'presupuesto_pedido',
  lastReceta: 'VAINILLA (Torta Grande)',
  lastTamano: '1 kilo',
  lastUnidad: '1 kilo',
  lastAdicionales: ['Nevado'],
};
const detFollowUpCrema = detectAdvisorIntentDeterministic({
  message: followUpCremaMsg,
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
  followUpState: followUpStateVanilla,
});
assert.equal(detFollowUpCrema?.intencion, 'presupuesto_pedido');
assert.equal(detFollowUpCrema?.receta, 'VAINILLA (Torta Grande)');
assert.equal(detFollowUpCrema?.unidad, '1 kilo');

const fcFollowUpOutcome = await executeAdvisorToolCall(
  'save_quote',
  { adicionales: ['crema pastelera'] },
  {
    message: followUpCremaMsg,
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: INITIAL_EXPENSES,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
    followUpState: followUpStateVanilla,
  }
);
assert.equal(fcFollowUpOutcome.status, 'ok');
const cremaBudget = fcFollowUpOutcome.intent.precomputed?.orderBudget;
assert.ok(cremaBudget, 'Expected follow-up orderBudget');
assert.equal(cremaBudget!.recetaBaseNombre, 'VAINILLA (Torta Grande)');
assert.equal(cremaBudget!.factorEscala, 1);
assert.ok(cremaBudget!.adicionales.some((a) => /crema pastelera/i.test(a.nombre)));
assert.equal(cremaBudget!.desgloseRecetaBase?.empaqueUSD, 0.4, 'Packaging base must be $0.40 (not $20)');
assert.ok((cremaBudget!.resumenTotales.gananciaCatalogoUSD || 0) > 0, 'Catalog profit must be positive');

// Verify analyzeExpenseUnitCost on pack of 50 piezas = $20.00 -> $0.40/unidad
const packUnitAnalysis = analyzeExpenseUnitCost(
  makeExpense({
    nombre: 'Bases de Torta Cartón Dorado 24cm',
    cantidad: 1,
    unidad: 'paquete',
    pesoOContenido: '50 piezas',
    costoUSD: 20,
    costoBs: 20 * USD_RATE,
  })
);
assert.ok(packUnitAnalysis, 'Expected non-null unit cost analysis');
assert.equal(packUnitAnalysis.baseUnit, 'unidad');
assert.equal(Number(packUnitAnalysis.unitReferenceCostUSD.toFixed(2)), 0.4);

// Synthetic $20 packaging > 20% of materia prima must trigger empaqueRevisar warning and be excluded
const vanillaBase = recipes.find((r) => r.nombre === 'VAINILLA (Torta Grande)')!;
const vanillaAbsurdPack: Recipe = {
  ...vanillaBase,
  ingredientes: vanillaBase.ingredientes.map((ing) =>
    /bases de torta|carton/i.test(ing.nombreInsumo)
      ? { ...ing, costoTotalUSD: 20, costoUnitarioUSD: 20 }
      : ing
  ),
};
const absurdPackExpenses = INITIAL_EXPENSES.map((e) =>
  /bases de torta|carton/i.test(e.nombre)
    ? { ...e, pesoOContenido: undefined, unidad: 'unidad', cantidad: 1, costoUSD: 20 }
    : e
);
const absurdBudget = computeOrderBudgetFromFirebase({
  question: 'torta de vainilla de 1 kilo',
  intent: { intencion: 'presupuesto_pedido', receta: 'VAINILLA (Torta Grande)', unidad: '1 kilo', confianza: 'alta' },
  recipes: recipes.map((r) => (r.id === vanillaBase.id ? vanillaAbsurdPack : r)),
  expenses: absurdPackExpenses,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(absurdBudget.desgloseRecetaBase?.empaqueRevisar, true);
assert.equal(absurdBudget.desgloseRecetaBase?.empaqueUSD, 0, '$20 un-divided packaging (>20% MP) must NOT be summed');
const absurdHtml = formatOrderBudgetDeterministicHtml(absurdBudget);
assert.ok(absurdHtml.includes('revisar dato de empaque'));

// 7c) 1:1 parity with recipeCostEngine.ts + linear scaling (1/4 kilo, medio kilo, 1 kilo)
const recalcAllEngine = recalculateAllRecipes(recipes, INITIAL_EXPENSES, EUR_RATE);
const vanillaEngineRecalc = recalcAllEngine.find((r) => r.nombre === 'VAINILLA (Torta Grande)')!;
const vanillaEngineEscandallo = computeRecipeEscandalloSummary({
  ingredientes: vanillaEngineRecalc.ingredientes,
  precioVentaUSD: vanillaEngineRecalc.precioVentaUSD,
  rendimientoPorciones: vanillaEngineRecalc.rendimientoPorciones || 12,
  serviciosPorcentaje: vanillaEngineRecalc.serviciosPorcentaje ?? 15,
  manoObraUSD: vanillaEngineRecalc.manoObraUSD || 0,
  tasaCambio: USD_RATE,
});

for (const [sizeMsg, expectedFactor] of [
  ['torta de vainilla de 1/4 kilo', 0.25],
  ['torta de vainilla de medio kilo', 0.5],
  ['torta de vainilla de 1 kilo', 1],
] as const) {
  const scaledBudget = computeOrderBudgetFromFirebase({
    question: sizeMsg,
    intent: { intencion: 'presupuesto_pedido', receta: 'VAINILLA (Torta Grande)', confianza: 'alta' },
    recipes,
    expenses: INITIAL_EXPENSES,
    catalog: DEFAULT_CATALOG,
    addOns: INITIAL_ADDONS,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
  });
  assert.equal(scaledBudget.factorEscala, expectedFactor, `Factor mismatch for ${sizeMsg}`);
  assert.equal(
    scaledBudget.desgloseRecetaBase?.materiaPrimaUSD,
    Number((vanillaEngineEscandallo.subtotalMateriaPrimaUSD * expectedFactor).toFixed(2)),
    `MP parity mismatch for ${sizeMsg}`
  );
  assert.equal(
    scaledBudget.desgloseRecetaBase?.empaqueUSD,
    Number((vanillaEngineEscandallo.costoEmpaqueUSD * expectedFactor).toFixed(2)),
    `Empaque parity mismatch for ${sizeMsg}`
  );
  assert.equal(
    scaledBudget.desgloseRecetaBase?.serviciosUSD,
    Number((vanillaEngineEscandallo.costoServiciosUSD * expectedFactor).toFixed(2)),
    `Servicios parity mismatch for ${sizeMsg}`
  );
}

const halfKiloBudget = computeOrderBudgetFromFirebase({
  question: 'torta de vainilla de medio kilo',
  intent: { intencion: 'presupuesto_pedido', receta: 'VAINILLA (Torta Grande)', confianza: 'alta' },
  recipes,
  expenses: INITIAL_EXPENSES,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.ok(
  halfKiloBudget.escalaDescripcion?.includes('Receta base: 1 tanda (12 porciones) → pediste medio kilo (≈6 porciones) → factor 0,50')
);
const halfKiloHtml = formatOrderBudgetDeterministicHtml(halfKiloBudget);
assert.ok(halfKiloHtml.includes('Materia prima: $'));

// 7d) Inline buttons (`clar:<chatId>:<idx>`) + unrecognized size clarification (typed & callback button parity)
const giantOutcome = await executeAdvisorToolCall(
  'save_quote',
  { receta: 'VAINILLA (Torta Grande)', tamano: 'gigante' },
  {
    message: 'presupuesto torta de vainilla gigante extra',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: INITIAL_EXPENSES,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
  }
);
assert.equal(giantOutcome.status, 'ambiguo');
assert.equal(giantOutcome.intent.precomputed?.orderBudget?.necesitaAclaracionTamano, true);
assert.equal(giantOutcome.clarificationOptions?.length, 3);

const sizeKeyboard = buildClarificationInlineKeyboard(123456, buildCanonicalSizeClarificationOptions());
assert.ok(sizeKeyboard && sizeKeyboard.inline_keyboard.length === 3);
for (let i = 0; i < 3; i += 1) {
  const cbData = sizeKeyboard!.inline_keyboard[i][0].callback_data;
  assert.equal(cbData, `clar:123456:${i}`);
  assert.ok(Buffer.byteLength(cbData, 'utf8') <= 64);
}

// Parity: resolving via typed "2" vs simulated callback button `idx = 1` (`String(1 + 1)`)
for (const inputText of ['2', String(1 + 1)]) {
  const clarChatId = `test-size-clar-${inputText}`;
  clearPendingClarification(clarChatId);
  setPendingClarification(clarChatId, {
    intencionOriginal: 'presupuesto_pedido',
    preguntaTexto: '¿Qué tamaño deseas?',
    originalQuestion: 'presupuesto torta de vainilla gigante extra',
    originalIntent: { intencion: 'presupuesto_pedido', receta: 'VAINILLA (Torta Grande)', confianza: 'alta' },
    opciones: buildCanonicalSizeClarificationOptions(),
  });
  const clarRes = handlePendingClarificationTurn(clarChatId, inputText);
  assert.equal(clarRes.action, 'resolved');
  if (clarRes.action === 'resolved') {
    const dispatch = buildResolvedClarificationDispatch(clarRes);
    const resolvedBudget = computeOrderBudgetFromFirebase({
      question: dispatch.question,
      intent: dispatch.intent,
      recipes,
      expenses: INITIAL_EXPENSES,
      catalog: DEFAULT_CATALOG,
      addOns: INITIAL_ADDONS,
      usdRate: USD_RATE,
      eurRate: EUR_RATE,
    });
    assert.equal(resolvedBudget.factorEscala, 0.5, 'Size option 2 / idx=1 must resolve to 1/2 kilo (factor 0.50)');
    assert.equal(resolvedBudget.necesitaAclaracionTamano, false);
  }
}

// ════════════════════════════════════════════════════════════════════════════
// 8. TAREA: Separación estricta de fuentes (Recetario = Costos, Catálogo = Venta)
// ════════════════════════════════════════════════════════════════════════════

// (a) Costos / presupuesto / escalado -> SIEMPRE del Recetario (ficha técnica + motor recipeCostEngine)
const vanillaCostRes = computeRecipeCostBreakdown({
  question: '¿Cuánto me cuesta la torta de vainilla?',
  intent: { intencion: 'costo_receta', receta: 'VAINILLA (Torta Grande)', confianza: 'alta' },
  recipes,
  expenses: INITIAL_EXPENSES,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  catalog: DEFAULT_CATALOG,
});
assert.equal(vanillaCostRes.encontrada, true);
assert.equal(vanillaCostRes.recetaNombre, 'VAINILLA (Torta Grande)');
assert.equal(vanillaCostRes.costos?.materiaPrimaUSD, vanillaEngineEscandallo.subtotalMateriaPrimaUSD);
assert.equal(vanillaCostRes.costos?.empaqueUSD, 0.4, 'Packaging must be $0.40 unit cost from recipe (not $20 whole expense)');
assert.equal(vanillaCostRes.costos?.costoTotalUSD, vanillaEngineEscandallo.costoTotalProduccionUSD);

const vanillaCostHtml = formatRecipeCostDeterministicHtml(vanillaCostRes);
assert.ok(
  vanillaCostHtml.includes('(costo según Recetario: VAINILLA (Torta Grande))'),
  'Must cite "(costo según Recetario: VAINILLA (Torta Grande))"'
);
assert.ok(
  vanillaCostHtml.includes('(precio según Catálogo: $14'),
  'Must cite "(precio según Catálogo: $14)"'
);

// (b) "¿A cuánto se vende?" / "¿En cuánto la vendo?" -> precio del Catálogo
const askSellingIntent = detectAdvisorIntentDeterministic({
  message: '¿En cuánto vendo la torta de vainilla grande?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.ok(askSellingIntent, 'Must detect intent deterministically');
assert.equal(askSellingIntent?.intencion, 'presupuesto_pedido');
assert.equal(askSellingIntent?.receta, 'VAINILLA (Torta Grande)');

const vanillaSellingBudget = computeOrderBudgetFromFirebase({
  question: '¿En cuánto vendo la torta de vainilla grande?',
  intent: askSellingIntent!,
  recipes,
  expenses: INITIAL_EXPENSES,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(vanillaSellingBudget.modo, 'existing_recipe');
assert.equal(vanillaSellingBudget.precioCatalogoBaseUSD, 14, 'Catalog base price must be $14 from DEFAULT_CATALOG');
const vanillaBudgetHtml = formatOrderBudgetDeterministicHtml(vanillaSellingBudget);
assert.ok(
  vanillaBudgetHtml.includes('(precio según Catálogo: $14'),
  'Budget HTML must cite "(precio según Catálogo: $14)"'
);
assert.ok(
  vanillaBudgetHtml.includes('(costo según Recetario: VAINILLA (Torta Grande)'),
  'Budget HTML must cite "(costo según Recetario: ...)"'
);

// (c) Producto del Catálogo sin receta en el Recetario:
// Da solo precio de venta y declara: "no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?"
// NUNCA usa el margen global como si fuera costo.
const marmoleadaCatalogItem = DEFAULT_CATALOG.find((c) => /marmoleada/i.test(c.nombre))!;
assert.ok(marmoleadaCatalogItem, 'Expected Marmoleada in catalog');
assert.ok(
  !recipes.some((r) => r.catalogProductId === marmoleadaCatalogItem.id || /marmoleada/i.test(r.nombre)),
  'Marmoleada must NOT have a recipe in Recetario for this unmapped test'
);

// c.1) Vía costo_receta
const marmoleadaCostRes = computeRecipeCostBreakdown({
  question: '¿Cuánto me cuesta la torta marmoleada?',
  intent: { intencion: 'costo_receta', receta: 'MARMOLEADA (Torta entera)', confianza: 'alta' },
  recipes,
  expenses: INITIAL_EXPENSES,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  catalog: DEFAULT_CATALOG,
});
assert.equal(marmoleadaCostRes.encontrada, false);
assert.equal(marmoleadaCostRes.soloEnCatalogo, true);
assert.equal(marmoleadaCostRes.catalogoPrecioVentaUSD, marmoleadaCatalogItem.precioSugeridoUSD);
assert.equal(marmoleadaCostRes.costos, undefined, 'Must NEVER compute or invent costs for catalog item without recipe');

const marmoleadaCostHtml = formatRecipeCostDeterministicHtml(marmoleadaCostRes);
assert.ok(
  marmoleadaCostHtml.includes('no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?'),
  'Must include exact prompt declaration for unmapped catalog item'
);
assert.ok(
  marmoleadaCostHtml.includes(`(precio según Catálogo: $${marmoleadaCatalogItem.precioSugeridoUSD}`),
  'Must cite price from Catálogo'
);
assert.ok(!marmoleadaCostHtml.includes('Costo total producción:'), 'Must NOT invent a production cost');

// c.2) Vía presupuesto_pedido
const marmoleadaBudget = computeOrderBudgetFromFirebase({
  question: 'presupuesto para una torta marmoleada',
  intent: { intencion: 'presupuesto_pedido', receta: 'MARMOLEADA (Torta entera)', confianza: 'alta' },
  recipes,
  expenses: INITIAL_EXPENSES,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(marmoleadaBudget.modo, 'solo_en_catalogo');
assert.equal(marmoleadaBudget.soloEnCatalogo, true);
assert.equal(marmoleadaBudget.catalogoPrecioUSD, marmoleadaCatalogItem.precioSugeridoUSD);
assert.equal(marmoleadaBudget.resumenTotales.costoTotalCalculadoUSD, 0, 'Zero cost calculated for unmapped catalog item');

const marmoleadaBudgetHtml = formatOrderBudgetDeterministicHtml(marmoleadaBudget);
assert.ok(
  marmoleadaBudgetHtml.includes('no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?'),
  'Budget HTML must include exact prompt declaration'
);
assert.ok(
  marmoleadaBudgetHtml.includes(`(precio según Catálogo: $${marmoleadaCatalogItem.precioSugeridoUSD}`),
  'Budget HTML must cite price from Catálogo'
);

// c.3) Function calling get_recipe_cost for unmapped catalog item returns status ok with solo_en_catalogo (no misleading clarification)
const fcUnmappedOutcome = await executeAdvisorToolCall(
  'get_recipe_cost',
  { receta: 'marmoleada' },
  {
    message: 'cuanto me cuesta hacer la marmoleada',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: INITIAL_EXPENSES,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
  }
);
assert.equal(fcUnmappedOutcome.status, 'ok');
assert.equal(fcUnmappedOutcome.modelPayload?.status, 'solo_en_catalogo');
assert.ok(
  typeof fcUnmappedOutcome.modelPayload?.mensaje === 'string' &&
    fcUnmappedOutcome.modelPayload.mensaje.includes(
      'no tiene receta en el Recetario, así que no puedo decirte su costo real. ¿Quieres agregarle la receta?'
    )
);

// (d) Verificación cruzada: paridad 1:1 entre bot y tarjeta/ficha de Recetario
const pinaRecipeCheck = recipes.find((r) => r.nombre === 'PIÑA (Torta Grande)')!;
const pinaEscandallo = computeRecipeEscandalloSummary({
  ingredientes: pinaRecipeCheck.ingredientes,
  precioVentaUSD: pinaRecipeCheck.precioVentaUSD,
  rendimientoPorciones: pinaRecipeCheck.rendimientoPorciones || 12,
  serviciosPorcentaje: pinaRecipeCheck.serviciosPorcentaje ?? 15,
  manoObraUSD: pinaRecipeCheck.manoObraUSD || 0,
  tasaCambio: USD_RATE,
});
const pinaCostRes = computeRecipeCostBreakdown({
  question: 'costo torta de pina',
  intent: { intencion: 'costo_receta', receta: 'PIÑA (Torta Grande)', confianza: 'alta' },
  recipes,
  expenses: INITIAL_EXPENSES,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  catalog: DEFAULT_CATALOG,
});
assert.equal(pinaCostRes.costos?.costoTotalUSD, pinaEscandallo.costoTotalProduccionUSD, 'PIÑA cost must match 1:1');
assert.equal(pinaCostRes.costos?.materiaPrimaUSD, pinaEscandallo.subtotalMateriaPrimaUSD, 'PIÑA MP must match 1:1');
assert.equal(pinaCostRes.costos?.empaqueUSD, pinaEscandallo.costoEmpaqueUSD, 'PIÑA packaging must match 1:1');

// ---------------------------------------------------------------------------
// 10. Fix precio unitario de insumos comprados en múltiples unidades (NUNCA usar costoCompraUSD total)
// ---------------------------------------------------------------------------
console.log('10. Probando normalización de insumos comprados en múltiples unidades...');

// (a) VAINILLA (Torta Grande): con expenses completos y SIN exp-2 en expenses -> empaque SIEMPRE $0.40 (nunca $20)
const vainillaSeed = INITIAL_RECIPES.find((r) => r.id === 'rec-vainilla-grande')!;
const vainillaWithExpenses = recalculateRecipeCosts(vainillaSeed, INITIAL_EXPENSES, EUR_RATE);
const vainillaWithoutExpenses = recalculateRecipeCosts(vainillaSeed, [], EUR_RATE);

assert.equal(vainillaWithExpenses.costoEmpaqueUSD, 0.4, 'VAINILLA packaging with expenses must be $0.40');
assert.equal(vainillaWithoutExpenses.costoEmpaqueUSD, 0.4, 'VAINILLA packaging without expenses must stay $0.40 (NEVER $20.00)');
assert.equal(vainillaWithoutExpenses.costoTotalProduccionUSD, 4.99, 'VAINILLA total without expenses must stay $4.99 (NEVER $24.59)');
assert.ok(vainillaWithoutExpenses.margenGananciaPorcentaje > 60, `VAINILLA margin must stay healthy (+64%), got ${vainillaWithoutExpenses.margenGananciaPorcentaje}%`);

// Proyección de moldes para VAINILLA debe usar $0.40 de empaque base ($1.60 en 1 kilo, nunca $80)
const vainillaMolds = computeMoldProjections({
  subtotalMateriaPrimaUSD: vainillaWithoutExpenses.subtotalMateriaPrimaUSD || 0,
  costoEmpaqueUSD: vainillaWithoutExpenses.costoEmpaqueUSD || 0,
  serviciosPorcentaje: vainillaWithoutExpenses.serviciosPorcentaje ?? 0,
  manoObraUSD: vainillaWithoutExpenses.manoObraUSD ?? 0,
  precioVentaUSD: vainillaWithoutExpenses.precioVentaUSD || 14,
  pesoFinalGramos: vainillaWithoutExpenses.pesoFinalGramos || 0,
  tasaCambio: EUR_RATE,
});
assert.equal(vainillaMolds.find((m) => m.moldKey === '1kg')?.empaqueUSD, 1.6, '1kg mold packaging must be $1.60');

// Bot breakdown & get_recipe_cost con VAINILLA sin exp-2 en expenses -> costoRefUSD = 0.4 (NUNCA 20)
const vainillaBotRes = computeRecipeCostBreakdown({
  question: '¿Cuánto cuesta hacer la torta de vainilla grande?',
  intent: { intencion: 'costo_receta', receta: 'VAINILLA (Torta Grande)', confianza: 'alta' },
  recipes: [vainillaSeed],
  expenses: [],
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  catalog: DEFAULT_CATALOG,
});
assert.equal(vainillaBotRes.costos?.empaqueUSD, 0.4);
assert.equal(vainillaBotRes.costos?.costoTotalUSD, 4.99);
const vainillaBaseIng = vainillaBotRes.ingredientesCompletos?.find((i) =>
  i.nombre.includes('Bases de Torta')
);
assert.equal(vainillaBaseIng?.costoRefUSD, 0.4, 'Bot ingredient reference cost must be $0.40, never $20.00');
assert.equal(vainillaBaseIng?.unidadRef, 'unidad');
assert.equal(vainillaBaseIng?.costoUSD, 0.4);

const vainillaToolOutcome = await executeAdvisorToolCall(
  'get_recipe_cost',
  { receta: 'VAINILLA (Torta Grande)' },
  {
    message: 'cuanto cuesta la vainilla grande',
    recipes: [vainillaSeed],
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: [],
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
  }
);
assert.equal(vainillaToolOutcome.status, 'ok');
assert.equal(vainillaToolOutcome.modelPayload?.costoTotalUSD, 4.99);

// (b) TORTA FRÍA DE FRESA (Domo $1.52) sin cambios, y manuales preservados tal cual
const tortaFriaSeed = INITIAL_RECIPES.find((r) => r.id === 'rec-torta-fria-fresa')!;
const tortaFriaRecalc = recalculateRecipeCosts(tortaFriaSeed, [], EUR_RATE);
assert.equal(tortaFriaRecalc.costoEmpaqueUSD, 1.52, 'Domo $1.52 must remain $1.52');
const manualEggsInVainilla = vainillaWithoutExpenses.ingredientes.find((i) => i.id === 'ing-v3')!;
assert.equal(manualEggsInVainilla.origenPrecio, 'manual');
assert.equal(manualEggsInVainilla.costoTotalUSD, 0.9, 'Manual ingredient cost must be preserved as-is');

// (c) Compras en pack (nuez 2 paquetes, cartón de 30 huevos, g vs kg)
const nuezPackExpense = makeExpense({
  id: 'exp-nuez-2p',
  nombre: 'Nuez pelada',
  cantidad: 2,
  unidad: 'paquetes',
  pesoOContenido: '2 paquetes',
  costoUSD: 6.0,
  costoBs: 6.0 * USD_RATE,
  tasaDolar: USD_RATE,
});
const nuezAnalysis = analyzeExpenseUnitCost(nuezPackExpense);
assert.ok(nuezAnalysis, 'analyzeExpenseUnitCost must parse 2 paquetes of Nuez');
assert.equal(nuezAnalysis.unitReferenceCostUSD, 3.0, 'Nuez 2 paquetes at $6 must be $3.00/u');

const cartonHuevosExpense = makeExpense({
  id: 'exp-huevos-30u',
  nombre: 'Huevos blancos',
  cantidad: 1,
  unidad: 'carton30',
  pesoOContenido: 'cartón de 30 huevos',
  costoUSD: 4.5,
  costoBs: 4.5 * USD_RATE,
  tasaDolar: USD_RATE,
});
const huevosAnalysis = analyzeExpenseUnitCost(cartonHuevosExpense);
assert.ok(huevosAnalysis);
assert.equal(huevosAnalysis.unitReferenceCostUSD, 0.15, 'Cartón 30 huevos at $4.50 must be $0.15/u');

// Saved multi-unit purchase-linked ingredients WITHOUT matching expense in array
const packRecipe: Recipe = {
  id: 'rec-pack-test',
  nombre: 'TORTA DE NUEZ TEST',
  tipo: 'grande',
  rendimientoPorciones: 12,
  precioVentaUSD: 18,
  ingredientes: [
    {
      id: 'ing-pack-nuez',
      nombreInsumo: 'Nuez',
      categoriaItem: 'materia_prima',
      cantidadConsumo: 1,
      unidadConsumo: 'unidad',
      cantidadCompraReferencia: 2,
      unidadCompraReferencia: 'paquetes',
      costoCompraUSD: 6.0,
      costoUnitarioBaseUSD: 0, // Incluso si faltara costoUnitarioBaseUSD, debe dividir 6 / 2 = $3
      costoTotalUSD: 3.0,
      costoTotalBs: 3000,
      origenPrecio: 'menor_precio',
    },
    {
      id: 'ing-pack-harina-2kg',
      nombreInsumo: 'Harina especial',
      categoriaItem: 'materia_prima',
      cantidadConsumo: 500,
      unidadConsumo: 'g',
      cantidadCompraReferencia: 2,
      unidadCompraReferencia: 'kg',
      costoCompraUSD: 4.0,
      costoUnitarioBaseUSD: 0, // 4 / 2000 g = $0.002/g ($2/kg) -> 500g = $1.00
      costoTotalUSD: 1.0,
      costoTotalBs: 1000,
      origenPrecio: 'menor_precio',
    },
  ],
  costoTotalProduccionUSD: 4.0,
  costoTotalProduccionBs: 4000,
  costoPorPorcionUSD: 0.33,
  costoPorPorcionBs: 333,
  margenGananciaPorcentaje: 77.8,
  gananciaEstimadaUSD: 14.0,
  createdAt: Date.now(),
  updatedAt: Date.now(),
};
const packRecalc = recalculateRecipeCosts(packRecipe, [], EUR_RATE);
assert.equal(packRecalc.ingredientes[0].costoTotalUSD, 3.0, 'Nuez 2 paquetes -> $3.00 c/u');
assert.equal(packRecalc.ingredientes[0].costoCompraUSD, 3.0, 'Normalized ref cost for Nuez must be $3.00');
assert.equal(packRecalc.ingredientes[1].costoTotalUSD, 1.0, '500g from 2kg ($4) -> $1.00');
assert.equal(packRecalc.ingredientes[1].costoCompraUSD, 2.0, 'Normalized ref cost for Harina must be $2.00/kg');

// TORTA TRES LECHES eggs (cantidadCompraReferencia: 30, costoCompraUSD: 4.25) recalculated with empty expenses
const tresLechesSeed = INITIAL_RECIPES.find((r) => r.id === 'rec-torta-tres-leches')!;
const tresLechesRecalc = recalculateRecipeCosts(tresLechesSeed, [], EUR_RATE);
assert.equal(
  Number((tresLechesRecalc.ingredientes.find((i) => i.id === 'ing-tl-1')?.costoTotalUSD || 0).toFixed(2)),
  0.85,
  '6 eggs from $4.25 carton must stay $0.85 (never $25.50)'
);
assert.equal(
  getNormalizedIngredientUnitRef(tresLechesSeed.ingredientes.find((i) => i.id === 'ing-tl-1')!).unitReferenceCostUSD,
  0.141667,
  'Normalized unit cost for Tres Leches eggs must be $0.141667/u'
);

// ---------------------------------------------------------------------------
// 11. TAREA: Fix resolución producto-primero + formato limpio sin duplicar opciones
// ---------------------------------------------------------------------------
console.log('11. Probando resolución producto-primero y aclaraciones sin listas repetidas...');

// (a) "¿Cuánto cuesta la VAINILLA Torta Pequeña?" -> Catálogo $8, sin receta (NUNCA Tres Leches ni pregunta de tamaño)
const detVainillaPeq = detectAdvisorIntentDeterministic({
  message: '¿Cuánto cuesta la VAINILLA Torta Pequeña?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.ok(detVainillaPeq, 'Must resolve VAINILLA Torta Pequeña deterministically');
assert.equal(detVainillaPeq?.receta, 'VAINILLA (Torta Pequeña)');
assert.equal(detVainillaPeq?.unidad, undefined, 'Must NOT interpret "pequeña" as recipe size prompt when catalog item matches');

const vainillaPeqCostRes = computeRecipeCostBreakdown({
  question: '¿Cuánto cuesta la VAINILLA Torta Pequeña?',
  intent: detVainillaPeq!,
  recipes,
  expenses: INITIAL_EXPENSES,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  catalog: DEFAULT_CATALOG,
});
assert.equal(vainillaPeqCostRes.encontrada, false);
assert.equal(vainillaPeqCostRes.soloEnCatalogo, true);
assert.equal(vainillaPeqCostRes.catalogoProductoNombre, 'VAINILLA (Torta Pequeña)');
assert.equal(vainillaPeqCostRes.catalogoPrecioVentaUSD, 8);

const vainillaPeqHtml = formatRecipeCostDeterministicHtml(vainillaPeqCostRes);
assert.ok(vainillaPeqHtml.includes('$8,00') || vainillaPeqHtml.includes('$8'));
assert.ok(vainillaPeqHtml.includes('no tiene receta en el Recetario'));
assert.equal(/tres\s+leches/i.test(vainillaPeqHtml), false, 'Must NEVER mention Tres Leches');

// Presupuesto route for VAINILLA Torta Pequeña -> also solo_en_catalogo without size question
const vainillaPeqBudget = computeOrderBudgetFromFirebase({
  question: 'Presupuesto de VAINILLA Torta Pequeña',
  intent: { intencion: 'presupuesto_pedido', receta: 'VAINILLA (Torta Pequeña)', confianza: 'alta' },
  recipes,
  expenses: INITIAL_EXPENSES,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(vainillaPeqBudget.modo, 'solo_en_catalogo');
assert.equal(vainillaPeqBudget.catalogoPrecioUSD, 8);
assert.equal(Boolean(vainillaPeqBudget.necesitaAclaracionTamano), false, 'Must NOT ask for size on catalog-only item');

// Even if Gemini FC hallucinates wrong receta ("TORTA TRES LECHES") or grande variant for "VAINILLA Torta Pequeña", code overrides to catalog_only
for (const badArgs of [
  { receta: 'TORTA TRES LECHES', tamano: 'pequena' },
  { receta: 'VAINILLA (Torta Grande)', tamano: 'pequena' },
  { receta: 'VAINILLA (Torta Pequeña)' },
]) {
  const fcVainillaPeq = await executeAdvisorToolCall('get_recipe_cost', badArgs, {
    message: '¿Cuánto cuesta la VAINILLA Torta Pequeña?',
    recipes,
    addOns: INITIAL_ADDONS,
    catalog: DEFAULT_CATALOG,
    expenses: INITIAL_EXPENSES,
    usdRate: USD_RATE,
    eurRate: EUR_RATE,
  });
  assert.equal(fcVainillaPeq.status, 'ok');
  assert.equal(fcVainillaPeq.modelPayload?.status, 'solo_en_catalogo');
  assert.equal(fcVainillaPeq.modelPayload?.producto, 'VAINILLA (Torta Pequeña)');
  assert.equal(fcVainillaPeq.modelPayload?.precioVentaUSD, 8);
  assert.equal(fcVainillaPeq.intent.precomputed?.recipeCost?.soloEnCatalogo, true);
}

// (b) "Presupuesto de tres leches de medio kilo" -> receta correcta + factor por tamaño (0.50)
const detTresLechesHalf = detectAdvisorIntentDeterministic({
  message: 'Presupuesto de tres leches de medio kilo',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.ok(detTresLechesHalf);
assert.equal(detTresLechesHalf?.intencion, 'presupuesto_pedido');
assert.equal(detTresLechesHalf?.receta, 'TORTA TRES LECHES 🥛 (Completa)');
assert.equal(detTresLechesHalf?.unidad, 'medio kilo');

const tresLechesHalfBudget = computeOrderBudgetFromFirebase({
  question: 'Presupuesto de tres leches de medio kilo',
  intent: detTresLechesHalf!,
  recipes,
  expenses: INITIAL_EXPENSES,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(tresLechesHalfBudget.modo, 'existing_recipe');
assert.equal(tresLechesHalfBudget.recetaBaseNombre, 'TORTA TRES LECHES 🥛 (Completa)');
assert.equal(tresLechesHalfBudget.factorEscala, 0.5);
assert.ok(
  tresLechesHalfBudget.escalaDescripcion?.includes('Receta base: 1 tanda (12 porciones) → pediste medio kilo (≈6 porciones) → factor 0,50'),
  `Unexpected scaling formula: ${tresLechesHalfBudget.escalaDescripcion}`
);

// (c) Toda aclaración con botones NO repite opciones numeradas en el texto
const sizeClarTextWithButtons = formatNumberedClarificationHtml(
  buildCanonicalSizeClarificationOptions(),
  '🤔 ¿Qué tamaño quieres para VAINILLA (Torta Grande)?'
);
assert.equal(/^\s*1\./m.test(sizeClarTextWithButtons), false, 'Button-backed size clarification must NOT repeat 1. in text');
assert.ok(!ambigRes.preguntaAclaracion?.includes('1.'), 'Button-backed milk clarification must NOT repeat 1. in text');

// Turn-2 Gemini tool clarification returning numbered options gets stripped automatically when buttons exist
let buttonTurnCalls = 0;
const strippedButtonFlow = await detectAdvisorIntentWithGemini({
  message: 'presupuesto torta de vainilla gigante',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
  expenses: INITIAL_EXPENSES,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
  forceToolCalling: true,
  _generateContentOverride: async () => {
    buttonTurnCalls += 1;
    if (buttonTurnCalls === 1) {
      return {
        functionCalls: [{ id: 'call-sz-1', name: 'get_recipe_cost', args: { receta: 'VAINILLA (Torta Grande)', tamano: 'gigante' } }],
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { id: 'call-sz-1', name: 'get_recipe_cost', args: { receta: 'VAINILLA (Torta Grande)', tamano: 'gigante' } } }],
            },
          },
        ],
      } as unknown as GenerateContentResponse;
    }
    return {
      text: '🤔 ¿Qué tamaño quieres para VAINILLA (Torta Grande)?\n1. 1/4 kilo\n2. 1/2 kilo / medio kilo\n3. 1 kilo',
    } as unknown as GenerateContentResponse;
  },
});
assert.equal(strippedButtonFlow.confianza, 'baja');
assert.equal((strippedButtonFlow.precomputed?.clarificationOptions?.length || 0), 3);
assert.equal(
  /^\s*\d+\./m.test(strippedButtonFlow.preguntaAclaracion || ''),
  false,
  'Numbered lines must be stripped when inline clarification buttons exist'
);

// (d) Ningún fuzzy match a recetas/catálogo sin tokens distintivos en común con lo pedido
assert.equal(
  matchExistingRecipeForBudget('torta de pistacho', '¿Cuánto cuesta la torta de pistacho?', recipes, INITIAL_ADDONS, DEFAULT_CATALOG),
  null
);
assert.equal(
  matchExistingRecipeForBudget('TORTA TRES LECHES', '¿Cuánto cuesta la torta de pistacho?', recipes, INITIAL_ADDONS, DEFAULT_CATALOG),
  null
);
assert.deepEqual(collectCloseRecipeCandidates('torta de pistacho', recipes), []);
assert.equal(findBestCatalogMatch('torta de pistacho', DEFAULT_CATALOG), null);
assert.equal(findBestCatalogMatch('torta pequeña', DEFAULT_CATALOG), null);

// ---------------------------------------------------------------------------
// 12. Presupuesto multi-sección con medidas naturales ("Torta Beso de Ángel")
// ---------------------------------------------------------------------------
console.log('12. Probando presupuesto multi-sección con medidas naturales (Torta Beso de Ángel)...');

const besoAngelExpenses: ExpenseItem[] = [
  ...INITIAL_EXPENSES,
  makeExpense({
    id: 'ba-leche-catatumbo',
    nombre: 'Leche en Polvo Catatumbo',
    cantidad: 1,
    unidad: 'paquete',
    pesoOContenido: '380 g',
    costoUSD: 3.25,
    costoBs: 3.25 * USD_RATE,
  }),
  makeExpense({
    id: 'ba-leche-cond-tigo',
    nombre: 'Leche Condensada Tigo Azucarada',
    cantidad: 2,
    unidad: 'unidades',
    pesoOContenido: '380g',
    costoUSD: 3.62,
    costoBs: 3.62 * USD_RATE,
  }),
  makeExpense({
    id: 'ba-maizina',
    nombre: 'Maizina Detallada',
    cantidad: 2,
    unidad: 'paquete',
    pesoOContenido: '250 g',
    costoUSD: 2.32,
    costoBs: 2.32 * USD_RATE,
  }),
];

const besoAngelMsg = `ok sacame el presupuesto de esta torta beso de angel con las medidas que te dire la taza de leche es leche liquida catatumbo ya sabes las medidas:
Sácame el presupuesto para hacer esta torta de beso de ángel
Bizcocho
3 huevos
240g de azucar
240g de harina
2 Taza de leche

Para mojar el bizcocho
200g de leche condensada
3 tazas de leche

Quesillo
Lata de leche condensada
6 huevos
250ml de leche
1 taza de azúcar
Una cucharada de vainilla
2 cucharadas de ron
Media cucharadita de maicena

Nevado
120g de claras
240 de azúcar`;

const detBeso = detectAdvisorIntentDeterministic({
  message: besoAngelMsg,
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.ok(detBeso, 'Multi-section custom cake prompt must resolve deterministically');
assert.equal(detBeso?.intencion, 'presupuesto_pedido');
assert.equal(detBeso?.receta, 'Torta Beso de Angel');
assert.equal(detBeso?.adicionales, undefined, 'Section header Nevado must not inject addon-2');
assert.equal(detBeso?.unidad, undefined, 'Ingredient weights must not hijack cake size');
assert.equal(detBeso?.ingredientes?.length, 15, 'All 15 custom ingredients must be extracted cleanly');

const besoBudget = computeOrderBudgetFromFirebase({
  question: besoAngelMsg,
  intent: detBeso!,
  recipes,
  expenses: besoAngelExpenses,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(besoBudget.modo, 'custom_ingredients');
assert.equal(besoBudget.recetaBaseNombre, undefined, 'Must NOT hijack to VAINILLA or TRES LECHES');
assert.equal(besoBudget.adicionales.length, 0);

const lataRow = besoBudget.ingredientes.find((i) => i.nombreSolicitado === 'leche condensada' && i.cantidad === 1);
assert.equal(lataRow?.estado, 'calculado', 'Lata de leche condensada must convert using 380g tin weight');
assert.equal(lataRow?.costoUSD, 1.81);

const leche2TazasRow = besoBudget.ingredientes.find((i) => i.nombreSolicitado === 'leche' && i.cantidad === 2);
assert.equal(leche2TazasRow?.estado, 'calculado', '2 Taza de leche must resolve as reconstituted liquid Catatumbo milk');
assert.equal(leche2TazasRow?.costoUSD, 0.39, '2 tazas (480ml) reconstituted Catatumbo must be $0.39, not dry powder');

const maicenaRow = besoBudget.ingredientes.find((i) => i.nombreSolicitado === 'maicena');
assert.equal(maicenaRow?.estado, 'calculado', 'Media cucharadita de maicena must match Maizina Detallada');
assert.equal(maicenaRow?.cantidad, 0.5);
assert.equal(maicenaRow?.costoUSD, 0.01);

const clarasRow = besoBudget.ingredientes.find((i) => i.nombreSolicitado === 'claras');
assert.equal(clarasRow?.estado, 'falta_precio', 'Claras without direct expense must remain unpriced ($0)');
assert.equal(clarasRow?.costoUSD, 0);

const azucarNevadoRow = besoBudget.ingredientes.filter((i) => /az[uú]car/.test(i.nombreSolicitado)).pop();
assert.equal(azucarNevadoRow?.unidad, 'g', '240 de azúcar without explicit unit must infer g');
assert.equal(azucarNevadoRow?.costoUSD, 0.22);

// ---------------------------------------------------------------------------
// 13. Comando /presupuesto + pegado directo sin palabra "presupuesto" + secciones en HTML
// ---------------------------------------------------------------------------
console.log('13. Probando comando /presupuesto y detección automática de listas de ingredientes...');

const testActiveAddOnNames = INITIAL_ADDONS.filter((a) => a.activo).map((a) => a.nombre);

// (a) Guía /presupuesto y /ayuda actualizadas
const budgetGuideHtml = buildBudgetCommandGuideHtml();
assert.ok(budgetGuideHtml.includes('/presupuesto Torta de vainilla'), 'Budget guide must include single-line example');
assert.ok(budgetGuideHtml.includes('/presupuesto Torta Beso de Ángel'), 'Budget guide must include multi-line template');
assert.ok(buildAdvisorInternalHelpHtml(123, 'Canelia').includes('/presupuesto'), '/ayuda must mention /presupuesto');

// (b) Pegado directo SIN la palabra "presupuesto" ni comando "/" + nota aclaratoria al final
const rawPasteWithoutKeyword = `Torta Beso de Ángel
Bizcocho
3 huevos
240g de azucar
240g de harina
2 tazas de leche

Para mojar el bizcocho
200g de leche condensada
3 tazas de leche

Quesillo
Lata de leche condensada
6 huevos
250ml de leche
1 taza de azúcar
Una cucharada de vainilla
2 cucharadas de ron
Media cucharadita de maicena

Nevado
120g de claras
240 de azúcar

La taza de leche es leche líquida Catatumbo`;

assert.equal(
  classifyTelegramMessageIntent(rawPasteWithoutKeyword, testActiveAddOnNames, false),
  'query',
  'Raw multi-line recipe paste WITHOUT "presupuesto" must classify as query (not expense)'
);

const detRawPaste = detectAdvisorIntentDeterministic({
  message: rawPasteWithoutKeyword,
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.ok(detRawPaste, 'Raw multi-line recipe paste must resolve deterministically');
assert.equal(detRawPaste?.intencion, 'presupuesto_pedido');
assert.equal(detRawPaste?.receta, 'Torta Beso de Angel');
assert.equal(detRawPaste?.ingredientes?.length, 15, 'Clarification line at bottom must NOT become a missing ingredient');

const rawPasteBudget = computeOrderBudgetFromFirebase({
  question: rawPasteWithoutKeyword,
  intent: detRawPaste!,
  recipes,
  expenses: besoAngelExpenses,
  catalog: DEFAULT_CATALOG,
  addOns: INITIAL_ADDONS,
  usdRate: USD_RATE,
  eurRate: EUR_RATE,
});
assert.equal(rawPasteBudget.modo, 'custom_ingredients');
assert.ok(
  !rawPasteBudget.ingredientes.some((i) => /taza de leche es/i.test(i.nombreSolicitado)),
  'Clarification line must not appear in budget rows'
);
assert.equal(
  rawPasteBudget.ingredientes.find((i) => i.nombreSolicitado === 'leche' && i.cantidad === 2)?.costoUSD,
  0.39,
  'Bottom clarification line must still switch leche to Catatumbo ($0.39 for 2 cups)'
);

// (c) Agrupación por secciones en el HTML determinista de Telegram
const rawPasteHtml = formatOrderBudgetDeterministicHtml(rawPasteBudget);
assert.ok(rawPasteHtml.includes('<b>Bizcocho</b>'), 'Telegram HTML must render Bizcocho section header');
assert.ok(rawPasteHtml.includes('<b>Para mojar el bizcocho</b>'), 'Telegram HTML must render Para mojar section header');
assert.ok(rawPasteHtml.includes('<b>Quesillo</b>'), 'Telegram HTML must render Quesillo section header');
assert.ok(rawPasteHtml.includes('<b>Nevado</b>'), 'Telegram HTML must render Nevado section header');

// (d) Comando /presupuesto con título simple o lista de ingredientes
assert.equal(
  classifyTelegramMessageIntent('/presupuesto\nTorta Beso de Ángel\nBizcocho\n3 huevos\n240g azúcar', testActiveAddOnNames, false),
  'query'
);
const detShortSlashBudget = detectAdvisorIntentDeterministic({
  message: 'Presupuesto: Torta de vainilla 1 kilo con nevado',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detShortSlashBudget?.intencion, 'presupuesto_pedido');
assert.equal(detShortSlashBudget?.receta, 'VAINILLA (Torta Grande)');

// (e) Guard anti-falso positivo: gastos reales multi-línea con dinero SIGUEN siendo 'expense'
assert.equal(
  classifyTelegramMessageIntent(
    'Gasté 4500 Bs en Saturno:\n2kg harina\n30 huevos\n1kg azúcar',
    testActiveAddOnNames,
    false
  ),
  'expense',
  'Multi-line expense with Bs amount must STILL classify as expense'
);
assert.equal(
  classifyTelegramMessageIntent(
    'Factura:\n2kg harina $3\n30 huevos $5',
    testActiveAddOnNames,
    false
  ),
  'expense',
  'Multi-line receipt with $ prices must STILL classify as expense'
);

console.log('✅ All 65+ regression checks (including /presupuesto & raw recipe paste) passed!');

// ---------------------------------------------------------------------------
// 14. Confirmación interactiva de ventas en Telegram (Ejecutar / Cancelar)
// ---------------------------------------------------------------------------
console.log('14. Probando vista previa y botones de confirmación de venta en Telegram...');

const samplePendingSale: Sale = {
  id: 'telegram-999001',
  fecha: TODAY,
  nombreProducto: 'VAINILLA (Torta Grande)',
  cantidad: 1,
  cliente: 'María Pérez',
  descripcion: 'Con nevado blanco',
  delivery: true,
  deliveryCosto: 0,
  precioUnitario: 14 * USD_RATE,
  totalVenta: 16 * USD_RATE,
  tasaCambio: USD_RATE,
  totalVentaUSD: 16,
  reabastecimientoPorcentaje: 40,
  reabastecimientoBs: 6.4 * USD_RATE,
  pagoMamaPorcentaje: 20,
  pagoMamaBs: 3.2 * USD_RATE,
  luzGasPorcentaje: 10,
  luzGasBs: 1.6 * USD_RATE,
  gananciaLimpiaPorcentaje: 30,
  gananciaLimpiaBs: 4.8 * USD_RATE,
  metodoPago: 'pagomovil',
  createdAt: Date.now(),
  items: [
    {
      id: 'item-1',
      nombre: 'VAINILLA (Torta Grande)',
      cantidad: 1,
      precioUnitarioUSD: 14,
      precioUnitarioBs: 14 * USD_RATE,
      subtotalBs: 16 * USD_RATE,
      addOns: [{ id: 'addon-2', nombre: 'Nevado', costoBs: 500, precioBs: 2 * USD_RATE }],
    },
  ],
};

const salePreviewHtml = formatTelegramSaleDraftPreviewHtml(samplePendingSale, false);
assert.ok(salePreviewHtml.includes('Vista Previa de Venta'), 'Preview must clearly indicate pending confirmation');
assert.ok(salePreviewHtml.includes('María Pérez'), 'Preview must show client');
assert.ok(salePreviewHtml.includes('VAINILLA (Torta Grande)'), 'Preview must show product');
assert.ok(salePreviewHtml.includes('Nevado'), 'Preview must show add-on');
assert.ok(salePreviewHtml.includes('Pago Móvil'), 'Preview must show payment method');
assert.ok(salePreviewHtml.includes('$16.00 USD'), 'Preview must show USD total');

const saleKb = buildSaleDraftKeyboard('sale_abc123');
assert.equal(saleKb.inline_keyboard.length, 1);
assert.equal(saleKb.inline_keyboard[0][0].text, '✅ Ejecutar venta');
assert.equal(saleKb.inline_keyboard[0][0].callback_data, 'sc:sale_abc123');
assert.equal(saleKb.inline_keyboard[0][1].text, '❌ Cancelar venta');
assert.equal(saleKb.inline_keyboard[0][1].callback_data, 'sx:sale_abc123');

const saleFinalHtml = formatTelegramConfirmation(samplePendingSale, false);
assert.ok(saleFinalHtml.includes('¡Pedido Registrado con Éxito en Canelia!'));

console.log('✅ All 70+ regression checks (including Telegram sale confirmation buttons) passed!');

// ---------------------------------------------------------------------------
// 15. Comando /anotar y detección por palabra "en <Proveedor>"
// ---------------------------------------------------------------------------
console.log('15. Probando /anotar, guía y detección "en Saturno/Rivas/Familia/Maraplus"...');

assert.equal(isPriceWatchTelegramMessage('/anotar en Saturno', { isPhotoCaption: true }), true);
assert.equal(isPriceWatchTelegramMessage('/anotar_producto en Rivas', { isPhotoCaption: true }), true);
assert.equal(isPriceWatchTelegramMessage('anotar en Familia', { isPhotoCaption: true }), true);
assert.equal(isPriceWatchTelegramMessage('anotar en Maraplus', { isPhotoCaption: true }), true);
assert.equal(classifyTelegramMessageIntent('/anotar en Maraplus mantequilla 500g a 350 Bs', testActiveAddOnNames, false), 'query');
assert.equal(classifyTelegramMessageIntent('/anotar_producto en Familia leche condensada 395g a $2.50', testActiveAddOnNames, false), 'query');

assert.equal(extractSupplierFallbackFromObservedText('/anotar en Saturno', [], true), 'Saturno');
assert.equal(extractSupplierFallbackFromObservedText('/anotar_producto en Rivas', [], true), 'Rivas');
assert.equal(extractSupplierFallbackFromObservedText('anotar en Familia', [], true), 'Familia');
assert.equal(extractSupplierFallbackFromObservedText('en Maraplus', ['Saturno', 'Rivas'], true), 'Maraplus');
assert.equal(
  extractSupplierFallbackFromObservedText('/anotar en Maraplus mantequilla 500g a 350 Bs', ['Saturno', 'Rivas'], false),
  'Maraplus',
  'Must stop supplier extraction cleanly before product words like mantequilla'
);
assert.equal(
  cleanProductHintForObserved('/anotar mantequilla 500g a $2.50 en Maraplus', 'Maraplus'),
  'mantequilla 500g'
);

const detAnotarRivas = detectAdvisorIntentDeterministic({
  message: '/anotar en Rivas: harina 1kg a 150 Bs',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detAnotarRivas?.intencion, 'anotar_precio_proveedor');
assert.equal(detAnotarRivas?.proveedorOferta, 'Rivas');
assert.equal(detAnotarRivas?.producto, 'harina 1kg');
assert.equal(detAnotarRivas?.precioOferta, 150);
assert.equal(detAnotarRivas?.monedaOferta, 'Bs');

const obsMaraplus = await evaluateAndBuildObservedPrice({
  question: '/anotar en Maraplus mantequilla 500g a $2.50',
  intent: { intencion: 'anotar_precio_proveedor', confianza: 'alta' },
  expenses: INITIAL_EXPENSES,
  observedPrices: [],
  suppliers: [{ id: 'sup-saturno', nombre: 'Saturno', createdAt: Date.now() }],
  usdRate: USD_RATE,
});
assert.equal(obsMaraplus.ok, true);
assert.equal(obsMaraplus.entry?.proveedor, 'Maraplus');
assert.equal(obsMaraplus.entry?.esCompraReal, false);
assert.equal(obsMaraplus.entry?.precioUSD, 2.5);

const obsSaturnoKnown = await evaluateAndBuildObservedPrice({
  question: '/anotar_producto leche condensada 395g en Saturno a 280 Bs',
  intent: { intencion: 'anotar_precio_proveedor', confianza: 'alta' },
  expenses: INITIAL_EXPENSES,
  observedPrices: [],
  suppliers: [{ id: 'sup-saturno', nombre: 'Saturno', createdAt: Date.now() }],
  usdRate: USD_RATE,
});
assert.equal(obsSaturnoKnown.ok, true);
assert.equal(obsSaturnoKnown.entry?.proveedor, 'Saturno');
assert.equal(obsSaturnoKnown.entry?.proveedorId, 'sup-saturno');
assert.equal(obsSaturnoKnown.entry?.esCompraReal, false);

const annotateGuideHtml = buildAnnotateCommandGuideHtml();
assert.ok(annotateGuideHtml.includes('/anotar en Saturno'));
assert.ok(annotateGuideHtml.includes('en Maraplus'));
const updatedHelpHtml = buildAdvisorInternalHelpHtml('123', 'Canelia');
assert.ok(updatedHelpHtml.includes('/anotar'));

console.log('✅ All 80+ regression checks (including /anotar and supplier word matching) passed!');

// ---------------------------------------------------------------------------
// 16. Moneda en imágenes y textos: REF = USD y Bs ÷ BCV = USD
// ---------------------------------------------------------------------------
console.log('16. Probando conversión REF = USD y Bs ÷ BCV = USD...');

assert.equal(normalizeObservedCurrencyTag('REF'), 'USD');
assert.equal(normalizeObservedCurrencyTag('Ref.'), 'USD');
assert.equal(normalizeObservedCurrencyTag('R.'), 'USD');
assert.equal(normalizeObservedCurrencyTag('Divisa'), 'USD');
assert.equal(normalizeObservedCurrencyTag('$'), 'USD');
assert.equal(normalizeObservedCurrencyTag('Bs.D'), 'Bs');
assert.equal(normalizeObservedCurrencyTag('Bs.S'), 'Bs');
assert.equal(normalizeObservedCurrencyTag('VES'), 'Bs');

assert.equal(normalizeExpenseCurrencyTag('REF'), 'USD');
assert.equal(normalizeExpenseCurrencyTag('Ref.'), 'USD');
assert.equal(normalizeExpenseCurrencyTag('Bs.D'), 'Bs');
assert.equal(normalizeExpenseCurrencyTag('VES'), 'Bs');

assert.equal(normalizeVeNumericTokens('1.857,10 Bs'), '1857.10 Bs');
assert.equal(normalizeVeNumericTokens('2.500 Bs'), '2500 Bs');
assert.equal(normalizeVeNumericTokens('REF 2,50'), 'REF 2.50');

// (a) Foto con REF (sin "$") => USD directo + equivalente en Bs
const photoRefObs = await evaluateAndBuildObservedPrice({
  question: '/anotar en Saturno',
  intent: { intencion: 'anotar_precio_proveedor', confianza: 'alta' },
  expenses: INITIAL_EXPENSES,
  observedPrices: [],
  suppliers: [{ id: 'sup-saturno', nombre: 'Saturno', createdAt: Date.now() }],
  usdRate: USD_RATE,
  preExtractedPhoto: {
    comercio: 'Saturno',
    items: [
      {
        nombreConMarca: 'Harina de Trigo Robin Hood',
        cantidad: 1,
        unidad: 'paquete',
        capacidad: '1 kg',
        precio: 2.5,
        moneda: 'USD',
        info: 'REF 2,50',
      },
    ],
  },
});
assert.equal(photoRefObs.ok, true);
assert.equal(photoRefObs.monedaDetectada, 'USD');
assert.equal(photoRefObs.entry?.precioUSD, 2.5);
assert.equal(photoRefObs.entry?.precioBs, Math.round(2.5 * USD_RATE * 100) / 100);
const photoRefHtml = formatObservedPriceSavedHtml(photoRefObs);
assert.ok(photoRefHtml.includes('(REF)'), `Expected REF indicator in HTML, got:\n${photoRefHtml}`);

// (b) Foto con Bs => dividido entre tasa BCV = USD
const bsLabelAmount = Number((2 * USD_RATE).toFixed(2));
const photoBsObs = await evaluateAndBuildObservedPrice({
  question: '/anotar en Rivas',
  intent: { intencion: 'anotar_precio_proveedor', confianza: 'alta' },
  expenses: INITIAL_EXPENSES,
  observedPrices: [],
  suppliers: [{ id: 'sup-rivas', nombre: 'Rivas', createdAt: Date.now() }],
  usdRate: USD_RATE,
  preExtractedPhoto: {
    comercio: 'Rivas',
    items: [
      {
        nombreConMarca: 'Azúcar Refinada Montalbán',
        cantidad: 1,
        unidad: 'paquete',
        capacidad: '1 kg',
        precio: bsLabelAmount,
        moneda: 'Bs',
      },
    ],
  },
});
assert.equal(photoBsObs.ok, true);
assert.equal(photoBsObs.monedaDetectada, 'Bs');
assert.equal(photoBsObs.entry?.precioBs, bsLabelAmount);
assert.equal(photoBsObs.entry?.precioUSD, 2);
const photoBsHtml = formatObservedPriceSavedHtml(photoBsObs);
assert.ok(photoBsHtml.includes('÷ BCV'), `Expected Bs ÷ BCV breakdown in HTML, got:\n${photoBsHtml}`);
assert.ok(photoBsHtml.includes('$2,00 USD') || photoBsHtml.includes('$2.00 USD'));

// (c) Texto con prefijo REF y texto con miles venezolanos en Bs
const detTextRef = detectAdvisorIntentDeterministic({
  message: '/anotar en Familia harina 1kg REF 1,80',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detTextRef?.monedaOferta, 'USD');
assert.equal(detTextRef?.precioOferta, 1.8);
assert.equal(detTextRef?.proveedorOferta, 'Familia');
assert.equal(detTextRef?.producto, 'harina 1kg');

const detTextBsMiles = detectAdvisorIntentDeterministic({
  message: '/anotar en Maraplus mantequilla 500g a 1.857,10 Bs',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detTextBsMiles?.monedaOferta, 'Bs');
assert.equal(detTextBsMiles?.precioOferta, 1857.1);
assert.equal(detTextBsMiles?.proveedorOferta, 'Maraplus');
assert.equal(detTextBsMiles?.producto, 'mantequilla 500g');

console.log('✅ All 90+ regression checks (including REF=USD & Bs÷BCV=USD) passed!');

// 17. Historial completo multi-mes y multi-marca ("¿Qué precio tengo de la crema de leche?" + /comparar crema de leche)
console.log('17. Probando búsqueda en historial completo multi-mes para "crema de leche"...');

assert.equal(
  classifyTelegramMessageIntent('¿Qué precio tengo de la crema de leche?', [], false),
  'query'
);
assert.equal(
  classifyTelegramMessageIntent(
    'Busca en el historial completo de la crema de leche en los meses anteriores, qué día la compré y dónde',
    [],
    false
  ),
  'query'
);

const detCremaPrecio = detectAdvisorIntentDeterministic({
  message: '¿Qué precio tengo de la crema de leche?',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detCremaPrecio?.intencion, 'consulta_insumo');
assert.equal(detCremaPrecio?.producto, 'crema de leche');

const detCremaHistorial = detectAdvisorIntentDeterministic({
  message: 'Busca en el historial completo de la crema de leche de meses anteriores',
  recipes,
  addOns: INITIAL_ADDONS,
  catalog: DEFAULT_CATALOG,
});
assert.equal(detCremaHistorial?.intencion, 'consulta_insumo');
assert.equal(detCremaHistorial?.producto, 'crema de leche');

const cremaExpenses: ExpenseItem[] = [
  makeExpense({
    id: 'crema-jul',
    nombre: 'Crema de Leche Puratos 1L',
    proveedor: 'Saturno',
    cantidad: 1,
    unidad: 'L',
    pesoOContenido: '1 L',
    costoUSD: 4.8,
    costoBs: 4.8 * USD_RATE,
    fecha: '2026-07-10',
  }),
  makeExpense({
    id: 'crema-sep',
    nombre: 'Crema de Leche Parmalat 200ml',
    proveedor: 'Rivas',
    cantidad: 1,
    unidad: 'ml',
    pesoOContenido: '200 ml',
    costoUSD: 1.65,
    costoBs: 1.65 * USD_RATE,
    fecha: '2026-09-18',
  }),
  makeExpense({
    id: 'crema-nov',
    nombre: 'Crema de Leche Nestlé 300g',
    proveedor: 'Familia',
    cantidad: 1,
    unidad: 'g',
    pesoOContenido: '300 g',
    costoUSD: 2.9,
    costoBs: 2.9 * USD_RATE,
    fecha: '2026-11-05',
  }),
  makeExpense({
    id: 'crema-dec',
    nombre: 'Crema de Leche Puratos 1L',
    proveedor: 'Saturno',
    cantidad: 1,
    unidad: 'L',
    pesoOContenido: '1 L',
    costoUSD: 5.5,
    costoBs: 5.5 * USD_RATE,
    fecha: '2026-12-18',
  }),
  makeExpense({
    id: 'no-match-leche-cond',
    nombre: 'Leche Condensada Natulac 397g',
    proveedor: 'Saturno',
    cantidad: 1,
    unidad: 'g',
    pesoOContenido: '397 g',
    costoUSD: 2.1,
    costoBs: 2.1 * USD_RATE,
    fecha: '2026-12-19',
  }),
];

const cremaObserved = [
  {
    id: 'obs-crema-maraplus',
    nombre: 'Crema de Leche Puratos 1L',
    productoNormalizado: 'crema de leche puratos 1l',
    proveedor: 'Maraplus',
    cantidad: 1,
    unidad: 'L',
    pesoOContenido: '1 L',
    precioUSD: 5.1,
    precioBs: 5.1 * USD_RATE,
    tasaDolar: USD_RATE,
    fecha: '2026-12-20',
    fuente: 'telegram' as const,
    esCompraReal: false as const,
    createdAt: Date.parse('2026-12-20T12:00:00Z'),
  },
];

const cremaQueryRes = analyzeIngredientQuery({
  question: '¿Qué precio tengo de la crema de leche?',
  intent: detCremaPrecio!,
  expenses: cremaExpenses,
  observedPrices: cremaObserved,
  usdRate: USD_RATE,
  todayDate: '2026-12-25',
});

assert.equal(Boolean(cremaQueryRes.necesitaAclaracion), false, 'Crema de leche multi-brand history must NOT pause for clarification');
assert.equal(cremaQueryRes.encontrado, true);
assert.equal(cremaQueryRes.esConsultaHistorial, true);
assert.equal(cremaQueryRes.incluyoFueraDeVentana, true);
assert.equal(cremaQueryRes.historialCompras?.length, 5, 'Expected all 4 expenses + 1 observed (NOT truncated at 90 days and NOT mixed with Leche Condensada)');
assert.equal(cremaQueryRes.historialCompras?.[0].fechaDDMMYYYY, '20/12/2026');
assert.equal(cremaQueryRes.historialCompras?.[0].fuenteTipo, 'observado');
assert.equal(cremaQueryRes.historialCompras?.[4].fechaDDMMYYYY, '10/07/2026');
assert.equal(cremaQueryRes.historialCompras?.[4].proveedor, 'Saturno');
assert.equal(cremaQueryRes.historialCompras?.[3].fechaDDMMYYYY, '18/09/2026');
assert.equal(cremaQueryRes.historialCompras?.[3].proveedor, 'Rivas');
assert.equal(cremaQueryRes.historialCompras?.[2].fechaDDMMYYYY, '05/11/2026');
assert.equal(cremaQueryRes.historialCompras?.[2].proveedor, 'Familia');

const cremaQueryHtml = formatIngredientQueryHtml(cremaQueryRes);
assert.ok(cremaQueryHtml.includes('10/07/2026'), 'July purchase date missing');
assert.ok(cremaQueryHtml.includes('18/09/2026'), 'September purchase date missing');
assert.ok(cremaQueryHtml.includes('05/11/2026'), 'November purchase date missing');
assert.ok(cremaQueryHtml.includes('18/12/2026'), 'December purchase date missing');
assert.ok(cremaQueryHtml.includes('20/12/2026'), 'December observed date missing');
assert.ok(
  cremaQueryHtml.includes('Saturno') &&
    cremaQueryHtml.includes('Rivas') &&
    cremaQueryHtml.includes('Familia') &&
    cremaQueryHtml.includes('Maraplus'),
  `Expected all suppliers in HTML:\n${cremaQueryHtml}`
);
assert.ok(!/Leche Condensada/i.test(cremaQueryHtml), 'Must NOT leak unrelated Leche Condensada');

// /comparar crema de leche debe mostrar también historial completo con fechas y meses anteriores
const cremaCompRes = analyzeSupplierPriceComparison({
  question: '/comparar crema de leche',
  intent: { intencion: 'comparar_precios', producto: 'crema de leche', confianza: 'alta' },
  expenses: cremaExpenses,
  observedPrices: cremaObserved,
  usdRate: USD_RATE,
});
assert.equal(cremaCompRes.encontrado, true);
assert.equal(cremaCompRes.historialCompleto?.length, 5);
const cremaCompHtml = formatSupplierComparisonHtml(cremaCompRes);
assert.ok(
  cremaCompHtml.includes('10/07/2026') && cremaCompHtml.includes('18/09/2026'),
  `Expected July and September dates in /comparar output:\n${cremaCompHtml}`
);

console.log('✅ All 100+ regression checks (including full multi-month history search) passed!');

// 18. Factura larga (30 artículos) nunca excede el límite de 4096 caracteres de Telegram
console.log('18. Probando límite seguro de Telegram en vista previa de facturas largas...');
const longReceiptExtraction = {
  proveedor: 'Supermercado Saturno',
  fecha: '2026-12-25',
  metodoPago: 'pagomovil',
  monedaFactura: 'Bs' as const,
  items: Array.from({ length: 30 }, (_, idx) => ({
    nombre: `Insumo Repostería Largo Marca Premium Número ${idx + 1} Presentación Especial`,
    cantidad: 2,
    unidad: 'kg',
    pesoOContenido: '1 kg',
    monto: 1850 + idx * 100,
    moneda: 'Bs' as const,
    categoriaInsumo: 'ingredientes' as const,
    tipo: 'reabastecimiento' as const,
    esReposteriaSugerido: true,
    ingredienteSugerido: 'Harina de trigo todo uso',
  })),
};
const longReceiptDraft = buildExpenseDraftFromExtraction({
  chatId: 'test-chat',
  rawInputType: 'photo',
  extraction: longReceiptExtraction,
  tasaDolar: USD_RATE,
  tasaFuente: 'BCV Dólar (hoy)',
  suppliers: [],
  knownIngredients: ['Harina de trigo todo uso'],
});
const longReceiptHtml = formatTelegramExpenseDraftHtml(longReceiptDraft);
assert.ok(
  longReceiptHtml.length <= 4096,
  `Long receipt HTML exceeded Telegram 4096 limit (${longReceiptHtml.length})`
);
assert.ok(longReceiptHtml.includes('Total Seleccionado'));

console.log('✅ All 105+ regression checks (including receipt photo hang protection) passed!');


