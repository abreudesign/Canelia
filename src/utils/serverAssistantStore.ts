import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  Firestore,
} from 'firebase/firestore';
import type {
  AssistantActiveContext,
  AssistantMessage,
  AssistantRole,
  AssistantThread,
  AssistantUsersConfig,
  EditableDraftCard,
  EditableDraftExpenseItem,
} from '../types/assistant.js';
import type {
  AddOn,
  CostDistributionConfig,
  ExpenseItem,
  ProductCatalogItem,
  Recipe,
  Sale,
  Supplier,
  SupplierObservedPrice,
  TelegramExpenseDraft,
} from '../types.js';
import { DEFAULT_CATALOG, DEFAULT_COST_CONFIG, INITIAL_ADDONS } from '../data/initialData.js';

let assistantDb: Firestore | null = null;

export function getAssistantFirestore(): Firestore | null {
  if (assistantDb) return assistantDb;
  try {
    const currentDir =
      typeof import.meta !== 'undefined' && import.meta.url
        ? path.dirname(fileURLToPath(import.meta.url))
        : process.cwd();
    const candidatePaths = [
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
      path.resolve('.', 'firebase-applet-config.json'),
      path.resolve(currentDir, '../firebase-applet-config.json'),
      path.resolve(currentDir, '../../firebase-applet-config.json'),
    ];
    let firebaseConfig: any = null;
    for (const candidate of candidatePaths) {
      if (fs.existsSync(candidate)) {
        firebaseConfig = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
        break;
      }
    }
    if (!firebaseConfig?.projectId) return null;
    const app = getApps().some((a) => a.name === 'canelia-server')
      ? getApp('canelia-server')
      : initializeApp(firebaseConfig, 'canelia-server');
    assistantDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    return assistantDb;
  } catch (err) {
    console.warn('[AssistantStore] Could not initialize Firestore:', err);
    return null;
  }
}

export function stripUndefinedForFirestore<T>(val: T): T {
  if (val === undefined) return null as any;
  if (val === null) return null as any;
  if (Array.isArray(val)) {
    return val
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedForFirestore(item)) as any;
  }
  if (typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedForFirestore(v);
      }
    }
    return out as T;
  }
  return val;
}

const USERS_CONFIG_DOC = ['settings', 'assistantUsers'] as const;

let cachedUsersConfig: AssistantUsersConfig = {};
let lastUsersConfigAt = 0;

export async function loadAssistantUsersConfig(force = false): Promise<AssistantUsersConfig> {
  if (!force && lastUsersConfigAt > 0 && Date.now() - lastUsersConfigAt < 30_000) {
    return cachedUsersConfig;
  }
  const db = getAssistantFirestore();
  if (!db) return cachedUsersConfig;
  try {
    const snap = await getDoc(doc(db, USERS_CONFIG_DOC[0], USERS_CONFIG_DOC[1]));
    if (snap.exists()) {
      const data = snap.data() || {};
      cachedUsersConfig = {
        adminChatId: typeof data.adminChatId === 'string' ? data.adminChatId.trim() : undefined,
        adminName: typeof data.adminName === 'string' ? data.adminName.trim() : undefined,
        mamaChatId: typeof data.mamaChatId === 'string' ? data.mamaChatId.trim() : undefined,
        mamaName: typeof data.mamaName === 'string' ? data.mamaName.trim() : undefined,
        miniAppUrl: typeof data.miniAppUrl === 'string' ? data.miniAppUrl.trim() : undefined,
        notifyOnBackgroundFinish: data.notifyOnBackgroundFinish !== false,
        updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
      };
    }
    lastUsersConfigAt = Date.now();
  } catch (err) {
    console.warn('[AssistantStore] Error loading assistantUsers:', err);
  }
  return cachedUsersConfig;
}

export async function saveAssistantUsersConfig(
  patch: Partial<AssistantUsersConfig>
): Promise<AssistantUsersConfig> {
  const current = await loadAssistantUsersConfig(true);
  const next: AssistantUsersConfig = {
    ...current,
    ...patch,
    adminChatId: patch.adminChatId !== undefined ? patch.adminChatId.trim() : current.adminChatId,
    adminName: patch.adminName !== undefined ? patch.adminName.trim() : current.adminName,
    mamaChatId: patch.mamaChatId !== undefined ? patch.mamaChatId.trim() : current.mamaChatId,
    mamaName: patch.mamaName !== undefined ? patch.mamaName.trim() : current.mamaName,
    miniAppUrl: patch.miniAppUrl !== undefined ? patch.miniAppUrl.trim() : current.miniAppUrl,
    updatedAt: Date.now(),
  };
  cachedUsersConfig = next;
  lastUsersConfigAt = Date.now();

  const db = getAssistantFirestore();
  if (db) {
    await setDoc(doc(db, USERS_CONFIG_DOC[0], USERS_CONFIG_DOC[1]), stripUndefinedForFirestore(next), {
      merge: true,
    });
  }
  return next;
}

