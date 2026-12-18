import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MarksCompletionPage from "../MarksCompletionPage";
import MarksSummaryCard from "../MarksSummaryCard";
import type { MarksCompletion, MarksSummary } from "../../../api/marks";

const completionMock = vi.fn();
const summaryMock = vi.fn();
const exportMock = vi.fn();
const sheetMock = vi.fn();
const assessmentsMock = vi.fn();
const saveMock = vi.fn();
const showToast = vi.fn();

vi.mock("../../../api/marks", async (orig) => ({
  ...(await orig<typeof import("../../../api/marks")>()),
  marksApi: {
    completion: (fresh?: boolean) => completionMock(fresh),
    summary: (fresh?: boolean) => summaryMock(fresh),
    exportCompletion: (f: unknown, format: string) => exportMock(f, format),
    subjectAssessments: (id: number) => assessmentsMock(id),
    sheet: (id: number) => sheetMock(id),
    saveScores: (id: number, scores: unknown) => saveMock(id, scores),
    create: vi.fn(),
  },
}));
vi.mock("../../../contexts/ToastContext", () => ({ useToast: () => ({ showToast }) }));

const cat = (category: string, o: object = {}) => ({ category, assessments: 1, finished: 1, recorded: 10, expected: 10, rate: 100, status: "complete", items: [{ kind: "manual", id: 1, title: "Class work 1", at: null, closed: true, recorded: 10, expected: 10, missing: 0 }], ...o });
const completion = (scope: "all" | "assigned" = "all"): MarksCompletion =>
  ({
    term: "Term 1",
    academic_year: "2026-2027",
    builder: "tvet",
    categories: [
      { key: "FA", label: "Formative Assessment", short: "FA" },
      { key: "CA", label: "Comprehensive Assessment", short: "CA" },
    ],
    excluded: [{ key: "IA", label: "Integrated Assessment" }],
    scope,
    generated_at: new Date().toISOString(),
    subjects: [
      {
        subject_id: 1,
        name: "Web Development",
        code: "SPEWJ302",
        class_groups: ["L3 A"],
        teachers: ["Aline U."],
        students: 10,
        categories: [cat("FA", { recorded: 6, rate: 60, status: "in_progress" }), cat("CA", { assessments: 0, finished: 0, recorded: 0, expected: 0, rate: 0, status: "not_started", items: [] })],
        recorded: 6,
        expected: 10,
        rate: 30,
        status: "in_progress",
        unmapped: 0,
        missing_marks: 4,
      },
      { subject_id: 2, name: "Physics", code: "GENAP302", class_groups: ["L3 B"], teachers: ["Eric N."], students: 10, categories: [cat("FA"), cat("CA")], recorded: 20, expected: 20, rate: 100, status: "complete", unmapped: 0, missing_marks: 0 },
    ],
    totals: {} as MarksCompletion["totals"],
  }) as MarksCompletion;

const page = () =>
  render(
    <MemoryRouter>
      <MarksCompletionPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  completionMock.mockResolvedValue(completion());
});

