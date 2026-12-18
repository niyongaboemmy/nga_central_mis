import { trackAuth } from "../services/activity/authEvents";
import { avatarUrls, profileMedia, withAvatar } from "../services/avatar/urls";
import { activitySourceClients } from "../services/activity/apps";
import jwt from "jsonwebtoken";
import { getPublicSystems } from "../utils/publicSystems";
import crypto from "crypto";
import { db, primaryDb } from "../db";
import { PRIMARY_TENANT_ID, parseTid, runWithTenant } from "../vendor/nga-tenancy";
import { responseTenant, tenantBlock, tenantClaims } from "../tenancy/claims";
import { tenantFromClaims } from "../tenancy/express";
import { isSessionId } from "../tenancy/schoolCookie";
import { actingSessionForSid } from "../services/impersonation";

/** The browser session id an SSO code carries ("<tid>.<hex>.s<sid>"), else null. */
const codeSid = (code: string): string | null => {
  const m = /\.s([A-Za-z0-9_-]{8,32})$/.exec(code);
  return m ? m[1] : null;
};
import { systemRefusal } from "../tenancy/systems";
import { hashClientSecret } from "../utils/ssoClientSecret";
import { eq, and } from "drizzle-orm";
import {
  System,
  SSOCode,
  User,
  UserProfile,
  AcademicYear,
  AcademicTerm,
  Program,
  Grade,
} from "../db/schema";
import { getEffectivePermissions } from "../utils/auth";
import { verifyClientSecret } from "../utils/ssoClientSecret";
import { AuthorizationError } from "../errors/CustomError";
import {
  AuthenticationError,
  ValidationError,
  NotFoundError,
} from "../errors/CustomError";
import { successResponse } from "../utils/response";
import { asyncHandler } from "../middleware/asyncHandler";
import config from "../config";
import logger from "../utils/logger";

/**
 * Authorize SSO Request
 * Generates an authorization code for a logged-in user
 */
export const authorizeSSO = asyncHandler(async (req: any, res: any) => {
  const { client_id, redirect_uri, response_type, state } = req.query;
  const userId = req.user.userId;

  if (!client_id || !redirect_uri) {
    throw new ValidationError("client_id and redirect_uri are required");
  }

  if (response_type && response_type !== "code") {
    throw new ValidationError("Only response_type='code' is supported");
  }

  // Verify SSO client (via System table -- global, in the primary tenant's DB)
  const client = await primaryDb()
    .select()
    .from(System)
    .where(eq(System.client_id, client_id))
    .limit(1);

  if (client.length === 0) {
    throw new NotFoundError("SSO System not found");
  }

  if (client[0].status !== "ACTIVE") {
    throw new AuthenticationError("System is disabled");
  }

  // Multi-tenancy ([MIS-A7]): the user's school must have this app assigned
  // (TenantSystem, ACTIVE -- the primary too: no implicit "all", see tenancy/systems.ts)
  // and, for Task Mentor / Tendo / Tupo, in its package (APP entitlement, plan §3.3).
  const refusal = await systemRefusal(client[0]);
  if (refusal) {
    logger.warn(`SSO Reject: system ${client_id} for tenant ${responseTenant().tid}: ${refusal}`);
    const err: any = new AuthorizationError(
      refusal === "APP_NOT_IN_PACKAGE" ? "This app is not in your school's package" : "This app is not enabled for your school",
    );
    err.code = refusal;
    throw err;
  }

  // Verify redirect URI
  const normalizedRedirectUri = redirect_uri.replace(/\/$/, "").trim();

  const allowedUris =
    client[0].allowed_redirect_uris
      ?.split(",")
      .map((u: string) => u.replace(/\/$/, "").trim()) || [];
  if (!allowedUris.includes(normalizedRedirectUri)) {
    logger.warn(
      `SSO Reject: ${normalizedRedirectUri} not in [${allowedUris.join(", ")}]`,
    );
    throw new ValidationError(
      `Redirect URI not allowed. Received: ${redirect_uri}`,
    );
  }

  // Generate auth code. The exchange (/sso/token) is server-to-server with no
  // user context, so a non-primary tenant's code says which tenant DB holds it:
  // "<tid>.<hex>". Primary-tenant codes keep the legacy bare-hex shape.
  const tenantNow = responseTenant();
  const rawCode = crypto.randomBytes(32).toString("hex");
  // The browser session (`sid`) rides along as "<tid>.<hex>.s<sid>" so the
  // spoke's MIS token names it too (school switch -> only this device's spoke
  // sessions end, TENANT_SWITCHING_PLAN.md §4.2). Without a sid: legacy shapes.
  const sid = isSessionId(req.user?.sid) ? req.user.sid : null;
  const code = sid
    ? `${tenantNow.tid}.${rawCode}.s${sid}`
    : tenantNow.tid === PRIMARY_TENANT_ID
      ? rawCode
      : `${tenantNow.tid}.${rawCode}`;
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minute expiration

  await db.insert(SSOCode).values({
    code,
    user_id: userId,
    system_id: client[0].system_id,
    expires_at: expiresAt,
  });

  logger.info(
    `Generated SSO auth code for user ${userId} and client ${client_id}`,
  );

  // "Opened Task Mentor / Tendo / Tupo" -- counted even before an app is instrumented.
  // Only a browser opening an app counts: servers that pre-generate codes for a user
  // (HTTP libraries such as axios) are not launches, and would stamp the server's own
  // IP and place on the person.
  if (!isServerToServer(req)) {
    const launchedApp = activitySourceClients().get(String(client_id));
    trackAuth(req, { kind: "app_launch", outcome: "success", userId, app: launchedApp ?? null, method: String(client_id).slice(0, 20) });
  }

  successResponse(res, "Authorization code generated", { code, state });
});