// ---------------------------------------------------------------------------
// Live business data loader (RBAC-aware: sales/debts ONLY fetched for Admin)
// ---------------------------------------------------------------------------
export interface AssistantBusinessSnapshot {
  expenses: ExpenseItem[];
  recipes: Recipe[];
  catalog: ProductCatalogItem[];
  addOns: AddOn[];
  suppliers: Supplier[];
  observedPrices: SupplierObservedPrice[];
  costConfig: CostDistributionConfig;
  sales: Sale[];
  debts: any[];
}

const SNAPSHOT_CACHE_TTL_MS = 30_000;
const snapshotCache: Partial<Record<AssistantRole, { data: AssistantBusinessSnapshot; expiresAt: number }>> = {};
const snapshotInFlight: Partial<Record<AssistantRole, Promise<AssistantBusinessSnapshot>>> = {};

export function invalidateBusinessSnapshotCache(): void {
  delete snapshotCache.admin;
  delete snapshotCache.mama;
}

export async function loadBusinessSnapshotForRole(
  role: AssistantRole,
  options?: { force?: boolean }
): Promise<AssistantBusinessSnapshot> {
  const now = Date.now();
  const cached = snapshotCache[role];
  if (!options?.force && cached && cached.expiresAt > now) {
    return cached.data;
  }
  if (!options?.force && snapshotInFlight[role]) {
    return snapshotInFlight[role]!;
  }

  const promise = (async (): Promise<AssistantBusinessSnapshot> => {
    const db = getAssistantFirestore();
    if (!db) {
      return {
        expenses: [],
        recipes: [],
        catalog: DEFAULT_CATALOG,
        addOns: INITIAL_ADDONS,
        suppliers: [],
        observedPrices: [],
        costConfig: DEFAULT_COST_CONFIG,
        sales: [],
        debts: [],
      };
    }

    const [expSnap, recSnap, prodSnap, addonSnap, suppSnap, watchSnap, costSnap, salesSnap, debtsSnap] =
      await Promise.all([
        getDocs(collection(db, 'expenses')),
        getDocs(collection(db, 'recipes')),
        getDocs(collection(db, 'products')),
        getDocs(collection(db, 'addons')),
        getDocs(collection(db, 'suppliers')),
        getDoc(doc(db, 'settings', 'supplierPriceWatch')),
        getDoc(doc(db, 'settings', 'costConfig')),
        role === 'admin' ? getDocs(collection(db, 'sales')) : Promise.resolve(null),
        role === 'admin' ? getDoc(doc(db, 'settings', 'customerDebts')) : Promise.resolve(null),
      ]);

    const expenses = expSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as ExpenseItem[];
    const recipes = recSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as Recipe[];
    const catalog = prodSnap.empty
      ? DEFAULT_CATALOG
      : (prodSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as ProductCatalogItem[]);
    const addOns = addonSnap.empty
      ? INITIAL_ADDONS
      : (addonSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as AddOn[]);
    const suppliers = suppSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as Supplier[];
    const observedPrices: SupplierObservedPrice[] = watchSnap.exists()
      ? Array.isArray(watchSnap.data()?.items)
        ? watchSnap.data()?.items
        : []
      : [];
    const costConfig: CostDistributionConfig = costSnap.exists()
      ? { ...DEFAULT_COST_CONFIG, ...(costSnap.data() as any) }
      : DEFAULT_COST_CONFIG;
    const sales =
      role === 'admin' && salesSnap
        ? (salesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as Sale[])
        : [];
    const debts =
      role === 'admin' && debtsSnap && debtsSnap.exists()
        ? Array.isArray(debtsSnap.data()?.items)
          ? debtsSnap.data()?.items
          : []
        : [];

    const snapshot: AssistantBusinessSnapshot = {
      expenses,
      recipes,
      catalog,
      addOns,
      suppliers,
      observedPrices,
      costConfig,
      sales,
      debts,
    };
    snapshotCache[role] = { data: snapshot, expiresAt: Date.now() + SNAPSHOT_CACHE_TTL_MS };
    return snapshot;
  })();

  snapshotInFlight[role] = promise;
  try {
    return await promise;
  } finally {
    if (snapshotInFlight[role] === promise) {
      delete snapshotInFlight[role];
    }
  }
}

