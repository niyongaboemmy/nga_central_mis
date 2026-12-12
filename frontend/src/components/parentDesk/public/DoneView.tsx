/** After sending: one reference per school, one access code for all of them. */
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Check, CheckCircle2, Copy, Download, Plus, Search } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { useReducedMotionPref } from "../../../design/motion";
import type { Submitted } from "../../../api/parentDesk";
import { StepCard, btn, cx } from "./ui";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const DoneView: React.FC<{ result: Submitted; email: string; onAnother: () => void }> = ({ result, email, onAnother }) => {
  const { showToast } = useToast();
  const reduced = useReducedMotionPref();
  const [copied, setCopied] = useState(false);
  const text = [
    "Amashuri Parent Help Desk",
    ...result.cases.map((c) => `${c.reference} · ${c.school.name} (${c.students.join(", ")})`),
    `Access code: ${result.accessCode}`,
    `Track: ${window.location.origin}/parents/track?ref=${result.cases[0]?.reference ?? ""}`,
  ].join("\n");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      showToast("Reference and code copied", "success");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Couldn't copy. Write them down instead.", "error");
    }
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `amashuri-${result.cases[0]?.reference ?? "concern"}.txt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Saved to your downloads", "success");
  };

  return (
    <StepCard
      title={result.cases.length > 1 ? `Sent to ${result.cases.length} schools` : "Your concern was sent"}
      kicker="Done"
      footer={
        <>
          <button type="button" className={btn.ghost} onClick={onAnother}>
            <Plus className="h-4 w-4" aria-hidden /> Raise another
          </button>
          <Link to={`/parents/track?ref=${encodeURIComponent(result.cases[0]?.reference ?? "")}`} className={btn.primary}>
            <Search className="h-4 w-4" aria-hidden /> Track it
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
            className="flex items-center gap-3"
          >
            <CheckCircle2 className="h-10 w-10 text-blue-600 dark:text-blue-400" aria-hidden />
            <p className="text-sm text-slate-600 dark:text-gray-300">
              We e-mailed the details to <span className="font-semibold text-slate-900 dark:text-white">{email}</span>.
            </p>
          </motion.div>
          <div className="rounded-2xl bg-blue-600 p-5 text-white">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-100">Access code</p>
            <p className="mt-1 font-mono text-4xl font-semibold tracking-[0.3em] tabular-nums" aria-label={`Access code ${result.accessCode.split("").join(" ")}`}>
              {result.accessCode}
            </p>
            <p className="mt-2 text-xs text-blue-100">Keep it private. With a reference, it opens {result.cases.length > 1 ? "all your cases" : "your case"}.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                {copied ? "Copied" : "Copy all"}
              </button>
              <button type="button" onClick={save} className="inline-flex items-center gap-1.5 rounded-full border border-white/40 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <Download className="h-4 w-4" aria-hidden /> Save as text
              </button>
            </div>
          </div>
        </div>
        <ul className="space-y-2" aria-label="Your cases">
          {result.cases.map((c) => (
            <li key={c.reference} className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-blue-700 dark:text-blue-300">{c.reference}</span>
                {c.priority === "URGENT" && <span className="rounded-full bg-blue-600 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">Urgent</span>}
              </div>
              <p className="mt-1 font-semibold">{c.handledBy === "AMASHURI" ? "Amashuri support" : c.school.name}</p>
              <p className="text-sm text-slate-600 dark:text-gray-300">{c.students.join(", ")}</p>
              <p className={cx("mt-2 text-xs", "text-slate-500 dark:text-gray-400")}>Reply expected by {when(c.dueAt)}</p>
            </li>
          ))}
        </ul>
      </div>
    </StepCard>
  );
};

export default DoneView;
