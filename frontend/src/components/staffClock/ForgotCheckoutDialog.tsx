import React, { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, LogOut, X } from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { accent } from "../../design/surfaces";
import { clockText, hhmm, liveDay } from "./liveDay";
import { sendMissedCheckout, useSecondTick, useStaffClock } from "./useStaffClock";

/**
 * "Did you forget to check out?" -- 5 hours after the end of the person's day while
 * still checked in (prototype "Live card v2"). Pick when you left (end of day,
 * +30 min, +1 h, or another time): sent to Tendo as a claim the office confirms.
 * "I'm still at school" asks again in 2 hours. Bottom sheet on phones.
 */
export const FORGOT_OPEN_EVENT = "amashuri:clock-forgot-open";
const stillKey = (day: string) => `amashuri.clock.forgot.still.${day}`;

const ForgotCheckoutDialog: React.FC = () => {
  const { clock, staff, skewMs } = useStaffClock();
  const { showToast } = useToast();
  const nowMs = useSecondTick(staff) + skewMs;
  const day = liveDay(clock, nowMs);
  const date = clock && clock.eligible && clock.open ? clock.schoolDate : "";
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const forgot = day?.kind === "forgot";

  // Opens by itself once it is time (unless "I'm still at school" for 2 h), or from the card.
  useEffect(() => {
    if (!forgot || open || !date) return;
    if (Number(sessionStorage.getItem(stillKey(date)) || 0) > Date.now()) return;
    setOpen(true);
  }, [forgot, open, date, nowMs]);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(FORGOT_OPEN_EVENT, show);
    return () => window.removeEventListener(FORGOT_OPEN_EVENT, show);
  }, []);
  useEffect(() => {
    if (!forgot) setOpen(false);
  }, [forgot]);

  if (!open || !day || day.end == null || !date) return null;
  const end = day.end;
  const options = [end, end + 30, end + 60].filter((m) => m < day.now).map(hhmm);
  const chosen = pick ?? options[0] ?? null;
  const time = chosen === "other" ? other : chosen;

  const still = () => {
    sessionStorage.setItem(stillKey(date), String(Date.now() + 2 * 3600_000));
    setOpen(false);
    showToast("Okay — we'll ask again in 2 hours.", "info");
  };
  const send = async () => {
    if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      showToast("Pick the time you left, like 16:30.", "warning");
      return;
    }
    setBusy(true);
    const r = await sendMissedCheckout(date, time);
    setBusy(false);
    if (r.ok) {
      setOpen(false);
      showToast(`Sent: you left at ${time}. The office will confirm it.`, "success");
    } else showToast(r.message, "error");
  };
  const chip = (value: string, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setPick(value)}
      aria-pressed={chosen === value}
      className={`h-11 rounded-full text-[15px] font-semibold transition-colors ${accent.focus} ${chosen === value ? accent.solid : "border border-gray-200 text-gray-800 hover:bg-gray-50 dark:border-gray-700/60 dark:text-gray-100 dark:hover:bg-gray-800"}`}
    >
      {label}
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={still}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()} className="w-full rounded-t-[28px] border-t border-gray-200 bg-white px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2.5 dark:border-gray-700/60 dark:bg-[#111318] sm:max-w-md sm:rounded-3xl sm:border sm:p-7">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-gray-300 dark:bg-gray-600 sm:hidden" aria-hidden />
        <div className="flex items-start gap-3">
          <span className="grid h-12 w-12 flex-shrink-0 place-items-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
            <LogOut className="h-6 w-6" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-extrabold text-gray-900 dark:text-white">Did you forget to check out?</h2>
            <p className="text-sm tabular-nums text-gray-600 dark:text-gray-400">
              Your day ended at {day.endLabel} · {clockText(day.now - end)} ago
            </p>
          </div>
          <button type="button" onClick={still} aria-label="Ask me later" className={`rounded-full p-1.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 ${accent.focus}`}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <p className="mb-2 mt-5 text-xs font-semibold uppercase tracking-[0.06em] text-gray-500 dark:text-gray-400">When did you leave?</p>
        <div className="grid grid-cols-3 gap-2">
          {options.map((o) => chip(o, o))}
          {chip("other", "Other…")}
        </div>
        {chosen === "other" && (
          <label className="mt-3 flex items-center gap-3 text-sm text-gray-700 dark:text-gray-200">
            Left at
            <input type="time" value={other} onChange={(e) => setOther(e.target.value)} className={`h-11 flex-1 rounded-full border border-gray-200 bg-white px-4 text-base dark:border-gray-700/60 dark:bg-gray-900 dark:text-white ${accent.focus}`} />
          </label>
        )}

        <p className="mt-4 rounded-2xl bg-gray-50 px-4 py-3 text-xs leading-relaxed text-gray-600 dark:bg-gray-800/50 dark:text-gray-400">
          The office confirms the time you send. Nothing changes on your record until then.
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <button type="button" onClick={() => void send()} disabled={busy} className={`inline-flex h-12 items-center justify-center gap-2 rounded-full text-base font-bold disabled:opacity-60 ${accent.solid} ${accent.focus}`}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {time ? `Send "I left at ${time}"` : "Send"}
          </button>
          <button type="button" onClick={still} className={`h-11 rounded-full border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700/60 dark:text-gray-200 dark:hover:bg-gray-800 ${accent.focus}`}>
            I'm still at school
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default ForgotCheckoutDialog;
