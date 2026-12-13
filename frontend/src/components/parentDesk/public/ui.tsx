/**
 * Building blocks of the public Parent Help Desk pages (amashuri.com/parents).
 * House rules: blue only, flat (no shadows), rounded-2xl cards, rounded-full buttons.
 */
import React, { useId } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, Check, Loader2, type LucideIcon } from "lucide-react";
import { AmashuriMark } from "../../brand/AmashuriLogo";
import ThemeToggle from "../../ui/ThemeToggle";
import { useMotion } from "../../../design/motion";
import { Shake } from "../../tenantMgmt/register/fields";
import { LangSwitch, useDeskText } from "./i18n";
import { usePublicActivityNotice } from "../../analytics/ActivityNotice";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export const input = (error?: string | null, ok?: boolean) =>
  cx(
    "w-full rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 transition-colors sm:text-sm",
    "focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:bg-gray-900 dark:text-white dark:placeholder:text-gray-500",
    error ? "border-red-400 focus:border-red-500 dark:border-red-400/70" : ok ? "border-blue-400 focus:border-blue-500 dark:border-blue-500/60" : "border-slate-200 focus:border-blue-500 dark:border-gray-700",
  );

export const btn = {
  primary:
    "inline-flex items-center justify-center gap-2 min-h-[44px] rounded-full bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white sm:min-h-0 transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-gray-900",
  ghost:
    "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold text-slate-700 sm:min-h-0 transition-colors hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:text-gray-200 dark:hover:bg-gray-800",
  soft:
    "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-blue-50 px-4 py-2 text-sm sm:min-h-0 font-semibold text-blue-700 transition-colors hover:bg-blue-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:bg-blue-500/10 dark:text-blue-300 dark:hover:bg-blue-500/20",
  icon: "inline-flex h-11 w-11 shrink-0 sm:h-9 sm:w-9 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white",
};

export const Spin: React.FC<{ className?: string }> = ({ className = "h-4 w-4" }) => <Loader2 className={cx("animate-spin", className)} aria-hidden />;

/** Label, the control, then either the error, a hint, or nothing; a tick once valid. */
export const Field: React.FC<{
  label: string;
  error?: string | null;
  hint?: React.ReactNode;
  ok?: boolean;
  optional?: boolean;
  counter?: React.ReactNode;
  className?: string;
  children: (id: string, describedBy: string | undefined) => React.ReactNode;
}> = ({ label, error, hint, ok, optional, counter, className, children }) => {
  const id = useId();
  const msgId = `${id}-msg`;
  const m = useMotion();
  const { t } = useDeskText();
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="flex items-center gap-1.5 text-sm font-medium text-slate-800 dark:text-gray-100">
          {label}
          {optional && <span className="text-xs font-normal text-slate-500 dark:text-gray-400">{t.optional}</span>}
          <AnimatePresence>
            {ok && !error && (
              <motion.span {...m("check")} className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-white" aria-label={t.looksGood}>
                <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
              </motion.span>
            )}
          </AnimatePresence>
        </label>
        {counter}
      </div>
      <Shake error={error}>{children(id, error || hint ? msgId : undefined)}</Shake>
      <AnimatePresence mode="wait" initial={false}>
        {error ? (
          <motion.p key="e" id={msgId} role="alert" {...m("reveal")} className="mt-1.5 flex items-start gap-1 text-xs font-medium text-red-600 dark:text-red-400">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            {error}
          </motion.p>
        ) : hint ? (
          <motion.p key="h" id={msgId} {...m("reveal")} className="mt-1.5 text-xs text-slate-500 dark:text-gray-400">
            {hint}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
};

/** "34 / 120": grey, then blue once long enough, red past the limit. */
export const Counter: React.FC<{ value: string; min: number; max: number }> = ({ value, min, max }) => {
  const n = value.trim().length;
  const { t } = useDeskText();
  return (
    <span
      aria-live="polite"
      className={cx(
        "text-xs tabular-nums",
        n > max ? "font-semibold text-red-600 dark:text-red-400" : n >= min ? "text-blue-600 dark:text-blue-400" : "text-slate-400 dark:text-gray-500",
      )}
    >
      {n < min && n > 0 ? t.more(min - n) : `${n.toLocaleString("en")} / ${max.toLocaleString("en")}`}
    </span>
  );
};

/** One-of-a-few choice as pills (radio group). */
export function Pills<T extends string>({
  value,
  onChange,
  options,
  label,
  error,
  size = "md",
}: {
  value: T | "";
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string; icon?: LucideIcon; disabled?: boolean; note?: string }>;
  label: string;
  error?: string | null;
  size?: "sm" | "md";
}) {
  return (
    <Shake error={error}>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = value === o.value;
          const Icon = o.icon;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={o.disabled}
              title={o.note}
              onClick={() => onChange(o.value)}
              className={cx(
                "inline-flex items-center gap-1.5 rounded-full border font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                // 44 pt tap targets on phones (Apple HIG); compact from sm up.
                size === "sm" ? "min-h-[44px] px-4 py-2 text-sm sm:min-h-0 sm:px-3 sm:py-1.5 sm:text-xs" : "min-h-[44px] px-4 py-2 text-sm sm:min-h-0 sm:px-3.5",
                on
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:border-blue-500/50 dark:hover:bg-blue-500/10",
                o.disabled && "cursor-not-allowed opacity-50 hover:border-slate-200 hover:bg-white",
              )}
            >
              {Icon && <Icon className="h-4 w-4" aria-hidden />}
              {o.label}
              {o.note && <span className={cx("text-[10px] uppercase tracking-wide", on ? "text-blue-100" : "text-slate-400")}>{o.note}</span>}
            </button>
          );
        })}
      </div>
    </Shake>
  );
}

