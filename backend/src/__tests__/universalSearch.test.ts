// Universal search (services/search, routes/search.ts) against the test database:
// every kind of result must be exactly what the page it opens would show the same person.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { sql } from "drizzle-orm";
import { db } from "../db";
import {
  createAcademicPeriod,
  createProgramGradeClassGroupDetailed,
  createStudentClassGroup,
  createStudentSubjectEnrollment,
  createSubject,
  createTeacherSubjectAssignment,
  createUser,
  createUserGradeAssignment,
  createSchemeOfWork,
} from "../test/fixtures";
import { universalSearch, SearchContext, Provider, SearchHit, parseQuery } from "../services/search";
import { likeEscape, matchesAll, rank } from "../services/search/text";
import { clearSharedNotesCache } from "../services/search/providers/learning";
import { searchRouter } from "../routes/search";
import { TokenBucket } from "../middleware/rateLimit";

const rows = (r: unknown): any[] => (Array.isArray(r) && Array.isArray(r[0]) ? r[0] : (r as any[]));

// A token no other test data contains, so every search below is deterministic.
const M = `zq${Date.now().toString(36)}`;

let yearId: number;
let termId: number;
let classA: { programId: number; gradeId: number; classGroupId: number };
let classB: { programId: number; gradeId: number; classGroupId: number };
let admin: number, classTeacher: number, teacher: number, outsider: number, parent: number, mentor: number;
let studentA: number, studentB: number, inactive: number;
let subjectTaught: number, subjectOther: number;
const created = { users: [] as number[], subjects: [] as number[], docs: [] as number[], folders: [] as number[], notes: [] as number[], projects: [] as number[], concerns: [] as number[], systems: [] as number[] };

const nameUser = async (id: number, first: string, last: string, extra: Record<string, string> = {}) => {
  await db.execute(sql`UPDATE UserProfile SET first_name = ${first}, last_name = ${last} WHERE user_id = ${id}`);
  if (extra.registration_number)
    await db.execute(sql`UPDATE UserProfile SET registration_number = ${extra.registration_number} WHERE user_id = ${id}`);
  if (extra.email) await db.execute(sql`UPDATE User SET email = ${extra.email} WHERE user_id = ${id}`);
};

const user = async (type: "TEACHER" | "ADMIN" | "STUDENT" | "STAFF" | "PARENT", first: string, last = M) => {
  const id = await createUser({ userType: type });
  created.users.push(id);
  await nameUser(id, first, last);
  return id;
};

/** A searcher with exactly these permissions (no DB roles needed). */
const ctxFor = (userId: number, perms: string[] = [], o: Partial<SearchContext> & { caps?: string[] } = {}): SearchContext => ({
  userId,
  perms: new Set(perms),
  userType: o.userType ?? "TEACHER",
  yearId: o.yearId === undefined ? yearId : o.yearId,
  can: async (cap) => (o.caps ?? []).includes(cap),
  scope: async () => null,
  projectViewer: async () => ({ userId, summary: null, detail: null, review: null, manageAny: false }),
});

const search = async (ctx: SearchContext, q: string, types?: any[]) => universalSearch(ctx, q, { types, limit: 20 });
const hitsOf = (res: Awaited<ReturnType<typeof search>>, type: string): SearchHit[] => res.groups.find((g) => g.type === type)?.hits ?? [];
const ids = (res: Awaited<ReturnType<typeof search>>, type: string) => hitsOf(res, type).map((h) => h.id);

