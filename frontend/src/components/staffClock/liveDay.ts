/**
 * The live check-in day (prototype "Live card v2"): what the Home card, the
 * top-bar button and the warning show, to the second. Pure: everything comes
 * from Tendo's clock-today answer and "now" in the school's time zone.
 *
 * Times are the person's OWN hours (their calendar in Tendo), falling back to the
 * school's hours; `ownHours` says which.
 *
 *   closed    before opening time
 *   ready     open, more than 30 min before the start
 *   soon      the last 30 min before the start (warning + countdown)
 *   late      start passed, not in: "late by" counting up, "counted absent in" counting down
 *   absent    the day ended with no check-in
 *   locked    checked in, check-out not allowed yet (shortest day)
 *   in        checked in, day running ("day ends in")
 *   overtime  end passed, still in: "time to check out", extra time counting up
 *   forgot    5 h after the end, still in: "did you forget to check out?"
 *   claimed   a check-out time was sent, the office confirms it
 *   done      checked out
 */
import { toMinutes, type OpenClock, type StaffClock } from "./clockModel";

export type LiveKind = "closed" | "ready" | "soon" | "late" | "absent" | "locked" | "in" | "overtime" | "forgot" | "claimed" | "done";

/** The warning before the start of the day. */
export const SOON_WINDOW_MIN = 30;
/** After the end of the day, still checked in this long: "did you forget to check out?". */
export const FORGOT_AFTER_MIN = 5 * 60;
/** "Get ready to check out" this long before the end. */
export const ENDING_MIN = 30;

export interface LiveDay {
  kind: LiveKind;
  /** school-local minutes after midnight, with seconds as a fraction */
  now: number;
  opens: number | null;
  start: number | null;
  end: number | null;
  inAt: number | null;
  outAt: number | null;
  /** check-out allowed from (shortest day), null = now */
  outFrom: number | null;
  startLabel: string | null;
  endLabel: string | null;
  ownHours: boolean;
  /** end of the day within ENDING_MIN (still in) */
  endingSoon: boolean;
  claim: string | null;
}

/** School-local minutes (with seconds) of a moment. */
export function localMinutes(timezone: string, ms: number): number {
  try {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: timezone || undefined, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
    return n("hour") * 60 + n("minute") + n("second") / 60;
  } catch {
    const d = new Date(ms);
    return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  }
}

export function liveDay(clock: StaffClock | undefined, nowMs: number): LiveDay | null {
  if (!clock || !clock.eligible || !clock.open) return null;
  const c = clock as OpenClock;
  const now = localMinutes(c.timezone, nowMs);
  const start = toMinutes(c.start);
  const end = toMinutes(c.end);
  const opens = toMinutes(c.opensAt);
  const t = c.today;
  const at = (iso: string | null | undefined, label: string | null | undefined) => {
    if (iso && Number.isFinite(Date.parse(iso))) return localMinutes(c.timezone, Date.parse(iso));
    return toMinutes(label ?? null);
  };
  const inAt = t ? at(t.checkInAt, t.checkIn) : null;
  const outAt = t ? at(t.checkOutAt, t.checkOut) : null;
  const outFrom = toMinutes(c.checkoutOpensAt);
  const base = {
    now, opens, start, end, inAt, outAt, outFrom,
    startLabel: c.start || null, endLabel: c.end || null, ownHours: !!c.ownHours,
    endingSoon: false, claim: t?.outClaim ?? null,
  };

  let kind: LiveKind;
  if (inAt != null && outAt != null) kind = "done";
  else if (inAt != null) {
    if (t?.outClaim) kind = "claimed";
    else if (end != null && now >= end + FORGOT_AFTER_MIN) kind = "forgot";
    else if (end != null && now >= end) kind = "overtime";
    else if (outFrom != null && now < outFrom) kind = "locked";
    else kind = "in";
  } else if (c.dayOff) return null;
  else if (c.next === "closed" && (opens == null || now < opens)) kind = "closed";
  else if (end != null && now >= end) kind = "absent";
  else if (start != null && now >= start) kind = "late";
  else if (start != null && now >= start - SOON_WINDOW_MIN) kind = "soon";
  else kind = "ready";

  return { ...base, kind, endingSoon: kind === "in" && end != null && end - now <= ENDING_MIN };
}

