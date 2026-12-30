import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Calculator,
  ClipboardCheck,
  History,
  Home,
  Loader2,
  Menu,
  MessageSquarePlus,
  Mic,
  Scale,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import iconPresupuesto from '../../assets/images/icon_presupuesto_clean.webp';
import iconCompras from '../../assets/images/icon_compras_clean.webp';
import iconTamano from '../../assets/images/icon_tamano_clean.webp';
import iconRegistrar from '../../assets/images/icon_registrar_clean.webp';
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
  saveAssistantRates,
  streamAssistantChat,
  transcribeVoiceNote,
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
      <strong key={idx} className="font-semibold text-[#41230F]">
        {p.slice(2, -2)}
      </strong>
    ) : (
      <React.Fragment key={idx}>{p}</React.Fragment>
    )
  );
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',').pop() || '' : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el audio grabado.'));
    reader.readAsDataURL(blob);
  });
}

type StarterAction = {
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  illustration: string;
  template?: string;
  view?: 'scaler' | 'checklist';
};

const STARTER_ACTIONS: StarterAction[] = [
  {
    label: 'Sacar presupuesto',
    hint: 'Escribe o pega tu receta y tamaño',
    icon: Calculator,
    illustration: iconPresupuesto,
    template: 'Presupuesto de receta:\nNombre: \nTamaño: \nIngredientes:\n',
  },
  {
    label: 'Compras anteriores',
    hint: 'Cuándo y dónde compraste cada insumo',
    icon: History,
    illustration: iconCompras,
    template: 'Compras anteriores de ',
  },
  {
    label: 'Cambiar tamaño o porción',
    hint: 'Escala tortas: 1/4, 1/2, 3/4 y 1 kg',
    icon: Scale,
    illustration: iconTamano,
    view: 'scaler',
  },
  {
    label: 'Precios por registrar',
    hint: 'Anota precios y tamaños en el super',
    icon: ClipboardCheck,
    illustration: iconRegistrar,
    view: 'checklist',
  },
];

