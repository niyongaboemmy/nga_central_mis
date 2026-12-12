import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { Clock, Inbox } from "lucide-react";

/** The mail-client inbox: folders filter the list, rows show status, j / k walk the cases. */
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../../../../contexts/ToastContext", () => ({ useToast: () => ({ showToast: toast }) }));
vi.mock("../../../../api/parentDesk", async (orig) => ({
  ...(await orig<typeof import("../../../../api/parentDesk")>()),
  publicDesk: { config: vi.fn().mockResolvedValue({ categories: [] }) },
}));

import DeskWorkspace, { type Folder } from "../DeskWorkspace";
import type { CaseRowView, DeskApi } from "../../../../api/parentDesk";

const row = (id: number, over: Partial<CaseRowView> = {}): CaseRowView => ({
  id,
  reference: `PHD-2026-0000${id}`,
  status: "RECEIVED",
  priority: "NORMAL",
  category: "marks",
  categoryLabel: "Marks",
  safety: false,
  route: "SCHOOL",
  subject: `Concern ${id}`,
  snippet: `Details of concern ${id}`,
  parentName: "Marie Uwase",
  contactPref: "CALL",
  students: ["Keza Ineza"],
  assignee: null,
  mine: false,
  createdAt: "2026-12-10T08:00:00Z",
  updatedAt: "2026-12-10T08:00:00Z",
  dueAt: null,
  firstResponseAt: null,
  overdue: false,
  escalated: false,
  ...over,
});

const folders: Folder[] = [
  { key: "inbox", label: "Inbox", icon: Inbox, filter: { status: "open" }, count: 2 },
  { key: "overdue", label: "Overdue", icon: Clock, filter: { status: "open", overdue: "1" }, count: 1, alert: true, group: "Needs attention" },
];

let desk: DeskApi & { cases: ReturnType<typeof vi.fn>; detail: ReturnType<typeof vi.fn> };
const Where = () => <p data-testid="where">{useLocation().search}</p>;
const renderDesk = () =>
  render(
    <MemoryRouter initialEntries={["/parent-desk"]}>
      <Routes>
        <Route
          path="/parent-desk"
          element={
            <>
              <DeskWorkspace desk={desk} scope="SCHOOL" folders={folders} head={<p>Desk</p>} empty={<p>Pick a case</p>} />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  toast.mockReset();
  desk = {
    cases: vi.fn().mockResolvedValue({ cases: [row(1), row(2, { status: "AWAITING_PARENT", subject: "Concern 2" })], restricted: 0 }),
    detail: vi.fn().mockReturnValue(new Promise(() => undefined)),
    act: vi.fn(),
    presence: vi.fn().mockResolvedValue(null),
    // No live stream in tests: the workspace keeps polling.
    liveTicket: vi.fn().mockRejectedValue(new Error("offline")),
    streamUrl: vi.fn(),
    templates: vi.fn().mockResolvedValue([]),
  } as any;
});

describe("DeskWorkspace", () => {
  it("lists cases with their status and a preview, and a folder changes the filter", async () => {
    renderDesk();
    const list = await screen.findByRole("list", { name: "Case list" });
    expect(within(list).getByText(/Details of concern 1/)).toBeInTheDocument();
    expect(within(list).getByText("Waiting for parent")).toBeInTheDocument();
    expect(desk.cases).toHaveBeenLastCalledWith({ status: "open", q: undefined });

    fireEvent.click(screen.getAllByRole("button", { name: /Overdue/ })[0]);
    await waitFor(() => expect(desk.cases).toHaveBeenLastCalledWith({ status: "open", overdue: "1", q: undefined }));
    expect(screen.getByTestId("where").textContent).toContain("f=overdue");
  });

  it("opens the next case with j and closes it with Escape", async () => {
    renderDesk();
    await screen.findByRole("list", { name: "Case list" });
    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toContain("case=1"));
    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toContain("case=2"));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.getByTestId("where").textContent).not.toContain("case="));
  });

  it("asks once whether to play a sound for new cases; it stays off until turned on", async () => {
    localStorage.removeItem("amashuri.parentDesk.sound");
    const first = renderDesk();
    fireEvent.click(await screen.findByRole("button", { name: "No thanks" }));
    expect(localStorage.getItem("amashuri.parentDesk.sound")).toBe("off");
    expect(screen.queryByText(/Play a short sound/)).toBeNull();
    first.unmount();
    renderDesk();
    await screen.findByText("Concern 2");
    expect(screen.queryByText(/Play a short sound/)).toBeNull();
    expect(screen.getByRole("button", { name: /Sound off/ })).toHaveAttribute("aria-pressed", "false");
  });
});
