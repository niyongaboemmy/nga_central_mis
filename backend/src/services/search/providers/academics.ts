import { sql } from "drizzle-orm";
import { db } from "../../../db";
import { resolveUserScope } from "../../userScope";
import { idList, line, matchAll, rank, rowsOf } from "../text";
import { Provider, SearchHit } from "../types";

/**
 * Subjects. Mirrors canAccessSubject (curriculumController.ts), the rule the
 * subject page itself enforces:
 *   MANAGE_CURRICULUM / UPLOAD_SUBJECT_DOCUMENTS  every subject     -> /subjects/ID
 *   assigned to teach it (any year)               that subject      -> /subjects/ID
 *   VIEW_MY_ENROLLED_SUBJECTS + ACTIVE enrolment  that subject      -> /subjects/ID
 *   MANAGE_ACADEMICS (none of the above)          every subject     -> Academics › Subjects
 */
export const subjectsProvider: Provider = {
  type: "subject",
  applies: (ctx) =>
    ["MANAGE_CURRICULUM", "UPLOAD_SUBJECT_DOCUMENTS", "MANAGE_ACADEMICS", "VIEW_MY_ASSIGNED_SUBJECTS", "VIEW_MY_ENROLLED_SUBJECTS"].some(
      (p) => ctx.perms.has(p),
    ),
  async run(ctx, q, limit) {
    const full = ctx.perms.has("MANAGE_CURRICULUM") || ctx.perms.has("UPLOAD_SUBJECT_DOCUMENTS");
    const academics = ctx.perms.has("MANAGE_ACADEMICS");
    const enrolled = ctx.perms.has("VIEW_MY_ENROLLED_SUBJECTS");
    const own = sql`(
      EXISTS (SELECT 1 FROM TeacherSubjectAssignment t WHERE t.subject_id = s.subject_id AND t.user_id = ${ctx.userId})
      ${
        enrolled
          ? sql`OR EXISTS (SELECT 1 FROM StudentSubjectEnrollment e WHERE e.subject_id = s.subject_id AND e.user_id = ${ctx.userId} AND e.status = 'ACTIVE')`
          : sql``
      })`;
    const rows = rowsOf(
      await db.execute(sql`
        SELECT s.subject_id, s.name, s.code, s.status, c.name AS category, ${own} AS opens
        FROM Subject s
        LEFT JOIN CourseCategory c ON c.category_id = s.course_category_id
        WHERE ${matchAll(q.tokens, [sql`s.name`, sql`s.code`])}
          ${full || academics ? sql`` : sql`AND ${own}`}
        ORDER BY s.name
        LIMIT ${limit * 4}`),
    );
    return rows.map((r: any): SearchHit => {
      const opens = full || Number(r.opens) === 1;
      return {
        type: "subject",
        id: Number(r.subject_id),
        title: r.name,
        subtitle: line(r.code, r.category),
        url: opens ? `/subjects/${r.subject_id}` : `/academics?tab=subjects&q=${encodeURIComponent(r.name)}`,
        badges: r.status && r.status !== "ACTIVE" ? [String(r.status).toLowerCase()] : undefined,
        score: rank(q, r.name, [r.code]),
      };
    });
  },
};

/**
 * Classes: programmes, grades and class groups.
 *   MANAGE_ACADEMICS                        all of them          -> Academics (right tab)
 *   class teacher / programme lead (scope)  their class groups   -> Class Users / Program Academics
 *   VIEW_MY_STUDENTS                        class groups taught  -> My Students, filtered to it
 * Ids are offset per kind so `class:ID` stays unique in one response.
 */
const KIND_OFFSET = { class_group: 0, grade: 1_000_000_000, program: 2_000_000_000 } as const;

