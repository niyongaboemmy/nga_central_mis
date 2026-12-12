import React, { useState } from "react";

/** A school's logo, or its initials on a blue tile when it has none (or it fails to load). */
const SIZES = { sm: "h-6 w-6 text-[10px]", md: "h-9 w-9 text-xs", lg: "h-12 w-12 text-sm" } as const;

/** Initials from letters only: "(Kigali)" or "&" never become an initial. */
const initialsOf = (name: string) =>
  name
    .replace(/\([^)]*\)/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

const SchoolMark: React.FC<{ name: string; logoUrl?: string | null; size?: keyof typeof SIZES; className?: string }> = ({ name, logoUrl, size = "md", className = "" }) => {
  const [broken, setBroken] = useState(false);
  if (logoUrl && !broken) {
    // The white backing (for transparent logos) is inset 1px: painted under the image's own
    // rounded edge, Chrome blends it into the anti-aliased curve and a light hairline shows
    // around every opaque logo on dark surfaces.
    return (
      <span className={`${SIZES[size]} relative block shrink-0 rounded-lg ${className}`}>
        <span aria-hidden="true" className="absolute inset-px rounded-[inherit] bg-white" />
        <img src={logoUrl} alt="" onError={() => setBroken(true)} className="relative block h-full w-full rounded-[inherit] object-contain" />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={`${SIZES[size]} shrink-0 rounded-lg bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200 font-bold flex items-center justify-center ${className}`}>
      {initialsOf(name)}
    </span>
  );
};

export default SchoolMark;
