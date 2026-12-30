import { 
  collection, 
  doc, 
  setDoc, 
  deleteDoc, 
  onSnapshot, 
  writeBatch,
  getDoc,
  getDocs
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { AddOn, CostDistributionConfig, CustomerDebt, ExpenseItem, ExternalInvestment, ProductCatalogItem, Recipe, Sale, Supplier, SupplierObservedPrice } from '../types';

const SALES_COLLECTION = 'sales';
const PRODUCTS_COLLECTION = 'products';
const SETTINGS_COLLECTION = 'settings';
const EXPENSES_COLLECTION = 'expenses';
const SUPPLIERS_COLLECTION = 'suppliers';
const INVESTMENTS_COLLECTION = 'investments';
const RECIPES_COLLECTION = 'recipes';
const ADDONS_COLLECTION = 'addons';

// Quota exhaustion tracking to prevent hammering Firebase when daily free write limit is reached
let _cloudQuotaExhausted = false;
const quotaListeners = new Set<(exhausted: boolean) => void>();

export function isQuotaExhaustedError(error: unknown): boolean {
  if (!error) return false;
  const msg = error instanceof Error ? error.message : String(error);
  const code = (error as any)?.code;
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('Quota limit exceeded') ||
    msg.includes('quota metric')
  );
}

export function isCloudQuotaExhausted(): boolean {
  return _cloudQuotaExhausted;
}

export function setCloudQuotaExhausted(exhausted: boolean) {
  if (_cloudQuotaExhausted !== exhausted) {
    _cloudQuotaExhausted = exhausted;
    quotaListeners.forEach((fn) => fn(exhausted));
  }
}

export function subscribeToQuotaExhausted(callback: (exhausted: boolean) => void) {
  quotaListeners.add(callback);
  callback(_cloudQuotaExhausted);
  return () => {
    quotaListeners.delete(callback);
  };
}

/**
 * Strips undefined fields recursively so Firestore setDoc / writeBatch
 * never fails with "Unsupported field value: undefined".
 */
export function sanitizeForFirestore<T>(data: T): T {
  if (data === null || data === undefined) {
    return null as any;
  }
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeForFirestore(item)) as any;
  }
  if (typeof data === 'object' && !(data instanceof Date)) {
    const clean: Record<string, any> = {};
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (value !== undefined) {
        clean[key] = sanitizeForFirestore(value);
      }
    }
    return clean as T;
  }
  return data;
}

/**
 * Subscribe in real-time to the sales collection
 */
export function subscribeToCloudSales(
  onUpdate: (sales: Sale[]) => void,
  onError?: (err: Error) => void
) {
  try {
    const salesRef = collection(db, SALES_COLLECTION);
    return onSnapshot(
      salesRef,
      (snapshot) => {
        const sales: Sale[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Sale;
          sales.push({ ...data, id: docSnap.id });
        });
        // Sort descending by date / createdAt
        sales.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        onUpdate(sales);
      },
      (error) => {
        console.error('Error listening to cloud sales:', error);
        if (onError) onError(error);
      }
    );
  } catch (err) {
    console.error('Failed to subscribe to cloud sales:', err);
    if (onError && err instanceof Error) onError(err);
    return () => {};
  }
}

/**
 * Save or update a single sale in Firestore
 */
