export interface SaleItemAddOn {
  id: string;
  nombre: string;
  costoBs: number;
  precioBs: number;
}

export interface SaleItemDetail {
  id: string;
  catalogId?: string;
  nombre: string;
  cantidad: number;
  precioUnitarioUSD: number;
  precioUnitarioBs: number;
  subtotalBs: number;
  tipo?: 'grande' | 'pequena' | 'porcion' | 'otro';
  addOns?: SaleItemAddOn[];
  // Product-specific cost percentages and calculated funds
  personalizarCostos?: boolean;
  costos?: CostDistributionConfig;
  reabastecimientoBs?: number;
  pagoMamaBs?: number;
  luzGasBs?: number;
  gananciaLimpiaBs?: number;
}

export interface Sale {
  id: string;
  fecha: string; // YYYY-MM-DD
  nombreProducto: string;
  cantidad: number;
  cliente: string;
  telefonoCliente?: string;
  descripcion: string;
  delivery: boolean;
  deliveryCosto?: number;
  precioUnitario: number; // in Bs.
  totalVenta: number; // in Bs.
  tasaCambio: number; // Bs. per USD or Euro
  totalVentaUSD: number; // in USD
  items?: SaleItemDetail[];
  
  // Cost breakdown
  reabastecimientoPorcentaje: number; // e.g. 0.453 (45.3%)
  reabastecimientoBs: number;
  pagoMamaPorcentaje: number; // e.g. 0.118 (11.8%)
  pagoMamaBs: number;
  luzGasPorcentaje: number; // e.g. 0.003 (0.3%)
  luzGasBs: number;
  gananciaLimpiaPorcentaje: number; // e.g. 0.426 (42.6%)
  gananciaLimpiaBs: number;

  metodoPago?: string;
  pagoConUSD?: number;
  vueltoUSD?: number;
  vueltoBs?: number;
  montoEfectivoUSD?: number;
  montoEfectivoBs?: number;
  montoDigitalBs?: number;
  notasPago?: string;
  notas?: string;
  createdAt: number;
}

export interface CostDistributionConfig {
  reabastecimiento: number; // 45.3% -> 0.453
  pagoMama: number; // 11.8% -> 0.118
  luzGas: number; // 0.3% -> 0.003
  gananciaLimpia: number; // 42.6% -> 0.426
  tasaEuro?: number;
  tasaBCV?: number;
}

export interface ProductCatalogItem {
  id: string;
  nombre: string;
  precioSugeridoUSD: number;
  descripcion?: string;
  categoria?: string;
  tipo?: 'grande' | 'pequena' | 'porcion' | 'otro';
  icono?: string;
  // Product-specific margins / cost distribution (if false or undefined, automatically inherits global configuration)
  personalizarCostos?: boolean;
  costos?: CostDistributionConfig;
}

export interface SummaryTotals {
  totalVentasBs: number;
  totalVentasUSD: number;
  totalCantidad: number;
  totalPedidos: number;
  totalReabastecimientoBs: number;
  totalReabastecimientoUSD?: number;
  totalPagoMamaBs: number;
  totalPagoMamaUSD?: number;
  totalLuzGasBs: number;
  totalLuzGasUSD?: number;
  totalGananciaLimpiaBs: number;
  totalGananciaLimpiaUSD?: number;
  totalDeliveryCount: number;
  promedioTicketBs: number;
  margenGananciaPorcentaje: number;
  totalEfectivoUSD: number;
  totalEfectivoBs: number;
  totalDigitalBs: number;
}

export type ViewTab = 'ventas' | 'gastos' | 'recetas' | 'productos' | 'resumen';

export type ConsumptionUnit = 'g' | 'kg' | 'ml' | 'l' | 'unidad' | 'rodaja' | 'cucharada' | 'taza' | 'pizca';
export type PurchaseUnit = 'kg' | 'g' | 'l' | 'ml' | 'unidad' | 'paquete' | 'carton30' | 'bulto';

