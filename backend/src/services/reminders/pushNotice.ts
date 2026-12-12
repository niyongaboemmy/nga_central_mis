/**
 * An immediate Web Push for a notification that is not a Reminder Hub job
 * (PARENT_HELP_DESK_PLAN.md §6.2): it reuses the user's stored subscriptions and the
 * hub's VAPID keys, so a notice reaches the browser even with the MIS tab closed.
 *
 * Call inside the user's tenant. Never throws; returns how many devices accepted it.
 * The service worker (public/sw.js) shows it and opens `link` on click. Inside NGA
 * Desktop the bridge hides PushManager, so desktop users get the bell watcher's
 * notification instead -- never both.
 */
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { PushSubscription } from "../../db/reminderSchema";
import logger from "../../utils/logger";
import { appUrl, loadVapidKeys, PushSender, sendWebPush, topicFor } from "./webPush";

export interface PushNoticeInput {
  title: string;
  body?: string;
  link: string;
  /** Same tag = the browser replaces the older notification instead of stacking it. */
  tag: string;
  urgent?: boolean;
}

export async function pushNotice(userIds: number[], input: PushNoticeInput, send: PushSender = sendWebPush): Promise<number> {
  const ids = [...new Set(userIds)].filter((i) => Number.isSafeInteger(i) && i > 0);
  if (!ids.length || !loadVapidKeys()) return 0;
  let delivered = 0;
  try {
    const subs = await db.select().from(PushSubscription).where(inArray(PushSubscription.user_id, ids));
    const url = appUrl(input.link);
    const payload = JSON.stringify({
      web_push: 8030,
      notification: {
        title: input.title,
        body: input.body ?? "",
        navigate: url,
        lang: "en",
        dir: "ltr",
        tag: input.tag,
        silent: false,
        data: { kind: "notice", url, critical: !!input.urgent },
      },
    });
    for (const s of subs) {
      const r = await send(s, payload, { ttl: input.urgent ? 4 * 3600 : 24 * 3600, urgency: input.urgent ? "high" : "normal", topic: topicFor(input.tag) });
      if (r.ok) delivered++;
      else if (r.gone) await db.delete(PushSubscription).where(eq(PushSubscription.subscription_id, s.subscription_id)).catch(() => undefined);
    }
  } catch (err) {
    logger.warn("[pushNotice] failed", { err });
  }
  return delivered;
}
