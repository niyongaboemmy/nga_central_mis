/**
 * "Sign in as this user" (docs/LOGIN_AS_USER.md, migration 152).
 *
 * A super administrator (capability LOGIN_AS_USER) opens a session AS another person
 * of the same school, to see and test exactly what that person sees and can do. The
 * session is an ordinary MIS session of the target person plus two claims:
 *
 *   act: { sub: "<administrator's user id>" }   who is really at the keyboard
 *   imp: <ImpersonationSession.session_id>      the server-side record
 *
 * The record decides, not the token: authenticate() asks impersonationRefusal() on
 * every request (cached 10 s; ending the session drops the entry at once). Ended,
 * expired, the administrator signed out everywhere / was deactivated / lost the
 * capability -> 401 IMPERSONATION_ENDED. The same holds for the copies of the token
 * the other apps receive through SSO (ssoController adds the claims).
 *
 * The administrator's own browser session is REPLACED by the acting one: its `sid`
 * is retired (retiredSid), so the tokens Task Mentor / Tendo / Tupo still hold for it
 * are refused and those apps follow to the acting session. The real person's own
 * sessions on their devices are never touched.
 *
 * Things a visitor must not do in someone else's name -- change the password, bind a
 * device / Telegram / Google account / personal AI key, mint long-lived credentials --
 * are refused while acting (blockedWhileActing).
 */
import { RowDataPacket } from "mysql2/promise";
import { poolFor } from "../db/pools";
import { responseTenant } from "../tenancy/claims";
import { isSessionId } from "../tenancy/schoolCookie";
import { getUserRoleNames, SUPER_ADMIN_ROLE } from "../utils/auth";
import { recordActivity } from "../utils/activityLogger";
import logger from "../utils/logger";

export const LOGIN_AS_CAP = "LOGIN_AS_USER";

/** How long one acting session lasts (LOGIN_AS_MAX_MINUTES, 5..480; default 60). */
export const maxMinutes = (): number => {
  const n = Number(process.env.LOGIN_AS_MAX_MINUTES);
  return Number.isFinite(n) && n > 0 ? Math.min(480, Math.max(5, Math.round(n))) : 60;
};

const tidNow = () => responseTenant().tid;
const pool = () => poolFor(tidNow());

export interface ImpersonationClaim {
  id: number;
  actorId: number;
}

/** The acting claims of a decoded token, or null (also for a malformed pair). */
export const impersonationClaimOf = (decoded: any): ImpersonationClaim | null => {
  if (!decoded || typeof decoded !== "object" || decoded.imp === undefined || decoded.imp === null) return null;
  const id = Number(decoded.imp);
  const actorId = Number(decoded.act?.sub);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(actorId) || actorId <= 0) return { id: 0, actorId: 0 };
  return { id, actorId };
};

/** Does this token claim to be an acting session at all (well-formed or not)? */
export const claimsImpersonation = (decoded: any): boolean => !!decoded && typeof decoded === "object" && decoded.imp !== undefined && decoded.imp !== null;

interface SessionRow {
  session_id: number;
  sid: string;
  actor_user_id: number;
  actor_sid: string;
  actor_token_version: number;
  actor_amr: string | null;
  target_user_id: number;
  reason: string | null;
  started_at: Date;
  ended_at: Date | null;
  end_reason: string | null;
  left_s: number;
  actor_status: string | null;
  actor_tv: number | null;
}

interface CacheEntry {
  at: number;
  row: SessionRow | null;
  /** Does the administrator still hold LOGIN_AS_USER (checked with the row)? */
  actorAllowed: boolean;
}

const CACHE_MS = 10_000;
const cache = new Map<string, CacheEntry>();
const ckey = (id: number) => `t${tidNow()}:${id}`;

