/**
 * amashuri.com/parents: "Raise a concern" (PARENT_HELP_DESK_PLAN.md §3, §7.1).
 *
 * Five short steps -- Schools, You, Children, Concern, Send -- each sized to fit one desktop
 * screen (grid layout, no page scroll); on phones the steps stack and the buttons stay at the
 * bottom. Every field is checked as it is typed with the server's own rules (rules.ts); the
 * draft survives a reload (sessionStorage, never the consent or the captcha).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bus,
  AlertCircle,
  Check,
  ClipboardCheck,
  HelpCircle,
  Mail,
  MessageCircle,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Scale,
  School,
  Search,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserRound,
  Wallet,
  type LucideIcon,
  GraduationCap,
} from "lucide-react";
import type { CountryCode } from "libphonenumber-js/mobile";
import { useReducedMotionPref } from "../../../design/motion";
import { useToast } from "../../../contexts/ToastContext";
import Captcha from "../../tenantMgmt/register/Captcha";
import { DeskError, publicDesk, type ContactPref, type DeskConfig, type DeskGrade, type DeskSchool, type Relationship, type Submitted, type SubmissionBody } from "../../../api/parentDesk";
import { checkDescription, checkSolution, checkEmail, checkName, checkPhone, checkSubject, cleanLine, DEFAULT_LIMITS, e164Of, emailSuggestion, expectedDigits, formatPhone, guessCountry, countryOptions, internationalPhone, nationalDigits, phoneComplete } from "./rules";
import { DeskLangProvider, errorText, useDeskText, type DeskText } from "./i18n";
import LanguagePrompt from "./LanguagePrompt";
import PhoneField from "./PhoneField";
import DoneView from "./DoneView";
import Sheet from "./Sheet";
import CategorySelect from "./CategorySelect";
import { Counter, Field, Pills, PublicFrame, Spin, StepCard, btn, cx, input, passStore } from "./ui";

type StepKey = "schools" | "you" | "children" | "concern" | "send";
const STEPS: Array<{ key: StepKey }> = [{ key: "schools" }, { key: "you" }, { key: "children" }, { key: "concern" }, { key: "send" }];

export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  teaching: BookOpen,
  marks: ClipboardCheck,
  fees: Wallet,
  discipline: Scale,
  safety: ShieldAlert,
  staff: UserRound,
  facilities: Bus,
  communication: MessageSquare,
  app: Smartphone,
  other: HelpCircle,
};

const CONTACT_ICON: Record<ContactPref, LucideIcon> = { CALL: Phone, WHATSAPP: MessageCircle, EMAIL: Mail, SMS: MessageSquare };

interface Draft {
  schools: string[];
  parentName: string;
  relationship: Relationship | "";
  phoneCountry: CountryCode;
  phone: string;
  email: string;
  contactPref: ContactPref;
  students: Array<{ name: string; school: string; gradeId?: number | null; gradeLabel?: string | null }>;
  category: string;
  subject: string;
  description: string;
  proposedSolution: string;
  /** More concerns: same parent and children (owner 2026-12-13). */
  moreConcerns: ConcernDraft[];
}

interface ConcernDraft {
  category: string;
  subject: string;
  description: string;
  proposedSolution: string;
}

const DRAFT_KEY = "amashuri.parentDesk.draft";
const emptyDraft = (): Draft => ({
  schools: [],
  parentName: "",
  relationship: "",
  phoneCountry: guessCountry(),
  phone: "",
  email: "",
  contactPref: "CALL",
  students: [],
  category: "",
  subject: "",
  description: "",
  proposedSolution: "",
  moreConcerns: [],
});
const loadDraft = (): Draft => {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (raw) {
      const d: Draft = { ...emptyDraft(), ...JSON.parse(raw) };
      d.students = (d.students ?? []).filter((s) => cleanLine(s?.name ?? ""));
      // Older drafts kept "0788 123 456": keep only what follows the code.
      return { ...d, phone: d.phone && !d.phone.trim().startsWith("+") ? formatPhone(d.phone, d.phoneCountry) : d.phone };
    }
  } catch {
    /* private mode */
  }
  return emptyDraft();
};

/** Which step owns a field the server rejected. */
const stepOfField = (f: string): StepKey =>
  f === "schools" ? "schools" : f.startsWith("students") ? "children" : ["category", "subject", "description", "proposedSolution"].includes(f) ? "concern" : f === "consent" || f.startsWith("moreConcerns") ? "send" : "you";

function errorsOf(step: StepKey, d: Draft, cfg: DeskConfig | null, t: DeskText, countryName: string): Record<string, string> {
  const l = cfg?.limits ?? DEFAULT_LIMITS;
  const m = t.rules;
  const e: Record<string, string> = {};
  if (step === "schools") {
    if (!d.schools.length) e.schools = t.pickSchool;
    else if (d.schools.length > l.maxSchools) e.schools = t.maxSchools(l.maxSchools);
  }
  if (step === "you") {
    const n = checkName(d.parentName, l.nameMin, l.nameMax, true, m);
    if (n) e.parentName = n;
    if (!d.relationship) e.relationship = t.pickRelation;
    const p = checkPhone(d.phone, d.phoneCountry, m, countryName).error;
    if (p) e.phone = p;
    const em = checkEmail(d.email, m);
    if (em) e.email = em;
    if (d.contactPref === "SMS" && !cfg?.smsAvailable) e.contactPref = t.smsSoon;
  }
  if (step === "children") {
    if (!d.students.length) e.students = t.oneChild;
    const seen = new Set<string>();
    d.students.forEach((s, i) => {
      const n = checkName(s.name, l.studentNameMin, l.studentNameMax, false, m);
      const school = d.schools.length === 1 ? d.schools[0] : s.school;
      if (n) e[`students.${i}.name`] = n;
      else if (!d.schools.includes(school)) e[`students.${i}.school`] = t.pickChildSchool;
      const k = `${school}|${cleanLine(s.name).toLowerCase()}`;
      if (!n && seen.has(k)) e[`students.${i}.name`] = t.childTwice;
      seen.add(k);
    });
    if (!Object.keys(e).length && d.schools.length > 1) {
      const missing = d.schools.filter((sc) => !d.students.some((s) => s.school === sc));
      if (missing.length) e.students = t.everySchool;
    }
  }
  if (step === "concern") {
    if (!d.category) e.category = t.pickCategory;
    const s = checkSubject(d.subject, l, m);
    if (s) e.subject = s;
    const ds = checkDescription(d.description, l, m);
    if (ds) e.description = ds;
    const ps = checkSolution(d.proposedSolution ?? "", l, m);
    if (ps) e.proposedSolution = ps;
  }
  return e;
}

// ---------------------------------------------------------------------------

const ParentDeskPage: React.FC = () => (
  <DeskLangProvider>
    <ParentDeskForm />
    <LanguagePrompt />
  </DeskLangProvider>
);

