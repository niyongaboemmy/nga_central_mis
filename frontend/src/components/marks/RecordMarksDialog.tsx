import SelectField from "../ui/SelectField";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, ChevronRight, ClipboardList, Loader2, PencilLine, Plus, Save, Search, Tags } from "lucide-react";
import Modal from "../ui/Modal";
import { useToast } from "../../contexts/ToastContext";
import { accent, surface } from "../../design/surfaces";
import {
  ASSESSMENT_TYPE_LABELS,
  marksApi,
  marksError,
  type AssessmentSheet,
  type AssessmentType,
  type MarksSummary,
  type SubjectAssessments,
} from "../../api/marks";
import { EMPTY, bookOf, changedIds, isRecorded, parseCell, parsePaste, savePayload, type MarkBook, type MarkStatus } from "./marksEntry";

/**
 * "Record marks" without leaving the MIS: pick one of your assigned subjects,
 * then an assessment of the current term (or start one; the end-of-term exam
 * goes straight to its report card category), then type or paste the marks.
 * They are saved in Task Mentor, where Grades and report cards read them; the
 * entry rules are the same as its form (./marksEntry.ts).
 */

type Step = { at: "subjects" } | { at: "assessments"; subjectId: number } | { at: "new"; subjectId: number; type: AssessmentType } | { at: "sheet"; subjectId: number; assessmentId: number };

const btn = "inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50";
const ghost = `${btn} border border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700/40 dark:text-gray-200 dark:hover:bg-gray-800/50`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const Rows: React.FC<{ n?: number }> = ({ n = 5 }) => (
  <div className="space-y-2" aria-busy="true" aria-label="Loading">
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className={`${surface.skeleton} h-12`} />
    ))}
  </div>
);

export interface RecordMarksDialogProps {
  open: boolean;
  onClose: () => void;
  /** The term summary (subjects to pick from); loaded here when not given. */
  summary?: MarksSummary | null;
  /** Start on this subject (e.g. from a dashboard row). */
  subjectId?: number | null;
  /** Start a new assessment of this type for `subjectId`. */
  startType?: AssessmentType | null;
  /** Marks were saved or an assessment created: refresh what shows them. */
  onChanged?: () => void;
}

