import React, { useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { AlertTriangle, BellRing, Clock, Copy, Flame, Smartphone, X } from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { accent, surface } from "../../design/surfaces";
import { checkInUrl, dayShare, durationText, lateText, toMinutes, type ClockDay, type ClockMoment, type OpenClock } from "./clockModel";
import { openCheckIn, useStaffClock } from "./useStaffClock";

/**
 * Home "Your day": the staff member's check-in at a glance -- a ring for time
 * at school, today's state in one line, the week as small rings, a big Check in
 * / Check out button, and encouragement (on-time streak, the month). Staff
 * only; hidden on a day off and where the school does not use the check-in page.
 */
const qrSvg = (text: string) => {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
};

const RING = 2 * Math.PI * 40;

const Ring: React.FC<{ share: number; tone: "blue" | "green" | "amber"; label: string; sub: string }> = ({ share, tone, label, sub }) => {
  const stroke = tone === "green" ? "#10b981" : tone === "amber" ? "#f59e0b" : "#3b82f6";
  return (
    <div className="relative h-20 w-20 flex-shrink-0 sm:h-[92px] sm:w-[92px]" aria-hidden>
      <svg viewBox="0 0 92 92" className="h-full w-full">
        <circle cx="46" cy="46" r="40" fill="none" strokeWidth="8" className="stroke-gray-100 dark:stroke-gray-800" />
        {share > 0 && (
          <circle cx="46" cy="46" r="40" fill="none" stroke={stroke} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(RING * Math.min(1, share)).toFixed(1)} ${RING.toFixed(1)}`} transform="rotate(-90 46 46)" />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-base font-bold text-gray-900 dark:text-white sm:text-lg">{label}</span>
        <span className="text-[11px] text-gray-500 dark:text-gray-400">{sub}</span>
      </div>
    </div>
  );
};

const WEEK_RING = 2 * Math.PI * 12;
const dayLetter = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "narrow", timeZone: "UTC" });

function dayFill(d: ClockDay, clock: OpenClock, moment: ClockMoment): { share: number; color: string; title: string } {
  const s = toMinutes(d.start);
  const e = toMinutes(d.end);
  const planned = s != null && e != null && e > s ? e - s : 8 * 60;
  if (d.isToday) {
    const share = dayShare(clock, moment);
    return { share, color: d.status === "late" ? "#f59e0b" : "#10b981", title: d.checkIn ? `Today: in ${d.checkIn}${d.checkOut ? `, out ${d.checkOut}` : ""}` : "Today: not checked in yet" };
  }
  if (d.future) return { share: 0, color: "#3b82f6", title: `${d.date}: expected ${d.start ?? ""}–${d.end ?? ""}` };
  if (!d.checkIn) return { share: 0, color: "#3b82f6", title: `${d.date}: no check-in` };
  const i = toMinutes(d.checkIn);
  const o = toMinutes(d.checkOut);
  const share = i != null && o != null && o > i ? (o - i) / planned : 1;
  return { share: Math.min(1, share), color: d.status === "late" ? "#f59e0b" : "#3b82f6", title: `${d.date}: ${d.checkIn}–${d.checkOut ?? "no check-out"}${d.status === "late" ? " (late)" : ""}` };
}

function copyFor(moment: ClockMoment, clock: OpenClock | null): { title: string; sub: string; ring: { label: string; sub: string; tone: "blue" | "green" | "amber" } } {
  switch (moment.kind) {
    case "late":
      return { title: `You are ${lateText(moment.minutesLate)}`, sub: `Your day started at ${moment.start}. Check in now: until you do, today counts as absent.`, ring: { label: moment.start, sub: "started", tone: "amber" } };
    case "in": {
      const planned = clock ? Math.max(0, (toMinutes(clock.end) ?? 0) - (toMinutes(clock.start) ?? 0)) : 0;
      return {
        title: `Checked in at ${moment.checkIn}`,
        sub: moment.overtime
          ? `Your day ended at ${moment.end}. Remember to check out before you leave.`
          : `${durationText(moment.minutesAtSchool)} at school${moment.end ? ` · your day ends at ${moment.end}` : ""}`,
        ring: { label: durationText(moment.minutesAtSchool).replace(" min", "m").replace(" h ", "h "), sub: planned ? `of ${durationText(planned)}` : "today", tone: "green" },
      };
    }
    case "done":
      return { title: "Done for today", sub: `${moment.checkIn} – ${moment.checkOut} · ${durationText(moment.minutesAtSchool)} at school`, ring: { label: durationText(moment.minutesAtSchool).replace(" min", "m").replace(" h ", "h "), sub: "today", tone: "green" } };
    case "before_open":
      return { title: `Check-in opens at ${moment.opensAt}`, sub: moment.start ? `Your day starts at ${moment.start}.` : "See you at school.", ring: { label: moment.start ?? moment.opensAt, sub: "starts", tone: "blue" } };
    case "unknown":
      return { title: "Check in at school", sub: "Your check-in page opens in a new tab.", ring: { label: "—", sub: "today", tone: "blue" } };
    default:
      return {
        title: "Not checked in yet",
        sub: moment.kind === "not_in" && moment.start ? `Your day starts at ${moment.start}. Check in when you arrive.` : "Check in when you arrive at school.",
        ring: { label: moment.kind === "not_in" && moment.start ? moment.start : "—", sub: "starts", tone: "blue" },
      };
  }
}

const YourDayCard: React.FC = () => {
  const { moment, clock, link, loading, staff } = useStaffClock();
  const { showToast } = useToast();
  const [phone, setPhone] = useState(false);
  const open = clock && clock.eligible && clock.open ? clock : null;
  const qr = useMemo(() => (phone && link ? qrSvg(checkInUrl(link)) : ""), [phone, link]);

  if (!staff) return null;
  if (loading && moment.kind === "hidden") {
    return (
      <div className={`${surface.card} flex items-center gap-5 p-5`} aria-busy="true" aria-label="Loading your check-in">
        <div className={`${surface.skeleton} h-20 w-20 rounded-full`} />
        <div className="flex-1 space-y-2">
          <div className={`${surface.skeleton} h-3 w-40`} />
          <div className={`${surface.skeleton} h-5 w-64 max-w-full`} />
          <div className={`${surface.skeleton} h-3 w-52 max-w-full`} />
        </div>
        <div className={`${surface.skeleton} hidden h-12 w-44 rounded-full sm:block`} />
      </div>
    );
  }
  if (moment.kind === "hidden" || !link) return null;

  const go = async (action?: "in" | "out") => {
    const r = await openCheckIn(link, action);
    if (r === "copied") showToast("Check-in link copied. Open it in your browser or on your phone.", "info");
    else if (r === "failed") showToast("Could not open the check-in page. Try again.", "error");
    else showToast(action === "out" ? "Opening your check-out…" : action === "in" ? "Opening your check-in…" : "Opening your check-in page…", "info");
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(checkInUrl(link));
      showToast("Check-in link copied", "success");
    } catch {
      showToast("Could not copy the link. Scan the code instead.", "error");
    }
  };

  const c = copyFor(moment, open);
  const share = dayShare(clock, moment);
  const waitingOut = moment.kind === "in" && !!moment.checkoutOpensAt;
  const cta =
    moment.kind === "not_in" || moment.kind === "late" || moment.kind === "unknown"
      ? { label: moment.kind === "late" ? "Check in now" : "Check in", action: moment.kind === "unknown" ? undefined : ("in" as const), solid: true }
      : moment.kind === "in"
        ? { label: waitingOut ? `Check out from ${moment.checkoutOpensAt}` : "Check out", action: waitingOut ? undefined : ("out" as const), solid: moment.overtime }
        : { label: "My calendar", action: undefined, solid: false };

  return (
    <section className={`${surface.card} p-4 sm:p-5`} aria-labelledby="your-day-title" data-your-day={moment.kind}>
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-6">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <Ring share={share} tone={c.ring.tone} label={c.ring.label} sub={c.ring.sub} />
          <div className="min-w-0 space-y-1">
            <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
              <Clock className="h-3.5 w-3.5 text-blue-500" aria-hidden />
              <span className="truncate">Staff check-in{open ? ` · ${open.school.name}` : ""}</span>
            </p>
            <h2 id="your-day-title" className="text-lg font-bold text-gray-900 dark:text-white sm:text-xl">
              {c.title}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">{c.sub}</p>
            {open && (open.streak >= 2 || open.month.workDays > 0) && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {open.streak >= 2 && (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${accent.soft}`}>
                    <Flame className="h-3.5 w-3.5" aria-hidden />
                    {open.streak} days on time in a row
                  </span>
                )}
                {open.month.workDays > 0 && (
                  <span className="inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-600 dark:bg-gray-800/70 dark:text-gray-300">
                    This month: {open.month.worked} of {open.month.workDays} days{open.month.late ? ` · ${open.month.late} late` : ""}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {open && open.week.length > 0 && (
          <ol className="flex gap-2 md:px-2" aria-label="Your week">
            {open.week.map((d) => {
              const f = dayFill(d, open, moment);
              return (
                <li key={d.date} className="flex flex-col items-center gap-1" title={f.title}>
                  <svg viewBox="0 0 30 30" className="h-7 w-7" aria-hidden>
                    <circle cx="15" cy="15" r="12" fill="none" strokeWidth="4" className="stroke-gray-100 dark:stroke-gray-800" />
                    {f.share > 0 && (
                      <circle cx="15" cy="15" r="12" fill="none" stroke={f.color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(WEEK_RING * f.share).toFixed(1)} ${WEEK_RING.toFixed(1)}`} transform="rotate(-90 15 15)" />
                    )}
                  </svg>
                  <span className={`text-[11px] ${d.isToday ? "font-bold text-gray-900 dark:text-white" : "text-gray-400 dark:text-gray-500"}`}>
                    {dayLetter(d.date)}
                    <span className="sr-only">{f.title}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        <div className="flex flex-col items-stretch gap-1.5 md:w-52">
          <button
            type="button"
            onClick={() => void go(cta.action)}
            className={`h-12 rounded-full px-5 text-base font-semibold transition-colors ${accent.focus} ${
              cta.solid ? accent.solid : "border border-gray-200 bg-white text-gray-900 hover:bg-gray-50 dark:border-gray-700/60 dark:bg-gray-800/60 dark:text-white dark:hover:bg-gray-800"
            }`}
            data-clock-cta={cta.action ?? "open"}
          >
            {cta.label}
          </button>
          <button
            type="button"
            onClick={() => setPhone((v) => !v)}
            aria-expanded={phone}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-full text-sm ${accent.text} hover:bg-blue-50 dark:hover:bg-blue-500/10 ${accent.focus}`}
          >
            <Smartphone className="h-4 w-4" aria-hidden />
            Open on my phone
          </button>
        </div>
      </div>

      {open?.missedOut && (
        <div className="mt-4 flex flex-col gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100 sm:flex-row sm:items-center">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" aria-hidden />
          <span className="flex-1">
            You did not check out on {new Date(`${open.missedOut.date}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" })}. Say when you left so the day counts.
          </span>
          <button type="button" onClick={() => void go()} className={`self-start rounded-full border border-amber-300 px-3 py-1 text-xs font-semibold hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900/40 ${accent.focus}`}>
            Fix it
          </button>
        </div>
      )}

      {open && !open.missedOut && (
        <>
          {open.device.pending ? (
            <p className="mt-4 rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-800/50 dark:text-gray-300">Your new device is waiting for the school office to approve it.</p>
          ) : !open.device.registered ? (
            <p className="mt-4 rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-800/50 dark:text-gray-300">
              First time? The check-in page asks you to sign in with your Google account once. After that, one tap checks you in or out at school.
            </p>
          ) : !open.reminders && open.remindMinutes > 0 ? (
            <div className="mt-4 flex items-center gap-2 rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
              <BellRing className="h-4 w-4 flex-shrink-0" aria-hidden />
              <span className="flex-1">Never forget: get a reminder on your phone {open.remindMinutes} minutes before your day starts and ends.</span>
              <button type="button" onClick={() => void go()} className={`rounded-full bg-blue-600 px-3 py-1 font-semibold text-white hover:bg-blue-700 ${accent.focus}`}>
                Turn on
              </button>
            </div>
          ) : null}
        </>
      )}

      {phone && (
        <div className="mt-4 flex flex-col items-start gap-4 rounded-2xl border border-blue-100 bg-blue-50/50 p-4 dark:border-blue-500/20 dark:bg-blue-500/5 sm:flex-row sm:items-center">
          <div className="w-32 flex-shrink-0 rounded-xl bg-white p-1.5" role="img" aria-label="QR code of your check-in page" dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="flex-1 space-y-1.5">
            <p className="text-sm font-semibold text-gray-900 dark:text-white">Scan with your phone</p>
            <p className="text-xs text-gray-600 dark:text-gray-300">
              It opens your school's check-in page. Your phone still signs in as you, so a photo of this code checks nobody else in.
            </p>
            <button type="button" onClick={() => void copyLink()} className={`inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-white dark:border-gray-700/60 dark:text-gray-200 dark:hover:bg-gray-800 ${accent.focus}`}>
              <Copy className="h-3.5 w-3.5" aria-hidden />
              Copy link
            </button>
          </div>
          <button type="button" onClick={() => setPhone(false)} aria-label="Close" className={`rounded-full p-1.5 text-gray-500 hover:bg-white dark:hover:bg-gray-800 ${accent.focus}`}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
};

export default YourDayCard;