async function readRow(id: number): Promise<SessionRow | null> {
  const [rows] = await pool().query<RowDataPacket[]>(
    `SELECT s.*, TIMESTAMPDIFF(SECOND, NOW(), s.expires_at) AS left_s, a.status AS actor_status, a.token_version AS actor_tv
       FROM ImpersonationSession s LEFT JOIN \`User\` a ON a.user_id = s.actor_user_id
      WHERE s.session_id = ? LIMIT 1`,
    [id],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    session_id: Number(r.session_id),
    sid: String(r.sid),
    actor_user_id: Number(r.actor_user_id),
    actor_sid: String(r.actor_sid),
    actor_token_version: Number(r.actor_token_version ?? 0),
    actor_amr: r.actor_amr ? String(r.actor_amr) : null,
    target_user_id: Number(r.target_user_id),
    reason: r.reason ?? null,
    started_at: r.started_at,
    ended_at: r.ended_at ?? null,
    end_reason: r.end_reason ?? null,
    left_s: Number(r.left_s ?? 0),
    actor_status: r.actor_status ?? null,
    actor_tv: r.actor_tv === null || r.actor_tv === undefined ? null : Number(r.actor_tv),
  };
}

/** May this person open acting sessions (the v2 engine decides, whatever the MIS mode)? */
export async function holdsLoginAs(userId: number): Promise<boolean> {
  const { getSnapshot } = await import("./access/snapshotCache");
  const { decideAny } = await import("./access/policy");
  const snapshot = await getSnapshot(userId, "mis");
  return decideAny(snapshot, [LOGIN_AS_CAP], { type: "SCHOOL" } as any, null).allowed;
}

async function entryFor(id: number): Promise<CacheEntry> {
  const key = ckey(id);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  const row = await readRow(id);
  let actorAllowed = true;
  if (row && !row.ended_at) {
    try {
      actorAllowed = await holdsLoginAs(row.actor_user_id);
    } catch (err) {
      // The session's own state was read; a failing capability read must not end it.
      logger.warn(`[login-as] capability re-check failed: ${(err as Error)?.message ?? err}`);
    }
  }
  const entry = { at: Date.now(), row, actorAllowed };
  cache.set(key, entry);
  if (cache.size > 2_000) cache.delete(cache.keys().next().value as string);
  return entry;
}

/** Seconds left on a row read `ageMs` ago. */
const leftNow = (e: CacheEntry) => (e.row ? e.row.left_s - Math.floor((Date.now() - e.at) / 1000) : 0);

export interface Refusal {
  /** 200 = answered as done without doing it (skippedWhileActing). */
  status: number;
  code: string;
  message: string;
}

const ENDED: Refusal = { status: 401, code: "IMPERSONATION_ENDED", message: "This sign-in as another user has ended. Sign in again." };

/**
 * Why a token carrying the acting claims may not be used for this request, or null.
 * `decoded` is the verified token; the caller has already entered the tenant.
 */
export async function impersonationRefusal(decoded: any, req: { method: string; originalUrl?: string; url?: string }): Promise<Refusal | null> {
  const claim = impersonationClaimOf(decoded);
  if (!claim || !claim.id) return ENDED;
  const e = await entryFor(claim.id);
  const s = e.row;
  if (
    !s ||
    s.ended_at ||
    leftNow(e) <= 0 ||
    s.target_user_id !== Number(decoded.userId) ||
    s.actor_user_id !== claim.actorId ||
    s.sid !== decoded.sid ||
    s.actor_status !== "ACTIVE" ||
    s.actor_tv !== s.actor_token_version ||
    !e.actorAllowed
  ) {
    return ENDED;
  }
  const path = String(req.originalUrl ?? req.url ?? "").split("?")[0];
  if (blockedWhileActing(req.method, path)) {
    return { status: 403, code: "IMPERSONATION_BLOCKED", message: "This isn't available while you are signed in as another user. Return to your own account first." };
  }
  if (skippedWhileActing(req.method, path)) {
    return { status: 200, code: "IMPERSONATION_SKIPPED", message: "Not done while signed in as another user." };
  }
  return null;
}

