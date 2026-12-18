import SelectField from "../ui/SelectField";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Clock3,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Pause,
  PencilLine,
  Play,
  RefreshCw,
  Search,
  Users,
  X,
  Table2,
} from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { accent, surface } from "../../design/surfaces";
import { marksApi, marksError, type AssessmentType, type CompletionStatus, type MarksCompletion, type SubjectCompletion } from "../../api/marks";
import RecordMarksDialog from "./RecordMarksDialog";
import MarksDetailsDialog from "./MarksDetailsDialog";
import {
  NO_FILTERS,
  STATUS_LABEL,
  TONE_BAR,
  TONE_CELL,
  TONE_TEXT,
  applyFilters,
  byTeacher,
  facets,
  pct,
  sortSubjects,
  summarize,
  toneOf,
  type CompletionFilters,
  type SortKey,
} from "./completion";

/**
 * Marks > Recording completion: how far each subject is in recording the marks
 * its report card needs, per category of the school's own card (the integrated
 * assessment is skipped: it isn't mandatory). Teachers see their assigned
 * subjects; school-wide staff every subject, with a view per teacher. Live:
 * it refreshes by itself while the tab is in view. The filtered view downloads
 * as a PDF on the school's letterhead or as Excel.
 */

const REFRESH_MS = 30_000;
const btn = "inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50";
const ghost = `${btn} border border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700/40 dark:text-gray-200 dark:hover:bg-gray-800/50`;

const STATUS_ICON: Record<CompletionStatus, React.ReactNode> = {
  complete: <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />,
  in_progress: <Loader2 className="h-3.5 w-3.5" aria-hidden />,
  not_started: <AlertTriangle className="h-3.5 w-3.5" aria-hidden />,
  upcoming: <Clock3 className="h-3.5 w-3.5" aria-hidden />,
};
const STATUS_SEG: Record<CompletionStatus, string> = {
  complete: "bg-blue-600",
  in_progress: "bg-blue-300 dark:bg-blue-400/60",
  not_started: "bg-orange-400",
  upcoming: "bg-gray-300 dark:bg-gray-600",
};
const STATUS_ORDER: CompletionStatus[] = ["complete", "in_progress", "not_started", "upcoming"];

const ago = (iso: string | null, now: number) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 5 ? "just now" : s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
};

/** Overall completion as a ring. */
const Ring: React.FC<{ rate: number | null }> = ({ rate }) => {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, rate ?? 0));
  return (
    <div className="relative h-36 w-36 flex-shrink-0" role="img" aria-label={`Overall completion ${pct(rate)}`}>
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" strokeWidth="10" className="stroke-gray-100 dark:stroke-gray-800" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (c * v) / 100}
          className={`${rate != null && rate < 75 ? "stroke-orange-500" : "stroke-blue-600"} transition-[stroke-dashoffset] duration-700 motion-reduce:transition-none`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <p className="text-3xl font-bold tabular-nums text-gray-900 dark:text-white">{pct(rate)}</p>
          <p className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">complete</p>
        </div>
      </div>
    </div>
  );
};

const Bar: React.FC<{ rate: number | null; started?: boolean; className?: string }> = ({ rate, started = true, className = "" }) => (
  <div className={`h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800 ${className}`} aria-hidden>
    <div className={`h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none ${TONE_BAR[toneOf(rate, started)]}`} style={{ width: `${Math.max(0, Math.min(100, rate ?? 0))}%` }} />
  </div>
);

const Skeleton: React.FC = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Loading the dashboard" data-testid="completion-skeleton">
    <div className={`${surface.skeleton} h-44 rounded-2xl`} />
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className={`${surface.skeleton} h-24 rounded-2xl`} />
      ))}
    </div>
    <div className={`${surface.skeleton} h-80 rounded-2xl`} />
  </div>
);

