import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/**
 * amashuri.com/parents: one concern to two schools, each child tagged to their school,
 * live validation on Continue, and the confirmation with one reference per school.
 */
const { desk, toast } = vi.hoisted(() => ({
  desk: { schools: vi.fn(), config: vi.fn(), submit: vi.fn(), track: vi.fn(), reply: vi.fn(), resendCode: vi.fn(), link: vi.fn() },
  toast: vi.fn(),
}));
vi.mock("../../../../api/parentDesk", async (orig) => ({ ...(await orig<any>()), publicDesk: desk }));
vi.mock("../../../../contexts/ToastContext", () => ({ useToast: () => ({ showToast: toast }) }));
vi.mock("../../../ui/ThemeToggle", () => ({ default: () => null }));

import ParentDeskPage from "../ParentDeskPage";
import { DEFAULT_LIMITS } from "../rules";

const config = {
  captcha: { provider: null, siteKey: null },
  limits: DEFAULT_LIMITS,
  categories: [
    { key: "marks", label: "Marks, reports & exams", urgent: false, handledBy: "SCHOOL" },
    { key: "safety", label: "Child safety & wellbeing", urgent: true, handledBy: "SCHOOL" },
  ],
  relationships: ["MOTHER", "FATHER", "GUARDIAN", "OTHER"],
  contactPrefs: ["CALL", "WHATSAPP", "EMAIL", "SMS"],
  smsAvailable: false,
};
const schools = [
  { slug: "green-hills", name: "Green Hills School", district: "Gasabo", logoUrl: null, introText: null },
  { slug: "lake-view", name: "Lake View Academy", district: "Rubavu", logoUrl: null, introText: null },
];

const renderAt = (path = "/parents") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/parents" element={<ParentDeskPage />} />
        <Route path="/parents/:slug" element={<ParentDeskPage />} />
      </Routes>
    </MemoryRouter>,
  );
const cont = () => fireEvent.click(screen.getByRole("button", { name: /continue/i }));

beforeEach(() => {
  sessionStorage.clear();
  Object.values(desk).forEach((f) => f.mockReset());
  toast.mockReset();
  desk.schools.mockResolvedValue(schools);
  desk.config.mockResolvedValue(config);
});

describe("Parent Help Desk form", () => {
  it("sends one concern to two schools with each child's school", async () => {
    desk.submit.mockResolvedValue({
      accessCode: "482913",
      cases: [
        { reference: "PHD-2026-00041", school: { slug: "green-hills", name: "Green Hills School" }, students: ["Keza Ineza"], priority: "NORMAL", dueAt: "2026-12-15T10:00:00Z", handledBy: "SCHOOL" },
        { reference: "PHD-2026-00042", school: { slug: "lake-view", name: "Lake View Academy" }, students: ["Ganza Mugisha"], priority: "NORMAL", dueAt: "2026-12-15T10:00:00Z", handledBy: "SCHOOL" },
      ],
    });
    renderAt();

    // 1. schools
    fireEvent.click(await screen.findByRole("button", { name: /Green Hills School/ }));
    fireEvent.click(screen.getByRole("button", { name: /Lake View Academy/ }));
    expect(screen.getByText("2 of 5 picked")).toBeInTheDocument();
    cont();

    // 2. you: Continue with nothing shows every problem at once
    cont();
    expect(await screen.findByText("Your name is needed.")).toBeInTheDocument();
    expect(screen.getByText("Your phone number is needed.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: "Marie Uwase" } });
    fireEvent.click(screen.getByRole("radio", { name: "Mother" }));
    fireEvent.change(screen.getByLabelText(/Mobile number/), { target: { value: "+254712345678" } });
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/Country set to Kenya/), "info");
    fireEvent.change(screen.getByLabelText(/E-mail/), { target: { value: "marie@gmial.com" } });
    fireEvent.click(await screen.findByRole("button", { name: "marie@gmail.com" }));
    expect(screen.getByRole("radio", { name: /SMS/ })).toBeDisabled();
    cont();

    // 3. children: a second row lands on the school that has none yet
    fireEvent.change(await screen.findByLabelText("Child 1 name"), { target: { value: "Keza Ineza" } });
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "School of child 1" })).getByRole("radio", { name: /Green Hills/ }));
    fireEvent.click(screen.getByRole("button", { name: /Add another child/ }));
    fireEvent.change(screen.getByLabelText("Child 2 name"), { target: { value: "Ganza Mugisha" } });
    expect(within(screen.getByRole("radiogroup", { name: "School of child 2" })).getByRole("radio", { name: /Lake View/ })).toHaveAttribute("aria-checked", "true");
    cont();

    // 4. concern
    fireEvent.click(await screen.findByRole("radio", { name: /Marks, reports/ }));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "Missing maths mark" } });
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: "The report card shows no maths mark for term one." } });
    cont();

    // 5. send: consent is required
    expect(await screen.findByText("2 cases, one per school")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Send to 2 schools/ }));
    expect(await screen.findByText(/Please agree/)).toBeInTheDocument();
    expect(desk.submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Send to 2 schools/ }));

    await waitFor(() => expect(desk.submit).toHaveBeenCalledTimes(1));
    expect(desk.submit.mock.calls[0][0]).toMatchObject({
      schools: ["green-hills", "lake-view"],
      parentName: "Marie Uwase",
      relationship: "MOTHER",
      phoneCountry: "KE",
      email: "marie@gmail.com",
      students: [
        { name: "Keza Ineza", school: "green-hills" },
        { name: "Ganza Mugisha", school: "lake-view" },
      ],
      category: "marks",
      consent: true,
    });
    expect(await screen.findByText("482913")).toBeInTheDocument();
    expect(screen.getByText("PHD-2026-00041")).toBeInTheDocument();
    expect(screen.getByText("PHD-2026-00042")).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("Sent to 2 schools", "success");
  });

  it("starts with the school of a school's own link, and sends server field errors back to their step", async () => {
    desk.submit.mockRejectedValue(Object.assign(new Error("Please check the highlighted fields."), { code: "VALIDATION", status: 400, fields: { phone: "This isn't a valid mobile number for the country you picked." } }));
    sessionStorage.setItem(
      "amashuri.parentDesk.draft",
      JSON.stringify({
        parentName: "Marie Uwase",
        relationship: "MOTHER",
        phoneCountry: "RW",
        phone: "0788 123 456",
        email: "marie@example.com",
        students: [{ name: "Keza Ineza", school: "" }],
        category: "marks",
        subject: "Missing maths mark",
        description: "The report card shows no maths mark for term one.",
      }),
    );
    renderAt("/parents/lake-view");
    expect(await screen.findByRole("button", { name: /Lake View Academy/ })).toHaveAttribute("aria-pressed", "true");
    for (let i = 0; i < 4; i++) {
      cont();
      await screen.findByText(`Step ${i + 2} of 5`);
    }
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));
    await waitFor(() => expect(desk.submit).toHaveBeenCalled());
    expect(desk.submit.mock.calls[0][0].students).toEqual([{ name: "Keza Ineza", school: "lake-view" }]);
    expect(await screen.findByText("About you")).toBeInTheDocument();
    expect(await screen.findByText(/isn't a valid mobile number/)).toBeInTheDocument();
  });
});
