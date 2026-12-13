/**
 * The Parent Help Desk mail client, shared by the school inbox and the platform console.
 * Gmail-like: folders on the left, the list in the middle, the open case on the right.
 * The frame fills the screen under the app bar; only the folders, the list and the case
 * scroll. On phones it is one column at a time: folders as chips, the list, then the case.
 *
 * The folder and the open case live in the URL (?f=<folder>&case=<id>). The list refreshes
 * every minute and when the tab comes back. Keys: j / k next and previous case, Esc closes it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, ArrowUpDown, Bell, BellOff, Inbox, Link2, RefreshCw, Search, ShieldAlert, Tag, UserRound, X, type LucideIcon } from "lucide-react";
import { useViewportFit } from "../../elearning/ui/useViewportFit";
import { publicDesk, type CaseFilter, type CaseRowView, type DeskApi } from "../../../api/parentDesk";
import CaseDetail from "./CaseDetail";
import SelectField from "../../ui/SelectField";
import { Avatar, OverdueChip, PriorityChip, SkeletonRows, StatusChip, Tip, cx, dueText, shortWhen } from "./deskUi";
import { SOUND_KEY, announceDeskChange, playChime, soundOn, soundUndecided, useDeskLive } from "./useDeskLive";

const SORTS: Array<{ key: string; label: string }> = [
  { key: "", label: "Priority" },
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "due", label: "Reply due soonest" },
  { key: "updated", label: "Recently updated" },
];

/** "Updated 20 s ago", refreshed every few seconds. */
const Freshness: React.FC<{ mode: string; at: number }> = ({ mode, at }) => {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 5_000);
    return () => window.clearInterval(t);
  }, []);
  const secs = at ? Math.max(0, Math.round((Date.now() - at) / 1000)) : null;
  const ago = secs === null ? "" : secs < 10 ? "just now" : secs < 60 ? `${secs} s ago` : `${Math.round(secs / 60)} min ago`;
  const live = mode === "live";
  return (
    <span
      className="inline-flex items-center gap-1.5"
      title={live ? "Connected: new cases and replies appear by themselves" : "Not connected live: the list checks every minute"}
    >
      <span className="relative flex h-2 w-2" aria-hidden>
        {live && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />}
        <span className={cx("relative inline-flex h-2 w-2 rounded-full", live ? "bg-emerald-500" : mode === "connecting" ? "bg-amber-400" : "bg-slate-400")} />
      </span>
      {live ? "Live" : mode === "connecting" ? "Connecting" : "Updated"}
      {ago && <span className="text-slate-400 dark:text-gray-500">· {ago}</span>}
    </span>
  );
};

export interface Folder {
  key: string;
  label: string;
  icon: LucideIcon;
  filter: CaseFilter;
  count?: number;
  /** Red count: something is late or urgent. */
  alert?: boolean;
  /** Folders with the same group are listed under that heading. */
  group?: string;
}

