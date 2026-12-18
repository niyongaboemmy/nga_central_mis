import * as XLSX from "xlsx";
import { renderPdf } from "../documents/letterhead";

/**
 * Marks recording completion report (Marks > Recording completion): the
 * filtered dashboard as an Excel workbook or a PDF on the school's letterhead.
 * The data is Task Mentor's /api/integration/marks/completion answer, as is.
 */

export type CompletionStatus = "not_started" | "upcoming" | "in_progress" | "complete";

export interface CompletionData {
  term: string | null;
  academic_year: string | null;
  builder: "normal" | "tvet";
  categories: Array<{ key: string; label: string; short: string }>;
  excluded: Array<{ key: string; label: string }>;
  scope: "all" | "assigned";
  generated_at: string;
  subjects: Array<{
    subject_id: number;
    name: string;
    code: string | null;
    class_groups: string[];
    teachers: string[];
    students: number | null;
    categories: Array<{ category: string; assessments: number; finished: number; recorded: number; expected: number; rate: number | null; status: CompletionStatus }>;
    recorded: number;
    expected: number;
    rate: number | null;
    status: CompletionStatus;
    unmapped: number;
    missing_marks: number;
  }>;
  totals: {
    subjects: number;
    complete: number;
    in_progress: number;
    not_started: number;
    upcoming: number;
    recorded: number;
    expected: number;
    rate: number | null;
    missing_marks: number;
    unmapped: number;
    by_category: Array<{ category: string; rate: number | null; not_started: number; recorded: number; expected: number }>;
  };
}

export interface CompletionFilters {
  q?: string;
  class_group?: string;
  teacher?: string;
  status?: CompletionStatus | "";
}

export const STATUS_LABEL: Record<CompletionStatus, string> = {
  complete: "Complete",
  in_progress: "In progress",
  not_started: "Not started",
  upcoming: "Upcoming",
};

export function parseFilters(q: Record<string, unknown>): CompletionFilters {
  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 120) : "");
  const status = str(q.status);
  return {
    q: str(q.q),
    class_group: str(q.class_group),
    teacher: str(q.teacher),
    status: (["complete", "in_progress", "not_started", "upcoming"] as const).find((s) => s === status) ?? "",
  };
}

/** The same filters as the dashboard (frontend/src/components/marks/completion.ts). */
export function applyFilters(data: CompletionData, f: CompletionFilters): CompletionData["subjects"] {
  const q = (f.q ?? "").toLowerCase();
  return data.subjects.filter(
    (s) =>
      (!q || s.name.toLowerCase().includes(q) || (s.code ?? "").toLowerCase().includes(q)) &&
      (!f.class_group || s.class_groups.includes(f.class_group)) &&
      (!f.teacher || s.teachers.includes(f.teacher)) &&
      (!f.status || s.status === f.status),
  );
}

export function describeFilters(f: CompletionFilters): string[] {
  return [
    f.q ? `Search "${f.q}"` : "",
    f.class_group ? `Class ${f.class_group}` : "",
    f.teacher ? `Teacher ${f.teacher}` : "",
    f.status ? STATUS_LABEL[f.status] : "",
  ].filter(Boolean);
}

