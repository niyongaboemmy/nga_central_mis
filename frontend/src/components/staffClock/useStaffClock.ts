import { useEffect, useMemo, useState } from "react";
import api from "../../services/api";
import { getToken } from "../../utils/auth";
import { useUser } from "../../contexts/UserContext";
import { NGA_APPS } from "../apps/ngaApps";
import { isNgaDesktop } from "../../desktop/ngaDesktop";
import {
  checkInUrl,
  clockMoment,
  readRememberedSchool,
  rememberSchool,
  schoolMinutesNow,
  type ClockAnswer,
  type ClockMoment,
  type StaffClock,
} from "./clockModel";

/**
 * One shared read of "my staff check-in today" for every place that shows it
 * (top-bar button on desktop and phone, Home card, reminders): one request
 * however many are mounted. Refreshed every minute while the tab is visible,
 * when the tab comes back, and at once when the check-in page reports a saved
 * tap (postMessage from Tendo's origin).
 */
const POLL_MS = 60_000;
const TENDO_ORIGIN = NGA_APPS.find((a) => a.key === "tendo")!.origin;

export interface ClockReport {
  action: "check_in" | "check_out";
  at: string;
  status: string;
}

interface Store {
  uid: number | null;
  answer: ClockAnswer | null;
  loading: boolean;
  /** server time minus device time when the answer came */
  skewMs: number;
}

let store: Store = { uid: null, answer: null, loading: false, skewMs: 0 };
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const reportListeners = new Set<(r: ClockReport) => void>();
let mounted = 0;
let timer: number | null = null;

const emit = () => listeners.forEach((fn) => fn());

/** Staff only: students and parents never see the check-in (Tendo says so too). */
export function isStaffUser(user: any): boolean {
  const uid = user?.user?.user_id;
  const type = String(user?.profile?.user_type ?? "").toUpperCase();
  return !!uid && type !== "STUDENT" && type !== "PARENT";
}

function load(uid: number): Promise<void> {
  if (store.uid !== uid) store = { uid, answer: null, loading: false, skewMs: 0 };
  if (inflight) return inflight;
  store = { ...store, loading: store.answer == null };
  emit();
  inflight = api
    .get("/home/clock")
    .then(async (res) => {
      if (store.uid !== uid) return;
      let answer: ClockAnswer | null = res.data?.data ?? null;
      // The server could not read it (relay down, or Tendo refused the relayed call):
      // ask Tendo straight from the browser with the same session (CORS allows Amashuri).
      if (!answer || answer.status !== "ok") answer = (await readDirect()) ?? answer;
      const clock = answer?.clock;
      const serverNow = clock && clock.eligible && clock.open ? Date.parse(clock.serverNow) : NaN;
      store = { ...store, answer, loading: false, skewMs: Number.isFinite(serverNow) ? serverNow - Date.now() : store.skewMs };
      // The sign-in page offers this school's check-in in one tap next time.
      if (clock && clock.eligible) {
        const prev = readRememberedSchool();
        if (prev?.slug !== clock.school.slug || prev.name !== clock.school.name) rememberSchool({ ...clock.school, logoUrl: prev?.slug === clock.school.slug ? prev.logoUrl : null });
      }
    })
    .catch(() => {
      if (store.uid === uid) store = { ...store, answer: store.answer ?? { status: "unavailable" }, loading: false };
    })
    .finally(() => {
      inflight = null;
      emit();
    });
  return inflight;
}

