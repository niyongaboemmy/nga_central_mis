import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import type { Server } from "http";
import * as XLSX from "xlsx";
import app from "../app";
import { createUser, signToken } from "../test/fixtures";
import { resetMarksEntryLimit } from "../routes/marksEntry";
import { applyFilters, buildReportHtml, buildWorkbook, parseFilters, summarize, type CompletionData } from "../services/marksEntry/completionReport";

/**
 * Record marks + recording completion: everything is relayed to Task Mentor
 * with the person's own MIS token (a fake Task Mentor here), and the
 * completion report is built in the MIS from Task Mentor's answer.
 */

const cell = (category: string, o: Partial<CompletionData["subjects"][number]["categories"][number]> = {}) => ({
  category,
  assessments: 1,
  finished: 1,
  recorded: 10,
  expected: 10,
  rate: 100 as number | null,
  status: "complete" as const,
  ...o,
});
const completion: CompletionData = {
  term: "Term 1",
  academic_year: "2026-2027",
  builder: "tvet",
  categories: [
    { key: "FA", label: "Formative Assessment", short: "FA" },
    { key: "CA", label: "Comprehensive Assessment", short: "CA" },
  ],
  excluded: [{ key: "IA", label: "Integrated Assessment" }],
  scope: "all",
  generated_at: "2026-12-18T08:00:00.000Z",
  subjects: [
    {
      subject_id: 1,
      name: "Web <Development>",
      code: "SPEWJ302",
      class_groups: ["L3 A"],
      teachers: ["Aline U."],
      students: 10,
      categories: [cell("FA", { recorded: 6, rate: 60, status: "in_progress" }), cell("CA", { assessments: 0, finished: 0, recorded: 0, expected: 0, rate: 0, status: "not_started" })],
      recorded: 6,
      expected: 10,
      rate: 30,
      status: "in_progress",
      unmapped: 1,
      missing_marks: 4,
    },
    {
      subject_id: 2,
      name: "Physics",
      code: "GENAP302",
      class_groups: ["L3 B"],
      teachers: ["Eric N."],
      students: 10,
      categories: [cell("FA"), cell("CA")],
      recorded: 20,
      expected: 20,
      rate: 100,
      status: "complete",
      unmapped: 0,
      missing_marks: 0,
    },
  ],
  totals: { subjects: 2, complete: 1, in_progress: 1, not_started: 0, upcoming: 0, recorded: 26, expected: 30, rate: 65, missing_marks: 4, unmapped: 1, by_category: [] },
};

describe("completion report", () => {
  it("filters like the dashboard and totals what it lists", () => {
    expect(applyFilters(completion, parseFilters({ status: "complete" })).map((s) => s.subject_id)).toEqual([2]);
    expect(applyFilters(completion, parseFilters({ q: "spewj" })).map((s) => s.subject_id)).toEqual([1]);
    expect(applyFilters(completion, parseFilters({ teacher: "Eric N.", class_group: "L3 B" })).map((s) => s.subject_id)).toEqual([2]);
    expect(parseFilters({ status: "nonsense" }).status).toBe("");
    const t = summarize(completion, completion.subjects);
    expect([t.rate, t.complete, t.missing_marks]).toEqual([65, 1, 4]);
    expect(t.by_category.map((c) => [c.key, c.rate, c.not_started])).toEqual([
      ["FA", 80, 0],
      ["CA", 50, 1],
    ]);
  });

  it("builds an Excel workbook with a summary and one row per subject", () => {
    const wb = XLSX.read(buildWorkbook(completion, {}, "Ada Admin"), { type: "buffer" });
    expect(wb.SheetNames).toEqual(["Summary", "Subjects"]);
    const rows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets.Subjects);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ Subject: "Web <Development>", Teachers: "Aline U.", "FA %": 60, "CA marks": "No assessment", "Completion %": 30, Status: "In progress", "Marks missing": 4 });
    const summary = XLSX.utils.sheet_to_json<any[]>(wb.Sheets.Summary, { header: 1 }).flat().join(" | ");
    expect(summary).toContain("not reviewed: Integrated Assessment (not mandatory)");
    expect(summary).toContain("by Ada Admin");
  });

  it("builds the PDF page: escaped names, every category, IA named as skipped", () => {
    const html = buildReportHtml(completion, { status: "in_progress" }, "Ada Admin");
    expect(html).toContain("Web &lt;Development&gt;");
    expect(html).not.toContain("Physics");
    expect(html).toContain("Integrated Assessment is not reviewed");
    expect(html).toContain("filters: In progress");
    expect(html).toContain("<th>Teachers</th>");
  });
});

