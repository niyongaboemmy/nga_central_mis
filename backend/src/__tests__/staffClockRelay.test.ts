import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import { fetchStaffClock, sanitiseClock } from "../services/home/clockRelay";
import { matchSchools } from "../routes/tenantBranding";

/**
 * Quick staff check-in: the MIS relays Tendo's "my check-in today" with the
 * user's own token and never passes it through unchecked; the sign-in page's
 * school search names only usable schools, and only after 2 letters.
 */
const good = {
  eligible: true,
  open: true,
  school: { name: "New Generation Academy", slug: "nga" },
  link: "https://tendo.amashuri.com/c/nga",
  serverNow: "2026-11-30T05:42:00.000Z",
  schoolDate: "2026-11-30",
  timezone: "Africa/Kigali",
  next: "check_out",
  dayOff: false,
  opensAt: "06:30",
  checkoutOpensAt: null,
  start: "07:30",
  end: "16:30",
  today: { checkIn: "07:20", checkOut: null, status: "present", outStatus: null, minutesAtSchool: 22, checkInAt: "2026-11-30T05:20:00.000Z", checkOutAt: null, outClaim: null },
  ownHours: true,
  week: [{ date: "2026-11-30", isToday: true, future: false, start: "07:30", end: "16:30", checkIn: "07:20", checkOut: null, status: "present" }],
  missedOut: null,
  nextDay: { date: "2026-12-01", start: "07:30" },
  device: { registered: true, pending: false, formFactor: "phone" },
  reminders: false,
  remindMinutes: 15,
  streak: 4,
  month: { workDays: 20, worked: 18, late: 1, absent: 1 },
};

describe("sanitiseClock", () => {
  it("keeps a well-formed answer", () => {
    expect(sanitiseClock(good)).toMatchObject({ eligible: true, open: true, next: "check_out", streak: 4, ownHours: true, today: { checkIn: "07:20", checkInAt: "2026-11-30T05:20:00.000Z", outClaim: null }, week: [{ date: "2026-11-30" }] });
    expect((sanitiseClock({ ...good, today: { ...good.today, checkInAt: "<script>", outClaim: "4pm" } }) as any).today).toMatchObject({ checkInAt: null, outClaim: null });
  });

  it("not staff stays not staff, whatever else is sent", () => {
    expect(sanitiseClock({ eligible: false, link: "https://x" })).toEqual({ eligible: false });
    expect(sanitiseClock({ ...good, eligible: "yes" })).toEqual({ eligible: false });
  });

  it("drops unsafe links, bad slugs and unknown next steps", () => {
    expect(sanitiseClock({ ...good, link: "javascript:alert(1)" })).toBeNull();
    expect(sanitiseClock({ ...good, school: { name: "x", slug: "../evil" } })).toBeNull();
    expect(sanitiseClock({ ...good, next: "delete_everything" })).toBeNull();
    expect(sanitiseClock(null)).toBeNull();
  });

  it("clamps numbers and times, and caps the week at 7 days", () => {
    const s: any = sanitiseClock({ ...good, streak: 1e9, start: "7:30<script>", week: Array.from({ length: 12 }, () => good.week[0]), today: { ...good.today, minutesAtSchool: -5 } });
    expect(s.streak).toBe(366);
    expect(s.start).toBe("");
    expect(s.week).toHaveLength(7);
    expect(s.today.minutesAtSchool).toBe(0);
  });

  it("a school not using the check-in page", () => {
    expect(sanitiseClock({ eligible: true, open: false, school: good.school, link: good.link })).toEqual({ eligible: true, open: false, school: good.school, link: good.link });
  });
});

describe("matchSchools (sign-in page search)", () => {
  const tenants = [
    { tid: 1, name: "New Generation Academy", slug: "nga", status: "ACTIVE" },
    { tid: 2, name: "NGA Cambridge Program", slug: "new-generation", status: "ACTIVE" },
    { tid: 3, name: "Green Hills School", slug: "green-hills", status: "GRACE" },
    { tid: 4, name: "New Horizon School", slug: "new-horizon", status: "PENDING" },
    { tid: 5, name: "Newton Academy", slug: "newton", status: "SUSPENDED" },
  ];

  it("needs 2 letters", () => {
    expect(matchSchools(tenants, "")).toEqual([]);
    expect(matchSchools(tenants, "n")).toEqual([]);
    expect(matchSchools(tenants, undefined)).toEqual([]);
  });

  it("never names a pending or suspended school", () => {
    const names = matchSchools(tenants, "new").map((t) => t.name);
    expect(names).not.toContain("New Horizon School");
    expect(names).not.toContain("Newton Academy");
    expect(names).toEqual(["New Generation Academy", "NGA Cambridge Program"]);
  });

  it("exact code first, then names that start with the words, grace schools included", () => {
    expect(matchSchools(tenants, "nga").map((t) => t.slug)).toEqual(["nga", "new-generation"]);
    expect(matchSchools(tenants, "hills").map((t) => t.slug)).toEqual(["green-hills"]);
    expect(matchSchools(tenants, "  GREEN  ").map((t) => t.slug)).toEqual(["green-hills"]);
  });

  it("answers at most 6", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ tid: i, name: `School ${i}`, slug: `school-${i}`, status: "ACTIVE" }));
    expect(matchSchools(many, "school")).toHaveLength(6);
  });
});

