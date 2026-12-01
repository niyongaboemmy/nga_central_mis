import { describe, expect, it } from "vitest";
import { clockText, hms, liveDay, liveView, localMinutes } from "../liveDay";
import type { OpenClock } from "../clockModel";

/** Kigali (UTC+2) wall-clock time on 2026-12-01 as epoch ms. */
const at = (hh: number, mm = 0, ss = 0) => Date.UTC(2026, 11, 1, hh - 2, mm, ss);

const base = (over: Partial<OpenClock> = {}): OpenClock => ({
  eligible: true, open: true, school: { name: "S", slug: "s" }, link: "https://tendo.amashuri.com/c/s",
  serverNow: "", schoolDate: "2026-12-01", timezone: "Africa/Kigali", next: "check_in", dayOff: false,
  opensAt: "06:30", checkoutOpensAt: null, start: "07:30", end: "16:30", today: null, ownHours: true,
  week: [], missedOut: null, nextDay: null, device: { registered: true, pending: false, formFactor: "phone" },
  reminders: true, remindMinutes: 15, streak: 0, month: { workDays: 0, worked: 0, late: 0, absent: 0 },
  ...over,
});
const inDay = (over: Partial<OpenClock> = {}) =>
  base({ next: "check_out", today: { checkIn: "07:42", checkOut: null, status: "late", outStatus: null, minutesAtSchool: 0, checkInAt: "2026-12-01T05:42:00.000Z", checkOutAt: null, outClaim: null }, ...over });

describe("live day: the moment, to the second", () => {
  it("before opening, open, the last 30 minutes before YOUR start, late, absent", () => {
    expect(liveDay(base({ next: "closed" }), at(6, 10))?.kind).toBe("closed");
    expect(liveDay(base(), at(6, 50))?.kind).toBe("ready");
    expect(liveDay(base(), at(7, 0))?.kind).toBe("soon");
    expect(liveDay(base({ start: "08:00" }), at(7, 0))?.kind).toBe("ready");
    expect(liveDay(base(), at(7, 30, 1))?.kind).toBe("late");
    expect(liveDay(base(), at(16, 31))?.kind).toBe("absent");
  });

  it("late: counts up from the start and down to the end of the day", () => {
    const v = liveView(liveDay(base(), at(7, 42, 34))!);
    expect(v.title).toBe("You are late by 12:34");
    expect(v.clocks).toEqual([{ label: "Late by", value: "00:12:34", strong: true }, { label: "Counted absent in", value: "08:47:26" }]);
    expect(v.bar).toBe("Check in · late 12:34");
    expect(v.alert?.title).toBe("You are late — check in now");
  });

  it("soon: countdown to the start, and says whose hours they are", () => {
    const v = liveView(liveDay(base(), at(7, 11, 18))!);
    expect(v.title).toBe("Your day starts in 18:42");
    expect(v.alert?.body).toContain("From your own calendar (07:30)");
    expect(liveView(liveDay(base({ ownHours: false }), at(7, 11))!).alert?.body).toContain("School hours");
  });

  it("checked in: locked until the shortest day, then the day running, then extra time", () => {
    expect(liveDay(inDay({ checkoutOpensAt: "08:42" }), at(8, 0))?.kind).toBe("locked");
    const v = liveView(liveDay(inDay(), at(14, 22, 12))!);
    expect(v.clocks).toEqual([{ label: "At school", value: "06:40:12", strong: true }, { label: "Your day ends in", value: "02:07:48" }]);
    expect(liveDay(inDay(), at(16, 10))?.endingSoon).toBe(true);
    const o = liveView(liveDay(inDay(), at(16, 45))!);
    expect(o.title).toBe("Time to check out");
    expect(o.bar).toBe("Check out · +15:00");
  });

  it("5 hours after the end, still in: forgot; a sent time: claimed; checked out: done", () => {
    expect(liveDay(inDay(), at(21, 29))?.kind).toBe("overtime");
    expect(liveDay(inDay(), at(21, 30))?.kind).toBe("forgot");
    const claimed = inDay();
    claimed.today = { ...claimed.today!, outClaim: "16:30" };
    expect(liveView(liveDay(claimed, at(21, 40))!).title).toBe("You said you left at 16:30");
    const done = inDay({ next: "done" });
    done.today = { ...done.today!, checkOut: "16:35", checkOutAt: "2026-12-01T14:35:00.000Z" };
    expect(liveView(liveDay(done, at(17))!).sub).toContain("07:42 – 16:35 · 08:53:00 at school");
  });

  it("nothing on a day off or for non-staff; formats", () => {
    expect(liveDay(base({ dayOff: true, next: "closed" }), at(9))).toBeNull();
    expect(liveDay({ eligible: false }, at(9))).toBeNull();
    expect(hms(62.5)).toBe("01:02:30");
    expect(clockText(12.5)).toBe("12:30");
    expect(clockText(61)).toBe("01:01:00");
    expect(localMinutes("Africa/Kigali", at(7, 42, 30))).toBeCloseTo(462.5);
  });
});
