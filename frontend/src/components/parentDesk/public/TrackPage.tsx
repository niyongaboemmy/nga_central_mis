/**
 * amashuri.com/parents/track: reference + access code -> every case of that submission,
 * its progress, the school's replies, and a box to answer (or reopen within 14 days).
 * amashuri.com/p/<token> (the SMS/e-mail short link) lands here with the reference filled in.
 */
import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ClipboardPaste, Check, CheckCircle2, ChevronDown, Copy, Info, KeyRound, Lightbulb, LogOut, Mail, MessagesSquare, RefreshCw, Send, School, UserRound } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { DeskError, publicDesk, type ParentCaseView, type TrackResult } from "../../../api/parentDesk";
import { checkEmail } from "./rules";
import { Counter, Field, PublicFrame, Spin, StepCard, Tip, btn, cx, input, passStore } from "./ui";
import { DeskLangProvider, errorText, systemText, useDeskText } from "./i18n";
import LanguagePrompt from "./LanguagePrompt";
import { whenIn } from "./DoneView";

const REF_RE = /^PHD-\d{4}-\d{5}$/;
const SESSION_KEY = "amashuri.parentDesk.track";

const normRef = (v: string) => {
  const s = v.toUpperCase().replace(/\s+/g, "");
  const digits = s.replace(/^PHD-?/, "").replace(/[^\d]/g, "");
  if (!digits) return s.startsWith("P") ? s : "";
  return digits.length <= 4 ? `PHD-${digits}` : `PHD-${digits.slice(0, 4)}-${digits.slice(4, 9)}`;
};
/**
 * Pasting: parents copy from the e-mail, often a whole line or the whole message. Pick out
 * the reference (PHD-2026-00042) and the 6-digit code from whatever was pasted.
 */
export const fromPasted = (raw: string): { reference?: string; code?: string } => {
  const text = raw.replace(/\s+/g, " ");
  const m = /PHD\s*-?\s*(\d{4})\s*-?\s*(\d{5,})/i.exec(text);
  const reference = m ? `PHD-${m[1]}-${m[2]}` : undefined;
  const rest = m ? text.replace(m[0], " ") : text;
  const labelled = /(?:code|kode)\D{0,40}?(\d{3})\s?(\d{3})(?!\d)/i.exec(rest);
  const lone = /(?:^|\D)(\d{6})(?!\d)/.exec(rest); // no look-behind: older iPhones reject it
  const code = labelled ? labelled[1] + labelled[2] : lone?.[1];
  return { reference, code };
};

const SHORT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
const stageOf = (c: ParentCaseView) =>
  c.status === "RESOLVED" || c.status === "CLOSED" || c.status === "REJECTED" ? 3 : c.status === "IN_PROGRESS" || c.status === "AWAITING_PARENT" ? 2 : c.status === "UNDER_REVIEW" ? 1 : 0;

const TrackPage: React.FC = () => (
  <DeskLangProvider>
    <TrackView />
    <LanguagePrompt />
  </DeskLangProvider>
);

