import { Sale } from '../types.js';

export function escapeTelegramHtml(text: string): string {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatSalePaymentMethodLabel(metodoPago?: string): string {
  const m = (metodoPago || '').toLowerCase().trim();
  if (m === 'pagomovil') return 'Pago Móvil';
  if (m === 'efectivo_usd') return 'Efectivo USD ($)';
  if (m === 'efectivo_bs') return 'Efectivo Bs.';
  if (m === 'zelle') return 'Zelle';
  if (m === 'transferencia') return 'Transferencia';
  if (m === 'binance') return 'Binance / USDT';
  if (m === 'por_definir' || m === 'fiado' || m === 'credito') return 'Por definir / Fiado';
  return metodoPago ? metodoPago.charAt(0).toUpperCase() + metodoPago.slice(1) : 'Pago Móvil';
}

function buildSaleItemsAndTotalsLines(sale: Sale, tasaCalculada?: boolean): {
  itemsText: string;
  totalUSD: string;
  totalBs: string;
  entrega: string;
  clienteNombre: string;
  descripcionText: string;
  tasaNota: string;
} {
  const rate = sale.tasaCambio > 0 ? sale.tasaCambio : 865;
  const itemsText =
    sale.items && sale.items.length > 0
      ? sale.items
          .map((it) => {
            const qty = it.cantidad || 1;
            const baseUSD = (it.precioUnitarioUSD || 0) * qty;
            const mainLine = `• <b>${qty}x ${escapeTelegramHtml(it.nombre)}</b> ($${baseUSD.toFixed(2)} USD)`;
            if (it.addOns && it.addOns.length > 0) {
              const addOnLines = it.addOns.map((addon) => {
                const addonBs = (addon.precioBs || 0) * qty;
                const addonUSD = rate > 0 ? addonBs / rate : 0;
                const addonBsStr = addonBs.toLocaleString('es-VE', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                });
                return `   ↳ + ${qty > 1 ? `${qty}x ` : ''}<i>${escapeTelegramHtml(addon.nombre)}</i>: <b>$${addonUSD.toFixed(2)} USD</b> (${addonBsStr} Bs.)`;
              });
              return `${mainLine}\n${addOnLines.join('\n')}`;
            }
            return mainLine;
          })
          .join('\n')
      : `• <b>${escapeTelegramHtml(sale.nombreProducto)}</b>`;

  const totalUSD = (sale.totalVentaUSD || 0).toFixed(2);
  const totalBs = (sale.totalVenta || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 });
  const entrega = sale.delivery ? '🛵 Con Delivery' : '🏪 Retiro en tienda';
  const clienteNombre = escapeTelegramHtml(
    sale.cliente && sale.cliente.trim() ? sale.cliente.trim() : 'Cliente General'
  );
  const descripcionText =
    sale.descripcion && sale.descripcion.trim()
      ? `\n📝 <b>Detalle:</b> ${escapeTelegramHtml(sale.descripcion.trim())}`
      : '';

  const tasaTexto = (sale.tasaCambio || 865).toLocaleString('es-VE', { minimumFractionDigits: 2 });
  const tasaNota = tasaCalculada
    ? `📈 <b>Tasa de la venta:</b> ${tasaTexto} Bs/USD <i>(Calculada automáticamente)</i>`
    : `📈 <b>Tasa aplicada:</b> ${tasaTexto} Bs/USD`;

  return {
    itemsText,
    totalUSD,
    totalBs,
    entrega,
    clienteNombre,
    descripcionText,
    tasaNota,
  };
}

/**
 * Builds the inline keyboard with "Ejecutar venta" and "Cancelar venta" buttons
 */
export function buildSaleDraftKeyboard(draftId: string): {
  inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
} {
  return {
    inline_keyboard: [
      [
        { text: '✅ Ejecutar venta', callback_data: `sc:${draftId}` },
        { text: '❌ Cancelar venta', callback_data: `sx:${draftId}` },
      ],
    ],
  };
}

/**
 * Builds a preview receipt in HTML before committing a Telegram sale to Firestore
 */
export function formatTelegramSaleDraftPreviewHtml(sale: Sale, tasaCalculada?: boolean): string {
  const {
    itemsText,
    totalUSD,
    totalBs,
    entrega,
    clienteNombre,
    descripcionText,
    tasaNota,
  } = buildSaleItemsAndTotalsLines(sale, tasaCalculada);
  const metodoPagoLabel = escapeTelegramHtml(formatSalePaymentMethodLabel(sale.metodoPago));

  return `📝 <b>Vista Previa de Venta (Pendiente de Confirmar)</b>

👤 <b>Cliente:</b> ${clienteNombre}
📦 <b>Producto:</b>
${itemsText}${descripcionText}

💵 <b>Total USD:</b> $${totalUSD} USD
🇻🇪 <b>Total Bs.:</b> ${totalBs} Bs.
💳 <b>Método de pago:</b> ${metodoPagoLabel}
${tasaNota}
📍 <b>Modalidad:</b> ${entrega}
📅 <b>Fecha:</b> ${escapeTelegramHtml(sale.fecha || '')}

👆 <i>Revisa que los datos estén correctos. Toca <b>Ejecutar venta</b> para registrarla o <b>Cancelar venta</b> para descartarla.</i>`;
}

/**
 * Builds a friendly receipt confirmation in HTML for Telegram
 */
export function formatTelegramConfirmation(sale: Sale, tasaCalculada?: boolean): string {
  const {
    itemsText,
    totalUSD,
    totalBs,
    entrega,
    clienteNombre,
    descripcionText,
    tasaNota,
  } = buildSaleItemsAndTotalsLines(sale, tasaCalculada);

  return `🎂 <b>¡Pedido Registrado con Éxito en Canelia!</b>

👤 <b>Cliente:</b> ${clienteNombre}
📦 <b>Producto:</b>
${itemsText}${descripcionText}

💵 <b>Total USD:</b> $${totalUSD} USD
🇻🇪 <b>Total Bs.:</b> ${totalBs} Bs.
${tasaNota}
📍 <b>Modalidad:</b> ${entrega}
📅 <b>Fecha:</b> ${escapeTelegramHtml(sale.fecha || '')}

✨ <i>Registrado y sincronizado en tiempo real en tu aplicación Canelia (PC y Celular).</i>`;
}