const DeskWorkspace: React.FC<{
  desk: DeskApi;
  scope: "SCHOOL" | "PLATFORM";
  folders: Folder[];
  /** Top of the folder column: the desk's name and a line about it. */
  head: React.ReactNode;
  /** Bottom of the folder column: settings, export. */
  railFooter?: React.ReactNode;
  /** Above the list (alerts prompt). */
  listTop?: React.ReactNode;
  /** The reading pane when no case is open. */
  empty?: React.ReactNode;
  /** Replaces the list and the case (settings). */
  main?: React.ReactNode;
  onChanged?: () => void;
  /** Picking a folder also leaves `main`. */
  onFolder?: () => void;
}> = ({ desk, scope, folders, head, railFooter, listTop, empty, main, onChanged, onFolder }) => {
  const [params, setParams] = useSearchParams();
  const selected = Number(params.get("case")) || null;
  const folder = folders.find((f) => f.key === params.get("f")) ?? folders[0];
  const [q, setQ] = useState("");
  const topic = params.get("topic") ?? "";
  const sort = params.get("sort") ?? "";
  const filter = useMemo<CaseFilter>(
    () => ({ ...folder.filter, q: q.trim() || undefined, category: topic || folder.filter.category, sort: sort || undefined }),
    [folder, q, topic, sort],
  );
  const [updatedAt, setUpdatedAt] = useState(0);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [newCount, setNewCount] = useState(0);
  const [sound, setSound] = useState(soundOn);
  const [askSound, setAskSound] = useState(soundUndecided);
  const known = useRef<Set<number> | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [liveTick, setLiveTick] = useState(0);
  const [cases, setCases] = useState<CaseRowView[] | null>(null);
  const [restricted, setRestricted] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [categories, setCategories] = useState<Array<{ key: string; label: string }>>();
  const seq = useRef(0);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  // Low minimum so phones held sideways still get the fixed frame.
  const height = useViewportFit(frame, { gap: 16, min: 320 });

  const load = useCallback(
    async (manual = false) => {
      const n = ++seq.current;
      if (manual) setRefreshing(true);
      try {
        const out = await desk.cases(filter);
        if (n !== seq.current) return;
        // Cases that were not in the list before and are still new: highlight and count them.
        if (known.current) {
          const arrived = out.cases.filter((c) => !known.current!.has(c.id) && c.status === "RECEIVED").map((c) => c.id);
          if (arrived.length) {
            setFresh((f) => new Set([...f, ...arrived]));
            window.setTimeout(() => setFresh((f) => new Set([...f].filter((id) => !arrived.includes(id)))), 6_000);
            if ((listRef.current?.scrollTop ?? 0) > 40) setNewCount((k) => k + arrived.length);
            if (soundOn()) playChime();
          }
        }
        known.current = new Set(out.cases.map((c) => c.id));
        setCases(out.cases);
        setRestricted(out.restricted);
        setUpdatedAt(Date.now());
      } catch {
        if (n === seq.current) setCases((c) => c ?? []);
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [desk, JSON.stringify(filter)],
  );

  useEffect(() => {
    setCases(null);
    known.current = null;
    setNewCount(0);
    const t = window.setTimeout(() => void load(), filter.q ? 300 : 0);
    return () => window.clearTimeout(t);
  }, [load, filter.q]);

  // Live: the server says when a case changes; the list and counts reload shortly after
  // (several notices in a row make one reload). The open case reloads itself quietly.
  const pending = useRef<number | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const { mode, presence } = useDeskLive(desk, (m) => {
    if (pending.current) window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      pending.current = null;
      void load();
      onChanged?.();
      announceDeskChange();
    }, 400);
    if (m.id === selectedRef.current) setLiveTick((n) => n + 1);
  });
  useEffect(() => {
    // Polling stays as the safety net: every minute, or every 3 minutes while live.
    const tick = window.setInterval(() => document.visibilityState === "visible" && void load(), mode === "live" ? 180_000 : 60_000);
    const back = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", back);
    return () => (window.clearInterval(tick), document.removeEventListener("visibilitychange", back));
  }, [load, mode]);

  useEffect(() => {
    publicDesk
      .config()
      .then((c) => setCategories(c.categories.map(({ key, label }) => ({ key, label }))))
      .catch(() => undefined);
  }, []);

  const select = useCallback(
    (id: number | null) => {
      const next = new URLSearchParams(params);
      if (id) next.set("case", String(id));
      else next.delete("case");
      setParams(next, { replace: !id || !!selected });
    },
    [params, selected, setParams],
  );
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("case");
    setParams(next, { replace: true });
  };
  const toggleSound = (want?: boolean) => {
    const on = want ?? !sound;
    setSound(on);
    setAskSound(false);
    try {
      localStorage.setItem(SOUND_KEY, on ? "on" : "off");
    } catch {
      /* private mode */
    }
    if (on) playChime();
  };
  const showNew = () => {
    listRef.current?.scrollTo?.({ top: 0, behavior: "smooth" });
    setNewCount(0);
  };
  const pickFolder = (key: string) => {
    const next = new URLSearchParams();
    if (key !== folders[0].key) next.set("f", key);
    if (sort) next.set("sort", sort);
    setParams(next);
    setQ("");
    onFolder?.();
  };
  const changed = () => {
    void load();
    onChanged?.();
    announceDeskChange();
  };

  const index = cases && selected ? cases.findIndex((c) => c.id === selected) : -1;
  const step = useCallback(
    (by: number) => {
      if (!cases?.length) return;
      const i = index < 0 ? (by > 0 ? 0 : cases.length - 1) : index + by;
      if (i >= 0 && i < cases.length) select(cases[i].id);
    },
    [cases, index, select],
  );

  // j / k like a mail client; Esc goes back to the list. Never while typing.
  useEffect(() => {
    if (main) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "j") step(1);
      else if (e.key === "k") step(-1);
      else if (e.key === "Escape" && selected) select(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [main, step, select, selected]);

  // Keep the open case in view in the list.
  useEffect(() => {
    if (selected) document.getElementById(`desk-row-${selected}`)?.scrollIntoView?.({ block: "nearest" });
  }, [selected, cases]);

  const groups = useMemo(() => {
    const out: Array<{ group?: string; items: Folder[] }> = [];
    for (const f of folders) {
      const last = out[out.length - 1];
      if (last && last.group === f.group) last.items.push(f);
      else out.push({ group: f.group, items: [f] });
    }
    return out;
  }, [folders]);

  const showCase = !main && selected;

  return (
    <div
      ref={setFrame}
      style={height ? { height } : undefined}
      className={cx(
        "-mx-4 grid h-[calc(100dvh-6rem)] min-h-0 grid-cols-[minmax(0,1fr)] overflow-hidden border-y border-slate-200 bg-white dark:border-gray-800 dark:bg-gray-900 sm:mx-0 sm:rounded-3xl sm:border",
        main ? "2xl:grid-cols-[232px_minmax(0,1fr)]" : "lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)] 2xl:grid-cols-[232px_minmax(320px,400px)_minmax(0,1fr)]",
      )}
    >
      {/* Folders: a column on wide screens (2xl), chips above the list below that. */}
      <aside aria-label="Folders" className="hidden min-h-0 flex-col border-r border-slate-100 bg-slate-50/60 dark:border-gray-800 dark:bg-gray-950/40 2xl:flex">
        <div className="px-4 pb-3 pt-4">{head}</div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {groups.map((g, gi) => (
            <div key={gi} className={gi ? "mt-4" : undefined}>
              {g.group && <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-gray-500">{g.group}</p>}
              <ul className="space-y-0.5">
                {g.items.map((f) => (
                  <li key={f.key}>
                    <FolderButton f={f} active={!main && f.key === folder.key} onClick={() => pickFolder(f.key)} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        {railFooter && <div className="border-t border-slate-100 p-2 dark:border-gray-800">{railFooter}</div>}
      </aside>

      {main ? (
        <div className="min-h-0 overflow-y-auto">
          <div className="border-b border-slate-100 px-4 py-3 dark:border-gray-800 2xl:hidden">{head}</div>
          {main}
        </div>
      ) : (
        <>
          {/* The list */}
          <section aria-label="Cases" className={cx("min-h-0 flex-col border-slate-100 dark:border-gray-800 lg:flex lg:border-r", showCase ? "hidden" : "flex")}>
            <div className="space-y-2 border-b border-slate-100 px-3 pb-2 pt-3 dark:border-gray-800">
              <div className="2xl:hidden">{head}</div>
              <div className="flex items-center gap-1.5">
                <label className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search cases"
                    aria-label="Search cases by reference, parent, child or title"
                    title="Search by reference, parent, child or title"
                    className="h-10 w-full rounded-full border border-transparent bg-slate-100 pl-10 pr-9 text-base text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-gray-800 dark:text-white dark:placeholder:text-gray-400 dark:focus:bg-gray-900 sm:text-sm"
                  />
                  {q && (
                    <button type="button" onClick={() => setQ("")} aria-label="Clear the search" title="Clear the search" className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-slate-500 hover:bg-slate-200 dark:hover:bg-gray-700">
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  )}
                </label>
                <Tip label="Refresh the list" align="end">
                <button
                  type="button"
                  onClick={() => void load(true)}
                  aria-label="Refresh the list"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:bg-gray-800"
                >
                  <RefreshCw className={cx("h-4 w-4", refreshing && "animate-spin")} aria-hidden />
                </button>
                </Tip>
                <Tip label={sound ? "Sound on for new cases" : "Sound off for new cases"} align="end">
                <button
                  type="button"
                  onClick={() => toggleSound()}
                  aria-pressed={sound}
                  aria-label={sound ? "Sound on for new cases. Turn it off" : "Sound off. Play a sound for new cases"}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:bg-gray-800"
                >
                  {sound ? <Bell className="h-4 w-4" aria-hidden /> : <BellOff className="h-4 w-4" aria-hidden />}
                </button>
                </Tip>
              </div>
              {/* Folders as chips below 2xl */}
              <div className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1 2xl:hidden" role="tablist" aria-label="Folders">
                {folders.map((f) => {
                  const on = f.key === folder.key;
                  return (
                    <button
                      key={f.key}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      onClick={() => pickFolder(f.key)}
                      className={cx(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                        on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 text-slate-700 hover:border-blue-300 dark:border-gray-700 dark:text-gray-200",
                      )}
                    >
                      <f.icon className="h-3.5 w-3.5" aria-hidden />
                      {f.label}
                      {!!f.count && <span className={cx("tabular-nums", on ? "text-white/90" : f.alert ? "text-red-600 dark:text-red-400" : "text-slate-500 dark:text-gray-400")}>{f.count}</span>}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-1.5">
                <label className="relative min-w-0 flex-1" title="Show one topic only">
                  <Tag className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
                  <SelectField
                    aria-label="Topic"
                    value={topic}
                    onChange={(e) => setParam("topic", e.target.value)}
                    className={cx(
                      "h-8 w-full appearance-none truncate rounded-full border pl-8 pr-3 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      topic ? "border-blue-600 bg-blue-50 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200" : "border-slate-200 bg-white text-slate-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200",
                    )}
                  >
                    <option value="">All topics</option>
                    {categories?.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </SelectField>
                </label>
                <label className="relative min-w-0 flex-1" title="Order of the list">
                  <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
                  <SelectField
                    aria-label="Sort"
                    value={sort}
                    onChange={(e) => setParam("sort", e.target.value)}
                    className="h-8 w-full appearance-none truncate rounded-full border border-slate-200 bg-white pl-8 pr-3 text-xs font-medium text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
                  >
                    {SORTS.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </SelectField>
                </label>
              </div>
              <p className="flex items-center justify-between gap-2 px-1 text-xs text-slate-500 dark:text-gray-400">
                <span className="truncate">
                  <span className="font-semibold text-slate-700 dark:text-gray-200">{folder.label}</span>
                  <span className="tabular-nums">{cases ? ` · ${cases.length} ${cases.length === 1 ? "case" : "cases"}` : ""}</span>
                </span>
                <Freshness mode={mode} at={updatedAt} />
              </p>
            </div>
            {askSound && (
              <div className="flex items-center gap-2 border-b border-slate-100 bg-blue-50/60 px-4 py-2 text-xs text-blue-950 dark:border-gray-800 dark:bg-blue-500/10 dark:text-blue-100">
                <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">Play a short sound when a new case arrives?</span>
                <button type="button" onClick={() => toggleSound(true)} className="rounded-full bg-blue-600 px-3 py-1 font-semibold text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                  Turn on
                </button>
                <button type="button" onClick={() => toggleSound(false)} className="rounded-full px-2 py-1 font-semibold text-blue-800 hover:bg-blue-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-200 dark:hover:bg-blue-500/20">
                  No thanks
                </button>
              </div>
            )}
            {listTop}
            {restricted > 0 && (
              <p className="flex items-center gap-1.5 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-600 dark:border-gray-800 dark:bg-gray-950/40 dark:text-gray-300">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden />
                {restricted} child-safety {restricted === 1 ? "case is" : "cases are"} open for the safeguarding team only.
              </p>
            )}
            <div ref={listRef} onScroll={(e) => newCount && (e.currentTarget.scrollTop < 20) && setNewCount(0)} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <AnimatePresence>
                {newCount > 0 && (
                  <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="sticky top-2 z-10 flex justify-center">
                    <button
                      type="button"
                      onClick={showNew}
                      className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden /> {newCount} new {newCount === 1 ? "case" : "cases"}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
              {cases === null ? (
                <SkeletonRows />
              ) : !cases.length ? (
                <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-slate-500 dark:text-gray-400">
                  <span className="grid h-12 w-12 place-items-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                    <Inbox className="h-6 w-6" aria-hidden />
                  </span>
                  <p className="font-medium text-slate-700 dark:text-gray-200">{filter.q ? "No case matches the search" : "Nothing here"}</p>
                  <p className="text-xs">{filter.q ? "Try a reference, a parent's or a child's name." : folder.key === folders[0].key ? "Parents' new concerns appear here." : "Pick another folder."}</p>
                </div>
              ) : (
                <ul aria-label="Case list">
                  <AnimatePresence initial={false}>
                    {cases.map((c) => (
                      <motion.li
                        key={c.id}
                        id={`desk-row-${c.id}`}
                        layout="position"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.25 }}
                        className="overflow-hidden"
                      >
                        <Row c={c} scope={scope} active={selected === c.id} fresh={fresh.has(c.id)} onClick={() => select(c.id)} />
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </div>
          </section>

          {/* The reading pane */}
          <section aria-label="Case" className={cx("min-h-0 lg:block", showCase ? "block" : "hidden")}>
            {selected ? (
              <CaseDetail
                key={selected}
                desk={desk}
                scope={scope}
                id={selected}
                categories={categories}
                onBack={() => select(null)}
                onChanged={changed}
                onOpen={select}
                liveTick={liveTick}
                viewers={presence[selected]}
                nav={cases && index >= 0 ? { index, total: cases.length, prev: index > 0 ? () => step(-1) : undefined, next: index < cases.length - 1 ? () => step(1) : undefined } : undefined}
              />
            ) : (
              <div className="h-full overflow-y-auto">{empty}</div>
            )}
          </section>
        </>
      )}
    </div>
  );
};

const FolderButton: React.FC<{ f: Folder; active: boolean; onClick: () => void }> = ({ f, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-current={active ? "page" : undefined}
    className={cx(
      "flex w-full items-center gap-3 rounded-full px-3 py-2 text-left text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
      active ? "bg-blue-100 font-semibold text-blue-900 dark:bg-blue-500/20 dark:text-blue-100" : "text-slate-700 hover:bg-slate-200/60 dark:text-gray-300 dark:hover:bg-gray-800",
    )}
  >
    <f.icon className={cx("h-4 w-4 shrink-0", active ? "text-blue-700 dark:text-blue-300" : f.alert && f.count ? "text-red-600 dark:text-red-400" : "text-slate-500 dark:text-gray-400")} aria-hidden />
    <span className="min-w-0 flex-1 truncate">{f.label}</span>
    {!!f.count && (
      <span className={cx("tabular-nums text-xs", f.alert ? "rounded-full bg-red-600 px-1.5 py-px font-semibold text-white" : active ? "font-semibold" : "font-medium text-slate-500 dark:text-gray-400")}>{f.count}</span>
    )}
  </button>
);

const Row: React.FC<{ c: CaseRowView; scope: "SCHOOL" | "PLATFORM"; active: boolean; fresh?: boolean; onClick: () => void }> = ({ c, scope, active, fresh, onClick }) => {
  const unread = c.status === "RECEIVED";
  const open = !["RESOLVED", "CLOSED", "REJECTED"].includes(c.status);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={cx(
        "flex w-full gap-3 border-b border-slate-100 px-3 py-3 text-left transition-colors focus:outline-none focus-visible:bg-blue-50 dark:border-gray-800 dark:focus-visible:bg-blue-500/10",
        active ? "bg-blue-50 dark:bg-blue-500/10" : fresh ? "bg-blue-50/70 dark:bg-blue-500/10" : unread ? "bg-white hover:bg-slate-50 dark:bg-gray-900 dark:hover:bg-gray-800/60" : "bg-slate-50/40 hover:bg-slate-50 dark:bg-gray-900 dark:hover:bg-gray-800/60",
      )}
    >
      <Avatar name={c.parentName} status={c.status} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cx("min-w-0 flex-1 truncate text-sm", unread ? "font-bold text-slate-900 dark:text-white" : "font-medium text-slate-700 dark:text-gray-200")}>
            {c.parentName}
            {c.students.length > 0 && <span className="font-normal text-slate-500 dark:text-gray-400"> · {c.students.join(", ")}</span>}
          </span>
          <span className={cx("shrink-0 text-[11px] tabular-nums", unread ? "font-bold text-blue-700 dark:text-blue-300" : "text-slate-500 dark:text-gray-400")}>{shortWhen(c.createdAt)}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="New" />}
          <span className={cx("min-w-0 flex-1 truncate text-sm", unread ? "font-semibold text-slate-900 dark:text-white" : "text-slate-700 dark:text-gray-200")}>
            {c.subject}
            {c.snippet && <span className="font-normal text-slate-500 dark:text-gray-400"> — {c.snippet}</span>}
          </span>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1">
          <StatusChip status={c.status} />
          <PriorityChip priority={c.priority} safety={c.safety} />
          {c.overdue ? <OverdueChip /> : open && !c.firstResponseAt && c.dueAt && <span className="text-[11px] text-slate-500 dark:text-gray-400">{dueText(c.dueAt)}</span>}
          {scope === "PLATFORM" && c.school && <span className="truncate rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-gray-800 dark:text-gray-300">{c.school.name}</span>}
          {c.linked && <Link2 className="h-3.5 w-3.5 text-blue-600" aria-label="Sent to several programs" />}
          {c.assignee && (
            <span className={cx("ml-auto inline-flex items-center gap-1 text-[11px]", c.mine ? "font-semibold text-blue-700 dark:text-blue-300" : "text-slate-500 dark:text-gray-400")}>
              <UserRound className="h-3 w-3" aria-hidden /> {c.mine ? "You" : c.assignee.name}
            </span>
          )}
        </span>
      </span>
    </button>
  );
};

export default DeskWorkspace;