const MarksCompletionPage: React.FC = () => {
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<MarksCompletion | null>(null);
  const [problem, setProblem] = useState<{ code: string; message: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [live, setLive] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [filters, setFilters] = useState<CompletionFilters>(NO_FILTERS);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "rate", dir: 1 });
  const [open, setOpen] = useState<number | null>(null);
  const [exporting, setExporting] = useState<"pdf" | "xlsx" | null>(null);
  const [exportMenu, setExportMenu] = useState(false);
  const [changed, setChanged] = useState<Set<number>>(new Set());
  const [record, setRecord] = useState<{ subjectId?: number; type?: AssessmentType } | null>(params.get("record") === "1" ? {} : null);
  const prev = useRef<Map<number, number | null>>(new Map());
  const busy = useRef(false);

  const [details, setDetails] = useState<SubjectCompletion | null>(null);
  const load = useCallback(async (fresh = false) => {
    if (busy.current) return;
    busy.current = true;
    setRefreshing(true);
    try {
      const d = await marksApi.completion(fresh);
      // Rows whose rate moved since the last look get a brief highlight.
      const moved = new Set<number>();
      if (prev.current.size) for (const s of d.subjects) if (prev.current.has(s.subject_id) && prev.current.get(s.subject_id) !== s.rate) moved.add(s.subject_id);
      prev.current = new Map(d.subjects.map((s) => [s.subject_id, s.rate]));
      setData(d);
      setProblem(null);
      setFetchedAt(new Date().toISOString());
      if (moved.size) {
        setChanged(moved);
        window.setTimeout(() => setChanged(new Set()), 4000);
      }
    } catch (e) {
      setProblem(marksError(e, "The dashboard couldn't be loaded. Try again."));
    } finally {
      busy.current = false;
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Live: every 30 s while the tab is in view; straight away when it comes back.
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 5000);
    if (!live) return () => window.clearInterval(tick);
    const poll = window.setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [live, load]);

  const rows = useMemo(() => (data ? sortSubjects(applyFilters(data.subjects, filters), sort.key, sort.dir) : []), [data, filters, sort]);
  const totals = useMemo(() => (data ? summarize(data, rows) : null), [data, rows]);
  const options = useMemo(() => facets(data?.subjects ?? []), [data]);
  const teachers = useMemo(() => (data?.scope === "all" ? byTeacher(rows) : []), [data, rows]);
  const filtering = filters.q || filters.class_group || filters.teacher || filters.status;

  const download = async (format: "pdf" | "xlsx") => {
    setExportMenu(false);
    setExporting(format);
    try {
      const { blob, name } = await marksApi.exportCompletion({ ...filters }, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`${format === "pdf" ? "PDF" : "Excel"} report downloaded.`, "success");
    } catch (e) {
      showToast(marksError(e, "The report couldn't be created. Try again.").message, "error");
    } finally {
      setExporting(null);
    }
  };

  // The menu's "Record marks" shortcut lands here with ?record=1, also while this page is open.
  const wantsRecord = params.get("record") === "1";
  useEffect(() => {
    if (wantsRecord) setRecord((r) => r ?? {});
  }, [wantsRecord]);

  const closeRecord = () => {
    setRecord(null);
    if (params.get("record")) {
      const next = new URLSearchParams(params);
      next.delete("record");
      setParams(next, { replace: true });
    }
  };
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }));
  const period = [data?.term, data?.academic_year].filter(Boolean).join(" · ");

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl space-y-5 px-4 py-6 sm:px-6" data-testid="marks-completion">
      {/* Header */}
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <p className={`text-xs font-semibold uppercase tracking-wide ${accent.text}`}>Marks</p>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white sm:text-3xl">Recording completion</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600 dark:text-gray-300">
            {period && <span>{period}</span>}
            {data && (
              <>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${accent.soft}`}>
                  {data.builder === "tvet" ? "TVET" : "Normal"} report card · {data.categories.map((c) => c.short).join(" · ")}
                </span>
                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-800/60 dark:text-gray-200">
                  {data.scope === "all" ? "Every subject of the school" : "My assigned subjects"}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300" aria-live="polite">
            <span className="relative flex h-2 w-2">
              {live && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-500 opacity-60 motion-reduce:hidden" />}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${live ? "bg-blue-600" : "bg-gray-400"}`} />
            </span>
            {live ? "Live" : "Paused"}
            {fetchedAt ? ` · updated ${ago(fetchedAt, now)}` : ""}
          </span>
          <button type="button" onClick={() => setLive((v) => !v)} aria-label={live ? "Pause live updates" : "Resume live updates"} title={live ? "Pause live updates" : "Resume live updates"} className={`grid h-9 w-9 place-items-center rounded-full border border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700/40 dark:text-gray-200 dark:hover:bg-gray-800/50 ${accent.focus}`}>
            {live ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          </button>
          <button type="button" onClick={() => void load(true)} disabled={refreshing} aria-label="Refresh now" title="Refresh now" className={`grid h-9 w-9 place-items-center rounded-full border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-60 dark:border-gray-700/40 dark:text-gray-200 dark:hover:bg-gray-800/50 ${accent.focus}`}>
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
          </button>
          <div className="relative">
            <button type="button" onClick={() => setExportMenu((v) => !v)} disabled={!data || !!exporting} aria-haspopup="menu" aria-expanded={exportMenu} className={ghost} data-testid="export-menu">
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
              {exporting ? "Preparing…" : "Download"}
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </button>
            {exportMenu && (
              <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-2xl border border-gray-200 bg-white p-1 dark:border-gray-700/40 dark:bg-gray-900">
                <button type="button" role="menuitem" onClick={() => void download("pdf")} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-800 dark:text-gray-100 ${surface.insetHover}`}>
                  <FileText className={`h-4 w-4 ${accent.text}`} aria-hidden /> PDF, on the school letterhead
                </button>
                <button type="button" role="menuitem" onClick={() => void download("xlsx")} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-800 dark:text-gray-100 ${surface.insetHover}`}>
                  <FileSpreadsheet className={`h-4 w-4 ${accent.text}`} aria-hidden /> Excel workbook
                </button>
                {filtering && <p className="px-3 pb-1.5 pt-1 text-[11px] text-gray-500 dark:text-gray-400">The report lists what your filters show.</p>}
              </div>
            )}
          </div>
          <button type="button" onClick={() => setRecord({})} className={`${btn} ${accent.solid}`} data-testid="record-marks">
            <PencilLine className="h-4 w-4" aria-hidden /> Record marks
          </button>
        </div>
      </header>

      {problem && !data ? (
        <div className={`${surface.card} p-8 text-center`} role="alert">
          <AlertTriangle className="mx-auto h-9 w-9 text-orange-500" aria-hidden />
          <p className="mt-3 font-semibold text-gray-900 dark:text-white">
            {problem.code === "NOT_PROVISIONED" ? "Open Task Mentor once first" : "The dashboard couldn't be loaded"}
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-gray-600 dark:text-gray-300">{problem.message}</p>
          <button type="button" onClick={() => void load(true)} className={`${btn} ${accent.solid} mt-4`}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Try again
          </button>
        </div>
      ) : !data || !totals ? (
        <Skeleton />
      ) : (
        <>
          {problem && (
            <p className="rounded-2xl bg-orange-50 px-4 py-2 text-xs text-orange-800 dark:bg-orange-500/10 dark:text-orange-200">Couldn't refresh just now, showing the last numbers. {problem.message}</p>
          )}

          {/* Overall */}
          <section className={`${surface.card} flex flex-col gap-6 p-5 md:flex-row md:items-center`} aria-label="Overall completion">
            <Ring rate={totals.rate} />
            <div className="min-w-0 flex-1 space-y-4">
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                  {totals.complete} of {totals.subjects} subject{totals.subjects === 1 ? "" : "s"} fully recorded
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  A subject is complete when every category of the report card has an assessment with every student's mark.
                  {data.excluded.length > 0 && ` ${data.excluded.map((c) => c.label).join(", ")} is skipped: it isn't mandatory.`}
                </p>
              </div>
              {totals.subjects > 0 && (
                <div>
                  <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={STATUS_ORDER.map((s) => `${totals[s]} ${STATUS_LABEL[s].toLowerCase()}`).join(", ")}>
                    {STATUS_ORDER.filter((s) => totals[s] > 0).map((s) => (
                      <span key={s} className={`${STATUS_SEG[s]} transition-[flex-grow] duration-700`} style={{ flexGrow: totals[s] }} />
                    ))}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {STATUS_ORDER.map((s) => {
                      const on = filters.status === s;
                      return (
                        <button
                          key={s}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setFilters((f) => ({ ...f, status: on ? "" : s }))}
                          data-testid={`status-${s}`}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${on ? accent.solid : "bg-gray-50 text-gray-700 hover:bg-gray-100 dark:bg-gray-800/50 dark:text-gray-200 dark:hover:bg-gray-800"}`}
                        >
                          <span className={`h-2 w-2 rounded-full ${STATUS_SEG[s]}`} aria-hidden />
                          {STATUS_LABEL[s]} <span className="tabular-nums">{totals[s]}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <dl className="grid grid-cols-3 gap-3 md:w-80">
              {[
                { l: "Marks recorded", v: totals.recorded.toLocaleString(), n: `of ${totals.expected.toLocaleString()} due` },
                { l: "Marks missing", v: totals.missing_marks.toLocaleString(), n: "on finished work", warn: totals.missing_marks > 0 },
                { l: "Not on the card", v: totals.unmapped.toLocaleString(), n: "assessments unmapped", warn: totals.unmapped > 0 },
              ].map((k) => (
                <div key={k.l} className={`${surface.inset} px-3 py-2.5`}>
                  <dt className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">{k.l}</dt>
                  <dd className={`text-xl font-bold tabular-nums ${k.warn ? "text-orange-700 dark:text-orange-300" : "text-gray-900 dark:text-white"}`}>{k.v}</dd>
                  <dd className="text-[11px] text-gray-500 dark:text-gray-400">{k.n}</dd>
                </div>
              ))}
            </dl>
          </section>

          {/* Per category of the card */}
          <section className={`grid gap-4 sm:grid-cols-2 ${data.categories.length > 2 ? "lg:grid-cols-4" : ""}`} aria-label="Completion by report card category">
            {totals.by_category.map((c) => (
              <div key={c.key} className={`${surface.card} p-4`} data-testid={`category-${c.key}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="min-w-0 truncate text-sm text-gray-600 dark:text-gray-300">
                    <span className={`font-bold ${accent.text}`}>{c.short}</span> {c.label}
                  </p>
                  <p className={`text-2xl font-bold tabular-nums ${TONE_TEXT[toneOf(c.rate)]}`}>{pct(c.rate)}</p>
                </div>
                <Bar rate={c.rate} className="mt-2" />
                <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
                  {c.recorded.toLocaleString()}/{c.expected.toLocaleString()} marks
                  {c.not_started > 0 ? (
                    <span className="font-semibold text-orange-700 dark:text-orange-300"> · {c.not_started} subject{c.not_started === 1 ? "" : "s"} without an assessment</span>
                  ) : (
                    " · every subject has an assessment"
                  )}
                </p>
              </div>
            ))}
          </section>

          {/* Filters */}
          <section className="flex flex-wrap items-center gap-2" aria-label="Filters">
            <label className="relative min-w-[14rem] flex-1">
              <span className="sr-only">Search subjects</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
              <input value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} placeholder="Search a subject or code" className={`${surface.input} rounded-full pl-9`} />
            </label>
            {options.class_groups.length > 1 && (
              <SelectField aria-label="Class" value={filters.class_group} onChange={(e) => setFilters((f) => ({ ...f, class_group: e.target.value }))} className={`${surface.input} !w-auto min-w-[11rem] rounded-full`}>
                <option value="">All classes</option>
                {options.class_groups.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </SelectField>
            )}
            {data.scope === "all" && options.teachers.length > 1 && (
              <SelectField aria-label="Teacher" value={filters.teacher} onChange={(e) => setFilters((f) => ({ ...f, teacher: e.target.value }))} className={`${surface.input} !w-auto min-w-[11rem] rounded-full`}>
                <option value="">All teachers</option>
                {options.teachers.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </SelectField>
            )}
            {filtering && (
              <button type="button" onClick={() => setFilters(NO_FILTERS)} className={`inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-semibold ${accent.text} hover:bg-blue-50 dark:hover:bg-blue-500/10`}>
                <X className="h-3.5 w-3.5" aria-hidden /> Clear filters
              </button>
            )}
            <span className="ml-auto text-xs text-gray-600 dark:text-gray-300">
              {rows.length} of {data.subjects.length} subject{data.subjects.length === 1 ? "" : "s"}
            </span>
          </section>

          {/* Subjects x categories */}
          <section className={`${surface.card} overflow-hidden`} aria-label="Subjects">
            {data.subjects.length === 0 ? (
              <div className="p-10 text-center">
                <CircleDashed className="mx-auto h-9 w-9 text-gray-400" aria-hidden />
                <p className="mt-3 font-semibold text-gray-900 dark:text-white">No subjects to show</p>
                <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">No subject is assigned to you in {period || "the current term"}.</p>
              </div>
            ) : rows.length === 0 ? (
              <p className="p-10 text-center text-sm text-gray-600 dark:text-gray-300">No subject matches these filters.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className={`border-b text-left text-xs text-gray-600 dark:text-gray-300 ${surface.divider}`}>
                      <th scope="col" className="px-4 py-3 font-medium" aria-sort={sort.key === "name" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                        <button type="button" onClick={() => sortBy("name")} className="inline-flex items-center gap-1 font-medium hover:text-gray-900 dark:hover:text-white">
                          Subject <ArrowDownUp className="h-3 w-3" aria-hidden />
                        </button>
                      </th>
                      {data.categories.map((c) => (
                        <th key={c.key} scope="col" className="px-2 py-3 text-center font-medium" title={c.label}>
                          {c.short}
                        </th>
                      ))}
                      <th scope="col" className="px-4 py-3 font-medium" aria-sort={sort.key === "rate" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                        <button type="button" onClick={() => sortBy("rate")} className="inline-flex items-center gap-1 font-medium hover:text-gray-900 dark:hover:text-white">
                          Completion <ArrowDownUp className="h-3 w-3" aria-hidden />
                        </button>
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium" aria-sort={sort.key === "missing" ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                        <button type="button" onClick={() => sortBy("missing")} className="inline-flex items-center gap-1 font-medium hover:text-gray-900 dark:hover:text-white">
                          Status <ArrowDownUp className="h-3 w-3" aria-hidden />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((s) => (
                      <SubjectRow
                        key={s.subject_id}
                        s={s}
                        data={data}
                        open={open === s.subject_id}
                        flash={changed.has(s.subject_id)}
                        onToggle={() => setOpen((o) => (o === s.subject_id ? null : s.subject_id))}
                        onRecord={data.scope === "assigned" ? (type) => setRecord({ subjectId: s.subject_id, type }) : undefined}
                        onDetails={() => setDetails(s)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Per teacher (school-wide) */}
          {teachers.length > 0 && (
            <section className={`${surface.card} p-5`} aria-labelledby="by-teacher">
              <div className="mb-3 flex items-center gap-2">
                <Users className={`h-4 w-4 ${accent.text}`} aria-hidden />
                <h2 id="by-teacher" className="text-base font-semibold text-gray-900 dark:text-white">
                  By teacher
                </h2>
                <span className="text-xs text-gray-600 dark:text-gray-300">least complete first · click to filter</span>
              </div>
              <ul className="grid gap-x-8 gap-y-2 md:grid-cols-2">
                {teachers.map((t) => {
                  const on = filters.teacher === t.teacher;
                  return (
                    <li key={t.teacher}>
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => setFilters((f) => ({ ...f, teacher: on ? "" : t.teacher }))}
                        className={`flex w-full items-center gap-3 px-2 py-1.5 text-left ${on ? accent.soft : surface.insetHover} rounded-full`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-900 dark:text-white">{t.teacher}</span>
                          <span className="block text-xs text-gray-600 dark:text-gray-300">
                            {t.complete}/{t.subjects} subject{t.subjects === 1 ? "" : "s"} complete
                            {t.missing_marks > 0 ? ` · ${t.missing_marks} marks missing` : ""}
                          </span>
                        </span>
                        <Bar rate={t.rate} className="w-28" />
                        <span className={`w-11 text-right text-sm font-bold tabular-nums ${TONE_TEXT[toneOf(t.rate)]}`}>{pct(t.rate)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <p className="text-xs text-gray-500 dark:text-gray-400">
            Completion of a category = marks recorded ÷ (students × assessments already due). A category with no assessment counts as 0%. A subject's completion is the mean of its categories. Marks are read live from Task Mentor.
          </p>
        </>
      )}

      <MarksDetailsDialog open={!!details} onClose={() => setDetails(null)} subject={details} onChanged={() => void load(true)} />
      <RecordMarksDialog
        open={record !== null}
        onClose={closeRecord}
        subjectId={record?.subjectId ?? null}
        startType={record?.type ?? null}
        onChanged={() => void load(true)}
      />
    </div>
  );
};

export default MarksCompletionPage;

const SubjectRow: React.FC<{
  s: SubjectCompletion;
  data: MarksCompletion;
  open: boolean;
  flash: boolean;
  onToggle: () => void;
  onRecord?: (type?: AssessmentType) => void;
  onDetails: () => void;
}> = ({ s, data, open, flash, onToggle, onRecord, onDetails }) => {
  const started = s.status !== "not_started";
  const examCategory = data.builder === "tvet" ? "CA" : "EOT";
  return (
    <>
      <tr
        className={`cursor-pointer border-b transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/40 ${surface.divider} ${flash ? "bg-blue-50 dark:bg-blue-500/10" : ""}`}
        onClick={onToggle}
        data-testid={`subject-${s.subject_id}`}
      >
        <th scope="row" className="px-4 py-3 text-left font-normal">
          <button type="button" aria-expanded={open} onClick={(e) => (e.stopPropagation(), onToggle())} className={`flex w-full items-center gap-2 text-left ${accent.focus} rounded-full`}>
            <ChevronDown className={`h-4 w-4 flex-shrink-0 text-gray-400 transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden />
            <span className="min-w-0">
              <span className="block truncate font-medium text-gray-900 dark:text-white">{s.name}</span>
              <span className="block truncate text-xs text-gray-600 dark:text-gray-300">
                {[s.code, s.class_groups.join(", "), s.students != null ? `${s.students} students` : "", data.scope === "all" ? s.teachers.join(", ") : ""].filter(Boolean).join(" · ")}
              </span>
            </span>
          </button>
        </th>
        {s.categories.map((c) => {
          const tone = toneOf(c.rate, c.assessments > 0);
          return (
            <td key={c.category} className="px-2 py-3 text-center">
              <span
                className={`inline-flex min-w-[3.25rem] justify-center rounded-lg px-2 py-1 text-xs font-bold tabular-nums ${TONE_CELL[tone]}`}
                title={c.assessments ? `${c.recorded}/${c.expected} marks on ${c.finished} of ${c.assessments} assessment${c.assessments === 1 ? "" : "s"}` : "No assessment in this category yet"}
              >
                {!c.assessments ? "None" : c.rate == null ? "Soon" : pct(c.rate)}
              </span>
            </td>
          );
        })}
        <td className="px-4 py-3">
          <div className="flex items-center gap-2">
            <Bar rate={s.rate} started={started} className="w-24" />
            <span className={`w-10 text-sm font-bold tabular-nums ${TONE_TEXT[toneOf(s.rate, started)]}`}>{pct(s.rate)}</span>
          </div>
        </td>
        <td className="px-4 py-3">
          <span className={`inline-flex items-center gap-1 text-xs font-semibold ${s.status === "complete" ? accent.text : s.status === "not_started" ? "text-orange-700 dark:text-orange-300" : "text-gray-700 dark:text-gray-200"}`}>
            {STATUS_ICON[s.status]} {STATUS_LABEL[s.status]}
          </span>
          {s.missing_marks > 0 && <span className="block text-xs text-gray-600 dark:text-gray-300">{s.missing_marks} marks missing</span>}
        </td>
      </tr>
      {open && (
        <tr className={`border-b ${surface.divider}`}>
          <td colSpan={s.categories.length + 3} className="bg-gray-50/70 px-4 py-4 dark:bg-gray-900/40">
            <div className={`grid gap-3 ${s.categories.length > 2 ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-2"}`}>
              {s.categories.map((c) => {
                const meta = data.categories.find((x) => x.key === c.category);
                return (
                  <div key={c.category} className="rounded-xl bg-white p-3 dark:bg-gray-800/50">
                    <p className="flex items-baseline justify-between gap-2 text-xs font-semibold text-gray-900 dark:text-white">
                      <span>
                        {meta?.short ?? c.category} <span className="font-normal text-gray-600 dark:text-gray-300">{meta?.label}</span>
                      </span>
                      <span className={TONE_TEXT[toneOf(c.rate, c.assessments > 0)]}>{c.assessments ? pct(c.rate) : "None"}</span>
                    </p>
                    {c.items.length === 0 ? (
                      <p className="mt-2 text-xs text-orange-700 dark:text-orange-300">No assessment yet. The report card needs at least one.</p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {c.items.map((i) => (
                          <li key={`${i.kind}-${i.id}`} className="flex items-center gap-2 text-xs">
                            <span className="min-w-0 flex-1 truncate text-gray-800 dark:text-gray-100" title={i.title}>
                              {i.title}
                            </span>
                            <span className={`tabular-nums ${i.missing ? "font-semibold text-orange-700 dark:text-orange-300" : "text-gray-600 dark:text-gray-300"}`}>
                              {i.closed ? `${i.recorded}${i.expected != null ? `/${i.expected}` : ""}` : "not due yet"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {onRecord && !c.items.length && (
                      <button
                        type="button"
                        onClick={() => onRecord(c.category === examCategory ? "ca_end_of_term" : c.category === "HW" ? "homework" : c.category === "MD" ? "midterm" : "class_work")}
                        className={`mt-2 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${accent.solid}`}
                      >
                        <PencilLine className="h-3.5 w-3.5" aria-hidden /> Record {meta?.short ?? c.category}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-gray-600 dark:text-gray-300">
              {s.unmapped > 0 && (
                <span className="font-semibold text-orange-700 dark:text-orange-300">
                  {s.unmapped} assessment{s.unmapped === 1 ? " has" : "s have"} marks but no report card category: map {s.unmapped === 1 ? "it" : "them"} in Task Mentor Grades.
                </span>
              )}
              <button type="button" onClick={onDetails} data-testid={`details-${s.subject_id}`} className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold ${accent.solid}`}>
                <Table2 className="h-3.5 w-3.5" aria-hidden /> Marks details: every student
              </button>
              {onRecord && (
                <button type="button" onClick={() => onRecord()} className={`inline-flex items-center gap-1 rounded-full border border-blue-200 px-3 py-1 font-semibold ${accent.text} hover:bg-blue-50 dark:border-blue-500/40 dark:hover:bg-blue-500/10`}>
                  <PencilLine className="h-3.5 w-3.5" aria-hidden /> Record marks for this subject
                </button>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
};
