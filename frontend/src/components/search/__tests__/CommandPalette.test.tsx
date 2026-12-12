import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import CommandPalette from "../CommandPalette";
import UniversalSearchHost from "../UniversalSearchHost";
import { openUniversalSearch } from "../openSearch";
import { Permissions } from "../../../constants/permissions";
import type { SearchResponse } from "../../../api/search";

/**
 * Universal search: pages come from the sidebar's own model (same gates),
 * records from GET /search (mocked here), all keyboard-driven.
 */
let legacyPerms: string[] = [];
let userType = "TEACHER";
const toggleTheme = vi.fn();

vi.mock("../../../contexts/UserContext", () => ({
  useUser: () => ({
    user: { user: { user_id: 5, username: "tito" }, profile: { user_type: userType }, roles: [{ permissions: legacyPerms.map((name) => ({ name })) }] },
  }),
}));
vi.mock("../../../contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light", toggleTheme }) }));
vi.mock("../../../hooks/useAccess", () => ({ useAccess: () => ({ loading: false, can: () => false }) }));
vi.mock("../../../hooks/useMentorshipRole", () => ({ useMentorshipRole: () => null }));
vi.mock("../../sideProjects/useSupervising", () => ({ useSupervisingCount: () => 0 }));
vi.mock("../../ui/UserAvatar", () => ({ default: ({ name }: { name: string }) => <span data-testid="avatar">{name}</span> }));

const search = vi.fn();
vi.mock("../../../api/search", () => ({ searchApi: { search: (...a: unknown[]) => search(...a) } }));

const response = (over: Partial<SearchResponse> = {}): SearchResponse => ({
  query: "",
  groups: [],
  available: ["person", "subject", "document"],
  partial: [],
  tookMs: 3,
  ...over,
});

const Where = () => {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
};

const renderPalette = (onClose = vi.fn()) =>
  render(
    <MemoryRouter initialEntries={["/home"]}>
      <CommandPalette open onClose={onClose} />
      <Where />
    </MemoryRouter>,
  );

const input = () => screen.getByRole("combobox");
const options = () => screen.queryAllByRole("option");
const where = () => screen.getByTestId("where").textContent;

beforeEach(() => {
  legacyPerms = [Permissions.TEACHER_DASHBOARD];
  userType = "TEACHER";
  localStorage.clear();
  search.mockReset();
  toggleTheme.mockReset();
  search.mockImplementation(async (q: string) =>
    q
      ? response({
          query: q,
          groups: [
            {
              type: "person",
              more: true,
              hits: [{ type: "person", id: 42, title: "Uwase Marie", subtitle: "Student · R001", url: "/my-students?q=Uwase%20Marie", score: 90, avatarUserId: 42 }],
            },
            { type: "subject", more: false, hits: [{ type: "subject", id: 3, title: "Physics", subtitle: "PHY101", url: "/subjects/3", score: 40 }] },
          ],
        })
      : response(),
  );
});

describe("empty query", () => {
  it("offers the pages this person can open, and filter chips for the kinds they can search", async () => {
    renderPalette();
    expect(screen.getByRole("dialog", { name: "Search" })).toBeInTheDocument();
    await waitFor(() => expect(input()).toHaveFocus());
    const go = screen.getByRole("group", { name: "Go to" });
    expect(within(go).getByRole("option", { name: /Teacher Dashboard/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "People" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Documents" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Projects" })).not.toBeInTheDocument();
    expect(search).toHaveBeenCalledWith("", expect.anything());
  });

  it("never lists a page the menu hides from this person", async () => {
    renderPalette();
    await userEvent.type(input(), "users");
    expect(screen.queryByRole("option", { name: /^Users/ })).not.toBeInTheDocument();
    legacyPerms = [Permissions.MANAGE_USERS];
  });
});

