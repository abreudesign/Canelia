import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  Calculator,
  ClipboardCheck,
  History,
  Inbox,
  Menu,
  MessageSquarePlus,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AssistantCardData,
  AssistantMessage,
  AssistantRole,
  AssistantSessionUser,
  AssistantThread,
  CatalogScalerProduct,
  EditableDraftCard,
  MissingPriceChecklistItem,
} from '../../types/assistant';
import {
  addChecklistItem,
  cancelEditableDraft,
  confirmEditableDraft,
  createNewAssistantThread,
  deleteChecklistItem,
  fetchAssistantSession,
  fetchAssistantThreads,
  fetchCatalogScaler,
  fetchEditableDrafts,
  fetchMissingChecklist,
  fetchThreadDetail,
  initTelegramWebAppShell,
  removeAssistantThread,
  resolveChecklistItem,
  streamAssistantChat,
  triggerHaptic,
} from './assistantApi';
import {
  BudgetCardView,
  DisambiguationCardView,
  EditableDraftCardView,
  FinanceSummaryCardView,
  OfferVerdictCardView,
  PriceHistoryCardView,
} from './AssistantCards';
import { ScalerView } from './ScalerView';
import { MissingChecklistView } from './MissingChecklistView';

function renderLightMarkdown(text: string): React.ReactNode[] {
  const parts = (text || '').split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, idx) =>
    p.startsWith('**') && p.endsWith('**') ? (
      <strong key={idx} className="font-semibold text-white">
        {p.slice(2, -2)}
      </strong>
    ) : (
      <React.Fragment key={idx}>{p}</React.Fragment>
    )
  );
}

type StarterAction = {
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  template?: string;
  view?: 'scaler' | 'checklist';
};

const STARTER_ADMIN: StarterAction[] = [
  {
    label: 'Sacar presupuesto',
    hint: 'Escribe o pega tu receta y tamaño',
    icon: Calculator,
    template: 'Presupuesto de receta:\nNombre: \nTamaño: \nIngredientes:\n',
  },
  {
    label: 'Historial de precios',
    hint: 'Escribe el producto para ver su Top 3',
    icon: History,
    template: 'Historial de ',
  },
  {
    label: 'Comparar producto',
    hint: 'Evalúa un precio frente a tu historial',
    icon: ArrowLeftRight,
    template: 'Comparar producto: ',
  },
  {
    label: 'Cambiar tamaño o porción',
    hint: 'Escala tortas: 1/4, 1/2, 3/4 y 1 kg',
    icon: Scale,
    view: 'scaler',
  },
  {
    label: 'Checklist de faltantes',
    hint: 'Anota precios y tamaños en el super',
    icon: ClipboardCheck,
    view: 'checklist',
  },
];

const STARTER_MAMA: StarterAction[] = [
  {
    label: 'Sacar presupuesto',
    hint: 'Escribe o pega tu receta nueva',
    icon: Calculator,
    template: 'Presupuesto de receta:\nNombre: \nTamaño: \nIngredientes:\n',
  },
  {
    label: 'Historial de precios',
    hint: 'Escribe el producto para ver su Top 3',
    icon: History,
    template: 'Historial de ',
  },
  {
    label: 'Comparar producto',
    hint: 'Revisa si conviene un precio en tienda',
    icon: ArrowLeftRight,
    template: 'Comparar producto: ',
  },
  {
    label: 'Cambiar tamaño o porción',
    hint: 'Escala tortas: 1/4, 1/2, 3/4 y 1 kg',
    icon: Scale,
    view: 'scaler',
  },
  {
    label: 'Checklist de faltantes',
    hint: 'Anota precios y tamaños en el super',
    icon: ClipboardCheck,
    view: 'checklist',
  },
];

