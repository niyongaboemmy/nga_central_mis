/** Small pieces shared by the school inbox and the platform console. Blue only, flat. */
import React from "react";
import { AlertTriangle, Archive, Ban, CheckCircle2, Clock, Eye, Hourglass, Loader, ShieldAlert, Sparkles, type LucideIcon } from "lucide-react";
import { STAFF_STATUS, type CaseStatus, type Priority } from "../../../api/parentDesk";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export const card = "rounded-2xl border border-slate-200 bg-white dark:border-gray-800 dark:bg-gray-900";
export const btn = {
  primary:
    "inline-flex items-center justify-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50",
  ghost:
    "inline-flex items-center justify-center gap-1.5 rounded-full border border-slate-200 px-3.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800",
  icon: "inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white",
};
export const field =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-white";

/**
 * Each status has its own colour and icon, the same in the list, the chips and the case
 * track, so staff can tell cases apart at a glance. Blue for the school's turn, amber
 * while the parent has to answer, green when solved, grey when finished.
 */
export const STATUS_META: Record<CaseStatus, { icon: LucideIcon; chip: string; dot: string; soft: string }> = {
  RECEIVED: { icon: Sparkles, chip: "bg-blue-600 text-white", dot: "bg-blue-600", soft: "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" },
  UNDER_REVIEW: { icon: Eye, chip: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200", dot: "bg-blue-400", soft: "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" },
  IN_PROGRESS: { icon: Loader, chip: "bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200", dot: "bg-teal-500", soft: "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300" },
  AWAITING_PARENT: { icon: Hourglass, chip: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200", dot: "bg-amber-500", soft: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
  RESOLVED: { icon: CheckCircle2, chip: "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200", dot: "bg-emerald-500", soft: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  CLOSED: { icon: Archive, chip: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300", dot: "bg-gray-400", soft: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300" },
  REJECTED: { icon: Ban, chip: "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400", dot: "bg-gray-300 dark:bg-gray-600", soft: "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400" },
};

export const StatusChip: React.FC<{ status: CaseStatus; className?: string }> = ({ status, className }) => {
  const m = STATUS_META[status];
  const Icon = m.icon;
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", m.chip, className)}>
      <Icon className="h-3 w-3" aria-hidden />
      {STAFF_STATUS[status]}
    </span>
  );
};

/** Initials in a circle, tinted by the case status. */
export const Avatar: React.FC<{ name: string; status?: CaseStatus; size?: "sm" | "md" }> = ({ name, status, size = "md" }) => {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?";
  return (
    <span
      aria-hidden
      className={cx(
        "grid shrink-0 place-items-center rounded-full font-semibold",
        size === "sm" ? "h-8 w-8 text-xs" : "h-10 w-10 text-sm",
        status ? STATUS_META[status].soft : "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
      )}
    >
      {initials}
    </span>
  );
};

export const PriorityChip: React.FC<{ priority: Priority; safety?: boolean }> = ({ priority, safety }) => {
  if (safety)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-500/10 dark:text-red-300">
        <ShieldAlert className="h-3 w-3" aria-hidden /> Child safety
      </span>
    );
  if (priority === "URGENT" || priority === "HIGH")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-500/10 dark:text-red-300">
        <AlertTriangle className="h-3 w-3" aria-hidden /> {priority === "URGENT" ? "Urgent" : "High"}
      </span>
    );
  if (priority === "LOW") return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:bg-gray-800 dark:text-gray-400">Low</span>;
  return null;
};

export const OverdueChip: React.FC = () => (
  <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">
    <Clock className="h-3 w-3" aria-hidden /> Overdue
  </span>
);

export const ago = (iso: string | null | undefined) => {
  if (!iso) return "";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};
/** Gmail-style list time: "14:05" today, "12 Dec" this year, "12/12/25" before. */
export const shortWhen = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "2-digit" });
};
export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
/** "due in 5 h" / "3 h late" */
export const dueText = (iso: string | null) => {
  if (!iso) return "";
  const h = (Date.parse(iso) - Date.now()) / 3600_000;
  if (h >= 0) return h < 1 ? `due in ${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `due in ${Math.round(h)} h` : `due ${new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return -h < 48 ? `${Math.round(-h)} h late` : `${Math.round(-h / 24)} d late`;
};

export const SkeletonRows: React.FC<{ rows?: number }> = ({ rows = 6 }) => (
  <ul role="status" aria-busy="true" aria-label="Loading cases" className="divide-y divide-slate-100 dark:divide-gray-700/40">
    {Array.from({ length: rows }).map((_, i) => (
      <li key={i} className="space-y-2 p-3">
        <div className="h-3 w-24 animate-pulse rounded-full bg-slate-100 dark:bg-gray-700" />
        <div className="h-4 w-3/4 animate-pulse rounded-full bg-slate-100 dark:bg-gray-700" />
        <div className="h-3 w-1/2 animate-pulse rounded-full bg-slate-100 dark:bg-gray-700" />
      </li>
    ))}
  </ul>
);

/**
 * A label for icon-only controls: on mouse hover and keyboard focus, never stuck after a tap.
 * Same look as the parent pages' Tip. `align` keeps it inside the pane near an edge.
 */
export const Tip: React.FC<{ label: string; side?: "top" | "bottom"; align?: "center" | "end" | "start"; children: React.ReactNode }> = ({
  label,
  side = "bottom",
  align = "center",
  children,
}) => (
  <span className="group/tip relative inline-flex">
    {children}
    <span
      role="tooltip"
      className={cx(
        "pointer-events-none absolute z-40 whitespace-nowrap rounded-full bg-gray-900 px-2.5 py-1 text-xs font-medium text-white opacity-0 transition-opacity delay-100 duration-150 dark:bg-white dark:text-gray-900",
        "[@media(hover:hover)]:group-hover/tip:opacity-100 group-has-[:focus-visible]/tip:opacity-100",
        side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
        align === "center" ? "left-1/2 -translate-x-1/2" : align === "end" ? "right-0" : "left-0",
      )}
    >
      {label}
    </span>
  </span>
);
