import api from "../services/api";

/**
 * Marks (backend routes/marksEntry.ts): recording marks and the recording
 * completion dashboard. Marks live in Task Mentor; the MIS relays with the
 * person's own session, so Task Mentor's rules apply (assigned subjects,
 * enrolled students, the school's report card categories).
 */

export type MarkStatus = "scored" | "absent" | "exempt";
export type AssessmentType = "class_work" | "group_work" | "homework" | "midterm" | "participation" | "ca_end_of_term";
export type CompletionStatus = "not_started" | "upcoming" | "in_progress" | "complete";
export type CoverageStatus = "none" | "waiting" | "incomplete" | "complete";

export const ASSESSMENT_TYPE_LABELS: Record<AssessmentType, string> = {
  class_work: "Class work",
  group_work: "Group work",
  homework: "Homework",
  midterm: "Mid-term",
  participation: "Participation",
  ca_end_of_term: "End-of-term exam",
};

export interface CardCategory {
  key: string;
  label: string;
  short: string;
}

// ─── Summary ("Marks this term") ─────────────────────────────────────────────

export interface SummarySubject {
  subject_id: number;
  name: string;
  code: string | null;
  class_groups: string[];
  students: number | null;
  assessments: number;
  finished: number;
  recorded: number;
  expected: number | null;
  completion: number | null;
  average: number | null;
  pass_rate: number | null;
  unmapped: number;
  incomplete: number;
  categories: Array<{ category: string; assessments: number; with_marks: number; missing_marks: number; status: CoverageStatus }>;
  gaps: number;
}

export interface MarksSummary {
  provisioned: boolean;
  term: string | null;
  academic_year: string | null;
  builder: "normal" | "tvet";
  categories: CardCategory[];
  subjects: SummarySubject[];
  totals: {
    subjects: number;
    assessments: number;
    recorded: number;
    expected: number;
    completion: number | null;
    average: number | null;
    unmapped: number;
    missing_marks: number;
    gaps: number;
  };
  can_record: boolean;
}

// ─── Recording ───────────────────────────────────────────────────────────────

export interface SubjectAssessment {
  id: number;
  title: string;
  assessment_type: AssessmentType | null;
  assessment_number: number | null;
  assessment_date: string | null;
  max_score: number;
  add_to_final_grade: boolean;
  recorded: number;
  category: string | null;
}

export interface SubjectAssessments {
  term: string;
  academic_year: string;
  builder: "normal" | "tvet";
  students: number;
  assessments: SubjectAssessment[];
}

export interface AssessmentSheet {
  assessment: {
    id: number;
    course_id: number;
    title: string;
    assessment_type: AssessmentType | null;
    assessment_date: string | null;
    max_score: number;
    term: string;
    academic_year: string;
    category: string | null;
  };
  students: Array<{ student_id: number; name: string; reg_number: string | null }>;
  scores: Array<{ student_id: number; score: number; status: MarkStatus }>;
}

export interface NewAssessment {
  course_id: number;
  title: string;
  assessment_type: AssessmentType;
  assessment_number?: number | null;
  assessment_date?: string | null;
  max_score: number;
}

// ─── Recording completion ────────────────────────────────────────────────────

export interface CompletionItem {
  kind: "quiz" | "assignment" | "manual";
  id: number;
  title: string;
  at: string | null;
  closed: boolean;
  recorded: number;
  expected: number | null;
  missing: number;
}

export interface CategoryCompletion {
  category: string;
  assessments: number;
  finished: number;
  recorded: number;
  expected: number;
  rate: number | null;
  status: CompletionStatus;
  items: CompletionItem[];
}

export interface SubjectCompletion {
  subject_id: number;
  name: string;
  code: string | null;
  class_groups: string[];
  teachers: string[];
  students: number | null;
  categories: CategoryCompletion[];
  recorded: number;
  expected: number;
  rate: number | null;
  status: CompletionStatus;
  unmapped: number;
  missing_marks: number;
}

export interface MarksCompletion {
  term: string | null;
  academic_year: string | null;
  builder: "normal" | "tvet";
  categories: CardCategory[];
  excluded: Array<{ key: string; label: string }>;
  scope: "all" | "assigned";
  generated_at: string;
  subjects: SubjectCompletion[];
  totals: {
    subjects: number;
    complete: number;
    in_progress: number;
    not_started: number;
    upcoming: number;
    recorded: number;
    expected: number;
    rate: number | null;
    missing_marks: number;
    unmapped: number;
    by_category: Array<{ category: string; rate: number | null; not_started: number; recorded: number; expected: number }>;
  };
}

