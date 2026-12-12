/**
 * amashuri.com/parents/track: reference + access code -> every case of that submission,
 * its progress, the school's replies, and a box to answer (or reopen within 14 days).
 * amashuri.com/p/<token> (the SMS/e-mail short link) lands here with the reference filled in.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Check, KeyRound, LogOut, Mail, RefreshCw, Send, School } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { DeskError, publicDesk, type ParentCaseView } from "../../../api/parentDesk";
import { checkEmail } from "./rules";
import { Counter, Field, PublicFrame, Spin, StepCard, btn, cx, input } from "./ui";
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
  const [unlocked, setUnlocked] = useState<{ reference: string; code: string } | null>(() => {
    try {
      const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
      return s && (!params.get("ref") || s.reference === normRef(params.get("ref")!)) ? s : null;
    } catch {
      return null;
    }
  });
  const [cases, setCases] = useState<ParentCaseView[] | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ reference?: string; code?: string }>({});
  const [forgot, setForgot] = useState(false);

  const open = async (ref: string, c: string, quiet = false) => {
    setBusy(true);
    try {
      const out = await publicDesk.track(ref, c);
      setCases(out.cases);
      setUnlocked({ reference: ref, code: c });
      try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({ reference: ref, code: c }));
      } catch {
        /* private mode */
      }
      const i = out.cases.findIndex((x) => x.reference === ref);
      setActive(i >= 0 ? i : 0);
      if (!quiet) showToast(t.casesOpened(out.cases.length), "success");
    } catch (e) {
      const err = e as DeskError;
      setUnlocked(null);
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        /* private mode */
      }
      const msg = errorText(t, err, t.errors.NOT_FOUND);
      if (err.code === "NOT_FOUND") setErrors({ code: msg });
      showToast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (unlocked && !cases) void open(unlocked.reference, unlocked.code, true);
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

  const leave = () => {
    setCases(null);
    setUnlocked(null);
    setCode("");
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      /* private mode */
    }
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
      <PublicFrame rail={rail}>
        <CasesView cases={cases} active={active} setActive={setActive} unlocked={unlocked} onChange={setCases} onLeave={leave} onRefresh={() => open(unlocked.reference, unlocked.code, true).then(() => showToast(t.updated, "success"))} />
      </PublicFrame>
    );

  return (
    <PublicFrame rail={rail}>
      <StepCard title={forgot ? t.forgotTitle : t.trackTitle} kicker={t.desk}>
        <div className="mx-auto w-full max-w-md pt-2 lg:pt-8">
          {busy && unlocked ? (
            <div role="status" className="flex items-center gap-2 text-sm text-slate-600">
              <Spin /> {t.opening}
            </div>
          ) : forgot ? (
            <ForgotCode reference={reference} onBack={() => setForgot(false)} />
          ) : (
            <form onSubmit={submit} noValidate className="space-y-5">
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
              <Field label={t.accessCode} error={errors.code} ok={/^\d{6}$/.test(code)}>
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
        maxLength={6}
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

const CasesView: React.FC<{
  cases: ParentCaseView[];
  active: number;
  setActive: (i: number) => void;
  unlocked: { reference: string; code: string };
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
  const events = useMemo(() => [...c.events].reverse(), [c.events]);
  useEffect(() => (setText(""), setError(null)), [active]);

  const reply = async () => {
    const body = text.trim();
    if (body.length < 2) return setError(t.writeReply);
    if (body.length > 2000) return setError(t.rules.atMost(2000));
    setSending(true);
    try {
      const out = await publicDesk.reply(unlocked.reference, unlocked.code, c.reference, body);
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

  return (
    <StepCard
      title={c.subject}
      kicker={`${c.reference} · ${(c.categoryKey && t.categories[c.categoryKey]) || c.category}`}
      aside={
        <div className="flex shrink-0 gap-1">
          <button type="button" className={btn.icon} aria-label={t.refresh} disabled={refreshing} onClick={() => (setRefreshing(true), void onRefresh().finally(() => setRefreshing(false)))}>
            {refreshing ? <Spin /> : <RefreshCw className="h-4 w-4" aria-hidden />}
          </button>
          <button type="button" className={btn.icon} aria-label={t.leave} onClick={onLeave}>
            <LogOut className="h-4 w-4" aria-hidden />
          </button>
        </div>
      }
    >
      <div className="grid gap-6 lg:h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="space-y-4">
          {cases.length > 1 && (
            <div role="tablist" aria-label={t.yourCases} className="flex flex-wrap gap-2">
              {cases.map((x, i) => (
                <button
                  key={x.reference}
                  role="tab"
                  aria-selected={i === active}
                  onClick={() => setActive(i)}
                  className={cx(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                    i === active ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 text-slate-700 hover:border-blue-300 dark:border-gray-700 dark:text-gray-200",
                  )}
                >
                  <School className="h-3.5 w-3.5" aria-hidden /> {x.school.name}
                  {x.status === "AWAITING_PARENT" && <span className={cx("h-2 w-2 rounded-full", i === active ? "bg-white" : "bg-blue-600")} aria-label={t.needsReply} />}
                </button>
              ))}
            </div>
          )}
          <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
            <div className="flex items-center gap-3">
              {c.school.logoUrl ? <img src={c.school.logoUrl} alt="" className="h-10 w-10 rounded-full border border-slate-100 bg-white object-contain p-0.5" /> : <School className="h-6 w-6 text-blue-600" aria-hidden />}
              <div>
                <p className="font-semibold">{c.handledBy === "AMASHURI" ? t.amashuriSupport : c.school.name}</p>
                <p className="text-xs text-slate-500 dark:text-gray-400">{t.sent(when(c.createdAt))}</p>
              </div>
            </div>
            <ol className="mt-5 grid grid-cols-4 gap-1" aria-label={t.progress}>
              {t.progressSteps.map((p, i) => (
                <li key={p} className="text-center">
                  <div className={cx("h-1.5 rounded-full", i <= stage ? "bg-blue-600" : "bg-slate-200 dark:bg-gray-700")} />
                  <p className={cx("mt-1.5 text-[11px] font-medium", i === stage ? "text-blue-700 dark:text-blue-300" : "text-slate-500 dark:text-gray-400")}>{i === stage && (c.status === "CLOSED" || c.status === "REJECTED") ? t.status.CLOSED : p}</p>
                </li>
              ))}
            </ol>
            <p className={cx("mt-4 rounded-xl px-3 py-2 text-sm font-medium", c.status === "AWAITING_PARENT" ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-900 dark:bg-blue-500/10 dark:text-blue-100")}>
              {c.status === "AWAITING_PARENT"
                ? t.waitingYou
                : c.status === "RESOLVED"
                  ? t.resolved(c.reopenUntil ? whenIn(lang, c.reopenUntil, { day: "numeric", month: "short" }) : null)
                  : c.status === "CLOSED" || c.status === "REJECTED"
                    ? t.isClosed
                    : c.answered
                      ? t.working
                      : c.dueAt
                        ? t.dueBy(when(c.dueAt))
                        : t.soonReply}
            </p>
            {c.resolution && (
              <div className="mt-3 text-sm">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t.resolution}</p>
                <p className="mt-1 whitespace-pre-line">{c.resolution}</p>
              </div>
            )}
          </div>
          {c.canReply && (
            <div>
              <Field label={c.status === "RESOLVED" ? t.reopenLabel : t.yourReply} error={error} counter={<Counter value={text} min={2} max={2000} />}>
                {(id, d) => (
                  <textarea
                    id={id}
                    aria-describedby={d}
                    aria-invalid={!!error}
                    rows={3}
                    value={text}
                    onChange={(e) => (setText(e.target.value), setError(null))}
                    placeholder={t.replyPh}
                    className={cx(input(error), "resize-y")}
                  />
                )}
              </Field>
              <div className="mt-2 flex justify-end">
                <button type="button" className={btn.primary} onClick={() => void reply()} disabled={sending || !text.trim()}>
                  {sending ? <Spin /> : <Send className="h-4 w-4" aria-hidden />} {c.status === "RESOLVED" ? t.reopenSend : t.sendReply}
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="min-h-0 lg:overflow-y-auto lg:pr-1">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{t.messages}</p>
          <ol className="space-y-3">
            <AnimatePresence initial={false}>
              {events.map((e) => {
                const mine = e.actor ? e.actor === "PARENT" : e.by === "You";
                const by = mine ? t.you : e.actor === "SYSTEM" ? t.amashuri : e.actor === "PLATFORM" ? t.amashuriSupport : e.by;
                const label = (e.statusCode && t.status[e.statusCode]) || e.status;
                const body = systemText(t, e.text);
                const isStatus = e.kind === "STATUS" || e.kind === "RECEIVED";
                if (isStatus || !e.text)
                  return (
                    <motion.li key={e.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 text-center text-xs text-slate-500 dark:text-gray-400">
                      <span className="h-px flex-1 bg-slate-200 dark:bg-gray-700" />
                      <span>
                        <span className="font-semibold">{label ?? t.update}</span> · {when(e.at)}
                        {body && e.text !== `${e.status}.` && <span className="block">{body}</span>}
                      </span>
                      <span className="h-px flex-1 bg-slate-200 dark:bg-gray-700" />
                    </motion.li>
                  );
                return (
                  <motion.li key={e.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={cx("flex", mine ? "justify-end" : "justify-start")}>
                    <div className={cx("max-w-[85%] rounded-2xl px-4 py-2.5 text-sm", mine ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-900 dark:bg-gray-800 dark:text-gray-100")}>
                      <p className={cx("text-xs font-semibold", mine ? "text-blue-100" : "text-slate-500 dark:text-gray-400")}>
                        {by} · {when(e.at)}
                      </p>
                      {body && <p className="mt-0.5 whitespace-pre-line">{body}</p>}
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ol>
        </div>
      </div>
    </StepCard>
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
