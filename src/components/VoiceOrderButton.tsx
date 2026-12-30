import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, MicOff, Sparkles, X, Check, Volume2, AlertCircle, ShoppingBag } from 'lucide-react';
import { AddOn, ProductCatalogItem, Recipe, Sale } from '../types';
import { parseVoiceOrder, voiceOrderToDraftSale, ParsedVoiceSale } from '../utils/voiceParser';
import { formatUSD, formatBs } from '../utils/calculations';
import { motion } from 'motion/react';
import { modalPanelMotionProps, useModalAccessibility } from '../hooks/useModalAccessibility';

// TypeScript declaration for Web Speech API
interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (event: Event) => void;
  onresult: (event: SpeechRecognitionEvent) => void;
  onerror: (event: SpeechRecognitionErrorEvent) => void;
  onend: (event: Event) => void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionInstance;
}

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

interface VoiceOrderButtonProps {
  catalog: ProductCatalogItem[];
  addOns?: AddOn[];
  recipes?: Recipe[];
  defaultTasa: number;
  onOrderParsed: (draftSale: Sale) => void;
  hideFab?: boolean;
}

export const VoiceOrderButton: React.FC<VoiceOrderButtonProps> = ({
  catalog,
  addOns = [],
  recipes = [],
  defaultTasa,
  onOrderParsed,
  hideFab = false,
}) => {
  const [isListening, setIsListening] = useState(false);
  const [isSupported, setIsSupported] = useState(true);
  const [transcript, setTranscript] = useState('');
  const [parsedPreview, setParsedPreview] = useState<ParsedVoiceSale | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showHud, setShowHud] = useState(false);
  const [isAnyModalOpen, setIsAnyModalOpen] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startListeningRef = useRef<() => void>(() => {});
  const cancelRef = useRef<() => void>(() => {});
  const { titleId, dialogProps } = useModalAccessibility({
    isOpen: showHud,
    onClose: () => cancelRef.current(),
  });

  // Initialize Speech Recognition on mount and clean up timers/listeners on unmount
  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setIsSupported(false);
    }
    return () => {
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
      }
    };
  }, []);

  // Hide FAB automatically whenever any dialog/modal is open
  useEffect(() => {
    if (hideFab || typeof document === 'undefined') return;
    const syncDialogState = () => {
      setIsAnyModalOpen(Boolean(document.querySelector('[role="dialog"]')));
    };
    syncDialogState();
    const observer = new MutationObserver(syncDialogState);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hideFab]);

  // Global trigger listener: allows external controls to trigger voice mode
  useEffect(() => {
    const handleTrigger = () => {
      startListeningRef.current();
    };
    window.addEventListener('open-voice-order', handleTrigger);
    return () => {
      window.removeEventListener('open-voice-order', handleTrigger);
    };
  }, []);

  // Update parsed preview whenever transcript changes
  useEffect(() => {
    if (transcript.trim().length > 3) {
      const parsed = parseVoiceOrder(transcript, catalog, defaultTasa, addOns, recipes);
      setParsedPreview(parsed);
    } else {
      setParsedPreview(null);
    }
  }, [transcript, catalog, addOns, recipes, defaultTasa]);

  // Handle finalize and send draft to modal
  const handleConfirmDraft = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
    setIsListening(false);
    setShowHud(false);

    if (parsedPreview && parsedPreview.items.length > 0) {
      const draftSale = voiceOrderToDraftSale(parsedPreview, catalog, defaultTasa);
      onOrderParsed(draftSale);
    } else if (transcript.trim().length > 0) {
      // Fallback draft even if only client was heard
      const fallbackParsed = parseVoiceOrder(transcript, catalog, defaultTasa, addOns, recipes);
      const draftSale = voiceOrderToDraftSale(fallbackParsed, catalog, defaultTasa);
      onOrderParsed(draftSale);
    }

    setTranscript('');
    setParsedPreview(null);
  }, [parsedPreview, transcript, defaultTasa, catalog, addOns, recipes, onOrderParsed]);

  // Start voice recognition
  const startListening = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setShowHud(true);
    setErrorMessage(null);

    if (!SpeechRecognition) {
      setIsSupported(false);
      setErrorMessage(
        'Este navegador (ej. WebView de Google o Firefox) no tiene el reconocimiento continuo activo. ¡No te preocupes! Puedes tocar la caja de texto abajo y dictar con el micrófono de tu teclado, o abrir Canelia directamente en Chrome.'
      );
      return;
    }

    try {
      setTranscript('');
      setParsedPreview(null);

      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'es-419'; // Spanish (Latin America)

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        let currentTranscript = '';
        for (let i = 0; i < event.results.length; i++) {
          currentTranscript += event.results[i][0].transcript + ' ';
        }
        const clean = currentTranscript.trim();
        setTranscript(clean);

        // Reset silence timer: if user pauses for 2.5 seconds after speaking, auto-finalize!
        if (silenceTimerRef.current) {
          clearTimeout(silenceTimerRef.current);
        }
        silenceTimerRef.current = setTimeout(() => {
          if (clean.length > 10) {
            handleConfirmDraft();
          }
        }, 2500);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
        console.warn('Speech recognition error:', event.error);
        if (event.error === 'not-allowed') {
          setErrorMessage('Permiso de micrófono denegado. Permite el acceso al micrófono en los ajustes de tu navegador para poder dictar.');
        } else if (event.error !== 'no-speech') {
          setErrorMessage(`Error de micrófono: ${event.error}`);
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.error('Error starting speech recognition:', err);
      setErrorMessage('No se pudo iniciar el micrófono. Por favor intenta de nuevo.');
      setShowHud(true);
    }
  };

  startListeningRef.current = startListening;

  // Stop listening manually
  const stopListening = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
    }
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
    setIsListening(false);
  };

  const handleCancel = () => {
    stopListening();
    setShowHud(false);
    setTranscript('');
    setParsedPreview(null);
    setErrorMessage(null);
  };
  cancelRef.current = handleCancel;

  return (
    <>
      {/* Floating Action Button (FAB) at Bottom-Right - omitted when hideFab is true */}
      {!hideFab && !showHud && !isAnyModalOpen && (
        <div className="fixed bottom-6 right-5 sm:bottom-7 sm:right-7 z-40 flex flex-col items-end gap-2 select-none">
          {/* Floating Voice Button */}
          <button
            type="button"
            onClick={() => {
              if (isListening) {
                handleConfirmDraft();
              } else {
                startListening();
              }
            }}
            className={`relative group flex items-center gap-2.5 px-4 py-3 rounded-full transition-all duration-300 shadow-2xl cursor-pointer active:scale-95 border border-white/20 ring-2 ring-amber-500/30 ${
              isListening
                ? 'bg-rose-600 text-white ring-4 ring-rose-500/40 animate-pulse'
                : 'bg-gradient-to-r from-[#EA580C] via-[#F8801D] to-[#fb923c] text-white hover:scale-105 hover:shadow-orange-500/40'
            }`}
            title={isListening ? 'Toca para finalizar y crear pedido' : 'Hablar para registrar venta (Dictar por voz)'}
            aria-label="Dictar pedido por voz"
          >
            {/* Animated radar rings when listening */}
            {isListening && (
              <span className="absolute inset-0 rounded-full bg-rose-500 animate-ping opacity-35" />
            )}

            {isListening ? (
              <Check className="w-5 h-5 relative z-10" />
            ) : (
              <Mic className="w-5 h-5 relative z-10 animate-pulse" />
            )}

            <span className="text-xs font-black tracking-tight relative z-10 whitespace-nowrap shadow-xs">
              {isListening ? 'Finalizar y Crear' : 'Dictar Pedido'}
            </span>
          </button>
        </div>
      )}

      {/* Voice Listening Sheet / HUD (Modal Dialog when listening or reviewing) */}
      {showHud && (
        <div 
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overscroll-contain animate-in fade-in"
          onClick={(e) => e.stopPropagation()}
        >
          <motion.div 
            {...dialogProps}
            {...modalPanelMotionProps}
            className="w-full max-w-lg max-h-[92dvh] bg-[#12151e] text-white rounded-3xl border border-white/10 shadow-2xl p-4 sm:p-5 space-y-4 flex flex-col overflow-hidden outline-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            
            {/* Header with status */}
            <div className="flex items-center justify-between border-b border-white/10 pb-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className={`p-2 rounded-xl flex items-center justify-center ${
                  isListening ? 'bg-rose-500/20 text-rose-400' : 'bg-amber-500/20 text-amber-400'
                }`}>
                  {isListening ? <Mic className="w-5 h-5 animate-pulse" /> : <Sparkles className="w-5 h-5" />}
                </div>
                <div>
                  <h3 id={titleId} className="text-sm font-bold text-white flex items-center gap-2">
                    {isListening ? 'Escuchando tu voz...' : 'Dictado de Pedido por Voz'}
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    {isListening 
                      ? 'Habla con naturalidad (ej. "Entró pedido de torta vainilla grande de Cliente 1 por 25 dólares")' 
                      : 'Puedes hablar, dictar con el micrófono de tu teclado o escribir'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCancel}
                className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-xl transition-colors cursor-pointer"
                title="Cerrar ventana"
                aria-label="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3.5 pr-0.5">
              {/* Error / Fallback Notice */}
              {errorMessage && (
                <div className="p-3 rounded-2xl bg-amber-950/60 border border-amber-800 text-amber-200 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                  <div className="flex-1">
                    <span>{errorMessage}</span>
                  </div>
                </div>
              )}

              {/* Live Audio Visualizer Wave */}
              {isListening && (
                <div className="py-2 flex items-center justify-center gap-1.5 h-12">
                  {[40, 75, 55, 90, 65, 85, 45, 95, 60, 80, 50, 70].map((h, i) => (
                    <div
                      key={i}
                      className="w-1.5 bg-gradient-to-t from-amber-500 to-rose-500 rounded-full transition-all duration-150 animate-pulse"
                      style={{
                        height: `${h}%`,
                        animationDelay: `${i * 90}ms`,
                      }}
                    />
                  ))}
                </div>
              )}

              {/* Transcript text box (Editable & Keyboard-Mic Supported) */}
              <div className="p-3.5 bg-white/5 rounded-2xl border border-white/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                    {isListening ? 'Texto que se está capturando:' : 'Texto del pedido (puedes dictar o editar):'}
                  </span>
                  {transcript && (
                    <button
                      type="button"
                      onClick={() => setTranscript('')}
                      className="text-[10px] text-amber-400 hover:text-amber-300 underline cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
                <textarea
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder="Habla o toca aquí para dictar con el micrófono del teclado: 'Entró un pedido de torta vainilla grande de Cliente 1 por 21.625 bolívares'..."
                  rows={2}
                  className="w-full bg-transparent text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-hidden resize-none leading-relaxed"
                />
              </div>

              {/* Quick 1-Tap Voice Test Chips */}
              <div className="space-y-1.5">
                <span className="text-[11px] text-slate-300 font-bold block">
                  O pulsa un ejemplo de prueba rápida:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Entró pedido de torta vainilla grande de Cliente 1 por 25 dólares',
                    'Torta de chocolate pequeña para Cliente 2 a 14 dólares con delivery',
                    'Dos tortas de piña grande de Cliente 3 por pago móvil'
                  ].map((exampleText, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setTranscript(exampleText)}
                      className="text-[11px] px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 transition-colors text-left cursor-pointer border border-white/10"
                    >
                      🍰 {exampleText}
                    </button>
                  ))}
                </div>
              </div>

              {/* Extracted Entities Card */}
              {parsedPreview && (
                <div className="p-3.5 bg-amber-950/30 rounded-2xl border border-amber-500/30 space-y-2 animate-in fade-in">
                  <div className="flex items-center justify-between text-xs font-bold text-amber-400 border-b border-amber-500/20 pb-1.5">
                    <span className="flex items-center gap-1.5">
                      <ShoppingBag className="w-3.5 h-3.5" />
                      <span>Datos Detectados para el Pedido:</span>
                    </span>
                    <span className="text-[10px] text-amber-300 font-normal">Reconocimiento Automático</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Cliente:</span>
                      <span className="font-bold text-white">
                        {parsedPreview.cliente || '(No mencionado)'}
                      </span>
                    </div>

                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Total Estimado:</span>
                      <span className="font-black text-amber-400">
                        {parsedPreview.totalUSD ? `$${parsedPreview.totalUSD.toFixed(2)} USD` : '$14.00 USD'}
                      </span>
                      {parsedPreview.totalBs && (
                        <span className="text-[10px] text-slate-400 block font-semibold">
                          {parsedPreview.totalBs.toLocaleString('es-VE')} Bs.
                        </span>
                      )}
                    </div>

                    <div className="col-span-2 pt-1 border-t border-white/5">
                      <span className="text-[10px] text-slate-400 block font-medium">Productos:</span>
                      <div className="space-y-1.5 mt-0.5">
                        {parsedPreview.items.map((it, idx) => {
                          const rate = parsedPreview.tasaCambio || defaultTasa || 865;
                          return (
                            <div key={idx} className="space-y-0.5">
                              <div className="flex items-center justify-between font-bold text-white text-xs">
                                <span>{it.cantidad}x {it.nombre}</span>
                                <span className="text-amber-400">${(it.precioUnitarioUSD * it.cantidad).toFixed(2)}</span>
                              </div>
                              {it.addOns && it.addOns.length > 0 && (
                                <div className="pl-3 space-y-0.5 border-l border-purple-500/40">
                                  {it.addOns.map((a) => {
                                    const addonUSD = rate > 0 ? ((a.precioBs || 0) * it.cantidad) / rate : 0;
                                    return (
                                      <div key={a.id} className="flex items-center justify-between text-[11px] text-purple-200 font-medium">
                                        <span>+ {a.nombre}</span>
                                        <span>+${addonUSD.toFixed(2)} ({((a.precioBs || 0) * it.cantidad).toLocaleString('es-VE')} Bs)</span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {parsedPreview.delivery && (
                      <div className="col-span-2 text-[11px] text-emerald-400 font-semibold">
                        🛵 Con servicio de Delivery detectado
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Actions */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={handleCancel}
                className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 rounded-xl transition-colors cursor-pointer"
              >
                Cancelar
              </button>

              <div className="flex items-center gap-2">
                {isListening ? (
                  <button
                    type="button"
                    onClick={stopListening}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                  >
                    Pausar Micro
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startListening}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Hablar de nuevo</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleConfirmDraft}
                  disabled={!transcript && !parsedPreview}
                  className="px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 disabled:opacity-40 text-slate-950 font-black text-xs rounded-xl shadow-lg transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
                >
                  <Check className="w-4 h-4" />
                  <span>Abrir Pedido</span>
                </button>
              </div>
            </div>

          </motion.div>
        </div>
      )}
    </>
  );
};