const RecordMarksDialog: React.FC<RecordMarksDialogProps> = ({ open, onClose, summary: given, subjectId, startType, onChanged }) => {
  const { showToast } = useToast();
  const [summary, setSummary] = useState<MarksSummary | null>(given ?? null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ at: "subjects" });
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setProblem(null);
    setStep(subjectId ? (startType ? { at: "new", subjectId, type: startType } : { at: "assessments", subjectId }) : { at: "subjects" });
    if (given) return setSummary(given);
    setLoadingSummary(true);
    marksApi
      .summary()
      .then(setSummary)
      .catch((e) => setProblem(marksError(e, "Your subjects couldn't be loaded. Try again.").message))
      .finally(() => setLoadingSummary(false));
  }, [open, given, subjectId, startType]);

  const subjects = summary?.subjects ?? [];
  const subject = step.at !== "subjects" ? subjects.find((s) => s.subject_id === step.subjectId) : undefined;
  const period = [summary?.term, summary?.academic_year].filter(Boolean).join(" · ");
  const shortOf = useMemo(() => new Map((summary?.categories ?? []).map((c) => [c.key, c.short])), [summary]);
  const labelOf = useMemo(() => new Map((summary?.categories ?? []).map((c) => [c.key, c.label])), [summary]);
  const examCategory = summary?.builder === "tvet" ? "CA" : "EOT";

  const title =
    step.at === "subjects" ? "Record marks" : step.at === "new" ? "New assessment" : step.at === "sheet" ? "Record marks" : (subject?.name ?? "Record marks");

  const back = () => {
    if (step.at === "sheet" || step.at === "new") setStep({ at: "assessments", subjectId: step.subjectId });
    else setStep({ at: "subjects" });
  };

  return (
    <Modal isOpen={open} onClose={onClose} title={title} size={step.at === "sheet" ? "2xl" : "xl"} contentClassName="p-0">
      <div data-testid="record-marks-dialog" className="flex max-h-[75vh] flex-col">
        <div className={`flex items-center gap-2 border-b px-5 py-2.5 text-xs text-gray-600 dark:text-gray-300 ${surface.divider}`}>
          {step.at !== "subjects" && (
            <button type="button" onClick={back} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${accent.text} hover:bg-blue-50 dark:hover:bg-blue-500/10 ${accent.focus}`}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back
            </button>
          )}
          <span className="truncate">
            {step.at === "subjects" ? "Your assigned subjects" : subject ? `${subject.name}${subject.class_groups.length ? ` · ${subject.class_groups.join(", ")}` : ""}` : ""}
            {period ? ` · ${period}` : ""}
          </span>
        </div>

        <div className="min-h-[16rem] flex-1 overflow-y-auto p-5">
          {problem ? (
            <p className="rounded-xl bg-orange-50 px-4 py-3 text-sm text-orange-800 dark:bg-orange-500/10 dark:text-orange-200" role="alert">
              {problem}
            </p>
          ) : loadingSummary || !summary ? (
            <Rows />
          ) : !summary.can_record && step.at === "subjects" ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">Your role can't record marks. Ask an administrator if you should be able to.</p>
          ) : step.at === "subjects" ? (
            subjects.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-600 dark:text-gray-300">No subject is assigned to you this term, so there are no marks to record.</p>
            ) : (
              <>
                {subjects.length > 5 && (
                  <label className="relative mb-3 block">
                    <span className="sr-only">Search subjects</span>
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
                    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your subjects" className={`${surface.input} rounded-full pl-9`} />
                  </label>
                )}
                <ul className="space-y-1" aria-label="Subjects">
                  {subjects
                    .filter((s) => !query.trim() || `${s.name} ${s.code ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))
                    .map((s) => {
                      const empty = s.categories.filter((c) => c.status === "none").map((c) => shortOf.get(c.category) ?? c.category);
                      return (
                        <li key={s.subject_id}>
                          <button
                            type="button"
                            onClick={() => setStep({ at: "assessments", subjectId: s.subject_id })}
                            className={`flex w-full items-center gap-3 px-3 py-2.5 text-left ${surface.insetHover} ${accent.focus}`}
                          >
                            <span className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-full ${accent.soft}`}>
                              <BookOpen className="h-4 w-4" aria-hidden />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-gray-900 dark:text-white">{s.name}</span>
                              <span className="block truncate text-xs text-gray-600 dark:text-gray-300">
                                {[s.code, s.class_groups.join(", "), `${s.assessments} assessment${s.assessments === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
                                {empty.length > 0 && <span className="text-orange-700 dark:text-orange-300"> · no {empty.join(", ")} yet</span>}
                              </span>
                            </span>
                            {s.completion != null && <span className="text-xs font-semibold tabular-nums text-gray-700 dark:text-gray-200">{s.completion}%</span>}
                            <ChevronRight className="h-4 w-4 text-gray-400" aria-hidden />
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </>
            )
          ) : step.at === "assessments" ? (
            <AssessmentPicker
              subjectId={step.subjectId}
              examCategory={examCategory}
              examMissing={!!subject?.categories.some((c) => c.category === examCategory && c.status === "none")}
              shortOf={shortOf}
              onOpen={(assessmentId) => setStep({ at: "sheet", subjectId: step.subjectId, assessmentId })}
              onNew={(type) => setStep({ at: "new", subjectId: step.subjectId, type })}
            />
          ) : step.at === "new" ? (
            <NewAssessmentForm
              subjectId={step.subjectId}
              initialType={step.type}
              builder={summary.builder}
              labelOf={labelOf}
              onCancel={back}
              onCreated={(id, category) => {
                showToast(category ? `Assessment created. It counts as ${labelOf.get(category) ?? category} (${category}) on report cards.` : "Assessment created.", "success");
                onChanged?.();
                setStep({ at: "sheet", subjectId: step.subjectId, assessmentId: id });
              }}
            />
          ) : (
            <MarksSheet assessmentId={step.assessmentId} labelOf={labelOf} onSaved={() => onChanged?.()} />
          )}
        </div>
      </div>
    </Modal>
  );
};

export default RecordMarksDialog;

// ─── Assessments of a subject ────────────────────────────────────────────────

const AssessmentPicker: React.FC<{
  subjectId: number;
  examCategory: string;
  examMissing: boolean;
  shortOf: Map<string, string>;
  onOpen: (assessmentId: number) => void;
  onNew: (type: AssessmentType) => void;
}> = ({ subjectId, examCategory, examMissing, onOpen, onNew }) => {
  const [data, setData] = useState<SubjectAssessments | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    setProblem(null);
    marksApi
      .subjectAssessments(subjectId)
      .then((d) => live && setData(d))
      .catch((e) => live && setProblem(marksError(e, "The assessments couldn't be loaded. Try again.").message));
    return () => {
      live = false;
    };
  }, [subjectId]);

  if (problem) return <p className="rounded-xl bg-orange-50 px-4 py-3 text-sm text-orange-800 dark:bg-orange-500/10 dark:text-orange-200" role="alert">{problem}</p>;
  if (!data) return <Rows n={4} />;
  // The ones still missing marks first.
  const list = [...data.assessments].sort((a, b) => data.students - b.recorded - (data.students - a.recorded) || (b.assessment_date ?? "").localeCompare(a.assessment_date ?? ""));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onNew("ca_end_of_term")} data-testid="new-exam" className={`${btn} ${examMissing ? accent.solid : `border border-blue-200 ${accent.text} hover:bg-blue-50 dark:border-blue-500/40 dark:hover:bg-blue-500/10`}`}>
          <PencilLine className="h-4 w-4" aria-hidden /> End-of-term exam ({examCategory})
        </button>
        <button type="button" onClick={() => onNew("class_work")} className={`${btn} border border-blue-200 ${accent.text} hover:bg-blue-50 dark:border-blue-500/40 dark:hover:bg-blue-500/10`}>
          <Plus className="h-4 w-4" aria-hidden /> Other assessment
        </button>
      </div>
      {list.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-600 dark:text-gray-300">No recorded-marks assessment in this subject yet this term. Start one above.</p>
      ) : (
        <ul className="space-y-1" aria-label="Assessments">
          {list.map((a) => {
            const left = Math.max(0, data.students - a.recorded);
            return (
              <li key={a.id}>
                <button type="button" onClick={() => onOpen(a.id)} className={`flex w-full items-center gap-3 px-3 py-2.5 text-left ${surface.insetHover} ${accent.focus}`}>
                  <ClipboardList className={`h-4 w-4 flex-shrink-0 ${accent.text}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gray-900 dark:text-white">{a.title}</span>
                    <span className="block text-xs text-gray-600 dark:text-gray-300">
                      {[a.assessment_date ? new Date(a.assessment_date).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "", `out of ${a.max_score}`, a.category ?? "not on the report card"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${left ? "bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300" : accent.soft}`}>
                    {a.recorded}/{data.students}
                  </span>
                  <ChevronRight className="h-4 w-4 text-gray-400" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">Quizzes and assignments are marked in Task Mentor; here you record marks given on paper or in class.</p>
    </div>
  );
};

// ─── New assessment ──────────────────────────────────────────────────────────

const TYPES: AssessmentType[] = ["class_work", "group_work", "homework", "midterm", "participation", "ca_end_of_term"];

const NewAssessmentForm: React.FC<{
  subjectId: number;
  initialType: AssessmentType;
  builder: "normal" | "tvet";
  labelOf: Map<string, string>;
  onCancel: () => void;
  onCreated: (id: number, category: string | null) => void;
}> = ({ subjectId, initialType, builder, labelOf, onCancel, onCreated }) => {
  const { showToast } = useToast();
  const [type, setType] = useState<AssessmentType>(initialType);
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(today());
  const [max, setMax] = useState("");
  const [saving, setSaving] = useState(false);
  const lands = type === "ca_end_of_term" ? (builder === "tvet" ? "CA" : "EOT") : builder === "tvet" ? "FA" : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxScore = Number(max);
    if (!Number.isFinite(maxScore) || maxScore <= 0) return showToast("Enter what the assessment is marked out of.", "error");
    const n = number ? Number(number) : null;
    setSaving(true);
    try {
      const made = await marksApi.create({
        course_id: subjectId,
        title: n ? `${ASSESSMENT_TYPE_LABELS[type]} ${n}` : ASSESSMENT_TYPE_LABELS[type],
        assessment_type: type,
        assessment_number: n,
        assessment_date: date || null,
        max_score: maxScore,
      });
      onCreated(made.id, made.report_card_category ?? null);
    } catch (err) {
      showToast(marksError(err, "The assessment couldn't be created.").message, "error");
    } finally {
      setSaving(false);
    }
  };

  const label = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-200";
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="new-assessment-form">
      <div>
        <label htmlFor="ma-type" className={label}>Kind of assessment</label>
        <SelectField id="ma-type" value={type} onChange={(e) => setType(e.target.value as AssessmentType)} className={surface.input}>
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {ASSESSMENT_TYPE_LABELS[t]}
            </option>
          ))}
        </SelectField>
        {lands && (
          <p className={`mt-1.5 inline-flex items-center gap-1.5 text-xs ${accent.text}`} data-testid="lands-in">
            <Tags className="h-3.5 w-3.5" aria-hidden /> Goes straight to {labelOf.get(lands) ?? lands} ({lands}) on report cards.
          </p>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="ma-max" className={label}>Marked out of</label>
          <input id="ma-max" type="number" min={1} step="any" inputMode="decimal" required value={max} onChange={(e) => setMax(e.target.value)} placeholder="e.g. 50" className={surface.input} autoFocus />
        </div>
        <div>
          <label htmlFor="ma-date" className={label}>Date</label>
          <input id="ma-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={surface.input} />
        </div>
        <div>
          <label htmlFor="ma-number" className={label}>Number (optional)</label>
          <input id="ma-number" type="number" min={1} value={number} onChange={(e) => setNumber(e.target.value)} placeholder="e.g. 2" className={surface.input} />
        </div>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onCancel} className={ghost}>
          Cancel
        </button>
        <button type="submit" disabled={saving} className={`${btn} ${accent.solid}`}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PencilLine className="h-4 w-4" aria-hidden />} Create &amp; record marks
        </button>
      </div>
    </form>
  );
};

