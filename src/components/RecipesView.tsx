import React, { useState, useMemo } from 'react';
import { CostDistributionConfig, ExpenseItem, ProductCatalogItem, Recipe } from '../types';
import { 
  ChefHat, 
  Plus, 
  Search, 
  Layers, 
  TrendingUp, 
  Eye, 
  Edit3, 
  Copy, 
  Trash2, 
  Sparkles,
  PieChart,
  DollarSign,
  Scale,
  ShoppingBag,
  Check,
  X
} from 'lucide-react';
import { motion } from 'motion/react';
import { RecipeModal } from './RecipeModal';
import { RecipeDetailModal } from './RecipeDetailModal';
import { RecipeToCatalogEntry, RecipeToCatalogModal } from './RecipeToCatalogModal';
import { ProductSymbolIcon } from './ProductSymbolIcon';
import { CardsGridSkeleton } from './LoadingSkeletons';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';
import { DEFAULT_COST_CONFIG } from '../data/initialData';
import { findLinkedCatalogProduct } from '../utils/recipeToCatalog';
import { isPreparationRecipe } from '../utils/recipeCostEngine';

interface RecipesViewProps {
  recipes: Recipe[];
  catalog: ProductCatalogItem[];
  expenses: ExpenseItem[];
  config?: CostDistributionConfig;
  tasaCambio: number;
  producerName?: string;
  isLoading?: boolean;
  onSaveRecipe: (recipe: Recipe) => void;
  onDeleteRecipe: (id: string) => void;
  onAddRecipesToCatalog?: (entries: RecipeToCatalogEntry[]) => void;
}

