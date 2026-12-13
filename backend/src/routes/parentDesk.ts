/**
 * Parent Help Desk (PARENT_HELP_DESK_PLAN.md §5.3). Three routers:
 *
 * Public, amashuri.com/parents (no account; rate-limited; captcha when configured):
 *   GET  /parent-desk/schools                  schools that take concerns (slug, name, district, logo)
 *   GET  /parent-desk/config                   captcha, limits, categories, whether SMS exists
 *   POST /parent-desk/cases                    submit -> { accessCode, cases[] } (one case per school)
 *   POST /parent-desk/track                    { reference, accessCode } -> every case of that submission
 *   POST /parent-desk/track/reply              { reference, accessCode, caseReference?, text }
 *   POST /parent-desk/track/resend-code        { reference, email } -> always 200
 *   GET  /parent-desk/link/:token              short link (SMS) -> { reference }
 *   POST /parent-desk/sms/status|inbound       provider webhooks (X-Webhook-Secret)
 *
 * School (signed in, the request's own school only; permission-based, decision D1):
 *   GET  /school/parent-desk/summary | cases | cases/:id | staff?q= | export.csv | settings
 *   POST /school/parent-desk/cases/:id/{reply,note,status,assign,triage,escalate,reject,match}
 *   GET  /school/parent-desk/cases/:id/students/:position/suggestions
 *   PUT  /school/parent-desk/settings
 *
 * Platform (tenant 1, PLATFORM_PARENT_DESK_*):
 *   GET  /platform/parent-desk/overview | cases | cases/:id | export.csv
 *   POST /platform/parent-desk/cases/:id/{reply,note,status,reject,return}
 *
 * Envelope { success, data }; errors { success:false, code, message, fields? }.
 */
import express from "express";
import { authenticate } from "../middleware/auth";
import { TokenBucket } from "../middleware/rateLimit";
import { requestSnapshot } from "../services/access/policy";
import { requirePrimaryTenant } from "../services/tenantMgmt/guards";
import { captchaConfig, assertCaptcha } from "../services/tenantMgmt/applicants";
import { CATEGORIES, CAPS, LIMITS, RELATIONSHIPS, CONTACT_PREFS } from "../services/parentDesk/constants";
import { ParentDeskError } from "../services/parentDesk/validate";
import { gradesOf, listSchools, openTenantBySlug } from "../services/parentDesk/directory";
import { submit, resendCode } from "../services/parentDesk/intake";
import { track, trackByKey, trackByPass, parentReply, resolveShortLink, inboundSms } from "../services/parentDesk/tracking";
import { applyDeliveryReport, smsConfigured, webhookSecretOk } from "../services/parentDesk/channels";
import * as cases from "../services/parentDesk/cases";
import { readSettings, saveSettings } from "../services/parentDesk/settings";
import { assignableStaff, staffByIds } from "../services/parentDesk/schoolSide";
import logger from "../utils/logger";
import { consumeStreamTicket, issueStreamTicket, streamTicketTid } from "../services/activity/tokens";
import { getTenant } from "../tenancy/registry";
import { tenantRefusal } from "../tenancy/express";
import { heartbeat, subscribe, type DeskScope } from "../services/parentDesk/live";
import { createTemplate, deleteTemplate, listTemplates, updateTemplate, BUILT_IN } from "../services/parentDesk/templates";

type H = (req: any, res: any) => Promise<unknown>;
const ok = (res: any, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const send = (res: any, err: unknown) => {
  if (err instanceof ParentDeskError) {
    return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) });
  }
  if ((err as any)?.code === "ER_NO_SUCH_TABLE") {
    logger.error("[parentDesk] control plane tables missing: apply platform migration 008", { err });
    return res.status(503).json({ success: false, code: "UNAVAILABLE", message: "The Parent Help Desk is not available yet." });
  }
  logger.error("[parentDesk] request failed", { err });
  return res.status(500).json({ success: false, code: "SERVER_ERROR", message: "Something went wrong. Please try again." });
};
const wrap = (fn: H) => (req: any, res: any) => fn(req, res).catch((e) => send(res, e));
const idOf = (v: unknown) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : -1;
};

// ---------------------------------------------------------------------------
// Rate limits: per IP, in memory (same convention as routes/onboarding.ts).
// The submission also has per-phone / per-e-mail daily limits in the database.
// ---------------------------------------------------------------------------

