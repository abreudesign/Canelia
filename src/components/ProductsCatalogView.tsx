import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  RotateCcw,
  ShoppingBag,
  AlertCircle,
  CheckCircle2,
  Tag,
} from 'lucide-react';
import { CostDistributionConfig, ProductCatalogItem } from '../types';
import { DEFAULT_CATALOG } from '../data/initialData';
import { formatBs, formatUSD } from '../utils/calculations';
import { formatProducerLabel } from '../utils/storage';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import { CakeSizeIcon } from './CakeSizeIcon';

interface ProductsCatalogViewProps {
  catalog: ProductCatalogItem[];
  config: CostDistributionConfig;
  defaultTasa: number;
  currencyMode: 'Bs' | 'USD' | 'both';
  onSaveCatalog: (catalog: ProductCatalogItem[]) => void;
  producerName?: string;
}

type TypeFilter = 'all' | 'grande' | 'pequena' | 'porcion';

export const ProductsCatalogView: React.FC<ProductsCatalogViewProps> = ({
  catalog,
  config,
  defaultTasa,
  currencyMode,
  onSaveCatalog,
  producerName = '',
}) => {
  const producerLabel = formatProducerLabel(producerName);
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [isCreating, setIsCreating] = useState(false);

  // Add new product state
  const [newProdName, setNewProdName] = useState('');
  const [newProdPrice, setNewProdPrice] = useState<number>(12);
  const [newProdDesc, setNewProdDesc] = useState('');
  const [newProdTipo, setNewProdTipo] = useState<'grande' | 'pequena' | 'porcion' | 'otro'>('grande');
  const [newProdCustomCostos, setNewProdCustomCostos] = useState(false);
  const [newProdReabPct, setNewProdReabPct] = useState((config.reabastecimiento * 100).toFixed(1));
  const [newProdMamaPct, setNewProdMamaPct] = useState((config.pagoMama * 100).toFixed(1));
  const [newProdGasPct, setNewProdGasPct] = useState((config.luzGas * 100).toFixed(1));
  const [newProdGananciaPct, setNewProdGananciaPct] = useState((config.gananciaLimpia * 100).toFixed(1));
  const [newProdError, setNewProdError] = useState<string | null>(null);

  // Edit product state
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [editProdName, setEditProdName] = useState('');
  const [editProdPrice, setEditProdPrice] = useState<number>(12);
  const [editProdDesc, setEditProdDesc] = useState('');
  const [editProdTipo, setEditProdTipo] = useState<'grande' | 'pequena' | 'porcion' | 'otro'>('grande');
  const [editProdCustomCostos, setEditProdCustomCostos] = useState(false);
  const [editProdReabPct, setEditProdReabPct] = useState((config.reabastecimiento * 100).toFixed(1));
  const [editProdMamaPct, setEditProdMamaPct] = useState((config.pagoMama * 100).toFixed(1));
  const [editProdGasPct, setEditProdGasPct] = useState((config.luzGas * 100).toFixed(1));
  const [editProdGananciaPct, setEditProdGananciaPct] = useState((config.gananciaLimpia * 100).toFixed(1));
  const [editProdError, setEditProdError] = useState<string | null>(null);

  // Confirmation modals (no native window.confirm)
  const [productToDelete, setProductToDelete] = useState<ProductCatalogItem | null>(null);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);

  const deleteA11y = useModalAccessibility({
    isOpen: Boolean(productToDelete),
    onClose: () => setProductToDelete(null),
  });
  const resetA11y = useModalAccessibility({
    isOpen: isResetModalOpen,
    onClose: () => setIsResetModalOpen(false),
  });

  const globalReabPct = (config.reabastecimiento * 100).toFixed(1);
  const globalMamaPct = (config.pagoMama * 100).toFixed(1);
  const globalGasPct = (config.luzGas * 100).toFixed(1);
  const globalGananciaPct = (config.gananciaLimpia * 100).toFixed(1);

  const newProdSumPct =
    parseFloat(newProdReabPct || '0') +
    parseFloat(newProdMamaPct || '0') +
    parseFloat(newProdGasPct || '0') +
    parseFloat(newProdGananciaPct || '0');
  const isNewProdSumValid = Math.abs(newProdSumPct - 100) < 0.1;

  const editProdSumPct =
    parseFloat(editProdReabPct || '0') +
    parseFloat(editProdMamaPct || '0') +
    parseFloat(editProdGasPct || '0') +
    parseFloat(editProdGananciaPct || '0');
  const isEditProdSumValid = Math.abs(editProdSumPct - 100) < 0.1;

  const inferItemTipo = (item: ProductCatalogItem): 'grande' | 'pequena' | 'porcion' | 'otro' => {
    if (item.tipo) return item.tipo;
    const lower = item.nombre.toLowerCase();
    if (lower.includes('grande')) return 'grande';
    if (lower.includes('pequeñ') || lower.includes('mini')) return 'pequena';
    if (lower.includes('porci')) return 'porcion';
    return 'otro';
  };

  const counts = useMemo(() => {
    let grande = 0;
    let pequena = 0;
    let porcion = 0;
    for (const item of catalog) {
      const t = inferItemTipo(item);
      if (t === 'grande') grande += 1;
      else if (t === 'pequena') pequena += 1;
      else if (t === 'porcion') porcion += 1;
    }
    return { all: catalog.length, grande, pequena, porcion };
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return catalog.filter((item) => {
      const tipo = inferItemTipo(item);
      const matchesType = typeFilter === 'all' || tipo === typeFilter;
      const matchesQuery =
        !q ||
        item.nombre.toLowerCase().includes(q) ||
        (item.descripcion && item.descripcion.toLowerCase().includes(q));
      return matchesType && matchesQuery;
    });
  }, [catalog, searchTerm, typeFilter]);

  const openCreateForm = () => {
    setNewProdName('');
    setNewProdPrice(12);
    setNewProdDesc('');
    setNewProdTipo('grande');
    setNewProdCustomCostos(false);
    setNewProdReabPct(globalReabPct);
    setNewProdMamaPct(globalMamaPct);
    setNewProdGasPct(globalGasPct);
    setNewProdGananciaPct(globalGananciaPct);
    setNewProdError(null);
    setIsCreating(true);
  };

  const handleAddCatalogItem = () => {
    if (!newProdName.trim()) {
      setNewProdError('Ingresa un nombre para el producto.');
      return;
    }

    let customCostos: CostDistributionConfig | undefined = undefined;
    if (newProdCustomCostos) {
      if (!isNewProdSumValid) {
        setNewProdError(`Los porcentajes personalizados deben sumar 100%. Actualmente suman ${newProdSumPct.toFixed(1)}%.`);
        return;
      }
      customCostos = {
        reabastecimiento: parseFloat(newProdReabPct) / 100,
        pagoMama: parseFloat(newProdMamaPct) / 100,
        luzGas: parseFloat(newProdGasPct) / 100,
        gananciaLimpia: parseFloat(newProdGananciaPct) / 100,
      };
    }

    const newItem: ProductCatalogItem = {
      id: `prod-${Date.now()}`,
      nombre: newProdName.trim().toUpperCase(),
      precioSugeridoUSD: newProdPrice > 0 ? newProdPrice : 10,
      descripcion: newProdDesc.trim(),
      tipo: newProdTipo,
      personalizarCostos: newProdCustomCostos,
      costos: customCostos,
    };

    onSaveCatalog([...catalog, newItem]);
    setIsCreating(false);
    setNewProdError(null);
  };

  const handleStartEdit = (item: ProductCatalogItem) => {
    const inferredTipo = inferItemTipo(item);
    setEditingProdId(item.id);
    setEditProdName(item.nombre);
    setEditProdPrice(item.precioSugeridoUSD);
    setEditProdDesc(item.descripcion || '');
    setEditProdTipo(inferredTipo === 'otro' ? 'grande' : inferredTipo);
    setEditProdError(null);

    if (item.personalizarCostos && item.costos) {
      setEditProdCustomCostos(true);
      setEditProdReabPct((item.costos.reabastecimiento * 100).toFixed(1));
      setEditProdMamaPct((item.costos.pagoMama * 100).toFixed(1));
      setEditProdGasPct((item.costos.luzGas * 100).toFixed(1));
      setEditProdGananciaPct((item.costos.gananciaLimpia * 100).toFixed(1));
    } else {
      setEditProdCustomCostos(false);
      setEditProdReabPct(globalReabPct);
      setEditProdMamaPct(globalMamaPct);
      setEditProdGasPct(globalGasPct);
      setEditProdGananciaPct(globalGananciaPct);
    }
  };

  const handleCancelEdit = () => {
    setEditingProdId(null);
    setEditProdError(null);
  };

  const handleSaveEditedItem = (id: string) => {
    if (!editProdName.trim()) {
      setEditProdError('El nombre del producto no puede quedar vacío.');
      return;
    }

    let customCostos: CostDistributionConfig | undefined = undefined;
    if (editProdCustomCostos) {
      if (!isEditProdSumValid) {
        setEditProdError(`Los porcentajes personalizados deben sumar 100%. Actualmente suman ${editProdSumPct.toFixed(1)}%.`);
        return;
      }
      customCostos = {
        reabastecimiento: parseFloat(editProdReabPct) / 100,
        pagoMama: parseFloat(editProdMamaPct) / 100,
        luzGas: parseFloat(editProdGasPct) / 100,
        gananciaLimpia: parseFloat(editProdGananciaPct) / 100,
      };
    }

    const updated = catalog.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          nombre: editProdName.trim().toUpperCase(),
          precioSugeridoUSD: editProdPrice > 0 ? editProdPrice : 1,
          descripcion: editProdDesc.trim(),
          tipo: editProdTipo,
          personalizarCostos: editProdCustomCostos,
          costos: customCostos,
        };
      }
      return item;
    });

    onSaveCatalog(updated);
    setEditingProdId(null);
    setEditProdError(null);
  };

  const handleConfirmDelete = () => {
    if (!productToDelete) return;
    const updated = catalog.filter((i) => i.id !== productToDelete.id);
    onSaveCatalog(updated);
    if (editingProdId === productToDelete.id) {
      setEditingProdId(null);
    }
    setProductToDelete(null);
  };

  const handleConfirmResetCatalog = () => {
    onSaveCatalog(DEFAULT_CATALOG);
    setEditingProdId(null);
    setIsResetModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-5 border border-slate-200 dark:border-[#292f42] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/40 shrink-0">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                Catálogo y Productos
              </h1>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                {catalog.length} {catalog.length === 1 ? 'producto' : 'productos'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Administra los precios sugeridos, tamaños y márgenes personalizados de tus tortas y porciones
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setIsResetModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-[#1c202c] hover:bg-slate-200 dark:hover:bg-[#252b3d] border border-slate-200 dark:border-[#292f42] rounded-xl transition-colors cursor-pointer"
            title="Restablecer catálogo inicial predeterminado"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restablecer</span>
          </button>

          <button
            type="button"
            onClick={() => (isCreating ? setIsCreating(false) : openCreateForm())}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-[#F8801D] hover:bg-[#ffa04d] rounded-xl shadow-md shadow-orange-500/20 transition-all cursor-pointer active:scale-95"
          >
            {isCreating ? (
              <>
                <X className="w-4 h-4 stroke-[2.5]" />
                <span>Cerrar Formulario</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>Nuevo Producto</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Add New Product Panel */}
      {isCreating && (
        <div className="bg-white dark:bg-[#151821] rounded-2xl p-5 border border-amber-300 dark:border-amber-700/60 shadow-md space-y-4 animate-in fade-in slide-in-from-top-2 duration-150">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#242938] pb-3">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Plus className="w-4 h-4 stroke-[2.5]" />
              </span>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Añadir Nuevo Producto al Catálogo
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
              aria-label="Cerrar formulario"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Cake Type / Size Selector */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-2">
              Tipo y Tamaño del Producto:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setNewProdTipo('grande')}
                className={`p-3 rounded-xl border flex items-center gap-3 transition-all cursor-pointer text-left ${
                  newProdTipo === 'grande'
                    ? 'bg-orange-100/90 border-orange-500 text-orange-950 font-bold shadow-xs ring-2 ring-orange-500/20 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-600'
                    : 'bg-slate-50 dark:bg-[#1c202c] border-slate-200 dark:border-[#292f42] text-slate-600 dark:text-slate-300 hover:border-orange-300'
                }`}
              >
                <div className="p-2 rounded-lg bg-orange-500 text-slate-950 shrink-0">
                  <CakeSizeIcon tipo="grande" className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-bold block">Torta Grande</span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">1 Círculo • Molde completo</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setNewProdTipo('pequena')}
                className={`p-3 rounded-xl border flex items-center gap-3 transition-all cursor-pointer text-left ${
                  newProdTipo === 'pequena'
                    ? 'bg-amber-100/90 border-amber-500 text-amber-950 font-bold shadow-xs ring-2 ring-amber-500/20 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-600'
                    : 'bg-slate-50 dark:bg-[#1c202c] border-slate-200 dark:border-[#292f42] text-slate-600 dark:text-slate-300 hover:border-amber-300'
                }`}
              >
                <div className="p-2 rounded-lg bg-amber-500 text-slate-950 shrink-0">
                  <CakeSizeIcon tipo="pequena" className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-bold block">Torta Pequeña</span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">4 Círculos • Mini torta</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setNewProdTipo('porcion')}
                className={`p-3 rounded-xl border flex items-center gap-3 transition-all cursor-pointer text-left ${
                  newProdTipo === 'porcion'
                    ? 'bg-pink-100/90 border-pink-500 text-pink-950 font-bold shadow-xs ring-2 ring-pink-500/20 dark:bg-pink-950/60 dark:text-pink-200 dark:border-pink-600'
                    : 'bg-slate-50 dark:bg-[#1c202c] border-slate-200 dark:border-[#292f42] text-slate-600 dark:text-slate-300 hover:border-pink-300'
                }`}
              >
                <div className="p-2 rounded-lg bg-pink-400 text-slate-950 shrink-0">
                  <CakeSizeIcon tipo="porcion" className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-bold block">Porción / Slice</span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">Venta individual</span>
                </div>
              </button>
            </div>
          </div>

          {/* Name, Price, Description */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Nombre del Producto *
              </label>
              <input
                type="text"
                placeholder="Ej. TORTA RED VELVET"
                value={newProdName}
                onChange={(e) => {
                  setNewProdName(e.target.value);
                  setNewProdError(null);
                }}
                className="w-full px-3 py-2 bg-white dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-slate-100 rounded-xl text-xs font-semibold focus:border-amber-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Precio Sugerido ($ USD)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs">$</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={newProdPrice}
                  onChange={(e) => setNewProdPrice(parseFloat(e.target.value) || 0)}
                  className="w-full pl-7 pr-3 py-2 bg-white dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] rounded-xl text-xs text-right font-bold text-slate-800 dark:text-slate-100 focus:border-amber-500 focus:outline-hidden"
                />
              </div>
              {defaultTasa > 0 && newProdPrice > 0 && (
                <span className="text-[10px] text-slate-400 mt-1 block text-right">
                  {formatBs(newProdPrice * defaultTasa)}
                </span>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Descripción (opcional)
              </label>
              <input
                type="text"
                placeholder="Ej. Rellena de chocolate"
                value={newProdDesc}
                onChange={(e) => setNewProdDesc(e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] text-slate-900 dark:text-slate-100 rounded-xl text-xs focus:border-amber-500 focus:outline-hidden"
              />
            </div>
          </div>

          {/* Margins / Cost distribution selection */}
          <div className="pt-3 border-t border-slate-200 dark:border-[#242938] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Márgenes y Porcentajes de Costo:
              </span>
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#1c202c] p-0.5 rounded-lg text-[11px] font-bold border border-slate-200 dark:border-[#292f42]">
                <button
                  type="button"
                  onClick={() => setNewProdCustomCostos(false)}
                  className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                    !newProdCustomCostos
                      ? 'bg-white dark:bg-[#2a3042] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Heredar Globales
                </button>
                <button
                  type="button"
                  onClick={() => setNewProdCustomCostos(true)}
                  className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                    newProdCustomCostos
                      ? 'bg-amber-500 text-slate-950 font-extrabold shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Personalizar
                </button>
              </div>
            </div>

            {!newProdCustomCostos ? (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#1c202c] p-3 rounded-xl border border-slate-200 dark:border-[#292f42] flex items-center justify-between flex-wrap gap-2">
                <span>
                  🔄 <strong>Herencia Automática:</strong> Aplica los porcentajes generales configurados
                </span>
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Insumos {globalReabPct}% • {producerLabel} {globalMamaPct}% • Gas {globalGasPct}% • Ganancia {globalGananciaPct}%
                </span>
              </div>
            ) : (
              <div className="space-y-3 bg-amber-50/50 dark:bg-amber-950/20 p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/50">
                <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400 font-medium">Sugerencias rápidas:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setNewProdReabPct('48.0');
                      setNewProdMamaPct('12.0');
                      setNewProdGasPct('0.5');
                      setNewProdGananciaPct('39.5');
                    }}
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] hover:border-amber-400 text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Torta Compleja (39.5% gan.)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewProdReabPct('30.0');
                      setNewProdMamaPct('15.0');
                      setNewProdGasPct('0.5');
                      setNewProdGananciaPct('54.5');
                    }}
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] hover:border-amber-400 text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Porción / Slice (54.5% gan.)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewProdReabPct('35.0');
                      setNewProdMamaPct('12.0');
                      setNewProdGasPct('0.5');
                      setNewProdGananciaPct('52.5');
                    }}
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] hover:border-amber-400 text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Galletas / Seco (52.5% gan.)
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-semibold text-amber-900 dark:text-amber-200 mb-1">
                      Reabastecimiento:
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.1"
                        value={newProdReabPct}
                        onChange={(e) => setNewProdReabPct(e.target.value)}
                        className="w-full pl-2 pr-6 py-1.5 bg-white dark:bg-[#0f121a] border border-amber-300 dark:border-amber-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-pink-900 dark:text-pink-200 mb-1">
                      {producerLabel}:
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.1"
                        value={newProdMamaPct}
                        onChange={(e) => setNewProdMamaPct(e.target.value)}
                        className="w-full pl-2 pr-6 py-1.5 bg-white dark:bg-[#0f121a] border border-pink-300 dark:border-pink-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-purple-900 dark:text-purple-200 mb-1">
                      Luz y Gas:
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.1"
                        value={newProdGasPct}
                        onChange={(e) => setNewProdGasPct(e.target.value)}
                        className="w-full pl-2 pr-6 py-1.5 bg-white dark:bg-[#0f121a] border border-purple-300 dark:border-purple-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-emerald-900 dark:text-emerald-200 mb-1">
                      Ganancia Limpia:
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.1"
                        value={newProdGananciaPct}
                        onChange={(e) => setNewProdGananciaPct(e.target.value)}
                        className="w-full pl-2 pr-6 py-1.5 bg-white dark:bg-[#0f121a] border border-emerald-300 dark:border-emerald-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                    </div>
                  </div>
                </div>

                <div className={`text-[11px] font-bold flex items-center justify-between ${
                  isNewProdSumValid ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}>
                  <span className="inline-flex items-center gap-1">
                    {isNewProdSumValid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {isNewProdSumValid ? 'Suma balanceada (100%)' : 'La suma de porcentajes debe ser 100%'}
                  </span>
                  <span>Total: {newProdSumPct.toFixed(1)}%</span>
                </div>
              </div>
            )}
          </div>

          {newProdError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{newProdError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c202c] rounded-xl transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleAddCatalogItem}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl transition-colors shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Guardar Producto</span>
            </button>
          </div>
        </div>
      )}

      {/* Search & Type Filter Bar */}
      <div className="bg-white dark:bg-[#151821] rounded-2xl p-4 border border-slate-200 dark:border-[#292f42] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar producto por nombre o descripción..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] rounded-xl text-slate-900 dark:text-white focus:outline-hidden focus:border-amber-500"
          />
        </div>

        <div className="inline-flex flex-wrap bg-slate-100 dark:bg-[#1c202c] p-1 rounded-xl border border-slate-200 dark:border-[#292f42] text-xs gap-1">
          <button
            type="button"
            onClick={() => setTypeFilter('all')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              typeFilter === 'all'
                ? 'bg-white dark:bg-[#2a3042] font-bold text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Todos ({counts.all})
          </button>
          <button
            type="button"
            onClick={() => setTypeFilter('grande')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              typeFilter === 'grande'
                ? 'bg-white dark:bg-[#2a3042] font-bold text-orange-600 dark:text-orange-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Grandes ({counts.grande})
          </button>
          <button
            type="button"
            onClick={() => setTypeFilter('pequena')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              typeFilter === 'pequena'
                ? 'bg-white dark:bg-[#2a3042] font-bold text-amber-600 dark:text-amber-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Pequeñas ({counts.pequena})
          </button>
          <button
            type="button"
            onClick={() => setTypeFilter('porcion')}
            className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              typeFilter === 'porcion'
                ? 'bg-white dark:bg-[#2a3042] font-bold text-pink-600 dark:text-pink-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Porciones ({counts.porcion})
          </button>
        </div>
      </div>

      {/* Catalog Grid */}
      {filteredCatalog.length === 0 ? (
        <div className="bg-white dark:bg-[#151821] rounded-2xl p-12 border border-slate-200 dark:border-[#292f42] text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-[#1c202c] text-slate-400 mx-auto flex items-center justify-center">
            <Tag className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            No hay productos que coincidan con tu búsqueda
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Cambia los filtros o añade un nuevo producto al catálogo.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCatalog.map((item) => {
            const isEditing = editingProdId === item.id;
            const tipo = inferItemTipo(item);
            const isGrande = tipo === 'grande';
            const isPequena = tipo === 'pequena';
            const isPorcion = tipo === 'porcion';
            const priceBs = defaultTasa > 0 ? item.precioSugeridoUSD * defaultTasa : 0;

            if (isEditing) {
              return (
                <div
                  key={item.id}
                  className="md:col-span-2 xl:col-span-3 bg-white dark:bg-[#151821] p-5 rounded-2xl border-2 border-amber-500 shadow-lg space-y-4 animate-in fade-in duration-150"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#242938] pb-3">
                    <span className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <Pencil className="w-3.5 h-3.5" />
                      Editando Producto: <span className="underline">{item.nombre}</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
                      title="Cancelar edición"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Edit Tipo/Size */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                      Tipo de Torta / Tamaño:
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setEditProdTipo('grande')}
                        className={`p-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer transition-colors ${
                          editProdTipo === 'grande'
                            ? 'bg-orange-500 text-slate-950 border-orange-600'
                            : 'bg-slate-50 dark:bg-[#1c202c] border-slate-200 dark:border-[#292f42] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <CakeSizeIcon tipo="grande" className="w-3.5 h-3.5" />
                        Grande
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditProdTipo('pequena')}
                        className={`p-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer transition-colors ${
                          editProdTipo === 'pequena'
                            ? 'bg-amber-500 text-slate-950 border-amber-600'
                            : 'bg-slate-50 dark:bg-[#1c202c] border-slate-200 dark:border-[#292f42] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <CakeSizeIcon tipo="pequena" className="w-3.5 h-3.5" />
                        Pequeña
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditProdTipo('porcion')}
                        className={`p-2 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer transition-colors ${
                          editProdTipo === 'porcion'
                            ? 'bg-pink-500 text-white border-pink-600'
                            : 'bg-slate-50 dark:bg-[#1c202c] border-slate-200 dark:border-[#292f42] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <CakeSizeIcon tipo="porcion" className="w-3.5 h-3.5" />
                        Porción
                      </button>
                    </div>
                  </div>

                  {/* Edit Name, Price, Description */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Nombre del Producto:
                      </label>
                      <input
                        type="text"
                        value={editProdName}
                        onChange={(e) => {
                          setEditProdName(e.target.value);
                          setEditProdError(null);
                        }}
                        className="w-full px-3 py-2 bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-[#353d54] rounded-xl text-xs font-bold text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-hidden"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Precio Sugerido ($ USD):
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs">$</span>
                        <input
                          type="number"
                          step="0.5"
                          value={editProdPrice}
                          onChange={(e) => setEditProdPrice(parseFloat(e.target.value) || 0)}
                          className="w-full pl-7 pr-3 py-2 bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-[#353d54] rounded-xl text-xs text-right font-bold text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-hidden"
                        />
                      </div>
                      {defaultTasa > 0 && editProdPrice > 0 && (
                        <span className="text-[10px] text-slate-400 mt-1 block text-right">
                          {formatBs(editProdPrice * defaultTasa)}
                        </span>
                      )}
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Descripción:
                      </label>
                      <input
                        type="text"
                        value={editProdDesc}
                        onChange={(e) => setEditProdDesc(e.target.value)}
                        placeholder="Ej. Torta húmeda con crema pastelera"
                        className="w-full px-3 py-2 bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-[#353d54] rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:border-amber-500 focus:outline-hidden"
                      />
                    </div>
                  </div>

                  {/* Margins / Cost distribution selection for Edited Product */}
                  <div className="pt-2 border-t border-slate-200 dark:border-[#242938] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        Márgenes y Porcentajes de Costo:
                      </span>
                      <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#1c202c] p-0.5 rounded-lg text-[10px] font-bold border border-slate-200 dark:border-[#292f42]">
                        <button
                          type="button"
                          onClick={() => setEditProdCustomCostos(false)}
                          className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                            !editProdCustomCostos
                              ? 'bg-white dark:bg-[#2a3042] text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Heredar Globales
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditProdCustomCostos(true)}
                          className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                            editProdCustomCostos
                              ? 'bg-amber-500 text-slate-950 font-extrabold shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          Personalizar
                        </button>
                      </div>
                    </div>

                    {!editProdCustomCostos ? (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#1c202c] p-2.5 rounded-xl border border-slate-200 dark:border-[#292f42] flex items-center justify-between flex-wrap gap-1">
                        <span>🔄 <strong>Herencia Automática:</strong> Usa porcentajes globales</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          Insumos {globalReabPct}% • {producerLabel} {globalMamaPct}% • Gas {globalGasPct}% • Ganancia {globalGananciaPct}%
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2.5 bg-amber-50/50 dark:bg-amber-950/20 p-3 rounded-xl border border-amber-200 dark:border-amber-900/50">
                        <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                          <span className="text-slate-500 dark:text-slate-400 font-medium">Sugerencias:</span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditProdReabPct('48.0');
                              setEditProdMamaPct('12.0');
                              setEditProdGasPct('0.5');
                              setEditProdGananciaPct('39.5');
                            }}
                            className="px-2 py-0.5 rounded bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] hover:border-amber-400 text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            Torta Compleja (39.5% gan.)
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditProdReabPct('30.0');
                              setEditProdMamaPct('15.0');
                              setEditProdGasPct('0.5');
                              setEditProdGananciaPct('54.5');
                            }}
                            className="px-2 py-0.5 rounded bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] hover:border-amber-400 text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            Porción (54.5% gan.)
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditProdReabPct('35.0');
                              setEditProdMamaPct('12.0');
                              setEditProdGasPct('0.5');
                              setEditProdGananciaPct('52.5');
                            }}
                            className="px-2 py-0.5 rounded bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#292f42] hover:border-amber-400 text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            Galletas (52.5% gan.)
                          </button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-amber-900 dark:text-amber-200 mb-0.5">
                              Reabastecimiento:
                            </label>
                            <div className="relative">
                              <input
                                type="number"
                                step="0.1"
                                value={editProdReabPct}
                                onChange={(e) => setEditProdReabPct(e.target.value)}
                                className="w-full pl-2 pr-5 py-1 bg-white dark:bg-[#0f121a] border border-amber-300 dark:border-amber-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                              />
                              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-pink-900 dark:text-pink-200 mb-0.5">
                              {producerLabel}:
                            </label>
                            <div className="relative">
                              <input
                                type="number"
                                step="0.1"
                                value={editProdMamaPct}
                                onChange={(e) => setEditProdMamaPct(e.target.value)}
                                className="w-full pl-2 pr-5 py-1 bg-white dark:bg-[#0f121a] border border-pink-300 dark:border-pink-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                              />
                              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-purple-900 dark:text-purple-200 mb-0.5">
                              Luz y Gas:
                            </label>
                            <div className="relative">
                              <input
                                type="number"
                                step="0.1"
                                value={editProdGasPct}
                                onChange={(e) => setEditProdGasPct(e.target.value)}
                                className="w-full pl-2 pr-5 py-1 bg-white dark:bg-[#0f121a] border border-purple-300 dark:border-purple-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                              />
                              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-emerald-900 dark:text-emerald-200 mb-0.5">
                              Ganancia Limpia:
                            </label>
                            <div className="relative">
                              <input
                                type="number"
                                step="0.1"
                                value={editProdGananciaPct}
                                onChange={(e) => setEditProdGananciaPct(e.target.value)}
                                className="w-full pl-2 pr-5 py-1 bg-white dark:bg-[#0f121a] border border-emerald-300 dark:border-emerald-800 rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 text-right"
                              />
                              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 text-[10px]">%</span>
                            </div>
                          </div>
                        </div>

                        <div className={`text-[10px] font-bold flex items-center justify-between ${
                          isEditProdSumValid ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}>
                          <span>{isEditProdSumValid ? '✓ Suma 100%' : '⚠️ La suma debe ser exactamente 100%'}</span>
                          <span>Total: {editProdSumPct.toFixed(1)}%</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {editProdError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{editProdError}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c202c] rounded-xl transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveEditedItem(item.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-colors shadow-xs cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      Guardar Producto
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={item.id}
                className="bg-white dark:bg-[#151821] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-[#292f42] shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      isGrande
                        ? 'bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950/80 dark:text-orange-200 dark:border-orange-700'
                        : isPequena
                        ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700'
                        : isPorcion
                        ? 'bg-pink-100 text-pink-800 border-pink-300 dark:bg-pink-950/80 dark:text-pink-200 dark:border-pink-800'
                        : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#1c202c] dark:text-slate-200 dark:border-[#292f42]'
                    }`}>
                      <CakeSizeIcon tipo={tipo} size="md" />
                    </div>

                    <div className="min-w-0">
                      <h3 className="font-bold text-slate-900 dark:text-white text-sm leading-snug break-words">
                        {item.nombre}
                      </h3>
                      <span className={`inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                        isGrande
                          ? 'bg-orange-50 text-orange-900 border-orange-200 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-800'
                          : isPequena
                          ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800'
                          : isPorcion
                          ? 'bg-pink-50 text-pink-800 border-pink-200 dark:bg-pink-950/60 dark:text-pink-200 dark:border-pink-800'
                          : 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-[#1c202c] dark:text-slate-300 dark:border-[#292f42]'
                      }`}>
                        {isGrande ? 'Torta Grande' : isPequena ? 'Torta Pequeña' : isPorcion ? 'Porción' : 'General'}
                      </span>
                    </div>
                  </div>

                  {/* Price Badge */}
                  <div className="text-right shrink-0">
                    <div className="font-extrabold text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-xl border border-amber-200 dark:border-amber-800 text-sm">
                      {currencyMode === 'Bs' && priceBs > 0
                        ? formatBs(priceBs)
                        : formatUSD(item.precioSugeridoUSD)}
                    </div>
                    {currencyMode !== 'USD' && currencyMode !== 'Bs' && priceBs > 0 && (
                      <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mt-1">
                        {formatBs(priceBs)}
                      </div>
                    )}
                    {currencyMode === 'Bs' && (
                      <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mt-1">
                        {formatUSD(item.precioSugeridoUSD)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Description */}
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed min-h-[18px]">
                  {item.descripcion || 'Sin descripción registrada'}
                </p>

                {/* Margins & Actions */}
                <div className="pt-3 border-t border-slate-100 dark:border-[#242938] flex items-center justify-between gap-2">
                  {item.personalizarCostos && item.costos ? (
                    <span className="text-[10px] font-semibold px-2 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800">
                      ⚙️ {(item.costos.gananciaLimpia * 100).toFixed(0)}% gan. • {(item.costos.reabastecimiento * 100).toFixed(0)}% ins.
                    </span>
                  ) : (
                    <span className="text-[10px] font-medium px-2 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 dark:bg-[#1c202c] dark:text-slate-400 dark:border-[#292f42]">
                      🔄 Global ({(config.gananciaLimpia * 100).toFixed(1)}% gan.)
                    </span>
                  )}

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleStartEdit(item)}
                      className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg transition-colors cursor-pointer"
                      title="Editar producto"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setProductToDelete(item)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer"
                      title="Eliminar producto"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Delete Product Confirmation Modal */}
      {productToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div
            {...deleteA11y.dialogProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={deleteA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Eliminar este producto del catálogo?
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    No afectará las ventas ya registradas anteriormente
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProductToDelete(null)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-[#252b3d] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="my-4 p-3.5 bg-slate-50 dark:bg-[#1c202c] rounded-xl border border-slate-200 dark:border-[#2d3448] text-xs space-y-1">
              <div className="font-bold text-slate-900 dark:text-white">{productToDelete.nombre}</div>
              <div className="text-amber-600 dark:text-amber-400 font-semibold">
                {formatUSD(productToDelete.precioSugeridoUSD)} USD
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setProductToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Producto
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Catalog Confirmation Modal */}
      {isResetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div
            {...resetA11y.dialogProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-amber-600 dark:text-amber-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-900/50">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={resetA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Restablecer catálogo predeterminado?
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Volverás a cargar los productos iniciales del sistema
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsResetModalOpen(false)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-[#252b3d] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2.5 mt-5">
              <button
                type="button"
                onClick={() => setIsResetModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmResetCatalog}
                className="px-4 py-2 text-xs font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restablecer Catálogo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