export interface RecipeIngredient {
  id: string;
  nombreInsumo: string;              // ej. "Azúcar blanca", "Huevos", "Harina de trigo"
  seccion?: string;                  // ej. "Masa" | "Relleno" para separar suavemente secciones en la misma ficha
  categoriaItem?: 'materia_prima' | 'empaque'; // Separa insumos/materia prima de empaque
  matchedExpenseId?: string;         // Referencia al gasto de menor precio detectado
  cantidadConsumo: number;           // ej. 900
  unidadConsumo: ConsumptionUnit;    // ej. "g"
  cantidadCompraReferencia: number;  // ej. 1 (kg) o 30 (huevos)
  unidadCompraReferencia: string;    // ej. 'kg', 'unidades', 'l'
  costoCompraUSD: number;            // ej. $1.15
  costoUnitarioBaseUSD: number;      // ej. $0.00115 por gramo
  costoTotalUSD: number;             // ej. $1.035
  costoTotalBs: number;              // ej. $1.035 * tasa
  origenPrecio: 'menor_precio' | 'manual';
  insumoGastoDetalle?: string;       // ej. "Azúcar blanca 1kg - $1.15"
}

export type MoldKey = '1/4' | '2/4' | '3/4' | '1kg';

export interface MoldProjectionConfig {
  moldKey: MoldKey;
  precioVentaUSD: number;
  empaqueUSD: number;
  manoObraUSD: number;
}

export interface PriceScenarioConfig {
  id: string;
  label: string;
  sublabel?: string;
  unidadesVenta: number;
  precioUnitarioUSD: number;
  esBase?: boolean;
}

export interface CakePortionConfig {
  portions: 4 | 8 | 16;
  precioPorcionUSD: number;
}

export interface RecipeAgregadoSelection {
  id: string;
  nombre: string;
  fuente: 'receta' | 'addon';
  refId: string; // ID de receta añadido o AddOn
  multiplicador: number; // ej. 1 para torta grande, 0.5 para torta pequeña
  costoUnitarioUSD?: number;
  precioVentaUnitarioUSD?: number;
}

export interface Recipe {
  id: string;
  nombre: string;                    // ej. "Torta de Piña Grande"
  catalogProductId?: string;         // Vinculado al catálogo de productos
  tipo?: 'grande' | 'pequena' | 'porcion' | 'otro';
  icono?: string;                    // Clave visual de símbolo vectorial (pina, vainilla, chocolate, etc.)
  rendimientoPorciones: number;      // ej. 1 torta o 12 porciones
  pesoFinalGramos?: number;          // ej. 1300 g
  tasaCambioAplicada?: number;       // Tasa editable manual (base Euro BCV)
  ingredientes: RecipeIngredient[];
  subtotalMateriaPrimaUSD?: number;  // ej. $2.28
  costoEmpaqueUSD?: number;          // ej. $2.87
  costoReabastecimientoUSD?: number; // Materia Prima + Empaque = $5.15
  reabastecimientoPorcentaje?: number; // ej. 36.8%
  serviciosPorcentaje?: number;      // ej. 3.1% del precio de venta
  costoServiciosUSD?: number;        // ej. $0.43
  manoObraUSD?: number;              // ej. $1.25 (1 hora)
  manoObraDetalle?: string;          // ej. "1 hora ($1,25 / h)"
  manoObraPorcentaje?: number;       // ej. 8.9%
  costoTotalProduccionUSD: number;   // Reabastecimiento + Servicios + Mano de Obra = $6.83
  costoTotalProduccionBs: number;
  costoPorPorcionUSD: number;
  costoPorPorcionBs: number;
  precioVentaUSD?: number;           // ej. $14.00
  margenGananciaPorcentaje?: number; // ej. 51.2%
  gananciaEstimadaUSD?: number;      // ej. $7.17
  proyeccionMoldes?: MoldProjectionConfig[]; // Proyección fija 1/4, 2/4, 3/4, 1kg
  proyeccionPrecios?: PriceScenarioConfig[]; // Proyección por escenarios de precio por bolsa/unidad
  proyeccionPorciones?: CakePortionConfig[]; // Proyección por división de torta (4, 8, 16 pedazos)
  agregados?: RecipeAgregadoSelection[]; // Añadidos opcionales guardados en la ficha (ej. Nevado, Crema Pastelera)
  notas?: string;                    // Instrucciones de preparación, decoraciones, tips
  createdAt: number;
  updatedAt: number;
}

