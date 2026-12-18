import type { CompletionStatus, MarksCompletion, SubjectCompletion } from "../../api/marks";

/**
 * Pure helpers of the recording completion dashboard: the filters (the same
 * as the report's, backend services/marksEntry/completionReport.ts), the
 * totals over what is listed, sorting and the colour of a rate.
 */

export interface CompletionFilters {
  q: string;
  class_group: string;
  teacher: string;
  status: CompletionStatus | "";
}

export const NO_FILTERS: CompletionFilters = { q: "", class_group: "", teacher: "", status: "" };

export const STATUS_LABEL: Record<CompletionStatus, string> = {
  complete: "Complete",
  in_progress: "In progress",
  not_started: "Not started",
  upcoming: "Upcoming",
};

export function applyFilters(subjects: SubjectCompletion[], f: CompletionFilters): SubjectCompletion[] {
  const q = f.q.trim().toLowerCase();
  return subjects.filter(
    (s) =>
      (!q || s.name.toLowerCase().includes(q) || (s.code ?? "").toLowerCase().includes(q)) &&
      (!f.class_group || s.class_groups.includes(f.class_group)) &&
      (!f.teacher || s.teachers.includes(f.teacher)) &&
      (!f.status || s.status === f.status),
  );
}

const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export function summarize(data: MarksCompletion, rows: SubjectCompletion[]) {
  return {
    subjects: rows.length,
    rate: mean(rows.filter((s) => s.rate != null).map((s) => s.rate as number)),
    complete: rows.filter((s) => s.status === "complete").length,
    in_progress: rows.filter((s) => s.status === "in_progress").length,
    not_started: rows.filter((s) => s.status === "not_started").length,
    upcoming: rows.filter((s) => s.status === "upcoming").length,
    recorded: rows.reduce((n, s) => n + s.recorded, 0),
    expected: rows.reduce((n, s) => n + s.expected, 0),
    missing_marks: rows.reduce((n, s) => n + s.missing_marks, 0),
    unmapped: rows.reduce((n, s) => n + s.unmapped, 0),
    by_category: data.categories.map((c) => {
      const cells = rows.flatMap((s) => s.categories.filter((x) => x.category === c.key));
      return {
        ...c,
        rate: mean(cells.filter((x) => x.rate != null).map((x) => x.rate as number)),
        not_started: cells.filter((x) => x.status === "not_started").length,
        recorded: cells.reduce((n, x) => n + x.recorded, 0),
        expected: cells.reduce((n, x) => n + x.expected, 0),
      };
    }),
  };
}

/** Completion per teacher, least complete first (school-wide view). */
export function byTeacher(rows: SubjectCompletion[]) {
  const map = new Map<string, SubjectCompletion[]>();
  for (const s of rows) for (const t of s.teachers.length ? s.teachers : ["No teacher assigned"]) map.set(t, [...(map.get(t) ?? []), s]);
  return [...map.entries()]
    .map(([teacher, list]) => ({
      teacher,
      subjects: list.length,
      complete: list.filter((s) => s.status === "complete").length,
      rate: mean(list.filter((s) => s.rate != null).map((s) => s.rate as number)),
      missing_marks: list.reduce((n, s) => n + s.missing_marks, 0),
    }))
    .sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101) || a.teacher.localeCompare(b.teacher));
}

export type SortKey = "rate" | "name" | "missing";

export function sortSubjects(rows: SubjectCompletion[], key: SortKey, dir: 1 | -1): SubjectCompletion[] {
  const by = {
    rate: (a: SubjectCompletion, b: SubjectCompletion) => (a.rate ?? 101) - (b.rate ?? 101),
    name: (a: SubjectCompletion, b: SubjectCompletion) => a.name.localeCompare(b.name),
    missing: (a: SubjectCompletion, b: SubjectCompletion) => a.missing_marks - b.missing_marks,
  }[key];
  return [...rows].sort((a, b) => by(a, b) * dir || a.name.localeCompare(b.name));
}

export const facets = (subjects: SubjectCompletion[]) => ({
  class_groups: [...new Set(subjects.flatMap((s) => s.class_groups))].sort((a, b) => a.localeCompare(b)),
  teachers: [...new Set(subjects.flatMap((s) => s.teachers))].sort((a, b) => a.localeCompare(b)),
});

/**
 * How a rate reads: blue when done or nearly, orange when behind. One hue per
 * meaning (school palette: blue only, orange for what needs attention).
 */
export type Tone = "done" | "good" | "behind" | "none" | "idle";
export function toneOf(rate: number | null, started = true): Tone {
  if (!started) return "none";
  if (rate == null) return "idle";
  if (rate >= 100) return "done";
  return rate >= 75 ? "good" : "behind";
}

export const TONE_TEXT: Record<Tone, string> = {
  done: "text-blue-700 dark:text-blue-300",
  good: "text-blue-600 dark:text-blue-400",
  behind: "text-orange-700 dark:text-orange-300",
  none: "text-orange-700 dark:text-orange-300",
  idle: "text-gray-500 dark:text-gray-400",
};
export const TONE_BAR: Record<Tone, string> = {
  done: "bg-blue-600",
  good: "bg-blue-500",
  behind: "bg-orange-500",
  none: "bg-orange-500",
  idle: "bg-gray-300 dark:bg-gray-600",
};
export const TONE_CELL: Record<Tone, string> = {
  done: "bg-blue-600 text-white",
  good: "bg-blue-100 text-blue-800 dark:bg-blue-500/25 dark:text-blue-200",
  behind: "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200",
  none: "bg-white text-orange-700 ring-1 ring-inset ring-orange-300 dark:bg-transparent dark:text-orange-300 dark:ring-orange-500/40",
  idle: "bg-gray-100 text-gray-500 dark:bg-gray-800/60 dark:text-gray-400",
};

export const pct = (n: number | null) => (n == null ? "–" : `${Math.round(n)}%`);
