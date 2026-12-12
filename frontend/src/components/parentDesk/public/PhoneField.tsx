/**
 * Country + mobile number. The country decides what a valid number is (international
 * parents welcome). The field holds only the digits after the country code ("788 123 456"
 * after +250): a leading 0 or a pasted code is dropped, extra digits are refused, and a
 * number typed with its own +code switches the country by itself.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Search } from "lucide-react";
import type { CountryCode } from "libphonenumber-js/mobile";
import { useMotion } from "../../../design/motion";
import { countryFromNumber, countryOptions, dialOf, formatPhone, phoneExample, NEAR_COUNTRIES } from "./rules";
import { cx } from "./ui";
import { useDeskText } from "./i18n";

const PhoneField: React.FC<{
  id: string;
  describedBy?: string;
  country: CountryCode;
  value: string;
  error?: string | null;
  ok?: boolean;
  onCountry: (c: CountryCode) => void;
  onChange: (v: string) => void;
  onBlur?: () => void;
  onSwitched?: (c: CountryCode) => void;
}> = ({ id, describedBy, country, value, error, ok, onCountry, onChange, onBlur, onSwitched }) => {
  const m = useMotion();
  const { lang, t } = useDeskText();
  const all = useMemo(() => countryOptions(lang), [lang]);
  const current = all.find((c) => c.code === country) ?? all[0];
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const numberRef = useRef<HTMLInputElement>(null);
  const listId = `${id}-countries`;

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\+/, "");
    if (!s) return all;
    return all.filter((c) => c.name.toLowerCase().includes(s) || c.code.toLowerCase() === s || c.dial.slice(1).startsWith(s));
  }, [q, all]);

  useEffect(() => {
    if (!open) return;
    setHi(0);
    window.setTimeout(() => search.current?.focus(), 0);
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const pick = (c: CountryCode) => {
    onCountry(c);
    setOpen(false);
    setQ("");
    // Keep what was typed, reformatted for the new country.
    if (value) onChange(formatPhone(value, c));
    window.setTimeout(() => numberRef.current?.focus(), 0);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(h + 1, shown.length - 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
    else if (e.key === "Enter" && shown[hi]) (e.preventDefault(), pick(shown[hi].code));
    else if (e.key === "Escape") setOpen(false);
  };

  const type = (raw: string) => {
    const switched = countryFromNumber(raw, country);
    if (switched) {
      onCountry(switched);
      onSwitched?.(switched);
      onChange(formatPhone(raw, switched));
      return;
    }
    // A "+code" still being typed stays as typed until it names a country.
    if (raw.trim().startsWith("+") && !raw.replace(/\D/g, "").startsWith(dialOf(country))) {
      onChange(raw.replace(/[^\d+ ]/g, "").slice(0, 8));
      return;
    }
    // Backspace over a space removes the digit before it, not just the space.
    const digits = (v: string) => v.replace(/\D/g, "");
    if (raw.length < value.length && digits(raw) === digits(value)) raw = digits(raw).slice(0, -1);
    onChange(formatPhone(raw, country));
  };

  return (
    <div ref={box} className="relative">
      <div className={cx("flex items-stretch overflow-hidden rounded-xl border bg-white transition-colors focus-within:ring-2 focus-within:ring-blue-500/30 dark:bg-gray-900", error ? "border-red-400 dark:border-red-400/70" : ok ? "border-blue-400 dark:border-blue-500/60" : "border-slate-200 focus-within:border-blue-500 dark:border-gray-700")}>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t.phoneCountry(current.name, current.dial)}
          onClick={() => setOpen((o) => !o)}
          className="flex shrink-0 items-center gap-1.5 border-r border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:bg-blue-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
        >
          <span className="text-lg leading-none" aria-hidden>
            {current.flag}
          </span>
          <span className="tabular-nums">{current.dial}</span>
          <ChevronDown className={cx("h-3.5 w-3.5 text-slate-400 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        <input
          ref={numberRef}
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          enterKeyHint="next"
          aria-invalid={!!error}
          aria-describedby={describedBy}
          placeholder={phoneExample(country)}
          value={value}
          onChange={(e) => type(e.target.value)}
          onBlur={onBlur}
          className="min-w-0 flex-1 bg-transparent px-3.5 py-2.5 text-base tabular-nums text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-gray-500 sm:text-sm"
        />
      </div>
      <AnimatePresence>
        {open && (
          <motion.div {...m("reveal")} className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-gray-700 dark:bg-gray-900 sm:right-auto sm:w-80">
            <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-gray-800">
              <Search className="h-4 w-4 text-slate-400" aria-hidden />
              <input
                ref={search}
                value={q}
                onChange={(e) => (setQ(e.target.value), setHi(0))}
                onKeyDown={onKey}
                placeholder={t.searchCountry}
                aria-label={t.searchCountry}
                aria-controls={listId}
                aria-activedescendant={shown[hi] ? `${listId}-${shown[hi].code}` : undefined}
                className="w-full bg-transparent py-1 text-base focus:outline-none dark:text-white sm:text-sm"
              />
            </div>
            <ul id={listId} role="listbox" aria-label={t.searchCountry} className="max-h-60 overflow-y-auto py-1">
              {shown.map((c, i) => (
                <React.Fragment key={c.code}>
                  {!q && i === NEAR_COUNTRIES.length && <li role="separator" className="my-1 border-t border-slate-100 dark:border-gray-800" />}
                  <li
                    id={`${listId}-${c.code}`}
                    role="option"
                    aria-selected={c.code === country}
                    onMouseEnter={() => setHi(i)}
                    onMouseDown={(e) => (e.preventDefault(), pick(c.code))}
                    className={cx(
                      "flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm",
                      i === hi ? "bg-blue-50 dark:bg-blue-500/10" : "",
                      c.code === country ? "font-semibold text-blue-700 dark:text-blue-300" : "text-slate-700 dark:text-gray-200",
                    )}
                  >
                    <span className="text-lg leading-none" aria-hidden>
                      {c.flag}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    <span className="tabular-nums text-slate-400">{c.dial}</span>
                  </li>
                </React.Fragment>
              ))}
              {!shown.length && <li className="px-3 py-4 text-center text-sm text-slate-500">{t.noCountry(q)}</li>}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default PhoneField;
