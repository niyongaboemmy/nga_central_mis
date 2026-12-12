import { sql, SQL } from "drizzle-orm";
import { ParsedQuery } from "./types";

export const MIN_QUERY = 2;
export const MAX_QUERY = 80;
export const MAX_TOKENS = 5;

/**
 * "  Uwase  marie " -> { raw: "Uwase  marie", tokens: ["uwase", "marie"] }.
 * Null when there is nothing worth sending to the database: under two
 * characters, or only punctuation. LIKE wildcards are matched literally.
 */
export function parseQuery(input: unknown): ParsedQuery | null {
  if (typeof input !== "string") return null;
  const raw = input.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
  if (raw.length < MIN_QUERY) return null;
  const tokens = [
    ...new Set(
      raw
        .toLowerCase()
        .split(" ")
        .map((t) => t.replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}@.]+$/gu, ""))
        .filter((t) => t.length > 0),
    ),
  ].slice(0, MAX_TOKENS);
  if (tokens.length === 0) return null;
  return { raw, tokens };
}

/** Escape LIKE's own wildcards so "50%" finds "50%", not everything. */
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Every token must appear in at least one of `columns` (case-insensitive):
 *   (LOWER(a) LIKE '%t1%' OR LOWER(b) LIKE '%t1%') AND (... t2 ...)
 * Columns are SQL fragments, so callers can pass CONCAT(...) or COALESCE(...).
 */
export function matchAll(tokens: string[], columns: SQL[]): SQL {
  if (!tokens.length || !columns.length) return sql`1 = 0`;
  const perToken = tokens.map((t) => {
    const pattern = `%${likeEscape(t)}%`;
    return sql`(${sql.join(
      columns.map((c) => sql`LOWER(COALESCE(${c}, '')) LIKE ${pattern}`),
      sql` OR `,
    )})`;
  });
  return sql`(${sql.join(perToken, sql` AND `)})`;
}

/** Same rule in memory, for rows a provider already loaded (shared notes). */
export function matchesAll(tokens: string[], fields: Array<string | null | undefined>): boolean {
  const hay = fields
    .filter(Boolean)
    .map((f) => String(f).toLowerCase())
    .join("\u0001");
  return tokens.every((t) => hay.includes(t));
}

const wordStarts = (text: string, token: string) => {
  let at = text.indexOf(token);
  while (at !== -1) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) return true;
    at = text.indexOf(token, at + 1);
  }
  return false;
};

/**
 * 0..100. The title decides most of it: exact > starts with > every word
 * starts a word > contains; a match only in the secondary fields (email,
 * code, description) still ranks, lower. Shorter titles win ties, so
 * "Maths" beats "Applied Maths for Engineers" for "maths".
 */
export function rank(q: ParsedQuery, title: string, secondary: Array<string | null | undefined> = []): number {
  const t = (title || "").toLowerCase().trim();
  const phrase = q.tokens.join(" ");
  let score: number;
  if (t === phrase) score = 100;
  else if (t.startsWith(phrase)) score = 90;
  else if (q.tokens.every((tok) => wordStarts(t, tok))) score = 80;
  else if (q.tokens.every((tok) => t.includes(tok))) score = 65;
  else {
    const hits = q.tokens.filter((tok) => t.includes(tok)).length;
    const exactSecondary = secondary.some((s) => (s || "").toLowerCase().trim() === phrase);
    score = exactSecondary ? 70 : 40 + Math.round((hits / q.tokens.length) * 15);
  }
  // Tie-break on length: up to -5 for long titles.
  return Math.max(1, score - Math.min(5, Math.floor(t.length / 20)));
}

export const fullName = (first?: string | null, last?: string | null, fallback?: string | null) =>
  `${first ?? ""} ${last ?? ""}`.replace(/\s+/g, " ").trim() || (fallback ?? "").trim() || "Unnamed";

/** Joins the non-empty parts with " · ". */
export const line = (...parts: Array<string | number | null | undefined | false>) =>
  parts
    .filter((p) => p !== null && p !== undefined && p !== false && String(p).trim() !== "")
    .map((p) => String(p).trim())
    .join(" · ") || null;

/** mysql2 returns [rows, fields] for db.execute; drizzle sometimes just rows. */
export const rowsOf = (r: unknown): any[] => (Array.isArray(r) && Array.isArray(r[0]) ? (r[0] as any[]) : (r as any[]));

/** "1, 2, 3" for an IN (...) list; callers guarantee a non-empty integer list. */
export const idList = (ids: number[]) => sql.join(ids.map((i) => sql`${i}`), sql`, `);
