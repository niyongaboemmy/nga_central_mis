import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { isSearchShortcut, OPEN_SEARCH_EVENT } from "./openSearch";

// The palette (and the help guides it searches) load on first use only.
const CommandPalette = lazy(() => import("./CommandPalette"));

/**
 * Mounted once, in the top bar, for signed-in people. Opens on ⌘K / Ctrl+K
 * anywhere, or on openUniversalSearch(); gives focus back to whatever had it
 * when the palette closes.
 */
const UniversalSearchHost: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [initialQuery, setInitialQuery] = useState("");
  const returnFocus = useRef<HTMLElement | null>(null);
  const openRef = useRef(false);
  openRef.current = open;

  useEffect(() => {
    const show = (query = "") => {
      returnFocus.current = document.activeElement as HTMLElement | null;
      setInitialQuery(query);
      setLoaded(true);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e)) return;
      e.preventDefault();
      // The same keys close it again (the palette's own Escape does too).
      if (openRef.current) setOpen(false);
      else show();
    };
    const onEvent = (e: Event) => show((e as CustomEvent).detail?.query ?? "");
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_SEARCH_EVENT, onEvent);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_SEARCH_EVENT, onEvent);
    };
  }, []);

  const close = () => {
    setOpen(false);
    const el = returnFocus.current;
    if (el && document.contains(el)) window.setTimeout(() => el.focus(), 0);
  };

  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <CommandPalette open={open} onClose={close} initialQuery={initialQuery} />
    </Suspense>
  );
};

export default UniversalSearchHost;
