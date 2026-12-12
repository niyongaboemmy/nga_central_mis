/**
 * Live Parent Help Desk: server-sent events for the staff inbox (school and platform).
 *
 * Every change to a case goes through store.addEvent, which calls `caseChanged`. Shortly
 * after (so a surrounding transaction has committed) the case's school is looked up and
 * a small notice -- case id, what happened, who did it -- goes to everyone streaming that
 * school, and to the platform console. No case content travels on the stream: the
 * browser reloads what it needs through the normal, permission-checked endpoints.
 *
 * Presence: an open case sends a heartbeat every 15 s ("viewing", "typing"); the other
 * staff of the same school see who is on it. Kept in memory: the MIS runs as one process
 * (ecosystem.config.js, instances: 1), like the activity monitor's stream.
 */
import type { Response } from "express";
import logger from "../../utils/logger";
import { rows } from "./store";

export type DeskScope = "SCHOOL" | "PLATFORM";

interface Subscriber {
  scope: DeskScope;
  /** The school for SCHOOL streams; null for the platform console (every school). */
  tid: number | null;
  userId: number;
  res: Response;
}

export interface CaseNotice {
  type: "case";
  id: number;
  tid: number | null;
  kind: string;
  actorKind: string;
  actorUserId: number | null;
  at: string;
}

export interface Viewer {
  userId: number;
  name: string;
  typing: boolean;
}

const subscribers = new Set<Subscriber>();
/** `${scope}:${tid}:${caseId}` -> userId -> viewer + last heartbeat */
const viewers = new Map<string, Map<number, Viewer & { at: number }>>();
const PRESENCE_TTL_MS = 35_000;
const NOTICE_DELAY_MS = 250;

const write = (s: Subscriber, data: unknown) => {
  try {
    s.res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch {
    subscribers.delete(s);
  }
};

export function subscribe(scope: DeskScope, tid: number | null, userId: number, res: Response) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 5000\n\n");
  const s: Subscriber = { scope, tid, userId, res };
  subscribers.add(s);
  write(s, { type: "hello", at: new Date().toISOString() });
  // Who is on which case right now, so a fresh tab sees it at once.
  for (const [key, map] of viewers) {
    const [kScope, kTid, kId] = key.split(":");
    if (kScope === scope && (scope === "PLATFORM" || Number(kTid) === tid)) write(s, presenceMessage(Number(kId), map, userId));
  }
  const ping = setInterval(() => write(s, { type: "ping", at: new Date().toISOString() }), 25_000);
  res.on("close", () => {
    clearInterval(ping);
    subscribers.delete(s);
  });
}

/** Called by store.addEvent for every recorded change. Never throws. */
export function caseChanged(caseId: number, kind: string, actor: { kind: string; userId?: number | null }, attempt = 0) {
  if (!subscribers.size) return;
  setTimeout(() => {
    void (async () => {
      try {
        const [r] = await rows<any>("SELECT tenant_id FROM ParentCase WHERE case_id = ?", [caseId]);
        // A new case is written inside a transaction: if it is not visible yet, look again.
        if (!r) {
          if (attempt < 4) caseChanged(caseId, kind, actor, attempt + 1);
          return;
        }
        const tid = r?.tenant_id == null ? null : Number(r.tenant_id);
        const msg: CaseNotice = { type: "case", id: caseId, tid, kind, actorKind: actor.kind, actorUserId: actor.userId ?? null, at: new Date().toISOString() };
        for (const s of subscribers) if (s.scope === "PLATFORM" || (tid !== null && s.tid === tid)) write(s, msg);
      } catch (err) {
        logger.warn("[parentDesk] live notice failed", { err, caseId });
      }
    })();
  }, NOTICE_DELAY_MS * (attempt + 1));
}

/** Each person gets the others: never themselves (in another tab, too). */
const presenceMessage = (caseId: number, map: Map<number, Viewer & { at: number }> | undefined, exclude: number) => ({
  type: "presence",
  id: caseId,
  viewers: [...(map?.values() ?? [])].filter((v) => v.userId !== exclude).map(({ userId, name, typing }) => ({ userId, name, typing })),
});

const broadcastPresence = (scope: DeskScope, tid: number | null, caseId: number) => {
  const map = viewers.get(`${scope}:${tid}:${caseId}`);
  for (const s of subscribers) if (s.scope === scope && (scope === "PLATFORM" || s.tid === tid)) write(s, presenceMessage(caseId, map, s.userId));
};

/** Heartbeat from an open case. `leave` removes the viewer at once. */
export function heartbeat(scope: DeskScope, tid: number | null, caseId: number, viewer: Viewer, leave = false) {
  const key = `${scope}:${scope === "PLATFORM" ? null : tid}:${caseId}`;
  let map = viewers.get(key);
  const before = map?.get(viewer.userId);
  if (leave) {
    if (!before) return;
    map!.delete(viewer.userId);
    if (!map!.size) viewers.delete(key);
  } else {
    if (!map) viewers.set(key, (map = new Map()));
    map.set(viewer.userId, { ...viewer, at: Date.now() });
    if (before && before.typing === viewer.typing) return; // nothing new to tell
  }
  broadcastPresence(scope, scope === "PLATFORM" ? null : tid, caseId);
}

/** Drop viewers whose tab went quiet. */
setInterval(() => {
  const now = Date.now();
  for (const [key, map] of viewers) {
    let gone = false;
    for (const [uid, v] of map) if (now - v.at > PRESENCE_TTL_MS) (map.delete(uid), (gone = true));
    if (!map.size) viewers.delete(key);
    if (gone) {
      const [scope, tid, id] = key.split(":");
      broadcastPresence(scope as DeskScope, tid === "null" ? null : Number(tid), Number(id));
    }
  }
}, 10_000).unref();

export const liveStats = () => ({ subscribers: subscribers.size, watchedCases: viewers.size });
/** Tests. */
export const resetLive = () => {
  for (const s of subscribers) s.res.end();
  subscribers.clear();
  viewers.clear();
};
