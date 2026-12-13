import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/**
 * amashuri.com/parents: one concern to two schools, each child tagged to their school,
 * live validation on Continue, and the confirmation with one reference per school.
 */
const { desk, toast } = vi.hoisted(() => ({
  desk: { schools: vi.fn(), config: vi.fn(), grades: vi.fn(), submit: vi.fn(), track: vi.fn(), reply: vi.fn(), resendCode: vi.fn(), link: vi.fn() },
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
    { key: "fees", label: "Fees & payments", urgent: false, handledBy: "SCHOOL" },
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
  localStorage.setItem("amashuri.parentDesk.lang", "en");
  Object.values(desk).forEach((f) => f.mockReset());
  toast.mockReset();
  desk.schools.mockResolvedValue(schools);
  desk.config.mockResolvedValue(config);
  desk.grades.mockResolvedValue([]);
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
    // The visit notice sits in the page, not over the Continue button.
    // (two copies in the DOM: the desktop rail and the phone header; CSS shows one)
    const notes = await screen.findAllByRole("note");
    expect(notes[0]).toHaveTextContent(/We record visits/);
    fireEvent.click(within(notes[0]).getByRole("button", { name: "OK" }));
    expect(document.cookie).toMatch(/nga_notice_seen=/);

    // 1. schools
    fireEvent.click(await screen.findByRole("checkbox", { name: /Green Hills School/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Lake View Academy/ }));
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
    expect(screen.queryByRole("radio", { name: /SMS/ })).not.toBeInTheDocument(); // shown only once SMS works
    cont();

    // 3. children: none yet; each one is added in a sheet, and a new one lands on the school that has none yet
    cont();
    expect(await screen.findByText("Add at least one child.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Add a child/ }));
    let sheet = await screen.findByRole("dialog", { name: "Add a child" });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Add$/ }));
    expect(await within(sheet).findByText("Write the child's name.")).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText(/Child's full name/), { target: { value: "Keza Ineza" } });
    fireEvent.click(within(sheet).getByRole("radio", { name: /Green Hills/ }));
    fireEvent.click(within(sheet).getByRole("button", { name: /^Add$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Edit Keza Ineza" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Add a child/ }));
    sheet = await screen.findByRole("dialog", { name: "Add a child" });
    expect(within(sheet).getByRole("radio", { name: /Lake View/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.change(within(sheet).getByLabelText(/Child's full name/), { target: { value: "Ganza Mugisha" } });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Add$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("2 of 8")).toBeInTheDocument();
    cont();

    // 4. concern
    fireEvent.click(await screen.findByRole("button", { name: /It is about/ }));
    fireEvent.change(screen.getByRole("combobox", { name: /Search a topic/ }), { target: { value: "marks" } });
    fireEvent.click(screen.getByRole("option", { name: /Marks, reports/ }));
    expect(screen.getByRole("button", { name: /It is about/ })).toHaveTextContent("Marks, reports & exams");
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "Missing maths mark" } });
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: "The report card shows no maths mark for term one." } });
    cont();

    // 5. send: consent is required
    expect(await screen.findByText("2 cases, one per program")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Send to 2 programs/ }));
    expect(await screen.findByText(/Please agree/)).toBeInTheDocument();
    expect(desk.submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    fireEvent.click(screen.getByRole("button", { name: /Send to 2 programs/ }));

    await waitFor(() => expect(desk.submit).toHaveBeenCalledTimes(1));
    expect(desk.submit.mock.calls[0][0]).toMatchObject({
      schools: ["green-hills", "lake-view"],
      parentName: "Marie Uwase",
      relationship: "MOTHER",
      phoneCountry: "KE",
      phone: "+254712345678",
      language: "en",
      email: "marie@gmail.com",
      students: [
        { name: "Keza Ineza", school: "green-hills" },
        { name: "Ganza Mugisha", school: "lake-view" },
      ],
      category: "marks",
      consent: true,
    });
    expect(await screen.findByText("482913")).toBeInTheDocument();
    expect(screen.getByText("Check your e-mail")).toBeInTheDocument();
    expect(screen.getByText(/This device stays signed in/)).toBeInTheDocument();
    expect(screen.getByText("PHD-2026-00041")).toBeInTheDocument();
    expect(screen.getByText("PHD-2026-00042")).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("Sent to 2 programs", "success");
  });

  it("lets the parent pick each child's grade from the school's list", async () => {
    desk.grades.mockResolvedValue([
      { id: 11, label: "G1", program: "Primary" },
      { id: 12, label: "G2", program: "Primary" },
    ]);
    desk.submit.mockResolvedValue({ accessCode: "123456", receipt: { emailed: true, to: "marie@example.com" }, cases: [{ reference: "PHD-2026-00060", school: { slug: "lake-view", name: "Lake View Academy" }, students: ["Keza Ineza"], grades: ["G2"], priority: "NORMAL", dueAt: "2026-12-15T10:00:00Z", handledBy: "SCHOOL" }] });
    sessionStorage.setItem(
      "amashuri.parentDesk.draft",
      JSON.stringify({ parentName: "Marie Uwase", relationship: "MOTHER", phoneCountry: "RW", phone: "788123456", email: "marie@example.com", students: [], category: "marks", subject: "Missing maths mark", description: "The report card shows no maths mark for term one." }),
    );
    renderAt("/parents/lake-view");
    await screen.findByRole("checkbox", { name: /Lake View Academy/ });
    cont();
    await screen.findByText("Step 2 of 5");
    cont();
    await screen.findByText("Step 3 of 5");
    fireEvent.click(await screen.findByRole("button", { name: /Add a child/ }));
    const sheet = await screen.findByRole("dialog", { name: "Add a child" });
    fireEvent.change(within(sheet).getByLabelText(/Child's full name/), { target: { value: "Keza Ineza" } });
    // Short grade names show as chips right in the window (no second list on top).
    fireEvent.click(await within(sheet).findByRole("radio", { name: "G2" }));
    expect(within(sheet).getByRole("radio", { name: "G2" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(sheet).getByRole("button", { name: /^Add$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(desk.grades).toHaveBeenCalledWith("lake-view");
    expect(screen.getByText("G2")).toBeInTheDocument();
    for (let i = 3; i < 5; i++) {
      cont();
      await screen.findByText(`Step ${i + 1} of 5`);
    }
    expect(await screen.findByText(/Keza Ineza \(G2\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));
    await waitFor(() => expect(desk.submit).toHaveBeenCalledTimes(1));
    expect(desk.submit.mock.calls[0][0].students).toEqual([{ name: "Keza Ineza", school: "lake-view", gradeId: 12 }]);
  });

  it("adds another concern on the review step with the same details and children", async () => {
    desk.submit.mockResolvedValue({
      accessCode: "123456",
      receipt: { emailed: true, to: "marie@example.com" },
      cases: [
        { reference: "PHD-2026-00050", subject: "Missing maths mark", school: { slug: "lake-view", name: "Lake View Academy" }, students: ["Keza Ineza"], priority: "NORMAL", dueAt: "2026-12-15T10:00:00Z", handledBy: "SCHOOL" },
        { reference: "PHD-2026-00051", subject: "Fees receipt missing", school: { slug: "lake-view", name: "Lake View Academy" }, students: ["Keza Ineza"], priority: "NORMAL", dueAt: "2026-12-15T10:00:00Z", handledBy: "SCHOOL" },
      ],
    });
    sessionStorage.setItem(
      "amashuri.parentDesk.draft",
      JSON.stringify({
        parentName: "Marie Uwase",
        relationship: "MOTHER",
        phoneCountry: "RW",
        phone: "788123456",
        email: "marie@example.com",
        students: [{ name: "Keza Ineza", school: "" }],
        category: "marks",
        subject: "Missing maths mark",
        description: "The report card shows no maths mark for term one.",
      }),
    );
    renderAt("/parents/lake-view");
    await screen.findByRole("checkbox", { name: /Lake View Academy/ });
    for (let i = 0; i < 4; i++) {
      cont();
      await screen.findByText(`Step ${i + 2} of 5`);
    }
    fireEvent.click((await screen.findAllByRole("button", { name: /Add another concern/ }))[0]);
    const sheet = await screen.findByRole("dialog", { name: "Another concern" });
    expect(within(sheet).getByText(/Same details and children: Keza Ineza/)).toBeInTheDocument();
    // Nothing filled in: every field says what is missing; the same title as the first is refused.
    fireEvent.change(within(sheet).getByLabelText(/Title/), { target: { value: "missing maths mark" } });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Add$/ }));
    expect(await within(sheet).findByText("Two concerns have the same title.")).toBeInTheDocument();
    expect(within(sheet).getByText("Choose what it is about.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: /It is about/ }));
    fireEvent.click(screen.getByRole("option", { name: /Fees & payments/ }));
    fireEvent.change(within(sheet).getByLabelText(/Title/), { target: { value: "Fees receipt missing" } });
    fireEvent.change(within(sheet).getByLabelText(/What happened/), { target: { value: "I paid the second term fees and got no receipt." } });
    fireEvent.change(within(sheet).getByLabelText(/What would solve it/), { target: { value: "Send me the receipt." } });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Add$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("2 concerns")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Fees receipt missing" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));
    await waitFor(() => expect(desk.submit).toHaveBeenCalledTimes(1));
    expect(desk.submit.mock.calls[0][0]).toMatchObject({
      subject: "Missing maths mark",
      students: [{ name: "Keza Ineza", school: "lake-view" }],
      moreConcerns: [{ category: "fees", subject: "Fees receipt missing", description: "I paid the second term fees and got no receipt.", proposedSolution: "Send me the receipt." }],
    });
    // The done screen tells the cases apart by their title.
    expect(await screen.findByText("Fees receipt missing")).toBeInTheDocument();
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
    expect(await screen.findByRole("checkbox", { name: /Lake View Academy/ })).toHaveAttribute("aria-checked", "true");
    for (let i = 0; i < 4; i++) {
      cont();
      await screen.findByText(`Step ${i + 2} of 5`);
    }
    fireEvent.click(await screen.findByRole("checkbox", { name: /I agree/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Send$/ }));
    await waitFor(() => expect(desk.submit).toHaveBeenCalled());
    expect(desk.submit.mock.calls[0][0].students).toEqual([{ name: "Keza Ineza", school: "lake-view", gradeId: null }]);
    // An older draft's "0788 123 456" is sent as the full international number.
    expect(desk.submit.mock.calls[0][0].phone).toBe("+250788123456");
    expect(await screen.findByText("About you")).toBeInTheDocument();
    expect(await screen.findByText(/isn't a valid mobile number/)).toBeInTheDocument();
  });

  it("works in Kinyarwanda, checks a Rwandan number as it is typed, and says when the e-mail could not go", async () => {
    localStorage.setItem("amashuri.parentDesk.lang", "rw");
    desk.submit.mockResolvedValue({
      accessCode: "120044",
      receipt: { emailed: false, to: "marie@example.com" },
      cases: [{ reference: "PHD-2026-00043", school: { slug: "lake-view", name: "Lake View Academy" }, students: ["Keza Ineza"], priority: "NORMAL", dueAt: "2026-12-15T10:00:00Z", handledBy: "SCHOOL" }],
    });
    renderAt("/parents/lake-view");
    expect(await screen.findByText("Porogaramu ni iyihe?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Komeza/ }));
    expect(await screen.findByText("Umwirondoro wawe")).toBeInTheDocument();

    const phone = await screen.findByLabelText(/Telefoni igendanwa/);
    expect(phone).toHaveAttribute("placeholder", "788 123 456");
    fireEvent.change(phone, { target: { value: "0" } });
    expect(phone).toHaveValue(""); // the trunk 0 is dropped: +250 is already there
    fireEvent.change(phone, { target: { value: "2521234567" } });
    expect(phone).toHaveValue("252 123 456"); // a tenth digit is refused
    expect(await screen.findByText(/zitangirwa na 7/)).toBeInTheDocument(); // judged as soon as it is complete
    fireEvent.change(phone, { target: { value: "788123456" } });
    expect(phone).toHaveValue("788 123 456");
    await waitFor(() => expect(screen.queryByText(/zitangirwa na 7/)).not.toBeInTheDocument());
    expect(screen.getByText("9 / 9")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Amazina yombi/), { target: { value: "Marie Uwase" } });
    fireEvent.click(screen.getByRole("radio", { name: "Mama" }));
    fireEvent.change(screen.getByLabelText(/Imeyili/), { target: { value: "marie@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Komeza/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Ongeraho umwana/ }));
    const sheet = await screen.findByRole("dialog", { name: "Ongeraho umwana" });
    fireEvent.change(within(sheet).getByLabelText(/Amazina yombi y'umwana/), { target: { value: "Keza Ineza" } });
    fireEvent.click(within(sheet).getByRole("button", { name: /^Ongeraho$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Komeza/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Birebana na/ }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "fees" } }); // English words find it too
    expect(screen.getByRole("option", { name: /Amafaranga/ })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "amanota" } });
    fireEvent.click(screen.getByRole("option", { name: /Amanota, raporo/ }));
    fireEvent.change(screen.getByLabelText(/Umutwe/), { target: { value: "Amanota y'imibare" } });
    fireEvent.change(screen.getByLabelText(/Sobanura ikibazo\/icyifuzo/), { target: { value: "Raporo ntigaragaza amanota y'imibare y'igihembwe cya mbere." } });
    fireEvent.click(screen.getByRole("button", { name: /Komeza/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Nemeye/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Ohereza$/ }));

    await waitFor(() => expect(desk.submit).toHaveBeenCalled());
    expect(desk.submit.mock.calls[0][0]).toMatchObject({ language: "rw", phone: "+250788123456", phoneCountry: "RW" });
    expect(await screen.findByText(/Ntitwashoboye kohereza imeyili yemeza/)).toBeInTheDocument();
    expect(screen.getByText("120044")).toBeInTheDocument();
    localStorage.removeItem("amashuri.parentDesk.lang");
  });

  it("asks for a language on the first visit, once", async () => {
    localStorage.removeItem("amashuri.parentDesk.lang");
    const first = renderAt();
    const dialog = await screen.findByRole("dialog", { name: /Choose your language/ });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Kinyarwanda/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Choose your language/ })).not.toBeInTheDocument());
    expect(localStorage.getItem("amashuri.parentDesk.lang")).toBe("rw");
    expect(await screen.findByText("Porogaramu ni iyihe?")).toBeInTheDocument();
    first.unmount();

    renderAt();
    await screen.findByText("Porogaramu ni iyihe?");
    expect(screen.queryByRole("dialog", { name: /Choose your language/ })).not.toBeInTheDocument();
  });
});