// ─── Marks details (students x every assessment) ─────────────────────────────

export type MatrixKind = "manual" | "quiz" | "assignment";
export type CellState = "scored" | "absent" | "exempt" | "to_grade" | "missing" | "upcoming";

export interface MatrixCell {
  state: CellState;
  score: number | null;
}

export interface MatrixAssessment {
  key: string;
  kind: MatrixKind;
  id: number;
  title: string;
  category: string | null;
  max_score: number;
  at: string | null;
  closed: boolean;
  /** Integrated assessment: shown, never counted as a gap. */
  optional: boolean;
  /** A mark can be typed here (the subject's teacher; never a quiz). */
  editable: boolean;
  recorded: number;
  missing: number;
  to_grade: number;
}

export interface MatrixStudent {
  student_id: number;
  name: string;
  reg_number: string | null;
  cells: Record<string, MatrixCell>;
  missing: number;
  to_grade: number;
}

export interface MarksMatrix {
  subject_id: number;
  term: string;
  academic_year: string;
  builder: "normal" | "tvet";
  categories: CardCategory[];
  can_edit: boolean;
  generated_at: string;
  assessments: MatrixAssessment[];
  students: MatrixStudent[];
  totals: { students: number; assessments: number; recorded: number; expected: number; missing: number; to_grade: number; students_with_gaps: number };
}

type Data<T> = { success: boolean; data: T };
const B = "/marks-entry";

/** The server's own words for a refusal (code + message), or a fallback. */
export function marksError(e: any, fallback: string): { code: string; message: string } {
  const d = e?.response?.data;
  return { code: typeof d?.code === "string" ? d.code : "ERROR", message: typeof d?.message === "string" ? d.message : fallback };
}

export const marksApi = {
  summary: (fresh = false) => api.get<Data<MarksSummary>>(`${B}/summary`, { params: fresh ? { fresh: 1 } : {} }).then((r) => r.data.data),
  completion: (fresh = false) => api.get<Data<MarksCompletion>>(`${B}/completion`, { params: fresh ? { fresh: 1 } : {} }).then((r) => r.data.data),
  subjectAssessments: (subjectId: number) => api.get<Data<SubjectAssessments>>(`${B}/subjects/${subjectId}/assessments`).then((r) => r.data.data),
  sheet: (assessmentId: number) => api.get<Data<AssessmentSheet>>(`${B}/assessments/${assessmentId}`).then((r) => r.data.data),
  create: (body: NewAssessment) =>
    api.post<Data<{ id: number; title: string; max_score: number; report_card_category: string | null }>>(`${B}/assessments`, body).then((r) => r.data.data),
  saveScores: (assessmentId: number, scores: Array<{ student_id: number; score: number; status: MarkStatus }>) =>
    api.post<Data<{ saved: number }>>(`${B}/assessments/${assessmentId}/scores`, { scores }).then((r) => r.data.data),
  matrix: (subjectId: number) => api.get<Data<MarksMatrix>>(`${B}/subjects/${subjectId}/matrix`).then((r) => r.data.data),
  /** One missing assignment mark (Task Mentor refuses a mark that is already given). */
  gradeAssignment: (assignmentId: number, student_id: number, score: number) => api.post(`${B}/assignments/${assignmentId}/grade`, { student_id, score }).then(() => undefined),
  /** The completion report as a file (letterhead PDF or Excel), with the server's file name. */
  exportCompletion: async (filters: Record<string, string>, format: "pdf" | "xlsx") => {
    const clean = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    let r;
    try {
      r = await api.get(`${B}/completion/export`, { params: { ...clean, format }, responseType: "blob", timeout: 180_000 });
    } catch (e: any) {
      // A refusal comes back as a Blob too: read it so the message reaches the toast.
      const data = e?.response?.data;
      if (data && typeof data.text === "function") {
        try {
          e.response.data = JSON.parse(await data.text());
        } catch {
          /* not JSON */
        }
      }
      throw e;
    }
    const name = /filename="([^"]+)"/.exec(String(r.headers?.["content-disposition"] ?? ""))?.[1] ?? `marks-completion.${format}`;
    return { blob: r.data as Blob, name };
  },
};
