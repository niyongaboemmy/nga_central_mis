/**
 * /platform/parents: Amashuri's view of every school's parent cases (PLATFORM_PARENT_DESK_*).
 * Viewing is logged per case (platform audit). Amashuri answers only cases routed to it
 * (app & sign-in) or escalated; anything else is the school's to handle.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Archive, ArrowUpRight, Clock, Download, Inbox, Layers, MessageSquareHeart, School, Timer } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { platformDesk, type DeskOverview } from "../../../api/parentDesk";
import DeskWorkspace, { type Folder } from "./DeskWorkspace";
import AlertsPrompt from "./AlertsPrompt";
import { card, cx } from "./deskUi";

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

  const folders: Folder[] = useMemo(
    () => [
      { key: "open", label: "Open", icon: Inbox, filter: { status: "open" }, count: o?.open },
      { key: "amashuri", label: "For Amashuri", icon: ArrowUpRight, filter: { status: "open", escalated: "1" }, count: o?.escalated },
      { key: "overdue", label: "Overdue", icon: Clock, filter: { status: "open", overdue: "1" }, count: o?.overdue, alert: true, group: "Needs attention" },
      { key: "urgent", label: "Urgent", icon: AlertTriangle, filter: { status: "open", priority: "URGENT" }, count: o?.urgent, alert: true, group: "Needs attention" },
      ...(o?.bySchool ?? [])
        .filter((x) => x.tid)
        .map((x) => ({ key: `school-${x.tid}`, label: x.name, icon: School, filter: { status: "open", tid: String(x.tid) }, count: x.overdue || x.open || undefined, alert: x.overdue > 0, group: "Schools" })),
      { key: "done", label: "Resolved & closed", icon: Archive, filter: { status: "done" }, group: "Archive" },
      { key: "all", label: "All cases", icon: Layers, filter: { status: "all" }, group: "Archive" },
    ],
    [o],
  );

  const head = (
    <div className="flex items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-blue-600 text-white">
        <MessageSquareHeart className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-base font-semibold leading-tight">Parent Help Desk</span>
        <span className="block truncate text-xs text-slate-500 dark:text-gray-400">Every program · views are logged</span>
      </span>
    </div>
  );
  const railFooter = (
    <button
      type="button"
      disabled={exporting}
      onClick={() => void exportCsv()}
      className="flex w-full items-center gap-3 rounded-full px-3 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-200/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 dark:text-gray-300 dark:hover:bg-gray-800"
    >
      {exporting ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" aria-hidden /> : <Download className="h-4 w-4 text-slate-500 dark:text-gray-400" aria-hidden />}
      {exporting ? "Exporting…" : "Export to CSV"}
    </button>
  );

  return (
    <DeskWorkspace
      desk={platformDesk}
      scope="PLATFORM"
      folders={folders}
      head={head}
      railFooter={railFooter}
      onChanged={load}
      empty={
        <div className="mx-auto max-w-3xl space-y-4 p-6">
          <AlertsPrompt />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Open" value={o?.open} icon={Inbox} />
            <Tile label="Urgent" value={o?.urgent} icon={AlertTriangle} attention={!!o?.urgent} />
            <Tile label="Overdue" value={o?.overdue} icon={Clock} attention={!!o?.overdue} />
            <Tile label="Median first reply" value={o ? (o.medianFirstResponseHours === null ? "—" : `${o.medianFirstResponseHours} h`) : undefined} icon={Timer} />
          </div>
          {o ? <Trend days={o.days} /> : <div className="h-40 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />}
          <p className="text-center text-sm text-slate-500 dark:text-gray-400">Pick a case to read it. Each program is a folder on the left.</p>
        </div>
      }
    />
  );
};

export default PlatformParentDesk;
