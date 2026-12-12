/**
 * Any part of the app can open universal search (a top-bar button, an empty
 * state's "Search for it"...) without holding a reference to it: the single
 * host in the top bar listens for this event.
 */
export const OPEN_SEARCH_EVENT = "nga:open-search";

export function openUniversalSearch(query = "") {
  window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT, { detail: { query } }));
}

/** ⌘K on a Mac, Ctrl+K elsewhere (both accepted everywhere). */
export const isSearchShortcut = (e: KeyboardEvent) =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "k" || e.key === "K");
