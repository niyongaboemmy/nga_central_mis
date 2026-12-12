import { sql } from "drizzle-orm";
import { db } from "../../../db";
import { resolveUserScope } from "../../userScope";
import { effectiveStudentPlacements } from "../../../controllers/userScopeController";
import { getTeacherAssignments, getTeacherRosterRows } from "../../teacherRoster";
import { fullName, idList, line, matchAll, rank, rowsOf } from "../text";
import { Provider, SearchContext, SearchHit } from "../types";

/**
 * People. Who you can find is who a page already lists for you, and the
 * result opens there:
 *
 *   MANAGE_USERS                          everyone, any status   -> /users?user=ID
 *   VIEW_USERS_BY_CLASS_TEACHER_GRADE     your class(es)         -> /class-users?user=ID
 *   VIEW_PROGRAM_USERS                    your programme(s)      -> /program-users?user=ID
 *   VIEW_MY_STUDENTS                      students you teach     -> /my-students?q=NAME
 *   an ACTIVE mentor assignment           your mentees           -> /my-mentees/ID
 *   a parent (Parenting row)              your children          -> /family
 *
 * Everyone below MANAGE_USERS sees ACTIVE users only (the active-users
 * contract every roster follows). Without any of these, people search is off.
 */

type Route = (id: number, name: string) => string;
interface Reach {
  /** null = every user (MANAGE_USERS). */
  ids: Map<number, Route> | null;
}

/** First route wins: the reaches are added widest view first. */
const add = (m: Map<number, Route>, ids: Iterable<number>, route: Route) => {
  for (const id of ids) if (!m.has(id)) m.set(id, route);
};

const SCOPE_PERMS = ["VIEW_USERS_BY_CLASS_TEACHER_GRADE", "VIEW_PROGRAM_USERS"];

async function scopedRosterIds(ctx: SearchContext): Promise<number[]> {
  const scope = await resolveUserScope(ctx.userId, ctx.yearId);
  const unrestricted = !scope.scoped;
  if (!unrestricted && scope.gradeIds.length === 0) return [];
  const yearId = scope.academicYearId;
  // Students: the same placement rule as GET /users/scope/users.
  const students = await effectiveStudentPlacements({ yearId, gradeIds: scope.gradeIds, unrestricted });
  // Staff: anyone teaching a class group under those grades, up to this year.
  const gradeFilter = unrestricted ? sql`1 = 1` : sql`cg.grade_id IN (${idList(scope.gradeIds)})`;
  const teachers = rowsOf(
    await db.execute(sql`
      SELECT DISTINCT tsa.user_id
      FROM TeacherSubjectAssignment tsa
      JOIN ClassGroup cg ON cg.class_group_id = tsa.class_group_id
      JOIN User u ON u.user_id = tsa.user_id AND u.status = 'ACTIVE'
      WHERE ${gradeFilter} ${yearId ? sql`AND tsa.academic_year_id <= ${yearId}` : sql``}`),
  );
  return [...students.map((s) => s.user_id), ...teachers.map((t: any) => Number(t.user_id))];
}

async function myStudentIds(ctx: SearchContext): Promise<number[]> {
  if (!ctx.yearId) return [];
  const assignments = await getTeacherAssignments(ctx.userId, ctx.yearId);
  if (!assignments.length) return [];
  const rows = await getTeacherRosterRows(assignments, ctx.yearId);
  return rows.map((r) => r.user_id);
}

async function menteeIds(ctx: SearchContext): Promise<number[]> {
  const r = rowsOf(
    await db.execute(sql`
      SELECT DISTINCT student_id FROM MentorAssignment
      WHERE mentor_id = ${ctx.userId} AND status = 'ACTIVE'
        ${ctx.yearId ? sql`AND academic_year_id = ${ctx.yearId}` : sql``}`),
  );
  return r.map((x: any) => Number(x.student_id));
}

async function childIds(ctx: SearchContext): Promise<number[]> {
  const r = rowsOf(await db.execute(sql`SELECT student_id FROM Parenting WHERE parent_id = ${ctx.userId}`));
  return r.map((x: any) => Number(x.student_id));
}

