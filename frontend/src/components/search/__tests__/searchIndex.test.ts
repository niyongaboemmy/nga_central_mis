import { describe, it, expect, beforeEach } from "vitest";
import { House, Users } from "lucide-react";
import {
  clearRecents,
  highlight,
  loadRecents,
  pageEntries,
  pushRecent,
  rankText,
  RECENT_MAX,
  searchPages,
  tokensOf,
} from "../searchIndex";
import type { NavArea } from "../../ui/nav/navModel";

const areas: NavArea[] = [
  { id: "home", label: "Home", icon: House, link: { label: "Home", path: "/home", icon: House } },
  {
    id: "admin",
    label: "Administration",
    icon: Users,
    groups: [
      { label: "People", items: [{ label: "Users", path: "/users", icon: Users }, { label: "Import parents", path: "/families/import", icon: Users }] },
      { label: "Administration", items: [{ label: "Settings", path: "/settings", icon: Users }] },
    ],
  },
];

describe("tokens, ranking and highlighting", () => {
  it("splits on spaces, lower-cases, dedupes and caps at five words", () => {
    expect(tokensOf("  Lesson  NOTES lesson ")).toEqual(["lesson", "notes"]);
    expect(tokensOf("a b c d e f")).toHaveLength(5);
    expect(tokensOf("   ")).toEqual([]);
  });

  it("needs every word somewhere and ranks the title first", () => {
    expect(rankText(["users"], "Users")).toBe(100);
    expect(rankText(["use"], "Users")).toBeGreaterThan(rankText(["ser"], "Users"));
    expect(rankText(["people"], "Users", ["Administration › People"])).toBeGreaterThan(0);
    expect(rankText(["people", "zzz"], "Users", ["People"])).toBe(0);
    expect(rankText([], "Users")).toBe(0);
  });

  it("marks every match, case-insensitively, merging neighbours", () => {
    expect(highlight("Uwase Marie", ["uwa", "marie"])).toEqual([
      { text: "Uwa", match: true },
      { text: "se ", match: false },
      { text: "Marie", match: true },
    ]);
    expect(highlight("aaa", ["a"])).toEqual([{ text: "aaa", match: true }]);
    expect(highlight("", ["a"])).toEqual([]);
  });
});

describe("pages", () => {
  it("lists every visible page once, with where it sits in the menu", () => {
    const entries = pageEntries(areas, [{ label: "Profile", path: "/profile", icon: Users }, { label: "Home", path: "/home", icon: House }]);
    expect(entries.map((e) => [e.label, e.trail])).toEqual([
      ["Home", "Home"],
      ["Users", "Administration › People"],
      ["Import parents", "Administration › People"],
      ["Settings", "Administration"],
      ["Profile", "Account"],
    ]);
  });

  it("finds pages by label, menu place and the words people use for them", () => {
    const entries = pageEntries(areas, []);
    expect(searchPages(entries, "users")[0].path).toBe("/users");
    // "staff" is not in the label: it is one of the page's keywords
    expect(searchPages(entries, "staff").map((p) => p.path)).toEqual(["/users"]);
    expect(searchPages(entries, "people").map((p) => p.path).sort()).toEqual(["/families/import", "/users"]);
    expect(searchPages(entries, "")).toEqual([]);
  });
});

describe("recents", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the latest first, once each, per user, up to the cap", () => {
    for (let i = 0; i < RECENT_MAX + 2; i++) pushRecent(7, { key: `page:/p${i}`, kind: "page", title: `P${i}`, url: `/p${i}` });
    pushRecent(7, { key: "page:/p3", kind: "page", title: "P3", url: "/p3" });
    const list = loadRecents(7);
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0].key).toBe("page:/p3");
    expect(new Set(list.map((r) => r.key)).size).toBe(list.length);
    expect(loadRecents(8)).toEqual([]);
    clearRecents(7);
    expect(loadRecents(7)).toEqual([]);
  });

  it("ignores a corrupted store", () => {
    localStorage.setItem("nga.search.recent.9", "{not json");
    expect(loadRecents(9)).toEqual([]);
    localStorage.setItem("nga.search.recent.9", JSON.stringify([{ nope: 1 }, { key: "a", url: "/a", title: "A", kind: "page" }]));
    expect(loadRecents(9).map((r) => r.key)).toEqual(["a"]);
  });
});