beforeAll(async () => {
  ({ academicYearId: yearId, academicTermId: termId } = await createAcademicPeriod());
  classA = await createProgramGradeClassGroupDetailed();
  classB = await createProgramGradeClassGroupDetailed();

  admin = await user("ADMIN", "Admin");
  classTeacher = await user("TEACHER", "Claude", `${M}lead`);
  teacher = await user("TEACHER", "Tito", `${M}teach`);
  outsider = await user("TEACHER", "Otto", `${M}out`);
  parent = await user("PARENT", "Pat", `${M}parent`);
  mentor = await user("STAFF", "Mena", `${M}mentor`);
  studentA = await user("STUDENT", "Uwase", M);
  studentB = await user("STUDENT", "Ubwiza", M);
  inactive = await user("STUDENT", "Gone", M);
  await nameUser(studentA, "Uwase", M, { registration_number: `R${M}A`, email: `secret.${M}@example.com` });
  await db.execute(sql`UPDATE User SET status = 'INACTIVE' WHERE user_id = ${inactive}`);

  await createStudentClassGroup({ userId: studentA, classGroupId: classA.classGroupId, academicYearId: yearId });
  await createStudentClassGroup({ userId: studentB, classGroupId: classB.classGroupId, academicYearId: yearId });
  await createStudentClassGroup({ userId: inactive, classGroupId: classA.classGroupId, academicYearId: yearId });
  await createUserGradeAssignment({ userId: classTeacher, gradeId: classA.gradeId, classGroupId: classA.classGroupId, academicYearId: yearId });

  subjectTaught = await createSubject();
  subjectOther = await createSubject();
  created.subjects.push(subjectTaught, subjectOther);
  await db.execute(sql`UPDATE Subject SET name = ${`Physics ${M}`} WHERE subject_id = ${subjectTaught}`);
  await db.execute(sql`UPDATE Subject SET name = ${`Chemistry ${M}`} WHERE subject_id = ${subjectOther}`);
  await createTeacherSubjectAssignment({ userId: teacher, subjectId: subjectTaught, classGroupId: classA.classGroupId, academicYearId: yearId });
  await createStudentSubjectEnrollment({ userId: studentA, subjectId: subjectTaught, academicYearId: yearId });

  await db.execute(sql`INSERT INTO Parenting (student_id, parent_id, relationship) VALUES (${studentB}, ${parent}, 'MOTHER')`);
  await db.execute(sql`INSERT INTO MentorAssignment (mentor_id, student_id, academic_year_id, status, assigned_by) VALUES (${mentor}, ${studentB}, ${yearId}, 'ACTIVE', ${admin})`);
});

afterAll(async () => {
  const list = (a: number[]) => sql.join((a.length ? a : [0]).map((i) => sql`${i}`), sql`, `);
  const u = list(created.users);
  await db.execute(sql`DELETE FROM SafeguardingConcern WHERE concern_id IN (${list(created.concerns)})`);
  await db.execute(sql`DELETE FROM SideProjectMember WHERE project_id IN (${list(created.projects)})`);
  await db.execute(sql`DELETE FROM SideProject WHERE project_id IN (${list(created.projects)})`);
  await db.execute(sql`DELETE FROM DocumentPermission WHERE document_id IN (${list(created.docs)})`);
  await db.execute(sql`DELETE FROM Document WHERE document_id IN (${list(created.docs)})`);
  await db.execute(sql`DELETE FROM DocumentFolder WHERE folder_id IN (${list(created.folders)})`);
  await db.execute(sql`DELETE FROM LessonNote WHERE note_id IN (${list(created.notes)})`);
  await db.execute(sql`DELETE FROM \`System\` WHERE system_id IN (${list(created.systems)})`);
  await db.execute(sql`DELETE FROM SchemeOfWork WHERE user_id IN (${u})`);
  await db.execute(sql`DELETE FROM MentorAssignment WHERE mentor_id IN (${u})`);
  await db.execute(sql`DELETE FROM Parenting WHERE parent_id IN (${u})`);
  await db.execute(sql`DELETE FROM StudentSubjectEnrollment WHERE user_id IN (${u})`);
  await db.execute(sql`DELETE FROM TeacherSubjectAssignment WHERE user_id IN (${u})`);
  await db.execute(sql`DELETE FROM StudentClassGroup WHERE user_id IN (${u})`);
  await db.execute(sql`DELETE FROM UserGrade WHERE user_id IN (${u})`);
  await db.execute(sql`DELETE FROM Subject WHERE subject_id IN (${list(created.subjects)})`);
  await db.execute(sql`DELETE FROM UserProfile WHERE user_id IN (${u})`);
  await db.execute(sql`DELETE FROM User WHERE user_id IN (${u})`);
});

// ─── query text ──────────────────────────────────────────────────────────────

