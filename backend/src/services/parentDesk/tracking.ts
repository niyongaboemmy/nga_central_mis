/**
 * "Track my case" (PARENT_HELP_DESK_PLAN.md §4.1, §3.1): any reference of a submission plus
 * its access code shows every case of that submission -- one per school -- with the
 * events meant for the parent. Wrong codes count per submission and lock it for a while.
 */
import crypto from "crypto";
import logger from "../../utils/logger";
import { AUTO_CLOSE_DAYS, categoryOf, LIMITS, PARENT_STATUS_LABEL, TRACK_LOCK_MINUTES, TRACK_MAX_ATTEMPTS } from "./constants";
import { cleanText, ParentDeskError } from "./validate";
import { addEvent, CaseRow, casesOfSubmission, codeHash, eventsOf, exec, rows, studentsOf, utc } from "./store";
import { schoolName, listSchools } from "./directory";
import { listTenants } from "../../tenancy/registry";
import { notifyCentral, notifySchool } from "./notify";
import { openByKey, openByPass, passFor } from "./access";

const REF_RE = /^PHD-\d{4}-\d{5,}$/;
const bad = () => new ParentDeskError(404, "NOT_FOUND", "That reference and code don't match. Check both and try again.");

async function unlock(reference: unknown, code: unknown): Promise<number> {
  const ref = String(reference ?? "").trim().toUpperCase();
  const c = String(code ?? "").replace(/\D/g, "");
  if (!REF_RE.test(ref) || c.length !== 6) throw bad();
  const [row] = await rows<any>(
    `SELECT s.submission_id, s.access_hash, s.track_attempts, (s.locked_until IS NOT NULL AND s.locked_until > UTC_TIMESTAMP()) AS locked
       FROM ParentCase pc JOIN ParentSubmission s ON s.submission_id = pc.submission_id WHERE pc.reference = ?`,
    [ref],
  );
  if (!row) throw bad();
  if (Number(row.locked) === 1) throw new ParentDeskError(429, "LOCKED", `Too many wrong codes. Try again in ${TRACK_LOCK_MINUTES} minutes, or ask for a new code.`);
  const a = Buffer.from(codeHash(c));
  const b = Buffer.from(String(row.access_hash));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    const attempts = Number(row.track_attempts) + 1;
    await exec(
      `UPDATE ParentSubmission SET track_attempts = ?, locked_until = ${attempts >= TRACK_MAX_ATTEMPTS ? `DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${TRACK_LOCK_MINUTES} MINUTE)` : "locked_until"} WHERE submission_id = ?`,
      [attempts >= TRACK_MAX_ATTEMPTS ? 0 : attempts, row.submission_id],
    );
    throw bad();
  }
  if (Number(row.track_attempts) > 0) await exec("UPDATE ParentSubmission SET track_attempts = 0 WHERE submission_id = ?", [row.submission_id]);
  return Number(row.submission_id);
}

const resolvedRecently = (c: CaseRow) =>
  c.status === "RESOLVED" && !!c.resolved_at && Date.now() - Date.parse(c.resolved_at) < AUTO_CLOSE_DAYS * 86400_000;
export const parentCanReply = (c: CaseRow) => c.status === "AWAITING_PARENT" || c.status === "IN_PROGRESS" || c.status === "UNDER_REVIEW" || c.status === "RECEIVED" || resolvedRecently(c);

export async function parentView(submissionId: number) {
  const cases = await casesOfSubmission(submissionId);
  const kids = await studentsOf(cases.map((c) => c.case_id));
  const tenants = await listTenants();
  const schools = await listSchools().catch(() => []);
  return {
    cases: await Promise.all(
      cases.map(async (c) => {
        const slug = tenants.find((t) => t.tid === c.tenant_id)?.slug ?? null;
        const school = schools.find((s) => s.slug === slug);
        const name = school?.name ?? (await schoolName(c.tenant_id));
        const events = await eventsOf(c.case_id, true);
        return {
          reference: c.reference,
          school: { name, logoUrl: school?.logoUrl ?? null },
          handledBy: c.route,
          category: categoryOf(c.category)?.label ?? c.category,
          categoryKey: c.category,
          subject: c.subject,
          // The parent's own words and children, so the tracking page can show what was sent.
          description: c.anonymised_at ? "" : c.description,
          proposedSolution: c.anonymised_at ? null : c.proposed_solution,
          students: c.anonymised_at ? [] : (kids.get(c.case_id) ?? []).map((k) => k.student_name),
          grades: c.anonymised_at ? [] : (kids.get(c.case_id) ?? []).map((k) => k.grade_name),
          urgent: c.priority === "URGENT",
          status: c.status,
          statusLabel: PARENT_STATUS_LABEL[c.status],
          createdAt: c.created_at,
          dueAt: c.first_response_due_at,
          answered: !!c.first_response_at,
          resolution: c.resolution,
          canReply: !c.anonymised_at && parentCanReply(c),
          reopenUntil: resolvedRecently(c) && c.resolved_at ? new Date(Date.parse(c.resolved_at) + AUTO_CLOSE_DAYS * 86400_000).toISOString() : null,
          events: events.map((e) => ({
            id: e.event_id,
            kind: e.kind,
            at: e.created_at,
            by: e.actor_kind === "PARENT" ? "You" : e.actor_kind === "PLATFORM" ? "Amashuri support" : e.actor_kind === "SYSTEM" ? "Amashuri" : name,
            status: e.to_status ? PARENT_STATUS_LABEL[e.to_status as keyof typeof PARENT_STATUS_LABEL] ?? null : null,
            statusCode: e.to_status ?? null,
            actor: e.actor_kind,
            text: e.body,
          })),
        };
      }),
    ),
  };
}

