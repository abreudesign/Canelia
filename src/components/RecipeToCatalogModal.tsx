import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChefHat,
  Lock,
  Plus,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import { CostDistributionConfig, ProductCatalogItem, Recipe } from '../types';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';
import { ProductSymbolIcon } from './ProductSymbolIcon';
import {
  buildCatalogItemFromRecipe,
  buildRecipeCatalogDescription,
  computeCatalogMarginsForRecipe,
  findLinkedCatalogProduct,
  getSuggestedRecipePriceUSD,
} from '../utils/recipeToCatalog';
import { formatProducerLabel } from '../utils/storage';
import { formatBs, formatUSD } from '../utils/calculations';

export interface RecipeToCatalogEntry {
  recipe: Recipe;
  catalogItem: ProductCatalogItem;
}

interface RecipeToCatalogModalProps {
  isOpen: boolean;
  onClose: () => void;
  recipes: Recipe[];
  catalog: ProductCatalogItem[];
  config: CostDistributionConfig;
  defaultTasa: number;
  producerName?: string;
  focusedRecipe?: Recipe | null;
  onAddEntriesToCatalog: (entries: RecipeToCatalogEntry[]) => void;
}

interface DraftRowState {
  priceUSD: string;
  name: string;
  description: string;
}

export const RecipeToCatalogModal: React.FC<RecipeToCatalogModalProps> = ({
  isOpen,
  onClose,
  recipes,
  catalog,
  config,
  defaultTasa,
  producerName = '',
  focusedRecipe = null,
  onAddEntriesToCatalog,
}) => {
  const producerLabel = formatProducerLabel(producerName);
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  const [drafts, setDrafts] = useState<Record<string, DraftRowState>>({});
  const [recentNotice, setRecentNotice] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'pending'>('all');

  const visibleRecipes = useMemo(() => {
    if (focusedRecipe) return [focusedRecipe];
    if (filterMode === 'pending') {
      return recipes.filter((r) => !findLinkedCatalogProduct(r, catalog));
    }
    return recipes;
  }, [focusedRecipe, recipes, catalog, filterMode]);

  useEffect(() => {
    if (!isOpen) {
      setRecentNotice(null);
      return;
    }

    const nextDrafts: Record<string, DraftRowState> = {};
    const list = focusedRecipe ? [focusedRecipe] : recipes;
    for (const rec of list) {
      const linked = findLinkedCatalogProduct(rec, catalog);
      const initialPrice = linked
        ? linked.precioSugeridoUSD
        : getSuggestedRecipePriceUSD(rec);
      nextDrafts[rec.id] = {
        priceUSD: initialPrice > 0 ? String(initialPrice) : '',
        name: linked ? linked.nombre : rec.nombre.trim().toUpperCase(),
        description: linked
          ? linked.descripcion || ''
          : buildRecipeCatalogDescription(rec),
      };
    }
    setDrafts(nextDrafts);
  }, [isOpen, focusedRecipe, recipes, catalog]);

  const pendingRecipesCount = useMemo(() => {
    return recipes.filter((r) => !findLinkedCatalogProduct(r, catalog)).length;
  }, [recipes, catalog]);

  if (!isOpen) return null;

  const updateDraft = (recipeId: string, patch: Partial<DraftRowState>) => {
    setDrafts((prev) => ({
      ...prev,
      [recipeId]: {
        ...(prev[recipeId] || { priceUSD: '', name: '', description: '' }),
        ...patch,
      },
    }));
  };

  const handleSaveSingle = (recipe: Recipe) => {
    const linked = findLinkedCatalogProduct(recipe, catalog);
    const draft = drafts[recipe.id];
    const parsedPrice = parseFloat(draft?.priceUSD || '0');
    if (!parsedPrice || parsedPrice <= 0) {
      setRecentNotice(`Ingresa un precio mayor a $0 para "${recipe.nombre}".`);
      return;
    }

    const { catalogItem } = buildCatalogItemFromRecipe({
      recipe,
      fallbackConfig: config,
      fixedPriceUSD: parsedPrice,
      customName: draft?.name || recipe.nombre,
      customDescription: draft?.description,
      existingItem: linked,
    });

    onAddEntriesToCatalog([{ recipe, catalogItem }]);

    if (focusedRecipe) {
      onClose();
    } else {
      setRecentNotice(
        `${linked ? 'Actualizado' : 'Agregado'} "${catalogItem.nombre}" al catálogo con precio fijo de ${formatUSD(catalogItem.precioSugeridoUSD)}.`
      );
    }
  };

  const handleAddAllPending = () => {
    const entries: RecipeToCatalogEntry[] = [];
    for (const rec of recipes) {
      const linked = findLinkedCatalogProduct(rec, catalog);
      if (linked) continue;

      const draft = drafts[rec.id];
      const parsedPrice = parseFloat(draft?.priceUSD || '0') || getSuggestedRecipePriceUSD(rec);
      if (!parsedPrice || parsedPrice <= 0) continue;

      const { catalogItem } = buildCatalogItemFromRecipe({
        recipe: rec,
        fallbackConfig: config,
        fixedPriceUSD: parsedPrice,
        customName: draft?.name || rec.nombre,
        customDescription: draft?.description,
      });

      entries.push({ recipe: rec, catalogItem });
    }

    if (entries.length === 0) {
      setRecentNotice('No hay recetas pendientes con precio válido mayor a $0 para agregar.');
      return;
    }

    onAddEntriesToCatalog(entries);
    setRecentNotice(
      `Se ${entries.length === 1 ? 'agregó 1 producto' : `agregaron ${entries.length} productos`} al catálogo con precio fijo.`
    );
  };

  const validPendingCount = recipes.filter((r) => {
    if (findLinkedCatalogProduct(r, catalog)) return false;
    const price = parseFloat(drafts[r.id]?.priceUSD || '0') || getSuggestedRecipePriceUSD(r);
    return price > 0;
  }).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs">
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-[#151821] text-slate-100 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-[#292f42] overflow-hidden focus:outline-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-[#242938] flex items-start justify-between gap-3 bg-[#12151d]">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h2 id={titleId} className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                {focusedRecipe ? 'Adaptar Receta al Catálogo' : 'Pasar Recetas al Catálogo'}
                {!focusedRecipe && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#1c202c] text-amber-300 border border-[#2d3448]">
                    {pendingRecipesCount} pendientes
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Convierte tus recetas listas en productos vendibles conservando sus márgenes de escandallo.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal"
            className="p-1.5 text-slate-400 hover:text-white hover:bg-[#242938] rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Fixed-price Guarantee Banner */}
        <div className="px-5 py-2.5 bg-amber-950/30 border-b border-amber-800/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-200/90">
            <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              <strong>Precio Fijo:</strong> una vez guardado en el Catálogo, el precio de venta no cambiará automáticamente si varían tus gastos o insumos.
            </span>
          </div>

          {!focusedRecipe && recipes.length > 0 && (
            <div className="inline-flex items-center gap-1 bg-[#0f121a] p-0.5 rounded-lg border border-[#292f42] shrink-0 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                  filterMode === 'all'
                    ? 'bg-[#2a3042] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Todas ({recipes.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('pending')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                  filterMode === 'pending'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Pendientes ({pendingRecipesCount})
              </button>
            </div>
          )}
        </div>

        {/* Feedback Notice */}
        {recentNotice && (
          <div className="mx-5 mt-3 px-3.5 py-2 rounded-xl bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 text-xs font-medium flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              {recentNotice}
            </span>
            <button
              type="button"
              onClick={() => setRecentNotice(null)}
              className="text-emerald-300 hover:text-white cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Recipe List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {visibleRecipes.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <ChefHat className="w-10 h-10 text-slate-600 mx-auto" />
              <p className="text-sm font-bold text-slate-200">
                {filterMode === 'pending'
                  ? '¡Todas tus recetas ya están en el Catálogo!'
                  : 'No hay recetas registradas en el Recetario.'}
              </p>
              <p className="text-xs text-slate-400">
                {filterMode === 'pending'
                  ? 'Cambia el filtro a "Todas" si deseas revisar o actualizar manualmente algún producto.'
                  : 'Crea una receta primero en la sección Recetario para poder adaptarla al Catálogo.'}
              </p>
            </div>
          ) : (
            visibleRecipes.map((recipe) => {
              const linked = findLinkedCatalogProduct(recipe, catalog);
              const draft = drafts[recipe.id] || {
                priceUSD: String(linked?.precioSugeridoUSD || getSuggestedRecipePriceUSD(recipe) || ''),
                name: linked?.nombre || recipe.nombre.toUpperCase(),
                description: linked?.descripcion || buildRecipeCatalogDescription(recipe),
              };
              const numericPrice = parseFloat(draft.priceUSD || '0') || 0;
              const margins = computeCatalogMarginsForRecipe(recipe, numericPrice, config);
              const priceBs = defaultTasa > 0 && numericPrice > 0 ? numericPrice * defaultTasa : 0;

              return (
                <div
                  key={recipe.id}
                  className={`rounded-2xl p-4 border transition-colors ${
                    linked
                      ? 'bg-[#171c28] border-emerald-800/50'
                      : 'bg-[#1a1f2d] border-[#2d354b] hover:border-amber-500/50'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <ProductSymbolIcon
                        name={recipe.nombre}
                        symbol={recipe.icono}
                        recipeId={recipe.id}
                        size="md"
                      />

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#0f121a] text-slate-300 border border-[#292f42]">
                            {recipe.tipo === 'pequena'
                              ? 'Pequeña'
                              : recipe.tipo === 'porcion'
                              ? 'Porción'
                              : 'Grande'}
                          </span>
                          {linked ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-950/70 text-emerald-300 border border-emerald-700/60">
                              <Check className="w-3 h-3" />
                              En Catálogo ({formatUSD(linked.precioSugeridoUSD)} fijo)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-950/70 text-amber-300 border border-amber-700/60">
                              <Sparkles className="w-3 h-3" />
                              Pendiente por añadir
                            </span>
                          )}
                          <span className="text-[11px] text-slate-400 font-mono">
                            Costo prod.: {formatUSD(recipe.costoTotalProduccionUSD || margins.totalProductionCostUSD)}
                          </span>
                        </div>

                        {/* Editable Catalog Name & Description */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          <input
                            type="text"
                            value={draft.name}
                            onChange={(e) => updateDraft(recipe.id, { name: e.target.value })}
                            placeholder="Nombre en Catálogo"
                            aria-label={`Nombre en catálogo para ${recipe.nombre}`}
                            className="px-2.5 py-1.5 bg-[#0f121a] border border-[#2d354b] rounded-lg text-xs font-bold text-white focus:border-amber-500 focus:outline-hidden"
                          />
                          <input
                            type="text"
                            value={draft.description}
                            onChange={(e) => updateDraft(recipe.id, { description: e.target.value })}
                            placeholder="Descripción breve para catálogo"
                            aria-label={`Descripción para ${recipe.nombre}`}
                            className="px-2.5 py-1.5 bg-[#0f121a] border border-[#2d354b] rounded-lg text-xs text-slate-300 focus:border-amber-500 focus:outline-hidden"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Fixed Price USD Input */}
                    <div className="sm:w-36 shrink-0">
                      <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                        Precio Fijo ($ USD)
                      </label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-amber-400 text-xs font-bold">
                          $
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={draft.priceUSD}
                          onChange={(e) => updateDraft(recipe.id, { priceUSD: e.target.value })}
                          placeholder="0.00"
                          className="w-full pl-6 pr-2.5 py-1.5 bg-[#0f121a] border border-amber-500/50 rounded-lg text-sm font-black text-amber-300 text-right font-mono focus:border-amber-400 focus:outline-hidden"
                        />
                      </div>
                      {priceBs > 0 && (
                        <span className="block text-[10px] text-slate-400 text-right mt-0.5 font-mono">
                          ≈ {formatBs(priceBs)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Live 4-Margin Escandallo Strip + Action */}
                  <div className="mt-3 pt-3 border-t border-[#262d40] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded-md bg-amber-950/50 text-amber-200 border border-amber-800/50 font-mono">
                        Reabast.: <b>{margins.reabPct.toFixed(1)}%</b>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-pink-950/50 text-pink-200 border border-pink-800/50 font-mono">
                        {producerLabel}: <b>{margins.mamaPct.toFixed(1)}%</b>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-purple-950/50 text-purple-200 border border-purple-800/50 font-mono">
                        Luz/Gas: <b>{margins.gasPct.toFixed(1)}%</b>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-950/60 text-emerald-300 border border-emerald-700/60 font-mono">
                        Ganancia: <b>{margins.gananciaPct.toFixed(1)}%</b>
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSaveSingle(recipe)}
                      disabled={numericPrice <= 0}
                      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        linked
                          ? 'bg-[#252c3f] hover:bg-[#303952] text-emerald-300 border border-emerald-700/50'
                          : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      }`}
                    >
                      {linked ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Actualizar en Catálogo</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>Añadir al Catálogo</span>
                        </>
                      )}
                    </button>
                  </div>

                  {margins.usedFallback && numericPrice > 0 && margins.warningReason && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{margins.warningReason}</span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#242938] bg-[#12151d] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            Cada producto llevará su distribución exacta y precio fijo al catálogo.
          </span>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl"
            >
              Cerrar
            </button>

            {!focusedRecipe && validPendingCount > 0 && (
              <button
                type="button"
                onClick={handleAddAllPending}
                className="btn-primary px-4 py-2 text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
              >
                <span>Añadir todas las pendientes ({validPendingCount})</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
