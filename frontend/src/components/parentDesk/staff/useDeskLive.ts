/**
 * The desk's live connection (backend services/parentDesk/live.ts): a server-sent event
 * stream opened with a single-use ticket, so the token never goes into a URL. It only
 * carries ids and kinds; the inbox refetches through the permission-checked endpoints.
 * After three failed connects it gives up and the inbox's polling carries on alone.
 */
import { useEffect, useRef, useState } from "react";
import type { DeskApi, DeskLiveMessage } from "../../../api/parentDesk";

export type LiveMode = "connecting" | "live" | "polling";
export type Viewer = { userId: number; name: string; typing: boolean };

export function useDeskLive(desk: DeskApi, onCase: (m: Extract<DeskLiveMessage, { type: "case" }>) => void) {
  const [mode, setMode] = useState<LiveMode>("connecting");
  const [presence, setPresence] = useState<Record<number, Viewer[]>>({});
  const handler = useRef(onCase);
  handler.current = onCase;

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    let retries = 0;
    let timer: number | null = null;
    const connect = async () => {
      if (closed) return;
      if (typeof EventSource === "undefined") return setMode("polling");
      try {
        const ticket = await desk.liveTicket();
        if (closed) return;
        es = new EventSource(desk.streamUrl(ticket));
        es.onmessage = (m) => {
          let msg: DeskLiveMessage;
          try {
            msg = JSON.parse(m.data);
          } catch {
            return;
          }
          retries = 0;
          if (msg.type === "hello") setMode("live");
          else if (msg.type === "case") handler.current(msg);
          else if (msg.type === "presence") setPresence((p) => ({ ...p, [msg.id]: msg.viewers }));
        };
        es.onerror = () => {
          // The ticket is single-use: reconnecting needs a fresh one.
          es?.close();
          es = null;
          if (closed) return;
          retries++;
          setMode(retries > 3 ? "polling" : "connecting");
          // Keep trying slowly even after falling back, so a restart heals by itself.
          timer = window.setTimeout(connect, retries > 3 ? 60_000 : 2_000 * retries);
        };
      } catch {
        retries++;
        setMode("polling");
        if (!closed) timer = window.setTimeout(connect, 60_000);
      }
    };
    void connect();
    return () => {
      closed = true;
      es?.close();
      if (timer) window.clearTimeout(timer);
    };
  }, [desk]);

  return { mode, presence };
}

/** A short beep for a new case, made in the browser (no sound file). */
export function playChime() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.12, now + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(now + i * 0.12);
      o.stop(now + i * 0.12 + 0.3);
    });
    window.setTimeout(() => void ctx.close(), 800);
  } catch {
    /* sound is a nicety */
  }
}

export const SOUND_KEY = "amashuri.parentDesk.sound";
/** True until the person has said yes or no to the sound once. */
export const soundUndecided = () => {
  try {
    return localStorage.getItem(SOUND_KEY) === null;
  } catch {
    return false;
  }
};
export const soundOn = () => {
  try {
    // Off until the person turns it on (the inbox offers it once).
    return localStorage.getItem(SOUND_KEY) === "on";
  } catch {
    return false;
  }
};

/** Tells the side menu (and anything else) that the desk's counts may have changed. */
export const DESK_CHANGED = "amashuri:parent-desk-changed";
export const announceDeskChange = () => window.dispatchEvent(new Event(DESK_CHANGED));
