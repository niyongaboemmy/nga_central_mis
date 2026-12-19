/**
 * "Sign in as this user" (docs/LOGIN_AS_USER.md, migration 152):
 * POST /auth/impersonation/start | stop, GET /auth/impersonation, the request gate,
 * the retired browser session, SSO hand-over, back-channel logout and the audit trail.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import app from "../app";
import { db, primaryDb } from "../db";
import { System, User, UserRole } from "../db/schema";
import { AccessGrant, AccessRole, AccessRolePermission } from "../db/accessSchema";
import { createRoleWithPermissions, createUser } from "../test/fixtures";
import { assignTestSystems } from "../test/systems";
import { ensureAccessRegistry } from "../services/access/registry";
import { ensureLegacyAdminGrants } from "../services/access/backfill";
import { clearSnapshotCache } from "../services/access/snapshotCache";
import { setLogoutTransport } from "../services/sso/backchannelLogout";
import { blockedWhileActing, clearImpersonationCaches, LOGIN_AS_CAP, skippedWhileActing } from "../services/impersonation";
import { resetLoginAsRefusals } from "../controllers/impersonationController";
import { resolveActivityUser } from "../middleware/activityAuth";
import { getEffectivePermissions } from "../utils/auth";
import { isV2OnlyCapability } from "../access/v2Only";
import { parseSchoolCookie } from "../tenancy/schoolCookie";
import { runWithTenant } from "../vendor/nga-tenancy";
import { getTenant } from "../tenancy/registry";

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const newSid = () => crypto.randomBytes(9).toString("base64url");
const cookieOf = (res: request.Response, name: string): string | null => {
  const all = ([] as string[]).concat((res.headers["set-cookie"] as any) ?? []);
  const c = all.find((x) => x.startsWith(`${name}=`));
  return c ? decodeURIComponent(c.split(";")[0].slice(name.length + 1)) : null;
};
const rows = async (q: any) => ((await db.execute(q)) as any)[0] as any[];

/** A browser session token, as completeLogin would sign it. */
async function browserToken(userId: number, extra: Record<string, unknown> = {}): Promise<string> {
  const [u] = await db.select({ v: User.token_version }).from(User).where(eq(User.user_id, userId));
  return jwt.sign({ userId, tokenVersion: Number(u?.v ?? 0), tid: 1, sid: newSid(), amr: "pwd", ...extra }, process.env.JWT_SECRET!, { expiresIn: "1h" });
}

const start = (token: string, userId: number, reason?: string) =>
  request(app).post("/auth/impersonation/start").set(auth(token)).send(reason ? { userId, reason } : { userId });
const stop = (token: string) => request(app).post("/auth/impersonation/stop").set(auth(token)).send({});
const me = (token: string) => request(app).get("/users/me").set(auth(token));

let admin: number, teacher: number, student: number;
const clientId = `loginas_${crypto.randomBytes(5).toString("hex")}`;
const logoutCalls: Array<Record<string, any>> = [];

/** Start a visit and hand back everything a test needs. */
async function visit(targetId = teacher) {
  const adminToken = await browserToken(admin);
  const res = await start(adminToken, targetId, "checking the teacher view");
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const token: string = res.body.data.token;
  return { adminToken, token, claims: jwt.decode(token) as any, res };
}

beforeAll(async () => {
  await ensureAccessRegistry();
  const [owner] = await db.select().from(AccessRole).where(eq(AccessRole.preset_key, "platform_owner")).limit(1);
  admin = await createUser({ userType: "ADMIN" });
  await db.insert(UserRole).values({ user_id: admin, role_id: owner.role_id } as any);
  await ensureLegacyAdminGrants();
  teacher = await createUser({ userType: "TEACHER" });
  student = await createUser({ userType: "STUDENT" });
  await primaryDb().insert(System).values({
    name: `LoginAs ${clientId}`,
    client_id: clientId,
    client_secret: "la-secret",
    allowed_redirect_uris: "http://localhost/cb",
    backchannel_logout_uri: "https://loginas.test/bcl",
    icon_url: "x",
    home_url: "http://localhost",
    status: "ACTIVE",
  } as any);
  await assignTestSystems(clientId);
  clearSnapshotCache();
}, 120_000);

beforeEach(() => {
  resetLoginAsRefusals();
  clearImpersonationCaches();
  logoutCalls.length = 0;
  setLogoutTransport(async (url, body) => {
    if (url.includes("loginas.test")) logoutCalls.push(jwt.decode(new URLSearchParams(body).get("logout_token")!) as any);
    return 200;
  });
});
afterEach(() => setLogoutTransport(null));
afterAll(async () => {
  await primaryDb().delete(System).where(eq(System.client_id, clientId));
});

