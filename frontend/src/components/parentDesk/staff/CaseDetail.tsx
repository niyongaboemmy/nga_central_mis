/**
 * One parent case, for the school inbox and the platform console (PARENT_HELP_DESK_PLAN.md §7.2).
 * What each person may do comes from the server (`can`, `nextStatuses`, `replyStatuses`):
 * this screen only shows those actions.
 */
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowUpRight,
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
  type Priority,
} from "../../../api/parentDesk";
import { OverdueChip, PriorityChip, StatusChip, btn, card, cx, dueText, field, when } from "./deskUi";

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
}> = ({ desk, scope, id, categories, onBack, onChanged, onOpen }) => {
  const { showToast } = useToast();
  const [c, setC] = useState<CaseDetailView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState("");
  const [after, setAfter] = useState<CaseStatus | "">("");
  const [panel, setPanel] = useState<Panel>(null);

  useEffect(() => {
    let gone = false;
    setC(null);
    setError(null);
    setText("");
    setAfter("");
    setPanel(null);
    desk
      .detail(id)
      .then((d) => {
        if (gone) return;
        setC(d);
        setMode(d.can.reply ? "reply" : "note");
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
      setText("");
      setAfter("");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header */}
      <div className="border-b border-slate-100 px-4 py-3 dark:border-gray-700/40 sm:px-5">
        <div className="flex items-start gap-2">
          {onBack && (
            <button type="button" className={cx(btn.icon, "lg:hidden")} aria-label="Back to the list" onClick={onBack}>
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-300">{c.reference}</span>
              <StatusChip status={c.status} />
              <PriorityChip priority={c.priority} safety={c.safety} />
              {c.overdue && <OverdueChip />}
              {c.escalated && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:bg-blue-500/20 dark:text-blue-200">Escalated to Amashuri</span>}
            </div>
            <h2 className="mt-1 text-lg font-semibold leading-snug">{c.subject}</h2>
            <p className="text-xs text-slate-500 dark:text-gray-400">
              {c.categoryLabel} · {scope === "PLATFORM" ? `${c.schoolName} · ` : ""}received {when(c.createdAt)}
              {!c.firstResponseAt && c.dueAt && ["RECEIVED", "UNDER_REVIEW", "IN_PROGRESS"].includes(c.status) && <> · first reply {dueText(c.dueAt)}</>}
            </p>
          </div>
        </div>
        <Actions c={c} scope={scope} busy={busy} panel={panel} setPanel={setPanel} run={run} />
        <AnimatePresence>
          {panel && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <PanelBody panel={panel} c={c} busy={busy} run={run} close={() => setPanel(null)} categories={categories} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
          <div className="space-y-4">
            <section className={cx(card, "p-4")}>
              <LongText text={c.description} />
            </section>
            {c.siblings.length > 0 && (
              <section className="rounded-2xl bg-blue-50 p-3 text-sm text-blue-950 dark:bg-blue-500/10 dark:text-blue-50">
                <p className="flex items-center gap-1.5 font-semibold">
                  <Link2 className="h-4 w-4" aria-hidden /> Same parent, same concern, sent to {c.siblings.length + 1} schools
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {c.siblings.map((s) => (
                    <button key={s.id} type="button" onClick={() => onOpen?.(s.id)} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-mono text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:bg-gray-900 dark:text-blue-300">
                      {s.reference} · {STAFF_STATUS[s.status]}
                    </button>
                  ))}
                </div>
              </section>
            )}
            <Timeline c={c} />
          </div>
          <aside className="space-y-4">
            <section className={cx(card, "p-4")}>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">Parent</p>
              <p className="mt-1 font-semibold">{c.parentName}</p>
              <p className="text-xs text-slate-500 dark:text-gray-400">
                {REL[c.relationship] ?? c.relationship} · prefers {PREF[c.contactPref] ?? c.contactPref} · {c.language === "rw" ? "Kinyarwanda" : c.language === "fr" ? "Français" : "English"}
              </p>
              {!c.anonymised && (
                <>
                  <p className="mt-2 break-all text-sm tabular-nums">{c.phone ? parsePhoneNumberFromString(c.phone)?.formatInternational() ?? c.phone : ""}</p>
                  <p className="break-all text-sm">{c.email}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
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
                </>
              )}
              {c.deliveryProblem && <p className="mt-3 rounded-xl bg-red-50 p-2 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">An e-mail to this parent failed. Reach them by phone.</p>}
            </section>
            <Students c={c} scope={scope} id={id} onChange={setC} onChanged={onChanged} />
            <section className={cx(card, "p-4")}>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">Handled by</p>
              <p className="mt-1 text-sm font-medium">{c.assignee ? c.assignee.name : <span className="text-slate-500">Nobody yet</span>}</p>
            </section>
          </aside>
        </div>
      </div>

      {/* composer */}
      {(c.can.reply || c.can.note) && !c.anonymised && (
        <div className="border-t border-slate-100 px-4 py-3 dark:border-gray-700/40 sm:px-5">
          <div role="tablist" aria-label="Message type" className="mb-2 flex gap-1">
            {c.can.reply && (
              <button type="button" role="tab" aria-selected={mode === "reply"} onClick={() => setMode("reply")} className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", mode === "reply" ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}>
                <Send className="h-3.5 w-3.5" aria-hidden /> Reply to parent
              </button>
            )}
            {c.can.note && (
              <button type="button" role="tab" aria-selected={mode === "note"} onClick={() => setMode("note")} className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", mode === "note" ? "bg-slate-800 text-white dark:bg-gray-200 dark:text-gray-900" : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}>
                <StickyNote className="h-3.5 w-3.5" aria-hidden /> Internal note
              </button>
            )}
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && void send()}
            rows={3}
            maxLength={2000}
            aria-label={mode === "reply" ? "Reply to the parent" : "Internal note"}
            placeholder={mode === "reply" ? `Write to ${c.parentName.split(" ")[0]} — they get it by e-mail${c.contactPref === "SMS" ? " and SMS" : ""}` : "Only staff see notes"}
            className={cx(field, "resize-y", mode === "note" && "bg-amber-50/0 dark:bg-gray-900")}
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {mode === "reply" && c.replyStatuses.length > 0 ? (
              <div role="radiogroup" aria-label="After sending" className="flex flex-wrap items-center gap-1 text-xs">
                <span className="mr-1 text-slate-500 dark:text-gray-400">Then</span>
                {([["", "keep working"], ...c.replyStatuses.map((s) => [s, s === "AWAITING_PARENT" ? "wait for parent" : "mark resolved"])] as Array<[CaseStatus | "", string]>).map(([v, label]) => (
                  <button key={v || "keep"} type="button" role="radio" aria-checked={after === v} onClick={() => setAfter(v)} className={cx("rounded-full px-2.5 py-1 font-medium", after === v ? "bg-blue-50 text-blue-700 ring-1 ring-blue-300 dark:bg-blue-500/10 dark:text-blue-200" : "text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-800")}>
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-xs text-slate-500 dark:text-gray-400">{mode === "note" ? <><Lock className="mr-1 inline h-3 w-3" aria-hidden />Never sent to the parent</> : ""}</span>
            )}
            <button type="button" className={btn.primary} disabled={!!busy || !text.trim()} onClick={() => void send()}>
              {busy === "send" ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden /> : mode === "reply" ? <Send className="h-4 w-4" aria-hidden /> : <StickyNote className="h-4 w-4" aria-hidden />}
              {mode === "note" ? "Add note" : after === "RESOLVED" ? "Send and resolve" : "Send"}
            </button>
          </div>
        </div>
      )}
    </div>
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
  const toggle = (p: Panel) => setPanel(panel === p ? null : p);
  const statusBtns = c.can.status ? c.nextStatuses.filter((s) => s !== "REJECTED") : [];
  const has = statusBtns.length || c.can.assign || c.can.triage || c.can.escalate || c.can.reject || (scope === "PLATFORM" && c.can.returnToSchool);
  if (!has) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {statusBtns.map((s) => (
        <button key={s} type="button" disabled={!!busy} className={btn.ghost} onClick={() => void run(`status-${s}`, { action: "status", status: s }, `Moved to ${STAFF_STATUS[s].toLowerCase()}`)}>
          {s === "CLOSED" ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : s === "IN_PROGRESS" && c.status === "RESOLVED" ? <Undo2 className="h-3.5 w-3.5" aria-hidden /> : <Check className="h-3.5 w-3.5" aria-hidden />}
          {s === "IN_PROGRESS" && c.status === "RESOLVED" ? "Reopen" : STAFF_STATUS[s]}
        </button>
      ))}
      {c.can.assign && (
        <button type="button" aria-expanded={panel === "assign"} className={btn.ghost} onClick={() => toggle("assign")}>
          <UserPlus className="h-3.5 w-3.5" aria-hidden /> {c.assignee ? "Reassign" : "Assign"}
        </button>
      )}
      {c.can.triage && (
        <button type="button" aria-expanded={panel === "triage"} className={btn.ghost} onClick={() => toggle("triage")}>
          Priority & topic
        </button>
      )}
      {c.can.escalate && (
        <button type="button" aria-expanded={panel === "escalate"} className={btn.ghost} onClick={() => toggle("escalate")}>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /> Escalate
        </button>
      )}
      {scope === "PLATFORM" && c.can.returnToSchool && (
        <button type="button" aria-expanded={panel === "return"} className={btn.ghost} onClick={() => toggle("return")}>
          <Undo2 className="h-3.5 w-3.5" aria-hidden /> Return to school
        </button>
      )}
      {c.can.reject && (
        <button type="button" aria-expanded={panel === "reject"} className={cx(btn.ghost, "text-red-700 dark:text-red-300")} onClick={() => toggle("reject")}>
          <Ban className="h-3.5 w-3.5" aria-hidden /> Reject
        </button>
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
    <div className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-gray-700 dark:bg-gray-900/50">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold">{{ assign: "Who handles it?", escalate: "Escalate to Amashuri", reject: "Reject this case", return: "Return to the school", triage: "Priority and topic" }[panel]}</p>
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
  const need = panel === "reject" ? "Why (the parent sees this unless it is spam)" : panel === "escalate" ? "Why Amashuri should step in" : "Note for the school";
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
              panel === "reject" ? "Case rejected" : panel === "escalate" ? "Escalated to Amashuri" : "Returned to the school",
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
              <span className="text-sm font-medium">{s.name}</span>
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
          const LABEL: Record<string, string> = { ASSIGN: "Assigned", TRIAGE: "Triaged", MATCH: "Roster match", DEESCALATE: "Returned to the school", ACK: "Acknowledged", NOTICE: "Notice" };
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