const PER_MIN: Record<string, number> = { schools: 60, submit: 3, track: 10, reply: 6, resend: 3, link: 30 };
const buckets = new Map<string, TokenBucket>();
export const resetParentDeskRateLimits = () => buckets.clear();
const limited = (name: keyof typeof PER_MIN) => (req: any, res: any, next: any) => {
  if (process.env.NODE_ENV === "test" && !req.get("X-Test-Rate-Limit")) return next();
  let b = buckets.get(name);
  if (!b) buckets.set(name, (b = new TokenBucket(PER_MIN[name], PER_MIN[name] / 60_000)));
  if (!b.take(String(req.ip || req.socket?.remoteAddress || "unknown"))) {
    res.set("Retry-After", "60");
    return res.status(429).json({ success: false, code: "RATE_LIMITED", message: "Too many attempts. Please wait a minute and try again." });
  }
  next();
};

export function publicParentDeskRouter() {
  const r = express.Router();

  r.get("/schools", limited("schools"), wrap(async (_req, res) => {
    res.set("Cache-Control", "public, max-age=120");
    ok(res, await listSchools());
  }));

  // A school's grades for the child window (names only, public like the school list).
  r.get("/schools/:slug/grades", limited("schools"), wrap(async (req, res) => {
    const t = await openTenantBySlug(String(req.params.slug ?? "").toLowerCase());
    if (!t) throw new ParentDeskError(404, "NOT_FOUND", "This school can't receive concerns right now.");
    res.set("Cache-Control", "public, max-age=120");
    ok(res, (await gradesOf(t)).map((g) => ({ id: g.id, label: g.label, program: g.program })));
  }));

  r.get("/config", wrap(async (_req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    ok(res, {
      captcha: captchaConfig(),
      limits: LIMITS,
      categories: CATEGORIES.map((c) => ({ key: c.key, label: c.label, urgent: c.priority === "URGENT", handledBy: c.route })),
      relationships: RELATIONSHIPS,
      contactPrefs: CONTACT_PREFS,
      smsAvailable: smsConfigured(),
    });
  }));

  r.post("/cases", limited("submit"), wrap(async (req, res) => {
    // Honeypot: a hidden field people never fill. Pretend it worked.
    if (req.body?.website) return ok(res, { accessCode: "000000", cases: [] }, 201);
    try {
      await assertCaptcha(req.body?.captchaToken, req.ip);
    } catch (e: any) {
      throw new ParentDeskError(400, e?.code || "CAPTCHA_FAILED", e?.message || "Please complete the check.");
    }
    ok(res, await submit(req.body, { ip: req.ip }), 201);
  }));

  r.post("/track", limited("track"), wrap(async (req, res) => ok(res, await track(req.body?.reference, req.body?.accessCode))));

  r.post("/track/open", limited("track"), wrap(async (req, res) => ok(res, await trackByKey(req.body?.key))));
  r.post("/track/pass", limited("track"), wrap(async (req, res) => ok(res, await trackByPass(req.body?.pass))));

  r.post("/track/reply", limited("reply"), wrap(async (req, res) =>
    ok(res, await parentReply({ reference: req.body?.reference, accessCode: req.body?.accessCode, pass: req.body?.pass }, req.body?.caseReference, req.body?.text)),
  ));

  r.post("/track/resend-code", limited("resend"), wrap(async (req, res) => {
    await resendCode(String(req.body?.reference ?? ""), String(req.body?.email ?? ""));
    ok(res, { sent: true });
  }));

  r.get("/link/:token", limited("link"), wrap(async (req, res) => {
    const reference = await resolveShortLink(req.params.token);
    if (!reference) throw new ParentDeskError(404, "NOT_FOUND", "This link is not valid.");
    ok(res, { reference });
  }));

  // SMS provider webhooks (only when SMS is configured). Shared secret header.
  r.post("/sms/status", wrap(async (req, res) => {
    if (!smsConfigured() || !webhookSecretOk(req.get("X-Webhook-Secret"))) throw new ParentDeskError(401, "UNAUTHORIZED", "Unauthorized");
    ok(res, { updated: await applyDeliveryReport(String(req.body?.providerRef ?? req.body?.id ?? ""), String(req.body?.status ?? ""), req.body?.error) });
  }));
  r.post("/sms/inbound", wrap(async (req, res) => {
    if (!smsConfigured() || process.env.SMS_INBOUND_ENABLED !== "true" || !webhookSecretOk(req.get("X-Webhook-Secret"))) throw new ParentDeskError(401, "UNAUTHORIZED", "Unauthorized");
    ok(res, { accepted: await inboundSms(req.body?.from, req.body?.text) });
  }));

  return r;
}

