/**
 * Browser alerts for bell notifications that need someone soon (PARENT_HELP_DESK_PLAN.md §6.2).
 *
 * The bell polls every 45 s; when a new row of an alerting kind arrives while this tab is not
 * in front, the browser shows a system notification (the toast covers the tab in front).
 * The tag is the same one the server's web push uses (`<kind>-<subject id>`), so a push that
 * arrives too shows once. NGA Desktop turns bell rows into OS notifications itself: no
 * browser alert there.
 */
import { isNgaDesktop } from "../desktop/ngaDesktop";
import type { AppNotification } from "../api/notifications";

/** Bell kinds that raise a browser alert. */
export const ALERT_KINDS = new Set(["parent_case"]);

export const alertsSupported = () => typeof window !== "undefined" && "Notification" in window && !isNgaDesktop();
export const alertPermission = (): NotificationPermission | "unsupported" => (alertsSupported() ? Notification.permission : "unsupported");

export async function askForAlerts(): Promise<NotificationPermission | "unsupported"> {
  if (!alertsSupported()) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function browserAlert(n: AppNotification["notification"]): Promise<boolean> {
  if (!ALERT_KINDS.has(n.kind) || alertPermission() !== "granted") return false;
  if (document.visibilityState === "visible" && document.hasFocus()) return false;
  const tag = n.subject_id ? `${n.kind}-${n.subject_id}` : `${n.kind}-${n.notification_id}`;
  const url = n.link || "/";
  const options: NotificationOptions = {
    body: n.body ?? undefined,
    tag,
    icon: "/android-chrome-192x192.png",
    badge: "/badge-96x96.png",
    data: { kind: "notice", url },
  };
  try {
    // Through the service worker when there is one: its click handler opens the link.
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) {
      await reg.showNotification(n.title, options);
      return true;
    }
    const shown = new Notification(n.title, options);
    shown.onclick = () => {
      window.focus();
      window.location.assign(url);
      shown.close();
    };
    return true;
  } catch {
    return false;
  }
}
