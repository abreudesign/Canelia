import React, { useState, useEffect, useRef } from 'react';
import { CakePortionConfig, MoldProjectionConfig, PriceScenarioConfig, Recipe, RecipeAgregadoSelection } from '../types';
import {
  computeRecipeEscandalloSummary,
  DEFAULT_BOREK_PRICE_SCENARIOS,
  DEFAULT_GALLETAS_PRICE_SCENARIOS,
  DEFAULT_ROLES_PRICE_SCENARIOS,
  isPackagingItem,
  isPreparationRecipe,
  normalizeText,
} from '../utils/recipeCostEngine';
import { MoldProjectionTable } from './MoldProjectionTable';
import { PriceScenarioProjectionTable } from './PriceScenarioProjectionTable';
import { CakePortionProjectionTable } from './CakePortionProjectionTable';
import { ProductSymbolIcon } from './ProductSymbolIcon';
import { 
  X, 
  Printer, 
  ChefHat, 
  Layers, 
  CheckCircle2, 
  Info, 
  Edit3, 
  Trash2,
  Sparkles,
  Calendar,
  Save,
  Plus
} from 'lucide-react';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface RecipeDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  recipe: Recipe | null;
  allRecipes?: Recipe[];
  onEdit: (recipe: Recipe) => void;
  onDelete?: (recipe: Recipe) => void;
  onUpdateRecipe?: (recipe: Recipe) => void;
  tasaCambio: number;
}