// ---------------------------------------------------------------------------
// Staff routers
// ---------------------------------------------------------------------------

async function accessFor(req: any, scope: "SCHOOL" | "PLATFORM"): Promise<cases.DeskAccess> {
  const snapshot = req.access?.snapshot ?? (await requestSnapshot(req));
  const userId = Number(req.user?.userId);
  const me = (await staffByIds([userId])).get(userId);
  return {
    scope,
    tid: scope === "SCHOOL" ? Number(req.tenant?.tid ?? 1) : null,
    userId,
    userName: me?.name ?? "Staff member",
    caps: cases.capsFromSnapshot(snapshot),
  };
}

const ACTIONS: Record<string, (a: cases.DeskAccess, id: number, body: any) => Promise<unknown>> = {
  reply: cases.reply,
  note: cases.note,
  status: cases.setStatus,
  assign: cases.assign,
  triage: cases.triage,
  escalate: cases.escalate,
  reject: cases.reject,
  match: cases.matchStudent,
  return: cases.returnToSchool,
};

const csv = (list: Array<Record<string, unknown>>) => {
  if (!list.length) return "reference\n";
  const cols = Object.keys(list[0]);
  const q = (v: unknown) => {
    const s = String(v ?? "");
    // Spreadsheet formula injection: a leading = + - @ becomes text.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(","), ...list.map((r) => cols.map((c) => q(r[c])).join(","))].join("\n");
};

// ---------------------------------------------------------------------------
// Live updates (services/parentDesk/live.ts)
// ---------------------------------------------------------------------------

/** POST /live/ticket and POST /cases/:id/presence, on both staff routers. */
function liveRoutes(r: express.Router, A: (req: any) => cases.DeskAccess) {
  // EventSource cannot send headers: a single-use 60 s ticket instead of the JWT in the URL.
  r.post("/live/ticket", wrap(async (req, res) => ok(res, { ticket: issueStreamTicket(A(req).userId) })));
  r.post("/cases/:id/presence", wrap(async (req, res) => {
    const a = A(req);
    const id = idOf(req.params.id);
    await cases.assertCanSee(a, id);
    heartbeat(a.scope, a.tid, id, { userId: a.userId, name: a.userName, typing: req.body?.typing === true }, req.body?.leave === true);
    ok(res, null);
  }));
}

/**
 * GET /school/parent-desk/live?ticket=… and /platform/parent-desk/live?ticket=…
 * Mounted in app.ts before the routers (which require the Authorization header).
 * The ticket names its school; a platform ticket must come from the primary tenant.
 */
export function parentDeskLiveStream(scope: DeskScope) {
  return async (req: any, res: any) => {
    try {
      const tid = streamTicketTid(req.query.ticket);
      const tenant = tid ? await getTenant(tid) : null;
      if (!tenant || tenantRefusal(tenant) || (scope === "PLATFORM" && !tenant.isPrimary)) {
        return res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Invalid or expired stream ticket" });
      }
      const userId = consumeStreamTicket(req.query.ticket, tenant.tid);
      if (!userId) return res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Invalid or expired stream ticket" });
      subscribe(scope, scope === "PLATFORM" ? null : tenant.tid, userId, res);
    } catch (e) {
      send(res, e);
    }
  };
}

export function schoolParentDeskRouter(auth: express.RequestHandler = authenticate) {
  const r = express.Router();
  r.use(auth);
  // Anyone with a desk permission -- or the assignee of a case -- gets through; each
  // handler then decides per case (services/parentDesk/cases.ts canSee / can).
  r.use(async (req: any, res: any, next: any) => {
    try {
      req.deskAccess = await accessFor(req, "SCHOOL");
      next();
    } catch (e) {
      send(res, e);
    }
  });

  const A = (req: any): cases.DeskAccess => req.deskAccess;

  r.get("/summary", wrap(async (req, res) => ok(res, await cases.summary(A(req)))));
  r.get("/cases", wrap(async (req, res) => ok(res, await cases.list(A(req), req.query))));
  r.get("/cases/:id", wrap(async (req, res) => ok(res, await cases.detail(A(req), idOf(req.params.id)))));
  r.get("/cases/:id/students/:position/suggestions", wrap(async (req, res) =>
    ok(res, await cases.studentSuggestions(A(req), idOf(req.params.id), Number(req.params.position))),
  ));
  liveRoutes(r, A);
  r.get("/templates", wrap(async (req, res) => ok(res, await listTemplates(A(req).tid!))));
  r.post("/templates", wrap(async (req, res) => {
    const a = A(req);
    if (!a.caps.manage) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
    ok(res, await createTemplate(a.tid!, a.userId, req.body ?? {}), 201);
  }));
  r.put("/templates/:tpl", wrap(async (req, res) => {
    const a = A(req);
    if (!a.caps.manage) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
    ok(res, await updateTemplate(a.tid!, a.userId, idOf(req.params.tpl), req.body ?? {}));
  }));
  r.delete("/templates/:tpl", wrap(async (req, res) => {
    const a = A(req);
    if (!a.caps.manage) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
    ok(res, await deleteTemplate(a.tid!, idOf(req.params.tpl)));
  }));
  r.post("/cases/:id/:action", wrap(async (req, res) => {
    const fn = ACTIONS[req.params.action];
    if (!fn || req.params.action === "return") throw new ParentDeskError(404, "NOT_FOUND", "Not found");
    ok(res, await fn(A(req), idOf(req.params.id), req.body ?? {}));
  }));
  r.get("/staff", wrap(async (req, res) => {
    if (!A(req).caps.assign) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
    ok(res, await assignableStaff(String(req.query.q ?? "")));
  }));
  r.get("/export.csv", wrap(async (req, res) => {
    if (!A(req).caps.manage) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="parent-cases-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv(await cases.exportRows(A(req), req.query)));
  }));
  r.get("/settings", wrap(async (req, res) => {
    const a = A(req);
    if (!a.caps.manage) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
    ok(res, { ...(await readSettings(a.tid!)), slug: req.tenant?.slug ?? null });
  }));
  r.put("/settings", wrap(async (req, res) => {
    const a = A(req);
    if (!a.caps.manage) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
    ok(res, { ...(await saveSettings(a.tid!, a.userId, req.body ?? {})), slug: req.tenant?.slug ?? null });
  }));
  return r;
}

export function platformParentDeskRouter(auth: express.RequestHandler = authenticate) {
  const r = express.Router();
  const notForSchools = (req: any, res: any, next: any) =>
    req.tenant && !req.tenant.isPrimary ? res.status(404).json({ success: false, message: "Not found" }) : next();
  r.use(notForSchools, auth, requirePrimaryTenant);
  r.use(async (req: any, res: any, next: any) => {
    try {
      const a = await accessFor(req, "PLATFORM");
      if (!a.caps.platformView && !a.caps.platformManage) throw new ParentDeskError(403, "FORBIDDEN", "Forbidden");
      req.deskAccess = a;
      next();
    } catch (e) {
      send(res, e);
    }
  });
  const A = (req: any): cases.DeskAccess => req.deskAccess;

  r.get("/overview", wrap(async (_req, res) => ok(res, await cases.overview())));
  liveRoutes(r, A);
  r.get("/templates", wrap(async (_req, res) => ok(res, BUILT_IN)));
  r.get("/cases", wrap(async (req, res) => ok(res, await cases.list(A(req), req.query))));
  r.get("/cases/:id", wrap(async (req, res) => ok(res, await cases.detail(A(req), idOf(req.params.id)))));
  r.post("/cases/:id/:action", wrap(async (req, res) => {
    const allowed = ["reply", "note", "status", "reject", "return"];
    if (!allowed.includes(req.params.action)) throw new ParentDeskError(404, "NOT_FOUND", "Not found");
    ok(res, await ACTIONS[req.params.action](A(req), idOf(req.params.id), req.body ?? {}));
  }));
  r.get("/export.csv", wrap(async (req, res) => {
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="parent-cases-all-schools-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv(await cases.exportRows(A(req), req.query)));
  }));
  return r;
}

export { CAPS };
