/** "Get a browser alert when a parent writes" -- shown until the browser has been asked once. */
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, X } from "lucide-react";
import { useToast } from "../../../contexts/ToastContext";
import { alertPermission, askForAlerts } from "../../../utils/browserAlerts";
import { btn } from "./deskUi";

const KEY = "amashuri.parentDesk.alertsPromptHidden";

const AlertsPrompt: React.FC = () => {
  const { showToast } = useToast();
  const [perm, setPerm] = useState(alertPermission);
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });
  if (hidden || perm === "unsupported" || perm === "granted") return null;
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* private mode */
    }
  };
  const turnOn = async () => {
    const p = await askForAlerts();
    setPerm(p);
    if (p === "granted") showToast("Browser alerts are on for parent cases", "success");
    else showToast("Alerts are blocked. Allow notifications for this site in the browser settings.", "error");
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-blue-50 px-4 py-3 text-sm text-blue-950 dark:bg-blue-500/10 dark:text-blue-50">
      <BellRing className="h-4 w-4 shrink-0 text-blue-600" aria-hidden />
      <p className="min-w-0 flex-1">
        {perm === "denied" ? (
          "Browser alerts are blocked for this site. Allow notifications in the browser settings to hear about new cases."
        ) : (
          <>
            Get an alert when a parent writes, even in another tab. For alerts with Amashuri closed, also turn on push in{" "}
            <Link to="/reminders" className="font-semibold underline underline-offset-2">
              Reminder Hub
            </Link>
            .
          </>
        )}
      </p>
      {perm === "default" && (
        <button type="button" className={btn.primary} onClick={() => void turnOn()}>
          Turn on alerts
        </button>
      )}
      <button type="button" className={btn.icon} aria-label="Hide" onClick={hide}>
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
};

export default AlertsPrompt;
