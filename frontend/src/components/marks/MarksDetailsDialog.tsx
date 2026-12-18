import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowDownUp, Check, CheckCircle2, ClipboardList, FileText, ListChecks, Loader2, Plus, RefreshCw, Search, X } from "lucide-react";
import Modal from "../ui/Modal";
import { useToast } from "../../contexts/ToastContext";
import { accent, surface } from "../../design/surfaces";
import { marksApi, marksError, type MarksMatrix, type MatrixAssessment, type MatrixCell, type MatrixStudent } from "../../api/marks";
import { canType, filterStudents, firstGap, groupColumns, neighbour, nextGap, readTyped, showPercent, showScore, sortStudents, withCell, type RowSort, type ShowMode } from "./details";

/**
 * Marks details of one subject: every student against every assessment, quiz
 * and assignment of the term, so a missing mark is an empty, coloured cell.
 * The subject's teacher clicks a cell, types the mark and it is saved in
 * Task Mentor on Enter or when the cell loses focus. Quizzes are marked
 * question by question in Task Mentor, so their cells are read-only, and a
 * given assignment mark is changed there too. Everyone else reads.
 *
 * Fullscreen, because a term has many columns. The row order is fixed when
 * the table loads or is re-sorted, so a row doesn't jump away while its marks
 * are being typed.
 */

export interface MarksDetailsSubject {
  subject_id: number;
  name: string;
  code?: string | null;
  class_groups?: string[];
}

const KIND = {
  manual: { label: "Recorded marks", Icon: ClipboardList },
  quiz: { label: "Quiz", Icon: ListChecks },
  assignment: { label: "Assignment", Icon: FileText },
} as const;

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "No date");
const cellId = (studentId: number, key: string) => `${studentId}|${key}`;

const Skeleton: React.FC = () => (
  <div className="flex h-full flex-col gap-3 p-3 sm:p-5" aria-busy="true" aria-label="Loading marks details" data-testid="details-skeleton">
    <div className="flex flex-wrap gap-2">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className={`${surface.skeleton} h-9 w-28 sm:w-36`} />
      ))}
      <div className={`${surface.skeleton} h-9 min-w-[10rem] flex-1`} />
    </div>
    <div className={`${surface.skeleton} h-14`} />
    <div className="min-h-0 flex-1 space-y-2 overflow-hidden">
      {Array.from({ length: 12 }, (_, r) => (
        <div key={r} className="flex gap-2">
          <div className={`${surface.skeleton} h-9 w-32 flex-shrink-0 sm:w-52`} />
          {Array.from({ length: 7 }, (_, c) => (
            <div key={c} className={`${surface.skeleton} h-9 min-w-[3rem] flex-1`} />
          ))}
        </div>
      ))}
    </div>
  </div>
);

const chip = (on: boolean, warn = false) =>
  `inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition-colors sm:text-xs ${accent.focus} ${
    on
      ? warn
        ? "bg-orange-600 text-white hover:bg-orange-700"
        : accent.solid
      : "border border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700/40 dark:text-gray-200 dark:hover:bg-gray-800/50"
  }`;

