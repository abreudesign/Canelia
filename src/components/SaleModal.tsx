import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  Save, 
  Truck, 
  Calculator, 
  DollarSign, 
  ShoppingBag, 
  RefreshCw, 
  Globe, 
  CheckCircle2, 
  Trash2,
  Plus,
  Minus,
  Phone,
  Calendar,
  AlertTriangle,
  Banknote,
  CreditCard,
  Wallet,
  Smartphone,
  Building2,
  Coins,
  RotateCcw,
  Receipt,
  Sparkles,
  Check,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { AddOn, CostDistributionConfig, ProductCatalogItem, Recipe, Sale, SaleItemAddOn, SaleItemDetail } from '../types';
import { 
  computeSaleDistribution, 
  computeSaleDistributionWithItems, 
  formatBs, 
  formatPercent, 
  formatUSD,
  getCaracasTodayDate
} from '../utils/calculations';
import { calculateAddOnDerivedCost } from '../utils/addOns';
import { fetchDolarVzlaRateForDate } from '../utils/dolarVzlaApi';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';
import { CakeSizeIcon } from './CakeSizeIcon';
import { ReceiptModal } from './ReceiptModal';

interface SaleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (saleData: Omit<Sale, 'id' | 'createdAt'>, existingId?: string) => void;
  onDelete?: (id: string) => void;
  initialSale?: Sale | null;
  config: CostDistributionConfig;
  catalog: ProductCatalogItem[];
  addOns?: AddOn[];
  recipes?: Recipe[];
  defaultTasa?: number;
  theme?: 'light' | 'dark';
}

interface OrderItemState {
  id: string;
  catalogId?: string;
  nombre: string;
  tipo?: 'grande' | 'pequena' | 'porcion' | 'otro';
  precioUnitarioUSD: number;
  precioUnitarioBs: number;
  cantidad: number;
  addOns?: SaleItemAddOn[];
  personalizarCostos?: boolean;
  costos?: CostDistributionConfig;
}

