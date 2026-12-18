import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MarksCompletionPage from "../MarksCompletionPage";
import MarksHomeSection from "../MarksHomeSection";
import MarksDetailsDialog from "../MarksDetailsDialog";
import type { MarksCompletion, MarksMatrix, MarksSummary } from "../../../api/marks";

const completionMock = vi.fn();
const summaryMock = vi.fn();
const exportMock = vi.fn();
const sheetMock = vi.fn();
const assessmentsMock = vi.fn();
const saveMock = vi.fn();
const matrixMock = vi.fn();
const gradeMock = vi.fn();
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
    matrix: (id: number) => matrixMock(id),
    gradeAssignment: (id: number, student: number, score: number) => gradeMock(id, student, score),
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

describe("Home: marks recording completion + Record marks", () => {
  const card = () =>
    render(
      <MemoryRouter>
        <MarksHomeSection />
      </MemoryRouter>,
    );

  it("shows a skeleton, then the rate; warns when completion is low, for the teacher's own subjects", async () => {
    completionMock.mockResolvedValue(completion("assigned"));
    card();
    expect(screen.getByTestId("marks-home-loading")).toBeInTheDocument();
    const c = within(await screen.findByTestId("marks-home"));
    expect(screen.getByTestId("marks-home")).toHaveAttribute("data-level", "behind");
    expect(c.getByRole("img", { name: "Marks recording completion 65%" })).toBeInTheDocument();
    expect(c.getByText("My assigned subjects")).toBeInTheDocument();
    expect(c.getByRole("heading", { name: "Marks recording is behind" })).toBeInTheDocument();
    expect(c.getByRole("alert")).toHaveTextContent("1 of 2 subjects below 75% · 4 marks missing");
    expect(c.getByText("1 subject without an assessment")).toBeInTheDocument();
    expect(c.getByRole("button", { name: /Web Development/ })).toHaveTextContent("30%");
    expect(c.getByTestId("home-record-marks")).toBeInTheDocument();
    expect(c.getByRole("link", { name: /Completion dashboard/ })).toHaveAttribute("href", "/marks/completion");
  });

  it("for school-wide staff counts every subject, without the teacher's Record shortcut; no warning when all is recorded", async () => {
    const all = completion("all");
    all.subjects = [all.subjects[1], { ...all.subjects[1], subject_id: 3, name: "Chemistry" }];
    completionMock.mockResolvedValue(all);
    card();
    const c = within(await screen.findByTestId("marks-home"));
    expect(screen.getByTestId("marks-home")).toHaveAttribute("data-level", "complete");
    expect(c.getByText("Every subject of the school")).toBeInTheDocument();
    expect(c.getByRole("heading", { name: "All marks are recorded" })).toBeInTheDocument();
    expect(c.queryByRole("alert")).toBeNull();
    expect(c.queryByTestId("home-record-marks")).toBeNull();
  });

  it("says low under 50%, and stays out of the way with no subject or when Task Mentor is down", async () => {
    const low = completion("assigned");
    low.subjects = [low.subjects[0]];
    completionMock.mockResolvedValue(low);
    const first = card();
    await screen.findByTestId("marks-home");
    expect(screen.getByTestId("marks-home")).toHaveAttribute("data-level", "low");
    expect(screen.getByRole("alert")).toHaveTextContent("Completion is low");
    first.unmount();

    completionMock.mockResolvedValue({ ...completion("assigned"), subjects: [] });
    const none = card();
    await waitFor(() => expect(none.container).toBeEmptyDOMElement());
    none.unmount();
    completionMock.mockRejectedValue(new Error("down"));
    const down = card();
    await waitFor(() => expect(down.container).toBeEmptyDOMElement());
  });

  it("records marks: subject, assessment, type a mark and A for absent, save only the changes", async () => {
    completionMock.mockResolvedValue(completion("assigned"));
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
    fireEvent.click(await within(await screen.findByTestId("record-marks-dialog")).findByRole("button", { name: /Web Development/ }));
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
    await waitFor(() => expect(completionMock).toHaveBeenLastCalledWith(true));
  });

  it("refuses a mark above the maximum before it is sent", async () => {
    completionMock.mockResolvedValue(completion("assigned"));
    summaryMock.mockResolvedValue(summary);
    assessmentsMock.mockResolvedValue({ term: "Term 1", academic_year: "y", builder: "tvet", students: 1, assessments: [{ id: 5, title: "Class work 1", assessment_type: "class_work", assessment_number: 1, assessment_date: null, max_score: 20, add_to_final_grade: true, recorded: 0, category: "FA" }] });
    sheetMock.mockResolvedValue({ assessment: { id: 5, course_id: 1, title: "Class work 1", assessment_type: "class_work", assessment_date: null, max_score: 20, term: "Term 1", academic_year: "y", category: "FA" }, students: [{ student_id: 11, name: "Ana One", reg_number: null }], scores: [] });
    card();
    fireEvent.click(await screen.findByTestId("home-record-marks"));
    fireEvent.click(await within(await screen.findByTestId("record-marks-dialog")).findByRole("button", { name: /Web Development/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Class work 1/ }));
    fireEvent.change(await screen.findByLabelText("Mark for Ana One"), { target: { value: "25" } });
    fireEvent.click(screen.getByTestId("save-marks"));
    expect(showToast).toHaveBeenCalledWith("Ana One's mark must be between 0 and 20.", "error");
    expect(saveMock).not.toHaveBeenCalled();
  });
});

