import { sql } from "drizzle-orm";
import { db } from "../../db";
import { decide, scopeFor, AccessSnapshot } from "../../vendor/nga-access";
import { requestSnapshot } from "../access/policy";
import { snapshotViewer } from "../sideProjects/access";
import { getCurrentAcademicYearId } from "../../utils/academicYear";
import logger from "../../utils/logger";
import { parseQuery, rowsOf } from "./text";
import { peopleProvider } from "./providers/people";
import { classesProvider, subjectsProvider } from "./providers/academics";
import { coursesProvider, lessonNotesProvider, schemesProvider } from "./providers/learning";
import { concernsProvider, documentsProvider, projectsProvider, systemsProvider } from "./providers/workspace";
import { Provider, SEARCH_TYPES, SearchContext, SearchGroup, SearchHit, SearchResponse, SearchType } from "./types";

export * from "./types";
export { parseQuery } from "./text";

/** Display order of the groups when scores tie: people first, admin tools last. */
export const PROVIDERS: Provider[] = [
  peopleProvider,
  subjectsProvider,
  classesProvider,
  coursesProvider,
  lessonNotesProvider,
  schemesProvider,
  documentsProvider,
  projectsProvider,
  concernsProvider,
  systemsProvider,
];

const typesOf = (p: Provider): SearchType[] => (Array.isArray(p.type) ? p.type : [p.type]);

/** A slow provider must not hold the whole answer back. */
export const PROVIDER_TIMEOUT_MS = 2500;
export const DEFAULT_LIMIT = 5;
export const MAX_LIMIT = 20;

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });

export interface SearchOptions {
  /** Only these kinds (filter chips); all of them when empty. */
  types?: SearchType[];
  /** Results per kind. */
  limit?: number;
  providers?: Provider[];
  timeoutMs?: number;
}

/**
 * Run every provider this person can use, in parallel. One failing or slow
 * provider never fails the search: its kind is reported in `partial` and the
 * rest still answer.
 */
export async function universalSearch(ctx: SearchContext, input: string, opts: SearchOptions = {}): Promise<SearchResponse> {
  const started = Date.now();
  const providers = opts.providers ?? PROVIDERS;
  const limit = Math.min(MAX_LIMIT, Math.max(1, opts.limit ?? DEFAULT_LIMIT));
  const wanted = opts.types?.length ? new Set(opts.types) : null;

  // Which kinds this person can search at all (also when the query is empty).
  const applies = await Promise.all(
    providers.map(async (p) => {
      try {
        return await p.applies(ctx);
      } catch {
        return false;
      }
    }),
  );
  const usable = providers.filter((_, i) => applies[i]);
  const available = SEARCH_TYPES.filter((t) => usable.some((p) => typesOf(p).includes(t)));

  const q = parseQuery(input);
  if (!q) return { query: typeof input === "string" ? input.trim() : "", groups: [], available, partial: [], tookMs: Date.now() - started };

  const running = usable.filter((p) => !wanted || typesOf(p).some((t) => wanted.has(t)));
  const settled = await Promise.allSettled(running.map((p) => withTimeout(p.run(ctx, q, limit), opts.timeoutMs ?? PROVIDER_TIMEOUT_MS)));

  const partial: SearchType[] = [];
  const byType = new Map<SearchType, SearchHit[]>();
  settled.forEach((s, i) => {
    if (s.status === "rejected") {
      partial.push(...typesOf(running[i]));
      logger.warn(`[search] ${typesOf(running[i]).join("/")} failed: ${s.reason?.message ?? s.reason}`);
      return;
    }
    for (const h of s.value) {
      if (wanted && !wanted.has(h.type)) continue;
      const list = byType.get(h.type) ?? [];
      list.push(h);
      byType.set(h.type, list);
    }
  });

  const groups: SearchGroup[] = [];
  for (const type of SEARCH_TYPES) {
    const all = byType.get(type);
    if (!all?.length) continue;
    // One row per record: the first provider pass wins (dedupe by id).
    const unique = [...new Map(all.map((h) => [h.id, h])).values()];
    unique.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    groups.push({ type, hits: unique.slice(0, limit), more: unique.length > limit });
  }
  // Best match first; ties keep the kind order above.
  groups.sort((a, b) => (b.hits[0]?.score ?? 0) - (a.hits[0]?.score ?? 0));

  return { query: q.raw, groups, available, partial, tookMs: Date.now() - started };
}

/** The searcher, from an authenticated request (middleware/auth.ts). */
export async function contextFromRequest(req: any, yearOverride?: number | null): Promise<SearchContext> {
  const userId = Number(req.user.userId);
  const [profile] = rowsOf(await db.execute(sql`SELECT user_type FROM UserProfile WHERE user_id = ${userId} LIMIT 1`));
  const yearId = yearOverride ?? (await getCurrentAcademicYearId());

  // The v2 snapshot is loaded once, and only if a provider asks.
  let snap: Promise<AccessSnapshot | null> | null = null;
  const snapshot = () =>
    (snap ??= requestSnapshot(req).catch((err: any) => {
      logger.warn(`[search] access snapshot unavailable: ${err?.message ?? err}`);
      return null;
    }));
  let viewer: ReturnType<typeof snapshotViewer> | null = null;

  return {
    userId,
    perms: new Set<string>(req.user.permissions ?? []),
    userType: String(profile?.user_type ?? "").toUpperCase(),
    yearId: yearId ?? null,
    can: async (cap, target) => decide(await snapshot(), cap, target ?? null).allowed,
    scope: async (cap, depth) => scopeFor(await snapshot(), cap, depth ?? null),
    projectViewer: () => (viewer ??= snapshotViewer(req)),
  };
}
