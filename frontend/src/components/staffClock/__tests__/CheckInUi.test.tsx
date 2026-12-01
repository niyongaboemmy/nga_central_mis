import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "../../../contexts/ToastContext";

const apiGet = vi.fn();
vi.mock("../../../services/api", () => ({ default: { get: (...a: unknown[]) => apiGet(...a) } }));

let mockUser: any = null;
vi.mock("../../../contexts/UserContext", () => ({ useUser: () => ({ user: mockUser }) }));

import CheckInButton from "../CheckInButton";
import YourDayCard from "../YourDayCard";
import ClockNudges from "../ClockNudges";
import CheckInAlert from "../CheckInAlert";

const staff = { user: { user_id: 7 }, profile: { user_type: "TEACHER" } };
const student = { user: { user_id: 8 }, profile: { user_type: "STUDENT" } };

/** Kigali 07:42 on 2026-11-30 (UTC+2). */
const NOW = Date.parse("2026-11-30T05:42:00Z");

function clock(over: Record<string, unknown> = {}) {
  return {
    status: "ok",
    clock: {
      eligible: true, open: true,
      school: { name: "New Generation Academy", slug: "nga" },
      link: "https://tendo.amashuri.com/c/nga",
      serverNow: new Date(NOW).toISOString(), schoolDate: "2026-11-30", timezone: "Africa/Kigali",
      next: "check_in", dayOff: false, opensAt: "06:30", checkoutOpensAt: null, start: "07:30", end: "16:30",
      today: null, week: [], missedOut: null, nextDay: null,
      device: { registered: true, pending: false, formFactor: "phone" }, reminders: true, remindMinutes: 15,
      streak: 3, month: { workDays: 20, worked: 18, late: 1, absent: 1 },
      ...over,
    },
  };
}

