export type AssistantRole = 'admin' | 'mama';

export interface AssistantUsersConfig {
  adminChatId?: string;
  adminName?: string;
  mamaChatId?: string;
  mamaName?: string;
  miniAppUrl?: string;
  notifyOnBackgroundFinish?: boolean;
  updatedAt?: number;
}

export interface AssistantSessionUser {
  telegramUserId: string;
  displayName: string;
  role: AssistantRole;
  isTelegramVerified: boolean;
  isPreviewMode?: boolean;
  usdRate: number;
  eurRate: number;
  bcvSource?: string;
  eurSource?: string;
}

export interface AssistantBudgetSectionRow {
  nombre: string;
  cantidad?: number;
  unidad?: string;
  estado: 'calculado' | 'falta_precio' | 'falta_cantidad' | 'unidad_incompatible' | 'no_identificado' | 'derivado';
  insumoEncontrado?: string;
  proveedor?: string;
  fechaCompra?: string;
  precioReferenciaLabel?: string;
  costoUSD: number;
  costoBs: number;
  nota?: string;
}

export interface AssistantBudgetSection {
  titulo: string;
  subtotalUSD: number;
  subtotalBs: number;
  items: AssistantBudgetSectionRow[];
}

export interface AssistantMarginOption {
  pct: number;
  etiqueta: string;
  precioUSD: number;
  precioBs: number;
  gananciaUSD: number;
  gananciaBs: number;
  porPorcionUSD?: number;
  porPorcionBs?: number;
}

export interface AssistantBudgetCardData {
  kind: 'budget';
  titulo: string;
  modo: 'custom_ingredients' | 'existing_recipe' | 'solo_en_catalogo' | 'receta_no_encontrada';
  recetaBaseNombre?: string;
  tamanoLabel?: string;
  factorEscala: number;
  escalaDescripcion?: string;
  porciones?: number;
  tasaDolarBCV: number;
  tasaEuroBCV?: number;
  tasaEuroSource?: string;
  secciones: AssistantBudgetSection[];
  costoMateriaPrimaUSD: number;
  costoMateriaPrimaBs: number;
  empaqueUSD: number;
  manoObraUSD: number;
  serviciosUSD: number;
  costoAdicionalesUSD: number;
  costoTotalOperativoUSD: number;
  costoTotalOperativoBs: number;
  opcionesMargen: AssistantMarginOption[];
  faltantes: string[];
  advertencias: string[];
  whatsappQuoteBase: {
    producto: string;
    tamano?: string;
    notas?: string[];
  };
  catalogoSolo?: {
    nombre: string;
    precioVentaUSD: number;
    precioVentaBs: number;
  };
  overridesAplicados?: Array<{ insumo: string; precioUSD: number; unidad: string; nota?: string }>;
}

export interface AssistantPriceHistoryRow {
  fecha: string;
  fechaDDMMYYYY: string;
  nombre: string;
  presentacion: string;
  proveedor: string;
  precioTotalUSD: number;
  precioTotalBs: number;
  precioUnitUSD?: number;
  precioUnitBs?: number;
  precioEnvaseUSD?: number;
  precioEnvaseBs?: number;
  presentacionLabel?: string;
  esEquivalencia1a1?: boolean;
  sinTamano?: boolean;
  unitTag?: string;
  fuenteTipo: 'compra_real' | 'observado';
}

export interface AssistantFollowUpSuggestion {
  label: string;
  prompt: string;
}

export interface AssistantDisambiguationOption {
  label: string;
  count: number;
  bestPriceLabel?: string;
  prompt: string;
}

export interface AssistantDisambiguationCardData {
  kind: 'disambiguation';
  consultaOriginal: string;
  pregunta: string;
  opciones: AssistantDisambiguationOption[];
}

export interface AssistantPriceHistoryCardData {
  kind: 'price_history';
  productoConsultado: string;
  unidad?: string;
  mejorProveedor?: string;
  mejorPrecioUSD?: number;
  mejorPrecioBs?: number;
  ahorroVsMasCaroPct?: number;
  tasaDolarBCV: number;
  proveedores: Array<{
    proveedor: string;
    productoNombre?: string;
    proveedorNombre?: string;
    unitTag?: string;
    presentacionLabel?: string;
    precioEnvaseUSD?: number;
    precioEnvaseBs?: number;
    cantidadEnvases?: number;
    esEquivalencia1a1?: boolean;
    precioSecundarioLabel?: string;
    totalCompraLabel?: string;
    precioUnitUSD: number;
    precioUnitBs: number;
    ultimaFecha: string;
    fuenteTipo: 'compra_real' | 'observado';
    diferenciaPct: number;
  }>;
  sinTamano?: AssistantPriceHistoryRow[];
  historialCompleto: AssistantPriceHistoryRow[];
  sugerencias?: AssistantFollowUpSuggestion[];
}

