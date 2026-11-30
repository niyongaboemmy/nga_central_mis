import { useEffect, useRef } from "react";
import { useToast } from "../../contexts/ToastContext";
import { useUser } from "../../contexts/UserContext";
import { dueNudges, savedMessage, type Nudge, type StaffClock } from "./clockModel";
import { onClockReport, useStaffClock } from "./useStaffClock";

/**
 * Reminders and encouragement while Amashuri is open (mounted once, in the top
 * bar). Each reminder shows once per school day: "your day starts at 07:30",
 * "you have not checked in yet", "your day ended, remember to check out", "you
 * forgot to check out on Tue". When the tab is in the background and the person
 * already allows notifications, it also shows as a system notification. Phone
 * reminders when Amashuri is closed come from the check-in page itself (Web
 * Push, Tendo); the Home card invites staff to turn them on.
 */
const seenKey = (uid: number) => `amashuri.clock.nudges.${uid}`;

function readSeen(uid: number, today: string): Set<string> {
  try {
    const all: string[] = JSON.parse(localStorage.getItem(seenKey(uid)) || "[]");
    // Keep today's keys (and missed check-out keys, which name their own day) only.
    return new Set(all.filter((k) => k.startsWith(today)));
  } catch {
    return new Set();
  }
}

function saveSeen(uid: number, seen: Set<string>) {
  try {
    localStorage.setItem(seenKey(uid), JSON.stringify([...seen].slice(-20)));
  } catch {
    /* storage full / private mode */
  }
}

async function systemNotify(n: Nudge) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted" || document.visibilityState === "visible") return;
  const opts: NotificationOptions = { body: n.body, tag: `amashuri-clock-${n.kind}`, icon: "/android-chrome-192x192.png" };
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg?.showNotification) return void (await reg.showNotification(n.title, opts));
  } catch {
    /* fall back to a page notification */
  }
  try {
    const note = new Notification(n.title, opts);
    note.onclick = () => {
      window.focus();
      note.close();
    };
  } catch {
    /* some phones only allow service-worker notifications */
  }
}

const ClockNudges: React.FC = () => {
  const { user } = useUser();
  const { showToast } = useToast();
  const { answer, nowMin, clock, staff } = useStaffClock();
  const uid = staff ? Number(user?.user?.user_id) : null;
  const clockRef = useRef<StaffClock | undefined>(clock);
  clockRef.current = clock;

  useEffect(() => {
    if (!uid) return;
    const today = clock && clock.eligible && clock.open ? clock.schoolDate : "";
    if (!today) return;
    const due = dueNudges(answer, nowMin);
    if (!due.length) return;
    const seen = readSeen(uid, today);
    const fresh = due.filter((n) => !seen.has(n.key));
    if (!fresh.length) return;
    for (const n of fresh) {
      seen.add(n.key);
      showToast(`${n.title}. ${n.body}`, n.tone);
      void systemNotify(n);
    }
    saveSeen(uid, seen);
  }, [uid, answer, nowMin, clock, showToast]);

  // While action is needed: the tab title and the installed app's icon badge say so too.
  const { moment } = useStaffClock();
  const needs = moment.kind === "late" ? "Check in" : moment.kind === "in" && moment.overtime && !moment.checkoutOpensAt ? "Check out" : null;
  useEffect(() => {
    if (!needs) return;
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    void nav.setAppBadge?.(1)?.catch?.(() => undefined);
    const base = document.title.replace(/^\(\S[^)]*\) /, "");
    let on = true;
    const flip = () => {
      document.title = on ? `(${needs}) ${base}` : base;
      on = !on;
    };
    flip();
    const t = window.setInterval(() => document.visibilityState !== "visible" && flip(), 1500);
    return () => {
      window.clearInterval(t);
      document.title = base;
      void nav.clearAppBadge?.()?.catch?.(() => undefined);
    };
  }, [needs]);

  // A tap saved on the check-in page: say so, with a word of encouragement.
  useEffect(() => {
    if (!uid) return;
    return onClockReport((report) => showToast(savedMessage(report, clockRef.current), "success"));
  }, [uid, showToast]);

  return null;
};

export default ClockNudges;