export const SaleModal: React.FC<SaleModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onDelete,
  initialSale,
  config,
  catalog,
  addOns = [],
  recipes = [],
  defaultTasa = 865,
}) => {
  const [fecha, setFecha] = useState(getCaracasTodayDate);
  const [items, setItems] = useState<OrderItemState[]>([]);
  const [customProductSummaryName, setCustomProductSummaryName] = useState<string>('');
  const [isNameManuallyEdited, setIsNameManuallyEdited] = useState(false);
  
  const [cliente, setCliente] = useState('');
  const [telefonoCliente, setTelefonoCliente] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [delivery, setDelivery] = useState(false);
  const [deliveryCosto, setDeliveryCosto] = useState(0);
  const [tasaCambio, setTasaCambio] = useState(defaultTasa);
  const [tasaInput, setTasaInput] = useState<string | number>(defaultTasa);
  const [manualTotalUSDInput, setManualTotalUSDInput] = useState<string | null>(null);
  const [manualTotalBsInput, setManualTotalBsInput] = useState<string | null>(null);

  // Payment method & cash management state (Pago Móvil default)
  const [metodoPago, setMetodoPago] = useState<string>('pagomovil');
  const [pagoConUSD, setPagoConUSD] = useState<string | number>('');
  const [tipoVuelto, setTipoVuelto] = useState<'usd' | 'bs'>('usd');
  const [vueltoUSDManual, setVueltoUSDManual] = useState<string | number>('');
  const [vueltoBsManual, setVueltoBsManual] = useState<string | number>('');
  const [montoEfectivoUSD, setMontoEfectivoUSD] = useState<string | number>('');
  const [montoEfectivoBs, setMontoEfectivoBs] = useState<string | number>('');
  const [montoDigitalBs, setMontoDigitalBs] = useState<string | number>('');
  const [notasPago, setNotasPago] = useState<string>('');
  
  // DolarVZLA live status states
  const [isFetchingTasa, setIsFetchingTasa] = useState(false);
  const [tasaApiInfo, setTasaApiInfo] = useState<string | null>(null);
  const [tasaApiSuccess, setTasaApiSuccess] = useState(false);

  // In-modal confirmation to delete sale
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [expandedAddOnsItemId, setExpandedAddOnsItemId] = useState<string | null>(null);

  const activeAddOns = useMemo(() => addOns.filter((a) => a.activo), [addOns]);

  const { titleId, dialogProps } = useModalAccessibility({ isOpen, onClose });

  // Load the Euro rate from dolarvzla.com for any given date
  const loadTasaFromDolarVzla = useCallback(async (targetDate: string) => {
    if (!targetDate) return;
    setIsFetchingTasa(true);
    try {
      const result = await fetchDolarVzlaRateForDate(targetDate);
      if (result && result.eur > 0) {
        const cleanRate = Number(result.eur.toFixed(2));
        setTasaCambio(cleanRate);
        setTasaInput(cleanRate);
        setTasaApiSuccess(true);
        const isToday = targetDate === getCaracasTodayDate();
        setTasaApiInfo(
          `Euro BCV (${isToday ? 'Hoy' : targetDate}): ${cleanRate.toLocaleString('es-VE')} Bs.`
        );

        // Update Bs prices for all items in order based on current USD prices
        setItems((prevItems) =>
          prevItems.map((item) => ({
            ...item,
            precioUnitarioBs: Math.round(item.precioUnitarioUSD * cleanRate),
          }))
        );
      } else {
        setTasaApiInfo('dolarvzla.com (manual)');
      }
    } catch (err) {
      console.warn('Error fetching tasa from dolarvzla.com:', err);
    } finally {
      setIsFetchingTasa(false);
    }
  }, []);

  // Initialize or reset form when initialSale or open state changes
  useEffect(() => {
    if (initialSale) {
      setFecha(initialSale.fecha);
      setCliente(initialSale.cliente || '');
      setTelefonoCliente(initialSale.telefonoCliente || '');
      setDescripcion(initialSale.descripcion || '');
      setDelivery(initialSale.delivery || false);
      setDeliveryCosto(initialSale.deliveryCosto || 0);
      const currentTasa = initialSale.tasaCambio || defaultTasa;
      setTasaCambio(currentTasa);
      setTasaInput(currentTasa);
      setManualTotalUSDInput(null);

      // Check whether initialSale.nombreProducto was an auto-generated composite name or matches items
      const rawInitialItems = initialSale.items || [];
      const formatInitItem = (it: SaleItemDetail) => {
        const base = it.cantidad > 1 ? `${it.cantidad}x ${it.nombre}` : it.nombre;
        if (it.addOns && it.addOns.length > 0) {
          return `${base} (+ ${it.addOns.map((a) => a.nombre).join(' + ')})`;
        }
        return base;
      };
      const autoFromName = rawInitialItems.length > 0
        ? (rawInitialItems.length === 1
            ? formatInitItem(rawInitialItems[0])
            : rawInitialItems.map(formatInitItem).join(' + '))
        : initialSale.nombreProducto;

      // Only treat as explicitly manual if user wrote a custom single name that differs from items and does not contain stale '+' composition
      const anyInitialAddOns = rawInitialItems.some((it) => it.addOns && it.addOns.length > 0);
      const isCustomExplicit = Boolean(
        rawInitialItems.length > 0 &&
        initialSale.nombreProducto.trim().toUpperCase() !== autoFromName.trim().toUpperCase() &&
        (!initialSale.nombreProducto.includes('+') || anyInitialAddOns)
      );

      setCustomProductSummaryName(isCustomExplicit ? initialSale.nombreProducto : '');
      setIsNameManuallyEdited(isCustomExplicit);
      setExpandedAddOnsItemId(null);

      // If initialSale has items array saved
      if (initialSale.items && initialSale.items.length > 0) {
        setItems(
          initialSale.items.map((it) => ({
            id: it.id || `item-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
            catalogId: it.catalogId,
            nombre: it.nombre,
            tipo: it.tipo,
            precioUnitarioUSD: it.precioUnitarioUSD,
            precioUnitarioBs: it.precioUnitarioBs,
            cantidad: it.cantidad || 1,
            addOns: it.addOns ? [...it.addOns] : undefined,
            personalizarCostos: it.personalizarCostos,
            costos: it.costos,
          }))
        );
      } else {
        // Fallback for existing legacy sale without items breakdown
        const usdPrice = currentTasa > 0
          ? Number((initialSale.precioUnitario / currentTasa).toFixed(2))
          : 12;

        const isGrande = initialSale.nombreProducto.toLowerCase().includes('grande');
        const isPequena = initialSale.nombreProducto.toLowerCase().includes('pequeñ') || initialSale.nombreProducto.toLowerCase().includes('mini');
        const isPorcion = initialSale.nombreProducto.toLowerCase().includes('porci');
        const tipoDetected = isGrande ? 'grande' : isPequena ? 'pequena' : isPorcion ? 'porcion' : 'otro';

        setItems([
          {
            id: `legacy-${Date.now()}`,
            nombre: initialSale.nombreProducto,
            tipo: tipoDetected,
            precioUnitarioUSD: usdPrice,
            precioUnitarioBs: initialSale.precioUnitario,
            cantidad: initialSale.cantidad || 1,
          },
        ]);
      }

      setTasaApiInfo(`Guardada con fecha ${initialSale.fecha}`);
      setTasaApiSuccess(true);
      setShowDeleteConfirm(false);

      // Payment data from initial sale (defaulting to pagomovil)
      setMetodoPago(initialSale.metodoPago || 'pagomovil');
      setPagoConUSD(initialSale.pagoConUSD !== undefined ? initialSale.pagoConUSD : '');
      setTipoVuelto(initialSale.vueltoBs ? 'bs' : 'usd');
      setVueltoUSDManual(initialSale.vueltoUSD !== undefined ? initialSale.vueltoUSD : '');
      setVueltoBsManual(initialSale.vueltoBs !== undefined ? initialSale.vueltoBs : '');
      setMontoEfectivoUSD(initialSale.montoEfectivoUSD !== undefined ? initialSale.montoEfectivoUSD : '');
      setMontoEfectivoBs(initialSale.montoEfectivoBs !== undefined ? initialSale.montoEfectivoBs : '');
      setMontoDigitalBs(initialSale.montoDigitalBs !== undefined ? initialSale.montoDigitalBs : '');
      setNotasPago(initialSale.notasPago || '');
    } else if (isOpen) {
      const today = getCaracasTodayDate();
      setFecha(today);
      setCliente('');
      setTelefonoCliente('');
      setDescripcion('');
      setDelivery(false);
      setDeliveryCosto(0);
      setTasaCambio(defaultTasa);
      setTasaInput(defaultTasa);
      setManualTotalUSDInput(null);
      setManualTotalBsInput(null);
      setIsNameManuallyEdited(false);
      setCustomProductSummaryName('');
      setShowDeleteConfirm(false);

      // Reset payment data for new sale (Pago Móvil by default)
      setMetodoPago('pagomovil');
      setPagoConUSD('');
      setTipoVuelto('usd');
      setVueltoUSDManual('');
      setVueltoBsManual('');
      setMontoEfectivoUSD('');
      setMontoEfectivoBs('');
      setMontoDigitalBs('');
      setNotasPago('');

      // No product pre-selected at creation
      setItems([]);
      setExpandedAddOnsItemId(null);

      // Fetch live rate for today
      loadTasaFromDolarVzla(today);
    }
  }, [initialSale, isOpen, defaultTasa, catalog, loadTasaFromDolarVzla]);

  const [validationError, setValidationError] = useState<string | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);

  // Reset form scroll to top whenever modal opens or sale changes
  useEffect(() => {
    if (isOpen && scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [isOpen, initialSale?.id]);

  // Derived calculations for multi-item order (including add-ons)
  const getItemAddOnsPerUnitBs = (it: OrderItemState) =>
    (it.addOns || []).reduce((s, a) => s + (a.precioBs || 0), 0);

  const totalCantidad = useMemo(() => {
    return items.reduce((sum, it) => sum + (it.cantidad || 0), 0);
  }, [items]);

  const itemsSubtotalBs = useMemo(() => {
    return items.reduce(
      (sum, it) => sum + ((it.precioUnitarioBs || 0) + getItemAddOnsPerUnitBs(it)) * (it.cantidad || 1),
      0
    );
  }, [items]);

  const itemsSubtotalUSD = useMemo(() => {
    return items.reduce((sum, it) => {
      const addOnsUSD = tasaCambio > 0 ? getItemAddOnsPerUnitBs(it) / tasaCambio : 0;
      return sum + ((it.precioUnitarioUSD || 0) + addOnsUSD) * (it.cantidad || 1);
    }, 0);
  }, [items, tasaCambio]);

  const totalVentaBs = itemsSubtotalBs + (delivery ? deliveryCosto : 0);
  const totalVentaUSD = tasaCambio > 0 ? Number((totalVentaBs / tasaCambio).toFixed(2)) : Number(itemsSubtotalUSD.toFixed(2));

  // Average or single unit price
  const precioUnitario = totalCantidad > 0 
    ? Math.round(itemsSubtotalBs / totalCantidad) 
    : (items[0]?.precioUnitarioBs || 0);

  // Auto-generated name describing the contents (empty if no items selected)
  const autoGeneratedName = useMemo(() => {
    if (items.length === 0) return '';
    const formatItem = (it: OrderItemState) => {
      const base = it.cantidad > 1 ? `${it.cantidad}x ${it.nombre}` : it.nombre;
      if (it.addOns && it.addOns.length > 0) {
        return `${base} (+ ${it.addOns.map((a) => a.nombre).join(' + ')})`;
      }
      return base;
    };
    if (items.length === 1) {
      return formatItem(items[0]);
    }
    return items.map(formatItem).join(' + ');
  }, [items]);

  const effectiveNombreProducto = isNameManuallyEdited && customProductSummaryName.trim()
    ? customProductSummaryName.trim()
    : autoGeneratedName;

  // Catalog lookup map for margins and types
  const catalogMap = useMemo(() => {
    return new Map<string, ProductCatalogItem>(catalog.map((c) => [c.id, c]));
  }, [catalog]);

  // Background intelligent cost distribution calculation with automatic product inheritance
  // Uses the SAME distribution engine for both products and their selected add-ons
  const distribution = useMemo(() => {
    return computeSaleDistributionWithItems(
      items.map((it) => ({
        id: it.id,
        catalogId: it.catalogId,
        nombre: it.nombre,
        subtotalBs: ((it.precioUnitarioBs || 0) + getItemAddOnsPerUnitBs(it)) * (it.cantidad || 1),
        personalizarCostos: it.personalizarCostos,
        costos: it.costos,
      })),
      config,
      catalogMap,
      catalog
    );
  }, [items, config, catalogMap, catalog]);

  if (!isOpen) return null;

  // Handler: Add catalog item or increment if already present
  const handleAddCatalogItem = (catalogItem: ProductCatalogItem) => {
    setManualTotalUSDInput(null);
    const isGrande = catalogItem.tipo === 'grande' || (!catalogItem.tipo && (
      catalogItem.nombre.toLowerCase().includes('grande') || 
      catalogItem.nombre.toLowerCase().includes('entera') || 
      catalogItem.nombre.toLowerCase().includes('familiar')
    ));
    const isPequena = catalogItem.tipo === 'pequena' || (!catalogItem.tipo && (catalogItem.nombre.toLowerCase().includes('pequeñ') || catalogItem.nombre.toLowerCase().includes('mini')));
    const isPorcion = catalogItem.tipo === 'porcion' || (!catalogItem.tipo && catalogItem.nombre.toLowerCase().includes('porci'));
    const tipoValue: 'grande' | 'pequena' | 'porcion' | 'otro' = catalogItem.tipo || (isGrande ? 'grande' : isPequena ? 'pequena' : isPorcion ? 'porcion' : 'otro');

    setItems((prevItems) => {
      const existingIndex = prevItems.findIndex(
        (it) => it.catalogId === catalogItem.id || it.nombre.trim().toUpperCase() === catalogItem.nombre.trim().toUpperCase()
      );

      if (existingIndex >= 0) {
        // Increment quantity of existing item
        const updated = [...prevItems];
        updated[existingIndex] = {
          ...updated[existingIndex],
          cantidad: updated[existingIndex].cantidad + 1,
        };
        return updated;
      }

      // Add new line item
      const itemUSD = catalogItem.precioSugeridoUSD || 16;
      const itemBs = Math.round(itemUSD * tasaCambio);

      return [
        ...prevItems,
        {
          id: `item-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
          catalogId: catalogItem.id,
          nombre: catalogItem.nombre,
          tipo: tipoValue,
          precioUnitarioUSD: itemUSD,
          precioUnitarioBs: itemBs,
          cantidad: 1,
          personalizarCostos: catalogItem.personalizarCostos,
          costos: catalogItem.costos,
        },
      ];
    });

    // Reset manual name override so product summary reflects newly added item
    setIsNameManuallyEdited(false);
    setCustomProductSummaryName('');
    setManualTotalUSDInput(null);
    setManualTotalBsInput(null);
  };

  // Handler: Update quantity of a specific item
  const handleUpdateItemQuantity = (itemId: string, newQty: number) => {
    setManualTotalUSDInput(null);
    setManualTotalBsInput(null);
    if (newQty <= 0) {
      handleRemoveItem(itemId);
      return;
    }
    setItems((prevItems) =>
      prevItems.map((it) => (it.id === itemId ? { ...it, cantidad: newQty } : it))
    );
    // Reset manual name override so product summary reflects quantity change
    setIsNameManuallyEdited(false);
    setCustomProductSummaryName('');
  };

  // Handler: Update price of a specific item in USD
  const handleUpdateItemUSD = (itemId: string, newUSD: number) => {
    setManualTotalUSDInput(null);
    setManualTotalBsInput(null);
    setItems((prevItems) =>
      prevItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              precioUnitarioUSD: newUSD,
              precioUnitarioBs: Math.round(newUSD * tasaCambio),
            }
          : it
      )
    );
  };

  // Handler: Update price of a specific item in Bs
  const handleUpdateItemBs = (itemId: string, newBs: number) => {
    setManualTotalUSDInput(null);
    setManualTotalBsInput(null);
    setItems((prevItems) =>
      prevItems.map((it) =>
        it.id === itemId
          ? {
              ...it,
              precioUnitarioBs: newBs,
              precioUnitarioUSD: tasaCambio > 0 ? Number((newBs / tasaCambio).toFixed(2)) : it.precioUnitarioUSD,
            }
          : it
      )
    );
  };

  // Handler: Remove item
  const handleRemoveItem = (itemId: string) => {
    setManualTotalUSDInput(null);
    setManualTotalBsInput(null);
    setItems((prevItems) => prevItems.filter((it) => it.id !== itemId));
    // Reset manual name override so product summary reflects removed item
    setIsNameManuallyEdited(false);
    setCustomProductSummaryName('');
  };

  // Handler: Add custom empty product item
  const handleAddCustomItem = () => {
    setManualTotalUSDInput(null);
    setManualTotalBsInput(null);
    const defaultUSD = 10;
    setItems((prevItems) => [
      ...prevItems,
      {
        id: `custom-${Date.now()}`,
        nombre: 'PRODUCTO ADICIONAL',
        tipo: 'otro',
        precioUnitarioUSD: defaultUSD,
        precioUnitarioBs: Math.round(defaultUSD * tasaCambio),
        cantidad: 1,
      },
    ]);
    // Reset manual name override so product summary reflects new custom item
    setIsNameManuallyEdited(false);
    setCustomProductSummaryName('');
  };

  // Handler: Toggle an active AddOn checkbox for a specific product item
  const handleToggleItemAddOn = (itemId: string, addon: AddOn) => {
    setManualTotalUSDInput(null);
    setManualTotalBsInput(null);
    setIsNameManuallyEdited(false);
    setCustomProductSummaryName('');

    const derived = calculateAddOnDerivedCost(addon, recipes, catalog, tasaCambio || defaultTasa);
    const costoBs = derived.costoPorcionBs || addon.costoPorcionBs || 0;
    const precioBs = addon.precioVentaBs || 0;

    setItems((prevItems) =>
      prevItems.map((it) => {
        if (it.id !== itemId) return it;
        const current = it.addOns || [];
        const exists = current.some((a) => a.id === addon.id);
        const nextAddOns = exists
          ? current.filter((a) => a.id !== addon.id)
          : [...current, { id: addon.id, nombre: addon.nombre, costoBs, precioBs }];
        return {
          ...it,
          addOns: nextAddOns,
        };
      })
    );
  };

  // Handler: Change sale date -> automatically fetches that day's Euro rate from dolarvzla.com!
  const handleFechaChange = (newDate: string) => {
    setFecha(newDate);
    if (newDate) {
      loadTasaFromDolarVzla(newDate);
    }
  };

  // Handler: Change exchange rate manually via input
  const handleTasaInputChange = (val: string) => {
    setTasaInput(val);
    setManualTotalBsInput(null);
    const num = parseFloat(val);
    if (!isNaN(num) && num > 0) {
      setTasaCambio(num);
      setItems((prevItems) =>
        prevItems.map((it) => ({
          ...it,
          precioUnitarioBs: Math.round(it.precioUnitarioUSD * num),
        }))
      );
    }
  };

  // Handler: Change exchange rate manually
  const handleTasaChange = (newTasa: number) => {
    setTasaCambio(newTasa);
    setTasaInput(newTasa);
    setManualTotalBsInput(null);
    if (newTasa > 0) {
      setItems((prevItems) =>
        prevItems.map((it) => ({
          ...it,
          precioUnitarioBs: Math.round(it.precioUnitarioUSD * newTasa),
        }))
      );
    }
  };

  // Handler: Change exact Bolívares transferred manually
  // Automatically calculates and adjusts the exchange rate (tasaCambio), and vice versa
  const handleManualTotalBsChange = (val: string) => {
    setManualTotalBsInput(val);
    if (val === '') return;
    const num = parseFloat(val);
    if (!isNaN(num) && num > 0) {
      const deliveryBs = delivery ? deliveryCosto : 0;
      const targetItemsBs = Math.max(0, num - deliveryBs);

      // If items have a USD price defined:
      if (itemsSubtotalUSD > 0) {
        const calculatedTasa = targetItemsBs / itemsSubtotalUSD;
        if (calculatedTasa > 0) {
          const cleanTasa = Number(calculatedTasa.toFixed(4));
          setTasaCambio(cleanTasa);
          // Display tasa rounded to 2 decimals on input field
          setTasaInput(Number(cleanTasa.toFixed(2)));

          if (items.length === 1) {
            const qty = items[0].cantidad || 1;
            const addOnsBs = getItemAddOnsPerUnitBs(items[0]);
            setItems((prevItems) => [
              {
                ...prevItems[0],
                precioUnitarioBs: Math.max(0, Math.round(targetItemsBs / qty) - addOnsBs),
              },
            ]);
          } else {
            // Proportionally update each item's price in Bs
            setItems((prevItems) =>
              prevItems.map((it) => ({
                ...it,
                precioUnitarioBs: Math.round(it.precioUnitarioUSD * cleanTasa),
              }))
            );
          }
        }
      } else if (items.length === 1 && tasaCambio > 0) {
        const qty = items[0].cantidad || 1;
        const addOnsBs = getItemAddOnsPerUnitBs(items[0]);
        const newUnitBs = Math.max(0, Math.round(targetItemsBs / qty) - addOnsBs);
        const newUnitUSD = Number((newUnitBs / tasaCambio).toFixed(2));
        setItems((prevItems) => [
          {
            ...prevItems[0],
            precioUnitarioUSD: newUnitUSD,
            precioUnitarioBs: newUnitBs,
          },
        ]);
      } else if (items.length === 0) {
        // If user enters amount in Bs before choosing a product
        const rate = tasaCambio > 0 ? tasaCambio : (defaultTasa || 865);
        const calcUSD = Number((targetItemsBs / rate).toFixed(2));
        setItems([
          {
            id: `item-${Date.now()}`,
            nombre: 'PEDIDO GENERAL',
            tipo: 'otro',
            precioUnitarioUSD: calcUSD,
            precioUnitarioBs: targetItemsBs,
            cantidad: 1,
          },
        ]);
      }
    }
  };

  // Handler: Change total USD manually (e.g. adjust whole order from $14 to $12)
  const handleManualTotalUSDChange = (val: string) => {
    setManualTotalUSDInput(val);
    setManualTotalBsInput(null);
    const num = parseFloat(val);
    if (!isNaN(num) && num >= 0) {
      const deliveryUSD = delivery && tasaCambio > 0 ? (deliveryCosto / tasaCambio) : 0;
      const targetItemsUSD = Math.max(0, num - deliveryUSD);

      if (items.length === 0) return;

      if (items.length === 1) {
        const qty = items[0].cantidad || 1;
        const addOnsUSD = tasaCambio > 0 ? getItemAddOnsPerUnitBs(items[0]) / tasaCambio : 0;
        const newUnitUSD = Math.max(0, Number(((targetItemsUSD / qty) - addOnsUSD).toFixed(2)));
        setItems([
          {
            ...items[0],
            precioUnitarioUSD: newUnitUSD,
            precioUnitarioBs: Math.round(newUnitUSD * tasaCambio),
          },
        ]);
      } else {
        const totalAddOnsUSD = items.reduce(
          (sum, it) => sum + ((tasaCambio > 0 ? getItemAddOnsPerUnitBs(it) / tasaCambio : 0) * (it.cantidad || 1)),
          0
        );
        const targetBaseUSD = Math.max(0, targetItemsUSD - totalAddOnsUSD);
        const currentSumUSD = items.reduce(
          (sum, it) => sum + ((it.precioUnitarioUSD || 0) * (it.cantidad || 1)),
          0
        );
        if (currentSumUSD > 0) {
          const ratio = targetBaseUSD / currentSumUSD;
          setItems((prevItems) =>
            prevItems.map((it) => {
              const newUnitUSD = Number((it.precioUnitarioUSD * ratio).toFixed(2));
              return {
                ...it,
                precioUnitarioUSD: newUnitUSD,
                precioUnitarioBs: Math.round(newUnitUSD * tasaCambio),
              };
            })
          );
        } else {
          const perItemUSD = Number((targetBaseUSD / items.length).toFixed(2));
          setItems((prevItems) =>
            prevItems.map((it) => {
              const qty = it.cantidad || 1;
              const newUnitUSD = Number((perItemUSD / qty).toFixed(2));
              return {
                ...it,
                precioUnitarioUSD: newUnitUSD,
                precioUnitarioBs: Math.round(newUnitUSD * tasaCambio),
              };
            })
          );
        }
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliente.trim()) {
      setValidationError('Por favor introduce el nombre del cliente');
      return;
    }
    if (items.length === 0) {
      setValidationError('Por favor selecciona o añade al menos un producto al pedido');
      return;
    }
    if (totalVentaBs <= 0) {
      setValidationError('El total de la venta debe ser mayor a cero');
      return;
    }
    setValidationError(null);

    const saleItemsDetail: SaleItemDetail[] = distribution.itemsBreakdown.map((itemCalc) => {
      const original = items.find((it) => it.id === itemCalc.id);
      return {
        id: itemCalc.id,
        catalogId: original?.catalogId,
        nombre: itemCalc.nombre,
        cantidad: original?.cantidad || 1,
        precioUnitarioUSD: original?.precioUnitarioUSD || 0,
        precioUnitarioBs: original?.precioUnitarioBs || 0,
        subtotalBs: itemCalc.subtotalBs,
        tipo: original?.tipo,
        addOns: (original?.addOns || []).map((a) => ({
          id: a.id,
          nombre: a.nombre,
          costoBs: a.costoBs,
          precioBs: a.precioBs,
        })),
        personalizarCostos: itemCalc.isCustom,
        costos: itemCalc.costos,
        reabastecimientoBs: itemCalc.reabastecimientoBs,
        pagoMamaBs: itemCalc.pagoMamaBs,
        luzGasBs: itemCalc.luzGasBs,
        gananciaLimpiaBs: itemCalc.gananciaLimpiaBs,
      };
    });

    // Final payment values and cash tracking
    let finalMontoEfectivoUSD = 0;
    let finalMontoEfectivoBs = 0;
    let finalMontoDigitalBs = 0;
    let finalPagoConUSD: number | undefined = undefined;
    let finalVueltoUSD: number | undefined = undefined;
    let finalVueltoBs: number | undefined = undefined;

    if (metodoPago === 'efectivo_usd') {
      const pagoUSDVal = pagoConUSD !== '' ? Number(pagoConUSD) : totalVentaUSD;
      finalPagoConUSD = pagoUSDVal;
      
      if (pagoUSDVal > totalVentaUSD) {
        if (tipoVuelto === 'usd') {
          finalVueltoUSD = vueltoUSDManual !== '' ? Number(vueltoUSDManual) : Number((pagoUSDVal - totalVentaUSD).toFixed(2));
          finalVueltoBs = 0;
          finalMontoEfectivoUSD = Number((pagoUSDVal - finalVueltoUSD).toFixed(2));
          finalMontoEfectivoBs = 0;
        } else {
          finalVueltoUSD = 0;
          finalVueltoBs = vueltoBsManual !== '' ? Number(vueltoBsManual) : Math.round((pagoUSDVal - totalVentaUSD) * tasaCambio);
          finalMontoEfectivoUSD = pagoUSDVal; // You kept the whole USD bill
          finalMontoEfectivoBs = -finalVueltoBs; // And gave change from Bs cashbox
        }
      } else {
        finalMontoEfectivoUSD = pagoUSDVal;
        finalVueltoUSD = 0;
        finalVueltoBs = 0;
      }
    } else if (metodoPago === 'efectivo_bs') {
      finalMontoEfectivoUSD = 0;
      finalMontoEfectivoBs = totalVentaBs;
      finalMontoDigitalBs = 0;
    } else if (['pagomovil', 'punto', 'transferencia'].includes(metodoPago)) {
      finalMontoEfectivoUSD = 0;
      finalMontoEfectivoBs = 0;
      finalMontoDigitalBs = totalVentaBs;
    } else if (metodoPago === 'mixto') {
      finalMontoEfectivoUSD = Number(montoEfectivoUSD) || 0;
      finalMontoEfectivoBs = Number(montoEfectivoBs) || 0;
      finalMontoDigitalBs = Number(montoDigitalBs) || 0;
    }

    const salePayload: Omit<Sale, 'id' | 'createdAt'> = {
      fecha,
      nombreProducto: effectiveNombreProducto.toUpperCase(),
      cantidad: Math.max(1, totalCantidad),
      cliente: cliente.trim().toUpperCase(),
      telefonoCliente: telefonoCliente.trim(),
      descripcion: descripcion.trim(),
      delivery,
      deliveryCosto: delivery ? deliveryCosto : 0,
      precioUnitario,
      totalVenta: totalVentaBs,
      tasaCambio,
      totalVentaUSD,
      items: saleItemsDetail,
      reabastecimientoPorcentaje: distribution.reabastecimientoPorcentaje,
      reabastecimientoBs: distribution.reabastecimientoBs,
      pagoMamaPorcentaje: distribution.pagoMamaPorcentaje,
      pagoMamaBs: distribution.pagoMamaBs,
      luzGasPorcentaje: distribution.luzGasPorcentaje,
      luzGasBs: distribution.luzGasBs,
      gananciaLimpiaPorcentaje: distribution.gananciaLimpiaPorcentaje,
      gananciaLimpiaBs: distribution.gananciaLimpiaBs,
      metodoPago,
      pagoConUSD: finalPagoConUSD,
      vueltoUSD: finalVueltoUSD,
      vueltoBs: finalVueltoBs,
      montoEfectivoUSD: finalMontoEfectivoUSD,
      montoEfectivoBs: finalMontoEfectivoBs,
      montoDigitalBs: finalMontoDigitalBs,
      notasPago: notasPago.trim() || '',
    };

    const isVoiceDraft = Boolean(initialSale?.id?.startsWith('voice-draft'));
    onSave(salePayload, isVoiceDraft ? undefined : initialSale?.id);
    onClose();
  };

  const isVoiceDraft = Boolean(initialSale?.id?.startsWith('voice-draft'));

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-slate-950/80 backdrop-blur-sm overscroll-contain"
      onClick={(e) => {
        // Background cannot be clicked to exit; user specified only X closes the window
        e.stopPropagation();
      }}
    >
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-[#151821] rounded-2xl max-w-3xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-800 overflow-hidden focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Modal Header */}
        <div className="px-5 sm:px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0 border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-2 rounded-xl font-bold shrink-0 ${
              isVoiceDraft ? 'bg-gradient-to-r from-amber-500 to-rose-500 text-white' : 'bg-amber-500 text-slate-950'
            }`}>
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id={titleId} className="font-semibold text-sm sm:text-base text-white flex items-center gap-2 truncate">
                {isVoiceDraft ? (
                  <>
                    <span>🎙️ Pedido por Voz</span>
                    <span className="text-[11px] sm:text-xs bg-amber-500/20 text-amber-300 border border-amber-400/40 px-2 py-0.5 rounded-md font-normal shrink-0">
                      Revisar y Confirmar
                    </span>
                  </>
                ) : initialSale ? (
                  'Editar Registro de Venta'
                ) : (
                  'Registrar Nueva Venta'
                )}
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-300 truncate">
                {isVoiceDraft
                  ? 'Verifica los datos dictados por voz antes de asentar en el registro'
                  : 'Suma automática de múltiples productos (ej. Grande + Pequeñas)'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-2">
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              title="Cerrar"
              aria-label="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Dedicated Scrollable Form Body */}
        <div
          ref={scrollBodyRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y bg-[#0e111a]"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <form
            id="sale-modal-form"
            onSubmit={handleSubmit}
            className="p-4 sm:p-6 space-y-5 text-slate-100"
          >
          
          {/* Validation Error Banner */}
          {validationError && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 rounded-xl text-rose-700 dark:text-rose-200 text-xs font-semibold flex items-center justify-between gap-2 shadow-xs animate-in fade-in">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <span>{validationError}</span>
              </div>
              <button
                type="button"
                onClick={() => setValidationError(null)}
                className="p-1 hover:bg-rose-200 dark:hover:bg-rose-900/60 rounded-md transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}


          {/* Section 1: Quick product selection pills with cake size indicators */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                <CakeSizeIcon tipo="grande" className="w-4 h-4 text-orange-400" />
                <span>Catálogo de Tortas (Haz clic para sumar al pedido):</span>
              </label>
              <span className="text-[11px] text-amber-300 font-semibold">
                Puedes sumar Grandes y Pequeñas en el mismo pedido
              </span>
            </div>
            
            <div className="grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 gap-2">
              {catalog.map((catItem) => {
                const isGrande = catItem.tipo === 'grande' || (!catItem.tipo && (
                  catItem.nombre.toLowerCase().includes('grande') || 
                  catItem.nombre.toLowerCase().includes('entera') || 
                  catItem.nombre.toLowerCase().includes('familiar')
                ));
                const isPequena = catItem.tipo === 'pequena' || (!catItem.tipo && (catItem.nombre.toLowerCase().includes('pequeñ') || catItem.nombre.toLowerCase().includes('mini')));
                const isPorcion = catItem.tipo === 'porcion' || (!catItem.tipo && catItem.nombre.toLowerCase().includes('porci'));
                const tipoValue = catItem.tipo || (isGrande ? 'grande' : isPequena ? 'pequena' : isPorcion ? 'porcion' : 'otro');

                const existingInCart = items.find(
                  (it) => it.catalogId === catItem.id || it.nombre.trim().toUpperCase() === catItem.nombre.trim().toUpperCase()
                );
                const isInCart = Boolean(existingInCart);
                const cartQty = existingInCart ? existingInCart.cantidad : 0;

                return (
                  <div
                    key={catItem.id}
                    className={`relative p-2.5 rounded-xl border-2 text-left transition-all flex flex-col justify-between cursor-pointer group ${
                      isInCart
                        ? isGrande
                          ? 'bg-orange-600 border-orange-300 text-white font-black shadow-md ring-2 ring-orange-400/50'
                          : isPequena
                          ? 'bg-amber-500 border-amber-300 text-slate-950 font-black shadow-md ring-2 ring-amber-400/50'
                          : isPorcion
                          ? 'bg-pink-600 border-pink-300 text-white font-black shadow-md ring-2 ring-pink-400/50'
                          : 'bg-slate-800 border-slate-500 text-white font-black shadow-md ring-2 ring-slate-500/50'
                        : isGrande
                        ? 'bg-[#1a1e28] border-orange-500/35 text-orange-100 hover:border-orange-400/80 hover:bg-[#222634] shadow-2xs'
                        : isPequena
                        ? 'bg-[#1a1e28] border-amber-500/35 text-amber-100 hover:border-amber-400/80 hover:bg-[#222634] shadow-2xs'
                        : isPorcion
                        ? 'bg-[#1a1e28] border-pink-500/35 text-pink-100 hover:border-pink-400/80 hover:bg-[#222634] shadow-2xs'
                        : 'bg-[#1a1e28] border-slate-700 text-slate-100 hover:border-slate-500 hover:bg-[#222634] shadow-2xs'
                    }`}
                    onClick={() => handleAddCatalogItem(catItem)}
                  >
                    <div className="flex items-start gap-2">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                        isInCart
                          ? 'bg-white/20 text-current border-white/40 shadow-xs'
                          : isGrande
                          ? 'bg-orange-500/15 text-orange-300 border-orange-500/40 font-black'
                          : isPequena
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-black'
                          : isPorcion
                          ? 'bg-pink-500/15 text-pink-300 border-pink-500/40 font-black'
                          : 'bg-slate-800 text-slate-200 border-slate-700'
                      }`}>
                        <CakeSizeIcon tipo={tipoValue} size="sm" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className={`text-xs font-black truncate leading-tight ${
                          isInCart 
                            ? isPequena ? 'text-slate-950' : 'text-white'
                            : 'text-slate-100'
                        }`}>
                          {catItem.nombre}
                        </div>
                        <div className="flex items-center gap-1.5 mt-1">
                          <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded tracking-wide ${
                            isInCart
                              ? 'bg-black/20 text-current border border-current/25'
                              : isGrande
                              ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                              : isPequena
                              ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                              : isPorcion
                              ? 'bg-pink-500/20 text-pink-200 border border-pink-500/40'
                              : 'bg-slate-800 text-slate-200 border border-slate-600'
                          }`}>
                            {isGrande ? 'Grande' : isPequena ? 'Pequeña' : isPorcion ? 'Porción' : 'Torta'}
                          </span>
                          <span className={`text-xs font-black ${
                            isInCart 
                              ? isPequena ? 'text-slate-950' : 'text-white'
                              : isGrande
                              ? 'text-orange-200'
                              : isPequena
                              ? 'text-amber-200'
                              : isPorcion
                              ? 'text-pink-200'
                              : 'text-slate-100'
                          }`}>
                            ${catItem.precioSugeridoUSD}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Quantity indicator in catalog card */}
                    <div className={`mt-2 pt-1.5 border-t flex items-center justify-between text-[11px] ${
                      isInCart ? 'border-black/20' : 'border-white/10'
                    }`}>
                      {isInCart ? (
                        <span className="font-extrabold flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{cartQty} {cartQty === 1 ? 'unidad' : 'unidades'} añadida{cartQty > 1 ? 's' : ''}</span>
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-300 group-hover:text-amber-300 font-semibold">
                          + Toca para añadir
                        </span>
                      )}

                      {isInCart && existingInCart && (
                        <div 
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleUpdateItemQuantity(existingInCart.id, existingInCart.cantidad - 1)}
                            className="w-5 h-5 rounded bg-black/20 hover:bg-black/40 text-current flex items-center justify-center font-black cursor-pointer"
                            title="Quitar uno"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="px-1 font-black text-xs">{cartQty}</span>
                          <button
                            type="button"
                            onClick={() => handleUpdateItemQuantity(existingInCart.id, existingInCart.cantidad + 1)}
                            className="w-5 h-5 rounded bg-black/20 hover:bg-black/40 text-current flex items-center justify-center font-black cursor-pointer"
                            title="Añadir otro"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 2: Products in this Order (Interactive Cart list with quantities) */}
          <div className="p-3.5 sm:p-4 bg-[#181c26] rounded-2xl border-2 border-amber-500/30 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-700/80 pb-2.5">
              <div className="flex items-center gap-2">
                <span className="p-1 rounded-lg bg-amber-500 text-slate-950 font-bold">
                  <ShoppingBag className="w-4 h-4" />
                </span>
                <div>
                  <h4 className="text-xs font-extrabold text-white uppercase tracking-wider">
                    Productos en este Pedido ({totalCantidad} {totalCantidad === 1 ? 'unidad' : 'unidades'})
                  </h4>
                  <span className="text-[11px] text-slate-300">
                    Ajusta la cantidad de cada producto individualmente
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleAddCustomItem}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300 hover:text-amber-200 bg-[#1a1e28] hover:bg-amber-500/20 px-2.5 py-1.5 rounded-lg border border-amber-500/40 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Producto personalizado</span>
              </button>
            </div>

            {items.length === 0 ? (
              <div className="py-6 text-center text-slate-300 text-xs">
                No hay productos en el pedido. Haz clic en el catálogo arriba para añadir uno.
              </div>
            ) : (
              <div className="space-y-2">
                {items.map((it) => {
                  const isGrande = it.tipo === 'grande';
                  const isPequena = it.tipo === 'pequena';
                  const isPorcion = it.tipo === 'porcion';
                  const addOnsPerUnitBs = getItemAddOnsPerUnitBs(it);
                  const addOnsPerUnitUSD = tasaCambio > 0 ? addOnsPerUnitBs / tasaCambio : 0;
                  const itemSubtotalBs = (it.precioUnitarioBs + addOnsPerUnitBs) * it.cantidad;
                  const itemSubtotalUSD = (it.precioUnitarioUSD + addOnsPerUnitUSD) * it.cantidad;
                  const selectedAddOns = it.addOns || [];
                  const isAddOnsOpen = expandedAddOnsItemId === it.id;

                  return (
                    <div
                      key={it.id}
                      className="p-2.5 sm:p-3 bg-white dark:bg-[#12151e] rounded-xl border border-slate-200 dark:border-slate-700/80 flex flex-col gap-2.5 shadow-2xs"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        {/* Product Name & Cake Type Badge */}
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                            isGrande
                              ? 'bg-orange-100 text-orange-950 border-orange-300 dark:bg-orange-950/80 dark:text-orange-200 dark:border-orange-800'
                              : isPequena
                              ? 'bg-amber-100 text-amber-950 border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-800'
                              : isPorcion
                              ? 'bg-pink-100 text-pink-950 border-pink-300 dark:bg-pink-950/80 dark:text-pink-200 dark:border-pink-800'
                              : 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200'
                          }`}>
                            <CakeSizeIcon tipo={it.tipo || 'otro'} size="sm" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <input
                              type="text"
                              value={it.nombre}
                              onChange={(e) => {
                                const val = e.target.value;
                                setItems((prev) =>
                                  prev.map((item) => (item.id === it.id ? { ...item, nombre: val } : item))
                                );
                              }}
                              className="w-full text-xs font-bold text-slate-900 dark:text-white bg-transparent border-b border-dashed border-slate-300 dark:border-slate-700 focus:border-amber-500 focus:outline-hidden"
                            />
                            <div className="text-[10px] text-slate-600 dark:text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-slate-700 dark:text-slate-300">Precio unitario:</span>
                              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded-md border border-slate-300 dark:border-slate-600">
                                <span className="font-black text-emerald-600 dark:text-emerald-400 text-xs">$</span>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={it.precioUnitarioUSD}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value);
                                    handleUpdateItemUSD(it.id, isNaN(val) ? 0 : val);
                                  }}
                                  onFocus={(e) => e.target.select()}
                                  className="w-14 text-center font-extrabold text-slate-900 dark:text-white bg-transparent focus:outline-hidden text-xs"
                                />
                                <span className="text-[10px] font-bold text-slate-500">USD</span>
                              </div>
                              <span className="text-slate-500 dark:text-slate-400 font-medium">({formatBs(it.precioUnitarioBs)})</span>
                            </div>
                          </div>
                        </div>

                        {/* Quantity selector with -, input, + */}
                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
                            <button
                              type="button"
                              onClick={() => handleUpdateItemQuantity(it.id, it.cantidad - 1)}
                              className="w-7 h-7 rounded-lg bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200 hover:bg-rose-500 hover:text-white flex items-center justify-center font-black transition-colors shadow-2xs cursor-pointer"
                              title="Restar 1 unidad"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min="1"
                              value={it.cantidad}
                              onChange={(e) => handleUpdateItemQuantity(it.id, Math.max(1, parseInt(e.target.value, 10) || 1))}
                              className="w-12 text-center text-xs font-black text-slate-950 dark:text-white bg-transparent focus:outline-hidden"
                            />
                            <button
                              type="button"
                              onClick={() => handleUpdateItemQuantity(it.id, it.cantidad + 1)}
                              className="w-7 h-7 rounded-lg bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200 hover:bg-amber-500 hover:text-white flex items-center justify-center font-black transition-colors shadow-2xs cursor-pointer"
                              title="Sumar 1 unidad"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Line subtotal */}
                          <div className="text-right min-w-0 sm:min-w-[115px]">
                            <div className="text-xs font-black text-slate-900 dark:text-white">
                              {formatBs(itemSubtotalBs)}
                            </div>
                            <div className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold">
                              ≈ {formatUSD(itemSubtotalUSD)}
                            </div>
                            {selectedAddOns.length > 0 && (
                              <div className="text-[9px] text-purple-400 font-semibold">
                                +{selectedAddOns.length} {selectedAddOns.length === 1 ? 'adicional' : 'adicionales'}
                              </div>
                            )}
                          </div>

                          {/* Trash Button */}
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(it.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer"
                            title="Eliminar producto del pedido"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* AddOns Toolbar & Selected Chips */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 flex-1">
                          {selectedAddOns.length > 0 ? (
                            selectedAddOns.map((sel) => {
                              const selUSD = tasaCambio > 0 ? sel.precioBs / tasaCambio : 0;
                              return (
                                <span
                                  key={sel.id}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30"
                                >
                                  <span>+ {sel.nombre} ({formatUSD(selUSD)})</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const found = addOns.find((a) => a.id === sel.id) || {
                                        id: sel.id,
                                        nombre: sel.nombre,
                                        fuente: 'receta' as const,
                                        refId: '',
                                        costoPorcionBs: sel.costoBs,
                                        precioVentaBs: sel.precioBs,
                                        activo: true,
                                      };
                                      handleToggleItemAddOn(it.id, found);
                                    }}
                                    className="hover:text-rose-300 ml-0.5 cursor-pointer"
                                    title={`Quitar ${sel.nombre}`}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              );
                            })
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">
                              Sin adicionales
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setExpandedAddOnsItemId(isAddOnsOpen ? null : it.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer shrink-0 ${
                            isAddOnsOpen || selectedAddOns.length > 0
                              ? 'bg-purple-500/20 text-purple-200 border-purple-500/50 hover:bg-purple-500/30'
                              : 'bg-[#1a1e28] text-purple-300 border-purple-500/30 hover:border-purple-400'
                          }`}
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>
                            + Adicionales{selectedAddOns.length > 0 ? ` (${selectedAddOns.length})` : ''}
                          </span>
                          {isAddOnsOpen ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>

                      {/* Expandable Active AddOns Checkboxes */}
                      {isAddOnsOpen && (
                        <div className="p-2.5 rounded-xl bg-[#0e111a] border border-purple-500/30 space-y-1.5">
                          <div className="text-[10px] font-bold text-purple-300 uppercase tracking-wider flex items-center justify-between">
                            <span>Selecciona los adicionales para este producto:</span>
                            <button
                              type="button"
                              onClick={() => setExpandedAddOnsItemId(null)}
                              className="text-slate-400 hover:text-white text-[10px] cursor-pointer"
                            >
                              Listo
                            </button>
                          </div>

                          {activeAddOns.length === 0 ? (
                            <div className="text-[11px] text-slate-400 py-1.5">
                              No hay adicionales activos. Créalos o actívalos en Catálogo y Productos → Adicionales.
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {activeAddOns.map((addon) => {
                                const isChecked = selectedAddOns.some((s) => s.id === addon.id);
                                const addonUSD = tasaCambio > 0 ? addon.precioVentaBs / tasaCambio : 0;

                                return (
                                  <label
                                    key={addon.id}
                                    className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-all ${
                                      isChecked
                                        ? 'bg-purple-500/20 border-purple-400 text-white font-bold'
                                        : 'bg-[#151821] border-slate-700/70 text-slate-300 hover:border-purple-500/50'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={isChecked}
                                        onChange={() => handleToggleItemAddOn(it.id, addon)}
                                        className="sr-only"
                                      />
                                      <span
                                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                                          isChecked
                                            ? 'bg-purple-500 border-purple-400 text-white'
                                            : 'bg-[#0b0d14] border-slate-600 text-transparent'
                                        }`}
                                      >
                                        <Check className="w-3 h-3 stroke-[3]" />
                                      </span>
                                      <span className="truncate">{addon.nombre}</span>
                                    </div>
                                    <span className="shrink-0 text-[11px] font-bold text-amber-300">
                                      +{formatUSD(addonUSD)}
                                      <span className="text-[10px] text-slate-400 font-normal ml-1">
                                        ({formatBs(addon.precioVentaBs)})
                                      </span>
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Summary description and editable product name for table */}
            <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700/80 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex-1">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <span>Nombre / Resumen del Producto en el Registro:</span>
                      {isNameManuallyEdited && (
                        <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-700">
                          Personalizado
                        </span>
                      )}
                    </label>
                    {isNameManuallyEdited && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsNameManuallyEdited(false);
                          setCustomProductSummaryName('');
                        }}
                        className="text-[10px] text-amber-700 dark:text-amber-400 hover:underline font-bold cursor-pointer flex items-center gap-1"
                        title="Restablecer al nombre automático generado por los productos del pedido"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restablecer a automático
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    autoComplete="off"
                    value={effectiveNombreProducto}
                    onChange={(e) => {
                      setCustomProductSummaryName(e.target.value);
                      setIsNameManuallyEdited(true);
                    }}
                    placeholder="Escribe o selecciona productos del catálogo..."
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-slate-700 rounded-lg font-semibold text-slate-900 dark:text-slate-100 shadow-2xs focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 tracking-wide"
                  />
                </div>
                <div className="text-left sm:text-right shrink-0 pt-1 sm:pt-4">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">Subtotal productos:</div>
                  <div className="font-semibold text-amber-700 dark:text-amber-400 text-xs">
                    {formatBs(itemsSubtotalBs)} ({formatUSD(itemsSubtotalUSD)})
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: General Sale Information (Client, Phone, Date) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            
            {/* Fecha */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Fecha de la Venta *
                </label>
                <span className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">
                  Auto-consulta tasa de ese día
                </span>
              </div>
              <input
                type="date"
                required
                value={fecha}
                onChange={(e) => handleFechaChange(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 font-semibold text-slate-900 dark:text-slate-100 shadow-2xs"
              />
            </div>

            {/* Nombre del Cliente */}
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1">
                Nombre del Cliente *
              </label>
              <input
                type="text"
                required
                autoComplete="off"
                placeholder="Ej. Cliente 1, Cliente 2..."
                value={cliente}
                onChange={(e) => {
                  setCliente(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                className="w-full px-3 py-2 text-xs bg-[#0f121a] border border-slate-700 rounded-lg focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 uppercase font-semibold text-slate-100 shadow-2xs"
              />
            </div>

            {/* Teléfono / Celular del Cliente */}
            <div>
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Teléfono / Celular del Cliente</span>
                </span>
                <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium">WhatsApp / Llamadas</span>
              </label>
              <input
                type="tel"
                autoComplete="off"
                placeholder="Ej. 0414-1234567, 0424-9876543..."
                value={telefonoCliente}
                onChange={(e) => setTelefonoCliente(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 font-semibold text-slate-900 dark:text-slate-100 shadow-2xs"
              />
            </div>

            {/* Descripción / Notas */}
            <div>
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1">
                Descripción / Detalles del Pedido
              </label>
              <input
                type="text"
                autoComplete="off"
                placeholder="Escribe la descripción o detalles opcionales..."
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 font-normal text-slate-800 dark:text-slate-200 shadow-2xs"
              />
            </div>

          </div>

          {/* Section 4: Delivery Options */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">¿Fue con Delivery?</span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Indica si el pedido incluye servicio de entrega a domicilio</p>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={delivery}
                  onChange={(e) => setDelivery(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-slate-200 dark:bg-slate-700 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
              </label>
            </div>

            {delivery && (
              <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700 flex items-center justify-between gap-3">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Costo adicional de Delivery (Bs.):</label>
                <input
                  type="number"
                  min="0"
                  value={deliveryCosto}
                  onChange={(e) => setDeliveryCosto(parseFloat(e.target.value) || 0)}
                  className="w-32 px-2.5 py-1 text-xs bg-white dark:bg-[#0f121a] border border-slate-300 dark:border-slate-700 rounded-md font-bold text-right text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {/* Section 5: Prices and Exchange Rates & Total Highlight */}
          <div className="p-4 bg-amber-500/10 dark:bg-[#1a1714] rounded-xl border-2 border-amber-500/40 space-y-3.5 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-500/20 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold">
                  <Calculator className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 block leading-tight">
                    Tasa Oficial Euro BCV (dolarvzla.com)
                  </span>
                  <span className="text-[10px] text-slate-600 dark:text-slate-400 font-medium">
                    Conversión automática entre Bolívares y Dólares
                  </span>
                </div>
              </div>
              
              {/* DolarVZLA live status pill & reload button */}
              <div className="flex items-center gap-1.5">
                <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border shadow-2xs ${
                  tasaApiSuccess 
                    ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-950 dark:text-emerald-200 border-emerald-400 dark:border-emerald-600' 
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                }`}>
                  {isFetchingTasa ? (
                    <>
                      <RefreshCw className="w-3 h-3 text-amber-700 animate-spin" />
                      <span className="text-amber-900 dark:text-amber-300">Consultando tasa oficial...</span>
                    </>
                  ) : (
                    <>
                      <Globe className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      <span>{tasaApiInfo || `Tasa: ${tasaCambio} Bs.`}</span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => loadTasaFromDolarVzla(fecha)}
                  disabled={isFetchingTasa}
                  className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-600 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors shadow-2xs cursor-pointer active:scale-95"
                  title="Volver a consultar tasa oficial de dolarvzla.com para esta fecha"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isFetchingTasa ? 'animate-spin text-amber-700' : 'text-amber-800 dark:text-amber-300'}`} />
                </button>
              </div>
            </div>

            {/* Conversión Bidireccional: Dólares, Tasa y Bolívares Exactos */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              
              {/* 1. Total Pedido en Dólares ($ USD) Editable */}
              <div className="bg-[#151821] p-2.5 rounded-xl border border-emerald-600/50 shadow-2xs">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-200">
                    Total Dólares ($ USD) *
                  </label>
                  <span className="text-[11px] font-medium bg-emerald-950 text-emerald-300 px-1.5 py-0.5 rounded border border-emerald-800">
                    Editable
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-400">$</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={manualTotalUSDInput !== null ? manualTotalUSDInput : (totalVentaUSD > 0 ? totalVentaUSD : '')}
                    onChange={(e) => handleManualTotalUSDChange(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    className="w-full pl-6 pr-2.5 py-1.5 text-xs bg-[#0f121a] border border-slate-700 rounded-lg font-bold text-emerald-300 text-right focus:bg-[#0f121a] focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
                <div className="text-[11px] text-slate-300 mt-1 truncate">
                  Base en divisas
                </div>
              </div>

              {/* 2. Tasa de Cambio Oficial (Bs./$) Editable */}
              <div className="bg-[#151821] p-2.5 rounded-xl border border-amber-600/50 shadow-2xs">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-200">
                    Tasa de Cambio (Bs./$) *
                  </label>
                  <span className="text-[11px] font-medium bg-amber-950 text-amber-300 px-1.5 py-0.5 rounded border border-amber-800">
                    Calcula Bs.
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  value={tasaInput}
                  onChange={(e) => handleTasaInputChange(e.target.value)}
                  onFocus={(e) => e.target.select()}
                  className="w-full px-2.5 py-1.5 text-xs bg-[#0f121a] border border-slate-700 rounded-lg font-bold text-slate-100 text-right focus:bg-[#0f121a] focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                />
                <div className="text-[11px] text-slate-300 mt-1 truncate">
                  Al cambiar, recalcula total en Bs.
                </div>
              </div>

              {/* 3. Bolívares Exactos Transferidos (Bs.) Editable */}
              <div className="bg-[#151821] p-2.5 rounded-xl border border-indigo-600/50 shadow-2xs">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-200">
                    Bolívares Transferidos (Bs.) *
                  </label>
                  <span className="text-[11px] font-medium bg-indigo-950 text-indigo-300 px-1.5 py-0.5 rounded border border-indigo-800">
                    Auto-ajusta tasa
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-indigo-400">Bs.</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="0.00"
                    value={manualTotalBsInput !== null ? manualTotalBsInput : (totalVentaBs > 0 ? totalVentaBs : '')}
                    onChange={(e) => handleManualTotalBsChange(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0f121a] border border-slate-700 rounded-lg font-bold text-indigo-300 text-right focus:bg-[#0f121a] focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
                <div className="text-[11px] text-slate-300 mt-1 truncate">
                  Al escribir Bs., ajusta la tasa
                </div>
              </div>
            </div>

            {/* Total Highlight */}
            <div className="p-3.5 bg-slate-950 text-white rounded-xl border border-amber-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-md">
              <div>
                <span className="text-xs font-semibold text-amber-300 block">
                  Total del Pedido ({totalCantidad} {totalCantidad === 1 ? 'unidad' : 'unidades'}):
                </span>
                <span className="text-[11px] text-slate-300 font-normal">
                  {delivery ? `Incluye +${formatBs(deliveryCosto)} de delivery` : 'Entrega directa en tienda/taller'}
                </span>
              </div>
              <div className="text-left sm:text-right">
                <span className="text-xl font-bold text-amber-400">{formatBs(totalVentaBs)}</span>
                <span className="text-xs font-semibold text-slate-100 ml-2 bg-slate-800/90 px-2.5 py-1 rounded-lg border border-slate-700 inline-block shadow-2xs">
                  ≈ {formatUSD(totalVentaUSD)}
                </span>
              </div>
            </div>

            {/* Método de Pago (Compacto) */}
            <div className="pt-2.5 border-t border-[#292f42] space-y-2">
              <div className="flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-amber-400" />
                <label className="text-[11px] font-bold text-slate-200 uppercase tracking-wider">
                  Método de Pago
                </label>
              </div>

              {/* Selector compacto en 3 columnas */}
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'pagomovil', label: 'Pago Móvil', icon: Smartphone },
                  { id: 'efectivo_usd', label: 'Efectivo $', icon: Banknote },
                  { id: 'mixto', label: 'Mixto', icon: Calculator },
                ].map((m) => {
                  const isSelected = metodoPago === m.id;
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMetodoPago(m.id)}
                      className={`px-2 sm:px-2.5 py-2 rounded-lg border text-[11px] sm:text-xs transition-all flex items-center justify-center gap-1 cursor-pointer min-w-0 ${
                        isSelected
                          ? 'bg-amber-500/20 border-amber-500 text-amber-200 ring-1 ring-amber-500/40 font-bold'
                          : 'bg-[#1c202c] border-[#2d3448] text-slate-200 hover:border-slate-500 font-semibold'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-amber-300' : 'text-slate-300'}`} />
                      <span className="truncate">{m.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Efectivo $ USD (Compacto) */}
              {metodoPago === 'efectivo_usd' && (
                <div className="p-2.5 bg-emerald-950/35 rounded-xl border border-emerald-800/60 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-32 shrink-0">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-black text-emerald-400">$</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder={`Recibe (${totalVentaUSD.toFixed(2)})`}
                        value={pagoConUSD}
                        onChange={(e) => {
                          setPagoConUSD(e.target.value === '' ? '' : Number(e.target.value));
                        }}
                        onFocus={(e) => e.target.select()}
                        className="w-full pl-6 pr-2 py-1.5 bg-[#0f121a] border border-emerald-700 text-white rounded-lg text-xs font-bold focus:ring-2 focus:ring-emerald-500 outline-none"
                        title="Monto del billete con que paga el cliente"
                      />
                    </div>

                    <div className="flex items-center gap-1 flex-wrap flex-1">
                      <button
                        type="button"
                        onClick={() => setPagoConUSD(totalVentaUSD)}
                        className="px-2 py-1 bg-emerald-900/60 hover:bg-emerald-800 text-emerald-200 rounded-md text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        Exacto
                      </button>
                      {[5, 10, 20, 50, 100].map((billete) => (
                        <button
                          key={billete}
                          type="button"
                          onClick={() => setPagoConUSD(billete)}
                          className="px-2 py-1 bg-emerald-950/80 hover:bg-emerald-900 text-emerald-200 border border-emerald-700/60 rounded-md text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          ${billete}
                        </button>
                      ))}
                    </div>
                  </div>

                  {Number(pagoConUSD) > totalVentaUSD && (
                    <div className="pt-2 border-t border-emerald-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <Coins className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="font-bold text-slate-100">
                          Vuelto: ${(Number(pagoConUSD) - totalVentaUSD).toFixed(2)}
                        </span>
                        <span className="text-[11px] text-slate-300">
                          ({formatBs((Number(pagoConUSD) - totalVentaUSD) * tasaCambio)})
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setTipoVuelto('usd')}
                          className={`px-2 py-1 rounded-md text-[11px] font-bold border transition-colors cursor-pointer ${
                            tipoVuelto === 'usd'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-[#0f121a] text-slate-200 border-slate-700'
                          }`}
                        >
                          En $
                        </button>
                        <button
                          type="button"
                          onClick={() => setTipoVuelto('bs')}
                          className={`px-2 py-1 rounded-md text-[11px] font-bold border transition-colors cursor-pointer ${
                            tipoVuelto === 'bs'
                              ? 'bg-amber-500 text-slate-950 border-amber-500'
                              : 'bg-[#0f121a] text-slate-200 border-slate-700'
                          }`}
                        >
                          En Bs.
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Mixto (Compacto) */}
              {metodoPago === 'mixto' && (
                <div className="p-2.5 bg-amber-950/35 rounded-xl border border-amber-800/60 grid grid-cols-2 gap-2">
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-emerald-400">$</span>
                    <input
                      type="number"
                      step="any"
                      placeholder="Efectivo USD"
                      value={montoEfectivoUSD}
                      onChange={(e) => setMontoEfectivoUSD(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full pl-6 pr-2.5 py-1.5 text-xs bg-[#0f121a] border border-amber-700 text-white rounded-lg font-bold outline-none"
                    />
                  </div>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-indigo-400">Bs.</span>
                    <input
                      type="number"
                      step="any"
                      placeholder="Pago Móvil Bs."
                      value={montoDigitalBs}
                      onChange={(e) => setMontoDigitalBs(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0f121a] border border-amber-700 text-white rounded-lg font-bold outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Referencia opcional */}
              <input
                type="text"
                placeholder="Referencia o nota de pago (opcional, ej. Ref: 4821)"
                value={notasPago}
                onChange={(e) => setNotasPago(e.target.value)}
                className="w-full px-3 py-1.5 bg-[#0f121a] border border-slate-700 rounded-lg text-xs text-slate-100 placeholder-slate-400 outline-none focus:ring-1 focus:ring-amber-500"
              />
            </div>
          </div>

          {/* Delete Confirmation Step (inside modal if triggered) */}
          {showDeleteConfirm && initialSale && onDelete && (
            <div className="p-4 bg-rose-950/50 border-2 border-rose-700 rounded-xl space-y-2 animate-in fade-in">
              <div className="flex items-center gap-2 text-rose-300 font-bold text-xs">
                <AlertTriangle className="w-4 h-4" />
                <span>¿Estás seguro de que deseas eliminar este registro de venta?</span>
              </div>
              <p className="text-[11px] text-rose-300">
                Esta acción es permanente y no se podrá deshacer.
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(false)}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-800 text-slate-200 rounded-lg border border-slate-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDelete(initialSale.id);
                    onClose();
                  }}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-xs flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Sí, Eliminar Venta</span>
                </button>
              </div>
            </div>
          )}

          </form>
        </div>

        {/* Fixed Modal Footer Buttons (Always visible at bottom) */}
        <div className="shrink-0 px-4 sm:px-6 py-3.5 bg-[#151821] border-t border-[#292f42] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {initialSale && !showDeleteConfirm && (
              <button
                type="button"
                onClick={() => setShowReceipt(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-amber-950/70 text-amber-300 hover:bg-amber-900/60 rounded-lg transition-colors border border-amber-700/60 cursor-pointer shadow-2xs"
                title="Ver y compartir mini recibo / factura de esta venta"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Ver Recibo</span>
              </button>
            )}

            {initialSale && onDelete && !showDeleteConfirm && (
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-950/40 rounded-lg transition-colors border border-rose-900/50 cursor-pointer"
                title="Eliminar este registro de venta"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Eliminar Venta</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="sale-modal-form"
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-lg shadow-sm transition-all cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{initialSale ? 'Guardar Cambios' : 'Registrar Venta'}</span>
            </button>
          </div>
        </div>

        {/* Modal de Mini Recibo si se solicita ver desde la edición */}
        {showReceipt && initialSale && (
          <ReceiptModal
            isOpen={showReceipt}
            onClose={() => setShowReceipt(false)}
            sale={initialSale}
            tasaRefFallback={tasaCambio || defaultTasa}
          />
        )}
      </motion.div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