describe("query parsing and ranking", () => {
  it("needs two characters and keeps at most five distinct words", () => {
    expect(parseQuery("a")).toBeNull();
    expect(parseQuery("   ")).toBeNull();
    expect(parseQuery(42)).toBeNull();
    expect(parseQuery("--")).toBeNull();
    expect(parseQuery("  Uwase   MARIE ")).toEqual({ raw: "Uwase MARIE", tokens: ["uwase", "marie"] });
    expect(parseQuery("a b c d e f g")!.tokens).toHaveLength(5);
    expect(parseQuery("maths maths")!.tokens).toEqual(["maths"]);
    expect(parseQuery("x@y.com")!.tokens).toEqual(["x@y.com"]);
  });

  it("escapes LIKE wildcards so they match literally", () => {
    expect(likeEscape("50%_a\\b")).toBe("50\\%\\_a\\\\b");
  });

  it("ranks exact > prefix > word starts > contains > secondary only", () => {
    const q = parseQuery("maths")!;
    const exact = rank(q, "Maths");
    const prefix = rank(q, "Mathsy");
    const word = rank(q, "Applied Maths");
    const inside = rank(q, "Aftermaths");
    const secondary = rank(q, "Algebra", ["MATHS"]);
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
    expect(secondary).toBeLessThan(word);
    expect(matchesAll(["ab", "cd"], ["xxab", null, "CD"])).toBe(true);
    expect(matchesAll(["ab", "zz"], ["ab"])).toBe(false);
  });
});

// ─── orchestration ───────────────────────────────────────────────────────────

describe("universalSearch orchestration", () => {
  const hit = (type: any, id: number, score = 50): SearchHit => ({ type, id, title: `t${id}`, url: `/x/${id}`, score });
  const fake = (type: any, run: Provider["run"], applies = true): Provider => ({ type, applies: () => applies, run });

  it("keeps answering when one provider fails or hangs, and reports it as partial", async () => {
    const res = await universalSearch(ctxFor(admin), "hello", {
      providers: [
        fake("person", async () => [hit("person", 1, 90)]),
        fake("subject", async () => {
          throw new Error("boom");
        }),
        fake("course", () => new Promise(() => undefined)),
      ],
      timeoutMs: 50,
    });
    expect(res.groups.map((g) => g.type)).toEqual(["person"]);
    expect(res.partial.sort()).toEqual(["course", "subject"]);
  });

  it("lists available kinds even for an empty query, and skips providers that do not apply", async () => {
    let ran = false;
    const res = await universalSearch(ctxFor(admin), "", {
      providers: [fake("person", async () => ((ran = true), [])), fake("system", async () => [], false)],
    });
    expect(res.available).toEqual(["person"]);
    expect(res.groups).toEqual([]);
    expect(ran).toBe(false);
  });

  it("filters by type, dedupes by id, caps per group and orders groups by best score", async () => {
    const res = await universalSearch(ctxFor(admin), "hello", {
      limit: 2,
      providers: [
        fake("person", async () => [hit("person", 1, 40), hit("person", 1, 40), hit("person", 2, 30), hit("person", 3, 20)]),
        fake("subject", async () => [hit("subject", 9, 95)]),
        fake("system", async () => [hit("system", 5, 99)]),
      ],
      types: ["person", "subject"],
    });
    expect(res.groups.map((g) => g.type)).toEqual(["subject", "person"]);
    const people = res.groups[1];
    expect(people.hits.map((h) => h.id)).toEqual([1, 2]);
    expect(people.more).toBe(true);
  });
});

// ─── people ──────────────────────────────────────────────────────────────────

