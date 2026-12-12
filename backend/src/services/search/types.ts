import type { ScopeEntry, Target } from "../../vendor/nga-access";
import type { Viewer } from "../sideProjects/access";

/**
 * Universal search (GET /search). Every result kind is produced by one
 * provider, and every provider answers with exactly what the page it links to
 * would show the same person: the same permission gate, the same scope rule,
 * the same "active users only" contract. Search never widens access; it only
 * finds faster what a person could already open.
 */
export const SEARCH_TYPES = [
  "person",
  "subject",
  "class",
  "course",
  "lesson_note",
  "scheme",
  "document",
  "folder",
  "project",
  "concern",
  "system",
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export const isSearchType = (v: unknown): v is SearchType =>
  typeof v === "string" && (SEARCH_TYPES as readonly string[]).includes(v);

export interface SearchHit {
  type: SearchType;
  /** Stable within a type; `${type}:${id}` is unique across a response. */
  id: number;
  title: string;
  /** One short line under the title (class, code, owner...). */
  subtitle?: string | null;
  /** Where the result opens: an app route the person can already reach. */
  url: string;
  /** Small chips: status, role, kind. Plain words, no colour semantics. */
  badges?: string[];
  /** Person results: whose photo to show (POST /users/avatars/lookup). */
  avatarUserId?: number | null;
  /** 0..100, higher first; see text.ts rank(). */
  score: number;
}

/** Who is searching, and the only questions a provider may ask about them. */
export interface SearchContext {
  userId: number;
  /** Legacy permission names (req.user.permissions). */
  perms: ReadonlySet<string>;
  /** UserProfile.user_type, upper case ("" when unknown). */
  userType: string;
  /** The academic year in view (selector) or the current one. */
  yearId: number | null;
  /** Access-control v2: may the user use `cap` (on `target`)? */
  can(cap: string, target?: Target | null): Promise<boolean>;
  /** Access-control v2: the union of the user's scopes for `cap`. */
  scope(cap: string, depth?: "summary" | "detail" | "sensitive"): Promise<ScopeEntry | null>;
  /** Side-project rights (services/sideProjects/access.ts). */
  projectViewer(): Promise<Viewer>;
}

export interface ParsedQuery {
  /** The trimmed query as typed. */
  raw: string;
  /** Lower-cased words, at most MAX_TOKENS, every one must match. */
  tokens: string[];
}

export interface Provider {
  type: SearchType | SearchType[];
  /** Cheap pre-check: false skips the provider without touching the database. */
  applies(ctx: SearchContext): boolean | Promise<boolean>;
  run(ctx: SearchContext, q: ParsedQuery, limit: number): Promise<SearchHit[]>;
}

export interface SearchGroup {
  type: SearchType;
  hits: SearchHit[];
  /** More matched than are shown here. */
  more: boolean;
}

export interface SearchResponse {
  query: string;
  groups: SearchGroup[];
  /** Kinds this person can search at all (drives the filter chips). */
  available: SearchType[];
  /** Kinds whose provider failed or timed out; the rest still answered. */
  partial: SearchType[];
  tookMs: number;
}