/** A request made by a program rather than a person's browser (no UA, or an HTTP library's). */
export const isServerToServer = (req: any): boolean => {
  const ua = String(req.headers?.["user-agent"] ?? "").trim();
  return !ua || /^(axios|node-fetch|undici|got|node|python-requests|python-urllib|aiohttp|curl|wget|go-http-client|okhttp|java|apache-httpclient|ruby|php|postmanruntime|insomnia)\b/i.test(ua);
};

/**
 * Exchange Authorization Code for JWT
 */
export const getSSOToken = asyncHandler(async (req: any, res: any) => {
  const { code, client_id, client_secret } = req.body;

  if (!code || !client_id || !client_secret) {
    throw new ValidationError(
      "code, client_id, and client_secret are required",
    );
  }

  // Verify client (via System table). The secret is compared in constant
  // time and may be stored either as a bcrypt hash or (legacy) in plaintext
  // -- see utils/ssoClientSecret.ts.
  const client = await primaryDb()
    .select()
    .from(System)
    .where(eq(System.client_id, client_id))
    .limit(1);

  if (
    client.length === 0 ||
    client[0].status !== "ACTIVE" ||
    !(await verifyClientSecret(client_secret, client[0].client_secret))
  ) {
    throw new AuthenticationError("Invalid client credentials");
  }

  // The code names its tenant ("<tid>.<hex>"; bare hex = primary). Everything
  // below -- the code row, the user, the token -- belongs to that tenant.
  const dot = String(code).indexOf(".");
  const codeTid = dot > 0 ? parseTid(String(code).slice(0, dot)) : PRIMARY_TENANT_ID;
  if (!codeTid) throw new AuthenticationError("Invalid or already used authorization code");
  const resolved = await tenantFromClaims({ tid: codeTid });
  if (resolved.refusal) {
    const err: any = new AuthenticationError(resolved.refusal.message);
    err.code = resolved.refusal.code;
    throw err;
  }
  if (await systemRefusal(client[0], resolved.tenant)) {
    throw new AuthenticationError("Invalid client credentials");
  }
  req.tenant = resolved.tenant;
  await runWithTenant(resolved.tenant, () => exchangeCodeInTenant(req, res, code, client_id, client[0]));
});

