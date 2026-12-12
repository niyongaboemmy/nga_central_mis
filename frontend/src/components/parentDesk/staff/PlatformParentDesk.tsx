/**
 * /platform/parents: Amashuri's view of every school's parent cases (PLATFORM_PARENT_DESK_*).
 * Viewing is logged per case (platform audit). Amashuri answers only cases routed to it
 * (app & sign-in) or escalated; anything else is the school's to handle.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowUpRight, Clock, Download, Inbox, Timer } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { platformDesk, type CaseFilter, type DeskOverview } from "../../../api/parentDesk";
import DeskWorkspace from "./DeskWorkspace";
import AlertsPrompt from "./AlertsPrompt";
import { btn, card, cx } from "./deskUi";

const Tile: React.FC<{ label: string; value: number | string | undefined; icon: React.ElementType; attention?: boolean; onClick?: () => void; active?: boolean }> = ({ label, value, icon: Icon, attention, onClick, active }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={!onClick}
    aria-pressed={onClick ? active : undefined}
    className={cx(card, "flex items-center gap-3 p-4 text-left transition-colors", onClick && "hover:border-blue-300", active && "border-blue-500 dark:border-blue-500")}
  >
    <span className={cx("flex h-10 w-10 items-center justify-center rounded-full", attention ? "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300" : "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300")}>
      <Icon className="h-5 w-5" aria-hidden />
    </span>
    <span>
      <span className="block text-2xl font-semibold tabular-nums">{value ?? <span className="inline-block h-6 w-10 animate-pulse rounded-full bg-slate-100 align-middle dark:bg-gray-700" />}</span>
      <span className="block text-xs text-slate-500 dark:text-gray-400">{label}</span>
    </span>
  </button>
);

/** 30 days, received vs resolved: two bars per day, blue and light blue. */
const Trend: React.FC<{ days: DeskOverview["days"] }> = ({ days }) => {
  const max = Math.max(1, ...days.map((d) => Math.max(d.received, d.resolved)));
  const total = days.reduce((t, d) => t + d.received, 0);
  return (
    <section className={cx(card, "p-4")}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">Last 30 days</p>
        <p className="flex items-center gap-3 text-xs text-slate-500">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-blue-600" /> received
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-blue-300" /> resolved
          </span>
        </p>
      </div>
      <div className="mt-3 flex h-24 items-end gap-[3px]" role="img" aria-label={`${total} cases received in the last 30 days`}>
        {days.map((d) => (
          <div key={d.day} className="flex h-full flex-1 items-end gap-px" title={`${d.day}: ${d.received} received, ${d.resolved} resolved`}>
            <div className="flex-1 rounded-t bg-blue-600" style={{ height: `${(d.received / max) * 100}%`, minHeight: d.received ? 3 : 0 }} />
            <div className="flex-1 rounded-t bg-blue-300" style={{ height: `${(d.resolved / max) * 100}%`, minHeight: d.resolved ? 3 : 0 }} />
          </div>
        ))}
      </div>
    </section>
  );
};

const PlatformParentDesk: React.FC = () => {
  const { showToast } = useToast();
  const [o, setO] = useState<DeskOverview | null>(null);
  const [tile, setTile] = useState<{ key: string; filter: CaseFilter }>({ key: "open", filter: { status: "open" } });
  const [exporting, setExporting] = useState(false);
  const load = useCallback(() => {
    platformDesk
      .overview()
      .then(setO)
      .catch(() => showToast("Couldn't load the parent desk overview", "error"));
  }, [showToast]);
  useEffect(() => {
    load();
    const t = window.setInterval(() => document.visibilityState === "visible" && load(), 60_000);
    return () => window.clearInterval(t);
  }, [load]);
  const schools = useMemo(() => o?.bySchool.map((s) => ({ tid: s.tid, name: s.name })) ?? [], [o]);
  const exportCsv = async () => {
    setExporting(true);
    try {
      await platformDesk.exportCsv({ status: "all" });
      showToast("Cases exported", "success");
    } catch {
      showToast("Couldn't export the cases", "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <AlertsPrompt />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label="Open" value={o?.open} icon={Inbox} active={tile.key === "open"} onClick={() => setTile({ key: "open", filter: { status: "open" } })} />
        <Tile label="Urgent" value={o?.urgent} icon={AlertTriangle} attention={!!o?.urgent} active={tile.key === "urgent"} onClick={() => setTile({ key: "urgent", filter: { status: "open", priority: "URGENT" } })} />
        <Tile label="Overdue" value={o?.overdue} icon={Clock} attention={!!o?.overdue} active={tile.key === "overdue"} onClick={() => setTile({ key: "overdue", filter: { status: "open", overdue: "1" } })} />
        <Tile label="For Amashuri" value={o?.escalated} icon={ArrowUpRight} active={tile.key === "escalated"} onClick={() => setTile({ key: "escalated", filter: { status: "open", escalated: "1" } })} />
        <Tile label="Median first reply" value={o ? (o.medianFirstResponseHours === null ? "—" : `${o.medianFirstResponseHours} h`) : undefined} icon={Timer} />
      </div>
      {o && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Trend days={o.days} />
          <section className={cx(card, "p-4")}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">By school</p>
              <button type="button" className={btn.ghost} disabled={exporting} onClick={() => void exportCsv()}>
                <Download className="h-3.5 w-3.5" aria-hidden /> {exporting ? "Exporting…" : "Export"}
              </button>
            </div>
            {!o.bySchool.length ? (
              <p className="mt-3 text-sm text-slate-500">No case yet.</p>
            ) : (
              <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto">
                {o.bySchool.map((s) => (
                  <li key={String(s.tid)}>
                    <button type="button" onClick={() => setTile({ key: `school-${s.tid}`, filter: { status: "open", tid: s.tid ? String(s.tid) : undefined } })} className="flex w-full items-center justify-between rounded-full px-3 py-1 text-sm hover:bg-blue-50 dark:hover:bg-blue-500/10">
                      <span className="truncate">{s.name}</span>
                      <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums">
                        {s.overdue > 0 && <span className="font-semibold text-red-600">{s.overdue} late</span>}
                        <span className="font-semibold">{s.open}</span>
                        <span className="text-slate-400">/ {s.total}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      <DeskWorkspace
        desk={platformDesk}
        scope="PLATFORM"
        initialFilter={tile.filter}
        filterKey={tile.key}
        onChanged={load}
        schools={schools}
        quick={[
          { key: "priority", value: "URGENT", label: "Urgent" },
          { key: "overdue", value: "1", label: "Overdue" },
          { key: "escalated", value: "1", label: "For Amashuri" },
        ]}
      />
    </div>
  );
};

export default PlatformParentDesk;
