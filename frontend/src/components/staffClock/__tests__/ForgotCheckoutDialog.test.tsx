import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "../../../contexts/ToastContext";

const apiGet = vi.fn();
vi.mock("../../../services/api", () => ({ default: { get: (...a: unknown[]) => apiGet(...a) } }));
vi.mock("../../../contexts/UserContext", () => ({ useUser: () => ({ user: { user: { user_id: 4242 }, profile: { user_type: "TEACHER" } } }) }));
vi.mock("../../../utils/auth", () => ({ getToken: () => "tok" }));

import ForgotCheckoutDialog from "../ForgotCheckoutDialog";

/** 21:31 Kigali: 5 h 01 min after a 16:30 end. */
const NOW = Date.parse("2026-12-01T19:31:00Z");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
  sessionStorage.clear();
  apiGet.mockResolvedValue({
    data: { data: { status: "ok", clock: {
      eligible: true, open: true, school: { name: "S", slug: "s" }, link: "https://tendo.amashuri.com/c/s",
      serverNow: new Date(NOW).toISOString(), schoolDate: "2026-12-01", timezone: "Africa/Kigali", next: "check_out", dayOff: false,
      opensAt: "06:30", checkoutOpensAt: null, start: "07:30", end: "16:30", ownHours: true,
      today: { checkIn: "07:42", checkOut: null, status: "late", outStatus: null, minutesAtSchool: 829, checkInAt: "2026-12-01T05:42:00.000Z", checkOutAt: null, outClaim: null },
      week: [], missedOut: null, nextDay: null, device: { registered: true, pending: false, formFactor: "phone" }, reminders: true, remindMinutes: 15, streak: 0,
      month: { workDays: 0, worked: 0, late: 0, absent: 0 },
    } } },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Did you forget to check out?", () => {
  it("opens 5 h after the end of the day and sends the chosen time to Tendo", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ success: true, data: { date: "2026-12-01", time: "17:00" } }), { status: 200 }));
    render(<ToastProvider><ForgotCheckoutDialog /></ToastProvider>);
    expect(await screen.findByRole("dialog", { name: /did you forget to check out/i }, { timeout: 3000 })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "17:00" }));
    await userEvent.click(screen.getByRole("button", { name: 'Send "I left at 17:00"' }));
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("clock-missed-checkout"));
    expect(call).toBeTruthy();
    expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ date: "2026-12-01", time: "17:00" });
    expect(await screen.findByText(/sent: you left at 17:00/i)).toBeTruthy();
  });

  it("\"I'm still at school\" closes it and waits 2 hours", async () => {
    render(<ToastProvider><ForgotCheckoutDialog /></ToastProvider>);
    await screen.findByRole("dialog", {}, { timeout: 3000 });
    await userEvent.click(screen.getByRole("button", { name: "I'm still at school" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(Number(sessionStorage.getItem("amashuri.clock.forgot.still.2026-12-01"))).toBeGreaterThan(Date.now());
  });
});