const MarksDetailsDialog: React.FC<{ open: boolean; onClose: () => void; subject: MarksDetailsSubject | null; onChanged?: () => void }> = ({ open, onClose, subject, onChanged }) => {
  const { showToast } = useToast();
  const [data, setData] = useState<MarksMatrix | null>(null);
  /** The table as loaded: decides which rows show and in what order, so typing never reshuffles them. */
  const [snapshot, setSnapshot] = useState<MarksMatrix | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<ShowMode>("all");
  const [sort, setSort] = useState<RowSort>({ by: "name", dir: 1 });
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [percent, setPercent] = useState(false);
  const [editing, setEditingState] = useState<string | null>(null);
  // The open cell, readable at once: a blur that arrives after Enter or Escape already closed the cell is ignored.
  const editingRef = useRef<string | null>(null);
  const setEditing = useCallback((id: string | null) => {
    editingRef.current = id;
    setEditingState(id);
  }, []);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [justSaved, setJustSaved] = useState<Set<string>>(new Set());
  const changedRef = useRef(false);
  const dataRef = useRef<MarksMatrix | null>(null);
  dataRef.current = data;
  const subjectId = subject?.subject_id ?? null;

  const load = useCallback(
    (quiet = false) => {
      if (!subjectId) return;
      quiet ? setRefreshing(true) : setLoading(true);
      setProblem(null);
      marksApi
        .matrix(subjectId)
        .then((m) => {
          setData(m);
          setSnapshot(m);
          if (quiet) showToast("Marks details refreshed.", "success");
        })
        .catch((e) => {
          const msg = marksError(e, "The marks details couldn't be loaded. Try again.").message;
          if (quiet) showToast(msg, "error");
          else setProblem(msg);
        })
        .finally(() => (quiet ? setRefreshing(false) : setLoading(false)));
    },
    [subjectId, showToast],
  );

  useEffect(() => {
    if (!open || !subjectId) return;
    setData(null);
    setSnapshot(null);
    setQuery("");
    setMode("all");
    setSort({ by: "name", dir: 1 });
    setFocusKey(null);
    setEditing(null);
    setSaving(new Set());
    setJustSaved(new Set());
    changedRef.current = false;
    load();
  }, [open, subjectId, load, setEditing]);

  const close = () => {
    if (changedRef.current) onChanged?.();
    onClose();
  };

  /** Re-take the order from what is on screen now (a filter, a sort or a focused column was chosen). */
  const reorder = (fn: () => void) => {
    setSnapshot(dataRef.current);
    fn();
  };

  const rows = useMemo(() => {
    if (!data || !snapshot) return [];
    const live = new Map(data.students.map((s) => [s.student_id, s]));
    return sortStudents(filterStudents(snapshot.students, query, mode), sort, focusKey)
      .map((s) => live.get(s.student_id))
      .filter((s): s is MatrixStudent => !!s);
  }, [data, snapshot, query, mode, sort, focusKey]);
  const labels = useMemo(() => new Map((data?.categories ?? []).map((c) => [c.key, c])), [data]);
  const groups = useMemo(
    () =>
      data
        ? groupColumns(data.assessments, (k) => (k == null ? "Not on the report card" : k === "IA" ? "Integrated Assessment (optional)" : (labels.get(k)?.label ?? k)))
        : [],
    [data, labels],
  );
  const focused = data?.assessments.find((a) => a.key === focusKey) ?? null;

  const openCell = (at: { studentId: number; key: string } | null) => {
    if (!at) return setEditing(null);
    const s = dataRef.current?.students.find((x) => x.student_id === at.studentId);
    const c = s?.cells[at.key];
    setEditing(cellId(at.studentId, at.key));
    setDraft(!c ? "" : c.state === "scored" ? showScore(c.score) : c.state === "absent" ? "A" : c.state === "exempt" ? "E" : "");
  };

  const begin = (s: MatrixStudent, a: MatrixAssessment) => {
    if (!canType(a, s.cells[a.key]) || saving.has(cellId(s.student_id, a.key))) return;
    openCell({ studentId: s.student_id, key: a.key });
  };

  /** Saves the typed mark in place, then goes where the key asked: the next gap, the cell above or below, or nowhere. */
  const commit = async (s: MatrixStudent, a: MatrixAssessment, go: "gap" | "up" | "down" | "none") => {
    const id = cellId(s.student_id, a.key);
    if (editingRef.current !== id) return;
    const before = s.cells[a.key];
    const raw = draft.trim();
    const target = () => (go === "gap" ? nextGap(rows, data!.assessments, { studentId: s.student_id, key: a.key }) : go === "none" ? null : neighbour(rows, a, s.student_id, go === "down" ? 1 : -1));
    if (!raw) return openCell(go === "up" || go === "down" ? target() : null);
    const typed = readTyped(raw, a);
    if (!typed.ok) {
      showToast(`${s.name}: ${typed.reason}`, "error");
      return;
    }
    const same = before.state === typed.state && (typed.state !== "scored" || before.score === typed.score);
    const next = target();
    if (same) return openCell(next);

    const cell: MatrixCell = { state: typed.state, score: typed.state === "scored" ? typed.score : null };
    setSaving((x) => new Set(x).add(id));
    setData((m) => (m ? withCell(m, s.student_id, a.key, cell) : m));
    openCell(next);
    try {
      if (a.kind === "manual") await marksApi.saveScores(a.id, [{ student_id: s.student_id, score: typed.score, status: typed.state }]);
      else await marksApi.gradeAssignment(a.id, s.student_id, typed.score);
      changedRef.current = true;
      setJustSaved((x) => new Set(x).add(id));
      window.setTimeout(() => setJustSaved((x) => (x.delete(id) ? new Set(x) : x)), 2500);
      showToast(`Saved: ${s.name}, ${a.title}: ${typed.state === "scored" ? `${showScore(typed.score)}/${a.max_score}` : typed.state}.`, "success");
    } catch (e) {
      // Not stored: the cell goes back to what Task Mentor has.
      setData((m) => (m ? withCell(m, s.student_id, a.key, before) : m));
      showToast(`${s.name}, ${a.title}: ${marksError(e, "the mark couldn't be saved. Try again.").message}`, "error");
    } finally {
      setSaving((x) => {
        const n = new Set(x);
        n.delete(id);
        return n;
      });
    }
  };

  const t = data?.totals;
  const rate = t && t.expected ? Math.round((t.recorded / t.expected) * 100) : null;
  const period = [data?.term, data?.academic_year].filter(Boolean).join(" · ");
  const sortBy = (by: RowSort["by"]) => reorder(() => (setFocusKey(null), setSort((x) => (x.by === by ? { by, dir: x.dir === 1 ? -1 : 1 } : { by, dir: by === "missing" ? -1 : 1 }))));
  const stickyHead = `bg-white dark:bg-gray-900 ${surface.rail}`;

  return (
    <Modal isOpen={open} onClose={close} title={subject ? `Marks details · ${subject.name}` : "Marks details"} size="full" contentClassName="p-0 flex min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col" data-testid="marks-details">
        <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 text-[11px] text-gray-600 dark:text-gray-300 sm:px-5 sm:text-xs ${surface.divider}`}>
          <span>{[subject?.code, ...(subject?.class_groups ?? []), period].filter(Boolean).join(" · ")}</span>
          {data && (
            <span className={`rounded-full px-2 py-0.5 font-semibold ${data.can_edit ? accent.soft : "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200"}`}>
              {data.can_edit ? "You can add marks here" : "Read-only"}
            </span>
          )}
          <button
            type="button"
            onClick={() => load(true)}
            disabled={loading || refreshing}
            className={`ml-auto inline-flex items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1 font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700/40 dark:text-gray-200 dark:hover:bg-gray-800/50 ${accent.focus}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden /> Refresh
          </button>
        </div>

        {loading && <Skeleton />}

        {!loading && problem && (
          <div className="grid flex-1 place-items-center p-10 text-center">
            <div>
              <AlertTriangle className="mx-auto h-8 w-8 text-orange-600" aria-hidden />
              <p className="mt-3 text-sm text-gray-800 dark:text-gray-100">{problem}</p>
              <button type="button" onClick={() => load()} className={`mt-4 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold ${accent.solid}`}>
                <RefreshCw className="h-4 w-4" aria-hidden /> Try again
              </button>
            </div>
          </div>
        )}

        {!loading && !problem && data && t && (
          <>
            {/* Toolbar: the counts are the filters */}
            <div className="space-y-2 px-3 pt-3 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-[9rem] items-center gap-2" title={`${t.recorded} of ${t.expected} marks due`}>
                  <span className={`text-lg font-bold tabular-nums sm:text-xl ${rate != null && rate < 75 ? "text-orange-700 dark:text-orange-300" : "text-gray-900 dark:text-white"}`}>{rate == null ? "–" : `${rate}%`}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11px] leading-tight text-gray-600 dark:text-gray-300">
                      {t.recorded} of {t.expected} marks due
                    </span>
                    <span className="mt-0.5 block h-1.5 w-full min-w-[5rem] overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800" aria-hidden>
                      <span className={`block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none ${rate != null && rate < 75 ? "bg-orange-500" : "bg-blue-600"}`} style={{ width: `${rate ?? 0}%` }} />
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show">
                  <button type="button" aria-pressed={mode === "all"} onClick={() => reorder(() => setMode("all"))} className={chip(mode === "all")} data-testid="show-all">
                    All students <span className="tabular-nums opacity-80">{t.students}</span>
                  </button>
                  <button type="button" aria-pressed={mode === "missing"} onClick={() => reorder(() => setMode(mode === "missing" ? "all" : "missing"))} className={chip(mode === "missing", true)} data-testid="show-missing" title={t.missing ? `${t.students_with_gaps} student${t.students_with_gaps === 1 ? "" : "s"} affected` : "Nothing is missing"}>
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Missing <span className="tabular-nums">{t.missing}</span>
                  </button>
                  <button type="button" aria-pressed={mode === "to_grade"} onClick={() => reorder(() => setMode(mode === "to_grade" ? "all" : "to_grade"))} className={chip(mode === "to_grade")} data-testid="show-to-grade" title="Handed in, not marked yet">
                    To grade <span className="tabular-nums">{t.to_grade}</span>
                  </button>
                </div>
                <label className="relative min-w-[9rem] flex-1">
                  <span className="sr-only">Search students</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" aria-hidden />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a student" className={`${surface.input} rounded-full !py-1.5 pl-8 text-xs sm:text-sm`} />
                </label>
                <div className="inline-flex rounded-full border border-gray-200 p-0.5 dark:border-gray-700/40" role="group" aria-label="Show marks as">
                  <button type="button" aria-pressed={!percent} onClick={() => setPercent(false)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold sm:text-xs ${accent.focus} ${!percent ? accent.solid : "text-gray-700 dark:text-gray-200"}`}>
                    Marks
                  </button>
                  <button type="button" aria-pressed={percent} onClick={() => setPercent(true)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold sm:text-xs ${accent.focus} ${percent ? accent.solid : "text-gray-700 dark:text-gray-200"}`}>
                    %
                  </button>
                </div>
              </div>

              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-gray-600 dark:text-gray-300 sm:text-[11px]" aria-label="Legend">
                <span data-testid="details-summary">
                  {t.missing ? `${t.students_with_gaps} student${t.students_with_gaps === 1 ? "" : "s"} affected` : "Nothing is missing"}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-4 rounded-full border border-dashed border-orange-400 bg-orange-50 dark:bg-orange-500/10" aria-hidden /> Missing
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-4 rounded-full bg-blue-100 dark:bg-blue-500/25" aria-hidden /> To grade
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-4 rounded-full bg-gray-100 dark:bg-gray-800" aria-hidden /> Not due
                </span>
                {data.can_edit && <span className="hidden md:inline">Click a cell and type: Enter saves and opens the next gap, ↑ ↓ move, Esc cancels. A = absent, E = exempt.</span>}
                {focused && (
                  <button type="button" onClick={() => reorder(() => setFocusKey(null))} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${accent.soft} ${accent.focus}`}>
                    Sorted by {focused.title}: gaps first <X className="h-3 w-3" aria-hidden />
                  </button>
                )}
              </p>
            </div>

            {data.assessments.length === 0 ? (
              <div className="grid flex-1 place-items-center p-10 text-center">
                <div>
                  <ClipboardList className="mx-auto h-9 w-9 text-gray-400" aria-hidden />
                  <p className="mt-3 font-semibold text-gray-900 dark:text-white">No assessment yet this term</p>
                  <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Assessments, quizzes and assignments of this subject will appear here as columns.</p>
                </div>
              </div>
            ) : (
              <div className={`m-3 mt-2 min-h-0 flex-1 overflow-auto rounded-2xl border sm:mx-5 sm:mb-4 ${surface.rail}`}>
                {/* Fixed layout: the student and Missing columns keep their width, the assessments share the rest
                    equally (never narrower than --cw, never wider than 11rem each). */}
                <table
                  className="w-full table-fixed border-separate border-spacing-0 text-xs [--cw:4.75rem] [--mw:3.5rem] [--sw:8rem] sm:text-sm sm:[--cw:6.5rem] sm:[--mw:4.5rem] sm:[--sw:14rem]"
                  style={{
                    minWidth: `calc(var(--sw) + ${data.assessments.length} * var(--cw) + var(--mw))`,
                    maxWidth: `calc(var(--sw) + ${data.assessments.length} * 11rem + var(--mw))`,
                  }}
                >
                  <colgroup>
                    <col style={{ width: "var(--sw)" }} />
                    {data.assessments.map((a) => (
                      <col key={a.key} />
                    ))}
                    <col style={{ width: "var(--mw)" }} />
                  </colgroup>
                  <thead className="sticky top-0 z-20">
                    <tr>
                      <th rowSpan={2} scope="col" className={`sticky left-0 z-30 border-b px-2 py-1.5 text-left align-bottom text-[11px] font-medium text-gray-600 dark:text-gray-300 sm:px-3 sm:text-xs ${stickyHead}`} aria-sort={!focusKey && sort.by === "name" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                        <button type="button" onClick={() => sortBy("name")} className={`inline-flex items-center gap-1 rounded-full font-medium hover:text-gray-900 dark:hover:text-white ${accent.focus}`}>
                          Student <span className="font-normal text-gray-500 dark:text-gray-400">({rows.length})</span> <ArrowDownUp className="h-3 w-3" aria-hidden />
                        </button>
                      </th>
                      {groups.map((g, i) => (
                        <th key={i} colSpan={g.span} scope="colgroup" className={`border-b border-l bg-gray-50 px-2 py-1.5 text-center text-[10px] font-semibold uppercase tracking-wide dark:bg-gray-800 sm:px-3 sm:text-[11px] ${surface.rail} ${g.category == null ? "text-orange-700 dark:text-orange-300" : "text-gray-700 dark:text-gray-200"}`}>
                          {g.category && g.category !== "IA" ? `${labels.get(g.category)?.short ?? g.category} · ` : ""}
                          {g.label}
                        </th>
                      ))}
                      <th rowSpan={2} scope="col" className={`sticky right-0 z-30 border-b border-l px-1 py-1.5 text-center align-bottom text-[11px] font-medium text-gray-600 dark:text-gray-300 sm:text-xs ${stickyHead}`} aria-sort={!focusKey && sort.by === "missing" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                        <button type="button" onClick={() => sortBy("missing")} className={`inline-flex items-center gap-1 rounded-full font-medium hover:text-gray-900 dark:hover:text-white ${accent.focus}`}>
                          Missing <ArrowDownUp className="hidden h-3 w-3 sm:block" aria-hidden />
                        </button>
                      </th>
                    </tr>
                    <tr>
                      {data.assessments.map((a) => {
                        const K = KIND[a.kind];
                        const on = focusKey === a.key;
                        return (
                          <th key={a.key} scope="col" className={`border-b border-l p-0 text-center align-top font-normal ${surface.rail} ${on ? "bg-blue-50 dark:bg-blue-950" : "bg-white dark:bg-gray-900"}`}>
                            <button
                              type="button"
                              aria-pressed={on}
                              onClick={() => reorder(() => setFocusKey(on ? null : a.key))}
                              title={`${K.label}: ${a.title}. Click to bring this column's gaps to the top.`}
                              className={`block h-full w-full rounded-2xl px-1.5 py-1.5 text-center transition-colors hover:bg-blue-50 dark:hover:bg-blue-500/10 sm:px-2 ${accent.focus}`}
                            >
                              <span className="flex items-center justify-center gap-1 text-[9px] uppercase tracking-wide text-gray-500 dark:text-gray-400 sm:text-[10px]">
                                <K.Icon className="h-3 w-3 flex-shrink-0" aria-hidden /> <span className="truncate">{K.label}</span>
                              </span>
                              <span className="mt-0.5 line-clamp-2 text-[11px] font-semibold leading-tight text-gray-900 dark:text-white sm:text-xs">{a.title}</span>
                              <span className="mt-0.5 block text-[10px] text-gray-600 dark:text-gray-300 sm:text-[11px]">
                                /{a.max_score} · {day(a.at)}
                              </span>
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={data.assessments.length + 2} className="p-8 text-center text-sm text-gray-600 dark:text-gray-300">
                          {query ? "No student matches." : mode === "missing" ? "No student has a missing mark: every due mark is recorded." : mode === "to_grade" ? "Nothing is waiting to be graded." : "No student is enrolled in this subject this term."}
                        </td>
                      </tr>
                    )}
                    {rows.map((s, r) => {
                      const gap = data.can_edit ? firstGap(rows, data.assessments, { studentId: s.student_id }) : null;
                      return (
                        <tr key={s.student_id} data-testid={`student-${s.student_id}`} className="group">
                          <th scope="row" className={`sticky left-0 z-10 border-b bg-white px-2 py-1 text-left font-normal group-hover:bg-gray-50 dark:bg-gray-900 dark:group-hover:bg-gray-800 sm:px-3 ${surface.divider}`}>
                            <span className="flex items-center gap-1.5 sm:gap-2">
                              <span className="hidden w-5 flex-shrink-0 text-right text-[11px] tabular-nums text-gray-400 sm:block">{r + 1}</span>
                              <span className="min-w-0">
                                <span className="block truncate text-[11px] font-medium text-gray-900 dark:text-white sm:text-sm" title={s.name}>
                                  {s.name}
                                </span>
                                {s.reg_number && <span className="hidden truncate text-[11px] text-gray-500 dark:text-gray-400 sm:block">{s.reg_number}</span>}
                              </span>
                            </span>
                          </th>
                          {data.assessments.map((a) => (
                            <td key={a.key} className={`border-b border-l px-1 py-1 text-center group-hover:bg-gray-50 dark:group-hover:bg-gray-800/60 sm:px-1.5 ${surface.divider} ${focusKey === a.key ? "bg-blue-50/60 dark:bg-blue-500/10" : ""}`}>
                              <Cell
                                student={s}
                                assessment={a}
                                percent={percent}
                                editing={editing === cellId(s.student_id, a.key)}
                                saving={saving.has(cellId(s.student_id, a.key))}
                                saved={justSaved.has(cellId(s.student_id, a.key))}
                                draft={draft}
                                onDraft={setDraft}
                                onBegin={() => begin(s, a)}
                                onCommit={(go) => void commit(s, a, go)}
                                onCancel={() => setEditing(null)}
                              />
                            </td>
                          ))}
                          <td className={`sticky right-0 z-10 border-b border-l bg-white px-1 py-1 text-center text-xs font-semibold tabular-nums group-hover:bg-gray-50 dark:bg-gray-900 dark:group-hover:bg-gray-800 ${surface.divider}`}>
                            {!s.missing ? (
                              <CheckCircle2 className={`mx-auto h-4 w-4 ${accent.text}`} aria-label="Nothing missing" />
                            ) : gap ? (
                              <button type="button" onClick={() => openCell(gap)} title={`Go to ${s.name}'s first missing mark`} aria-label={`${s.missing} missing for ${s.name}: go to the first one`} className={`${count} hover:bg-orange-200 dark:hover:bg-orange-500/30 ${accent.focus}`}>
                                {s.missing}
                              </button>
                            ) : (
                              <span className={count}>{s.missing}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="sticky bottom-0 z-20">
                    <tr>
                      <th scope="row" className={`sticky left-0 z-30 border-t bg-gray-50 px-2 py-1.5 text-left text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300 sm:px-3 sm:text-xs ${surface.rail}`}>
                        Recorded
                      </th>
                      {data.assessments.map((a) => {
                        const gap = a.missing > 0 ? firstGap(rows, data.assessments, { key: a.key }) : null;
                        return (
                          <td key={a.key} className={`border-l border-t bg-gray-50 px-1 py-1.5 text-center text-[11px] tabular-nums dark:bg-gray-800 sm:text-xs ${surface.rail}`}>
                            <span className="font-semibold text-gray-900 dark:text-white">
                              {a.recorded}/{data.students.length}
                            </span>
                            {a.missing > 0 &&
                              (gap ? (
                                <button type="button" onClick={() => openCell(gap)} title={`Fill ${a.title}: start at the first missing mark`} className={`mx-auto mt-0.5 block rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold text-orange-800 hover:bg-orange-200 dark:bg-orange-500/20 dark:text-orange-200 dark:hover:bg-orange-500/30 sm:text-[11px] ${accent.focus}`}>
                                  {a.missing} missing
                                </button>
                              ) : (
                                <span className="block text-[10px] font-semibold text-orange-700 dark:text-orange-300 sm:text-[11px]">{a.missing} missing</span>
                              ))}
                            {a.missing === 0 && a.to_grade > 0 && <span className={`block text-[10px] font-semibold sm:text-[11px] ${accent.text}`}>{a.to_grade} to grade</span>}
                          </td>
                        );
                      })}
                      <td className={`sticky right-0 z-30 border-l border-t bg-gray-50 px-1 py-1.5 text-center text-xs font-bold tabular-nums dark:bg-gray-800 ${surface.rail} ${t.missing ? "text-orange-700 dark:text-orange-300" : accent.text}`}>{t.missing}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};

const pill = "mx-auto flex h-7 w-full max-w-[6.5rem] items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-semibold tabular-nums sm:h-8 sm:px-2 sm:text-xs";
const count = "mx-auto flex h-6 w-8 items-center justify-center rounded-full bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200 sm:h-7 sm:w-9";

const Cell: React.FC<{
  student: MatrixStudent;
  assessment: MatrixAssessment;
  percent: boolean;
  editing: boolean;
  saving: boolean;
  saved: boolean;
  draft: string;
  onDraft: (v: string) => void;
  onBegin: () => void;
  onCommit: (go: "gap" | "up" | "down" | "none") => void;
  onCancel: () => void;
}> = ({ student, assessment: a, percent, editing, saving, saved, draft, onDraft, onBegin, onCommit, onCancel }) => {
  const c = student.cells[a.key] ?? { state: "upcoming", score: null };
  const typable = canType(a, c);
  const what = `${student.name}, ${a.title}`;

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        inputMode="decimal"
        aria-label={`Mark for ${what}, out of ${a.max_score}`}
        placeholder={`/${a.max_score}`}
        onChange={(e) => onDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onCommit("gap");
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            onCommit(e.key === "ArrowDown" ? "down" : "up");
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        // Leaving the cell saves what was typed (Enter and Escape have already closed it by then).
        onBlur={() => onCommit("none")}
        className="mx-auto block h-7 w-full max-w-[6.5rem] rounded-full border border-blue-500 bg-white px-1.5 text-center text-xs font-semibold sm:h-8 sm:px-2 sm:text-sm tabular-nums text-gray-900 outline-none ring-2 ring-blue-500/30 dark:bg-gray-900 dark:text-white"
      />
    );
  }

  let look: string;
  let body: React.ReactNode;
  let title: string;
  switch (c.state) {
    case "scored":
      look = "text-gray-900 dark:text-white";
      body = percent ? showPercent(c.score, a.max_score) : showScore(c.score);
      title = `${what}: ${showScore(c.score)}/${a.max_score}`;
      break;
    case "absent":
      look = "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200";
      body = "Absent";
      title = `${what}: absent (counts as 0)`;
      break;
    case "exempt":
      look = "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200";
      body = "Exempt";
      title = `${what}: exempt (left out)`;
      break;
    case "to_grade":
      look = "bg-blue-100 text-blue-800 dark:bg-blue-500/25 dark:text-blue-200";
      body = <span className="truncate">To grade</span>;
      title = a.kind === "quiz" ? `${what}: answers waiting to be marked in Task Mentor` : `${what}: handed in, not marked yet`;
      break;
    case "missing":
      look = "border border-dashed border-orange-400 bg-orange-50 text-orange-800 dark:border-orange-500/60 dark:bg-orange-500/10 dark:text-orange-200";
      body = typable ? (
        <>
          <Plus className="h-3 w-3" aria-hidden /> Add
        </>
      ) : (
        "Missing"
      );
      title =
        a.kind === "quiz"
          ? `${what}: the student hasn't sat this quiz. Quizzes are marked in Task Mentor.`
          : typable
            ? `${what}: missing. Click to add the mark.`
            : `${what}: missing. Only the subject's teacher can add it.`;
      break;
    default:
      look = "bg-gray-50 text-gray-500 dark:bg-gray-800/60 dark:text-gray-400";
      body = "Not due";
      title = `${what}: not due yet`;
  }
  const state = (
    <>
      {saving ? <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-label="Saving" /> : saved ? <Check className="h-3 w-3 text-blue-600 dark:text-blue-400" aria-label="Saved" /> : null}
      {body}
    </>
  );

  if (!typable) {
    return (
      <span className={`${pill} ${look}`} title={title} data-state={c.state}>
        {state}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onBegin}
      disabled={saving}
      title={title}
      data-state={c.state}
      aria-label={c.state === "missing" ? `Add the missing mark for ${what}` : `Change the mark for ${what}`}
      className={`${pill} ${look} ${accent.focus} transition-colors hover:ring-2 hover:ring-blue-500/40 disabled:cursor-wait`}
    >
      {state}
    </button>
  );
};

export default MarksDetailsDialog;
