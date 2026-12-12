/**
 * /parent-desk: a school's Parent Help Desk inbox (PARENT_DESK_* permissions, admins by default).
 * Someone without the permissions still sees the cases assigned to them.
 * Laid out like a mail client (DeskWorkspace): folders with counts, the list, the open case.
 */
import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Archive,
  Clock,
  Download,
  Hourglass,
  Inbox,
  Layers,
  MessageSquareHeart,
  MousePointerClick,
  Settings2,
  Sparkles,
  Timer,
  UserRound,
  UserX,
  CheckCircle2,
} from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { schoolDesk, type DeskSummary } from "../../../api/parentDesk";
import DeskWorkspace, { type Folder } from "./DeskWorkspace";
import AlertsPrompt from "./AlertsPrompt";
import DeskSettings from "./DeskSettings";
import { cx } from "./deskUi";

const ParentDeskInbox: React.FC = () => {
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const [summary, setSummary] = useState<DeskSummary | null>(null);
  const [exporting, setExporting] = useState(false);
  const caps = summary?.access;
  const settings = params.get("tab") === "settings" && !!caps?.manage;

  const loadSummary = useCallback(() => {
    schoolDesk
      .summary()
      .then(setSummary)
      .catch(() => setSummary((s) => s));
  }, []);
  useEffect(() => {
    loadSummary();
    const t = window.setInterval(() => document.visibilityState === "visible" && loadSummary(), 60_000);
    return () => window.clearInterval(t);
  }, [loadSummary]);

  // The tab title carries the count of new cases, like a mail client.
  useEffect(() => {
    const before = document.title;
    return () => {
      document.title = before;
    };
  }, []);
  useEffect(() => {
    const n = summary?.new ?? 0;
    document.title = `${n ? `(${n}) ` : ""}Parent Help Desk · Amashuri`;
  }, [summary?.new]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      await schoolDesk.exportCsv({ status: "all" });
      showToast("Cases exported", "success");
    } catch {
      showToast("Couldn't export the cases", "error");
    } finally {
      setExporting(false);
    }
  };

  const s = summary;
  const folders: Folder[] = [
    { key: "inbox", label: "Inbox", icon: Inbox, filter: { status: "open" }, count: s?.open },
    { key: "new", label: "New", icon: Sparkles, filter: { status: "RECEIVED" }, count: s?.new },
    { key: "mine", label: "Assigned to me", icon: UserRound, filter: { status: "open", assignee: "me" }, count: s?.mine },
    ...(caps?.assign ? [{ key: "unassigned", label: "Unassigned", icon: UserX, filter: { status: "open", assignee: "none" } }] : []),
    { key: "waiting", label: "Waiting for parent", icon: Hourglass, filter: { status: "AWAITING_PARENT" }, count: s?.awaitingParent },
    { key: "overdue", label: "Overdue", icon: Clock, filter: { status: "open", overdue: "1" }, count: s?.overdue, alert: true, group: "Needs attention" },
    { key: "urgent", label: "Urgent", icon: AlertTriangle, filter: { status: "open", priority: "URGENT" }, count: s?.urgent, alert: true, group: "Needs attention" },
    { key: "done", label: "Resolved & closed", icon: Archive, filter: { status: "done" }, group: "Archive" },
    { key: "all", label: "All cases", icon: Layers, filter: { status: "all" }, group: "Archive" },
  ];

  const head = (
    <div className="flex items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-blue-600 text-white">
        <MessageSquareHeart className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-base font-semibold leading-tight">Parent Help Desk</span>
        <span className="block truncate text-xs text-slate-500 dark:text-gray-400">{s ? `${s.open} open · ${s.resolved30d} resolved in 30 days` : "Concerns from amashuri.com/parents"}</span>
      </span>
    </div>
  );

  const railBtn = "flex w-full items-center gap-3 rounded-full px-3 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-200/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 dark:text-gray-300 dark:hover:bg-gray-800";
  const railFooter = caps?.manage ? (
    <div className="space-y-0.5">
      <button
        type="button"
        className={cx(railBtn, settings && "bg-blue-100 font-semibold text-blue-900 dark:bg-blue-500/20 dark:text-blue-100")}
        aria-current={settings ? "page" : undefined}
        onClick={() => setParams(settings ? new URLSearchParams() : new URLSearchParams({ tab: "settings" }))}
      >
        <Settings2 className="h-4 w-4 text-slate-500 dark:text-gray-400" aria-hidden /> Settings
      </button>
      <button type="button" className={railBtn} disabled={exporting} onClick={() => void exportCsv()}>
        {exporting ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" aria-hidden /> : <Download className="h-4 w-4 text-slate-500 dark:text-gray-400" aria-hidden />}
        {exporting ? "Exporting…" : "Export to CSV"}
      </button>
    </div>
  ) : undefined;

  return (
    <div className="py-4">
      <DeskWorkspace
        desk={schoolDesk}
        scope="SCHOOL"
        folders={folders}
        head={head}
        railFooter={railFooter}
        onChanged={loadSummary}
        main={
          settings ? (
            <div className="p-4 sm:p-6">
              <button type="button" className="mb-4 text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300 2xl:hidden" onClick={() => setParams(new URLSearchParams())}>
                ← Back to the inbox
              </button>
              <DeskSettings />
            </div>
          ) : undefined
        }
        empty={<Overview s={s} manage={!!caps?.manage} onSettings={() => setParams(new URLSearchParams({ tab: "settings" }))} />}
      />
    </div>
  );
};

