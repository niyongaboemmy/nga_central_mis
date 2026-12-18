import express from "express";
import { authenticate } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { perMinute } from "../middleware/rateLimit";
import { scopedKey } from "../tenancy/scoped";
import { MarksRelayError, relay } from "../services/marksEntry/relay";
import { sql } from "drizzle-orm";
import { one } from "../services/sideProjects/core";
import { applyFilters, buildPdf, buildWorkbook, parseFilters, type CompletionData } from "../services/marksEntry/completionReport";

/**
 * "Record marks" and "Marks this term" (services/marksEntry/relay.ts): every
 * call goes to Task Mentor with the person's own MIS token, and Task Mentor
 * decides -- its MANUAL_ASSESSMENTS_* permissions, the subjects the MIS assigns
 * the person this term, enrolled students only. Any signed-in person may ask;
 * someone with no assigned subject simply gets none.
 *
 * GET  /marks-entry/summary                    ?fresh=1 after a save
 * GET  /marks-entry/subjects/:id/assessments
 * GET  /marks-entry/assessments/:id
 * GET  /marks-entry/completion                  recording completion per subject x category (?fresh=1)
 * GET  /marks-entry/completion/export           ?format=pdf|xlsx&q=&class_group=&teacher=&status= (letterhead PDF / Excel)
 * POST /marks-entry/assessments                { course_id, title, assessment_type, assessment_number?, assessment_date?, max_score, add_to_final_grade? }
 * POST /marks-entry/assessments/:id/scores     { scores: [{ student_id, score, status? }] }
 * GET  /marks-entry/subjects/:id/matrix         marks details: students x every assessment, quiz and assignment
 * POST /marks-entry/assignments/:id/grade       { student_id, score }: one missing assignment mark
 */
const router = express.Router();

const sessionToken = (req: any): string | null => {
  const header = req.headers?.authorization as string | undefined;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  return req.cookies?.nga_auth_token ?? null;
};

const fail = (res: any, status: number, code: string, message: string) => res.status(status).json({ success: false, code, message });
const id = (raw: unknown) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** Saves per person and minute, on top of Task Mentor's own limit. */
// Marks typed cell by cell in the details table save one at a time.
const saveBucket = perMinute(180);
const saves = (req: any, res: any, next: any) =>
  saveBucket.take(scopedKey("u", req.user?.userId)) ? next() : fail(res, 429, "RATE_LIMITED", "Too many saves — wait a minute and try again.");
/** Tests only. */
export const resetMarksEntryLimit = () => saveBucket.reset();

async function forward(req: any, res: any, path: string, init: Parameters<typeof relay>[2]) {
  const token = sessionToken(req);
  if (!token) return fail(res, 401, "SESSION_EXPIRED", "Sign in again.");
  try {
    const data = await relay(path, token, init);
    res.status(init?.method === "POST" && path === "/assessments" ? 201 : 200).json({ success: true, data });
  } catch (e) {
    if (e instanceof MarksRelayError) return fail(res, e.status, e.code, e.message);
    throw e;
  }
}

router.use(authenticate);

router.get(
  "/summary",
  asyncHandler(async (req: any, res: any) => forward(req, res, "/summary", { method: "GET", query: req.query?.fresh === "1" ? { fresh: "1" } : {} })),
);

router.get(
  "/subjects/:id/assessments",
  asyncHandler(async (req: any, res: any) => {
    const subjectId = id(req.params.id);
    if (!subjectId) return fail(res, 400, "VALIDATION_ERROR", "Pick a subject.");
    return forward(req, res, `/subjects/${subjectId}/assessments`, { method: "GET" });
  }),
);

router.get(
  "/assessments/:id",
  asyncHandler(async (req: any, res: any) => {
    const assessmentId = id(req.params.id);
    if (!assessmentId) return fail(res, 400, "VALIDATION_ERROR", "Pick an assessment.");
    return forward(req, res, `/assessments/${assessmentId}`, { method: "GET" });
  }),
);

router.get(
  "/completion",
  asyncHandler(async (req: any, res: any) => forward(req, res, "/completion", { method: "GET", query: req.query?.fresh === "1" ? { fresh: "1" } : {} })),
);

/** PDFs start a browser: a few per person and minute. */
const exportBucket = perMinute(6);

