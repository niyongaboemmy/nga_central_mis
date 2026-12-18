/**
 * "Sign in as this user" (docs/LOGIN_AS_USER.md, services/impersonation.ts).
 *
 *   POST /auth/impersonation/start { userId, reason? }   LOGIN_AS_USER holders only
 *   GET  /auth/impersonation                              who is acting as whom (banner)
 *   POST /auth/impersonation/stop                         back to the administrator's account
 *
 * Start: this browser's session becomes a session of the chosen person (same school),
 * through the same completeLogin as every sign-in. The administrator's own browser
 * session is retired and the other apps are told to end it (back-channel logout with
 * its sid), so Task Mentor, Tendo and Tupo follow to the person being visited. The
 * person's own sessions are untouched, and so are the administrator's other devices.
 *
 * Stop: only from the acting browser session itself (never from the copy of its token
 * another app holds). The record is closed, the other apps end the acting session (by
 * its sid), and the administrator gets a fresh session of their own -- provided they
 * are still active, have not signed out everywhere since, and the record says so.
 */
import { asyncHandler } from "../middleware/asyncHandler";
import { completeLogin } from "./authController";
import { getUserSessionState } from "../middleware/auth";
import { notifyLogout } from "../services/sso/backchannelLogout";
import { clientIpOf, deviceIdOf, trackAuth } from "../services/activity/authEvents";
import { checkBlocked } from "../services/activity/blocklist";
import { recordActivity } from "../utils/activityLogger";
import { successResponse } from "../utils/response";
import { clearSchoolCookie, isSessionId, newSessionId } from "../tenancy/schoolCookie";
import config from "../config";
import { platformAudit } from "../tenancy/audit";
import { responseTenant } from "../tenancy/claims";
import {
  accountOf,
  auditLoginAs,
  claimsImpersonation,
  describeSession,
  endSession,
  holdsLoginAs,
  sessionOf,
  startSession,
  targetRefusal,
} from "../services/impersonation";
import logger from "../utils/logger";

const refuse = (res: any, status: number, code: string, message: string) => res.status(status).json({ success: false, code, message });

/** A token another app received through SSO carries `aud`; the browser's own never does. */
const isBrowserSession = (decoded: any) => decoded?.aud === undefined || decoded?.aud === null;

// Refused starts: 10 per 15 minutes per (school, administrator) -- nobody probes accounts with this.
const refusals = new Map<string, number[]>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_REFUSALS = 10;
const recent = (key: string): number[] => {
  const list = (refusals.get(key) ?? []).filter((t) => Date.now() - t < WINDOW_MS);
  refusals.set(key, list);
  return list;
};
/** Tests only. */
export const resetLoginAsRefusals = () => refusals.clear();

export const startImpersonation = asyncHandler(async (req: any, res: any) => {
  const actorId = Number(req.user.userId);
  const targetId = Number(req.body?.userId);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 255) || null : null;

  // One level only, from the administrator's own browser session.
  if (claimsImpersonation(req.user) || req.user.support) {
    return refuse(res, 409, "ALREADY_ACTING", "Return to your own account before signing in as someone else.");
  }
  if (!isBrowserSession(req.user)) return refuse(res, 403, "NOT_A_BROWSER_SESSION", "Sign in as a user from the Amashuri app itself.");
  // Defence in depth: the route guard already asked the access engine.
  if (!(await holdsLoginAs(actorId))) return refuse(res, 403, "FORBIDDEN", "Forbidden");
  if (!Number.isSafeInteger(targetId) || targetId <= 0) return refuse(res, 400, "USER_REQUIRED", "Choose the user to sign in as.");
  // Its sid is what the other apps are told to end; a session from before sids existed can't be scoped.
  const actorSid = isSessionId(req.user.sid) ? (req.user.sid as string) : null;
  if (!actorSid) return refuse(res, 409, "SIGN_IN_AGAIN", "Sign out and sign in again, then retry.");
  if (await checkBlocked(deviceIdOf(req), clientIpOf(req)).catch(() => null)) {
    return refuse(res, 403, "BLOCKED", "Sign-in from this device or network has been blocked.");
  }
  const key = `${responseTenant().tid}:${actorId}`;
  if (recent(key).length >= MAX_REFUSALS) return refuse(res, 429, "TOO_MANY_ATTEMPTS", "Too many refused attempts. Try again in 15 minutes.");

  const target = await accountOf(targetId);
  const refusal = await targetRefusal(actorId, target);
  if (refusal) {
    recent(key).push(Date.now());
    if (target) void auditLoginAs(actorId, target.user_id, "login_as.refused", { code: refusal.code }, reason);
    return refuse(res, refusal.status, refusal.code, refusal.message);
  }

  const state = await getUserSessionState(actorId);
  const sid = newSessionId();
  const { id, seconds } = await startSession({
    actorId,
    actorSid,
    actorTokenVersion: Number(state?.token_version ?? 0),
    actorAmr: req.user.amr === "google" || req.user.amr === "pwd" ? req.user.amr : null,
    targetId,
    sid,
    reason,
    ip: clientIpOf(req),
    userAgent: String(req.headers?.["user-agent"] ?? ""),
  });

  // The administrator's own session in the other apps ends on this device (by sid).
  void notifyLogout(actorId, { sid: actorSid }).catch(() => undefined);

  const actor = await accountOf(actorId);
  await auditLoginAs(actorId, targetId, "login_as.start", { sessionId: id, minutes: Math.round(seconds / 60) }, reason);
  await recordActivity(targetId, "LOGIN_AS_START", `${actor?.name ?? "An administrator"} signed in as this user`, "User", targetId, { sessionId: id, reason }, actorId).catch(() => undefined);
  await recordActivity(actorId, "LOGIN_AS_START", `Signed in as ${target!.name}`, "User", targetId, { sessionId: id, reason }, actorId).catch(() => undefined);
  void platformAudit({
    action: "auth.login_as.start",
    targetTid: responseTenant().tid,
    actorUserId: actorId,
    ip: clientIpOf(req) ?? null,
    payload: { sessionId: id, targetUserId: targetId },
  });
  trackAuth(req, { kind: "login", outcome: "info", reason: "login_as_start", method: "login_as", userId: actorId, actorId });
  logger.info(`[login-as] session ${id}: user ${actorId} -> ${targetId} (tenant ${responseTenant().tid})`);

  await completeLogin(targetId, res, "LOGIN_AS", req, { acting: { sid, sessionId: id, actorId, seconds } });
});

