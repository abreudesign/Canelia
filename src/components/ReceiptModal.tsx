import React, { useRef, useState } from 'react';
import { 
  X, 
  Printer, 
  Download, 
  Share2, 
  Copy, 
  Check, 
  Phone, 
  Instagram, 
  Receipt,
  Image as ImageIcon
} from 'lucide-react';
import { toPng, toBlob } from 'html-to-image';
import { Sale } from '../types';
import { formatBs, formatUSD, getCaracasTodayDate } from '../utils/calculations';
import { CANELIA_LOGO_DATA_URL } from '../utils/logoBase64';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  sale: Sale | null;
  tasaRefFallback?: number;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  isOpen,
  onClose,
  sale,
  tasaRefFallback = 120,
}) => {
  const receiptRef = useRef<HTMLDivElement>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isCopyingImage, setIsCopyingImage] = useState(false);
  const [copiedImageSuccess, setCopiedImageSuccess] = useState(false);
  const [copied, setCopied] = useState(false);
  const [whatsappPhoneInput, setWhatsappPhoneInput] = useState<string>('');
  const [showPhonePrompt, setShowPhonePrompt] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const { titleId, dialogProps } = useModalAccessibility({
    isOpen: Boolean(isOpen && sale),
    onClose,
  });

  if (!isOpen || !sale) return null;

  // Extract clean details
  const clienteName = sale?.cliente?.trim() || 'CLIENTE GENERAL';
  const clientePhone = sale?.telefonoCliente?.trim() || '';
  const saleRate = sale?.tasaCambio && sale.tasaCambio > 0 ? sale.tasaCambio : tasaRefFallback;
  
  // Format receipt number: e.g. CAN-00125
  const rawIdNum = (sale?.id || '').replace(/[^0-9]/g, '');
  const receiptNumber = `CAN-${rawIdNum.slice(-5).padStart(5, '0') || '00101'}`;

  // Format date and time
  const saleDate = sale.fecha || getCaracasTodayDate();
  const formattedDate = (() => {
    try {
      const [y, m, d] = saleDate.split('-');
      return `${d}/${m}/${y}`;
    } catch {
      return saleDate;
    }
  })();

  const saleTime = sale.createdAt 
    ? new Date(sale.createdAt).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true })
    : '12:00 PM';

  // Compute items list
  const hasMultipleItems = Boolean(sale.items && sale.items.length > 0);
  const itemsToDisplay = hasMultipleItems
    ? (sale.items || [])
    : [
        {
          id: 'single-item',
          nombre: sale.nombreProducto || 'Torta / Postre Especial',
          cantidad: sale.cantidad || 1,
          precioUnitarioUSD: sale.totalVentaUSD / Math.max(1, sale.cantidad || 1),
          precioUnitarioBs: sale.totalVenta / Math.max(1, sale.cantidad || 1),
          subtotalBs: sale.totalVenta,
        },
      ];

  // Delivery handling
  const deliveryUSD = sale.delivery && sale.deliveryCosto 
    ? (saleRate > 0 ? sale.deliveryCosto / saleRate : 0) 
    : 0;
  const deliveryBs = sale.delivery && sale.deliveryCosto ? sale.deliveryCosto : 0;

  // Totals
  const totalUSD = sale.totalVentaUSD || (saleRate > 0 ? sale.totalVenta / saleRate : 0);
  const totalBs = sale.totalVenta || (totalUSD * saleRate);

  // Generate WhatsApp pre-formatted receipt message
  const getWhatsAppMessage = () => {
    let msg = `🧾 *RECIBO DE VENTA - CANELIA*\n`;
    msg += `*N°:* #${receiptNumber}\n`;
    msg += `*Fecha:* ${formattedDate} ${saleTime}\n`;
    msg += `*Cliente:* ${clienteName}\n`;
    msg += `----------------------------------\n`;
    msg += `🍰 *DETALLE DEL PEDIDO:*\n`;

    itemsToDisplay.forEach((it) => {
      const qty = it.cantidad || 1;
      const itemBaseUSD = (it.precioUnitarioUSD || 0) * qty;
      const itemBaseBs = it.precioUnitarioBs ? it.precioUnitarioBs * qty : itemBaseUSD * saleRate;
      msg += `• *${qty}x* ${it.nombre}\n`;
      msg += `   ↳ $${itemBaseUSD.toFixed(2)} USD (${formatBs(itemBaseBs)})\n`;

      if ('addOns' in it && it.addOns && it.addOns.length > 0) {
        it.addOns.forEach((addon) => {
          const addonBs = (addon.precioBs || 0) * qty;
          const addonUSD = saleRate > 0 ? addonBs / saleRate : 0;
          msg += `   + ${qty > 1 ? `${qty}x ` : ''}${addon.nombre}: $${addonUSD.toFixed(2)} USD (${formatBs(addonBs)})\n`;
        });
      }
    });

    if (sale.delivery && deliveryBs > 0) {
      msg += `• *1x* Servicio de Delivery\n`;
      msg += `   ↳ $${deliveryUSD.toFixed(2)} USD (${formatBs(deliveryBs)})\n`;
    }

    if (sale.descripcion) {
      msg += `📝 *Nota:* ${sale.descripcion}\n`;
    }

    msg += `----------------------------------\n`;
    msg += `💰 *TOTAL A PAGAR:*\n`;
    msg += `💵 *USD:* $${totalUSD.toFixed(2)}\n`;
    msg += `🇻🇪 *Bs.:* ${formatBs(totalBs)}\n`;

    if (sale.metodoPago) {
      msg += `💳 *Método de Pago:* ${sale.metodoPago.toUpperCase()}\n`;
    }

    msg += `----------------------------------\n`;
    msg += `🧁 *Canelia - Repostería Artesanal*\n`;
    msg += `✨ *¡Gracias por tu compra y espero que te guste mucho!*\n`;
    msg += `💌 *Cualquier observación que tengas, escríbela en nuestro Instagram o WhatsApp*\n`;
    msg += `📱 *WhatsApp:* 0424-3220139\n`;
    msg += `📸 *Instagram:* @canelia.ve\n`;

    return msg;
  };

  // Handle WhatsApp action
  const handleSendWhatsApp = (targetPhone?: string) => {
    const rawPhone = targetPhone || clientePhone || whatsappPhoneInput;
    const cleanPhone = rawPhone.replace(/[^0-9]/g, '');
    const message = encodeURIComponent(getWhatsAppMessage());

    let url = '';
    if (cleanPhone) {
      const finalPhone = cleanPhone.startsWith('0') 
        ? `58${cleanPhone.slice(1)}` 
        : (cleanPhone.startsWith('58') ? cleanPhone : `58${cleanPhone}`);
      url = `https://api.whatsapp.com/send?phone=${finalPhone}&text=${message}`;
    } else {
      url = `https://api.whatsapp.com/send?text=${message}`;
    }

    window.open(url, '_blank', 'noopener,noreferrer');
    setShowPhonePrompt(false);
  };

  // Copy text to clipboard
  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(getWhatsAppMessage());
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (err) {
      console.error('Error al copiar:', err);
    }
  };

  // Copy high-resolution PNG image directly to clipboard
  const handleCopyImageToClipboard = async () => {
    if (!receiptRef.current) return;
    setIsCopyingImage(true);
    try {
      // Create PNG blob
      const blob = await toBlob(receiptRef.current, {
        quality: 0.98,
        pixelRatio: 2.5,
        backgroundColor: '#FAF8F5',
        cacheBust: true,
        skipFonts: true,
        fontEmbedCSS: '',
      });

      if (!blob) throw new Error('No se pudo generar el blob de la imagen');

      // Check ClipboardItem support (Modern browsers)
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && navigator.clipboard.write) {
        const item = new ClipboardItem({ 'image/png': blob });
        await navigator.clipboard.write([item]);
        setCopiedImageSuccess(true);
        setTimeout(() => setCopiedImageSuccess(false), 3500);
      } else {
        // Fallback: download if browser doesn't support writing image blob to clipboard
        handleDownloadImage();
      }
    } catch (err) {
      console.warn('Error al copiar imagen directamente al portapapeles:', err);
      // Fallback to downloading image
      handleDownloadImage();
    } finally {
      setIsCopyingImage(false);
    }
  };

  // Download high-resolution PNG image of the receipt ticket
  const handleDownloadImage = async () => {
    if (!receiptRef.current) return;
    setIsDownloading(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 150));
      
      const dataUrl = await toPng(receiptRef.current, {
        quality: 0.98,
        pixelRatio: 2.5,
        backgroundColor: '#FAF8F5',
        cacheBust: true,
        skipFonts: true,
        fontEmbedCSS: '',
      });

      const cleanClient = clienteName.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 20);
      const link = document.createElement('a');
      link.download = `recibo-canelia-${cleanClient}-${receiptNumber}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error('Error generando imagen del recibo:', err);
      setStatusFeedback('No se pudo generar la imagen automáticamente. Puedes usar la opción de Imprimir o Copiar Texto.');
      setTimeout(() => setStatusFeedback(null), 5000);
    } finally {
      setIsDownloading(false);
    }
  };

  // Print ticket with native print styling
  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-black/75 backdrop-blur-xs flex items-start justify-center px-4 sm:px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      
      {/* Print-only CSS to isolate the ticket on printing */}
      <style>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #canelia-printable-receipt, #canelia-printable-receipt * {
            visibility: visible;
          }
          #canelia-printable-receipt {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            max-width: 360px;
            margin: 0 auto;
            box-shadow: none !important;
            border: none !important;
            padding: 8px !important;
          }
        }
      `}</style>

      {/* Modal Dialog Container */}
      <motion.div
        {...dialogProps}
        {...modalPanelMotionProps}
        className="bg-white dark:bg-[#151821] rounded-2xl max-w-xl w-full border border-slate-200 dark:border-[#292f42] shadow-2xl flex flex-col my-auto outline-hidden"
      >
        
        {/* Modal Header */}
        <div className="p-4 sm:px-6 border-b border-slate-200 dark:border-[#292f42] flex items-center justify-between bg-slate-50/80 dark:bg-[#1a1e2b] rounded-t-2xl">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-amber-500 text-white dark:bg-[#F8801D] dark:text-slate-950 shadow-xs">
              <Receipt className="w-5 h-5" />
            </span>
            <div>
              <h2 id={titleId} className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                Recibo de Venta #{receiptNumber}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-300">
                Mini factura térmica de Canelia para enviar o pegar en WhatsApp
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-slate-500 dark:text-slate-300 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            title="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body: Warm Dark Brown Background Behind Receipt */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 flex flex-col items-center justify-center bg-[#241711] relative select-none">

          {/* THE RECEIPT TICKET (Directly styled with realistic paper grain & vintage perforation) */}
          <div 
            id="canelia-printable-receipt"
            ref={receiptRef}
            className="w-full max-w-[340px] sm:max-w-[360px] bg-[#FAF8F5] text-slate-900 rounded-sm shadow-2xl border border-stone-300 relative overflow-hidden select-text font-mono transition-all text-xs"
            style={{
              backgroundImage: 'radial-gradient(#e5e0d8 0.75px, transparent 0.75px)',
              backgroundSize: '12px 12px',
              backgroundColor: '#FAF8F5'
            }}
          >
            {/* Top Perforation / Tear-off zigzag pattern */}
            <div className="w-full h-3 flex items-center justify-between px-1 overflow-hidden opacity-40">
              {Array.from({ length: 28 }).map((_, i) => (
                <div key={i} className="w-2 h-2 rotate-45 bg-stone-600/30 shrink-0" />
              ))}
            </div>

            <div className="p-5 sm:p-6 pt-2 space-y-3.5">
              
              {/* Receipt Header: RECEIPT label & Number with improved high contrast */}
              <div className="flex items-center justify-between text-[11px] tracking-wider pb-1.5 border-b border-stone-300">
                <span className="px-2.5 py-0.5 bg-[#2B1408] text-white font-black uppercase tracking-widest text-xs rounded-xs shadow-xs">
                  RECIBO
                </span>
                <span className="font-extrabold text-stone-800 tracking-wider">
                  NO. {receiptNumber}
                </span>
              </div>

              {/* Logo & Brand Header */}
              <div className="text-center pt-1">
                <div className="flex justify-center mb-1">
                  <img 
                    src={CANELIA_LOGO_DATA_URL} 
                    alt="Canelia" 
                    style={{ height: '42px', width: 'auto' }}
                    className="object-contain"
                  />
                </div>
                {/* Requested Subtitle */}
                <div className="text-[11px] tracking-widest text-stone-700 uppercase font-bold">
                  / REPOSTERÍA ARTESANAL /
                </div>
              </div>

              {/* Divider */}
              <div className="border-b border-dashed border-stone-400 my-2" />

              {/* Date & Customer Info */}
              <div className="space-y-1 text-[11px] text-stone-800">
                <div className="flex justify-between">
                  <span className="font-semibold text-stone-700 uppercase">FECHA:</span>
                  <span className="font-bold">{formattedDate} {saleTime}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-semibold text-stone-700 uppercase">CLIENTE:</span>
                  <span className="font-bold uppercase tracking-tight text-right truncate max-w-[200px]" title={clienteName}>
                    {clienteName}
                  </span>
                </div>
                {clientePhone && (
                  <div className="flex justify-between">
                    <span className="font-semibold text-stone-700 uppercase">TELÉFONO:</span>
                    <span className="font-bold">{clientePhone}</span>
                  </div>
                )}
                {sale.metodoPago && (
                  <div className="flex justify-between">
                    <span className="font-semibold text-stone-700 uppercase">PAGO:</span>
                    <span className="font-bold uppercase">{sale.metodoPago}</span>
                  </div>
                )}
              </div>

              {/* Divider */}
              <div className="border-b border-dashed border-stone-400 my-2" />

              {/* Items List with Dotted Leaders */}
              <div className="space-y-2.5 pt-1">
                <div className="flex justify-between text-[11px] font-extrabold text-stone-700 uppercase tracking-wider pb-1 border-b border-stone-300">
                  <span>DESCRIPCIÓN</span>
                  <span>PRECIO ($ / Bs)</span>
                </div>

                {itemsToDisplay.map((it, idx) => {
                  const qty = it.cantidad || 1;
                  const itemAddOns = 'addOns' in it && Array.isArray(it.addOns) ? it.addOns : [];
                  const itemBaseUSD = (it.precioUnitarioUSD || 0) * qty;
                  const itemBaseBs = it.precioUnitarioBs
                    ? it.precioUnitarioBs * qty
                    : itemBaseUSD * saleRate;

                  return (
                    <div key={it.id || idx} className="space-y-0.5">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="font-bold text-stone-900 leading-snug break-words">
                          {qty}x {it.nombre}
                        </span>
                        <span className="shrink-0 font-extrabold text-stone-900 ml-1">
                          ${itemBaseUSD.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] text-stone-700 font-medium pl-3">
                        <span>(${(it.precioUnitarioUSD || 0).toFixed(2)} c/u)</span>
                        <span>{formatBs(itemBaseBs)}</span>
                      </div>

                      {itemAddOns.length > 0 && (
                        <div className="pl-3 pt-0.5 space-y-0.5 border-l-2 border-stone-300 ml-1">
                          {itemAddOns.map((addon, aIdx) => {
                            const addonBs = (addon.precioBs || 0) * qty;
                            const addonUSD = saleRate > 0 ? addonBs / saleRate : 0;
                            return (
                              <div key={addon.id || aIdx} className="text-[10px] text-stone-700">
                                <div className="flex items-baseline justify-between gap-1 font-semibold">
                                  <span className="break-words">
                                    + {qty > 1 ? `${qty}x ` : ''}{addon.nombre}
                                  </span>
                                  <span className="shrink-0 text-stone-900 font-bold">
                                    +${addonUSD.toFixed(2)}
                                  </span>
                                </div>
                                <div className="flex justify-end text-[10px] text-stone-600">
                                  <span>{formatBs(addonBs)}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Delivery row if applied */}
                {sale.delivery && deliveryBs > 0 && (
                  <div className="space-y-0.5 pt-1 border-t border-dotted border-stone-300">
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="font-bold text-stone-900">
                        1x Servicio de Delivery
                      </span>
                      <span className="shrink-0 font-extrabold text-stone-900 ml-1">
                        ${deliveryUSD.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-end text-[11px] text-stone-700 font-medium">
                      <span>{formatBs(deliveryBs)}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Notes if present */}
              {sale.descripcion && (
                <div className="p-2 bg-stone-200/50 rounded-xs text-[10px] text-stone-700 italic border border-stone-300">
                  Nota: {sale.descripcion}
                </div>
              )}

              {/* Divider */}
              <div className="border-b border-dashed border-stone-400 my-2" />

              {/* Totals Section: Dólares ($) and Bolívares (Bs.) */}
              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between items-baseline text-sm">
                  <span className="font-black tracking-wider uppercase text-stone-900">TOTAL USD:</span>
                  <span className="font-black text-base text-stone-950">${totalUSD.toFixed(2)}</span>
                </div>

                <div className="flex justify-between items-baseline text-xs text-stone-800">
                  <span className="font-bold uppercase tracking-wide">TOTAL BS:</span>
                  <span className="font-extrabold text-stone-900">{formatBs(totalBs)}</span>
                </div>
              </div>

              {/* Divider */}
              <div className="border-b border-dashed border-stone-400 my-2" />

              {/* Thank You Note & Contact Info requested by user (Orange gratitude text) */}
              <div className="text-center pt-1 pb-1 space-y-2">
                
                {/* Vibrant Orange Gratitude Text */}
                <div className="font-black text-[#F8801D] tracking-wide text-sm sm:text-base leading-tight font-sans drop-shadow-2xs">
                  ¡Gracias por tu compra y espero que te guste mucho!
                </div>

                {/* Subtitle / CTA in warm orange */}
                <div className="text-[10px] text-[#C2410C] font-semibold italic px-2 leading-relaxed">
                  Cualquier observación que tengas, por favor escríbela en nuestro Instagram o WhatsApp
                </div>

                {/* Contact & Social Info on Receipt */}
                <div className="pt-2 border-t border-dotted border-stone-300 flex items-center justify-between text-[11px] text-stone-800 font-extrabold px-1">
                  <div className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-emerald-700" />
                    <span>0424-3220139</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Instagram className="w-3.5 h-3.5 text-pink-700" />
                    <span>@canelia.ve</span>
                  </div>
                </div>

              </div>

            </div>

            {/* Bottom Perforation / Tear-off zigzag pattern */}
            <div className="w-full h-3 flex items-center justify-between px-1 overflow-hidden opacity-40">
              {Array.from({ length: 28 }).map((_, i) => (
                <div key={i} className="w-2 h-2 rotate-45 bg-stone-600/30 shrink-0" />
              ))}
            </div>

          </div>

        </div>

        {/* Modal Footer / Action Toolbar */}
        <div className="p-4 sm:px-6 border-t border-slate-200 dark:border-[#292f42] bg-white dark:bg-[#151821] rounded-b-2xl space-y-3">
          
          {/* Custom phone input prompt if client has no phone stored */}
          {showPhonePrompt && (
            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 p-3 rounded-xl flex flex-col sm:flex-row items-center gap-2 text-xs">
              <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                Número de WhatsApp:
              </span>
              <input 
                type="text"
                placeholder="Ej: 04241234567"
                value={whatsappPhoneInput}
                onChange={(e) => setWhatsappPhoneInput(e.target.value)}
                className="flex-1 px-2.5 py-1.5 bg-white dark:bg-[#1c202c] border border-emerald-300 dark:border-emerald-700 rounded-lg text-slate-900 dark:text-white outline-none"
              />
              <button
                type="button"
                onClick={() => handleSendWhatsApp(whatsappPhoneInput)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg transition-colors cursor-pointer"
              >
                Abrir Chat
              </button>
              <button
                type="button"
                onClick={() => setShowPhonePrompt(false)}
                className="px-2 py-1.5 text-slate-500 hover:text-slate-700 dark:text-slate-400 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          )}

          {/* Status Feedback Notification */}
          {statusFeedback && (
            <div className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl text-amber-800 dark:text-amber-200 text-xs font-medium">
              {statusFeedback}
            </div>
          )}

          {/* Action Buttons Grid */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            
            {/* Left side actions: COPIAR IMAGEN (NUEVO), WhatsApp & Download Image */}
            <div className="flex flex-wrap items-center gap-2">
              
              {/* Copiar Imagen Button (Direct to clipboard) */}
              <button
                type="button"
                onClick={handleCopyImageToClipboard}
                disabled={isCopyingImage}
                className="flex items-center gap-2 px-3.5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50 active:scale-95"
                title="Copiar imagen del recibo al portapapeles para pegarla directo (Ctrl+V) en WhatsApp, Telegram o Word"
              >
                {copiedImageSuccess ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-200" />
                    <span className="text-white">¡Imagen Copiada! (Ctrl+V)</span>
                  </>
                ) : (
                  <>
                    <ImageIcon className="w-4 h-4" />
                    <span>{isCopyingImage ? 'Copiando imagen...' : 'Copiar Imagen'}</span>
                  </>
                )}
              </button>

              {/* WhatsApp Button */}
              <button
                type="button"
                onClick={() => {
                  if (clientePhone) {
                    handleSendWhatsApp(clientePhone);
                  } else {
                    setShowPhonePrompt(!showPhonePrompt);
                  }
                }}
                className="flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-xs transition-colors cursor-pointer"
                title="Enviar resumen y factura al WhatsApp del cliente"
              >
                <Share2 className="w-4 h-4" />
                <span>WhatsApp</span>
              </button>

              {/* Download PNG Button */}
              <button
                type="button"
                onClick={handleDownloadImage}
                disabled={isDownloading}
                className="flex items-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-[#1c202c] dark:hover:bg-[#252b3d] dark:text-slate-200 border border-slate-200 dark:border-[#2d3448] rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                title="Descargar este recibo como foto PNG"
              >
                <Download className={`w-4 h-4 ${isDownloading ? 'animate-bounce' : ''}`} />
                <span>{isDownloading ? 'Generando...' : 'Descargar'}</span>
              </button>
            </div>

            {/* Right side actions: Print & Copy Text */}
            <div className="flex items-center gap-2">
              
              {/* Copy Text Button */}
              <button
                type="button"
                onClick={handleCopyText}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-[#1c202c] dark:hover:bg-[#252b3d] dark:text-slate-200 border border-slate-200 dark:border-[#2d3448] rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                title="Copiar texto del recibo al portapapeles"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? '¡Copiado!' : 'Copiar Texto'}</span>
              </button>

              {/* Print Button */}
              <button
                type="button"
                onClick={handlePrint}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-[#1c202c] dark:hover:bg-[#252b3d] dark:text-slate-200 border border-slate-200 dark:border-[#2d3448] rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                title="Imprimir en impresora térmica de tickets o guardar en PDF"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir / PDF</span>
              </button>

            </div>

          </div>

        </div>

      </motion.div>

    </div>
  );
};

