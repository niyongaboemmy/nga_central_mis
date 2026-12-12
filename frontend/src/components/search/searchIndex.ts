import type { LucideIcon } from "lucide-react";
import type { NavArea, NavLink } from "../ui/nav/navModel";
import type { SearchHit, SearchType } from "../../api/search";

/**
 * What universal search finds without asking the server: the pages this
 * person can open (the sidebar's own model, already filtered by
 * useVisibleNav), a few commands, and the help guides. Ranking is the same
 * rule as the server's (backend services/search/text.ts), so local and
 * remote results interleave sensibly.
 */

export const MIN_REMOTE_QUERY = 2;

export const tokensOf = (q: string): string[] =>
  [...new Set(q.toLowerCase().replace(/\s+/g, " ").trim().split(" ").filter(Boolean))].slice(0, 5);

const wordStarts = (text: string, token: string) => {
  let at = text.indexOf(token);
  while (at !== -1) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) return true;
    at = text.indexOf(token, at + 1);
  }
  return false;
};

/** 0 = no match; otherwise 1..100 like the server's rank(). */
export function rankText(tokens: string[], title: string, secondary: Array<string | null | undefined> = []): number {
  if (!tokens.length) return 0;
  const t = title.toLowerCase().trim();
  const hay = [t, ...secondary.map((s) => (s || "").toLowerCase())].join("\u0001");
  if (!tokens.every((tok) => hay.includes(tok))) return 0;
  const phrase = tokens.join(" ");
  let score: number;
  if (t === phrase) score = 100;
  else if (t.startsWith(phrase)) score = 90;
  else if (tokens.every((tok) => wordStarts(t, tok))) score = 80;
  else if (tokens.every((tok) => t.includes(tok))) score = 65;
  else score = 40 + Math.round((tokens.filter((tok) => t.includes(tok)).length / tokens.length) * 15);
  return Math.max(1, score - Math.min(5, Math.floor(t.length / 20)));
}

/** Split `text` into plain and matched runs, for <mark>. Case-insensitive, overlapping tokens merged. */
export function highlight(text: string, tokens: string[]): Array<{ text: string; match: boolean }> {
  if (!text) return [];
  const lower = text.toLowerCase();
  const marks = new Array<boolean>(text.length).fill(false);
  for (const tok of tokens) {
    if (!tok) continue;
    let at = lower.indexOf(tok);
    while (at !== -1) {
      for (let i = at; i < at + tok.length; i++) marks[i] = true;
      at = lower.indexOf(tok, at + tok.length);
    }
  }
  const out: Array<{ text: string; match: boolean }> = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.match === marks[i]) last.text += text[i];
    else out.push({ text: text[i], match: marks[i] });
  }
  return out;
}

// ─── pages ──────────────────────────────────────────────────────────────────

/** Words people type for a page that its label does not contain. */
export const PAGE_KEYWORDS: Record<string, string> = {
  "/home": "dashboard start overview today",
  "/dashboard": "timetable schedule week lessons periods",
  "/teacher-dashboard": "kpi reminders overview",
  "/reporting": "lesson report submit weekly",
  "/scheme-of-work": "sow plan planning weeks",
  "/lesson-notes": "notes lessons write ai",
  "/elearning/courses": "courses e-learning online studio",
  "/my-subjects": "teaching classes",
  "/my-students": "students learners roster class list",
  "/competency-map": "competences skills outcomes",
  "/office-hours": "consultation support time",
  "/my-mentees": "mentoring mentor check-ins",
  "/class-users": "class teacher students roster",
  "/class-subjects": "class teacher subjects",
  "/class-calendar": "class timetable",
  "/my-enrolled-subjects": "subjects courses classes",
  "/my-learning": "courses e-learning study",
  "/shared-lesson-notes": "notes reading library",
  "/my-competences": "skills outcomes progress",
  "/code-playground": "code programming run python javascript",
  "/my-mentor": "mentor check-in help",
  "/wellbeing": "check-in feelings help safe",
  "/family": "children kids parent",
  "/calendar": "timetable build slots academic calendar",
  "/cover": "substitute absence cover lessons",
  "/documents": "files folders uploads drive",
  "/docs": "help guides documentation how to manual",
  "/my-projects": "side projects portfolio",
  "/assigned-projects": "supervise supervision projects",
  "/projects-monitor": "projects all school monitor",
  "/all-teachers-sow": "schemes of work teachers oversight",
  "/admin/elearning": "courses oversight register",
  "/early-warning": "risk at risk students alerts",
  "/safeguarding": "concerns welfare child protection",
  "/parent-desk": "parents help desk tickets cases",
  "/admin/reports": "reports submitted",
  "/insights": "analytics charts",
  "/users": "people staff students accounts create user",
  "/enrollment": "enrol subjects bulk",
  "/families/import": "parents upload excel",
  "/academics": "years terms programmes grades subjects class groups",
  "/access-studio": "roles leadership access grants",
  "/permissions": "roles rights",
  "/settings": "configuration preferences",
  "/settings/subscription": "billing plan payment",
  "/desktop-tools": "desktop games tools",
  "/platform": "tenants schools platform",
  "/schools": "school profile logo",
  "/systems": "apps sso integrations",
  "/database-management": "database sql",
  "/profile": "my account photo password",
  "/me/activity": "history log",
  "/my-ai": "ai keys providers",
  "/reminders": "notifications telegram google calendar push",
};

