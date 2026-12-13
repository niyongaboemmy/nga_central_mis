/**
 * Staff side of the Parent Help Desk (PARENT_HELP_DESK_PLAN.md §4.2, §5.3, §5.4):
 * who may see and do what, the status rules, every staff action, and the list / detail /
 * summary views for the school inbox and the platform console.
 *
 * Access is by permission (decision D1) plus one case-level rule: the assignee of a case
 * may open and answer that case even without PARENT_DESK_VIEW.
 */
import { mintOpenKey } from "./access";
import { runWithTenant } from "../../vendor/nga-tenancy";
import { getTenant, listTenants } from "../../tenancy/registry";
import { platformAudit } from "../../tenancy/audit";
import logger from "../../utils/logger";
import { CaseStatus, CATEGORIES, categoryOf, CAPS, LIMITS, OPEN_STATUSES, PARENT_STATUS_LABEL, Priority, STATUSES } from "./constants";
import { cleanText, ParentDeskError } from "./validate";
import { addEvent, Actor, CaseRow, eventsOf, exec, getCase, ISO, listCases, rows, studentsOf, utc } from "./store";
import { deliveriesOf, deliverToParent, parentEmailHtml } from "./channels";
import { notifyCentral, notifySchool } from "./notify";
import { parentText } from "./parentText";
import { isActiveStaff, isActiveStudent, staffByIds, suggestStudents } from "./schoolSide";
import { emailBrand, schoolName } from "./directory";
import { tokenOf } from "./intake";

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

export interface DeskAccess {
  scope: "SCHOOL" | "PLATFORM";
  tid: number | null;
  userId: number;
  userName: string;
  caps: { view: boolean; respond: boolean; assign: boolean; manage: boolean; safety: boolean; platformView: boolean; platformManage: boolean };
}

export function capsFromSnapshot(snapshot: any) {
  const has = (c: string) => Boolean(snapshot?.caps?.[c]?.length);
  return {
    view: has(CAPS.view),
    respond: has(CAPS.respond),
    assign: has(CAPS.assign),
    manage: has(CAPS.manage),
    safety: has(CAPS.safety),
    platformView: has(CAPS.platformView),
    platformManage: has(CAPS.platformManage),
  };
}

export const isSafetyCase = (c: CaseRow) => !!categoryOf(c.category)?.safety;
const isOpen = (s: CaseStatus) => OPEN_STATUSES.includes(s);
export const isOverdue = (c: CaseRow, now = Date.now()) => isOpen(c.status) && !c.first_response_at && Date.parse(c.first_response_due_at) < now;

export function canSee(a: DeskAccess, c: CaseRow): boolean {
  if (a.scope === "PLATFORM") return a.caps.platformView || a.caps.platformManage;
  if (c.tenant_id !== a.tid) return false;
  if (c.assignee_user_id === a.userId) return true;
  return isSafetyCase(c) ? a.caps.safety : a.caps.view;
}

export type Action = "reply" | "note" | "status" | "assign" | "triage" | "escalate" | "reject" | "match" | "returnToSchool";

export function can(a: DeskAccess, c: CaseRow, action: Action): boolean {
  if (!canSee(a, c) || c.anonymised_at) return false;
  const finished = c.status === "CLOSED" || c.status === "REJECTED";
  if (a.scope === "PLATFORM") {
    const ours = a.caps.platformManage && (c.route === "AMASHURI" || !!c.escalated_at);
    if (action === "note") return true;
    if (action === "returnToSchool") return a.caps.platformManage && !!c.escalated_at && c.route === "SCHOOL";
    if (action === "reply" || action === "status") return ours && (!finished || action === "status");
    if (action === "reject") return ours && !finished;
    return false;
  }
  const mine = c.assignee_user_id === a.userId;
  const schoolRoute = c.route === "SCHOOL";
  const lead = a.caps.assign && (!isSafetyCase(c) || a.caps.safety);
  switch (action) {
    case "note":
      return true;
    case "reply":
      return schoolRoute && !finished && (mine || a.caps.respond);
    case "status":
      return schoolRoute && (mine || a.caps.respond);
    case "match":
      return mine || a.caps.respond;
    case "assign":
    case "triage":
      return schoolRoute && !finished && lead;
    case "escalate":
      return schoolRoute && !finished && !c.escalated_at && lead;
    case "reject":
      return schoolRoute && !finished && lead;
    default:
      return false;
  }
}