/**
 * A visit sees and does everything the person can, except the few things that would
 * outlive it or lock the person out: their password, new long-lived sign-ins and keys
 * in their name, and tying an outside account (Telegram, Google, a calendar feed) to
 * their account. method "*" = every method; "W" = everything but GET / HEAD / OPTIONS.
 */
const BLOCKED: Array<["*" | "W", string]> = [
  // Credentials and step-up of the person being visited.
  ["*", "/auth/change-password"],
  ["*", "/auth/confirm-db-access"],
  ["*", "/database"],
  // New sessions / other schools in their name.
  ["*", "/auth/desktop-handoff"],
  ["*", "/auth/switch-school"],
  ["*", "/auth/link-school"],
  ["*", "/auth/impersonation/start"],
  // Long-lived credentials and outside accounts bound to their account.
  ["*", "/oauth"],
  ["W", "/my-ai/credentials"],
  ["*", "/my-ai/oauth"],
  ["W", "/systems/integration-tokens"],
  ["*", "/reminders/telegram"],
  ["*", "/reminders/google"],
  ["W", "/reminders/feed"],
  ["W", "/users/me/attendance-google"],
  // The platform console is never opened in someone else's name.
  ["*", "/platform"],
];

/**
 * Done by the browser by itself, not by the visitor: registering this device for the
 * person's push notifications (every page open). Never carried out during a visit --
 * the administrator's device must not receive the person's reminders -- and answered
 * as done, so nothing is shown.
 */
const SKIPPED: string[] = ["/reminders/push/subscriptions"];

const isSafe = (method: string) => ["GET", "HEAD", "OPTIONS"].includes(String(method).toUpperCase());

export function blockedWhileActing(method: string, path: string): boolean {
  const p = path.replace(/\/+$/, "") || "/";
  return BLOCKED.some(([m, prefix]) => (m === "*" || !isSafe(method)) && (p === prefix || p.startsWith(`${prefix}/`)));
}