const settle = () => new Promise((r) => setTimeout(r, 150));

describe("the capability", () => {
  it("is v2-only, restricted, and held by the super administrator presets only", async () => {
    expect(isV2OnlyCapability(LOGIN_AS_CAP)).toBe(true);
    // Never in the legacy list the other apps keyword-match (and never in the SSO token).
    expect(await getEffectivePermissions(admin)).not.toContain(LOGIN_AS_CAP);
    const holders = await rows(sql`
      SELECT r.preset_key, r.name FROM RolePermission rp
        JOIN Permission p ON p.perm_id = rp.perm_id AND p.name = ${LOGIN_AS_CAP}
        JOIN \`Role\` r ON r.role_id = rp.role_id
       WHERE r.preset_key IS NOT NULL`);
    expect(holders.map((h) => h.preset_key).sort()).toEqual(["platform_owner", "school_owner"]);
    const [perm] = await rows(sql`SELECT restricted, scopeable, kind FROM Permission WHERE name = ${LOGIN_AS_CAP}`);
    expect(perm).toMatchObject({ restricted: 1, scopeable: 0, kind: "WRITE" });
    const caps = (await request(app).get("/access/me?app=mis").set(auth(await browserToken(admin)))).body;
    expect(Object.keys(caps.data?.caps ?? caps.caps ?? {})).toContain(LOGIN_AS_CAP);
  });

  it("refuses everyone else, signed out or signed in", async () => {
    expect((await request(app).post("/auth/impersonation/start").send({ userId: student })).status).toBe(401);
    const r = await start(await browserToken(teacher), student);
    expect(r.status).toBe(403);
    expect(await rows(sql`SELECT 1 FROM ImpersonationSession WHERE actor_user_id = ${teacher}`)).toHaveLength(0);
  });
});

