import { AddOn, CostDistributionConfig, CustomerDebt, ExpenseItem, ExternalInvestment, ProductCatalogItem, Recipe, Sale, Supplier, SupplierObservedPrice } from '../types';
import {
  DEFAULT_CATALOG,
  DEFAULT_COST_CONFIG,
  INITIAL_EXPENSES,
  INITIAL_INVESTMENTS,
  INITIAL_RECIPES,
  INITIAL_SALES,
  INITIAL_SUPPLIERS,
  INITIAL_ADDONS,
  BATCH_20261126_EXPENSES,
  BATCH_20261126_RELINK_MAP,
} from '../data/initialData';

const SALES_STORAGE_KEY = 'ventas_app_sales_v1';
const CONFIG_STORAGE_KEY = 'ventas_app_config_v1';
const CATALOG_STORAGE_KEY = 'ventas_app_catalog_v1';
const SHEETS_CONFIG_KEY = 'ventas_app_sheets_sync_v1';
const THEME_STORAGE_KEY = 'ventas_app_theme_mode_v1';
const PRODUCER_NAME_STORAGE_KEY = 'ventas_app_producer_name_v1';
const EXPENSES_STORAGE_KEY = 'ventas_app_expenses_v1';
const SUPPLIERS_STORAGE_KEY = 'ventas_app_suppliers_v1';
const TASA_DOLAR_STORAGE_KEY = 'ventas_app_tasa_dolar_v1';
const DEBTS_STORAGE_KEY = 'ventas_app_customer_debts_v1';
const DELETED_DEBTS_KEY = 'ventas_app_deleted_debts_v1';
const INVESTMENTS_STORAGE_KEY = 'ventas_app_investments_v1';
const DELETED_INVESTMENTS_KEY = 'ventas_app_deleted_investments_v1';
const RECIPES_STORAGE_KEY = 'canelia_recipes_v1';
const DELETED_RECIPES_KEY = 'canelia_deleted_recipes_v1';

export type ThemeMode = 'dark' | 'light';
export type UIStyleMode = 'luminous' | 'classic';
export type SalesTableViewMode = 'compact' | 'full';

const UI_STYLE_STORAGE_KEY = 'ventas_app_ui_style_v1';
const SALES_VIEW_MODE_STORAGE_KEY = 'ventas_app_sales_view_mode_v2';

export function loadSalesTableViewMode(): SalesTableViewMode {
  try {
    const raw = localStorage.getItem(SALES_VIEW_MODE_STORAGE_KEY);
    if (raw === 'full' || raw === 'compact') return raw;
    return 'full';
  } catch {
    return 'full';
  }
}

export function saveSalesTableViewMode(mode: SalesTableViewMode): void {
  try {
    localStorage.setItem(SALES_VIEW_MODE_STORAGE_KEY, mode);
  } catch (e) {
    console.error('Error saving sales view mode', e);
  }
}

export function loadProducerName(): string {
  try {
    return localStorage.getItem(PRODUCER_NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveProducerName(name: string): void {
  try {
    const clean = name.trim();
    if (clean) {
      localStorage.setItem(PRODUCER_NAME_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(PRODUCER_NAME_STORAGE_KEY);
    }
  } catch (e) {
    console.error('Error saving producer name', e);
  }
}

export function formatProducerLabel(producerName?: string): string {
  const clean = (producerName || '').trim();
  return clean ? `Mano de Obra (${clean})` : 'Mano de Obra';
}

export function loadUIStyleMode(): UIStyleMode {
  try {
    const raw = localStorage.getItem(UI_STYLE_STORAGE_KEY);
    if (raw === 'classic' || raw === 'luminous') return raw;
    return 'luminous'; // Default to the enhanced luminous gradients & depth
  } catch (e) {
    return 'luminous';
  }
}

export function saveUIStyleMode(style: UIStyleMode): void {
  try {
    localStorage.setItem(UI_STYLE_STORAGE_KEY, style);
  } catch (e) {
    console.error('Error saving ui style mode', e);
  }
}

export function loadThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw !== 'dark') {
      localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    }
    return 'dark';
  } catch (e) {
    return 'dark';
  }
}

export function saveThemeMode(_theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  } catch (e) {
    console.error('Error saving theme mode', e);
  }
}