export type CurrencyMode = 'Bs' | 'USD' | 'both';

export type ExpenseType = 'reabastecimiento' | 'inversion' | 'operativo';

export type ExpenseCategory = 
  | 'ingredientes' 
  | 'empaques' 
  | 'decoracion' 
  | 'equipamiento' 
  | 'servicios' 
  | 'otro';

export interface ExpenseItem {
  id: string;
  fecha: string; // YYYY-MM-DD
  tipo: ExpenseType; // reabastecimiento (materia prima/empaques), inversion (moldes/equipamiento), operativo (gas/luz)
  nombre: string; // e.g. "Azúcar Blanca", "Bases de Torta 24cm", "Moldes de aluminio"
  categoriaInsumo?: ExpenseCategory;
  cantidad: number; // e.g. 10
  unidad: string; // 'kg', 'g', 'unidades', 'litros', 'bulto', 'paquete', 'pieza'
  pesoOContenido?: string; // e.g. "Bulto de 50 kg", "Paquete de 100 unidades"
  costoBs: number; // Monto pagado en Bolívares
  tasaDolar: number; // Tasa BCV USD usada para la conversión (ej. 804.81)
  costoUSD: number; // Monto en USD (calculado automáticamente)
  proveedor: string; // Nombre del proveedor o comercio
  proveedorId?: string;
  metodoPago?: string; // 'pagomovil' | 'efectivo_bs' | 'punto' | 'efectivo_usd' | 'transferencia'
  notas?: string;
  source?: string; // e.g. 'telegram-server' | 'manual'
  createdAt: number;
}

export interface TelegramExpenseDraftItem {
  index: number;
  nombre: string;
  tipo: ExpenseType;
  categoriaInsumo: ExpenseCategory;
  cantidad: number;
  unidad: string;
  pesoOContenido?: string;
  montoOriginal: number;
  monedaOriginal: 'Bs' | 'USD';
  costoBs: number;
  costoUSD: number;
  esReposteriaSugerido: boolean;
  seleccionado: boolean;
  ingredienteSugerido?: string;
  requiereVerificarPeso?: boolean;
  notaItem?: string;
}

