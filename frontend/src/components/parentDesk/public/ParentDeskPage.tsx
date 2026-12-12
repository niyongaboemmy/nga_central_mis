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
  Check,
  ClipboardCheck,
  HelpCircle,
  Mail,
  MessageCircle,
  MessageSquare,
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
} from "lucide-react";
import type { CountryCode } from "libphonenumber-js/mobile";
import { useReducedMotionPref } from "../../../design/motion";
import { useToast } from "../../../contexts/ToastContext";
import Captcha from "../../tenantMgmt/register/Captcha";
import { DeskError, publicDesk, type ContactPref, type DeskConfig, type DeskSchool, type Relationship, type Submitted, type SubmissionBody } from "../../../api/parentDesk";
import { checkDescription, checkEmail, checkName, checkPhone, checkSubject, cleanLine, DEFAULT_LIMITS, emailSuggestion, guessCountry, countryOptions, internationalPhone } from "./rules";
import PhoneField from "./PhoneField";
import DoneView from "./DoneView";
import { Counter, Field, Pills, PublicFrame, Spin, StepCard, btn, cx, input } from "./ui";

type StepKey = "schools" | "you" | "children" | "concern" | "send";
const STEPS: Array<{ key: StepKey; label: string; blurb: string }> = [
  { key: "schools", label: "Schools", blurb: "Where your children study" },
  { key: "you", label: "You", blurb: "How the school reaches you" },
  { key: "children", label: "Children", blurb: "Names only" },
  { key: "concern", label: "Concern", blurb: "What happened" },
  { key: "send", label: "Send", blurb: "Check and send" },
];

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

const RELATIONSHIP_LABEL: Record<Relationship, string> = { MOTHER: "Mother", FATHER: "Father", GUARDIAN: "Guardian", OTHER: "Other" };
const CONTACT: Record<ContactPref, { label: string; icon: LucideIcon }> = {
  CALL: { label: "Call", icon: Phone },
  WHATSAPP: { label: "WhatsApp", icon: MessageCircle },
  EMAIL: { label: "E-mail", icon: Mail },
  SMS: { label: "SMS", icon: MessageSquare },
};
const LANGS = [
  { value: "rw" as const, label: "Kinyarwanda" },
  { value: "en" as const, label: "English" },
  { value: "fr" as const, label: "Français" },
];

interface Draft {
  schools: string[];
  parentName: string;
  relationship: Relationship | "";
  phoneCountry: CountryCode;
  phone: string;
  email: string;
  contactPref: ContactPref;
  language: "rw" | "en" | "fr";
  students: Array<{ name: string; school: string }>;
  category: string;
  subject: string;
  description: string;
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
  language: "rw",
  students: [{ name: "", school: "" }],
  category: "",
  subject: "",
  description: "",
});
const loadDraft = (): Draft => {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (raw) return { ...emptyDraft(), ...JSON.parse(raw) };
  } catch {
    /* private mode */
  }
  return emptyDraft();
};

/** Which step owns a field the server rejected. */
const stepOfField = (f: string): StepKey =>
  f === "schools" ? "schools" : f.startsWith("students") ? "children" : ["category", "subject", "description"].includes(f) ? "concern" : f === "consent" ? "send" : "you";

function errorsOf(step: StepKey, d: Draft, cfg: DeskConfig | null): Record<string, string> {
  const l = cfg?.limits ?? DEFAULT_LIMITS;
  const e: Record<string, string> = {};
  if (step === "schools") {
    if (!d.schools.length) e.schools = "Pick at least one school.";
    else if (d.schools.length > l.maxSchools) e.schools = `At most ${l.maxSchools} schools at once.`;
  }
  if (step === "you") {
    const n = checkName(d.parentName, l.nameMin, l.nameMax, true);
    if (n) e.parentName = n;
    if (!d.relationship) e.relationship = "Choose how you are related to the child.";
    const p = checkPhone(d.phone, d.phoneCountry).error;
    if (p) e.phone = p;
    const m = checkEmail(d.email);
    if (m) e.email = m;
    if (d.contactPref === "SMS" && !cfg?.smsAvailable) e.contactPref = "SMS replies are not available yet.";
  }
  if (step === "children") {
    const seen = new Set<string>();
    d.students.forEach((s, i) => {
      const n = checkName(s.name, l.studentNameMin, l.studentNameMax, false);
      const school = d.schools.length === 1 ? d.schools[0] : s.school;
      if (n) e[`students.${i}.name`] = n;
      else if (!d.schools.includes(school)) e[`students.${i}.school`] = "Choose this child's school.";
      const k = `${school}|${cleanLine(s.name).toLowerCase()}`;
      if (!n && seen.has(k)) e[`students.${i}.name`] = "This child is already on the list.";
      seen.add(k);
    });
    if (!Object.keys(e).length && d.schools.length > 1) {
      const missing = d.schools.filter((sc) => !d.students.some((s) => s.school === sc));
      if (missing.length) e.students = "Every school you picked needs at least one child.";
    }
  }
  if (step === "concern") {
    if (!d.category) e.category = "Choose what it is about.";
    const s = checkSubject(d.subject, l);
    if (s) e.subject = s;
    const t = checkDescription(d.description, l);
    if (t) e.description = t;
  }
  return e;
}