const STARTER_ADMIN = STARTER_ACTIONS;
const STARTER_MAMA = STARTER_ACTIONS;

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
  const [viewMode, setViewMode] = useState<'chat' | 'scaler' | 'checklist'>('chat');

  const [scalerItems, setScalerItems] = useState<CatalogScalerProduct[]>([]);
  const [scalerLoading, setScalerLoading] = useState(false);
  const [checklistItems, setChecklistItems] = useState<MissingPriceChecklistItem[]>([]);
  const [checklistLoading, setChecklistLoading] = useState(false);

  // Voice recording & transcription state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [brokenStarterImages, setBrokenStarterImages] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const speechRecognitionRef = useRef<any>(null);
  const cancelRecordingRef = useRef<boolean>(false);
  const handleSendRef = useRef<(overrideText?: string) => Promise<void>>(async () => {});
  const scrollRafRef = useRef<number | null>(null);

  const pendingChecklistCount = checklistItems.filter((i) => i.status === 'pending').length;

  useEffect(() => {
    const root = document.documentElement;
    const hadDark = root.classList.contains('dark');
    const prevBg = root.style.backgroundColor;
    const prevScheme = root.style.colorScheme;
    root.classList.remove('dark');
    root.classList.add('light', 'miniapp-light');
    root.style.backgroundColor = '#F3E9DD';
    root.style.colorScheme = 'light';
    initTelegramWebAppShell();

    return () => {
      root.classList.remove('miniapp-light');
      if (hadDark) {
        root.classList.remove('light');
        root.classList.add('dark');
      }
      root.style.backgroundColor = prevBg;
      root.style.colorScheme = prevScheme;
    };
  }, []);

  // Clean up any active microphone stream on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore
        }
      }
    };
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
        setLoadingSession(false);

        const urlParams = new URLSearchParams(window.location.search);
        const linkedThreadId = urlParams.get('thread');

        // Load threads, drafts, checklist, and optional deep-linked thread in parallel without blocking initial screen paint
        fetchAssistantThreads(previewRole)
          .then((thrList) => {
            if (!cancelled) setThreads(thrList);
          })
          .catch(() => {});

        fetchEditableDrafts(previewRole)
          .then((drfList) => {
            if (cancelled) return;
            setDrafts(drfList);
            const draftMap: Record<string, EditableDraftCard> = {};
            for (const d of drfList) draftMap[d.id] = d;
            setMessageDraftCards(draftMap);
          })
          .catch(() => {});

        fetchMissingChecklist(previewRole)
          .then((chkRes) => {
            if (!cancelled && chkRes && chkRes.ok) {
              setChecklistItems(chkRes.items || []);
            }
          })
          .catch(() => {});

        if (linkedThreadId) {
          fetchThreadDetail(linkedThreadId, previewRole)
            .then((detail) => {
              if (detail && !cancelled) {
                setActiveThread(detail.thread);
                setMessages(detail.messages);
              }
            })
            .catch(() => {});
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

  // Smooth scroll only on discrete message/card changes
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, streamingCards, statusText]);

  // Instant rAF-throttled scroll during token streaming to prevent WebView scroll queue jank
  useEffect(() => {
    if (!streamingText) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    });
  }, [streamingText]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const resizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 148);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 148 ? 'auto' : 'hidden';
  };

  const appendTranscriptToInput = (transcript: string) => {
    const clean = transcript.trim();
    if (!clean) return;
    setInput((prev) => {
      const merged = prev.trim() ? `${prev.trim()} ${clean}` : clean;
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        resizeTextarea(el);
        el.setSelectionRange(merged.length, merged.length);
      });
      return merged;
    });
  };

  const clearRecordTimer = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setRecordSeconds(0);
  };

  const releaseMicStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  const stopRecordingAndTranscribe = () => {
    triggerHaptic('light');
    cancelRecordingRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      clearRecordTimer();
      return;
    }
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecognitionRef.current = null;
      setIsRecording(false);
      clearRecordTimer();
    }
  };

  const cancelRecording = () => {
    triggerHaptic('light');
    cancelRecordingRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecognitionRef.current = null;
    }
    releaseMicStream();
    clearRecordTimer();
    setIsRecording(false);
    setVoiceError(null);
  };

  const startVoiceRecording = async () => {
    if (sending || isTranscribing) return;
    setVoiceError(null);
    triggerHaptic('light');

    // Primary path: MediaRecorder -> server-side gemini-3.5-transcribe (works reliably in Telegram WebView / iOS / Android)
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];
        cancelRecordingRef.current = false;

        const mimeType = pickSupportedAudioMimeType();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          releaseMicStream();
          clearRecordTimer();
          setIsRecording(false);

          if (cancelRecordingRef.current) {
            audioChunksRef.current = [];
            return;
          }

          const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: resolvedMime });
          audioChunksRef.current = [];

          if (blob.size < 400) {
            setVoiceError('La grabación fue muy corta. Intenta hablar al menos 1 segundo.');
            return;
          }

          setIsTranscribing(true);
          try {
            const base64 = await blobToBase64(blob);
            const result = await transcribeVoiceNote(
              { audioBase64: base64, mimeType: resolvedMime },
              previewRole
            );
            if (result.ok && result.text) {
              triggerHaptic('success');
              appendTranscriptToInput(result.text);
            } else {
              triggerHaptic('error');
              setVoiceError(result.error || 'No se pudo transcribir el audio.');
            }
          } catch (err: any) {
            triggerHaptic('error');
            setVoiceError(err?.message || 'Error enviando el audio para transcribir.');
          } finally {
            setIsTranscribing(false);
          }
        };

        recorder.start(250);
        setIsRecording(true);
        setRecordSeconds(0);
        recordTimerRef.current = window.setInterval(() => {
          setRecordSeconds((prev) => {
            const next = prev + 1;
            // Safety cap at 90s for fast transcription
            if (next >= 90 && mediaRecorderRef.current?.state === 'recording') {
              mediaRecorderRef.current.stop();
            }
            return next;
          });
        }, 1000);
        return;
      } catch (err: any) {
        releaseMicStream();
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          setVoiceError('Permiso de micrófono denegado. Actívalo en los ajustes de tu navegador o Telegram.');
          return;
        }
        // Fall through to SpeechRecognition if MediaRecorder setup failed
      }
    }

    // Fallback: browser Web Speech API
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'es-VE';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        speechRecognitionRef.current = rec;

        rec.onresult = (event: any) => {
          const transcript = event?.results?.[0]?.[0]?.transcript || '';
          if (transcript) {
            triggerHaptic('success');
            appendTranscriptToInput(transcript);
          }
        };
        rec.onerror = () => {
          setVoiceError('No se pudo escuchar el audio. Intenta de nuevo.');
          setIsRecording(false);
          clearRecordTimer();
        };
        rec.onend = () => {
          speechRecognitionRef.current = null;
          setIsRecording(false);
          clearRecordTimer();
        };

        rec.start();
        setIsRecording(true);
        setRecordSeconds(0);
        recordTimerRef.current = window.setInterval(() => {
          setRecordSeconds((prev) => prev + 1);
        }, 1000);
        return;
      } catch {
        setVoiceError('El dictado por voz no está disponible en este dispositivo.');
        return;
      }
    }

    setVoiceError('Este navegador o WebView no permite grabar audio.');
  };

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
    setStatusText('');
    setViewMode('chat');
    setDrawerOpen(false);
    textareaRef.current?.focus();
  };

  const handleGoHome = () => {
    triggerHaptic('light');
    setActiveThread(null);
    setMessages([]);
    setStreamingCards([]);
    setStreamingDrafts([]);
    setStreamingText('');
    setStatusText('');
    setViewMode('chat');
    setDrawerOpen(false);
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
      resizeTextarea(el);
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
    setVoiceError(null);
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

    const targetThreadId = activeThread?.id;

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

  handleSendRef.current = handleSend;

  const handleQuickPromptStable = useCallback((text: string) => {
    void handleSendRef.current(text);
  }, []);

  const handleConfirmDraft = useCallback(async (draftId: string, edited: Partial<EditableDraftCard>) => {
    const res = await confirmEditableDraft(draftId, edited, previewRole);
    if (res.ok && res.draft) {
      triggerHaptic('success');
      setDrafts((prev) => prev.map((d) => (d.id === draftId ? res.draft! : d)));
      setMessageDraftCards((prev) => ({ ...prev, [draftId]: res.draft! }));
    } else {
      triggerHaptic('error');
    }
  }, [previewRole]);

  const handleCancelDraft = useCallback(async (draftId: string) => {
    const res = await cancelEditableDraft(draftId, previewRole);
    if (res.ok && res.draft) {
      setDrafts((prev) => prev.map((d) => (d.id === draftId ? res.draft! : d)));
      setMessageDraftCards((prev) => ({ ...prev, [draftId]: res.draft! }));
    }
  }, [previewRole]);

  const handleSaveEurRate = useCallback(async (newEurRate: number) => {
    setSession((prev) =>
      prev
        ? {
            ...prev,
            eurRate: newEurRate,
            eurSource: 'Configuración (settings/costConfig)',
          }
        : prev
    );
    await saveAssistantRates({ tasaEuro: newEurRate }, previewRole);
  }, [previewRole]);

  const renderCard = (card: AssistantCardData, key: string) => {
    if (card.kind === 'budget') {
      return (
        <BudgetCardView
          key={key}
          data={card}
          usdRate={session?.usdRate}
          eurRate={session?.eurRate}
          eurSource={session?.eurSource}
          onSaveEurRate={handleSaveEurRate}
          onQuickPrompt={handleQuickPromptStable}
        />
      );
    }
    if (card.kind === 'price_history') {
      return (
        <PriceHistoryCardView
          key={key}
          data={card}
          onQuickPrompt={handleQuickPromptStable}
          disabled={sending}
        />
      );
    }
    if (card.kind === 'disambiguation') {
      return (
        <DisambiguationCardView
          key={key}
          data={card}
          onQuickPrompt={handleQuickPromptStable}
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
      <div className="min-h-[100dvh] bg-[#F3E9DD] text-[#41230F] flex items-center justify-center p-6">
        <div className="text-center space-y-4">
          <img
            src="/logo-canelia-dark.png"
            alt="Canelia"
            className="h-8 w-auto mx-auto object-contain"
          />
          <div className="w-7 h-7 mx-auto rounded-full border-2 border-[#F8801D]/25 border-t-[#F8801D] animate-spin" />
          <div className="text-xs font-medium text-[#734A2D]">Abriendo asistente...</div>
        </div>
      </div>
    );
  }

  if (authError || !session) {
    return (
      <div className="min-h-[100dvh] bg-[#F3E9DD] text-[#41230F] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl border border-[#E2C7A6] bg-[#FFFBF7] p-6 text-center space-y-3 shadow-[0_8px_28px_rgba(65,35,15,0.08)]">
          <img
            src="/logo-canelia-dark.png"
            alt="Canelia"
            className="h-7 w-auto mx-auto object-contain mb-1"
          />
          <h1 className="text-lg font-semibold text-[#41230F]">Acceso restringido</h1>
          <p className="text-xs text-[#734A2D] leading-relaxed">{authError}</p>
        </div>
      </div>
    );
  }

  const starters = session.role === 'admin' ? STARTER_ADMIN : STARTER_MAMA;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#FBF1EB]">
      <div className="p-4 border-b border-[#EAD2B5] flex items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <img
            src="/logo-canelia-dark.png"
            alt="Canelia"
            className="h-4 w-auto object-contain object-left"
          />
          <div className="text-xs text-[#734A2D] truncate">
            {session.displayName} · {session.role === 'admin' ? 'Admin' : 'Cocina y compras'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-[#734A2D] hover:text-[#41230F] cursor-pointer"
          aria-label="Cerrar menú"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-3 border-b border-[#EAD2B5]">
        <button
          type="button"
          onClick={handleNewChat}
          className="w-full min-h-[44px] px-3 rounded-xl bg-[#F8801D] hover:bg-[#E87114] text-[#41230F] text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <MessageSquarePlus className="w-4 h-4" />
          <span>Nueva conversación</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {threads.length === 0 ? (
          <div className="p-4 text-xs text-[#734A2D] text-center">
            Aún no hay conversaciones guardadas.
          </div>
        ) : (
          threads.map((t) => (
            <div
              key={t.id}
              className={`group rounded-xl flex items-center gap-1 transition-colors ${
                activeThread?.id === t.id && viewMode === 'chat'
                  ? 'bg-[#FFEAD5] text-[#41230F]'
                  : 'text-[#5E3A20] hover:bg-[#F3E9DD]'
              }`}
            >
              <button
                type="button"
                onClick={() => handleSelectThread(t.id)}
                className="flex-1 min-h-[44px] px-3 py-2 text-left min-w-0 cursor-pointer"
              >
                <div className="text-xs font-semibold truncate">{t.title}</div>
                <div className="text-[11px] text-[#734A2D] truncate">
                  {t.lastMessagePreview || 'Sin mensajes'}
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleDeleteThread(t.id)}
                aria-label="Eliminar conversación"
                className="min-h-[40px] min-w-[36px] flex items-center justify-center text-[#734A2D] hover:text-[#B42318] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
      </div>

      {session.isPreviewMode && (
        <div className="p-3 border-t border-[#EAD2B5] space-y-1.5">
          <div className="text-[11px] text-[#734A2D]">Simular rol (vista previa)</div>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F3E9DD]">
            {(['admin', 'mama'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setPreviewRole(r)}
                className={`min-h-[36px] rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  previewRole === r ? 'bg-[#F8801D] text-[#41230F]' : 'text-[#5E3A20]'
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
    <div className="h-[100dvh] w-full bg-[#F3E9DD] text-[#41230F] flex overflow-hidden">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block w-72 shrink-0 border-r border-[#EAD2B5]">
        {sidebarContent}
      </aside>

      {/* Mobile drawer with smooth left-to-right slide */}
      <div
        aria-hidden={!drawerOpen}
        className={`lg:hidden fixed inset-0 z-50 flex transition-[visibility] duration-200 ${
          drawerOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
        }`}
      >
        <div
          className={`w-80 max-w-[85vw] h-full border-r border-[#E2C7A6] shadow-2xl transform transition-transform duration-200 ease-out ${
            drawerOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {sidebarContent}
        </div>
        <button
          type="button"
          aria-label="Cerrar fondo"
          tabIndex={drawerOpen ? 0 : -1}
          onClick={() => setDrawerOpen(false)}
          className={`flex-1 bg-[#41230F]/35 backdrop-blur-[1px] transition-opacity duration-200 ease-out ${
            drawerOpen ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>

      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Compact sticky header */}
        <header className="h-14 shrink-0 px-2.5 sm:px-5 border-b border-[#EAD2B5] bg-[#FBF1EB]/95 backdrop-blur-md flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Abrir historial"
              className="lg:hidden min-h-[44px] min-w-[40px] shrink-0 flex items-center justify-center text-[#5E3A20] hover:text-[#41230F] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            {viewMode !== 'chat' && (
              <button
                type="button"
                onClick={() => setViewMode('chat')}
                aria-label="Volver al chat"
                className="min-h-[44px] min-w-[40px] shrink-0 flex items-center justify-center text-[#5E3A20] hover:text-[#41230F] cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="text-sm font-semibold text-[#41230F] truncate">
                {viewMode === 'scaler'
                  ? 'Cambiar tamaño o porción'
                  : viewMode === 'checklist'
                  ? 'Precios por registrar'
                  : activeThread?.title || 'Asistente Canelia'}
              </h1>
              <div className="text-[11px] text-[#734A2D] truncate tabular-nums">
                BCV {session.usdRate.toFixed(2).replace('.', ',')} Bs/$ ·{' '}
                {session.role === 'admin' ? 'Admin' : 'Cocina y compras'}
              </div>
            </div>
          </div>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleGoHome}
              aria-label="Ir al inicio"
              title="Ir al inicio"
              className="h-[38px] w-[38px] rounded-xl bg-[#F8801D] hover:bg-[#E87114] text-[#41230F] flex items-center justify-center transition-colors cursor-pointer shadow-[0_2px_8px_rgba(248,128,29,0.28)]"
            >
              <Home className="w-[18px] h-[18px]" strokeWidth={2.2} />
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
          ) : (
            <div className="max-w-2xl mx-auto space-y-5">
              {messages.length === 0 && !sending && (
                <div className="pt-3 pb-4 space-y-5">
                  <div className="space-y-2">
                    <img
                      src="/logo-canelia-dark.png"
                      alt="Canelia"
                      className="h-5 w-auto object-contain object-left mb-1"
                    />
                    <h2 className="text-[clamp(1.05rem,4.6vw,1.35rem)] sm:text-xl font-semibold text-[#41230F] tracking-tight whitespace-nowrap truncate">
                      Hola, {session.displayName}. ¿Qué hacemos hoy?
                    </h2>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {starters.map((s) => {
                      const Icon = s.icon;
                      const showFallback = Boolean(brokenStarterImages[s.label]);
                      return (
                        <button
                          key={s.label}
                          type="button"
                          onClick={() => {
                            if (s.view === 'scaler') openScalerView();
                            else if (s.view === 'checklist') openChecklistView();
                            else if (s.template) handlePrefillPrompt(s.template);
                          }}
                          className="group rounded-3xl px-4 py-5 text-left transition-all cursor-pointer active:scale-[0.98] bg-[#FFFBF7] hover:bg-[#FFFDF9] border border-[#E2C7A6]/80 shadow-[0_2px_10px_rgba(65,35,15,0.04)] flex flex-col justify-between min-h-[208px] sm:min-h-[220px]"
                        >
                          <div className="w-full h-[108px] sm:h-[118px] flex items-center justify-center">
                            {showFallback ? (
                              <span className="w-11 h-11 rounded-full bg-[#FFF0E2] text-[#B84D04] flex items-center justify-center shrink-0">
                                <Icon className="w-5 h-5" strokeWidth={1.9} />
                              </span>
                            ) : (
                              <img
                                src={s.illustration}
                                alt={s.label}
                                decoding="async"
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setBrokenStarterImages((prev) => ({ ...prev, [s.label]: true }))
                                }
                                className={
                                  s.view === 'scaler'
                                    ? 'w-full max-h-full object-contain transition-transform duration-150 group-hover:scale-105 select-none pointer-events-none'
                                    : 'h-full w-auto max-w-full object-contain transition-transform duration-150 group-hover:scale-105 select-none pointer-events-none'
                                }
                              />
                            )}
                          </div>
                          <div className="mt-3 min-w-0">
                            <div className="text-[14px] font-semibold leading-snug text-[#41230F] flex items-center justify-between gap-2">
                              <span className="leading-tight">{s.label}</span>
                              {s.view === 'checklist' && pendingChecklistCount > 0 && (
                                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[#FFF0E2] text-[#B84D04] tabular-nums shrink-0">
                                  {pendingChecklistCount}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] leading-snug text-[#734A2D] mt-1">
                              {s.hint}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {messages.map((msg) => {
                const hasDisambiguationCard = (msg.cards || []).some(
                  (c) => c.kind === 'disambiguation'
                );
                return (
                  <div
                    key={msg.id}
                    className={msg.role === 'user' ? 'flex justify-end' : 'space-y-3'}
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-[85%] rounded-2xl bg-[#F8801D] text-[#41230F] px-4 py-2.5 text-sm font-semibold whitespace-pre-wrap leading-relaxed shadow-[0_2px_8px_rgba(248,128,29,0.25)]">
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
                        {(msg.error || (!hasDisambiguationCard && Boolean(msg.text?.trim()))) && (
                          <div
                            className={`text-sm leading-relaxed whitespace-pre-wrap ${
                              msg.error ? 'text-[#B42318] font-medium' : 'text-[#41230F]'
                            }`}
                          >
                            {renderLightMarkdown(msg.text)}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}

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
                    <div className="text-xs font-medium text-[#734A2D]">{statusText}</div>
                  )}
                  {streamingText &&
                    !streamingCards.some((c) => c.kind === 'disambiguation') && (
                      <div className="text-sm leading-relaxed whitespace-pre-wrap text-[#41230F]">
                        {renderLightMarkdown(streamingText)}
                      </div>
                    )}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </main>

        {/* Bottom Gemini-style floating composer */}
        {viewMode === 'chat' && (
          <footer className="shrink-0 px-3 sm:px-6 pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-[#F3E9DD] via-[#F3E9DD]/95 to-transparent">
            <div className="max-w-2xl mx-auto space-y-2">
              {voiceError && (
                <div className="rounded-xl border border-[#FECDCA] bg-[#FEF3F2] px-3.5 py-2 flex items-center justify-between gap-2 text-xs text-[#B42318]">
                  <span className="leading-snug">{voiceError}</span>
                  <button
                    type="button"
                    onClick={() => setVoiceError(null)}
                    aria-label="Cerrar aviso"
                    className="p-1 text-[#B42318]/80 hover:text-[#B42318] shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSend();
                }}
                className={`relative rounded-[28px] bg-[#FFFFFF] border transition-all shadow-[0_6px_24px_rgba(65,35,15,0.09)] ${
                  isRecording
                    ? 'border-[#B42318] ring-2 ring-[#B42318]/15'
                    : 'border-[#E2C7A6] focus-within:border-[#CBB092] focus-within:shadow-[0_8px_28px_rgba(65,35,15,0.13)]'
                }`}
              >
                {/* Text input row */}
                <div className="px-4 pt-3.5 pb-1">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      resizeTextarea(e.target);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    placeholder={
                      isRecording
                        ? 'Escuchando tu voz... pulsa detener al terminar'
                        : isTranscribing
                        ? 'Transcribiendo tu audio...'
                        : 'Escribe o dicta tu consulta...'
                    }
                    className="w-full min-h-[30px] max-h-[148px] px-0.5 bg-transparent text-[15px] leading-snug text-[#41230F] placeholder-[#734A2D]/75 caret-[#F8801D] resize-none overflow-y-auto focus:outline-hidden"
                  />
                </div>

                {/* Bottom action row */}
                <div className="px-2.5 pb-2.5 pt-1 flex items-center justify-between gap-2">
                  {/* Left: status only while recording or transcribing */}
                  <div className="flex items-center min-w-0">
                    {isRecording ? (
                      <div className="flex items-center gap-2 pl-2.5 pr-1 h-[38px] rounded-full bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318]">
                        <span className="text-xs font-semibold tabular-nums">
                          Grabando {formatDuration(recordSeconds)}
                        </span>
                        <button
                          type="button"
                          onClick={cancelRecording}
                          aria-label="Cancelar grabación"
                          className="h-7 w-7 rounded-full hover:bg-[#FECDCA]/60 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : isTranscribing ? (
                      <div className="flex items-center gap-1.5 px-3 h-[38px] rounded-full bg-[#FFEAD5] text-[#7C3300] text-xs font-semibold">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Transcribiendo...</span>
                      </div>
                    ) : null}
                  </div>

                  {/* Right: Microphone (dictation) + Send button */}
                  <div className="flex items-center gap-1.5">
                    {isRecording ? (
                      <button
                        type="button"
                        onClick={stopRecordingAndTranscribe}
                        aria-label="Detener y transcribir voz"
                        className="h-[42px] px-3.5 rounded-full bg-[#B42318] hover:bg-[#912018] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>Listo</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={sending || isTranscribing}
                        onClick={startVoiceRecording}
                        aria-label="Dictar por voz"
                        title="Dictar por voz"
                        className={`h-[42px] w-[42px] rounded-full flex items-center justify-center transition-all cursor-pointer disabled:opacity-45 ${
                          input.trim().length > 0
                            ? 'bg-[#F3E9DD]/75 text-[#734A2D]/70 hover:bg-[#EAD2B5] hover:text-[#41230F]'
                            : 'bg-[#F8801D] hover:bg-[#E87114] text-[#41230F]'
                        }`}
                      >
                        {isTranscribing ? (
                          <Loader2 className="w-5 h-5 animate-spin text-[#41230F]" />
                        ) : (
                          <Mic className="w-5 h-5" />
                        )}
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={sending || isRecording || isTranscribing || !input.trim()}
                      aria-label="Enviar consulta"
                      className="h-[42px] w-[42px] shrink-0 rounded-full bg-[#F8801D] hover:bg-[#E87114] disabled:bg-[#F3E9DD]/80 disabled:text-[#734A2D]/55 text-[#41230F] flex items-center justify-center transition-all cursor-pointer"
                    >
                      <ArrowUp className="w-5 h-5" strokeWidth={2.3} />
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </footer>
        )}
      </div>
    </div>
  );
};
