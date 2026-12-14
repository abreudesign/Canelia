import assert from 'node:assert/strict';
import { INITIAL_RECIPES } from '../src/data/initialData.js';
import { ExpenseItem, Recipe } from '../src/types.js';
import {
  computePriceScenarioProjections,
  computeRecipeEscandalloSummary,
  recalculateRecipeCosts,
} from '../src/utils/recipeCostEngine.js';
import { classifyTelegramMessageIntent } from '../src/utils/serverTelegramExpenses.js';
import { buildAdvisorContextSnapshot } from '../src/utils/serverTelegramAdvisor.js';
import { computeRecipeCostBreakdown } from '../src/utils/serverTelegramRecipesAdvisor.js';
import {
  analyzeIngredientQuery,
  formatIngredientQueryHtml,
} from '../src/utils/serverTelegramPurchasesAdvisor.js';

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

console.log('✅ All B0 & B4-A regression checks passed!');