const ParentDeskForm: React.FC = () => {
  const { t, lang } = useDeskText();
  const { slug } = useParams();
  const [params] = useSearchParams();
  const { showToast } = useToast();
  const reduced = useReducedMotionPref();

  const [schools, setSchools] = useState<DeskSchool[] | null>(null);
  const [cfg, setCfg] = useState<DeskConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [step, setStep] = useState<StepKey>("schools");
  const [dir, setDir] = useState(1);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Partial<Record<StepKey, boolean>>>({});
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Submitted | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [s, c] = await Promise.all([publicDesk.schools(), publicDesk.config()]);
      setSchools(s);
      setCfg(c);
    } catch (e: any) {
      setLoadError(errorText(t, e, t.loadFail));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => void load(), [load]);

  // A school's own link (/parents/<slug> or ?school=) starts with that school picked.
  useEffect(() => {
    const wanted = (slug || params.get("school") || "").toLowerCase();
    if (!wanted || !schools) return;
    if (schools.some((s) => s.slug === wanted))
      setDraft((d) => (d.schools.includes(wanted) ? d : { ...d, schools: [...d.schools, wanted] }));
  }, [slug, params, schools]);

  // Drop picked schools that are no longer open.
  useEffect(() => {
    if (!schools) return;
    setDraft((d) => {
      const ok = d.schools.filter((s) => schools.some((x) => x.slug === s));
      return ok.length === d.schools.length ? d : { ...d, schools: ok };
    });
  }, [schools]);

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* private mode */
    }
  }, [draft]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setServerErrors((e) => {
      if (!(k in e)) return e;
      const { [k as string]: _, ...rest } = e;
      return rest;
    });
  };
  const touch = (k: string) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  const idx = STEPS.findIndex((s) => s.key === step);
  const countryName = useMemo(() => countryOptions(lang).find((c) => c.code === draft.phoneCountry)?.name ?? draft.phoneCountry, [lang, draft.phoneCountry]);
  const errorsAt = useCallback((k: StepKey) => errorsOf(k, draft, cfg, t, countryName), [draft, cfg, t, countryName]);
  const liveErrors = useMemo(() => errorsAt(step), [errorsAt, step]);
  // The phone is judged as soon as it has all its digits, before the field is left.
  const shown = (k: string) => showAll[step] || touched[k] || (k === "phone" && phoneComplete(draft.phone, draft.phoneCountry));
  const errorFor = (k: string) => serverErrors[k] || (shown(k) && liveErrors[k]) || null;
  const okFor = (k: string) => !liveErrors[k] && !serverErrors[k];
  const completed = (k: StepKey) => STEPS.findIndex((s) => s.key === k) < idx && !Object.keys(errorsAt(k)).length;

  const go = (to: StepKey) => {
    const n = STEPS.findIndex((s) => s.key === to);
    setDir(n > idx ? 1 : -1);
    setStep(to);
    bodyRef.current?.scrollTo?.({ top: 0 });
  };

  const focusFirstError = () =>
    window.setTimeout(() => {
      const el = bodyRef.current?.querySelector<HTMLElement>("[aria-invalid='true'], [data-invalid='true']");
      el?.focus();
      el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }, 60);

  const next = () => {
    if (Object.keys(liveErrors).length) {
      setShowAll((s) => ({ ...s, [step]: true }));
      focusFirstError();
      return;
    }
    go(STEPS[idx + 1].key);
  };

  const send = async () => {
    // Every step again: the draft may have been restored from an older visit.
    for (const s of STEPS.slice(0, -1)) {
      if (Object.keys(errorsAt(s.key)).length) {
        setShowAll((x) => ({ ...x, [s.key]: true }));
        go(s.key);
        showToast(t.checkFirst, "error");
        focusFirstError();
        return;
      }
    }
    if (!consent) {
      setShowAll((x) => ({ ...x, send: true }));
      setServerErrors((e) => ({ ...e, consent: t.consentNeeded }));
      focusFirstError();
      return;
    }
    if (cfg?.captcha.provider && !captchaToken) {
      showToast(t.captchaFirst, "error");
      return;
    }
    setSending(true);
    try {
      const body: SubmissionBody = {
        ...draft,
        phone: e164Of(draft.phone, draft.phoneCountry),
        language: lang,
        students: draft.students.map((s) => ({ name: cleanLine(s.name), school: draft.schools.length === 1 ? draft.schools[0] : s.school, gradeId: s.gradeId ?? null })),
        consent: true,
        captchaToken: captchaToken ?? undefined,
        website: honeypot || undefined,
      };
      const out = await publicDesk.submit(body);
      passStore.set(out.pass);
      setDone(out);
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        /* private mode */
      }
      showToast(out.cases.length > 1 ? t.sentMany(out.cases.length) : t.sentOne, "success");
    } catch (e) {
      const err = e as DeskError;
      if (err.fields && Object.keys(err.fields).length) {
        setServerErrors(err.fields);
        const first = STEPS.find((s) => Object.keys(err.fields).some((f) => stepOfField(f) === s.key));
        if (first) {
          setShowAll((x) => ({ ...x, [first.key]: true }));
          go(first.key);
          focusFirstError();
        }
      }
      showToast(errorText(t, err, t.sendFailed), "error");
    } finally {
      setSending(false);
    }
  };

  const picked = (schools ?? []).filter((s) => draft.schools.includes(s.slug));

  // ---- states before the form ---------------------------------------------------------
  if (done)
    return (
      <PublicFrame rail={<RailDone urgent={done.cases.some((c) => c.priority === "URGENT")} />}>
        <DoneView result={done} onAnother={() => (setDone(null), setDraft(emptyDraft()), setStep("schools"), setConsent(false), setTouched({}), setShowAll({}))} />
      </PublicFrame>
    );

  const rail = (
    <nav aria-label={t.stepsNav} className="flex h-full flex-col">
      <h2 className="text-2xl font-semibold leading-tight">{t.railTitle}</h2>
      <p className="mt-2 text-sm text-slate-500 dark:text-gray-400">{t.railBlurb}</p>
      <ol className="mt-8 space-y-1">
        {STEPS.map((s, i) => {
          const isNow = s.key === step;
          const isDone = completed(s.key);
          const reachable = i <= idx;
          return (
            <li key={s.key}>
              <button
                type="button"
                disabled={!reachable}
                onClick={() => reachable && go(s.key)}
                aria-current={isNow ? "step" : undefined}
                className={cx(
                  "flex w-full items-center gap-3 rounded-full px-2 py-1.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isNow ? "bg-blue-50 dark:bg-blue-500/10" : reachable ? "hover:bg-slate-50 dark:hover:bg-gray-800" : "cursor-default opacity-60",
                )}
              >
                <span className={cx("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold", isDone || isNow ? "bg-blue-600 text-white" : "border border-slate-300 text-slate-500 dark:border-gray-600 dark:text-gray-400")}>
                  {isDone ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden /> : i + 1}
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-semibold">{t.steps[s.key].label}</span>
                  <span className="block text-xs text-slate-500 dark:text-gray-400">{t.steps[s.key].blurb}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {picked.length > 0 && (
        <div className="mt-auto pt-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{t.writingTo}</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {picked.map((s) => (
              <li key={s.slug} className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">
                {s.name}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Link to="/parents/track" className="mt-6 inline-flex items-center gap-1.5 self-start rounded-full text-sm font-semibold text-blue-700 underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300">
        <Search className="h-4 w-4" aria-hidden /> {t.trackSent}
      </Link>
    </nav>
  );

  const top = (
    <div className="mt-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-blue-700 dark:text-blue-300">
          {t.stepOf(idx + 1, STEPS.length)} · {t.steps[STEPS[idx].key].label}
        </span>
        <Link to="/parents/track" className="font-medium text-slate-500 hover:text-blue-700 dark:text-gray-400">
          {t.trackShort}
        </Link>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-gray-800" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={idx + 1} aria-label={t.progress}>
        <motion.div className="h-full rounded-full bg-blue-600" animate={{ width: `${((idx + 1) / STEPS.length) * 100}%` }} transition={{ duration: 0.3 }} />
      </div>
    </div>
  );

  if (loadError)
    return (
      <PublicFrame rail={rail} top={top}>
        <StepCard title={t.loadFailTitle}>
          <p className="text-sm text-slate-600 dark:text-gray-300">{loadError}</p>
          <button type="button" className={cx(btn.primary, "mt-4")} onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" aria-hidden /> {t.tryAgain}
          </button>
        </StepCard>
      </PublicFrame>
    );

  if (!schools || !cfg)
    return (
      <PublicFrame rail={rail} top={top}>
        <StepCard title={t.steps.schools.title} kicker={t.stepOf(1, STEPS.length)}>
          <div role="status" aria-busy="true" aria-label={t.loadingSchools} className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-gray-800 dark:border-gray-700">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-slate-100 dark:bg-gray-800" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 w-2/3 animate-pulse rounded-full bg-slate-100 dark:bg-gray-800" />
                  <div className="h-3 w-1/4 animate-pulse rounded-full bg-slate-100 dark:bg-gray-800" />
                </div>
              </div>
            ))}
          </div>
        </StepCard>
      </PublicFrame>
    );

  const l = cfg.limits;
  const last = idx === STEPS.length - 1;
  const footer = (
    <>
      {idx > 0 ? (
        <button type="button" className={btn.ghost} onClick={() => go(STEPS[idx - 1].key)}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> {t.back}
        </button>
      ) : null}
      {last ? (
        <button type="button" className={cx(btn.primary, "ml-auto")} onClick={() => void send()} disabled={sending}>
          {sending ? <Spin /> : <Send className="h-4 w-4" aria-hidden />}
          {sending ? t.sending : draft.schools.length > 1 ? t.sendTo(draft.schools.length) : t.send}
        </button>
      ) : (
        <button type="button" className={cx(btn.primary, "ml-auto")} onClick={next}>
          {t.next} <ArrowRight className="h-4 w-4" aria-hidden />
        </button>
      )}
    </>
  );

  return (
    <PublicFrame rail={rail} top={top}>
      <StepCard title={t.steps[step].title} kicker={t.stepOf(idx + 1, STEPS.length)} footer={footer} bodyRef={bodyRef}>
        {/* Bots fill every field; people never see this one. */}
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
          className="absolute -left-[9999px] h-px w-px opacity-0"
        />
        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <motion.div
            className="w-full"
            key={step}
            custom={dir}
            initial={reduced ? false : { opacity: 0, x: 16 * dir }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 * dir }}
            transition={{ duration: 0.18 }}
          >
            {step === "schools" && <StepSchools schools={schools} draft={draft} set={set} error={errorFor("schools")} max={l.maxSchools} />}
            {step === "you" && (
              <StepYou draft={draft} set={set} touch={touch} errorFor={errorFor} okFor={okFor} cfg={cfg} countryName={countryName} onSwitched={(c) => showToast(t.countrySet(countryOptions(lang).find((x) => x.code === c)?.name ?? c), "info")} />
            )}
            {step === "children" && <StepChildren draft={draft} set={set} touch={touch} errorFor={errorFor} okFor={okFor} picked={picked} max={l.maxStudents} nameMin={l.studentNameMin} nameMax={l.studentNameMax} />}
            {step === "concern" && <StepConcern draft={draft} set={set} touch={touch} errorFor={errorFor} okFor={okFor} cfg={cfg} />}
            {step === "send" && (
              <StepSend
                draft={draft}
                set={set}
                errorFor={errorFor}
                clearError={(k) => setServerErrors((e) => Object.fromEntries(Object.entries(e).filter(([f]) => !f.startsWith(k))))}
                picked={picked}
                cfg={cfg}
                consent={consent}
                setConsent={(v) => (setConsent(v), setServerErrors(({ consent: _c, ...rest }) => rest))}
                consentError={errorFor("consent")}
                onCaptcha={setCaptchaToken}
                edit={go}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </StepCard>
    </PublicFrame>
  );
};

const RailDone: React.FC<{ urgent: boolean }> = ({ urgent }) => {
  const { t } = useDeskText();
  const steps = [t.after1, urgent ? t.after2Urgent : t.after2, t.after3];
  return (
    <div>
      <h2 className="text-2xl font-semibold leading-tight">{t.doneRail}</h2>
      <p className="mt-2 text-sm text-slate-500 dark:text-gray-400">{t.doneRailBlurb}</p>
      <p className="mt-8 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{t.whatNext}</p>
      <ol className="mt-3 space-y-3">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3 text-sm text-slate-700 dark:text-gray-200">
            <span className={cx("grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold", i === 0 ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300")}>
              {i === 0 ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
            </span>
            <span className="pt-0.5">{s}</span>
          </li>
        ))}
      </ol>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

type SetFn = <K extends keyof Draft>(k: K, v: Draft[K]) => void;
interface StepProps {
  draft: Draft;
  set: SetFn;
  touch: (k: string) => void;
  errorFor: (k: string) => string | null;
  okFor: (k: string) => boolean;
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

const StepSchools: React.FC<{ schools: DeskSchool[]; draft: Draft; set: SetFn; error: string | null; max: number }> = ({ schools, draft, set, error, max }) => {
  const { t } = useDeskText();
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? schools.filter((x) => x.name.toLowerCase().includes(s) || (x.district ?? "").toLowerCase().includes(s)) : schools;
  }, [q, schools]);
  const toggle = (slug: string) => {
    const on = draft.schools.includes(slug);
    if (!on && draft.schools.length >= max) return;
    const next = on ? draft.schools.filter((s) => s !== slug) : [...draft.schools, slug];
    set("schools", next);
    // Children tagged to a school that was removed lose their tag.
    if (on) set("students", draft.students.map((st) => (st.school === slug ? { ...st, school: "" } : st)));
    else if (next.length === 1) set("students", draft.students.map((st) => ({ ...st, school: slug })));
  };
  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-600 dark:text-gray-300">{t.schoolsIntro}</p>
        <span className={cx("shrink-0 self-start rounded-full px-3 py-1 text-xs font-semibold sm:self-auto", draft.schools.length ? "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300" : "bg-slate-100 text-slate-500 dark:bg-gray-800 dark:text-gray-400")}>
          {t.picked(draft.schools.length, max)}
        </span>
      </div>
      {schools.length > 6 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t.searchSchools} aria-label={t.searchSchools} className={cx(input(), "pl-10")} />
        </div>
      )}
      <div data-invalid={!!error} tabIndex={error ? -1 : undefined} className="focus:outline-none">
        {!schools.length ? (
          <p className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-gray-700">{t.noSchools}</p>
        ) : (
          // A list, one school per row, so long names show in full (owner request 2026-12-12).
          <ul
            className={cx(
              "divide-y overflow-hidden rounded-2xl border",
              error ? "divide-red-100 border-red-300 dark:divide-red-400/20 dark:border-red-400/60" : "divide-slate-100 border-slate-200 dark:divide-gray-800 dark:border-gray-700",
            )}
            aria-label={t.steps.schools.label}
          >
            {shown.map((s) => {
              const on = draft.schools.includes(s.slug);
              const full = !on && draft.schools.length >= max;
              return (
                <li key={s.slug}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    disabled={full}
                    onClick={() => toggle(s.slug)}
                    className={cx(
                      "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors focus:outline-none focus-visible:bg-blue-50 dark:focus-visible:bg-blue-500/10",
                      on ? "bg-blue-50 dark:bg-blue-500/10" : "bg-white hover:bg-slate-50 dark:bg-gray-900 dark:hover:bg-gray-800/60",
                      full && "cursor-not-allowed opacity-50",
                    )}
                  >
                    {s.logoUrl ? (
                      <img src={s.logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-full border border-slate-100 bg-white object-contain p-0.5 dark:border-gray-700" />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-200">{initials(s.name)}</span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={cx("block text-sm font-semibold leading-snug [overflow-wrap:anywhere]", on && "text-blue-800 dark:text-blue-200")}>{s.name}</span>
                      <span className="block text-xs text-slate-500 dark:text-gray-400">{s.district ?? "Rwanda"}</span>
                    </span>
                    <span className={cx("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors", on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 dark:border-gray-600")}>
                      {on && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />}
                    </span>
                  </button>
                </li>
              );
            })}
            {!shown.length && <li className="px-4 py-6 text-center text-sm text-slate-500">{t.noSchoolMatch(q)}</li>}
          </ul>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {draft.schools.length === 1 && picked1Intro(schools, draft.schools[0])}
    </div>
  );
};

const picked1Intro = (schools: DeskSchool[], slug: string) => {
  const s = schools.find((x) => x.slug === slug);
  return s?.introText ? <p className="rounded-2xl bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-100">{s.introText}</p> : null;
};

const StepYou: React.FC<StepProps & { cfg: DeskConfig; countryName: string; onSwitched: (c: CountryCode) => void }> = ({ draft, set, touch, errorFor, okFor, cfg, countryName, onSwitched }) => {
  const { t } = useDeskText();
  const suggestion = emailSuggestion(draft.email);
  const want = expectedDigits(draft.phoneCountry);
  const typed = nationalDigits(draft.phone, draft.phoneCountry).length;
  return (
    <div className="grid gap-x-6 gap-y-5 lg:grid-cols-2">
      <Field label={t.fullName} error={errorFor("parentName")} ok={!!draft.parentName && okFor("parentName")}>
        {(id, d) => (
          <input
            id={id}
            aria-describedby={d}
            aria-invalid={!!errorFor("parentName")}
            autoComplete="name"
            value={draft.parentName}
            onChange={(e) => set("parentName", e.target.value)}
            onBlur={() => touch("parentName")}
            placeholder={t.fullNamePh}
            maxLength={cfg.limits.nameMax + 10}
            className={input(errorFor("parentName"), !!draft.parentName && okFor("parentName"))}
          />
        )}
      </Field>
      <div>
        <p className="mb-1.5 text-sm font-medium text-slate-800 dark:text-gray-100">{t.relation}</p>
        <Pills<Relationship>
          label={t.relation}
          value={draft.relationship}
          onChange={(v) => set("relationship", v)}
          error={errorFor("relationship")}
          options={cfg.relationships.map((r) => ({ value: r, label: t.relations[r] }))}
        />
        {errorFor("relationship") && (
          <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-600 dark:text-red-400">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            {errorFor("relationship")}
          </p>
        )}
      </div>
      <Field
        label={t.phone}
        error={errorFor("phone")}
        ok={!!draft.phone && okFor("phone")}
        hint={want ? t.rules.phoneDigits(countryName, want) : t.phoneHint}
        counter={
          want ? (
            <span aria-hidden className={cx("text-xs tabular-nums", typed >= want ? "text-blue-600 dark:text-blue-400" : "text-slate-400 dark:text-gray-500")}>
              {typed} / {want}
            </span>
          ) : undefined
        }
      >
        {(id, d) => (
          <PhoneField
            id={id}
            describedBy={d}
            country={draft.phoneCountry}
            value={draft.phone}
            error={errorFor("phone")}
            ok={!!draft.phone && okFor("phone")}
            onCountry={(c) => set("phoneCountry", c)}
            onChange={(v) => set("phone", v)}
            onBlur={() => touch("phone")}
            onSwitched={onSwitched}
          />
        )}
      </Field>
      <Field
        label={t.email}
        error={errorFor("email")}
        ok={!!draft.email && okFor("email")}
        hint={
          suggestion ? (
            <span>
              {t.didYouMean}{" "}
              <button type="button" className="font-semibold text-blue-700 underline underline-offset-2 dark:text-blue-300" onClick={() => set("email", suggestion)}>
                {suggestion}
              </button>
              ?
            </span>
          ) : (
            t.emailHint
          )
        }
      >
        {(id, d) => (
          <input
            id={id}
            type="email"
            inputMode="email"
            autoComplete="email"
            aria-describedby={d}
            aria-invalid={!!errorFor("email")}
            value={draft.email}
            onChange={(e) => set("email", e.target.value.replace(/\s/g, ""))}
            onBlur={() => touch("email")}
            placeholder="name@example.com"
            className={input(errorFor("email"), !!draft.email && okFor("email"))}
          />
        )}
      </Field>
      <div>
        <p className="mb-1.5 text-sm font-medium text-slate-800 dark:text-gray-100">{t.reach}</p>
        <Pills<ContactPref>
          label={t.reach}
          size="sm"
          value={draft.contactPref}
          onChange={(v) => set("contactPref", v)}
          error={errorFor("contactPref")}
          // SMS appears only once it works.
          options={cfg.contactPrefs.filter((c) => c !== "SMS" || cfg.smsAvailable).map((c) => ({ value: c, label: t.contact[c], icon: CONTACT_ICON[c] }))}
        />
        {errorFor("contactPref") && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{errorFor("contactPref")}</p>}
      </div>
    </div>
  );
};

/**
 * Children: a list of who was added; adding or editing opens a small sheet (a bottom
 * sheet on phones). The rows show any problem the checks or the server found.
 */
const StepChildren: React.FC<StepProps & { picked: DeskSchool[]; max: number; nameMin: number; nameMax: number }> = ({ draft, set, errorFor, picked, max, nameMin, nameMax }) => {
  const { t } = useDeskText();
  const { showToast } = useToast();
  const many = picked.length > 1;
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [name, setName] = useState("");
  const [school, setSchool] = useState("");
  const [tried, setTried] = useState(false);
  const [grade, setGrade] = useState<number | null>(null);
  // Each school's grades, fetched once when the child window first needs them.
  const [grades, setGrades] = useState<Record<string, DeskGrade[] | "loading">>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const schoolName = (slug: string) => picked.find((p) => p.slug === slug)?.name ?? "";
  const gradeSchool = many ? school : (picked[0]?.slug ?? "");
  useEffect(() => {
    if (editing === null || !gradeSchool || grades[gradeSchool]) return;
    setGrades((g) => ({ ...g, [gradeSchool]: "loading" }));
    publicDesk
      .grades(gradeSchool)
      .then((list) => setGrades((g) => ({ ...g, [gradeSchool]: list ?? [] })))
      .catch(() => setGrades((g) => ({ ...g, [gradeSchool]: [] }))); // no list: the field just stays hidden
  }, [editing, gradeSchool, grades]);
  const gradeList = grades[gradeSchool];

  const open = (i: number | "new") => {
    const cur = i === "new" ? null : draft.students[i];
    // A new child goes to the school that has none yet.
    const free = picked.find((p) => !draft.students.some((s) => s.school === p.slug));
    setName(cur?.name ?? "");
    setSchool(cur?.school || (many ? (free?.slug ?? "") : (picked[0]?.slug ?? "")));
    setGrade(cur?.gradeId ?? null);
    setTried(false);
    setEditing(i);
  };
  const index = editing === "new" ? draft.students.length : (editing ?? 0);
  const nameErr =
    checkName(name, nameMin, nameMax, false, t.rules) ||
    (draft.students.some((s, j) => j !== index && (many ? s.school === school : true) && cleanLine(s.name).toLowerCase() === cleanLine(name).toLowerCase()) ? t.childTwice : null);
  const schoolErr = many && !picked.some((p) => p.slug === school) ? t.pickChildSchool : null;
  const save = () => {
    setTried(true);
    if (nameErr || schoolErr) {
      nameRef.current?.focus();
      return;
    }
    const list = Array.isArray(gradeList) ? gradeList : [];
    const g = list.find((x) => x.id === grade) ?? null;
    const row = { name: cleanLine(name), school: many ? school : (picked[0]?.slug ?? ""), gradeId: g?.id ?? null, gradeLabel: g?.label ?? null };
    set("students", editing === "new" ? [...draft.students, row] : draft.students.map((s, j) => (j === editing ? row : s)));
    if (editing === "new") showToast(t.childAdded(row.name), "success");
    setEditing(null);
  };
  const remove = (i: number) => {
    const gone = draft.students[i];
    set("students", draft.students.filter((_, j) => j !== i));
    showToast(t.childRemoved(cleanLine(gone.name) || t.child(i + 1)), "info");
  };

  const listError = errorFor("students");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-gray-300">
          {t.childrenIntro} {many ? t.childrenMany : ""}
        </p>
        <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold tabular-nums text-slate-500 dark:bg-gray-800 dark:text-gray-400">{t.childrenCount(draft.students.length, max)}</span>
      </div>

      <div data-invalid={!!listError} tabIndex={listError ? -1 : undefined} className="focus:outline-none">
        {draft.students.length === 0 ? (
          <button
            type="button"
            onClick={() => open("new")}
            className={cx(
              "flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed px-4 py-8 text-center transition-colors hover:border-blue-400 hover:bg-blue-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-blue-500/5",
              listError ? "border-red-400" : "border-slate-300 dark:border-gray-700",
            )}
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-600 text-white">
              <Plus className="h-5 w-5" aria-hidden />
            </span>
            <span className="text-sm font-semibold text-slate-800 dark:text-gray-100">{t.addChild}</span>
            <span className="text-xs text-slate-500 dark:text-gray-400">{t.noChildren}</span>
          </button>
        ) : (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-gray-800 dark:border-gray-700" aria-label={t.steps.children.label}>
            <AnimatePresence initial={false}>
              {draft.students.map((st, i) => {
                const err = errorFor(`students.${i}.name`) || errorFor(`students.${i}.school`) || errorFor(`students.${i}.grade`);
                const label = cleanLine(st.name) || t.child(i + 1);
                return (
                  <motion.li key={`${i}-${st.name}`} layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="bg-white dark:bg-gray-900">
                    <div className="flex items-center gap-2 py-2 pl-3 pr-2">
                      <button
                        type="button"
                        onClick={() => open(i)}
                        aria-label={t.editChild(label)}
                        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-1 py-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <span className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold", err ? "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300" : "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200")}>
                          {initials(label) || i + 1}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{label}</span>
                          {many && (
                            <span className="mt-0.5 flex items-center gap-1 text-xs text-slate-500 dark:text-gray-400">
                              <School className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              <span className="[overflow-wrap:anywhere]">{schoolName(st.school) || t.pickChildSchool}</span>
                            </span>
                          )}
                          {st.gradeLabel && (
                            <span className="mt-0.5 flex items-center gap-1 text-xs text-slate-500 dark:text-gray-400">
                              <GraduationCap className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              <span className="[overflow-wrap:anywhere]">{st.gradeLabel}</span>
                            </span>
                          )}
                          {err && <span className="mt-0.5 block text-xs font-medium text-red-600 dark:text-red-400">{err}</span>}
                        </span>
                        <Pencil className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                      </button>
                      <button type="button" className={btn.icon} aria-label={t.removeChild(i + 1)} onClick={() => remove(i)}>
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
      </div>
      {listError && (
        <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
          {listError}
        </p>
      )}
      {draft.students.length > 0 && draft.students.length < max && (
        <button type="button" className={cx(btn.soft, "self-start")} onClick={() => open("new")}>
          <Plus className="h-4 w-4" aria-hidden /> {t.addChild}
        </button>
      )}

      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? t.addChildTitle : t.editChildTitle}
        closeLabel={t.close}
        initialFocus={nameRef as React.RefObject<HTMLElement>}
        footer={
          <>
            <button type="button" className={cx(btn.ghost, "w-full sm:w-auto")} onClick={() => setEditing(null)}>
              {t.cancel}
            </button>
            <button type="button" className={cx(btn.primary, "w-full py-3 sm:w-auto sm:py-2.5")} onClick={save}>
              <Check className="h-4 w-4" aria-hidden /> {editing === "new" ? t.add : t.save}
            </button>
          </>
        }
      >
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label={t.childName} error={tried ? nameErr : null} ok={!!name && !nameErr}>
            {(id, d) => (
              <input
                ref={nameRef}
                id={id}
                aria-describedby={d}
                aria-invalid={tried && !!nameErr}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.childPh}
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="done"
                maxLength={nameMax + 10}
                className={input(tried ? nameErr : null, !!name && !nameErr)}
              />
            )}
          </Field>
          {many && (
            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-800 dark:text-gray-100">{t.whichSchool}</p>
              <div role="radiogroup" aria-label={t.whichSchool} className="space-y-2">
                {picked.map((p) => {
                  const on = school === p.slug;
                  return (
                    <button
                      key={p.slug}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setSchool(p.slug)}
                      className={cx(
                        "flex w-full items-center gap-3 rounded-2xl border px-3 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        on ? "border-blue-600 bg-blue-50 dark:border-blue-500 dark:bg-blue-500/10" : "border-slate-200 hover:border-blue-300 dark:border-gray-700",
                      )}
                    >
                      {p.logoUrl ? (
                        <img src={p.logoUrl} alt="" className="h-8 w-8 shrink-0 rounded-full border border-slate-100 bg-white object-contain p-0.5 dark:border-gray-700" />
                      ) : (
                        <School className="h-5 w-5 shrink-0 text-blue-600" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1 text-sm font-medium leading-snug [overflow-wrap:anywhere]">{p.name}</span>
                      <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border", on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 dark:border-gray-600")}>
                        {on && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
                      </span>
                    </button>
                  );
                })}
              </div>
              {tried && schoolErr && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{schoolErr}</p>}
            </div>
          )}
          {gradeSchool && gradeList === "loading" && <div className="h-[52px] animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" aria-label={t.grade} />}
          {gradeSchool && Array.isArray(gradeList) && gradeList.length > 0 && (
            <Field label={t.grade} optional hint={t.gradeHint} ok={grade !== null}>
              {(id, d) =>
                // Short names (N1, G5…) fit as tappable chips right in the window, so the
                // Add/Cancel buttons stay in view; long or many names keep the search list.
                gradeList.length <= 30 && gradeList.every((g) => g.label.length <= 5) ? (
                  <div id={id} role="radiogroup" aria-label={t.grade} aria-describedby={d} className="grid grid-cols-5 gap-2 sm:grid-cols-6">
                    {gradeList.map((g) => {
                      const on = grade === g.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          // Tap the chosen one again to clear it: the grade is optional.
                          onClick={() => setGrade(on ? null : g.id)}
                          className={cx(
                            "inline-flex min-h-[44px] items-center justify-center rounded-full border text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:min-h-[40px]",
                            on
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-blue-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-blue-500/10",
                          )}
                        >
                          {g.label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                <CategorySelect
                  id={id}
                  describedBy={d}
                  categories={gradeList.map((g) => ({ key: String(g.id), label: g.label, urgent: false, handledBy: "SCHOOL" as const }))}
                  icons={{}}
                  value={grade === null ? "" : String(grade)}
                  onChange={(k) => setGrade(Number(k))}
                  inline
                  words={{ pick: t.gradePick, search: t.gradeSearch, none: t.gradeNone, title: t.grade, icon: GraduationCap }}
                />
                )
              }
            </Field>
          )}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>
      </Sheet>
    </div>
  );
};

const StepConcern: React.FC<StepProps & { cfg: DeskConfig }> = ({ draft, set, touch, errorFor, okFor, cfg }) => {
  const { t } = useDeskText();
  const l = cfg.limits;
  const cat = cfg.categories.find((c) => c.key === draft.category);
  return (
    <div className="flex h-full flex-col gap-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <Field label={t.about} error={errorFor("category")} ok={!!draft.category}>
            {(id, d) => (
              <CategorySelect
                id={id}
                describedBy={d}
                categories={cfg.categories}
                icons={CATEGORY_ICONS}
                value={draft.category}
                error={errorFor("category")}
                onChange={(k) => set("category", k)}
                onBlur={() => touch("category")}
              />
            )}
          </Field>
          <AnimatePresence>
            {cat && (cat.urgent || cat.handledBy === "AMASHURI") && (
              <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-3 rounded-2xl bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-100">
                {cat.urgent ? t.urgentNote : t.amashuriNote}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
        <Field label={t.title} error={errorFor("subject")} ok={!!draft.subject && okFor("subject")} counter={<Counter value={draft.subject} min={l.subjectMin} max={l.subjectMax} />}>
          {(id, d) => (
            <input
              id={id}
              aria-describedby={d}
              aria-invalid={!!errorFor("subject")}
              value={draft.subject}
              onChange={(e) => set("subject", e.target.value)}
              onBlur={() => touch("subject")}
              placeholder={t.titlePh}
              maxLength={l.subjectMax + 20}
              className={input(errorFor("subject"), !!draft.subject && okFor("subject"))}
            />
          )}
        </Field>
        <Field
          label={t.what}
          error={errorFor("description")}
          ok={!!draft.description && okFor("description")}
          counter={<Counter value={draft.description} min={l.descriptionMin} max={l.descriptionMax} />}
          hint={t.whatHint}
          className="flex flex-col lg:col-span-2"
        >
          {(id, d) => (
            <textarea
              id={id}
              aria-describedby={d}
              aria-invalid={!!errorFor("description")}
              value={draft.description}
              onChange={(e) => set("description", e.target.value)}
              onBlur={() => touch("description")}
              rows={7}
              maxLength={l.descriptionMax + 50}
              placeholder={t.whatPh}
              className={cx(input(errorFor("description"), !!draft.description && okFor("description")), "min-h-[120px] resize-y lg:min-h-[220px]")}
            />
          )}
        </Field>
        <Field
          label={t.solution}
          optional
          error={errorFor("proposedSolution")}
          ok={!!draft.proposedSolution?.trim() && okFor("proposedSolution")}
          counter={draft.proposedSolution ? <Counter value={draft.proposedSolution} min={0} max={l.solutionMax ?? 5_000} /> : undefined}
          hint={t.solutionHint}
          className="lg:col-span-2"
        >
          {(id, d) => (
            <textarea
              id={id}
              aria-describedby={d}
              aria-invalid={!!errorFor("proposedSolution")}
              value={draft.proposedSolution ?? ""}
              onChange={(e) => set("proposedSolution", e.target.value)}
              onBlur={() => touch("proposedSolution")}
              rows={3}
              maxLength={(l.solutionMax ?? 5_000) + 50}
              placeholder={t.solutionPh}
              className={cx(input(errorFor("proposedSolution"), !!draft.proposedSolution?.trim() && okFor("proposedSolution")), "min-h-[88px] resize-y")}
            />
          )}
        </Field>
      </div>
    </div>
  );
};

const StepSend: React.FC<{
  draft: Draft;
  picked: DeskSchool[];
  cfg: DeskConfig;
  consent: boolean;
  setConsent: (v: boolean) => void;
  consentError: string | null;
  onCaptcha: (t: string | null) => void;
  edit: (s: StepKey) => void;
  set: StepProps["set"];
  errorFor: (k: string) => string | null;
  clearError: (prefix: string) => void;
}> = ({ draft, picked, cfg, consent, setConsent, consentError, onCaptcha, edit, set, errorFor, clearError }) => {
  const { t, lang } = useDeskText();
  const { showToast } = useToast();
  const cat = cfg.categories.find((c) => c.key === draft.category);
  const more = draft.moreConcerns ?? [];
  const maxConcerns = cfg.limits.maxConcerns ?? 5;
  const total = 1 + more.length;
  const anyUrgent = [draft.category, ...more.map((m) => m.category)].some((k) => cfg.categories.find((c) => c.key === k)?.urgent);
  const [sheet, setSheet] = useState<number | "new" | null>(null);
  const kidNames = draft.students.map((s) => cleanLine(s.name)).join(", ");
  const saveConcern = (c: ConcernDraft) => {
    if (sheet === "new") {
      set("moreConcerns", [...more, c]);
      showToast(t.concernAdded, "success");
    } else if (typeof sheet === "number") {
      set("moreConcerns", more.map((m, j) => (j === sheet ? c : m)));
      clearError(`moreConcerns.${sheet}.`);
    }
    clearError("moreConcerns");
    setSheet(null);
  };
  const removeConcern = (i: number) => {
    set("moreConcerns", more.filter((_, j) => j !== i));
    clearError("moreConcerns");
    showToast(t.concernRemoved, "info");
  };
  const catLabel = (key: string) => {
    const c = cfg.categories.find((x) => x.key === key);
    return c ? (t.categories[c.key] ?? c.label) : t.concern;
  };
  const country = countryOptions(lang).find((c) => c.code === draft.phoneCountry);
  const childrenOf = (slug: string) => draft.students.filter((s) => (picked.length === 1 ? true : s.school === slug)).map((s) => (s.gradeLabel ? `${cleanLine(s.name)} (${s.gradeLabel})` : cleanLine(s.name)));
  const EditBtn: React.FC<{ to: StepKey; label: string }> = ({ to, label }) => (
    <button type="button" onClick={() => edit(to)} className="rounded-full px-2 py-0.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-500/10" aria-label={t.editWhat(label)}>
      {t.edit}
    </button>
  );
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        <section className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700" aria-label={t.concernsTitle(total)}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{t.concernsTitle(total)}</p>
            {total < maxConcerns && (
              <button
                type="button"
                onClick={() => setSheet("new")}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-500/10"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden /> {t.addConcern}
              </button>
            )}
          </div>
          <ul className="mt-2 divide-y divide-slate-100 dark:divide-gray-800">
            <ConcernRow
              n={total > 1 ? 1 : null}
              topic={cat ? (t.categories[cat.key] ?? cat.label) : t.concern}
              c={draft}
              onEdit={() => edit("concern")}
            />
            <AnimatePresence initial={false}>
              {more.map((m, i) => {
                const err = ["category", "subject", "description", "proposedSolution"].map((f) => errorFor(`moreConcerns.${i}.${f}`)).find(Boolean) ?? null;
                return (
                  <ConcernRow
                    key={`${i}-${m.subject}`}
                    n={i + 2}
                    topic={catLabel(m.category)}
                    c={m}
                    error={err}
                    onEdit={() => setSheet(i)}
                    onRemove={() => removeConcern(i)}
                  />
                );
              })}
            </AnimatePresence>
          </ul>
          {errorFor("moreConcerns") && (
            <p role="alert" className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">
              {errorFor("moreConcerns")}
            </p>
          )}
          {total === 1 && (
            <button
              type="button"
              onClick={() => setSheet("new")}
              className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-dashed border-slate-300 px-3 py-2.5 text-left text-sm transition-colors hover:border-blue-400 hover:bg-blue-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-gray-700 dark:hover:bg-blue-500/5"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200">
                <Plus className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold text-slate-800 dark:text-gray-100">{t.addConcern}</span>
                <span className="block text-xs text-slate-500 dark:text-gray-400">{t.sameDetails(kidNames)}</span>
              </span>
            </button>
          )}
          {total > 1 && picked.length > 1 && <p className="mt-2 text-xs text-slate-500 dark:text-gray-400">{t.totalCases(total * picked.length)}</p>}
        </section>
        <ConcernSheet
          open={sheet !== null}
          initial={typeof sheet === "number" ? more[sheet] : null}
          taken={[draft.subject, ...more.filter((_, j) => j !== sheet).map((m) => m.subject)]}
          who={kidNames}
          cfg={cfg}
          onClose={() => setSheet(null)}
          onSave={saveConcern}
        />
        <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{t.from}</p>
            <EditBtn to="you" label={t.steps.you.label} />
          </div>
          <p className="mt-1 font-semibold">
            {cleanLine(draft.parentName)} <span className="font-normal text-slate-500">· {draft.relationship ? t.relations[draft.relationship as Relationship] : ""}</span>
          </p>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-gray-300">
            {country?.flag} {internationalPhone(draft.phone, draft.phoneCountry)} · {draft.email}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">
              {picked.length > 1 ? t.casesPerSchool(picked.length) : t.goesTo}
            </p>
            <EditBtn to="children" label={t.steps.children.label} />
          </div>
          <ul className="mt-2 space-y-2">
            {picked.map((p) => (
              <li key={p.slug} className="flex items-start gap-2 text-sm">
                <School className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden />
                <span>
                  <span className="font-semibold">{p.name}</span>
                  <span className="text-slate-600 dark:text-gray-300"> · {childrenOf(p.slug).join(", ")}</span>
                </span>
              </li>
            ))}
          </ul>
          {picked.length > 1 && <p className="mt-2 text-xs text-slate-500 dark:text-gray-400">{t.ownPart}</p>}
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <ol className="space-y-3 rounded-2xl bg-blue-50 p-4 text-sm text-blue-950 dark:bg-blue-500/10 dark:text-blue-50">
          {[t.after1, anyUrgent ? t.after2Urgent : t.after2, t.after3].map((line, i) => (
            <li key={i} className="flex gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-semibold text-white">{i + 1}</span>
              {line}
            </li>
          ))}
        </ol>
        <label
          className={cx(
            "flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-sm transition-colors",
            consentError ? "border-red-400 dark:border-red-400/70" : consent ? "border-blue-400 bg-blue-50/50 dark:border-blue-500/60 dark:bg-blue-500/5" : "border-slate-200 dark:border-gray-700",
          )}
        >
          <input
            type="checkbox"
            checked={consent}
            aria-invalid={!!consentError}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span className="text-slate-700 dark:text-gray-200">
            {t.consent(picked.length > 1)}
          </span>
        </label>
        {consentError && (
          <p role="alert" className="-mt-2 text-xs font-medium text-red-600 dark:text-red-400">
            {consentError}
          </p>
        )}
        {cfg.captcha.provider && cfg.captcha.siteKey && <Captcha provider={cfg.captcha.provider} siteKey={cfg.captcha.siteKey} onToken={onCaptcha} />}
      </div>
    </div>
  );
};

/** One concern on the review step: topic, title, a line of what happened and the suggestion. */
const ConcernRow: React.FC<{ n: number | null; topic: string; c: ConcernDraft | Draft; error?: string | null; onEdit: () => void; onRemove?: () => void }> = ({ n, topic, c, error, onEdit, onRemove }) => {
  const { t } = useDeskText();
  const title = cleanLine(c.subject);
  return (
    <motion.li layout initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="flex items-start gap-2 py-2.5 first:pt-1 last:pb-0">
      {n !== null && (
        <span className={cx("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", error ? "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300" : "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200")}>{n}</span>
      )}
      <button type="button" onClick={onEdit} aria-label={t.editConcern(title)} className="min-w-0 flex-1 rounded-2xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        <span className="block text-xs text-slate-500 dark:text-gray-400">{topic}</span>
        <span className="block font-semibold leading-snug [overflow-wrap:anywhere]">{title}</span>
        <span className="mt-0.5 line-clamp-2 block whitespace-pre-line text-sm text-slate-600 dark:text-gray-300">{c.description.trim()}</span>
        {!!c.proposedSolution?.trim() && (
          <span className="mt-1 line-clamp-1 block text-sm text-slate-600 dark:text-gray-300">
            <span className="font-semibold text-slate-800 dark:text-gray-100">{t.solutionLabel}: </span>
            {c.proposedSolution.trim()}
          </span>
        )}
        {error && <span className="mt-0.5 block text-xs font-medium text-red-600 dark:text-red-400">{error}</span>}
      </button>
      <span className="flex shrink-0 items-center">
        <button type="button" onClick={onEdit} className="rounded-full px-2 py-0.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-500/10" aria-hidden tabIndex={-1}>
          {t.edit}
        </button>
        {onRemove && (
          <button type="button" className={btn.icon} aria-label={t.removeConcern(title)} onClick={onRemove}>
            <Trash2 className="h-4 w-4" aria-hidden />
          </button>
        )}
      </span>
    </motion.li>
  );
};

/** Add or edit an extra concern in a sheet: the same four fields as the Concern step. */
const ConcernSheet: React.FC<{ open: boolean; initial: ConcernDraft | null; taken: string[]; who: string; cfg: DeskConfig; onClose: () => void; onSave: (c: ConcernDraft) => void }> = ({ open, initial, taken, who, cfg, onClose, onSave }) => {
  const { t } = useDeskText();
  const m = t.rules;
  const l = cfg.limits;
  const [c, setC] = useState<ConcernDraft>({ category: "", subject: "", description: "", proposedSolution: "" });
  const [tried, setTried] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setC(initial ?? { category: "", subject: "", description: "", proposedSolution: "" });
      setTried(false);
    }
  }, [open, initial]);
  const errs: Record<string, string | null> = {
    category: c.category ? null : t.pickCategory,
    subject: checkSubject(c.subject, l, m) || (taken.some((x) => cleanLine(x).toLowerCase() === cleanLine(c.subject).toLowerCase()) ? t.titleTwice : null),
    description: checkDescription(c.description, l, m),
    proposedSolution: checkSolution(c.proposedSolution, l, m),
  };
  const err = (k: string) => (tried ? errs[k] : null);
  const ok = (k: string) => !!(c as any)[k]?.trim?.() && !errs[k];
  const up = (k: keyof ConcernDraft, v: string) => setC((x) => ({ ...x, [k]: v }));
  const save = () => {
    setTried(true);
    if (Object.values(errs).some(Boolean)) return;
    onSave({ ...c, subject: cleanLine(c.subject), description: c.description.trim(), proposedSolution: c.proposedSolution.trim() });
  };
  const cat = cfg.categories.find((x) => x.key === c.category);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={initial ? t.editConcernTitle : t.addConcernTitle}
      closeLabel={t.close}
      initialFocus={titleRef as React.RefObject<HTMLElement>}
      footer={
        <>
          <button type="button" className={cx(btn.ghost, "w-full sm:w-auto")} onClick={onClose}>
            {t.cancel}
          </button>
          <button type="button" className={cx(btn.primary, "w-full py-3 sm:w-auto sm:py-2.5")} onClick={save}>
            <Check className="h-4 w-4" aria-hidden /> {initial ? t.save : t.add}
          </button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <p className="rounded-2xl bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:bg-blue-500/10 dark:text-blue-100">{t.sameDetails(who)}</p>
        <Field label={t.about} error={err("category")} ok={!!c.category}>
          {(id, d) => <CategorySelect id={id} describedBy={d} categories={cfg.categories} icons={CATEGORY_ICONS} value={c.category} error={err("category")} onChange={(k) => up("category", k)} onBlur={() => {}} inline />}
        </Field>
        {cat?.urgent && <p className="rounded-2xl bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-100">{t.urgentNote}</p>}
        <Field label={t.title} error={err("subject")} ok={ok("subject")} counter={<Counter value={c.subject} min={l.subjectMin} max={l.subjectMax} />}>
          {(id, d) => (
            <input ref={titleRef} id={id} aria-describedby={d} aria-invalid={!!err("subject")} value={c.subject} onChange={(e) => up("subject", e.target.value)} placeholder={t.titlePh} maxLength={l.subjectMax + 20} className={input(err("subject"), ok("subject"))} />
          )}
        </Field>
        <Field label={t.what} error={err("description")} ok={ok("description")} counter={<Counter value={c.description} min={l.descriptionMin} max={l.descriptionMax} />} hint={t.whatHint}>
          {(id, d) => (
            <textarea id={id} aria-describedby={d} aria-invalid={!!err("description")} value={c.description} onChange={(e) => up("description", e.target.value)} rows={5} maxLength={l.descriptionMax + 50} placeholder={t.whatPh} className={cx(input(err("description"), ok("description")), "min-h-[120px] resize-y")} />
          )}
        </Field>
        <Field label={t.solution} optional error={err("proposedSolution")} ok={ok("proposedSolution")} hint={t.solutionHint}>
          {(id, d) => (
            <textarea id={id} aria-describedby={d} aria-invalid={!!err("proposedSolution")} value={c.proposedSolution} onChange={(e) => up("proposedSolution", e.target.value)} rows={2} maxLength={(l.solutionMax ?? 5_000) + 50} placeholder={t.solutionPh} className={cx(input(err("proposedSolution"), ok("proposedSolution")), "min-h-[72px] resize-y")} />
          )}
        </Field>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
};

export default ParentDeskPage;
