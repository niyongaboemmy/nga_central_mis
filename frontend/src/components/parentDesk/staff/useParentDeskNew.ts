import { useEffect, useState } from "react";
import { schoolDesk } from "../../../api/parentDesk";
import { DESK_CHANGED } from "./useDeskLive";

/**
 * New parent cases for the side menu's badge: checked every minute while the tab is in
 * view, and at once when the inbox says something changed (DESK_CHANGED).
 */
export function useParentDeskNew(enabled: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      schoolDesk
        .summary()
        .then((s) => live && setN(s.new))
        .catch(() => undefined);
    };
    load();
    const t = window.setInterval(load, 60_000);
    window.addEventListener(DESK_CHANGED, load);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      window.clearInterval(t);
      window.removeEventListener(DESK_CHANGED, load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [enabled]);
  return enabled ? n : 0;
}