/** The parent's cases plus a 30-day pass for this browser. */
async function viewWithPass(submissionId: number) {
  return { ...(await parentView(submissionId)), pass: await passFor(submissionId) };
}

export async function track(reference: unknown, code: unknown) {
  return viewWithPass(await unlock(reference, code));
}

/** One-tap link from an e-mail: no reference or code. `focus` is the case the e-mail was about. */
export async function trackByKey(key: unknown) {
  const { submissionId, caseId } = await openByKey(key);
  const view = await viewWithPass(submissionId);
  const [c] = await rows<any>("SELECT reference FROM ParentCase WHERE case_id = ?", [caseId]);
  return { ...view, focus: c ? String(c.reference) : null };
}

/** A remembered browser coming back. */
export async function trackByPass(pass: unknown) {
  return viewWithPass(await openByPass(pass));
}

export interface ParentAuth {
  reference?: unknown;
  accessCode?: unknown;
  pass?: unknown;
}
const submissionOf = (a: ParentAuth) => (a.pass ? openByPass(a.pass) : unlock(a.reference, a.accessCode));

/** The parent answers (or reopens a recently resolved case) from the tracking page. */
export async function parentReply(auth: ParentAuth, caseRef: unknown, text: unknown) {
  const reference = auth.reference;
  const submissionId = await submissionOf(auth);
  const body = cleanText(text);
  if (body.length < 2) throw new ParentDeskError(400, "VALIDATION", "Write your reply.", { text: "Write your reply." });
  if (body.length > LIMITS.replyMax) throw new ParentDeskError(400, "VALIDATION", `At most ${LIMITS.replyMax} characters.`, { text: `At most ${LIMITS.replyMax} characters.` });
  const target = String(caseRef ?? reference).trim().toUpperCase();
  const c = (await casesOfSubmission(submissionId)).find((x) => x.reference === target);
  if (!c) throw bad();
  if (c.anonymised_at || !parentCanReply(c)) throw new ParentDeskError(409, "CLOSED", "This case is closed. Raise a new concern if you need more help.");

  const reopen = c.status === "RESOLVED";
  const next = c.status === "AWAITING_PARENT" || reopen ? "IN_PROGRESS" : c.status;
  await addEvent(c.case_id, { kind: "PARENT_REPLY", body, visibleToParent: true }, { kind: "PARENT", name: c.parent_name });
  if (next !== c.status) {
    await exec("UPDATE ParentCase SET status = ?, resolved_at = IF(? = 'IN_PROGRESS', NULL, resolved_at), updated_at = ? WHERE case_id = ?", [next, next, utc(), c.case_id]);
    await addEvent(c.case_id, { kind: "STATUS", from: c.status, to: next, body: reopen ? "Reopened by the parent." : null, visibleToParent: true }, { kind: "PARENT", name: c.parent_name });
  }
  const title = `${reopen ? "Parent reopened" : "Parent replied"} · ${c.reference}`;
  const preview = body.length > 140 ? `${body.slice(0, 137)}…` : body;
  try {
    if (c.route === "AMASHURI" || c.escalated_at) await notifyCentral(c, "parent_case.escalated", { title, body: preview, manageOnly: true });
    if (c.route === "SCHOOL") await notifySchool(c, { title, body: preview, only: c.assignee_user_id ? [c.assignee_user_id] : undefined });
  } catch (err) {
    logger.warn("[parentDesk] reply notice failed", { err });
  }
  return viewWithPass(submissionId);
}

/** amashuri.com/p/<token> -> the reference to open the tracking page with. */
export async function resolveShortLink(token: unknown): Promise<string | null> {
  const t = String(token ?? "").trim();
  if (!/^[A-Za-z0-9]{4,12}$/.test(t)) return null;
  const [r] = await rows<any>("SELECT c.reference FROM ParentCaseLink l JOIN ParentCase c ON c.case_id = l.case_id WHERE l.token = ?", [t]);
  return r ? String(r.reference) : null;
}

/** Inbound SMS (optional, two-way): the newest open case for this phone gets the text. */
export async function inboundSms(from: unknown, text: unknown): Promise<boolean> {
  const phone = String(from ?? "").trim();
  const body = cleanText(text).slice(0, LIMITS.replyMax);
  if (!/^\+\d{6,15}$/.test(phone) || body.length < 2) return false;
  const [r] = await rows<any>(
    `SELECT c.reference, c.submission_id FROM ParentCase c
      WHERE c.phone_e164 = ? AND c.anonymised_at IS NULL AND c.status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT')
        AND c.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 60 DAY)
      ORDER BY c.updated_at DESC LIMIT 1`,
    [phone],
  );
  if (!r) return false;
  const c = (await casesOfSubmission(Number(r.submission_id))).find((x) => x.reference === r.reference)!;
  await addEvent(c.case_id, { kind: "PARENT_REPLY", body: `(by SMS) ${body}`, visibleToParent: true }, { kind: "PARENT", name: c.parent_name });
  if (c.status === "AWAITING_PARENT") {
    await exec("UPDATE ParentCase SET status = 'IN_PROGRESS', updated_at = ? WHERE case_id = ?", [utc(), c.case_id]);
    await addEvent(c.case_id, { kind: "STATUS", from: c.status, to: "IN_PROGRESS", visibleToParent: true }, { kind: "PARENT", name: c.parent_name });
  }
  await notifySchool(c, { title: `Parent replied by SMS · ${c.reference}`, body: body.slice(0, 140), only: c.assignee_user_id ? [c.assignee_user_id] : undefined });
  return true;
}