/** The frame of every public page: brand on the left (desktop) or the top (phones). */
export const PublicFrame: React.FC<{ rail?: React.ReactNode; top?: React.ReactNode; children: React.ReactNode; wide?: boolean }> = ({ rail, top, children, wide }) => {
  const { t } = useDeskText();
  return (
  <div className="min-h-[100dvh] bg-slate-50 text-slate-900 dark:bg-gray-950 dark:text-white lg:h-[100dvh] lg:overflow-hidden">
    <div className={cx("mx-auto flex min-h-[100dvh] flex-col", wide ? "max-w-[1760px]" : "max-w-7xl", " lg:grid lg:h-full lg:min-h-0 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-6 lg:p-6 xl:grid-cols-[340px_minmax(0,1fr)]")}>
      {/* A light rail: the form stays the strongest thing on the page. */}
      <aside className="hidden min-h-0 flex-col rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 dark:border-gray-800 dark:bg-gray-900 dark:text-white lg:flex">
        <div className="flex items-center justify-between gap-2">
          <BrandLink />
          <div className="flex items-center gap-1.5">
            <LangSwitch />
            <ThemeToggle />
          </div>
        </div>
        <div className="mt-8 min-h-0 flex-1">{rail}</div>
        <div className="mt-6 text-xs text-slate-500 dark:text-gray-400">{t.privateNote}</div>
        <PrivacyLine className="mt-3" />
      </aside>
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-gray-800 dark:bg-gray-950/95 lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <BrandLink />
          <div className="flex items-center gap-2">
            <LangSwitch />
            <ThemeToggle />
          </div>
        </div>
        {top}
      </header>
      <PrivacyLine className="mx-4 mt-3 lg:hidden" />
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
    </div>
  </div>
  );
};

export const BrandLink: React.FC<{ light?: boolean }> = ({ light }) => {
  const { t } = useDeskText();
  return (
  <Link to="/parents" className="flex items-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 rounded-full">
    <AmashuriMark size={36} className={cx("shrink-0", light && "rounded-[10px] ring-2 ring-white/30")} />
    <span className="leading-tight">
      <span className={cx("block text-[15px] font-semibold", light ? "text-white" : "text-slate-900 dark:text-white")}>{t.desk}</span>
      <span className={cx("block text-xs", light ? "text-blue-100" : "text-slate-500 dark:text-gray-400")}>{t.by}</span>
    </span>
  </Link>
  );
};