describe("starting a visit", () => {
  it("opens a session of the chosen person, marked with who is really there", async () => {
    const { adminToken, token, claims, res } = await visit();
    const before = jwt.decode(adminToken) as any;
    expect(claims).toMatchObject({ userId: teacher, tid: 1, act: { sub: String(admin) } });
    expect(Number.isInteger(claims.imp)).toBe(true);
    expect(claims.sid).not.toBe(before.sid);
    expect(claims.amr).toBeUndefined();
    // One hour, not a day.
    expect(claims.exp - claims.iat).toBe(3600);
    expect(res.body.data.user.user_id).toBe(teacher);
    expect(res.body.data.forcePasswordChange).toBe(false);
    // Both cookies now name the acting session.
    expect(cookieOf(res, "nga_auth_token")).toBe(token);
    expect(parseSchoolCookie(cookieOf(res, "nga_school"))).toEqual({ tid: 1, sid: claims.sid });

    const who = await me(token);
    expect(who.status).toBe(200);
    expect(who.body.data?.user?.user_id ?? who.body.user?.user_id).toBe(teacher);
    expect(JSON.stringify(who.body)).toContain(`"impersonation":{"by":${admin}`);

    const status = await request(app).get("/auth/impersonation").set(auth(token));
    expect(status.body.data).toMatchObject({ active: true, session: { id: claims.imp, actor: { id: admin }, target: { id: teacher }, reason: "checking the teacher view" } });
    expect(status.body.data.session.secondsLeft).toBeGreaterThan(3500);
    // An ordinary session says so.
    expect((await request(app).get("/auth/impersonation").set(auth(await browserToken(teacher)))).body.data).toEqual({ active: false, session: null });
  });

  it("retires the administrator's own browser session, and only that one", async () => {
    const otherDevice = await browserToken(admin);
    const { adminToken } = await visit();
    const old = await me(adminToken);
    expect([old.status, old.body.code]).toEqual([401, "SESSION_REPLACED"]);
    // The copy another app holds for that browser session is refused too -> the app follows.
    const spokeCopy = jwt.sign({ ...(jwt.decode(adminToken) as any), aud: clientId }, process.env.JWT_SECRET!);
    expect((await request(app).get("/auth/verify").set(auth(spokeCopy))).status).toBe(401);
    // The administrator's other devices are untouched.
    expect((await me(otherDevice)).status).toBe(200);
  });

  it("never touches the person's own sessions, and does not depend on them", async () => {
    const own = await browserToken(teacher);
    const [{ token_version: before }] = await rows(sql`SELECT token_version FROM \`User\` WHERE user_id = ${teacher}`);
    const { token } = await visit();
    expect((await me(own)).status).toBe(200);
    const [{ token_version: after }] = await rows(sql`SELECT token_version FROM \`User\` WHERE user_id = ${teacher}`);
    expect(after).toBe(before);
    // The person signs out on their own device: their sessions end, the visit goes on.
    expect((await request(app).post("/auth/logout").set(auth(own))).status).toBe(200);
    expect((await me(own)).status).toBe(401);
    expect((await me(token)).status).toBe(200);
    await db.update(User).set({ token_version: 0 }).where(eq(User.user_id, teacher));
  });

  it("tells the other apps to end the administrator's session on this device only", async () => {
    const { adminToken } = await visit();
    await settle();
    expect(logoutCalls).toHaveLength(1);
    expect(logoutCalls[0]).toMatchObject({ sub: String(admin), tid: 1, sid: (jwt.decode(adminToken) as any).sid });
  });

  it("writes the audit trail", async () => {
    const { claims } = await visit();
    const audit = await rows(sql`SELECT * FROM AccessAudit WHERE action = 'login_as.start' AND actor_id = ${admin} ORDER BY audit_id DESC LIMIT 1`);
    expect(audit[0]).toMatchObject({ subject_user_id: teacher, reason: "checking the teacher view" });
    expect(JSON.parse(audit[0].after_json).sessionId).toBe(claims.imp);
    const log = await rows(sql`SELECT user_id, actor_id FROM ActivityLog WHERE action_type = 'LOGIN_AS_START' AND actor_id = ${admin} ORDER BY activity_id DESC LIMIT 2`);
    expect(log.map((l) => l.user_id).sort()).toEqual([admin, teacher].sort());
    // Not a sign-in of the person: their login history stays their own.
    const logins = await rows(sql`SELECT 1 FROM ActivityLog WHERE action_type = 'LOGIN_SUCCESS' AND user_id = ${teacher}`);
    expect(logins).toHaveLength(0);
  });

  it("needs the administrator's own browser session", async () => {
    // A token another app received through SSO (aud) can't start a visit...
    const spoke = await browserToken(admin, { aud: clientId });
    expect((await start(spoke, teacher)).body.code).toBe("NOT_A_BROWSER_SESSION");
    // ...nor can a session without a browser session id (nothing to scope the sign-out to).
    const [u] = await db.select({ v: User.token_version }).from(User).where(eq(User.user_id, admin));
    const noSid = jwt.sign({ userId: admin, tokenVersion: u.v, tid: 1 }, process.env.JWT_SECRET!, { expiresIn: "1h" });
    expect((await start(noSid, teacher)).body.code).toBe("SIGN_IN_AGAIN");
  });
});

