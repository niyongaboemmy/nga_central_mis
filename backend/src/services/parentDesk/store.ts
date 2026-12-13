/**
 * Control-plane access for the Parent Help Desk (platform migration 008). Every DATETIME
 * is UTC: writes bind `utc(date)` strings (the pool has no timezone, so a bare Date would
 * be written in the host zone -- the reminders "2 h early" trap), reads come back as ISO
 * strings through `ISO(col)`.
 */
import crypto from "crypto";
import { PoolConnection, RowDataPacket } from "mysql2/promise";
import { controlPool } from "../../db/platform";
import { CaseStatus, Priority, Route } from "./constants";
import { caseChanged } from "./live";

export const utc = (d: Date = new Date()) => d.toISOString().slice(0, 19).replace("T", " ");
export const ISO = (col: string) => `DATE_FORMAT(${col}, '%Y-%m-%dT%H:%i:%sZ')`;
export const sha256 = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
/** Access codes are 6 digits: keyed with a server secret so a database copy can't reverse them. */
const codeSecret = () => process.env.PARENT_DESK_SECRET || process.env.JWT_SECRET || "parent-desk-dev";
export const codeHash = (code: string) => crypto.createHmac("sha256", codeSecret()).update(`code:${code}`).digest("hex");

type Q = Pick<PoolConnection, "query">;
export const pool = (): Q => controlPool() as unknown as Q;

export async function rows<T = RowDataPacket>(sql: string, params: unknown[] = [], q: Q = pool()): Promise<T[]> {
  const [r] = await q.query<RowDataPacket[]>(sql, params);
  return r as unknown as T[];
}
export async function exec(sql: string, params: unknown[] = [], q: Q = pool()): Promise<{ insertId: number; affectedRows: number }> {
  const [r]: any = await q.query(sql, params);
  return { insertId: Number(r.insertId), affectedRows: Number(r.affectedRows) };
}