export const RecipeDetailModal: React.FC<RecipeDetailModalProps> = ({
  isOpen,
  onClose,
  recipe,
  allRecipes = [],
  onEdit,
  onDelete,
  onUpdateRecipe,
  tasaCambio,
}) => {
  const [agregados, setAgregados] = useState<RecipeAgregadoSelection[]>(recipe?.agregados || []);
  const [selectedAnadidoId, setSelectedAnadidoId] = useState('');

  useEffect(() => {
    setAgregados(recipe?.agregados || []);
    setSelectedAnadidoId('');
  }, [recipe?.id, recipe?.agregados]);
  const isCookieRecipe = Boolean(
    recipe &&
      (recipe.id === 'rec-galletas-craqueladas-22' ||
        normalizeText(recipe.nombre).includes('galletas craqueladas'))
  );
  const isBorekRecipe = Boolean(
    recipe &&
      (recipe.id === 'rec-borek-empanada-turca' ||
        normalizeText(recipe.nombre).includes('borek'))
  );
  const isRolesRecipe = Boolean(
    recipe &&
      (recipe.id === 'rec-roles-canela-16' ||
        normalizeText(recipe.nombre).includes('roles de canela'))
  );
  const defaultScenariosForRecipe = isBorekRecipe
    ? DEFAULT_BOREK_PRICE_SCENARIOS
    : isRolesRecipe
    ? DEFAULT_ROLES_PRICE_SCENARIOS
    : DEFAULT_GALLETAS_PRICE_SCENARIOS;
  const resolvedDefaultScenarios = recipe?.proyeccionPrecios?.length
    ? recipe.proyeccionPrecios
    : isBorekRecipe
    ? DEFAULT_BOREK_PRICE_SCENARIOS
    : isRolesRecipe
    ? DEFAULT_ROLES_PRICE_SCENARIOS
    : isCookieRecipe
    ? DEFAULT_GALLETAS_PRICE_SCENARIOS
    : [];

  const [moldOverrides, setMoldOverrides] = useState<MoldProjectionConfig[]>(recipe?.proyeccionMoldes || []);
  const [priceScenarios, setPriceScenarios] = useState<PriceScenarioConfig[]>(resolvedDefaultScenarios);
  const [portionOverrides, setPortionOverrides] = useState<CakePortionConfig[]>(recipe?.proyeccionPorciones || []);
  const [hasPendingProjectionSave, setHasPendingProjectionSave] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeHandlerRef = useRef<() => void>(onClose);
  const { titleId, dialogProps } = useModalAccessibility({
    isOpen: Boolean(isOpen && recipe),
    onClose: () => closeHandlerRef.current(),
  });

  useEffect(() => {
    const cookieMatch = Boolean(
      recipe &&
        (recipe.id === 'rec-galletas-craqueladas-22' ||
          normalizeText(recipe.nombre).includes('galletas craqueladas'))
    );
    const borekMatch = Boolean(
      recipe &&
        (recipe.id === 'rec-borek-empanada-turca' ||
          normalizeText(recipe.nombre).includes('borek'))
    );
    const rolesMatch = Boolean(
      recipe &&
        (recipe.id === 'rec-roles-canela-16' ||
          normalizeText(recipe.nombre).includes('roles de canela'))
    );
    setMoldOverrides(recipe?.proyeccionMoldes || []);
    setPortionOverrides(recipe?.proyeccionPorciones || []);
    setPriceScenarios(
      recipe?.proyeccionPrecios?.length
        ? recipe.proyeccionPrecios
        : borekMatch
        ? DEFAULT_BOREK_PRICE_SCENARIOS
        : rolesMatch
        ? DEFAULT_ROLES_PRICE_SCENARIOS
        : cookieMatch
        ? DEFAULT_GALLETAS_PRICE_SCENARIOS
        : []
    );
    setHasPendingProjectionSave(false);
    setSavedNotice(false);
    if (isOpen && contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [
    isOpen,
    recipe?.id,
    recipe?.nombre,
    recipe?.proyeccionMoldes,
    recipe?.proyeccionPrecios,
    recipe?.proyeccionPorciones,
  ]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  if (!isOpen || !recipe) return null;

  const hasPriceScenarios =
    Boolean(recipe.proyeccionPrecios?.length) || isCookieRecipe || isBorekRecipe || isRolesRecipe;
  const normRecipeName = normalizeText(recipe.nombre || '');
  const showCakePortionBreakdown = Boolean(
    !hasPriceScenarios &&
      (recipe.id === 'rec-pina-grande' ||
        recipe.id === 'rec-vainilla-grande' ||
        recipe.id === 'recipe-1794637240198-lnts4' ||
        normRecipeName.includes('pina') ||
        normRecipeName.includes('vainilla') ||
        normRecipeName.includes('zanahoria'))
  );

  const persistProjection = (
    nextOverrides: MoldProjectionConfig[],
    nextScenarios?: PriceScenarioConfig[],
    nextPortions?: CakePortionConfig[]
  ) => {
    if (!onUpdateRecipe) return;
    const updatedRecipe: Recipe = {
      ...recipe,
      ...(hasPriceScenarios
        ? { proyeccionPrecios: nextScenarios ?? priceScenarios }
        : {
            proyeccionMoldes: nextOverrides,
            ...(showCakePortionBreakdown ? { proyeccionPorciones: nextPortions ?? portionOverrides } : {}),
          }),
      updatedAt: Date.now(),
    };
    onUpdateRecipe(updatedRecipe);
    setHasPendingProjectionSave(false);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleProjectionChange = (nextOverrides: MoldProjectionConfig[]) => {
    setMoldOverrides(nextOverrides);
    if (!onUpdateRecipe) return;
    setHasPendingProjectionSave(true);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      persistProjection(nextOverrides, undefined, portionOverrides);
      saveTimerRef.current = null;
    }, 600);
  };

  const handlePortionProjectionChange = (nextPortions: CakePortionConfig[]) => {
    setPortionOverrides(nextPortions);
    if (!onUpdateRecipe) return;
    setHasPendingProjectionSave(true);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      persistProjection(moldOverrides, undefined, nextPortions);
      saveTimerRef.current = null;
    }, 600);
  };

  const handlePriceScenarioChange = (nextScenarios: PriceScenarioConfig[]) => {
    setPriceScenarios(nextScenarios);
    if (!onUpdateRecipe) return;
    setHasPendingProjectionSave(true);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      persistProjection(moldOverrides, nextScenarios);
      saveTimerRef.current = null;
    }, 600);
  };

  const handleCloseWithFlush = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (hasPendingProjectionSave && onUpdateRecipe) {
      persistProjection(moldOverrides, priceScenarios, portionOverrides);
    }
    onClose();
  };
  closeHandlerRef.current = handleCloseWithFlush;

  const handlePrint = () => {
    window.print();
  };

  const appliedTasa = recipe.tasaCambioAplicada && recipe.tasaCambioAplicada > 0 ? recipe.tasaCambioAplicada : tasaCambio;
  const computed = computeRecipeEscandalloSummary({
    ingredientes: recipe.ingredientes || [],
    precioVentaUSD: recipe.precioVentaUSD || 0,
    rendimientoPorciones: recipe.rendimientoPorciones || 1,
    serviciosPorcentaje: recipe.serviciosPorcentaje ?? 0,
    manoObraUSD: recipe.manoObraUSD ?? 0,
    tasaCambio: appliedTasa,
  });

  const subtotalMateriaPrimaUSD = recipe.subtotalMateriaPrimaUSD ?? computed.subtotalMateriaPrimaUSD;
  const costoEmpaqueUSD = recipe.costoEmpaqueUSD ?? computed.costoEmpaqueUSD;
  const costoReabastecimientoUSD = recipe.costoReabastecimientoUSD ?? computed.costoReabastecimientoUSD;
  const reabastecimientoPorcentaje = recipe.reabastecimientoPorcentaje ?? computed.reabastecimientoPorcentaje;
  const serviciosPorcentaje = recipe.serviciosPorcentaje ?? computed.serviciosPorcentaje;
  const costoServiciosUSD = recipe.costoServiciosUSD ?? computed.costoServiciosUSD;
  const manoObraUSD = recipe.manoObraUSD ?? computed.manoObraUSD;
  const manoObraPorcentaje = recipe.manoObraPorcentaje ?? computed.manoObraPorcentaje;
  const baseTotalUSD = recipe.costoTotalProduccionUSD ?? computed.costoTotalProduccionUSD;

  const availableAnadidos = (allRecipes || []).filter(
    (r) => (r.tipo === 'anadido' || isPreparationRecipe(r)) && r.id !== recipe.id
  );

  const totalAgregadosUSD = agregados.reduce((acc, ag) => {
    const found = (allRecipes || []).find((r) => r.id === ag.refId);
    const unitCost = found ? found.costoTotalProduccionUSD : (ag.costoUnitarioUSD || 0);
    return acc + (unitCost * (ag.multiplicador ?? 1));
  }, 0);

  const totalUSD = Number((baseTotalUSD + totalAgregadosUSD).toFixed(2));
  const totalBs = Math.round(totalUSD * appliedTasa);

  const ventaUSD = recipe.precioVentaUSD || 0;
  const gananciaNetaUSD = Number((ventaUSD - totalUSD).toFixed(2));
  const margenFinalPct = ventaUSD > 0 ? Number(((gananciaNetaUSD / ventaUSD) * 100).toFixed(1)) : 0;

  const persistAgregados = (nextAgregados: RecipeAgregadoSelection[]) => {
    setAgregados(nextAgregados);
    if (!onUpdateRecipe) return;
    const updatedRecipe: Recipe = {
      ...recipe,
      agregados: nextAgregados,
      updatedAt: Date.now(),
    };
    onUpdateRecipe(updatedRecipe);
    setHasPendingProjectionSave(false);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleAddAgregado = () => {
    if (!selectedAnadidoId) return;
    const found = availableAnadidos.find((r) => r.id === selectedAnadidoId);
    if (!found) return;

    const newSelection: RecipeAgregadoSelection = {
      id: `ag-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      nombre: found.nombre.replace(/^PREPARACIÓN:\s*/i, ''),
      fuente: 'receta',
      refId: found.id,
      multiplicador: 1,
      costoUnitarioUSD: found.costoTotalProduccionUSD,
    };
    const next = [...agregados, newSelection];
    persistAgregados(next);
    setSelectedAnadidoId('');
  };

  const handleUpdateAgregadoMulti = (idx: number, mul: number) => {
    const next = [...agregados];
    next[idx] = { ...next[idx], multiplicador: Math.max(0.1, Number(mul) || 1) };
    persistAgregados(next);
  };

  const handleRemoveAgregado = (idx: number) => {
    const next = agregados.filter((_, i) => i !== idx);
    persistAgregados(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/60 backdrop-blur-sm overscroll-contain print:static print:p-0 print:bg-transparent print:block"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleCloseWithFlush();
        }
      }}
    >
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="relative w-full max-w-4xl max-h-[90dvh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden outline-hidden print:max-h-none print:shadow-none print:border-0 print:overflow-visible"
      >
        
        {/* Modal Action Bar (Pinned at top, Hidden during print) */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/80 print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <ChefHat className="w-5 h-5 text-amber-500 shrink-0" />
            <span id={titleId} className="font-bold text-slate-800 dark:text-white text-sm sm:text-base truncate">
              Ficha Técnica de Producción
            </span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300" />
              <span className="hidden sm:inline">Imprimir</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(recipe);
              }}
              className="px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Editar</span>
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(recipe)}
                className="px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 hover:bg-rose-100 dark:hover:bg-rose-950/70 rounded-lg flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
                title="Eliminar ficha"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Eliminar</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCloseWithFlush}
              className="p-2 text-slate-500 dark:text-slate-300 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              title="Cerrar"
              aria-label="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Technical Sheet Content (Visible Scrollbar) */}
        <div
          ref={contentRef}
          style={{ WebkitOverflowScrolling: 'touch', scrollbarGutter: 'stable' }}
          className="flex-1 min-h-0 overflow-y-scroll overscroll-contain touch-pan-y p-4 sm:p-7 space-y-6 print:p-0 print:overflow-visible"
        >
          
          {/* Sheet Header */}
          <div className="border-b-2 border-amber-500/80 pb-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div className="flex items-center gap-3.5">
              <ProductSymbolIcon
                name={recipe.nombre}
                symbol={recipe.icono}
                recipeId={recipe.id}
                size="xl"
              />
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-bold tracking-wider uppercase px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    Canelia • Repostería Artesanal
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    Actualizado: {new Date(recipe.updatedAt || recipe.createdAt).toLocaleDateString('es-VE')}
                  </span>
                </div>
                <h2 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                  {recipe.nombre}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Tamaño: <span className="font-semibold text-slate-800 dark:text-slate-100 capitalize">{recipe.tipo || 'Grande'}</span> • Rendimiento: <span className="font-semibold text-slate-800 dark:text-slate-100">{recipe.rendimientoPorciones} porciones</span>
                  {recipe.pesoFinalGramos ? (
                    <> • Peso Final: <span className="font-semibold text-slate-800 dark:text-slate-100">{recipe.pesoFinalGramos.toLocaleString('es-VE')} g</span></>
                  ) : null}
                </p>
              </div>
            </div>

            {/* Price & Margin Pill */}
            <div className="text-left sm:text-right bg-slate-50 dark:bg-slate-800/80 p-3 rounded-xl border border-slate-200 dark:border-slate-700/80">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 uppercase tracking-wider block">Ganancia Limpia</span>
              <span className="text-xl font-black text-emerald-600 dark:text-emerald-400 font-mono">
                {recipe.margenGananciaPorcentaje ?? computed.margenGananciaPorcentaje}%
              </span>
              <span className="block text-xs text-slate-600 dark:text-slate-300">
                Neta: <b className="text-slate-800 dark:text-slate-100">${(recipe.gananciaEstimadaUSD ?? computed.gananciaEstimadaUSD).toFixed(2)} USD</b>
              </span>
            </div>
          </div>

          {/* Key Metrics Quick Ribbon */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40">
              <span className="block text-[11px] font-bold text-amber-700 dark:text-amber-300 uppercase">Costo Producción</span>
              <span className="block text-lg font-black text-slate-900 dark:text-white font-mono mt-0.5">${totalUSD.toFixed(2)} USD</span>
              <span className="block text-xs text-slate-600 dark:text-slate-300 font-mono">{totalBs.toLocaleString('es-VE')} Bs.</span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60">
              <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase">Reabastecimiento</span>
              <span className="block text-lg font-black text-slate-800 dark:text-slate-100 font-mono mt-0.5">${costoReabastecimientoUSD.toFixed(2)} USD</span>
              <span className="block text-xs text-slate-600 dark:text-slate-300 font-mono">{reabastecimientoPorcentaje.toFixed(1)}% del precio</span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60">
              <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase">Precio de Venta</span>
              <span className="block text-lg font-black text-slate-900 dark:text-white font-mono mt-0.5">${recipe.precioVentaUSD?.toFixed(2) || '0.00'} USD</span>
              <span className="block text-xs text-slate-600 dark:text-slate-300 font-mono">{Math.round((recipe.precioVentaUSD || 0) * appliedTasa).toLocaleString('es-VE')} Bs.</span>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-900/40">
              <span className="block text-[11px] font-bold text-emerald-700 dark:text-emerald-300 uppercase">Tasa Euro Aplicada</span>
              <span className="block text-lg font-black text-emerald-700 dark:text-emerald-400 font-mono mt-0.5">{appliedTasa.toLocaleString('es-VE')}</span>
              <span className="block text-xs text-emerald-700 dark:text-emerald-300">Bs. por € (Base Euro)</span>
            </div>
          </div>

          {/* Añadidos, Rellenos y Toppings Section */}
          <div className="p-4 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/40 space-y-3 print:hidden">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-bold text-amber-900 dark:text-amber-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  ✨ Sección Añadidos (Rellenos, Nevado, Toppings)
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Selecciona añadidos o preparaciones para sumarlas automáticamente al costo total de producción de esta torta.
                </p>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <select
                  value={selectedAnadidoId}
                  onChange={(e) => setSelectedAnadidoId(e.target.value)}
                  className="text-xs px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 flex-1 sm:flex-none"
                >
                  <option value="">Agregar añadido...</option>
                  {availableAnadidos.map((an) => (
                    <option key={an.id} value={an.id}>
                      {an.nombre.replace(/^PREPARACIÓN:\s*/i, '')} (${an.costoTotalProduccionUSD.toFixed(2)})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddAgregado}
                  disabled={!selectedAnadidoId}
                  className="btn-primary px-3 py-1.5 text-xs rounded-lg flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Agregar
                </button>
              </div>
            </div>

            {agregados.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-amber-200/60 dark:border-amber-900/40">
                {agregados.map((ag, idx) => {
                  const found = (allRecipes || []).find((r) => r.id === ag.refId);
                  const unitCost = found ? found.costoTotalProduccionUSD : (ag.costoUnitarioUSD || 0);
                  const subTotal = unitCost * (ag.multiplicador ?? 1);
                  return (
                    <div
                      key={ag.id || idx}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold text-slate-800 dark:text-slate-200 truncate">{ag.nombre}</span>
                        <span className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">(${unitCost.toFixed(2)} base)</span>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="flex items-center gap-1">
                          <span className="text-slate-600 dark:text-slate-300 text-[11px]">Factor:</span>
                          <input
                            type="number"
                            step="0.1"
                            min="0.1"
                            max="5"
                            value={ag.multiplicador}
                            onChange={(e) => handleUpdateAgregadoMulti(idx, parseFloat(e.target.value) || 1)}
                            className="w-16 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center font-mono font-bold"
                          />
                        </div>

                        <div className="text-right font-mono font-black text-amber-600 dark:text-amber-400 min-w-[70px]">
                          +${subTotal.toFixed(2)}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveAgregado(idx)}
                          className="p-1 text-slate-400 hover:text-rose-500 rounded transition-colors"
                          title="Quitar añadido"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Ingredients Table */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-800 dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-500" />
              Desglose de Insumos, Empaque y Costos Operativos
            </h3>

            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-2xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Insumo / Concepto</th>
                    <th className="py-2.5 px-3 text-center">Consumo</th>
                    <th className="py-2.5 px-3">Referencia de Precio</th>
                    <th className="py-2.5 px-3 text-right">Costo USD</th>
                    <th className="py-2.5 px-3 text-right">Costo Bs.</th>
                    <th className="py-2.5 px-3 text-right">% Costo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recipe.ingredientes.map((ing, idx) => {
                    const pct = totalUSD > 0 ? ((ing.costoTotalUSD / totalUSD) * 100).toFixed(1) : '0';
                    const isPack = isPackagingItem(ing);
                    const prevSeccion = idx > 0 ? recipe.ingredientes[idx - 1]?.seccion : undefined;
                    const showSectionSpacer = Boolean(idx > 0 && ing.seccion && prevSeccion && ing.seccion !== prevSeccion);
                    return (
                      <React.Fragment key={ing.id || idx}>
                        {showSectionSpacer && (
                          <tr aria-hidden="true">
                            <td
                              colSpan={7}
                              className="h-3 bg-slate-100/80 dark:bg-slate-800/60 border-y border-slate-200/70 dark:border-slate-700/60"
                            />
                          </tr>
                        )}
                        <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 font-mono">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-100">
                            <div className="flex items-center gap-1.5">
                              <span>{ing.nombreInsumo}</span>
                              {isPack && (
                                <span className="text-[11px] uppercase px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold">
                                  Empaque
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold text-slate-700 dark:text-slate-200 font-mono">
                            {ing.cantidadConsumo} {ing.unidadConsumo}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 text-xs">
                            <div className="flex items-center gap-1">
                              {ing.origenPrecio === 'menor_precio' ? (
                                <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                              ) : (
                                <Info className="w-3 h-3 text-amber-500 shrink-0" />
                              )}
                              <span className="truncate max-w-[200px]" title={ing.insumoGastoDetalle}>
                                {ing.insumoGastoDetalle || 'Referencia estándar'}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-white font-mono">
                            ${(ing.costoTotalUSD || 0).toFixed(2)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300 font-mono">
                            {((ing.costoTotalUSD || 0) * appliedTasa).toLocaleString('es-VE', { maximumFractionDigits: 1 })}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-amber-600 dark:text-amber-400 font-mono">
                            {pct}%
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50 dark:bg-slate-800/70 border-t-2 border-slate-200 dark:border-slate-700 text-xs">
                  <tr className="border-b border-slate-200/70 dark:border-slate-700/70">
                    <td colSpan={4} className="py-2 px-3 text-right font-medium text-slate-600 dark:text-slate-300">
                      Subtotal Materia Prima ({subtotalMateriaPrimaUSD.toFixed(2)}) + Empaque ({costoEmpaqueUSD.toFixed(2)}) = Reabastecimiento:
                    </td>
                    <td className="py-2 px-3 text-right font-bold text-slate-800 dark:text-slate-100 font-mono">
                      ${costoReabastecimientoUSD.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-300 font-mono">
                      {Math.round(costoReabastecimientoUSD * appliedTasa).toLocaleString('es-VE')} Bs.
                    </td>
                    <td className="py-2 px-3 text-right text-amber-600 dark:text-amber-400 font-mono font-semibold">
                      {reabastecimientoPorcentaje.toFixed(1)}%
                    </td>
                  </tr>
                  <tr className="border-b border-slate-200/70 dark:border-slate-700/70">
                    <td colSpan={4} className="py-2 px-3 text-right font-medium text-slate-600 dark:text-slate-300">
                      Servicios Públicos ({serviciosPorcentaje.toFixed(1)}% del precio de venta):
                    </td>
                    <td className="py-2 px-3 text-right font-bold text-slate-800 dark:text-slate-100 font-mono">
                      ${costoServiciosUSD.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-300 font-mono">
                      {Math.round(costoServiciosUSD * appliedTasa).toLocaleString('es-VE')} Bs.
                    </td>
                    <td className="py-2 px-3 text-right text-sky-400 font-mono font-semibold">
                      {serviciosPorcentaje.toFixed(1)}%
                    </td>
                  </tr>
                  <tr className="border-b border-slate-200/70 dark:border-slate-700/70">
                    <td colSpan={4} className="py-2 px-3 text-right font-medium text-slate-600 dark:text-slate-300">
                      Mano de Obra {recipe.manoObraDetalle ? `(${recipe.manoObraDetalle})` : ''}:
                    </td>
                    <td className="py-2 px-3 text-right font-bold text-slate-800 dark:text-slate-100 font-mono">
                      ${manoObraUSD.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-300 font-mono">
                      {Math.round(manoObraUSD * appliedTasa).toLocaleString('es-VE')} Bs.
                    </td>
                    <td className="py-2 px-3 text-right text-orange-300 font-mono font-semibold">
                      {manoObraPorcentaje.toFixed(1)}%
                    </td>
                  </tr>
                  {totalAgregadosUSD > 0 && (
                    <tr className="border-b border-slate-200/70 dark:border-slate-700/70 bg-amber-50/40 dark:bg-amber-950/20">
                      <td colSpan={4} className="py-2 px-3 text-right font-medium text-amber-800 dark:text-amber-300">
                        ✨ Añadidos / Rellenos / Cubiertas seleccionados:
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-amber-700 dark:text-amber-300 font-mono">
                        +${totalAgregadosUSD.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right text-amber-700 dark:text-amber-300 font-mono">
                        +{Math.round(totalAgregadosUSD * appliedTasa).toLocaleString('es-VE')} Bs.
                      </td>
                      <td className="py-2 px-3 text-right text-amber-600 dark:text-amber-400 font-mono font-semibold">
                        Añadido
                      </td>
                    </tr>
                  )}
                  <tr className="font-bold">
                    <td colSpan={4} className="py-3 px-3 text-right uppercase text-slate-600 dark:text-slate-300">
                      Costo Total de Producción:
                    </td>
                    <td className="py-3 px-3 text-right text-base text-amber-600 dark:text-amber-400 font-mono">
                      ${totalUSD.toFixed(2)} USD
                    </td>
                    <td className="py-3 px-3 text-right text-slate-700 dark:text-slate-200 font-mono">
                      {totalBs.toLocaleString('es-VE')} Bs.
                    </td>
                    <td className="py-3 px-3 text-right text-emerald-500 font-mono">
                      +{recipe.margenGananciaPorcentaje ?? computed.margenGananciaPorcentaje}% util.
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Price Scenario Projection (e.g. Cookie Bags) or Fixed Mold Projections + Portion Splits (4, 8, 16) */}
          <div className="space-y-4">
            {(hasPendingProjectionSave || savedNotice) && onUpdateRecipe && (
              <div className="print:hidden flex justify-end">
                {hasPendingProjectionSave ? (
                  <button
                    type="button"
                    onClick={() => persistProjection(moldOverrides, priceScenarios, portionOverrides)}
                    className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    Guardar proyección
                  </button>
                ) : (
                  <span className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    Proyección guardada en esta ficha
                  </span>
                )}
              </div>
            )}

            {hasPriceScenarios ? (
              <PriceScenarioProjectionTable
                scenarios={priceScenarios.length > 0 ? priceScenarios : defaultScenariosForRecipe}
                defaultScenarios={defaultScenariosForRecipe}
                subtotalMateriaPrimaUSD={subtotalMateriaPrimaUSD}
                costoEmpaqueUSD={costoEmpaqueUSD}
                serviciosPorcentaje={serviciosPorcentaje}
                manoObraUSD={manoObraUSD}
                precioVentaActualUSD={recipe.precioVentaUSD || 0}
                tasaCambio={appliedTasa}
                onChangeScenarios={onUpdateRecipe ? handlePriceScenarioChange : undefined}
                {...(isBorekRecipe
                  ? {
                      unitNoun: 'Porción',
                      unitShort: 'porc.',
                      titleSuffix: 'Porciones',
                      subtitle: 'Comparativa exacta por bandeja completa y por porción vendiendo a $2.25, $2.50 o $3.00',
                      resetLabel: 'Restablecer ($2.25 / $2.50 / $3.00)',
                      priceInputTooltip: 'Precio por porción de Börek',
                      batchLabelSuffix: 'porciones',
                    }
                  : isRolesRecipe
                  ? {
                      unitNoun: 'Rol',
                      unitShort: 'rol',
                      titleSuffix: 'Roles',
                      subtitle: 'Comparativa exacta por bandeja completa y por rol vendiendo a $1.00, $1.25 o $1.50',
                      resetLabel: 'Restablecer ($1 / $1.25 / $1.50)',
                      priceInputTooltip: 'Precio por rol de canela',
                      batchLabelSuffix: 'roles',
                    }
                  : {})}
              />
            ) : (
              <>
                <MoldProjectionTable
                  subtotalMateriaPrimaUSD={subtotalMateriaPrimaUSD}
                  costoEmpaqueUSD={costoEmpaqueUSD}
                  serviciosPorcentaje={serviciosPorcentaje}
                  manoObraUSD={manoObraUSD}
                  precioVentaUSD={recipe.precioVentaUSD || 0}
                  pesoFinalGramos={recipe.pesoFinalGramos || 0}
                  tasaCambio={appliedTasa}
                  overrides={moldOverrides}
                  onChangeOverrides={onUpdateRecipe ? handleProjectionChange : undefined}
                />

                {showCakePortionBreakdown && (
                  <CakePortionProjectionTable
                    subtotalMateriaPrimaUSD={subtotalMateriaPrimaUSD}
                    costoEmpaqueUSD={costoEmpaqueUSD}
                    serviciosPorcentaje={serviciosPorcentaje}
                    manoObraUSD={manoObraUSD}
                    precioVentaUSD={recipe.precioVentaUSD || 0}
                    pesoFinalGramos={recipe.pesoFinalGramos || 0}
                    tasaCambio={appliedTasa}
                    overrides={portionOverrides}
                    onChangeOverrides={onUpdateRecipe ? handlePortionProjectionChange : undefined}
                  />
                )}
              </>
            )}
          </div>

          {/* Preparation & Baking Instructions */}
          {recipe.notas && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Instrucciones y Consejos de Elaboración
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                {recipe.notas}
              </p>
            </div>
          )}

          {/* Footer certification */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center text-xs text-slate-600 dark:text-slate-300">
            <span>Sistema Canelia • Control de Costos y Escandallos</span>
            <span>Documento de control interno de pastelería</span>
          </div>

        </div>

      </motion.div>
    </div>
  );
};
