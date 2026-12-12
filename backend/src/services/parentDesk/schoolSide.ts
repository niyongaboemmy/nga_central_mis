/**
 * Everything the desk reads from a school's own database. Call inside runWithTenant.
 *
 * Recipients are permission holders at the moment of the event (decision D1): access v2
 * grants first, then legacy role assignments, active users only.
 */
import { sql } from "drizzle-orm";
import { db } from "../../db";
import { holdersOf } from "../access/admin";
import logger from "../../utils/logger";

const rowsOf = (r: any): any[] => (Array.isArray(r) && Array.isArray(r[0]) ? r[0] : r) ?? [];

export async function holdersOfCap(cap: string): Promise<number[]> {
  const ids = new Set<number>();
  try {
    for (const h of await holdersOf(cap, { type: "SCHOOL" } as any)) ids.add(Number(h.user_id));
  } catch {
    /* access tables unavailable: legacy only */
  }
  try {
    for (const r of rowsOf(await db.execute(sql`
      SELECT DISTINCT ur.user_id AS id FROM UserRole ur
      JOIN RolePermission rp ON rp.role_id = ur.role_id
      JOIN Permission p ON p.perm_id = rp.perm_id AND p.name = ${cap}
      JOIN User u ON u.user_id = ur.user_id AND u.status = 'ACTIVE'`))) ids.add(Number(r.id));
  } catch {
    /* no legacy tables */
  }
  if (!ids.size) return [];
  // Active users only ([[active-users-only]]).
  try {
    const list = [...ids];
    const active = rowsOf(await db.execute(sql`SELECT user_id AS id FROM User WHERE status = 'ACTIVE' AND user_id IN (${sql.join(list.map((i) => sql`${i}`), sql`, `)})`));
    return active.map((r) => Number(r.id));
  } catch (err) {
    logger.warn("[parentDesk] active filter failed", { err });
    return [...ids];
  }
}

export interface StaffLite { id: number; name: string; email: string | null }

export async function staffByIds(ids: number[]): Promise<Map<number, StaffLite>> {
  const out = new Map<number, StaffLite>();
  const list = [...new Set(ids.filter((i) => Number.isSafeInteger(i) && i > 0))];
  if (!list.length) return out;
  const r = rowsOf(await db.execute(sql`
    SELECT u.user_id AS id, u.email, TRIM(CONCAT(COALESCE(p.first_name, ''), ' ', COALESCE(p.last_name, ''))) AS name, u.username
      FROM User u LEFT JOIN UserProfile p ON p.user_id = u.user_id
     WHERE u.user_id IN (${sql.join(list.map((i) => sql`${i}`), sql`, `)})`));
  for (const x of r) out.set(Number(x.id), { id: Number(x.id), name: String(x.name || x.username || `User ${x.id}`), email: x.email ?? null });
  return out;
}

/** Staff a case can be assigned to: active non-students and non-parents. Searchable. */
export async function assignableStaff(q: string): Promise<StaffLite[]> {
  const term = `%${q.trim().replace(/[%_]/g, "")}%`;
  const r = rowsOf(await db.execute(sql`
    SELECT u.user_id AS id, u.email, TRIM(CONCAT(COALESCE(p.first_name, ''), ' ', COALESCE(p.last_name, ''))) AS name
      FROM User u JOIN UserProfile p ON p.user_id = u.user_id
     WHERE u.status = 'ACTIVE' AND p.user_type IN ('TEACHER', 'ADMIN', 'STAFF')
       AND (${q.trim() === ""} OR CONCAT(COALESCE(p.first_name, ''), ' ', COALESCE(p.last_name, '')) LIKE ${term} OR u.email LIKE ${term})
     ORDER BY p.first_name, p.last_name LIMIT 30`));
  return r.map((x) => ({ id: Number(x.id), name: String(x.name || `User ${x.id}`), email: x.email ?? null }));
}

export async function isActiveStaff(userId: number): Promise<boolean> {
  const r = rowsOf(await db.execute(sql`
    SELECT 1 AS ok FROM User u JOIN UserProfile p ON p.user_id = u.user_id
     WHERE u.user_id = ${userId} AND u.status = 'ACTIVE' AND p.user_type IN ('TEACHER', 'ADMIN', 'STAFF')`));
  return r.length > 0;
}

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);

/**
 * Roster suggestions for a name the parent wrote (staff only, never shown to the parent):
 * active students sharing every word of the name, in any order. Exact matches first.
 */
export async function suggestStudents(name: string): Promise<Array<{ id: number; name: string; exact: boolean }>> {
  const words = norm(name);
  if (!words.length) return [];
  const like = words.map((w) => sql`CONCAT(' ', LOWER(COALESCE(p.first_name, '')), ' ', LOWER(COALESCE(p.last_name, '')), ' ') LIKE ${`%${w}%`}`);
  const r = rowsOf(await db.execute(sql`
    SELECT u.user_id AS id, TRIM(CONCAT(COALESCE(p.first_name, ''), ' ', COALESCE(p.last_name, ''))) AS name
      FROM User u JOIN UserProfile p ON p.user_id = u.user_id AND p.user_type = 'STUDENT'
     WHERE u.status = 'ACTIVE' AND ${sql.join(like, sql` AND `)}
     LIMIT 10`));
  const target = words.slice().sort().join(" ");
  return r
    .map((x) => ({ id: Number(x.id), name: String(x.name), exact: norm(String(x.name)).sort().join(" ") === target }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.name.localeCompare(b.name));
}

export async function isActiveStudent(userId: number): Promise<boolean> {
  const r = rowsOf(await db.execute(sql`
    SELECT 1 AS ok FROM User u JOIN UserProfile p ON p.user_id = u.user_id AND p.user_type = 'STUDENT'
     WHERE u.user_id = ${userId} AND u.status = 'ACTIVE'`));
  return r.length > 0;
}
