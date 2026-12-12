import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  BookOpenText,
  CalendarRange,
  Clock3,
  CornerDownLeft,
  FileText,
  Folder,
  Lightbulb,
  Loader2,
  Moon,
  MonitorPlay,
  NotebookPen,
  RotateCw,
  Search,
  Server,
  ShieldAlert,
  Sun,
  Users2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useUser } from "../../contexts/UserContext";
import { useTheme } from "../../contexts/ThemeContext";
import { useOptionalAcademicPeriod } from "../../contexts/AcademicPeriodContext";
import { searchApi, SearchResponse, SearchType } from "../../api/search";
import { useVisibleNav } from "../ui/nav/useVisibleNav";
import UserAvatar from "../ui/UserAvatar";
import { surface } from "../../design/surfaces";
import { isMac } from "./platform";
import {
  clearRecents,
  highlight,
  loadRecents,
  MIN_REMOTE_QUERY,
  pageEntries,
  pushRecent,
  rankText,
  recentFromHit,
  RecentItem,
  searchPages,
  tokensOf,
  TYPE_LABEL,
} from "./searchIndex";

// ─── model ──────────────────────────────────────────────────────────────────

/** A filter chip: what it is called and which server kinds it asks for. */
interface Chip {
  id: string;
  label: string;
  types?: SearchType[];
}

const REMOTE_CHIPS: Chip[] = [
  { id: "person", label: "People", types: ["person"] },
  { id: "subject", label: "Subjects", types: ["subject"] },
  { id: "class", label: "Classes", types: ["class"] },
  { id: "course", label: "Courses", types: ["course"] },
  { id: "lesson_note", label: "Notes", types: ["lesson_note"] },
  { id: "scheme", label: "Schemes", types: ["scheme"] },
  { id: "document", label: "Documents", types: ["document", "folder"] },
  { id: "project", label: "Projects", types: ["project"] },
  { id: "concern", label: "Safeguarding", types: ["concern"] },
  { id: "system", label: "Systems", types: ["system"] },
];

const TYPE_ICON: Record<SearchType, LucideIcon> = {
  person: Users2,
  subject: BookOpen,
  class: Users2,
  course: MonitorPlay,
  lesson_note: NotebookPen,
  scheme: CalendarRange,
  document: FileText,
  folder: Folder,
  project: Lightbulb,
  concern: ShieldAlert,
  system: Server,
};

interface Row {
  key: string;
  title: string;
  subtitle?: string | null;
  badges?: string[];
  icon?: LucideIcon;
  avatarUserId?: number | null;
  /** In-app route; absent for commands. */
  url?: string;
  run?: () => void;
  recent?: RecentItem;
}

interface Section {
  id: string;
  label: string;
  rows: Row[];
  /** Best score in the section: sections are ordered by it. */
  top: number;
  /** "Show all" switches to this chip. */
  moreChip?: string;
  action?: { label: string; run: () => void };
}

type GuideModule = typeof import("../../docs");
let guidesPromise: Promise<GuideModule> | null = null;
const loadGuides = () => (guidesPromise ??= import("../../docs"));

const DEBOUNCE_MS = 160;
const CACHE_MAX = 30;

// ─── component ──────────────────────────────────────────────────────────────

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  initialQuery?: string;
}

/**
 * Universal search, ⌘K / Ctrl+K from anywhere. Pages and help guides answer
 * on the device as you type; records (people, subjects, notes, documents,
 * projects…) come from GET /search, which only returns what this person may
 * open. Arrow keys move, Enter opens, ⌘/Ctrl+Enter opens in a new tab.
 */
