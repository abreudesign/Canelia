import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  isCollapsed?: boolean;
  onAction?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  isCollapsed = false,
  onAction,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (onAction) onAction();
    if (isInstallable) {
      await install();
      return;
    }
    if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  if (!isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`w-full flex items-center gap-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
          isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 text-left'
        } bg-[#F8801D]/12 hover:bg-[#F8801D]/20 text-amber-300 border border-[#F8801D]/30`}
        title={isIOS ? 'Instalar en iPhone / iPad' : 'Instalar app'}
      >
        <div className="p-1.5 rounded-lg shrink-0 bg-[#F8801D]/20 text-[#F8801D]">
          {isIOS ? <Smartphone className="w-4 h-4" /> : <Download className="w-4 h-4" />}
        </div>

        {!isCollapsed && (
          <div className="flex flex-col min-w-0 flex-1">
            <span className="text-xs font-semibold truncate text-white">
              Instalar App
            </span>
            <span className="text-[10px] text-amber-200/80 truncate">
              {isIOS ? 'Agregar al inicio en iPhone' : 'Acceso rápido en tu pantalla'}
            </span>
          </div>
        )}
      </button>

      {showIOSGuide &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-xs px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-[#151821] border border-[#292f42] p-5 shadow-2xl text-slate-100 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src="/apple-touch-icon.png"
                    alt="Canelia"
                    className="w-11 h-11 rounded-xl border border-white/10 shrink-0"
                  />
                  <div>
                    <h3 className="text-sm font-bold text-white">Instalar Canelia en iPhone</h3>
                    <p className="text-xs text-slate-400">Desde Safari, en 2 pasos</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Cerrar guía"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs text-slate-200">
                <div className="flex items-start gap-3 p-3 rounded-xl bg-[#1c202c] border border-white/5">
                  <Share className="w-4 h-4 text-[#F8801D] shrink-0 mt-0.5" />
                  <div>
                    1. Toca el botón <strong className="text-white">Compartir</strong> en la barra inferior de Safari.
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3 rounded-xl bg-[#1c202c] border border-white/5">
                  <PlusSquare className="w-4 h-4 text-[#F8801D] shrink-0 mt-0.5" />
                  <div>
                    2. Desliza y elige <strong className="text-white">Agregar a inicio</strong>, luego toca <strong className="text-white">Agregar</strong>.
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[42px] rounded-xl bg-[#F8801D] hover:bg-[#ffa04d] text-[#040508] text-xs font-bold transition-colors cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