router.get(
  "/completion/export",
  asyncHandler(async (req: any, res: any) => {
    const token = sessionToken(req);
    if (!token) return fail(res, 401, "SESSION_EXPIRED", "Sign in again.");
    if (!exportBucket.take(scopedKey("u", req.user?.userId))) return fail(res, 429, "RATE_LIMITED", "Too many reports — wait a minute and try again.");
    const format = req.query.format === "pdf" ? "pdf" : "xlsx";
    const filters = parseFilters(req.query ?? {});
    let data: CompletionData;
    try {
      // The same answer, with the same scope, as the dashboard the person is looking at.
      data = await relay("/completion", token, { method: "GET", query: { fresh: "1" } });
    } catch (e) {
      if (e instanceof MarksRelayError) return fail(res, e.status, e.code, e.message);
      throw e;
    }
    const me = await one(sql`SELECT TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))) AS name FROM UserProfile WHERE user_id = ${Number(req.user.userId)}`);
    const by = me?.name || "MIS";
    const body = format === "pdf" ? await buildPdf(data, filters, by) : buildWorkbook(data, filters, by);
    const stamp = new Date().toISOString().slice(0, 10);
    res.set("Content-Type", format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.set("Content-Disposition", `attachment; filename="marks-completion-${stamp}.${format}"`);
    res.set("X-Report-Rows", String(applyFilters(data, filters).length));
    res.send(body);
  }),
);

const TYPES = new Set(["class_work", "group_work", "homework", "midterm", "participation", "ca_end_of_term"]);

router.post(
  "/assessments",
  saves,
  asyncHandler(async (req: any, res: any) => {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const course_id = id(b.course_id);
    const title = typeof b.title === "string" ? b.title.trim().slice(0, 255) : "";
    const max_score = Number(b.max_score);
    if (!course_id) return fail(res, 400, "VALIDATION_ERROR", "Pick a subject.");
    if (!title) return fail(res, 400, "VALIDATION_ERROR", "Give the assessment a title.");
    if (b.assessment_type != null && !TYPES.has(b.assessment_type)) return fail(res, 400, "VALIDATION_ERROR", "Pick the kind of assessment.");
    if (!Number.isFinite(max_score) || max_score <= 0 || max_score > 1000) return fail(res, 400, "VALIDATION_ERROR", "Out of: a number above 0.");
    const date = typeof b.assessment_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.assessment_date) ? b.assessment_date : null;
    return forward(req, res, "/assessments", {
      method: "POST",
      // No term or year: Task Mentor takes the current ones from the MIS token.
      body: {
        course_id,
        title,
        assessment_type: b.assessment_type ?? null,
        assessment_number: id(b.assessment_number),
        assessment_date: date,
        max_score,
        add_to_final_grade: b.add_to_final_grade !== false,
      },
    });
  }),
);

const STATUSES = new Set(["scored", "absent", "exempt"]);

router.post(
  "/assessments/:id/scores",
  saves,
  asyncHandler(async (req: any, res: any) => {
    const assessmentId = id(req.params.id);
    if (!assessmentId) return fail(res, 400, "VALIDATION_ERROR", "Pick an assessment.");
    const raw = Array.isArray(req.body?.scores) ? req.body.scores : null;
    if (!raw || !raw.length) return fail(res, 400, "VALIDATION_ERROR", "There are no marks to save.");
    if (raw.length > 500) return fail(res, 400, "VALIDATION_ERROR", "At most 500 marks at a time.");
    const scores = [];
    for (const s of raw) {
      const student_id = id(s?.student_id);
      const status = s?.status ?? "scored";
      const score = Number(s?.score ?? 0);
      if (!student_id || !STATUSES.has(status) || !Number.isFinite(score) || score < 0) return fail(res, 400, "VALIDATION_ERROR", "A mark is invalid.");
      scores.push({ student_id, score: status === "scored" ? score : 0, status });
    }
    return forward(req, res, `/assessments/${assessmentId}/scores`, { method: "POST", body: { scores } });
  }),
);

router.get(
  "/subjects/:id/matrix",
  asyncHandler(async (req: any, res: any) => {
    const subjectId = id(req.params.id);
    if (!subjectId) return fail(res, 400, "VALIDATION_ERROR", "Pick a subject.");
    return forward(req, res, `/subjects/${subjectId}/matrix`, { method: "GET" });
  }),
);

router.post(
  "/assignments/:id/grade",
  saves,
  asyncHandler(async (req: any, res: any) => {
    const assignmentId = id(req.params.id);
    const student_id = id(req.body?.student_id);
    const score = req.body?.score;
    if (!assignmentId || !student_id) return fail(res, 400, "VALIDATION_ERROR", "Pick an assignment and a student.");
    if (typeof score !== "number" || !Number.isFinite(score) || score < 0) return fail(res, 400, "VALIDATION_ERROR", "A mark is invalid.");
    return forward(req, res, `/assignments/${assignmentId}/grade`, { method: "POST", body: { student_id, score } });
  }),
);

export default router;
