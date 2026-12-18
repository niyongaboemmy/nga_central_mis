import { useEffect, useState } from "react";
import { getHomeAppSummary } from "../../api/home";
import type { AppSource, AppSummary } from "../home/appContract";

/** The relay's name for each app, by SSO client id. */
const SOURCES: Record<string, AppSource> = { taskmentor_app: "taskmentor", discipline_attendance: "attendance", tupo: "tupo" };
const FRESH_MS = 2 * 60_000;

type Notes = Record<string, string>;
let cache: { at: number; notes: Notes } | null = null;

export const noteFor = (s: AppSummary): string | null => {
  if (s.source === "tupo" && s.comms) {
    const unread = s.comms.chat_unread + s.comms.mail_unread;
    return unread > 0 ? `${unread > 99 ? "99+" : unread} unread` : null;
  }
  return s.items.length ? `${s.items.length} to do` : null;
};

/**
 * What waits in each app, for the app switcher: the same summaries Home shows,
 * asked only when the card opens and kept for two minutes. An app that doesn't
 * answer simply has no note.
 */
export const useAppNotes = (open: boolean, clientIds: string[]): Notes => {
  const [notes, setNotes] = useState<Notes>(() => cache?.notes ?? {});
  const key = clientIds.filter((id) => SOURCES[id]).join(",");
  useEffect(() => {
    if (!open || !key || (cache && Date.now() - cache.at < FRESH_MS)) return;
    let live = true;
    void Promise.all(
      key.split(",").map(async (id) => {
        const result = await getHomeAppSummary(SOURCES[id], {});
        const note = result.status === "ok" && result.summary ? noteFor(result.summary) : null;
        return [id, note] as const;
      }),
    ).then((all) => {
      const next = Object.fromEntries(all.filter((x): x is readonly [string, string] => !!x[1]));
      cache = { at: Date.now(), notes: next };
      if (live) setNotes(next);
    });
    return () => {
      live = false;
    };
  }, [open, key]);
  return notes;
};
