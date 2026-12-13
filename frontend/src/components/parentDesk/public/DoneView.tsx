/** After sending: one reference per school, one access code for all of them. */
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, Check, CheckCircle2, Copy, Download, Plus, Search } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { useReducedMotionPref } from "../../../design/motion";
import type { Submitted } from "../../../api/parentDesk";
import { StepCard, btn, cx } from "./ui";
import { useDeskText } from "./i18n";

export const whenIn = (lang: string, iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) => {
  try {
    return new Date(iso).toLocaleString(lang === "rw" ? "rw-RW" : "en-GB", opts);
  } catch {
    return new Date(iso).toLocaleString(undefined, opts);
  }
};

/** "Keza Ineza (G2)" when the parent picked a grade. */
const withGrades = (c: { students: string[]; grades?: Array<string | null> }) => c.students.map((n, i) => (c.grades?.[i] ? `${n} (${c.grades[i]})` : n));

const DoneView: React.FC<{ result: Submitted; onAnother: () => void }> = ({ result, onAnother }) => {
  const { t, lang } = useDeskText();
  const several = new Set(result.cases.map((c) => c.subject ?? "")).size > 1;
  const { showToast } = useToast();
  const emailed = result.receipt?.emailed ?? true;
  const email = result.receipt?.to ?? "";
  const reduced = useReducedMotionPref();
  const [copied, setCopied] = useState(false);
  const text = [
    `Amashuri · ${t.desk}`,
    ...result.cases.map((c) => `${c.reference} · ${several && c.subject ? `${c.subject} · ` : ""}${c.school.name} (${withGrades(c).join(", ")})`),
    `${t.accessCode}: ${result.accessCode}`,
    `${t.textTrack}: ${window.location.origin}/parents/track?ref=${result.cases[0]?.reference ?? ""}`,
  ].join("\n");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      showToast(t.copiedToast, "success");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast(t.copyFail, "error");
    }
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `amashuri-${result.cases[0]?.reference ?? "concern"}.txt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t.savedToast, "success");
  };

  return (
    <StepCard
      title={result.cases.length > 1 ? t.sentMany(result.cases.length) : t.sentOne}
      kicker={t.done}
      footer={
        <>
          <button type="button" className={btn.ghost} onClick={onAnother}>
            <Plus className="h-4 w-4" aria-hidden /> {t.raiseAnother}
          </button>
          <Link to={`/parents/track?ref=${encodeURIComponent(result.cases[0]?.reference ?? "")}`} className={btn.primary}>
            <Search className="h-4 w-4" aria-hidden /> {t.trackIt}
          </Link>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <motion.div
            initial={reduced ? false : { scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 300, damping: 18 }}
            className={cx("flex items-start gap-3 rounded-2xl p-4", emailed ? "bg-blue-50 dark:bg-blue-500/10" : "border border-red-200 bg-red-50 dark:border-red-400/30 dark:bg-red-500/10")}
            role="status"
          >
            {emailed ? <CheckCircle2 className="h-8 w-8 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden /> : <AlertCircle className="h-8 w-8 shrink-0 text-red-600 dark:text-red-400" aria-hidden />}
            <div className="min-w-0 text-sm">
              <p className={emailed ? "text-blue-950 dark:text-blue-50" : "text-red-900 dark:text-red-100"}>
                {emailed ? t.emailed : t.notEmailed} <span className="font-semibold [overflow-wrap:anywhere]">{email}</span>
              </p>
              <p className={cx("mt-0.5 text-xs", emailed ? "text-blue-800/80 dark:text-blue-100/80" : "text-red-800 dark:text-red-200")}>{emailed ? t.emailedNote : t.notEmailedNote}</p>
            </div>
          </motion.div>
          <div className="rounded-2xl bg-blue-600 p-5 text-white">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-100">{t.accessCode}</p>
            <p className="mt-1 font-mono text-4xl font-semibold tracking-[0.3em] tabular-nums" aria-label={`${t.accessCode} ${result.accessCode.split("").join(" ")}`}>
              {result.accessCode}
            </p>
            <p className="mt-2 text-xs text-blue-100">{t.codePrivate(result.cases.length > 1)}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                {copied ? t.copied : t.copyAll}
              </button>
              <button type="button" onClick={save} className="inline-flex items-center gap-1.5 rounded-full border border-white/40 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <Download className="h-4 w-4" aria-hidden /> {t.saveText}
              </button>
            </div>
          </div>
        </div>
        <ul className="space-y-2" aria-label={t.yourCases}>
          {result.cases.map((c) => (
            <li key={c.reference} className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-blue-700 dark:text-blue-300">{c.reference}</span>
                {c.priority === "URGENT" && <span className="rounded-full bg-blue-600 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">{t.urgent}</span>}
              </div>
              {several && c.subject && <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{c.subject}</p>}
              <p className={several ? "text-sm font-medium text-slate-700 dark:text-gray-200" : "mt-1 font-semibold"}>{c.handledBy === "AMASHURI" ? t.amashuriSupport : c.school.name}</p>
              <p className="text-sm text-slate-600 dark:text-gray-300">{withGrades(c).join(", ")}</p>
              <p className={cx("mt-2 text-xs", "text-slate-500 dark:text-gray-400")}>{t.replyBy(whenIn(lang, c.dueAt))}</p>
            </li>
          ))}
        </ul>
      </div>
    </StepCard>
  );
};

export default DoneView;
