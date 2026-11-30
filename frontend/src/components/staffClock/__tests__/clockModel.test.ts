import { describe, expect, it } from "vitest";
import {
  checkInUrl,
  clockMoment,
  dayShare,
  dueNudges,
  durationText,
  readRememberedSchool,
  rememberSchool,
  savedMessage,
  schoolCheckInUrl,
  schoolMinutesNow,
  type ClockAnswer,
  type OpenClock,
} from "../clockModel";

const at = (h: number, m = 0) => h * 60 + m;

function open(over: Partial<OpenClock> = {}): ClockAnswer {
  const clock: OpenClock = {
    eligible: true,
    open: true,
    school: { name: "New Generation Academy", slug: "nga" },
    link: "https://tendo.amashuri.com/c/nga",
    serverNow: "2026-11-30T05:00:00.000Z",
    schoolDate: "2026-11-30",
    timezone: "Africa/Kigali",
    next: "check_in",
    dayOff: false,
    opensAt: "06:30",
    checkoutOpensAt: null,
    start: "07:30",
    end: "16:30",
    today: null,
    week: [],
    missedOut: null,
    nextDay: null,
    device: { registered: true, pending: false, formFactor: "phone" },
    reminders: false,
    remindMinutes: 15,
    streak: 0,
    month: { workDays: 20, worked: 18, late: 1, absent: 1 },
    ...over,
  };
  return { status: "ok", clock };
}

describe("clockMoment: what the top-bar button shows", () => {
  it("is hidden for non-staff, a school without the check-in page, a day off, and before any answer", () => {
    expect(clockMoment({ status: "ok", clock: { eligible: false } }, at(8))).toEqual({ kind: "hidden" });
    expect(clockMoment({ status: "ok", clock: { eligible: true, open: false, school: { name: "S", slug: "s" }, link: "https://x/c/s" } }, at(8)).kind).toBe("hidden");
    expect(clockMoment(open({ dayOff: true, next: "closed" }), at(8)).kind).toBe("hidden");
    expect(clockMoment(open({ dayOff: true, next: "check_in" }), at(8)).kind).toBe("hidden");
    expect(clockMoment(null, at(8)).kind).toBe("hidden");
  });

  it("never shows a wrong state: Tendo down -> a plain link to the page used before, or nothing", () => {
    expect(clockMoment({ status: "unavailable" }, at(8), "https://tendo.amashuri.com/c/nga")).toEqual({ kind: "unknown", link: "https://tendo.amashuri.com/c/nga" });
    expect(clockMoment({ status: "unavailable" }, at(8)).kind).toBe("hidden");
    expect(clockMoment({ status: "unauthorized" }, at(8), "https://tendo.amashuri.com/c/nga").kind).toBe("unknown");
  });

  it("before opening, not in, late (with minutes), in, done", () => {
    expect(clockMoment(open({ next: "closed" }), at(6, 10))).toMatchObject({ kind: "before_open", opensAt: "06:30" });
    expect(clockMoment(open(), at(7, 10))).toMatchObject({ kind: "not_in", start: "07:30" });
    expect(clockMoment(open(), at(7, 30)).kind).toBe("not_in");
    expect(clockMoment(open(), at(7, 42))).toMatchObject({ kind: "late", minutesLate: 12 });
    const inDay = open({ next: "check_out", today: { checkIn: "07:42", checkOut: null, status: "late", outStatus: null, minutesAtSchool: 400 } });
    expect(clockMoment(inDay, at(14))).toMatchObject({ kind: "in", checkIn: "07:42", overtime: false });
    expect(clockMoment(inDay, at(16, 31))).toMatchObject({ kind: "in", overtime: true });
    const done = open({ next: "done", today: { checkIn: "07:42", checkOut: "16:05", status: "present", outStatus: "early", minutesAtSchool: 503 } });
    expect(clockMoment(done, at(17))).toMatchObject({ kind: "done", checkIn: "07:42", checkOut: "16:05" });
  });

  it("someone who came on a day off and checked in can still check out", () => {
    const a = open({ dayOff: true, next: "check_out", today: { checkIn: "09:00", checkOut: null, status: "present", outStatus: null, minutesAtSchool: 60 } });
    expect(clockMoment(a, at(10)).kind).toBe("in");
  });
});

