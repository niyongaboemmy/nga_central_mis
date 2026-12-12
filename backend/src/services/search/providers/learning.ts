import { sql } from "drizzle-orm";
import { db } from "../../../db";
import { listMemberCourseIds } from "../../elearning/courseMembership";
import { resolveVisibleSharedNotes } from "../../../controllers/lessonNoteController";
import { currentRealTenantOrNull } from "../../../tenancy/context";
import { idList, line, matchAll, matchesAll, rank, rowsOf } from "../text";
import { Provider, SearchHit } from "../types";

const statusBadge = (s?: string | null) => (s && s !== "PUBLISHED" ? [s.charAt(0) + s.slice(1).toLowerCase()] : undefined);

/**
 * E-learning courses.
 *   MANAGE_COURSE_CONTENT  courses you own or teach (assertCanBuildCourse)  -> the studio
 *   VIEW_MY_COURSES        published courses you are a member of           -> the course
 *   VIEW_ALL_COURSES       every course                                    -> E-Learning Oversight
 */
export const coursesProvider: Provider = {
  type: "course",
  applies: (ctx) => ["MANAGE_COURSE_CONTENT", "VIEW_MY_COURSES", "VIEW_ALL_COURSES"].some((p) => ctx.perms.has(p)),
  async run(ctx, q, limit) {
    const build = ctx.perms.has("MANAGE_COURSE_CONTENT");
    const oversee = ctx.perms.has("VIEW_ALL_COURSES");
    const member = ctx.perms.has("VIEW_MY_COURSES") ? await listMemberCourseIds(ctx.userId) : [];
    if (!build && !oversee && !member.length) return [];

    // Same test as assertCanBuildCourse: owner, or assigned to its subject + class that year.
    const builds = build
      ? sql`(c.owner_user_id = ${ctx.userId} OR EXISTS (
          SELECT 1 FROM TeacherSubjectAssignment t
          WHERE t.user_id = ${ctx.userId} AND t.subject_id = c.subject_id
            AND t.class_group_id = c.class_group_id AND t.academic_year_id = at.academic_year_id))`
      : sql`0`;
    const learns = member.length ? sql`c.course_id IN (${idList(member)})` : sql`0`;
    const rows = rowsOf(
      await db.execute(sql`
        SELECT c.course_id, c.title, c.status, s.name AS subject, cg.name AS class_group,
               ${builds} AS builds, ${learns} AS learns
        FROM Course c
        JOIN AcademicTerm at ON at.academic_term_id = c.academic_term_id
        LEFT JOIN Subject s ON s.subject_id = c.subject_id
        LEFT JOIN ClassGroup cg ON cg.class_group_id = c.class_group_id
        WHERE ${matchAll(q.tokens, [sql`c.title`, sql`s.name`, sql`s.code`])}
          ${oversee ? sql`` : sql`AND (${builds} OR ${learns})`}
        ORDER BY c.updated_at DESC
        LIMIT ${limit * 4}`),
    );
    return rows.map((r: any): SearchHit => {
      const url =
        Number(r.builds) === 1
          ? `/elearning/courses/${r.course_id}/studio`
          : Number(r.learns) === 1
            ? `/my-learning/courses/${r.course_id}`
                  // The register lists subject x class, not course titles.
            : `/admin/elearning?q=${encodeURIComponent(r.subject || r.title)}`;
      return {
        type: "course",
        id: Number(r.course_id),
        title: r.title,
        subtitle: line(r.subject, r.class_group),
        url,
        badges: statusBadge(r.status),
        score: rank(q, r.title, [r.subject]),
      };
    });
  },
};

// Shared notes are resolved by the reader's rule (resolveVisibleSharedNotes),
// which loads every published note: keep it for a minute per reader so typing
// a query does not repeat it on every keystroke.
const SHARED_TTL_MS = 60_000;
const sharedCache = new Map<string, { at: number; notes: Promise<any[]> }>();
const sharedNotesFor = (userId: number) => {
  // One school's readers never share an entry with another's (DB per tenant).
  const key = `${currentRealTenantOrNull()?.tid ?? 0}:${userId}`;
  const hit = sharedCache.get(key);
  if (hit && Date.now() - hit.at < SHARED_TTL_MS) return hit.notes;
  const notes = resolveVisibleSharedNotes(userId).catch((e) => {
    sharedCache.delete(key);
    throw e;
  });
  sharedCache.set(key, { at: Date.now(), notes });
  if (sharedCache.size > 2000) sharedCache.delete(sharedCache.keys().next().value as string);
  return notes;
};
/** Tests and tenant switches. */
export const clearSharedNotesCache = () => sharedCache.clear();

/**
 * Lesson notes.
 *   MANAGE_LESSON_NOTES       your own notes                    -> /lesson-notes/ID
 *   VIEW_SHARED_LESSON_NOTES  notes that reach you as a reader  -> /shared-lesson-notes/ID
 */