const TRANSITIONS: Record<CaseStatus, CaseStatus[]> = {
  RECEIVED: ["UNDER_REVIEW", "IN_PROGRESS", "AWAITING_PARENT", "RESOLVED"],
  UNDER_REVIEW: ["IN_PROGRESS", "AWAITING_PARENT", "RESOLVED"],
  IN_PROGRESS: ["UNDER_REVIEW", "AWAITING_PARENT", "RESOLVED"],
  AWAITING_PARENT: ["IN_PROGRESS", "RESOLVED"],
  RESOLVED: ["IN_PROGRESS", "CLOSED"],
  CLOSED: [],
  REJECTED: ["UNDER_REVIEW"],
};
export const nextStatuses = (s: CaseStatus) => TRANSITIONS[s] ?? [];
/** These moves carry a message for the parent (asked in the reply composer). */
const NEEDS_MESSAGE: CaseStatus[] = ["AWAITING_PARENT", "RESOLVED"];

const actorOf = (a: DeskAccess): Actor => ({ kind: a.scope === "PLATFORM" ? "PLATFORM" : "STAFF", tenantId: a.scope === "PLATFORM" ? 1 : a.tid, userId: a.userId, name: a.userName });

async function load(a: DeskAccess, id: number): Promise<CaseRow> {
  const c = Number.isSafeInteger(id) && id > 0 ? await getCase(id) : null;
  // Another school's case (or one you may not see) is simply "not found".
  if (!c || !canSee(a, c)) throw new ParentDeskError(404, "NOT_FOUND", "Case not found.");
  return c;
}
/** Throws "not found" unless this person may see the case (presence heartbeats). */
export async function assertCanSee(a: DeskAccess, id: number): Promise<void> {
  await load(a, id);
}
function need(a: DeskAccess, c: CaseRow, action: Action) {
  if (!can(a, c, action)) throw new ParentDeskError(403, "FORBIDDEN", "You can't do that on this case.");
}
const text = (v: unknown, field: string, max: number, min = 2) => {
  const t = cleanText(v);
  if (t.length < min) throw new ParentDeskError(400, "VALIDATION", "Write a message first.", { [field]: "Write a message first." });
  if (t.length > max) throw new ParentDeskError(400, "VALIDATION", `At most ${max} characters.`, { [field]: `At most ${max} characters.` });
  return t;
};

type ParentWords = ReturnType<typeof parentText>;