export async function saveSaleToCloud(sale: Sale, userId?: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const saleDocRef = doc(db, SALES_COLLECTION, sale.id);
    const payload: any = { ...sale };
    if (userId) {
      payload.userId = userId;
    }
    const cleanPayload = sanitizeForFirestore(payload);
    await setDoc(saleDocRef, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

/**
 * Delete a sale from Firestore
 */
export async function deleteSaleFromCloud(saleId: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const saleDocRef = doc(db, SALES_COLLECTION, saleId);
    await deleteDoc(saleDocRef);
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

/**
 * Bulk upload local sales to Firestore (e.g. upon first sync)
 */
export async function bulkUploadSalesToCloud(sales: Sale[], userId?: string): Promise<number> {
  if (!sales || sales.length === 0 || _cloudQuotaExhausted) return 0;

  // Split into chunks of 450 (Firestore batch max is 500)
  const chunkSize = 450;
  let totalUploaded = 0;

  try {
    for (let i = 0; i < sales.length; i += chunkSize) {
      if (_cloudQuotaExhausted) break;
      const chunk = sales.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (const s of chunk) {
        const saleRef = doc(db, SALES_COLLECTION, s.id);
        const payload: any = { ...s };
        if (userId) payload.userId = userId;
        const cleanPayload = sanitizeForFirestore(payload);
        batch.set(saleRef, cleanPayload, { merge: true });
        totalUploaded++;
      }

      await batch.commit();
    }
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return totalUploaded;
    }
    throw err;
  }

  return totalUploaded;
}

/**
 * Subscribe to catalog items in real-time
 */
export function subscribeToCloudCatalog(
  onUpdate: (items: ProductCatalogItem[]) => void,
  onError?: (err: Error) => void
) {
  try {
    const productsRef = collection(db, PRODUCTS_COLLECTION);
    return onSnapshot(
      productsRef,
      (snapshot) => {
        if (snapshot.empty) {
          return;
        }
        const items: ProductCatalogItem[] = [];
        snapshot.forEach((docSnap) => {
          items.push({ ...(docSnap.data() as ProductCatalogItem), id: docSnap.id });
        });
        onUpdate(items);
      },
      (error) => {
        console.error('Error listening to cloud catalog:', error);
        if (onError) onError(error);
      }
    );
  } catch (err) {
    console.error('Failed to subscribe to cloud catalog:', err);
    if (onError && err instanceof Error) onError(err);
    return () => {};
  }
}

/**
 * Save catalog items to cloud
 */
export async function bulkUploadCatalogToCloud(catalog: ProductCatalogItem[], userId?: string): Promise<void> {
  if (!catalog || catalog.length === 0 || _cloudQuotaExhausted) return;
  try {
    const batch = writeBatch(db);
    for (const item of catalog) {
      const ref = doc(db, PRODUCTS_COLLECTION, item.id);
      const payload: any = { ...item };
      if (userId) payload.userId = userId;
      const cleanPayload = sanitizeForFirestore(payload);
      batch.set(ref, cleanPayload, { merge: true });
    }
    await batch.commit();
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function deleteCatalogProductFromCloud(productId: string): Promise<void> {
  if (!productId || _cloudQuotaExhausted) return;
  try {
    const ref = doc(db, PRODUCTS_COLLECTION, productId);
    await deleteDoc(ref);
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

/**
 * Save cost configuration
 */
export async function saveCostConfigToCloud(config: CostDistributionConfig): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, SETTINGS_COLLECTION, 'costConfig');
    const cleanPayload = sanitizeForFirestore(config);
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

/**
 * Subscribe to cost configuration
 */
export function subscribeToCloudCostConfig(
  onUpdate: (config: CostDistributionConfig) => void
) {
  try {
    const ref = doc(db, SETTINGS_COLLECTION, 'costConfig');
    return onSnapshot(ref, (snap) => {
      if (snap.exists()) {
        onUpdate(snap.data() as CostDistributionConfig);
      }
    });
  } catch (err) {
    console.error('Error subscribing to cost config:', err);
    return () => {};
  }
}

/**
 * Subscribe to expenses in real-time
 */
export function subscribeToCloudExpenses(
  onUpdate: (expenses: ExpenseItem[]) => void,
  onError?: (err: Error) => void
) {
  try {
    const expensesRef = collection(db, EXPENSES_COLLECTION);
    return onSnapshot(
      expensesRef,
      (snapshot) => {
        const expenses: ExpenseItem[] = [];
        snapshot.forEach((docSnap) => {
          expenses.push({ ...(docSnap.data() as ExpenseItem), id: docSnap.id });
        });
        expenses.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        onUpdate(expenses);
      },
      (error) => {
        console.error('Error listening to cloud expenses:', error);
        if (onError) onError(error);
      }
    );
  } catch (err) {
    console.error('Failed to subscribe to cloud expenses:', err);
    if (onError && err instanceof Error) onError(err);
    return () => {};
  }
}

export async function saveExpenseToCloud(expense: ExpenseItem, userId?: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, EXPENSES_COLLECTION, expense.id);
    const payload: any = { ...expense };
    if (userId) payload.userId = userId;
    const cleanPayload = sanitizeForFirestore(payload);
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function deleteExpenseFromCloud(expenseId: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, EXPENSES_COLLECTION, expenseId);
    await deleteDoc(ref);
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function bulkUploadExpensesToCloud(expenses: ExpenseItem[], userId?: string): Promise<void> {
  if (!expenses || expenses.length === 0 || _cloudQuotaExhausted) return;
  try {
    const batch = writeBatch(db);
    for (const exp of expenses) {
      const ref = doc(db, EXPENSES_COLLECTION, exp.id);
      const payload: any = { ...exp };
      if (userId) payload.userId = userId;
      const cleanPayload = sanitizeForFirestore(payload);
      batch.set(ref, cleanPayload, { merge: true });
    }
    await batch.commit();
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

/**
 * Subscribe to suppliers in real-time
 */
export function subscribeToCloudSuppliers(
  onUpdate: (suppliers: Supplier[]) => void,
  onError?: (err: Error) => void
) {
  try {
    const suppliersRef = collection(db, SUPPLIERS_COLLECTION);
    return onSnapshot(
      suppliersRef,
      (snapshot) => {
        const suppliers: Supplier[] = [];
        snapshot.forEach((docSnap) => {
          suppliers.push({ ...(docSnap.data() as Supplier), id: docSnap.id });
        });
        suppliers.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
        onUpdate(suppliers);
      },
      (error) => {
        console.error('Error listening to cloud suppliers:', error);
        if (onError) onError(error);
      }
    );
  } catch (err) {
    console.error('Failed to subscribe to cloud suppliers:', err);
    if (onError && err instanceof Error) onError(err);
    return () => {};
  }
}

export async function saveSupplierToCloud(supplier: Supplier, userId?: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, SUPPLIERS_COLLECTION, supplier.id);
    const payload: any = { ...supplier };
    if (userId) payload.userId = userId;
    const cleanPayload = sanitizeForFirestore(payload);
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function deleteSupplierFromCloud(supplierId: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, SUPPLIERS_COLLECTION, supplierId);
    await deleteDoc(ref);
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function deleteMultipleSuppliersFromCloud(supplierIds: string[]): Promise<void> {
  if (!supplierIds || supplierIds.length === 0 || _cloudQuotaExhausted) return;
  try {
    const chunkSize = 400;
    for (let i = 0; i < supplierIds.length; i += chunkSize) {
      if (_cloudQuotaExhausted) break;
      const chunk = supplierIds.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, SUPPLIERS_COLLECTION, id));
      }
      await batch.commit();
    }
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function bulkUploadSuppliersToCloud(suppliers: Supplier[], userId?: string): Promise<void> {
  if (!suppliers || suppliers.length === 0 || _cloudQuotaExhausted) return;
  try {
    const batch = writeBatch(db);
    for (const sup of suppliers) {
      const ref = doc(db, SUPPLIERS_COLLECTION, sup.id);
      const payload: any = { ...sup };
      if (userId) payload.userId = userId;
      const cleanPayload = sanitizeForFirestore(payload);
      batch.set(ref, cleanPayload, { merge: true });
    }
    await batch.commit();
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

/**
 * Subscribe in real-time to external investments collection
 */
export function subscribeToCloudInvestments(
  onUpdate: (investments: ExternalInvestment[]) => void,
  onError?: (err: Error) => void
) {
  try {
    const investmentsRef = collection(db, INVESTMENTS_COLLECTION);
    return onSnapshot(
      investmentsRef,
      (snapshot) => {
        const investments: ExternalInvestment[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as ExternalInvestment;
          investments.push({ ...data, id: docSnap.id });
        });
        // Sort descending by date / createdAt
        investments.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        onUpdate(investments);
      },
      (error) => {
        console.error('Error listening to cloud investments:', error);
        if (onError) onError(error);
      }
    );
  } catch (err) {
    console.error('Failed to subscribe to cloud investments:', err);
    if (onError && err instanceof Error) onError(err);
    return () => {};
  }
}

export async function saveInvestmentToCloud(investment: ExternalInvestment, userId?: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, INVESTMENTS_COLLECTION, investment.id);
    const payload: any = { ...investment };
    if (userId) payload.userId = userId;
    const cleanPayload = sanitizeForFirestore(payload);
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function deleteInvestmentFromCloud(investmentId: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, INVESTMENTS_COLLECTION, investmentId);
    await deleteDoc(ref);
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function bulkUploadInvestmentsToCloud(investments: ExternalInvestment[], userId?: string): Promise<void> {
  if (!investments || investments.length === 0 || _cloudQuotaExhausted) return;
  try {
    const batch = writeBatch(db);
    for (const inv of investments) {
      const ref = doc(db, INVESTMENTS_COLLECTION, inv.id);
      const payload: any = { ...inv };
      if (userId) payload.userId = userId;
      const cleanPayload = sanitizeForFirestore(payload);
      batch.set(ref, cleanPayload, { merge: true });
    }
    await batch.commit();
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export function subscribeToCloudRecipes(
  callback: (recipes: Recipe[]) => void,
  onError?: (err: Error) => void
): () => void {
  try {
    const colRef = collection(db, RECIPES_COLLECTION);
    return onSnapshot(
      colRef,
      (snapshot) => {
        const recipes: Recipe[] = [];
        snapshot.forEach((docSnap) => {
          recipes.push({ ...(docSnap.data() as Recipe), id: docSnap.id });
        });
        callback(recipes);
      },
      (error) => {
        console.error('Error listening to cloud recipes:', error);
        if (isQuotaExhaustedError(error)) {
          setCloudQuotaExhausted(true);
        }
        if (onError) onError(error);
      }
    );
  } catch (err: any) {
    console.error('Error setting up recipes cloud listener:', err);
    if (onError) onError(err);
    return () => {};
  }
}

export async function saveRecipeToCloud(recipe: Recipe, userId?: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, RECIPES_COLLECTION, recipe.id);
    const payload: any = { ...recipe };
    if (userId) payload.userId = userId;
    const cleanPayload = sanitizeForFirestore(payload);
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function deleteRecipeFromCloud(recipeId: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  const path = `${RECIPES_COLLECTION}/${recipeId}`;
  try {
    const ref = doc(db, RECIPES_COLLECTION, recipeId);
    await deleteDoc(ref);
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || (err as any)?.code === 'permission-denied') {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
    throw err;
  }
}

export async function bulkUploadRecipesToCloud(recipes: Recipe[], userId?: string): Promise<void> {
  if (!recipes || recipes.length === 0 || _cloudQuotaExhausted) return;
  try {
    const batch = writeBatch(db);
    for (const rec of recipes) {
      const ref = doc(db, RECIPES_COLLECTION, rec.id);
      const payload: any = { ...rec };
      if (userId) payload.userId = userId;
      const cleanPayload = sanitizeForFirestore(payload);
      batch.set(ref, cleanPayload, { merge: true });
    }
    await batch.commit();
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export function subscribeToCloudAddOns(
  callback: (addons: AddOn[]) => void,
  onError?: (err: Error) => void
): () => void {
  try {
    const colRef = collection(db, ADDONS_COLLECTION);
    return onSnapshot(
      colRef,
      (snapshot) => {
        const addons: AddOn[] = [];
        snapshot.forEach((docSnap) => {
          addons.push({ ...(docSnap.data() as AddOn), id: docSnap.id });
        });
        callback(addons);
      },
      (error) => {
        console.error('Error listening to cloud add-ons:', error);
        if (isQuotaExhaustedError(error)) {
          setCloudQuotaExhausted(true);
        }
        if (onError) onError(error);
      }
    );
  } catch (err: any) {
    console.error('Error setting up add-ons cloud listener:', err);
    if (onError) onError(err);
    return () => {};
  }
}

export async function saveAddOnToCloud(addon: AddOn, userId?: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, ADDONS_COLLECTION, addon.id);
    const payload: any = { ...addon };
    if (userId) payload.userId = userId;
    const cleanPayload = sanitizeForFirestore(payload);
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function deleteAddOnFromCloud(addonId: string): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, ADDONS_COLLECTION, addonId);
    await deleteDoc(ref);
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function bulkUploadAddOnsToCloud(addons: AddOn[], userId?: string): Promise<void> {
  if (!addons || addons.length === 0 || _cloudQuotaExhausted) return;
  try {
    const batch = writeBatch(db);
    for (const item of addons) {
      const ref = doc(db, ADDONS_COLLECTION, item.id);
      const payload: any = { ...item };
      if (userId) payload.userId = userId;
      const cleanPayload = sanitizeForFirestore(payload);
      batch.set(ref, cleanPayload, { merge: true });
    }
    await batch.commit();
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export async function saveDebtsToCloud(
  debts: CustomerDebt[],
  options?: { deletedIds?: string[] }
): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, SETTINGS_COLLECTION, 'customerDebts');
    const deletedSet = new Set(options?.deletedIds || []);
    const mergedMap = new Map<string, CustomerDebt>();

    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data = snap.data() as { items?: CustomerDebt[] };
        if (Array.isArray(data?.items)) {
          for (const item of data.items) {
            if (item && item.id && !deletedSet.has(item.id)) {
              mergedMap.set(item.id, item);
            }
          }
        }
      }
    } catch {
      // If read fails offline, fall back to writing local items directly
    }

    for (const localItem of debts || []) {
      if (!localItem || !localItem.id || deletedSet.has(localItem.id)) continue;
      const existing = mergedMap.get(localItem.id);
      if (!existing || (localItem.updatedAt || 0) >= (existing.updatedAt || 0)) {
        mergedMap.set(localItem.id, localItem);
      }
    }

    const mergedList = Array.from(mergedMap.values()).sort(
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
    );
    const cleanPayload = sanitizeForFirestore({
      items: mergedList,
      updatedAt: Date.now(),
    });
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export function subscribeToCloudDebts(
  onUpdate: (debts: CustomerDebt[]) => void
) {
  try {
    const ref = doc(db, SETTINGS_COLLECTION, 'customerDebts');
    return onSnapshot(ref, (snap) => {
      if (snap.exists()) {
        const data = snap.data() as { items?: CustomerDebt[] };
        if (Array.isArray(data?.items)) {
          onUpdate(data.items);
        }
      }
    });
  } catch (err) {
    console.error('Error subscribing to cloud debts:', err);
    return () => {};
  }
}

export async function saveObservedPricesToCloud(
  items: SupplierObservedPrice[],
  options?: { deletedIds?: string[] }
): Promise<void> {
  if (_cloudQuotaExhausted) return;
  try {
    const ref = doc(db, SETTINGS_COLLECTION, 'supplierPriceWatch');
    const deletedSet = new Set(options?.deletedIds || []);
    const mergedMap = new Map<string, SupplierObservedPrice>();

    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data = snap.data() as { items?: SupplierObservedPrice[] };
        if (Array.isArray(data?.items)) {
          for (const item of data.items) {
            if (item && item.id && !deletedSet.has(item.id)) {
              mergedMap.set(item.id, { ...item, esCompraReal: false as const });
            }
          }
        }
      }
    } catch {
      // If read fails offline, fall back to writing local items directly
    }

    for (const localItem of items || []) {
      if (!localItem || !localItem.id || deletedSet.has(localItem.id)) continue;
      mergedMap.set(localItem.id, { ...localItem, esCompraReal: false as const });
    }

    const mergedList = Array.from(mergedMap.values()).sort(
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
    );
    const cleanPayload = sanitizeForFirestore({
      items: mergedList,
      updatedAt: Date.now(),
    });
    await setDoc(ref, cleanPayload, { merge: true });
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      setCloudQuotaExhausted(true);
      return;
    }
    throw err;
  }
}

export function subscribeToCloudObservedPrices(
  onUpdate: (items: SupplierObservedPrice[]) => void
) {
  try {
    const ref = doc(db, SETTINGS_COLLECTION, 'supplierPriceWatch');
    return onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { items?: SupplierObservedPrice[] };
          if (Array.isArray(data?.items)) {
            onUpdate(
              data.items.map((it) => ({
                ...it,
                esCompraReal: false as const,
              }))
            );
          }
        }
      },
      (error) => {
        console.error('Error subscribing to cloud observed prices:', error);
        if (isQuotaExhaustedError(error)) {
          setCloudQuotaExhausted(true);
        }
      }
    );
  } catch (err) {
    console.error('Error subscribing to cloud observed prices:', err);
    return () => {};
  }
}

