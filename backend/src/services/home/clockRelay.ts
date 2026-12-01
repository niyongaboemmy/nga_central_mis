import { tenantHeaders } from "../../tenancy/claims";
import logger from "../../utils/logger";
import { configuredApps, safeUrl } from "./apps";

/**
 * GET /home/clock -- "my staff check-in today" for the top-bar button and the
 * Home "Your day" card. Tendo owns the check-in (its page checks the device,
 * the location and the zone); this only relays its read-only answer
 * (GET /api/integration/clock-today) with the user's own token, cleaned.
 * Tendo decides who is staff (STAFF_ATTENDANCE_CLOCK); students and parents
 * get { eligible: false } and the frontend shows nothing.
 */
export type ClockRelayStatus = "ok" | "unavailable" | "unauthorized";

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

export type StaffClock =
  | { eligible: false }
  | { eligible: true; open: false; school: { name: string; slug: string }; link: string }
  | {
      eligible: true;
      open: true;
      school: { name: string; slug: string };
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
      today: { checkIn: string | null; checkOut: string | null; status: string | null; outStatus: string | null; minutesAtSchool: number; checkInAt: string | null; checkOutAt: string | null; outClaim: string | null } | null;
      ownHours: boolean;
      week: ClockDay[];
      missedOut: { date: string; checkIn: string | null } | null;
      nextDay: { date: string; start: string | null } | null;
      device: { registered: boolean; pending: boolean; formFactor: string | null };
      reminders: boolean;
      remindMinutes: number;
      streak: number;
      month: { workDays: number; worked: number; late: number; absent: number };
    };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const NEXT = new Set(["check_in", "check_out", "done", "closed"]);
const isoTime = (v: unknown): string | null => (typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);
const time = (v: unknown): string | null => (typeof v === "string" && TIME.test(v) ? v : null);
const date = (v: unknown): string | null => (typeof v === "string" && DATE.test(v) ? v : null);
const int = (v: unknown, max = 100_000): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0);
const bool = (v: unknown): boolean => v === true;

/** Validate and clamp Tendo's answer; anything malformed becomes null (the button then hides). */
export function sanitiseClock(raw: any): StaffClock | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw.eligible !== true) return { eligible: false };
  const slug = typeof raw.school?.slug === "string" && SLUG.test(raw.school.slug) ? raw.school.slug : null;
  const link = safeUrl(raw.link);
  if (!slug || !link) return null;
  const school = { slug, name: str(raw.school?.name, 200) ?? slug };
  if (raw.open !== true) return { eligible: true, open: false, school, link };
  if (!NEXT.has(raw.next)) return null;
  const t = raw.today;
  return {
    eligible: true,
    open: true,
    school,
    link,
    serverNow: str(raw.serverNow, 40) ?? new Date().toISOString(),
    schoolDate: date(raw.schoolDate) ?? "",
    timezone: str(raw.timezone, 64) ?? "",
    next: raw.next,
    dayOff: bool(raw.dayOff),
    opensAt: time(raw.opensAt),
    checkoutOpensAt: time(raw.checkoutOpensAt),
    start: time(raw.start) ?? "",
    end: time(raw.end) ?? "",
    today:
      t && typeof t === "object"
        ? { checkIn: time(t.checkIn), checkOut: time(t.checkOut), status: str(t.status, 20), outStatus: str(t.outStatus, 20), minutesAtSchool: int(t.minutesAtSchool, 24 * 60), checkInAt: isoTime(t.checkInAt), checkOutAt: isoTime(t.checkOutAt), outClaim: time(t.outClaim) }
        : null,
    ownHours: bool(raw.ownHours),
    week: (Array.isArray(raw.week) ? raw.week : []).slice(0, 7).flatMap((d: any) => {
      const day = date(d?.date);
      return day
        ? [{ date: day, isToday: bool(d.isToday), future: bool(d.future), start: time(d.start), end: time(d.end), checkIn: time(d.checkIn), checkOut: time(d.checkOut), status: str(d.status, 20) }]
        : [];
    }),
    missedOut: date(raw.missedOut?.date) ? { date: raw.missedOut.date, checkIn: time(raw.missedOut.checkIn) } : null,
    nextDay: date(raw.nextDay?.date) ? { date: raw.nextDay.date, start: time(raw.nextDay.start) } : null,
    device: { registered: bool(raw.device?.registered), pending: bool(raw.device?.pending), formFactor: str(raw.device?.formFactor, 20) },
    reminders: bool(raw.reminders),
    remindMinutes: int(raw.remindMinutes, 240),
    streak: int(raw.streak, 366),
    month: { workDays: int(raw.month?.workDays, 31), worked: int(raw.month?.worked, 31), late: int(raw.month?.late, 31), absent: int(raw.month?.absent, 31) },
  };
}

const timeoutMs = () => Number(process.env.HOME_CLOCK_TIMEOUT_MS) || 6000;

/** Relay Tendo's clock-today for the user, with their own MIS token. Never throws. */
export async function fetchStaffClock(misToken: string): Promise<{ status: ClockRelayStatus; clock?: StaffClock; reason?: string }> {
  const app = configuredApps().find((a) => a.source === "attendance");
  if (!app) return { status: "unavailable", reason: "Tendo is not connected (HOME_APP_ATTENDANCE_URL)" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  try {
    const res = await fetch(`${app.apiBaseUrl}/api/integration/clock-today`, {
      headers: { Authorization: `Bearer ${misToken}`, ...tenantHeaders() },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) return { status: "unauthorized", reason: `Tendo answered ${res.status}` };
    if (!res.ok) return { status: "unavailable", reason: `Tendo answered ${res.status}` };
    const json: any = await res.json().catch(() => null);
    const clock = sanitiseClock(json?.data);
    return clock ? { status: "ok", clock } : { status: "unavailable", reason: "Tendo sent an unexpected answer" };
  } catch (error) {
    const reason = (error as any)?.name === "AbortError" ? "timeout" : String((error as Error)?.message ?? error).slice(0, 120);
    logger.warn("Staff clock relay failed", { reason });
    return { status: "unavailable", reason: reason === "timeout" ? "Tendo took too long to answer" : "Tendo could not be reached" };
  } finally {
    clearTimeout(timer);
  }
}