/** The reading pane with no case open: how the desk is doing. */
const Overview: React.FC<{ s: DeskSummary | null; manage: boolean; onSettings: () => void }> = ({ s, manage, onSettings }) => {
  const tiles = [
    { label: "New", value: s?.new, icon: Sparkles, tone: "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" },
    { label: "Waiting for parent", value: s?.awaitingParent, icon: Hourglass, tone: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
    { label: "Overdue", value: s?.overdue, icon: Clock, tone: s?.overdue ? "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300" : "bg-slate-100 text-slate-600 dark:bg-gray-800 dark:text-gray-300" },
    { label: "Resolved in 30 days", value: s?.resolved30d, icon: CheckCircle2, tone: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  ];
  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-6 p-6 sm:p-10">
      <AlertsPrompt />
      <div className="text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
          <MousePointerClick className="h-7 w-7" aria-hidden />
        </span>
        <p className="mt-3 text-lg font-semibold">Pick a case to read it and reply</p>
        <p className="mt-1 text-sm text-slate-500 dark:text-gray-400">
          Use <Kbd>j</Kbd> and <Kbd>k</Kbd> to move between cases, <Kbd>Esc</Kbd> to close one.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((t) => (
          <div key={t.label} className="flex items-center gap-3 rounded-2xl border border-slate-200 p-4 dark:border-gray-800">
            <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-full", t.tone)}>
              <t.icon className="h-5 w-5" aria-hidden />
            </span>
            <span>
              <span className="block text-2xl font-semibold tabular-nums">{t.value ?? <span className="inline-block h-6 w-8 animate-pulse rounded-full bg-slate-100 align-middle dark:bg-gray-800" />}</span>
              <span className="block text-xs text-slate-500 dark:text-gray-400">{t.label}</span>
            </span>
          </div>
        ))}
      </div>
      {s && (
        <p className="flex items-center justify-center gap-2 text-sm text-slate-600 dark:text-gray-300">
          <Timer className="h-4 w-4 text-blue-600" aria-hidden />
          {s.medianFirstResponseHours !== null ? <>First reply in {Math.round(s.medianFirstResponseHours)} h on average</> : "No reply times yet"}
          {manage && (
            <button type="button" onClick={onSettings} className="ml-1 font-semibold text-blue-700 hover:underline dark:text-blue-300">
              Reply target
            </button>
          )}
        </p>
      )}
    </div>
  );
};

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="rounded-md border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">{children}</kbd>
);

export default ParentDeskInbox;
