/** After sending: one reference per school, one access code for all of them. */
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, Check, CheckCircle2, Copy, Download, ExternalLink, Mail, MessagesSquare, Plus, Search } from "lucide-react";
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

/** The parent's web mail, when the address says which (Gmail, Outlook, Yahoo, iCloud). */
export const webMailOf = (email: string): { app: string; url: string } | null => {
  const d = email.split("@")[1]?.toLowerCase() ?? "";
  if (d === "gmail.com" || d === "googlemail.com") return { app: "Gmail", url: "https://mail.google.com/mail/u/0/#search/in%3Aanywhere+Amashuri" };
  if (/^(outlook|hotmail|live|msn)\./.test(d)) return { app: "Outlook", url: "https://outlook.live.com/mail/0/" };
  if (/^yahoo\./.test(d) || d === "ymail.com") return { app: "Yahoo Mail", url: "https://mail.yahoo.com/" };
  if (d === "icloud.com" || d === "me.com") return { app: "iCloud Mail", url: "https://www.icloud.com/mail" };
  return null;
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
          <Link to="/parents/track" className={btn.primary}>
            <Search className="h-4 w-4" aria-hidden /> {t.trackIt}
          </Link>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          {emailed ? <InboxCard email={email} firstDue={result.cases[0]?.dueAt} /> : (
            <motion.div
              initial={reduced ? false : { scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 300, damping: 18 }}
              className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 dark:border-red-400/30 dark:bg-red-500/10"
              role="status"
            >
              <AlertCircle className="h-8 w-8 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
              <div className="min-w-0 text-sm">
                <p className="text-red-900 dark:text-red-100">
                  {t.notEmailed} <span className="font-semibold [overflow-wrap:anywhere]">{email}</span>
                </p>
                <p className="mt-0.5 text-xs text-red-800 dark:text-red-200">{t.notEmailedNote}</p>
              </div>
            </motion.div>
          )}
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

/**
 * "Check your e-mail": the envelope pops in, then the steps tick one after another, so the
 * parent sees that the confirmation went out and what comes next.
 */
const InboxCard: React.FC<{ email: string; firstDue?: string }> = ({ email, firstDue }) => {
  const { t, lang } = useDeskText();
  const reduced = useReducedMotionPref();
  const mail = webMailOf(email);
  const steps = [
    { icon: Check, text: t.stepSent, done: true },
    { icon: Mail, text: t.stepEmailed, done: true },
    { icon: MessagesSquare, text: firstDue ? t.stepReply(whenIn(lang, firstDue)) : t.stepUpdates, done: false },
    ...(firstDue ? [{ icon: Mail, text: t.stepUpdates, done: false }] : []),
  ];
  const pop = (i: number) => (reduced ? {} : { initial: { opacity: 0, x: -6 }, animate: { opacity: 1, x: 0 }, transition: { delay: 0.35 + i * 0.25 } });
  return (
    <section className="rounded-2xl bg-blue-50 p-4 dark:bg-blue-500/10 sm:p-5" role="status" aria-live="polite">
      <div className="flex items-start gap-3">
        <motion.span
          initial={reduced ? false : { scale: 0.4, rotate: -12, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 320, damping: 16 }}
          className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white"
        >
          <Mail className="h-6 w-6" aria-hidden />
          <motion.span
            initial={reduced ? false : { scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.3, type: "spring", stiffness: 400, damping: 14 }}
            className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-blue-600 ring-2 ring-blue-50 dark:bg-gray-900 dark:ring-blue-500/10"
          >
            <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
          </motion.span>
        </motion.span>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-blue-950 dark:text-blue-50">{t.checkInbox}</h3>
          <p className="mt-0.5 text-sm text-blue-900 dark:text-blue-100">
            {t.inboxBody(email).split(email)[0]}
            <span className="font-semibold [overflow-wrap:anywhere]">{email}</span>
            {t.inboxBody(email).split(email)[1]}
          </p>
        </div>
      </div>
      <ol className="mt-4 space-y-2">
        {steps.map((s, i) => (
          <motion.li key={i} {...pop(i)} className="flex items-center gap-2.5 text-sm">
            <span className={cx("flex h-6 w-6 shrink-0 items-center justify-center rounded-full", s.done ? "bg-blue-600 text-white" : "border border-blue-300 text-blue-600 dark:border-blue-500/50 dark:text-blue-300")}>
              {s.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden /> : <s.icon className="h-3.5 w-3.5" aria-hidden />}
            </span>
            <span className={s.done ? "font-medium text-blue-950 dark:text-blue-50" : "text-blue-900/80 dark:text-blue-100/80"}>{s.text}</span>
          </motion.li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {mail && (
          <a href={mail.url} target="_blank" rel="noopener noreferrer" className={btn.primary}>
            <ExternalLink className="h-4 w-4" aria-hidden /> {t.openMail(mail.app)}
          </a>
        )}
        <p className="text-xs text-blue-900/80 dark:text-blue-100/80">{t.spamHint}</p>
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-blue-900/80 dark:text-blue-100/80">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden /> {t.remembered}
      </p>
    </section>
  );
};

export default DoneView;
