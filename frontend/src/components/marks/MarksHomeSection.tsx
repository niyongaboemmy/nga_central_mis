import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, ClipboardCheck, PencilLine } from "lucide-react";
import { accent, surface } from "../../design/surfaces";
import { marksApi, type MarksCompletion, type SubjectCompletion } from "../../api/marks";
import { TONE_BAR, TONE_TEXT, pct, summarize, toneOf } from "./completion";
import RecordMarksDialog from "./RecordMarksDialog";
import MarksDetailsDialog from "./MarksDetailsDialog";

/**
 * Home, under the check-in card: how far marks recording is this term, and a
 * warning when it is low. The numbers are the completion dashboard's own
 * (Task Mentor decides the scope): every subject of the school for school-wide
 * staff, the assigned subjects for a teacher. Integrated assessment is left
 * out. Quiet for someone with no subject, or when Task Mentor can't be reached.
 */

/** Below this the section turns into a warning; below LOW it says so strongly. */
export const BEHIND_BELOW = 75;
export const LOW_BELOW = 50;

export type MarksLevel = "complete" | "on_track" | "behind" | "low";
export function levelOf(rate: number | null, notStarted: number): MarksLevel {
  if (rate == null) return notStarted > 0 ? "low" : "on_track";
  if (rate >= 100 && notStarted === 0) return "complete";
  if (rate < LOW_BELOW) return "low";
  if (rate < BEHIND_BELOW || notStarted > 0) return "behind";
  return "on_track";
}

const HEADLINE: Record<MarksLevel, string> = {
  complete: "All marks are recorded",
  on_track: "Marks recording is on track",
  behind: "Marks recording is behind",
  low: "Marks recording is low",
};

const Ring: React.FC<{ rate: number | null; warn: boolean }> = ({ rate, warn }) => {
  const r = 42;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, rate ?? 0));
  return (
    <div className="relative h-28 w-28 flex-shrink-0" role="img" aria-label={`Marks recording completion ${pct(rate)}`}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="stroke-gray-100 dark:stroke-gray-800" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v / 100)}
          className={`transition-[stroke-dashoffset] duration-700 motion-reduce:transition-none ${warn ? "stroke-orange-500" : "stroke-blue-600"}`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <p className={`text-2xl font-bold tabular-nums ${warn ? "text-orange-700 dark:text-orange-300" : "text-gray-900 dark:text-white"}`}>{pct(rate)}</p>
          <p className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">recorded</p>
        </div>
      </div>
    </div>
  );
};

const Loading: React.FC = () => (
  <section className={`${surface.card} p-5 sm:p-6`} aria-busy="true" aria-label="Loading marks recording completion" data-testid="marks-home-loading">
    <div className="flex flex-col gap-5 lg:flex-row lg:items-center">
      <div className="flex items-center gap-4 lg:w-2/5">
        <div className="h-28 w-28 flex-shrink-0 animate-pulse rounded-full bg-gray-100 dark:bg-gray-800/70" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className={`${surface.skeleton} h-4 w-32`} />
          <div className={`${surface.skeleton} h-6 w-56 max-w-full`} />
          <div className={`${surface.skeleton} h-4 w-44 max-w-full`} />
        </div>
      </div>
      <div className="flex-1 space-y-3">
        <div className={`${surface.skeleton} h-8`} />
        <div className={`${surface.skeleton} h-8`} />
      </div>
      <div className="space-y-2 lg:w-1/4">
        <div className={`${surface.skeleton} h-9`} />
        <div className={`${surface.skeleton} h-9`} />
      </div>
    </div>
  </section>
);