describe("people", () => {
  it("MANAGE_USERS finds everyone, inactive included and ranked lower, opening the Users page", async () => {
    const res = await search(ctxFor(admin, ["MANAGE_USERS"]), M);
    const people = hitsOf(res, "person");
    expect(people.map((p) => p.id)).toEqual(expect.arrayContaining([studentA, studentB, inactive, teacher]));
    expect(people.find((p) => p.id === studentA)!.url).toBe(`/users?user=${studentA}`);
    const gone = people.find((p) => p.id === inactive)!;
    expect(gone.badges).toEqual(["Inactive"]);
    // contact details are searchable for user managers only
    expect(ids(await search(ctxFor(admin, ["MANAGE_USERS"]), `secret.${M}`), "person")).toEqual([studentA]);
  });

  it("a person with no roster finds nobody", async () => {
    expect(ids(await search(ctxFor(outsider, ["VIEW_MY_ASSIGNED_SUBJECTS"]), M), "person")).toEqual([]);
  });

  it("a student without a people permission cannot search people at all", async () => {
    const res = await search(ctxFor(studentA, ["VIEW_MY_ENROLLED_SUBJECTS"], { userType: "STUDENT" }), M);
    expect(res.available).not.toContain("person");
    expect(ids(res, "person")).toEqual([]);
  });

  it("a class teacher finds their own class only, active students only, and never by e-mail", async () => {
    const ctx = ctxFor(classTeacher, ["VIEW_USERS_BY_CLASS_TEACHER_GRADE"]);
    const found = ids(await search(ctx, `Uwase ${M}`), "person");
    expect(found).toEqual([studentA]);
    expect(hitsOf(await search(ctx, M), "person").find((h) => h.id === studentA)!.url).toBe(`/class-users?user=${studentA}`);
    const all = ids(await search(ctx, M), "person");
    expect(all).not.toContain(studentB); // other class
    expect(all).not.toContain(inactive); // disabled
    expect(ids(await search(ctx, `secret.${M}`), "person")).toEqual([]);
    expect(ids(await search(ctx, `R${M}A`), "person")).toEqual([studentA]); // registration number is on the roster
  });

  it("a subject teacher finds the students they teach, opening My Students", async () => {
    const res = await search(ctxFor(teacher, ["VIEW_MY_STUDENTS"]), M);
    const people = hitsOf(res, "person");
    expect(people.map((p) => p.id)).toEqual([studentA]);
    expect(people[0].url).toBe(`/my-students?q=${encodeURIComponent(`Uwase ${M}`)}`);
  });

  it("a mentor finds their mentee and a parent finds their child, with no permission at all", async () => {
    const m = hitsOf(await search(ctxFor(mentor, [], { userType: "STAFF" }), M), "person");
    expect(m.map((h) => h.id)).toEqual([studentB]);
    expect(m[0].url).toBe(`/my-mentees/${studentB}`);
    const p = hitsOf(await search(ctxFor(parent, [], { userType: "PARENT" }), M), "person");
    expect(p.map((h) => h.id)).toEqual([studentB]);
    expect(p[0].url).toBe("/family");
    // the parent relation needs the PARENT profile
    expect(ids(await search(ctxFor(parent, [], { userType: "STAFF" }), M), "person")).toEqual([]);
  });

  it("matches every word, in any order, and treats % literally", async () => {
    const ctx = ctxFor(admin, ["MANAGE_USERS"]);
    expect(ids(await search(ctx, `${M} uwase`), "person")).toEqual([studentA]);
    expect(ids(await search(ctx, `uwase nobodyhere${M}`), "person")).toEqual([]);
    expect(ids(await search(ctx, "%%"), "person")).toEqual([]);
  });
});

// ─── subjects, classes, schemes ──────────────────────────────────────────────