describe("Marks > Recording completion", () => {
  it("shows a skeleton, then the school's card categories (IA skipped), overall rate and every subject", async () => {
    page();
    expect(screen.getByTestId("completion-skeleton")).toBeInTheDocument();
    await screen.findByTestId("subject-1");
    expect(screen.getByText(/TVET report card · FA · CA/)).toBeInTheDocument();
    expect(screen.getByText("Every subject of the school")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Overall completion 65%" })).toBeInTheDocument();
    expect(screen.getByText(/Integrated Assessment is skipped: it isn't mandatory/)).toBeInTheDocument();
    expect(within(screen.getByTestId("category-CA")).getByText(/1 subject without an assessment/)).toBeInTheDocument();
    const web = within(screen.getByTestId("subject-1"));
    expect(web.getByText("None")).toBeInTheDocument();
    expect(web.getByText("4 marks missing")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "By teacher" })).toBeInTheDocument();
  });

  it("filters by status and by search, and totals what is listed", async () => {
    page();
    await screen.findByTestId("subject-1");
    fireEvent.click(screen.getByTestId("status-complete"));
    expect(screen.queryByTestId("subject-1")).toBeNull();
    expect(screen.getByTestId("subject-2")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Overall completion 100%" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Clear filters/ }));
    fireEvent.change(screen.getByPlaceholderText("Search a subject or code"), { target: { value: "zzz" } });
    expect(screen.getByText("No subject matches these filters.")).toBeInTheDocument();
  });

  it("opens a subject to its assessments per category", async () => {
    page();
    fireEvent.click(await screen.findByTestId("subject-1"));
    expect(screen.getByText("No assessment yet. The report card needs at least one.")).toBeInTheDocument();
    expect(screen.getByText("Class work 1")).toBeInTheDocument();
  });

  it("downloads the filtered report and says so; says why when it fails", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    exportMock.mockResolvedValueOnce({ blob: new Blob(["x"]), name: "marks-completion.pdf" });
    page();
    await screen.findByTestId("subject-1");
    fireEvent.click(screen.getByTestId("status-in_progress"));
    fireEvent.click(screen.getByTestId("export-menu"));
    fireEvent.click(screen.getByRole("menuitem", { name: /PDF, on the school letterhead/ }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("PDF report downloaded.", "success"));
    expect(exportMock).toHaveBeenCalledWith(expect.objectContaining({ status: "in_progress" }), "pdf");

    exportMock.mockRejectedValueOnce({ response: { data: { code: "RATE_LIMITED", message: "Too many reports — wait a minute and try again." } } });
    fireEvent.click(screen.getByTestId("export-menu"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Excel workbook/ }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Too many reports — wait a minute and try again.", "error"));
  });

  it("refreshes by itself, can be paused, and explains a failure with a way to retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      page();
      await screen.findByTestId("subject-1");
      expect(completionMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(completionMock).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole("button", { name: "Pause live updates" }));
      await vi.advanceTimersByTimeAsync(61_000);
      expect(completionMock).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/Paused/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a teacher sees only assigned subjects, with Record shortcuts for the empty category", async () => {
    completionMock.mockResolvedValue(completion("assigned"));
    summaryMock.mockResolvedValue({ provisioned: true, term: "Term 1", academic_year: "2026-2027", builder: "tvet", categories: completion().categories, subjects: [], totals: {}, can_record: true });
    page();
    fireEvent.click(await screen.findByTestId("subject-1"));
    expect(screen.getByText("My assigned subjects")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "By teacher" })).toBeNull();
    expect(screen.getByRole("button", { name: /Record CA/ })).toBeInTheDocument();
  });

  it("shows the reason and Try again when the first load fails", async () => {
    completionMock.mockRejectedValueOnce({ response: { data: { code: "TASK_MENTOR_UNAVAILABLE", message: "Task Mentor can't be reached right now. Try again in a moment." } } });
    page();
    expect(await screen.findByText("Task Mentor can't be reached right now. Try again in a moment.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await screen.findByTestId("subject-1");
  });
});

const summary: MarksSummary = {
  provisioned: true,
  term: "Term 1",
  academic_year: "2026-2027",
  builder: "tvet",
  categories: [
    { key: "FA", label: "Formative Assessment", short: "FA" },
    { key: "CA", label: "Comprehensive Assessment", short: "CA" },
  ],
  subjects: [
    {
      subject_id: 1,
      name: "Web Development",
      code: "SPEWJ302",
      class_groups: ["L3 A"],
      students: 2,
      assessments: 1,
      finished: 1,
      recorded: 1,
      expected: 2,
      completion: 50,
      average: 62,
      pass_rate: 50,
      unmapped: 0,
      incomplete: 1,
      categories: [
        { category: "FA", assessments: 1, with_marks: 1, missing_marks: 1, status: "incomplete" },
        { category: "CA", assessments: 0, with_marks: 0, missing_marks: 0, status: "none" },
      ],
      gaps: 2,
    },
  ],
  totals: { subjects: 1, assessments: 1, recorded: 1, expected: 2, completion: 50, average: 62, unmapped: 0, missing_marks: 1, gaps: 2 },
  can_record: true,
};

describe("Marks this term (Home) + Record marks", () => {
  const card = () =>
    render(
      <MemoryRouter>
        <MarksSummaryCard />
      </MemoryRouter>,
    );

  it("summarises the term and names the categories still without marks", async () => {
    summaryMock.mockResolvedValue(summary);
    card();
    expect(screen.getByTestId("marks-summary-loading")).toBeInTheDocument();
    const c = within(await screen.findByTestId("marks-summary"));
    expect(c.getByText("50%")).toBeInTheDocument();
    expect(c.getByText("1 of 2 marks recorded")).toBeInTheDocument();
    expect(c.getByText("FA: 1 missing · no CA")).toBeInTheDocument();
    expect(c.getByRole("link", { name: /Completion dashboard/ })).toHaveAttribute("href", "/marks/completion");
  });

  it("stays out of the way for someone with no assigned subject, or when Task Mentor is down", async () => {
    summaryMock.mockResolvedValue({ ...summary, subjects: [] });
    const { container, unmount } = card();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    unmount();
    summaryMock.mockRejectedValue(new Error("down"));
    const again = card();
    await waitFor(() => expect(again.container).toBeEmptyDOMElement());
  });

  it("records marks: subject, assessment, type a mark and A for absent, save only the changes", async () => {
    summaryMock.mockResolvedValue(summary);
    assessmentsMock.mockResolvedValue({ term: "Term 1", academic_year: "2026-2027", builder: "tvet", students: 2, assessments: [{ id: 5, title: "Class work 1", assessment_type: "class_work", assessment_number: 1, assessment_date: "2026-11-01", max_score: 20, add_to_final_grade: true, recorded: 1, category: "FA" }] });
    sheetMock.mockResolvedValue({
      assessment: { id: 5, course_id: 1, title: "Class work 1", assessment_type: "class_work", assessment_date: "2026-11-01", max_score: 20, term: "Term 1", academic_year: "2026-2027", category: "FA" },
      students: [
        { student_id: 11, name: "Ana One", reg_number: null },
        { student_id: 12, name: "Ben Two", reg_number: null },
      ],
      scores: [{ student_id: 11, score: 15, status: "scored" }],
    });
    saveMock.mockResolvedValue({ saved: 1 });
    card();
    fireEvent.click(await screen.findByTestId("home-record-marks"));
    fireEvent.click(await screen.findByRole("button", { name: /Web Development/ }));
    expect(await screen.findByTestId("new-exam")).toHaveTextContent("End-of-term exam (CA)");
    fireEvent.click(screen.getByRole("button", { name: /Class work 1/ }));
    const sheet = within(await screen.findByTestId("marks-sheet"));
    expect(sheet.getByText("1/2 recorded")).toBeInTheDocument();
    expect(sheet.getByLabelText("Mark for Ana One")).toHaveValue("15");
    expect(screen.getByTestId("save-marks")).toBeDisabled();
    fireEvent.change(sheet.getByLabelText("Mark for Ben Two"), { target: { value: "a" } });
    expect(sheet.getByText("2/2 recorded")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("save-marks"));
    await waitFor(() => expect(saveMock).toHaveBeenCalledWith(5, [{ student_id: 12, score: 0, status: "absent" }]));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Saved 1 mark in Task Mentor.", "success"));
    expect(summaryMock).toHaveBeenLastCalledWith(true);
  });

  it("refuses a mark above the maximum before it is sent", async () => {
    summaryMock.mockResolvedValue(summary);
    assessmentsMock.mockResolvedValue({ term: "Term 1", academic_year: "y", builder: "tvet", students: 1, assessments: [{ id: 5, title: "Class work 1", assessment_type: "class_work", assessment_number: 1, assessment_date: null, max_score: 20, add_to_final_grade: true, recorded: 0, category: "FA" }] });
    sheetMock.mockResolvedValue({ assessment: { id: 5, course_id: 1, title: "Class work 1", assessment_type: "class_work", assessment_date: null, max_score: 20, term: "Term 1", academic_year: "y", category: "FA" }, students: [{ student_id: 11, name: "Ana One", reg_number: null }], scores: [] });
    card();
    fireEvent.click(await screen.findByTestId("home-record-marks"));
    fireEvent.click(await screen.findByRole("button", { name: /Web Development/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Class work 1/ }));
    fireEvent.change(await screen.findByLabelText("Mark for Ana One"), { target: { value: "25" } });
    fireEvent.click(screen.getByTestId("save-marks"));
    expect(showToast).toHaveBeenCalledWith("Ana One's mark must be between 0 and 20.", "error");
    expect(saveMock).not.toHaveBeenCalled();
  });
});