export interface SheetsSyncConfig {
  sheetUrl?: string;
  webhookUrl?: string;
  autoSync: boolean;
  lastSyncedAt?: number;
}

export function loadSalesFromStorage(): Sale[] {
  try {
    const raw = localStorage.getItem(SALES_STORAGE_KEY);
    if (raw === null) {
      saveSalesToStorage(INITIAL_SALES);
      return INITIAL_SALES;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return INITIAL_SALES;

    // If existing local storage has no October or November 2026 sales, seamlessly merge them
    const hasOctober = parsed.some((s: Sale) => s.fecha && s.fecha.startsWith('2026-10'));
    const hasNovember = parsed.some((s: Sale) => s.fecha && s.fecha.startsWith('2026-11'));
    if (!hasOctober || !hasNovember) {
      const missingInitial = INITIAL_SALES.filter((s) => {
        if (!hasOctober && s.fecha && s.fecha.startsWith('2026-10')) return true;
        if (!hasNovember && s.fecha && s.fecha.startsWith('2026-11')) return true;
        return false;
      });
      if (missingInitial.length > 0) {
        const merged = [...missingInitial, ...parsed];
        saveSalesToStorage(merged);
        return merged;
      }
    }

    return parsed;
  } catch (e) {
    console.error('Error loading sales from storage', e);
    return INITIAL_SALES;
  }
}

export function saveSalesToStorage(sales: Sale[]): void {
  try {
    localStorage.setItem(SALES_STORAGE_KEY, JSON.stringify(sales));
  } catch (e) {
    console.error('Error saving sales to storage', e);
  }
}

export function loadCostConfig(): CostDistributionConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_COST_CONFIG;
    return JSON.parse(raw);
  } catch (e) {
    return DEFAULT_COST_CONFIG;
  }
}

export function saveCostConfig(config: CostDistributionConfig): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch (e) {
    console.error('Error saving cost config', e);
  }
}

export function loadCatalog(): ProductCatalogItem[] {
  try {
    const raw = localStorage.getItem(CATALOG_STORAGE_KEY);
    if (!raw) return DEFAULT_CATALOG;
    return JSON.parse(raw);
  } catch (e) {
    return DEFAULT_CATALOG;
  }
}

export function saveCatalog(catalog: ProductCatalogItem[]): void {
  try {
    localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(catalog));
  } catch (e) {
    console.error('Error saving catalog', e);
  }
}

export function loadSheetsConfig(): SheetsSyncConfig {
  try {
    const raw = localStorage.getItem(SHEETS_CONFIG_KEY);
    if (!raw) return { autoSync: false };
    return JSON.parse(raw);
  } catch (e) {
    return { autoSync: false };
  }
}

export function saveSheetsConfig(config: SheetsSyncConfig): void {
  try {
    localStorage.setItem(SHEETS_CONFIG_KEY, JSON.stringify(config));
  } catch (e) {
    console.error('Error saving sheets config', e);
  }
}

