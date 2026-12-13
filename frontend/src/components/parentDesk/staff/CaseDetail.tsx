/**
 * One parent case, for the school inbox and the platform console (PARENT_HELP_DESK_PLAN.md §7.2).
 * What each person may do comes from the server (`can`, `nextStatuses`, `replyStatuses`):
 * this screen only shows those actions.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Clock,
  Eye,
  FileText,
  PenLine,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  SlidersHorizontal,
  Ban,
  Check,
  CheckCircle2,
  Link2,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  Search,
  Send,
  ShieldAlert,
  StickyNote,
  Undo2,
  UserPlus,
  X,
  XCircle,
  Lightbulb,
} from "lucide-react";
import { parsePhoneNumberFromString } from "libphonenumber-js/mobile";
import SelectField from "../../ui/SelectField";
import { useToast } from "../../../contexts/ToastContext";
import {
  STAFF_STATUS,
  schoolDesk,
  type ActionBody,
  type CaseDetailView,
  type CaseStatus,
  type DeskApi,
  type DeskTemplate,
  type Priority,
} from "../../../api/parentDesk";
import type { Viewer } from "./useDeskLive";

/** Unsent replies survive switching cases and reloads (this browser only). */
const DRAFT_KEY = (id: number) => `amashuri.parentDesk.draft.${id}`;
const readDraft = (id: number) => {
  try {
    return localStorage.getItem(DRAFT_KEY(id)) ?? "";
  } catch {
    return "";
  }
};
const writeDraft = (id: number, text: string) => {
  try {
    if (text.trim()) localStorage.setItem(DRAFT_KEY(id), text);
    else localStorage.removeItem(DRAFT_KEY(id));
  } catch {
    /* private mode */
  }
};
/** Saved replies are loaded once per desk and shared by every case. */
const templateCache = new WeakMap<object, Promise<DeskTemplate[]>>();
const fill = (body: string, c: CaseDetailView) =>
  body
    .replace(/\{parent\}/g, c.parentName.split(" ")[0] || c.parentName)
    .replace(/\{children\}/g, c.students.map((x) => x.name).join(", "))
    .replace(/\{reference\}/g, c.reference)
    .replace(/\{school\}/g, c.schoolName);
import { Avatar, OverdueChip, PriorityChip, STATUS_META, StatusChip, Tip, btn, card, cx, dueText, field, when } from "./deskUi";

const REL: Record<string, string> = { MOTHER: "Mother", FATHER: "Father", GUARDIAN: "Guardian", OTHER: "Other" };
const PREF: Record<string, string> = { CALL: "a call", WHATSAPP: "WhatsApp", EMAIL: "e-mail", SMS: "SMS" };

type Panel = null | "assign" | "escalate" | "reject" | "return" | "triage";