describe("reminders", () => {
  it("start soon, late after 5 minutes, day ended, forgotten check-out", () => {
    expect(dueNudges(open(), at(7, 10))).toEqual([]);
    expect(dueNudges(open(), at(7, 15)).map((n) => n.kind)).toEqual(["in_soon"]);
    expect(dueNudges(open(), at(7, 33))).toEqual([]);
    expect(dueNudges(open(), at(7, 35)).map((n) => n.kind)).toEqual(["in_late"]);
    const inDay = open({ next: "check_out", today: { checkIn: "07:20", checkOut: null, status: "present", outStatus: null, minutesAtSchool: 500 } });
    expect(dueNudges(inDay, at(16))).toEqual([]);
    expect(dueNudges(inDay, at(16, 30))).toMatchObject([{ kind: "out_due", action: "out", key: "2026-11-30:out_due:0" }]);
    // It comes back every 30 minutes while still needed.
    expect(dueNudges(inDay, at(17, 0))[0].key).toBe("2026-11-30:out_due:1");
    expect(dueNudges(open(), at(7, 35))[0].key).toBe("2026-11-30:in_late:0");
    expect(dueNudges(open(), at(8, 5))[0].key).toBe("2026-11-30:in_late:1");
    expect(dueNudges(open({ missedOut: { date: "2026-11-27", checkIn: "07:31" } }), at(6)).map((n) => n.kind)).toEqual(["missed_out"]);
  });

  it("nothing for non-staff or a day off", () => {
    expect(dueNudges({ status: "ok", clock: { eligible: false } }, at(8))).toEqual([]);
    expect(dueNudges(open({ dayOff: true }), at(8))).toEqual([]);
  });

  it("keys are per school day, so each shows once a day", () => {
    const keys = dueNudges(open(), at(7, 20)).map((n) => n.key);
    expect(keys).toEqual(["2026-11-30:in_soon"]);
  });
});

describe("encouragement and numbers", () => {
  it("celebrates on-time streaks, stays kind when late, counts the day on check-out", () => {
    const streak = open({ streak: 5 }).clock;
    expect(savedMessage({ action: "check_in", at: "07:25", status: "present" }, streak)).toBe("Checked in at 07:25, on time. 5 days on time in a row!");
    expect(savedMessage({ action: "check_in", at: "07:25", status: "present" }, open().clock)).toBe("Checked in at 07:25, on time. Have a good day!");
    expect(savedMessage({ action: "check_in", at: "07:50", status: "late" }, streak)).toContain("fresh start");
    const done = open({ next: "done", today: { checkIn: "07:42", checkOut: "16:05", status: "present", outStatus: null, minutesAtSchool: 503 } }).clock;
    expect(savedMessage({ action: "check_out", at: "16:05", status: "on_time" }, done)).toBe("Checked out at 16:05. 8 h 23 min at school today. See you next time!");
  });

  it("durations and the ring share", () => {
    expect(durationText(45)).toBe("45 min");
    expect(durationText(120)).toBe("2 h");
    expect(durationText(503)).toBe("8 h 23 min");
    const a = open({ next: "check_out", today: { checkIn: "07:30", checkOut: null, status: "present", outStatus: null, minutesAtSchool: 270 } });
    expect(dayShare(a.clock, clockMoment(a, at(12)))).toBeCloseTo(0.5);
    expect(dayShare(open().clock, clockMoment(open(), at(7)))).toBe(0);
  });

  it("school time comes from the school's time zone, not the device", () => {
    expect(schoolMinutesNow("Africa/Kigali", Date.parse("2026-11-30T05:42:00Z"))).toBe(at(7, 42));
    expect(schoolMinutesNow("America/Toronto", Date.parse("2026-11-30T13:00:00Z"))).toBe(at(8));
  });
});

describe("links and the remembered school", () => {
  it("asks the page to check in / out, and builds a school's page from its code", () => {
    expect(checkInUrl("https://tendo.amashuri.com/c/nga", "in")).toBe("https://tendo.amashuri.com/c/nga?do=in&from=amashuri");
    expect(checkInUrl("https://tendo.amashuri.com/c/nga")).toBe("https://tendo.amashuri.com/c/nga");
    expect(schoolCheckInUrl("https://tendo.amashuri.com/", "nga")).toBe("https://tendo.amashuri.com/c/nga");
  });

  it("remembers one school, refuses junk", () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    expect(readRememberedSchool(store)).toBeNull();
    rememberSchool({ slug: "nga", name: "New Generation Academy" }, store);
    expect(readRememberedSchool(store)).toEqual({ slug: "nga", name: "New Generation Academy", logoUrl: null });
    rememberSchool({ slug: "../evil", name: "x" }, store);
    expect(readRememberedSchool(store)?.slug).toBe("nga");
    mem.set("amashuri.checkin.school", "{not json");
    expect(readRememberedSchool(store)).toBeNull();
    rememberSchool(null, store);
    expect(mem.size).toBe(0);
  });
});