const cellOf = (state: string, score: number | null = null) => ({ state, score });
const matrix = (): MarksMatrix =>
  ({
    subject_id: 1,
    term: "Term 1",
    academic_year: "2026-2027",
    builder: "tvet",
    categories: [
      { key: "FA", label: "Formative Assessment", short: "FA" },
      { key: "CA", label: "Comprehensive Assessment", short: "CA" },
    ],
    can_edit: true,
    generated_at: new Date().toISOString(),
    assessments: [
      { key: "manual:5", kind: "manual", id: 5, title: "Class work 1", category: "FA", max_score: 20, at: null, closed: true, optional: false, editable: true, recorded: 1, missing: 2, to_grade: 0 },
      { key: "quiz:7", kind: "quiz", id: 7, title: "Quiz 1", category: "FA", max_score: 10, at: null, closed: true, optional: false, editable: false, recorded: 2, missing: 1, to_grade: 0 },
      { key: "assignment:9", kind: "assignment", id: 9, title: "Essay", category: null, max_score: 30, at: null, closed: true, optional: false, editable: true, recorded: 1, missing: 2, to_grade: 0 },
    ],
    students: [
      { student_id: 11, name: "Ana One", reg_number: null, missing: 0, to_grade: 0, cells: { "manual:5": cellOf("scored", 15), "quiz:7": cellOf("scored", 8), "assignment:9": cellOf("scored", 22) } },
      { student_id: 12, name: "Ben Two", reg_number: null, missing: 3, to_grade: 0, cells: { "manual:5": cellOf("missing"), "quiz:7": cellOf("missing"), "assignment:9": cellOf("missing") } },
      { student_id: 13, name: "Cy Three", reg_number: null, missing: 2, to_grade: 0, cells: { "manual:5": cellOf("missing"), "quiz:7": cellOf("scored", 6), "assignment:9": cellOf("missing") } },
    ],
    totals: { students: 3, assessments: 3, recorded: 4, expected: 9, missing: 5, to_grade: 0, students_with_gaps: 2 },
  }) as MarksMatrix;

