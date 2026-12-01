import React, { useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { AlertTriangle, BellRing, Copy, Flame, Smartphone, X } from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { accent, surface } from "../../design/surfaces";
import { checkInUrl, toMinutes, type ClockDay, type OpenClock } from "./clockModel";
import { hhmm, liveDay, liveView, type LiveTone } from "./liveDay";
import { FORGOT_OPEN_EVENT } from "./ForgotCheckoutDialog";
import { openCheckIn, useSecondTick, useStaffClock } from "./useStaffClock";

/**
 * Home "Your day" -- the live check-in card (prototype "Live card v2"): counters
 * that tick to the second (starts in / late by / at school / extra time), a second
 * clock for the deadline (counted absent in / day ends in), the day as a track
 * (opening, your hours, now, your check-in) and your week. Times are the person's
 * own hours (their calendar), falling back to the school's. Staff only.
 */
const qrSvg = (text: string) => {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
};

const TONE: Record<LiveTone, { card: string; ring: string; chipDot: string }> = {
  calm: { card: "border-gray-200 bg-white dark:border-gray-700/40 dark:bg-[#0d0e11]", ring: "#3b82f6", chipDot: "bg-blue-500" },
  soon: { card: "border-amber-200 bg-amber-50/60 dark:border-amber-900/70 dark:bg-[#140f05]", ring: "#f59e0b", chipDot: "bg-amber-500" },
  late: { card: "border-red-200 bg-red-50/60 dark:border-red-900/70 dark:bg-[#140707]", ring: "#ef4444", chipDot: "bg-red-500" },
  in: { card: "border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/60 dark:bg-[#06110c]", ring: "#10b981", chipDot: "bg-emerald-500" },
  out: { card: "border-blue-200 bg-blue-50/60 dark:border-blue-900/60 dark:bg-[#0b1220]", ring: "#3b82f6", chipDot: "bg-blue-500" },
};

const R = 58;
const RING = 2 * Math.PI * R;
const WEEK_RING = 2 * Math.PI * 12;
const DAY_FROM = 6 * 60;
const DAY_TO = 22 * 60;
const pos = (m: number) => `${Math.max(0, Math.min(100, ((m - DAY_FROM) / (DAY_TO - DAY_FROM)) * 100)).toFixed(2)}%`;
const width = (a: number, b: number) => `${Math.max(0, ((Math.min(b, DAY_TO) - Math.max(a, DAY_FROM)) / (DAY_TO - DAY_FROM)) * 100).toFixed(2)}%`;
const dayLetter = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "narrow", timeZone: "UTC" });

function weekFill(d: ClockDay, todayShare: number, todayColor: string): { share: number; color: string; title: string } {
  if (d.isToday) return { share: todayShare, color: todayColor, title: d.checkIn ? `Today: in ${d.checkIn}${d.checkOut ? `, out ${d.checkOut}` : ""}` : "Today: not checked in yet" };
  if (d.future) return { share: 0, color: "#3b82f6", title: `${d.date}: expected ${d.start ?? ""}–${d.end ?? ""}` };
  if (!d.checkIn) return { share: 0, color: "#3b82f6", title: `${d.date}: no check-in` };
  const s = toMinutes(d.start);
  const e = toMinutes(d.end);
  const i = toMinutes(d.checkIn);
  const o = toMinutes(d.checkOut);
  const planned = s != null && e != null && e > s ? e - s : 8 * 60;
  const share = i != null && o != null && o > i ? (o - i) / planned : 1;
  return { share: Math.min(1, share), color: d.status === "late" ? "#f59e0b" : "#3b82f6", title: `${d.date}: ${d.checkIn}–${d.checkOut ?? "no check-out"}${d.status === "late" ? " (late)" : ""}` };
}

