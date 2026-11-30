import { asyncHandler } from "../middleware/asyncHandler";
import { successResponse } from "../utils/response";
import { tenantTimezone } from "../tenancy/timezone";
import { scopedKey } from "../tenancy/scoped";
import { AuthorizationError, ValidationError } from "../errors/CustomError";
import { buildHomeOverview } from "../services/home/buildHomeOverview";
import { engineReady, requestSnapshot } from "../services/access/policy";
import { decide } from "../vendor/nga-access";
import { writeAudit } from "../services/access/registry";
import { configuredApps, fetchAppSummary } from "../services/home/apps";
import { fetchStaffClock } from "../services/home/clockRelay";
import { db } from "../db";
import { UserProfile } from "../db/schema";
import { eq } from "drizzle-orm";
import { resolveHomeAccess } from "../services/home/access";
import { resolvePeriod } from "../services/academicPeriod";

const optInt = (raw: unknown): number | undefined => {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new ValidationError("Invalid id");
  return n;
};

/**
 * GET /home/overview -- the signed-in user's Home (HOME_OVERVIEW_IMPLEMENTATION_PLAN.md).
 *
 * Query: academic_year_id, academic_term_id (top-nav period switcher),
 * refresh=1 (bypass the one-minute cache), as=<userId> (read-only preview of
 * another user's Home: needs ACCESS_PREVIEW_AS in the v2 engine; audited).
 */
export const getHomeOverview = asyncHandler(async (req: any, res: any) => {
  const viewerId = req.user.userId as number;
  const previewOf = optInt(req.query.as);
  let subjectId = viewerId;

  if (previewOf && previewOf !== viewerId) {
    const allowed =
      (await engineReady()) && decide(await requestSnapshot(req, "mis"), "ACCESS_PREVIEW_AS").allowed;
    if (!allowed) throw new AuthorizationError("You cannot preview another user's Home");
    await writeAudit({
      actorId: viewerId,
      subjectUserId: previewOf,
      action: "preview.as",
      target: { page: "home" },
    });
    subjectId = previewOf;
  }

  const overview = await buildHomeOverview(subjectId, {
    yearId: optInt(req.query.academic_year_id),
    termId: optInt(req.query.academic_term_id),
    refresh: req.query.refresh === "1" || req.query.refresh === "true",
    previewOf: subjectId !== viewerId ? subjectId : undefined,
  });
  successResponse(res, "Home overview", overview);
});

// ── Other apps (H3) ─────────────────────────────────────────────────────────

const lensHintCache = new Map<string, { at: number; lenses: Array<{ key: string; type: string; class_group_ids: number[] | null }> }>();

/** The token the user signed in with -- relayed as-is, so each app decides for this same user. */
const sessionToken = (req: any): string | null => {
  const header = req.headers?.authorization as string | undefined;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  return req.cookies?.nga_auth_token ?? null;
};

/**
 * POST /home/apps/:source/summary -- relay one app's Home summary for the
 * signed-in user (Task Mentor, D&A, Tupo). The lens hints are computed here
 * from the user's own access, never taken from the browser.
 */
export const getHomeAppSummary = asyncHandler(async (req: any, res: any) => {
  const app = configuredApps().find((a) => a.source === req.params.source);
  if (!app) {
    return successResponse(res, "App not configured", { source: req.params.source, status: "unavailable", message: "This app is not connected to Home" });
  }
  const token = sessionToken(req);
  if (!token) throw new AuthorizationError("No session token to relay");

  const userId = req.user.userId as number;
  const yearId = optInt(req.body?.academic_year_id);
  const cacheKey = scopedKey("lens-hint") + `|${userId}|${yearId ?? "cur"}`;
  let hint = lensHintCache.get(cacheKey);
  if (!hint || Date.now() - hint.at > 60_000) {
    const { year } = await resolvePeriod(yearId);
    const access = await resolveHomeAccess(userId, year?.academic_year_id ?? null);
    hint = {
      at: Date.now(),
      lenses: access.lenses.map((l) => ({ key: l.key, type: l.type, class_group_ids: l.classGroupIds })),
    };
    lensHintCache.set(cacheKey, hint);
    if (lensHintCache.size > 2000) lensHintCache.clear();
  }

  const lessons = Array.isArray(req.body?.lessons) ? req.body.lessons.slice(0, 40) : [];
  const result = await fetchAppSummary(
    app,
    token,
    {
      date: typeof req.body?.date === "string" ? req.body.date.slice(0, 10) : undefined,
      tz: tenantTimezone(),
      lenses: hint.lenses,
      lessons,
    },
    new Set(hint.lenses.map((l) => l.key)),
  );
  successResponse(res, "App summary", result);
});

/** Students and parents never check in: answered here, without asking Tendo. */
const NOT_STAFF = new Set(["STUDENT", "PARENT"]);

/**
 * GET /home/clock -- the signed-in person's staff check-in today (top-bar
 * button, Home card). Staff only; everyone else gets { eligible: false }.
 */
export const getHomeClock = asyncHandler(async (req: any, res: any) => {
  res.set("Cache-Control", "no-store");
  const userId = req.user?.userId as number | undefined;
  const [profile] = userId
    ? await db.select({ user_type: UserProfile.user_type }).from(UserProfile).where(eq(UserProfile.user_id, userId)).limit(1)
    : [];
  if (!userId || NOT_STAFF.has(String(profile?.user_type ?? "").toUpperCase())) {
    return successResponse(res, "Staff check-in", { status: "ok", clock: { eligible: false } });
  }
  const token = sessionToken(req);
  if (!token) throw new AuthorizationError("No session token to relay");
  successResponse(res, "Staff check-in", await fetchStaffClock(token));
});
