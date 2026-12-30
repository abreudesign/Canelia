import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ConsumptionUnit,
  ExpenseItem,
  MoldProjectionConfig,
  ProductCatalogItem,
  Recipe,
  RecipeIngredient,
} from '../types';
import {
  analyzeExpenseUnitCost,
  buildFallbackAnalysisFromSavedIngredient,
  buildTortaGrandePinaTemplate,
  calculateIngredientCost,
  computeRecipeEscandalloSummary,
  findCheapestExpenseForIngredient,
  getNormalizedIngredientUnitRef,
  isPackagingItem,
  normalizeText,
} from '../utils/recipeCostEngine';
import {
  X,
  Plus,
  Trash2,
  ChefHat,
  Sparkles,
  TrendingUp,
  Layers,
  CheckCircle2,
  Info,
  RotateCcw,
  Package,
  Scale,
  Wrench,
  Percent,
  Link2,
} from 'lucide-react';
import {
  ProductSymbolIcon,
  PRODUCT_SYMBOL_OPTIONS,
  resolveProductSymbol,
} from './ProductSymbolIcon';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface RecipeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (recipe: Recipe) => void;
  recipeToEdit?: Recipe | null;
  catalog: ProductCatalogItem[];
  expenses: ExpenseItem[];
  tasaCambio: number; // Base Euro BCV rate
}

const CONSUMPTION_UNITS: { value: ConsumptionUnit; label: string }[] = [
  { value: 'g', label: 'Gramos (g)' },
  { value: 'kg', label: 'Kilogramos (kg)' },
  { value: 'ml', label: 'Mililitros (ml)' },
  { value: 'l', label: 'Litros (L)' },
  { value: 'unidad', label: 'Unidades' },
  { value: 'rodaja', label: 'Rodajas' },
  { value: 'cucharada', label: 'Cucharadas (cda)' },
  { value: 'taza', label: 'Tazas' },
  { value: 'pizca', label: 'Pizcas' },
];

const formatDateDMY = (dateStr?: string): string => {
  if (!dateStr) return '';
  const parts = dateStr.trim().split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return dateStr;
};

