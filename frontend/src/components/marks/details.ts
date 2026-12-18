import type { CellState, MarksMatrix, MatrixAssessment, MatrixCell, MatrixStudent } from "../../api/marks";

/**
 * Pure rules of the marks details table (MarksDetailsDialog): what a typed
 * cell means, what the table looks like after a save, and where the cursor
 * goes next. Counting mirrors Task Mentor's services/marksMatrix.ts: a gap is
 * a due assessment without a mark; integrated assessment is never counted.
 */

export type Typed = { ok: true; state: "scored" | "absent" | "exempt"; score: number } | { ok: false; reason: string };

/** "15", "15,5" within 0..max; "a" absent and "e" exempt on recorded-marks assessments only. */
export function readTyped(raw: string, a: Pick<MatrixAssessment, "kind" | "max_score">): Typed {
  const t = raw.trim().toLowerCase();
  if (!t) return { ok: false, reason: "Type a mark." };
  const letters = a.kind === "manual";
  if (["a", "ab", "abs", "absent"].includes(t)) return letters ? { ok: true, state: "absent", score: 0 } : { ok: false, reason: "An assignment takes a mark, not absent." };
  if (["e", "ex", "exempt"].includes(t)) return letters ? { ok: true, state: "exempt", score: 0 } : { ok: false, reason: "An assignment takes a mark, not exempt." };
  if (!/^\d+([.,]\d+)?$/.test(t)) return { ok: false, reason: letters ? "Type a number, A for absent or E for exempt." : "Type a number." };
  const n = Number(t.replace(",", "."));
  if (n > a.max_score) return { ok: false, reason: `The mark can't be above ${a.max_score}.` };
  return { ok: true, state: "scored", score: Number(n.toFixed(2)) };
}

const isGap = (s: CellState) => s === "missing";
const isRecorded = (s: CellState) => s === "scored" || s === "absent" || s === "exempt";

/** Row, column and overall counts from the cells. */
export function recount(m: MarksMatrix): MarksMatrix {
  const assessments = m.assessments.map((a) => ({ ...a, recorded: 0, missing: 0, to_grade: 0 }));
  let recorded = 0;
  let expected = 0;
  const students = m.students.map((s) => {
    let missing = 0;
    let toGrade = 0;
    for (const a of assessments) {
      const c = s.cells[a.key];
      if (!c) continue;
      const counted = !a.optional;
      if (isGap(c.state)) {
        a.missing++;
        if (counted) missing++;
      } else if (c.state === "to_grade") {
        a.to_grade++;
        if (counted) toGrade++;
      } else if (isRecorded(c.state)) {
        a.recorded++;
        if (counted) recorded++;
      }
      if (counted && (a.closed || c.state !== "upcoming")) expected++;
    }
    return { ...s, missing, to_grade: toGrade };
  });
  return {
    ...m,
    assessments,
    students,
    totals: {
      students: students.length,
      assessments: assessments.length,
      recorded,
      expected,
      missing: students.reduce((n, s) => n + s.missing, 0),
      to_grade: students.reduce((n, s) => n + s.to_grade, 0),
      students_with_gaps: students.filter((s) => s.missing + s.to_grade > 0).length,
    },
  };
}

/** The table after one cell was saved. */
export function withCell(m: MarksMatrix, studentId: number, key: string, cell: MatrixCell): MarksMatrix {
  return recount({ ...m, students: m.students.map((s) => (s.student_id === studentId ? { ...s, cells: { ...s.cells, [key]: cell } } : s)) });
}

/** Whether this cell takes a typed mark: recorded-marks cells always, an assignment only while it has no mark. */
export function canType(a: MatrixAssessment, c: MatrixCell | undefined): boolean {
  if (!a.editable || !c) return false;
  if (a.kind === "manual") return true;
  return a.kind === "assignment" && (c.state === "missing" || c.state === "to_grade" || c.state === "upcoming");
}

export type ShowMode = "all" | "missing" | "to_grade";