const exchangeCodeInTenant = async (req: any, res: any, code: string, client_id: string, client: { system_id: number }) => {
  // Verify code
  const ssoCode = await db
    .select()
    .from(SSOCode)
    .where(
      and(
        eq(SSOCode.code, code),
        eq(SSOCode.system_id, client.system_id),
        eq(SSOCode.is_used, 0),
      ),
    )
    .limit(1);

  if (ssoCode.length === 0) {
    throw new AuthenticationError("Invalid or already used authorization code");
  }

  const currentTime = new Date();
  if (ssoCode[0].expires_at < currentTime) {
    throw new AuthenticationError("Authorization code expired");
  }

  // Mark code as used
  await db
    .update(SSOCode)
    .set({ is_used: 1 })
    .where(eq(SSOCode.code_id, ssoCode[0].code_id));

  const userId = ssoCode[0].user_id;

  // Fetch full user data to generate the same token as regular login
  const user = await db
    .select()
    .from(User)
    .where(eq(User.user_id, userId))
    .limit(1);

  // A user disabled (or deleted) between /sso/authorize and this exchange
  // must not walk away with a fresh 24h token.
  if (user.length === 0 || user[0].status !== "ACTIVE") {
    throw new AuthenticationError("User account is not active");
  }

  // "Sign in as this user": a code issued from an acting session yields an acting token
  // (same claims, no longer life), so ending the visit ends it in the other apps too.
  const acting = await actingSessionForSid(codeSid(code), userId);
  if (acting === "ended") {
    throw new AuthenticationError("Invalid or already used authorization code");
  }

  const permissions = await getEffectivePermissions(userId);

  // Get current academic data (copied logic from authController)
  const academicYears = await db
    .select()
    .from(AcademicYear)
    .orderBy(AcademicYear.start_date);
  const currentAcademicYear = await db
    .select()
    .from(AcademicYear)
    .where(eq(AcademicYear.is_current, 1))
    .limit(1);
  let currentAcademicTerms: any[] = [];
  if (currentAcademicYear.length > 0) {
    currentAcademicTerms = await db
      .select()
      .from(AcademicTerm)
      .where(
        eq(
          AcademicTerm.academic_year_id,
          currentAcademicYear[0].academic_year_id,
        ),
      )
      .orderBy(AcademicTerm.start_date);
  }

  const allPrograms = await db.select().from(Program).orderBy(Program.name);
  const allGrades = await db.select().from(Grade).orderBy(Grade.level_order);

  // Get all active systems
  // No client_secret -- see utils/publicSystems.ts.
  const systems = await getPublicSystems(undefined, userId);

  // Generate JWT
  const token = jwt.sign(
    {
      userId,
      username: user[0].username,
      permissions,
      academicYears,
      currentAcademicYear: currentAcademicYear[0] || null,
      currentAcademicTerms,
      allGrades,
      systems,
      preferred_theme: user[0].preferred_theme,
      // See middleware/auth.ts -- lets an MIS logout revoke this token (and
      // therefore any spoke app session built on it) before its natural
      // 24h expiry.
      tokenVersion: user[0].token_version || 0,
      // Token contract v2 (packages/tenancy/CONTRACT.md §2).
      ...tenantClaims(),
      // The MIS browser session this code was issued from (see authorizeSSO).
      ...(codeSid(code) ? { sid: codeSid(code) } : {}),
      ...(acting ? { act: { sub: String(acting.actorId) }, imp: acting.id } : {}),
    },
    config.jwtSecret,
    // iss/aud identify who minted the token and which client it was minted
    // for. `authenticate` does not pin an audience, because every spoke app
    // calls MIS APIs with this same token.
    { expiresIn: acting ? acting.seconds : "24h", issuer: "nga-mis", audience: client_id },
  );

  logger.info(`SSO Token generated for user ${userId} via client ${client_id}`);

  // Apps drop a cached access snapshot at sign-in when this moved (fail-safe:
  // null on a server without migration 090).
  let accessVersion: number | null = null;
  try {
    const { currentAccessVersion } = await import("../services/access/compile");
    accessVersion = await currentAccessVersion(userId);
  } catch {
    accessVersion = null;
  }

  successResponse(res, "Token generated successfully", {
    token,
    user: withAvatar(user[0]),
    ...profileMedia(user[0]),
    permissions,
    access_version: accessVersion,
    tenant: tenantBlock(),
  });
};

/**
 * Register a new SSO System (Admin Only)
 */
export const registerSSOClient = asyncHandler(async (req: any, res: any) => {
  const {
    client_id,
    name,
    allowed_redirect_uris,
    description,
    icon_url,
    home_url,
  } = req.body;

  if (!client_id || !name || !allowed_redirect_uris || !icon_url || !home_url) {
    throw new ValidationError(
      "client_id, name, allowed_redirect_uris, icon_url, and home_url are required",
    );
  }

  // Systems are global: only the primary tenant manages them.
  if (!responseTenant().isPrimary) throw new AuthorizationError("Only the platform can register SSO clients");
  const db = primaryDb();

  // Check if system with this client_id already exists
  const existing = await db
    .select()
    .from(System)
    .where(eq(System.client_id, client_id))
    .limit(1);

  if (existing.length > 0) {
    throw new ValidationError("SSO client_id already exists");
  }

  // Generate a random client secret
  const client_secret = crypto.randomBytes(32).toString("hex");

  // Stored as a bcrypt hash ([MIS-A12]); the plaintext is shown once, below.
  await db.insert(System).values({
    name,
    description,
    client_id,
    client_secret: await hashClientSecret(client_secret),
    allowed_redirect_uris,
    icon_url,
    home_url,
    status: "ACTIVE",
  });

  logger.info(`Registered new SSO system: ${name} (${client_id})`);

  successResponse(res, "SSO system registered successfully", {
    client_id,
    client_secret,
    name,
    allowed_redirect_uris,
  });
});
