import React, { useState, useEffect } from 'react';
import { acquireBodyScrollLock, releaseBodyScrollLock } from '../hooks/useModalAccessibility';
import { 
  ClipboardList, 
  Package, 
  Layers, 
  CloudCheck, 
  Smartphone, 
  AlertTriangle, 
  FileSpreadsheet, 
  ChevronLeft, 
  ChevronRight,
  Sparkles,
  X,
  Bot,
  ChefHat,
  ShoppingBag,
  Mic,
  ShieldCheck
} from 'lucide-react';
import { ViewTab } from '../types';
import { User } from '../firebase';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeTab: ViewTab;
  onSelectTab: (tab: ViewTab) => void;
  onOpenCloudSync: () => void;
  onOpenSheetsSync: () => void;
  currentUser: User | null;
  cloudSyncStatus?: 'synced' | 'syncing' | 'offline' | 'disconnected' | 'quota-exhausted';
  isSheetsConnected?: boolean;
  salesCount?: number;
  expensesCount?: number;
  recipesCount?: number;
  catalogCount?: number;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  // Mobile drawer support
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
  onOpenTelegramBot?: () => void;
  isTelegramConnected?: boolean;
  onOpenSecurity?: () => void;
  isAppLockConfigured?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onOpenCloudSync,
  onOpenSheetsSync,
  currentUser,
  cloudSyncStatus,
  isSheetsConnected,
  salesCount = 0,
  expensesCount = 0,
  recipesCount = 0,
  catalogCount = 0,
  isCollapsed,
  onToggleCollapse,
  isMobileOpen = false,
  onCloseMobile,
  onOpenTelegramBot,
  isTelegramConnected = false,
  onOpenSecurity,
  isAppLockConfigured = false,
}) => {
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);

  // Lock body scroll when mobile drawer is open so user doesn't scroll background
  useEffect(() => {
    if (!isMobileOpen) return;
    acquireBodyScrollLock();
    return () => {
      releaseBodyScrollLock();
    };
  }, [isMobileOpen]);

  const navItems: Array<{
    id: ViewTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    badgeColor?: string;
    description: string;
  }> = [
    {
      id: 'ventas',
      label: 'Registros',
      icon: ClipboardList,
      count: salesCount,
      badgeColor: 'text-amber-400 bg-amber-400/10 border-amber-400/20',
      description: 'Registro de ventas y pedidos'
    },
    {
      id: 'gastos',
      label: 'Gastos e Insumos',
      icon: Package,
      count: expensesCount,
      badgeColor: 'text-sky-400 bg-sky-400/10 border-sky-400/20',
      description: 'Compras, insumos y proveedores'
    },
    {
      id: 'recetas',
      label: 'Recetario',
      icon: ChefHat,
      count: recipesCount,
      badgeColor: 'text-amber-400 bg-amber-400/10 border-amber-400/20',
      description: 'Escandallos y fichas técnicas'
    },
    {
      id: 'productos',
      label: 'Catálogo',
      icon: ShoppingBag,
      count: catalogCount,
      badgeColor: 'text-orange-400 bg-orange-400/10 border-orange-400/20',
      description: 'Precios, tamaños y márgenes'
    },
    {
      id: 'resumen',
      label: 'Resumen',
      icon: Layers,
      description: 'Gráficos, acumulado e inversión'
    }
  ];

  // Helper for cloud status color and icon
  const getCloudDetails = () => {
    if (cloudSyncStatus === 'quota-exhausted') {
      return {
        label: 'Modo Local',
        sublabel: 'Cuota alcanzada',
        icon: AlertTriangle,
        colorClass: 'text-amber-400',
        bgClass: 'bg-amber-400/10 border-amber-400/20',
        pulse: false,
      };
    }
    if (currentUser || cloudSyncStatus === 'synced') {
      return {
        label: 'Nube Activa',
        sublabel: currentUser?.email ? currentUser.email.split('@')[0] : 'En vivo',
        icon: CloudCheck,
        colorClass: 'text-emerald-400',
        bgClass: 'bg-emerald-400/10 border-emerald-400/20',
        pulse: true,
      };
    }
    return {
      label: 'Nube & Celular',
      sublabel: 'Sin conectar',
      icon: Smartphone,
      colorClass: 'text-slate-400 hover:text-amber-400',
      bgClass: 'bg-slate-400/10 border-slate-400/20',
      pulse: false,
    };
  };

  const cloudDetails = getCloudDetails();
  const CloudIconComponent = cloudDetails.icon;

  const sidebarContent = (
    <div className="flex flex-col h-full select-none">
      {/* Top Header / Brand Logo & Collapse Toggle */}
      <div className={`shrink-0 flex items-center justify-between border-b border-slate-200 dark:border-white/[0.08] transition-all duration-300 ${
        isCollapsed
          ? 'px-3 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] flex-col gap-2'
          : 'pl-[max(1rem,env(safe-area-inset-left))] pr-12 md:pr-4 pb-4 pt-[calc(1rem+env(safe-area-inset-top))]'
      }`}>
        <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center shrink-0 shadow-md shadow-amber-500/20 ring-1 ring-white/20">
            <Sparkles className="w-4 h-4 text-slate-950 stroke-[2.5]" />
          </div>
          {!isCollapsed && (
            <div className="flex flex-col min-w-0 animate-in fade-in duration-200">
              <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white truncate">
                Canelia
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                Gestión Financiera
              </span>
            </div>
          )}
        </div>

        {/* Collapse / Expand Toggle Button (desktop only) */}
        <button
          type="button"
          onClick={onToggleCollapse}
          className={`hidden md:inline-flex p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-all cursor-pointer ${
            isCollapsed ? 'mt-1' : ''
          }`}
          title={isCollapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}
          aria-label={isCollapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}
        >
          {isCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Main Navigation Items */}
      <div className="flex-1 min-h-0 py-4 pl-[max(0.625rem,env(safe-area-inset-left))] pr-2.5 space-y-1.5 overflow-y-auto overflow-x-hidden overscroll-contain">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          const Icon = item.icon;

          return (
            <div key={item.id} className="relative group">
              <button
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  if (onCloseMobile) onCloseMobile();
                }}
                onMouseEnter={() => setHoveredItem(item.id)}
                onMouseLeave={() => setHoveredItem(null)}
                className={`w-full flex items-center gap-3 rounded-xl transition-all duration-200 cursor-pointer relative ${
                  isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2.5 text-left'
                } ${
                  isActive
                    ? 'bg-gradient-to-r from-amber-500/20 via-orange-500/15 to-transparent text-amber-500 dark:text-amber-400 font-semibold shadow-inner border border-amber-500/30'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white font-medium'
                }`}
              >
                {/* Active Pill Indicator */}
                {isActive && (
                  <span className="absolute left-0 top-2 bottom-2 w-1 bg-gradient-to-b from-amber-400 to-orange-500 rounded-r-full shadow-sm shadow-amber-500/50" />
                )}

                <div className={`p-1.5 rounded-lg shrink-0 transition-all ${
                  isActive
                    ? 'bg-amber-500/20 text-amber-500 dark:text-amber-400'
                    : 'text-slate-400 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                }`}>
                  <Icon className="w-4 h-4 stroke-[2]" />
                </div>

                {!isCollapsed && (
                  <div className="flex items-center justify-between flex-1 min-w-0">
                    <span className="text-xs truncate tracking-tight font-medium">
                      {item.label}
                    </span>
                    {item.count !== undefined && item.count > 0 && (
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full border shrink-0 ${
                        item.badgeColor || 'text-slate-400 bg-slate-500/10 border-slate-500/20'
                      }`}>
                        {item.count}
                      </span>
                    )}
                  </div>
                )}
              </button>

              {/* Floating Tooltip in Collapsed State */}
              {isCollapsed && hoveredItem === item.id && (
                <div className="absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-40 pointer-events-none animate-in fade-in zoom-in-95 duration-150">
                  <div className="bg-slate-900/95 dark:bg-[#151822]/95 backdrop-blur-md text-white text-xs px-3 py-2 rounded-xl shadow-xl border border-white/10 whitespace-nowrap min-w-[130px]">
                    <div className="font-semibold text-amber-400 flex items-center justify-between gap-2">
                      <span>{item.label}</span>
                      {item.count !== undefined && item.count > 0 && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-amber-400/20 text-amber-300">
                          {item.count}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                      {item.description}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Integrations & Settings Bar */}
      <div className="shrink-0 px-2.5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] pl-[max(0.625rem,env(safe-area-inset-left))] border-t border-slate-200 dark:border-white/[0.08] space-y-1.5 bg-slate-50/50 dark:bg-black/20">
        
        {/* Nube / Firebase Sync */}
        <div className="relative group">
          <button
            type="button"
            onClick={onOpenCloudSync}
            onMouseEnter={() => setHoveredItem('cloud')}
            onMouseLeave={() => setHoveredItem(null)}
            className={`w-full flex items-center gap-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
              isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 text-left'
            } ${
              cloudSyncStatus === 'quota-exhausted'
                ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30'
                : (currentUser || cloudSyncStatus === 'synced')
                  ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white border border-transparent'
            }`}
          >
            <div className={`p-1.5 rounded-lg shrink-0 relative ${
              cloudSyncStatus === 'quota-exhausted'
                ? 'bg-amber-500/20 text-amber-400'
                : (currentUser || cloudSyncStatus === 'synced')
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'text-slate-400 group-hover:text-amber-400'
            }`}>
              <CloudIconComponent className="w-4 h-4" />
              {cloudDetails.pulse && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </div>

            {!isCollapsed && (
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium truncate">
                    {cloudDetails.label}
                  </span>
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    cloudSyncStatus === 'quota-exhausted'
                      ? 'bg-amber-400'
                      : (currentUser || cloudSyncStatus === 'synced')
                        ? 'bg-emerald-500'
                        : 'bg-slate-400/60'
                  }`} />
                </div>
                <span className="text-[10px] text-slate-400 truncate">
                  {cloudDetails.sublabel}
                </span>
              </div>
            )}
          </button>

          {isCollapsed && hoveredItem === 'cloud' && (
            <div className="absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-40 pointer-events-none animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-slate-900/95 dark:bg-[#151822]/95 backdrop-blur-md text-white text-xs px-3 py-2 rounded-xl shadow-xl border border-white/10 whitespace-nowrap">
                <div className="font-semibold text-emerald-400">
                  {cloudDetails.label}
                </div>
                <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                  {cloudDetails.sublabel} • Clic para configurar
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Google Sheets Sync */}
        <div className="relative group">
          <button
            type="button"
            onClick={onOpenSheetsSync}
            onMouseEnter={() => setHoveredItem('sheets')}
            onMouseLeave={() => setHoveredItem(null)}
            className={`w-full flex items-center gap-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
              isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 text-left'
            } ${
              isSheetsConnected
                ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white border border-transparent'
            }`}
          >
            <div className={`p-1.5 rounded-lg shrink-0 relative ${
              isSheetsConnected
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'text-slate-400 group-hover:text-emerald-400'
            }`}>
              <FileSpreadsheet className="w-4 h-4" />
              {isSheetsConnected && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </div>

            {!isCollapsed && (
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium truncate">
                    Google Sheets
                  </span>
                  {isSheetsConnected && (
                    <span className="text-xs px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 font-semibold border border-emerald-400/30">
                      Activo
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-slate-400 truncate">
                  {isSheetsConnected ? 'Sincronizado' : 'Vincular planilla'}
                </span>
              </div>
            )}
          </button>

          {isCollapsed && hoveredItem === 'sheets' && (
            <div className="absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-40 pointer-events-none animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-slate-900/95 dark:bg-[#151822]/95 backdrop-blur-md text-white text-xs px-3 py-2 rounded-xl shadow-xl border border-white/10 whitespace-nowrap">
                <div className="font-semibold text-emerald-400">
                  Google Sheets
                </div>
                <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                  {isSheetsConnected ? 'Conectado a la hoja' : 'Haz clic para vincular'}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Telegram Bot Integration */}
        {onOpenTelegramBot && (
          <div className="relative group">
            <button
              type="button"
              onClick={onOpenTelegramBot}
              onMouseEnter={() => setHoveredItem('telegram')}
              onMouseLeave={() => setHoveredItem(null)}
              className={`w-full flex items-center gap-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
                isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 text-left'
              } ${
                isTelegramConnected
                  ? 'bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/30'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white border border-transparent'
              }`}
            >
              <div className={`p-1.5 rounded-lg shrink-0 relative ${
                isTelegramConnected
                  ? 'bg-sky-500/20 text-sky-400'
                  : 'text-slate-400 group-hover:text-sky-400'
              }`}>
                <Bot className="w-4 h-4" />
                {isTelegramConnected && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
                )}
              </div>

              {!isCollapsed && (
                <div className="flex flex-col min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium truncate">
                      Bot de Telegram
                    </span>
                    {isTelegramConnected ? (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-sky-500/25 text-sky-200 font-semibold border border-sky-400/30">
                        Activo
                      </span>
                    ) : (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-white/10 text-slate-200 font-semibold border border-white/10">
                        Conectar
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400 truncate">
                    {isTelegramConnected ? 'Dictado y chat activo' : 'Registra por audio'}
                  </span>
                </div>
              )}
            </button>

            {isCollapsed && hoveredItem === 'telegram' && (
              <div className="absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-40 pointer-events-none animate-in fade-in zoom-in-95 duration-150">
                <div className="bg-slate-900/95 dark:bg-[#151822]/95 backdrop-blur-md text-white text-xs px-3 py-2 rounded-xl shadow-xl border border-white/10 whitespace-nowrap">
                  <div className="font-semibold text-sky-400">
                    Bot de Telegram
                  </div>
                  <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                    {isTelegramConnected ? 'Enlazado y recibiendo pedidos' : 'Dicta pedidos por Telegram'}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Dictar Pedido (Voz) */}
        <div className="relative group">
          <button
            type="button"
            onClick={() => {
              if (onCloseMobile) onCloseMobile();
              window.dispatchEvent(new CustomEvent('open-voice-order'));
            }}
            onMouseEnter={() => setHoveredItem('voice')}
            onMouseLeave={() => setHoveredItem(null)}
            className={`w-full flex items-center gap-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
              isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 text-left'
            } text-slate-300 hover:bg-white/[0.06] hover:text-white border border-transparent`}
          >
            <div className="p-1.5 rounded-lg shrink-0 text-amber-400 bg-amber-500/15 group-hover:bg-amber-500/25 transition-colors">
              <Mic className="w-4 h-4" />
            </div>

            {!isCollapsed && (
              <div className="flex flex-col min-w-0 flex-1">
                <span className="text-xs font-medium truncate">
                  Dictar Pedido
                </span>
                <span className="text-[10px] text-slate-400 truncate">
                  Registro rápido por voz
                </span>
              </div>
            )}
          </button>

          {isCollapsed && hoveredItem === 'voice' && (
            <div className="absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-40 pointer-events-none animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-[#151822]/95 backdrop-blur-md text-white text-xs px-3 py-2 rounded-xl shadow-xl border border-white/10 whitespace-nowrap">
                <div className="font-semibold text-amber-400">
                  Dictar Pedido
                </div>
                <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                  Crear venta hablando por voz
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Seguridad (PIN / Face ID) */}
        {onOpenSecurity && (
          <div className="relative group">
            <button
              type="button"
              onClick={() => {
                if (onCloseMobile) onCloseMobile();
                onOpenSecurity();
              }}
              onMouseEnter={() => setHoveredItem('security')}
              onMouseLeave={() => setHoveredItem(null)}
              className={`w-full flex items-center gap-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
                isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2 text-left'
              } ${
                isAppLockConfigured
                  ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white border border-transparent'
              }`}
            >
              <div className={`p-1.5 rounded-lg shrink-0 relative ${
                isAppLockConfigured
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'text-slate-400 group-hover:text-amber-400'
              }`}>
                <ShieldCheck className="w-4 h-4" />
              </div>

              {!isCollapsed && (
                <div className="flex flex-col min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium truncate">
                      Seguridad
                    </span>
                    {isAppLockConfigured && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 font-semibold border border-emerald-400/30">
                        Activo
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400 truncate">
                    {isAppLockConfigured ? 'Bloqueo activo' : 'Configurar PIN / Face ID'}
                  </span>
                </div>
              )}
            </button>

            {isCollapsed && hoveredItem === 'security' && (
              <div className="absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-40 pointer-events-none animate-in fade-in zoom-in-95 duration-150">
                <div className="bg-[#151822]/95 backdrop-blur-md text-white text-xs px-3 py-2 rounded-xl shadow-xl border border-white/10 whitespace-nowrap">
                  <div className="font-semibold text-emerald-400">
                    Seguridad
                  </div>
                  <div className="text-[11px] text-slate-400 font-normal mt-0.5">
                    {isAppLockConfigured ? 'Bloqueo PIN / Face ID activo' : 'Configurar PIN o Face ID'}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PWA Install Prompt (auto-hidden when already installed) */}
        <PWAInstallButton isCollapsed={isCollapsed} onAction={onCloseMobile} />

      </div>
    </div>
  );

  return (
    <>
      {/* Desktop / Tablet Left Sidebar (Permanently anchored to viewport) */}
      <aside
        className={`hidden md:flex flex-col fixed inset-y-0 left-0 z-40 transition-all duration-300 ease-in-out border-r ${
          isCollapsed ? 'w-[72px]' : 'w-64'
        } bg-white/95 dark:bg-[#070910]/98 backdrop-blur-xl border-slate-200 dark:border-white/[0.08] shadow-lg`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Backdrop & Drawer (Always anchored to viewport regardless of scroll position) */}
      {isMobileOpen && (
        <div className="md:hidden fixed inset-0 z-40 flex items-stretch">
          <div 
            className="fixed inset-0 bg-black/70 backdrop-blur-xs transition-opacity"
            onClick={onCloseMobile}
          />
          <aside className="fixed inset-y-0 left-0 w-72 max-w-[85vw] h-dvh overflow-hidden bg-white dark:bg-[#080a12] shadow-2xl border-r border-slate-200 dark:border-white/[0.08] z-40 flex flex-col animate-in slide-in-from-left duration-200">
            <div className="absolute top-[calc(0.875rem+env(safe-area-inset-top))] right-3.5 z-20">
              <button
                type="button"
                onClick={onCloseMobile}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title="Cerrar menú"
                aria-label="Cerrar menú"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
};
