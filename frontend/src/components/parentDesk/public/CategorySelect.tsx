/**
 * "It is about": one field instead of a wall of tiles. A dropdown with search on desktop,
 * the same list in a bottom sheet on phones. Arrow keys, Enter and Escape work; typing
 * filters in the parent's language (and in the other one, so "fees" finds "Amafaranga").
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, HelpCircle, Search, type LucideIcon } from "lucide-react";
import { useMotion } from "../../../design/motion";
import type { DeskCategory } from "../../../api/parentDesk";
import { TEXT, useDeskText } from "./i18n";
import Sheet, { useIsPhone } from "./Sheet";
import { cx } from "./ui";

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

const CategorySelect: React.FC<{
  id: string;
  describedBy?: string;
  categories: DeskCategory[];
  icons: Record<string, LucideIcon>;
  value: string;
  error?: string | null;
  onChange: (key: string) => void;
  onBlur?: () => void;
  /** Other lists (a school's grades) reuse the dropdown with their own wording and icon. */
  /** Inside a window (sheet/dialog): open the list in place so the window does not cut it off. */
  inline?: boolean;
  words?: { pick: string; search: string; none: (q: string) => string; title: string; icon: LucideIcon };
}> = ({ id, describedBy, categories, icons, value, error, onChange, onBlur, words, inline }) => {
  const { t } = useDeskText();
  const w = words ?? { pick: t.pickTopic, search: t.searchTopic, none: t.noTopic, title: t.about, icon: HelpCircle };
  const m = useMotion();
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = `${id}-list`;

  const label = (c: DeskCategory) => t.categories[c.key] ?? c.label;
  const shown = useMemo(() => {
    const s = fold(q.trim());
    if (!s) return categories;
    return categories.filter((c) => [TEXT.en.categories[c.key], TEXT.rw.categories[c.key], c.label].some((x) => x && fold(x).includes(s)));
  }, [q, categories]);
  const current = categories.find((c) => c.key === value);
  const Icon = current ? (icons[current.key] ?? w.icon) : null;

  useEffect(() => {
    if (!open) return;
    setQ("");
    setHi(categories.findIndex((c) => c.key === value)); // -1: nothing looks picked until the parent points
    if (phone) return;
    window.setTimeout(() => search.current?.focus(), 0);
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && close();
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    document.getElementById(`${listId}-${shown[hi]?.key}`)?.scrollIntoView?.({ block: "nearest" });
  }, [hi, shown, listId]);

  const close = () => {
    setOpen(false);
    onBlur?.();
  };
  const pick = (key: string) => {
    onChange(key);
    setOpen(false);
    onBlur?.();
    window.setTimeout(() => trigger.current?.focus(), 0);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const target = shown[hi] ?? (q.trim() ? shown[0] : undefined);
    if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(h + 1, shown.length - 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
    else if (e.key === "Enter" && target) (e.preventDefault(), pick(target.key));
    else if (e.key === "Escape") (e.preventDefault(), close(), trigger.current?.focus());
  };

  const searchBox = (
    <div className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 dark:bg-gray-800">
      <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
      <input
        ref={search}
        value={q}
        onChange={(e) => (setQ(e.target.value), setHi(0))}
        onKeyDown={onKey}
        placeholder={w.search}
        aria-label={w.search}
        aria-controls={listId}
        aria-activedescendant={shown[hi] ? `${listId}-${shown[hi].key}` : undefined}
        role="combobox"
        aria-expanded
        className="w-full bg-transparent py-2.5 text-base focus:outline-none dark:text-white sm:text-sm"
      />
    </div>
  );

  const list = (
    <ul id={listId} role="listbox" aria-label={w.title} className={cx("overflow-y-auto overscroll-contain", phone ? "mt-3 space-y-1" : "mt-2 max-h-72 space-y-0.5")}>
      {shown.map((c, i) => {
        const I = icons[c.key] ?? w.icon;
        const on = c.key === value;
        return (
          <li
            key={c.key}
            id={`${listId}-${c.key}`}
            role="option"
            aria-selected={on}
            onMouseEnter={() => setHi(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(c.key)}
            className={cx(
              "flex cursor-pointer items-center gap-3 rounded-xl px-3 transition-colors",
              phone ? "py-3" : "py-2",
              i === hi ? "bg-blue-50 dark:bg-blue-500/10" : "",
            )}
          >
            <span className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", on ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300")}>
              <I className="h-4 w-4" aria-hidden />
            </span>
            <span className={cx("min-w-0 flex-1 text-sm leading-snug", on ? "font-semibold text-blue-800 dark:text-blue-200" : "text-slate-800 dark:text-gray-100")}>{label(c)}</span>
            {c.urgent && <span className="shrink-0 rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">{t.urgent}</span>}
            {c.handledBy === "AMASHURI" && <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:bg-gray-800 dark:text-gray-300">Amashuri</span>}
            {on && <Check className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" strokeWidth={3} aria-hidden />}
          </li>
        );
      })}
      {!shown.length && <li className="px-3 py-6 text-center text-sm text-slate-500">{w.none(q)}</li>}
    </ul>
  );

  return (
    <div ref={box} className="relative">
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-describedby={describedBy}
        aria-invalid={!!error}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") && !open && (e.preventDefault(), setOpen(true))}
        className={cx(
          "flex w-full items-center gap-3 rounded-2xl border bg-white px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/30 dark:bg-gray-900",
          error ? "border-red-400 dark:border-red-400/70" : open || current ? "border-blue-400 dark:border-blue-500/60" : "border-slate-200 hover:border-blue-300 dark:border-gray-700",
        )}
      >
        <span className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", current ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-400 dark:bg-gray-800")}>
          {Icon ? <Icon className="h-4 w-4" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />}
        </span>
        <span className={cx("min-w-0 flex-1 text-base sm:text-sm", current ? "font-medium text-slate-900 dark:text-white" : "text-slate-400 dark:text-gray-500")}>{current ? label(current) : w.pick}</span>
        <ChevronDown className={cx("h-4 w-4 shrink-0 text-slate-400 transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {phone ? (
        <Sheet open={open} onClose={close} title={w.title} closeLabel={t.close} initialFocus={search as React.RefObject<HTMLElement>}>
          {searchBox}
          {list}
        </Sheet>
      ) : (
        <AnimatePresence>
          {open && (
            <motion.div {...m("reveal")} className={cx(inline ? "relative mt-1.5" : "absolute left-0 right-0 z-30 mt-1.5", "rounded-2xl border border-slate-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900")}>
              {searchBox}
              {list}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
};

export default CategorySelect;