const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
/** 01:02:03 */
export const hms = (minutes: number) => {
  const s = Math.max(0, Math.round(minutes * 60));
  return `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}`;
};
/** 12:34 under an hour, 01:02:03 above */
export const clockText = (minutes: number) => {
  const s = Math.max(0, Math.round(minutes * 60));
  return s >= 3600 ? hms(minutes) : `${pad(s / 60)}:${pad(s % 60)}`;
};
/** 07:42 from minutes after midnight */
export const hhmm = (minutes: number) => `${pad(Math.floor(minutes) / 60)}:${pad(Math.floor(minutes) % 60)}`;

export type LiveTone = "calm" | "soon" | "late" | "in" | "out";

export interface LiveView {
  tone: LiveTone;
  chip: string;
  title: string;
  sub: string;
  ring: { top: string; main: string; sub: string; share: number };
  clocks: Array<{ label: string; value: string; strong?: boolean }>;
  cta: { label: string; action: "in" | "out" | "open" | "forgot" | null; primary: boolean };
  hint: string;
  /** top-bar button text (desktop) */
  bar: string;
  /** what the floating warning says, when one should show */
  alert: { title: string; body: string; action: "in" | "out" } | null;
}

/** Texts, counters and tone of a live day (pure; the components only paint it). */
export function liveView(d: LiveDay): LiveView {
  const S = d.start ?? 0;
  const E = d.end ?? 0;
  const span = Math.max(1, E - S);
  const sinceIn = d.inAt != null ? d.now - d.inAt : 0;
  const startL = d.startLabel ?? "";
  const endL = d.endLabel ?? "";
  switch (d.kind) {
    case "closed":
      return {
        tone: "calm", chip: "Not open yet", title: `Check-in opens at ${d.opens != null ? hhmm(d.opens) : "—"}`,
        sub: "Enjoy your morning. We'll remind you before your day starts.",
        ring: { top: "opens in", main: d.opens != null ? clockText(d.opens - d.now) : "—", sub: d.opens != null ? `at ${hhmm(d.opens)}` : "", share: 0 },
        clocks: [], cta: { label: d.opens != null ? `Opens ${hhmm(d.opens)}` : "Not open yet", action: null, primary: false }, hint: "Nothing to do yet",
        bar: d.opens != null ? `Check-in from ${hhmm(d.opens)}` : "Check-in closed", alert: null,
      };
    case "ready":
      return {
        tone: "calm", chip: "Open", title: "Check in when you arrive", sub: startL ? `Check-in is open. Your day starts at ${startL}.` : "Check-in is open.",
        ring: { top: "starts in", main: d.start != null ? clockText(S - d.now) : "—", sub: startL ? `at ${startL}` : "", share: d.opens != null && d.start != null ? (d.now - d.opens) / Math.max(1, S - d.opens) : 0 },
        clocks: [], cta: { label: "Check in", action: "in", primary: true }, hint: "Only works on the school grounds",
        bar: "Check in", alert: null,
      };
    case "soon":
      return {
        tone: "soon", chip: "Starting soon", title: `Your day starts in ${clockText(S - d.now)}`, sub: "You are in the last 30 minutes. Check in as soon as you arrive.",
        ring: { top: "starts in", main: clockText(S - d.now), sub: `at ${startL}`, share: (S - d.now) / SOON_WINDOW_MIN },
        clocks: [], cta: { label: "Check in now", action: "in", primary: true }, hint: `On time until ${startL}`,
        bar: `Check in · ${clockText(S - d.now)}`,
        alert: { title: `Your day starts in ${clockText(S - d.now)}`, body: `${d.ownHours ? "From your own calendar" : "School hours"} (${startL}). Check in as soon as you arrive.`, action: "in" },
      };
    case "late":
      return {
        tone: "late", chip: "Late", title: `You are late by ${clockText(d.now - S)}`, sub: `Check in now. A check-in still counts for today until ${endL}.`,
        ring: { top: "late by", main: clockText(d.now - S), sub: `since ${startL}`, share: (d.now - S) / span },
        clocks: [{ label: "Late by", value: hms(d.now - S), strong: true }, { label: "Counted absent in", value: hms(E - d.now) }],
        cta: { label: "Check in now", action: "in", primary: true }, hint: "Marked late, not absent",
        bar: `Check in · late ${clockText(d.now - S)}`,
        alert: { title: "You are late — check in now", body: `Late by ${clockText(d.now - S)}. A check-in still counts for ${hms(E - d.now)}.`, action: "in" },
      };
    case "absent":
      return {
        tone: "late", chip: "Missed", title: "No check-in today", sub: `Your day ended at ${endL} without a check-in, so it shows as absent. If you were at school, tell the office.`,
        ring: { top: "today", main: "—", sub: "absent", share: 0 },
        clocks: [], cta: { label: "Open check-in page", action: "open", primary: false }, hint: "The office can correct it",
        bar: "Missed today", alert: null,
      };
    case "locked":
      return {
        tone: "in", chip: "At school", title: `Checked in at ${d.inAt != null ? hhmm(d.inAt) : ""}`, sub: "Have a great day. Check-out opens after your shortest day.",
        ring: { top: "at school", main: hms(sinceIn), sub: `of ${Math.round(span / 60)} h`, share: sinceIn / span },
        clocks: [{ label: "At school", value: hms(sinceIn), strong: true }, { label: "Your day ends in", value: hms(E - d.now) }],
        cta: { label: `Check-out in ${clockText((d.outFrom ?? d.now) - d.now)}`, action: null, primary: false }, hint: "Too soon to check out",
        bar: `In · ${hms(sinceIn)}`, alert: null,
      };
    case "in":
      return {
        tone: d.endingSoon ? "soon" : "in", chip: "At school", title: `Checked in at ${d.inAt != null ? hhmm(d.inAt) : ""}`,
        sub: d.endingSoon ? `Your day ends in ${clockText(E - d.now)}. Get ready to check out.` : "Have a great day.",
        ring: { top: "at school", main: hms(sinceIn), sub: `of ${Math.round(span / 60)} h`, share: sinceIn / span },
        clocks: [{ label: "At school", value: hms(sinceIn), strong: true }, { label: "Your day ends in", value: hms(E - d.now) }],
        cta: { label: "Check out", action: "out", primary: false }, hint: d.endingSoon ? `Ends at ${endL}` : "Leaving early? Check out anyway",
        bar: `In · ${hms(sinceIn)} · Check out`, alert: null,
      };
    case "overtime":
      return {
        tone: "out", chip: "Day ended", title: "Time to check out", sub: `Your day ended at ${endL}. Check out before you leave so your hours count.`,
        ring: { top: "extra time", main: clockText(d.now - E), sub: `after ${endL}`, share: 1 },
        clocks: [{ label: "Extra time", value: hms(d.now - E), strong: true }, { label: "At school today", value: hms(sinceIn) }],
        cta: { label: "Check out", action: "out", primary: true }, hint: "We ask again in 5 h if you are still in",
        bar: `Check out · +${clockText(d.now - E)}`,
        alert: { title: "Your day ended — check out", body: `Extra time ${clockText(d.now - E)}. Check out before you leave.`, action: "out" },
      };
    case "forgot":
      return {
        tone: "soon", chip: "Still checked in?", title: "Did you forget to check out?", sub: `It has been ${clockText(d.now - E)} since your day ended at ${endL}.`,
        ring: { top: "extra time", main: clockText(d.now - E), sub: `after ${endL}`, share: 1 },
        clocks: [], cta: { label: "I left at…", action: "forgot", primary: true }, hint: "The office confirms the time",
        bar: "Forgot to check out?", alert: null,
      };
    case "claimed":
      return {
        tone: "calm", chip: "Sent to the office", title: `You said you left at ${d.claim}`, sub: "The office confirms the time. Nothing else to do.",
        ring: { top: "today", main: d.inAt != null && d.claim ? hms((toMinutes(d.claim) ?? d.inAt) - d.inAt).slice(0, 5) : "—", sub: "hours", share: 1 },
        clocks: [], cta: { label: "My calendar", action: "open", primary: false }, hint: "Waiting for the office",
        bar: `Left ${d.claim} · waiting`, alert: null,
      };
    default: {
      const worked = d.inAt != null && d.outAt != null ? d.outAt - d.inAt : 0;
      return {
        tone: "calm", chip: "Done", title: "Done for today",
        sub: `${d.inAt != null ? hhmm(d.inAt) : ""} – ${d.outAt != null ? hhmm(d.outAt) : ""} · ${hms(worked)} at school. See you next time!`,
        ring: { top: "today", main: hms(worked).slice(0, 5), sub: "hours", share: worked / span },
        clocks: [], cta: { label: "My calendar", action: "open", primary: false }, hint: "",
        bar: `${d.inAt != null ? hhmm(d.inAt) : ""} – ${d.outAt != null ? hhmm(d.outAt) : ""}`, alert: null,
      };
    }
  }
}