export function loadExpensesFromStorage(): ExpenseItem[] {
  try {
    const raw = localStorage.getItem(EXPENSES_STORAGE_KEY);
    if (raw === null) {
      saveExpensesToStorage(INITIAL_EXPENSES);
      return INITIAL_EXPENSES;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return INITIAL_EXPENSES;

    let mergedExpenses = parsed;
    let changed = false;

    // Check if November inversion expenses (the 5 mold expenses) exist; if not, merge them seamlessly
    const hasNovemberInversion = mergedExpenses.some((e: ExpenseItem) => e.fecha && e.fecha.startsWith('2026-11') && e.tipo === 'inversion');
    if (!hasNovemberInversion) {
      const deletedIds = getDeletedExpenseIds();
      const existingIds = new Set(mergedExpenses.map((e: ExpenseItem) => e.id));
      const novExpenses = INITIAL_EXPENSES.filter(
        (init) => init.fecha && init.fecha.startsWith('2026-11') && !existingIds.has(init.id) && !deletedIds.has(init.id)
      );
      if (novExpenses.length > 0) {
        mergedExpenses = [...mergedExpenses, ...novExpenses];
        changed = true;
      }
    }

    const batchSeeded = localStorage.getItem('canelia_batch_20261126_expenses_v1') === 'true';
    if (!batchSeeded) {
      const deletedIds = getDeletedExpenseIds();
      const existingIds = new Set(mergedExpenses.map((e: ExpenseItem) => e.id));
      const toAdd = BATCH_20261126_EXPENSES.filter(
        (exp) => !existingIds.has(exp.id) && !deletedIds.has(exp.id)
      );
      if (toAdd.length > 0) {
        mergedExpenses = [...toAdd, ...mergedExpenses];
        changed = true;
      }
      localStorage.setItem('canelia_batch_20261126_expenses_v1', 'true');
    }

    if (changed) {
      saveExpensesToStorage(mergedExpenses);
    }

    return mergedExpenses;
  } catch (e) {
    console.error('Error loading expenses from storage', e);
    return INITIAL_EXPENSES;
  }
}

export function saveExpensesToStorage(expenses: ExpenseItem[]): void {
  try {
    localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(expenses));
  } catch (e) {
    console.error('Error saving expenses to storage', e);
  }
}