describe("who can be visited", () => {
  it("not yourself, nobody unknown, inactive or unable to sign in", async () => {
    const token = await browserToken(admin);
    expect((await start(token, admin)).body.code).toBe("SAME_USER");
    expect((await start(token, 987654321)).body.code).toBe("USER_NOT_FOUND");
    expect((await request(app).post("/auth/impersonation/start").set(auth(token)).send({})).body.code).toBe("USER_REQUIRED");
    const off = await createUser();
    await db.update(User).set({ status: "INACTIVE" }).where(eq(User.user_id, off));
    expect((await start(token, off)).body.code).toBe("TARGET_INACTIVE");
    const noMail = await createUser({ userType: "STUDENT" });
    await db.execute(sql`UPDATE \`User\` SET email = NULL WHERE user_id = ${noMail}`);
    expect((await start(token, noMail)).body.code).toBe("TARGET_NO_SIGN_IN");
    // Refusals are on record.
    expect(await rows(sql`SELECT 1 FROM AccessAudit WHERE action = 'login_as.refused' AND actor_id = ${admin} AND subject_user_id = ${off}`)).toHaveLength(1);
    // Nothing was opened, and the administrator's session was not retired.
    expect((await me(token)).status).toBe(200);
  });

  it("never another super administrator or another holder of the right", async () => {
    const token = await browserToken(admin);
    const [owner] = await db.select().from(AccessRole).where(eq(AccessRole.preset_key, "platform_owner")).limit(1);
    const peer = await createUser({ userType: "ADMIN" });
    await db.insert(UserRole).values({ user_id: peer, role_id: owner.role_id } as any);
    const r = await start(token, peer);
    expect([r.status, r.body.code]).toEqual([403, "TARGET_PROTECTED"]);

    // Someone granted the capability through a role of their own (Access Studio).
    const roleId = await createRoleWithPermissions("LOGIN_AS_TEST", []);
    const [perm] = await rows(sql`SELECT perm_id FROM Permission WHERE name = ${LOGIN_AS_CAP}`);
    await db.insert(AccessRolePermission).values({ role_id: roleId, perm_id: perm.perm_id, depth: null });
    const holder = await createUser({ userType: "STAFF" });
    await db.insert(AccessGrant).values({ user_id: holder, role_id: roleId, scope_type: "SCHOOL" as any, source: "MANUAL", status: "ACTIVE" });
    clearSnapshotCache();
    expect((await start(token, holder)).body.code).toBe("TARGET_PROTECTED");
    // ...who can use it themselves, but still not "up".
    const holderToken = await browserToken(holder);
    expect((await start(holderToken, admin)).body.code).toBe("TARGET_PROTECTED");
    const ok = await start(holderToken, student);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // The right is taken away mid-visit: the visit ends.
    await db.update(AccessGrant).set({ status: "ENDED" }).where(eq(AccessGrant.user_id, holder));
    await db.execute(sql`UPDATE \`User\` SET access_version = access_version + 1 WHERE user_id = ${holder}`);
    clearSnapshotCache();
    clearImpersonationCaches();
    const after = await me(ok.body.data.token);
    expect([after.status, after.body.code]).toEqual([401, "IMPERSONATION_ENDED"]);
  });

  it("stops listening after repeated refused attempts", async () => {
    const token = await browserToken(admin);
    for (let i = 0; i < 10; i++) expect((await start(token, 900000000 + i)).status).toBe(404);
    const limited = await start(token, teacher);
    expect([limited.status, limited.body.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
  });
});

describe("while visiting", () => {
  it("refuses what must not be done in someone else's name", async () => {
    const { token } = await visit();
    const blocked = async (r: request.Test) => {
      const res = await r.set(auth(token));
      expect([res.status, res.body.code]).toEqual([403, "IMPERSONATION_BLOCKED"]);
    };
    await blocked(request(app).post("/auth/change-password").send({ newPassword: "Another-pw-12345" }));
    await blocked(request(app).post("/auth/confirm-db-access").send({ password: "x" }));
    await blocked(request(app).post("/auth/desktop-handoff").send({ challenge: "x" }));
    await blocked(request(app).post("/auth/switch-school").send({ tenant: "x" }));
    await blocked(request(app).post("/auth/impersonation/start").send({ userId: student }));
    await blocked(request(app).post("/reminders/telegram/link").send({}));
    await blocked(request(app).get("/reminders/google/connect"));
    await blocked(request(app).post("/my-ai/credentials").send({}));
    await blocked(request(app).get("/platform/tenants"));
    // The browser registering itself for the person's notifications: answered, not done.
    const push = await request(app).post("/reminders/push/subscriptions").set(auth(token)).send({ subscription: { endpoint: "https://fcm.googleapis.com/x" } });
    expect([push.status, push.body.skipped]).toEqual([200, true]);
    // Reading and ordinary work stay open.
    expect((await request(app).put("/my-ai/routes").set(auth(token)).send({})).body.code).not.toBe("IMPERSONATION_BLOCKED");
    expect((await request(app).get("/auth/session").set(auth(token))).status).toBe(200);
    expect((await request(app).patch("/users/me/theme").set(auth(token)).send({ theme: "dark" })).status).not.toBe(403);
  });

  it("knows which paths are closed", () => {
    expect(blockedWhileActing("POST", "/auth/change-password")).toBe(true);
    expect(blockedWhileActing("GET", "/my-ai/credentials")).toBe(false);
    expect(blockedWhileActing("DELETE", "/my-ai/credentials/3")).toBe(true);
    expect(blockedWhileActing("POST", "/my-ai/playground")).toBe(false);
    expect(blockedWhileActing("PUT", "/my-ai/routes")).toBe(false);
    expect(blockedWhileActing("POST", "/reminders/push/subscriptions")).toBe(false);
    expect(skippedWhileActing("POST", "/reminders/push/subscriptions")).toBe(true);
    expect(skippedWhileActing("DELETE", "/reminders/push/subscriptions/4")).toBe(true);
    expect(skippedWhileActing("POST", "/reminders/push/heartbeat")).toBe(false);
    expect(skippedWhileActing("GET", "/reminders/push/subscriptions")).toBe(false);
    expect(blockedWhileActing("GET", "/reminders/me")).toBe(false);
    expect(blockedWhileActing("PUT", "/reminders/preferences")).toBe(false);
    expect(blockedWhileActing("GET", "/reminders/feedback")).toBe(false);
    expect(blockedWhileActing("POST", "/auth/logout")).toBe(false);
    expect(blockedWhileActing("POST", "/auth/impersonation/stop")).toBe(false);
    expect(blockedWhileActing("GET", "/platformish")).toBe(false);
  });

  it("records every change with the administrator as the performer", async () => {
    const { token, claims } = await visit();
    await request(app).patch("/users/me/theme").set(auth(token)).send({ theme: "light" });
    await request(app).get("/users/me").set(auth(token));
    await settle();
    const log = await rows(sql`SELECT * FROM ActivityLog WHERE action_type = 'LOGIN_AS_ACTION' AND user_id = ${teacher} AND actor_id = ${admin} ORDER BY activity_id DESC`);
    const mine = log.filter((l) => JSON.parse(l.metadata).sessionId === claims.imp);
    expect(mine).toHaveLength(1);
    expect(JSON.parse(mine[0].metadata)).toMatchObject({ method: "PATCH", route: "/users/me/theme", actorId: admin });
  });

  it("is not counted as the person's own usage", async () => {
    const { token } = await visit();
    const tenant = (await getTenant(1))!;
    const as = (t: string) => runWithTenant(tenant, () => resolveActivityUser({ get: (h: string) => (h === "Authorization" ? `Bearer ${t}` : undefined), cookies: {} }));
    expect(await as(token)).toBeNull();
    expect(await as(await browserToken(teacher))).toBe(teacher);
  });

  it("ends by itself: after its time, or when the administrator signs out everywhere or is deactivated", async () => {
    const a = await visit();
    await db.execute(sql`UPDATE ImpersonationSession SET expires_at = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE session_id = ${a.claims.imp}`);
    clearImpersonationCaches();
    expect((await me(a.token)).body.code).toBe("IMPERSONATION_ENDED");

    const b = await visit();
    await db.execute(sql`UPDATE \`User\` SET token_version = token_version + 1 WHERE user_id = ${admin}`);
    clearImpersonationCaches();
    expect((await me(b.token)).body.code).toBe("IMPERSONATION_ENDED");
    // ...and there is no way back into that account from the dead visit.
    expect((await stop(b.token)).status).toBe(401);

    const c = await visit();
    await db.update(User).set({ status: "SUSPENDED" }).where(eq(User.user_id, admin));
    clearImpersonationCaches();
    expect((await me(c.token)).body.code).toBe("IMPERSONATION_ENDED");
    await db.update(User).set({ status: "ACTIVE" }).where(eq(User.user_id, admin));
  });

  it("can't be forged or moved to another person", async () => {
    const { claims } = await visit();
    const sign = (c: any) => jwt.sign(c, process.env.JWT_SECRET!);
    const { iat: _i, exp: _e, ...base } = claims;
    const tries = [
      { ...base, userId: student }, // another person
      { ...base, act: { sub: String(teacher) } }, // another "administrator"
      { ...base, sid: newSid() }, // another browser session
      { ...base, imp: 999999 }, // no such record
      { ...base, imp: "x" },
    ];
    for (const t of tries) {
      const r = await me(sign({ ...t, exp: Math.floor(Date.now() / 1000) + 600 }));
      expect([r.status, r.body.code], JSON.stringify(t)).toEqual([401, "IMPERSONATION_ENDED"]);
    }
  });
});

describe("the other apps (SSO)", () => {
  const authorize = (token: string) => request(app).get("/sso/authorize").query({ client_id: clientId, redirect_uri: "http://localhost/cb" }).set(auth(token));
  const exchange = (code: string) => request(app).post("/sso/token").send({ code, client_id: clientId, client_secret: "la-secret" });

  it("receive an acting token that lives and dies with the visit", async () => {
    const { token, claims } = await visit();
    const a = await authorize(token);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const t = await exchange(a.body.data.code);
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    const spoke = jwt.decode(t.body.data.token) as any;
    expect(spoke).toMatchObject({ userId: teacher, sid: claims.sid, imp: claims.imp, act: { sub: String(admin) }, aud: clientId });
    expect(spoke.exp).toBeLessThanOrEqual(claims.exp + 2);
    expect(spoke.permissions).not.toContain(LOGIN_AS_CAP);
    expect(t.body.data.user.user_id).toBe(teacher);
    expect((await request(app).get("/auth/verify").set(auth(t.body.data.token))).status).toBe(200);
    // The way back is not for another app's copy of the token.
    const viaSpoke = await stop(t.body.data.token);
    expect([viaSpoke.status, viaSpoke.body.code]).toEqual([403, "NOT_A_BROWSER_SESSION"]);
    expect((await me(token)).status).toBe(200);

    const pending = await authorize(token);
    expect((await stop(token)).status).toBe(200);
    // After the return: the app's copy is refused, and a code from the visit is worthless.
    expect((await request(app).get("/auth/verify").set(auth(t.body.data.token))).body.code).toBe("IMPERSONATION_ENDED");
    expect((await exchange(pending.body.data.code)).status).toBe(401);
  });

  it("an ordinary session still gets an ordinary token", async () => {
    const a = await authorize(await browserToken(teacher));
    const t = await exchange(a.body.data.code);
    const spoke = jwt.decode(t.body.data.token) as any;
    expect(spoke.imp).toBeUndefined();
    expect(spoke.act).toBeUndefined();
    expect(spoke.exp - spoke.iat).toBe(24 * 3600);
  });
});

describe("the way back", () => {
  it("returns the administrator to their own account and closes the visit everywhere", async () => {
    const { adminToken, token, claims } = await visit();
    await settle();
    logoutCalls.length = 0;
    const res = await stop(token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const back = jwt.decode(res.body.data.token) as any;
    expect(back).toMatchObject({ userId: admin, tid: 1, amr: "pwd" });
    expect(back.imp).toBeUndefined();
    expect(back.act).toBeUndefined();
    expect(back.exp - back.iat).toBe(24 * 3600);
    expect([claims.sid, (jwt.decode(adminToken) as any).sid]).not.toContain(back.sid);
    expect(res.body.data.user.user_id).toBe(admin);
    expect(cookieOf(res, "nga_auth_token")).toBe(res.body.data.token);
    expect(parseSchoolCookie(cookieOf(res, "nga_school"))).toEqual({ tid: 1, sid: back.sid });
    expect((await me(res.body.data.token)).status).toBe(200);

    // The visit is over: its token, a second return, and the record.
    expect((await me(token)).body.code).toBe("IMPERSONATION_ENDED");
    expect((await stop(token)).status).toBe(401);
    const [row] = await rows(sql`SELECT end_reason, ended_at FROM ImpersonationSession WHERE session_id = ${claims.imp}`);
    expect(row.end_reason).toBe("returned");
    expect(row.ended_at).toBeTruthy();

    // The other apps end the acting session only (by its sid): the person's own stay.
    await settle();
    expect(logoutCalls).toHaveLength(1);
    expect(logoutCalls[0]).toMatchObject({ sub: String(teacher), tid: 1, sid: claims.sid });
    expect(await rows(sql`SELECT 1 FROM AccessAudit WHERE action = 'login_as.end' AND actor_id = ${admin} AND subject_user_id = ${teacher}`)).not.toHaveLength(0);
    expect(await rows(sql`SELECT 1 FROM ActivityLog WHERE action_type = 'LOGIN_AS_RETURN' AND user_id = ${admin}`)).not.toHaveLength(0);
  });

  it("is only for a visit", async () => {
    const r = await stop(await browserToken(admin));
    expect([r.status, r.body.code]).toEqual([409, "NOT_ACTING"]);
    expect((await request(app).post("/auth/impersonation/stop").send({})).status).toBe(401);
  });

  it("signing out during a visit ends the visit and nothing of the person's", async () => {
    const own = await browserToken(teacher);
    const { token, claims } = await visit();
    await settle();
    logoutCalls.length = 0;
    const out = await request(app).post("/auth/logout").set(auth(token));
    expect(out.status).toBe(200);
    expect(([] as string[]).concat((out.headers["set-cookie"] as any) ?? []).some((c) => c.startsWith("nga_auth_token=;"))).toBe(true);
    expect((await me(token)).status).toBe(401);
    // The person is still signed in on their own device.
    expect((await me(own)).status).toBe(200);
    const [row] = await rows(sql`SELECT end_reason FROM ImpersonationSession WHERE session_id = ${claims.imp}`);
    expect(row.end_reason).toBe("signed_out");
    await settle();
    expect(logoutCalls).toHaveLength(1);
    expect(logoutCalls[0]).toMatchObject({ sub: String(teacher), sid: claims.sid });
  });
});
