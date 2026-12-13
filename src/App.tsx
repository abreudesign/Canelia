import React, { Suspense, lazy, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  AddOn,
  CostDistributionConfig, 
  ExpenseItem, 
  ExternalInvestment, 
  ProductCatalogItem, 
  Recipe, 
  Sale, 
  Supplier, 
  SupplierObservedPrice,
  ViewTab 
} from './types';
import { 
  loadCatalog, 
  loadCostConfig, 
  loadExpensesFromStorage, 
  loadInvestmentsFromStorage, 
  loadRecipesFromStorage, 
  loadSalesFromStorage, 
  loadSheetsConfig, 
  loadSuppliersFromStorage, 
  loadTasaDolar,
  saveCatalog,
  saveCostConfig,
  saveExpensesToStorage,
  saveInvestmentsToStorage,
  saveRecipesToStorage,
  saveSalesToStorage,
  saveSheetsConfig,
  saveSuppliersToStorage,
  saveTasaDolar,
  saveThemeMode,
  getDeletedExpenseIds,
  markExpenseAsDeleted,
  unmarkExpenseAsDeleted,
  getDeletedInvestmentIds,
  markInvestmentAsDeleted,
  unmarkInvestmentAsDeleted,
  getDeletedRecipeIds,
  markRecipeAsDeleted,
  unmarkRecipeAsDeleted,
  getDeletedSaleIds,
  markSaleAsDeleted,
  unmarkSaleAsDeleted,
  getDeletedSupplierIds,
  markSupplierAsDeleted,
  unmarkSupplierAsDeleted,
  SheetsSyncConfig,
  UIStyleMode,
  loadUIStyleMode, 
  saveUIStyleMode,
  loadProducerName,
  saveProducerName,
  formatProducerLabel,
  getDeletedCatalogProductIds,
  markCatalogProductAsDeleted,
  unmarkCatalogProductAsDeleted,
  getAutoSyncedRecipeToCatalogIds,
  markRecipesAutoSyncedToCatalog,
  loadAddOnsFromStorage,
  saveAddOnsFromStorage,
  getDeletedAddOnIds,
  markAddOnAsDeleted,
  unmarkAddOnAsDeleted,
  loadObservedPricesFromStorage,
  saveObservedPricesToStorage,
  getDeletedObservedPriceIds,
  markObservedPriceAsDeleted,
  unmarkObservedPriceAsDeleted
} from './utils/storage';
import { calculateSummaries, matchProductInCatalog, parseYearMonth, reconcileSaleWithCatalog } from './utils/calculations';
import { fetchCurrentDolarVzlaRate } from './utils/dolarVzlaApi';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { SummaryCards } from './components/SummaryCards';
import { SalesTable } from './components/SalesTable';
import { recalculateAllRecipes, recalculateRecipeCosts, applyExpensePriceToRecipes } from './utils/recipeCostEngine';
import { buildCatalogItemFromRecipe, findLinkedCatalogProduct, getSuggestedRecipePriceUSD } from './utils/recipeToCatalog';
import { INITIAL_RECIPES, BATCH_20261126_EXPENSES, BATCH_20261126_RELINK_MAP } from './data/initialData';
import { VoiceOrderButton } from './components/VoiceOrderButton';
import type { RecipeToCatalogEntry } from './components/RecipeToCatalogModal';
import { MotionConfig } from 'motion/react';
import {
  CardsGridSkeleton,
  CatalogSkeleton,
  ExpensesSkeleton,
  PageSectionSkeleton,
} from './components/LoadingSkeletons';

const ResumenView = lazy(() => import('./components/ResumenView').then((m) => ({ default: m.ResumenView })));
const ExpensesView = lazy(() => import('./components/ExpensesView').then((m) => ({ default: m.ExpensesView })));
const RecipesView = lazy(() => import('./components/RecipesView').then((m) => ({ default: m.RecipesView })));
const ProductsCatalogView = lazy(() => import('./components/ProductsCatalogView').then((m) => ({ default: m.ProductsCatalogView })));
const SaleModal = lazy(() => import('./components/SaleModal').then((m) => ({ default: m.SaleModal })));
const SettingsModal = lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const GoogleSheetsSyncModal = lazy(() => import('./components/GoogleSheetsSyncModal').then((m) => ({ default: m.GoogleSheetsSyncModal })));
const CloudSyncModal = lazy(() => import('./components/CloudSyncModal').then((m) => ({ default: m.CloudSyncModal })));
const ReceiptModal = lazy(() => import('./components/ReceiptModal').then((m) => ({ default: m.ReceiptModal })));
const TelegramBotModal = lazy(() => import('./components/TelegramBotModal').then((m) => ({ default: m.TelegramBotModal })));

const fireConfetti = (opts: Record<string, any>) => {
  import('canvas-confetti')
    .then((m) => m.default(opts))
    .catch(() => {});
};
import { 
  TelegramBotConfig, 
  loadTelegramConfig, 
  saveTelegramConfig, 
  startTelegramPolling,
  syncTelegramConfigToBackend,
  fetchRecentServerSales
} from './utils/telegramBot';
import { auth, getRedirectResult, onAuthStateChanged, User } from './firebase';
import { AlertTriangle, Receipt, X } from 'lucide-react';
import { 
  syncSaleToGoogleSheets, 
  deleteSaleFromGoogleSheets, 
  syncExpenseToGoogleSheets, 
  deleteExpenseFromGoogleSheets 
} from './utils/googleSheetsSync';
import { 
  subscribeToCloudSales, 
  saveSaleToCloud, 
  deleteSaleFromCloud, 
  bulkUploadSalesToCloud,
  subscribeToCloudCatalog,
  bulkUploadCatalogToCloud,
  deleteCatalogProductFromCloud,
  saveCostConfigToCloud,
  subscribeToCloudCostConfig,
  subscribeToCloudExpenses,
  saveExpenseToCloud,
  deleteExpenseFromCloud,
  bulkUploadExpensesToCloud,
  subscribeToCloudSuppliers,
  saveSupplierToCloud,
  deleteSupplierFromCloud,
  deleteMultipleSuppliersFromCloud,
  bulkUploadSuppliersToCloud,
  subscribeToCloudInvestments,
  saveInvestmentToCloud,
  deleteInvestmentFromCloud,
  bulkUploadInvestmentsToCloud,
  subscribeToCloudRecipes,
  saveRecipeToCloud,
  deleteRecipeFromCloud,
  bulkUploadRecipesToCloud,
  subscribeToCloudAddOns,
  saveAddOnToCloud,
  deleteAddOnFromCloud,
  bulkUploadAddOnsToCloud,
  subscribeToCloudObservedPrices,
  saveObservedPricesToCloud,
  isQuotaExhaustedError,
  subscribeToQuotaExhausted
} from './utils/cloudSync';