export const classesProvider: Provider = {
  type: "class",
  applies: (ctx) =>
    ["MANAGE_ACADEMICS", "VIEW_USERS_BY_CLASS_TEACHER_GRADE", "VIEW_PROGRAM_ACADEMICS", "VIEW_MY_STUDENTS"].some((p) => ctx.perms.has(p)),
  async run(ctx, q, limit) {
    const admin = ctx.perms.has("MANAGE_ACADEMICS");
    const hits: SearchHit[] = [];

    // Which class groups this person may reach, and where each one opens.
    const reach = new Map<number, string>();
    if (!admin) {
      if (ctx.perms.has("VIEW_USERS_BY_CLASS_TEACHER_GRADE") || ctx.perms.has("VIEW_PROGRAM_ACADEMICS")) {
        const scope = await resolveUserScope(ctx.userId, ctx.yearId);
        if (scope.scoped) {
          const base = ctx.perms.has("VIEW_USERS_BY_CLASS_TEACHER_GRADE") ? "/class-users" : "/program-academics";
          for (const id of scope.classGroupIds) reach.set(id, base);
        }
      }
      if (ctx.perms.has("VIEW_MY_STUDENTS") && ctx.yearId) {
        const taught = rowsOf(
          await db.execute(sql`
            SELECT DISTINCT class_group_id FROM TeacherSubjectAssignment
            WHERE user_id = ${ctx.userId} AND academic_year_id = ${ctx.yearId}`),
        );
        for (const t of taught) {
          const id = Number(t.class_group_id);
          if (!reach.has(id)) reach.set(id, `/my-students?class_group_id=${id}`);
        }
      }
      if (!reach.size) return [];
    }

    const groups = rowsOf(
      await db.execute(sql`
        SELECT cg.class_group_id, cg.name, g.name AS grade, pr.name AS program
        FROM ClassGroup cg
        LEFT JOIN Grade g ON g.grade_id = cg.grade_id
        LEFT JOIN Program pr ON pr.program_id = g.program_id
        WHERE ${matchAll(q.tokens, [sql`CONCAT(COALESCE(g.name, ''), ' ', cg.name)`, sql`pr.name`])}
          ${admin ? sql`` : sql`AND cg.class_group_id IN (${idList([...reach.keys()])})`}
        ORDER BY g.name, cg.name
        LIMIT ${limit * 3}`),
    );
    for (const r of groups) {
      const title = `${r.grade ? `${r.grade} ` : ""}${r.name}`.trim();
      hits.push({
        type: "class",
        id: KIND_OFFSET.class_group + Number(r.class_group_id),
        title,
        subtitle: line("Class group", r.program),
        url: admin ? `/academics?tab=class-groups&q=${encodeURIComponent(r.name)}` : reach.get(Number(r.class_group_id))!,
        score: rank(q, title, [r.name, r.program]),
      });
    }

    if (admin) {
      const [grades, programs] = await Promise.all([
        db.execute(sql`
          SELECT g.grade_id, g.name, pr.name AS program FROM Grade g
          LEFT JOIN Program pr ON pr.program_id = g.program_id
          WHERE ${matchAll(q.tokens, [sql`g.name`, sql`pr.name`])}
          ORDER BY g.name LIMIT ${limit * 2}`),
        db.execute(sql`
          SELECT program_id, name FROM Program
          WHERE ${matchAll(q.tokens, [sql`name`])}
          ORDER BY name LIMIT ${limit}`),
      ]);
      for (const r of rowsOf(grades))
        hits.push({
          type: "class",
          id: KIND_OFFSET.grade + Number(r.grade_id),
          title: r.name,
          subtitle: line("Grade", r.program),
          url: `/academics?tab=grades&q=${encodeURIComponent(r.name)}`,
          score: rank(q, r.name, [r.program]),
        });
      for (const r of rowsOf(programs))
        hits.push({
          type: "class",
          id: KIND_OFFSET.program + Number(r.program_id),
          title: r.name,
          subtitle: "Programme",
          url: `/academics?tab=programs&q=${encodeURIComponent(r.name)}`,
          score: rank(q, r.name),
        });
    }
    return hits;
  },
};