// ---------------------------------------------------------------------------
// Persistent Assistant Threads & Messages (Firestore)
// ---------------------------------------------------------------------------
export async function listAssistantThreads(
  ownerTelegramId: string,
  role: AssistantRole,
  maxItems = 30
): Promise<AssistantThread[]> {
  const db = getAssistantFirestore();
  if (!db) return [];
  try {
    const q =
      role === 'admin'
        ? query(collection(db, 'assistantThreads'), orderBy('updatedAt', 'desc'), limit(maxItems))
        : query(
            collection(db, 'assistantThreads'),
            where('ownerTelegramId', '==', ownerTelegramId),
            limit(maxItems)
          );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as AssistantThread[];
    rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return rows;
  } catch (err) {
    console.warn('[AssistantStore] Error listing threads:', err);
    return [];
  }
}

export async function createAssistantThread(params: {
  ownerTelegramId: string;
  ownerRole: AssistantRole;
  ownerName: string;
  title?: string;
}): Promise<AssistantThread> {
  const now = Date.now();
  const thread: AssistantThread = {
    id: `thr-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    ownerTelegramId: params.ownerTelegramId,
    ownerRole: params.ownerRole,
    ownerName: params.ownerName,
    title: (params.title || 'Nueva conversación').slice(0, 80),
    lastMessagePreview: '',
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
    activeContext: {},
  };

  const db = getAssistantFirestore();
  if (db) {
    await setDoc(doc(db, 'assistantThreads', thread.id), stripUndefinedForFirestore(thread));
  }
  return thread;
}

export async function getAssistantThread(threadId: string): Promise<AssistantThread | null> {
  const db = getAssistantFirestore();
  if (!db || !threadId) return null;
  try {
    const snap = await getDoc(doc(db, 'assistantThreads', threadId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as any) } as AssistantThread;
  } catch {
    return null;
  }
}

export async function updateAssistantThread(
  threadId: string,
  patch: Partial<Pick<AssistantThread, 'title' | 'lastMessagePreview' | 'updatedAt' | 'messageCount' | 'activeContext'>>
): Promise<void> {
  const db = getAssistantFirestore();
  if (!db || !threadId) return;
  await setDoc(
    doc(db, 'assistantThreads', threadId),
    stripUndefinedForFirestore({ ...patch, updatedAt: patch.updatedAt ?? Date.now() }),
    { merge: true }
  );
}

export async function deleteAssistantThread(threadId: string): Promise<void> {
  const db = getAssistantFirestore();
  if (!db || !threadId) return;
  const msgsSnap = await getDocs(collection(db, 'assistantThreads', threadId, 'messages'));
  await Promise.all(msgsSnap.docs.map((m) => deleteDoc(m.ref)));
  await deleteDoc(doc(db, 'assistantThreads', threadId));
}

export async function getAssistantThreadMessages(
  threadId: string,
  maxItems = 50
): Promise<AssistantMessage[]> {
  const db = getAssistantFirestore();
  if (!db || !threadId) return [];
  try {
    const q = query(
      collection(db, 'assistantThreads', threadId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as AssistantMessage[];
  } catch {
    return [];
  }
}

export async function appendAssistantMessage(
  threadId: string,
  msg: Omit<AssistantMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
): Promise<AssistantMessage> {
  const saved: AssistantMessage = {
    id: msg.id || `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    role: msg.role,
    text: msg.text,
    createdAt: msg.createdAt ?? Date.now(),
    ...(msg.cards && msg.cards.length > 0 ? { cards: msg.cards } : {}),
    ...(msg.draftIds && msg.draftIds.length > 0 ? { draftIds: msg.draftIds } : {}),
    ...(msg.toolsUsed && msg.toolsUsed.length > 0 ? { toolsUsed: msg.toolsUsed } : {}),
    ...(msg.error ? { error: true } : {}),
  };

  const db = getAssistantFirestore();
  if (db) {
    await setDoc(
      doc(db, 'assistantThreads', threadId, 'messages', saved.id),
      stripUndefinedForFirestore(saved)
    );
  }
  return saved;
}

export async function saveThreadActiveContext(
  threadId: string,
  ctx: AssistantActiveContext
): Promise<void> {
  await updateAssistantThread(threadId, { activeContext: ctx });
}