let seq = 0;
const ui = (node: React.ReactNode) => render(<ToastProvider>{node}</ToastProvider>);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
  apiGet.mockReset();
  localStorage.clear();
  // A new user id per test: the shared store starts empty.
  seq += 10;
  mockUser = { ...staff, user: { user_id: 7 + seq } };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("staff check-in in Amashuri", () => {
  it("students see nothing and nothing is asked", async () => {
    mockUser = { ...student, user: { user_id: 8 + seq } };
    const { container } = ui(<><CheckInButton /><YourDayCard /></>);
    await act(async () => undefined);
    expect(container.querySelector("[data-clock-state], [data-your-day], button")).toBeNull();
    expect(apiGet).not.toHaveBeenCalled();
  });

  it("someone Tendo says is not staff sees nothing", async () => {
    apiGet.mockResolvedValue({ data: { data: { status: "ok", clock: { eligible: false } } } });
    const { container } = ui(<><CheckInButton /><YourDayCard /></>);
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith("/home/clock"));
    await waitFor(() => expect(container.querySelector("[data-clock-state]")).toBeNull());
    expect(screen.queryByText(/check in/i)).toBeNull();
  });

  it("late and not in: the button says how late and opens the page asking it to check in", async () => {
    apiGet.mockResolvedValue({ data: { data: clock() } });
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    ui(<CheckInButton />);
    const btn = await screen.findByRole("button", { name: /check in · late 12:0\d/i });
    await userEvent.click(btn);
    expect(open).toHaveBeenCalledWith("https://tendo.amashuri.com/c/nga?do=in&from=amashuri", "amashuri-checkin");
    expect(await screen.findByText(/opening your check-in/i)).toBeTruthy();
  });

  it("already checked in: Check out instead, and the Home card offers Check out too", async () => {
    apiGet.mockResolvedValue({ data: { data: clock({ next: "check_out", today: { checkIn: "07:20", checkOut: null, status: "present", outStatus: null, minutesAtSchool: 22 } }) } });
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    ui(<><CheckInButton /><YourDayCard /></>);
    const top = await screen.findByRole("button", { name: /^in · 00:2\d:\d\dcheck out$/i });
    expect(screen.queryByRole("button", { name: /^check in/i })).toBeNull();
    await userEvent.click(top);
    expect(open).toHaveBeenLastCalledWith("https://tendo.amashuri.com/c/nga?do=out&from=amashuri", "amashuri-checkin");
    expect(screen.getByRole("heading", { name: "Checked in at 07:20" })).toBeTruthy();
    expect(screen.getByText("Your day ends in")).toBeTruthy();
    expect(screen.getByText("3 days on time in a row")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Check out" }));
    expect(open).toHaveBeenLastCalledWith("https://tendo.amashuri.com/c/nga?do=out&from=amashuri", "amashuri-checkin");
  });

  it("Tendo cannot be reached: staff still get a plain Check in to their session's school", async () => {
    mockUser = { ...mockUser, tenant: { tid: 2, slug: "new-generation" } };
    apiGet.mockResolvedValue({ data: { data: { status: "unavailable" } } });
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    ui(<CheckInButton />);
    await userEvent.click(await screen.findByRole("button", { name: /^check in$/i }));
    expect(open).toHaveBeenCalledWith("https://tendo.amashuri.com/c/new-generation", "amashuri-checkin");
  });

  it("a student never gets the fallback either", async () => {
    mockUser = { ...student, user: { user_id: 9 + seq }, tenant: { tid: 1, slug: "nga" } };
    const { container } = ui(<CheckInButton />);
    await act(async () => undefined);
    expect(container.querySelector("button")).toBeNull();
  });

  it("late: a warning stays on the page with Check in now; Later hides it for a while", async () => {
    apiGet.mockResolvedValue({ data: { data: clock() } });
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    ui(<CheckInAlert />);
    expect(await screen.findByText("You are late — check in now")).toBeTruthy();
    expect(screen.getByText(/still counts for 08:4\d:\d\d/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Check in now" }));
    expect(open).toHaveBeenCalledWith("https://tendo.amashuri.com/c/nga?do=in&from=amashuri", "amashuri-checkin");
    await userEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByText("You are late — check in now")).toBeNull();
  });

  it("no warning while on time or after checking in", async () => {
    apiGet.mockResolvedValue({ data: { data: clock({ start: "09:00" }) } });
    const { container } = ui(<CheckInAlert />);
    await waitFor(() => expect(apiGet).toHaveBeenCalled());
    await act(async () => undefined);
    expect(container.querySelector("[data-clock-alert]")).toBeNull();
  });

  it("checked out: a quiet summary, no Check in/out action", async () => {
    apiGet.mockResolvedValue({ data: { data: clock({ next: "done", today: { checkIn: "07:20", checkOut: "16:40", status: "present", outStatus: "on_time", minutesAtSchool: 560 } }) } });
    ui(<CheckInButton />);
    expect(await screen.findByText("07:20 – 16:40")).toBeTruthy();
    expect(screen.queryByText(/check out/i)).toBeNull();
  });

  it("a day off: nothing shows", async () => {
    apiGet.mockResolvedValue({ data: { data: clock({ dayOff: true, next: "closed" }) } });
    const { container } = ui(<><CheckInButton /><YourDayCard /></>);
    await waitFor(() => expect(apiGet).toHaveBeenCalled());
    await act(async () => undefined);
    expect(container.querySelector("[data-clock-state]")).toBeNull();
    expect(container.querySelector("[data-your-day]")).toBeNull();
  });

  it("reminds once a day, and celebrates the tap the check-in page reports", async () => {
    apiGet.mockResolvedValue({ data: { data: clock() } });
    ui(<><ClockNudges /><CheckInButton /></>);
    expect(await screen.findByText(/you have not checked in yet/i)).toBeTruthy();
    const seen = JSON.parse(localStorage.getItem(`amashuri.clock.nudges.${mockUser.user.user_id}`) || "[]");
    expect(seen).toContain("2026-11-30:in_late:0");

    apiGet.mockResolvedValue({ data: { data: clock({ next: "check_out", streak: 4, today: { checkIn: "07:43", checkOut: null, status: "late", outStatus: null, minutesAtSchool: 0 } }) } });
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { origin: "https://tendo.amashuri.com", data: { type: "amashuri:clock", action: "check_in", at: "07:43", status: "late" } }));
    });
    expect(await screen.findByText(/checked in at 07:43/i)).toBeTruthy();
    expect(await screen.findByRole("button", { name: /^in · /i })).toBeTruthy();

    // A message from anywhere else is ignored.
    const calls = apiGet.mock.calls.length;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { origin: "https://evil.example", data: { type: "amashuri:clock", action: "check_out", at: "08:00", status: "x" } }));
    });
    expect(apiGet.mock.calls.length).toBe(calls);
  });
});