const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n)}%`);
const kigali = (d = new Date()) =>
  d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Kigali" });
const period = (d: CompletionData) => [d.term, d.academic_year].filter(Boolean).join(" · ");
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

/** Totals over the filtered subjects (the report describes what it lists). */
export function summarize(data: CompletionData, rows: CompletionData["subjects"]) {
  return {
    subjects: rows.length,
    rate: mean(rows.filter((s) => s.rate != null).map((s) => s.rate as number)),
    complete: rows.filter((s) => s.status === "complete").length,
    in_progress: rows.filter((s) => s.status === "in_progress").length,
    not_started: rows.filter((s) => s.status === "not_started").length,
    upcoming: rows.filter((s) => s.status === "upcoming").length,
    recorded: rows.reduce((n, s) => n + s.recorded, 0),
    expected: rows.reduce((n, s) => n + s.expected, 0),
    missing_marks: rows.reduce((n, s) => n + s.missing_marks, 0),
    by_category: data.categories.map((c) => {
      const cells = rows.map((s) => s.categories.find((x) => x.category === c.key)).filter(Boolean) as CompletionData["subjects"][number]["categories"];
      return {
        key: c.key,
        label: c.label,
        rate: mean(cells.filter((x) => x.rate != null).map((x) => x.rate as number)),
        not_started: cells.filter((x) => x.status === "not_started").length,
      };
    }),
  };
}

// ─── Excel ───────────────────────────────────────────────────────────────────

export function buildWorkbook(data: CompletionData, f: CompletionFilters, generatedBy: string): Buffer {
  const rows = applyFilters(data, f);
  const t = summarize(data, rows);
  const filters = describeFilters(f);
  const summary: Array<Array<string | number>> = [
    ["Marks recording completion"],
    [period(data)],
    [`Report card: ${data.builder === "tvet" ? "TVET" : "Normal"} (${data.categories.map((c) => c.short).join(", ")})${data.excluded.length ? `; not reviewed: ${data.excluded.map((c) => c.label).join(", ")} (not mandatory)` : ""}`],
    [`Subjects: ${data.scope === "all" ? "every subject of the school" : "assigned to me"}`],
    [`Generated ${kigali()} (Kigali) by ${generatedBy}`],
    [`Filters: ${filters.length ? filters.join(" · ") : "none"}`],
    [],
    ["Overall completion %", t.rate ?? "—"],
    ["Subjects", t.subjects],
    ["Complete", t.complete],
    ["In progress", t.in_progress],
    ["Not started", t.not_started],
    ["Upcoming (nothing due yet)", t.upcoming],
    ["Marks recorded", t.recorded],
    ["Marks expected", t.expected],
    ["Marks missing", t.missing_marks],
    [],
    ["By category", "Completion %", "Subjects not started"],
    ...t.by_category.map((c) => [`${c.key} · ${c.label}`, c.rate ?? "—", c.not_started]),
  ];
  const s = XLSX.utils.aoa_to_sheet(summary);
  s["!cols"] = [{ wch: 44 }, { wch: 14 }, { wch: 20 }];

  const headers = [
    "Subject",
    "Code",
    "Classes",
    ...(data.scope === "all" ? ["Teachers"] : []),
    "Students",
    ...data.categories.flatMap((c) => [`${c.short} %`, `${c.short} marks`]),
    "Completion %",
    "Status",
    "Marks recorded",
    "Marks expected",
    "Marks missing",
    "Unmapped assessments",
  ];
  const body = rows.map((r) => {
    const row: Record<string, string | number> = {
      Subject: r.name,
      Code: r.code ?? "",
      Classes: r.class_groups.join(", "),
      ...(data.scope === "all" ? { Teachers: r.teachers.join(", ") } : {}),
      Students: r.students ?? "",
    };
    for (const c of data.categories) {
      const cell = r.categories.find((x) => x.category === c.key);
      row[`${c.short} %`] = cell?.rate == null ? (cell?.assessments ? "Upcoming" : "") : cell.rate;
      row[`${c.short} marks`] = cell ? (cell.assessments ? `${cell.recorded}/${cell.expected} (${cell.assessments} assessment${cell.assessments === 1 ? "" : "s"})` : "No assessment") : "";
    }
    row["Completion %"] = r.rate ?? "";
    row.Status = STATUS_LABEL[r.status];
    row["Marks recorded"] = r.recorded;
    row["Marks expected"] = r.expected;
    row["Marks missing"] = r.missing_marks;
    row["Unmapped assessments"] = r.unmapped;
    return row;
  });
  const p = XLSX.utils.json_to_sheet(body, { header: headers });
  p["!cols"] = headers.map((h) => ({ wch: h === "Subject" ? 34 : h === "Teachers" || h === "Classes" ? 26 : h.endsWith("marks") ? 22 : 13 }));
  p["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(1, body.length), c: headers.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, s, "Summary");
  XLSX.utils.book_append_sheet(wb, p, "Subjects");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

// ─── PDF ─────────────────────────────────────────────────────────────────────

const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Blue scale for done, orange for gaps (school palette: blue first, no other hues). */
const tone = (rate: number | null, started = true) =>
  !started ? "#c2410c" : rate == null ? "#64748b" : rate >= 100 ? "#1d4ed8" : rate >= 75 ? "#2563eb" : rate >= 40 ? "#b45309" : "#c2410c";

export function buildReportHtml(data: CompletionData, f: CompletionFilters, generatedBy: string): string {
  const rows = applyFilters(data, f);
  const t = summarize(data, rows);
  const filters = describeFilters(f);
  const tile = (label: string, value: string | number, note = "") =>
    `<div class="tile"><div class="v">${esc(value)}</div><div class="l">${esc(label)}</div>${note ? `<div class="n">${esc(note)}</div>` : ""}</div>`;
  const bar = (rate: number | null, started = true) =>
    `<div class="bar"><span style="width:${Math.max(0, Math.min(100, rate ?? 0))}%;background:${tone(rate, started)}"></span></div>`;
  const cats = t.by_category
    .map(
      (c) => `<div class="cat"><div class="ch"><b>${esc(c.key)}</b> ${esc(c.label)}<span style="color:${tone(c.rate)}">${pct(c.rate)}</span></div>${bar(c.rate)}<div class="n">${c.not_started ? `${c.not_started} subject${c.not_started === 1 ? "" : "s"} without any assessment` : "Every subject has an assessment"}</div></div>`,
    )
    .join("");
  const body = rows
    .map((r) => {
      const cells = data.categories
        .map((c) => {
          const cell = r.categories.find((x) => x.category === c.key);
          if (!cell || !cell.assessments) return `<td class="c"><span class="gap">None</span></td>`;
          if (cell.rate == null) return `<td class="c"><span class="sub">Upcoming</span></td>`;
          return `<td class="c"><b style="color:${tone(cell.rate)}">${pct(cell.rate)}</b><div class="sub">${cell.recorded}/${cell.expected}</div></td>`;
        })
        .join("");
      return `<tr>
        <td><b>${esc(r.name)}</b><div class="sub">${esc([r.code, r.class_groups.join(", ")].filter(Boolean).join(" · "))}</div></td>
        ${data.scope === "all" ? `<td>${esc(r.teachers.join(", ") || "—")}</td>` : ""}
        <td class="c">${r.students ?? "—"}</td>
        ${cells}
        <td class="num">${bar(r.rate, r.status !== "not_started")}<b style="color:${tone(r.rate, r.status !== "not_started")}">${pct(r.rate)}</b></td>
        <td>${esc(STATUS_LABEL[r.status])}${r.missing_marks ? `<div class="sub">${r.missing_marks} missing</div>` : ""}</td>
      </tr>`;
    })
    .join("");
  const cols = 3 + (data.scope === "all" ? 1 : 0) + data.categories.length + 1;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { background: #fff; }
  body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #334155; font-size: 9.5px; margin: 0; }
  h1 { font-size: 17px; margin: 0; color: #0f172a; }
  .meta { color: #64748b; font-size: 9.5px; margin: 2px 0 8px; }
  .meta b { color: #1d4ed8; }
  .tiles { display: flex; gap: 8px; margin-bottom: 10px; }
  .tile { flex: 1; border: 1px solid #e2e8f0; border-radius: 8px; padding: 7px 10px; }
  .tile .v { font-size: 16px; font-weight: 700; color: #0f172a; }
  .tile .l { font-size: 8.5px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; }
  .tile .n, .n { font-size: 8.5px; color: #94a3b8; }
  .cats { display: flex; gap: 10px; margin-bottom: 12px; }
  .cat { flex: 1; border: 1px solid #e2e8f0; border-radius: 8px; padding: 7px 10px; }
  .ch { display: flex; gap: 4px; align-items: baseline; margin-bottom: 4px; }
  .ch b { color: #1d4ed8; }
  .ch span { margin-left: auto; font-weight: 700; font-size: 12px; }
  .bar { display: block; width: 100%; height: 5px; background: #e2e8f0; border-radius: 3px; overflow: hidden; margin: 2px 0 3px; }
  .bar span { display: block; height: 100%; }
  td .bar { display: inline-block; width: 42px; margin-right: 5px; vertical-align: middle; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  th { text-align: left; font-size: 8px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; background: #f1f5f9; padding: 5px 6px; }
  td { padding: 5px 6px; border-bottom: 1px solid #eef2f7; vertical-align: top; }
  tr { page-break-inside: avoid; }
  .c { text-align: center; }
  th.c { text-align: center; }
  .sub { color: #94a3b8; font-size: 8.5px; margin-top: 1px; }
  .gap { color: #c2410c; font-weight: 700; }
  .num { white-space: nowrap; }
  .foot { margin-top: 8px; color: #64748b; font-size: 8.5px; }
  </style></head><body>
  <h1>Marks recording completion</h1>
  <div class="meta"><b>${esc(period(data))}</b> · ${data.builder === "tvet" ? "TVET" : "Normal"} report card · ${data.scope === "all" ? "every subject of the school" : "subjects assigned to me"} · generated ${esc(kigali())} (Kigali) by ${esc(generatedBy)}${filters.length ? ` · filters: ${esc(filters.join(" · "))}` : ""}</div>
  <div class="tiles">
    ${tile("Overall completion", pct(t.rate), "mean of subjects")}
    ${tile("Subjects complete", `${t.complete}/${t.subjects}`)}
    ${tile("In progress", t.in_progress)}
    ${tile("Not started", t.not_started, "no assessment yet")}
    ${tile("Marks recorded", `${t.recorded}/${t.expected}`, `${t.missing_marks} missing`)}
  </div>
  <div class="cats">${cats}</div>
  <table>
    <thead><tr><th>Subject</th>${data.scope === "all" ? "<th>Teachers</th>" : ""}<th class="c">Students</th>${data.categories.map((c) => `<th class="c">${esc(c.short)}</th>`).join("")}<th>Completion</th><th>Status</th></tr></thead>
    <tbody>${body || `<tr><td colspan="${cols + 1}" style="text-align:center;color:#94a3b8;padding:20px">No subjects match these filters.</td></tr>`}</tbody>
  </table>
  <div class="foot">Completion of a category = marks recorded ÷ (students × assessments already due). A category with no assessment counts as 0%. ${
    data.excluded.length ? `${esc(data.excluded.map((c) => c.label).join(", "))} is not reviewed: it isn't mandatory.` : ""
  }</div>
  </body></html>`;
}

export async function buildPdf(data: CompletionData, f: CompletionFilters, generatedBy: string): Promise<Buffer> {
  // The school's letterhead (logo, name, footer) on every page (services/documents/letterhead.ts).
  return renderPdf(buildReportHtml(data, f, generatedBy), { landscape: true, sideMm: 10, note: "Marks recording completion", minBottomMm: 14 });
}