describe("subjects and classes", () => {
  it("a student finds only subjects they are actively enrolled in", async () => {
    const ctx = ctxFor(studentA, ["VIEW_MY_ENROLLED_SUBJECTS"], { userType: "STUDENT" });
    const res = hitsOf(await search(ctx, M), "subject");
    expect(res.map((s) => s.id)).toEqual([subjectTaught]);
    expect(res[0].url).toBe(`/subjects/${subjectTaught}`);
    expect(ids(await search(ctxFor(studentB, ["VIEW_MY_ENROLLED_SUBJECTS"], { userType: "STUDENT" }), M), "subject")).toEqual([]);
  });

  it("a teacher finds the subjects they teach; an academics admin finds all, opening Academics", async () => {
    expect(ids(await search(ctxFor(teacher, ["VIEW_MY_ASSIGNED_SUBJECTS"]), M), "subject")).toEqual([subjectTaught]);
    const all = hitsOf(await search(ctxFor(admin, ["MANAGE_ACADEMICS"]), M), "subject");
    expect(all.map((s) => s.id).sort()).toEqual([subjectTaught, subjectOther].sort());
    expect(all.find((s) => s.id === subjectOther)!.url).toMatch(/^\/academics\?tab=subjects&q=/);
    const curriculum = hitsOf(await search(ctxFor(admin, ["MANAGE_CURRICULUM"]), M), "subject");
    expect(curriculum.find((s) => s.id === subjectOther)!.url).toBe(`/subjects/${subjectOther}`);
  });

  it("class groups: admins all, a class teacher only their own", async () => {
    const [cg] = rows(await db.execute(sql`SELECT name FROM ClassGroup WHERE class_group_id = ${classA.classGroupId}`));
    const [cgB] = rows(await db.execute(sql`SELECT name FROM ClassGroup WHERE class_group_id = ${classB.classGroupId}`));
    const lead = ctxFor(classTeacher, ["VIEW_USERS_BY_CLASS_TEACHER_GRADE"]);
    expect(hitsOf(await search(lead, cg.name), "class").map((h) => h.url)).toEqual(["/class-users"]);
    expect(ids(await search(lead, cgB.name), "class")).toEqual([]);
    expect(ids(await search(ctxFor(admin, ["MANAGE_ACADEMICS"]), cgB.name), "class")).toEqual([classB.classGroupId]);
  });

  it("schemes: a teacher finds their own (calendar link); SOW oversight finds everyone's by teacher name", async () => {
    await createSchemeOfWork({ userId: teacher, subjectId: subjectTaught, classGroupId: classA.classGroupId, academicTermId: termId });
    const own = hitsOf(await search(ctxFor(teacher, ["VIEW_MY_ASSIGNED_SUBJECTS"]), `Physics ${M}`), "scheme");
    expect(own).toHaveLength(1);
    expect(own[0].url).toBe(`/scheme-of-work/calendar?subject_id=${subjectTaught}&class_group_id=${classA.classGroupId}&academic_term_id=${termId}`);
    expect(ids(await search(ctxFor(outsider, ["VIEW_MY_ASSIGNED_SUBJECTS"]), `Physics ${M}`), "scheme")).toEqual([]);
    const lead = hitsOf(await search(ctxFor(admin, ["VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST"]), `Tito ${M}teach`), "scheme");
    expect(lead).toHaveLength(1);
    expect(lead[0].url).toMatch(/^\/all-teachers-sow\/details\?user_id=/);
  });
});

// ─── notes, documents, projects, concerns, systems ──────────────────────────

