import { describe, it, expect } from "vitest";
import { promptKind } from "../CheckInPrompt";

const at = (h: number, m = 0) => h * 60 + m;
const monday10 = new Date(2026, 10, 30, 10, 0);
const sunday10 = new Date(2026, 10, 29, 10, 0);

describe("random check-in popup: when it may ask", () => {
  it("late, or within 15 minutes of the start", () => {
    expect(promptKind({ kind: "late", start: "07:30", minutesLate: 12 }, at(7, 42))).toBe("late");
    expect(promptKind({ kind: "not_in", start: "07:30" }, at(7, 20))).toBe("soon");
    expect(promptKind({ kind: "not_in", start: "07:30" }, at(6, 50))).toBeNull();
  });
  it("never once checked in, done, before opening, on a day off (hidden) or for non-staff", () => {
    expect(promptKind({ kind: "in", checkIn: "07:20", end: "16:30", minutesAtSchool: 10, checkoutOpensAt: null, overtime: false }, at(8))).toBeNull();
    expect(promptKind({ kind: "done", checkIn: "07:20", checkOut: "16:30", minutesAtSchool: 500 }, at(17))).toBeNull();
    expect(promptKind({ kind: "before_open", opensAt: "06:30", start: "07:30" }, at(6))).toBeNull();
    expect(promptKind({ kind: "hidden" }, at(9))).toBeNull();
  });
  it("state unknown: only on a working day between 06:00 and 17:00", () => {
    expect(promptKind({ kind: "unknown", link: "x" }, 0, monday10)).toBe("unknown");
    expect(promptKind({ kind: "unknown", link: "x" }, 0, sunday10)).toBeNull();
    expect(promptKind({ kind: "unknown", link: "x" }, 0, new Date(2026, 10, 30, 19, 0))).toBeNull();
  });
});