export const CaneliaMiniApp: React.FC = () => {
  const [session, setSession] = useState<AssistantSessionUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [previewRole, setPreviewRole] = useState<AssistantRole>('admin');

  const [threads, setThreads] = useState<AssistantThread[]>([]);
  const [activeThread, setActiveThread] = useState<AssistantThread | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [drafts, setDrafts] = useState<EditableDraftCard[]>([]);
  const [messageDraftCards, setMessageDraftCards] = useState<Record<string, EditableDraftCard>>({});

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [streamingText, setStreamingText] = useState('');
  const [streamingCards, setStreamingCards] = useState<AssistantCardData[]>([]);
  const [streamingDrafts, setStreamingDrafts] = useState<EditableDraftCard[]>([]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'chat' | 'drafts' | 'scaler' | 'checklist'>('chat');

  const [scalerItems, setScalerItems] = useState<CatalogScalerProduct[]>([]);
  const [scalerLoading, setScalerLoading] = useState(false);
  const [checklistItems, setChecklistItems] = useState<MissingPriceChecklistItem[]>([]);
  const [checklistLoading, setChecklistLoading] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const pendingDraftsCount = drafts.filter((d) => d.status === 'pending').length;
  const pendingChecklistCount = checklistItems.filter((i) => i.status === 'pending').length;

  useEffect(() => {
    initTelegramWebAppShell();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingSession(true);
    setAuthError(null);
    fetchAssistantSession(previewRole)
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok || !res.user) {
          setAuthError(res.error || 'No autorizado para usar el asistente.');
          setSession(null);
          return;
        }
        setSession(res.user);
        const [thrList, drfList, chkRes] = await Promise.all([
          fetchAssistantThreads(previewRole),
          fetchEditableDrafts(previewRole),
          fetchMissingChecklist(previewRole).catch(() => null),
        ]);
        if (cancelled) return;
        setThreads(thrList);
        setDrafts(drfList);
        if (chkRes && chkRes.ok) {
          setChecklistItems(chkRes.items || []);
        }
        const draftMap: Record<string, EditableDraftCard> = {};
        for (const d of drfList) draftMap[d.id] = d;
        setMessageDraftCards(draftMap);

        // Open deep-linked thread (?thread=...) if present
        const urlParams = new URLSearchParams(window.location.search);
        const linkedThreadId = urlParams.get('thread');
        if (linkedThreadId) {
          const detail = await fetchThreadDetail(linkedThreadId, previewRole);
          if (detail && !cancelled) {
            setActiveThread(detail.thread);
            setMessages(detail.messages);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setAuthError(err?.message || 'Error conectando con el servidor.');
      })
      .finally(() => {
        if (!cancelled) setLoadingSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewRole]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, streamingText, streamingCards, statusText]);

  const handleSelectThread = async (threadId: string) => {
    triggerHaptic('light');
    setDrawerOpen(false);
    setViewMode('chat');
    const detail = await fetchThreadDetail(threadId, previewRole);
    if (detail) {
      setActiveThread(detail.thread);
      setMessages(detail.messages);
    }
  };

  const handleNewChat = async () => {
    triggerHaptic('light');
    setActiveThread(null);
    setMessages([]);
    setStreamingCards([]);
    setStreamingDrafts([]);
    setStreamingText('');
    setViewMode('chat');
    setDrawerOpen(false);
    textareaRef.current?.focus();
  };

  const openScalerView = async () => {
    triggerHaptic('light');
    setDrawerOpen(false);
    setViewMode('scaler');
    setScalerLoading(true);
    try {
      const res = await fetchCatalogScaler(previewRole);
      if (res.ok && Array.isArray(res.items)) {
        setScalerItems(res.items);
      }
    } finally {
      setScalerLoading(false);
    }
  };

  const openChecklistView = async () => {
    triggerHaptic('light');
    setDrawerOpen(false);
    setViewMode('checklist');
    setChecklistLoading(true);
    try {
      const res = await fetchMissingChecklist(previewRole);
      if (res.ok && Array.isArray(res.items)) {
        setChecklistItems(res.items);
      }
    } finally {
      setChecklistLoading(false);
    }
  };

  const handleAddChecklist = async (payload: { nombre: string; nota?: string }) => {
    const res = await addChecklistItem(payload, previewRole);
    if (res.ok && res.item) {
      triggerHaptic('success');
      setChecklistItems((prev) => [res.item!, ...prev]);
    } else {
      triggerHaptic('error');
    }
  };

  const handleResolveChecklist = async (payload: {
    id: string;
    nombre: string;
    precio: string;
    moneda: 'USD' | 'Bs';
    pesoOContenido?: string;
    proveedor?: string;
    recetas?: string[];
  }): Promise<boolean> => {
    const res = await resolveChecklistItem(payload, previewRole);
    if (res.ok && res.item) {
      triggerHaptic('success');
      setChecklistItems((prev) => {
        const exists = prev.some((x) => x.id === res.item!.id);
        if (exists) return prev.map((x) => (x.id === res.item!.id ? { ...x, ...res.item! } : x));
        return [res.item!, ...prev];
      });
      return true;
    }
    triggerHaptic('error');
    return false;
  };

  const handleDeleteChecklist = async (id: string) => {
    const ok = await deleteChecklistItem(id, previewRole);
    if (ok) {
      setChecklistItems((prev) => prev.filter((x) => x.id !== id));
    }
  };

  const handlePrefillPrompt = (template: string) => {
    triggerHaptic('light');
    setViewMode('chat');
    setInput(template);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
      el.style.overflowY = el.scrollHeight > 140 ? 'auto' : 'hidden';
      el.setSelectionRange(template.length, template.length);
    });
  };

  const handleDeleteThread = async (threadId: string) => {
    const ok = await removeAssistantThread(threadId, previewRole);
    if (!ok) return;
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (activeThread?.id === threadId) {
      setActiveThread(null);
      setMessages([]);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending || !session) return;

    triggerHaptic('light');
    setViewMode('chat');
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.overflowY = 'hidden';
    }
    setSending(true);
    setStatusText('Conectando con Firebase...');
    setStreamingText('');
    setStreamingCards([]);
    setStreamingDrafts([]);

    let targetThreadId = activeThread?.id;
    if (!targetThreadId) {
      const created = await createNewAssistantThread(text.split('\n')[0].slice(0, 56), previewRole);
      if (created) {
        targetThreadId = created.id;
        setActiveThread(created);
        setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      }
    }

    const tempUserMsg: AssistantMessage = {
      id: `local-${Date.now()}`,
      role: 'user',
      text,
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    let finalMessage: AssistantMessage | null = null;
    try {
      await streamAssistantChat({
        message: text,
        threadId: targetThreadId,
        previewRole,
        onEvent: (ev) => {
          if (ev.type === 'status') {
            setStatusText(ev.text);
          } else if (ev.type === 'card') {
            setStreamingCards((prev) => [...prev, ev.card]);
          } else if (ev.type === 'draft') {
            setStreamingDrafts((prev) => [...prev, ev.draft]);
            setDrafts((prev) => [ev.draft, ...prev.filter((d) => d.id !== ev.draft.id)]);
            setMessageDraftCards((prev) => ({ ...prev, [ev.draft.id]: ev.draft }));
          } else if (ev.type === 'delta') {
            setStatusText('');
            setStreamingText((prev) => prev + ev.text);
          } else if (ev.type === 'done') {
            finalMessage = ev.message;
            setActiveThread(ev.thread);
            setThreads((prev) => [ev.thread, ...prev.filter((t) => t.id !== ev.thread.id)]);
            triggerHaptic('success');
          } else if (ev.type === 'error') {
            triggerHaptic('error');
            finalMessage = {
              id: `err-${Date.now()}`,
              role: 'assistant',
              text: ev.error,
              createdAt: Date.now(),
              error: true,
            };
          }
        },
      });
    } catch (err: any) {
      finalMessage = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        text: err?.message || 'Error de conexión. Intenta nuevamente.',
        createdAt: Date.now(),
        error: true,
      };
    }

    if (finalMessage) {
      setMessages((prev) => [...prev, finalMessage!]);
    }
    setStreamingText('');
    setStreamingCards([]);
    setStreamingDrafts([]);
    setStatusText('');
    setSending(false);
  };

  const handleConfirmDraft = async (draftId: string, edited: Partial<EditableDraftCard>) => {
    const res = await confirmEditableDraft(draftId, edited, previewRole);
    if (res.ok && res.draft) {
      triggerHaptic('success');
      setDrafts((prev) => prev.map((d) => (d.id === draftId ? res.draft! : d)));
      setMessageDraftCards((prev) => ({ ...prev, [draftId]: res.draft! }));
    } else {
      triggerHaptic('error');
    }
  };

  const handleCancelDraft = async (draftId: string) => {
    const res = await cancelEditableDraft(draftId, previewRole);
    if (res.ok && res.draft) {
      setDrafts((prev) => prev.map((d) => (d.id === draftId ? res.draft! : d)));
      setMessageDraftCards((prev) => ({ ...prev, [draftId]: res.draft! }));
    }
  };

  const renderCard = (card: AssistantCardData, key: string) => {
    if (card.kind === 'budget') {
      return <BudgetCardView key={key} data={card} onQuickPrompt={(t) => handleSend(t)} />;
    }
    if (card.kind === 'price_history') {
      return (
        <PriceHistoryCardView
          key={key}
          data={card}
          onQuickPrompt={(t) => handleSend(t)}
          disabled={sending}
        />
      );
    }
    if (card.kind === 'disambiguation') {
      return (
        <DisambiguationCardView
          key={key}
          data={card}
          onQuickPrompt={(t) => handleSend(t)}
          disabled={sending}
        />
      );
    }
    if (card.kind === 'offer_verdict') {
      return <OfferVerdictCardView key={key} data={card} />;
    }
    if (card.kind === 'finance_summary') {
      return <FinanceSummaryCardView key={key} data={card} />;
    }
    return null;
  };

  if (loadingSession) {
    return (
      <div className="min-h-[100dvh] bg-[#040508] text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-4">
          <img
            src="/logo-canelia-white-256.png"
            alt="Canelia"
            className="h-8 w-auto mx-auto object-contain opacity-95"
          />
          <div className="w-7 h-7 mx-auto rounded-full border-2 border-[#F8801D]/25 border-t-[#F8801D] animate-spin" />
          <div className="text-xs text-slate-400">Abriendo asistente...</div>
        </div>
      </div>
    );
  }

  if (authError || !session) {
    return (
      <div className="min-h-[100dvh] bg-[#040508] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl border border-white/10 bg-[#0d1018] p-6 text-center space-y-3">
          <img
            src="/logo-canelia-white-256.png"
            alt="Canelia"
            className="h-7 w-auto mx-auto object-contain opacity-95 mb-1"
          />
          <h1 className="text-lg font-semibold text-white">Acceso restringido</h1>
          <p className="text-xs text-slate-400 leading-relaxed">{authError}</p>
        </div>
      </div>
    );
  }

  const starters = session.role === 'admin' ? STARTER_ADMIN : STARTER_MAMA;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#090b10]">
      <div className="p-4 border-b border-white/[0.07] flex items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <img
            src="/logo-canelia-white-256.png"
            alt="Canelia"
            className="h-6 w-auto object-contain object-left"
          />
          <div className="text-xs text-slate-400 truncate">
            {session.displayName} · {session.role === 'admin' ? 'Admin' : 'Cocina y compras'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-white"
          aria-label="Cerrar menú"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-3 space-y-1.5 border-b border-white/[0.07]">
        <button
          type="button"
          onClick={handleNewChat}
          className="w-full min-h-[44px] px-3 rounded-xl bg-[#F8801D] hover:bg-[#ff943a] text-[#040508] text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
        >
          <MessageSquarePlus className="w-4 h-4" />
          <span>Nueva conversación</span>
        </button>
        <button
          type="button"
          onClick={openScalerView}
          className={`w-full min-h-[44px] px-3 rounded-xl text-xs font-medium flex items-center gap-2 transition-colors ${
            viewMode === 'scaler'
              ? 'bg-white/10 text-white'
              : 'text-slate-300 hover:bg-white/[0.05]'
          }`}
        >
          <Scale className="w-4 h-4" />
          <span>Cambiar tamaño o porción</span>
        </button>
        <button
          type="button"
          onClick={openChecklistView}
          className={`w-full min-h-[44px] px-3 rounded-xl text-xs font-medium flex items-center justify-between transition-colors ${
            viewMode === 'checklist'
              ? 'bg-white/10 text-white'
              : 'text-slate-300 hover:bg-white/[0.05]'
          }`}
        >
          <span className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4" />
            <span>Checklist de faltantes</span>
          </span>
          <span className="tabular-nums text-xs text-amber-400">{pendingChecklistCount}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setViewMode('drafts');
            setDrawerOpen(false);
            fetchEditableDrafts(previewRole).then((list) => {
              setDrafts(list);
              const m: Record<string, EditableDraftCard> = {};
              for (const d of list) m[d.id] = d;
              setMessageDraftCards(m);
            });
          }}
          className={`w-full min-h-[44px] px-3 rounded-xl text-xs font-medium flex items-center justify-between transition-colors ${
            viewMode === 'drafts'
              ? 'bg-white/10 text-white'
              : 'text-slate-300 hover:bg-white/[0.05]'
          }`}
        >
          <span className="flex items-center gap-2">
            <Inbox className="w-4 h-4" />
            <span>Borradores pendientes</span>
          </span>
          <span className="tabular-nums text-xs text-[#F8801D]">{pendingDraftsCount}</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {threads.length === 0 ? (
          <div className="p-4 text-xs text-slate-500 text-center">
            Aún no hay conversaciones guardadas.
          </div>
        ) : (
          threads.map((t) => (
            <div
              key={t.id}
              className={`group rounded-xl flex items-center gap-1 transition-colors ${
                activeThread?.id === t.id && viewMode === 'chat'
                  ? 'bg-white/10 text-white'
                  : 'text-slate-300 hover:bg-white/[0.04]'
              }`}
            >
              <button
                type="button"
                onClick={() => handleSelectThread(t.id)}
                className="flex-1 min-h-[44px] px-3 py-2 text-left min-w-0"
              >
                <div className="text-xs font-medium truncate">{t.title}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  {t.lastMessagePreview || 'Sin mensajes'}
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleDeleteThread(t.id)}
                aria-label="Eliminar conversación"
                className="min-h-[40px] min-w-[36px] flex items-center justify-center text-slate-500 hover:text-rose-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
      </div>

      {session.isPreviewMode && (
        <div className="p-3 border-t border-white/[0.07] space-y-1.5">
          <div className="text-[11px] text-slate-400">Simular rol (vista previa)</div>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-white/[0.04]">
            {(['admin', 'mama'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setPreviewRole(r)}
                className={`min-h-[36px] rounded-md text-xs font-medium transition-colors ${
                  previewRole === r ? 'bg-[#F8801D] text-[#040508]' : 'text-slate-300'
                }`}
              >
                {r === 'admin' ? 'Admin' : 'Mamá'}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="h-[100dvh] w-full bg-[#040508] text-slate-100 flex overflow-hidden">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block w-72 shrink-0 border-r border-white/[0.07]">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-80 max-w-[85vw] h-full border-r border-white/10 shadow-2xl">
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label="Cerrar fondo"
            onClick={() => setDrawerOpen(false)}
            className="flex-1 bg-black/60"
          />
        </div>
      )}

      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Compact sticky header (<= 56px) */}
        <header className="h-14 shrink-0 px-3 sm:px-5 border-b border-white/[0.07] bg-[#040508]/95 backdrop-blur-md flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Abrir historial"
              className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-300 hover:text-white"
            >
              <Menu className="w-5 h-5" />
            </button>
            {viewMode !== 'chat' && (
              <button
                type="button"
                onClick={() => setViewMode('chat')}
                aria-label="Volver al chat"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-300 hover:text-white"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-white truncate">
                {viewMode === 'drafts'
                  ? 'Borradores editables'
                  : viewMode === 'scaler'
                  ? 'Cambiar tamaño o porción'
                  : viewMode === 'checklist'
                  ? 'Checklist de faltantes'
                  : activeThread?.title || 'Asistente Canelia'}
              </h1>
              <div className="text-[11px] text-slate-400 truncate tabular-nums">
                BCV {session.usdRate.toFixed(2).replace('.', ',')} Bs/$ ·{' '}
                {session.role === 'admin' ? 'Admin' : 'Cocina y compras'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openChecklistView}
              aria-label="Checklist de faltantes"
              className={`min-h-[40px] px-2.5 rounded-xl border text-xs whitespace-nowrap shrink-0 flex items-center gap-1 tabular-nums ${
                viewMode === 'checklist'
                  ? 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                  : 'border-white/10 text-slate-200 hover:bg-white/[0.05]'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>{pendingChecklistCount}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode(viewMode === 'drafts' ? 'chat' : 'drafts')}
              aria-label="Borradores pendientes"
              className={`min-h-[40px] px-2.5 rounded-xl border text-xs whitespace-nowrap shrink-0 flex items-center gap-1 tabular-nums ${
                viewMode === 'drafts'
                  ? 'border-[#F8801D]/50 bg-[#F8801D]/10 text-[#F8801D]'
                  : 'border-white/10 text-slate-200 hover:bg-white/[0.05]'
              }`}
            >
              <Inbox className="w-4 h-4" />
              <span>{pendingDraftsCount}</span>
            </button>
          </div>
        </header>

        {/* Scrollable body */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
          {viewMode === 'scaler' ? (
            <ScalerView
              items={scalerItems}
              usdRate={session.usdRate}
              loading={scalerLoading}
              onAskInChat={(prompt) => handleSend(prompt)}
            />
          ) : viewMode === 'checklist' ? (
            <MissingChecklistView
              items={checklistItems}
              usdRate={session.usdRate}
              loading={checklistLoading}
              onAdd={handleAddChecklist}
              onResolve={handleResolveChecklist}
              onDelete={handleDeleteChecklist}
            />
          ) : viewMode === 'drafts' ? (
            <div className="max-w-2xl mx-auto space-y-4">
              <p className="text-xs text-slate-400">
                Aquí aparecen las compras y precios enviados desde Telegram o creados aquí. Revisa, edita si hace falta y pulsa Confirmar.
              </p>
              {drafts.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.08] bg-[#0d1018] p-8 text-center text-xs text-slate-400">
                  No hay borradores en este momento.
                </div>
              ) : (
                drafts.map((d) => (
                  <EditableDraftCardView
                    key={d.id}
                    draft={d}
                    onConfirm={handleConfirmDraft}
                    onCancel={handleCancelDraft}
                  />
                ))
              )}
            </div>
          ) : (
            <div className="max-w-2xl mx-auto space-y-5">
              {messages.length === 0 && !sending && (
                <div className="pt-4 pb-4 space-y-5">
                  <div className="space-y-2">
                    <img
                      src="/logo-canelia-white-256.png"
                      alt="Canelia"
                      className="h-8 w-auto object-contain object-left mb-1"
                    />
                    <h2 className="text-2xl font-semibold text-white tracking-tight text-balance">
                      Hola, {session.displayName}. ¿Qué calculamos hoy?
                    </h2>
                    <p className="text-sm text-slate-400 leading-relaxed max-w-xl">
                      Conectado en vivo a tus compras, recetas y tasa BCV. Toda compra, precio o receta nueva se muestra en tarjeta editable antes de guardar.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {starters.map((s) => {
                      const Icon = s.icon;
                      return (
                        <button
                          key={s.label}
                          type="button"
                          onClick={() => {
                            if (s.view === 'scaler') openScalerView();
                            else if (s.view === 'checklist') openChecklistView();
                            else if (s.template) handlePrefillPrompt(s.template);
                          }}
                          className="group min-h-[60px] p-3.5 rounded-2xl border border-white/[0.08] bg-[#0d1018] hover:border-[#F8801D]/45 flex items-center gap-3 text-left transition-colors cursor-pointer"
                        >
                          <span className="w-10 h-10 rounded-xl border border-white/[0.07] bg-white/[0.03] group-hover:border-[#F8801D]/35 group-hover:bg-[#F8801D]/[0.08] text-slate-300 group-hover:text-[#F8801D] flex items-center justify-center shrink-0 transition-colors">
                            <Icon className="w-[18px] h-[18px]" strokeWidth={1.65} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-white flex items-center justify-between gap-2">
                              <span className="truncate">{s.label}</span>
                              {s.view === 'checklist' && pendingChecklistCount > 0 && (
                                <span className="text-xs font-semibold text-amber-400 tabular-nums shrink-0">
                                  {pendingChecklistCount}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5 line-clamp-1">{s.hint}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={msg.role === 'user' ? 'flex justify-end' : 'space-y-3'}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl bg-[#F8801D] text-[#040508] px-4 py-2.5 text-sm font-medium whitespace-pre-wrap leading-relaxed">
                      {msg.text}
                    </div>
                  ) : (
                    <>
                      {msg.cards?.map((card, cIdx) => renderCard(card, `${msg.id}-c-${cIdx}`))}
                      {msg.draftIds?.map((id) => {
                        const d = messageDraftCards[id];
                        if (!d) return null;
                        return (
                          <EditableDraftCardView
                            key={`${msg.id}-d-${id}`}
                            draft={d}
                            onConfirm={handleConfirmDraft}
                            onCancel={handleCancelDraft}
                          />
                        );
                      })}
                      <div
                        className={`text-sm leading-relaxed whitespace-pre-wrap ${
                          msg.error ? 'text-rose-300' : 'text-slate-200'
                        }`}
                      >
                        {renderLightMarkdown(msg.text)}
                      </div>
                    </>
                  )}
                </div>
              ))}

              {sending && (
                <div className="space-y-3">
                  {streamingCards.map((c, idx) => renderCard(c, `stream-c-${idx}`))}
                  {streamingDrafts.map((d) => (
                    <EditableDraftCardView
                      key={`stream-d-${d.id}`}
                      draft={messageDraftCards[d.id] || d}
                      onConfirm={handleConfirmDraft}
                      onCancel={handleCancelDraft}
                    />
                  ))}
                  {statusText && (
                    <div className="text-xs text-slate-400">{statusText}</div>
                  )}
                  {streamingText && (
                    <div className="text-sm leading-relaxed whitespace-pre-wrap text-slate-200">
                      {renderLightMarkdown(streamingText)}
                    </div>
                  )}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </main>

        {/* Bottom composer */}
        {viewMode === 'chat' && (
          <footer className="shrink-0 px-3 sm:px-6 pt-3 pb-[calc(1.75rem+env(safe-area-inset-bottom))] border-t border-white/[0.07] bg-[#040508]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="max-w-2xl mx-auto flex items-end gap-2"
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = 'auto';
                  const nextHeight = Math.min(e.target.scrollHeight, 140);
                  e.target.style.height = `${nextHeight}px`;
                  e.target.style.overflowY = e.target.scrollHeight > 140 ? 'auto' : 'hidden';
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Escribe tu pregunta o pega una receta..."
                className="flex-1 min-h-[44px] max-h-[140px] px-3.5 py-2.5 rounded-2xl bg-[#0d1018] border border-white/12 text-sm leading-snug text-white placeholder-slate-500 resize-none overflow-hidden focus:outline-hidden focus:border-[#F8801D]"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Enviar consulta"
                className="h-[44px] w-[44px] shrink-0 rounded-2xl bg-[#F8801D] hover:bg-[#ff943a] disabled:opacity-40 text-[#040508] flex items-center justify-center transition-colors"
              >
                <ArrowUp className="w-5 h-5" />
              </button>
            </form>
          </footer>
        )}
      </div>
    </div>
  );
};