const CaseDetail: React.FC<{
  desk: DeskApi;
  scope: "SCHOOL" | "PLATFORM";
  id: number;
  categories?: Array<{ key: string; label: string }>;
  onBack?: () => void;
  onChanged: () => void;
  onOpen?: (id: number) => void;
  /** Where this case sits in the list, for the previous / next arrows. */
  nav?: { index: number; total: number; prev?: () => void; next?: () => void };
  /** Goes up when the live stream says this case changed: reload it quietly. */
  liveTick?: number;
  /** Other staff on this case right now. */
  viewers?: Viewer[];
}> = ({ desk, scope, id, categories, onBack, onChanged, onOpen, nav, liveTick = 0, viewers }) => {
  const { showToast } = useToast();
  const [c, setC] = useState<CaseDetailView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setTextState] = useState(() => readDraft(id));
  const [after, setAfter] = useState<CaseStatus | "">("");
  const [panel, setPanel] = useState<Panel>(null);
  // Phones: the composer stays a one-line bar until tapped, so the case has the screen.
  const [composing, setComposing] = useState(() => !!readDraft(id));
  const compact = useCompactScreen();
  const [templates, setTemplates] = useState<DeskTemplate[] | null>(null);
  const [pickTpl, setPickTpl] = useState(false);
  const typedAt = useRef(0);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  /** Opens the reply box (also on phones) and puts the cursor in it. */
  const startReply = (withTemplates = false) => {
    setMode("reply");
    setComposing(true);
    window.setTimeout(() => replyRef.current?.focus(), 50);
    if (withTemplates && !pickTpl) void openTemplates();
  };
  const typingSent = useRef(false);
  const setText = (v: string) => {
    setTextState(v);
    if (mode === "reply") writeDraft(id, v);
    typedAt.current = Date.now();
    if (!typingSent.current && v.trim()) {
      typingSent.current = true;
      void desk.presence(id, { typing: true }).catch(() => undefined);
    }
  };

  // Presence: say we are here every 15 s (and whether we are typing); leave when closing.
  useEffect(() => {
    const beat = () => {
      const typing = Date.now() - typedAt.current < 8_000;
      typingSent.current = typing;
      void desk.presence(id, { typing }).catch(() => undefined);
    };
    beat();
    const t = window.setInterval(() => document.visibilityState === "visible" && beat(), 15_000);
    return () => {
      window.clearInterval(t);
      void desk.presence(id, { leave: true }).catch(() => undefined);
    };
  }, [desk, id]);

  // Someone else changed this case: reload it without the skeleton, keeping what is typed.
  const firstTick = useRef(liveTick);
  useEffect(() => {
    if (liveTick === firstTick.current) return;
    let gone = false;
    desk
      .detail(id)
      .then((d) => !gone && setC(d))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [desk, id, liveTick]);

  const openTemplates = async () => {
    setPickTpl((v) => !v);
    if (templates) return;
    let p = templateCache.get(desk);
    if (!p) {
      p = desk.templates();
      templateCache.set(desk, p);
      p.catch(() => templateCache.delete(desk));
    }
    try {
      setTemplates(await p);
    } catch {
      setTemplates([]);
      showToast("Couldn't load the saved replies.", "error");
    }
  };

  useEffect(() => {
    let gone = false;
    setC(null);
    setError(null);
    setAfter("");
    setPanel(null);
    desk
      .detail(id)
      .then((d) => {
        if (gone) return;
        setC(d);
        setMode(d.can.reply ? "reply" : "note");
        if (!d.can.reply) setTextState("");
      })
      .catch((e) => !gone && setError(e?.message || "Couldn't open this case."));
    return () => {
      gone = true;
    };
  }, [desk, id]);

  const run = async (key: string, body: ActionBody, ok: string) => {
    setBusy(key);
    try {
      const d = await desk.act(body, id);
      setC(d);
      onChanged();
      setPanel(null);
      if (d.delivery && !d.delivery.email) showToast(`${ok}, but the e-mail to the parent failed. Call them instead.`, "warning");
      else showToast(ok, "success");
      return true;
    } catch (e: any) {
      showToast(e?.message || "That didn't work. Try again.", "error");
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (error)
    return (
      <div className="p-6 text-sm text-slate-600 dark:text-gray-300">
        {onBack && (
          <button type="button" className={cx(btn.ghost, "mb-4")} onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back
          </button>
        )}
        {error}
      </div>
    );
  if (!c)
    return (
      <div role="status" aria-busy="true" aria-label="Loading the case" className="space-y-4 p-5">
        <div className="h-4 w-32 animate-pulse rounded-full bg-slate-100 dark:bg-gray-700" />
        <div className="h-6 w-2/3 animate-pulse rounded-full bg-slate-100 dark:bg-gray-700" />
        <div className="h-24 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-700" />
        <div className="h-40 animate-pulse rounded-2xl bg-slate-100 dark:bg-gray-700" />
      </div>
    );

  const digits = (c.phone ?? "").replace(/[^\d]/g, "");
  const send = async () => {
    const t = text.trim();
    if (t.length < 2) return showToast("Write a message first.", "error");
    const ok =
      mode === "note"
        ? await run("send", { action: "note", text: t }, "Note added")
        : await run("send", { action: "reply", text: t, ...(after ? { status: after } : {}) }, after === "RESOLVED" ? "Resolved and sent to the parent" : "Reply sent to the parent");
    if (ok) {
      setTextState("");
      writeDraft(id, "");
      typedAt.current = 0;
      setAfter("");
      setComposing(false);
    }
  };

  const contact = !c.anonymised && (
    <div className="flex flex-wrap gap-1.5">
      <a href={`tel:${c.phone}`} className={btn.ghost}>
        <Phone className="h-3.5 w-3.5" aria-hidden /> Call
      </a>
      <a href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer" className={btn.ghost}>
        <MessageCircle className="h-3.5 w-3.5" aria-hidden /> WhatsApp
      </a>
      <a href={`mailto:${c.email}?subject=${encodeURIComponent(c.reference)}`} className={btn.ghost}>
        <Mail className="h-3.5 w-3.5" aria-hidden /> E-mail
      </a>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col" {...swipeBack(onBack)}>
      {/* toolbar */}
      <div className="flex min-h-[56px] items-center gap-1 border-b border-slate-100 px-2 py-2 dark:border-gray-800 sm:px-3">
        {onBack && (
          <Tip label="Back to the list (Esc)" align="start">
            <button type="button" className={cx(btn.icon, "h-10 w-10")} aria-label="Back to the list" onClick={onBack}>
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
          </Tip>
        )}
        <Actions c={c} scope={scope} busy={busy} panel={panel} setPanel={setPanel} run={run} />
        {nav && (
          <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-2 text-xs tabular-nums text-slate-500 dark:text-gray-400">
            <span className="hidden px-1 2xl:inline">
              {nav.index + 1} of {nav.total}
            </span>
            <Tip label="Previous case (k)" align="end">
              <button type="button" className={cx(btn.icon, "h-9 w-9")} disabled={!nav.prev} onClick={nav.prev} aria-label="Previous case">
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
            </Tip>
            <Tip label="Next case (j)" align="end">
              <button type="button" className={cx(btn.icon, "h-9 w-9")} disabled={!nav.next} onClick={nav.next} aria-label="Next case">
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </Tip>
          </div>
        )}
      </div>
      <AnimatePresence>
        {panel && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden border-b border-slate-100 px-3 pb-3 dark:border-gray-800 sm:px-5">
            <PanelBody panel={panel} c={c} busy={busy} run={run} close={() => setPanel(null)} categories={categories} />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {!!viewers?.length && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            role="status"
            className="flex items-center gap-2 overflow-hidden border-b border-amber-100 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100"
          >
            {viewers.some((v) => v.typing) ? <PenLine className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            <span className="truncate">
              {viewers.map((v) => v.name).join(", ")}{" "}
              {viewers.some((v) => v.typing)
                ? `${viewers.length === 1 ? "is" : "are"} writing a reply. Check before you answer.`
                : `${viewers.length === 1 ? "is" : "are"} also looking at this case.`}
            </span>
          </motion.p>
        )}
      </AnimatePresence>

      {/* body */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
          <h2 className="text-xl font-semibold leading-snug tracking-tight sm:text-2xl">{c.subject}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <StatusChip status={c.status} />
            <PriorityChip priority={c.priority} safety={c.safety} />
            {c.overdue && <OverdueChip />}
            {c.escalated && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:bg-blue-500/20 dark:text-blue-200">Escalated to Amashuri</span>}
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-gray-800 dark:text-gray-300">{c.categoryLabel}</span>
            <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-gray-400">{c.reference}</span>
          </div>
          <StatusTrack status={c.status} />
          {/* Below 2xl the parent card is far down: keep the ways to reach them at hand. */}
          {!c.anonymised && <div className="mt-4 2xl:hidden">{contact}</div>}

          <div className="mt-5 grid gap-5 2xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="min-w-0 space-y-4">
              {/* The parent's message, like an e-mail */}
              <article className={cx(card, "p-4 sm:p-5")}>
                <header className="flex items-start gap-3">
                  <Avatar name={c.parentName} status={c.status} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="font-semibold">{c.parentName}</span>
                      <span className="text-xs text-slate-500 dark:text-gray-400">
                        {REL[c.relationship] ?? c.relationship} of {c.students.map((s) => s.name).join(", ")}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-gray-400">
                      to {scope === "PLATFORM" ? c.schoolName : "your program"} · {when(c.createdAt)}
                      {!c.firstResponseAt && c.dueAt && ["RECEIVED", "UNDER_REVIEW", "IN_PROGRESS"].includes(c.status) && <> · first reply {dueText(c.dueAt)}</>}
                    </p>
                  </div>
                </header>
                <div className="mt-4">
                  <LongText text={c.description} />
                </div>
                {!!c.proposedSolution && (
                  <section className="mt-4 rounded-2xl bg-blue-50 p-3.5 dark:bg-blue-500/10" aria-label="Parent's suggested solution">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-blue-900 dark:text-blue-100">
                      <Lightbulb className="h-3.5 w-3.5" aria-hidden /> Parent's suggested solution
                    </p>
                    <p className="mt-1 whitespace-pre-line break-words text-sm text-blue-950 dark:text-blue-50">{c.proposedSolution}</p>
                  </section>
                )}
              </article>
              {c.siblings.length > 0 && (
                <section className="rounded-2xl bg-blue-50 p-3 text-sm text-blue-950 dark:bg-blue-500/10 dark:text-blue-50">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <Link2 className="h-4 w-4" aria-hidden />{" "}
                    {c.siblings.every((s) => s.subject === c.subject)
                      ? `Same parent, same concern, sent to ${c.siblings.length + 1} programs`
                      : `Sent together: ${c.siblings.length + 1} cases from this parent`}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.siblings.map((s) => (
                      <button key={s.id} type="button" onClick={() => onOpen?.(s.id)} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-mono text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:bg-gray-900 dark:text-blue-300">
                        {s.reference}
                        {s.subject && s.subject !== c.subject ? <span className="max-w-[14rem] truncate font-sans font-medium"> · {s.subject}</span> : null} · {STAFF_STATUS[s.status]}
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <Timeline c={c} />
              {!c.firstResponseAt && c.can.reply && !c.anonymised && !["RESOLVED", "CLOSED", "REJECTED"].includes(c.status) && (
                <section className="rounded-2xl border border-dashed border-blue-200 p-4 dark:border-blue-500/30 sm:p-5">
                  <p className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Clock className={cx("h-4 w-4", c.overdue ? "text-red-600" : "text-blue-600 dark:text-blue-400")} aria-hidden />
                    Next step: answer {c.parentName.split(" ")[0]}
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-gray-300">
                    {c.overdue ? "The first reply is late. " : c.dueAt ? `First reply ${dueText(c.dueAt)}. ` : ""}
                    The parent gets your reply by e-mail and on their tracking page.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={btn.primary} onClick={() => startReply()}>
                      <Send className="h-4 w-4" aria-hidden /> Write a reply
                    </button>
                    <button type="button" className={btn.ghost} onClick={() => startReply(true)}>
                      <FileText className="h-4 w-4" aria-hidden /> Use a saved reply
                    </button>
                  </div>
                </section>
              )}
            </div>
            <aside className="grid content-start gap-3 sm:grid-cols-2 2xl:grid-cols-1">
              <section className={cx(card, "p-4")}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">Parent</p>
                <p className="mt-1 font-semibold">{c.parentName}</p>
                <p className="text-xs text-slate-500 dark:text-gray-400">
                  {REL[c.relationship] ?? c.relationship} · prefers {PREF[c.contactPref] ?? c.contactPref} · {c.language === "rw" ? "Kinyarwanda" : c.language === "fr" ? "Français" : "English"}
                </p>
                {!c.anonymised && (
                  <>
                    <p className="mt-2 break-all text-sm tabular-nums">{c.phone ? parsePhoneNumberFromString(c.phone)?.formatInternational() ?? c.phone : ""}</p>
                    <p className="break-all text-sm">{c.email}</p>
                    {/* Below 2xl the same buttons sit under the title. */}
                    <div className="mt-3 hidden 2xl:block">{contact}</div>
                  </>
                )}
                {c.deliveryProblem && <p className="mt-3 rounded-xl bg-red-50 p-2 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">An e-mail to this parent failed. Reach them by phone.</p>}
              </section>
              <div className="grid content-start gap-3">
                <Students c={c} scope={scope} id={id} onChange={setC} onChanged={onChanged} />
                <section className={cx(card, "flex items-center gap-3 p-4")}>
                  {c.assignee ? <Avatar name={c.assignee.name} size="sm" /> : <span className="grid h-8 w-8 place-items-center rounded-full border border-dashed border-slate-300 text-slate-400 dark:border-gray-600"><UserPlus className="h-3.5 w-3.5" aria-hidden /></span>}
                  <span>
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">Handled by</span>
                    <span className="block text-sm font-medium">{c.assignee ? (c.mine ? `${c.assignee.name} (you)` : c.assignee.name) : <span className="text-slate-500">Nobody yet</span>}</span>
                  </span>
                </section>
              </div>
            </aside>
          </div>
        </div>
      </div>

      {/* composer */}
      {(c.can.reply || c.can.note) && !c.anonymised && compact && !composing && (
        <div className="border-t border-slate-100 bg-white px-3 py-2 dark:border-gray-800 dark:bg-gray-900">
          <button
            type="button"
            onClick={() => setComposing(true)}
            className="flex h-11 w-full items-center gap-2 rounded-full border border-slate-200 px-4 text-left text-sm text-slate-500 dark:border-gray-700 dark:text-gray-400"
          >
            {c.can.reply ? <Send className="h-4 w-4 text-blue-600" aria-hidden /> : <StickyNote className="h-4 w-4" aria-hidden />}
            {c.can.reply ? `Reply to ${c.parentName.split(" ")[0]}` : "Add an internal note"}
          </button>
        </div>
      )}
      {(c.can.reply || c.can.note) && !c.anonymised && (!compact || composing) && (
        <div className="border-t border-slate-100 bg-white px-3 py-3 dark:border-gray-800 dark:bg-gray-900 sm:px-5">
          <div className={cx("mx-auto max-w-5xl rounded-2xl border p-2 transition-colors", mode === "note" ? "border-dashed border-slate-300 bg-slate-50 dark:border-gray-600 dark:bg-gray-950/40" : "border-slate-200 focus-within:border-blue-500 dark:border-gray-700")}>
            <div role="tablist" aria-label="Message type" className="flex gap-1">
              {c.can.reply && (
                <button type="button" role="tab" aria-selected={mode === "reply"} onClick={() => (setMode("reply"), setTextState(readDraft(id)))} className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", mode === "reply" ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}>
                  <Send className="h-3.5 w-3.5" aria-hidden /> Reply to parent
                </button>
              )}
              {c.can.note && (
                <button type="button" role="tab" aria-selected={mode === "note"} onClick={() => (setMode("note"), setTextState(""))} className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", mode === "note" ? "bg-slate-800 text-white dark:bg-gray-200 dark:text-gray-900" : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}>
                  <StickyNote className="h-3.5 w-3.5" aria-hidden /> Internal note
                </button>
              )}
              <span className="ml-auto flex items-center gap-0.5">
                {mode === "reply" && (
                  <button
                    type="button"
                    onClick={() => void openTemplates()}
                    aria-expanded={pickTpl}
                    title="Insert a saved reply"
                    className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", pickTpl ? "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-200" : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden /> Saved replies
                  </button>
                )}
                {compact && (
                  <Tip label="Hide the reply box" side="top" align="end">
                    <button type="button" onClick={() => setComposing(false)} aria-label="Hide the reply box" className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-800">
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </Tip>
                )}
              </span>
            </div>
            <AnimatePresence>
              {pickTpl && mode === "reply" && (
                <motion.ul
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  aria-label="Saved replies"
                  className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-slate-100 dark:border-gray-800"
                >
                  {templates === null ? (
                    <li className="space-y-2 p-3" aria-busy="true">
                      <div className="h-3 w-1/3 animate-pulse rounded-full bg-slate-100 dark:bg-gray-700" />
                      <div className="h-3 w-2/3 animate-pulse rounded-full bg-slate-100 dark:bg-gray-700" />
                    </li>
                  ) : !templates.length ? (
                    <li className="p-3 text-xs text-slate-500">No saved replies yet.</li>
                  ) : (
                    templates.map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => {
                            const body = fill(t.body, c);
                            setText(text.trim() ? `${text.trimEnd()}\n\n${body}` : body);
                            setPickTpl(false);
                            showToast(`“${t.title}” added. Check it before sending.`, "info");
                          }}
                          className="block w-full rounded-full px-3 py-2 text-left hover:bg-blue-50 focus:bg-blue-50 focus:outline-none dark:hover:bg-blue-500/10 dark:focus:bg-blue-500/10"
                        >
                          <span className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-white">
                            {t.title}
                            {t.builtIn && <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-500 dark:bg-gray-800 dark:text-gray-400">Amashuri</span>}
                          </span>
                          <span className="block truncate text-xs text-slate-500 dark:text-gray-400">{fill(t.body, c)}</span>
                        </button>
                      </li>
                    ))
                  )}
                </motion.ul>
              )}
            </AnimatePresence>
            <textarea
              ref={replyRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && void send()}
              rows={text ? 4 : 2}
              autoFocus={compact && composing}
              maxLength={2000}
              aria-label={mode === "reply" ? "Reply to the parent" : "Internal note"}
              placeholder={mode === "reply" ? `Write to ${c.parentName.split(" ")[0]} — they get it by e-mail${c.contactPref === "SMS" ? " and SMS" : ""}` : "Only staff see notes"}
              className="mt-1 block w-full resize-none bg-transparent px-2 py-1.5 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white sm:text-sm"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              {mode === "reply" && c.replyStatuses.length > 0 ? (
                <div role="radiogroup" aria-label="After sending" className="flex flex-wrap items-center gap-1 text-xs">
                  <span className="mr-1 text-slate-500 dark:text-gray-400">Then</span>
                  {([["", "keep working"], ...c.replyStatuses.map((s) => [s, s === "AWAITING_PARENT" ? "wait for parent" : "mark resolved"])] as Array<[CaseStatus | "", string]>).map(([v, label]) => (
                    <button key={v || "keep"} type="button" role="radio" aria-checked={after === v} onClick={() => setAfter(v)} className={cx("rounded-full px-2.5 py-1 font-medium", after === v ? (v ? STATUS_META[v].chip : "bg-blue-50 text-blue-700 ring-1 ring-blue-300 dark:bg-blue-500/10 dark:text-blue-200") : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}>
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-xs text-slate-500 dark:text-gray-400">{mode === "note" ? <><Lock className="mr-1 inline h-3 w-3" aria-hidden />Never sent to the parent</> : text.trim() ? "Draft kept on this device" : ""}</span>
              )}
              <button type="button" className={btn.primary} disabled={!!busy || !text.trim()} onClick={() => void send()} title="Send (⌘/Ctrl + Enter)">
                {busy === "send" ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden /> : mode === "reply" ? <Send className="h-4 w-4" aria-hidden /> : <StickyNote className="h-4 w-4" aria-hidden />}
                {mode === "note" ? "Add note" : after === "RESOLVED" ? "Send and resolve" : "Send"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Where the case is on its way: New → Under review → In progress → Waiting → Resolved. */
const TRACK: CaseStatus[] = ["RECEIVED", "UNDER_REVIEW", "IN_PROGRESS", "AWAITING_PARENT", "RESOLVED"];
const StatusTrack: React.FC<{ status: CaseStatus }> = ({ status }) => {
  if (status === "REJECTED") return null;
  const at = status === "CLOSED" ? TRACK.length - 1 : TRACK.indexOf(status);
  return (
    <ol aria-label="Case progress" className="mt-4 grid grid-cols-5 gap-1.5">
      {TRACK.map((s, i) => {
        const m = STATUS_META[s];
        const done = i < at;
        const now = i === at;
        return (
          <li key={s} aria-current={now ? "step" : undefined} className="min-w-0">
            <span className={cx("block h-1.5 rounded-full", done || now ? m.dot : "bg-slate-200 dark:bg-gray-700", done && "opacity-60")} />
            <span className={cx("mt-1.5 hidden truncate text-[11px] sm:block", now ? "font-semibold text-slate-900 dark:text-white" : "text-slate-500 dark:text-gray-400")}>{STAFF_STATUS[s]}</span>
          </li>
        );
      })}
      {/* Phones: one full line instead of five cut-off labels. */}
      <li className="col-span-5 text-xs text-slate-500 dark:text-gray-400 sm:hidden" aria-hidden>
        Step {at + 1} of {TRACK.length} · <span className="font-semibold text-slate-900 dark:text-white">{STAFF_STATUS[status]}</span>
      </li>
    </ol>
  );
};

// ---------------------------------------------------------------------------

const Actions: React.FC<{ c: CaseDetailView; scope: "SCHOOL" | "PLATFORM"; busy: string | null; panel: Panel; setPanel: (p: Panel) => void; run: (k: string, b: ActionBody, ok: string) => Promise<boolean> }> = ({
  c,
  scope,
  busy,
  panel,
  setPanel,
  run,
}) => {
  const [menu, setMenu] = useState(false);
  const [moveMenu, setMoveMenu] = useState(false);
  const toggle = (p: Panel) => (setMenu(false), setPanel(panel === p ? null : p));
  const statusBtns = c.can.status ? c.nextStatuses.filter((s) => s !== "REJECTED") : [];
  const more: Array<{ key: Exclude<Panel, null>; label: string; icon: React.ElementType; danger?: boolean }> = [
    ...(c.can.triage ? [{ key: "triage" as const, label: "Priority & topic", icon: SlidersHorizontal }] : []),
    ...(c.can.escalate ? [{ key: "escalate" as const, label: "Escalate to Amashuri", icon: ArrowUpRight }] : []),
    ...(scope === "PLATFORM" && c.can.returnToSchool ? [{ key: "return" as const, label: "Return to program", icon: Undo2 }] : []),
    ...(c.can.reject ? [{ key: "reject" as const, label: "Reject", icon: Ban, danger: true }] : []),
  ];
  useEffect(() => {
    if (!menu && !moveMenu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as HTMLElement).closest("[data-desk-menu]")) (setMenu(false), setMoveMenu(false));
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => (document.removeEventListener("mousedown", close), document.removeEventListener("keydown", close));
  }, [menu, moveMenu]);
  if (!statusBtns.length && !c.can.assign && !more.length) return null;
  const tool = "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:text-gray-200 dark:hover:bg-gray-800";
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      {/* Phones: one "Move to" menu instead of unlabeled icons. */}
      {statusBtns.length > 0 && (
        <div className="relative shrink-0 sm:hidden" data-desk-menu>
          <button type="button" aria-haspopup="menu" aria-expanded={moveMenu} disabled={!!busy} className={tool} onClick={() => (setMenu(false), setMoveMenu((v) => !v))}>
            <ArrowRight className="h-4 w-4 text-slate-500 dark:text-gray-400" aria-hidden /> Move to <ChevronDown className="h-3.5 w-3.5" aria-hidden />
          </button>
          {moveMenu && (
            <ul role="menu" className="absolute left-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1 dark:border-gray-700 dark:bg-gray-900">
              {statusBtns.map((s) => {
                const reopen = s === "IN_PROGRESS" && c.status === "RESOLVED";
                const Icon = reopen ? Undo2 : s === "CLOSED" ? CheckCircle2 : STATUS_META[s].icon;
                return (
                  <li key={s} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => (setMoveMenu(false), void run(`status-${s}`, { action: "status", status: s }, `Moved to ${STAFF_STATUS[s].toLowerCase()}`))}
                      className="flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-gray-200 dark:hover:bg-gray-800"
                    >
                      <Icon className="h-4 w-4" aria-hidden /> {reopen ? "Reopen" : STAFF_STATUS[s]}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <div className="hidden min-w-0 items-center gap-1 sm:flex">
        {statusBtns.length > 0 && <span className="shrink-0 pl-1 pr-0.5 text-xs font-medium text-slate-400 dark:text-gray-500">Move to</span>}
        {statusBtns.map((s) => {
          const reopen = s === "IN_PROGRESS" && c.status === "RESOLVED";
          const Icon = reopen ? Undo2 : s === "CLOSED" ? CheckCircle2 : STATUS_META[s].icon;
          return (
            <button
              key={s}
              type="button"
              disabled={!!busy}
              className={cx(tool, "border border-slate-200 dark:border-gray-700")}
              aria-label={reopen ? "Reopen the case" : `Move to ${STAFF_STATUS[s]}`}
              onClick={() => void run(`status-${s}`, { action: "status", status: s }, `Moved to ${STAFF_STATUS[s].toLowerCase()}`)}
            >
              {busy === `status-${s}` ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" aria-hidden /> : <Icon className="h-4 w-4 text-slate-500 dark:text-gray-400" aria-hidden />}
              <span>{reopen ? "Reopen" : STAFF_STATUS[s]}</span>
            </button>
          );
        })}
      </div>
      <div className="flex shrink-0 items-center">
        {c.can.assign && (
          <Tip label={c.assignee ? "Give the case to someone else" : "Give the case to a staff member"}>
          <button type="button" aria-expanded={panel === "assign"} aria-label={c.assignee ? "Reassign" : "Assign"} className={cx(tool, panel === "assign" && "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-200")} onClick={() => toggle("assign")}>
            <UserPlus className="h-4 w-4 text-slate-500 dark:text-gray-400" aria-hidden /> <span className="hidden sm:inline">{c.assignee ? "Reassign" : "Assign"}</span>
          </button>
          </Tip>
        )}
      </div>
      {more.length > 0 && (
        <div className="relative shrink-0" data-desk-menu>
          <Tip label="More actions">
            <button type="button" aria-haspopup="menu" aria-expanded={menu} aria-label="More actions" className={cx(btn.icon, "h-9 w-9")} onClick={() => (setMoveMenu(false), setMenu((v) => !v))}>
              <MoreHorizontal className="h-4 w-4" aria-hidden />
            </button>
          </Tip>
          {menu && (
            <ul role="menu" className="absolute left-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1 dark:border-gray-700 dark:bg-gray-900">
              {more.map((m) => (
                <li key={m.key} role="none">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => toggle(m.key)}
                    className={cx("flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-sm", m.danger ? "text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10" : "text-slate-700 hover:bg-slate-100 dark:text-gray-200 dark:hover:bg-gray-800")}
                  >
                    <m.icon className="h-4 w-4" aria-hidden /> {m.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

const PanelBody: React.FC<{
  panel: Exclude<Panel, null>;
  c: CaseDetailView;
  busy: string | null;
  run: (k: string, b: ActionBody, ok: string) => Promise<boolean>;
  close: () => void;
  categories?: Array<{ key: string; label: string }>;
}> = ({ panel, c, busy, run, close, categories }) => {
  const [reason, setReason] = useState("");
  const [kind, setKind] = useState<"SPAM" | "OUT_OF_SCOPE" | "DUPLICATE">("OUT_OF_SCOPE");
  const [priority, setPriority] = useState<Priority>(c.priority);
  const [category, setCategory] = useState(c.category);
  const wrap = (children: React.ReactNode) => (
    <div className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-gray-700 dark:bg-gray-950/40">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold">{{ assign: "Who handles it?", escalate: "Escalate to Amashuri", reject: "Reject this case", return: "Return to the program", triage: "Priority and topic" }[panel]}</p>
        <button type="button" className={btn.icon} aria-label="Close" onClick={close}>
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {children}
    </div>
  );
  if (panel === "assign") return wrap(<StaffPicker current={c.assignee?.id ?? null} busy={!!busy} onPick={(id, name) => void run("assign", { action: "assign", userId: id }, id ? `Assigned to ${name}` : "Unassigned")} />);
  if (panel === "triage")
    return wrap(
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium">
          Priority
          <SelectField value={priority} onChange={(e) => setPriority(e.target.value as Priority)} className={cx(field, "mt-1 w-36")}>
            {(["LOW", "NORMAL", "HIGH", "URGENT"] as Priority[]).map((p) => (
              <option key={p} value={p}>
                {p[0] + p.slice(1).toLowerCase()}
              </option>
            ))}
          </SelectField>
        </label>
        {categories && (
          <label className="text-xs font-medium">
            Topic
            <SelectField value={category} onChange={(e) => setCategory(e.target.value)} className={cx(field, "mt-1 w-56")}>
              {categories.map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </SelectField>
          </label>
        )}
        <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void run("triage", { action: "triage", priority, category }, "Case updated")}>
          Save
        </button>
      </div>,
    );
  const need = panel === "reject" ? "Why (the parent sees this unless it is spam)" : panel === "escalate" ? "Why Amashuri should step in" : "Note for the program";
  return wrap(
    <div className="space-y-2">
      {panel === "reject" && (
        <div className="flex flex-wrap gap-1.5">
          {([["OUT_OF_SCOPE", "Not for this desk"], ["DUPLICATE", "Duplicate"], ["SPAM", "Spam (nothing sent)"]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={cx("rounded-full px-3 py-1 text-xs font-semibold", kind === k ? "bg-blue-600 text-white" : "border border-slate-200 text-slate-700 dark:border-gray-700 dark:text-gray-200")}>
              {l}
            </button>
          ))}
        </div>
      )}
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder={need} aria-label={need} className={cx(field, "resize-y")} />
      <div className="flex justify-end">
        <button
          type="button"
          disabled={!!busy || reason.trim().length < 3}
          className={cx(btn.primary, panel === "reject" && "bg-red-600 hover:bg-red-700")}
          onClick={() =>
            void run(
              panel,
              panel === "reject" ? { action: "reject", reason: reason.trim(), kind } : panel === "escalate" ? { action: "escalate", reason: reason.trim() } : { action: "return", reason: reason.trim() },
              panel === "reject" ? "Case rejected" : panel === "escalate" ? "Escalated to Amashuri" : "Returned to the program",
            )
          }
        >
          {panel === "reject" ? <XCircle className="h-4 w-4" aria-hidden /> : <ArrowUpRight className="h-4 w-4" aria-hidden />}
          {panel === "reject" ? "Reject" : panel === "escalate" ? "Escalate" : "Return"}
        </button>
      </div>
    </div>,
  );
};

const StaffPicker: React.FC<{ current: number | null; busy: boolean; onPick: (id: number | null, name: string) => void }> = ({ current, busy, onPick }) => {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Array<{ id: number; name: string; email: string | null }> | null>(null);
  useEffect(() => {
    let gone = false;
    const t = window.setTimeout(() => {
      schoolDesk
        .staff(q)
        .then((r) => !gone && setList(r))
        .catch(() => !gone && setList([]));
    }, 250);
    return () => {
      gone = true;
      window.clearTimeout(t);
    };
  }, [q]);
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search staff" aria-label="Search staff" className={cx(field, "pl-9")} autoFocus />
      </div>
      <ul className="mt-2 max-h-48 overflow-y-auto">
        {list === null ? (
          <li role="status" className="p-2 text-xs text-slate-500">
            Loading…
          </li>
        ) : !list.length ? (
          <li className="p-2 text-xs text-slate-500">No staff match.</li>
        ) : (
          list.map((s) => (
            <li key={s.id}>
              <button type="button" disabled={busy || s.id === current} onClick={() => onPick(s.id, s.name)} className="flex w-full items-center justify-between rounded-full px-3 py-1.5 text-left text-sm hover:bg-blue-50 disabled:opacity-60 dark:hover:bg-blue-500/10">
                <span>
                  <span className="font-medium">{s.name}</span>
                  {s.email && <span className="ml-2 text-xs text-slate-500">{s.email}</span>}
                </span>
                {s.id === current && <Check className="h-4 w-4 text-blue-600" aria-hidden />}
              </button>
            </li>
          ))
        )}
      </ul>
      {current && (
        <button type="button" disabled={busy} className={cx(btn.ghost, "mt-2")} onClick={() => onPick(null, "")}>
          Unassign
        </button>
      )}
    </div>
  );
};

const Students: React.FC<{ c: CaseDetailView; scope: "SCHOOL" | "PLATFORM"; id: number; onChange: (d: CaseDetailView) => void; onChanged: () => void }> = ({ c, scope, id, onChange, onChanged }) => {
  const { showToast } = useToast();
  const [open, setOpen] = useState<number | null>(null);
  const [sugg, setSugg] = useState<Array<{ id: number; name: string; exact: boolean }> | null>(null);
  const canMatch = scope === "SCHOOL" && c.can.match && !c.anonymised;
  const find = async (position: number) => {
    if (open === position) return setOpen(null);
    setOpen(position);
    setSugg(null);
    try {
      setSugg(await schoolDesk.suggestions(id, position));
    } catch (e: any) {
      setSugg([]);
      showToast(e?.message || "Couldn't search the roster.", "error");
    }
  };
  const match = async (position: number, userId: number | null) => {
    try {
      onChange(await schoolDesk.act({ action: "match", position, userId }, id));
      onChanged();
      setOpen(null);
      showToast(userId ? "Matched to the roster" : "Match removed", "success");
    } catch (e: any) {
      showToast(e?.message || "Couldn't save the match.", "error");
    }
  };
  return (
    <section className={cx(card, "p-4")}>
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">Children (as the parent wrote)</p>
      <ul className="mt-2 space-y-2">
        {c.students.map((s) => (
          <li key={s.position}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">
                {s.name}
                {s.grade && <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-gray-800 dark:text-gray-300">{s.grade}</span>}
              </span>
              {canMatch && !s.match && (
                <button type="button" onClick={() => void find(s.position)} className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-300">
                  Find in roster
                </button>
              )}
            </div>
            {s.match && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-blue-700 dark:text-blue-300">
                <Check className="h-3 w-3" aria-hidden /> {s.match.name}
                {canMatch && (
                  <button type="button" onClick={() => void match(s.position, null)} className="ml-1 text-slate-500 hover:text-red-600" aria-label="Remove match">
                    <X className="h-3 w-3" aria-hidden />
                  </button>
                )}
              </p>
            )}
            {open === s.position && (
              <ul className="mt-1.5 space-y-1 rounded-xl bg-slate-50 p-1.5 dark:bg-gray-900/60">
                {sugg === null ? (
                  <li role="status" className="px-2 py-1 text-xs text-slate-500">
                    Searching…
                  </li>
                ) : !sugg.length ? (
                  <li className="px-2 py-1 text-xs text-slate-500">No active student with that name.</li>
                ) : (
                  sugg.map((x) => (
                    <li key={x.id}>
                      <button type="button" onClick={() => void match(s.position, x.id)} className="flex w-full items-center justify-between rounded-full px-2.5 py-1 text-left text-xs hover:bg-blue-50 dark:hover:bg-blue-500/10">
                        {x.name}
                        {x.exact && <span className="rounded-full bg-blue-600 px-1.5 text-[10px] font-semibold text-white">exact</span>}
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

const Timeline: React.FC<{ c: CaseDetailView }> = ({ c }) => {
  const events = useMemo(() => c.events, [c.events]);
  return (
    <section aria-label="History">
      <ol className="space-y-3">
        {events.map((e) => {
          const isNote = e.kind === "NOTE";
          const fromParent = e.byKind === "PARENT";
          const LABEL: Record<string, string> = { ASSIGN: "Assigned", TRIAGE: "Triaged", MATCH: "Roster match", DEESCALATE: "Returned to the program", ACK: "Acknowledged", NOTICE: "Notice" };
          if (!e.text || ["STATUS", "ASSIGN", "TRIAGE", "MATCH", "ACK"].includes(e.kind))
            return (
              <li key={e.id} className="flex items-center gap-2 text-center text-xs text-slate-500 dark:text-gray-400">
                <span className="h-px flex-1 bg-slate-200 dark:bg-gray-700" />
                <span>
                  <span className="font-semibold">{e.to ? STAFF_STATUS[e.to] : LABEL[e.kind] ?? e.kind.replace(/_/g, " ").toLowerCase()}</span> · {e.by} · {when(e.at)}
                  {e.text && e.text !== "Received." && <span className="block">{e.text}</span>}
                </span>
                <span className="h-px flex-1 bg-slate-200 dark:bg-gray-700" />
              </li>
            );
          return (
            <li key={e.id} className={cx("flex", fromParent ? "justify-start" : "justify-end")}>
              <div
                className={cx(
                  "max-w-[90%] rounded-2xl px-4 py-2.5 text-sm",
                  isNote ? "border border-dashed border-slate-300 bg-white dark:border-gray-600 dark:bg-gray-900" : fromParent ? "bg-slate-100 dark:bg-gray-800" : "bg-blue-600 text-white",
                )}
              >
                <p className={cx("flex flex-wrap items-center gap-1.5 text-xs font-semibold", !isNote && !fromParent ? "text-blue-100" : "text-slate-500 dark:text-gray-400")}>
                  {isNote && <Lock className="h-3 w-3" aria-hidden />}
                  {e.by} · {when(e.at)}
                  {isNote && <span>· internal</span>}
                  {e.kind === "ESCALATE" && <ShieldAlert className="h-3 w-3" aria-hidden />}
                </p>
                <p className="mt-0.5 whitespace-pre-line">{e.text}</p>
                {e.delivery && (
                  <p className="mt-1.5 flex flex-wrap gap-1">
                    {e.delivery.map((d, i) => (
                      <span key={i} title={d.error ?? undefined} className={cx("rounded-full px-2 py-0.5 text-[10px] font-semibold", d.status === "FAILED" ? "bg-red-100 text-red-700" : "bg-white/20 text-current")}>
                        {d.channel === "EMAIL" ? "E-mail" : "SMS"} {d.status === "SENT" || d.status === "DELIVERED" ? "✓" : d.status === "FAILED" ? "failed" : d.status.toLowerCase()}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
};

/** Phones, upright or sideways: the reply box folds into a one-line bar there. */
const COMPACT = "(max-width: 639px), (max-height: 520px)";
function useCompactScreen() {
  const get = () => typeof window !== "undefined" && !!window.matchMedia?.(COMPACT).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    const m = window.matchMedia?.(COMPACT);
    if (!m) return;
    const f = () => setOn(m.matches);
    m.addEventListener?.("change", f);
    return () => m.removeEventListener?.("change", f);
  }, []);
  return on;
}

/** Swipe right from the left part of the screen to go back to the list (phones). */
function swipeBack(onBack?: () => void) {
  if (!onBack) return {};
  let x0 = 0;
  let y0 = 0;
  let on = false;
  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      on = window.innerWidth < 1024 && t.clientX < 80;
      x0 = t.clientX;
      y0 = t.clientY;
    },
    onTouchEnd: (e: React.TouchEvent) => {
      if (!on) return;
      on = false;
      const t = e.changedTouches[0];
      if (t.clientX - x0 > 80 && Math.abs(t.clientY - y0) < 60) onBack();
    },
  };
}

export default CaseDetail;

/** Descriptions may run to 100,000 characters: long ones open folded. */
const FOLD_AT = 1200;
const LongText: React.FC<{ text: string }> = ({ text }) => {
  const [all, setAll] = React.useState(false);
  const long = text.length > FOLD_AT;
  return (
    <div>
      <p className="whitespace-pre-line break-words text-sm leading-relaxed">{long && !all ? `${text.slice(0, FOLD_AT).trimEnd()}…` : text}</p>
      {long && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-2 rounded-full px-3 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-500/10"
        >
          {all ? "Show less" : `Show all (${text.length.toLocaleString("en")} characters)`}
        </button>
      )}
    </div>
  );
};