/** E-mail (and SMS when on) the parent, in the language of their form. */
export async function messageParent(
  c: CaseRow,
  kind: "REPLY" | "STATUS",
  heading: string | ((t: ParentWords, school: string) => string),
  body: string | ((t: ParentWords, school: string) => string),
  eventId: number | null,
) {
  const t = parentText(c.language);
  const name = await schoolName(c.tenant_id);
  const from = c.route === "AMASHURI" || c.escalated_at ? `${name} · Amashuri` : name;
  const brand = await emailBrand(c.tenant_id);
  heading = typeof heading === "function" ? heading(t, name) : heading;
  body = typeof body === "function" ? body(t, name) : body;
  const html = parentEmailHtml({ schoolName: from, logoUrl: brand.logoUrl, heading, text: body, reference: c.reference, button: t.open, lang: c.language, openKey: await mintOpenKey(c.submission_id, c.case_id) });
  return deliverToParent(c, { kind, subject: `${heading} · ${c.reference}`, html, schoolName: name, linkToken: await tokenOf(c.case_id) }, eventId);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Reply to the parent; optionally move to AWAITING_PARENT or RESOLVED in the same step. */
export async function reply(a: DeskAccess, id: number, body: { text?: unknown; status?: unknown }) {
  const c = await load(a, id);
  need(a, c, "reply");
  const msg = text(body.text, "text", LIMITS.replyMax);
  const want = body.status ? (String(body.status).toUpperCase() as CaseStatus) : null;
  if (want && (!NEEDS_MESSAGE.includes(want) || !nextStatuses(c.status).includes(want))) throw new ParentDeskError(409, "INVALID_TRANSITION", "That status change isn't possible from here.");
  if (want === "RESOLVED" && msg.length > LIMITS.resolutionMax) throw new ParentDeskError(400, "VALIDATION", `A resolution is at most ${LIMITS.resolutionMax} characters.`, { text: `At most ${LIMITS.resolutionMax} characters.` });
  const next: CaseStatus = want ?? (c.status === "RECEIVED" || c.status === "UNDER_REVIEW" || c.status === "AWAITING_PARENT" ? "IN_PROGRESS" : c.status);
  const eventId = await addEvent(c.case_id, { kind: "REPLY", body: msg, visibleToParent: true }, actorOf(a));
  await exec(
    `UPDATE ParentCase SET status = ?, first_response_at = COALESCE(first_response_at, ?), resolved_at = ${next === "RESOLVED" ? "?" : "resolved_at"},
       resolution = ${next === "RESOLVED" ? "?" : "resolution"}, updated_at = ? WHERE case_id = ?`,
    next === "RESOLVED" ? [next, utc(), utc(), msg, utc(), c.case_id] : [next, utc(), utc(), c.case_id],
  );
  if (next !== c.status) await addEvent(c.case_id, { kind: "STATUS", from: c.status, to: next, visibleToParent: true }, actorOf(a));
  const delivery = await messageParent(
    { ...c, status: next },
    "REPLY",
    (t) => (next === "RESOLVED" ? t.resolvedHeading : next === "AWAITING_PARENT" ? t.awaitingHeading : t.replyHeading),
    (t) => msg + (next === "RESOLVED" ? `\n\n${t.resolvedTail}` : ""),
    eventId,
  );
  if (a.scope === "PLATFORM" && c.route === "SCHOOL") await notifySchool(c, { title: `Amashuri replied to the parent · ${c.reference}`, body: msg.slice(0, 140) });
  return { ...(await detail(a, c.case_id)), delivery };
}

export async function note(a: DeskAccess, id: number, body: { text?: unknown }) {
  const c = await load(a, id);
  need(a, c, "note");
  await addEvent(c.case_id, { kind: "NOTE", body: text(body.text, "text", LIMITS.noteMax) }, actorOf(a));
  return detail(a, c.case_id);
}

/** Status moves without a parent message (under review, in progress, close, reopen). */
export async function setStatus(a: DeskAccess, id: number, body: { status?: unknown; reason?: unknown }) {
  const c = await load(a, id);
  need(a, c, "status");
  const to = String(body.status ?? "").toUpperCase() as CaseStatus;
  if (!(STATUSES as readonly string[]).includes(to) || !nextStatuses(c.status).includes(to)) throw new ParentDeskError(409, "INVALID_TRANSITION", "That status change isn't possible from here.");
  if (NEEDS_MESSAGE.includes(to)) throw new ParentDeskError(400, "MESSAGE_REQUIRED", "Write the parent a message for this step.");
  if (c.status === "REJECTED" && !can(a, { ...c, status: "RECEIVED" }, "reject")) throw new ParentDeskError(403, "FORBIDDEN", "Only someone who can reject cases can restore one.");
  const reason = body.reason ? cleanText(body.reason).slice(0, LIMITS.noteMax) : null;
  await exec(`UPDATE ParentCase SET status = ?, closed_at = ${to === "CLOSED" ? "?" : "closed_at"}, resolved_at = ${to === "IN_PROGRESS" ? "NULL" : "resolved_at"}, updated_at = ? WHERE case_id = ?`,
    to === "CLOSED" ? [to, utc(), utc(), c.case_id] : [to, utc(), c.case_id]);
  await addEvent(c.case_id, { kind: "STATUS", from: c.status, to, body: reason, visibleToParent: true }, actorOf(a));
  if (c.status === "RESOLVED" && to === "IN_PROGRESS") await messageParent({ ...c, status: to }, "STATUS", (t) => t.reopenedHeading, (t) => t.reopened, null);
  else if (to === "UNDER_REVIEW" && c.status === "RECEIVED") await tellReviewStarted(c);
  else if (to === "CLOSED") await messageParent({ ...c, status: to }, "STATUS", (t) => t.closedHeading, (t) => (reason ? `${reason}\n\n${t.closed}` : t.closed), null);
  return detail(a, c.case_id);
}

/** Spam / duplicate / not for this school. Spam sends the parent nothing. */
export async function reject(a: DeskAccess, id: number, body: { reason?: unknown; kind?: unknown }) {
  const c = await load(a, id);
  need(a, c, "reject");
  const kind = String(body.kind ?? "OTHER").toUpperCase();
  const reason = text(body.reason, "reason", LIMITS.noteMax, 3);
  await exec("UPDATE ParentCase SET status = 'REJECTED', closed_at = ?, updated_at = ? WHERE case_id = ?", [utc(), utc(), c.case_id]);
  await addEvent(c.case_id, { kind: "STATUS", from: c.status, to: "REJECTED", body: `${kind === "SPAM" ? "Spam" : kind === "DUPLICATE" ? "Duplicate" : "Closed"}: ${reason}` }, actorOf(a));
  if (kind !== "SPAM") {
    const msg = kind === "DUPLICATE" ? parentText(c.language).duplicate : reason;
    const ev = await addEvent(c.case_id, { kind: "REPLY", body: msg, visibleToParent: true }, actorOf(a));
    await messageParent(c, "STATUS", (t) => t.closedHeading, msg, ev);
  }
  return detail(a, c.case_id);
}

export async function assign(a: DeskAccess, id: number, body: { userId?: unknown }) {
  const c = await load(a, id);
  need(a, c, "assign");
  const to = body.userId === null || body.userId === "" || body.userId === undefined ? null : Number(body.userId);
  if (to !== null && (!Number.isSafeInteger(to) || !(await isActiveStaff(to)))) throw new ParentDeskError(400, "VALIDATION", "Pick an active staff member.", { userId: "Pick an active staff member." });
  if (to === c.assignee_user_id) return detail(a, c.case_id);
  const names = await staffByIds(to ? [to] : []);
  await exec("UPDATE ParentCase SET assignee_user_id = ?, status = IF(status = 'RECEIVED', 'UNDER_REVIEW', status), updated_at = ? WHERE case_id = ?", [to, utc(), c.case_id]);
  await addEvent(c.case_id, { kind: "ASSIGN", body: to ? `Assigned to ${names.get(to)?.name ?? "a staff member"}.` : "Unassigned." }, actorOf(a));
  if (c.status === "RECEIVED") {
    await addEvent(c.case_id, { kind: "STATUS", from: "RECEIVED", to: "UNDER_REVIEW", visibleToParent: true }, actorOf(a));
    await tellReviewStarted(c);
  }
  if (to && to !== a.userId) {
    await notifySchool(c, { title: `Parent case assigned to you · ${c.reference}`, body: `${categoryOf(c.category)?.label ?? c.category}: ${c.subject}`, only: [to], urgent: c.priority === "URGENT" });
  }
  return detail(a, c.case_id);
}

export async function triage(a: DeskAccess, id: number, body: { priority?: unknown; category?: unknown }) {
  const c = await load(a, id);
  need(a, c, "triage");
  const pr = body.priority ? (String(body.priority).toUpperCase() as Priority) : c.priority;
  if (!["LOW", "NORMAL", "HIGH", "URGENT"].includes(pr)) throw new ParentDeskError(400, "VALIDATION", "Pick a priority.", { priority: "Pick a priority." });
  const cat = body.category ? String(body.category) : c.category;
  const def = categoryOf(cat);
  if (!def || def.route !== "SCHOOL") throw new ParentDeskError(400, "VALIDATION", "Pick a program category.", { category: "Pick a program category." });
  if (def.safety && !a.caps.safety) throw new ParentDeskError(403, "FORBIDDEN", "Only the safeguarding team can mark a case as child safety.");
  const priority: Priority = def.safety ? "URGENT" : pr;
  if (priority === c.priority && cat === c.category) return detail(a, c.case_id);
  await exec("UPDATE ParentCase SET priority = ?, category = ?, updated_at = ? WHERE case_id = ?", [priority, cat, utc(), c.case_id]);
  const changes = [cat !== c.category ? `category ${categoryOf(c.category)?.label ?? c.category} → ${def.label}` : null, priority !== c.priority ? `priority ${c.priority} → ${priority}` : null].filter(Boolean).join(", ");
  await addEvent(c.case_id, { kind: "TRIAGE", body: `Changed ${changes}.` }, actorOf(a));
  const updated = (await getCase(c.case_id))!;
  if (def.safety && !isSafetyCase(c)) await notifySchool(updated, { title: `Child-safety parent case · ${c.reference}`, body: c.subject, urgent: true, email: true, except: a.userId });
  return detail(a, c.case_id);
}

export async function escalate(a: DeskAccess, id: number, body: { reason?: unknown }) {
  const c = await load(a, id);
  need(a, c, "escalate");
  const reason = text(body.reason, "reason", LIMITS.noteMax, 3);
  await escalateCase(c, reason, actorOf(a));
  return detail(a, c.case_id);
}

/** Also used by the sweep (auto-escalation of overdue cases). */
export async function escalateCase(c: CaseRow, reason: string, actor: Actor) {
  if (c.escalated_at) return;
  await exec("UPDATE ParentCase SET escalated_at = ?, updated_at = ? WHERE case_id = ?", [utc(), utc(), c.case_id]);
  await addEvent(c.case_id, { kind: "ESCALATE", body: reason }, actor);
  const ev = await addEvent(c.case_id, { kind: "NOTICE", body: "Amashuri support is now following this case with the school.", visibleToParent: true }, { kind: "SYSTEM", name: "Amashuri" });
  const name = await schoolName(c.tenant_id);
  await notifyCentral(c, "parent_case.escalated", { title: `Escalated parent case · ${c.reference}`, body: `${name} · ${reason.slice(0, 160)}`, email: true, urgent: c.priority === "URGENT", manageOnly: true });
  await messageParent(c, "STATUS", (t) => t.amashuriHeading, (t) => t.amashuri, ev);
}

/** RECEIVED -> UNDER_REVIEW: the parent learns someone picked it up (once per case). */
async function tellReviewStarted(c: CaseRow) {
  await messageParent({ ...c, status: "UNDER_REVIEW" }, "STATUS", (t) => t.reviewHeading, (t, school) => t.review(school, c.route === "AMASHURI"), null);
}

/** Platform: hand an escalated case back to the school. */
export async function returnToSchool(a: DeskAccess, id: number, body: { reason?: unknown }) {
  const c = await load(a, id);
  need(a, c, "returnToSchool");
  const reason = text(body.reason, "reason", LIMITS.noteMax, 3);
  await exec("UPDATE ParentCase SET escalated_at = NULL, updated_at = ? WHERE case_id = ?", [utc(), c.case_id]);
  await addEvent(c.case_id, { kind: "DEESCALATE", body: reason }, actorOf(a));
  await notifySchool(c, { title: `Amashuri returned a case to you · ${c.reference}`, body: reason.slice(0, 160) });
  return detail(a, c.case_id);
}

export async function matchStudent(a: DeskAccess, id: number, body: { position?: unknown; userId?: unknown }) {
  const c = await load(a, id);
  need(a, c, "match");
  if (a.scope !== "SCHOOL") throw new ParentDeskError(403, "FORBIDDEN", "Matching is done by the program.");
  const pos = Number(body.position);
  const to = body.userId === null ? null : Number(body.userId);
  const kids = (await studentsOf([c.case_id])).get(c.case_id) ?? [];
  const kid = kids.find((k) => k.position === pos);
  if (!kid) throw new ParentDeskError(404, "NOT_FOUND", "That child isn't on this case.");
  if (to !== null && (!Number.isSafeInteger(to) || !(await isActiveStudent(to)))) throw new ParentDeskError(400, "VALIDATION", "Pick an active student.");
  await exec("UPDATE ParentCaseStudent SET student_user_id = ?, matched_by = ? WHERE case_id = ? AND position = ?", [to, to ? a.userId : null, c.case_id, pos]);
  await addEvent(c.case_id, { kind: "MATCH", body: to ? `Matched "${kid.student_name}" to the roster.` : `Removed the roster match of "${kid.student_name}".` }, actorOf(a));
  return detail(a, c.case_id);
}

export async function studentSuggestions(a: DeskAccess, id: number, position: number) {
  const c = await load(a, id);
  if (a.scope !== "SCHOOL" || !can(a, c, "match")) throw new ParentDeskError(403, "FORBIDDEN", "Matching is done by the program.");
  const kid = ((await studentsOf([c.case_id])).get(c.case_id) ?? []).find((k) => k.position === position);
  if (!kid) throw new ParentDeskError(404, "NOT_FOUND", "That child isn't on this case.");
  return suggestStudents(kid.student_name);
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

async function staffNames(cases: CaseRow[], ids: Array<number | null>): Promise<Map<string, string>> {
  // key `${tid}:${userId}`; user ids live in each school's database.
  const out = new Map<string, string>();
  const byTenant = new Map<number, Set<number>>();
  cases.forEach((c, i) => {
    const u = ids[i];
    if (c.tenant_id && u) (byTenant.get(c.tenant_id) ?? byTenant.set(c.tenant_id, new Set()).get(c.tenant_id)!).add(u);
  });
  for (const [tid, set] of byTenant) {
    try {
      const t = await getTenant(tid);
      if (!t) continue;
      const m = await runWithTenant(t, () => staffByIds([...set]));
      for (const [id, s] of m) out.set(`${tid}:${id}`, s.name);
    } catch (err) {
      logger.warn("[parentDesk] staff names unavailable", { err, tid });
    }
  }
  return out;
}

async function rowsView(a: DeskAccess, list: CaseRow[]) {
  const kids = await studentsOf(list.map((c) => c.case_id));
  const names = await staffNames(list, list.map((c) => c.assignee_user_id));
  const tenants = a.scope === "PLATFORM" ? await listTenants() : [];
  const siblings = new Map<number, number>();
  if (a.scope === "PLATFORM" && list.length) {
    const r = await rows<any>("SELECT submission_id, COUNT(*) AS n FROM ParentCase WHERE submission_id IN (?) GROUP BY submission_id", [[...new Set(list.map((c) => c.submission_id))]]);
    for (const x of r) siblings.set(Number(x.submission_id), Number(x.n));
  }
  return list.map((c) => ({
    id: c.case_id,
    reference: c.reference,
    status: c.status,
    priority: c.priority,
    category: c.category,
    categoryLabel: categoryOf(c.category)?.label ?? c.category,
    safety: isSafetyCase(c),
    route: c.route,
    subject: c.subject,
    // One line of the message for the inbox list, like an e-mail preview.
    snippet: c.anonymised_at ? "" : String(c.description ?? "").replace(/\s+/g, " ").trim().slice(0, 160),
    parentName: c.anonymised_at ? "—" : c.parent_name,
    contactPref: c.contact_pref,
    students: (kids.get(c.case_id) ?? []).map((k) => (c.anonymised_at ? "—" : k.student_name)),
    assignee: c.assignee_user_id ? { id: c.assignee_user_id, name: names.get(`${c.tenant_id}:${c.assignee_user_id}`) ?? "Staff member" } : null,
    mine: a.scope === "SCHOOL" && c.assignee_user_id === a.userId,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    dueAt: c.first_response_due_at,
    firstResponseAt: c.first_response_at,
    overdue: isOverdue(c),
    escalated: !!c.escalated_at,
    ...(a.scope === "PLATFORM"
      ? { school: { tid: c.tenant_id, name: tenants.find((t) => t.tid === c.tenant_id)?.name ?? "—" }, linked: (siblings.get(c.submission_id) ?? 1) > 1 }
      : {}),
  }));
}

export interface ListFilter {
  status?: string;
  priority?: string;
  category?: string;
  assignee?: string;
  overdue?: string;
  q?: string;
  tid?: string;
  escalated?: string;
  sort?: string;
}

export async function list(a: DeskAccess, f: ListFilter) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (a.scope === "SCHOOL") {
    where.push("c.tenant_id = ?");
    params.push(a.tid);
    // What this person may see: assigned to me, or the permission for the case kind.
    const safetyKeys = CATEGORIES.filter((x) => x.safety).map((x) => x.key);
    const parts = ["c.assignee_user_id = ?"];
    params.push(a.userId);
    if (a.caps.view) parts.push(`c.category NOT IN (${safetyKeys.map(() => "?").join(",")})`), params.push(...safetyKeys);
    if (a.caps.safety) parts.push(`c.category IN (${safetyKeys.map(() => "?").join(",")})`), params.push(...safetyKeys);
    where.push(`(${parts.join(" OR ")})`);
  } else if (f.tid && Number(f.tid) > 0) {
    where.push("c.tenant_id = ?");
    params.push(Number(f.tid));
  }
  const st = String(f.status ?? "open").toUpperCase();
  if (st === "OPEN") where.push(`c.status IN (${OPEN_STATUSES.map(() => "?").join(",")})`), params.push(...OPEN_STATUSES);
  else if (st === "DONE") where.push("c.status IN ('RESOLVED','CLOSED','REJECTED')");
  else if ((STATUSES as readonly string[]).includes(st)) where.push("c.status = ?"), params.push(st);
  if (f.priority && ["LOW", "NORMAL", "HIGH", "URGENT"].includes(f.priority.toUpperCase())) where.push("c.priority = ?"), params.push(f.priority.toUpperCase());
  if (f.category && categoryOf(f.category)) where.push("c.category = ?"), params.push(f.category);
  if (f.assignee === "me") where.push("c.assignee_user_id = ?"), params.push(a.userId);
  else if (f.assignee === "none") where.push("c.assignee_user_id IS NULL");
  if (f.overdue === "1") where.push(`c.first_response_at IS NULL AND c.first_response_due_at < UTC_TIMESTAMP() AND c.status IN (${OPEN_STATUSES.map(() => "?").join(",")})`), params.push(...OPEN_STATUSES);
  if (f.escalated === "1") where.push("(c.escalated_at IS NOT NULL OR c.route = 'AMASHURI')");
  const q = String(f.q ?? "").trim().slice(0, 80);
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    where.push("(c.reference LIKE ? OR c.subject LIKE ? OR c.parent_name LIKE ? OR EXISTS (SELECT 1 FROM ParentCaseStudent s WHERE s.case_id = c.case_id AND s.student_name LIKE ?))");
    params.push(like, like, like, like);
  }
  // Default: most urgent first, then newest. The inbox can also sort by age or by reply deadline.
  const ORDER: Record<string, string> = {
    newest: "c.created_at DESC",
    oldest: "c.created_at ASC",
    due: "c.first_response_at IS NOT NULL, c.first_response_due_at IS NULL, c.first_response_due_at ASC, c.created_at ASC",
    updated: "c.updated_at DESC",
  };
  const order = ORDER[String(f.sort ?? "")] ?? "FIELD(c.priority,'URGENT','HIGH','NORMAL','LOW'), c.created_at DESC";
  const listRows = await listCases(where.join(" AND ") || "1=1", params, order, 300);
  let restricted = 0;
  if (a.scope === "SCHOOL" && a.caps.view && !a.caps.safety) {
    const safetyKeys = CATEGORIES.filter((x) => x.safety).map((x) => x.key);
    const [r] = await rows<any>(
      `SELECT COUNT(*) AS n FROM ParentCase c WHERE c.tenant_id = ? AND c.category IN (${safetyKeys.map(() => "?").join(",")}) AND c.status IN (${OPEN_STATUSES.map(() => "?").join(",")}) AND (c.assignee_user_id IS NULL OR c.assignee_user_id <> ?)`,
      [a.tid, ...safetyKeys, ...OPEN_STATUSES, a.userId],
    );
    restricted = Number(r?.n ?? 0);
  }
  return { cases: await rowsView(a, listRows), restricted };
}