export interface MissingPriceChecklistItem {
  id: string;
  nombre: string;
  origen: 'receta' | 'manual';
  recetas: string[];
  nota?: string;
  status: 'pending' | 'resolved';
  resolvedPriceUSD?: number;
  resolvedPriceBs?: number;
  resolvedSize?: string;
  resolvedSupplier?: string;
  resolvedAt?: string;
  createdAt: number;
}

export interface CatalogScalerProduct {
  id: string;
  nombre: string;
  categoria: string;
  baseLabel: string;
  precioBaseUSD: number;
  costoBaseUSD?: number;
  porcionesBase?: number;
  hasRecipe: boolean;
}

export interface AssistantOfferVerdictCardData {
  kind: 'offer_verdict';
  veredicto: 'COMPRAR' | 'EMPATE' | 'NO_CONVIENE' | 'SIN_REFERENCIA';
  producto: string;
  comercioOferta?: string;
  presentacionLabel: string;
  ofertaTotalUSD: number;
  ofertaTotalBs: number;
  ofertaUnitUSD: number;
  ofertaUnitBs: number;
  unidad: string;
  mejorHistorico?: {
    productoNombre: string;
    proveedor: string;
    fecha: string;
    precioUnitUSD: number;
    precioUnitBs: number;
  };
  diferenciaPct?: number;
  recetasAfectadas: string[];
  tasaDolarBCV: number;
}

export interface AssistantFinanceCardData {
  kind: 'finance_summary';
  periodo: string;
  ventasCount: number;
  totalVentasUSD: number;
  totalVentasBs: number;
  gastosCount: number;
  totalGastosUSD: number;
  totalGastosBs: number;
  pilares: Array<{ nombre: string; porcentaje: number; montoUSD: number; montoBs: number }>;
  deudasPendientesCount: number;
  deudasPendientesUSD: number;
  deudasPendientesBs: number;
  topProductos: Array<{ nombre: string; unidades: number; totalUSD: number }>;
  deudasDetalle: Array<{ cliente: string; concepto: string; montoUSD: number; montoBs: number }>;
  tasaDolarBCV: number;
}

export type AssistantCardData =
  | AssistantBudgetCardData
  | AssistantPriceHistoryCardData
  | AssistantDisambiguationCardData
  | AssistantOfferVerdictCardData
  | AssistantFinanceCardData;

export interface EditableDraftExpenseItem {
  id: string;
  nombre: string;
  cantidad: number;
  unidad: string;
  pesoOContenido?: string;
  costoUSD: number;
  costoBs: number;
  selected: boolean;
}

export interface EditableDraftObservedPricePayload {
  nombre: string;
  proveedor: string;
  cantidad: number;
  unidad: string;
  pesoOContenido?: string;
  precioUSD: number;
  precioBs: number;
  monedaOriginal: 'USD' | 'Bs';
  notas?: string;
}

export interface EditableDraftRecipeIngredient {
  id: string;
  seccion?: string;
  nombreInsumo: string;
  cantidadConsumo: number;
  unidadConsumo: string;
  costoTotalUSD: number;
  matchedExpenseId?: string;
  insumoGastoDetalle?: string;
}

export interface EditableDraftRecipePayload {
  nombre: string;
  rendimientoPorciones: number;
  manoObraUSD: number;
  serviciosPorcentaje: number;
  precioVentaUSD: number;
  ingredientes: EditableDraftRecipeIngredient[];
}

export interface EditableDraftCard {
  id: string;
  tipo: 'expense' | 'observed_price' | 'recipe';
  source: 'telegram' | 'miniapp';
  status: 'pending' | 'confirmed' | 'cancelled';
  title: string;
  createdByTelegramId?: string;
  createdByRole?: AssistantRole;
  createdAt: number;
  updatedAt: number;
  fecha: string;
  proveedor?: string;
  tasaDolar: number;
  notas?: string;
  expenseItems?: EditableDraftExpenseItem[];
  observedPrice?: EditableDraftObservedPricePayload;
  recipe?: EditableDraftRecipePayload;
  confirmedSummary?: string;
}

export interface AssistantActiveContext {
  lastRecipeName?: string;
  lastRecipeText?: string;
  lastSizeLabel?: string;
  lastMilkHint?: string;
  ingredientOverrides?: Record<string, { pricePerUnitUSD: number; unit: 'g' | 'kg' | 'ml' | 'l' | 'unidad'; label: string }>;
  lastPackagingUSD?: number;
  lastLaborUSD?: number;
  lastBudgetCard?: AssistantBudgetCardData;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  cards?: AssistantCardData[];
  draftIds?: string[];
  toolsUsed?: string[];
  error?: boolean;
}

export interface AssistantThread {
  id: string;
  ownerTelegramId: string;
  ownerRole: AssistantRole;
  ownerName: string;
  title: string;
  lastMessagePreview: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  activeContext?: AssistantActiveContext;
}

export type AssistantStreamEvent =
  | { type: 'status'; text: string }
  | { type: 'card'; card: AssistantCardData }
  | { type: 'draft'; draft: EditableDraftCard }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: AssistantMessage; thread: AssistantThread }
  | { type: 'error'; error: string };