export const impersonationStatus = asyncHandler(async (req: any, res: any) => {
  const session = claimsImpersonation(req.user) ? await describeSession(req.user) : null;
  successResponse(res, session ? "Signed in as another user" : "Not signed in as another user", { active: !!session, session });
});

/**
 * Close the acting session behind this request and tell the other apps to end it
 * (by sid: the person's own sessions stay). Used by stop and by sign-out.
 */
export async function endActingSession(req: any, why: "returned" | "signed_out") {
  const row = await sessionOf(req.user);
  if (!row) return null;
  const ended = await endSession(row.session_id, why);
  if (ended) {
    void notifyLogout(row.target_user_id, { sid: row.sid }).catch(() => undefined);
    await auditLoginAs(row.actor_user_id, row.target_user_id, "login_as.end", { sessionId: row.session_id, why }, row.reason);
    await recordActivity(row.target_user_id, "LOGIN_AS_END", "The administrator signed in as this user left", "User", row.target_user_id, { sessionId: row.session_id, why }, row.actor_user_id).catch(() => undefined);
    void platformAudit({
      action: "auth.login_as.end",
      targetTid: responseTenant().tid,
      actorUserId: row.actor_user_id,
      ip: clientIpOf(req) ?? null,
      payload: { sessionId: row.session_id, targetUserId: row.target_user_id, why },
    });
    if (why === "signed_out") trackAuth(req, { kind: "logout", outcome: "info", initiator: "user", reason: "login_as_signed_out", userId: row.actor_user_id });
  }
  return row;
}

export const stopImpersonation = asyncHandler(async (req: any, res: any) => {
  if (!claimsImpersonation(req.user)) return refuse(res, 409, "NOT_ACTING", "You are signed in as yourself.");
  // The way back opens the administrator's account: only the acting browser itself may take it.
  if (!isBrowserSession(req.user)) return refuse(res, 403, "NOT_A_BROWSER_SESSION", "Return to your account from the Amashuri app itself.");

  const row = await endActingSession(req, "returned");
  if (!row) return refuse(res, 401, "IMPERSONATION_ENDED", "This sign-in as another user has ended. Sign in again.");

  // authenticate() has just checked these on the (10 s) cached record; the way back
  // re-reads them, since it hands out the administrator's session.
  const actor = await getUserSessionState(row.actor_user_id);
  if (!actor || actor.status !== "ACTIVE" || Number(actor.token_version) !== row.actor_token_version) {
    res.clearCookie("nga_auth_token", { domain: config.cookieDomain, path: "/" });
    clearSchoolCookie(res);
    return refuse(res, 401, "IMPERSONATION_ENDED", "Your own session has ended. Sign in again.");
  }
  await completeLogin(row.actor_user_id, res, "LOGIN_AS_RETURN", req, {
    amr: row.actor_amr === "google" || row.actor_amr === "pwd" ? row.actor_amr : undefined,
    returnedFrom: row.target_user_id,
  });
});