const YourDayCard: React.FC = () => {
  const { moment, clock, link, loading, staff, skewMs } = useStaffClock();
  const { showToast } = useToast();
  const [phone, setPhone] = useState(false);
  const nowMs = useSecondTick(staff) + skewMs;
  const open = clock && clock.eligible && clock.open ? (clock as OpenClock) : null;
  const day = liveDay(clock, nowMs);
  const qr = useMemo(() => (phone && link ? qrSvg(checkInUrl(link)) : ""), [phone, link]);

  if (!staff) return null;
  if (loading && moment.kind === "hidden") {
    return (
      <div className={`${surface.card} flex items-center gap-6 p-6`} aria-busy="true" aria-label="Loading your check-in">
        <div className={`${surface.skeleton} h-[132px] w-[132px] rounded-full`} />
        <div className="flex-1 space-y-3">
          <div className={`${surface.skeleton} h-4 w-56`} />
          <div className={`${surface.skeleton} h-7 w-80 max-w-full`} />
          <div className={`${surface.skeleton} h-4 w-64 max-w-full`} />
        </div>
        <div className={`${surface.skeleton} hidden h-[52px] w-52 rounded-full md:block`} />
      </div>
    );
  }
  if (!link || moment.kind === "hidden") return null;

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

  // Tendo could not be read: a plain card that still gets staff to the check-in page.
  if (!open || !day) {
    return (
      <section className={`${surface.card} flex flex-col gap-4 p-5 md:flex-row md:items-center`} data-your-day="unknown">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-gray-500 dark:text-gray-400">Staff check-in</p>
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">Check in at school</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">Your times can't be shown right now. The check-in page still works.</p>
        </div>
        <button type="button" onClick={() => void go()} className={`h-12 rounded-full px-8 text-base font-semibold md:w-52 ${accent.solid} ${accent.focus}`}>Check in</button>
      </section>
    );
  }

  const v = liveView(day);
  const tone = TONE[v.tone];
  const share = Math.max(0, Math.min(1, v.ring.share));
  const todayShare = day.inAt != null && day.start != null && day.end != null ? Math.min(1, ((day.outAt ?? day.now) - day.inAt) / Math.max(1, day.end - day.start)) : 0;
  const onCta = () => {
    if (v.cta.action === "forgot") window.dispatchEvent(new Event(FORGOT_OPEN_EVENT));
    else if (v.cta.action === "in" || v.cta.action === "out") void go(v.cta.action);
    else if (v.cta.action === "open") void go();
  };
  const ctaClass = v.cta.action == null
    ? "border border-dashed border-gray-300 text-gray-500 dark:border-gray-600 dark:text-gray-400 cursor-default"
    : v.cta.primary
      ? accent.solid
      : "border border-gray-200 bg-white text-gray-900 hover:bg-gray-50 dark:border-gray-700/60 dark:bg-gray-800/60 dark:text-white dark:hover:bg-gray-800";

  return (
    <section className={`rounded-[26px] border p-5 transition-colors duration-500 sm:p-7 ${tone.card}`} aria-labelledby="your-day-title" data-your-day={day.kind}>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:gap-7">
        <div className="flex min-w-0 flex-1 items-center gap-5 sm:gap-7">
          {/* ring with the main live counter */}
          <div className="relative h-[104px] w-[104px] flex-shrink-0 sm:h-[132px] sm:w-[132px]" aria-hidden>
            <svg viewBox="0 0 132 132" className="h-full w-full">
              <circle cx="66" cy="66" r={R} fill="none" strokeWidth="10" className="stroke-gray-200 dark:stroke-gray-800" />
              {share > 0 && (
                <circle cx="66" cy="66" r={R} fill="none" stroke={tone.ring} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(RING * share).toFixed(1)} ${RING.toFixed(1)}`} transform="rotate(-90 66 66)" style={{ transition: "stroke-dasharray 1s linear" }} />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[10px] uppercase tracking-[0.06em] text-gray-500 dark:text-gray-400">{v.ring.top}</span>
              <span className="text-xl font-extrabold tabular-nums text-gray-900 dark:text-white sm:text-2xl">{v.ring.main}</span>
              <span className="text-[11px] text-gray-500 dark:text-gray-400">{v.ring.sub}</span>
            </div>
          </div>

          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-white/70 px-2.5 text-xs font-semibold text-gray-800 ring-1 ring-gray-200 dark:bg-gray-800/70 dark:text-gray-100 dark:ring-0">
                <span className={`h-[7px] w-[7px] rounded-full motion-safe:animate-pulse ${tone.chipDot}`} aria-hidden />
                {v.chip}
              </span>
              {day.startLabel && day.endLabel && (
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  Your hours today {day.startLabel} – {day.endLabel} · {day.ownHours ? "from your calendar" : "school hours"}
                </span>
              )}
            </div>
            <h2 id="your-day-title" className="text-xl font-extrabold tabular-nums tracking-tight text-gray-900 dark:text-white sm:text-[26px]">
              {v.title}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 sm:text-[15px]">{v.sub}</p>
            {v.clocks.length > 0 && (
              <div className="flex flex-wrap gap-2.5 pt-1" aria-live="off">
                {v.clocks.map((c) => (
                  <div key={c.label} className="min-w-[150px] rounded-2xl bg-white/80 px-3.5 py-2.5 ring-1 ring-gray-200 dark:bg-[#15171c] dark:ring-0">
                    <div className="text-[11px] text-gray-500 dark:text-gray-400">{c.label}</div>
                    <div className={`text-lg font-bold tabular-nums sm:text-xl ${c.strong ? (v.tone === "late" ? "text-red-600 dark:text-red-300" : v.tone === "out" ? "text-blue-600 dark:text-blue-300" : "text-emerald-600 dark:text-emerald-300") : "text-gray-900 dark:text-white"}`}>
                      {c.value}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col items-stretch gap-1.5 lg:w-56">
          <button type="button" onClick={onCta} disabled={v.cta.action == null} className={`h-[52px] rounded-full px-6 text-base font-bold tabular-nums transition-colors ${accent.focus} ${ctaClass}`} data-clock-cta={v.cta.action ?? "none"}>
            {v.cta.label}
          </button>
          {v.hint && <span className="text-center text-xs text-gray-500 dark:text-gray-400">{v.hint}</span>}
          <button type="button" onClick={() => setPhone((p) => !p)} aria-expanded={phone} className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full text-xs ${accent.text} hover:bg-blue-50 dark:hover:bg-blue-500/10 ${accent.focus}`}>
            <Smartphone className="h-3.5 w-3.5" aria-hidden />
            Open on my phone
          </button>
        </div>
      </div>

      {/* the day as a track, and the week */}
      <div className="mt-6 flex flex-col gap-5 md:flex-row md:items-end">
        <div className="min-w-0 flex-1" aria-hidden>
          <div className="relative h-2.5 rounded-full bg-gray-200 dark:bg-[#15171c]">
            {day.opens != null && day.start != null && <div className="absolute inset-y-0 rounded-full bg-blue-100 dark:bg-[#172554]" style={{ left: pos(day.opens), width: width(day.opens, day.start) }} />}
            {day.start != null && day.end != null && <div className="absolute inset-y-0 rounded-full bg-blue-300 dark:bg-[#1e40af]" style={{ left: pos(day.start), width: width(day.start, day.end) }} />}
            {day.inAt != null && day.start != null && day.end != null && (
              <div className="absolute inset-y-0 rounded-full bg-emerald-500" style={{ left: pos(Math.max(day.inAt, DAY_FROM)), width: width(day.inAt, Math.min(day.outAt ?? day.now, day.end)) }} />
            )}
            {day.inAt != null && <div className="absolute -top-[5px] h-5 w-5 -translate-x-1/2 rounded-full border-[3px] border-white bg-emerald-500 dark:border-[#0d0e11]" style={{ left: pos(day.inAt) }} />}
            <div className="absolute -top-2 h-[26px] w-0.5 -translate-x-1/2 bg-gray-900 dark:bg-white" style={{ left: pos(day.now) }} />
          </div>
          <div className="relative mt-2 h-4 whitespace-nowrap text-[11px] text-gray-500 dark:text-gray-400">
            {day.opens != null && (day.start == null || day.start - day.opens >= 45) && <span className="absolute" style={{ left: pos(day.opens) }}>{hhmm(day.opens)} opens</span>}
            {day.start != null && <span className="absolute -translate-x-1/2" style={{ left: pos(day.start) }}>{hhmm(day.start)} start</span>}
            {day.end != null && <span className="absolute -translate-x-1/2" style={{ left: pos(Math.min(day.end, DAY_TO - 60)) }}>{hhmm(day.end)} end</span>}
            {(day.end == null || day.end < DAY_TO - 120) && <span className="absolute right-0">22:00</span>}
          </div>
        </div>
        {open.week.length > 0 && (
          <ol className="flex gap-2" aria-label="Your week">
            {open.week.map((d) => {
              const f = weekFill(d, todayShare, tone.ring);
              return (
                <li key={d.date} className="flex flex-col items-center gap-1" title={f.title}>
                  <svg viewBox="0 0 30 30" className="h-7 w-7" aria-hidden>
                    <circle cx="15" cy="15" r="12" fill="none" strokeWidth="4" className="stroke-gray-200 dark:stroke-gray-800" />
                    {f.share > 0 && <circle cx="15" cy="15" r="12" fill="none" stroke={f.color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(WEEK_RING * f.share).toFixed(1)} ${WEEK_RING.toFixed(1)}`} transform="rotate(-90 15 15)" />}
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
      </div>

      {(open.streak >= 2 || open.month.workDays > 0) && (
        <div className="mt-4 flex flex-wrap gap-1.5">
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

      {open.missedOut && (
        <div className="mt-4 flex flex-col gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100 sm:flex-row sm:items-center">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" aria-hidden />
          <span className="flex-1">
            You did not check out on {new Date(`${open.missedOut.date}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" })}. Say when you left so the day counts.
          </span>
          <button type="button" onClick={() => void go()} className={`self-start rounded-full border border-amber-300 px-3 py-1 text-xs font-semibold hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900/40 ${accent.focus}`}>Fix it</button>
        </div>
      )}
      {!open.missedOut && !open.device.registered && !open.device.pending && (
        <p className="mt-4 rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-800/50 dark:text-gray-300">
          First time? The check-in page asks you to sign in with your Google account once. After that, one tap checks you in or out at school.
        </p>
      )}
      {!open.missedOut && open.device.registered && !open.reminders && open.remindMinutes > 0 && (
        <div className="mt-4 flex items-center gap-2 rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
          <BellRing className="h-4 w-4 flex-shrink-0" aria-hidden />
          <span className="flex-1">Never forget: get a reminder on your phone {open.remindMinutes} minutes before your day starts and ends.</span>
          <button type="button" onClick={() => void go()} className={`rounded-full bg-blue-600 px-3 py-1 font-semibold text-white hover:bg-blue-700 ${accent.focus}`}>Turn on</button>
        </div>
      )}

      {phone && (
        <div className="mt-4 flex flex-col items-start gap-4 rounded-2xl border border-blue-100 bg-blue-50/50 p-4 dark:border-blue-500/20 dark:bg-blue-500/5 sm:flex-row sm:items-center">
          <div className="w-32 flex-shrink-0 rounded-xl bg-white p-1.5" role="img" aria-label="QR code of your check-in page" dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="flex-1 space-y-1.5">
            <p className="text-sm font-semibold text-gray-900 dark:text-white">Scan with your phone</p>
            <p className="text-xs text-gray-600 dark:text-gray-300">It opens your school's check-in page. Your phone still signs in as you, so a photo of this code checks nobody else in.</p>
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