export default function App() {
  // Style state (dark mode locked for v1)
  const [uiStyle, setUiStyle] = useState<UIStyleMode>(loadUIStyleMode);
  const [producerName, setProducerName] = useState<string>(loadProducerName);

  // Application Data States
  const [sales, setSales] = useState<Sale[]>([]);
  const [config, setConfig] = useState<CostDistributionConfig>(loadCostConfig);
  const [catalog, setCatalog] = useState<ProductCatalogItem[]>(loadCatalog);
  const [sheetsConfig, setSheetsConfig] = useState<SheetsSyncConfig>(loadSheetsConfig);
  const [defaultTasa, setDefaultTasa] = useState(865);
  const [expenses, setExpenses] = useState<ExpenseItem[]>(loadExpensesFromStorage);
  const [suppliers, setSuppliers] = useState<Supplier[]>(loadSuppliersFromStorage);
  const [observedPrices, setObservedPrices] = useState<SupplierObservedPrice[]>(loadObservedPricesFromStorage);
  const [investments, setInvestments] = useState<ExternalInvestment[]>(loadInvestmentsFromStorage);
  const [recipes, setRecipes] = useState<Recipe[]>(loadRecipesFromStorage);
  const [addOns, setAddOns] = useState<AddOn[]>(loadAddOnsFromStorage);
  const [tasaDolarActual, setTasaDolarActual] = useState<number>(loadTasaDolar);

  // Firebase Auth and Cloud Sync States
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isCloudSyncOpen, setIsCloudSyncOpen] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'synced' | 'syncing' | 'offline' | 'disconnected' | 'quota-exhausted'>('disconnected');
  const [isCloudCatalogReady, setIsCloudCatalogReady] = useState(false);
  const [isCloudRecipesReady, setIsCloudRecipesReady] = useState(false);

  // Navigation and Filter States
  const [activeTab, setActiveTab] = useState<ViewTab>('ventas');
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number | 'all'>(() => {
    // Current actual month automatically on load (e.g. 9 for September)
    return new Date().getMonth() + 1;
  });
  const [currencyMode, setCurrencyMode] = useState<'Bs' | 'USD' | 'both'>('both');

  // Left Sidebar Expand / Collapse States
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('canelia_sidebar_collapsed');
      return saved !== null ? JSON.parse(saved) : false;
    } catch {
      return false;
    }
  });
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const toggleSidebarCollapse = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('canelia_sidebar_collapsed', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Modal States
  const [isSaleModalOpen, setIsSaleModalOpen] = useState(false);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSheetsSyncOpen, setIsSheetsSyncOpen] = useState(false);
  const [receiptModalSale, setReceiptModalSale] = useState<Sale | null>(null);
  const [recentSaleToast, setRecentSaleToast] = useState<Sale | null>(null);
  const [isTelegramModalOpen, setIsTelegramModalOpen] = useState(false);
  const [telegramConfig, setTelegramConfig] = useState<TelegramBotConfig>(loadTelegramConfig);

  const currentUserUidRef = useRef<string | undefined>(undefined);
  currentUserUidRef.current = currentUser?.uid;
  const lastTelegramSyncFingerprintRef = useRef<string>('');
  const recentToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showRecentSaleToast = useCallback((sale: Sale) => {
    setRecentSaleToast(sale);
    if (recentToastTimerRef.current) {
      clearTimeout(recentToastTimerRef.current);
    }
    recentToastTimerRef.current = setTimeout(() => {
      setRecentSaleToast((prev) => (prev?.id === sale.id ? null : prev));
    }, 10000);
  }, []);

  useEffect(() => {
    return () => {
      if (recentToastTimerRef.current) {
        clearTimeout(recentToastTimerRef.current);
      }
    };
  }, []);

  // Enforce forced dark mode on documentElement and storage
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('dark');
    root.classList.remove('light');
    saveThemeMode('dark');
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (uiStyle === 'classic') {
      root.classList.add('style-classic');
      root.classList.remove('style-luminous');
    } else {
      root.classList.add('style-luminous');
      root.classList.remove('style-classic');
    }
    saveUIStyleMode(uiStyle);
  }, [uiStyle]);

  const toggleUIStyle = () => {
    setUiStyle((prev) => (prev === 'luminous' ? 'classic' : 'luminous'));
  };

  const handleSaveProducerName = (name: string) => {
    const clean = name.trim();
    setProducerName(clean);
    saveProducerName(clean);
  };

  // Load initial sales on mount & fetch live Euro rate from dolarvzla.com
  useEffect(() => {
    const loaded = loadSalesFromStorage();
    const currentCat = loadCatalog();
    const currentCfg = loadCostConfig();

    // Auto-reconcile sales with custom catalog product margins (e.g. Torta Pequeña at 39.9%)
    const reconciled = loaded.map((s) => reconcileSaleWithCatalog(s, currentCat, currentCfg));
    setSales(reconciled);
    saveSalesToStorage(reconciled);

    // Fetch latest live Euro BCV and Dolar BCV rates from dolarvzla.com
    fetchCurrentDolarVzlaRate().then((rate) => {
      if (rate) {
        if (rate.eur > 0) {
          setDefaultTasa(Number(rate.eur.toFixed(2)));
        }
        if (rate.usd > 0) {
          setTasaDolarActual(Number(rate.usd.toFixed(2)));
          saveTasaDolar(Number(rate.usd.toFixed(2)));
        }
      }
    });

    // Complete Google redirect sign-in if returning from auth/popup-blocked fallback
    getRedirectResult(auth).catch((err) => {
      console.warn('Redirect sign-in check:', err?.message || err);
    });

    // Listen to Firebase authentication state
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      if (user) {
        setCloudSyncStatus((prev) => (prev === 'synced' || prev === 'quota-exhausted' ? prev : 'syncing'));
      }
    });

    return () => unsubscribeAuth();
  }, []);

  // Subscribe to quota exhausted state to notify user gracefully
  useEffect(() => {
    return subscribeToQuotaExhausted((exhausted) => {
      if (exhausted) {
        setCloudSyncStatus('quota-exhausted');
      }
    });
  }, []);

  // Real-time synchronization with Cloud Firestore across PC, mobile, Vercel & Telegram
  useEffect(() => {
    setCloudSyncStatus('syncing');

    // Subscribe to cloud sales
    const unsubSales = subscribeToCloudSales(
      (cloudSales) => {
        const deletedSaleIds = getDeletedSaleIds();
        const activeCloudSales = cloudSales.filter((s) => !deletedSaleIds.has(s.id));

        // Initial one-time sync only if cloud is completely empty on first connection
        const initialSalesSynced = localStorage.getItem('ventas_initial_sales_synced');
        const activeUid = auth.currentUser?.uid;
        if (!initialSalesSynced && activeCloudSales.length === 0 && activeUid) {
          const localSales = (loadSalesFromStorage() || []).filter((s) => !deletedSaleIds.has(s.id));
          if (localSales.length > 0) {
            localStorage.setItem('ventas_initial_sales_synced', 'true');
            bulkUploadSalesToCloud(localSales, activeUid).catch((err) => {
              if (isQuotaExhaustedError(err)) {
                setCloudSyncStatus('quota-exhausted');
              } else {
                console.error('Error uploading initial sales:', err);
              }
            });
            return;
          }
        }
        localStorage.setItem('ventas_initial_sales_synced', 'true');

        const currentCat = loadCatalog();
        const currentCfg = loadCostConfig();
        const reconciledCloudSales = activeCloudSales.map((s) => reconcileSaleWithCatalog(s, currentCat, currentCfg));
        reconciledCloudSales.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setSales(reconciledCloudSales);
        saveSalesToStorage(reconciledCloudSales);
        setCloudSyncStatus((prev) => (prev === 'quota-exhausted' ? 'quota-exhausted' : 'synced'));
      },
      (err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.warn('Could not sync cloud sales:', err);
          setCloudSyncStatus('offline');
        }
      }
    );

    const cloudReadyFallbackTimer = setTimeout(() => {
      setIsCloudCatalogReady(true);
      setIsCloudRecipesReady(true);
    }, 2000);

    // Subscribe to cloud catalog
    const unsubCatalog = subscribeToCloudCatalog((cloudCatalog) => {
      if (cloudCatalog && cloudCatalog.length > 0) {
        const deletedCatIds = getDeletedCatalogProductIds();
        const activeCloudCatalog = cloudCatalog.filter((c) => !deletedCatIds.has(c.id));
        if (activeCloudCatalog.length > 0) {
          setCatalog(activeCloudCatalog);
          saveCatalog(activeCloudCatalog);
        }
      }
      setIsCloudCatalogReady(true);
    });

    // Subscribe to cloud cost config
    const unsubConfig = subscribeToCloudCostConfig((cloudCfg) => {
      if (cloudCfg) {
        setConfig(cloudCfg);
        saveCostConfig(cloudCfg);
      }
    });

    // Subscribe to cloud expenses
    const unsubExpenses = subscribeToCloudExpenses((cloudExpenses) => {
      const deletedExpenseIds = getDeletedExpenseIds();
      const activeExpenses = cloudExpenses.filter((e) => !deletedExpenseIds.has(e.id));

      // Initial one-time sync only if cloud is completely empty on first connection
      const initialExpensesSynced = localStorage.getItem('ventas_initial_expenses_synced');
      const activeUid = auth.currentUser?.uid;
      if (!initialExpensesSynced && activeExpenses.length === 0 && activeUid) {
        const localExp = (loadExpensesFromStorage() || []).filter((e) => !deletedExpenseIds.has(e.id));
        if (localExp.length > 0) {
          localStorage.setItem('ventas_initial_expenses_synced', 'true');
          bulkUploadExpensesToCloud(localExp, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error bulk uploading initial expenses to cloud:', err);
            }
          });
          return;
        }
      }
      localStorage.setItem('ventas_initial_expenses_synced', 'true');

      const batchCloudExpSeeded = localStorage.getItem('canelia_batch_20261126_cloud_expenses_v1') === 'true';
      if (!batchCloudExpSeeded) {
        const existingExpIds = new Set(activeExpenses.map((e) => e.id));
        const missingBatchExpenses = BATCH_20261126_EXPENSES.filter(
          (exp) => !existingExpIds.has(exp.id) && !deletedExpenseIds.has(exp.id)
        );
        if (missingBatchExpenses.length > 0) {
          activeExpenses.unshift(...missingBatchExpenses);
          missingBatchExpenses.forEach((exp) => {
            saveExpenseToCloud(exp, activeUid).catch((err) => {
              if (isQuotaExhaustedError(err)) {
                setCloudSyncStatus('quota-exhausted');
              } else {
                console.error(`Error seeding ${exp.nombre} expense to cloud:`, err);
              }
            });
          });
        }
        localStorage.setItem('canelia_batch_20261126_cloud_expenses_v1', 'true');
      }

      activeExpenses.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setExpenses(activeExpenses);
      saveExpensesToStorage(activeExpenses);
      setCloudSyncStatus((prev) => (prev === 'quota-exhausted' ? 'quota-exhausted' : 'synced'));
    });

    // Subscribe to cloud suppliers
    const unsubSuppliers = subscribeToCloudSuppliers((cloudSuppliers) => {
      const deletedSupplierIds = getDeletedSupplierIds();
      const activeSuppliers = cloudSuppliers.filter((s) => !deletedSupplierIds.has(s.id));

      // Initial one-time sync only if cloud is completely empty on first connection
      const initialSuppliersSynced = localStorage.getItem('ventas_initial_suppliers_synced');
      const activeUid = auth.currentUser?.uid;
      if (!initialSuppliersSynced && activeSuppliers.length === 0 && activeUid) {
        const localSupp = (loadSuppliersFromStorage() || []).filter((s) => !deletedSupplierIds.has(s.id));
        if (localSupp.length > 0) {
          localStorage.setItem('ventas_initial_suppliers_synced', 'true');
          bulkUploadSuppliersToCloud(localSupp, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error bulk uploading initial suppliers to cloud:', err);
            }
          });
          return;
        }
      }
      localStorage.setItem('ventas_initial_suppliers_synced', 'true');

      activeSuppliers.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
      setSuppliers(activeSuppliers);
      saveSuppliersToStorage(activeSuppliers);
    });

    // Subscribe to cloud investments
    const unsubInvestments = subscribeToCloudInvestments((cloudInvestments) => {
      const deletedInvestmentIds = getDeletedInvestmentIds();
      const activeInvestments = cloudInvestments.filter((inv) => !deletedInvestmentIds.has(inv.id));

      // Initial one-time sync only if cloud is completely empty on first connection
      const initialInvestmentsSynced = localStorage.getItem('ventas_initial_investments_synced');
      const activeUid = auth.currentUser?.uid;
      if (!initialInvestmentsSynced && activeInvestments.length === 0 && activeUid) {
        const localInv = (loadInvestmentsFromStorage() || []).filter((inv) => !deletedInvestmentIds.has(inv.id));
        if (localInv.length > 0) {
          localStorage.setItem('ventas_initial_investments_synced', 'true');
          bulkUploadInvestmentsToCloud(localInv, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error bulk uploading initial investments to cloud:', err);
            }
          });
          return;
        }
      }
      localStorage.setItem('ventas_initial_investments_synced', 'true');

      activeInvestments.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setInvestments(activeInvestments);
      saveInvestmentsToStorage(activeInvestments);
    });

    const unsubRecipes = subscribeToCloudRecipes((cloudRecipes) => {
      const deletedIds = getDeletedRecipeIds();
      const activeRecipes = cloudRecipes.filter((r) => !deletedIds.has(r.id));

      const activeUid = auth.currentUser?.uid;
      if (activeRecipes.length === 0 && activeUid) {
        const initialSynced = localStorage.getItem('canelia_initial_recipes_synced');
        if (!initialSynced) {
          const localRec = loadRecipesFromStorage();
          bulkUploadRecipesToCloud(localRec, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error bulk uploading initial recipes to cloud:', err);
            }
          });
          return;
        }
      }
      localStorage.setItem('canelia_initial_recipes_synced', 'true');

      const cloudSeedConfigs = [
        { id: 'rec-roles-canela-16', key: 'canelia_roles_canela_cloud_seeded_v1' },
        { id: 'rec-galletas-craqueladas-22', key: 'canelia_galletas_craqueladas_cloud_seeded_v1' },
        { id: 'rec-borek-empanada-turca', key: 'canelia_borek_cloud_seeded_v1' },
        { id: 'rec-torta-fria-fresa', key: 'canelia_torta_fria_fresa_cloud_seeded_v1' },
        { id: 'rec-torta-tres-leches', key: 'canelia_torta_tres_leches_cloud_seeded_v1' },
        { id: 'prep-crema-pastelera-fresas', key: 'canelia_prep_crema_pastelera_cloud_seeded_v1' },
        { id: 'prep-nevado', key: 'canelia_prep_nevado_cloud_seeded_v1' },
        { id: 'prep-almibar', key: 'canelia_prep_almibar_cloud_seeded_v1' },
        { id: 'prep-bizcocho', key: 'canelia_prep_bizcocho_cloud_seeded_v1' },
      ];

      const currentExp = loadExpensesFromStorage();
      for (const { id, key } of cloudSeedConfigs) {
        const seedRecipe = INITIAL_RECIPES.find((r) => r.id === id);
        const alreadyCloudSeeded = localStorage.getItem(key) === 'true';
        if (
          seedRecipe &&
          !alreadyCloudSeeded &&
          !deletedIds.has(seedRecipe.id) &&
          !activeRecipes.some((r) => r.id === seedRecipe.id)
        ) {
          const calculatedSeed = recalculateRecipeCosts(seedRecipe, currentExp, defaultTasa || tasaDolarActual);
          activeRecipes.unshift(calculatedSeed);
          localStorage.setItem(key, 'true');
          saveRecipeToCloud(calculatedSeed, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error(`Error seeding ${seedRecipe.nombre} recipe to cloud:`, err);
            }
          });
        }
      }

      const galletasSeed = INITIAL_RECIPES.find((r) => r.id === 'rec-galletas-craqueladas-22');
      const galletasCloudProjSeeded = localStorage.getItem('canelia_galletas_cloud_proj_v2') === 'true';
      if (galletasSeed?.proyeccionPrecios && !galletasCloudProjSeeded) {
        const existingIdx = activeRecipes.findIndex((r) => r.id === galletasSeed.id);
        if (existingIdx !== -1 && (!activeRecipes[existingIdx].proyeccionPrecios || activeRecipes[existingIdx].proyeccionPrecios!.length === 0)) {
          const upgraded: Recipe = {
            ...activeRecipes[existingIdx],
            proyeccionPrecios: galletasSeed.proyeccionPrecios,
            updatedAt: Date.now(),
          };
          activeRecipes[existingIdx] = upgraded;
          saveRecipeToCloud(upgraded, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error updating Galletas Craqueladas price projection to cloud:', err);
            }
          });
        }
        localStorage.setItem('canelia_galletas_cloud_proj_v2', 'true');
      }

      const batchCloudRelinked = localStorage.getItem('canelia_batch_20261126_cloud_relink_v1') === 'true';
      if (!batchCloudRelinked) {
        const batchIds = new Set(BATCH_20261126_EXPENSES.map((e) => e.id));
        const combinedExp = [
          ...BATCH_20261126_EXPENSES,
          ...currentExp.filter((e) => !batchIds.has(e.id)),
        ];
        const relinkedToSync: Recipe[] = [];

        for (let i = 0; i < activeRecipes.length; i++) {
          const rec = activeRecipes[i];
          let touched = false;
          const nextIngs = (rec.ingredientes || []).map((ing) => {
            const nextId = ing.matchedExpenseId ? BATCH_20261126_RELINK_MAP[ing.matchedExpenseId] : undefined;
            if (nextId && nextId !== ing.matchedExpenseId) {
              touched = true;
              return { ...ing, matchedExpenseId: nextId };
            }
            return ing;
          });
          if (touched) {
            const recalculated = recalculateRecipeCosts(
              { ...rec, ingredientes: nextIngs },
              combinedExp,
              defaultTasa || tasaDolarActual
            );
            activeRecipes[i] = recalculated;
            relinkedToSync.push(recalculated);
          }
        }

        if (relinkedToSync.length > 0) {
          bulkUploadRecipesToCloud(relinkedToSync, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error syncing relinked batch recipe prices to cloud:', err);
            }
          });
        }
        localStorage.setItem('canelia_batch_20261126_cloud_relink_v1', 'true');
      }

      const zanahoriaCloudUpdated = localStorage.getItem('canelia_zanahoria_nueces_45g_cloud_v1') === 'true';
      if (!zanahoriaCloudUpdated) {
        const zIdx = activeRecipes.findIndex(
          (r) =>
            r.id === 'recipe-1794637240198-lnts4' ||
            (r.nombre || '').toLowerCase().includes('zanahoria')
        );
        if (zIdx !== -1) {
          const zRecipe = activeRecipes[zIdx];
          let zTouched = false;
          const nextZIngs = (zRecipe.ingredientes || []).map((ing) => {
            if (
              (ing.id === 'ing-1794637521074-tmoxa' || /nueces|nuez/i.test(ing.nombreInsumo || '')) &&
              ing.cantidadConsumo !== 45
            ) {
              zTouched = true;
              return { ...ing, cantidadConsumo: 45 };
            }
            return ing;
          });
          if (zTouched) {
            const batchIds = new Set(BATCH_20261126_EXPENSES.map((e) => e.id));
            const combinedExp = [
              ...BATCH_20261126_EXPENSES,
              ...currentExp.filter((e) => !batchIds.has(e.id)),
            ];
            const recalculatedZ = recalculateRecipeCosts(
              { ...zRecipe, ingredientes: nextZIngs },
              combinedExp,
              defaultTasa || tasaDolarActual
            );
            activeRecipes[zIdx] = recalculatedZ;
            saveRecipeToCloud(recalculatedZ, activeUid).catch((err) => {
              if (isQuotaExhaustedError(err)) {
                setCloudSyncStatus('quota-exhausted');
              } else {
                console.error('Error syncing Torta de Zanahoria 45g nueces to cloud:', err);
              }
            });
          }
          localStorage.setItem('canelia_zanahoria_nueces_45g_cloud_v1', 'true');
        }
      }

      const decimalCloudRecalc = localStorage.getItem('canelia_decimal_recalc_cloud_v1') === 'true';
      if (!decimalCloudRecalc) {
        const batchIds = new Set(BATCH_20261126_EXPENSES.map((e) => e.id));
        const combinedExp = [
          ...BATCH_20261126_EXPENSES,
          ...currentExp.filter((e) => !batchIds.has(e.id)),
        ];
        const recalcToSync: Recipe[] = [];

        for (let i = 0; i < activeRecipes.length; i++) {
          const rec = activeRecipes[i];
          if (rec.id === 'recipe-1794637240198-lnts4' || (rec.nombre || '').toLowerCase().includes('zanahoria')) {
            const recalculated = recalculateRecipeCosts(rec, combinedExp, defaultTasa || tasaDolarActual);
            if (Math.abs((recalculated.costoTotalProduccionUSD || 0) - (rec.costoTotalProduccionUSD || 0)) > 0.005) {
              activeRecipes[i] = recalculated;
              recalcToSync.push(recalculated);
            }
          } else if (rec.id === 'rec-galletas-craqueladas-22') {
            let glassTouched = false;
            const nextIngs = (rec.ingredientes || []).map((ing) => {
              if (/glass/i.test(ing.nombreInsumo || '') && ing.matchedExpenseId === 'exp-tg-d_ta2bbq4om-8') {
                glassTouched = true;
                return { ...ing, matchedExpenseId: 'exp-1793819928949-urfio' };
              }
              return ing;
            });
            if (glassTouched) {
              const recalculated = recalculateRecipeCosts(
                { ...rec, ingredientes: nextIngs },
                combinedExp,
                defaultTasa || tasaDolarActual
              );
              activeRecipes[i] = recalculated;
              recalcToSync.push(recalculated);
            }
          }
        }

        if (recalcToSync.length > 0) {
          bulkUploadRecipesToCloud(recalcToSync, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error syncing decimal/glass recipe recalculations to cloud:', err);
            }
          });
        }
        localStorage.setItem('canelia_decimal_recalc_cloud_v1', 'true');
      }

      const borekCloudPricesV3 = localStorage.getItem('canelia_borek_prices_cloud_v3') === 'true';
      const borekSeedV3 = INITIAL_RECIPES.find((r) => r.id === 'rec-borek-empanada-turca');
      if (borekSeedV3 && !borekCloudPricesV3 && !deletedIds.has(borekSeedV3.id)) {
        const bIdx = activeRecipes.findIndex((r) => r.id === borekSeedV3.id);
        if (bIdx === -1 || (activeRecipes[bIdx].ingredientes?.length || 0) < 17) {
          const batchIds = new Set(BATCH_20261126_EXPENSES.map((e) => e.id));
          const combinedExp = [
            ...BATCH_20261126_EXPENSES,
            ...currentExp.filter((e) => !batchIds.has(e.id)),
          ];
          const recalcBorek = recalculateRecipeCosts(
            {
              ...borekSeedV3,
              createdAt: bIdx !== -1 ? (activeRecipes[bIdx].createdAt || borekSeedV3.createdAt) : borekSeedV3.createdAt,
            },
            combinedExp,
            defaultTasa || tasaDolarActual
          );
          if (bIdx === -1) {
            activeRecipes.unshift(recalcBorek);
          } else {
            activeRecipes[bIdx] = recalcBorek;
          }
          saveRecipeToCloud(recalcBorek, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error syncing Börek v3 sheet to cloud:', err);
            }
          });
        }
        localStorage.setItem('canelia_borek_prices_cloud_v3', 'true');
      }

      const borekCloudProjSeeded = localStorage.getItem('canelia_borek_cloud_proj_v1') === 'true';
      if (borekSeedV3?.proyeccionPrecios && !borekCloudProjSeeded) {
        const existingBorekIdx = activeRecipes.findIndex((r) => r.id === borekSeedV3.id);
        if (
          existingBorekIdx !== -1 &&
          (!activeRecipes[existingBorekIdx].proyeccionPrecios || activeRecipes[existingBorekIdx].proyeccionPrecios!.length === 0)
        ) {
          const porc = activeRecipes[existingBorekIdx].rendimientoPorciones || 8;
          const upgradedBorek: Recipe = {
            ...activeRecipes[existingBorekIdx],
            proyeccionPrecios: borekSeedV3.proyeccionPrecios.map((sc) => ({
              ...sc,
              unidadesVenta: porc,
              sublabel: `${porc} porciones ($${(porc * sc.precioUnitarioUSD).toFixed(2)} bandeja)`,
            })),
            updatedAt: Date.now(),
          };
          activeRecipes[existingBorekIdx] = upgradedBorek;
          saveRecipeToCloud(upgradedBorek, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error updating Börek price projection to cloud:', err);
            }
          });
        }
        localStorage.setItem('canelia_borek_cloud_proj_v1', 'true');
      }

      const rolesSeedForProj = INITIAL_RECIPES.find((r) => r.id === 'rec-roles-canela-16');
      const rolesCloudProjSeeded = localStorage.getItem('canelia_roles_cloud_proj_v1') === 'true';
      if (rolesSeedForProj?.proyeccionPrecios && !rolesCloudProjSeeded) {
        const existingRolesIdx = activeRecipes.findIndex((r) => r.id === rolesSeedForProj.id);
        if (
          existingRolesIdx !== -1 &&
          (!activeRecipes[existingRolesIdx].proyeccionPrecios || activeRecipes[existingRolesIdx].proyeccionPrecios!.length === 0)
        ) {
          const porc = activeRecipes[existingRolesIdx].rendimientoPorciones || 16;
          const upgradedRoles: Recipe = {
            ...activeRecipes[existingRolesIdx],
            proyeccionPrecios: rolesSeedForProj.proyeccionPrecios.map((sc) => ({
              ...sc,
              unidadesVenta: porc,
              sublabel: `${porc} roles ($${(porc * sc.precioUnitarioUSD).toFixed(2)} bandeja)`,
            })),
            updatedAt: Date.now(),
          };
          activeRecipes[existingRolesIdx] = upgradedRoles;
          saveRecipeToCloud(upgradedRoles, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error updating Roles de Canela price projection to cloud:', err);
            }
          });
        }
        localStorage.setItem('canelia_roles_cloud_proj_v1', 'true');
      }

      activeRecipes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setRecipes(activeRecipes);
      saveRecipesToStorage(activeRecipes);
      setIsCloudRecipesReady(true);
    });

    const unsubAddOns = subscribeToCloudAddOns((cloudAddOns) => {
      const deletedIds = getDeletedAddOnIds();
      const activeAddOns = cloudAddOns.filter((a) => !deletedIds.has(a.id));
      const activeUid = auth.currentUser?.uid;
      if (activeAddOns.length === 0 && activeUid) {
        const initialSynced = localStorage.getItem('canelia_initial_addons_synced');
        if (!initialSynced) {
          const localAddOns = loadAddOnsFromStorage();
          bulkUploadAddOnsToCloud(localAddOns, activeUid).catch((err) => {
            if (isQuotaExhaustedError(err)) {
              setCloudSyncStatus('quota-exhausted');
            } else {
              console.error('Error bulk uploading initial add-ons to cloud:', err);
            }
          });
          return;
        }
      }
      localStorage.setItem('canelia_initial_addons_synced', 'true');
      activeAddOns.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setAddOns(activeAddOns);
      saveAddOnsFromStorage(activeAddOns);
    });

    const unsubObservedPrices = subscribeToCloudObservedPrices((cloudObserved) => {
      const deletedIds = getDeletedObservedPriceIds();
      const activeObserved = cloudObserved
        .filter((item) => item && !deletedIds.has(item.id))
        .map((item) => ({ ...item, esCompraReal: false as const }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setObservedPrices(activeObserved);
      saveObservedPricesToStorage(activeObserved);
    });

    return () => {
      clearTimeout(cloudReadyFallbackTimer);
      unsubSales();
      unsubCatalog();
      unsubConfig();
      unsubExpenses();
      unsubSuppliers();
      unsubInvestments();
      unsubRecipes();
      unsubAddOns();
      unsubObservedPrices();
    };
  }, []);

  // Sync Telegram config to backend server (24/7 polling/webhook) and fall back to browser polling only if backend is unavailable
  useEffect(() => {
    let isCancelled = false;
    let stopClientPolling: (() => void) | null = null;
    let recentSyncTimer: ReturnType<typeof setInterval> | null = null;
    let useBackendPollingSync = false;

    const handleIncomingSale = async (newSale: Sale) => {
      const deletedSaleIds = getDeletedSaleIds();
      if (deletedSaleIds.has(newSale.id)) return;

      let wasAdded = false;
      setSales((prev) => {
        if (prev.some((s) => s.id === newSale.id)) return prev;
        wasAdded = true;
        const updated = [newSale, ...prev];
        saveSalesToStorage(updated);
        return updated;
      });

      if (!wasAdded) return;

      const { year, month } = parseYearMonth(newSale.fecha);
      if (year && month) {
        setSelectedYear(year);
        setSelectedMonth(month);
      }

      try {
        await saveSaleToCloud(newSale, currentUserUidRef.current);
      } catch (e) {
        if (isQuotaExhaustedError(e)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error saving telegram order to cloud:', e);
        }
      }

      showRecentSaleToast(newSale);
    };

    const syncRecentFromBackend = async () => {
      if (isCancelled || !useBackendPollingSync) return;
      const serverSales = await fetchRecentServerSales();
      if (isCancelled || serverSales.length === 0) return;

      const deletedSaleIds = getDeletedSaleIds();
      setSales((prev) => {
        const existingIds = new Set(prev.map((s) => s.id));
        const newlyAdded = serverSales.filter((s) => !existingIds.has(s.id) && !deletedSaleIds.has(s.id));
        if (newlyAdded.length === 0) return prev;

        const merged = [...newlyAdded, ...prev].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        saveSalesToStorage(merged);
        showRecentSaleToast(newlyAdded[0]);
        return merged;
      });
    };

    const payloadFingerprint = JSON.stringify({
      telegramConfig,
      catalog,
      addOns,
      config,
      defaultTasa,
      sheetsWebhookUrl: sheetsConfig.webhookUrl || '',
      sheetsAutoSync: Boolean(sheetsConfig.autoSync),
    });

    const setupTelegramSync = async () => {
      if (lastTelegramSyncFingerprintRef.current === payloadFingerprint) {
        return;
      }
      lastTelegramSyncFingerprintRef.current = payloadFingerprint;

      // Sync catalog/addOns/rates/config to backend WITHOUT wiping existing Firestore botToken when localStorage is empty
      const backendStatus = await syncTelegramConfigToBackend({
        config: telegramConfig,
        catalog,
        addOns,
        costConfig: config,
        defaultTasa,
        sheetsConfig: {
          webhookUrl: sheetsConfig.webhookUrl,
          autoSync: sheetsConfig.autoSync,
        },
      });

      if (isCancelled) return;

      // If server already has an active bot configured in Firestore, hydrate local state (e.g. new browser/device)
      if (backendStatus?.isConnected && backendStatus.backendActive) {
        if (!telegramConfig.isConnected) {
          const hydrated: TelegramBotConfig = {
            ...telegramConfig,
            botUsername: backendStatus.botUsername || telegramConfig.botUsername,
            botName: backendStatus.botName || telegramConfig.botName,
            authorizedChatId: backendStatus.authorizedChatId ?? telegramConfig.authorizedChatId,
            autoConfirmSale: backendStatus.autoConfirmSale ?? telegramConfig.autoConfirmSale ?? true,
            isConnected: true,
          };
          setTelegramConfig(hydrated);
          saveTelegramConfig(hydrated);
        }

        // Backend server is actively polling or listening via Webhook!
        if (backendStatus.mode !== 'webhook') {
          useBackendPollingSync = true;
          await syncRecentFromBackend();
          recentSyncTimer = setInterval(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
              syncRecentFromBackend();
            }
          }, 6000);
        }
        return;
      }

      if (!telegramConfig.isConnected || !telegramConfig.botToken) {
        return;
      }

      // Fallback: browser-side polling only when backend server is unreachable
      stopClientPolling = startTelegramPolling(
        telegramConfig,
        catalog,
        defaultTasa,
        async (newSale) => {
          await handleIncomingSale(newSale);
          if (sheetsConfig.webhookUrl && sheetsConfig.autoSync) {
            syncSaleToGoogleSheets(sheetsConfig.webhookUrl, newSale, 'add_sale')
              .catch((err) => console.warn('No se pudo sincronizar pedido de Telegram con Google Sheets:', err));
          }
        },
        config,
        addOns,
        recipes
      );
    };

    setupTelegramSync();

    const onWake = () => {
      if (useBackendPollingSync && document.visibilityState === 'visible') {
        syncRecentFromBackend();
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);

    return () => {
      isCancelled = true;
      if (stopClientPolling) stopClientPolling();
      if (recentSyncTimer) clearInterval(recentSyncTimer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [telegramConfig, catalog, addOns, recipes, defaultTasa, config, sheetsConfig, showRecentSaleToast]);

  // Save to storage whenever sales change
  const updateSales = (newSales: Sale[]) => {
    setSales(newSales);
    saveSalesToStorage(newSales);
  };

  // Handlers for External Investments
  const handleSaveInvestment = (investment: ExternalInvestment) => {
    unmarkInvestmentAsDeleted(investment.id);
    const exists = investments.some((inv) => inv.id === investment.id);
    let updated: ExternalInvestment[];
    if (exists) {
      updated = investments.map((inv) => (inv.id === investment.id ? investment : inv));
    } else {
      updated = [investment, ...investments];
    }
    setInvestments(updated);
    saveInvestmentsToStorage(updated);

    setCloudSyncStatus('syncing');
    saveInvestmentToCloud(investment, currentUser?.uid)
      .then(() => {
        setCloudSyncStatus('synced');
      })
      .catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error saving investment to cloud Firestore:', err);
          setCloudSyncStatus('offline');
        }
      });
  };

  const handleDeleteInvestment = (investmentId: string) => {
    markInvestmentAsDeleted(investmentId);
    const updated = investments.filter((inv) => inv.id !== investmentId);
    setInvestments(updated);
    saveInvestmentsToStorage(updated);

    deleteInvestmentFromCloud(investmentId).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting investment from cloud Firestore:', err);
      }
    });
  };

  // Automatically recalculate recipe production costs when expenses or Euro exchange rate change
  useEffect(() => {
    setRecipes((prev) => {
      const updated = recalculateAllRecipes(prev, expenses, defaultTasa || tasaDolarActual);
      if (updated !== prev) {
        saveRecipesToStorage(updated);
      }
      return updated;
    });
  }, [expenses, tasaDolarActual, defaultTasa]);

  // Handlers for Recipes Operations
  const handleSaveRecipe = (recipe: Recipe) => {
    unmarkRecipeAsDeleted(recipe.id);
    const exists = recipes.some((r) => r.id === recipe.id);
    if (!exists) {
      // Newly created recipes stay unlinked until the user explicitly adds them to Catalog
      markRecipesAutoSyncedToCatalog([recipe.id]);
    }
    let updated: Recipe[];
    if (exists) {
      updated = recipes.map((r) => (r.id === recipe.id ? recipe : r));
    } else {
      updated = [recipe, ...recipes];
    }
    setRecipes(updated);
    saveRecipesToStorage(updated);

    setCloudSyncStatus('syncing');
    saveRecipeToCloud(recipe, currentUser?.uid)
      .then(() => setCloudSyncStatus('synced'))
      .catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error saving recipe to cloud Firestore:', err);
        }
      });
  };

  const handleDeleteRecipe = (id: string) => {
    markRecipeAsDeleted(id);
    setRecipes((prev) => {
      const updated = prev.filter((r) => r.id !== id);
      saveRecipesToStorage(updated);
      return updated;
    });

    deleteRecipeFromCloud(id).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting recipe from cloud Firestore:', err);
      }
    });
  };

  // Handlers for AddOns Operations
  const handleSaveAddOn = (addon: AddOn) => {
    unmarkAddOnAsDeleted(addon.id);
    const exists = addOns.some((a) => a.id === addon.id);
    let updated: AddOn[];
    if (exists) {
      updated = addOns.map((a) => (a.id === addon.id ? addon : a));
    } else {
      updated = [addon, ...addOns];
    }
    setAddOns(updated);
    saveAddOnsFromStorage(updated);

    setCloudSyncStatus('syncing');
    saveAddOnToCloud(addon, currentUser?.uid)
      .then(() => setCloudSyncStatus('synced'))
      .catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error saving add-on to cloud Firestore:', err);
        }
      });
  };

  const handleDeleteAddOn = (id: string) => {
    markAddOnAsDeleted(id);
    setAddOns((prev) => {
      const updated = prev.filter((a) => a.id !== id);
      saveAddOnsFromStorage(updated);
      return updated;
    });

    deleteAddOnFromCloud(id).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting add-on from cloud Firestore:', err);
      }
    });
  };

  const handleApplyExpenseToRecipes = (
    expense: ExpenseItem, 
    targetIngredientName: string
  ): { affectedCount: number; affectedRecipeNames: string[]; unitCostFormatted: string } => {
    const result = applyExpensePriceToRecipes(
      recipes,
      expense,
      targetIngredientName,
      defaultTasa || tasaDolarActual
    );

    if (result.affectedCount > 0) {
      setRecipes(result.updatedRecipes);
      saveRecipesToStorage(result.updatedRecipes);

      bulkUploadRecipesToCloud(result.updatedRecipes, currentUser?.uid).catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error syncing updated recipes to cloud:', err);
        }
      });
    }

    return {
      affectedCount: result.affectedCount,
      affectedRecipeNames: result.affectedRecipeNames,
      unitCostFormatted: result.unitCostFormatted,
    };
  };

  // Handlers for Expenses Operations
  const handleSaveExpense = (expense: ExpenseItem) => {
    unmarkExpenseAsDeleted(expense.id);
    const exists = expenses.some((e) => e.id === expense.id);
    let updated: ExpenseItem[];
    if (exists) {
      updated = expenses.map((e) => (e.id === expense.id ? expense : e));
    } else {
      updated = [expense, ...expenses];
    }
    setExpenses(updated);
    saveExpensesToStorage(updated);

    setCloudSyncStatus('syncing');
    saveExpenseToCloud(expense, currentUser?.uid)
      .then(() => {
        setCloudSyncStatus('synced');
      })
      .catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error saving expense to cloud Firestore:', err);
          setCloudSyncStatus('offline');
        }
      });

    // Auto-sync to Google Sheets ("Gastos de Insumos") if enabled
    if (sheetsConfig.webhookUrl && sheetsConfig.autoSync) {
      syncExpenseToGoogleSheets(sheetsConfig.webhookUrl, expense, exists ? 'update_expense' : 'add_expense')
        .catch((err) => console.warn('No se pudo sincronizar el gasto con Google Sheets:', err));
    }
  };

  const handleDeleteExpense = (id: string) => {
    markExpenseAsDeleted(id);
    const updated = expenses.filter((e) => e.id !== id);
    setExpenses(updated);
    saveExpensesToStorage(updated);

    deleteExpenseFromCloud(id).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting expense from cloud Firestore:', err);
      }
    });

    // Auto-sync deletion to Google Sheets ("Gastos de Insumos") if enabled
    if (sheetsConfig.webhookUrl && sheetsConfig.autoSync) {
      deleteExpenseFromGoogleSheets(sheetsConfig.webhookUrl, id)
        .catch((err) => console.warn('No se pudo eliminar el gasto de Google Sheets:', err));
    }
  };

  // Handlers for Suppliers Operations
  const handleSaveSupplier = (supplier: Supplier) => {
    unmarkSupplierAsDeleted(supplier.id);
    const exists = suppliers.some((s) => s.id === supplier.id);
    let updated: Supplier[];
    if (exists) {
      updated = suppliers.map((s) => (s.id === supplier.id ? supplier : s));
    } else {
      updated = [...suppliers, supplier];
    }
    setSuppliers(updated);
    saveSuppliersToStorage(updated);

    setCloudSyncStatus('syncing');
    saveSupplierToCloud(supplier, currentUser?.uid)
      .then(() => {
        setCloudSyncStatus('synced');
      })
      .catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error saving supplier to cloud Firestore:', err);
        }
      });
  };

  const handleDeleteSupplier = (id: string) => {
    markSupplierAsDeleted(id);
    const updated = suppliers.filter((s) => s.id !== id);
    setSuppliers(updated);
    saveSuppliersToStorage(updated);

    deleteSupplierFromCloud(id).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting supplier from cloud Firestore:', err);
      }
    });
  };

  const handleDeleteMultipleSuppliers = (ids: string[]) => {
    ids.forEach((id) => markSupplierAsDeleted(id));
    const set = new Set(ids);
    const updated = suppliers.filter((s) => !set.has(s.id));
    setSuppliers(updated);
    saveSuppliersToStorage(updated);

    deleteMultipleSuppliersFromCloud(ids).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting multiple suppliers from cloud Firestore:', err);
      }
    });
  };

  // Handlers for Observed Supplier Prices (NEVER saved as expenses or recipe costs)
  const handleSaveObservedPrice = (item: SupplierObservedPrice) => {
    const cleanItem: SupplierObservedPrice = { ...item, esCompraReal: false };
    unmarkObservedPriceAsDeleted(cleanItem.id);
    const exists = observedPrices.some((p) => p.id === cleanItem.id);
    const updated = exists
      ? observedPrices.map((p) => (p.id === cleanItem.id ? cleanItem : p))
      : [cleanItem, ...observedPrices];
    setObservedPrices(updated);
    saveObservedPricesToStorage(updated);

    setCloudSyncStatus('syncing');
    saveObservedPricesToCloud(updated)
      .then(() => setCloudSyncStatus('synced'))
      .catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error saving observed supplier price to cloud:', err);
          setCloudSyncStatus('offline');
        }
      });
  };

  const handleDeleteObservedPrice = (id: string) => {
    markObservedPriceAsDeleted(id);
    const updated = observedPrices.filter((p) => p.id !== id);
    setObservedPrices(updated);
    saveObservedPricesToStorage(updated);

    saveObservedPricesToCloud(updated).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting observed supplier price from cloud:', err);
      }
    });
  };

  const handleUpdateTasaDolar = (newRate: number) => {
    setTasaDolarActual(newRate);
    saveTasaDolar(newRate);
  };

  // Available years derived from recorded sales + current year
  const availableYears = useMemo(() => {
    const years = new Set<number>([2026, 2025]);
    sales.forEach((s) => {
      const { year } = parseYearMonth(s.fecha);
      if (year) years.add(year);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [sales]);

  // Filtered sales for current selection (selectedYear & selectedMonth)
  const currentFilteredSales = useMemo(() => {
    return sales.filter((s) => {
      const parsed = parseYearMonth(s.fecha);
      const matchesYear = parsed.year === selectedYear;
      const matchesMonth = selectedMonth === 'all' || parsed.month === selectedMonth;
      return matchesYear && matchesMonth;
    });
  }, [sales, selectedYear, selectedMonth]);

  // Calculated Summary for the current filtered view
  const currentSummary = useMemo(() => {
    return calculateSummaries(currentFilteredSales);
  }, [currentFilteredSales]);

  // Handlers for Sales Operations
  const handleSaveSale = (saleData: Omit<Sale, 'id' | 'createdAt'>, existingId?: string) => {
    let savedSale: Sale;
    if (existingId) {
      unmarkSaleAsDeleted(existingId);
      // Edit existing
      const existing = sales.find((s) => s.id === existingId);
      savedSale = {
        ...saleData,
        id: existingId,
        createdAt: existing ? existing.createdAt : Date.now(),
      };
      const updated = sales.map((s) => (s.id === existingId ? savedSale : s));
      updateSales(updated);
    } else {
      // Create new
      savedSale = {
        ...saleData,
        id: `sale-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        createdAt: Date.now(),
      };
      updateSales([savedSale, ...sales]);
      
      // Joyful celebratory confetti on recording sale
      try {
        fireConfetti({
          particleCount: 40,
          spread: 60,
          origin: { y: 0.8 },
          colors: ['#f59e0b', '#10b981', '#ec4899', '#3b82f6'],
        });
      } catch (e) {
        // Fallback gracefully
      }
    }

    // Set recent sale toast shortcut so user can immediately view/send the receipt
    showRecentSaleToast(savedSale);

    // Persist to Firebase Cloud Firestore
    saveSaleToCloud(savedSale, currentUser?.uid).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error saving sale to cloud Firestore:', err);
      }
    });

    // Auto-sync to Google Sheets ("Ventas") if enabled
    if (sheetsConfig.webhookUrl && sheetsConfig.autoSync) {
      syncSaleToGoogleSheets(sheetsConfig.webhookUrl, savedSale, existingId ? 'update_sale' : 'add_sale')
        .catch((err) => console.warn('No se pudo sincronizar la venta con Google Sheets:', err));
    }
  };

  const handleDeleteSale = (id: string) => {
    markSaleAsDeleted(id);
    const updated = sales.filter((s) => s.id !== id);
    updateSales(updated);

    deleteSaleFromCloud(id).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error deleting sale from cloud Firestore:', err);
      }
    });

    // Auto-sync deletion to Google Sheets ("Ventas") if enabled
    if (sheetsConfig.webhookUrl && sheetsConfig.autoSync) {
      deleteSaleFromGoogleSheets(sheetsConfig.webhookUrl, id)
        .catch((err) => console.warn('No se pudo eliminar la venta de Google Sheets:', err));
    }
  };

  const handleOpenEdit = (sale: Sale) => {
    setEditingSale(sale);
    setIsSaleModalOpen(true);
  };

  const handleOpenCreate = () => {
    setEditingSale(null);
    setIsSaleModalOpen(true);
  };

  const handleVoiceOrderParsed = (draftSale: Sale) => {
    setEditingSale(draftSale);
    setIsSaleModalOpen(true);
  };

  const handleSaveConfig = (newConfig: CostDistributionConfig) => {
    setConfig(newConfig);
    saveCostConfig(newConfig);

    // CRITICAL: Protect product-specific sales!
    // Only recalculate sales that DO NOT have custom margins and whose product does not have custom catalog percentages.
    const currentCat = catalog;
    const updated = sales.map((s) => {
      const hasCustomItem = s.items?.some((it) => it.personalizarCostos && it.costos);
      const matchedCat = matchProductInCatalog(s.nombreProducto, currentCat);
      const isCatalogCustom = Boolean(matchedCat?.personalizarCostos && matchedCat?.costos);

      // If the sale has product-specific margins, DO NOT overwrite it with global config!
      if (hasCustomItem || isCatalogCustom) {
        return s;
      }

      const reabastecimientoBs = Number((s.totalVenta * newConfig.reabastecimiento).toFixed(2));
      const pagoMamaBs = Number((s.totalVenta * newConfig.pagoMama).toFixed(2));
      const luzGasBs = Number((s.totalVenta * newConfig.luzGas).toFixed(3));
      const gananciaLimpiaBs = Number((s.totalVenta * newConfig.gananciaLimpia).toFixed(2));

      return {
        ...s,
        reabastecimientoPorcentaje: newConfig.reabastecimiento,
        reabastecimientoBs,
        pagoMamaPorcentaje: newConfig.pagoMama,
        pagoMamaBs,
        luzGasPorcentaje: newConfig.luzGas,
        luzGasBs,
        gananciaLimpiaPorcentaje: newConfig.gananciaLimpia,
        gananciaLimpiaBs,
      };
    });
    updateSales(updated);

    saveCostConfigToCloud(newConfig).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error saving cost config to cloud:', err);
      }
    });
  };

  const handleSaveCatalog = (newCatalog: ProductCatalogItem[]) => {
    const nextIds = new Set(newCatalog.map((c) => c.id));
    const removedIds = catalog.filter((c) => !nextIds.has(c.id)).map((c) => c.id);

    newCatalog.forEach((c) => unmarkCatalogProductAsDeleted(c.id));
    setCatalog(newCatalog);
    saveCatalog(newCatalog);

    // Reconcile sales with the updated catalog so products with custom margins
    // (e.g. Torta Pequeña at 39.9%) are updated to the latest product specifications
    const reconciled = sales.map((s) => reconcileSaleWithCatalog(s, newCatalog, config));
    updateSales(reconciled);

    removedIds.forEach((id) => {
      markCatalogProductAsDeleted(id);
      deleteCatalogProductFromCloud(id).catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error deleting catalog item from cloud:', err);
        }
      });
    });

    bulkUploadCatalogToCloud(newCatalog, currentUser?.uid).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error uploading catalog to cloud:', err);
      }
    });
    bulkUploadSalesToCloud(reconciled, currentUser?.uid).catch((err) => {
      if (isQuotaExhaustedError(err)) {
        setCloudSyncStatus('quota-exhausted');
      } else {
        console.error('Error uploading reconciled sales to cloud:', err);
      }
    });
  };

  const handleAddRecipesToCatalog = (entries: RecipeToCatalogEntry[]) => {
    if (!entries || entries.length === 0) return;

    const nextCatalog = [...catalog];
    const recipeLinks = new Map<string, string>();
    const processedRecipeIds: string[] = [];

    for (const { recipe, catalogItem } of entries) {
      unmarkCatalogProductAsDeleted(catalogItem.id);
      unmarkCatalogProductAsDeleted(recipe.id);
      const existingIdx = nextCatalog.findIndex((c) => c.id === catalogItem.id);
      if (existingIdx >= 0) {
        nextCatalog[existingIdx] = catalogItem;
      } else {
        nextCatalog.push(catalogItem);
      }
      recipeLinks.set(recipe.id, catalogItem.id);
      processedRecipeIds.push(recipe.id);
    }

    markRecipesAutoSyncedToCatalog(processedRecipeIds);
    handleSaveCatalog(nextCatalog);

    const updatedRecipes = recipes.map((rec) => {
      const linkedCatalogId = recipeLinks.get(rec.id);
      if (!linkedCatalogId || rec.catalogProductId === linkedCatalogId) {
        return rec;
      }
      return {
        ...rec,
        catalogProductId: linkedCatalogId,
        updatedAt: Date.now(),
      };
    });

    const changedRecipes = updatedRecipes.filter((r, idx) => r !== recipes[idx]);
    if (changedRecipes.length > 0) {
      setRecipes(updatedRecipes);
      saveRecipesToStorage(updatedRecipes);
      bulkUploadRecipesToCloud(changedRecipes, currentUser?.uid).catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error syncing linked recipes to cloud:', err);
        }
      });
    }
  };

  // One-time auto-adaptation of all existing recipes (Roles, Galletas, Börek, Zanahoria, etc.)
  // into Catalog with fixed prices and escandallo margins without overwriting existing catalog prices
  useEffect(() => {
    if (!isCloudCatalogReady || !isCloudRecipesReady) return;
    if (!recipes || recipes.length === 0) return;

    const deletedCatalogIds = getDeletedCatalogProductIds();
    const autoSyncedIds = getAutoSyncedRecipeToCatalogIds();
    const entriesToAdd: RecipeToCatalogEntry[] = [];
    const alreadyPresentIds: string[] = [];

    for (const rec of recipes) {
      const existing = findLinkedCatalogProduct(rec, catalog);
      if (existing) {
        if (!autoSyncedIds.has(rec.id)) {
          alreadyPresentIds.push(rec.id);
        }
        continue;
      }

      if (autoSyncedIds.has(rec.id) || deletedCatalogIds.has(rec.id)) {
        continue;
      }

      const suggestedPrice = getSuggestedRecipePriceUSD(rec);
      if (suggestedPrice <= 0) continue;

      const { catalogItem } = buildCatalogItemFromRecipe({
        recipe: rec,
        fallbackConfig: config,
        fixedPriceUSD: suggestedPrice,
      });

      if (deletedCatalogIds.has(catalogItem.id)) {
        continue;
      }

      entriesToAdd.push({ recipe: rec, catalogItem });
    }

    if (alreadyPresentIds.length > 0) {
      markRecipesAutoSyncedToCatalog(alreadyPresentIds);
    }

    if (entriesToAdd.length > 0) {
      markRecipesAutoSyncedToCatalog(entriesToAdd.map((e) => e.recipe.id));
      handleAddRecipesToCatalog(entriesToAdd);
    }
  }, [isCloudCatalogReady, isCloudRecipesReady, recipes, catalog, config]);

  const handleImportSales = (importedSales: Sale[]) => {
    // Merge new sales avoiding duplicate IDs
    const existingIds = new Set(sales.map((s) => s.id));
    const toAdd = importedSales.filter((s) => !existingIds.has(s.id));
    const merged = [...toAdd, ...sales];
    updateSales(merged);

    if (toAdd.length > 0) {
      bulkUploadSalesToCloud(toAdd, currentUser?.uid).catch((err) => {
        if (isQuotaExhaustedError(err)) {
          setCloudSyncStatus('quota-exhausted');
        } else {
          console.error('Error uploading imported sales to cloud:', err);
        }
      });
    }
  };

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen min-h-dvh w-full overflow-x-clip bg-slate-50 dark:bg-[#040508] text-slate-800 dark:text-slate-100 flex transition-colors selection:bg-amber-500 selection:text-slate-950">
      
      {/* Left Expandable/Collapsible Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenCloudSync={() => setIsCloudSyncOpen(true)}
        onOpenSheetsSync={() => setIsSheetsSyncOpen(true)}
        currentUser={currentUser}
        cloudSyncStatus={cloudSyncStatus}
        isSheetsConnected={Boolean(sheetsConfig.webhookUrl && sheetsConfig.webhookUrl.trim())}
        salesCount={sales.length}
        expensesCount={expenses.length}
        recipesCount={recipes.length}
        catalogCount={catalog.length}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapse}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        onOpenTelegramBot={() => setIsTelegramModalOpen(true)}
        isTelegramConnected={telegramConfig.isConnected}
      />

      {/* Main App Content Area (Padded on desktop for fixed sidebar) */}
      <div className={`flex-1 flex flex-col min-w-0 w-full min-h-screen min-h-dvh transition-all duration-300 ${
        isSidebarCollapsed ? 'md:pl-[72px]' : 'md:pl-64'
      }`}>
        {/* Top Main Navigation Header */}
        <Header
          selectedYear={selectedYear}
          selectedMonth={selectedMonth}
          onSelectYear={setSelectedYear}
          onSelectMonth={setSelectedMonth}
          availableYears={availableYears}
          activeTab={activeTab}
          onOpenNewSale={handleOpenCreate}
          onOpenSettings={() => setIsSettingsOpen(true)}
          currencyMode={currencyMode}
          onChangeCurrencyMode={setCurrencyMode}
          defaultTasa={defaultTasa}
          tasaDolarActual={tasaDolarActual}
          sales={sales}
          expenses={expenses}
          onToggleSidebar={() => {
            if (typeof window !== 'undefined' && window.innerWidth < 768) {
              setIsMobileSidebarOpen((prev) => !prev);
            } else {
              toggleSidebarCollapse();
            }
          }}
          isSidebarCollapsed={isSidebarCollapsed}
        />

      {/* Quota Exhausted Safe-Mode Banner */}
      {cloudSyncStatus === 'quota-exhausted' && (
        <aside aria-label="Aviso de sincronización" className="bg-amber-500/10 dark:bg-amber-950/40 border-b border-amber-500/30 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <div className="max-w-[1720px] mx-auto w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                <strong>Modo Local Activo:</strong> Se alcanzó la cuota diaria de escrituras gratuitas de Google Cloud Firestore. 
                <span className="opacity-90 ml-1">Tus ventas, gastos y proveedores se siguen registrando con total normalidad y están 100% seguros en este navegador.</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsCloudSyncOpen(true)}
              className="text-amber-700 dark:text-amber-300 hover:text-amber-900 dark:hover:text-white font-semibold underline cursor-pointer shrink-0 ml-auto"
            >
              Ver estado de la nube
            </button>
          </div>
        </aside>
      )}

      {/* Main Page Container */}
      <main className="flex-1 max-w-[1720px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        
        {/* KPI Financial Metric Cards (Visible en Registros de Ventas; en Resumen va integrado dentro de ResumenView) */}
        {activeTab === 'ventas' && (
          <SummaryCards
            summary={currentSummary}
            config={config}
            currencyMode={currencyMode}
            averageExchangeRate={defaultTasa}
            showArqueo={false}
            producerName={producerName}
          />
        )}

        {/* Dynamic Views Content based on active tab */}
        {activeTab === 'ventas' && (
          <SalesTable
            sales={currentFilteredSales}
            config={config}
            currencyMode={currencyMode}
            onEditSale={handleOpenEdit}
            onDeleteSale={handleDeleteSale}
            onAddNewSale={handleOpenCreate}
            summary={currentSummary}
            tasaDolarActual={tasaDolarActual}
            tasaEuroActual={defaultTasa}
            catalog={catalog}
            producerName={producerName}
            isLoading={cloudSyncStatus === 'syncing' && sales.length === 0}
          />
        )}

        <Suspense
          fallback={
            activeTab === 'gastos' ? (
              <ExpensesSkeleton />
            ) : activeTab === 'productos' ? (
              <CatalogSkeleton />
            ) : activeTab === 'recetas' ? (
              <CardsGridSkeleton />
            ) : (
              <PageSectionSkeleton />
            )
          }
        >
          {activeTab === 'resumen' && (
            <ResumenView
              sales={currentFilteredSales}
              allSales={sales}
              expenses={expenses}
              investments={investments}
              selectedYear={selectedYear}
              selectedMonth={selectedMonth}
              summary={currentSummary}
              config={config}
              currencyMode={currencyMode}
              defaultTasa={defaultTasa}
              tasaDolarActual={tasaDolarActual}
              producerName={producerName}
              onSelectMonth={setSelectedMonth}
              onOpenSheetsSync={() => setIsSheetsSyncOpen(true)}
              onSaveInvestment={handleSaveInvestment}
              onDeleteInvestment={handleDeleteInvestment}
            />
          )}

          {activeTab === 'gastos' && (
            <ExpensesView
              expenses={expenses}
              suppliers={suppliers}
              observedPrices={observedPrices}
              recipes={recipes}
              allSales={sales}
              config={config}
              selectedYear={selectedYear}
              selectedMonth={selectedMonth}
              currencyMode={currencyMode}
              tasaDolarActual={tasaDolarActual}
              summary={currentSummary}
              isLoading={cloudSyncStatus === 'syncing' && expenses.length === 0}
              onSaveExpense={handleSaveExpense}
              onDeleteExpense={handleDeleteExpense}
              onSaveSupplier={handleSaveSupplier}
              onDeleteSupplier={handleDeleteSupplier}
              onDeleteMultipleSuppliers={handleDeleteMultipleSuppliers}
              onSaveObservedPrice={handleSaveObservedPrice}
              onDeleteObservedPrice={handleDeleteObservedPrice}
              onUpdateTasaDolar={handleUpdateTasaDolar}
              onUpdateRecipesWithExpense={handleApplyExpenseToRecipes}
            />
          )}

          {activeTab === 'recetas' && (
            <RecipesView
              recipes={recipes}
              catalog={catalog}
              expenses={expenses}
              config={config}
              tasaCambio={defaultTasa || tasaDolarActual}
              producerName={producerName}
              isLoading={cloudSyncStatus === 'syncing' && recipes.length === 0}
              onSaveRecipe={handleSaveRecipe}
              onDeleteRecipe={handleDeleteRecipe}
              onAddRecipesToCatalog={handleAddRecipesToCatalog}
            />
          )}

          {activeTab === 'productos' && (
            <ProductsCatalogView
              catalog={catalog}
              recipes={recipes}
              addOns={addOns}
              config={config}
              defaultTasa={defaultTasa}
              currencyMode={currencyMode}
              isLoading={cloudSyncStatus === 'syncing' && catalog.length === 0}
              onSaveCatalog={handleSaveCatalog}
              onAddRecipesToCatalog={handleAddRecipesToCatalog}
              onSaveAddOn={handleSaveAddOn}
              onDeleteAddOn={handleDeleteAddOn}
              producerName={producerName}
            />
          )}
        </Suspense>

      </main>

      {/* Footer */}
      <footer className="bg-white dark:bg-[#151821] border-t border-slate-200 dark:border-[#292f42] py-4 text-center text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-[1720px] w-full mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            Gestor de Ventas & Finanzas • Sincronización continua y cálculo automático de costos
          </span>
          <div className="flex items-center gap-3">
            <span>Reabastecimiento: {(config.reabastecimiento * 100).toFixed(1)}%</span>
            <span>•</span>
            <span>{formatProducerLabel(producerName)}: {(config.pagoMama * 100).toFixed(1)}%</span>
            <span>•</span>
            <span>Luz & Gas: {(config.luzGas * 100).toFixed(1)}%</span>
            <span>•</span>
            <span className="font-semibold text-emerald-700">Ganancia: {(config.gananciaLimpia * 100).toFixed(1)}%</span>
          </div>
        </div>
      </footer>
      </div>

      {/* Modals (lazy-loaded on open) */}
      <Suspense fallback={null}>
        {isSaleModalOpen && (
          <SaleModal
            isOpen={isSaleModalOpen}
            onClose={() => {
              setIsSaleModalOpen(false);
              setEditingSale(null);
            }}
            onSave={handleSaveSale}
            initialSale={editingSale}
            config={config}
            catalog={catalog}
            addOns={addOns}
            recipes={recipes}
            defaultTasa={defaultTasa}
          />
        )}

        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            config={config}
            onSaveConfig={handleSaveConfig}
            producerName={producerName}
            onSaveProducerName={handleSaveProducerName}
            defaultTasa={defaultTasa}
            onSaveDefaultTasa={setDefaultTasa}
            uiStyle={uiStyle}
            onToggleUIStyle={toggleUIStyle}
          />
        )}

        {isSheetsSyncOpen && (
          <GoogleSheetsSyncModal
            isOpen={isSheetsSyncOpen}
            onClose={() => setIsSheetsSyncOpen(false)}
            sales={sales}
            expenses={expenses}
            config={config}
            onImportSales={handleImportSales}
            sheetsConfig={sheetsConfig}
            onSaveSheetsConfig={(newCfg) => {
              setSheetsConfig(newCfg);
              saveSheetsConfig(newCfg);
            }}
          />
        )}

        {isCloudSyncOpen && (
          <CloudSyncModal
            isOpen={isCloudSyncOpen}
            onClose={() => setIsCloudSyncOpen(false)}
            currentUser={currentUser}
            cloudSyncStatus={cloudSyncStatus}
            salesCount={sales.length}
            localSales={sales}
            onForceSync={() => {
              bulkUploadSalesToCloud(sales, currentUser?.uid);
            }}
          />
        )}

        {isTelegramModalOpen && (
          <TelegramBotModal
            isOpen={isTelegramModalOpen}
            onClose={() => setIsTelegramModalOpen(false)}
            config={telegramConfig}
            onSaveConfig={(newCfg) => {
              setTelegramConfig(newCfg);
              saveTelegramConfig(newCfg);
            }}
            catalog={catalog}
            addOns={addOns}
            recipes={recipes}
            defaultTasa={defaultTasa}
            onOrderCreatedFromBot={async (newSale) => {
              const deletedIds = getDeletedSaleIds();
              if (deletedIds.has(newSale.id)) return;
              setSales((prev) => {
                if (prev.some((s) => s.id === newSale.id)) return prev;
                const next = [newSale, ...prev];
                saveSalesToStorage(next);
                return next;
              });
              try {
                await saveSaleToCloud(newSale, currentUser?.uid);
              } catch (e) {
                if (isQuotaExhaustedError(e)) {
                  setCloudSyncStatus('quota-exhausted');
                } else {
                  console.error('Error saving telegram order to cloud:', e);
                }
              }
              showRecentSaleToast(newSale);
            }}
          />
        )}
      </Suspense>

      {/* Floating Shortcut Toast when a sale is created/updated */}
      {recentSaleToast && (
        <div className="fixed bottom-24 right-5 z-40 bg-slate-900 text-white dark:bg-[#1a1e2b] dark:text-white px-4 py-3 rounded-2xl shadow-2xl border border-amber-500/50 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 duration-200">
          <span className="p-2 rounded-xl bg-amber-500 text-slate-950 font-bold shrink-0">
            <Receipt className="w-4 h-4" />
          </span>
          <div className="text-left pr-2">
            <div className="text-xs font-bold truncate max-w-[180px]">
              Venta de {recentSaleToast.cliente}
            </div>
            <div className="text-[11px] text-amber-400 font-semibold">
              ${(recentSaleToast.totalVentaUSD || 0).toFixed(2)} USD • {(recentSaleToast.totalVenta || 0).toLocaleString('es-VE')} Bs.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setReceiptModalSale(recentSaleToast);
              setRecentSaleToast(null);
            }}
            className="px-3 py-1.5 text-xs font-extrabold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl transition-all shadow-xs cursor-pointer whitespace-nowrap"
          >
            Ver Recibo
          </button>
          <button
            type="button"
            onClick={() => setRecentSaleToast(null)}
            aria-label="Cerrar"
            className="p-1 text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Cerrar notificación"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Receipt Modal */}
      {receiptModalSale && (
        <Suspense fallback={null}>
          <ReceiptModal
            isOpen={Boolean(receiptModalSale)}
            onClose={() => setReceiptModalSale(null)}
            sale={receiptModalSale}
            tasaRefFallback={defaultTasa}
          />
        </Suspense>
      )}

      {/* Voice-to-Order Modal HUD (triggered from sidebar without floating over footer) */}
      <VoiceOrderButton
        catalog={catalog}
        addOns={addOns}
        recipes={recipes}
        defaultTasa={defaultTasa}
        onOrderParsed={handleVoiceOrderParsed}
        hideFab
      />

    </div>
    </MotionConfig>
  );
}
