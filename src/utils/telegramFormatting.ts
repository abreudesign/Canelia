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
  const itemsText = (sale.items && sale.items.length > 0)
    ? sale.items.map((it) => `• <b>${it.cantidad || 1}x ${escapeTelegramHtml(it.nombre)}</b> ($${(it.precioUnitarioUSD * (it.cantidad || 1)).toFixed(2)} USD)`).join('\n')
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