/** Tendo's clock-today read from the browser (fallback when /home/clock cannot read it). */
async function readDirect(): Promise<ClockAnswer | null> {
  const token = getToken();
  if (!token) return null;
  try {
    const res = await fetch(`${TENDO_ORIGIN}/api/integration/clock-today`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null))?.data;
    if (!data || typeof data.eligible !== "boolean") return null;
    if (data.eligible && (typeof data.link !== "string" || !/^https?:\/\//.test(data.link))) return null;
    return { status: "ok", clock: data as StaffClock };
  } catch {
    return null;
  }
}

/** "I forgot to check out, I left at 16:30" -> Tendo stores a claim the office confirms. */
export async function sendMissedCheckout(date: string, time: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const token = getToken();
  if (!token) return { ok: false, message: "Sign in again, then try once more." };
  try {
    const res = await fetch(`${TENDO_ORIGIN}/api/integration/clock-missed-checkout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ date, time }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, message: body?.message || "Could not send your check-out time. Try again." };
    refreshStaffClock();
    return { ok: true };
  } catch {
    return { ok: false, message: "No connection. Try again in a moment." };
  }
}

/** Re-render every second while the tab is visible (live counters). */
export function useSecondTick(active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => document.visibilityState === "visible" && setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

export function refreshStaffClock(): void {
  if (store.uid) void load(store.uid);
}

/** Hear about taps saved on the check-in page (toasts, celebration). */
export function onClockReport(fn: (r: ClockReport) => void): () => void {
  reportListeners.add(fn);
  return () => reportListeners.delete(fn);
}

function onMessage(e: MessageEvent) {
  if (e.origin !== TENDO_ORIGIN) return;
  const d = e.data;
  if (!d || d.type !== "amashuri:clock" || (d.action !== "check_in" && d.action !== "check_out") || typeof d.at !== "string") return;
  const report: ClockReport = { action: d.action, at: d.at.slice(0, 5), status: String(d.status ?? "").slice(0, 20) };
  const uid = store.uid;
  if (uid) void load(uid).then(() => reportListeners.forEach((fn) => fn(report)));
}

function onVisible() {
  if (document.visibilityState === "visible") refreshStaffClock();
}

function start() {
  if (mounted++ > 0) return;
  timer = window.setInterval(() => document.visibilityState === "visible" && refreshStaffClock(), POLL_MS);
  window.addEventListener("message", onMessage);
  window.addEventListener("focus", refreshStaffClock);
  document.addEventListener("visibilitychange", onVisible);
}

function stop() {
  if (--mounted > 0) return;
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  window.removeEventListener("message", onMessage);
  window.removeEventListener("focus", refreshStaffClock);
  document.removeEventListener("visibilitychange", onVisible);
}

export type OpenResult = "opened" | "copied" | "failed";

/**
 * Open the school's check-in page in its own tab (named, so a second click
 * reuses it), asking it to check in / out. The page does the real tap. Not
 * `noopener`: the page reports the saved tap back to this tab. The desktop app
 * cannot open web pages, so it copies the link instead.
 */
export async function openCheckIn(link: string, action?: "in" | "out"): Promise<OpenResult> {
  const url = checkInUrl(link, action);
  if (isNgaDesktop()) {
    try {
      await navigator.clipboard.writeText(checkInUrl(link));
      return "copied";
    } catch {
      return "failed";
    }
  }
  const w = window.open(url, "amashuri-checkin");
  if (w) return "opened";
  window.location.assign(url);
  return "opened";
}

export interface StaffClockState {
  /** server time minus device time */
  skewMs: number;
  staff: boolean;
  loading: boolean;
  answer: ClockAnswer | null;
  clock: StaffClock | undefined;
  moment: ClockMoment;
  /** school-local minutes after midnight, now */
  nowMin: number;
  /** the school's check-in page (null until known) */
  link: string | null;
}

export function useStaffClock(): StaffClockState {
  const { user } = useUser();
  const staff = isStaffUser(user);
  const uid: number | null = staff ? Number(user?.user?.user_id) : null;
  const [, setVersion] = useState(0);
  const [tick, setTick] = useState(() => Date.now());

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    listeners.add(bump);
    return () => {
      listeners.delete(bump);
    };
  }, []);

  useEffect(() => {
    if (!uid) return;
    start();
    void load(uid);
    // The moment (late, day ended) changes with the time even without a new answer.
    const t = window.setInterval(() => setTick(Date.now()), 30_000);
    return () => {
      window.clearInterval(t);
      stop();
    };
  }, [uid]);

  const answer = uid && store.uid === uid ? store.answer : null;
  const clock = answer?.clock;
  const tz = clock && clock.eligible && clock.open ? clock.timezone : "";
  const nowMin = schoolMinutesNow(tz, tick + store.skewMs);
  // The school of this session first (always right for this person), else the one remembered on the device.
  const sessionSlug: string = typeof user?.tenant?.slug === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(user.tenant.slug) ? user.tenant.slug : "";
  const fallback = useMemo(() => {
    const slug = sessionSlug || readRememberedSchool()?.slug;
    return slug ? `${TENDO_ORIGIN}/c/${slug}` : null;
  }, [sessionSlug]);
  const link = clock && clock.eligible ? clock.link : null;
  return {
    skewMs: store.skewMs,
    staff,
    loading: !!uid && (store.uid !== uid || store.loading),
    answer,
    clock,
    moment: uid ? clockMoment(answer, nowMin, fallback) : { kind: "hidden" },
    nowMin,
    link: link ?? (answer && answer.status !== "ok" ? fallback : null),
  };
}

export const tendoOrigin = TENDO_ORIGIN;