// ---------------------------------------------------------------------------

const ParentDeskPage: React.FC = () => {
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
      setLoadError(e?.message || "We couldn't load the schools.");
    }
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
  const liveErrors = useMemo(() => errorsOf(step, draft, cfg), [step, draft, cfg]);
  const errorFor = (k: string) => serverErrors[k] || ((showAll[step] || touched[k]) && liveErrors[k]) || null;
  const okFor = (k: string) => !liveErrors[k] && !serverErrors[k];
  const completed = (k: StepKey) => STEPS.findIndex((s) => s.key === k) < idx && !Object.keys(errorsOf(k, draft, cfg)).length;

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
      if (Object.keys(errorsOf(s.key, draft, cfg)).length) {
        setShowAll((x) => ({ ...x, [s.key]: true }));
        go(s.key);
        showToast("Some details need a look before sending.", "error");
        focusFirstError();
        return;
      }
    }
    if (!consent) {
      setShowAll((x) => ({ ...x, send: true }));
      setServerErrors((e) => ({ ...e, consent: "Please agree so the school may use these details." }));
      focusFirstError();
      return;
    }
    if (cfg?.captcha.provider && !captchaToken) {
      showToast("Please complete the quick check first.", "error");
      return;
    }
    setSending(true);
    try {
      const body: SubmissionBody = {
        ...draft,
        students: draft.students.map((s) => ({ name: cleanLine(s.name), school: draft.schools.length === 1 ? draft.schools[0] : s.school })),
        consent: true,
        captchaToken: captchaToken ?? undefined,
        website: honeypot || undefined,
      };
      const out = await publicDesk.submit(body);
      setDone(out);
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        /* private mode */
      }
      showToast(out.cases.length > 1 ? `Sent to ${out.cases.length} schools` : "Your concern was sent", "success");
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
      showToast(err.message || "We couldn't send it. Please try again.", "error");
    } finally {
      setSending(false);
    }
  };

  const picked = (schools ?? []).filter((s) => draft.schools.includes(s.slug));

  // ---- states before the form ---------------------------------------------------------
  if (done)
    return (
      <PublicFrame rail={<RailDone />}>
        <DoneView result={done} email={draft.email} onAnother={() => (setDone(null), setDraft(emptyDraft()), setStep("schools"), setConsent(false), setTouched({}), setShowAll({}))} />
      </PublicFrame>
    );

  const rail = (
    <nav aria-label="Steps" className="flex h-full flex-col">
      <h2 className="text-2xl font-semibold leading-tight">Raise a concern with your child's school</h2>
      <p className="mt-2 text-sm text-blue-100">About 3 minutes. The school answers within two school days, child-safety concerns within 4 hours.</p>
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
                  "flex w-full items-center gap-3 rounded-full px-2 py-1.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70",
                  isNow ? "bg-white/15" : reachable ? "hover:bg-white/10" : "cursor-default opacity-60",
                )}
              >
                <span className={cx("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold", isDone ? "bg-white text-blue-700" : isNow ? "bg-white text-blue-700" : "border border-white/40 text-white")}>
                  {isDone ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden /> : i + 1}
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-semibold">{s.label}</span>
                  <span className="block text-xs text-blue-100">{s.blurb}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {picked.length > 0 && (
        <div className="mt-auto pt-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-100">Writing to</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {picked.map((s) => (
              <li key={s.slug} className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium">
                {s.name}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Link to="/parents/track" className="mt-6 inline-flex items-center gap-1.5 self-start rounded-full text-sm font-semibold text-white underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70">
        <Search className="h-4 w-4" aria-hidden /> Track a concern you sent
      </Link>
    </nav>
  );

  const top = (
    <div className="mt-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-blue-700 dark:text-blue-300">
          Step {idx + 1} of {STEPS.length} · {STEPS[idx].label}
        </span>
        <Link to="/parents/track" className="font-medium text-slate-500 hover:text-blue-700 dark:text-gray-400">
          Track a concern
        </Link>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-gray-800" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={idx + 1} aria-label="Progress">
        <motion.div className="h-full rounded-full bg-blue-600" animate={{ width: `${((idx + 1) / STEPS.length) * 100}%` }} transition={{ duration: 0.3 }} />
      </div>
    </div>
  );

  if (loadError)
    return (
      <PublicFrame rail={rail} top={top}>
        <StepCard title="We couldn't open the help desk">
          <p className="text-sm text-slate-600 dark:text-gray-300">{loadError}</p>
          <button type="button" className={cx(btn.primary, "mt-4")} onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Try again
          </button>
        </StepCard>
      </PublicFrame>
    );

  if (!schools || !cfg)
    return (
      <PublicFrame rail={rail} top={top}>
        <StepCard title="Which school is it about?" kicker="Step 1 of 5">
          <div role="status" aria-busy="true" aria-label="Loading schools" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-[68px] animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-800" />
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
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back
        </button>
      ) : (
        <span className="hidden text-xs text-slate-500 dark:text-gray-400 sm:block">No account needed</span>
      )}
      {last ? (
        <button type="button" className={btn.primary} onClick={() => void send()} disabled={sending}>
          {sending ? <Spin /> : <Send className="h-4 w-4" aria-hidden />}
          {sending ? "Sending…" : draft.schools.length > 1 ? `Send to ${draft.schools.length} schools` : "Send"}
        </button>
      ) : (
        <button type="button" className={btn.primary} onClick={next}>
          Continue <ArrowRight className="h-4 w-4" aria-hidden />
        </button>
      )}
    </>
  );

  const titles: Record<StepKey, string> = {
    schools: "Which school is it about?",
    you: "About you",
    children: "Your children",
    concern: "What is it about?",
    send: "Check and send",
  };

  return (
    <PublicFrame rail={rail} top={top}>
      <StepCard title={titles[step]} kicker={`Step ${idx + 1} of ${STEPS.length}`} footer={footer} bodyRef={bodyRef}>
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
            key={step}
            custom={dir}
            initial={reduced ? false : { opacity: 0, x: 16 * dir }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 * dir }}
            transition={{ duration: 0.18 }}
          >
            {step === "schools" && <StepSchools schools={schools} draft={draft} set={set} error={errorFor("schools")} max={l.maxSchools} />}
            {step === "you" && (
              <StepYou draft={draft} set={set} touch={touch} errorFor={errorFor} okFor={okFor} cfg={cfg} onSwitched={(c) => showToast(`Country set to ${countryOptions().find((x) => x.code === c)?.name ?? c}`, "info")} />
            )}
            {step === "children" && <StepChildren draft={draft} set={set} touch={touch} errorFor={errorFor} okFor={okFor} picked={picked} max={l.maxStudents} />}
            {step === "concern" && <StepConcern draft={draft} set={set} touch={touch} errorFor={errorFor} okFor={okFor} cfg={cfg} />}
            {step === "send" && (
              <StepSend
                draft={draft}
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

const RailDone: React.FC = () => (
  <div>
    <h2 className="text-2xl font-semibold leading-tight">Thank you. Your concern is with the school.</h2>
    <p className="mt-2 text-sm text-blue-100">Keep your reference and access code: they open your case on any device.</p>
  </div>
);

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
        <p className="text-sm text-slate-600 dark:text-gray-300">Children in different schools? Pick them all: each school gets only its own part.</p>
        <span className={cx("shrink-0 rounded-full px-3 py-1 text-xs font-semibold", draft.schools.length ? "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300" : "bg-slate-100 text-slate-500 dark:bg-gray-800 dark:text-gray-400")}>
          {draft.schools.length} of {max} picked
        </span>
      </div>
      {schools.length > 6 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search school or district" aria-label="Search schools" className={cx(input(), "pl-10")} />
        </div>
      )}
      <div data-invalid={!!error} tabIndex={error ? -1 : undefined} className="focus:outline-none">
        {!schools.length ? (
          <p className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-gray-700">No school takes concerns online yet.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Schools">
            {shown.map((s) => {
              const on = draft.schools.includes(s.slug);
              const full = !on && draft.schools.length >= max;
              return (
                <li key={s.slug}>
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={full}
                    onClick={() => toggle(s.slug)}
                    className={cx(
                      "flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      on ? "border-blue-600 bg-blue-50 dark:border-blue-500 dark:bg-blue-500/10" : "border-slate-200 bg-white hover:border-blue-300 dark:border-gray-700 dark:bg-gray-900 dark:hover:border-blue-500/50",
                      full && "cursor-not-allowed opacity-50",
                    )}
                  >
                    {s.logoUrl ? (
                      <img src={s.logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-full border border-slate-100 bg-white object-contain p-0.5 dark:border-gray-700" />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-200">{initials(s.name)}</span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{s.name}</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-gray-400">{s.district ?? "Rwanda"}</span>
                    </span>
                    <span className={cx("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors", on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 dark:border-gray-600")}>
                      {on && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />}
                    </span>
                  </button>
                </li>
              );
            })}
            {!shown.length && <li className="col-span-full py-6 text-center text-sm text-slate-500">No school matches “{q}”.</li>}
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

const StepYou: React.FC<StepProps & { cfg: DeskConfig; onSwitched: (c: CountryCode) => void }> = ({ draft, set, touch, errorFor, okFor, cfg, onSwitched }) => {
  const suggestion = emailSuggestion(draft.email);
  return (
    <div className="grid gap-x-6 gap-y-5 lg:grid-cols-2">
      <Field label="Full name" error={errorFor("parentName")} ok={!!draft.parentName && okFor("parentName")}>
        {(id, d) => (
          <input
            id={id}
            aria-describedby={d}
            aria-invalid={!!errorFor("parentName")}
            autoComplete="name"
            value={draft.parentName}
            onChange={(e) => set("parentName", e.target.value)}
            onBlur={() => touch("parentName")}
            placeholder="First and last name"
            maxLength={cfg.limits.nameMax + 10}
            className={input(errorFor("parentName"), !!draft.parentName && okFor("parentName"))}
          />
        )}
      </Field>
      <div>
        <p className="mb-1.5 text-sm font-medium text-slate-800 dark:text-gray-100">You are the child's</p>
        <Pills<Relationship>
          label="Relationship to the child"
          value={draft.relationship}
          onChange={(v) => set("relationship", v)}
          error={errorFor("relationship")}
          options={cfg.relationships.map((r) => ({ value: r, label: RELATIONSHIP_LABEL[r] }))}
        />
        {errorFor("relationship") && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{errorFor("relationship")}</p>}
      </div>
      <Field label="Mobile number" error={errorFor("phone")} ok={!!draft.phone && okFor("phone")} hint="The school may call or text this number.">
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
        label="E-mail"
        error={errorFor("email")}
        ok={!!draft.email && okFor("email")}
        hint={
          suggestion ? (
            <span>
              Did you mean{" "}
              <button type="button" className="font-semibold text-blue-700 underline underline-offset-2 dark:text-blue-300" onClick={() => set("email", suggestion)}>
                {suggestion}
              </button>
              ?
            </span>
          ) : (
            "Your reference, code and every reply come here."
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
        <p className="mb-1.5 text-sm font-medium text-slate-800 dark:text-gray-100">Best way to reach you</p>
        <Pills<ContactPref>
          label="Best way to reach you"
          size="sm"
          value={draft.contactPref}
          onChange={(v) => set("contactPref", v)}
          error={errorFor("contactPref")}
          options={cfg.contactPrefs.map((c) => ({ value: c, label: CONTACT[c].label, icon: CONTACT[c].icon, disabled: c === "SMS" && !cfg.smsAvailable, note: c === "SMS" && !cfg.smsAvailable ? "soon" : undefined }))}
        />
        {errorFor("contactPref") && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{errorFor("contactPref")}</p>}
      </div>
      <div>
        <p className="mb-1.5 text-sm font-medium text-slate-800 dark:text-gray-100">Language</p>
        <Pills label="Language for replies" size="sm" value={draft.language} onChange={(v) => set("language", v)} options={LANGS} />
      </div>
    </div>
  );
};

const StepChildren: React.FC<StepProps & { picked: DeskSchool[]; max: number }> = ({ draft, set, touch, errorFor, okFor, picked, max }) => {
  const many = picked.length > 1;
  const update = (i: number, patch: Partial<{ name: string; school: string }>) => set("students", draft.students.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const add = () => {
    if (draft.students.length >= max) return;
    // A new row goes to the school that has no child yet, if any.
    const free = picked.find((p) => !draft.students.some((s) => s.school === p.slug));
    set("students", [...draft.students, { name: "", school: many ? free?.slug ?? "" : picked[0]?.slug ?? "" }]);
    window.setTimeout(() => document.querySelector<HTMLInputElement>(`[data-child="${draft.students.length}"]`)?.focus(), 40);
  };
  const remove = (i: number) => set("students", draft.students.filter((_, j) => j !== i));
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-gray-300">
        Write each child's name as the school knows it. {many ? "Tap the school each child attends." : ""} No class or ID needed: the school finds them.
      </p>
      <ul className="grid gap-3 xl:grid-cols-2">
        {draft.students.map((s, i) => {
          const nameErr = errorFor(`students.${i}.name`);
          const schoolErr = errorFor(`students.${i}.school`);
          return (
            <li key={i} className="rounded-2xl border border-slate-200 p-3 dark:border-gray-700">
              <div className="flex items-start gap-2">
                <span className="mt-2.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-blue-700 dark:bg-blue-500/10 dark:text-blue-300">{i + 1}</span>
                <Field label={`Child ${i + 1}`} error={nameErr} ok={!!s.name && okFor(`students.${i}.name`)} className="min-w-0 flex-1 [&_label]:sr-only [&>div:first-child]:mb-0">
                  {(id, d) => (
                    <input
                      id={id}
                      data-child={i}
                      aria-label={`Child ${i + 1} name`}
                      aria-describedby={d}
                      aria-invalid={!!nameErr}
                      value={s.name}
                      onChange={(e) => update(i, { name: e.target.value })}
                      onBlur={() => touch(`students.${i}.name`)}
                      placeholder="Child's full name"
                      autoComplete="off"
                      className={input(nameErr, !!s.name && okFor(`students.${i}.name`))}
                    />
                  )}
                </Field>
                {draft.students.length > 1 && (
                  <button type="button" className={cx(btn.icon, "mt-0.5")} aria-label={`Remove child ${i + 1}`} onClick={() => remove(i)}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>
              {many && (
                <div className="mt-2 pl-8" data-invalid={!!schoolErr} tabIndex={schoolErr ? -1 : undefined}>
                  <Pills
                    label={`School of child ${i + 1}`}
                    size="sm"
                    value={s.school}
                    onChange={(v) => update(i, { school: v })}
                    error={schoolErr}
                    options={picked.map((p) => ({ value: p.slug, label: p.name, icon: School }))}
                  />
                  {schoolErr && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{schoolErr}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {errorFor("students") && (
        <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
          {errorFor("students")}
        </p>
      )}
      {draft.students.length < max && (
        <button type="button" className={btn.soft} onClick={add}>
          <Plus className="h-4 w-4" aria-hidden /> Add another child
        </button>
      )}
    </div>
  );
};

const StepConcern: React.FC<StepProps & { cfg: DeskConfig }> = ({ draft, set, touch, errorFor, okFor, cfg }) => {
  const l = cfg.limits;
  const cat = cfg.categories.find((c) => c.key === draft.category);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div>
        <p className="mb-2 text-sm font-medium text-slate-800 dark:text-gray-100">It is about</p>
        <div role="radiogroup" aria-label="What it is about" data-invalid={!!errorFor("category")} tabIndex={errorFor("category") ? -1 : undefined} className="grid grid-cols-2 gap-2 focus:outline-none">
          {cfg.categories.map((c) => {
            const Icon = CATEGORY_ICONS[c.key] ?? HelpCircle;
            const on = draft.category === c.key;
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => set("category", c.key)}
                className={cx(
                  "flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-left text-[13px] font-medium leading-tight transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-blue-500/10",
                )}
              >
                <Icon className={cx("h-4 w-4 shrink-0", on ? "text-white" : "text-blue-600 dark:text-blue-400")} aria-hidden />
                {c.label}
              </button>
            );
          })}
        </div>
        {errorFor("category") && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{errorFor("category")}</p>}
        <AnimatePresence>
          {cat && (cat.urgent || cat.handledBy === "AMASHURI") && (
            <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-3 rounded-2xl bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-500/10 dark:text-blue-100">
              {cat.urgent
                ? "Marked urgent. The school's safeguarding team is told at once and replies within 4 hours. If a child is in danger now, call 116 or the police on 112."
                : "Amashuri's support team answers this one, not the school."}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      <div className="flex flex-col gap-5">
        <Field label="Title" error={errorFor("subject")} ok={!!draft.subject && okFor("subject")} counter={<Counter value={draft.subject} min={l.subjectMin} max={l.subjectMax} />}>
          {(id, d) => (
            <input
              id={id}
              aria-describedby={d}
              aria-invalid={!!errorFor("subject")}
              value={draft.subject}
              onChange={(e) => set("subject", e.target.value)}
              onBlur={() => touch("subject")}
              placeholder="e.g. Maths mark missing on the report"
              maxLength={l.subjectMax + 20}
              className={input(errorFor("subject"), !!draft.subject && okFor("subject"))}
            />
          )}
        </Field>
        <Field
          label="What happened?"
          error={errorFor("description")}
          ok={!!draft.description && okFor("description")}
          counter={<Counter value={draft.description} min={l.descriptionMin} max={l.descriptionMax} />}
          hint="When, who and what you would like the school to do. Facts help most."
          className="flex flex-1 flex-col"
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
              placeholder="Describe the problem in a few sentences."
              className={cx(input(errorFor("description"), !!draft.description && okFor("description")), "min-h-[150px] resize-y lg:min-h-[180px]")}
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
}> = ({ draft, picked, cfg, consent, setConsent, consentError, onCaptcha, edit }) => {
  const cat = cfg.categories.find((c) => c.key === draft.category);
  const country = countryOptions().find((c) => c.code === draft.phoneCountry);
  const childrenOf = (slug: string) => draft.students.filter((s) => (picked.length === 1 ? true : s.school === slug)).map((s) => cleanLine(s.name));
  const EditBtn: React.FC<{ to: StepKey; label: string }> = ({ to, label }) => (
    <button type="button" onClick={() => edit(to)} className="rounded-full px-2 py-0.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-500/10" aria-label={`Edit ${label}`}>
      Edit
    </button>
  );
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">{cat?.label ?? "Concern"}</p>
            <EditBtn to="concern" label="the concern" />
          </div>
          <p className="mt-1 font-semibold">{cleanLine(draft.subject)}</p>
          <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-slate-600 dark:text-gray-300">{draft.description.trim()}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">From</p>
            <EditBtn to="you" label="your details" />
          </div>
          <p className="mt-1 font-semibold">
            {cleanLine(draft.parentName)} <span className="font-normal text-slate-500">· {draft.relationship ? RELATIONSHIP_LABEL[draft.relationship as Relationship] : ""}</span>
          </p>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-gray-300">
            {country?.flag} {internationalPhone(draft.phone, draft.phoneCountry)} · {draft.email}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 p-4 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">
              {picked.length > 1 ? `${picked.length} cases, one per school` : "Goes to"}
            </p>
            <EditBtn to="children" label="the children" />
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
          {picked.length > 1 && <p className="mt-2 text-xs text-slate-500 dark:text-gray-400">Each school sees only its own children and never the other schools.</p>}
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <ol className="space-y-3 rounded-2xl bg-blue-50 p-4 text-sm text-blue-950 dark:bg-blue-500/10 dark:text-blue-50">
          {[
            "You get a reference and a 6-digit access code, also by e-mail.",
            cat?.urgent ? "The safeguarding team replies within 4 hours." : "The school replies within two school days.",
            "Follow every reply at amashuri.com/parents/track.",
          ].map((t, i) => (
            <li key={i} className="flex gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-semibold text-white">{i + 1}</span>
              {t}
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
            I agree that {picked.length > 1 ? "these schools" : "the school"} and Amashuri may use these details to handle my concern. They are deleted two years after it is closed.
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

export default ParentDeskPage;