const TrackView: React.FC = () => {
  const { t } = useDeskText();
  const [params] = useSearchParams();
  const { showToast } = useToast();
  const [reference, setReference] = useState(() => normRef(params.get("ref") ?? ""));
  const [code, setCode] = useState("");
  // How this browser is signed in: a 30-day pass (from the e-mail link, the code or the form).
  const [unlocked, setUnlocked] = useState<{ pass: string } | null>(null);
  const [cases, setCases] = useState<ParentCaseView[] | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(true);
  const [errors, setErrors] = useState<{ reference?: string; code?: string }>({});
  const [forgot, setForgot] = useState(false);

  const show = (out: TrackResult, focus?: string | null) => {
    setCases(out.cases);
    if (out.pass) {
      passStore.set(out.pass);
      setUnlocked({ pass: out.pass });
    }
    const i = focus ? out.cases.findIndex((x) => x.reference === focus) : -1;
    setActive(i >= 0 ? i : 0);
  };

  const open = async (ref: string, c: string, quiet = false) => {
    setBusy(true);
    try {
      const out = await publicDesk.track(ref, c);
      show(out, ref);
      if (!quiet) showToast(t.casesOpened(out.cases.length), "success");
    } catch (e) {
      const err = e as DeskError;
      setUnlocked(null);
      const msg = errorText(t, err, t.errors.NOT_FOUND);
      if (err.code === "NOT_FOUND") setErrors({ code: msg });
      showToast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  // Coming in: the e-mail link (#k=...) first, then this browser's pass, then an older
  // session that kept the reference and code. The key leaves the address bar at once.
  useEffect(() => {
    let gone = false;
    const key = /(?:^#|&)k=([A-Za-z0-9_-]{32})/.exec(window.location.hash)?.[1];
    if (key) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    const wanted = normRef(params.get("ref") ?? "");
    (async () => {
      try {
        if (key) {
          const out = await publicDesk.open(key);
          if (gone) return;
          show(out, out.focus);
          showToast(t.openedFromLink, "success");
          return;
        }
      } catch (e) {
        if (!gone) showToast(errorText(t, e as DeskError, t.linkExpired), "error");
      }
      const pass = passStore.get();
      if (pass) {
        try {
          const out = await publicDesk.byPass(pass);
          if (gone) return;
          show(out, wanted || null);
          return;
        } catch {
          passStore.clear();
        }
      }
      try {
        const old = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
        sessionStorage.removeItem(SESSION_KEY);
        if (old?.reference && old?.code && !gone) await open(old.reference, old.code, true);
      } catch {
        /* nothing remembered */
      }
    })().finally(() => !gone && setStarting(false));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: typeof errors = {};
    if (!REF_RE.test(reference)) er.reference = t.refHint;
    if (!/^\d{6}$/.test(code)) er.code = t.codeHint;
    setErrors(er);
    if (Object.keys(er).length) return;
    void open(reference, code);
  };

  // Paste anywhere in the form: fill whatever the text holds, focus on what is still missing.
  const fill = (raw: string): boolean => {
    const got = fromPasted(raw);
    if (!got.reference && !got.code) return false;
    if (got.reference) setReference(got.reference);
    if (got.code) setCode(got.code);
    setErrors({});
    if (got.reference && got.code) showToast(t.pastedBoth, "success");
    return true;
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const raw = e.clipboardData?.getData("text") ?? "";
    // A plain reference typed into the reference box is handled by the box itself.
    if (fill(raw)) e.preventDefault();
  };
  const pasteNow = async () => {
    try {
      const raw = await navigator.clipboard.readText();
      if (!fill(raw)) showToast(t.pasteNothing, "info");
    } catch {
      showToast(t.pasteBlocked, "info");
    }
  };

  const leave = () => {
    setCases(null);
    setUnlocked(null);
    setCode("");
    passStore.clear();
    showToast(t.signedOut, "info");
  };

  const rail = (
    <div>
      <h2 className="text-2xl font-semibold leading-tight">{t.trackRailTitle}</h2>
      <p className="mt-2 text-sm text-slate-500 dark:text-gray-400">{t.trackRailBlurb}</p>
      <Link to="/parents" className="mt-8 inline-flex items-center gap-1.5 rounded-full text-sm font-semibold text-blue-700 underline-offset-4 hover:underline dark:text-blue-300">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t.raiseNew}
      </Link>
    </div>
  );

  if (cases && unlocked)
    return (
      <PublicFrame
        wide
        rail={
          <div className="flex h-full flex-col gap-8">
            {cases.length > 1 ? <CaseRail cases={cases} active={active} setActive={setActive} /> : <OneCaseRail c={cases[0]} />}
            <Link to="/parents" className="inline-flex items-center gap-1.5 rounded-full text-sm font-semibold text-blue-700 underline-offset-4 hover:underline dark:text-blue-300">
              <ArrowLeft className="h-4 w-4" aria-hidden /> {t.raiseNew}
            </Link>
          </div>
        }
      >
        <CasesView cases={cases} active={active} setActive={setActive} unlocked={unlocked} onChange={setCases} onLeave={leave} onRefresh={() =>
            publicDesk
              .byPass(unlocked.pass)
              .then((out) => (show(out, cases[active]?.reference), showToast(t.updated, "success")))
              .catch((e) => showToast(errorText(t, e as DeskError, t.errors.NOT_FOUND), "error"))
          } />
      </PublicFrame>
    );

  if (starting)
    return (
      <PublicFrame rail={rail}>
        <StepCard title={t.opening}>
          <div role="status" aria-label={t.opening} className="space-y-3">
            <div className="h-5 w-2/3 animate-pulse rounded-full bg-slate-100 dark:bg-gray-800" />
            <div className="h-24 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />
            <div className="h-24 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />
          </div>
        </StepCard>
      </PublicFrame>
    );

  return (
    <PublicFrame rail={rail}>
      <StepCard title={forgot ? t.forgotTitle : t.trackTitle} kicker={t.desk}>
        <div className="w-full max-w-md pt-2">
          {busy && unlocked ? (
            <div role="status" className="flex items-center gap-2 text-sm text-slate-600">
              <Spin /> {t.opening}
            </div>
          ) : forgot ? (
            <ForgotCode reference={reference} onBack={() => setForgot(false)} />
          ) : (
            <form onSubmit={submit} noValidate className="space-y-5" onPaste={onPaste}>
              <Field label={t.reference} error={errors.reference} ok={REF_RE.test(reference)}>
                {(id, d) => (
                  <input
                    id={id}
                    aria-describedby={d}
                    aria-invalid={!!errors.reference}
                    value={reference}
                    onChange={(e) => (setReference(normRef(e.target.value)), setErrors((x) => ({ ...x, reference: undefined })))}
                    placeholder="PHD-2026-00042"
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    className={cx(input(errors.reference, REF_RE.test(reference)), "font-mono tracking-wide")}
                  />
                )}
              </Field>
              <Field
                label={t.accessCode}
                error={errors.code}
                ok={/^\d{6}$/.test(code)}
                counter={
                  <button type="button" onClick={() => void pasteNow()} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-500/10">
                    <ClipboardPaste className="h-3.5 w-3.5" aria-hidden /> {t.paste}
                  </button>
                }
              >
                {(id, d) => <CodeInput id={id} describedBy={d} value={code} onChange={(v) => (setCode(v), setErrors((x) => ({ ...x, code: undefined })))} invalid={!!errors.code} />}
              </Field>
              <div className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
                <button type="button" className={btn.ghost} onClick={() => setForgot(true)}>
                  <KeyRound className="h-4 w-4" aria-hidden /> {t.forgot}
                </button>
                <button type="submit" className={btn.primary} disabled={busy}>
                  {busy ? <Spin /> : <Check className="h-4 w-4" aria-hidden />} {t.openCase}
                </button>
              </div>
            </form>
          )}
        </div>
      </StepCard>
    </PublicFrame>
  );
};

/** Six boxes that behave as one field (paste, backspace, arrows). */
const CodeInput: React.FC<{ id: string; describedBy?: string; value: string; onChange: (v: string) => void; invalid: boolean }> = ({ id, describedBy, value, onChange, invalid }) => {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  return (
    <div className="relative" onClick={() => ref.current?.focus()}>
      <input
        ref={ref}
        id={id}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        inputMode="numeric"
        autoComplete="one-time-code"
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className="absolute inset-0 h-full w-full cursor-text opacity-0"
      />
      <div className="grid grid-cols-6 gap-2" aria-hidden>
        {Array.from({ length: 6 }).map((_, i) => {
          const isCursor = focused && i === Math.min(value.length, 5);
          return (
            <div
              key={i}
              className={cx(
                "flex h-12 items-center justify-center rounded-xl border bg-white font-mono text-xl font-semibold tabular-nums transition-colors dark:bg-gray-900",
                invalid ? "border-red-400" : isCursor ? "border-blue-500 ring-2 ring-blue-500/30" : value[i] ? "border-blue-300 dark:border-blue-500/50" : "border-slate-200 dark:border-gray-700",
              )}
            >
              {value[i] ?? ""}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const ForgotCode: React.FC<{ reference: string; onBack: () => void }> = ({ reference: initialRef, onBack }) => {
  const { t } = useDeskText();
  const { showToast } = useToast();
  const [reference, setReference] = useState(initialRef);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<{ reference?: string; email?: string }>({});
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    const x: typeof err = {};
    if (!REF_RE.test(reference)) x.reference = t.refShort;
    const m = checkEmail(email, t.rules);
    if (m) x.email = m;
    setErr(x);
    if (Object.keys(x).length) return;
    setBusy(true);
    try {
      await publicDesk.resendCode(reference, email);
      setSent(true);
      showToast(t.codeOnWay, "success");
    } catch (e: any) {
      showToast(errorText(t, e, t.sendCodeFail), "error");
    } finally {
      setBusy(false);
    }
  };
  if (sent)
    return (
      <div className="space-y-4 text-sm">
        <p className="flex items-start gap-2 rounded-2xl bg-blue-50 p-4 text-blue-950 dark:bg-blue-500/10 dark:text-blue-50">
          <Mail className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {t.codeSentNote(email)}
        </p>
        <button type="button" className={btn.primary} onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> {t.backToTrack}
        </button>
      </div>
    );
  return (
    <form onSubmit={go} noValidate className="space-y-5">
      <p className="text-sm text-slate-600 dark:text-gray-300">{t.forgotIntro}</p>
      <Field label={t.reference} error={err.reference} ok={REF_RE.test(reference)}>
        {(id, d) => <input id={id} aria-describedby={d} aria-invalid={!!err.reference} value={reference} onChange={(e) => setReference(normRef(e.target.value))} placeholder="PHD-2026-00042" className={cx(input(err.reference), "font-mono")} />}
      </Field>
      <Field label={t.emailUsed} error={err.email}>
        {(id, d) => <input id={id} type="email" aria-describedby={d} aria-invalid={!!err.email} value={email} onChange={(e) => setEmail(e.target.value.trim())} placeholder="name@example.com" className={input(err.email)} />}
      </Field>
      <div className="flex items-center justify-between gap-3">
        <button type="button" className={btn.ghost} onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> {t.back}
        </button>
        <button type="submit" className={btn.primary} disabled={busy}>
          {busy ? <Spin /> : <Mail className="h-4 w-4" aria-hidden />} {t.sendCode}
        </button>
      </div>
    </form>
  );
};

/** Status colours for the parent: blue while the school works, amber when it waits for them. */
const TONE: Record<string, string> = {
  RECEIVED: "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-500/30",
  UNDER_REVIEW: "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-500/30",
  IN_PROGRESS: "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-500/30",
  AWAITING_PARENT: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30",
  RESOLVED: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30",
  CLOSED: "bg-gray-100 text-gray-600 ring-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700",
  REJECTED: "bg-gray-100 text-gray-600 ring-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700",
};
const StatusPill: React.FC<{ status: string; label: string; className?: string }> = ({ status, label, className }) => (
  <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset", TONE[status] ?? TONE.RECEIVED, className)}>
    <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
    {label}
  </span>
);
const SchoolMark: React.FC<{ c: ParentCaseView; size?: string }> = ({ c, size = "h-11 w-11" }) =>
  c.school.logoUrl ? (
    <img src={c.school.logoUrl} alt="" className={cx(size, "shrink-0 rounded-full border border-slate-200 bg-white object-contain p-0.5 dark:border-gray-700")} />
  ) : (
    <span className={cx(size, "inline-flex shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300")} aria-hidden>
      <School className="h-5 w-5" />
    </span>
  );

/** The parent's own words, folded when long. */
const Description: React.FC<{ text: string }> = ({ text }) => {
  const { t } = useDeskText();
  const long = text.length > 420 || text.split("\n").length > 7;
  const [open, setOpen] = useState(false);
  return (
    <div>
      <p className={cx("whitespace-pre-line break-words text-sm leading-relaxed text-slate-800 dark:text-gray-200", long && !open && "line-clamp-6")}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mt-1.5 inline-flex min-h-[32px] items-center gap-1 rounded-full text-sm font-semibold text-blue-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300">
          {open ? t.showLess : t.showMore}
          <ChevronDown className={cx("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      )}
    </div>
  );
};

/** The left rail for a single case: the reference to keep, and what happens next. */
const OneCaseRail: React.FC<{ c: ParentCaseView }> = ({ c }) => {
  const { t } = useDeskText();
  const { showToast } = useToast();
  const stage = stageOf(c);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(c.reference);
      showToast(t.refCopied, "success");
    } catch {
      showToast(t.copyFail, "error");
    }
  };
  return (
    <div>
      <h2 className="text-2xl font-semibold leading-tight">{t.trackRailTitle}</h2>
      <div className="mt-6 rounded-2xl bg-slate-50 p-4 dark:bg-gray-800/60">
        <p className="text-xs font-medium text-slate-500 dark:text-gray-400">{t.yourReference}</p>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className="font-mono text-lg font-semibold tracking-wide">{c.reference}</span>
          <Tip label={t.copyRef} align="end">
            <button type="button" onClick={() => void copy()} aria-label={t.copyRef} className={btn.icon}>
              <Copy className="h-4 w-4" aria-hidden />
            </button>
          </Tip>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-gray-400">{t.keepRef}</p>
      </div>
      <p className="mt-8 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{t.whatNext}</p>
      <ol className="mt-3 space-y-3">
        {t.trackNext.map((s, i) => {
          const done = stage === 3 ? i < 2 : i < Math.min(stage, 1);
          return (
            <li key={i} className="flex gap-3 text-sm text-slate-700 dark:text-gray-200">
              <span className={cx("grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold", done ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300")}>
                {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
              </span>
              <span className="pt-0.5">{s}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
};

/** Several concerns in one submission: cases are told apart by title, not by school. */
const severalConcerns = (cases: ParentCaseView[]) => new Set(cases.map((c) => c.subject)).size > 1;

/** The list of cases on the left rail (desktop) when one code opens several schools. */
export const CaseRail: React.FC<{ cases: ParentCaseView[]; active: number; setActive: (i: number) => void }> = ({ cases, active, setActive }) => {
  const { t } = useDeskText();
  const several = severalConcerns(cases);
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{t.yourCases}</p>
      <ul className="mt-3 space-y-1.5" role="tablist" aria-label={t.yourCases} aria-orientation="vertical">
        {cases.map((x, i) => (
          <li key={x.reference}>
            <button
              type="button"
              role="tab"
              aria-selected={i === active}
              onClick={() => setActive(i)}
              className={cx(
                "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                i === active ? "bg-blue-50 dark:bg-blue-500/10" : "hover:bg-slate-100 dark:hover:bg-gray-800",
              )}
            >
              <SchoolMark c={x} size="h-9 w-9" />
              <span className="min-w-0 flex-1">
                <span className={cx("block truncate text-sm font-semibold", i === active && "text-blue-800 dark:text-blue-200")}>{several ? x.subject : x.school.name}</span>
                <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-gray-400">
                  {several ? `${x.school.name} · ` : `${x.reference} · `}
                  {t.status[x.status] ?? x.statusLabel}
                </span>
              </span>
              {x.status === "AWAITING_PARENT" && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500" aria-label={t.needsReply} />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

const CasesView: React.FC<{
  cases: ParentCaseView[];
  active: number;
  setActive: (i: number) => void;
  unlocked: { pass: string };
  onChange: (c: ParentCaseView[]) => void;
  onLeave: () => void;
  onRefresh: () => Promise<void>;
}> = ({ cases, active, setActive, unlocked, onChange, onLeave, onRefresh }) => {
  const { t, lang } = useDeskText();
  const when = (iso: string) => whenIn(lang, iso, SHORT);
  const { showToast } = useToast();
  const c = cases[active] ?? cases[0];
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stage = stageOf(c);
  const ended = c.status === "CLOSED" || c.status === "REJECTED";
  const listEnd = useRef<HTMLDivElement>(null);
  const topic = (c.categoryKey && t.categories[c.categoryKey]) || c.category;
  const statusText = t.status[c.status] ?? c.statusLabel;
  const messages = c.events.filter((e) => e.kind !== "STATUS" && e.kind !== "RECEIVED" && e.text).length;
  useEffect(() => (setText(""), setError(null)), [active]);
  useEffect(() => {
    listEnd.current?.scrollIntoView?.({ block: "end" });
  }, [active, c.events.length]);

  const reply = async () => {
    const body = text.trim();
    if (body.length < 2) return setError(t.writeReply);
    if (body.length > 2000) return setError(t.rules.atMost(2000));
    setSending(true);
    try {
      const out = await publicDesk.reply(unlocked, c.reference, body);
      onChange(out.cases);
      setText("");
      showToast(c.status === "RESOLVED" ? t.reopened : t.replySent, "success");
    } catch (e: any) {
      setError(e?.fields?.text || null);
      showToast(errorText(t, e, t.replyFail), "error");
    } finally {
      setSending(false);
    }
  };
  const copyRef = async () => {
    try {
      await navigator.clipboard.writeText(c.reference);
      showToast(t.refCopied, "success");
    } catch {
      showToast(t.copyFail, "error");
    }
  };
  const refresh = () => {
    setRefreshing(true);
    void onRefresh().finally(() => setRefreshing(false));
  };

  const banner = c.status === "AWAITING_PARENT"
    ? t.waitingYou
    : c.status === "RESOLVED"
      ? t.resolved(c.reopenUntil ? whenIn(lang, c.reopenUntil, { day: "numeric", month: "short" }) : null)
      : ended
        ? t.isClosed
        : c.answered
          ? t.working
          : c.dueAt
            ? t.dueBy(when(c.dueAt))
            : t.soonReply;

  // One label column and one value column, so every row lines up whatever wraps.
  const detail = (label: string, value: React.ReactNode) => (
    <div className="flex items-baseline gap-4 py-2.5 first:pt-0 last:pb-0">
      <dt className="w-24 shrink-0 text-xs font-medium text-slate-500 dark:text-gray-400 sm:w-28">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-sm font-medium text-slate-900 dark:text-gray-100">{value}</dd>
    </div>
  );

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-white dark:bg-gray-900 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-slate-200 lg:dark:border-gray-800">
      {/* Header: who, what, where it stands, and the two page actions. */}
      <header className="border-b border-slate-100 px-4 pb-4 pt-5 dark:border-gray-800 sm:px-6 lg:px-8 lg:pt-6">
        {cases.length > 1 && (
          <div role="tablist" aria-label={t.yourCases} className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:hidden">
            {cases.map((x, i) => (
              <button
                key={x.reference}
                type="button"
                role="tab"
                aria-selected={i === active}
                onClick={() => setActive(i)}
                className={cx(
                  "inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  i === active ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 text-slate-700 dark:border-gray-700 dark:text-gray-200",
                )}
              >
                <span className="max-w-[14rem] truncate">{severalConcerns(cases) ? x.subject : x.school.name}</span>
                {x.status === "AWAITING_PARENT" && <span className={cx("h-2 w-2 rounded-full", i === active ? "bg-white" : "bg-amber-500")} aria-label={t.needsReply} />}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-start gap-3 sm:gap-4">
          <SchoolMark c={c} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <StatusPill status={c.status} label={statusText} />
              {c.urgent && <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30">{t.urgent}</span>}
              <span className="inline-flex items-center gap-0.5 font-mono text-xs text-slate-500 dark:text-gray-400">
                {c.reference}
                <Tip label={t.copyRef}>
                  <button type="button" onClick={() => void copyRef()} aria-label={t.copyRef} className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-gray-800">
                    <Copy className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </Tip>
              </span>
            </div>
            <h1 className="mt-1 line-clamp-2 break-words text-xl font-semibold tracking-tight sm:text-2xl">{c.subject}</h1>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-gray-400 sm:truncate">
              {c.handledBy === "AMASHURI" ? t.amashuriSupport : c.school.name} · {t.sent(when(c.createdAt))}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Tip label={t.refreshTip} align="end">
              <button type="button" className={btn.icon} aria-label={t.refreshTip} disabled={refreshing} onClick={refresh}>
                {refreshing ? <Spin /> : <RefreshCw className="h-4 w-4" aria-hidden />}
              </button>
            </Tip>
            <Tip label={t.leave} align="end">
              <button type="button" onClick={onLeave} aria-label={t.leave} className={cx(btn.icon, "sm:w-auto sm:gap-1.5 sm:px-3 sm:text-sm sm:font-semibold")}>
                <LogOut className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">{t.signOut}</span>
              </button>
            </Tip>
          </div>
        </div>
        {/* Progress: four steps with their names, the current one stronger. */}
        <ol className="mt-5 grid grid-cols-4 gap-2 sm:ml-[60px]" aria-label={t.progress}>
          {t.progressSteps.map((p, i) => {
            const done = i < stage || (i === stage && stage === 3);
            const now = i === stage;
            return (
              <li key={p} aria-current={now ? "step" : undefined} className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                      done ? "bg-blue-600 text-white" : now ? "bg-blue-600 text-white ring-4 ring-blue-100 dark:ring-blue-500/20" : "bg-slate-100 text-slate-500 dark:bg-gray-800 dark:text-gray-400",
                    )}
                  >
                    {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
                  </span>
                  {i < 3 && <span className={cx("h-0.5 min-w-0 flex-1 rounded-full", i < stage ? "bg-blue-600" : "bg-slate-200 dark:bg-gray-700")} />}
                </div>
                <p className={cx("mt-1.5 truncate text-xs", now ? "font-semibold text-blue-700 dark:text-blue-300" : "text-slate-500 dark:text-gray-400")}>
                  {now && ended ? t.status.CLOSED : p}
                </p>
              </li>
            );
          })}
        </ol>
      </header>

      {/* Body: details on the left, the conversation on the right (one column on phones). */}
      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-4 px-4 py-5 sm:px-6 lg:min-h-0 lg:overflow-y-auto lg:border-r lg:border-slate-100 lg:px-8 lg:dark:border-gray-800">
          <p
            role="status"
            className={cx(
              "flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-medium",
              c.status === "AWAITING_PARENT"
                ? "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100"
                : c.status === "RESOLVED"
                  ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-100"
                  : ended
                    ? "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200"
                    : "bg-blue-50 text-blue-900 dark:bg-blue-500/10 dark:text-blue-100",
            )}
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{banner}</span>
          </p>

          <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-800 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{t.yourConcern}</h2>
            <dl className="mt-3 divide-y divide-slate-100 dark:divide-gray-800">
              {detail(t.schoolLabel, c.school.name)}
              {detail(t.topicLabel, topic)}
              {!!c.students?.length &&
                detail(
                  t.childrenLabel,
                  <ul className="-my-0.5 flex flex-wrap gap-1.5">
                    {c.students.map((n, k) => (
                      <li key={n} className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-sm font-medium text-slate-800 dark:bg-gray-800 dark:text-gray-100">
                        <UserRound className="h-3.5 w-3.5 text-slate-500 dark:text-gray-400" aria-hidden />
                        {n}
                        {c.grades?.[k] && <span className="font-normal text-slate-500 dark:text-gray-400">· {c.grades[k]}</span>}
                      </li>
                    ))}
                  </ul>,
                )}
              {detail(t.sentLabel, when(c.createdAt))}
              {detail(t.reference, <span className="font-mono">{c.reference}</span>)}
            </dl>
            {!!c.description && (
              <div className="mt-4 border-t border-slate-100 pt-4 dark:border-gray-800">
                <p className="mb-1.5 text-xs font-medium text-slate-500 dark:text-gray-400">{t.whatShort}</p>
                <Description key={c.reference} text={c.description} />
              </div>
            )}
            {!!c.proposedSolution && (
              <div className="mt-4 rounded-2xl bg-blue-50 p-4 dark:bg-blue-500/10">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-blue-900 dark:text-blue-100">
                  <Lightbulb className="h-3.5 w-3.5" aria-hidden /> {t.solutionLabel}
                </p>
                <p className="whitespace-pre-line break-words text-sm text-blue-950 dark:text-blue-50">{c.proposedSolution}</p>
              </div>
            )}
          </div>

          {c.resolution && (
            <div className="rounded-2xl bg-emerald-50 p-4 dark:bg-emerald-500/10 sm:p-5">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-emerald-900 dark:text-emerald-100">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> {t.resolution}
              </h2>
              <p className="mt-1.5 whitespace-pre-line break-words text-sm text-emerald-900 dark:text-emerald-100">{c.resolution}</p>
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-col border-t border-slate-100 dark:border-gray-800 lg:border-t-0">
          <div className="flex items-center justify-between px-4 pt-5 sm:px-6 lg:px-8">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <MessagesSquare className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden /> {t.conversation}
              {messages > 0 && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-gray-800 dark:text-gray-300">{messages}</span>}
            </h2>
          </div>
          <div className="min-h-[12rem] flex-1 px-4 py-4 sm:px-6 lg:min-h-0 lg:overflow-y-auto lg:px-8" aria-live="polite">
            {/* Like a chat: the newest message sits just above the reply box, the space is above. */}
            <div className="flex min-h-full flex-col justify-end">
            {c.events.length > 0 && (
              <ol className="space-y-3">
                <AnimatePresence initial={false}>
                  {c.events.map((e) => {
                    const mine = e.actor ? e.actor === "PARENT" : e.by === "You";
                    const by = mine ? t.you : e.actor === "SYSTEM" ? t.amashuri : e.actor === "PLATFORM" ? t.amashuriSupport : e.by;
                    const label = (e.statusCode && t.status[e.statusCode]) || e.status;
                    const body = systemText(t, e.text);
                    const isStatus = e.kind === "STATUS" || e.kind === "RECEIVED";
                    if (isStatus || !e.text)
                      return (
                        <motion.li key={e.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 py-1 text-center text-xs text-slate-500 dark:text-gray-400">
                          <span className="h-px flex-1 bg-slate-200 dark:bg-gray-800" />
                          <span className="max-w-[80%]">
                            <span className="font-semibold text-slate-700 dark:text-gray-200">{label ?? t.update}</span> · {when(e.at)}
                            {body && e.text !== `${e.status}.` && <span className="mt-0.5 block">{body}</span>}
                          </span>
                          <span className="h-px flex-1 bg-slate-200 dark:bg-gray-800" />
                        </motion.li>
                      );
                    return (
                      <motion.li key={e.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={cx("flex items-end gap-2", mine ? "justify-end" : "justify-start")}>
                        {!mine && <SchoolMark c={c} size="h-7 w-7" />}
                        <div className={cx("max-w-[85%] rounded-3xl px-4 py-2.5 text-sm sm:max-w-[75%]", mine ? "rounded-br-md bg-blue-600 text-white" : "rounded-bl-md bg-slate-100 text-slate-900 dark:bg-gray-800 dark:text-gray-100")}>
                          <p className={cx("text-xs font-semibold", mine ? "text-blue-100" : "text-slate-500 dark:text-gray-400")}>
                            {by} · <time dateTime={e.at}>{when(e.at)}</time>
                          </p>
                          {body && <p className="mt-0.5 whitespace-pre-line break-words">{body}</p>}
                        </div>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ol>
            )}
            {messages === 0 && (
              <div className="mt-4 flex items-start gap-3 rounded-2xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-gray-800/60 dark:text-gray-300">
                <MessagesSquare className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden />
                {t.noMessages}
              </div>
            )}
            <div ref={listEnd} />
            </div>
          </div>
          {c.canReply ? (
            <div className="border-t border-slate-100 px-4 py-4 dark:border-gray-800 sm:px-6 lg:px-8">
              <Field label={c.status === "RESOLVED" ? t.reopenLabel : t.yourReply} error={error} counter={<Counter value={text} min={2} max={2000} />}>
                {(id, d) => (
                  <textarea
                    id={id}
                    aria-describedby={d}
                    aria-invalid={!!error}
                    rows={2}
                    value={text}
                    onChange={(e) => (setText(e.target.value), setError(null))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !sending) {
                        e.preventDefault();
                        void reply();
                      }
                    }}
                    placeholder={t.replyPh}
                    className={cx(input(error), "max-h-48 resize-y")}
                  />
                )}
              </Field>
              <div className="mt-2 flex items-center justify-between gap-3">
                <span className="hidden text-xs text-slate-400 dark:text-gray-500 sm:inline">{t.sendHint}</span>
                <button type="button" className={cx(btn.primary, "ml-auto")} onClick={() => void reply()} disabled={sending || !text.trim()}>
                  {sending ? <Spin /> : <Send className="h-4 w-4" aria-hidden />} {c.status === "RESOLVED" ? t.reopenSend : t.sendReply}
                </button>
              </div>
            </div>
          ) : (
            <div className="border-t border-slate-100 px-4 py-4 text-sm text-slate-500 dark:border-gray-800 dark:text-gray-400 sm:px-6 lg:px-8">
              {t.closedNoReply}{" "}
              <Link to="/parents" className="font-semibold text-blue-700 underline-offset-4 hover:underline dark:text-blue-300">
                {t.raiseNew}
              </Link>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

/** amashuri.com/p/<token>: the short link in e-mails and SMS. */
export const ShortLinkPage: React.FC = () => (
  <DeskLangProvider>
    <ShortLinkView />
  </DeskLangProvider>
);

const ShortLinkView: React.FC = () => {
  const { t } = useDeskText();
  const { token } = useParams();
  const nav = useNavigate();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    publicDesk
      .link(token ?? "")
      .then((r) => !gone && nav(`/parents/track?ref=${encodeURIComponent(r.reference)}`, { replace: true }))
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, [token, nav]);
  return (
    <PublicFrame>
      <StepCard title={failed ? t.linkExpired : t.openingShort}>
        {failed ? (
          <Link to="/parents/track" className={btn.primary}>
            {t.trackWithRef}
          </Link>
        ) : (
          <div role="status" className="flex items-center gap-2 text-sm text-slate-600">
            <Spin /> {t.oneMoment}
          </div>
        )}
      </StepCard>
    </PublicFrame>
  );
};

export default TrackPage;
