/**
 * "Sign in as this user" (backend docs/LOGIN_AS_USER.md).
 *
 * A super administrator opens a session AS another person of the school, to see and
 * test what that person sees. Here:
 *
 *  - startLoginAs() / returnToMyAccount(): the MIS endpoints. Both answer exactly like
 *    a sign-in; the new token is stored, the other MIS tabs are told, and the caller
 *    does a full page load (UserContext.noteIdentity drops the previous person's
 *    cached data first).
 *  - actingClaims(): is this browser's session an acting one (claims `imp` + `act`)?
 *  - loginAsStatus(): who is visiting whom and for how long (the banner).
 *  - watchPersonChanges(): another tab started or left a visit -> reload into it.
 */
import api from "../services/api";
import { getToken, setToken } from "../utils/auth";

export type LoginAsErrorCode =
  | "FORBIDDEN"
  | "ALREADY_ACTING"
  | "NOT_ACTING"
  | "NOT_A_BROWSER_SESSION"
  | "USER_REQUIRED"
  | "USER_NOT_FOUND"
  | "SAME_USER"
  | "TARGET_INACTIVE"
  | "TARGET_NO_SIGN_IN"
  | "TARGET_PROTECTED"
  | "SIGN_IN_AGAIN"
  | "BLOCKED"
  | "TOO_MANY_ATTEMPTS"
  | "IMPERSONATION_ENDED"
  | "IMPERSONATION_BLOCKED";

export class LoginAsError extends Error {
  constructor(
    readonly code: LoginAsErrorCode | "UNKNOWN",
    message: string,
  ) {
    super(message);
  }
}

export interface LoginAsSession {
  id: number;
  actor: { id: number; name: string } | null;
  target: { id: number; name: string } | null;
  reason: string | null;
  startedAt: string;
  secondsLeft: number;
  expiresAt: string;
}

const claimsOf = (token: string | null): Record<string, any> | null => {
  try {
    const part = token?.split(".")[1];
    if (!part) return null;
    return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")));
  } catch {
    return null;
  }
};

/** The acting claims of this browser's session (unverified: display only), or null. */
export function actingClaims(token: string | null = getToken()): { sessionId: number; actorId: number; userId: number; exp: number | null } | null {
  const c = claimsOf(token);
  if (!c || c.imp === undefined || c.imp === null) return null;
  return { sessionId: Number(c.imp), actorId: Number(c.act?.sub), userId: Number(c.userId), exp: typeof c.exp === "number" ? c.exp : null };
}

/** Where "Return to my account" lands: the page the visit started from. */
const RETURN_KEY = "nga.loginAs.returnTo";
const rememberReturn = (path: string | null) => {
  try {
    if (path) localStorage.setItem(RETURN_KEY, path);
    else localStorage.removeItem(RETURN_KEY);
  } catch {
    /* private mode: return lands on Users */
  }
};
export const returnPath = (): string => {
  try {
    const p = localStorage.getItem(RETURN_KEY);
    return p && p.startsWith("/") && !p.startsWith("//") ? p : "/users";
  } catch {
    return "/users";
  }
};

const CHANNEL = "nga-person";
// A BroadcastChannel message also reaches the other channel objects of the SAME page:
// the tab that made the change navigates by itself and must not reload under it.
const TAB_ID = Math.random().toString(36).slice(2);
function announcePersonChange(userId: number | undefined): void {
  try {
    const bc = new BroadcastChannel(CHANNEL);
    bc.postMessage({ type: "person-changed", userId, from: TAB_ID });
    bc.close();
  } catch {
    /* old browsers: the storage event on "token" still reaches other tabs */
  }
}

const fail = (err: any, fallback: string): LoginAsError =>
  err instanceof LoginAsError ? err : new LoginAsError(err?.response?.data?.code ?? "UNKNOWN", err?.response?.data?.message ?? fallback);

/** Open a session as `userId`; on success the new token is stored (the caller reloads). */
export async function startLoginAs(userId: number, reason?: string): Promise<{ name: string }> {
  try {
    const from = `${window.location.pathname}${window.location.search}`;
    const res = await api.post("/auth/impersonation/start", reason?.trim() ? { userId, reason: reason.trim() } : { userId });
    const data = res.data?.data;
    if (!data?.token) throw new LoginAsError("UNKNOWN", "The sign-in did not complete. Please try again.");
    rememberReturn(from);
    setToken(data.token);
    announcePersonChange(data.user?.user_id);
    const name = [data.profile?.first_name, data.profile?.last_name].filter(Boolean).join(" ") || data.user?.username || "this user";
    return { name };
  } catch (err) {
    throw fail(err, "Could not sign in as this user. Please try again.");
  }
}

/** Leave the visit; on success the administrator's own token is stored (the caller reloads). */
export async function returnToMyAccount(): Promise<{ to: string }> {
  try {
    const res = await api.post("/auth/impersonation/stop");
    const data = res.data?.data;
    if (!data?.token) throw new LoginAsError("UNKNOWN", "Could not return to your account. Please sign in again.");
    setToken(data.token);
    announcePersonChange(data.user?.user_id);
    const to = returnPath();
    rememberReturn(null);
    return { to };
  } catch (err) {
    throw fail(err, "Could not return to your account. Please try again.");
  }
}

export async function loginAsStatus(): Promise<LoginAsSession | null> {
  const res = await api.get("/auth/impersonation");
  return (res.data?.data?.session as LoginAsSession | null) ?? null;
}

/** "42 min", "1 h 05 min", "under a minute". */
export function fmtTimeLeft(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/**
 * Another MIS tab signed in as someone, or returned: this tab's page still shows the
 * previous person while its requests already carry the new token. Reload into it.
 * Returns the cleanup.
 */
export function watchPersonChanges(currentUserId: () => number | null, onChange: () => void = () => window.location.reload()): () => void {
  let done = false;
  const fire = () => {
    if (done) return;
    done = true;
    onChange();
  };
  const differs = (userId: unknown) => {
    const mine = currentUserId();
    return !!mine && Number.isFinite(Number(userId)) && Number(userId) > 0 && Number(userId) !== mine;
  };
  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel(CHANNEL);
    bc.onmessage = (e) => {
      if (e.data?.type === "person-changed" && e.data.from !== TAB_ID && differs(e.data.userId)) fire();
    };
  } catch {
    bc = null;
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === "token" && e.newValue && e.oldValue && e.newValue !== e.oldValue && differs(claimsOf(e.newValue)?.userId)) fire();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    done = true;
    bc?.close();
    window.removeEventListener("storage", onStorage);
  };
}
