/**
 * The parent pages' dialog: a bottom sheet on phones (iOS style: grabber, drag down to
 * close, safe-area padding, big tap targets) and a centred card from `sm` up.
 * Escape and the backdrop close it; focus moves in on open and back on close.
 */
import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useDragControls, type PanInfo } from "framer-motion";
import { X } from "lucide-react";
import { useReducedMotionPref } from "../../../design/motion";
import { cx } from "./ui";

export function useIsPhone(): boolean {
  const query = "(max-width: 639px)";
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return phone;
}

const Sheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  closeLabel: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** Element to focus when it opens (defaults to the first field). */
  initialFocus?: React.RefObject<HTMLElement>;
}> = ({ open, onClose, title, subtitle, closeLabel, footer, children, initialFocus }) => {
  const reduced = useReducedMotionPref();
  const phone = useIsPhone();
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const back = useRef<HTMLElement | null>(null);
  // Only the grabber and the title bar drag the sheet: the fields and the list keep their own touch.
  const drag = useDragControls();
  const startDrag = (e: React.PointerEvent) => phone && !reduced && drag.start(e);

  // Callers pass a fresh onClose (and ref) on every render. Read them through refs so typing
  // in a field (which re-renders the parent) never re-runs the open/close effect below: that
  // used to move focus to the page behind and back on every keystroke, so Android's keyboard
  // and the field jumped while the parent typed (2026-12-13).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const focusRef = useRef(initialFocus);
  focusRef.current = initialFocus;

  useEffect(() => {
    if (!open) return;
    back.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => {
      const el = focusRef.current?.current ?? panel.current?.querySelector<HTMLElement>("input, textarea, [data-autofocus], button:not([data-close])");
      el?.focus();
    }, 60);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      }
      // Keep Tab inside the dialog.
      if (e.key === "Tab" && panel.current) {
        const items = [...panel.current.querySelectorAll<HTMLElement>("button, input, textarea, [href], [tabindex]:not([tabindex='-1'])")].filter((x) => !x.hasAttribute("disabled"));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", key, true);
      back.current?.focus?.();
    };
  }, [open]);

  const dragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 600) onClose();
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
          <motion.div
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px] dark:bg-black/60"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className={cx(
              "relative flex max-h-[92dvh] w-full flex-col bg-white text-slate-900 dark:bg-gray-900 dark:text-white",
              "rounded-t-[28px] sm:max-w-md sm:rounded-3xl sm:border sm:border-slate-200 dark:sm:border-gray-800",
            )}
            initial={reduced ? { opacity: 0 } : phone ? { y: "100%" } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={reduced ? { opacity: 1 } : phone ? { y: 0 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : phone ? { y: "100%" } : { opacity: 0, scale: 0.97, y: 6 }}
            transition={phone && !reduced ? { type: "spring", stiffness: 420, damping: 40 } : { duration: reduced ? 0 : 0.16 }}
            drag={phone && !reduced ? "y" : false}
            dragControls={drag}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={dragEnd}
          >
            {/* iOS grabber */}
            <div className="flex touch-none justify-center pb-1 pt-2.5 sm:hidden" aria-hidden onPointerDown={startDrag}>
              <span className="h-1.5 w-10 rounded-full bg-slate-300 dark:bg-gray-600" />
            </div>
            <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-2 sm:px-6 sm:pt-5" onPointerDown={startDrag}>
              <div className="min-w-0">
                <h2 id={titleId} className="text-lg font-semibold tracking-tight">
                  {title}
                </h2>
                {subtitle && <p className="mt-0.5 text-sm text-slate-500 dark:text-gray-400">{subtitle}</p>}
              </div>
              <button
                type="button"
                data-close
                onClick={onClose}
                aria-label={closeLabel}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition-colors hover:bg-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 sm:px-6">{children}</div>
            {footer && <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 dark:border-gray-800 sm:flex-row sm:justify-end sm:px-6 sm:pb-5">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
};

export default Sheet;
