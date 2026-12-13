import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

/** The case screen shows only what the server says this person may do. */
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("../../../../contexts/ToastContext", () => ({ useToast: () => ({ showToast: toast }) }));

import CaseDetail from "../CaseDetail";
import type { CaseDetailView, DeskApi } from "../../../../api/parentDesk";

const base: CaseDetailView = {
  id: 7,
  reference: "PHD-2026-00007",
  status: "RECEIVED",
  priority: "NORMAL",
  category: "marks",
  categoryLabel: "Marks, reports & exams",
  safety: false,
  route: "SCHOOL",
  subject: "Missing maths mark",
  parentName: "Marie Uwase",
  contactPref: "WHATSAPP",
  assignee: null,
  mine: false,
  createdAt: "2026-12-10T08:00:00Z",
  updatedAt: "2026-12-10T08:00:00Z",
  dueAt: "2026-12-12T08:00:00Z",
  firstResponseAt: null,
  overdue: false,
  escalated: false,
  schoolName: "Green Hills School",
  description: "The report card shows no maths mark.",
  proposedSolution: "Please add the mark and send the new report.",
  relationship: "MOTHER",
  phone: "+250788123456",
  phoneCountry: "RW",
  email: "marie@example.com",
  language: "rw",
  resolution: null,
  resolvedAt: null,
  closedAt: null,
  escalatedAt: null,
  anonymised: false,
  students: [{ position: 0, name: "Keza Ineza", match: null }],
  events: [{ id: 1, kind: "STATUS", at: "2026-12-10T08:00:00Z", from: null, to: "RECEIVED", text: "Received.", visibleToParent: true, by: "Amashuri", byKind: "SYSTEM", delivery: null }],
  deliveryProblem: false,
  siblings: [],
  can: { reply: true, note: true, status: true, assign: false, triage: false, escalate: false, reject: false, match: true, returnToSchool: false },
  nextStatuses: ["UNDER_REVIEW", "IN_PROGRESS"],
  replyStatuses: ["AWAITING_PARENT", "RESOLVED"],
  statusLabels: {} as any,
};

const deskWith = (d: CaseDetailView) =>
  ({ detail: vi.fn().mockResolvedValue(d), presence: vi.fn().mockResolvedValue(null), templates: vi.fn().mockResolvedValue([{ id: "b-received", title: "We received it", body: "Dear {parent}, we received {reference}.", builtIn: true }]), act: vi.fn().mockResolvedValue({ ...d, status: "RESOLVED", delivery: { email: true, sms: null } }) }) as unknown as DeskApi & { act: any };

beforeEach(() => (toast.mockReset(), localStorage.clear()));

describe("CaseDetail", () => {
  it("offers reply, a status after it and WhatsApp to a responder; no assign or reject", async () => {
    const desk = deskWith(base);
    render(<CaseDetail desk={desk} scope="SCHOOL" id={7} onChanged={vi.fn()} />);
    expect(await screen.findByText("Missing maths mark")).toBeInTheDocument();
    // The parent's suggested solution sits under their message.
    expect(screen.getByRole("region", { name: "Parent's suggested solution" })).toHaveTextContent("Please add the mark and send the new report.");
    for (const l of screen.getAllByRole("link", { name: /WhatsApp/ })) expect(l).toHaveAttribute("href", "https://wa.me/250788123456");
    expect(screen.queryByRole("button", { name: /Assign/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reject/ })).toBeNull();
    // Status changes read as actions, and phones get one labelled "Move to" menu.
    expect(screen.getByRole("button", { name: "Move to Under review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Move to$/ })).toBeInTheDocument();
    // No reply yet: the next step is offered.
    expect(screen.getByRole("button", { name: /Write a reply/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Reply to the parent"), { target: { value: "The mark is now on the report." } });
    fireEvent.click(screen.getByRole("radio", { name: "mark resolved" }));
    fireEvent.click(screen.getByRole("button", { name: /Send and resolve/ }));
    await waitFor(() => expect((desk as any).act).toHaveBeenCalledWith({ action: "reply", text: "The mark is now on the report.", status: "RESOLVED" }, 7));
    expect(toast).toHaveBeenCalledWith("Resolved and sent to the parent", "success");
  });

  it("someone who may only add notes gets the note box alone", async () => {
    render(<CaseDetail desk={deskWith({ ...base, can: { ...base.can, reply: false, status: false } })} scope="SCHOOL" id={7} onChanged={vi.fn()} />);
    expect(await screen.findByLabelText("Internal note")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Reply to parent/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Under review" })).toBeNull();
  });

  it("keeps an unsent reply as a draft and clears it once sent", async () => {
    const first = render(<CaseDetail desk={deskWith(base)} scope="SCHOOL" id={7} onChanged={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Reply to the parent"), { target: { value: "Half written" } });
    first.unmount();
    const desk = deskWith(base);
    render(<CaseDetail desk={desk} scope="SCHOOL" id={7} onChanged={vi.fn()} />);
    expect(await screen.findByLabelText("Reply to the parent")).toHaveValue("Half written");
    fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));
    await waitFor(() => expect((desk as any).act).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem("amashuri.parentDesk.draft.7")).toBeNull());
  });

  it("fills a saved reply with the case's details", async () => {
    render(<CaseDetail desk={deskWith(base)} scope="SCHOOL" id={7} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Saved replies/ }));
    fireEvent.click(await screen.findByRole("button", { name: /We received it/ }));
    expect(screen.getByLabelText("Reply to the parent")).toHaveValue(`Dear ${base.parentName.split(" ")[0]}, we received PHD-2026-00007.`);
  });

  it("says when a colleague is writing on the same case", async () => {
    render(<CaseDetail desk={deskWith(base)} scope="SCHOOL" id={7} onChanged={vi.fn()} viewers={[{ userId: 2, name: "Teacher One", typing: true }]} />);
    expect(await screen.findByText(/Teacher One is writing a reply/)).toBeInTheDocument();
  });
});