describe("/marks-entry", () => {
  let stub: Server;
  const seen: Array<{ method: string; url: string; auth?: string; body?: any }> = [];
  let userId: number;
  const prev = process.env.HOME_APP_TASKMENTOR_URL;

  beforeAll(async () => {
    const fake = express();
    fake.use(express.json());
    fake.use((req, _res, next) => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: req.body });
      next();
    });
    fake.get("/api/integration/marks/summary", (_req, res) => res.json({ success: true, data: { provisioned: true, subjects: [], can_record: true } }));
    fake.get("/api/integration/marks/completion", (_req, res) => res.json({ success: true, data: completion }));
    fake.get("/api/integration/marks/assessments/:id", (req, res) =>
      req.params.id === "9" ? res.status(403).json({ success: false, code: "NOT_YOUR_SUBJECT", message: "You can only record marks for the subjects you are assigned this term." }) : res.json({ success: true, data: { assessment: { id: 5 }, students: [], scores: [] } }),
    );
    fake.get("/api/integration/marks/subjects/:id/matrix", (req, res) => res.json({ success: true, data: { subject_id: Number(req.params.id), assessments: [], students: [], can_edit: true } }));
    fake.post("/api/integration/marks/assignments/:id/grade", (req, res) =>
      req.body.student_id === 8 ? res.status(409).json({ success: false, code: "ALREADY_GRADED", message: "This work already has a mark. Change it in Task Mentor." }) : res.json({ success: true, data: { id: 1 } }),
    );
    fake.post("/api/integration/marks/assessments", (req, res) => res.status(201).json({ success: true, data: { id: 77, title: req.body.title, max_score: req.body.max_score }, report_card_category: "CA" }));
    fake.post("/api/integration/marks/assessments/:id/scores", (req, res) => res.json({ success: true, data: { saved: req.body.scores.length } }));
    await new Promise<void>((resolve) => {
      stub = fake.listen(0, () => resolve());
    });
    process.env.HOME_APP_TASKMENTOR_URL = `http://127.0.0.1:${(stub.address() as any).port}`;
    userId = await createUser({ userType: "TEACHER" });
  });

  afterAll(async () => {
    process.env.HOME_APP_TASKMENTOR_URL = prev;
    await new Promise((r) => stub.close(r));
  });

  beforeEach(() => {
    seen.length = 0;
    resetMarksEntryLimit();
  });

  const auth = () => ({ Authorization: `Bearer ${signToken(userId)}` });

  it("requires a session", async () => {
    expect((await request(app).get("/marks-entry/summary")).status).toBe(401);
    expect((await request(app).post("/marks-entry/assessments/5/scores").send({ scores: [] })).status).toBe(401);
  });

  it("relays with the person's own token and passes Task Mentor's refusals through", async () => {
    const a = auth();
    const ok = await request(app).get("/marks-entry/summary?fresh=1").set(a);
    expect(ok.status).toBe(200);
    expect(ok.body.data.can_record).toBe(true);
    expect(seen[0]).toMatchObject({ url: "/api/integration/marks/summary?fresh=1", auth: a.Authorization });
    const refused = await request(app).get("/marks-entry/assessments/9").set(a);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ success: false, code: "NOT_YOUR_SUBJECT" });
  });

  it("creates an assessment without a term (Task Mentor takes the current one) and returns its report card category", async () => {
    const res = await request(app)
      .post("/marks-entry/assessments")
      .set(auth())
      .send({ course_id: 12, title: "End-of-term exam", assessment_type: "ca_end_of_term", max_score: 50, assessment_date: "2026-12-01", term: "Term 9", academic_year: "1999" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ id: 77, report_card_category: "CA" });
    expect(seen[0].body).toEqual({ course_id: 12, title: "End-of-term exam", assessment_type: "ca_end_of_term", assessment_number: null, assessment_date: "2026-12-01", max_score: 50, add_to_final_grade: true });
    const bad = await request(app).post("/marks-entry/assessments").set(auth()).send({ course_id: 12, title: "x", assessment_type: "exam", max_score: 50 });
    expect(bad.status).toBe(400);
  });

  it("validates marks before they leave, and saves the valid ones", async () => {
    const bad = await request(app).post("/marks-entry/assessments/5/scores").set(auth()).send({ scores: [{ student_id: 3, score: -1 }] });
    expect(bad.status).toBe(400);
    expect(seen).toHaveLength(0);
    const ok = await request(app)
      .post("/marks-entry/assessments/5/scores")
      .set(auth())
      .send({ scores: [{ student_id: 3, score: 14.5 }, { student_id: 4, score: 99, status: "absent" }] });
    expect(ok.status).toBe(200);
    expect(ok.body.data.saved).toBe(2);
    expect(seen[0].body.scores).toEqual([
      { student_id: 3, score: 14.5, status: "scored" },
      { student_id: 4, score: 0, status: "absent" },
    ]);
  });

  it("serves the marks details of a subject and relays one missing assignment mark", async () => {
    const m = await request(app).get("/marks-entry/subjects/12/matrix").set(auth());
    expect(m.status).toBe(200);
    expect(m.body.data).toMatchObject({ subject_id: 12, can_edit: true });
    expect((await request(app).get("/marks-entry/subjects/x/matrix").set(auth())).status).toBe(400);

    seen.length = 0;
    for (const body of [{ student_id: 3 }, { student_id: 3, score: "15" }, { student_id: 3, score: -2 }, { score: 5 }]) {
      expect((await request(app).post("/marks-entry/assignments/4/grade").set(auth()).send(body)).status).toBe(400);
    }
    expect(seen).toHaveLength(0);
    const ok = await request(app).post("/marks-entry/assignments/4/grade").set(auth()).send({ student_id: 3, score: 15.5, feedback: "ignored" });
    expect(ok.status).toBe(200);
    expect(seen[0]).toMatchObject({ url: "/api/integration/marks/assignments/4/grade", body: { student_id: 3, score: 15.5 } });
    expect(seen[0].body.feedback).toBeUndefined();
    const dup = await request(app).post("/marks-entry/assignments/4/grade").set(auth()).send({ student_id: 8, score: 5 });
    expect([dup.status, dup.body.code]).toEqual([409, "ALREADY_GRADED"]);
  });

  it("serves the completion dashboard and its Excel report (filtered)", async () => {
    const dash = await request(app).get("/marks-entry/completion").set(auth());
    expect(dash.status).toBe(200);
    expect(dash.body.data.subjects).toHaveLength(2);
    const file = await request(app)
      .get("/marks-entry/completion/export?format=xlsx&status=complete")
      .set(auth())
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    expect(file.headers["content-disposition"]).toMatch(/marks-completion-\d{4}-\d{2}-\d{2}\.xlsx/);
    expect(file.headers["x-report-rows"]).toBe("1");
    const wb = XLSX.read(file.body, { type: "buffer" });
    expect(XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets.Subjects).map((r) => r.Subject)).toEqual(["Physics"]);
  });
});
