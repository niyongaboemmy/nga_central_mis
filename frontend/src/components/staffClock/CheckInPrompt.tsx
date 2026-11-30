import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clock, X } from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { useUser } from "../../contexts/UserContext";
import { accent } from "../../design/surfaces";
import { lateText, SOON_MIN, toMinutes, type ClockMoment } from "./clockModel";
import { openCheckIn, useStaffClock } from "./useStaffClock";

/**
 * A popup that asks staff to check in, at a random moment while they still
 * should (owner request 2026-11-30: "a random popup asking a user to check in,
 * staff only"). First within 3-12 minutes of opening Amashuri, then 10-25
 * minutes after each "Later", until the check-in is saved.
 *
 *   late / day about to start -> "Time to check in"
 *   state unknown (Tendo did not answer) -> "Have you checked in today?" with
 *     "I already did", which silences it for the day, so nobody already checked
 *     in is nagged.
 * Never after the check-in, on a day off, before opening time, or for students.
 */
const FIRST = [3, 12];
const AGAIN = [10, 25];
const minutes = ([lo, hi]: number[]) => (lo + Math.random() * (hi - lo)) * 60_000;
const nextKey = (uid: number) => `amashuri.clock.prompt.next.${uid}`;
const doneKey = (uid: number, day: string) => `amashuri.clock.prompt.done.${uid}.${day}`;
const today = () => new Date().toLocaleDateString("en-CA");

/** Should the popup ask now? `unknown` only during a plausible working day on this device. */
export function promptKind(moment: ClockMoment, nowMin: number, now = new Date()): "late" | "soon" | "unknown" | null {
  if (moment.kind === "late") return "late";
  if (moment.kind === "not_in") {
    const s = toMinutes(moment.start);
    return s == null || nowMin >= s - SOON_MIN ? "soon" : null;
  }
  if (moment.kind === "unknown") {
    const h = now.getHours();
    return now.getDay() !== 0 && h >= 6 && h < 17 ? "unknown" : null;
  }
  return null;
}

const CheckInPrompt: React.FC = () => {
  const { user } = useUser();
  const { moment, link, nowMin, staff } = useStaffClock();
  const { showToast } = useToast();
  const uid = staff ? Number(user?.user?.user_id) : null;
  const kind = uid ? promptKind(moment, nowMin) : null;
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);

  // Schedule the next random moment while a check-in is still wanted.
  useEffect(() => {
    if (!uid || !kind || open) return;
    if (kind === "unknown" && localStorage.getItem(doneKey(uid, today()))) return;
    let at = Number(sessionStorage.getItem(nextKey(uid)) || 0);
    if (!at) {
      at = Date.now() + minutes(FIRST);
      sessionStorage.setItem(nextKey(uid), String(at));
    }
    const t = window.setTimeout(() => setOpen(true), Math.max(0, at - Date.now()));
    return () => window.clearTimeout(t);
  }, [uid, kind, open]);

  // The day moved on (checked in, day off...): close it.
  useEffect(() => {
    if (!kind) setOpen(false);
  }, [kind]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => primaryRef.current?.focus(), 50);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && later();
    document.addEventListener("keydown", onKey);
    if (document.visibilityState !== "visible" && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        new Notification(kind === "unknown" ? "Have you checked in today?" : "Time to check in", { body: "Open Amashuri to check in.", tag: "amashuri-clock-prompt" });
      } catch {
        /* service-worker-only platforms */
      }
    }
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open || !uid || !kind || !link) return null;

  const close = (nextIn: number[] | null) => {
    setOpen(false);
    if (nextIn) sessionStorage.setItem(nextKey(uid), String(Date.now() + minutes(nextIn)));
  };
  function later() {
    close(AGAIN);
    showToast("Okay, we'll ask again a bit later.", "info");
  }
  const already = () => {
    localStorage.setItem(doneKey(uid, today()), "1");
    close(null);
    showToast("Thanks! We won't ask again today.", "success");
  };
  const checkIn = async () => {
    close(AGAIN);
    const r = await openCheckIn(link, kind === "unknown" ? undefined : "in");
    if (r === "copied") showToast("Check-in link copied. Open it in your browser or on your phone.", "info");
    else if (r === "failed") showToast("Could not open the check-in page. Try again.", "error");
    else showToast("Opening your check-in…", "info");
  };

  const title = kind === "unknown" ? "Have you checked in today?" : kind === "late" ? "You haven't checked in yet" : "Time to check in";
  const body =
    moment.kind === "late"
      ? `Your day started at ${moment.start} (${lateText(moment.minutesLate)} ago). Until you check in, today counts as absent.`
      : moment.kind === "not_in" && moment.start
        ? `Your day starts at ${moment.start}. Check in as soon as you arrive at school.`
        : "If you are at school, take a second to check in so your day is counted.";

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-end justify-center bg-black/50 p-3 backdrop-blur-[2px] sm:items-center" onClick={later}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-clock-prompt={kind}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-3xl border border-gray-200 bg-white p-6 text-center dark:border-gray-700/60 dark:bg-[#111318]"
      >
        <div className="flex justify-end">
          <button type="button" onClick={later} aria-label="Ask me later" className={`-mr-2 -mt-2 rounded-full p-1.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 ${accent.focus}`}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <span className={`relative mx-auto grid h-16 w-16 place-items-center rounded-full ${kind === "late" ? "bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300" : "bg-blue-100 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300"}`}>
          <span className={`absolute inset-0 rounded-full motion-safe:animate-ping ${kind === "late" ? "bg-amber-400/25" : "bg-blue-400/20"}`} aria-hidden />
          <Clock className="h-8 w-8" aria-hidden />
        </span>
        <h2 id={titleId} className="mt-4 text-lg font-bold text-gray-900 dark:text-white">
          {title}
        </h2>
        <p className="mt-1.5 text-sm text-gray-600 dark:text-gray-300">{body}</p>
        <div className="mt-5 flex flex-col gap-2">
          <button ref={primaryRef} type="button" onClick={() => void checkIn()} className={`h-12 rounded-full text-base font-semibold ${accent.solid} ${accent.focus}`}>
            Check in now
          </button>
          {kind === "unknown" && (
            <button type="button" onClick={already} className={`h-11 rounded-full border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700/60 dark:text-gray-200 dark:hover:bg-gray-800 ${accent.focus}`}>
              I already checked in
            </button>
          )}
          <button type="button" onClick={later} className={`h-10 rounded-full text-sm ${accent.text} hover:bg-blue-50 dark:hover:bg-blue-500/10 ${accent.focus}`}>
            Later
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default CheckInPrompt;