const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose, initialQuery = "" }) => {
  const navigate = useNavigate();
  const { user } = useUser();
  const { theme, toggleTheme } = useTheme();
  const yearId = useOptionalAcademicPeriod()?.selectedYearId ?? null;
  const nav = useVisibleNav({ liveBadges: false });
  const userId = user?.user?.user_id;

  const [query, setQuery] = useState(initialQuery);
  const [chip, setChip] = useState("all");
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<{ key: string; data: SearchResponse } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState<SearchType[] | null>(null);
  const [recents, setRecents] = useState<RecentItem[]>(() => loadRecents(userId));
  const [guides, setGuides] = useState<GuideModule | null>(null);
  const [retry, setRetry] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cache = useRef(new Map<string, SearchResponse>());
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;

  // Fresh each time it opens; focus the field.
  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setChip("all");
    setActive(0);
    setError(null);
    setRecents(loadRecents(userId));
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open, initialQuery, userId]);

  // Which record kinds this person can search at all (the chips): asked once.
  useEffect(() => {
    if (!open || available) return;
    let alive = true;
    searchApi
      .search("", { academicYearId: yearId })
      .then((r) => alive && setAvailable(r.available))
      .catch(() => alive && setAvailable([]));
    return () => {
      alive = false;
    };
  }, [open, available, yearId]);

  const pages = useMemo(() => pageEntries(nav.areas, nav.accountLinks), [nav.areas, nav.accountLinks]);
  const canHelp = pages.some((p) => p.path === "/docs");
  const commands = useMemo(
    () => [
      {
        key: "cmd:theme",
        label: theme === "dark" ? "Switch to light mode" : "Switch to dark mode",
        icon: theme === "dark" ? Sun : Moon,
        trail: "Command",
        keywords: "theme dark light mode appearance colour",
        action: toggleTheme,
      },
    ],
    [theme, toggleTheme],
  );

  const chips: Chip[] = useMemo(() => {
    const kinds = new Set(available ?? []);
    return [
      { id: "all", label: "All" },
      { id: "pages", label: "Pages" },
      ...REMOTE_CHIPS.filter((c) => c.types!.some((t) => kinds.has(t))),
      ...(canHelp ? [{ id: "help", label: "Help" }] : []),
    ];
  }, [available, canHelp]);
  const chipDef = chips.find((c) => c.id === chip) ?? chips[0];
  const wantsRemote = chip === "all" || !!chipDef.types;
  const wantsPages = chip === "all" || chip === "pages";
  const wantsHelp = canHelp && (chip === "all" || chip === "help");

  const tokens = useMemo(() => tokensOf(query), [query]);
  const trimmed = query.trim();
  const remoteKey = `${chip}|${yearId ?? ""}|${trimmed.toLowerCase()}`;

  // Help guides load on first real query (they are a few hundred KB of markdown).
  useEffect(() => {
    if (open && wantsHelp && trimmed.length >= MIN_REMOTE_QUERY && !guides) {
      loadGuides()
        .then(setGuides)
        .catch(() => undefined);
    }
  }, [open, wantsHelp, trimmed, guides]);

  // Records: debounced, the previous request cancelled, answers cached for back-typing.
  useEffect(() => {
    if (!open || !wantsRemote || trimmed.length < MIN_REMOTE_QUERY) {
      setLoading(false);
      setError(null);
      return;
    }
    const cached = cache.current.get(remoteKey);
    if (cached) {
      setRemote({ key: remoteKey, data: cached });
      setLoading(false);
      setError(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = window.setTimeout(() => {
      searchApi
        .search(trimmed, { types: chipDef.types, limit: chipDef.types ? 20 : 5, academicYearId: yearId, signal: ctrl.signal })
        .then((data) => {
          cache.current.set(remoteKey, data);
          if (cache.current.size > CACHE_MAX) cache.current.delete(cache.current.keys().next().value as string);
          setRemote({ key: remoteKey, data });
          setError(null);
          setLoading(false);
        })
        .catch((e: any) => {
          if (ctrl.signal.aborted || e?.name === "CanceledError" || e?.code === "ERR_CANCELED") return;
          setError(e?.response?.status === 429 ? "You are searching very fast. Wait a moment." : "Could not search records. Pages still work.");
          setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, remoteKey, wantsRemote, retry]);

  const remoteFresh = remote?.key === remoteKey ? remote.data : null;
  // While the next answer loads, keep showing the last one (no flicker), unless the filter changed.
  const remoteShown = remoteFresh ?? (remote && remote.key.split("|")[0] === chip && loading ? remote.data : null);

  const close = useCallback(() => onClose(), [onClose]);

  const remember = useCallback(
    (item: RecentItem) => {
      setRecents(pushRecent(userId, item));
    },
    [userId],
  );

  const openRow = useCallback(
    (row: Row, newTab = false) => {
      if (row.run) {
        row.run();
        close();
        return;
      }
      if (!row.url) return;
      if (row.recent) remember(row.recent);
      if (newTab) {
        window.open(row.url, "_blank", "noopener,noreferrer");
        return;
      }
      close();
      navigate(row.url);
    },
    [close, navigate, remember],
  );

  // ── sections ──
  const sections: Section[] = useMemo(() => {
    const out: Section[] = [];
    if (!trimmed) {
      if (recents.length && chip === "all") {
        out.push({
          id: "recent",
          label: "Recent",
          top: 0,
          rows: recents.map((r) => ({
            key: `recent:${r.key}`,
            title: r.title,
            subtitle: r.subtitle,
            icon: r.kind === "page" ? ArrowRight : r.kind === "guide" ? BookOpenText : TYPE_ICON[r.kind as SearchType] ?? Clock3,
            avatarUserId: r.kind === "person" ? r.avatarUserId : undefined,
            url: r.url,
            recent: r,
          })),
          action: {
            label: "Clear",
            run: () => {
              clearRecents(userId);
              setRecents([]);
            },
          },
        });
      }
      if (wantsPages) {
        out.push({
          id: "pages",
          label: chip === "pages" ? "Pages" : "Go to",
          top: 0,
          rows: (chip === "pages" ? pages : pages.slice(0, 7)).map((p) => ({
            key: `page:${p.key}`,
            title: p.label,
            subtitle: p.trail,
            icon: p.icon,
            url: p.path,
            run: p.path ? undefined : p.action,
            recent: p.path ? { key: `page:${p.path}`, kind: "page", title: p.label, subtitle: p.trail, url: p.path } : undefined,
          })),
        });
      }
      return out;
    }

    if (wantsPages) {
      const found = searchPages([...pages, ...commands], trimmed, chip === "pages" ? 30 : 5);
      if (found.length)
        out.push({
          id: "pages",
          label: "Pages & actions",
          top: found[0].score,
          rows: found.map((p) => ({
            key: `page:${p.key}`,
            title: p.label,
            subtitle: p.trail,
            icon: p.icon,
            url: p.path,
            run: p.path ? undefined : p.action,
            recent: p.path ? { key: `page:${p.path}`, kind: "page", title: p.label, subtitle: p.trail, url: p.path } : undefined,
          })),
        });
    }

    if (wantsRemote && remoteShown) {
      for (const g of remoteShown.groups) {
        const chipFor = REMOTE_CHIPS.find((c) => c.types!.includes(g.type));
        out.push({
          id: `remote:${g.type}`,
          label: TYPE_LABEL[g.type].many,
          top: g.hits[0]?.score ?? 0,
          moreChip: g.more && chip === "all" ? chipFor?.id : undefined,
          rows: g.hits.map((h) => ({
            key: `${h.type}:${h.id}`,
            title: h.title,
            subtitle: h.subtitle,
            badges: h.badges,
            icon: TYPE_ICON[h.type],
            avatarUserId: h.type === "person" ? h.avatarUserId ?? h.id : undefined,
            url: h.url,
            recent: recentFromHit(h),
          })),
        });
      }
    }

    if (wantsHelp && guides && trimmed.length >= MIN_REMOTE_QUERY) {
      const hits = guides.searchGuides(trimmed, guides.GUIDES, chip === "help" ? 15 : 3);
      if (hits.length) {
        const moduleName = new Map(guides.MODULES.map((m) => [m.id, m.name]));
        out.push({
          id: "help",
          label: "Help guides",
          // Guides are reference: they rank below a record or page with the same title match.
          top: Math.max(1, rankText(tokens, hits[0].guide.title) - 10),
          moreChip: chip === "all" && hits.length >= 3 ? "help" : undefined,
          rows: hits.map(({ guide, excerpt }) => {
            const url = guides.guidePath(guide);
            const sub = `${moduleName.get(guide.module) ?? guide.module} · ${excerpt}`;
            return {
              key: `guide:${guide.module}/${guide.slug}`,
              title: guide.title,
              subtitle: sub,
              icon: BookOpenText,
              url,
              recent: { key: `guide:${guide.module}/${guide.slug}`, kind: "guide", title: guide.title, subtitle: sub, url },
            };
          }),
        });
      }
    }

    // Best section first; on a tie the order above (pages, records, help) stands.
    return out.map((s, i) => ({ s, i })).sort((a, b) => b.s.top - a.s.top || a.i - b.i).map((x) => x.s);
  }, [trimmed, tokens, chip, recents, pages, commands, wantsPages, wantsRemote, wantsHelp, remoteShown, guides, userId]);

  const flat = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  useEffect(() => setActive(0), [trimmed, chip]);
  useEffect(() => {
    if (active >= flat.length) setActive(Math.max(0, flat.length - 1));
  }, [flat.length, active]);

  // Keep the highlighted row in view.
  useEffect(() => {
    const el = document.getElementById(optionId(active));
    el?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (flat.length ? (i + 1) % flat.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (flat.length ? (i - 1 + flat.length) % flat.length : 0));
    } else if (e.key === "Home" && e.ctrlKey) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && e.ctrlKey) {
      e.preventDefault();
      setActive(Math.max(0, flat.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = flat[active];
      if (row) openRow(row, e.metaKey || e.ctrlKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Backspace" && !query && chip !== "all") {
      setChip("all");
    }
  };

  // Lock the page behind; Escape anywhere in the dialog closes it.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  const searchingRecords = wantsRemote && trimmed.length >= MIN_REMOTE_QUERY;
  const showSkeleton = searchingRecords && loading && !remoteShown;
  const partial = remoteFresh?.partial ?? [];
  const nothing = !!trimmed && !flat.length && !showSkeleton && !loading && !error;
  let rowIndex = -1;

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-start justify-center bg-gray-950/40 backdrop-blur-[2px] sm:px-4 sm:pt-[10vh]"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      data-testid="command-palette-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="flex h-full w-full flex-col overflow-hidden border-gray-200 bg-white dark:border-gray-700/50 dark:bg-gray-900 sm:h-auto sm:max-h-[72vh] sm:max-w-2xl sm:rounded-2xl sm:border"
      >
        {/* ── field ── */}
        <div className="flex items-center gap-3 border-b border-gray-100 px-4 dark:border-gray-700/40">
          {loading ? (
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" aria-hidden />
          ) : (
            <Search className="h-5 w-5 shrink-0 text-gray-400" aria-hidden />
          )}
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={chip === "all" ? "Search pages, people, subjects, notes, documents…" : `Search ${chipDef.label.toLowerCase()}…`}
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-gray-900 outline-none placeholder:text-gray-400 dark:text-white dark:placeholder:text-gray-500"
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={flat.length ? optionId(active) : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="grid h-8 w-8 place-items-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-gray-800 dark:hover:text-gray-200"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={close}
            className="rounded-full border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            aria-label="Close search"
          >
            <span className="hidden sm:inline">Esc</span>
            <span className="sm:hidden">Cancel</span>
          </button>
        </div>

        {/* ── filters ── */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-gray-100 px-3 py-2 [scrollbar-width:none] dark:border-gray-700/40" role="toolbar" aria-label="Filter results">
          {chips.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={chip === c.id}
              onClick={() => {
                setChip(c.id);
                inputRef.current?.focus();
              }}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                chip === c.id
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700/70"
              }`}
            >
              {c.label}
            </button>
          ))}
          {available === null && <span className={`${surface.skeleton} h-6 w-40 shrink-0 rounded-full`} aria-hidden />}
        </div>

        {/* ── results ── */}
        <div ref={listRef} id={listId} role="listbox" aria-label="Search results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
          {sections.map((s) => (
            <div key={s.id} role="group" aria-labelledby={`${listId}-${s.id}`} className="mb-1">
              <div className="flex items-center justify-between px-2.5 pb-1 pt-2">
                <span id={`${listId}-${s.id}`} className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {s.label}
                </span>
                {s.moreChip ? (
                  <button
                    type="button"
                    onClick={() => setChip(s.moreChip!)}
                    className="rounded-full px-2 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400 dark:hover:bg-blue-500/10"
                  >
                    Show all
                  </button>
                ) : s.action ? (
                  <button
                    type="button"
                    onClick={s.action.run}
                    className="rounded-full px-2 py-0.5 text-[11px] font-medium text-gray-500 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-400 dark:hover:bg-gray-800"
                  >
                    {s.action.label}
                  </button>
                ) : null}
              </div>
              {s.rows.map((row) => {
                rowIndex += 1;
                const i = rowIndex;
                const on = i === active;
                const Icon = row.icon ?? ArrowRight;
                return (
                  <div
                    key={row.key}
                    id={optionId(i)}
                    role="option"
                    aria-selected={on}
                    onMouseMove={() => !on && setActive(i)}
                    onClick={(e) => openRow(row, e.metaKey || e.ctrlKey)}
                    className={`group flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 ${on ? "bg-blue-50 dark:bg-blue-500/15" : ""}`}
                  >
                    {row.avatarUserId ? (
                      <UserAvatar decorative userId={row.avatarUserId} name={row.title} size={32} />
                    ) : (
                      <span
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${
                          on ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300"
                        }`}
                        aria-hidden
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-gray-900 dark:text-white">
                          {highlight(row.title, tokens).map((seg, k) =>
                            seg.match ? (
                              <mark key={k} className="bg-transparent font-semibold text-blue-600 dark:text-blue-400">
                                {seg.text}
                              </mark>
                            ) : (
                              <React.Fragment key={k}>{seg.text}</React.Fragment>
                            ),
                          )}
                        </span>
                        {row.badges?.map((b) => (
                          <span
                            key={b}
                            className="shrink-0 rounded-full bg-gray-100 px-2 py-px text-[10px] font-medium capitalize text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                          >
                            {b}
                          </span>
                        ))}
                      </span>
                      {row.subtitle && <span className="block truncate text-xs text-slate-600 dark:text-slate-300">{row.subtitle}</span>}
                    </span>
                    <span
                      className={`hidden shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium sm:flex ${
                        on ? "text-blue-700 dark:text-blue-300" : "invisible"
                      }`}
                      aria-hidden
                    >
                      {row.run ? "Run" : "Open"} <CornerDownLeft className="h-3 w-3" />
                    </span>
                  </div>
                );
              })}
            </div>
          ))}

          {showSkeleton && (
            <div aria-label="Searching records" className="px-2.5 pt-2" data-testid="search-skeleton">
              <span className={`${surface.skeleton} mb-3 block h-3 w-24`} />
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 py-2">
                  <span className={`${surface.skeleton} h-8 w-8 rounded-xl`} />
                  <span className="flex-1 space-y-1.5">
                    <span className={`${surface.skeleton} block h-3 w-2/5`} />
                    <span className={`${surface.skeleton} block h-2.5 w-3/5`} />
                  </span>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="mx-2 my-2 flex items-center justify-between gap-3 rounded-xl bg-gray-50 px-3 py-2.5 text-sm text-gray-700 dark:bg-gray-800/60 dark:text-gray-200" role="status">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setRetry((n) => n + 1);
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <RotateCw className="h-3.5 w-3.5" /> Retry
              </button>
            </div>
          )}

          {partial.length > 0 && !error && (
            <p className="px-3 py-1 text-xs text-slate-600 dark:text-slate-300" role="status">
              {partial.map((t) => TYPE_LABEL[t].many).join(", ")} could not be searched just now.
            </p>
          )}

          {trimmed.length > 0 && trimmed.length < MIN_REMOTE_QUERY && wantsRemote && (
            <p className="px-3 py-2 text-xs text-slate-600 dark:text-slate-300">Type one more letter to search records.</p>
          )}

          {nothing && (
            <div className="px-6 py-10 text-center" role="status">
              <span className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
                <Search className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium text-gray-900 dark:text-white">No results for “{trimmed}”</p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {chip === "all" ? "Try fewer or different words." : "Try All, or fewer words."} You only see what you are allowed to open.
              </p>
              {chip !== "all" && (
                <button
                  type="button"
                  onClick={() => setChip("all")}
                  className="mt-3 rounded-full bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  Search everything
                </button>
              )}
            </div>
          )}
        </div>

        {/* ── footer ── */}
        <div className="hidden items-center justify-between gap-4 border-t border-gray-100 px-4 py-2 text-[11px] text-gray-500 dark:border-gray-700/40 dark:text-gray-400 sm:flex">
          <span className="flex items-center gap-3">
            <span>
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> move
            </span>
            <span>
              <Kbd>↵</Kbd> open
            </span>
            <span>
              <Kbd>{isMac() ? "⌘" : "Ctrl"}</Kbd>
              <Kbd>↵</Kbd> new tab
            </span>
          </span>
          <span>Only results you are allowed to open</span>
        </div>
      </div>
    </div>,
    document.body,
  );
};

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="mr-0.5 inline-grid min-w-[1.25rem] place-items-center rounded-md border border-gray-200 bg-gray-50 px-1 font-sans text-[10px] text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300">
    {children}
  </kbd>
);

export default CommandPalette;