export const lessonNotesProvider: Provider = {
  type: "lesson_note",
  applies: (ctx) => ctx.perms.has("MANAGE_LESSON_NOTES") || ctx.perms.has("VIEW_SHARED_LESSON_NOTES"),
  async run(ctx, q, limit) {
    const hits: SearchHit[] = [];
    if (ctx.perms.has("MANAGE_LESSON_NOTES")) {
      const rows = rowsOf(
        await db.execute(sql`
          SELECT n.note_id, n.title, n.status, s.name AS subject, cg.name AS class_group
          FROM LessonNote n
          LEFT JOIN Subject s ON s.subject_id = n.subject_id
          LEFT JOIN ClassGroup cg ON cg.class_group_id = n.class_group_id
          WHERE n.user_id = ${ctx.userId} AND ${matchAll(q.tokens, [sql`n.title`, sql`s.name`])}
          ORDER BY n.updated_at DESC
          LIMIT ${limit * 3}`),
      );
      for (const r of rows)
        hits.push({
          type: "lesson_note",
          id: Number(r.note_id),
          title: r.title || "Untitled note",
          subtitle: line(r.subject, r.class_group),
          url: `/lesson-notes/${r.note_id}`,
          badges: statusBadge(r.status),
          score: rank(q, r.title || "", [r.subject]),
        });
    }
    if (ctx.perms.has("VIEW_SHARED_LESSON_NOTES")) {
      const own = new Set(hits.map((h) => h.id));
      const shared = await sharedNotesFor(ctx.userId);
      for (const n of shared) {
        if (own.has(Number(n.note_id)) || !matchesAll(q.tokens, [n.title, n.subject_name, n.teacher_name])) continue;
        hits.push({
          type: "lesson_note",
          id: Number(n.note_id),
          title: n.title || "Untitled note",
          subtitle: line(n.subject_name, n.teacher_name),
          url: `/shared-lesson-notes/${n.note_id}`,
          score: rank(q, n.title || "", [n.subject_name]),
        });
        if (hits.length >= limit * 3) break;
      }
    }
    return hits;
  },
};

/**
 * Schemes of work (one per teacher x subject x class group x term).
 *   VIEW_MY_ASSIGNED_SUBJECTS                 your own schemes  -> its calendar
 *   VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST     every scheme      -> All Teachers SOW › details
 */
export const schemesProvider: Provider = {
  type: "scheme",
  applies: (ctx) => ctx.perms.has("VIEW_MY_ASSIGNED_SUBJECTS") || ctx.perms.has("VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST"),
  async run(ctx, q, limit) {
    const all = ctx.perms.has("VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST");
    const teacher = sql`CONCAT(COALESCE(p.first_name, ''), ' ', COALESCE(p.last_name, ''))`;
    const fields = [sql`s.name`, sql`s.code`, sql`sw.module_code`, sql`sw.qualification_title`, sql`cg.name`, sql`g.name`];
    if (all) fields.push(teacher);
    const rows = rowsOf(
      await db.execute(sql`
        SELECT sw.scheme_id, sw.user_id, sw.subject_id, sw.class_group_id, sw.academic_term_id, sw.validation_status,
               s.name AS subject, s.code, cg.name AS class_group, g.name AS grade, at.name AS term,
               ${teacher} AS teacher
        FROM SchemeOfWork sw
        JOIN Subject s ON s.subject_id = sw.subject_id
        LEFT JOIN ClassGroup cg ON cg.class_group_id = sw.class_group_id
        LEFT JOIN Grade g ON g.grade_id = cg.grade_id
        LEFT JOIN AcademicTerm at ON at.academic_term_id = sw.academic_term_id
        LEFT JOIN UserProfile p ON p.user_id = sw.user_id
        WHERE ${matchAll(q.tokens, fields)}
          ${all ? sql`` : sql`AND sw.user_id = ${ctx.userId}`}
        ORDER BY sw.user_id = ${ctx.userId} DESC, sw.updated_at DESC
        LIMIT ${limit * 3}`),
    );
    return rows.map((r: any): SearchHit => {
      const mine = Number(r.user_id) === ctx.userId;
      const teacherName = String(r.teacher || "").trim();
      const url = mine
        ? `/scheme-of-work/calendar?subject_id=${r.subject_id}&class_group_id=${r.class_group_id}&academic_term_id=${r.academic_term_id}`
        : `/all-teachers-sow/details?user_id=${r.user_id}&subject_id=${r.subject_id}&class_group_id=${r.class_group_id}&academic_term_id=${r.academic_term_id}&name=${encodeURIComponent(teacherName)}&subject_name=${encodeURIComponent(r.subject)}`;
      return {
        type: "scheme",
        id: Number(r.scheme_id),
        title: `${r.subject}${r.class_group ? ` — ${`${r.grade ?? ""} ${r.class_group}`.trim()}` : ""}`,
        subtitle: line(r.term, mine ? "Yours" : teacherName),
        url,
        badges: r.validation_status && r.validation_status !== "APPROVED" ? [r.validation_status === "REJECTED" ? "Rejected" : "Pending"] : undefined,
        score: rank(q, r.subject, [r.code, r.class_group, teacherName]),
      };
    });
  },
};
