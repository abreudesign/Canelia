import { Sale } from '../types.js';

export function escapeTelegramHtml(text: string): string {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Builds a friendly receipt confirmation in HTML for Telegram
 */
export function formatTelegramConfirmation(sale: Sale, tasaCalculada?: boolean): string {
  const rate = sale.tasaCambio > 0 ? sale.tasaCambio : 865;
  const itemsText = (sale.items && sale.items.length > 0)
    ? sale.items.map((it) => {
        const qty = it.cantidad || 1;
        const baseUSD = (it.precioUnitarioUSD || 0) * qty;
        const mainLine = `• <b>${qty}x ${escapeTelegramHtml(it.nombre)}</b> ($${baseUSD.toFixed(2)} USD)`;
        if (it.addOns && it.addOns.length > 0) {
          const addOnLines = it.addOns.map((addon) => {
            const addonBs = (addon.precioBs || 0) * qty;
            const addonUSD = rate > 0 ? addonBs / rate : 0;
            const addonBsStr = addonBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            return `   ↳ + ${qty > 1 ? `${qty}x ` : ''}<i>${escapeTelegramHtml(addon.nombre)}</i>: <b>$${addonUSD.toFixed(2)} USD</b> (${addonBsStr} Bs.)`;
          });
          return `${mainLine}\n${addOnLines.join('\n')}`;
        }
        return mainLine;
      }).join('\n')
    : `• <b>${escapeTelegramHtml(sale.nombreProducto)}</b>`;

  const totalUSD = (sale.totalVentaUSD || 0).toFixed(2);
  const totalBs = (sale.totalVenta || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 });
  const entrega = sale.delivery ? '🛵 Con Delivery' : '🏪 Retiro en tienda';
  const clienteNombre = escapeTelegramHtml(
    sale.cliente && sale.cliente.trim() ? sale.cliente.trim() : 'Cliente General'
  );
  const descripcionText = sale.descripcion && sale.descripcion.trim()
    ? `\n📝 <b>Detalle:</b> ${escapeTelegramHtml(sale.descripcion.trim())}`
    : '';

  const tasaTexto = (sale.tasaCambio || 865).toLocaleString('es-VE', { minimumFractionDigits: 2 });
  const tasaNota = tasaCalculada
    ? `📈 <b>Tasa de la venta:</b> ${tasaTexto} Bs/USD <i>(Calculada automáticamente)</i>`
    : `📈 <b>Tasa aplicada:</b> ${tasaTexto} Bs/USD`;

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

