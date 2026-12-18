import { describe, expect, it } from "vitest";
import { bookOf, changedIds, isRecorded, parseCell, parsePaste, savePayload } from "../marksEntry";
import { NO_FILTERS, applyFilters, byTeacher, sortSubjects, summarize, toneOf } from "../completion";
import type { MarksCompletion, SubjectCompletion } from "../../../api/marks";

describe("marks entry rules (same as Task Mentor's form)", () => {
  it("reads typed and pasted cells", () => {
    expect(parseCell("18,5", 20)).toEqual({ score: "18.5", status: "scored" });
    expect(parseCell("25", 20)).toEqual({ score: "20", status: "scored" });
    expect(parseCell("abs", 20)).toEqual({ score: "", status: "absent" });
    expect(parseCell("E", 20)).toEqual({ score: "", status: "exempt" });
    expect(parseCell("n/a", 20)).toBeNull();
    expect(parsePaste("Ana\t12\nBen\tabsent\n\nCy\t?\n", 20)).toEqual([{ score: "12", status: "scored" }, { score: "", status: "absent" }, null, null]);
  });

  it("sends only changed rows, never an emptied saved mark, and flags invalid ones", () => {
    const saved = bookOf([
      { student_id: 1, score: 10, status: "scored" },
      { student_id: 2, score: 0, status: "absent" },
    ]);
    expect(isRecorded(saved[2])).toBe(true);
    const book = { ...saved, 1: { score: "", status: "scored" as const }, 3: { score: "15", status: "scored" as const }, 4: { score: "99", status: "scored" as const }, 5: { score: "", status: "exempt" as const } };
    expect(changedIds(book, saved).sort()).toEqual([1, 3, 4, 5]);
    expect(savePayload(book, saved, 20)).toEqual({
      scores: [
        { student_id: 3, score: 15, status: "scored" },
        { student_id: 5, score: 0, status: "exempt" },
      ],
      kept: [1],
      invalid: [4],
    });
  });
});

const subject = (o: Partial<SubjectCompletion>): SubjectCompletion => ({
  subject_id: 1,
  name: "Web",
  code: "W1",
  class_groups: ["L3 A"],
  teachers: ["Aline"],
  students: 10,
  categories: [{ category: "FA", assessments: 1, finished: 1, recorded: 6, expected: 10, rate: 60, status: "in_progress", items: [] }],
  recorded: 6,
  expected: 10,
  rate: 60,
  status: "in_progress",
  unmapped: 0,
  missing_marks: 4,
  ...o,
});
const subjects = [
  subject({}),
  subject({ subject_id: 2, name: "Physics", code: "P1", class_groups: ["L3 B"], teachers: ["Eric"], rate: 100, status: "complete", missing_marks: 0, categories: [{ category: "FA", assessments: 1, finished: 1, recorded: 10, expected: 10, rate: 100, status: "complete", items: [] }] }),
  subject({ subject_id: 3, name: "Art", code: null, teachers: [], rate: null, status: "upcoming", missing_marks: 0, categories: [{ category: "FA", assessments: 1, finished: 0, recorded: 0, expected: 0, rate: null, status: "upcoming", items: [] }] }),
];
const data = { categories: [{ key: "FA", label: "Formative Assessment", short: "FA" }] } as MarksCompletion;

describe("completion dashboard rules", () => {
  it("filters by search, class, teacher and status", () => {
    expect(applyFilters(subjects, { ...NO_FILTERS, q: "p1" }).map((s) => s.subject_id)).toEqual([2]);
    expect(applyFilters(subjects, { ...NO_FILTERS, class_group: "L3 A" }).map((s) => s.subject_id)).toEqual([1, 3]);
    expect(applyFilters(subjects, { ...NO_FILTERS, teacher: "Eric" }).map((s) => s.subject_id)).toEqual([2]);
    expect(applyFilters(subjects, { ...NO_FILTERS, status: "upcoming" }).map((s) => s.subject_id)).toEqual([3]);
  });

  it("totals what is listed, leaving upcoming subjects out of the rate", () => {
    const t = summarize(data, subjects);
    expect([t.rate, t.complete, t.upcoming, t.missing_marks]).toEqual([80, 1, 1, 4]);
    expect(t.by_category[0]).toMatchObject({ key: "FA", rate: 80, recorded: 16, expected: 20 });
  });

  it("ranks teachers and subjects least complete first, upcoming last", () => {
    expect(byTeacher(subjects).map((t) => [t.teacher, t.rate])).toEqual([
      ["Aline", 60],
      ["Eric", 100],
      ["No teacher assigned", null],
    ]);
    expect(sortSubjects(subjects, "rate", 1).map((s) => s.subject_id)).toEqual([1, 2, 3]);
    expect(sortSubjects(subjects, "name", 1).map((s) => s.name)).toEqual(["Art", "Physics", "Web"]);
    expect(sortSubjects(subjects, "missing", -1)[0].subject_id).toBe(1);
  });

  it("tones a rate: done, good, behind, none (no assessment), idle (nothing due)", () => {
    expect([toneOf(100), toneOf(80), toneOf(40), toneOf(0, false), toneOf(null)]).toEqual(["done", "good", "behind", "none", "idle"]);
  });
});