describe("workspace records", () => {
  it("lesson notes: authors find their own notes only", async () => {
    const [r] = (await db.execute(sql`
      INSERT INTO LessonNote (user_id, subject_id, class_group_id, title, status, source)
      VALUES (${teacher}, ${subjectTaught}, ${classA.classGroupId}, ${`Forces ${M}`}, 'DRAFT', 'MANUAL')`)) as any;
    created.notes.push(r.insertId);
    clearSharedNotesCache();
    const mine = hitsOf(await search(ctxFor(teacher, ["MANAGE_LESSON_NOTES"]), `forces ${M}`), "lesson_note");
    expect(mine.map((n) => n.url)).toEqual([`/lesson-notes/${r.insertId}`]);
    expect(mine[0].badges).toEqual(["Draft"]);
    expect(ids(await search(ctxFor(outsider, ["MANAGE_LESSON_NOTES"]), `forces ${M}`), "lesson_note")).toEqual([]);
  });

  it("shared lesson notes: a student finds published notes that reach their class only", async () => {
    const [r] = (await db.execute(sql`
      INSERT INTO LessonNote (user_id, subject_id, class_group_id, title, status, source)
      VALUES (${teacher}, ${subjectTaught}, ${classA.classGroupId}, ${`Momentum ${M}`}, 'PUBLISHED', 'MANUAL')`)) as any;
    const [d] = (await db.execute(sql`
      INSERT INTO LessonNote (user_id, subject_id, class_group_id, title, status, source)
      VALUES (${teacher}, ${subjectTaught}, ${classA.classGroupId}, ${`Momentum draft ${M}`}, 'DRAFT', 'MANUAL')`)) as any;
    created.notes.push(r.insertId, d.insertId);
    clearSharedNotesCache();
    const reader = (id: number) => ctxFor(id, ["VIEW_SHARED_LESSON_NOTES"], { userType: "STUDENT" });
    const hits = hitsOf(await search(reader(studentA), `momentum ${M}`), "lesson_note");
    expect(hits.map((h) => h.url)).toEqual([`/shared-lesson-notes/${r.insertId}`]);
    expect(hits[0].subtitle).toContain(`Tito ${M}teach`);
    expect(ids(await search(reader(studentB), `momentum ${M}`), "lesson_note")).toEqual([]);
  });

  it("courses: builders open the studio, members the course, oversight the register", async () => {
    const scheme = await createSchemeOfWork({ userId: teacher, subjectId: subjectTaught, classGroupId: classA.classGroupId, academicTermId: termId });
    const [c] = (await db.execute(sql`
      INSERT INTO Course (scheme_id, subject_id, class_group_id, academic_term_id, owner_user_id, title, status)
      VALUES (${scheme}, ${subjectTaught}, ${classA.classGroupId}, ${termId}, ${outsider}, ${`Mechanics ${M}`}, 'PUBLISHED')`)) as any;
    try {
      const q = `mechanics ${M}`;
      expect(hitsOf(await search(ctxFor(teacher, ["MANAGE_COURSE_CONTENT"]), q), "course").map((h) => h.url)).toEqual([
        `/elearning/courses/${c.insertId}/studio`,
      ]);
      expect(hitsOf(await search(ctxFor(studentA, ["VIEW_MY_COURSES"], { userType: "STUDENT" }), q), "course").map((h) => h.url)).toEqual([
        `/my-learning/courses/${c.insertId}`,
      ]);
      expect(ids(await search(ctxFor(studentB, ["VIEW_MY_COURSES"], { userType: "STUDENT" }), q), "course")).toEqual([]);
      expect(ids(await search(ctxFor(classTeacher, ["MANAGE_COURSE_CONTENT"]), q), "course")).toEqual([]);
      expect(hitsOf(await search(ctxFor(admin, ["VIEW_ALL_COURSES"]), q), "course")[0].url).toMatch(/^\/admin\/elearning\?q=/);
    } finally {
      await db.execute(sql`DELETE FROM Course WHERE course_id = ${c.insertId}`);
    }
  });

  it("documents: own files and folders, plus files shared with you; never someone else's", async () => {
    const [f] = (await db.execute(sql`INSERT INTO DocumentFolder (user_id, name) VALUES (${teacher}, ${`Exams ${M}`})`)) as any;
    created.folders.push(f.insertId);
    const doc = async (owner: number, name: string, folder: number | null = null) => {
      const [d] = (await db.execute(sql`
        INSERT INTO Document (user_id, folder_id, file_name, original_name, file_path, file_size, mime_type, file_extension)
        VALUES (${owner}, ${folder}, ${name}, ${name}, ${`/tmp/${name}`}, 10, 'application/pdf', 'pdf')`)) as any;
      created.docs.push(d.insertId);
      return d.insertId as number;
    };
    const own = await doc(teacher, `exam-paper-${M}.pdf`, f.insertId);
    const other = await doc(outsider, `private-${M}.pdf`);
    const shared = await doc(outsider, `shared-plan-${M}.pdf`);
    await db.execute(sql`INSERT INTO DocumentPermission (document_id, user_id, permission_type, shared_by) VALUES (${shared}, ${teacher}, 'VIEW', ${outsider})`);

    const res = await search(ctxFor(teacher), M);
    const docs = hitsOf(res, "document");
    expect(docs.map((d) => d.id).sort()).toEqual([own, shared].sort());
    expect(docs.find((d) => d.id === own)!.subtitle).toBe(`PDF · In Exams ${M}`);
    expect(docs.find((d) => d.id === shared)!.badges).toEqual(["Shared"]);
    expect(docs.map((d) => d.id)).not.toContain(other);
    expect(hitsOf(res, "folder").map((x) => x.url)).toEqual([`/documents?folder=${f.insertId}`]);
  });

  it("projects: owners and supervisors find theirs, opening the right board; strangers find nothing", async () => {
    const [p] = (await db.execute(sql`
      INSERT INTO SideProject (owner_user_id, title, title_key, problem_statement, supervisor_user_id, last_activity_at, created_by, created_at, updated_at)
      VALUES (${studentA}, ${`Solar dryer ${M}`}, ${`solar dryer ${M}`}, 'Drying crops without fuel takes too long.', ${teacher}, NOW(), ${studentA}, NOW(), NOW())`)) as any;
    created.projects.push(p.insertId);
    const own = hitsOf(await search(ctxFor(studentA, [], { userType: "STUDENT" }), `solar ${M}`), "project");
    expect(own.map((h) => h.url)).toEqual([`/my-projects?project=${p.insertId}`]);
    const sup = hitsOf(await search(ctxFor(teacher), `solar ${M}`), "project");
    expect(sup.map((h) => h.url)).toEqual([`/assigned-projects?project=${p.insertId}`]);
    expect(ids(await search(ctxFor(outsider), `solar ${M}`), "project")).toEqual([]);
    // leadership with the detail scope sees it on the monitor
    const lead = ctxFor(admin);
    lead.projectViewer = async () => ({ userId: admin, summary: { all: true }, detail: { all: true }, review: null, manageAny: false });
    expect(hitsOf(await search(lead, `solar ${M}`), "project").map((h) => h.url)).toEqual([`/projects-monitor?project=${p.insertId}`]);
  });

  it("safeguarding concerns: the safeguarding team only", async () => {
    const [c] = (await db.execute(sql`
      INSERT INTO SafeguardingConcern (student_id, source, category, severity, status, summary, created_at, updated_at)
      VALUES (${studentA}, 'staff', 'bullying', 'medium', 'new', 'Reported by a teacher', NOW(), NOW())`)) as any;
    created.concerns.push(c.insertId);
    const team = await search(ctxFor(admin, [], { caps: ["SAFEGUARDING_MANAGE"] }), `uwase ${M}`);
    expect(hitsOf(team, "concern").map((h) => h.url)).toEqual([`/safeguarding?concern=${c.insertId}`]);
    expect(team.available).toContain("concern");
    // permission name alone (legacy) is not enough: the route asks the v2 engine
    const other = await search(ctxFor(admin, ["SAFEGUARDING_MANAGE", "MANAGE_USERS"]), `uwase ${M}`);
    expect(ids(other, "concern")).toEqual([]);
    expect(other.available).not.toContain("concern");
  });

  it("systems: MANAGE_SYSTEMS only", async () => {
    const [s] = (await db.execute(sql`
      INSERT INTO \`System\` (name, description, client_id, client_secret, allowed_redirect_uris, icon_url, home_url, status)
      VALUES (${`Library ${M}`}, 'Books', ${`cid-${M}`}, 'x', '[]', '', 'https://library.example', 'ACTIVE')`)) as any;
    created.systems.push(s.insertId);
    expect(hitsOf(await search(ctxFor(admin, ["MANAGE_SYSTEMS"]), `library ${M}`), "system").map((h) => h.url)).toEqual([`/systems/${s.insertId}`]);
    expect(ids(await search(ctxFor(admin), `library ${M}`), "system")).toEqual([]);
  });
});

