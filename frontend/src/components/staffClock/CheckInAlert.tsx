import React, { useEffect, useState } from "react";
import { AlertTriangle, LogOut, X } from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { accent } from "../../design/surfaces";
import { lateText } from "./clockModel";
import { openCheckIn, useSecondTick, useStaffClock } from "./useStaffClock";
import { liveDay, liveView } from "./liveDay";

/**
 * The warning that stays on every page while staff should act: not checked in
 * after their day started, or still checked in after it ended. "Later" hides it
 * for 15 minutes on this tab, then it comes back until the tap is saved.
 * Floating (no layout shift): under the top bar on desktop, at the bottom on phones.
 */
const SNOOZE_MS = 15 * 60_000;
const snoozeKey = (kind: string, day: string) => `amashuri.clock.alert.${kind}.${day}`;

const CheckInAlert: React.FC = () => {
  const { moment, link, clock, staff, skewMs } = useStaffClock();
  const nowMs = useSecondTick(staff) + skewMs;
  const live = liveDay(clock, nowMs);
  const liveAlert = live ? liveView(live).alert : null;
  const { showToast } = useToast();
  const [, setTick] = useState(0);
  const day = clock && clock.eligible && clock.open ? clock.schoolDate : "";

  // Live: the 30 minutes before your start, late, and after your end (still in).
  const kind = live ? (liveAlert ? `${live.kind}` : null) : moment.kind === "late" ? "late" : moment.kind === "in" && moment.overtime && !moment.checkoutOpensAt ? "overtime" : null;
  const action: "in" | "out" = kind === "overtime" ? "out" : "in";

  // Re-check the snooze every 30 s so the warning returns by itself.
  useEffect(() => {
    if (!kind) return;
    const t = window.setInterval(() => setTick((v) => v + 1), 30_000);
    return () => window.clearInterval(t);
  }, [kind]);

  if (!kind || !link || !day) return null;
  const until = Number(sessionStorage.getItem(snoozeKey(kind, day)) || 0);
  if (until > Date.now()) return null;

  const snooze = () => {
    sessionStorage.setItem(snoozeKey(kind, day), String(Date.now() + SNOOZE_MS));
    setTick((v) => v + 1);
    showToast("Okay, we'll remind you again in 15 minutes.", "info");
  };
  const act = async () => {
    const r = await openCheckIn(link, action);
    if (r === "copied") showToast("Check-in link copied. Open it in your browser or on your phone.", "info");
    else if (r === "failed") showToast("Could not open the check-in page. Try again.", "error");
    else showToast(action === "in" ? "Opening your check-in…" : "Opening your check-out…", "info");
  };

  const late = kind === "late";
  const soon = kind === "soon";
  const title = liveAlert ? liveAlert.title : late ? "You need to check in" : "Remember to check out";
  const body = liveAlert
    ? liveAlert.body
    : moment.kind === "late"
      ? `Your day started at ${moment.start}. You are ${lateText(moment.minutesLate)}; until you check in, today counts as absent.`
      : moment.kind === "in"
        ? `Your day ended at ${moment.end}. Check out before you leave so today's hours count.`
        : "";
  const warm = late || soon;

  return (
    <div
      role="alert"
      data-clock-alert={kind}
      className={`fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[60] rounded-2xl border p-4 sm:inset-x-auto sm:bottom-auto sm:right-5 sm:top-[76px] sm:w-[380px] ${
        late ? "border-red-300 bg-red-50 dark:border-red-800/70 dark:bg-[#1a0909]" : soon ? "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-[#1f1608]" : "border-blue-200 bg-blue-50 dark:border-blue-500/40 dark:bg-[#0b1220]"
      }`}
    >
      <div className="flex items-start gap-3">
        <span className={`relative grid h-9 w-9 flex-shrink-0 place-items-center rounded-full ${late ? "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300" : soon ? "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300" : "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"}`}>
          {warm ? <AlertTriangle className="h-[18px] w-[18px]" aria-hidden /> : <LogOut className="h-[18px] w-[18px]" aria-hidden />}
          <span className={`absolute inset-0 rounded-full motion-safe:animate-ping ${late ? "bg-red-400/30" : soon ? "bg-amber-400/30" : "bg-blue-400/25"}`} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-semibold ${late ? "text-red-900 dark:text-red-100" : soon ? "text-amber-900 dark:text-amber-100" : "text-blue-900 dark:text-blue-100"}`}>{title}</p>
          <p className={`mt-0.5 text-xs leading-relaxed ${late ? "text-red-800 dark:text-red-200/80" : soon ? "text-amber-800 dark:text-amber-200/80" : "text-blue-800 dark:text-blue-200/80"}`}>{body}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => void act()} className={`h-9 rounded-full px-4 text-sm font-semibold ${accent.solid} ${accent.focus}`}>
              {action === "in" ? "Check in now" : "Check out"}
            </button>
            <button type="button" onClick={snooze} className={`h-9 rounded-full px-3 text-sm font-medium ${late ? "text-red-800 hover:bg-red-100 dark:text-red-200 dark:hover:bg-red-500/10" : soon ? "text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-500/10" : "text-blue-800 hover:bg-blue-100 dark:text-blue-200 dark:hover:bg-blue-500/10"} ${accent.focus}`}>
              Later
            </button>
          </div>
        </div>
        <button type="button" onClick={snooze} aria-label="Remind me in 15 minutes" className={`rounded-full p-1 ${late ? "text-red-700 hover:bg-red-100 dark:text-red-300 dark:hover:bg-red-500/10" : soon ? "text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-500/10" : "text-blue-700 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-blue-500/10"} ${accent.focus}`}>
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
};

export default CheckInAlert;