/** Students by search and by what is shown: everyone, those with a missing mark, those with work to grade. */
export function filterStudents(students: MatrixStudent[], q: string, mode: ShowMode): MatrixStudent[] {
  const t = q.trim().toLowerCase();
  return students.filter(
    (s) => (mode === "all" || (mode === "missing" ? s.missing > 0 : s.to_grade > 0)) && (!t || `${s.name} ${s.reg_number ?? ""}`.toLowerCase().includes(t)),
  );
}

export type RowSort = { by: "name" | "missing"; dir: 1 | -1 };
const GAP_RANK: Record<CellState, number> = { missing: 0, to_grade: 1, upcoming: 2, absent: 3, exempt: 3, scored: 3 };

/**
 * Row order: by name or by number of missing marks; with a focused column,
 * the students without a mark in it come first (then lowest mark first).
 */
export function sortStudents(rows: MatrixStudent[], sort: RowSort, focusKey: string | null): MatrixStudent[] {
  const base = (a: MatrixStudent, b: MatrixStudent) => (sort.by === "missing" ? (a.missing - b.missing) * sort.dir || a.name.localeCompare(b.name) : a.name.localeCompare(b.name) * sort.dir);
  if (!focusKey) return [...rows].sort(base);
  return [...rows].sort((a, b) => {
    const x = a.cells[focusKey];
    const y = b.cells[focusKey];
    return GAP_RANK[x?.state ?? "upcoming"] - GAP_RANK[y?.state ?? "upcoming"] || (x?.score ?? 0) - (y?.score ?? 0) || base(a, b);
  });
}

/** The first missing cell that takes a mark: in one student's row, or down one column. */
export function firstGap(rows: MatrixStudent[], assessments: MatrixAssessment[], where: { studentId: number } | { key: string }): { studentId: number; key: string } | null {
  if ("studentId" in where) {
    const s = rows.find((r) => r.student_id === where.studentId);
    const a = s && assessments.find((x) => s.cells[x.key]?.state === "missing" && canType(x, s.cells[x.key]));
    return s && a ? { studentId: s.student_id, key: a.key } : null;
  }
  const a = assessments.find((x) => x.key === where.key);
  const s = a && rows.find((r) => r.cells[a.key]?.state === "missing" && canType(a, r.cells[a.key]));
  return a && s ? { studentId: s.student_id, key: a.key } : null;
}

/** The cell above or below that takes a mark (arrow keys). */
export function neighbour(rows: MatrixStudent[], a: MatrixAssessment, studentId: number, dir: 1 | -1): { studentId: number; key: string } | null {
  const i = rows.findIndex((r) => r.student_id === studentId);
  for (let r = i + dir; r >= 0 && r < rows.length; r += dir) if (canType(a, rows[r].cells[a.key])) return { studentId: rows[r].student_id, key: a.key };
  return null;
}

/**
 * After a save: the next missing cell that takes a mark, down the same column
 * first (marks are usually entered one assessment at a time), then the
 * following columns from the top.
 */
export function nextGap(rows: MatrixStudent[], assessments: MatrixAssessment[], from: { studentId: number; key: string }): { studentId: number; key: string } | null {
  const col = assessments.findIndex((a) => a.key === from.key);
  const row = rows.findIndex((s) => s.student_id === from.studentId);
  if (col < 0) return null;
  for (let c = col; c < assessments.length; c++) {
    const a = assessments[c];
    if (!a.editable) continue;
    for (let r = c === col ? row + 1 : 0; r < rows.length; r++) {
      const cell = rows[r].cells[a.key];
      if (cell?.state === "missing" && canType(a, cell)) return { studentId: rows[r].student_id, key: a.key };
    }
  }
  return null;
}

/** Columns grouped under their report card category, in column order. */
export function groupColumns(assessments: MatrixAssessment[], labelOf: (key: string | null) => string) {
  const groups: Array<{ category: string | null; label: string; optional: boolean; span: number }> = [];
  for (const a of assessments) {
    const last = groups[groups.length - 1];
    if (last && last.category === a.category) last.span++;
    else groups.push({ category: a.category, label: labelOf(a.category), optional: a.optional, span: 1 });
  }
  return groups;
}

export const showScore = (n: number | null) => (n == null ? "" : String(Number(n.toFixed(2))));
export const showPercent = (n: number | null, max: number) => (n == null || !max ? "" : `${Math.round((n / max) * 100)}%`);