// ─── HTTP ────────────────────────────────────────────────────────────────────

describe("GET /search", () => {
  const app = (bucket = new TokenBucket(100, 0)) => {
    const a = express();
    a.use(
      "/search",
      searchRouter(
        (req: any, res, next) => {
          const id = Number(req.get("X-Test-User"));
          if (!id) return res.status(401).json({ message: "Unauthorized" });
          req.user = { userId: id, permissions: ["MANAGE_USERS"] };
          next();
        },
        async (req: any, year) => ctxFor(req.user.userId, req.user.permissions, { yearId: year ?? yearId }),
        bucket,
      ),
    );
    return a;
  };

  it("needs a session", async () => {
    await request(app()).get("/search?q=abc").expect(401);
  });

  it("answers grouped hits, honours types and never caches", async () => {
    const res = await request(app()).get(`/search?q=${encodeURIComponent(`uwase ${M}`)}&types=person,bogus&limit=3`).set("X-Test-User", String(admin)).expect(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.data.groups.map((g: any) => g.type)).toEqual(["person"]);
    expect(res.body.data.groups[0].hits[0]).toMatchObject({ id: studentA, url: `/users?user=${studentA}`, avatarUserId: studentA });
    expect(res.body.data.available).toContain("person");
  });

  it("an empty query returns no hits but the kinds on offer", async () => {
    const res = await request(app()).get("/search?q=").set("X-Test-User", String(admin)).expect(200);
    expect(res.body.data.groups).toEqual([]);
    expect(res.body.data.available).toEqual(expect.arrayContaining(["person", "document", "project"]));
  });

  it("limits each person, not each IP", async () => {
    const a = app(new TokenBucket(2, 0));
    const get = (u: number) => request(a).get("/search?q=ab").set("X-Test-User", String(u)).set("X-Test-Rate-Limit", "1");
    await get(admin).expect(200);
    await get(admin).expect(200);
    const r = await get(admin).expect(429);
    expect(r.headers["retry-after"]).toBe("30");
    await get(teacher).expect(200);
  });
});
