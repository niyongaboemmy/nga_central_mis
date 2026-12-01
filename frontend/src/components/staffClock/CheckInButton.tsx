import React from "react";
import { Check, Clock, LogOut } from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { accent } from "../../design/surfaces";
import { lateText, SOON_MIN, toMinutes } from "./clockModel";
import { openCheckIn, useSecondTick, useStaffClock } from "./useStaffClock";
import { liveDay, liveView } from "./liveDay";
import { FORGOT_OPEN_EVENT } from "./ForgotCheckoutDialog";

/**
 * Top-bar staff check-in: one button whose look follows the day.
 *   not in yet      -> blue "Check in" (gently pulsing from 15 min before the start)
 *   late            -> blue, amber dot, "Check in · 12 min late"
 *   checked in      -> green dot "In since 07:42" + "Check out" inside the same button
 *   checked out     -> quiet "07:42 – 16:05"
 *   before opening  -> quiet "Check-in from 06:30"
 * Hidden for students, parents, on a day off and where the school does not use
 * the check-in page. A click opens the school's check-in page, which does the
 * real tap (device, location, zone) and reports back.
 */
const CheckInButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { moment, link, loading, staff, nowMin, clock, skewMs } = useStaffClock();
  const nowMs = useSecondTick(staff) + skewMs;
  const day = liveDay(clock, nowMs);
  const { showToast } = useToast();

  if (!staff) return null;
  if (loading && moment.kind === "hidden") {
    return <span aria-hidden className={`inline-block h-10 animate-pulse rounded-full bg-gray-100 dark:bg-gray-800/70 ${compact ? "w-10" : "w-28"}`} />;
  }
  if (moment.kind === "hidden" || !link) return null;

  const go = async (action?: "in" | "out") => {
    const r = await openCheckIn(link, action);
    if (r === "copied") showToast("Check-in link copied. Open it in your browser or on your phone.", "info");
    else if (r === "failed") showToast("Could not open the check-in page. Try again.", "error");
    else showToast(action === "out" ? "Opening your check-out…" : action === "in" ? "Opening your check-in…" : "Opening your check-in page…", "info");
  };

  const base = `inline-flex h-10 flex-shrink-0 items-center gap-2 rounded-full text-sm font-semibold transition-colors ${accent.focus}`;

  // Phones: the top bar has no room for words, so one round button with a status dot;
  // the Home card carries the big labelled button.
  if (compact) {
    const round = `relative grid h-10 w-10 flex-shrink-0 place-items-center rounded-full transition-colors ${accent.focus}`;
    const dot = (color: string) => <span className={`absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-gray-900 ${color}`} aria-hidden />;
    if (moment.kind === "not_in" || moment.kind === "unknown" || moment.kind === "late") {
      return (
        <button type="button" onClick={() => void go(moment.kind === "unknown" ? undefined : "in")} aria-label={moment.kind === "late" ? `Check in, ${lateText(moment.minutesLate)}` : "Check in"} className={`${round} bg-blue-600 text-white hover:bg-blue-700`} data-clock-state={moment.kind}>
          <Clock className="h-5 w-5" aria-hidden />
          {moment.kind === "late" && dot("bg-amber-400")}
        </button>
      );
    }
    if (moment.kind === "in") {
      const waiting = !!moment.checkoutOpensAt;
      return (
        <button type="button" onClick={() => void go(waiting ? undefined : "out")} aria-label={`Checked in since ${moment.checkIn}. ${waiting ? `Check out from ${moment.checkoutOpensAt}` : "Check out"}`} className={`${round} border border-emerald-200 text-gray-700 hover:bg-gray-50 dark:border-emerald-800/60 dark:text-gray-200 dark:hover:bg-emerald-950/40`} data-clock-state="in">
          <LogOut className="h-[18px] w-[18px]" aria-hidden />
          {dot("bg-emerald-500")}
        </button>
      );
    }
    return (
      <button type="button" onClick={() => void go()} aria-label={moment.kind === "done" ? `Checked out. Today ${moment.checkIn} to ${moment.checkOut}` : `Check-in opens at ${moment.opensAt}`} className={`${round} text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800/60`} data-clock-state={moment.kind}>
          {moment.kind === "done" ? <Check className="h-5 w-5 text-emerald-500" aria-hidden /> : <Clock className="h-5 w-5" aria-hidden />}
      </button>
    );
  }

  const solid = `${base} ${compact ? "px-3" : "pl-3 pr-4"} bg-blue-600 text-white hover:bg-blue-700`;
  const quiet = `${base} ${compact ? "px-3" : "pl-3 pr-4"} border border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700/60 dark:text-gray-300 dark:hover:bg-gray-800/60 font-medium`;

  // Live (to the second) from the day itself, when Tendo's answer is here.
  if (day && !compact) {
    const v = liveView(day);
    const ping = (color: string) => (
      <span className="relative flex h-2.5 w-2.5" aria-hidden>
        <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 motion-safe:animate-ping ${color}`} />
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${color}`} />
      </span>
    );
    const k = day.kind;
    const act = () => {
      if (k === "forgot") window.dispatchEvent(new Event(FORGOT_OPEN_EVENT));
      else if (k === "ready" || k === "soon" || k === "late") void go("in");
      else if (k === "in" || k === "overtime") void go("out");
      else void go();
    };
    const cls =
      k === "late" ? `${base} pl-3 pr-4 border border-red-300 bg-red-50 text-red-800 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100 dark:hover:bg-red-950`
      : k === "forgot" ? `${base} pl-3 pr-4 border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100`
      : k === "ready" || k === "soon" || k === "overtime" ? solid
      : k === "in" || k === "locked" ? `${base} pl-3 ${k === "in" ? "pr-1" : "pr-4"} border border-emerald-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-emerald-800/60 dark:bg-emerald-950/20 dark:text-gray-200 font-medium`
      : quiet;
    const dot = k === "late" ? ping("bg-red-400") : k === "soon" || k === "forgot" ? ping("bg-amber-400") : k === "overtime" ? ping("bg-blue-200") : k === "in" || k === "locked" ? ping("bg-emerald-500") : null;
    const label = k === "in" ? v.bar.replace(/ · Check out$/, "") : v.bar;
    return (
      <button type="button" onClick={act} className={`${cls} tabular-nums`} data-clock-state={k} title={day.startLabel && day.endLabel ? `Your hours today ${day.startLabel} – ${day.endLabel}` : undefined}>
        {dot ?? (k === "done" || k === "claimed" ? <Check className="h-4 w-4 text-emerald-500" aria-hidden /> : <Clock className="h-4 w-4" aria-hidden />)}
        <span>{label}</span>
        {k === "in" && <span className="flex h-8 items-center rounded-full bg-gray-900 px-3 font-semibold text-white dark:bg-gray-100 dark:text-gray-900">Check out</span>}
      </button>
    );
  }

  if (moment.kind === "not_in" || moment.kind === "unknown") {
    const s = moment.kind === "not_in" ? toMinutes(moment.start) : null;
    const soon = s != null && nowMin >= s - SOON_MIN;
    return (
      <button type="button" onClick={() => void go(moment.kind === "not_in" ? "in" : undefined)} className={`${solid} ${soon ? "motion-safe:animate-[pulse_2.4s_ease-in-out_infinite]" : ""}`} title={moment.kind === "not_in" && moment.start ? `Your day starts at ${moment.start}` : "Open your check-in page"} data-clock-state={moment.kind}>
        <Clock className="h-4 w-4" aria-hidden />
        Check in
      </button>
    );
  }

  if (moment.kind === "late") {
    return (
      <button type="button" onClick={() => void go("in")} className={solid} title={`Your day started at ${moment.start}`} data-clock-state="late">
        <span className="relative flex h-2.5 w-2.5" aria-hidden>
          <span className="absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75 motion-safe:animate-ping" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-400" />
        </span>
        {`Check in · ${lateText(moment.minutesLate)}`}
      </button>
    );
  }

  if (moment.kind === "in") {
    const waiting = !!moment.checkoutOpensAt;
    const label = waiting ? `Out from ${moment.checkoutOpensAt}` : "Check out";
    return (
      <button
        type="button"
        onClick={() => void go(waiting ? undefined : "out")}
        aria-label={`Checked in since ${moment.checkIn}. ${label}`}
        title={moment.end ? `Your day ends at ${moment.end}` : undefined}
        className={`${base} ${compact ? "px-3" : "pl-3 pr-1"} border ${moment.overtime ? "border-blue-300 dark:border-blue-500/50" : "border-emerald-200 dark:border-emerald-800/60"} bg-white text-gray-700 hover:bg-gray-50 dark:bg-emerald-950/20 dark:text-gray-200 dark:hover:bg-emerald-950/40 font-medium`}
        data-clock-state="in"
      >
        <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
        {compact ? (
          <span className="font-semibold">{waiting ? "In" : "Check out"}</span>
        ) : (
          <>
            <span>In since {moment.checkIn}</span>
            <span className={`flex h-8 items-center rounded-full px-3 font-semibold ${moment.overtime ? "bg-blue-600 text-white" : "bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900"} ${waiting ? "opacity-70" : ""}`}>{label}</span>
          </>
        )}
      </button>
    );
  }

  if (moment.kind === "done") {
    return (
      <button type="button" onClick={() => void go()} className={quiet} aria-label={`Checked out. Today ${moment.checkIn} to ${moment.checkOut}`} title="Open your check-in calendar" data-clock-state="done">
        <Check className="h-4 w-4 text-emerald-500" aria-hidden />
        {!compact && `${moment.checkIn} – ${moment.checkOut}`}
      </button>
    );
  }

  // before_open
  const streak = clock && clock.eligible && clock.open ? clock.streak : 0;
  return (
    <button type="button" onClick={() => void go()} className={quiet} aria-label={`Check-in opens at ${moment.opensAt}`} title={streak >= 2 ? `${streak} days on time in a row` : undefined} data-clock-state="before_open">
      <Clock className="h-4 w-4" aria-hidden />
      {!compact && `Check-in from ${moment.opensAt}`}
    </button>
  );
};

export default CheckInButton;