/** The white card the steps live in: header, a body that fills the height, footer. */
export const StepCard: React.FC<{ title: string; kicker?: string; aside?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode; bodyRef?: React.Ref<HTMLDivElement> }> = ({
  title,
  kicker,
  aside,
  footer,
  children,
  bodyRef,
}) => (
  <section className="flex min-h-0 flex-1 flex-col bg-white dark:bg-gray-900 lg:rounded-2xl lg:border lg:border-slate-200 lg:dark:border-gray-800">
    <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-5 sm:px-6 lg:px-8 lg:pt-7">
      <div>
        {/* On phones the header already says which step this is. */}
        {kicker && <p className="hidden text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400 lg:block">{kicker}</p>}
        <h1 className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
      </div>
      {aside}
    </div>
    <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-3 sm:px-6 lg:px-8">
      {/* One content width on every step, lined up with the title. */}
      <div className="max-w-3xl">{children}</div>
    </div>
    {footer && (
      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-t border-slate-100 bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur dark:border-gray-800 dark:bg-gray-900/95 sm:px-6 lg:static lg:rounded-b-2xl lg:px-8 lg:py-4 lg:pb-4">
        {footer}
      </div>
    )}
  </section>
);

/**
 * The site's "we record visits" notice, inline on the parent pages instead of the floating
 * bar (which covered the Continue button on phones). Same cookie: dismissing it here
 * dismisses it everywhere.
 */
export const PrivacyLine: React.FC<{ className?: string }> = ({ className }) => {
  const { t } = useDeskText();
  const { show, dismiss } = usePublicActivityNotice();
  if (!show) return null;
  return (
    <p role="note" className={cx("flex items-center gap-2 rounded-2xl bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-gray-800/70 dark:text-gray-300", className)}>
      <span className="min-w-0 flex-1">
        {t.visitsNote}{" "}
        <a href="/privacy/#activity" className="font-semibold text-blue-700 underline-offset-2 hover:underline dark:text-blue-300">
          {t.privacy}
        </a>
      </span>
      <button type="button" onClick={dismiss} className="inline-flex min-h-[32px] shrink-0 items-center rounded-full px-3 font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-500/10">
        {t.ok}
      </button>
    </p>
  );
};

/**
 * A small label for icon-only controls: shows on mouse hover and on keyboard focus, not after
 * a finger tap (phones keep the aria-label). `align` keeps it on screen near an edge.
 */
export const Tip: React.FC<{ label: string; side?: "top" | "bottom"; align?: "center" | "end" | "start"; children: React.ReactNode }> = ({
  label,
  side = "bottom",
  align = "center",
  children,
}) => (
  <span className="group/tip relative inline-flex">
    {children}
    <span
      role="tooltip"
      className={cx(
        "pointer-events-none absolute z-40 whitespace-nowrap rounded-full bg-gray-900 px-2.5 py-1 text-xs font-medium text-white opacity-0 transition-opacity duration-150 dark:bg-white dark:text-gray-900",
        "[@media(hover:hover)]:group-hover/tip:opacity-100 group-has-[:focus-visible]/tip:opacity-100",
        side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
        align === "center" ? "left-1/2 -translate-x-1/2" : align === "end" ? "right-0" : "left-0",
      )}
    >
      {label}
    </span>
  </span>
);

/** The 30-day pass that keeps this browser signed in to the parent's cases. */
const PASS_KEY = "amashuri.parentDesk.pass";
export const passStore = {
  get: (): string | null => {
    try {
      return localStorage.getItem(PASS_KEY);
    } catch {
      return null;
    }
  },
  set: (p?: string | null) => {
    try {
      if (p) localStorage.setItem(PASS_KEY, p);
    } catch {
      /* private mode: the parent uses the e-mail link or the code */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(PASS_KEY);
    } catch {
      /* private mode */
    }
  },
};