export async function peopleReach(ctx: SearchContext): Promise<Reach> {
  if (ctx.perms.has("MANAGE_USERS")) return { ids: null };
  const m = new Map<number, Route>();
  if (SCOPE_PERMS.some((p) => ctx.perms.has(p))) {
    const base = ctx.perms.has("VIEW_USERS_BY_CLASS_TEACHER_GRADE") ? "/class-users" : "/program-users";
    add(m, await scopedRosterIds(ctx), (id) => `${base}?user=${id}`);
  }
  // Own mentees open their mentee page even when a roster above also lists them.
  const mentees = await menteeIds(ctx);
  for (const id of mentees) m.set(id, (i) => `/my-mentees/${i}`);
  if (ctx.perms.has("VIEW_MY_STUDENTS")) {
    add(m, await myStudentIds(ctx), (_id, name) => `/my-students?q=${encodeURIComponent(name)}`);
  }
  if (ctx.userType === "PARENT") add(m, await childIds(ctx), () => "/family");
  m.delete(ctx.userId);
  return { ids: m };
}

const typeLabel = (t?: string | null) => (t ? t.charAt(0) + t.slice(1).toLowerCase() : null);

export const peopleProvider: Provider = {
  type: "person",
  // Mentoring and parenting are relations, not permissions: any member of staff
  // or parent may hold one. A student holds neither, so without a people
  // permission they have no one to find (and get no People chip).
  applies: (ctx) =>
    ctx.userType !== "STUDENT" ||
    ctx.perms.has("MANAGE_USERS") ||
    ctx.perms.has("VIEW_MY_STUDENTS") ||
    SCOPE_PERMS.some((p) => ctx.perms.has(p)),
  async run(ctx, q, limit) {
    const reach = await peopleReach(ctx);
    if (reach.ids && reach.ids.size === 0) return [];
    const everyone = reach.ids === null;
    const name = sql`CONCAT(COALESCE(p.first_name, ''), ' ', COALESCE(p.last_name, ''))`;
    // Staff see contact details only where their page shows them (Users).
    const fields = everyone
      ? [name, sql`u.username`, sql`u.email`, sql`u.phone_number`, sql`p.registration_number`, sql`p.external_id`]
      : [name, sql`u.username`, sql`p.registration_number`];
    const rows = rowsOf(
      await db.execute(sql`
        SELECT u.user_id, u.username, u.email, u.status, p.first_name, p.last_name, p.user_type, p.registration_number
        FROM User u
        LEFT JOIN UserProfile p ON p.user_id = u.user_id
        WHERE ${matchAll(q.tokens, fields)}
          ${everyone ? sql`` : sql`AND u.status = 'ACTIVE' AND u.user_id IN (${idList([...reach.ids!.keys()])})`}
        ORDER BY u.status = 'ACTIVE' DESC, p.first_name, p.last_name
        LIMIT ${limit * 4}`),
    );
    if (!rows.length) return [];

    // Where each student sits this year, for the subtitle.
    const ids = rows.map((r: any) => Number(r.user_id));
    const classes = new Map<number, string>();
    if (ctx.yearId) {
      const cr = rowsOf(
        await db.execute(sql`
          SELECT scg.user_id, MIN(CONCAT(COALESCE(g.name, ''), ' ', cg.name)) AS label
          FROM StudentClassGroup scg
          JOIN ClassGroup cg ON cg.class_group_id = scg.class_group_id
          LEFT JOIN Grade g ON g.grade_id = cg.grade_id
          WHERE scg.status = 'ACTIVE' AND scg.academic_year_id = ${ctx.yearId} AND scg.user_id IN (${idList(ids)})
          GROUP BY scg.user_id`),
      );
      for (const c of cr) classes.set(Number(c.user_id), String(c.label).trim());
    }

    return rows.map((r: any): SearchHit => {
      const id = Number(r.user_id);
      const display = fullName(r.first_name, r.last_name, r.username);
      const route = everyone ? (i: number) => `/users?user=${i}` : reach.ids!.get(id)!;
      const inactive = r.status !== "ACTIVE";
      return {
        type: "person",
        id,
        title: display,
        subtitle: line(typeLabel(r.user_type), r.registration_number, classes.get(id), everyone ? r.email : null),
        url: route(id, display),
        badges: inactive ? [typeLabel(r.status)!] : undefined,
        avatarUserId: id,
        score: rank(q, display, [r.username, r.registration_number, everyone ? r.email : null]) - (inactive ? 20 : 0),
      };
    });
  },
};
