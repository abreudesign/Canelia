import React, { useState, useMemo } from 'react';
import { 
  Building2, 
  Trash2, 
  Edit3, 
  Plus, 
  Search, 
  X, 
  AlertCircle, 
  CheckCircle2, 
  Phone, 
  MapPin, 
  ShoppingBag,
  CheckSquare,
  Square,
  Sparkles
} from 'lucide-react';
import { CurrencyMode, ExpenseItem, Supplier } from '../types';
import { formatBs, formatUSD } from '../utils/calculations';
import { useModalAccessibility } from '../hooks/useModalAccessibility';

interface SupplierManagerModalProps {
  isOpen: boolean;
  suppliers: Supplier[];
  expenses: ExpenseItem[];
  currencyMode: CurrencyMode;
  onClose: () => void;
  onEditSupplier: (supplier: Supplier) => void;
  onDeleteSupplier: (supplierId: string) => void;
  onDeleteMultipleSuppliers?: (supplierIds: string[]) => void;
  onNewSupplier: () => void;
}

const DEMO_SUPPLIER_IDS = new Set(['supp-1', 'supp-2', 'supp-3', 'supp-4']);
const DEMO_SUPPLIER_NAMES = [
  'distribuidora ejemplo',
  'empaques y plásticos maracaibo',
  'reposteria mundo dulce',
  'moldes & equipos gastronómicos'
];

