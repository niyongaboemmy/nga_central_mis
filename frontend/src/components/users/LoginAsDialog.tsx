import React, { useEffect, useState } from "react";
import { ArrowRight, Info, Loader2, UserCheck } from "lucide-react";
import Modal from "../ui/Modal";
import UserAvatar from "../ui/UserAvatar";
import { LoginAsError, startLoginAs } from "../../lib/loginAs";
import { useToast } from "../../contexts/ToastContext";
import type { Avatar } from "../../api/users";

/**
 * Confirm "Sign in as this user" (backend docs/LOGIN_AS_USER.md).
 *
 * Says who, what happens on this device, and what stays untouched; an optional
 * reason goes into the audit log. On success the new session is stored and the
 * browser does a full load of Home, so nothing of the administrator's own pages
 * stays in memory.
 */
export interface LoginAsTarget {
  userId: number;
  name: string;
  detail?: string | null;
  avatar?: Avatar | null;
}

interface Props {
  target: LoginAsTarget | null;
  onClose: () => void;
}

const LINES = [
  "You see Amashuri exactly as this person does, and what you change is saved in their name.",
  "Task Mentor, Tendo and Tupo on this device follow. Your own sessions there end on this device.",
  "Their own devices stay signed in and their password is not touched.",
  "The visit is recorded in the audit log and ends by itself after an hour. A bar at the top takes you back to your account at any time.",
];

const LoginAsDialog: React.FC<Props> = ({ target, onClose }) => {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setReason("");
      setError(null);
      setBusy(false);
    }
  }, [target]);

  const go = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const { name } = await startLoginAs(target.userId, reason);
      showToast(`Signed in as ${name}`, "success");
      window.location.assign("/home");
    } catch (err) {
      const e = err as LoginAsError;
      setError(e.message);
      showToast(e.message, "error");
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={!!target} onClose={() => !busy && onClose()} title="Sign in as this user" size="md">
      {target && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <div className="flex items-center gap-3.5 rounded-2xl border border-gray-200 bg-gray-50/60 px-4 py-4 dark:border-gray-700/70 dark:bg-gray-800/40">
            <UserAvatar userId={target.userId} name={target.name} avatar={target.avatar ?? null} size={44} />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-300">You will be signed in as</p>
              <p className="mt-0.5 truncate text-[15px] font-semibold text-gray-900 dark:text-white" title={target.name}>
                {target.name}
              </p>
              {target.detail && <p className="truncate text-xs text-gray-600 dark:text-gray-300">{target.detail}</p>}
            </div>
          </div>

          <div className="rounded-2xl bg-blue-50 px-4 py-3.5 dark:bg-blue-500/10">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-blue-800 dark:text-blue-200">
              <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
              What happens
            </p>
            <ul className="mt-2 space-y-1.5 pl-6 text-[13px] leading-snug text-gray-700 dark:text-gray-200">
              {LINES.map((line) => (
                <li key={line} className="relative before:absolute before:-left-3.5 before:top-[0.45rem] before:h-1.5 before:w-1.5 before:rounded-full before:bg-blue-500 dark:before:bg-blue-300">
                  {line}
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="login-as-reason" className="block text-sm font-medium text-gray-800 dark:text-gray-100">
              Reason <span className="font-normal text-gray-500 dark:text-gray-400">(optional)</span>
            </label>
            <input
              id="login-as-reason"
              type="text"
              maxLength={255}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: checking what a class teacher sees"
              className="h-11 w-full rounded-full border border-gray-300 bg-white px-4 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-2xl bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-11 rounded-full border border-gray-300 px-5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-blue-600 px-6 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <UserCheck className="h-4 w-4" aria-hidden="true" />}
              {busy ? "Signing in…" : "Sign in as this user"}
              {!busy && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

export default LoginAsDialog;