/** A background write of the browser that a visit answers as done without doing it. */
export function skippedWhileActing(method: string, path: string): boolean {
  if (isSafe(method)) return false;
  const p = path.replace(/\/+$/, "") || "/";
  return SKIPPED.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

// ---------------------------------------------------------------------------
// Retired browser sessions
// ---------------------------------------------------------------------------

const RETIRED_MS = 15_000;
const retired = new Map<number, { at: number; sids: Set<string> }>();

/**
 * Was this browser session replaced by an acting session? Starting one retires the
 * administrator's own `sid`: the MIS tab moved on, and the copies of that session's
 * token the other apps hold must stop working so they sign in again -- as the person
 * being visited. One small query per school every 15 s (never per request); a server
 * without migration 152 answers "no".
 */
export async function retiredSid(sid: unknown): Promise<boolean> {
  if (!isSessionId(sid)) return false;
  const tid = tidNow();
  let hit = retired.get(tid);
  if (!hit || Date.now() - hit.at > RETIRED_MS) {
    let sids = new Set<string>();
    try {
      // Tokens live 24 h: older rows can no longer matter.
      const [rows] = await poolFor(tid).query<RowDataPacket[]>(
        "SELECT actor_sid FROM ImpersonationSession WHERE started_at > DATE_SUB(NOW(), INTERVAL 25 HOUR)",
      );
      sids = new Set(rows.map((r) => String(r.actor_sid)));
    } catch {
      sids = hit?.sids ?? new Set<string>();
    }
    hit = { at: Date.now(), sids };
    retired.set(tid, hit);
  }
  return hit.sids.has(sid);
}

// ---------------------------------------------------------------------------
// Who may be visited
// ---------------------------------------------------------------------------

export interface TargetAccount {
  user_id: number;
  username: string;
  email: string | null;
  status: string;
  name: string;
}

export async function accountOf(userId: number): Promise<TargetAccount | null> {
  const [rows] = await pool().query<RowDataPacket[]>(
    "SELECT u.user_id, u.username, u.email, u.status, p.first_name, p.last_name FROM `User` u LEFT JOIN UserProfile p ON p.user_id = u.user_id WHERE u.user_id = ? LIMIT 1",
    [userId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    user_id: Number(r.user_id),
    username: String(r.username),
    email: r.email ?? null,
    status: String(r.status),
    name: [r.first_name, r.last_name].filter(Boolean).join(" ") || String(r.username),
  };
}

/**
 * Why `actorId` may not sign in as `targetId` (null = allowed). Never "up": a super
 * administrator, another holder of this capability, or anyone with platform access is
 * out of reach, so the feature can't be used to borrow more power or to act under
 * a peer's name.
 */
export async function targetRefusal(actorId: number, target: TargetAccount | null): Promise<Refusal | null> {
  if (!target) return { status: 404, code: "USER_NOT_FOUND", message: "This user was not found." };
  if (target.user_id === actorId) return { status: 400, code: "SAME_USER", message: "You are already signed in as yourself." };
  if (target.status !== "ACTIVE") return { status: 409, code: "TARGET_INACTIVE", message: "This account is not active, so nobody can sign in to it." };
  if (!target.email) return { status: 409, code: "TARGET_NO_SIGN_IN", message: "This account has no e-mail address and can't sign in, so there is nothing to open." };
  const roles = await getUserRoleNames(target.user_id);
  const protectedRefusal: Refusal = { status: 403, code: "TARGET_PROTECTED", message: "You can't sign in as another super administrator." };
  if (roles.includes(SUPER_ADMIN_ROLE)) return protectedRefusal;
  const { getSnapshot } = await import("./access/snapshotCache");
  const { decideAny } = await import("./access/policy");
  const snapshot = await getSnapshot(target.user_id, "mis");
  if (decideAny(snapshot, [LOGIN_AS_CAP], { type: "SCHOOL" } as any, null).allowed) return protectedRefusal;
  if (Object.keys(snapshot.caps ?? {}).some((c) => c.startsWith("PLATFORM_"))) {
    return { status: 403, code: "TARGET_PROTECTED", message: "You can't sign in as someone with platform access." };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export interface StartInput {
  actorId: number;
  actorSid: string;
  actorTokenVersion: number;
  actorAmr: string | null;
  targetId: number;
  sid: string;
  reason: string | null;
  ip: string | null;
  userAgent: string | null;
}

/** Record a new acting session; returns its id and lifetime in seconds. */
export async function startSession(input: StartInput): Promise<{ id: number; seconds: number }> {
  const seconds = maxMinutes() * 60;
  const [res]: any = await pool().query(
    `INSERT INTO ImpersonationSession
       (sid, actor_user_id, actor_sid, actor_token_version, actor_amr, target_user_id, reason, ip, user_agent, started_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? SECOND))`,
    [input.sid, input.actorId, input.actorSid, input.actorTokenVersion, input.actorAmr, input.targetId, input.reason, input.ip, (input.userAgent ?? "").slice(0, 255) || null, seconds],
  );
  retired.delete(tidNow());
  return { id: Number(res.insertId), seconds };
}

/** End a session (idempotent). Returns true when this call ended it. */
export async function endSession(id: number, reason: "returned" | "signed_out" | "replaced"): Promise<boolean> {
  const [res]: any = await pool().query("UPDATE ImpersonationSession SET ended_at = NOW(), end_reason = ? WHERE session_id = ? AND ended_at IS NULL", [reason, id]);
  cache.delete(ckey(id));
  return Number(res.affectedRows) > 0;
}

/** The session behind a verified acting token, fresh from the database (no cache). */
export async function sessionOf(decoded: any): Promise<SessionRow | null> {
  const claim = impersonationClaimOf(decoded);
  if (!claim || !claim.id) return null;
  const row = await readRow(claim.id);
  cache.delete(ckey(claim.id));
  return row;
}

/**
 * The acting session a browser session id belongs to, for the SSO exchange: the token
 * another app receives must carry the same claims (and no longer life) as the acting
 * session it was issued from. null = an ordinary session; "ended" = refuse the exchange.
 */
export async function actingSessionForSid(sid: string | null, userId: number): Promise<{ id: number; actorId: number; seconds: number } | "ended" | null> {
  if (!isSessionId(sid)) return null;
  let rows: RowDataPacket[];
  try {
    [rows] = await pool().query<RowDataPacket[]>(
      "SELECT session_id, actor_user_id, target_user_id, ended_at, TIMESTAMPDIFF(SECOND, NOW(), expires_at) AS left_s FROM ImpersonationSession WHERE sid = ? LIMIT 1",
      [sid],
    );
  } catch {
    return null; // a server without migration 152 has no acting sessions
  }
  const r = rows[0];
  if (!r) return null;
  const seconds = Number(r.left_s ?? 0);
  if (r.ended_at || seconds <= 0 || Number(r.target_user_id) !== userId) return "ended";
  return { id: Number(r.session_id), actorId: Number(r.actor_user_id), seconds };
}

/** What the banner shows: who is visiting whom, and for how long. */
export async function describeSession(decoded: any) {
  const claim = impersonationClaimOf(decoded);
  if (!claim || !claim.id) return null;
  const e = await entryFor(claim.id);
  if (!e.row || e.row.ended_at) return null;
  const [actor, target] = [await accountOf(e.row.actor_user_id), await accountOf(e.row.target_user_id)];
  const left = Math.max(0, leftNow(e));
  return {
    id: e.row.session_id,
    actor: actor ? { id: actor.user_id, name: actor.name } : null,
    target: target ? { id: target.user_id, name: target.name } : null,
    reason: e.row.reason,
    startedAt: new Date(e.row.started_at).toISOString(),
    secondsLeft: left,
    expiresAt: new Date(Date.now() + left * 1000).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

/** AccessAudit row in the school's own database (best-effort, like support sessions). */
export async function auditLoginAs(actorId: number, targetId: number, action: "login_as.start" | "login_as.end" | "login_as.refused", after: Record<string, unknown>, reason: string | null): Promise<void> {
  try {
    await pool().query("INSERT INTO AccessAudit (actor_id, subject_user_id, action, target, after_json, reason) VALUES (?, ?, ?, ?, ?, ?)", [
      actorId,
      targetId,
      action,
      JSON.stringify({ kind: "login_as" }),
      JSON.stringify(after),
      reason,
    ]);
  } catch (err) {
    logger.warn(`[login-as] AccessAudit failed: ${(err as Error)?.message ?? err}`);
  }
}

// Requests nobody needs listed one by one (polls, trackers, heartbeats).
const QUIET = [/^\/activity(\/|$)/, /^\/auth\/(verify|impersonation)(\/|$)/, /^\/reminders\/push\/heartbeat$/, /^\/monitor\/stream/];

/**
 * Every change made while acting is written to the person's activity log with the
 * administrator as the performer, so "who really did this" always has an answer.
 */
export function recordActingWrite(req: { method: string; originalUrl?: string; url?: string }, targetId: number, claim: ImpersonationClaim): void {
  if (isSafe(req.method)) return;
  const route = String(req.originalUrl ?? req.url ?? "").split("?")[0].slice(0, 200);
  if (QUIET.some((re) => re.test(route))) return;
  void recordActivity(
    targetId,
    "LOGIN_AS_ACTION",
    `An administrator signed in as this user made a change (${String(req.method).toUpperCase()} ${route})`,
    "User",
    targetId,
    { method: req.method, route, sessionId: claim.id, actorId: claim.actorId },
    claim.actorId,
  );
}

/** Tests. */
export const clearImpersonationCaches = () => {
  cache.clear();
  retired.clear();
};