// ─── Marks sheet ─────────────────────────────────────────────────────────────

const MarksSheet: React.FC<{ assessmentId: number; labelOf: Map<string, string>; onSaved: () => void }> = ({ assessmentId, labelOf, onSaved }) => {
  const { showToast } = useToast();
  const [sheet, setSheet] = useState<AssessmentSheet | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [book, setBook] = useState<MarkBook>({});
  const [saved, setSaved] = useState<MarkBook>({});
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [todoOnly, setTodoOnly] = useState(false);
  const inputs = useRef(new Map<number, HTMLInputElement>());

  useEffect(() => {
    let live = true;
    setSheet(null);
    setProblem(null);
    marksApi
      .sheet(assessmentId)
      .then((d) => {
        if (!live) return;
        const b = bookOf(d.scores);
        setSheet(d);
        setBook(b);
        setSaved(b);
      })
      .catch((e) => live && setProblem(marksError(e, "The marks couldn't be loaded. Try again.").message));
    return () => {
      live = false;
    };
  }, [assessmentId]);

  const max = sheet?.assessment.max_score ?? 0;
  const students = sheet?.students ?? [];
  const dirty = useMemo(() => changedIds(book, saved).length, [book, saved]);
  const recorded = students.filter((s) => isRecorded(book[s.student_id])).length;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => (!q || `${s.name} ${s.reg_number ?? ""}`.toLowerCase().includes(q)) && (!todoOnly || !isRecorded(saved[s.student_id])));
  }, [students, search, todoOnly, saved]);

  const set = (id: number, entry: { score: string; status: MarkStatus }) => setBook((b) => ({ ...b, [id]: entry }));
  const toggle = (id: number, status: MarkStatus) => set(id, book[id]?.status === status ? EMPTY : { score: "", status });

  /** A pasted column fills the rows from the focused one down. */
  const onPaste = (e: React.ClipboardEvent, fromId: number) => {
    const text = e.clipboardData.getData("text");
    if (!/[\n\t]/.test(text.trim())) return;
    e.preventDefault();
    const entries = parsePaste(text, max);
    const start = shown.findIndex((s) => s.student_id === fromId);
    let filled = 0;
    setBook((b) => {
      const next = { ...b };
      entries.forEach((entry, i) => {
        const s = shown[start + i];
        if (s && entry) {
          next[s.student_id] = entry;
          filled++;
        }
      });
      return next;
    });
    const over = Math.max(0, entries.length - (shown.length - start));
    showToast(`Pasted ${filled} mark${filled === 1 ? "" : "s"}${over ? `; ${over} more than there are students below` : ""}. Review, then save.`, "info");
  };

  const save = useCallback(async () => {
    if (!sheet) return;
    const { scores, kept, invalid } = savePayload(book, saved, max);
    if (invalid.length) {
      const who = students.find((s) => s.student_id === invalid[0])?.name ?? "A student";
      inputs.current.get(invalid[0])?.focus();
      return showToast(`${who}'s mark must be between 0 and ${max}.`, "error");
    }
    if (!scores.length) return showToast(kept.length ? "A saved mark can't be emptied: change it, or mark the student absent or exempt." : "Nothing to save yet.", "info");
    setSaving(true);
    try {
      await marksApi.saveScores(sheet.assessment.id, scores);
      const next = { ...saved };
      for (const s of scores) next[s.student_id] = { score: s.status === "scored" ? String(s.score) : "", status: s.status };
      setSaved(next);
      setBook((b) => ({ ...b, ...Object.fromEntries(kept.map((id) => [id, saved[id]])) }));
      showToast(`Saved ${scores.length} mark${scores.length === 1 ? "" : "s"} in Task Mentor.`, "success");
      onSaved();
    } catch (e) {
      showToast(marksError(e, "The marks couldn't be saved. Try again.").message, "error");
    } finally {
      setSaving(false);
    }
  }, [sheet, book, saved, max, students, showToast, onSaved]);

  if (problem) return <p className="rounded-xl bg-orange-50 px-4 py-3 text-sm text-orange-800 dark:bg-orange-500/10 dark:text-orange-200" role="alert">{problem}</p>;
  if (!sheet) return <Rows n={7} />;
  const a = sheet.assessment;
  const share = students.length ? Math.round((recorded / students.length) * 100) : 0;

  return (
    <div className="space-y-3" data-testid="marks-sheet">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-gray-900 dark:text-white">{a.title}</p>
          <p className="text-xs text-gray-600 dark:text-gray-300">
            Out of {a.max_score}
            {a.assessment_date ? ` · ${new Date(a.assessment_date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}
            {a.category ? ` · counts as ${labelOf.get(a.category) ?? a.category} (${a.category})` : " · not on the report card yet (map it in Task Mentor Grades)"}
          </p>
        </div>
        <div className="w-44">
          <p className="mb-1 text-right text-xs font-semibold tabular-nums text-gray-700 dark:text-gray-200">
            {recorded}/{students.length} recorded
          </p>
          <div className="h-1.5 rounded-full bg-gray-100 dark:bg-gray-800" aria-hidden>
            <div className="h-full rounded-full bg-blue-600 transition-[width]" style={{ width: `${share}%` }} />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[12rem] flex-1">
          <span className="sr-only">Search students</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search students" className={`${surface.input} rounded-full pl-9`} />
        </label>
        <button type="button" aria-pressed={todoOnly} onClick={() => setTodoOnly((v) => !v)} className={`${btn} px-3 py-1.5 text-xs ${todoOnly ? accent.solid : "border border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700/40 dark:text-gray-200 dark:hover:bg-gray-800/50"}`}>
          Without a mark ({students.filter((s) => !isRecorded(saved[s.student_id])).length})
        </button>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">Type a mark, or A for absent (counts as 0) and E for exempt (left out). Paste a column from a spreadsheet into any row to fill the rows below.</p>

      {students.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-600 dark:text-gray-300">No student is enrolled in this subject this term.</p>
      ) : (
        <ul className={`divide-y ${surface.divide}`} aria-label="Students">
          {shown.map((s, i) => {
            const e = book[s.student_id] ?? EMPTY;
            const changed = changedIds({ [s.student_id]: e }, { [s.student_id]: saved[s.student_id] ?? EMPTY }).length > 0;
            const bad = e.status === "scored" && e.score.trim() !== "" && (!Number.isFinite(Number(e.score)) || Number(e.score) < 0 || Number(e.score) > max);
            return (
              <li key={s.student_id} className="flex items-center gap-3 py-2">
                <span className="w-6 text-right text-xs tabular-nums text-gray-400">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-gray-900 dark:text-white">{s.name}</span>
                  {s.reg_number && <span className="block text-xs text-gray-500 dark:text-gray-400">{s.reg_number}</span>}
                </span>
                {changed && <span className="h-1.5 w-1.5 rounded-full bg-blue-600" title="Not saved yet" aria-label="Not saved yet" />}
                <input
                  ref={(el) => {
                    if (el) inputs.current.set(s.student_id, el);
                    else inputs.current.delete(s.student_id);
                  }}
                  aria-label={`Mark for ${s.name}`}
                  aria-invalid={bad}
                  inputMode="decimal"
                  disabled={e.status !== "scored"}
                  value={e.status === "scored" ? e.score : ""}
                  placeholder={e.status === "absent" ? "Absent" : e.status === "exempt" ? "Exempt" : `/${max}`}
                  onChange={(ev) => {
                    const raw = ev.target.value;
                    const parsed = /^[ae]/i.test(raw.trim()) ? parseCell(raw, max) : null;
                    set(s.student_id, parsed && parsed.status !== "scored" ? parsed : { score: raw.replace(",", "."), status: "scored" });
                  }}
                  onPaste={(ev) => onPaste(ev, s.student_id)}
                  onKeyDown={(ev) => {
                    if (ev.key !== "Enter" && ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
                    ev.preventDefault();
                    const next = shown[i + (ev.key === "ArrowUp" ? -1 : 1)];
                    if (next) inputs.current.get(next.student_id)?.focus();
                  }}
                  className={`w-24 rounded-xl border bg-gray-50 px-3 py-1.5 text-right text-sm tabular-nums outline-none focus:ring-2 focus:ring-blue-500/30 dark:bg-gray-900/50 dark:text-white ${
                    bad ? "border-orange-500" : "border-gray-200 focus:border-blue-500 dark:border-gray-700/30"
                  }`}
                />
                {(["absent", "exempt"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={e.status === st}
                    aria-label={`${st === "absent" ? "Absent" : "Exempt"}: ${s.name}`}
                    title={st === "absent" ? "Absent: counts as 0" : "Exempt: left out"}
                    onClick={() => toggle(s.student_id, st)}
                    className={`h-8 w-8 rounded-full text-xs font-bold transition-colors ${e.status === st ? accent.solid : "border border-gray-200 text-gray-500 hover:bg-gray-50 dark:border-gray-700/40 dark:text-gray-400 dark:hover:bg-gray-800/50"}`}
                  >
                    {st === "absent" ? "A" : "E"}
                  </button>
                ))}
              </li>
            );
          })}
          {shown.length === 0 && <li className="py-6 text-center text-sm text-gray-600 dark:text-gray-300">{todoOnly ? "Every student has a mark." : "No student matches."}</li>}
        </ul>
      )}

      <div className={`sticky bottom-0 -mx-5 -mb-5 flex items-center justify-between gap-3 px-5 py-3 ${surface.sticky}`}>
        <p className="text-xs text-gray-600 dark:text-gray-300" aria-live="polite">
          {dirty ? `${dirty} change${dirty === 1 ? "" : "s"} not saved` : "Everything is saved"}
        </p>
        <button type="button" onClick={() => void save()} disabled={saving || !dirty} data-testid="save-marks" className={`${btn} ${accent.solid}`}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />} Save marks
        </button>
      </div>
    </div>
  );
};
