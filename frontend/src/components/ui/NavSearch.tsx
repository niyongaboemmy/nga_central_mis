import React from "react";
import { Search } from "lucide-react";
import { openUniversalSearch } from "../search/openSearch";
import { isMac } from "../search/platform";

/**
 * The top-bar search button. It opens universal search
 * (components/search/CommandPalette.tsx), which finds pages, people,
 * subjects, notes, documents, projects and more — only what the signed-in
 * person may open. ⌘K / Ctrl+K does the same from anywhere.
 */
const NavSearch: React.FC = () => {
  const shortcut = isMac() ? "⌘K" : "Ctrl+K";
  return (
    <button
      type="button"
      onClick={() => openUniversalSearch()}
      className="p-2 rounded-full text-text-secondary-light dark:text-text-secondary-dark/70 hover:bg-surface-light dark:hover:bg-surface-dark transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      title={`Search (${shortcut})`}
      aria-label="Search"
      aria-keyshortcuts="Meta+K Control+K"
      aria-haspopup="dialog"
    >
      <Search className="w-5 h-5" />
    </button>
  );
};

export default NavSearch;