export const SupplierManagerModal: React.FC<SupplierManagerModalProps> = ({
  isOpen,
  suppliers,
  expenses,
  currencyMode,
  onClose,
  onEditSupplier,
  onDeleteSupplier,
  onDeleteMultipleSuppliers,
  onNewSupplier,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [supplierToDelete, setSupplierToDelete] = useState<Supplier | null>(null);
  const [showBatchDeleteConfirm, setShowBatchDeleteConfirm] = useState(false);
  const [showDemoDeleteConfirm, setShowDemoDeleteConfirm] = useState(false);

  const mainA11y = useModalAccessibility({ isOpen, onClose });
  const singleDeleteA11y = useModalAccessibility({
    isOpen: Boolean(supplierToDelete),
    onClose: () => setSupplierToDelete(null),
  });
  const batchDeleteA11y = useModalAccessibility({
    isOpen: showBatchDeleteConfirm,
    onClose: () => setShowBatchDeleteConfirm(false),
  });
  const demoDeleteA11y = useModalAccessibility({
    isOpen: showDemoDeleteConfirm,
    onClose: () => setShowDemoDeleteConfirm(false),
  });

  // Filter suppliers by search query
  const filteredSuppliers = useMemo(() => {
    if (!searchQuery.trim()) return suppliers;
    const q = searchQuery.toLowerCase().trim();
    return suppliers.filter((s) => 
      s.nombre.toLowerCase().includes(q) ||
      (s.contacto && s.contacto.toLowerCase().includes(q)) ||
      (s.telefono && s.telefono.toLowerCase().includes(q)) ||
      (s.productosPrincipales && s.productosPrincipales.toLowerCase().includes(q)) ||
      (s.direccion && s.direccion.toLowerCase().includes(q))
    );
  }, [suppliers, searchQuery]);

  // Identify demo suppliers in current list
  const demoSuppliers = useMemo(() => {
    return suppliers.filter((s) => 
      DEMO_SUPPLIER_IDS.has(s.id) ||
      DEMO_SUPPLIER_NAMES.some((dn) => s.nombre.toLowerCase().includes(dn))
    );
  }, [suppliers]);

  if (!isOpen) return null;

  // Toggle selection for batch delete
  const toggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
  };

  const selectAll = () => {
    if (selectedIds.size === filteredSuppliers.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredSuppliers.map((s) => s.id)));
    }
  };

  const handleConfirmSingleDelete = () => {
    if (!supplierToDelete) return;
    onDeleteSupplier(supplierToDelete.id);
    // Remove from selection if present
    if (selectedIds.has(supplierToDelete.id)) {
      const next = new Set(selectedIds);
      next.delete(supplierToDelete.id);
      setSelectedIds(next);
    }
    setSupplierToDelete(null);
  };

  const handleConfirmBatchDelete = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    if (onDeleteMultipleSuppliers) {
      onDeleteMultipleSuppliers(ids);
    } else {
      ids.forEach((id) => onDeleteSupplier(id));
    }
    setSelectedIds(new Set());
    setShowBatchDeleteConfirm(false);
  };

  const handleConfirmDemoDelete = () => {
    const ids = demoSuppliers.map((s) => s.id);
    if (ids.length === 0) return;

    if (onDeleteMultipleSuppliers) {
      onDeleteMultipleSuppliers(ids);
    } else {
      ids.forEach((id) => onDeleteSupplier(id));
    }
    setShowDemoDeleteConfirm(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overscroll-contain">
      <div
        {...mainA11y.dialogProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 dark:border-[#292f42] overflow-hidden animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-100 dark:border-[#292f42] shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/50">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 id={mainA11y.titleId} className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Gestión y Eliminación de Proveedores
                </h3>
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-[#252b3d] text-slate-700 dark:text-slate-300">
                  {suppliers.length} {suppliers.length === 1 ? 'proveedor' : 'proveedores'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Selecciona qué proveedores deseas conservar o eliminar de tu directorio
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-[#252b3d] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Informational Callout */}
        <div className="px-5 pt-4 pb-2 shrink-0">
          <div className="p-3 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/40 rounded-xl text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-semibold">Control de proveedores:</span> Puedes eliminar cualquier proveedor que no uses haciendo clic en su botón <span className="font-bold text-rose-600 dark:text-rose-400">"Eliminar"</span>. Si tenías compras registradas con ese proveedor, el historial de gastos se conserva intacto.
            </div>
          </div>
        </div>

        {/* Toolbar: Search, Demo Cleanup & Batch Actions */}
        <div className="p-4 sm:p-5 pb-3 border-b border-slate-100 dark:border-[#292f42] flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between shrink-0">
          {/* Search bar */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Buscar por nombre, teléfono, insumos..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 dark:bg-[#0f121a] border border-slate-200 dark:border-[#353d54] rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick delete demo suppliers button if any exist */}
            {demoSuppliers.length > 0 && (
              <button
                type="button"
                onClick={() => setShowDemoDeleteConfirm(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 transition-colors cursor-pointer"
                title="Eliminar proveedores de ejemplo que vienen por defecto"
              >
                <Sparkles className="w-3.5 h-3.5 text-rose-500" />
                Eliminar {demoSuppliers.length} proveedores de prueba
              </button>
            )}

            {/* New supplier button */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onNewSupplier();
              }}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Nuevo Proveedor
            </button>
          </div>
        </div>

        {/* Batch selection bar if there are items */}
        {filteredSuppliers.length > 0 && (
          <div className="px-5 py-2.5 bg-slate-50/70 dark:bg-[#1a1e2b] border-b border-slate-100 dark:border-[#292f42] flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 shrink-0">
            <button
              type="button"
              onClick={selectAll}
              className="flex items-center gap-2 hover:text-slate-900 dark:hover:text-white font-medium cursor-pointer"
            >
              {selectedIds.size === filteredSuppliers.length && filteredSuppliers.length > 0 ? (
                <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              ) : (
                <Square className="w-4 h-4 text-slate-400" />
              )}
              <span>
                {selectedIds.size === filteredSuppliers.length && filteredSuppliers.length > 0
                  ? 'Deseleccionar todos'
                  : 'Seleccionar todos los mostrados'}
              </span>
            </button>

            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setShowBatchDeleteConfirm(true)}
                className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-xs transition-colors cursor-pointer animate-in fade-in"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar {selectedIds.size} seleccionados
              </button>
            )}
          </div>
        )}

        {/* Suppliers List (Single internal scroller) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-3">
          {filteredSuppliers.length === 0 ? (
            <div className="text-center py-12">
              <Building2 className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300">
                {suppliers.length === 0
                  ? 'No hay proveedores registrados'
                  : 'No se encontraron proveedores'}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1">
                {suppliers.length === 0
                  ? 'Todos los proveedores han sido eliminados. Puedes registrar los tuyos cuando los necesites.'
                  : 'Intenta con otro término de búsqueda.'}
              </p>
              {suppliers.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNewSupplier();
                  }}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white dark:bg-[#F8801D] dark:hover:bg-[#ea6d0a] dark:text-slate-950 transition-colors shadow-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Registrar mi primer proveedor
                </button>
              )}
            </div>
          ) : (
            filteredSuppliers.map((sup) => {
              const isSelected = selectedIds.has(sup.id);
              const isDemo = DEMO_SUPPLIER_IDS.has(sup.id) || DEMO_SUPPLIER_NAMES.some((dn) => sup.nombre.toLowerCase().includes(dn));
              
              // Count expenses tied to this supplier
              const supplierExpenses = expenses.filter(
                (e) => e.proveedorId === sup.id || e.proveedor?.toLowerCase() === sup.nombre.toLowerCase()
              );
              const totalCostUSD = supplierExpenses.reduce((acc, curr) => acc + curr.costoUSD, 0);
              const totalCostBs = supplierExpenses.reduce((acc, curr) => acc + curr.costoBs, 0);

              return (
                <div
                  key={sup.id}
                  className={`p-4 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    isSelected
                      ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-900/60'
                      : 'bg-white dark:bg-[#191d28] border-slate-200 dark:border-[#292f42] hover:border-slate-300 dark:hover:border-[#373e56]'
                  }`}
                >
                  {/* Left: Checkbox & Supplier Info */}
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleSelect(sup.id)}
                      className="mt-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-300 dark:text-slate-600" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-bold text-slate-900 dark:text-white text-sm truncate">
                          {sup.nombre}
                        </h4>
                        {isDemo && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900/50">
                            Ejemplo inicial
                          </span>
                        )}
                        {supplierExpenses.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/50">
                            {supplierExpenses.length} {supplierExpenses.length === 1 ? 'compra' : 'compras'}
                          </span>
                        )}
                      </div>

                      {/* Sub-info: Phone, Contact, Address */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {sup.telefono && (
                          <span className="flex items-center gap-1 text-slate-700 dark:text-slate-300 font-medium">
                            <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                            {sup.telefono}
                          </span>
                        )}
                        {sup.contacto && (
                          <span>Contacto: {sup.contacto}</span>
                        )}
                        {sup.direccion && (
                          <span className="flex items-center gap-1 truncate max-w-xs">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            {sup.direccion}
                          </span>
                        )}
                      </div>

                      {/* Products */}
                      {sup.productosPrincipales && (
                        <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">Surtido:</span> {sup.productosPrincipales}
                        </p>
                      )}

                      {/* Total purchase amount if any */}
                      {supplierExpenses.length > 0 && (
                        <p className="mt-1 text-[10px] text-slate-400">
                          Historial comprado: {currencyMode === 'USD' ? formatUSD(totalCostUSD) : formatBs(totalCostBs)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: Actions (Editar / Eliminar) */}
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onEditSupplier(sup);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-[#252b3d] dark:hover:bg-[#30384f] text-slate-700 dark:text-slate-200 transition-colors border border-slate-200 dark:border-[#353d54] cursor-pointer"
                      title="Editar datos del proveedor"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editar
                    </button>

                    <button
                      type="button"
                      onClick={() => setSupplierToDelete(sup)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/70 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 transition-colors shadow-2xs cursor-pointer"
                      title="Eliminar este proveedor de forma permanente"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Eliminar
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 dark:border-[#292f42] flex items-center justify-between bg-slate-50/50 dark:bg-[#13161f] shrink-0">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {filteredSuppliers.length} de {suppliers.length} proveedores visibles
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#252b3d] transition-colors cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>

      {/* Confirmation Modal: Single Supplier Delete */}
      {supplierToDelete && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div
            {...singleDeleteA11y.dialogProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={singleDeleteA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Eliminar este proveedor?
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {supplierToDelete.nombre}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSupplierToDelete(null)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-[#252b3d] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 my-4 leading-relaxed">
              El proveedor será removido permanentemente de tu directorio y no volverá a aparecer en las listas ni sugerencias. Las compras ya registradas anteriormente mantendrán su información intacta.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setSupplierToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmSingleDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Sí, Eliminar Proveedor
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Batch Delete */}
      {showBatchDeleteConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div
            {...batchDeleteA11y.dialogProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={batchDeleteA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Eliminar {selectedIds.size} proveedores seleccionados?
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Esta acción eliminará todos los proveedores marcados
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBatchDeleteConfirm(false)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-[#252b3d] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 my-4 leading-relaxed">
              Se eliminarán {selectedIds.size} proveedores de tu lista. Ya no aparecerán en tus opciones de compra. Tus compras y gastos anteriores no se verán afectados.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowBatchDeleteConfirm(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmBatchDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Sí, Eliminar ({selectedIds.size})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Delete Demo Suppliers */}
      {showDemoDeleteConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div
            {...demoDeleteA11y.dialogProps}
            className="bg-white dark:bg-[#151821] rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-[#292f42] animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
          >
            <div className="flex items-start justify-between gap-3 text-rose-600 dark:text-rose-400 mb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 id={demoDeleteA11y.titleId} className="text-base font-bold text-slate-900 dark:text-white">
                    ¿Eliminar los {demoSuppliers.length} proveedores de prueba?
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Limpieza de datos de ejemplo
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDemoDeleteConfirm(false)}
                aria-label="Cerrar"
                className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg hover:bg-[#252b3d] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="my-4 p-3 bg-slate-50 dark:bg-[#1c202c] rounded-xl border border-slate-200 dark:border-[#2d3448] text-xs space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-200 block mb-1">
                Se eliminarán los siguientes proveedores:
              </span>
              {demoSuppliers.map((s) => (
                <div key={s.id} className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400"></span>
                  {s.nombre}
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Tu directorio quedará limpio para que agregues únicamente tus distribuidores reales.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowDemoDeleteConfirm(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252b3d] rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDemoDelete}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 rounded-xl transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Eliminar Proveedores de Ejemplo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