export const RecipeModal: React.FC<RecipeModalProps> = ({
  isOpen,
  onClose,
  onSave,
  recipeToEdit,
  catalog,
  expenses,
  tasaCambio,
}) => {
  const [nombre, setNombre] = useState('');
  const [catalogProductId, setCatalogProductId] = useState<string>('');
  const [tipo, setTipo] = useState<'grande' | 'pequena' | 'porcion' | 'otro'>('grande');
  const [icono, setIcono] = useState<string>('');
  const [rendimientoPorciones, setRendimientoPorciones] = useState(12);
  const [pesoFinalGramos, setPesoFinalGramos] = useState<number>(1300);
  const [precioVentaUSD, setPrecioVentaUSD] = useState<number>(14);
  const [tasaAplicada, setTasaAplicada] = useState<number>(tasaCambio || 865);
  const [serviciosPorcentaje, setServiciosPorcentaje] = useState<number>(3.1);
  const [manoObraUSD, setManoObraUSD] = useState<number>(1.25);
  const [manoObraDetalle, setManoObraDetalle] = useState<string>('1 hora ($1,25 / h)');
  const [notas, setNotas] = useState('');
  const [ingredientes, setIngredientes] = useState<RecipeIngredient[]>([]);
  const [proyeccionMoldes, setProyeccionMoldes] = useState<MoldProjectionConfig[]>([]);
  const [highlightedIngredientId, setHighlightedIngredientId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const pendingScrollIngredientIdRef = useRef<{ id: string; focusName: boolean } | null>(null);
  const ingredientRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const ingredientNameInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  useEffect(() => {
    if (isOpen && formRef.current) {
      formRef.current.scrollTop = 0;
    }
  }, [isOpen, recipeToEdit?.id]);

  useEffect(() => {
    const pending = pendingScrollIngredientIdRef.current;
    if (!pending) return;
    pendingScrollIngredientIdRef.current = null;

    let highlightTimer: number | undefined;
    const rafId = requestAnimationFrame(() => {
      const formEl = formRef.current;
      const rowEl = ingredientRowRefs.current[pending.id];
      if (formEl && rowEl) {
        const formRect = formEl.getBoundingClientRect();
        const rowRect = rowEl.getBoundingClientRect();
        const targetTop =
          formEl.scrollTop +
          (rowRect.top - formRect.top) -
          Math.max(24, (formRect.height - rowRect.height) / 2);
        formEl.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      } else if (rowEl) {
        rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }

      if (pending.focusName) {
        const inputEl = ingredientNameInputRefs.current[pending.id];
        if (inputEl) {
          inputEl.focus({ preventScroll: true });
        }
      }

      setHighlightedIngredientId(pending.id);
      highlightTimer = window.setTimeout(() => {
        setHighlightedIngredientId((curr) => (curr === pending.id ? null : curr));
      }, 1500);
    });

    return () => {
      cancelAnimationFrame(rafId);
      if (highlightTimer !== undefined) window.clearTimeout(highlightTimer);
    };
  }, [ingredientes]);

  // Unique list of ingredient names from past expenses for autocomplete suggestions
  const suggestedExpenseNames = useMemo(() => {
    const set = new Set<string>();
    expenses.forEach((e) => {
      if (e.nombre && e.costoUSD > 0) {
        set.add(e.nombre.trim());
      }
    });
    return Array.from(set);
  }, [expenses]);

  // Expenses parsed to unit price (1 kg / 1 L / 1 unidad), sorted from most recent date/registration backwards
  const expenseUnitOptions = useMemo(() => {
    return expenses
      .map((exp) => {
        const analysis = analyzeExpenseUnitCost(exp);
        if (!analysis) return null;
        return {
          expense: exp,
          analysis,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => {
        const dateCmp = (b.expense.fecha || '').localeCompare(a.expense.fecha || '');
        if (dateCmp !== 0) return dateCmp;
        return (b.expense.createdAt || 0) - (a.expense.createdAt || 0);
      });
  }, [expenses]);

  useEffect(() => {
    const baseEuroRate = tasaCambio > 0 ? tasaCambio : 865;
    if (recipeToEdit) {
      const editRate = recipeToEdit.tasaCambioAplicada && recipeToEdit.tasaCambioAplicada > 0
        ? recipeToEdit.tasaCambioAplicada
        : baseEuroRate;
      setNombre(recipeToEdit.nombre);
      setCatalogProductId(recipeToEdit.catalogProductId || '');
      setTipo(recipeToEdit.tipo || 'grande');
      setIcono(recipeToEdit.icono || '');
      setRendimientoPorciones(recipeToEdit.rendimientoPorciones || 12);
      setPesoFinalGramos(recipeToEdit.pesoFinalGramos ?? (recipeToEdit.tipo === 'grande' ? 1300 : 650));
      setPrecioVentaUSD(recipeToEdit.precioVentaUSD ?? 14);
      setTasaAplicada(editRate);
      setServiciosPorcentaje(recipeToEdit.serviciosPorcentaje ?? 0);
      setManoObraUSD(recipeToEdit.manoObraUSD ?? 0);
      setManoObraDetalle(recipeToEdit.manoObraDetalle || '1 hora ($1,25 / h)');
      setNotas(recipeToEdit.notas || '');
      setProyeccionMoldes(recipeToEdit.proyeccionMoldes || []);
      setIngredientes(
        (recipeToEdit.ingredientes || []).map((ing) => {
          const baseCat = ing.categoriaItem || (isPackagingItem(ing) ? 'empaque' : 'materia_prima');
          // Normalize linked expense ingredients so they always show and use 1-unit / 1-kg / 1-L price
          if (ing.origenPrecio === 'menor_precio') {
            let analysis = ing.matchedExpenseId
              ? (() => {
                  const found = expenses.find((e) => e.id === ing.matchedExpenseId);
                  return found ? analyzeExpenseUnitCost(found) : null;
                })()
              : null;
            if (!analysis) {
              analysis = findCheapestExpenseForIngredient(ing.nombreInsumo, expenses);
            }
            const effectiveAnalysis = analysis || buildFallbackAnalysisFromSavedIngredient(ing);
            if (effectiveAnalysis) {
              const calc = calculateIngredientCost(
                ing.cantidadConsumo,
                ing.unidadConsumo,
                effectiveAnalysis,
                undefined,
                editRate
              );
              return {
                ...ing,
                categoriaItem: baseCat,
                matchedExpenseId: calc.matchedExpenseId || ing.matchedExpenseId,
                cantidadCompraReferencia: calc.cantidadCompraReferencia,
                unidadCompraReferencia: calc.unidadCompraReferencia,
                costoCompraUSD: calc.costoCompraUSD,
                costoUnitarioBaseUSD: calc.costoUnitarioBaseUSD,
                costoTotalUSD: calc.costoTotalUSD,
                costoTotalBs: calc.costoTotalBs,
                origenPrecio: 'menor_precio',
                insumoGastoDetalle: calc.insumoGastoDetalle,
              };
            }
          }
          // Normalize legacy manual rows that stored bulk reference (e.g. 30 eggs = $4.50 -> 1 unit = $0.15)
          if (ing.cantidadCompraReferencia > 1 && ing.costoCompraUSD > 0) {
            const unitRef = getNormalizedIngredientUnitRef(ing);
            return {
              ...ing,
              categoriaItem: baseCat,
              cantidadCompraReferencia: 1,
              unidadCompraReferencia:
                ing.unidadConsumo === 'rodaja' && unitRef.unitReferenceLabel === 'unidad'
                  ? 'rodaja'
                  : unitRef.unitReferenceLabel,
              costoCompraUSD: Number(unitRef.unitReferenceCostUSD.toFixed(2)),
              costoUnitarioBaseUSD: unitRef.costoBaseUSD,
            };
          }
          return {
            ...ing,
            categoriaItem: baseCat,
          };
        })
      );
    } else {
      // Default new recipe pre-seeded with Euro BCV rate and Torta Grande margins
      const tpl = buildTortaGrandePinaTemplate(baseEuroRate);
      setNombre('');
      setCatalogProductId('');
      setTipo('grande');
      setIcono('');
      setRendimientoPorciones(tpl.rendimientoPorciones);
      setPesoFinalGramos(tpl.pesoFinalGramos);
      setPrecioVentaUSD(tpl.precioVentaUSD);
      setTasaAplicada(baseEuroRate);
      setServiciosPorcentaje(tpl.serviciosPorcentaje);
      setManoObraUSD(tpl.manoObraUSD);
      setManoObraDetalle(tpl.manoObraDetalle);
      setNotas('');
      setProyeccionMoldes([]);
      setIngredientes(tpl.ingredientes);
    }
  }, [recipeToEdit, isOpen, tasaCambio]);

  const effectiveRate = tasaAplicada > 0 ? tasaAplicada : (tasaCambio > 0 ? tasaCambio : 865);

  // Helper to construct a new ingredient with instant lowest-price lookup
  function createDefaultIngredient(
    name: string,
    qty: number,
    unit: ConsumptionUnit,
    manualCost?: number,
    category?: 'materia_prima' | 'empaque'
  ): RecipeIngredient {
    const cheapest = findCheapestExpenseForIngredient(name, expenses);
    const calc = calculateIngredientCost(qty, unit, cheapest, manualCost ?? 1.2, effectiveRate);
    const resolvedCategory = category || (isPackagingItem({ nombreInsumo: name }) ? 'empaque' : 'materia_prima');

    return {
      id: `ing-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      nombreInsumo: name,
      categoriaItem: resolvedCategory,
      matchedExpenseId: calc.matchedExpenseId,
      cantidadConsumo: qty,
      unidadConsumo: unit,
      cantidadCompraReferencia: calc.cantidadCompraReferencia,
      unidadCompraReferencia: calc.unidadCompraReferencia,
      costoCompraUSD: calc.costoCompraUSD,
      costoUnitarioBaseUSD: calc.costoUnitarioBaseUSD,
      costoTotalUSD: calc.costoTotalUSD,
      costoTotalBs: calc.costoTotalBs,
      origenPrecio: calc.origenPrecio,
      insumoGastoDetalle: calc.insumoGastoDetalle,
    };
  }

  // Apply the exact Torta Grande (Piña) $14 / $6.83 / 51.2% template
  const handleLoadTortaGrandeTemplate = () => {
    const tpl = buildTortaGrandePinaTemplate(effectiveRate);
    if (!nombre.trim()) {
      setNombre(tpl.nombre);
    }
    setTipo(tpl.tipo);
    setRendimientoPorciones(tpl.rendimientoPorciones);
    setPesoFinalGramos(tpl.pesoFinalGramos);
    setPrecioVentaUSD(tpl.precioVentaUSD);
    setServiciosPorcentaje(tpl.serviciosPorcentaje);
    setManoObraUSD(tpl.manoObraUSD);
    setManoObraDetalle(tpl.manoObraDetalle);
    setNotas(tpl.notas);
    setIngredientes(tpl.ingredientes);
  };

  // Handle catalog product selection
  const handleSelectCatalogProduct = (catId: string) => {
    setCatalogProductId(catId);
    const item = catalog.find((c) => c.id === catId);
    if (item) {
      if (!nombre || nombre === '') {
        setNombre(item.nombre);
      }
      if (item.precioSugeridoUSD) {
        setPrecioVentaUSD(item.precioSugeridoUSD);
      }
      if (item.tipo) {
        setTipo(item.tipo);
        setRendimientoPorciones(item.tipo === 'grande' ? 12 : item.tipo === 'pequena' ? 6 : 1);
      }
    }
  };

  // Add new empty ingredient row and scroll directly to it
  const handleAddIngredient = () => {
    const newIng = createDefaultIngredient('', 100, 'g', 0, 'materia_prima');
    pendingScrollIngredientIdRef.current = { id: newIng.id, focusName: true };
    setIngredientes((prev) => [...prev, newIng]);
  };

  // Update ingredient property and recalculate live cost (strictly using 1-unit / 1-kg / 1-L price)
  const handleUpdateIngredient = (
    index: number,
    field: keyof RecipeIngredient,
    value: any
  ) => {
    const updated = [...ingredientes];
    const current = { ...updated[index], [field]: value };

    if (field === 'categoriaItem') {
      current.categoriaItem = value;
    } else if (field === 'matchedExpenseId') {
      const expId = String(value || '');
      if (!expId) {
        // Disconnect from expense -> keep current normalized 1-unit price in manual mode
        const normalizedRefUSD = Number(getNormalizedIngredientUnitRef(current).unitReferenceCostUSD.toFixed(2));
        current.matchedExpenseId = undefined;
        current.origenPrecio = 'manual';
        const calc = calculateIngredientCost(
          Number(current.cantidadConsumo) || 0,
          current.unidadConsumo,
          null,
          normalizedRefUSD,
          effectiveRate
        );
        current.cantidadCompraReferencia = calc.cantidadCompraReferencia;
        current.unidadCompraReferencia = calc.unidadCompraReferencia;
        current.costoCompraUSD = calc.costoCompraUSD;
        current.costoUnitarioBaseUSD = calc.costoUnitarioBaseUSD;
        current.costoTotalUSD = calc.costoTotalUSD;
        current.costoTotalBs = calc.costoTotalBs;
        current.insumoGastoDetalle = calc.insumoGastoDetalle;
      } else {
        const exp = expenses.find((e) => e.id === expId);
        const analysis = exp ? analyzeExpenseUnitCost(exp) : null;
        if (analysis) {
          const normCombined = normalizeText(`${exp?.nombre || ''} ${current.nombreInsumo || ''}`);
          const isDiscreteUnit =
            analysis.baseUnit === 'unidad' &&
            (normCombined.includes('huevo') ||
              normCombined.includes('rodaja') ||
              normCombined.includes('ciruela') ||
              normCombined.includes('empaque') ||
              normCombined.includes('domo') ||
              normCombined.includes('caja') ||
              normCombined.includes('base') ||
              normCombined.includes('molde') ||
              normCombined.includes('juego'));

          if (isDiscreteUnit && current.unidadConsumo !== 'unidad' && current.unidadConsumo !== 'rodaja') {
            current.unidadConsumo = normCombined.includes('rodaja') ? 'rodaja' : 'unidad';
          }

          const calc = calculateIngredientCost(
            Number(current.cantidadConsumo) || 0,
            current.unidadConsumo,
            analysis,
            undefined,
            effectiveRate
          );
          current.matchedExpenseId = calc.matchedExpenseId;
          current.cantidadCompraReferencia = calc.cantidadCompraReferencia;
          current.unidadCompraReferencia = calc.unidadCompraReferencia;
          current.costoCompraUSD = calc.costoCompraUSD; // Strictly 1 kg / 1 L / 1 u price
          current.costoUnitarioBaseUSD = calc.costoUnitarioBaseUSD;
          current.costoTotalUSD = calc.costoTotalUSD;
          current.costoTotalBs = calc.costoTotalBs;
          current.origenPrecio = 'menor_precio';
          current.insumoGastoDetalle = calc.insumoGastoDetalle;
        }
      }
    } else if (field === 'costoTotalUSD') {
      // Direct manual calculated cost override (e.g. $0.58, $0.00, $2.87)
      const manualTotal = Math.max(0, Number(value) || 0);
      current.matchedExpenseId = undefined;
      current.costoTotalUSD = manualTotal;
      current.costoTotalBs = Number((manualTotal * effectiveRate).toFixed(2));
      current.origenPrecio = 'manual';
      current.insumoGastoDetalle = `Manual: $${manualTotal.toFixed(2)} (${current.cantidadConsumo} ${current.unidadConsumo})`;
    } else if (field === 'nombreInsumo') {
      if (!updated[index].categoriaItem) {
        current.categoriaItem = isPackagingItem({ nombreInsumo: String(value || '') }) ? 'empaque' : 'materia_prima';
      }
      const prevNormName = normalizeText(updated[index].nombreInsumo || '');
      const nextNormName = normalizeText(String(value || ''));
      if (
        nextNormName.includes('huevo') &&
        !prevNormName.includes('huevo') &&
        current.unidadConsumo === 'g'
      ) {
        current.unidadConsumo = 'unidad';
      }

      const existingLinkedExp = current.matchedExpenseId
        ? expenses.find((e) => e.id === current.matchedExpenseId)
        : undefined;
      const analysis = existingLinkedExp
        ? analyzeExpenseUnitCost(existingLinkedExp)
        : findCheapestExpenseForIngredient(current.nombreInsumo, expenses);

      const calc = calculateIngredientCost(
        Number(current.cantidadConsumo) || 0,
        current.unidadConsumo,
        analysis,
        getNormalizedIngredientUnitRef(current).unitReferenceCostUSD,
        effectiveRate
      );
      current.matchedExpenseId = calc.matchedExpenseId;
      current.cantidadCompraReferencia = calc.cantidadCompraReferencia;
      current.unidadCompraReferencia = calc.unidadCompraReferencia;
      current.costoUnitarioBaseUSD = calc.costoUnitarioBaseUSD;
      current.costoTotalUSD = calc.costoTotalUSD;
      current.costoTotalBs = calc.costoTotalBs;
      current.origenPrecio = calc.origenPrecio;
      current.insumoGastoDetalle = calc.insumoGastoDetalle;
      if (calc.costoCompraUSD >= 0) {
        current.costoCompraUSD = calc.costoCompraUSD;
      }
    } else if (field === 'cantidadConsumo' || field === 'unidadConsumo') {
      if (current.origenPrecio === 'menor_precio') {
        const linkedExp = current.matchedExpenseId ? expenses.find((e) => e.id === current.matchedExpenseId) : undefined;
        const analysis =
          (linkedExp ? analyzeExpenseUnitCost(linkedExp) : null) ||
          findCheapestExpenseForIngredient(current.nombreInsumo, expenses) ||
          buildFallbackAnalysisFromSavedIngredient(current);
        const calc = calculateIngredientCost(
          Number(current.cantidadConsumo) || 0,
          current.unidadConsumo,
          analysis,
          getNormalizedIngredientUnitRef(current).unitReferenceCostUSD,
          effectiveRate
        );
        current.matchedExpenseId = calc.matchedExpenseId || current.matchedExpenseId;
        current.cantidadCompraReferencia = calc.cantidadCompraReferencia;
        current.unidadCompraReferencia = calc.unidadCompraReferencia;
        current.costoCompraUSD = calc.costoCompraUSD;
        current.costoUnitarioBaseUSD = calc.costoUnitarioBaseUSD;
        current.costoTotalUSD = calc.costoTotalUSD;
        current.costoTotalBs = calc.costoTotalBs;
        current.origenPrecio = analysis ? 'menor_precio' : calc.origenPrecio;
        current.insumoGastoDetalle = calc.insumoGastoDetalle;
      } else {
        // Manual row: keep manual 1-unit price or scale proportional cost without overwriting with bulk expenses
        const prevQty = Number(updated[index].cantidadConsumo) || 0;
        const newQty = Number(current.cantidadConsumo) || 0;
        if (field === 'cantidadConsumo' && prevQty > 0 && updated[index].costoTotalUSD > 0) {
          const scaled = Number(((updated[index].costoTotalUSD / prevQty) * newQty).toFixed(4));
          current.costoTotalUSD = scaled;
          current.costoTotalBs = Number((scaled * effectiveRate).toFixed(2));
          current.insumoGastoDetalle = `Manual: $${scaled.toFixed(2)} (${newQty} ${current.unidadConsumo})`;
        } else {
          const calc = calculateIngredientCost(
            newQty,
            current.unidadConsumo,
            null,
            getNormalizedIngredientUnitRef(current).unitReferenceCostUSD,
            effectiveRate
          );
          current.cantidadCompraReferencia = calc.cantidadCompraReferencia;
          current.unidadCompraReferencia = calc.unidadCompraReferencia;
          current.costoCompraUSD = calc.costoCompraUSD;
          current.costoUnitarioBaseUSD = calc.costoUnitarioBaseUSD;
          current.costoTotalUSD = calc.costoTotalUSD;
          current.costoTotalBs = calc.costoTotalBs;
          current.insumoGastoDetalle = calc.insumoGastoDetalle;
        }
      }
    } else if (field === 'costoCompraUSD') {
      const refVal = Math.max(0, Number(value) || 0);
      const calc = calculateIngredientCost(
        Number(current.cantidadConsumo) || 0,
        current.unidadConsumo,
        null,
        refVal,
        effectiveRate
      );
      current.matchedExpenseId = undefined;
      current.cantidadCompraReferencia = 1;
      current.unidadCompraReferencia = calc.unidadCompraReferencia;
      current.costoCompraUSD = refVal;
      current.costoUnitarioBaseUSD = calc.costoUnitarioBaseUSD;
      current.costoTotalUSD = calc.costoTotalUSD;
      current.costoTotalBs = calc.costoTotalBs;
      current.origenPrecio = 'manual';
      current.insumoGastoDetalle = `Manual: $${refVal.toFixed(2)} por 1 ${calc.unidadCompraReferencia}`;
    }

    updated[index] = current;
    setIngredientes(updated);
  };

  const handleRemoveIngredient = (index: number) => {
    setIngredientes(ingredientes.filter((_, i) => i !== index));
  };

  // Complete Escandallo summary calculations (Materia Prima + Empaque = Reabastecimiento + Servicios + Mano de Obra)
  const escandallo = useMemo(() => {
    return computeRecipeEscandalloSummary({
      ingredientes,
      precioVentaUSD: Number(precioVentaUSD) || 0,
      rendimientoPorciones: Number(rendimientoPorciones) || 1,
      serviciosPorcentaje: Number(serviciosPorcentaje) || 0,
      manoObraUSD: Number(manoObraUSD) || 0,
      tasaCambio: effectiveRate,
    });
  }, [ingredientes, precioVentaUSD, rendimientoPorciones, serviciosPorcentaje, manoObraUSD, effectiveRate]);

  const distribucionTotalPct = useMemo(() => {
    if (precioVentaUSD <= 0) return 0;
    return Number(
      (
        escandallo.reabastecimientoPorcentaje +
        escandallo.serviciosPorcentaje +
        escandallo.manoObraPorcentaje +
        escandallo.margenGananciaPorcentaje
      ).toFixed(1)
    );
  }, [escandallo, precioVentaUSD]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) return;

    const syncedIngredients: RecipeIngredient[] = ingredientes.map((ing) => ({
      ...ing,
      categoriaItem: ing.categoriaItem || (isPackagingItem(ing) ? 'empaque' : 'materia_prima'),
      costoTotalBs: Number(((ing.costoTotalUSD || 0) * effectiveRate).toFixed(2)),
    }));

    const recipe: Recipe = {
      id: recipeToEdit ? recipeToEdit.id : `recipe-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      nombre: nombre.trim(),
      ...(catalogProductId ? { catalogProductId } : {}),
      tipo,
      icono: icono || resolveProductSymbol(nombre.trim(), undefined, recipeToEdit?.id),
      rendimientoPorciones: Number(rendimientoPorciones) || 1,
      pesoFinalGramos: Number(pesoFinalGramos) || 0,
      precioVentaUSD: Number(precioVentaUSD) || 0,
      tasaCambioAplicada: effectiveRate,
      ingredientes: syncedIngredients,
      subtotalMateriaPrimaUSD: escandallo.subtotalMateriaPrimaUSD,
      costoEmpaqueUSD: escandallo.costoEmpaqueUSD,
      costoReabastecimientoUSD: escandallo.costoReabastecimientoUSD,
      reabastecimientoPorcentaje: escandallo.reabastecimientoPorcentaje,
      serviciosPorcentaje: escandallo.serviciosPorcentaje,
      costoServiciosUSD: escandallo.costoServiciosUSD,
      manoObraUSD: escandallo.manoObraUSD,
      manoObraDetalle: manoObraDetalle.trim() || undefined,
      manoObraPorcentaje: escandallo.manoObraPorcentaje,
      costoTotalProduccionUSD: escandallo.costoTotalProduccionUSD,
      costoTotalProduccionBs: escandallo.costoTotalProduccionBs,
      costoPorPorcionUSD: escandallo.costoPorPorcionUSD,
      costoPorPorcionBs: escandallo.costoPorPorcionBs,
      margenGananciaPorcentaje: escandallo.margenGananciaPorcentaje,
      gananciaEstimadaUSD: escandallo.gananciaEstimadaUSD,
      ...(proyeccionMoldes.length > 0 ? { proyeccionMoldes } : {}),
      ...(recipeToEdit?.proyeccionPorciones && recipeToEdit.proyeccionPorciones.length > 0
        ? { proyeccionPorciones: recipeToEdit.proyeccionPorciones }
        : {}),
      ...(recipeToEdit?.proyeccionPrecios && recipeToEdit.proyeccionPrecios.length > 0
        ? {
            proyeccionPrecios:
              recipeToEdit.id === 'rec-borek-empanada-turca' || normalizeText(nombre).includes('borek')
                ? recipeToEdit.proyeccionPrecios.map((sc) => {
                    const porc = Number(rendimientoPorciones) || 8;
                    return {
                      ...sc,
                      unidadesVenta: porc,
                      sublabel: `${porc} porciones ($${(porc * (sc.precioUnitarioUSD || 0)).toFixed(2)} bandeja)`,
                    };
                  })
                : recipeToEdit.id === 'rec-roles-canela-16' || normalizeText(nombre).includes('roles de canela')
                ? recipeToEdit.proyeccionPrecios.map((sc) => {
                    const porc = Number(rendimientoPorciones) || 16;
                    return {
                      ...sc,
                      unidadesVenta: porc,
                      sublabel: `${porc} roles ($${(porc * (sc.precioUnitarioUSD || 0)).toFixed(2)} bandeja)`,
                    };
                  })
                : recipeToEdit.proyeccionPrecios,
          }
        : {}),
      notas: notas.trim(),
      createdAt: recipeToEdit ? recipeToEdit.createdAt : Date.now(),
      updatedAt: Date.now(),
    };

    onSave(recipe);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/60 backdrop-blur-sm overscroll-contain"
    >
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="relative w-full max-w-4xl max-h-[90dvh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden outline-hidden"
      >

        {/* Modal Header */}
        <div className="shrink-0 flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white shadow-md shadow-amber-500/20">
              <ChefHat className="w-5 h-5" />
            </div>
            <div>
              <h2 id={titleId} className="text-xl font-bold text-slate-800 dark:text-white flex items-center gap-2">
                {recipeToEdit ? 'Editar Receta y Escandallo' : 'Nueva Receta de Producción'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-300">
                Escandallo completo con tasa Euro editable, empaque, servicios y mano de obra
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 text-slate-500 dark:text-slate-300 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Form Body (Visible Scrollbar) */}
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          style={{ WebkitOverflowScrolling: 'touch', scrollbarGutter: 'stable' }}
          className="flex-1 min-h-0 overflow-y-scroll overscroll-contain touch-pan-y p-4 sm:p-6 space-y-6"
        >

          {/* General Information Card */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <Layers className="w-4 h-4 text-amber-500" />
                Datos del Producto, Tasa y Rendimiento
              </h3>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadTortaGrandeTemplate}
                  className="text-xs px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Carga exactamente los 10 insumos ($2,28) + Empaque ($2,87) + Servicios (3,1%) + Mano de Obra ($1,25) = $6,83"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Cargar Plantilla Torta Grande ($14 / 1.300g)
                </button>

                {catalog.length > 0 && (
                  <select
                    value={catalogProductId}
                    onChange={(e) => handleSelectCatalogProduct(e.target.value)}
                    className="text-xs px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="">Vincular al catálogo...</option>
                    {catalog.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.nombre} (${cat.precioSugeridoUSD} USD)
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nombre de la Receta / Torta *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. Torta de Piña (Torta Grande)"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Tipo / Tamaño
                </label>
                <select
                  value={tipo}
                  onChange={(e) => setTipo(e.target.value as any)}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="grande">Grande (Familiar)</option>
                  <option value="pequena">Pequeña (Personal)</option>
                  <option value="porcion">Porción / Rebanada</option>
                  <option value="anadido">✨ Añadido / Relleno / Topping</option>
                  <option value="otro">Otro</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Porciones
                </label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={rendimientoPorciones}
                  onChange={(e) => setRendimientoPorciones(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-semibold"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Scale className="w-3 h-3 text-amber-500" />
                  Peso Final (g)
                </label>
                <input
                  type="number"
                  min="0"
                  step="10"
                  value={pesoFinalGramos}
                  onChange={(e) => setPesoFinalGramos(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-semibold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Precio de Venta Sugerido ($ USD)
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-sm text-slate-400 font-semibold">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.5"
                    value={precioVentaUSD}
                    onChange={(e) => setPrecioVentaUSD(parseFloat(e.target.value) || 0)}
                    className="w-full pl-8 pr-28 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-semibold"
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-mono">
                    ≈ {(precioVentaUSD * effectiveRate).toLocaleString('es-VE', { maximumFractionDigits: 0 })} Bs.
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Tasa de Conversión Aplicada (Manual • Base Euro)
                  </label>
                  {tasaCambio > 0 && Math.abs(effectiveRate - tasaCambio) > 0.01 && (
                    <button
                      type="button"
                      onClick={() => setTasaAplicada(tasaCambio)}
                      className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Usar Euro BCV ({tasaCambio.toLocaleString('es-VE')})
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    value={tasaAplicada}
                    onChange={(e) => setTasaAplicada(parseFloat(e.target.value) || 0)}
                    className="w-full pl-3.5 pr-32 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-amber-500/40 dark:border-amber-500/40 text-amber-600 dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono font-bold"
                  />
                  <span className="absolute right-3 top-2.5 text-[11px] text-slate-400 font-mono">
                    Bs/€ (BCV: {tasaCambio.toLocaleString('es-VE')})
                  </span>
                </div>
              </div>
            </div>

            {/* Simplified Vector Symbol Selector */}
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/60">
              <div className="flex items-center justify-between gap-2 mb-2">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Símbolo Visual en Recetario (para identificar rápido sin leer)
                </label>
                {icono && (
                  <button
                    type="button"
                    onClick={() => setIcono('')}
                    className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    Auto-detectar por nombre
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {PRODUCT_SYMBOL_OPTIONS.map((opt) => {
                  const activeSymbol = icono || resolveProductSymbol(nombre, undefined, recipeToEdit?.id);
                  const isSelected = activeSymbol === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setIcono(opt.key)}
                      title={opt.label}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-xs transition-all cursor-pointer ${
                        isSelected
                          ? 'border-amber-500 bg-amber-500/15 text-amber-900 dark:text-amber-200 font-bold ring-1 ring-amber-500/50'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-amber-400/60'
                      }`}
                    >
                      <ProductSymbolIcon symbol={opt.key} size="sm" withBadge={false} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Ingredients & Packaging Breakdown Table */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-800 dark:text-white flex items-center gap-2">
                  <span>Insumos, Materia Prima y Empaque</span>
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
                    {ingredientes.length} {ingredientes.length === 1 ? 'concepto' : 'conceptos'}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Puedes usar el menor precio de Gastos o editar directamente el <b>Costo Calculado ($)</b> de cada ítem
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddIngredient}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar Concepto
              </button>
            </div>

            {ingredientes.length === 0 ? (
              <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                <ChefHat className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300">No hay insumos en esta receta.</p>
                <p className="text-xs text-slate-400 mt-1">Usa "Cargar Plantilla Torta Grande" o "Agregar Concepto".</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {ingredientes.map((ing, idx) => {
                  const category = ing.categoriaItem || (isPackagingItem(ing) ? 'empaque' : 'materia_prima');
                  const rowKey = ing.id || String(idx);
                  const isHighlighted = highlightedIngredientId === ing.id;
                  return (
                    <div
                      key={rowKey}
                      ref={(el) => {
                        if (ing.id) ingredientRowRefs.current[ing.id] = el;
                      }}
                      className={`p-3.5 rounded-xl bg-white dark:bg-slate-800/90 border shadow-2xs hover:border-amber-400/60 dark:hover:border-amber-600/60 transition-all space-y-2 ${
                        isHighlighted
                          ? 'border-amber-500 ring-2 ring-amber-400/40'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="grid grid-cols-12 gap-2.5 items-center">

                        {/* Ingredient Name */}
                        <div className="col-span-12 sm:col-span-4">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                            Insumo / Concepto #{idx + 1}
                          </label>
                          <input
                            ref={(el) => {
                              if (ing.id) ingredientNameInputRefs.current[ing.id] = el;
                            }}
                            type="text"
                            required
                            placeholder="Ej. Margarina Mavesa (Mezcla)..."
                            value={ing.nombreInsumo}
                            list="expenses-datalist"
                            onChange={(e) => handleUpdateIngredient(idx, 'nombreInsumo', e.target.value)}
                            className="w-full px-3 py-1.5 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-medium"
                          />
                        </div>

                        {/* Category (Materia Prima vs Empaque) */}
                        <div className="col-span-6 sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                            Grupo
                          </label>
                          <select
                            value={category}
                            onChange={(e) => handleUpdateIngredient(idx, 'categoriaItem', e.target.value as 'materia_prima' | 'empaque')}
                            className="w-full px-2 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                          >
                            <option value="materia_prima">Materia Prima</option>
                            <option value="empaque">Empaque</option>
                          </select>
                        </div>

                        {/* Quantity */}
                        <div className="col-span-6 sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                            Cantidad
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            required
                            placeholder="119.28"
                            value={ing.cantidadConsumo}
                            onChange={(e) => handleUpdateIngredient(idx, 'cantidadConsumo', parseFloat(e.target.value) || 0)}
                            className="w-full px-2.5 py-1.5 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-semibold"
                          />
                        </div>

                        {/* Unit */}
                        <div className="col-span-5 sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                            Unidad
                          </label>
                          <select
                            value={ing.unidadConsumo}
                            onChange={(e) => handleUpdateIngredient(idx, 'unidadConsumo', e.target.value as ConsumptionUnit)}
                            className="w-full px-2 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                          >
                            {CONSUMPTION_UNITS.map((u) => (
                              <option key={u.value} value={u.value}>
                                {u.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Editable Calculated Cost ($) + Bs + Remove */}
                        <div className="col-span-5 sm:col-span-1 text-right">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                            Costo ($)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={Number((ing.costoTotalUSD || 0).toFixed(2))}
                            onChange={(e) => handleUpdateIngredient(idx, 'costoTotalUSD', parseFloat(e.target.value) || 0)}
                            className="w-full px-1.5 py-1 text-right text-xs font-bold rounded-lg bg-amber-50/70 dark:bg-slate-900 border border-amber-400/50 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono"
                            title="Costo calculado directo en USD"
                          />
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                            {((ing.costoTotalUSD || 0) * effectiveRate).toLocaleString('es-VE', { maximumFractionDigits: 0 })} Bs.
                          </div>
                        </div>

                        {/* Remove Button */}
                        <div className="col-span-2 sm:col-span-1 text-right flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleRemoveIngredient(idx)}
                            className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                            title="Eliminar concepto"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Source details, unit-price expense connector & 1-unit price input */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1.5 border-t border-slate-100 dark:border-slate-700/50">
                        <div className="flex flex-wrap items-center gap-1.5 text-slate-600 dark:text-slate-300">
                          {category === 'empaque' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                              <Package className="w-3 h-3" />
                              Empaque
                            </span>
                          )}
                          {ing.origenPrecio === 'menor_precio' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-3 h-3" />
                              Precio unitario (Gastos):
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                              <Info className="w-3 h-3" />
                              Manual:
                            </span>
                          )}
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-sm">
                            {ing.insumoGastoDetalle || 'Calculado'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500">
                          {expenseUnitOptions.length > 0 && (
                            <div className="flex items-center gap-1 min-w-0 w-full sm:w-auto">
                              <Link2 className="w-3 h-3 text-amber-500 shrink-0" />
                              <select
                                value={ing.matchedExpenseId || ''}
                                onChange={(e) => handleUpdateIngredient(idx, 'matchedExpenseId', e.target.value)}
                                className="flex-1 min-w-0 w-full sm:w-auto max-w-full sm:max-w-[260px] px-1.5 py-0.5 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
                                title="Conectar con un gasto registrado (ordenado del más reciente hacia atrás)"
                              >
                                <option value="">Vincular gasto (precio unit.)...</option>
                                {expenseUnitOptions.map(({ expense: exp, analysis }) => (
                                  <option key={exp.id} value={exp.id}>
                                    {formatDateDMY(exp.fecha)} • {exp.nombre} — ${analysis.unitReferenceCostUSD.toFixed(2)}/{analysis.unitReferenceLabel}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {/* 1-unit / 1-kg / 1-L manual price input */}
                          <div className="flex items-center gap-1.5">
                            <span>
                              Precio 1 {ing.unidadCompraReferencia || (ing.unidadConsumo === 'ml' || ing.unidadConsumo === 'l' ? 'L' : ing.unidadConsumo === 'unidad' || ing.unidadConsumo === 'rodaja' ? 'u' : 'kg')} ($):
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={ing.costoCompraUSD ?? 0}
                              onChange={(e) => handleUpdateIngredient(idx, 'costoCompraUSD', parseFloat(e.target.value) || 0)}
                              className="w-16 px-1.5 py-0.5 text-xs text-right font-medium rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                              title="Precio unitario en USD por 1 kg, 1 L o 1 unidad (nunca el total de bultos)"
                            />
                          </div>
                        </div>
                      </div>

                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Datalist for fast autocomplete of ingredients from past expenses */}
          <datalist id="expenses-datalist">
            {suggestedExpenseNames.map((name, i) => (
              <option key={i} value={name} />
            ))}
          </datalist>

          {/* Operational Costs: Servicios Públicos & Mano de Obra */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 space-y-3">
            <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <Wrench className="w-4 h-4 text-amber-500" />
              Servicios Públicos y Mano de Obra (Márgenes Operativos)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <Percent className="w-3 h-3 text-amber-500" />
                    Servicios Públicos (%)
                  </span>
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                    = ${escandallo.costoServiciosUSD.toFixed(2)}
                  </span>
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={serviciosPorcentaje}
                  onChange={(e) => setServiciosPorcentaje(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-semibold font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center justify-between">
                  <span>Mano de Obra ($ USD)</span>
                  <span className="font-mono font-bold text-slate-500 dark:text-slate-400">
                    {escandallo.manoObraPorcentaje.toFixed(1)}%
                  </span>
                </label>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={manoObraUSD}
                  onChange={(e) => setManoObraUSD(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 font-semibold font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Detalle Mano de Obra
                </label>
                <input
                  type="text"
                  placeholder="Ej. 1 hora ($1,25 / h)"
                  value={manoObraDetalle}
                  onChange={(e) => setManoObraDetalle(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Preparation & Production Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Notas de Preparación / Modo de Empleo (Opcional)
            </label>
            <textarea
              rows={2}
              placeholder="Ej. 800 g de mezcla + cubierta (peso final 1.300 g). Hornear a 180°C durante 45 minutos."
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {/* Real-Time Production & Margin Distribution Summary Card */}
          <div className="p-4 rounded-xl bg-gradient-to-br from-slate-900 to-slate-800 text-white shadow-lg space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 pb-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-amber-400" />
                <span className="font-bold text-sm tracking-wide">
                  Resumen del Escandallo y Distribución de Márgenes
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-slate-200 font-mono">
                  Distribución: {distribucionTotalPct.toFixed(1)}%
                </span>
                <span
                  className={`text-xs px-2.5 py-1 rounded-full font-bold ${
                    escandallo.margenGananciaPorcentaje >= 50
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : escandallo.margenGananciaPorcentaje >= 30
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  Ganancia Limpia: {escandallo.margenGananciaPorcentaje.toFixed(1)}%
                </span>
              </div>
            </div>

            {/* Layer 1: Subtotal Materia Prima -> Reabastecimiento -> Servicios -> Mano de Obra -> Ganancia */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center sm:text-left">
              <div className="p-2.5 rounded-lg bg-white/5 border border-white/10">
                <span className="block text-[11px] text-slate-300 font-medium">Subtotal Materia Prima</span>
                <span className="block text-base font-bold text-slate-100 font-mono">
                  ${escandallo.subtotalMateriaPrimaUSD.toFixed(2)}
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-white/5 border border-amber-500/30">
                <span className="block text-[11px] text-amber-300 font-medium">Reabastecimiento</span>
                <span className="block text-base font-bold text-amber-300 font-mono">
                  ${escandallo.costoReabastecimientoUSD.toFixed(2)}
                </span>
                <span className="block text-[11px] text-amber-200 font-mono">
                  {escandallo.reabastecimientoPorcentaje.toFixed(1)}% · Emp: ${escandallo.costoEmpaqueUSD.toFixed(2)}
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-white/5 border border-white/10">
                <span className="block text-[11px] text-slate-300 font-medium">Servicios</span>
                <span className="block text-base font-bold text-sky-300 font-mono">
                  ${escandallo.costoServiciosUSD.toFixed(2)}
                </span>
                <span className="block text-[11px] text-sky-200 font-mono">
                  {escandallo.serviciosPorcentaje.toFixed(1)}%
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-white/5 border border-white/10">
                <span className="block text-[11px] text-slate-300 font-medium">Mano de Obra</span>
                <span className="block text-base font-bold text-orange-300 font-mono">
                  ${escandallo.manoObraUSD.toFixed(2)}
                </span>
                <span className="block text-[11px] text-orange-200 font-mono">
                  {escandallo.manoObraPorcentaje.toFixed(1)}%
                </span>
              </div>

              <div className="col-span-2 sm:col-span-1 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25">
                <span className="block text-[11px] text-emerald-300 font-medium">Ganancia</span>
                <span className="block text-base font-bold text-emerald-300 font-mono">
                  +${escandallo.gananciaEstimadaUSD.toFixed(2)}
                </span>
                <span className="block text-[11px] text-emerald-200 font-mono">
                  {escandallo.margenGananciaPorcentaje.toFixed(1)}% · +{Math.round(escandallo.gananciaEstimadaUSD * effectiveRate).toLocaleString('es-VE')} Bs.
                </span>
              </div>
            </div>

            {/* Layer 2: Totals (without Costo por Porción) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-center sm:text-left">
              <div className="p-2.5 rounded-lg bg-white/5 border border-white/10">
                <span className="block text-xs text-slate-300 font-medium">
                  Costo Total Producción ({pesoFinalGramos > 0 ? `${pesoFinalGramos.toLocaleString('es-VE')} g` : `${rendimientoPorciones} porc.`})
                </span>
                <span className="block text-lg font-black text-amber-400 font-mono">
                  ${escandallo.costoTotalProduccionUSD.toFixed(2)} USD
                </span>
                <span className="block text-xs text-slate-300 font-mono">
                  {escandallo.costoTotalProduccionBs.toLocaleString('es-VE')} Bs.
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-white/5 border border-white/10">
                <span className="block text-xs text-slate-300 font-medium">Precio de Venta</span>
                <span className="block text-lg font-black text-white font-mono">
                  ${precioVentaUSD.toFixed(2)} USD
                </span>
                <span className="block text-xs text-slate-300 font-mono">
                  {Math.round(precioVentaUSD * effectiveRate).toLocaleString('es-VE')} Bs.
                </span>
              </div>
            </div>
          </div>

          {/* Modal Actions */}
          <div className="sticky bottom-0 z-10 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 py-4 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-6 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 rounded-xl shadow-md shadow-amber-500/20 flex items-center gap-2 transition-all cursor-pointer"
            >
              <ChefHat className="w-4 h-4" />
              {recipeToEdit ? 'Guardar Cambios' : 'Crear Receta'}
            </button>
          </div>

        </form>
      </motion.div>
    </div>
  );
};
