/**
 * Staff check-in in Amashuri: the rules behind the top-bar button, the Home
 * "Your day" card and the reminders. Pure, so they are tested on their own.
 *
 * The check-in itself happens on the school's check-in page in Tendo
 * (/c/<school>), which checks the device, the location and the zone. This only
 * decides what to show and when to remind, from Tendo's read-only answer
 * (GET /home/clock -> Tendo /api/integration/clock-today).
 */

export interface ClockDay {
  date: string;
  isToday: boolean;
  future: boolean;
  start: string | null;
  end: string | null;
  checkIn: string | null;
  checkOut: string | null;
  status: string | null;
}

export interface ClockSchool {
  name: string;
  slug: string;
}

export interface OpenClock {
  eligible: true;
  open: true;
  school: ClockSchool;
  link: string;
  serverNow: string;
  schoolDate: string;
  timezone: string;
  next: "check_in" | "check_out" | "done" | "closed";
  dayOff: boolean;
  opensAt: string | null;
  checkoutOpensAt: string | null;
  start: string;
  end: string;
  today: {
    checkIn: string | null; checkOut: string | null; status: string | null; outStatus: string | null; minutesAtSchool: number;
    checkInAt?: string | null; checkOutAt?: string | null; outClaim?: string | null;
  } | null;
  /** today's hours are the person's own (their calendar), not the school's */
  ownHours?: boolean;
  week: ClockDay[];
  missedOut: { date: string; checkIn: string | null } | null;
  nextDay: { date: string; start: string | null } | null;
  device: { registered: boolean; pending: boolean; formFactor: string | null };
  reminders: boolean;
  remindMinutes: number;
  streak: number;
  month: { workDays: number; worked: number; late: number; absent: number };
}

export type StaffClock =
  | { eligible: false }
  | { eligible: true; open: false; school: ClockSchool; link: string }
  | OpenClock;

export interface ClockAnswer {
  status: "ok" | "unavailable" | "unauthorized";
  clock?: StaffClock;
}

/** What the button and the card show. `hidden` = nothing at all. */
export type ClockMoment =
  | { kind: "hidden" }
  /** state unknown (Tendo did not answer) but the school is known: a plain "Check in" */
  | { kind: "unknown"; link: string }
  | { kind: "before_open"; opensAt: string; start: string | null }
  | { kind: "not_in"; start: string | null }
  | { kind: "late"; start: string; minutesLate: number }
  | { kind: "in"; checkIn: string; end: string | null; minutesAtSchool: number; checkoutOpensAt: string | null; overtime: boolean }
  | { kind: "done"; checkIn: string; checkOut: string; minutesAtSchool: number };

export const toMinutes = (hhmm: string | null | undefined): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Minutes after midnight in the school's time zone (the device clock may be wrong: `skewMs` corrects it). */
export function schoolMinutesNow(timezone: string, nowMs: number): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone || undefined, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(nowMs));
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return h * 60 + m;
  } catch {
    const d = new Date(nowMs);
    return d.getHours() * 60 + d.getMinutes();
  }
}

/** The moment of the day, from Tendo's answer and the school-local time now. */
export function clockMoment(answer: ClockAnswer | null, nowMin: number, fallbackLink: string | null = null): ClockMoment {
  const clock = answer?.clock;
  if (!answer || answer.status !== "ok" || !clock) {
    // Never a wrong state: when Tendo cannot answer (unreachable, or it did not take the
    // session), staff still get a plain "Check in" to their school's page; the page itself
    // decides who may check in.
    return answer && answer.status !== "ok" && fallbackLink ? { kind: "unknown", link: fallbackLink } : { kind: "hidden" };
  }
  if (!clock.eligible || !clock.open) return { kind: "hidden" };
  const start = clock.start || null;
  const t = clock.today;
  if (clock.next === "check_out" && t?.checkIn) {
    const end = toMinutes(clock.end);
    return { kind: "in", checkIn: t.checkIn, end: clock.end || null, minutesAtSchool: t.minutesAtSchool, checkoutOpensAt: clock.checkoutOpensAt, overtime: end != null && nowMin >= end };
  }
  if (clock.next === "done" && t?.checkIn && t.checkOut) {
    return { kind: "done", checkIn: t.checkIn, checkOut: t.checkOut, minutesAtSchool: t.minutesAtSchool };
  }
  if (clock.dayOff) return { kind: "hidden" };
  if (clock.next === "closed") {
    const opens = toMinutes(clock.opensAt);
    return opens != null && nowMin < opens && clock.opensAt ? { kind: "before_open", opensAt: clock.opensAt, start } : { kind: "hidden" };
  }
  if (clock.next === "check_in") {
    const s = toMinutes(start);
    if (s != null && start && nowMin > s) return { kind: "late", start, minutesLate: nowMin - s };
    return { kind: "not_in", start };
  }
  return { kind: "hidden" };
}

/** "8 h 23 min", "45 min" */
export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** "12 min late", "1 h 5 min late" */
export const lateText = (minutes: number) => `${durationText(minutes)} late`;

/** Share of the expected day spent at school (0..1) for the ring. */
export function dayShare(clock: StaffClock | undefined, moment: ClockMoment): number {
  if (!clock || !clock.eligible || !clock.open) return 0;
  const s = toMinutes(clock.start);
  const e = toMinutes(clock.end);
  const planned = s != null && e != null && e > s ? e - s : 8 * 60;
  if (moment.kind === "in" || moment.kind === "done") return Math.min(1, moment.minutesAtSchool / planned);
  return 0;
}