describe("fetchStaffClock (relay to Tendo)", () => {
  let server: Server;
  let seen: { auth?: string; path?: string } = {};
  let reply: { status: number; body: unknown } = { status: 200, body: { success: true, data: good } };
  const prev = process.env.HOME_APP_ATTENDANCE_URL;

  beforeAll(async () => {
    const fake = express();
    fake.get("/api/integration/clock-today", (req, res) => {
      seen = { auth: req.headers.authorization, path: req.path };
      res.status(reply.status).json(reply.body);
    });
    await new Promise<void>((resolve) => {
      server = fake.listen(0, "127.0.0.1", () => resolve());
    });
    const port = (server.address() as any).port;
    process.env.HOME_APP_ATTENDANCE_URL = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => {
    process.env.HOME_APP_ATTENDANCE_URL = prev;
    await new Promise((r) => server.close(r));
  });

  it("relays the user's own token and returns the cleaned answer", async () => {
    reply = { status: 200, body: { success: true, data: good } };
    const r = await fetchStaffClock("user-token");
    expect(seen.auth).toBe("Bearer user-token");
    expect(r).toMatchObject({ status: "ok", clock: { eligible: true, open: true, next: "check_out" } });
  });

  it("says unauthorized / unavailable instead of guessing", async () => {
    reply = { status: 401, body: {} };
    expect(await fetchStaffClock("t")).toMatchObject({ status: "unauthorized", reason: "Tendo answered 401" });
    reply = { status: 500, body: {} };
    expect(await fetchStaffClock("t")).toMatchObject({ status: "unavailable", reason: "Tendo answered 500" });
    reply = { status: 200, body: { success: true, data: { ...good, link: "data:text/html,x" } } };
    expect((await fetchStaffClock("t")).status).toBe("unavailable");
  });

  it("no Tendo configured: unavailable", async () => {
    const keep = process.env.HOME_APP_ATTENDANCE_URL;
    delete process.env.HOME_APP_ATTENDANCE_URL;
    try {
      expect((await fetchStaffClock("t")).status).toBe("unavailable");
    } finally {
      process.env.HOME_APP_ATTENDANCE_URL = keep;
    }
  });
});

describe("GET /home/clock and GET /tenant/find (routes)", () => {
  let tendo: Server;
  let calls = 0;
  const keep = process.env.HOME_APP_ATTENDANCE_URL;
  let request: typeof import("supertest");
  let app: any;
  let fixtures: typeof import("../test/fixtures");

  beforeAll(async () => {
    request = (await import("supertest")).default as any;
    app = (await import("../app")).default;
    fixtures = await import("../test/fixtures");
    const fake = express();
    fake.get("/api/integration/clock-today", (_req, res) => {
      calls += 1;
      res.json({ success: true, data: good });
    });
    await new Promise<void>((resolve) => {
      tendo = fake.listen(0, "127.0.0.1", () => resolve());
    });
    process.env.HOME_APP_ATTENDANCE_URL = `http://127.0.0.1:${(tendo.address() as any).port}`;
  });
  afterAll(async () => {
    process.env.HOME_APP_ATTENDANCE_URL = keep;
    await new Promise((r) => tendo.close(r));
  });

  it("signed out: 401", async () => {
    expect((await request(app).get("/home/clock")).status).toBe(401);
  });

  it("a student or a parent is answered 'not staff' without asking Tendo", async () => {
    for (const userType of ["STUDENT", "PARENT"] as const) {
      const id = await fixtures.createUser({ userType });
      const before = calls;
      const res = await request(app).get("/home/clock").set("Authorization", `Bearer ${fixtures.signToken(id)}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ status: "ok", clock: { eligible: false } });
      expect(calls).toBe(before);
    }
  });

  it("staff get Tendo's answer, cleaned", async () => {
    const id = await fixtures.createUser({ userType: "TEACHER" });
    const res = await request(app).get("/home/clock").set("Authorization", `Bearer ${fixtures.signToken(id)}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: "ok", clock: { eligible: true, open: true, next: "check_out", link: "https://tendo.amashuri.com/c/nga" } });
    expect(res.headers["cache-control"]).toContain("no-store");
  });

  it("/tenant/find is public, needs 2 letters, and never lists without a search", async () => {
    const none = await request(app).get("/tenant/find");
    expect(none.status).toBe(200);
    expect(none.body.data.schools).toEqual([]);
    expect((await request(app).get("/tenant/find").query({ q: "a" })).body.data.schools).toEqual([]);
    const res = await request(app).get("/tenant/find").query({ q: "zz-no-such-school-zz" });
    expect(res.status).toBe(200);
    expect(res.body.data.schools).toEqual([]);
  });
});
