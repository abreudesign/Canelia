import { useEffect, useId, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'details > summary:first-of-type',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getEffectiveZIndex(el: HTMLElement): number {
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    const z = window.getComputedStyle(cur).zIndex;
    if (z && z !== 'auto') {
      const parsed = Number.parseInt(z, 10);
      if (!Number.isNaN(parsed)) return parsed;
    }
    cur = cur.parentElement;
  }
  return 0;
}

function isTopMostDialog(panel: HTMLElement | null): boolean {
  if (!panel || typeof document === 'undefined') return false;
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  if (dialogs.length === 0) return false;
  if (dialogs.length === 1) return dialogs[0] === panel;

  let top = dialogs[0];
  let topZ = getEffectiveZIndex(top);
  for (let i = 1; i < dialogs.length; i += 1) {
    const candidate = dialogs[i];
    const candidateZ = getEffectiveZIndex(candidate);
    if (candidateZ >= topZ) {
      top = candidate;
      topZ = candidateZ;
    }
  }
  return top === panel;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || window.getComputedStyle(el).position === 'fixed'
  );
}

let bodyLockCount = 0;
let savedBodyOverflow = '';
let savedBodyPaddingRight = '';

export function acquireBodyScrollLock() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (bodyLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedBodyPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    if (scrollbarWidth > 0) {
      const currentPaddingRight = Number.parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${currentPaddingRight + scrollbarWidth}px`;
    }
    document.body.style.overflow = 'hidden';
  }
  bodyLockCount += 1;
}

export function releaseBodyScrollLock() {
  if (typeof document === 'undefined') return;
  if (bodyLockCount <= 0) return;
  bodyLockCount -= 1;
  if (bodyLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.body.style.paddingRight = savedBodyPaddingRight;
  }
}

export const modalPanelMotionProps = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1 },
  transition: { duration: 0.15, ease: [0.16, 1, 0.3, 1] as const },
};

export interface UseModalAccessibilityOptions {
  isOpen: boolean;
  onClose: () => void;
  titleId?: string;
}

export function useModalAccessibility({
  isOpen,
  onClose,
  titleId,
}: UseModalAccessibilityOptions) {
  const generatedId = useId();
  const resolvedTitleId = titleId || `modal-title-${generatedId}`;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;

    acquireBodyScrollLock();
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    previousFocusRef.current = activeEl;

    const focusFrame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) {
        panel.focus({ preventScroll: true });
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel || !isTopMostDialog(panel)) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const focusables = getFocusableElements(panel);
        if (focusables.length === 0) {
          e.preventDefault();
          panel.focus({ preventScroll: true });
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (!active || !panel.contains(active) || active === panel) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }

        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleKeyDown, true);
      releaseBodyScrollLock();

      const targetToRestore = previousFocusRef.current;
      previousFocusRef.current = null;
      if (targetToRestore && targetToRestore.isConnected) {
        window.requestAnimationFrame(() => {
          if (targetToRestore.isConnected) {
            targetToRestore.focus({ preventScroll: true });
          }
        });
      }
    };
  }, [isOpen]);

  return {
    titleId: resolvedTitleId,
    panelRef,
    dialogProps: {
      ref: panelRef,
      role: 'dialog' as const,
      'aria-modal': true as const,
      'aria-labelledby': resolvedTitleId,
      tabIndex: -1,
    },
  };
}