export function loadSuppliersFromStorage(): Supplier[] {
  try {
    const raw = localStorage.getItem(SUPPLIERS_STORAGE_KEY);
    if (raw === null) {
      saveSuppliersToStorage(INITIAL_SUPPLIERS);
      return INITIAL_SUPPLIERS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : INITIAL_SUPPLIERS;
  } catch (e) {
    console.error('Error loading suppliers from storage', e);
    return INITIAL_SUPPLIERS;
  }
}

export function saveSuppliersToStorage(suppliers: Supplier[]): void {
  try {
    localStorage.setItem(SUPPLIERS_STORAGE_KEY, JSON.stringify(suppliers));
  } catch (e) {
    console.error('Error saving suppliers to storage', e);
  }
}

// ==========================================
// Deleted Items Tracking (Tombstones)
// Prevents cloud sync or local caches from resurrecting deleted records
// ==========================================
const DELETED_EXPENSES_KEY = 'ventas_app_deleted_expenses_v1';
const DELETED_SALES_KEY = 'ventas_app_deleted_sales_v1';
const DELETED_SUPPLIERS_KEY = 'ventas_app_deleted_suppliers_v1';

export function getDeletedExpenseIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_EXPENSES_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markExpenseAsDeleted(id: string): void {
  try {
    const set = getDeletedExpenseIds();
    set.add(id);
    localStorage.setItem(DELETED_EXPENSES_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking expense as deleted:', e);
  }
}

export function unmarkExpenseAsDeleted(id: string): void {
  try {
    const set = getDeletedExpenseIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_EXPENSES_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking expense as deleted:', e);
  }
}

export function getDeletedSaleIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_SALES_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markSaleAsDeleted(id: string): void {
  try {
    const set = getDeletedSaleIds();
    set.add(id);
    localStorage.setItem(DELETED_SALES_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking sale as deleted:', e);
  }
}

export function unmarkSaleAsDeleted(id: string): void {
  try {
    const set = getDeletedSaleIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_SALES_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking sale as deleted:', e);
  }
}

export function getDeletedSupplierIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_SUPPLIERS_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markSupplierAsDeleted(id: string): void {
  try {
    const set = getDeletedSupplierIds();
    set.add(id);
    localStorage.setItem(DELETED_SUPPLIERS_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking supplier as deleted:', e);
  }
}

export function unmarkSupplierAsDeleted(id: string): void {
  try {
    const set = getDeletedSupplierIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_SUPPLIERS_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking supplier as deleted:', e);
  }
}

export function loadTasaDolar(): number {
  try {
    const raw = localStorage.getItem(TASA_DOLAR_STORAGE_KEY);
    if (raw) {
      const num = parseFloat(raw);
      if (num > 0) return num;
    }
    return 804.81; // Default BCV USD rate
  } catch (e) {
    return 804.81;
  }
}

export function saveTasaDolar(tasa: number): void {
  try {
    localStorage.setItem(TASA_DOLAR_STORAGE_KEY, tasa.toString());
  } catch (e) {
    console.error('Error saving tasa dolar to storage', e);
  }
}

export function loadDebtsFromStorage(): CustomerDebt[] {
  try {
    const raw = localStorage.getItem(DEBTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('Error loading debts from storage', e);
    return [];
  }
}

export function saveDebtsToStorage(debts: CustomerDebt[]): void {
  try {
    localStorage.setItem(DEBTS_STORAGE_KEY, JSON.stringify(debts));
  } catch (e) {
    console.error('Error saving debts to storage', e);
  }
}

export function getDeletedDebtIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_DEBTS_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markDebtAsDeleted(id: string): void {
  try {
    const set = getDeletedDebtIds();
    set.add(id);
    localStorage.setItem(DELETED_DEBTS_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking debt as deleted:', e);
  }
}

export function loadInvestmentsFromStorage(): ExternalInvestment[] {
  try {
    const raw = localStorage.getItem(INVESTMENTS_STORAGE_KEY);
    if (!raw) {
      saveInvestmentsToStorage(INITIAL_INVESTMENTS);
      return INITIAL_INVESTMENTS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : INITIAL_INVESTMENTS;
  } catch (e) {
    console.error('Error loading investments from storage', e);
    return INITIAL_INVESTMENTS;
  }
}

export function saveInvestmentsToStorage(investments: ExternalInvestment[]): void {
  try {
    localStorage.setItem(INVESTMENTS_STORAGE_KEY, JSON.stringify(investments));
  } catch (e) {
    console.error('Error saving investments to storage', e);
  }
}

export function getDeletedInvestmentIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_INVESTMENTS_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markInvestmentAsDeleted(id: string): void {
  try {
    const set = getDeletedInvestmentIds();
    set.add(id);
    localStorage.setItem(DELETED_INVESTMENTS_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking investment as deleted:', e);
  }
}

export function unmarkInvestmentAsDeleted(id: string): void {
  try {
    const set = getDeletedInvestmentIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_INVESTMENTS_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking investment as deleted:', e);
  }
}

const RECIPE_SEED_FLAGS = [
  { id: 'rec-roles-canela-16', key: 'canelia_roles_canela_seeded_v1' },
  { id: 'rec-galletas-craqueladas-22', key: 'canelia_galletas_craqueladas_seeded_v1' },
  { id: 'rec-borek-empanada-turca', key: 'canelia_borek_seeded_v1' },
  { id: 'rec-torta-fria-fresa', key: 'canelia_torta_fria_fresa_seeded_v1' },
  { id: 'rec-torta-tres-leches', key: 'canelia_torta_tres_leches_seeded_v1' },
  { id: 'prep-crema-pastelera-fresas', key: 'canelia_prep_crema_pastelera_seeded_v1' },
  { id: 'prep-nevado', key: 'canelia_prep_nevado_seeded_v1' },
  { id: 'prep-almibar', key: 'canelia_prep_almibar_seeded_v1' },
  { id: 'prep-bizcocho', key: 'canelia_prep_bizcocho_seeded_v1' },
];

export function loadRecipesFromStorage(): Recipe[] {
  try {
    const raw = localStorage.getItem(RECIPES_STORAGE_KEY);
    if (!raw) {
      saveRecipesToStorage(INITIAL_RECIPES);
      RECIPE_SEED_FLAGS.forEach(({ key }) => localStorage.setItem(key, 'true'));
      return INITIAL_RECIPES;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return INITIAL_RECIPES;

    const deletedIds = getDeletedRecipeIds();
    let updatedList: Recipe[] = parsed;
    let changed = false;

    const toMerge: Recipe[] = [];
    for (const { id, key } of RECIPE_SEED_FLAGS) {
      const seedRecipe = INITIAL_RECIPES.find((r) => r.id === id);
      const alreadySeeded = localStorage.getItem(key) === 'true';
      if (
        seedRecipe &&
        !alreadySeeded &&
        !deletedIds.has(seedRecipe.id) &&
        !updatedList.some((r: Recipe) => r.id === seedRecipe.id)
      ) {
        toMerge.push(seedRecipe);
        localStorage.setItem(key, 'true');
        changed = true;
      }
    }

    if (toMerge.length > 0) {
      updatedList = [...toMerge, ...updatedList];
    }

    const galletasSeed = INITIAL_RECIPES.find((r) => r.id === 'rec-galletas-craqueladas-22');
    const galletasProjSeeded = localStorage.getItem('canelia_galletas_proj_v2') === 'true';
    if (galletasSeed?.proyeccionPrecios && !galletasProjSeeded) {
      updatedList = updatedList.map((r: Recipe) => {
        if (r.id === galletasSeed.id && (!r.proyeccionPrecios || r.proyeccionPrecios.length === 0)) {
          changed = true;
          return { ...r, proyeccionPrecios: galletasSeed.proyeccionPrecios };
        }
        return r;
      });
      localStorage.setItem('canelia_galletas_proj_v2', 'true');
    }

    const batchRelinked = localStorage.getItem('canelia_batch_20261126_relink_v1') === 'true';
    if (!batchRelinked) {
      updatedList = updatedList.map((r: Recipe) => {
        let recipeTouched = false;
        const nextIngredients = (r.ingredientes || []).map((ing) => {
          const nextId = ing.matchedExpenseId ? BATCH_20261126_RELINK_MAP[ing.matchedExpenseId] : undefined;
          if (nextId && nextId !== ing.matchedExpenseId) {
            recipeTouched = true;
            return { ...ing, matchedExpenseId: nextId };
          }
          return ing;
        });
        if (recipeTouched) {
          changed = true;
          return { ...r, ingredientes: nextIngredients };
        }
        return r;
      });
      localStorage.setItem('canelia_batch_20261126_relink_v1', 'true');
    }

    const zanahoriaNueces45 = localStorage.getItem('canelia_zanahoria_nueces_45g_v1') === 'true';
    if (!zanahoriaNueces45) {
      updatedList = updatedList.map((r: Recipe) => {
        const isZanahoria =
          r.id === 'recipe-1794637240198-lnts4' ||
          (r.nombre || '').toLowerCase().includes('zanahoria');
        if (!isZanahoria) return r;
        let touched = false;
        const nextIngs = (r.ingredientes || []).map((ing) => {
          if (
            (ing.id === 'ing-1794637521074-tmoxa' || /nueces|nuez/i.test(ing.nombreInsumo || '')) &&
            ing.cantidadConsumo !== 45
          ) {
            touched = true;
            return { ...ing, cantidadConsumo: 45 };
          }
          return ing;
        });
        if (touched) {
          changed = true;
          return { ...r, ingredientes: nextIngs };
        }
        return r;
      });
      localStorage.setItem('canelia_zanahoria_nueces_45g_v1', 'true');
    }

    const glassFixed = localStorage.getItem('canelia_galletas_glass_fix_v1') === 'true';
    if (!glassFixed) {
      updatedList = updatedList.map((r: Recipe) => {
        if (r.id !== 'rec-galletas-craqueladas-22') return r;
        let touched = false;
        const nextIngs = (r.ingredientes || []).map((ing) => {
          if (/glass/i.test(ing.nombreInsumo || '') && ing.matchedExpenseId === 'exp-tg-d_ta2bbq4om-8') {
            touched = true;
            return { ...ing, matchedExpenseId: 'exp-1793819928949-urfio' };
          }
          return ing;
        });
        if (touched) {
          changed = true;
          return { ...r, ingredientes: nextIngs };
        }
        return r;
      });
      localStorage.setItem('canelia_galletas_glass_fix_v1', 'true');
    }

    const borekPricesV3 = localStorage.getItem('canelia_borek_prices_v3') === 'true';
    const borekSeed = INITIAL_RECIPES.find((r) => r.id === 'rec-borek-empanada-turca');
    if (borekSeed && !borekPricesV3 && !deletedIds.has(borekSeed.id)) {
      const idx = updatedList.findIndex((r: Recipe) => r.id === borekSeed.id);
      if (idx === -1) {
        updatedList = [borekSeed, ...updatedList];
        changed = true;
      } else if ((updatedList[idx].ingredientes?.length || 0) < 17) {
        updatedList[idx] = { ...borekSeed, createdAt: updatedList[idx].createdAt || borekSeed.createdAt, updatedAt: Date.now() };
        changed = true;
      }
      localStorage.setItem('canelia_borek_prices_v3', 'true');
    }

    const borekProjSeeded = localStorage.getItem('canelia_borek_proj_v1') === 'true';
    if (borekSeed?.proyeccionPrecios && !borekProjSeeded) {
      updatedList = updatedList.map((r: Recipe) => {
        if (r.id === borekSeed.id && (!r.proyeccionPrecios || r.proyeccionPrecios.length === 0)) {
          changed = true;
          const porc = r.rendimientoPorciones || 8;
          return {
            ...r,
            proyeccionPrecios: borekSeed.proyeccionPrecios!.map((sc) => ({
              ...sc,
              unidadesVenta: porc,
              sublabel: `${porc} porciones ($${(porc * sc.precioUnitarioUSD).toFixed(2)} bandeja)`,
            })),
          };
        }
        return r;
      });
      localStorage.setItem('canelia_borek_proj_v1', 'true');
    }

    const rolesSeed = INITIAL_RECIPES.find((r) => r.id === 'rec-roles-canela-16');
    const rolesProjSeeded = localStorage.getItem('canelia_roles_proj_v1') === 'true';
    if (rolesSeed?.proyeccionPrecios && !rolesProjSeeded) {
      updatedList = updatedList.map((r: Recipe) => {
        if (r.id === rolesSeed.id && (!r.proyeccionPrecios || r.proyeccionPrecios.length === 0)) {
          changed = true;
          const porc = r.rendimientoPorciones || 16;
          return {
            ...r,
            proyeccionPrecios: rolesSeed.proyeccionPrecios!.map((sc) => ({
              ...sc,
              unidadesVenta: porc,
              sublabel: `${porc} roles ($${(porc * sc.precioUnitarioUSD).toFixed(2)} bandeja)`,
            })),
          };
        }
        return r;
      });
      localStorage.setItem('canelia_roles_proj_v1', 'true');
    }

    if (changed) {
      saveRecipesToStorage(updatedList);
    }

    return updatedList;
  } catch (e) {
    console.error('Error loading recipes from storage', e);
    return INITIAL_RECIPES;
  }
}

export function saveRecipesToStorage(recipes: Recipe[]): void {
  try {
    localStorage.setItem(RECIPES_STORAGE_KEY, JSON.stringify(recipes));
  } catch (e) {
    console.error('Error saving recipes to storage', e);
  }
}

export function getDeletedRecipeIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_RECIPES_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markRecipeAsDeleted(id: string): void {
  try {
    const set = getDeletedRecipeIds();
    set.add(id);
    localStorage.setItem(DELETED_RECIPES_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking recipe as deleted:', e);
  }
}

export function unmarkRecipeAsDeleted(id: string): void {
  try {
    const set = getDeletedRecipeIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_RECIPES_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking recipe as deleted:', e);
  }
}

const DELETED_CATALOG_KEY = 'canelia_deleted_catalog_v1';
const AUTO_SYNCED_RECIPE_CATALOG_KEY = 'canelia_auto_catalog_synced_ids_v1';

export function getDeletedCatalogProductIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_CATALOG_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markCatalogProductAsDeleted(id: string): void {
  try {
    if (!id) return;
    const set = getDeletedCatalogProductIds();
    set.add(id);
    localStorage.setItem(DELETED_CATALOG_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking catalog product as deleted:', e);
  }
}

export function unmarkCatalogProductAsDeleted(id: string): void {
  try {
    if (!id) return;
    const set = getDeletedCatalogProductIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_CATALOG_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking catalog product as deleted:', e);
  }
}

export function getAutoSyncedRecipeToCatalogIds(): Set<string> {
  try {
    const raw = localStorage.getItem(AUTO_SYNCED_RECIPE_CATALOG_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markRecipesAutoSyncedToCatalog(ids: string[]): void {
  try {
    if (!ids || ids.length === 0) return;
    const set = getAutoSyncedRecipeToCatalogIds();
    let changed = false;
    for (const id of ids) {
      if (id && !set.has(id)) {
        set.add(id);
        changed = true;
      }
    }
    if (changed) {
      localStorage.setItem(AUTO_SYNCED_RECIPE_CATALOG_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error saving auto-synced recipe catalog IDs:', e);
  }
}

const ADDONS_STORAGE_KEY = 'canelia_addons_v1';
const DELETED_ADDONS_KEY = 'canelia_deleted_addons_v1';

export function loadAddOnsFromStorage(): AddOn[] {
  try {
    const raw = localStorage.getItem(ADDONS_STORAGE_KEY);
    if (raw === null) {
      saveAddOnsFromStorage(INITIAL_ADDONS);
      return INITIAL_ADDONS;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return INITIAL_ADDONS;

    const deletedIds = getDeletedAddOnIds();
    let updatedList: AddOn[] = parsed;
    let changed = false;

    for (const init of INITIAL_ADDONS) {
      if (!deletedIds.has(init.id) && !updatedList.some((item) => item.id === init.id)) {
        updatedList.push(init);
        changed = true;
      }
    }

    if (changed) {
      saveAddOnsFromStorage(updatedList);
    }

    return updatedList;
  } catch (e) {
    console.error('Error loading add-ons from storage', e);
    return INITIAL_ADDONS;
  }
}

export function saveAddOnsFromStorage(addons: AddOn[]): void {
  try {
    localStorage.setItem(ADDONS_STORAGE_KEY, JSON.stringify(addons));
  } catch (e) {
    console.error('Error saving add-ons to storage', e);
  }
}

export function getDeletedAddOnIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_ADDONS_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markAddOnAsDeleted(id: string): void {
  try {
    if (!id) return;
    const set = getDeletedAddOnIds();
    set.add(id);
    localStorage.setItem(DELETED_ADDONS_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking add-on as deleted:', e);
  }
}

export function unmarkAddOnAsDeleted(id: string): void {
  try {
    if (!id) return;
    const set = getDeletedAddOnIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_ADDONS_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking add-on as deleted:', e);
  }
}
const OBSERVED_PRICES_STORAGE_KEY = 'canelia_supplier_observed_prices_v1';
const DELETED_OBSERVED_PRICES_KEY = 'canelia_deleted_observed_prices_v1';

export function loadObservedPricesFromStorage(): SupplierObservedPrice[] {
  try {
    const raw = localStorage.getItem(OBSERVED_PRICES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: SupplierObservedPrice) => ({
      ...item,
      esCompraReal: false as const,
    }));
  } catch (e) {
    console.error('Error loading observed supplier prices from storage', e);
    return [];
  }
}

export function saveObservedPricesToStorage(items: SupplierObservedPrice[]): void {
  try {
    const sanitized = (items || []).map((item) => ({
      ...item,
      esCompraReal: false as const,
    }));
    localStorage.setItem(OBSERVED_PRICES_STORAGE_KEY, JSON.stringify(sanitized));
  } catch (e) {
    console.error('Error saving observed supplier prices to storage', e);
  }
}

export function getDeletedObservedPriceIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_OBSERVED_PRICES_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export function markObservedPriceAsDeleted(id: string): void {
  try {
    if (!id) return;
    const set = getDeletedObservedPriceIds();
    set.add(id);
    localStorage.setItem(DELETED_OBSERVED_PRICES_KEY, JSON.stringify(Array.from(set)));
  } catch (e) {
    console.error('Error marking observed price as deleted:', e);
  }
}

export function unmarkObservedPriceAsDeleted(id: string): void {
  try {
    if (!id) return;
    const set = getDeletedObservedPriceIds();
    if (set.has(id)) {
      set.delete(id);
      localStorage.setItem(DELETED_OBSERVED_PRICES_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Error unmarking observed price as deleted:', e);
  }
}