// ---------------------------------------------------------------------------
// Reminders: once a day each, while Amashuri is open
// ---------------------------------------------------------------------------

export type NudgeKind = "in_soon" | "in_late" | "out_due" | "missed_out";

export interface Nudge {
  kind: NudgeKind;
  /** shown once per school day and person */
  key: string;
  tone: "info" | "warning";
  title: string;
  body: string;
  action: "in" | "out" | "open";
}

/** Minutes before the start of the day the first reminder shows. */
export const SOON_MIN = 15;
/** Minutes after the start of the day before "you have not checked in" shows. */
export const LATE_GRACE_MIN = 5;
/** While late (or past the end of the day and still in), the reminder comes back this often. */
export const REPEAT_MIN = 30;

const shortDate = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
};

/** The reminders due now (the caller drops the ones already shown today). */
export function dueNudges(answer: ClockAnswer | null, nowMin: number): Nudge[] {
  const clock = answer?.status === "ok" ? answer.clock : undefined;
  if (!clock || !clock.eligible || !clock.open) return [];
  const day = clock.schoolDate;
  const out: Nudge[] = [];
  const moment = clockMoment(answer, nowMin);
  const start = toMinutes(clock.start);
  if (moment.kind === "not_in" && start != null && nowMin >= start - SOON_MIN) {
    out.push({ kind: "in_soon", key: `${day}:in_soon`, tone: "info", title: `Your day starts at ${clock.start}`, body: "Check in when you arrive at school.", action: "in" });
  }
  if (moment.kind === "late" && moment.minutesLate >= LATE_GRACE_MIN) {
    out.push({ kind: "in_late", key: `${day}:in_late:${Math.floor((moment.minutesLate - LATE_GRACE_MIN) / REPEAT_MIN)}`, tone: "warning", title: "You have not checked in yet", body: `Your day started at ${clock.start}. Check in now so today is not counted as absent.`, action: "in" });
  }
  const end = toMinutes(clock.end);
  if (moment.kind === "in" && moment.overtime && !moment.checkoutOpensAt) {
    out.push({ kind: "out_due", key: `${day}:out_due:${end != null ? Math.floor((nowMin - end) / REPEAT_MIN) : 0}`, tone: "info", title: `Your day ended at ${clock.end}`, body: "Remember to check out before you leave.", action: "out" });
  }
  if (clock.missedOut) {
    out.push({ kind: "missed_out", key: `${day}:missed_out:${clock.missedOut.date}`, tone: "warning", title: "You forgot to check out", body: `${shortDate(clock.missedOut.date)}: say when you left, on the check-in page.`, action: "open" });
  }
  return out;
}

/** The encouraging line after a saved tap (reported back by the check-in page). */
export function savedMessage(report: { action: "check_in" | "check_out"; at: string; status: string }, clock: StaffClock | undefined): string {
  if (report.action === "check_in") {
    const onTime = report.status !== "late";
    const streak = clock && clock.eligible && clock.open ? clock.streak : 0;
    if (!onTime) return `Checked in at ${report.at}. Thanks for checking in. Tomorrow is a fresh start.`;
    return streak >= 2 ? `Checked in at ${report.at}, on time. ${streak} days on time in a row!` : `Checked in at ${report.at}, on time. Have a good day!`;
  }
  const minutes = clock && clock.eligible && clock.open ? clock.today?.minutesAtSchool ?? null : null;
  return minutes ? `Checked out at ${report.at}. ${durationText(minutes)} at school today. See you next time!` : `Checked out at ${report.at}. See you next time!`;
}

// ---------------------------------------------------------------------------
// The school remembered on this device (the sign-in page's one-tap check-in)
// ---------------------------------------------------------------------------

export interface RememberedSchool {
  slug: string;
  name: string;
  logoUrl?: string | null;
}

export const REMEMBER_KEY = "amashuri.checkin.school";
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function readRememberedSchool(store: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage): RememberedSchool | null {
  try {
    const v = JSON.parse(store?.getItem(REMEMBER_KEY) || "null");
    return v && typeof v.slug === "string" && SLUG.test(v.slug) && typeof v.name === "string"
      ? { slug: v.slug, name: v.name.slice(0, 200), logoUrl: typeof v.logoUrl === "string" ? v.logoUrl : null }
      : null;
  } catch {
    return null;
  }
}

export function rememberSchool(school: RememberedSchool | null, store: Pick<Storage, "setItem" | "removeItem"> | null = typeof localStorage === "undefined" ? null : localStorage): void {
  try {
    if (!school) store?.removeItem(REMEMBER_KEY);
    else if (SLUG.test(school.slug)) store?.setItem(REMEMBER_KEY, JSON.stringify({ slug: school.slug, name: school.name, logoUrl: school.logoUrl ?? null }));
  } catch {
    /* private mode / full storage: nothing remembered */
  }
}

/** The check-in page of a school, with what Amashuri asks it to do. */
export function checkInUrl(base: string, action?: "in" | "out"): string {
  const url = new URL(base);
  if (action) {
    url.searchParams.set("do", action);
    url.searchParams.set("from", "amashuri");
  }
  return url.toString();
}

/** The check-in page for a slug (signed out: the school picked on the sign-in page). */
export const schoolCheckInUrl = (tendoOrigin: string, slug: string) => `${tendoOrigin.replace(/\/+$/, "")}/c/${encodeURIComponent(slug)}`;