const MarksHomeSection: React.FC = () => {
  const [data, setData] = useState<MarksCompletion | null>(null);
  const [loading, setLoading] = useState(true);
  const [record, setRecord] = useState(false);
  const [details, setDetails] = useState<SubjectCompletion | null>(null);

  const load = useCallback((fresh = false) => {
    marksApi
      .completion(fresh)
      .then(setData)
      .catch(() => setData((d) => d))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => load(), [load]);

  const sum = useMemo(() => (data ? summarize(data, data.subjects) : null), [data]);
  const attention = useMemo(
    () =>
      (data?.subjects ?? [])
        .filter((s) => s.status === "not_started" || (s.status === "in_progress" && (s.rate ?? 0) < 100))
        .sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0) || b.missing_marks - a.missing_marks)
        .slice(0, 3),
    [data],
  );

  if (loading) return <Loading />;
  if (!data || !sum || !data.subjects.length) return null;

  const level = levelOf(sum.rate, sum.not_started);
  const warn = level === "behind" || level === "low";
  const schoolWide = data.scope === "all";
  const period = [data.term, data.academic_year].filter(Boolean).join(" · ");
  const below = data.subjects.filter((s) => s.status !== "upcoming" && (s.rate ?? 0) < BEHIND_BELOW).length;
  const reason = [
    below > 0 ? `${below} of ${sum.subjects} subject${sum.subjects === 1 ? "" : "s"} below ${BEHIND_BELOW}%` : null,
    sum.not_started > 0 ? `${sum.not_started} not started` : null,
    sum.missing_marks > 0 ? `${sum.missing_marks.toLocaleString()} mark${sum.missing_marks === 1 ? "" : "s"} missing` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      className={`rounded-2xl border p-5 sm:p-6 ${warn ? "border-orange-200 bg-orange-50/60 dark:border-orange-500/30 dark:bg-orange-500/5" : "border-gray-200 bg-white dark:border-gray-700/40 dark:bg-gray-800/40"}`}
      aria-labelledby="marks-home-title"
      data-testid="marks-home"
      data-level={level}
    >
      {warn && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-xl bg-orange-100 px-3.5 py-2.5 text-sm font-medium text-orange-900 dark:bg-orange-500/15 dark:text-orange-100" data-testid="marks-home-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
          <span>
            {level === "low" ? "Completion is low for the marks recording period." : "Some marks still have to be recorded before report cards."} {reason && <span className="font-normal">{reason}.</span>}
          </span>
        </p>
      )}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-center">
        {/* Rate */}
        <div className="flex items-center gap-4 lg:w-[38%]">
          <Ring rate={sum.rate} warn={warn} />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
              <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide">
                <ClipboardCheck className="h-3.5 w-3.5" aria-hidden /> Marks recording
              </span>
              <span className={`rounded-full px-2 py-0.5 font-semibold ${accent.soft}`}>{schoolWide ? "Every subject of the school" : "My assigned subjects"}</span>
            </p>
            <h2 id="marks-home-title" className="mt-1 text-lg font-bold leading-snug text-gray-900 dark:text-white sm:text-xl">
              {level === "complete" && <CheckCircle2 className={`mr-1.5 inline h-5 w-5 align-[-3px] ${accent.text}`} aria-hidden />}
              {HEADLINE[level]}
            </h2>
            <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-300">
              {sum.complete} of {sum.subjects} subject{sum.subjects === 1 ? "" : "s"} complete
              {sum.expected ? ` · ${sum.recorded.toLocaleString()} of ${sum.expected.toLocaleString()} marks` : ""}
            </p>
            {period && <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{period}</p>}
          </div>
        </div>

        {/* Per report card category */}
        <ul className="min-w-0 flex-1 space-y-3" aria-label="Completion per report card category">
          {sum.by_category.map((c) => {
            const tone = toneOf(c.rate, true);
            return (
              <li key={c.key}>
                <p className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate text-gray-700 dark:text-gray-200">
                    <span className="font-semibold text-gray-900 dark:text-white">{c.short}</span> {c.label}
                  </span>
                  <span className={`flex-shrink-0 font-bold tabular-nums ${TONE_TEXT[tone]}`}>{pct(c.rate)}</span>
                </p>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800" aria-hidden>
                  <div className={`h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none ${TONE_BAR[tone]}`} style={{ width: `${Math.max(0, Math.min(100, c.rate ?? 0))}%` }} />
                </div>
                {c.not_started > 0 && (
                  <p className="mt-0.5 text-[11px] font-medium text-orange-700 dark:text-orange-300">
                    {c.not_started} subject{c.not_started === 1 ? "" : "s"} without an assessment
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        {/* What needs attention + shortcuts */}
        <div className="min-w-0 lg:w-[30%]">
          {attention.length > 0 ? (
            <ul className="space-y-1" aria-label="Subjects that need marks">
              {attention.map((s) => (
                <li key={s.subject_id}>
                  <button
                    type="button"
                    onClick={() => setDetails(s)}
                    title={`Open the marks details of ${s.name}`}
                    className={`flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs transition-colors hover:bg-white dark:hover:bg-gray-800/60 ${accent.focus}`}
                  >
                    <span className={`w-10 flex-shrink-0 text-right font-bold tabular-nums ${TONE_TEXT[toneOf(s.rate, s.status !== "not_started")]}`}>{s.status === "not_started" ? "0%" : pct(s.rate)}</span>
                    <span className="min-w-0 flex-1 truncate font-medium text-gray-900 dark:text-white">{s.name}</span>
                    <span className="flex-shrink-0 text-gray-600 dark:text-gray-300">{s.status === "not_started" ? "not started" : `${s.missing_marks} missing`}</span>
                    <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-gray-400" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={`text-sm font-semibold ${accent.text}`}>Every due mark is in. Nothing to chase.</p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!schoolWide && (
              <button type="button" onClick={() => setRecord(true)} data-testid="home-record-marks" className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold ${accent.solid}`}>
                <PencilLine className="h-4 w-4" aria-hidden /> Record marks
              </button>
            )}
            <Link
              to="/marks/completion"
              className={`inline-flex items-center gap-1 rounded-full px-4 py-2 text-sm font-semibold ${schoolWide ? accent.solid : `${accent.text} hover:bg-blue-50 dark:hover:bg-blue-500/10`}`}
            >
              Completion dashboard <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </div>

      <RecordMarksDialog open={record} onClose={() => setRecord(false)} onChanged={() => load(true)} />
      <MarksDetailsDialog open={!!details} onClose={() => setDetails(null)} subject={details} onChanged={() => load(true)} />
    </section>
  );
};

export default MarksHomeSection;