/** Run `fn` in one control-plane transaction. */
export async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await controlPool().getConnection();
  try {
    await c.beginTransaction();
    const out = await fn(c);
    await c.commit();
    return out;
  } catch (err) {
    await c.rollback().catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

export interface CaseRow {
  case_id: number;
  submission_id: number;
  reference: string;
  tenant_id: number | null;
  route: Route;
  status: CaseStatus;
  priority: Priority;
  category: string;
  subject: string;
  description: string;
  proposed_solution: string | null;
  parent_name: string;
  relationship: string;
  phone_e164: string;
  phone_country: string;
  email_norm: string;
  contact_pref: string;
  language: string | null;
  assignee_user_id: number | null;
  escalated_at: string | null;
  first_response_due_at: string;
  first_response_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  resolution: string | null;
  anonymised_at: string | null;
  created_at: string;
  updated_at: string;
}

export const CASE_COLS = `c.case_id, c.submission_id, c.reference, c.tenant_id, c.route, c.status, c.priority, c.category,
  c.subject, c.description, c.proposed_solution, c.parent_name, c.relationship, c.phone_e164, c.phone_country, c.email_norm, c.contact_pref,
  c.language, c.assignee_user_id, ${ISO("c.escalated_at")} AS escalated_at, ${ISO("c.first_response_due_at")} AS first_response_due_at,
  ${ISO("c.first_response_at")} AS first_response_at, ${ISO("c.resolved_at")} AS resolved_at, ${ISO("c.closed_at")} AS closed_at,
  c.resolution, ${ISO("c.anonymised_at")} AS anonymised_at, ${ISO("c.created_at")} AS created_at, ${ISO("c.updated_at")} AS updated_at`;

const numify = (r: any): CaseRow => ({
  ...r,
  case_id: Number(r.case_id),
  submission_id: Number(r.submission_id),
  tenant_id: r.tenant_id === null ? null : Number(r.tenant_id),
  assignee_user_id: r.assignee_user_id === null ? null : Number(r.assignee_user_id),
});

export async function getCase(id: number, q: Q = pool()): Promise<CaseRow | null> {
  const r = await rows(`SELECT ${CASE_COLS} FROM ParentCase c WHERE c.case_id = ?`, [id], q);
  return r[0] ? numify(r[0]) : null;
}
export async function casesOfSubmission(submissionId: number, q: Q = pool()): Promise<CaseRow[]> {
  return (await rows(`SELECT ${CASE_COLS} FROM ParentCase c WHERE c.submission_id = ? ORDER BY c.case_id`, [submissionId], q)).map(numify);
}
export async function listCases(where: string, params: unknown[], order = "c.created_at DESC", limit = 200): Promise<CaseRow[]> {
  return (await rows(`SELECT ${CASE_COLS} FROM ParentCase c WHERE ${where} ORDER BY ${order} LIMIT ${Math.min(500, Math.max(1, limit))}`, params)).map(numify);
}

export interface StudentRow { position: number; student_name: string; student_user_id: number | null; grade_name: string | null }
export async function studentsOf(caseIds: number[]): Promise<Map<number, StudentRow[]>> {
  const out = new Map<number, StudentRow[]>();
  if (!caseIds.length) return out;
  const r = await rows<any>("SELECT case_id, position, student_name, student_user_id, grade_name FROM ParentCaseStudent WHERE case_id IN (?) ORDER BY case_id, position", [caseIds]);
  for (const s of r) {
    const list = out.get(Number(s.case_id)) ?? [];
    list.push({ position: Number(s.position), student_name: String(s.student_name), student_user_id: s.student_user_id === null ? null : Number(s.student_user_id), grade_name: s.grade_name ?? null });
    out.set(Number(s.case_id), list);
  }
  return out;
}

export interface EventRow {
  event_id: number;
  case_id: number;
  kind: string;
  from_status: string | null;
  to_status: string | null;
  body: string | null;
  visible_to_parent: boolean;
  actor_kind: "PARENT" | "STAFF" | "PLATFORM" | "SYSTEM";
  actor_tenant_id: number | null;
  actor_user_id: number | null;
  actor_name: string | null;
  created_at: string;
}
export async function eventsOf(caseId: number, parentOnly = false): Promise<EventRow[]> {
  const r = await rows<any>(
    `SELECT event_id, case_id, kind, from_status, to_status, body, visible_to_parent, actor_kind, actor_tenant_id, actor_user_id, actor_name,
            ${ISO("created_at")} AS created_at
       FROM ParentCaseEvent WHERE case_id = ? ${parentOnly ? "AND visible_to_parent = 1" : ""} ORDER BY created_at, event_id`,
    [caseId],
  );
  return r.map((e) => ({
    ...e,
    event_id: Number(e.event_id),
    case_id: Number(e.case_id),
    visible_to_parent: Number(e.visible_to_parent) === 1,
    actor_tenant_id: e.actor_tenant_id === null ? null : Number(e.actor_tenant_id),
    actor_user_id: e.actor_user_id === null ? null : Number(e.actor_user_id),
  }));
}

export interface Actor {
  kind: "PARENT" | "STAFF" | "PLATFORM" | "SYSTEM";
  tenantId?: number | null;
  userId?: number | null;
  name?: string | null;
}
export const SYSTEM: Actor = { kind: "SYSTEM", name: "Amashuri" };

export async function addEvent(
  caseId: number,
  e: { kind: string; from?: string | null; to?: string | null; body?: string | null; visibleToParent?: boolean },
  actor: Actor,
  q: Q = pool(),
): Promise<number> {
  const r = await exec(
    `INSERT INTO ParentCaseEvent (case_id, kind, from_status, to_status, body, visible_to_parent, actor_kind, actor_tenant_id, actor_user_id, actor_name, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [caseId, e.kind, e.from ?? null, e.to ?? null, e.body ?? null, e.visibleToParent ? 1 : 0, actor.kind, actor.tenantId ?? null, actor.userId ?? null, actor.name ?? null, utc()],
    q,
  );
  await exec("UPDATE ParentCase SET updated_at = ? WHERE case_id = ?", [utc(), caseId], q);
  // Tell the open inboxes (services/parentDesk/live.ts); never fails the write.
  caseChanged(caseId, e.kind, { kind: actor.kind, userId: actor.userId ?? null });
  return r.insertId;
}

export interface Setting {
  enabled: boolean;
  firstResponseHours: number;
  introText: string | null;
  smsEnabled: boolean;
  smsMonthlyCap: number;
}
export const DEFAULT_SETTING: Setting = { enabled: true, firstResponseHours: 48, introText: null, smsEnabled: false, smsMonthlyCap: 0 };

export async function settingsFor(tids: number[]): Promise<Map<number, Setting>> {
  const out = new Map<number, Setting>();
  if (!tids.length) return out;
  const r = await rows<any>("SELECT * FROM ParentDeskSetting WHERE tenant_id IN (?)", [tids]);
  for (const s of r) {
    out.set(Number(s.tenant_id), {
      enabled: Number(s.enabled) === 1,
      firstResponseHours: Number(s.first_response_hours) || 48,
      introText: s.intro_text ?? null,
      smsEnabled: Number(s.sms_enabled) === 1,
      smsMonthlyCap: Number(s.sms_monthly_cap) || 0,
    });
  }
  return out;
}
export async function settingFor(tid: number): Promise<Setting> {
  return (await settingsFor([tid])).get(tid) ?? { ...DEFAULT_SETTING };
}
