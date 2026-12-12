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
  ({ detail: vi.fn().mockResolvedValue(d), act: vi.fn().mockResolvedValue({ ...d, status: "RESOLVED", delivery: { email: true, sms: null } }) }) as unknown as DeskApi & { act: any };

beforeEach(() => toast.mockReset());

describe("CaseDetail", () => {
  it("offers reply, a status after it and WhatsApp to a responder; no assign or reject", async () => {
    const desk = deskWith(base);
    render(<CaseDetail desk={desk} scope="SCHOOL" id={7} onChanged={vi.fn()} />);
    expect(await screen.findByText("Missing maths mark")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /WhatsApp/ })).toHaveAttribute("href", "https://wa.me/250788123456");
    expect(screen.queryByRole("button", { name: /Assign/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reject/ })).toBeNull();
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
});