export const RecipesView: React.FC<RecipesViewProps> = ({
  recipes,
  catalog,
  expenses,
  config = DEFAULT_COST_CONFIG,
  tasaCambio,
  producerName = '',
  isLoading = false,
  onSaveRecipe,
  onDeleteRecipe,
  onAddRecipesToCatalog,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedType, setSelectedType] = useState<'all' | 'grande' | 'pequena' | 'porcion'>('all');
  
  // Modals state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [recipeToEdit, setRecipeToEdit] = useState<Recipe | null>(null);
  const [selectedDetailRecipe, setSelectedDetailRecipe] = useState<Recipe | null>(null);
  const [recipeToDelete, setRecipeToDelete] = useState<Recipe | null>(null);
  const [isCatalogExportOpen, setIsCatalogExportOpen] = useState(false);
  const [focusedCatalogRecipe, setFocusedCatalogRecipe] = useState<Recipe | null>(null);
  const deleteModalA11y = useModalAccessibility({
    isOpen: Boolean(recipeToDelete),
    onClose: () => setRecipeToDelete(null),
  });

  const pendingCatalogCount = useMemo(() => {
    return recipes.filter((r) => !findLinkedCatalogProduct(r, catalog)).length;
  }, [recipes, catalog]);

  // Filtered recipes
  const filteredRecipes = useMemo(() => {
    return recipes.filter((rec) => {
      const matchesSearch = 
        rec.nombre.toLowerCase().includes(searchTerm.toLowerCase()) ||
        rec.ingredientes.some((ing) => ing.nombreInsumo.toLowerCase().includes(searchTerm.toLowerCase()));
      
      const matchesType = 
        selectedType === 'all' 
          ? !isPreparationRecipe(rec) 
          : selectedType === 'anadido' 
          ? isPreparationRecipe(rec) 
          : rec.tipo === selectedType && !isPreparationRecipe(rec);

      return matchesSearch && matchesType;
    });
  }, [recipes, searchTerm, selectedType]);

  // Overall Statistics
  const stats = useMemo(() => {
    const count = recipes.length;
    if (count === 0) {
      return {
        total: 0,
        avgCostUSD: 0,
        avgCostBs: 0,
        mostProfitable: null as Recipe | null,
        totalIngredientsMapped: 0,
      };
    }

    const totalCost = recipes.reduce((acc, r) => acc + (r.costoTotalProduccionUSD || 0), 0);
    const avgCostUSD = Number((totalCost / count).toFixed(2));
    const avgCostBs = Math.round(avgCostUSD * tasaCambio);

    const sortedByMargin = [...recipes].sort((a, b) => (b.margenGananciaPorcentaje || 0) - (a.margenGananciaPorcentaje || 0));
    const mostProfitable = sortedByMargin[0] || null;

    // Total unique ingredients mapped to lowest prices
    const uniqueIngs = new Set<string>();
    recipes.forEach((r) => r.ingredientes.forEach((i) => uniqueIngs.add(i.nombreInsumo.toLowerCase())));

    return {
      total: count,
      avgCostUSD,
      avgCostBs,
      mostProfitable,
      totalIngredientsMapped: uniqueIngs.size,
    };
  }, [recipes, tasaCambio]);

  const handleOpenCreate = () => {
    setRecipeToEdit(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (rec: Recipe) => {
    setRecipeToEdit(rec);
    setIsModalOpen(true);
  };

  const handleDuplicate = (rec: Recipe) => {
    const duplicated: Recipe = {
      ...rec,
      id: `recipe-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      nombre: `${rec.nombre} (Copia)`,
      catalogProductId: undefined,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    onSaveRecipe(duplicated);
  };

  return (
    <div className="space-y-6">
      
      {/* View Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <ChefHat className="w-6 h-6" />
            </span>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
              Recetario y Costos de Producción
            </h1>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Escandallos interconectados con tus gastos: se actualizan automáticamente al <b>menor precio de compra registrado</b>
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {onAddRecipesToCatalog && recipes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setFocusedCatalogRecipe(null);
                setIsCatalogExportOpen(true);
              }}
              className="btn-ghost px-3.5 py-2 text-xs font-semibold rounded-xl flex items-center gap-2 border border-[#2d3448] hover:border-amber-500/60"
              title="Adaptar recetas listas como productos con precio fijo en el Catálogo"
            >
              <ShoppingBag className="w-4 h-4 text-amber-400" />
              <span>Pasar al Catálogo</span>
              {pendingCatalogCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  {pendingCatalogCount}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenCreate}
            className="btn-primary px-4 py-2 text-xs rounded-xl flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Nueva Receta
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 shadow-2xs">
        
        {/* Search Input */}
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar receta por nombre o ingrediente (ej. piña, chocolate, azúcar)..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>

        {/* Size Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {(['all', 'grande', 'pequena', 'porcion', 'anadido'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setSelectedType(t)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-all ${
                selectedType === t
                  ? 'bg-amber-600 text-white font-semibold shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {t === 'all' ? 'Todas' : t === 'grande' ? 'Grandes' : t === 'pequena' ? 'Pequeñas' : t === 'porcion' ? 'Porciones' : '✨ Añadidos'}
            </button>
          ))}
        </div>

      </div>

      {/* Recipe Cards Grid */}
      {isLoading ? (
        <CardsGridSkeleton cards={6} />
      ) : filteredRecipes.length === 0 ? (
        <div className="p-12 text-center rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-800/30">
          <ChefHat className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
          <h3 className="text-base font-bold text-slate-700 dark:text-slate-200">No se encontraron recetas</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 mb-4">
            {searchTerm ? 'No hay recetas que coincidan con la búsqueda.' : 'Crea tu primera receta para calcular costos de producción exactos.'}
          </p>
          <button
            type="button"
            onClick={handleOpenCreate}
            className="btn-primary px-4 py-2 text-xs rounded-xl"
          >
            + Crear Nueva Receta
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredRecipes.map((recipe) => {
            const linkedCatalogProduct = findLinkedCatalogProduct(recipe, catalog);
            const margin = recipe.margenGananciaPorcentaje || 0;
            const marginBadgeClass = 
              margin >= 50
                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                : margin >= 30
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                : 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800';

            return (
              <div
                key={recipe.id}
                className="card-interactive group flex flex-col rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/90 dark:border-slate-700/90 shadow-2xs hover:border-amber-400/60 dark:hover:border-amber-500/60 overflow-hidden"
              >
                {/* Top Card Gradient Header with Simplified Vector Symbol */}
                <div className="relative overflow-hidden p-4 border-b border-slate-100 dark:border-slate-700/60 bg-gradient-to-r from-amber-500/5 via-orange-500/5 to-transparent">
                  <div className="relative z-10 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <ProductSymbolIcon
                        name={recipe.nombre}
                        symbol={recipe.icono}
                        recipeId={recipe.id}
                        size="lg"
                        className="group-hover:scale-105 transition-transform duration-200"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200">
                            {recipe.tipo || 'Grande'}
                          </span>
                          <span className="text-xs text-slate-600 dark:text-slate-300 font-medium truncate">
                            {recipe.rendimientoPorciones} porc.{recipe.pesoFinalGramos ? ` • ${recipe.pesoFinalGramos} g` : ''}
                          </span>
                        </div>
                        <h3 className="font-bold text-base text-slate-900 dark:text-white line-clamp-1 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                          {recipe.nombre}
                        </h3>
                      </div>
                    </div>

                    <div className={`text-xs px-2.5 py-1 rounded-full font-bold border ${marginBadgeClass} font-mono shrink-0 self-start`}>
                      {margin}% util.
                    </div>
                  </div>
                </div>

                {/* Card Cost & Margin Metrics */}
                <div className="p-4 space-y-3.5 flex-1 flex flex-col justify-between">
                  
                  {/* Costs Grid */}
                  <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                    <div>
                      <span className="block text-[11px] uppercase font-bold text-slate-600 dark:text-slate-300">Costo Producción</span>
                      <span className="text-base font-black text-amber-600 dark:text-amber-400 font-mono block mt-0.5">
                        ${(recipe.costoTotalProduccionUSD || 0).toFixed(2)} <span className="text-xs font-normal text-slate-600 dark:text-slate-300">USD</span>
                      </span>
                      <span className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                        {(recipe.costoTotalProduccionBs || 0).toLocaleString('es-VE')} Bs.
                      </span>
                    </div>

                    <div className="text-right">
                      <span className="block text-[11px] uppercase font-bold text-slate-600 dark:text-slate-300">Precio Venta</span>
                      <span className="text-base font-black text-slate-800 dark:text-slate-100 font-mono block mt-0.5">
                        ${(recipe.precioVentaUSD || 0).toFixed(2)} <span className="text-xs font-normal text-slate-600 dark:text-slate-300">USD</span>
                      </span>
                      <span className="text-xs text-emerald-700 dark:text-emerald-300 font-bold font-mono">
                        +${(recipe.gananciaEstimadaUSD || 0).toFixed(2)} ganancia
                      </span>
                    </div>
                  </div>

                  {/* Ingredients Preview */}
                  <div>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      <span>Insumos ({recipe.ingredientes.length}):</span>
                      <span className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                        Tasa €: {(recipe.tasaCambioAplicada || tasaCambio).toLocaleString('es-VE')}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 max-h-20 overflow-hidden">
                      {recipe.ingredientes.slice(0, 4).map((ing, i) => (
                        <span
                          key={i}
                          className="text-xs px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/60 dark:border-slate-700/60 flex items-center gap-1"
                        >
                          <span className="font-medium truncate max-w-[110px]">{ing.nombreInsumo}</span>
                          <span className="text-slate-600 dark:text-slate-300 font-mono font-semibold">(${ing.costoTotalUSD.toFixed(2)})</span>
                        </span>
                      ))}
                      {recipe.ingredientes.length > 4 && (
                        <span className="text-xs px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 font-medium">
                          +{recipe.ingredientes.length - 4} más
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Card Action Buttons */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between gap-1.5 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedDetailRecipe(recipe)}
                        className="btn-ghost px-2.5 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1"
                        title="Ver Ficha Técnica imprimible"
                      >
                        <Eye className="w-3.5 h-3.5 text-slate-400" />
                        Ficha
                      </button>

                      {onAddRecipesToCatalog && (
                        <button
                          type="button"
                          onClick={() => {
                            setFocusedCatalogRecipe(recipe);
                            setIsCatalogExportOpen(true);
                          }}
                          className={`px-2.5 py-1.5 text-xs font-bold rounded-lg flex items-center gap-1 transition-colors cursor-pointer border ${
                            linkedCatalogProduct
                              ? 'bg-emerald-950/50 text-emerald-300 border-emerald-700/60 hover:bg-emerald-900/50'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25'
                          }`}
                          title={
                            linkedCatalogProduct
                              ? `En Catálogo a $${linkedCatalogProduct.precioSugeridoUSD.toFixed(2)} USD fijo (clic para revisar o actualizar)`
                              : 'Añadir esta receta como producto con precio fijo en el Catálogo'
                          }
                        >
                          {linkedCatalogProduct ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Catálogo (${linkedCatalogProduct.precioSugeridoUSD.toFixed(0)})</span>
                            </>
                          ) : (
                            <>
                              <ShoppingBag className="w-3.5 h-3.5" />
                              <span>Al Catálogo</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleDuplicate(recipe)}
                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Duplicar receta"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => handleOpenEdit(recipe)}
                        className="p-1.5 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg transition-colors"
                        title="Editar receta"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setRecipeToDelete(recipe)}
                        className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        title="Eliminar ficha de receta"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Compact KPI Stats Strip (Bottom above footer) */}
      <div className="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2">
        {/* Total Recipes */}
        <div className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 truncate">Recetas Activas</span>
            <div className="text-base font-black text-slate-900 dark:text-white font-mono leading-tight mt-0.5">
              {stats.total}
            </div>
            <span className="block text-xs text-slate-600 dark:text-slate-300 truncate">Fichas con escandallo</span>
          </div>
          <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <ChefHat className="w-3.5 h-3.5" />
          </div>
        </div>

        {/* Average Production Cost */}
        <div className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 truncate">Costo Promedio</span>
            <div className="text-base font-black text-slate-900 dark:text-white font-mono leading-tight mt-0.5">
              ${stats.avgCostUSD} <span className="text-xs font-normal text-slate-600 dark:text-slate-300">USD</span>
            </div>
            <span className="block text-xs text-slate-600 dark:text-slate-300 font-mono truncate">
              {stats.avgCostBs.toLocaleString('es-VE')} Bs. / receta
            </span>
          </div>
          <div className="w-7 h-7 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Scale className="w-3.5 h-3.5" />
          </div>
        </div>

        {/* Most Profitable Recipe */}
        <div className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 truncate">Mayor Margen</span>
            <div className="text-base font-black text-emerald-600 dark:text-emerald-400 font-mono leading-tight mt-0.5 truncate">
              {stats.mostProfitable ? `${stats.mostProfitable.margenGananciaPorcentaje}%` : '0%'}
            </div>
            <span className="block text-xs text-slate-600 dark:text-slate-300 truncate">
              {stats.mostProfitable ? stats.mostProfitable.nombre : 'Sin recetas'}
            </span>
          </div>
          <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <TrendingUp className="w-3.5 h-3.5" />
          </div>
        </div>

        {/* Interconnected Insumos */}
        <div className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 truncate">Insumos Mapeados</span>
            <div className="text-base font-black text-slate-900 dark:text-white font-mono leading-tight mt-0.5">
              {stats.totalIngredientsMapped}
            </div>
            <span className="block text-xs text-slate-600 dark:text-slate-300 truncate">Menor costo en Gastos</span>
          </div>
          <div className="w-7 h-7 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
        </div>
      </div>

      {/* Recipe Modal (Create / Edit) */}
      <RecipeModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={onSaveRecipe}
        recipeToEdit={recipeToEdit}
        catalog={catalog}
        expenses={expenses}
        tasaCambio={tasaCambio}
      />

      {/* Recipe Detail Modal (Printable Ficha Técnica) */}
      <RecipeDetailModal
        isOpen={selectedDetailRecipe !== null}
        onClose={() => setSelectedDetailRecipe(null)}
        recipe={selectedDetailRecipe}
        allRecipes={recipes}
        onEdit={(rec) => {
          setSelectedDetailRecipe(null);
          handleOpenEdit(rec);
        }}
        onDelete={(rec) => {
          setSelectedDetailRecipe(null);
          setRecipeToDelete(rec);
        }}
        onUpdateRecipe={(updated) => {
          onSaveRecipe(updated);
          setSelectedDetailRecipe(updated);
        }}
        tasaCambio={tasaCambio}
      />

      {/* Delete Recipe Confirmation Modal (replaces native confirm() blocked in iframes) */}
      {recipeToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <motion.div
            {...deleteModalA11y.dialogProps}
            {...modalPanelMotionProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={deleteModalA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Eliminar ficha de receta?
                  </h3>
                  <span className="text-xs text-slate-600 dark:text-slate-300">
                    Esta acción eliminará la ficha del recetario permanentemente
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRecipeToDelete(null)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="my-4 p-3.5 bg-slate-50 dark:bg-[#1c202c] rounded-xl border border-slate-200 dark:border-[#2d3448] text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
              <div className="flex justify-between gap-2">
                <span className="font-medium text-slate-500 dark:text-slate-400">Receta:</span>
                <span className="font-semibold text-slate-900 dark:text-white text-right">{recipeToDelete.nombre}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-medium text-slate-500 dark:text-slate-400">Insumos:</span>
                <span className="font-semibold text-slate-900 dark:text-white">{recipeToDelete.ingredientes?.length || 0} conceptos</span>
              </div>
              <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 dark:border-[#2d3448]">
                <span className="font-bold text-slate-700 dark:text-slate-200">Costo Producción:</span>
                <span className="font-extrabold text-amber-600 dark:text-amber-400 font-mono">
                  ${(recipeToDelete.costoTotalProduccionUSD || 0).toFixed(2)} USD
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setRecipeToDelete(null)}
                className="btn-ghost px-4 py-2 text-xs font-semibold rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteRecipe(recipeToDelete.id);
                  setRecipeToDelete(null);
                }}
                className="btn-danger px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Ficha
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Recipe to Catalog Modal */}
      {onAddRecipesToCatalog && (
        <RecipeToCatalogModal
          isOpen={isCatalogExportOpen}
          onClose={() => {
            setIsCatalogExportOpen(false);
            setFocusedCatalogRecipe(null);
          }}
          recipes={recipes}
          catalog={catalog}
          config={config}
          defaultTasa={tasaCambio}
          producerName={producerName}
          focusedRecipe={focusedCatalogRecipe}
          onAddEntriesToCatalog={onAddRecipesToCatalog}
        />
      )}

    </div>
  );
};