import { canType, filterStudents, firstGap, groupColumns, neighbour, nextGap, readTyped, recount, showPercent, sortStudents, withCell } from "../details";
import type { MarksMatrix as M } from "../../../api/marks";

describe("marks details rules", () => {
  const col = (key: string, o: object = {}) => ({ key, kind: key.split(":")[0], id: Number(key.split(":")[1]), title: key, category: "FA", max_score: 20, at: null, closed: true, optional: false, editable: true, recorded: 0, missing: 0, to_grade: 0, ...o });
  const st = (id: number, cells: Record<string, string>) => ({ student_id: id, name: `S${id}`, reg_number: null, missing: 0, to_grade: 0, cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, { state: v, score: v === "scored" ? 10 : null }])) });
  const m = () =>
    recount({
      assessments: [col("manual:1"), col("quiz:2", { editable: false }), col("assignment:3"), col("manual:4", { category: "IA", optional: true })],
      students: [st(1, { "manual:1": "scored", "quiz:2": "missing", "assignment:3": "to_grade", "manual:4": "missing" }), st(2, { "manual:1": "missing", "quiz:2": "upcoming", "assignment:3": "missing", "manual:4": "missing" })],
    } as unknown as M);

  it("reads a typed cell strictly: no silent clamping, letters only on recorded marks", () => {
    const manual = { kind: "manual" as const, max_score: 20 };
    expect(readTyped("18,5", manual)).toEqual({ ok: true, state: "scored", score: 18.5 });
    expect(readTyped(" A ", manual)).toEqual({ ok: true, state: "absent", score: 0 });
    expect(readTyped("21", manual)).toEqual({ ok: false, reason: "The mark can't be above 20." });
    expect(readTyped("-1", manual).ok).toBe(false);
    expect(readTyped("1e1", manual).ok).toBe(false);
    expect(readTyped("e", { kind: "assignment", max_score: 20 }).ok).toBe(false);
  });

  it("counts gaps on due work only and never on optional columns; a save updates every count", () => {
    const a = m();
    expect(a.totals).toEqual({ students: 2, assessments: 4, recorded: 1, expected: 6, missing: 3, to_grade: 1, students_with_gaps: 2 });
    const b = withCell(a, 2, "manual:1", { state: "scored", score: 12 });
    expect(b.totals.missing).toBe(2);
    expect(b.students[1].missing).toBe(1);
    expect(b.assessments[0]).toMatchObject({ recorded: 2, missing: 0 });
  });

  it("lets a mark be typed where it may: never a quiz, never over a given assignment mark", () => {
    const a = m();
    const [manual, quiz, asg] = a.assessments;
    expect(canType(manual, { state: "scored", score: 3 })).toBe(true);
    expect(canType(quiz, { state: "missing", score: null })).toBe(false);
    expect(canType(asg, { state: "to_grade", score: null })).toBe(true);
    expect(canType(asg, { state: "scored", score: 3 })).toBe(false);
  });

  it("moves to the next missing cell down the column, then across; filters and groups", () => {
    const a = m();
    expect(nextGap(a.students, a.assessments, { studentId: 1, key: "manual:1" })).toEqual({ studentId: 2, key: "manual:1" });
    expect(nextGap(a.students, a.assessments, { studentId: 2, key: "manual:1" })).toEqual({ studentId: 2, key: "assignment:3" });
    expect(nextGap(a.students, a.assessments, { studentId: 2, key: "manual:4" })).toBeNull();
    expect(filterStudents(a.students, "s2", "missing").map((s) => s.student_id)).toEqual([2]);
    expect(filterStudents(a.students, "", "to_grade").map((s) => s.student_id)).toEqual([1]);
    expect(groupColumns(a.assessments, (k) => String(k)).map((g) => [g.category, g.span])).toEqual([["FA", 3], ["IA", 1]]);
  });

  it("orders rows by name or gaps, a focused column's gaps first; finds the first gap and the neighbours", () => {
    const a = m();
    expect(sortStudents(a.students, { by: "missing", dir: -1 }, null).map((s) => s.student_id)).toEqual([2, 1]);
    expect(sortStudents(a.students, { by: "name", dir: 1 }, null).map((s) => s.student_id)).toEqual([1, 2]);
    expect(sortStudents(a.students, { by: "name", dir: 1 }, "manual:1").map((s) => s.student_id)).toEqual([2, 1]);
    // Student 1's quiz gap can't be typed: their first gap that can is the optional column.
    expect(firstGap(a.students, a.assessments, { studentId: 1 })).toEqual({ studentId: 1, key: "manual:4" });
    expect(firstGap(a.students, a.assessments, { key: "assignment:3" })).toEqual({ studentId: 2, key: "assignment:3" });
    expect(firstGap(a.students, a.assessments, { key: "quiz:2" })).toBeNull();
    expect(neighbour(a.students, a.assessments[0], 1, 1)).toEqual({ studentId: 2, key: "manual:1" });
    expect(neighbour(a.students, a.assessments[0], 1, -1)).toBeNull();
    expect(showPercent(15, 20)).toBe("75%");
  });
});
