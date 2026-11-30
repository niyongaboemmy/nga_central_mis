import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, ChevronRight, Clock, Loader2, MapPin, Search, X } from "lucide-react";
import api from "../../services/api";
import TenantLogo from "../brand/TenantLogo";
import { useToast } from "../../contexts/ToastContext";
import { accent } from "../../design/surfaces";
import { isNgaDesktop } from "../../desktop/ngaDesktop";
import { readRememberedSchool, rememberSchool, schoolCheckInUrl, type RememberedSchool } from "./clockModel";
import { tendoOrigin } from "./useStaffClock";

/**
 * Sign-in page: "Staff check-in" without signing in to Amashuri (design: the
 * prototype canvas "Signed out" row). The person picks their school once
 * (search by name or code: schools are never listed without a search) and this
 * device remembers it; from then on it is one big "Check in or out" button. The
 * school's check-in page (Tendo /c/<school>) does the rest: Google sign-in the
 * first time, then the location and zone check on every tap.
 */
interface FoundSchool {
  slug: string;
  name: string;
  logoUrl: string | null;
}

const MIN_QUERY = 2;
export const SCHOOL_EVENT = "amashuri:checkin-school";

/** The school remembered on this device, kept in step across the page (top and bottom cards, Sign In style). */
export function useRememberedCheckInSchool(): RememberedSchool | null {
  const [school, setSchool] = useState<RememberedSchool | null>(() => readRememberedSchool());
  useEffect(() => {
    const sync = () => setSchool(readRememberedSchool());
    window.addEventListener(SCHOOL_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SCHOOL_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return school;
}

function openSchool(slug: string): boolean {
  const url = schoolCheckInUrl(tendoOrigin, slug);
  if (isNgaDesktop()) {
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    return false;
  }
  // Signed out there is nothing to report back to: detach the new tab ("noopener"
  // as a feature would make window.open return null, so the fallback could not tell).
  const w = window.open(url, "_blank");
  if (w) w.opener = null;
  else window.location.assign(url);
  return true;
}

const sectionLabel = "text-xs font-semibold uppercase tracking-[0.06em] text-gray-500 dark:text-gray-400";

const SchoolRow: React.FC<{ school: FoundSchool; sub: string; highlighted?: boolean; onPick: () => void }> = ({ school, sub, highlighted, onPick }) => (
  <button
    type="button"
    onClick={onPick}
    className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition-colors ${accent.focus} ${
      highlighted
        ? "border-blue-200 bg-blue-50/70 hover:bg-blue-50 dark:border-blue-500/30 dark:bg-blue-950/40 dark:hover:bg-blue-950/60"
        : "border-gray-200 bg-white hover:bg-gray-50 dark:border-gray-700/50 dark:bg-gray-800/40 dark:hover:bg-gray-800/70"
    }`}
  >
    <TenantLogo src={school.logoUrl} name={school.name} isPrimary={false} className="h-11 w-11" rounded="rounded-xl" />
    <span className="min-w-0 flex-1">
      <span className="block truncate font-semibold text-gray-900 dark:text-white">{school.name}</span>
      <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{sub}</span>
    </span>
    <ChevronRight className={`h-5 w-5 flex-shrink-0 ${highlighted ? "text-blue-500" : "text-gray-400"}`} aria-hidden />
  </button>
);

/**
 * The school picker: a bottom sheet on phones (grabber, close button, the location
 * note at the foot), a centred dialog from tablet width up.
 */
const SchoolPicker: React.FC<{ open: boolean; onClose: () => void; onOpened: (s: RememberedSchool, remembered: boolean) => void; current: RememberedSchool | null }> = ({ open, onClose, onOpened, current }) => {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<FoundSchool[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<FoundSchool | null>(null);
  const [remember, setRemember] = useState(true);
  const seq = useRef(0);
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setQ("");
    setResults([]);
    setPicked(null);
    setError(null);
    setRemember(true);
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseRef.current();
    document.addEventListener("keydown", onKey);
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      window.clearTimeout(t);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < MIN_QUERY) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }
    const id = ++seq.current;
    setLoading(true);
    const t = window.setTimeout(() => {
      api
        .get("/tenant/find", { params: { q: term } })
        .then((res) => {
          if (id !== seq.current) return;
          setResults(res.data?.data?.schools ?? []);
          setError(null);
        })
        .catch((err) => {
          if (id !== seq.current) return;
          setResults([]);
          setError(err?.response?.status === 429 ? "Too many searches. Wait a minute and try again." : "Could not search right now. Check your connection and try again.");
        })
        .finally(() => id === seq.current && setLoading(false));
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  if (!open) return null;
  const term = q.trim();
  const currentRow: FoundSchool | null = current ? { slug: current.slug, name: current.name, logoUrl: current.logoUrl ?? null } : null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] min-h-[60dvh] w-full flex-col rounded-t-[28px] border-t border-gray-200 bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2.5 text-left dark:border-gray-700/60 dark:bg-[#111318] sm:min-h-0 sm:max-w-lg sm:rounded-3xl sm:border sm:p-7"
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-gray-300 dark:bg-gray-600 sm:hidden" aria-hidden />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-xl font-bold text-gray-900 dark:text-white">
            Check in at your school
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className={`grid h-10 w-10 flex-shrink-0 place-items-center rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 ${accent.focus}`}>
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {!picked ? (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
            <label className="flex h-[52px] flex-shrink-0 items-center gap-3 rounded-full border border-blue-500 bg-white px-4 dark:bg-[#0b0c10]">
              <Search className="h-5 w-5 text-gray-400" aria-hidden />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="School name or code"
                placeholder="Type your school's name or code"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="h-full min-w-0 flex-1 bg-transparent text-base text-gray-900 outline-none placeholder:text-gray-400 dark:text-white"
              />
              {loading && <Loader2 className="h-4 w-4 animate-spin text-blue-500" aria-hidden />}
            </label>

            {currentRow && (
              <section className="space-y-2">
                <p className={sectionLabel}>Used on this device</p>
                <SchoolRow school={currentRow} sub={`Code ${currentRow.slug}`} highlighted onPick={() => setPicked(currentRow)} />
              </section>
            )}

            {term.length < MIN_QUERY ? (
              !currentRow && (
                <p className="rounded-2xl border border-dashed border-gray-200 p-4 text-sm text-gray-500 dark:border-gray-700/60 dark:text-gray-400">
                  Type at least 2 letters of your school's name or code.
                </p>
              )
            ) : (
              <section className="space-y-2">
                <p className={sectionLabel}>Search results</p>
                {loading && results.length === 0 ? (
                  <div className="space-y-2" aria-busy="true">
                    {[0, 1].map((i) => (
                      <div key={i} className="flex items-center gap-3 rounded-2xl border border-gray-100 p-3 dark:border-gray-800">
                        <div className="h-11 w-11 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />
                        <div className="h-4 w-48 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
                      </div>
                    ))}
                  </div>
                ) : error ? (
                  <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-200">{error}</p>
                ) : results.length === 0 ? (
                  <p className="rounded-2xl border border-gray-200 p-4 text-sm text-gray-600 dark:border-gray-700/60 dark:text-gray-300">
                    No school matches “{term}”. Check the spelling, or ask your school office for the check-in link.
                  </p>
                ) : (
                  <ul className="space-y-2" aria-label="Schools found">
                    {results.map((s) => (
                      <li key={s.slug}>
                        <SchoolRow school={s} sub={`Code ${s.slug}`} onPick={() => setPicked(s)} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <p className="mt-auto flex flex-shrink-0 gap-2.5 rounded-2xl bg-gray-50 px-4 py-3 text-sm text-gray-600 dark:bg-gray-800/50 dark:text-gray-400">
              <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0 text-blue-500" aria-hidden />
              The check-in page asks for your location. It only works on the school grounds.
            </p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-4">
            <div className="flex items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-500/30 dark:bg-blue-950/40">
              <TenantLogo src={picked.logoUrl} name={picked.name} isPrimary={false} className="h-12 w-12" rounded="rounded-xl" />
              <span className="min-w-0">
                <span className="block font-semibold text-gray-900 dark:text-white">{picked.name}</span>
                <span className="block truncate text-xs text-gray-500 dark:text-gray-400">Opens {schoolCheckInUrl(tendoOrigin, picked.slug).replace(/^https?:\/\//, "")}</span>
              </span>
            </div>
            <label className="flex cursor-pointer items-center gap-3 text-sm text-gray-800 dark:text-gray-200">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="peer sr-only" />
              <span className={`flex h-[22px] w-[22px] items-center justify-center rounded-md border ${remember ? "border-blue-600 bg-blue-600" : "border-gray-300 dark:border-gray-600"} peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500`} aria-hidden>
                {remember && <Check className="h-3.5 w-3.5 text-white" />}
              </span>
              Remember this school on this device
            </label>
            <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
              You'll sign in on the check-in page with your Google account the first time. After that, one tap checks you in or out, and only on the school grounds.
            </p>
            <div className="mt-auto flex justify-end gap-2.5 pt-2">
              <button type="button" onClick={() => setPicked(null)} className={`h-12 rounded-full border border-gray-200 px-5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700/60 dark:text-gray-200 dark:hover:bg-gray-800 ${accent.focus}`}>
                Back
              </button>
              <button type="button" onClick={() => onOpened({ slug: picked.slug, name: picked.name, logoUrl: picked.logoUrl }, remember)} className={`inline-flex h-12 items-center gap-2 rounded-full px-6 text-sm font-semibold ${accent.solid} ${accent.focus}`} data-testid="checkin-open">
                Open check-in
                <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};

/**
 * `top` (phones only, once a school is remembered: the one-tap check-in comes
 * before the sign-in form) or `bottom` (under the sign-in card; on phones only
 * while no school is remembered).
 */
const StaffCheckInEntry: React.FC<{ className?: string; placement?: "top" | "bottom" }> = ({ className = "", placement = "bottom" }) => {
  const { showToast } = useToast();
  const school = useRememberedCheckInSchool();
  const [picker, setPicker] = useState(false);

  const go = (s: RememberedSchool) => {
    const opened = openSchool(s.slug);
    showToast(opened ? `Opening ${s.name} check-in…` : "Check-in link copied. Open it in your browser or on your phone.", "info");
  };

  const onOpened = (s: RememberedSchool, remember: boolean) => {
    setPicker(false);
    if (remember) {
      rememberSchool(s);
      window.dispatchEvent(new Event(SCHOOL_EVENT));
    }
    go(s);
  };

  if (placement === "top" && !school) return null;
  const where = placement === "top" ? "sm:hidden" : school ? "hidden sm:block" : "";
  const card = "rounded-[22px] border border-blue-200 bg-blue-50/60 dark:border-[#23324d] dark:bg-[#0b1220]";

  return (
    <div className={`${className} ${where}`} data-staff-checkin={placement}>
      {school ? (
        <div className={`${card} space-y-3.5 p-4 text-left`}>
          <div className="flex items-center gap-3">
            <TenantLogo src={school.logoUrl} name={school.name} isPrimary={false} className="h-12 w-12" rounded="rounded-xl" />
            <div className="min-w-0">
              <p className="text-xs text-gray-500 dark:text-gray-400">Staff check-in</p>
              <p className="truncate text-base font-semibold text-gray-900 dark:text-white">{school.name}</p>
            </div>
          </div>
          <button type="button" onClick={() => go(school)} className={`flex h-14 w-full items-center justify-center gap-2.5 rounded-full text-[17px] font-semibold ${accent.solid} ${accent.focus}`} data-testid="checkin-remembered">
            <Clock className="h-5 w-5" aria-hidden />
            Check in or out
          </button>
          <button type="button" onClick={() => setPicker(true)} className={`mx-auto block rounded-full px-3 py-1 text-sm ${accent.text} hover:underline ${accent.focus}`}>
            Not your school? Change
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setPicker(true)} className={`${card} flex w-full items-center gap-3.5 p-4 text-left transition-colors hover:border-blue-300 dark:hover:border-blue-500/40 ${accent.focus}`} data-testid="checkin-start">
          <span className="grid h-12 w-12 flex-shrink-0 place-items-center rounded-full bg-blue-100 dark:bg-blue-500/15">
            <Clock className="h-6 w-6 text-blue-600 dark:text-blue-400" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-gray-900 dark:text-white">Staff check-in</span>
            <span className="block text-sm text-gray-600 dark:text-gray-400">At school? Check in or out without signing in.</span>
          </span>
          <ArrowRight className="h-5 w-5 flex-shrink-0 text-blue-600 dark:text-blue-400" aria-hidden />
        </button>
      )}
      {placement === "top" && (
        <div className="mt-5 flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400" aria-hidden>
          <span className="h-px flex-1 bg-gray-200 dark:bg-gray-800" />
          or sign in to Amashuri
          <span className="h-px flex-1 bg-gray-200 dark:bg-gray-800" />
        </div>
      )}
      <SchoolPicker open={picker} onClose={() => setPicker(false)} onOpened={onOpened} current={school} />
    </div>
  );
};

export default StaffCheckInEntry;