// ---------------------------------------------------------------------------
// Unified Editable Draft Cards (shared with Telegram `telegramExpenseDrafts`)
// ---------------------------------------------------------------------------
function mapLegacyExpenseDraftToCard(raw: any): EditableDraftCard | null {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  if (String(raw.id).startsWith('lock_')) return null;

  // Native Mini App editable draft format
  if (raw.kind === 'miniapp_draft' && (raw.tipo === 'expense' || raw.tipo === 'observed_price' || raw.tipo === 'recipe')) {
    return {
      id: String(raw.id),
      tipo: raw.tipo,
      source: raw.source === 'telegram' ? 'telegram' : 'miniapp',
      status: raw.status === 'confirmed' || raw.status === 'cancelled' ? raw.status : 'pending',
      title: String(raw.title || 'Borrador'),
      createdByTelegramId: raw.createdByTelegramId,
      createdByRole: raw.createdByRole,
      createdAt: Number(raw.createdAt || Date.now()),
      updatedAt: Number(raw.updatedAt || raw.createdAt || Date.now()),
      fecha: String(raw.fecha || ''),
      proveedor: raw.proveedor || undefined,
      tasaDolar: Number(raw.tasaDolar || 0),
      notas: raw.notas || undefined,
      expenseItems: Array.isArray(raw.expenseItems) ? raw.expenseItems : undefined,
      observedPrice: raw.observedPrice || undefined,
      recipe: raw.recipe || undefined,
      confirmedSummary: raw.confirmedSummary || undefined,
    };
  }

  // Legacy Telegram invoice draft (`TelegramExpenseDraft`)
  if (Array.isArray(raw.items) && raw.items.length > 0) {
    const legacy = raw as TelegramExpenseDraft;
    const items: EditableDraftExpenseItem[] = legacy.items.map((it, idx) => ({
      id: `item-${idx}`,
      nombre: it.nombre || `Insumo ${idx + 1}`,
      cantidad: Number(it.cantidad || 1),
      unidad: it.unidad || 'unidad',
      pesoOContenido: it.pesoOContenido || undefined,
      costoUSD: Number(it.costoUSD || 0),
      costoBs: Number(it.costoBs || 0),
      selected: it.seleccionado !== false,
    }));
    const statusMap: Record<string, 'pending' | 'confirmed' | 'cancelled'> = {
      pendiente: 'pending',
      confirmado: 'confirmed',
      cancelado: 'cancelled',
      pending: 'pending',
      confirmed: 'confirmed',
      cancelled: 'cancelled',
    };
    return {
      id: legacy.id,
      tipo: 'expense',
      source: 'telegram',
      status: statusMap[String(legacy.estado)] || 'pending',
      title: legacy.proveedor ? `Factura · ${legacy.proveedor}` : 'Factura enviada por Telegram',
      createdByTelegramId: legacy.chatId ? String(legacy.chatId) : undefined,
      createdAt: Number(legacy.createdAt || Date.now()),
      updatedAt: Number(legacy.createdAt || Date.now()),
      fecha: legacy.fecha || '',
      proveedor: legacy.proveedor || undefined,
      tasaDolar: Number(legacy.tasaDolar || 0),
      notas: legacy.notasGenerales || undefined,
      expenseItems: items,
    };
  }

  return null;
}

export async function listEditableDraftCards(maxItems = 25): Promise<EditableDraftCard[]> {
  const db = getAssistantFirestore();
  if (!db) return [];
  try {
    const snap = await getDocs(collection(db, 'telegramExpenseDrafts'));
    const cards: EditableDraftCard[] = [];
    for (const d of snap.docs) {
      const mapped = mapLegacyExpenseDraftToCard({ id: d.id, ...(d.data() as any) });
      if (mapped) cards.push(mapped);
    }
    cards.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    });
    return cards.slice(0, maxItems);
  } catch (err) {
    console.warn('[AssistantStore] Error listing drafts:', err);
    return [];
  }
}

export async function getEditableDraftCard(draftId: string): Promise<EditableDraftCard | null> {
  const db = getAssistantFirestore();
  if (!db || !draftId) return null;
  try {
    const snap = await getDoc(doc(db, 'telegramExpenseDrafts', draftId));
    if (!snap.exists()) return null;
    return mapLegacyExpenseDraftToCard({ id: snap.id, ...(snap.data() as any) });
  } catch {
    return null;
  }
}

export async function saveEditableDraftCard(card: EditableDraftCard): Promise<EditableDraftCard> {
  const db = getAssistantFirestore();
  if (db) {
    await setDoc(
      doc(db, 'telegramExpenseDrafts', card.id),
      stripUndefinedForFirestore({
        ...card,
        kind: 'miniapp_draft',
        updatedAt: Date.now(),
      }),
      { merge: true }
    );
  }
  return card;
}
