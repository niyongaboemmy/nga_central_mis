/** The case list with its filters, shared by the school inbox and the platform console. */
import React from "react";
import { Inbox, Link2, Search, ShieldAlert, UserRound } from "lucide-react";
import SelectField from "../../ui/SelectField";
import type { CaseFilter, CaseRowView } from "../../../api/parentDesk";
import { OverdueChip, PriorityChip, SkeletonRows, StatusChip, ago, cx, dueText, field } from "./deskUi";

const STATUS_TABS = [
  { key: "open", label: "Open" },
  { key: "AWAITING_PARENT", label: "Waiting" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
];

export const CaseList: React.FC<{
  cases: CaseRowView[] | null;
  filter: CaseFilter;
  setFilter: (f: CaseFilter) => void;
  selected: number | null;
  onSelect: (id: number) => void;
  scope: "SCHOOL" | "PLATFORM";
  restricted?: number;
  quick?: Array<{ key: keyof CaseFilter; value: string; label: string }>;
  schools?: Array<{ tid: number | null; name: string }>;
}> = ({ cases, filter, setFilter, selected, onSelect, scope, restricted = 0, quick = [], schools }) => {
  const status = filter.status ?? "open";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-slate-100 p-3 dark:border-gray-700/40">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            value={filter.q ?? ""}
            onChange={(e) => setFilter({ ...filter, q: e.target.value || undefined })}
            placeholder="Reference, parent, child or title"
            aria-label="Search cases"
            className={cx(field, "pl-9")}
          />
        </div>
        <div role="tablist" aria-label="Status" className="flex gap-1">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={status === t.key}
              onClick={() => setFilter({ ...filter, status: t.key })}
              className={cx("rounded-full px-3 py-1 text-xs font-semibold", status === t.key ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}
            >
              {t.label}
            </button>
          ))}
        </div>
        {(quick.length > 0 || schools) && (
          <div className="flex flex-wrap gap-1">
            {quick.map((q) => {
              const on = filter[q.key] === q.value;
              return (
                <button
                  key={`${q.key}-${q.value}`}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFilter({ ...filter, [q.key]: on ? undefined : q.value })}
                  className={cx("rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", on ? "border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-200" : "border-slate-200 text-slate-600 hover:border-blue-300 dark:border-gray-700 dark:text-gray-300")}
                >
                  {q.label}
                </button>
              );
            })}
            {schools && (
              <SelectField value={filter.tid ?? ""} onChange={(e) => setFilter({ ...filter, tid: e.target.value || undefined })} aria-label="School" className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
                <option value="">All schools</option>
                {schools.filter((s) => s.tid).map((s) => (
                  <option key={s.tid!} value={String(s.tid)}>
                    {s.name}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
        )}
      </div>
      {restricted > 0 && (
        <p className="flex items-center gap-1.5 border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-gray-700/40 dark:bg-gray-900/40 dark:text-gray-300">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden />
          {restricted} child-safety {restricted === 1 ? "case is" : "cases are"} open for the safeguarding team only.
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {cases === null ? (
          <SkeletonRows />
        ) : !cases.length ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-slate-500 dark:text-gray-400">
            <Inbox className="h-8 w-8 text-slate-300 dark:text-gray-600" aria-hidden />
            {filter.q ? "No case matches the search." : status === "open" ? "No open cases. Parents' new concerns appear here." : "Nothing here."}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-gray-700/40" aria-label="Cases">
            {cases.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  aria-current={selected === c.id ? "true" : undefined}
                  onClick={() => onSelect(c.id)}
                  className={cx("block w-full px-3 py-3 text-left transition-colors focus:outline-none focus-visible:bg-blue-50", selected === c.id ? "bg-blue-50 dark:bg-blue-500/10" : "hover:bg-slate-50 dark:hover:bg-gray-800/60")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      {c.status === "RECEIVED" && <span className="h-2 w-2 rounded-full bg-blue-600" aria-label="new" />}
                      <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-gray-400">{c.reference}</span>
                      {c.linked && <Link2 className="h-3 w-3 text-blue-600" aria-label="sent to several schools" />}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-gray-400">{ago(c.createdAt)}</span>
                  </div>
                  <p className={cx("mt-0.5 truncate text-sm", c.status === "RECEIVED" ? "font-semibold" : "font-medium")}>{c.subject}</p>
                  <p className="truncate text-xs text-slate-500 dark:text-gray-400">
                    {scope === "PLATFORM" && c.school ? `${c.school.name} · ` : ""}
                    {c.parentName} · {c.students.join(", ")}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    <StatusChip status={c.status} />
                    <PriorityChip priority={c.priority} safety={c.safety} />
                    {c.overdue ? <OverdueChip /> : !c.firstResponseAt && c.dueAt && c.status !== "REJECTED" && c.status !== "CLOSED" && <span className="text-[11px] text-slate-500">{dueText(c.dueAt)}</span>}
                    {c.assignee && (
                      <span className={cx("inline-flex items-center gap-1 text-[11px]", c.mine ? "font-semibold text-blue-700 dark:text-blue-300" : "text-slate-500")}>
                        <UserRound className="h-3 w-3" aria-hidden /> {c.mine ? "You" : c.assignee.name}
                      </span>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