export interface PageEntry {
  key: string;
  label: string;
  path?: string;
  action?: () => void;
  icon: LucideIcon;
  /** "Teaching › Planning": where it sits in the menu. */
  trail: string;
  keywords: string;
}

export function pageEntries(areas: NavArea[], accountLinks: NavLink[]): PageEntry[] {
  const out: PageEntry[] = [];
  const seen = new Set<string>();
  const push = (l: NavLink, trail: string) => {
    const key = l.path ?? `action:${l.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, label: l.label, path: l.path, action: l.action, icon: l.icon, trail, keywords: l.path ? PAGE_KEYWORDS[l.path] ?? "" : "" });
  };
  for (const a of areas) {
    if (a.link) push(a.link, a.label);
    for (const g of a.groups ?? []) for (const l of g.items) push(l, g.label === a.label ? a.label : `${a.label} › ${g.label}`);
  }
  for (const l of accountLinks) push(l, "Account");
  return out;
}

export function searchPages(entries: PageEntry[], q: string, limit = 6): Array<PageEntry & { score: number }> {
  const tokens = tokensOf(q);
  if (!tokens.length) return [];
  return entries
    .map((e) => ({ ...e, score: rankText(tokens, e.label, [e.trail, e.keywords]) }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
    .slice(0, limit);
}

// ─── labels ─────────────────────────────────────────────────────────────────

export const TYPE_LABEL: Record<SearchType, { one: string; many: string }> = {
  person: { one: "Person", many: "People" },
  subject: { one: "Subject", many: "Subjects" },
  class: { one: "Class", many: "Classes" },
  course: { one: "Course", many: "Courses" },
  lesson_note: { one: "Lesson note", many: "Lesson notes" },
  scheme: { one: "Scheme of work", many: "Schemes of work" },
  document: { one: "Document", many: "Documents" },
  folder: { one: "Folder", many: "Folders" },
  project: { one: "Project", many: "Projects" },
  concern: { one: "Concern", many: "Safeguarding" },
  system: { one: "System", many: "Systems" },
};

// ─── recents ────────────────────────────────────────────────────────────────

export interface RecentItem {
  /** "person:12", "page:/users", "guide:mis/lesson-notes" */
  key: string;
  kind: SearchType | "page" | "guide";
  title: string;
  subtitle?: string | null;
  url: string;
  avatarUserId?: number | null;
}

export const RECENT_MAX = 6;
const recentKey = (userId: number | string | undefined) => `nga.search.recent.${userId ?? "anon"}`;

export function loadRecents(userId: number | string | undefined): RecentItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(userId)) || "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.key === "string" && typeof x.url === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(userId: number | string | undefined, item: RecentItem): RecentItem[] {
  const next = [item, ...loadRecents(userId).filter((r) => r.key !== item.key)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(recentKey(userId), JSON.stringify(next));
  } catch {
    /* private mode: not remembered */
  }
  return next;
}

export function clearRecents(userId: number | string | undefined) {
  try {
    localStorage.removeItem(recentKey(userId));
  } catch {
    /* nothing to clear */
  }
}

export const recentFromHit = (h: SearchHit): RecentItem => ({
  key: `${h.type}:${h.id}`,
  kind: h.type,
  title: h.title,
  subtitle: h.subtitle,
  url: h.url,
  avatarUserId: h.avatarUserId,
});