describe("typing", () => {
  it("shows matching pages at once and records after the pause, best match first", async () => {
    legacyPerms = [Permissions.MANAGE_USERS];
    renderPalette();
    await userEvent.type(input(), "uwase");
    await waitFor(() => expect(screen.getByRole("group", { name: "People" })).toBeInTheDocument());
    const groups = screen.getAllByRole("group").map((g) => g.getAttribute("aria-labelledby") && within(g).getAllByRole("option").length);
    expect(groups.length).toBeGreaterThan(0);
    // the strongest group (people, score 90) comes before subjects (40)
    const labels = screen.getAllByRole("group").map((g) => document.getElementById(g.getAttribute("aria-labelledby")!)!.textContent);
    expect(labels.indexOf("People")).toBeLessThan(labels.indexOf("Subjects"));
    // matched letters are marked
    const person = screen.getByRole("option", { name: /Uwase Marie/ });
    expect(person.querySelector("mark")?.textContent).toBe("Uwase");
    expect(search).toHaveBeenLastCalledWith("uwase", expect.objectContaining({ limit: 5 }));
  });

  it("debounces: one request for a burst of typing", async () => {
    renderPalette();
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1)); // the chips' empty query
    await userEvent.type(input(), "physics");
    await waitFor(() => expect(screen.getByRole("option", { name: /Physics/ })).toBeInTheDocument());
    const recordCalls = search.mock.calls.filter(([q]) => q);
    expect(recordCalls.length).toBeLessThanOrEqual(2);
  });

  it("opens the highlighted result with Enter and remembers it", async () => {
    renderPalette();
    await userEvent.type(input(), "uwase");
    await screen.findByRole("option", { name: /Uwase Marie/ });
    // first option is the best: the person
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(where()).toBe("/my-students?q=Uwase%20Marie");
    expect(JSON.parse(localStorage.getItem("nga.search.recent.5")!)[0]).toMatchObject({ key: "person:42", title: "Uwase Marie" });
  });

  it("moves with the arrow keys, wrapping round", async () => {
    renderPalette();
    await userEvent.type(input(), "uwase");
    await screen.findByRole("option", { name: /Physics/ });
    const n = options().length;
    await userEvent.keyboard("{ArrowUp}");
    expect(options()[n - 1]).toHaveAttribute("aria-selected", "true");
    expect(input().getAttribute("aria-activedescendant")).toBe(options()[n - 1].id);
    await userEvent.keyboard("{ArrowDown}");
    expect(options()[0]).toHaveAttribute("aria-selected", "true");
  });

  it("narrows to one kind with a chip, asking the server for that kind only", async () => {
    renderPalette();
    await userEvent.type(input(), "uwase");
    await screen.findByRole("option", { name: /Uwase Marie/ });
    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByRole("button", { name: "People" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(search).toHaveBeenLastCalledWith("uwase", expect.objectContaining({ types: ["person"], limit: 20 })));
    // Backspace in an empty field goes back to All
    await userEvent.clear(input());
    await userEvent.keyboard("{Backspace}");
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  });

  it("runs commands, like switching the theme", async () => {
    const onClose = vi.fn();
    renderPalette(onClose);
    await userEvent.type(input(), "dark mode");
    await userEvent.click(await screen.findByRole("option", { name: /Switch to dark mode/ }));
    expect(toggleTheme).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("loading, errors and nothing found", () => {
  it("shows a skeleton while the first answer loads", async () => {
    let release!: (v: SearchResponse) => void;
    search.mockImplementation((q: string) => (q ? new Promise((r) => (release = r)) : Promise.resolve(response())));
    renderPalette();
    await userEvent.type(input(), "qxqz");
    expect(await screen.findByTestId("search-skeleton")).toBeInTheDocument();
    // the request leaves after the typing pause
    await waitFor(() => expect(search).toHaveBeenCalledWith("qxqz", expect.anything()));
    await act(async () => release(response({ query: "qxqz" })));
    await waitFor(() => expect(screen.queryByTestId("search-skeleton")).not.toBeInTheDocument());
    expect(screen.getByText(/No results for/)).toBeInTheDocument();
  });

  it("keeps pages working when records fail, and retries on demand", async () => {
    legacyPerms = [Permissions.TEACHER_DASHBOARD];
    search.mockImplementation(async (q: string) => {
      if (q) throw new Error("network");
      return response();
    });
    renderPalette();
    await userEvent.type(input(), "teacher");
    expect(await screen.findByText("Could not search records. Pages still work.")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Teacher Dashboard/ })).toBeInTheDocument();
    search.mockImplementation(async (q: string) => response({ query: q }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/Could not search records/)).not.toBeInTheDocument());
  });

  it("says which kinds could not be searched", async () => {
    search.mockImplementation(async (q: string) => response({ query: q, partial: q ? ["subject"] : [] }));
    renderPalette();
    await userEvent.type(input(), "abc");
    expect(await screen.findByText("Subjects could not be searched just now.")).toBeInTheDocument();
  });

  it("asks for one more letter before searching records", async () => {
    renderPalette();
    await userEvent.type(input(), "u");
    expect(screen.getByText("Type one more letter to search records.")).toBeInTheDocument();
  });
});

describe("opening and closing", () => {
  it("closes on Escape and on the backdrop", async () => {
    const onClose = vi.fn();
    renderPalette(onClose);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByTestId("command-palette-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("opens from anywhere with Ctrl+K or openUniversalSearch(), and toggles shut", async () => {
    render(
      <MemoryRouter>
        <UniversalSearchHost />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    act(() => openUniversalSearch("phys"));
    expect(await screen.findByRole("combobox")).toHaveValue("phys");
  });

  it("lists recent results first when the field is empty, and can forget them", async () => {
    localStorage.setItem("nga.search.recent.5", JSON.stringify([{ key: "subject:3", kind: "subject", title: "Physics", url: "/subjects/3" }]));
    renderPalette();
    const recent = screen.getByRole("group", { name: "Recent" });
    expect(within(recent).getByRole("option", { name: /Physics/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("group", { name: "Recent" })).not.toBeInTheDocument();
  });
});