export interface TelegramExpenseDraft {
  id: string;
  draftKind: 'expense' | 'intent_resolution' | 'quotation' | 'sale';
  chatId: string;
  messageId?: number;
  fromUser?: string;
  rawInputType: 'photo' | 'document_image' | 'voice' | 'text';
  rawText?: string;
  fecha: string;
  tasaDolar: number;
  tasaFuente?: string;
  proveedor: string;
  proveedorId?: string;
  metodoPago: string;
  notasGenerales?: string;
  items: TelegramExpenseDraftItem[];
  quotation?: {
    titulo: string;
    modo: 'custom_ingredients' | 'existing_recipe';
    costoTotalUSD: number;
    costoTotalBs: number;
    precioSugeridoUSD: number;
    precioSugeridoBs: number;
    margenSugeridoPct: number;
    adicionalesNombres?: string[];
    faltantes?: string[];
    resumenHtml?: string;
  };
  saleDraft?: {
    sale: Sale;
    tasaCalculada?: boolean;
  };
  estado: 'pendiente' | 'confirmado' | 'cancelado';
  createdExpenseIds?: string[];
  updatedRecipeNames?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface Supplier {
  id: string;
  nombre: string;
  telefono?: string;
  contacto?: string;
  direccion?: string;
  productosPrincipales?: string; // e.g. "Harina, Azúcar, Bases de cartón"
  notas?: string;
  createdAt: number;
}

export interface SupplierObservedPrice {
  id: string;
  nombre: string; // e.g. "Lata de maíz 300g" or "Lata de maíz"
  productoNormalizado: string; // normalized product key via normalizarProducto
  proveedor: string; // e.g. "Saturno"
  proveedorId?: string;
  cantidad: number; // e.g. 1 or 300
  unidad: string; // 'unidad', 'lata', 'kg', 'g', 'l', 'ml', 'paquete', 'carton30', etc.
  pesoOContenido?: string; // e.g. "300 g", "1 kg"
  precioBs: number;
  precioUSD: number;
  tasaDolar: number;
  unitPriceBs?: number; // reference unit price in Bs / unitLabel
  unitPriceUSD?: number; // reference unit price in USD / unitLabel
  unitLabel?: 'kg' | 'litro' | 'unidad';
  fecha: string; // YYYY-MM-DD
  notas?: string;
  fuente: 'telegram' | 'web';
  esCompraReal: false; // Hard invariant: never treated as a company expense, purchase, or recipe cost
  createdAt: number;
}

export interface DebtCakeItem {
  id: string;
  nombre: string; // ej. "Torta Pequeña", "Torta de Chocolate"
  cantidad: number; // ej. 2
  precioUnitarioUSD: number; // ej. 9
  subtotalUSD: number; // ej. 18
}

export interface DebtPayment {
  id: string;
  fecha: string; // YYYY-MM-DD
  montoUSD: number;
  montoBs: number;
  metodoPago?: string; // 'efectivo_usd' | 'efectivo_bs' | 'pagomovil' | 'punto' | 'transferencia' | 'otro'
  nota?: string;
  createdAt: number;
}

export interface CustomerDebt {
  id: string;
  cliente: string; // Nombre de la persona que debe
  telefonoCliente?: string;
  fecha: string; // YYYY-MM-DD (fecha del fiado o entrega)
  items: DebtCakeItem[]; // Lista de tortas debidas (ej. 2 a 9$ y 1 a 14$)
  totalCantidadTortas: number;
  totalUSD: number;
  totalBs: number;
  tasaCambio: number;
  montoAbonadoUSD: number;
  montoAbonadoBs: number;
  saldoPendienteUSD: number;
  saldoPendienteBs: number;
  estado: 'pendiente' | 'parcial' | 'pagado';
  notas?: string;
  pagos: DebtPayment[];
  createdAt: number;
  updatedAt: number;
}

export interface InvestmentExpenseItem {
  id: string;
  fecha: string; // YYYY-MM-DD
  concepto: string; // En qué se gastó (ej. "Batidora KitchenAid", "5 Sacos de Harina")
  montoUSD: number;
  montoBs: number;
  tasaCambio: number;
  proveedor?: string;
  categoria?: 'equipamiento' | 'insumos' | 'infraestructura' | 'marketing' | 'otro';
  comprobante?: string;
  notas?: string;
  createdAt: number;
}

export interface ExternalInvestment {
  id: string;
  fecha: string; // YYYY-MM-DD
  inversionista: string; // ej. "Hermano / Inversionista" o nombre
  montoUSD: number; // Monto aportado en USD
  montoBs: number; // Monto aportado en Bolívares
  tasaCambio: number; // Tasa del día aplicada
  metodoEntrada: string; // 'efectivo_usd' | 'zelle' | 'pagomovil' | 'transferencia' | 'efectivo_bs' | 'otro'
  destino: string; // Destino o propósito general (ej. "Equipamiento de repostería", "Materia Prima", "Caja")
  descripcion: string; // Descripción detallada: para qué fue ese dinero, en qué se gastó o planes de uso
  gastos: InvestmentExpenseItem[]; // Desglose de en qué se ha gastado este dinero
  totalGastadoUSD: number;
  totalGastadoBs: number;
  saldoDisponibleUSD: number;
  saldoDisponibleBs: number;
  estado: 'disponible' | 'parcial' | 'agotado';
  notas?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AddOn {
  id: string;
  nombre: string;
  fuente: 'receta' | 'insumo';
  refId: string; // id de la receta (Recipe) o del insumo (ProductCatalogItem)
  costoPorcionBs: number; // derivado del costo de la receta o del precio unitario del insumo
  precioVentaBs: number; // lo define la dueña en el formulario
  activo: boolean;
  cantidadInsumo?: number; // cantidad usada si la fuente es insumo
  unidadInsumo?: string; // ej. 'kg', 'g', 'unidad'
  createdAt?: number;
  updatedAt?: number;
}

