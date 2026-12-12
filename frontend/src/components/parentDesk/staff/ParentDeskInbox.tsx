/**
 * /parent-desk: a school's Parent Help Desk inbox (PARENT_DESK_* permissions, admins by default).
 * Someone without the permissions still sees the cases assigned to them.
 */
import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Clock, Download, Inbox, MessageSquareHeart, Settings2, UserRound } from "lucide-react";
import PageHeader, { HeaderTabs } from "../../ui/PageHeader";
import { useToast } from "../../../contexts/ToastContext";
import { schoolDesk, type CaseFilter, type DeskSummary } from "../../../api/parentDesk";
import DeskWorkspace from "./DeskWorkspace";
import AlertsPrompt from "./AlertsPrompt";
import DeskSettings from "./DeskSettings";
import { btn } from "./deskUi";

const ParentDeskInbox: React.FC = () => {
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "settings" ? "settings" : "inbox";
  const [summary, setSummary] = useState<DeskSummary | null>(null);
  const [tile, setTile] = useState<{ key: string; filter: CaseFilter }>({ key: "open", filter: { status: "open" } });
  const [exporting, setExporting] = useState(false);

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

  const caps = summary?.access;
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
  const pickTile = (key: string, filter: CaseFilter) => {
    setTile({ key, filter });
    const next = new URLSearchParams(params);
    next.delete("case");
    next.delete("tab");
    setParams(next, { replace: true });
  };

  const stats = summary
    ? [
        { label: "Open", value: summary.open, icon: Inbox },
        { label: "New", value: summary.new, icon: MessageSquareHeart, tone: summary.new ? ("attention" as const) : undefined },
        { label: "Overdue", value: summary.overdue, icon: Clock, tone: summary.overdue ? ("attention" as const) : undefined },
        { label: "Urgent", value: summary.urgent, icon: AlertTriangle, tone: summary.urgent ? ("attention" as const) : undefined },
        { label: "Mine", value: summary.mine, icon: UserRound },
      ]
    : [
        { label: "Open", value: undefined },
        { label: "New", value: undefined },
        { label: "Overdue", value: undefined },
        { label: "Urgent", value: undefined },
        { label: "Mine", value: undefined },
      ];

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-4 sm:px-6">
      <PageHeader
        icon={MessageSquareHeart}
        title="Parent Help Desk"
        subtitle={
          summary ? (
            <span>
              {summary.medianFirstResponseHours !== null ? `First reply in ${Math.round(summary.medianFirstResponseHours)} h on average · ` : ""}
              {summary.resolved30d} resolved in 30 days
            </span>
          ) : (
            <span>Concerns parents raise at amashuri.com/parents</span>
          )
        }
        actions={
          caps?.manage ? (
            <button type="button" className={btn.ghost} disabled={exporting} onClick={() => void exportCsv()}>
              <Download className="h-4 w-4" aria-hidden /> {exporting ? "Exporting…" : "Export"}
            </button>
          ) : undefined
        }
        stats={stats}
        tabs={
          caps?.manage ? (
            <HeaderTabs
              label="Parent Help Desk"
              value={tab}
              onChange={(v) => {
                const next = new URLSearchParams();
                if (v === "settings") next.set("tab", "settings");
                setParams(next);
              }}
              items={[
                { key: "inbox", label: "Inbox", icon: Inbox, count: summary?.new, alert: true },
                { key: "settings", label: "Settings", icon: Settings2 },
              ]}
            />
          ) : undefined
        }
      />
      {tab === "settings" && caps?.manage ? (
        <DeskSettings />
      ) : (
        <>
          <AlertsPrompt />
          {summary && (summary.overdue > 0 || summary.urgent > 0) && (
            <div className="flex flex-wrap gap-2">
              {summary.overdue > 0 && (
                <button type="button" onClick={() => pickTile("overdue", { status: "open", overdue: "1" })} className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700">
                  <Clock className="h-3.5 w-3.5" aria-hidden /> {summary.overdue} waiting past the reply target
                </button>
              )}
              {summary.urgent > 0 && (
                <button type="button" onClick={() => pickTile("urgent", { status: "open", priority: "URGENT" })} className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {summary.urgent} urgent
                </button>
              )}
            </div>
          )}
          <DeskWorkspace
            desk={schoolDesk}
            scope="SCHOOL"
            initialFilter={tile.filter}
            filterKey={tile.key}
            onChanged={loadSummary}
            quick={[
              { key: "assignee", value: "me", label: "Mine" },
              ...(caps?.assign ? [{ key: "assignee" as const, value: "none", label: "Unassigned" }] : []),
              { key: "priority", value: "URGENT", label: "Urgent" },
              { key: "overdue", value: "1", label: "Overdue" },
            ]}
          />
        </>
      )}
    </div>
  );
};

export default ParentDeskInbox;
