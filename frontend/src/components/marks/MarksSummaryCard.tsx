import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ClipboardCheck, PencilLine } from "lucide-react";
import { accent, surface } from "../../design/surfaces";
import { marksApi, type MarksSummary } from "../../api/marks";
import RecordMarksDialog from "./RecordMarksDialog";

/**
 * "Marks this term" on Home, for anyone with assigned subjects: how much of
 * the term's marks are recorded, the report card categories still empty, and
 * the two shortcuts -- Record marks (a dialog, saved in Task Mentor) and the
 * recording completion dashboard. Quiet when there is nothing to say (no
 * assigned subject, or Task Mentor can't be reached).
 */
const MarksSummaryCard: React.FC = () => {
  const [data, setData] = useState<MarksSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  const load = useCallback((fresh = false) => {
    marksApi
      .summary(fresh)
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => load(), [load]);

  if (loading) {
    return (
      <section className={`${surface.card} space-y-3 p-5`} aria-busy="true" aria-label="Loading marks this term" data-testid="marks-summary-loading">
        <div className={`${surface.skeleton} h-5 w-40`} />
        <div className={`${surface.skeleton} h-14`} />
        <div className={`${surface.skeleton} h-9`} />
      </section>
    );
  }
  if (!data || !data.subjects.length) return null;

  const t = data.totals;
  const short = new Map(data.categories.map((c) => [c.key, c.short]));
  const gaps = data.subjects.filter((s) => s.gaps > 0);
  const period = [data.term, data.academic_year].filter(Boolean).join(" · ");
  const behind = t.completion != null && t.completion < 75;

  return (
    <section className={`${surface.card} p-5`} aria-labelledby="marks-this-term" data-testid="marks-summary">
      <div className="flex items-center gap-3">
        <span className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-2xl ${accent.soft}`}>
          <ClipboardCheck className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="marks-this-term" className="truncate font-semibold text-gray-900 dark:text-white">
            Marks this term
          </h2>
          {period && <p className="truncate text-xs text-gray-600 dark:text-gray-300">{period}</p>}
        </div>
      </div>

      <div className="mt-4">
        <div>
          <p className={`text-3xl font-bold tabular-nums ${behind ? "text-orange-700 dark:text-orange-300" : "text-gray-900 dark:text-white"}`}>{t.completion != null ? `${t.completion}%` : "–"}</p>
          <p className="text-xs text-gray-600 dark:text-gray-300">
            {t.expected ? `${t.recorded.toLocaleString()} of ${t.expected.toLocaleString()} marks recorded` : "No assessment is due yet"}
          </p>
        </div>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800" aria-hidden>
        <div className={`h-full rounded-full transition-[width] duration-700 ${behind ? "bg-orange-500" : "bg-blue-600"}`} style={{ width: `${t.completion ?? 0}%` }} />
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2">
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Subjects</dt>
          <dd className="text-sm font-semibold tabular-nums text-gray-900 dark:text-white">{t.subjects}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Assessments</dt>
          <dd className="text-sm font-semibold tabular-nums text-gray-900 dark:text-white">{t.assessments}</dd>
        </div>
        {t.average != null && (
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Average</dt>
            <dd className="text-sm font-semibold tabular-nums text-gray-900 dark:text-white">{Math.round(t.average)}%</dd>
          </div>
        )}
      </dl>
      {gaps.length > 0 ? (
        <ul className="mt-4 space-y-1.5" aria-label="Report card categories without marks">
          {gaps.slice(0, 3).map((s) => (
            <li key={s.subject_id} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-gray-800 dark:text-gray-100">{s.name}</span>
              <span className="flex-shrink-0 font-semibold text-orange-700 dark:text-orange-300">
                {s.categories
                  .filter((c) => c.status === "none" || c.status === "incomplete")
                  .map((c) => (c.status === "none" ? `no ${short.get(c.category) ?? c.category}` : `${short.get(c.category) ?? c.category}: ${c.missing_marks} missing`))
                  .join(" · ")}
              </span>
            </li>
          ))}
          {gaps.length > 3 && <li className="text-xs text-gray-600 dark:text-gray-300">and {gaps.length - 3} more subject{gaps.length - 3 === 1 ? "" : "s"}</li>}
        </ul>
      ) : (
        <p className={`mt-4 text-xs font-semibold ${accent.text}`}>Every report card category ({data.categories.map((c) => c.short).join(", ")}) has its marks.</p>
      )}
      {t.unmapped > 0 && (
        <p className="mt-2 text-xs text-orange-700 dark:text-orange-300">
          {t.unmapped} assessment{t.unmapped === 1 ? " has" : "s have"} marks that count nowhere yet: map {t.unmapped === 1 ? "it" : "them"} in Task Mentor Grades.
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {data.can_record && (
          <button type="button" onClick={() => setOpen(true)} data-testid="home-record-marks" className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold ${accent.solid}`}>
            <PencilLine className="h-4 w-4" aria-hidden /> Record marks
          </button>
        )}
        <Link to="/marks/completion" className={`inline-flex items-center gap-1 rounded-full px-3 py-2 text-sm font-semibold ${accent.text} hover:bg-blue-50 dark:hover:bg-blue-500/10`}>
          Completion dashboard <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>

      <RecordMarksDialog open={open} onClose={() => setOpen(false)} summary={data} onChanged={() => load(true)} />
    </section>
  );
};

export default MarksSummaryCard;