describe("Marks details (students x every assessment)", () => {
  const onChanged = vi.fn();
  const open = () => render(<MarksDetailsDialog open onClose={() => undefined} subject={{ subject_id: 1, name: "Web Development", code: "SPEWJ302" }} onChanged={onChanged} />);
  const add = (who: string, what: string) => screen.getByRole("button", { name: `Add the missing mark for ${who}, ${what}` });

  it("shows a skeleton, then every student against manual marks, quizzes and assignments, with the gaps counted", async () => {
    matrixMock.mockResolvedValue(matrix());
    open();
    expect(screen.getByTestId("details-skeleton")).toBeInTheDocument();
    const ben = within(await screen.findByTestId("student-12"));
    expect(matrixMock).toHaveBeenCalledWith(1);
    expect(screen.getByText("4 of 9 marks due")).toBeInTheDocument();
    expect(screen.getByText("2 students affected")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /FA · Formative Assessment/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Not on the report card" })).toBeInTheDocument();
    // A quiz gap is shown but can't be typed: quizzes are marked in Task Mentor.
    expect(ben.getByText("Missing")).toHaveAttribute("title", expect.stringContaining("Quizzes are marked in Task Mentor"));
    expect(ben.getAllByRole("button", { name: /Add the missing mark/ })).toHaveLength(2);
    fireEvent.click(screen.getByTestId("show-missing"));
    expect(screen.queryByTestId("student-11")).toBeNull();
    fireEvent.click(screen.getByTestId("show-all"));
    // Marks or percentages; a column header brings that column's gaps to the top.
    fireEvent.click(screen.getByRole("button", { name: "%" }));
    expect(within(screen.getByTestId("student-11")).getByTitle("Ana One, Class work 1: 15/20")).toHaveTextContent("75%");
    fireEvent.click(screen.getByRole("button", { name: /Quiz 1/ }));
    expect(screen.getAllByTestId(/^student-/).map((r) => r.getAttribute("data-testid"))).toEqual(["student-12", "student-13", "student-11"]);
    expect(screen.getByRole("button", { name: /Sorted by Quiz 1: gaps first/ })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("columnheader", { name: /^Missing/ })).getByRole("button"));
    expect(screen.getAllByTestId(/^student-/).map((r) => r.getAttribute("data-testid"))).toEqual(["student-12", "student-13", "student-11"]);
  });

  it("saves a typed mark in place on Enter and opens the next missing cell of the column", async () => {
    matrixMock.mockResolvedValue(matrix());
    saveMock.mockResolvedValue({ saved: 1 });
    open();
    await screen.findByTestId("student-12");
    fireEvent.click(add("Ben Two", "Class work 1"));
    const input = screen.getByLabelText("Mark for Ben Two, Class work 1, out of 20");
    fireEvent.change(input, { target: { value: "25" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(showToast).toHaveBeenCalledWith("Ben Two: The mark can't be above 20.", "error");
    expect(saveMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Mark for Ben Two, Class work 1, out of 20"), { target: { value: "17,5" } });
    fireEvent.keyDown(screen.getByLabelText("Mark for Ben Two, Class work 1, out of 20"), { key: "Enter" });
    await waitFor(() => expect(saveMock).toHaveBeenCalledWith(5, [{ student_id: 12, score: 17.5, status: "scored" }]));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Saved: Ben Two, Class work 1: 17.5/20.", "success"));
    expect(within(screen.getByTestId("student-12")).getByRole("button", { name: "Change the mark for Ben Two, Class work 1" })).toHaveTextContent("17.5");
    expect(screen.getByText("5 of 9 marks due")).toBeInTheDocument();
    // The cursor moved down the column.
    const next = screen.getByLabelText("Mark for Cy Three, Class work 1, out of 20");
    fireEvent.change(next, { target: { value: "a" } });
    fireEvent.blur(next);
    await waitFor(() => expect(saveMock).toHaveBeenCalledWith(5, [{ student_id: 13, score: 0, status: "absent" }]));
  });

  it("moves with the arrow keys, saving on the way, and jumps to a student's or a column's first gap", async () => {
    matrixMock.mockResolvedValue(matrix());
    saveMock.mockResolvedValue({ saved: 1 });
    open();
    await screen.findByTestId("student-12");
    fireEvent.click(screen.getByRole("button", { name: "3 missing for Ben Two: go to the first one" }));
    const ben = screen.getByLabelText("Mark for Ben Two, Class work 1, out of 20");
    fireEvent.change(ben, { target: { value: "11" } });
    fireEvent.keyDown(ben, { key: "ArrowUp" });
    await waitFor(() => expect(saveMock).toHaveBeenCalledWith(5, [{ student_id: 12, score: 11, status: "scored" }]));
    // Up from Ben is Ana's recorded mark, opened with its value; Escape leaves it alone.
    const ana = screen.getByLabelText("Mark for Ana One, Class work 1, out of 20");
    expect(ana).toHaveValue("15");
    fireEvent.keyDown(ana, { key: "Escape" });
    expect(saveMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "1 missing" }));
    expect(screen.getByLabelText("Mark for Cy Three, Class work 1, out of 20")).toBeInTheDocument();
  });

  it("adds a missing assignment mark, and puts the cell back when Task Mentor refuses", async () => {
    matrixMock.mockResolvedValue(matrix());
    gradeMock.mockResolvedValueOnce(undefined).mockRejectedValueOnce({ response: { data: { code: "NO_ACCOUNT", message: "This student has never opened Task Mentor, so an assignment mark can't be stored for them yet." } } });
    open();
    await screen.findByTestId("student-12");
    fireEvent.click(add("Ben Two", "Essay"));
    let input = screen.getByLabelText("Mark for Ben Two, Essay, out of 30");
    fireEvent.change(input, { target: { value: "a" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(showToast).toHaveBeenCalledWith("Ben Two: An assignment takes a mark, not absent.", "error");
    fireEvent.change(input, { target: { value: "24" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(gradeMock).toHaveBeenCalledWith(9, 12, 24));
    // A given assignment mark is changed in Task Mentor, not here.
    await waitFor(() => expect(within(screen.getByTestId("student-12")).getByTitle("Ben Two, Essay: 24/30").tagName).toBe("SPAN"));

    input = screen.getByLabelText("Mark for Cy Three, Essay, out of 30");
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringContaining("never opened Task Mentor"), "error"));
    expect(add("Cy Three", "Essay")).toBeInTheDocument();
  });

  it("is read-only for someone who isn't the subject's teacher, and explains a failed load", async () => {
    const m = matrix();
    m.can_edit = false;
    m.assessments.forEach((a) => (a.editable = false));
    matrixMock.mockResolvedValueOnce(m);
    const first = open();
    await screen.findByTestId("student-12");
    expect(screen.getByText("Read-only")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add the missing mark/ })).toBeNull();
    first.unmount();

    matrixMock.mockRejectedValueOnce({ response: { data: { code: "NOT_YOUR_SUBJECT", message: "You can only open the marks of the subjects you are assigned this term." } } });
    open();
    expect(await screen.findByText("You can only open the marks of the subjects you are assigned this term.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeInTheDocument();
  });
});
