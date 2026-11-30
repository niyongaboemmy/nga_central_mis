import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, Clock, Loader2, MapPin, Search } from "lucide-react";
import api from "../../services/api";
import Modal from "../ui/Modal";
import TenantLogo from "../brand/TenantLogo";
import { useToast } from "../../contexts/ToastContext";
import { accent } from "../../design/surfaces";
import { isNgaDesktop } from "../../desktop/ngaDesktop";
import { readRememberedSchool, rememberSchool, schoolCheckInUrl, type RememberedSchool } from "./clockModel";
import { tendoOrigin } from "./useStaffClock";

/**
 * Sign-in page: "Staff check-in" without signing in to Amashuri. The person picks
 * their school once (search by name or code: schools are never listed without a
 * search) and this device remembers it, so next time it is one tap. The school's
 * check-in page (Tendo /c/<school>) does the rest: Google sign-in the first time,
 * then the location and zone check on every tap.
 */
interface FoundSchool {
  slug: string;
  name: string;
  logoUrl: string | null;
}

const MIN_QUERY = 2;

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

const SchoolPicker: React.FC<{ open: boolean; onClose: () => void; onOpened: (s: RememberedSchool, remembered: boolean) => void; current: RememberedSchool | null }> = ({ open, onClose, onOpened, current }) => {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<FoundSchool[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<FoundSchool | null>(null);
  const [remember, setRemember] = useState(true);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setResults([]);
    setPicked(null);
    setError(null);
    setRemember(true);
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

  const term = q.trim();

  return (
    <Modal isOpen={open} onClose={onClose} title="Check in at your school" size="md">
      {!picked ? (
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">Pick your school once. This device remembers it next time.</p>
          <label className={`flex h-12 items-center gap-2.5 rounded-full border border-gray-200 bg-white px-4 focus-within:border-blue-500 dark:border-gray-700/60 dark:bg-gray-900`}>
            <Search className="h-4 w-4 text-gray-400" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="School name or code"
              placeholder="Type your school's name or code"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="h-full flex-1 bg-transparent text-base text-gray-900 outline-none placeholder:text-gray-400 dark:text-white"
            />
            {loading && <Loader2 className="h-4 w-4 animate-spin text-blue-500" aria-hidden />}
          </label>

          {current && term.length < MIN_QUERY && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Used on this device</p>
              <button type="button" onClick={() => setPicked({ slug: current.slug, name: current.name, logoUrl: current.logoUrl ?? null })} className={`flex w-full items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-3 text-left hover:bg-blue-50 dark:border-blue-500/30 dark:bg-blue-500/10 ${accent.focus}`}>
                <TenantLogo src={current.logoUrl} name={current.name} isPrimary={false} className="h-10 w-10" rounded="rounded-xl" />
                <span className="flex-1 font-semibold text-gray-900 dark:text-white">{current.name}</span>
                <ChevronRight className="h-4 w-4 text-blue-500" aria-hidden />
              </button>
            </div>
          )}

          {term.length < MIN_QUERY ? (
            <p className="rounded-2xl border border-dashed border-gray-200 p-4 text-sm text-gray-500 dark:border-gray-700/60 dark:text-gray-400">
              Type at least 2 letters of your school's name or code.
            </p>
          ) : loading && results.length === 0 ? (
            <div className="space-y-2" aria-busy="true">
              {[0, 1].map((i) => (
                <div key={i} className="flex items-center gap-3 rounded-2xl border border-gray-100 p-3 dark:border-gray-800">
                  <div className="h-10 w-10 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />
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
            <ul className="space-y-1.5" aria-label="Schools found">
              {results.map((s) => (
                <li key={s.slug}>
                  <button type="button" onClick={() => setPicked(s)} className={`flex w-full items-center gap-3 rounded-2xl border border-gray-200 p-3 text-left hover:bg-gray-50 dark:border-gray-700/60 dark:hover:bg-gray-800/60 ${accent.focus}`}>
                    <TenantLogo src={s.logoUrl} name={s.name} isPrimary={false} className="h-10 w-10" rounded="rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-gray-900 dark:text-white">{s.name}</span>
                      <span className="block text-xs text-gray-500 dark:text-gray-400">Code {s.slug}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 text-gray-400" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-500/30 dark:bg-blue-500/10">
            <TenantLogo src={picked.logoUrl} name={picked.name} isPrimary={false} className="h-12 w-12" rounded="rounded-xl" />
            <span className="min-w-0">
              <span className="block font-semibold text-gray-900 dark:text-white">{picked.name}</span>
              <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{schoolCheckInUrl(tendoOrigin, picked.slug).replace(/^https?:\/\//, "")}</span>
            </span>
          </div>
          <label className="flex cursor-pointer items-center gap-3 text-sm text-gray-800 dark:text-gray-200">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="peer sr-only" />
            <span className={`flex h-5 w-5 items-center justify-center rounded-md border ${remember ? "border-blue-600 bg-blue-600" : "border-gray-300 dark:border-gray-600"} peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500`} aria-hidden>
              {remember && <Check className="h-3.5 w-3.5 text-white" />}
            </span>
            Remember this school on this device
          </label>
          <p className="flex gap-2 text-xs text-gray-500 dark:text-gray-400">
            <MapPin className="h-4 w-4 flex-shrink-0 text-blue-500" aria-hidden />
            The first time, the check-in page asks you to sign in with Google. After that, one tap checks you in or out, and only on the school grounds.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPicked(null)} className={`h-11 rounded-full border border-gray-200 px-5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700/60 dark:text-gray-200 dark:hover:bg-gray-800 ${accent.focus}`}>
              Back
            </button>
            <button type="button" onClick={() => onOpened({ slug: picked.slug, name: picked.name, logoUrl: picked.logoUrl }, remember)} className={`inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold ${accent.solid} ${accent.focus}`} data-testid="checkin-open">
              Open check-in
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};

const SCHOOL_EVENT = "amashuri:checkin-school";

/**
 * `top` (phones only, and only once a school is remembered: the one-tap check-in
 * comes before the sign-in form) or `bottom` (under the sign-in card; on phones
 * only while no school is remembered).
 */
const StaffCheckInEntry: React.FC<{ className?: string; placement?: "top" | "bottom" }> = ({ className = "", placement = "bottom" }) => {
  const { showToast } = useToast();
  const [school, setSchool] = useState<RememberedSchool | null>(() => readRememberedSchool());
  const [picker, setPicker] = useState(false);

  useEffect(() => {
    const sync = () => setSchool(readRememberedSchool());
    window.addEventListener(SCHOOL_EVENT, sync);
    return () => window.removeEventListener(SCHOOL_EVENT, sync);
  }, []);

  const go = (s: RememberedSchool) => {
    const opened = openSchool(s.slug);
    showToast(opened ? `Opening ${s.name} check-in…` : "Check-in link copied. Open it in your browser or on your phone.", "info");
  };

  const onOpened = (s: RememberedSchool, remember: boolean) => {
    setPicker(false);
    if (remember) {
      rememberSchool(s);
      setSchool(s);
      window.dispatchEvent(new Event(SCHOOL_EVENT));
    }
    go(s);
  };

  if (placement === "top" && !school) return null;
  const where = placement === "top" ? "sm:hidden" : school ? "hidden sm:block" : "";

  return (
    <div className={`${className} ${where}`} data-staff-checkin={placement}>
      {school ? (
        <div className="flex items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-3 pl-4 dark:border-blue-500/25 dark:bg-blue-500/10">
          <TenantLogo src={school.logoUrl} name={school.name} isPrimary={false} className="h-11 w-11" rounded="rounded-xl" />
          <div className="min-w-0 flex-1 text-left">
            <p className="text-xs text-gray-500 dark:text-gray-400">Staff check-in</p>
            <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">{school.name}</p>
            <button type="button" onClick={() => setPicker(true)} className={`rounded-full text-xs ${accent.text} hover:underline ${accent.focus}`}>
              Not your school? Change
            </button>
          </div>
          <button type="button" onClick={() => go(school)} className={`inline-flex h-11 flex-shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold ${accent.solid} ${accent.focus}`} data-testid="checkin-remembered">
            <Clock className="h-4 w-4" aria-hidden />
            Check in
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setPicker(true)} className={`flex w-full items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-3 pl-4 text-left hover:bg-blue-50 dark:border-blue-500/25 dark:bg-blue-500/10 dark:hover:bg-blue-500/15 ${accent.focus}`} data-testid="checkin-start">
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-500/20">
            <Clock className="h-5 w-5 text-blue-600 dark:text-blue-300" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-gray-900 dark:text-white">Staff check-in</span>
            <span className="block text-xs text-gray-600 dark:text-gray-300">At school? Check in or out without signing in.</span>
          </span>
          <ArrowRight className="h-5 w-5 text-blue-600 dark:text-blue-300" aria-hidden />
        </button>
      )}
      <SchoolPicker open={picker} onClose={() => setPicker(false)} onOpened={onOpened} current={school} />
    </div>
  );
};

export default StaffCheckInEntry;