export async function detail(a: DeskAccess, id: number) {
  const c = await load(a, id);
  if (a.scope === "PLATFORM") void platformAudit({ action: "parent_desk.case_view", targetTid: c.tenant_id, actorUserId: a.userId, payload: { caseId: c.case_id, reference: c.reference } });
  const [view] = await rowsView(a, [c]);
  const kids = (await studentsOf([c.case_id])).get(c.case_id) ?? [];
  const events = await eventsOf(c.case_id);
  const deliveries = await deliveriesOf(c.case_id);
  const matchNames = new Map<number, string>();
  if (c.tenant_id && kids.some((k) => k.student_user_id)) {
    const t = await getTenant(c.tenant_id);
    if (t) for (const [uid, s] of await runWithTenant(t, () => staffByIds(kids.map((k) => k.student_user_id!).filter(Boolean)))) matchNames.set(uid, s.name);
  }
  const school = await schoolName(c.tenant_id);
  // Cases sent in the same submission: other schools (central team only) and, for a school,
  // the parent's other concerns to that same school.
  const siblings = (
    a.scope === "PLATFORM"
      ? await listCases("c.submission_id = ? AND c.case_id <> ?", [c.submission_id, c.case_id])
      : await listCases("c.submission_id = ? AND c.case_id <> ? AND c.tenant_id = ?", [c.submission_id, c.case_id, c.tenant_id])
  )
    .filter((s) => a.scope === "PLATFORM" || canSee(a, s))
    .map((s) => ({ id: s.case_id, reference: s.reference, status: s.status, tid: s.tenant_id, subject: s.anonymised_at ? "" : s.subject }));
  const anon = !!c.anonymised_at;
  const actions: Action[] = ["reply", "note", "status", "assign", "triage", "escalate", "reject", "match", "returnToSchool"];
  return {
    ...view,
    schoolName: school,
    description: c.description,
    proposedSolution: anon ? null : c.proposed_solution,
    relationship: c.relationship,
    phone: anon ? null : c.phone_e164,
    phoneCountry: c.phone_country,
    email: anon ? null : c.email_norm,
    language: c.language,
    resolution: c.resolution,
    resolvedAt: c.resolved_at,
    closedAt: c.closed_at,
    escalatedAt: c.escalated_at,
    anonymised: anon,
    students: kids.map((k) => ({ position: k.position, name: anon ? "—" : k.student_name, grade: anon ? null : k.grade_name, match: k.student_user_id ? { id: k.student_user_id, name: matchNames.get(k.student_user_id) ?? "Student" } : null })),
    events: events.map((e) => {
      const d = deliveries.filter((x) => x.eventId === e.event_id);
      return {
        id: e.event_id,
        kind: e.kind,
        at: e.created_at,
        from: e.from_status,
        to: e.to_status,
        text: e.body,
        visibleToParent: e.visible_to_parent,
        by: e.actor_kind === "PARENT" ? (anon ? "Parent" : e.actor_name || "Parent") : e.actor_kind === "SYSTEM" ? "Amashuri" : e.actor_name || (e.actor_kind === "PLATFORM" ? "Amashuri support" : "Staff"),
        byKind: e.actor_kind,
        delivery: d.length ? d.map((x) => ({ channel: x.channel, status: x.status, error: x.error })) : null,
      };
    }),
    deliveryProblem: deliveries.some((d) => d.channel === "EMAIL" && d.status === "FAILED"),
    siblings,
    can: Object.fromEntries(actions.map((k) => [k, can(a, c, k)])) as Record<Action, boolean>,
    nextStatuses: nextStatuses(c.status).filter((s) => !NEEDS_MESSAGE.includes(s)),
    replyStatuses: nextStatuses(c.status).filter((s) => NEEDS_MESSAGE.includes(s)),
    statusLabels: PARENT_STATUS_LABEL,
  };
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Counts for a school's inbox header, its Home tile and the nav badge. */
export async function summary(a: DeskAccess) {
  const { cases, restricted } = await list(a, { status: "all" });
  const open = cases.filter((c) => OPEN_STATUSES.includes(c.status));
  const since = Date.now() - 30 * 86400_000;
  const answered = cases.filter((c) => c.firstResponseAt && Date.parse(c.createdAt) >= since).map((c) => (Date.parse(c.firstResponseAt!) - Date.parse(c.createdAt)) / 3600_000);
  return {
    open: open.length,
    new: open.filter((c) => c.status === "RECEIVED").length,
    urgent: open.filter((c) => c.priority === "URGENT").length,
    overdue: open.filter((c) => c.overdue).length,
    awaitingParent: open.filter((c) => c.status === "AWAITING_PARENT").length,
    mine: open.filter((c) => c.mine).length,
    resolved30d: cases.filter((c) => (c.status === "RESOLVED" || c.status === "CLOSED") && Date.parse(c.updatedAt) >= since).length,
    medianFirstResponseHours: median(answered),
    restricted,
    access: a.caps,
  };
}

/** Platform console: every school at a glance. */
export async function overview() {
  const [totals] = await rows<any>(
    `SELECT SUM(status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT')) AS open,
            SUM(status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT') AND priority = 'URGENT') AS urgent,
            SUM(status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT') AND first_response_at IS NULL AND first_response_due_at < UTC_TIMESTAMP()) AS overdue,
            SUM(status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT') AND (escalated_at IS NOT NULL OR route = 'AMASHURI')) AS escalated,
            SUM(created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)) AS week
       FROM ParentCase WHERE anonymised_at IS NULL`,
  );
  const per = await rows<any>(
    `SELECT tenant_id, SUM(status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT')) AS open,
            SUM(status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT') AND first_response_at IS NULL AND first_response_due_at < UTC_TIMESTAMP()) AS overdue,
            SUM(status IN ('RECEIVED','UNDER_REVIEW','IN_PROGRESS','AWAITING_PARENT') AND priority = 'URGENT') AS urgent,
            COUNT(*) AS total
       FROM ParentCase GROUP BY tenant_id`,
  );
  const series = await rows<any>(
    `SELECT d.day, SUM(d.received) AS received, SUM(d.resolved) AS resolved FROM (
       SELECT DATE(created_at) AS day, 1 AS received, 0 AS resolved FROM ParentCase WHERE created_at >= DATE_SUB(UTC_DATE(), INTERVAL 29 DAY)
       UNION ALL
       SELECT DATE(resolved_at), 0, 1 FROM ParentCase WHERE resolved_at >= DATE_SUB(UTC_DATE(), INTERVAL 29 DAY)
     ) d GROUP BY d.day ORDER BY d.day`,
  );
  const answered = await rows<any>(
    `SELECT TIMESTAMPDIFF(MINUTE, created_at, first_response_at) AS m FROM ParentCase
      WHERE first_response_at IS NOT NULL AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)`,
  );
  const tenants = await listTenants();
  const byDay = new Map(series.map((s) => [String(s.day instanceof Date ? s.day.toISOString().slice(0, 10) : s.day).slice(0, 10), s]));
  const days: Array<{ day: string; received: number; resolved: number }> = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    const s = byDay.get(d);
    days.push({ day: d, received: Number(s?.received ?? 0), resolved: Number(s?.resolved ?? 0) });
  }
  const m = median(answered.map((x) => Number(x.m) / 60));
  return {
    open: Number(totals?.open ?? 0),
    urgent: Number(totals?.urgent ?? 0),
    overdue: Number(totals?.overdue ?? 0),
    escalated: Number(totals?.escalated ?? 0),
    week: Number(totals?.week ?? 0),
    medianFirstResponseHours: m === null ? null : Math.round(m * 10) / 10,
    bySchool: per
      .map((p) => ({ tid: p.tenant_id === null ? null : Number(p.tenant_id), name: tenants.find((t) => t.tid === Number(p.tenant_id))?.name ?? "Amashuri", open: Number(p.open), overdue: Number(p.overdue), urgent: Number(p.urgent), total: Number(p.total) }))
      .sort((x, y) => y.open - x.open || y.total - x.total),
    days,
  };
}

/** For exports: a flat row per case (CSV). */
export async function exportRows(a: DeskAccess, f: ListFilter) {
  const { cases } = await list(a, { ...f, status: f.status ?? "all" });
  return cases.map((c) => ({
    reference: c.reference,
    received: c.createdAt,
    status: c.status,
    priority: c.priority,
    category: c.categoryLabel,
    subject: c.subject,
    parent: c.parentName,
    children: c.students.join("; "),
    assignee: c.assignee?.name ?? "",
    first_response: c.firstResponseAt ?? "",
    overdue: c.overdue ? "yes" : "no",
    escalated: c.escalated ? "yes" : "no",
    ...("school" in c ? { school: (c as any).school.name } : {}),
  }));
}

export { ISO };
