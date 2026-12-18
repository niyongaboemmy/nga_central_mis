import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Undo2, UserCheck } from "lucide-react";
import { LoginAsError, LoginAsSession, actingClaims, fmtTimeLeft, loginAsStatus, returnToMyAccount } from "../../lib/loginAs";
import { useToast } from "../../contexts/ToastContext";
import { removeToken } from "../../utils/auth";

/**
 * The bar shown on every page while an administrator is signed in as someone else:
 * who they are acting as, how long is left, and the way back to their own account.
 * Renders nothing in an ordinary session, so the layout can always mount it.
 */
const LoginAsBanner: React.FC = () => {
  const { showToast } = useToast();
  const claims = useMemo(() => actingClaims(), []);
  const [session, setSession] = useState<LoginAsSession | null>(null);
  const [loading, setLoading] = useState(!!claims);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!claims) return;
    let alive = true;
    loginAsStatus()
      .then((s) => alive && setSession(s))
      .catch(() => undefined)
      .finally(() => alive && setLoading(false));
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [claims]);

  if (!claims) return null;

  // The token's own expiry is the truth even when the details could not be loaded.
  const endsAt = session ? new Date(session.expiresAt).getTime() : claims.exp ? claims.exp * 1000 : null;
  const secondsLeft = endsAt ? Math.max(0, Math.round((endsAt - now) / 1000)) : null;
  const low = secondsLeft !== null && secondsLeft < 300;

  const back = async () => {
    setBusy(true);
    try {
      const { to } = await returnToMyAccount();
      showToast("You are back in your own account", "success");
      window.location.assign(to);
    } catch (err) {
      const e = err as LoginAsError;
      if (e.code === "IMPERSONATION_ENDED") {
        // The visit is over on the server: nothing to return from, sign in again.
        showToast("This visit has ended. Please sign in again.", "warning");
        removeToken();
        window.location.assign("/");
        return;
      }
      showToast(e.message, "error");
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      aria-label="Signed in as another user"
      data-testid="login-as-banner"
      className="sticky top-16 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 bg-blue-600 px-4 py-2 text-sm text-white"
    >
      <p className="flex min-w-0 basis-full items-start gap-2 leading-snug sm:basis-0 sm:flex-1 sm:items-center">
        <UserCheck className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" aria-hidden="true" />
        <span className="min-w-0">
        {loading ? (
          <span className="inline-block h-4 w-56 max-w-full animate-pulse rounded-full bg-white/30 align-middle" aria-label="Loading" />
        ) : (
          <>
            You are signed in as <strong className="font-semibold">{session?.target?.name ?? "another user"}</strong>
            {session?.actor?.name ? <span className="opacity-90"> · your account: {session.actor.name}</span> : null}
          </>
        )}
        </span>
      </p>
      {secondsLeft !== null && (
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${low ? "bg-white text-red-700" : "bg-white/20"}`}>
          <span className="sr-only">Time left: </span>
          {secondsLeft > 0 ? `${fmtTimeLeft(secondsLeft)} left` : "ended"}
        </span>
      )}
      <button
        type="button"
        onClick={back}
        disabled={busy}
        className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />}
        {busy ? "Returning…" : "Return to my account"}
      </button>
    </div>
  );
};

export default LoginAsBanner;
