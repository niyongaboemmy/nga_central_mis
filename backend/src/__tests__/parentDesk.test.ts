/**
 * Parent Help Desk (PARENT_HELP_DESK_PLAN.md), end to end against the test control plane:
 *
 *  - public form validation (country-aware mobile numbers, required e-mail, names, spam)
 *  - one submission to two schools = two cases, each with only its own children (D3)
 *  - school isolation: a school never reads another school's case
 *  - permissions (D1): admins see everything, a teacher only what is assigned to them,
 *    child-safety cases only for PARENT_DESK_SAFETY holders
 *  - the lifecycle: reply, ask the parent, parent replies, resolve, reopen
 *  - tracking: one code for every case of the submission, lockout after wrong codes
 *  - notices to staff and e-mail to the parent; the sweep (overdue, escalation, auto-close)
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { sql } from "drizzle-orm";
import app from "../app";
import { db } from "../db";
import { controlPool } from "../db/platform";
import { AccessGrant, AccessRolePermission } from "../db/accessSchema";
import emailService from "../utils/email";
import { getTenant } from "../tenancy/registry";
import { PRIMARY_TENANT_ID, runWithTenant, type TenantCtx } from "../vendor/nga-tenancy";
import { ensurePlatform, platformUser, provisionSchool, removeSchool, sessionToken } from "../test/tenantMgmtFixtures";
import { createRoleWithPermissions, createUser } from "../test/fixtures";
import { parentDeskSweep } from "../services/parentDesk/sweep";
import { invalidateSchoolDirectory, shortGrade } from "../services/parentDesk/directory";
import { dueAt } from "../services/parentDesk/intake";
import { normPhone, validateSubmission } from "../services/parentDesk/validate";
import { smsText } from "../services/parentDesk/channels";
import { resetParentDeskRateLimits } from "../routes/parentDesk";
import { subscribe } from "../services/parentDesk/live";

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
let primary: TenantCtx;
let school: Awaited<ReturnType<typeof provisionSchool>>;
let schoolCtx: TenantCtx;
const sent: Array<{ to: string; subject: string; html: string }> = [];

async function ensureCap(key: string, kind: "READ" | "WRITE") {
  const find = async () => ((await db.execute(sql`SELECT perm_id FROM Permission WHERE name = ${key} LIMIT 1`)) as any)[0][0]?.perm_id as number | undefined;
  let id = await find();
  if (!id) {
    await db.execute(sql`INSERT INTO Permission (name, description, status, app, cap_key, label, domain, kind, depths, restricted, scopeable)
      VALUES (${key}, ${key}, 'ACTIVE', 'mis', ${key}, ${key}, 'WELFARE', ${kind}, ${kind === "READ" ? "detail" : null}, 0, 0)`);
    id = await find();
  }
  return id!;
}

/** A user of `tenant` holding exactly `caps` school-wide; returns id + session token. */
async function person(tenant: TenantCtx, caps: string[], userType: "TEACHER" | "ADMIN" = "TEACHER") {
  return runWithTenant(tenant, async () => {
    const roleId = await createRoleWithPermissions("PD_ROLE", []);
    for (const c of caps) {
      const permId = await ensureCap(c, c.endsWith("_VIEW") ? "READ" : "WRITE");
      await db.insert(AccessRolePermission).values({ role_id: roleId, perm_id: permId, depth: c.endsWith("_VIEW") ? "detail" : null } as any).catch(() => undefined);
    }
    const id = await createUser({ userType });
    if (caps.length) await db.insert(AccessGrant).values({ user_id: id, role_id: roleId, scope_type: "SCHOOL", source: "MANUAL", status: "ACTIVE" });
    return { id, token: await sessionToken(id, tenant.tid) };
  });
}

const ALL = ["PARENT_DESK_VIEW", "PARENT_DESK_RESPOND", "PARENT_DESK_ASSIGN", "PARENT_DESK_MANAGE", "PARENT_DESK_SAFETY"];

const form = (over: Record<string, unknown> = {}) => ({
  schools: [primary.slug],
  parentName: "Marie Uwase",
  relationship: "MOTHER",
  phoneCountry: "RW",
  phone: `078${String(Math.floor(1_000_000 + Math.random() * 8_999_999))}`,
  email: `parent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`,
  contactPref: "EMAIL",
  students: [{ name: "Keza Ineza", school: primary.slug }],
  category: "marks",
  subject: `Missing maths mark ${Math.random().toString(36).slice(2, 7)}`,
  description: "The report card shows no maths mark although she sat the exam on 4 November.",
  language: "en",
  consent: true,
  ...over,
});

const notificationsOf = (tenant: TenantCtx, userId: number) =>
  runWithTenant(tenant, async () => ((await db.execute(sql`SELECT kind, title, link FROM Notification WHERE user_id = ${userId} ORDER BY notification_id DESC`)) as any)[0] as any[]);

beforeAll(async () => {
  await ensurePlatform();
  vi.spyOn(emailService, "isAvailable").mockReturnValue(true);
  vi.spyOn(emailService, "sendEmail").mockImplementation(async (o: any) => {
    sent.push({ to: o.to, subject: o.subject, html: o.html });
    return true;
  });
  primary = (await getTenant(PRIMARY_TENANT_ID))!;
  school = await provisionSchool();
  schoolCtx = (await getTenant(school.tid))!;
  invalidateSchoolDirectory();
}, 180_000);

afterAll(async () => {
  await controlPool().query("DELETE FROM ParentCase WHERE tenant_id IN (?, ?)", [PRIMARY_TENANT_ID, school?.tid ?? -1]).catch(() => undefined);
  // Submissions left without cases would count against the per-phone daily limit next run.
  await controlPool().query("DELETE s FROM ParentSubmission s LEFT JOIN ParentCase c ON c.submission_id = s.submission_id WHERE c.case_id IS NULL").catch(() => undefined);
  await removeSchool(school?.tid, school?.applicationId);
});

describe("validation rules", () => {
  it("accepts mobile numbers of the chosen country and refuses the rest", () => {
    expect(normPhone("0788 123 456", "RW")).toEqual({ e164: "+250788123456", country: "RW" });
    expect(normPhone("0712 345 678", "KE")).toEqual({ e164: "+254712345678", country: "KE" });
    expect(normPhone("+256 772 123456", "UG")).toEqual({ e164: "+256772123456", country: "UG" });
    expect(normPhone("0788 123", "RW")).toHaveProperty("error");
    expect(normPhone("0252 123 456", "RW")).toHaveProperty("error"); // a landline: no SMS
    expect(normPhone("+254712345678", "RW")).toEqual({ error: "This number belongs to another country. Pick that country." });
    expect(normPhone("0788123456", "XX")).toHaveProperty("error");
  });

  it("names every bad field at once", () => {
    let fields: Record<string, string> = {};
    try {
      validateSubmission({ schools: [], parentName: "M", phoneCountry: "RW", phone: "12", email: "x@mailinator.com", students: [{ name: "1" }], category: "nope", subject: "hi", description: "short" });
    } catch (e: any) {
      fields = e.fields;
    }
    expect(Object.keys(fields).sort()).toEqual(
      ["category", "consent", "contactPref", "description", "email", "language", "parentName", "phone", "relationship", "schools", "students.0.name", "subject"].sort(),
    );
  });

  it("counts response targets in Kigali school days, but urgent ones in plain hours", () => {
    const friday = new Date("2026-12-11T13:00:00Z"); // Friday 15:00 in Kigali
    expect(dueAt(friday, 4, true).toISOString()).toBe("2026-12-11T17:00:00.000Z");
    expect(dueAt(friday, 48, false).toISOString()).toBe("2026-12-15T13:00:00.000Z"); // weekend skipped
  });

  it("keeps an SMS notice in one segment", () => {
    const t = smsText("A very long school name that goes on and on Academy of Excellence", "REPLY", "PHD-2026-00042", "https://amashuri.com/p/abc1234");
    expect(t.length).toBeLessThanOrEqual(160);
    expect(t).toContain("PHD-2026-00042");
  });
});

describe("public form", () => {
  it("lists the schools that take concerns", async () => {
    const r = await request(app).get("/parent-desk/schools");
    expect(r.status).toBe(200);
    const slugs = r.body.data.map((s: any) => s.slug);
    expect(slugs).toEqual(expect.arrayContaining([primary.slug, school.slug]));
  });

  it("refuses an invalid form with field messages", async () => {
    const r = await request(app).post("/parent-desk/cases").send(form({ phone: "0788", email: "" }));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("VALIDATION");
    expect(Object.keys(r.body.fields)).toEqual(expect.arrayContaining(["phone", "email"]));
  });

  it("refuses SMS as the contact way while SMS is not set up", async () => {
    const r = await request(app).post("/parent-desk/cases").send(form({ contactPref: "SMS" }));
    expect(r.status).toBe(400);
    expect(r.body.fields.contactPref).toBeTruthy();
  });

  it("quietly drops a bot that fills the honeypot", async () => {
    const before = (await controlPool().query<any[]>("SELECT COUNT(*) AS n FROM ParentCase"))[0][0].n;
    const r = await request(app).post("/parent-desk/cases").send(form({ website: "http://spam" }));
    expect(r.status).toBe(201);
    expect(r.body.data.cases).toEqual([]);
    expect((await controlPool().query<any[]>("SELECT COUNT(*) AS n FROM ParentCase"))[0][0].n).toBe(before);
  });

  it("rate-limits submissions per IP", async () => {
    resetParentDeskRateLimits();
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await request(app).post("/parent-desk/cases").set("X-Test-Rate-Limit", "1").send({})).status);
    expect(codes).toContain(429);
    resetParentDeskRateLimits();
  });
});

describe("one concern, two schools (D3)", () => {
  let refs: string[] = [];
  let code = "";
  let caseA = 0;
  let caseB = 0;

  // A new number each run: the desk allows 3 submissions a day per phone.
  const kenyan = `071${String(Math.floor(1_000_000 + Math.random() * 8_999_999))}`;

  it("creates one case per school, each with only its own children", async () => {
    const r = await request(app)
      .post("/parent-desk/cases")
      .send(
        form({
          schools: [primary.slug, school.slug],
          phoneCountry: "KE",
          phone: kenyan,
          students: [
            { name: "Keza Ineza", school: primary.slug },
            { name: "Ganza Mugisha", school: school.slug },
            { name: "Teta Mugisha", school: school.slug },
          ],
        }),
      );
    expect(r.status).toBe(201);
    expect(r.body.data.accessCode).toMatch(/^\d{6}$/);
    expect(r.body.data.cases).toHaveLength(2);
    // The confirmation e-mail has gone before the parent sees the code.
    expect(r.body.data.receipt).toEqual({ emailed: true, to: expect.stringMatching(/@example\.com$/) });
    code = r.body.data.accessCode;
    refs = r.body.data.cases.map((c: any) => c.reference);
    const bySlug = Object.fromEntries(r.body.data.cases.map((c: any) => [c.school.slug, c]));
    expect(bySlug[primary.slug].students).toEqual(["Keza Ineza"]);
    expect(bySlug[school.slug].students).toEqual(["Ganza Mugisha", "Teta Mugisha"]);
    const [rows] = await controlPool().query<any[]>("SELECT case_id, tenant_id, phone_e164 FROM ParentCase WHERE reference IN (?)", [refs]);
    caseA = Number(rows.find((x) => Number(x.tenant_id) === PRIMARY_TENANT_ID).case_id);
    caseB = Number(rows.find((x) => Number(x.tenant_id) === school.tid).case_id);
    expect(rows[0].phone_e164).toBe(`+254${kenyan.slice(1)}`);
  });

  it("sends one acknowledgement e-mail with every reference and the code", async () => {
    const ack = sent.filter((m) => refs.every((ref) => m.subject.includes(ref)));
    expect(ack).toHaveLength(1);
    expect(ack[0].subject).toMatch(/^Received: /);
    expect(ack[0].html).toContain(code);
  });

  it("needs the form's language: Kinyarwanda or English only", async () => {
    for (const language of [undefined, "", "fr", "sw"]) {
      const r = await request(app).post("/parent-desk/cases").send(form({ language }));
      expect(r.status).toBe(400);
      expect(r.body.fields?.language ?? r.body.details?.language ?? JSON.stringify(r.body)).toMatch(/Kinyarwanda or English/);
    }
  });

  it("writes to a parent who used the form in Kinyarwanda in Kinyarwanda", async () => {
    sent.length = 0;
    const r = await request(app).post("/parent-desk/cases").send(form({ language: "rw" }));
    expect(r.status).toBe(201);
    expect(r.body.data.receipt.emailed).toBe(true);
    const ack = sent.find((m) => m.subject.includes(r.body.data.cases[0].reference))!;
    expect(ack.subject).toMatch(/^Twakiriye: /);
    expect(ack.html).toContain('lang="rw"');
    // Branded card: the code under its own label, and the school's logo on top.
    expect(ack.html).toContain("Kode yawe y'ibanga");
    expect(ack.html).toContain(`>${r.body.data.accessCode}</span>`);
    expect(ack.html).toContain("Byoherejwe na Amashuri");
    expect(ack.html).toContain("Kurikirana ikibazo cyanjye");
  });

  it("keeps a long account of what happened (up to 100,000 characters)", async () => {
    const long = "Umwana wanjye ntiyabonye amanota y'imibare kuri raporo y'igihembwe. ".repeat(1050).trim(); // ~70,000 characters, non-ASCII safe
    expect(long.length).toBeGreaterThan(65_535);
    const r = await request(app).post("/parent-desk/cases").send(form({ description: long }));
    expect(r.status).toBe(201);
    const [[row]] = await controlPool().query<any[]>("SELECT CHAR_LENGTH(description) AS n FROM ParentCase WHERE reference = ?", [r.body.data.cases[0].reference]);
    expect(Number(row.n)).toBe(long.length);
    const tooLong = await request(app).post("/parent-desk/cases").send(form({ description: "a b ".repeat(25_001) }));
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.fields.description).toMatch(/At most 100000/);
  });

  it("keeps the parent's suggested solution when given, and checks it", async () => {
    const r = await request(app).post("/parent-desk/cases").send(form({ proposedSolution: "  Please correct the mark and send the new report.  " }));
    expect(r.status).toBe(201);
    const ref = r.body.data.cases[0].reference;
    const [[row]] = await controlPool().query<any[]>("SELECT proposed_solution FROM ParentCase WHERE reference = ?", [ref]);
    expect(row.proposed_solution).toBe("Please correct the mark and send the new report.");
    const t = await request(app).post("/parent-desk/track").send({ reference: ref, accessCode: r.body.data.accessCode });
    expect(t.body.data.cases[0].proposedSolution).toBe("Please correct the mark and send the new report.");
    const none = await request(app).post("/parent-desk/cases").send(form({ proposedSolution: "   " }));
    expect(none.status).toBe(201);
    const [[empty]] = await controlPool().query<any[]>("SELECT proposed_solution FROM ParentCase WHERE reference = ?", [none.body.data.cases[0].reference]);
    expect(empty.proposed_solution).toBeNull();
    const bad = await request(app).post("/parent-desk/cases").send(form({ proposedSolution: "ok" }));
    expect(bad.status).toBe(400);
    expect(bad.body.fields.proposedSolution).toMatch(/At least 5/);
  });

  it("tells the parent when the confirmation e-mail could not be sent", async () => {
    const spy = vi.spyOn(emailService, "sendEmail").mockResolvedValueOnce(false);
    const r = await request(app).post("/parent-desk/cases").send(form());
    expect(r.status).toBe(201);
    expect(r.body.data.receipt.emailed).toBe(false);
    expect(r.body.data.accessCode).toMatch(/^\d{6}$/);
    spy.mockImplementation(async (o: any) => {
      sent.push({ to: o.to, subject: o.subject, html: o.html });
      return true;
    });
  });

  it("each school sees only its own case", async () => {
    const adminA = await person(primary, ALL, "ADMIN");
    const adminB = await person(schoolCtx, ALL, "ADMIN");
    const listA = await request(app).get("/school/parent-desk/cases?status=all").set(auth(adminA.token));
    const listB = await request(app).get("/school/parent-desk/cases?status=all").set(auth(adminB.token));
    expect(listA.body.data.cases.map((c: any) => c.id)).toContain(caseA);
    expect(listA.body.data.cases.map((c: any) => c.id)).not.toContain(caseB);
    expect(listB.body.data.cases.map((c: any) => c.id)).toEqual([caseB]);
    expect((await request(app).get(`/school/parent-desk/cases/${caseB}`).set(auth(adminA.token))).status).toBe(404);
    expect((await request(app).post(`/school/parent-desk/cases/${caseB}/note`).set(auth(adminA.token)).send({ text: "x y" })).status).toBe(404);
    const detailB = await request(app).get(`/school/parent-desk/cases/${caseB}`).set(auth(adminB.token));
    expect(detailB.body.data.students.map((s: any) => s.name)).toEqual(["Ganza Mugisha", "Teta Mugisha"]);
    expect(JSON.stringify(detailB.body.data)).not.toContain("Keza");
    expect(detailB.body.data.siblings).toEqual([]);
  });

  it("the central team sees both, linked", async () => {
    const central = await platformUser(["PLATFORM_PARENT_DESK_VIEW"]);
    const r = await request(app).get("/platform/parent-desk/cases?status=all").set(auth(central.token));
    expect(r.status).toBe(200);
    const mine = r.body.data.cases.filter((c: any) => refs.includes(c.reference));
    expect(mine).toHaveLength(2);
    expect(mine.every((c: any) => c.linked)).toBe(true);
    const d = await request(app).get(`/platform/parent-desk/cases/${caseA}`).set(auth(central.token));
    expect(d.body.data.siblings.map((s: any) => s.reference)).toEqual([refs.find((x) => x !== d.body.data.reference)]);
    // View only: no acting on a school's case that wasn't escalated.
    expect((await request(app).post(`/platform/parent-desk/cases/${caseA}/reply`).set(auth(central.token)).send({ text: "Hello there" })).status).toBe(403);
    // A school session never reaches the console.
    const adminB = await person(schoolCtx, ALL, "ADMIN");
    expect((await request(app).get("/platform/parent-desk/cases").set(auth(adminB.token))).status).toBe(404);
  });

  it("the parent follows both cases with one code", async () => {
    for (const ref of refs) {
      const t = await request(app).post("/parent-desk/track").send({ reference: ref, accessCode: code });
      expect(t.status).toBe(200);
      expect(t.body.data.cases.map((c: any) => c.reference).sort()).toEqual([...refs].sort());
      expect(t.body.data.cases[0].events[0].status).toBe("Received");
    }
  });

  it("shows the parent what they sent: their words and each school's children", async () => {
    const t = await request(app).post("/parent-desk/track").send({ reference: refs[0], accessCode: code });
    const byRef = Object.fromEntries(t.body.data.cases.map((c: any) => [c.school.name, c]));
    for (const c of Object.values<any>(byRef)) expect(c.description).toContain("no maths mark");
    expect(t.body.data.cases.map((c: any) => c.students).sort()).toEqual([["Ganza Mugisha", "Teta Mugisha"], ["Keza Ineza"]]);
  });
});

describe("several concerns in one submission", () => {
  it("sends several concerns at once: every concern to every school, same parent and children, one code and one e-mail", async () => {
    sent.length = 0;
    const r = await request(app)
      .post("/parent-desk/cases")
      .send(
        form({
          schools: [primary.slug, school.slug],
          students: [
            { name: "Keza Ineza", school: primary.slug },
            { name: "Ganza Mugisha", school: school.slug },
          ],
          moreConcerns: [{ category: "fees", subject: "School fees receipt missing", description: "I paid the second term fees on 2 December and got no receipt.", proposedSolution: "Send me the receipt by e-mail." }],
        }),
      );
    expect(r.status).toBe(201);
    expect(r.body.data.cases).toHaveLength(4);
    const subjects = r.body.data.cases.map((c: any) => c.subject);
    expect(subjects.filter((x: string) => x === "School fees receipt missing")).toHaveLength(2);
    for (const c of r.body.data.cases) expect(c.students).toEqual(c.school.slug === primary.slug ? ["Keza Ineza"] : ["Ganza Mugisha"]);
    const [rows] = await controlPool().query<any[]>("SELECT DISTINCT submission_id FROM ParentCase WHERE reference IN (?)", [r.body.data.cases.map((c: any) => c.reference)]);
    expect(rows).toHaveLength(1);
    const ack = sent.filter((m) => m.subject.startsWith("Received: 2 concerns"));
    expect(ack).toHaveLength(1);
    expect(ack[0].html).toContain("School fees receipt missing");
    // One code opens all four.
    const t = await request(app).post("/parent-desk/track").send({ reference: r.body.data.cases[0].reference, accessCode: r.body.data.accessCode });
    expect(t.body.data.cases).toHaveLength(4);
  });

  it("checks every extra concern and refuses the same title twice or too many", async () => {
    const bad = await request(app)
      .post("/parent-desk/cases")
      .send(form({ subject: "Same title here", moreConcerns: [{ category: "nope", subject: "Same title here", description: "short" }] }));
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.fields).sort()).toEqual(["moreConcerns.0.category", "moreConcerns.0.description"]);
    const twice = await request(app)
      .post("/parent-desk/cases")
      .send(form({ subject: "Same title here", moreConcerns: [{ category: "fees", subject: "same title HERE", description: "The receipt for the second term never came." }] }));
    expect(twice.body.fields["moreConcerns.0.subject"]).toMatch(/same title/);
    const many = Array.from({ length: 5 }, (_, i) => ({ category: "fees", subject: `Extra concern ${i}`, description: "The receipt for the second term never came." }));
    const tooMany = await request(app).post("/parent-desk/cases").send(form({ moreConcerns: many }));
    expect(tooMany.body.fields.moreConcerns).toMatch(/At most 5/);
  });
});

describe("each child's grade", () => {
  it("shortens grade names to N1, G10, Y1", () => {
    expect(["Nursery 2", "Grade 10", "SPES Year 1", "Primary 3", "Senior 4", "Primary", "Kindergarten"].map(shortGrade))
      .toEqual(["N2", "G10", "Y1", "P3", "S4", "Primary", "Kindergarten"]);
  });

  it("lists a school's grades and keeps the picked one with the child", async () => {
    const prog = `Test Programme ${Date.now()}`;
    const ids = await runWithTenant(schoolCtx, async () => {
      // Some school databases have no auto-increment on these ids: give them.
      const pid = Number(((await db.execute(sql`SELECT COALESCE(MAX(program_id), 0) + 1 AS n FROM Program`)) as any)[0][0].n);
      await db.execute(sql`INSERT INTO Program (program_id, name) VALUES (${pid}, ${prog})`);
      const gid = Number(((await db.execute(sql`SELECT COALESCE(MAX(grade_id), 0) + 1 AS n FROM Grade`)) as any)[0][0].n);
      await db.execute(sql`INSERT INTO Grade (grade_id, program_id, name, level_order) VALUES (${gid}, ${pid}, 'Year 2', 2), (${gid + 1}, ${pid}, 'Year 1', 1)`);
      return ((await db.execute(sql`SELECT grade_id, name FROM Grade WHERE program_id = ${pid} ORDER BY level_order`)) as any)[0] as any[];
    });
    const g = await request(app).get(`/parent-desk/schools/${school.slug}/grades`);
    expect(g.status).toBe(200);
    const mine = g.body.data.filter((x: any) => x.program === prog);
    // Short names in school order (owner 2026-12-13); "(programme)" only when two share a name.
    expect(mine.map((x: any) => x.label.replace(` (${prog})`, ""))).toEqual(["Y1", "Y2"]);
    const year2 = Number(ids[1].grade_id);

    const r = await request(app)
      .post("/parent-desk/cases")
      .send(form({ schools: [school.slug], students: [{ name: "Ganza Mugisha", school: school.slug, gradeId: year2 }, { name: "Teta Mugisha", school: school.slug }] }));
    expect(r.status).toBe(201);
    expect(r.body.data.cases[0].grades).toEqual([mine[1].label, null]);
    const t = await request(app).post("/parent-desk/track").send({ reference: r.body.data.cases[0].reference, accessCode: r.body.data.accessCode });
    expect(t.body.data.cases[0].grades).toEqual([mine[1].label, null]);

    const bad = await request(app).post("/parent-desk/cases").send(form({ schools: [school.slug], students: [{ name: "Ganza Mugisha", school: school.slug, gradeId: 99999999 }] }));
    expect(bad.status).toBe(400);
    expect(bad.body.fields["students.0.grade"]).toMatch(/grade from the list/);
    expect((await request(app).get("/parent-desk/schools/no-such-school/grades")).status).toBe(404);
  });
});

describe("one-tap e-mail link and remembered browser", () => {
  it("opens the cases from the e-mail link and a 30-day pass, replies with the pass, and a new code voids the pass", async () => {
    sent.length = 0;
    const r = await request(app).post("/parent-desk/cases").send(form());
    expect(r.status).toBe(201);
    const ref = r.body.data.cases[0].reference;
    expect(r.body.data.pass).toMatch(/^[\w-]+\.[\w-]+$/);

    // The e-mail button carries the key in the fragment; the code is not in the link.
    const ack = sent.find((m) => m.subject.includes(ref))!;
    const key = /\/parents\/track#k=([A-Za-z0-9_-]{32})/.exec(ack.html)?.[1];
    expect(key).toBeTruthy();
    expect(ack.html).not.toContain(`k=${r.body.data.accessCode}`);

    const o = await request(app).post("/parent-desk/track/open").send({ key });
    expect(o.status).toBe(200);
    expect(o.body.data.focus).toBe(ref);
    expect(o.body.data.cases[0].reference).toBe(ref);
    const pass = o.body.data.pass;

    const p = await request(app).post("/parent-desk/track/pass").send({ pass });
    expect(p.status).toBe(200);
    expect(p.body.data.cases[0].reference).toBe(ref);
    const rep = await request(app).post("/parent-desk/track/reply").send({ pass, caseReference: ref, text: "Thank you, waiting for your answer." });
    expect(rep.status).toBe(200);

    expect((await request(app).post("/parent-desk/track/open").send({ key: "x".repeat(32) })).status).toBe(404);
    expect((await request(app).post("/parent-desk/track/pass").send({ pass: pass.replace(/.$/, (c: string) => (c === "A" ? "B" : "A")) })).status).toBe(401);

    // A new access code ends every remembered browser.
    const [[row]] = await controlPool().query<any[]>("SELECT s.email_norm FROM ParentSubmission s JOIN ParentCase c ON c.submission_id = s.submission_id WHERE c.reference = ?", [ref]);
    await request(app).post("/parent-desk/track/resend-code").send({ reference: ref, email: row.email_norm });
    expect((await request(app).post("/parent-desk/track/pass").send({ pass })).status).toBe(401);
    // The e-mail link itself still works (it is not the code).
    expect((await request(app).post("/parent-desk/track/open").send({ key })).status).toBe(200);
  });
});

describe("saved replies, sorting and the live connection", () => {
  let admin: { id: number; token: string };
  let viewer: { id: number; token: string };
  beforeAll(async () => {
    admin = await person(primary, ALL, "ADMIN");
    viewer = await person(primary, ["PARENT_DESK_VIEW", "PARENT_DESK_RESPOND"]);
  });

  it("every school starts with the built-in saved replies; managers add their own", async () => {
    const list = await request(app).get("/school/parent-desk/templates").set(auth(viewer.token));
    expect(list.status).toBe(200);
    expect(list.body.data.filter((t: any) => t.builtIn).length).toBeGreaterThan(0);
    expect((await request(app).post("/school/parent-desk/templates").set(auth(viewer.token)).send({ title: "Fees", body: "Dear {parent}" })).status).toBe(403);
    const made = await request(app).post("/school/parent-desk/templates").set(auth(admin.token)).send({ title: "Fees receipt", body: "Dear {parent}, please send the receipt." });
    expect(made.status).toBe(201);
    const mine = made.body.data.find((t: any) => t.title === "Fees receipt");
    expect(mine).toMatchObject({ builtIn: false });
    const edited = await request(app).put(`/school/parent-desk/templates/${mine.id}`).set(auth(admin.token)).send({ title: "Fees: receipt", body: "Dear {parent}, send the receipt." });
    expect(edited.body.data.find((t: any) => t.id === mine.id).title).toBe("Fees: receipt");
    expect((await request(app).post("/school/parent-desk/templates").set(auth(admin.token)).send({ title: "", body: "" })).status).toBe(400);
    const gone = await request(app).delete(`/school/parent-desk/templates/${mine.id}`).set(auth(admin.token));
    expect(gone.body.data.find((t: any) => t.id === mine.id)).toBeUndefined();
    // Another school never sees them.
    const other = await person(schoolCtx, ALL, "ADMIN");
    const theirs = await request(app).get("/school/parent-desk/templates").set(auth(other.token));
    expect(theirs.body.data.every((t: any) => t.builtIn)).toBe(true);
  });

  it("sorts the list oldest or newest first", async () => {
    const at = (r: any) => r.body.data.cases.map((c: any) => Date.parse(c.createdAt));
    const oldest = at(await request(app).get("/school/parent-desk/cases").query({ status: "all", sort: "oldest" }).set(auth(admin.token)));
    const newest = at(await request(app).get("/school/parent-desk/cases").query({ status: "all", sort: "newest" }).set(auth(admin.token)));
    expect(oldest.length).toBeGreaterThan(1);
    expect([...oldest].sort((a, b) => a - b)).toEqual(oldest);
    expect([...newest].sort((a, b) => b - a)).toEqual(newest);
  });

  it("opens the live stream only with a fresh ticket, and tracks who is on a case", async () => {
    expect((await request(app).get("/school/parent-desk/live").query({ ticket: "nope" })).status).toBe(401);
    const t = await request(app).post("/school/parent-desk/live/ticket").set(auth(admin.token));
    expect(t.status).toBe(200);
    expect(typeof t.body.data.ticket).toBe("string");
    const cases = await request(app).get("/school/parent-desk/cases").query({ status: "all" }).set(auth(admin.token));
    const id = cases.body.data.cases[0].id;
    expect((await request(app).post(`/school/parent-desk/cases/${id}/presence`).set(auth(admin.token)).send({ typing: true })).status).toBe(200);
    expect((await request(app).post(`/school/parent-desk/cases/${id}/presence`).set(auth(admin.token)).send({ leave: true })).status).toBe(200);
    // Someone from another school cannot announce themselves on this case.
    const other = await person(schoolCtx, ALL, "ADMIN");
    expect((await request(app).post(`/school/parent-desk/cases/${id}/presence`).set(auth(other.token)).send({})).status).toBeGreaterThanOrEqual(403);
  });
  it("tells a school's open inboxes about a new case at once, and no other school's", async () => {
    const fake = () => {
      const lines: any[] = [];
      let close = () => undefined;
      const res: any = { writeHead: () => res, flushHeaders: () => undefined, write: (x: string) => (x.startsWith("data:") && lines.push(JSON.parse(x.slice(5))), true), on: (ev: string, f: any) => ev === "close" && (close = f) };
      return { res, lines, close: () => close() };
    };
    const mine = fake();
    const theirs = fake();
    subscribe("SCHOOL", PRIMARY_TENANT_ID, admin.id, mine.res);
    subscribe("SCHOOL", school.tid, 999_999, theirs.res);
    const r = await request(app).post("/parent-desk/cases").send(form());
    const ref = r.body.data.cases[0].reference;
    const caseId = Number((await controlPool().query<any[]>("SELECT case_id FROM ParentCase WHERE reference = ?", [ref]))[0][0].case_id);
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(mine.lines.some((m) => m.type === "case" && m.id === caseId)).toBe(true);
    expect(theirs.lines.some((m) => m.type === "case" && m.id === caseId)).toBe(false);
    mine.close();
    theirs.close();
  });
});

describe("permissions (D1) and the case lifecycle", () => {
  let id = 0;
  let ref = "";
  let code = "";
  let admin: { id: number; token: string };
  let teacher: { id: number; token: string };

  beforeAll(async () => {
    admin = await person(primary, ALL, "ADMIN");
    teacher = await person(primary, [], "TEACHER");
    const r = await request(app).post("/parent-desk/cases").send(form());
    expect(r.status).toBe(201);
    ref = r.body.data.cases[0].reference;
    code = r.body.data.accessCode;
    id = Number((await controlPool().query<any[]>("SELECT case_id FROM ParentCase WHERE reference = ?", [ref]))[0][0].case_id);
    await new Promise((r) => setTimeout(r, 300));
  });

  it("admins are told about the new case", async () => {
    const n = await notificationsOf(primary, admin.id);
    expect(n.find((x) => x.kind === "parent_case" && x.title.includes(ref))).toBeTruthy();
  });

  it("someone without desk permissions sees nothing until a case is assigned to them", async () => {
    sent.length = 0;
    expect((await request(app).get("/school/parent-desk/cases").set(auth(teacher.token))).body.data.cases).toEqual([]);
    expect((await request(app).get(`/school/parent-desk/cases/${id}`).set(auth(teacher.token))).status).toBe(404);
    const a = await request(app).post(`/school/parent-desk/cases/${id}/assign`).set(auth(admin.token)).send({ userId: teacher.id });
    expect(a.status).toBe(200);
    expect(a.body.data.status).toBe("UNDER_REVIEW");
    // The parent hears that someone picked it up.
    expect(sent.find((m) => m.subject === `The program is looking at your concern · ${ref}`)).toBeTruthy();
    const mine = await request(app).get("/school/parent-desk/cases").set(auth(teacher.token));
    expect(mine.body.data.cases.map((c: any) => c.id)).toEqual([id]);
    const d = await request(app).get(`/school/parent-desk/cases/${id}`).set(auth(teacher.token));
    expect(d.body.data.can).toMatchObject({ reply: true, note: true, assign: false, escalate: false });
    expect((await notificationsOf(primary, teacher.id)).find((x) => x.title.startsWith("Parent case assigned to you"))).toBeTruthy();
    expect((await request(app).get("/school/parent-desk/staff").set(auth(teacher.token))).status).toBe(403);
  });

  it("a reply reaches the parent, by e-mail and on the tracking page", async () => {
    sent.length = 0;
    const r = await request(app).post(`/school/parent-desk/cases/${id}/reply`).set(auth(teacher.token)).send({ text: "We are checking the marks sheet with the maths teacher." });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe("IN_PROGRESS");
    expect(r.body.data.firstResponseAt).toBeTruthy();
    expect(r.body.delivery ?? r.body.data.delivery).toMatchObject({ email: true, sms: null });
    expect(sent.find((m) => m.subject.includes(ref))?.html).toContain("marks sheet");
    const t = await request(app).post("/parent-desk/track").send({ reference: ref, accessCode: code });
    expect(t.body.data.cases[0].events.map((e: any) => e.text)).toContain("We are checking the marks sheet with the maths teacher.");
  });

  it("internal notes never reach the parent", async () => {
    await request(app).post(`/school/parent-desk/cases/${id}/note`).set(auth(admin.token)).send({ text: "Teacher entered absent by mistake." }).expect(200);
    const t = await request(app).post("/parent-desk/track").send({ reference: ref, accessCode: code });
    expect(JSON.stringify(t.body.data)).not.toContain("absent by mistake");
  });

  it("asking the parent waits for their reply, which moves the case on", async () => {
    const r = await request(app).post(`/school/parent-desk/cases/${id}/reply`).set(auth(admin.token)).send({ text: "Please send the exam date on her timetable.", status: "AWAITING_PARENT" });
    expect(r.body.data.status).toBe("AWAITING_PARENT");
    const p = await request(app).post("/parent-desk/track/reply").send({ reference: ref, accessCode: code, text: "It was on 4 November, period 2." });
    expect(p.status).toBe(200);
    expect(p.body.data.cases[0].status).toBe("IN_PROGRESS");
    expect((await notificationsOf(primary, teacher.id)).find((x) => x.title.startsWith("Parent replied"))).toBeTruthy();
  });

  it("status rules: a resolution needs a message, and the parent can reopen", async () => {
    expect((await request(app).post(`/school/parent-desk/cases/${id}/status`).set(auth(admin.token)).send({ status: "RESOLVED" })).body.code).toBe("MESSAGE_REQUIRED");
    expect((await request(app).post(`/school/parent-desk/cases/${id}/status`).set(auth(admin.token)).send({ status: "CLOSED" })).status).toBe(409);
    const res = await request(app).post(`/school/parent-desk/cases/${id}/reply`).set(auth(admin.token)).send({ text: "The mark is now on the report card.", status: "RESOLVED" });
    expect(res.body.data.status).toBe("RESOLVED");
    expect(res.body.data.resolution).toBe("The mark is now on the report card.");
    const p = await request(app).post("/parent-desk/track/reply").send({ reference: ref, accessCode: code, text: "It still shows blank for me." });
    expect(p.body.data.cases[0].status).toBe("IN_PROGRESS");
  });

  it("locks tracking after too many wrong codes", async () => {
    const wrong = code === "000000" ? "111111" : "000000";
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await request(app).post("/parent-desk/track").send({ reference: ref, accessCode: wrong })).status;
    expect(last).toBe(404);
    const locked = await request(app).post("/parent-desk/track").send({ reference: ref, accessCode: code });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe("LOCKED");
    await controlPool().query("UPDATE ParentSubmission s JOIN ParentCase c ON c.submission_id = s.submission_id SET s.locked_until = NULL WHERE c.reference = ?", [ref]);
  });

  it("exports CSV for desk managers only, safe against spreadsheet formulas", async () => {
    await request(app).post("/parent-desk/cases").send(form({ subject: "=HYPERLINK(1) dangerous" })).expect(201);
    const csv = await request(app).get("/school/parent-desk/export.csv?status=all").set(auth(admin.token));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("'=HYPERLINK");
    expect((await request(app).get("/school/parent-desk/export.csv").set(auth(teacher.token))).status).toBe(403);
  });
});

describe("child-safety cases", () => {
  it("are urgent, and only PARENT_DESK_SAFETY holders read them", async () => {
    const viewer = await person(primary, ["PARENT_DESK_VIEW", "PARENT_DESK_RESPOND"]);
    const lead = await person(primary, ["PARENT_DESK_SAFETY"]);
    const r = await request(app).post("/parent-desk/cases").send(form({ category: "safety", subject: `Bus bullying ${Date.now()}` }));
    const ref = r.body.data.cases[0].reference;
    expect(r.body.data.cases[0].priority).toBe("URGENT");
    const id = Number((await controlPool().query<any[]>("SELECT case_id FROM ParentCase WHERE reference = ?", [ref]))[0][0].case_id);
    await new Promise((x) => setTimeout(x, 300));
    const v = await request(app).get("/school/parent-desk/cases").set(auth(viewer.token));
    expect(v.body.data.cases.map((c: any) => c.id)).not.toContain(id);
    expect(v.body.data.restricted).toBeGreaterThan(0);
    expect((await request(app).get(`/school/parent-desk/cases/${id}`).set(auth(viewer.token))).status).toBe(404);
    const l = await request(app).get("/school/parent-desk/cases").set(auth(lead.token));
    expect(l.body.data.cases.map((c: any) => c.id)).toContain(id);
    expect((await notificationsOf(primary, lead.id)).find((x) => x.title.includes(ref))).toBeTruthy();
    expect((await notificationsOf(primary, viewer.id)).find((x) => x.title.includes(ref))).toBeFalsy();
  });
});

describe("the sweep", () => {
  it("warns about overdue cases, escalates late ones and closes resolved ones", async () => {
    const admin = await person(primary, ALL, "ADMIN");
    const central = await platformUser(["PLATFORM_PARENT_DESK_VIEW", "PLATFORM_PARENT_DESK_MANAGE"]);
    const r = await request(app).post("/parent-desk/cases").send(form({ subject: `Late case ${Date.now()}` }));
    const ref = r.body.data.cases[0].reference;
    await controlPool().query("UPDATE ParentCase SET first_response_due_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 HOUR) WHERE reference = ?", [ref]);
    const out = await parentDeskSweep();
    expect(out.overdue).toBeGreaterThan(0);
    expect(out.escalated).toBeGreaterThan(0);
    const [[row]] = await controlPool().query<any[]>("SELECT case_id, escalated_at, overdue_notified_at FROM ParentCase WHERE reference = ?", [ref]);
    expect(row.escalated_at).toBeTruthy();
    expect(row.overdue_notified_at).toBeTruthy();
    // One bell row per case: the escalation notice (same sweep) refreshes the overdue one.
    expect((await notificationsOf(primary, admin.id)).filter((x) => x.title.endsWith(ref)).map((x) => x.title)).toEqual([`Escalated to Amashuri · ${ref}`]);
    // Escalated: Amashuri may now answer the parent, and hand the case back.
    const id = Number(row.case_id);
    expect((await request(app).post(`/platform/parent-desk/cases/${id}/reply`).set(auth(central.token)).send({ text: "Amashuri is following this with the school." })).status).toBe(200);
    expect((await request(app).post(`/platform/parent-desk/cases/${id}/return`).set(auth(central.token)).send({ reason: "The school is on it now." })).status).toBe(200);
    // Auto-close after 14 days resolved.
    await controlPool().query("UPDATE ParentCase SET status = 'RESOLVED', resolved_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 DAY) WHERE case_id = ?", [id]);
    await parentDeskSweep();
    expect((await controlPool().query<any[]>("SELECT status FROM ParentCase WHERE case_id = ?", [id]))[0][0].status).toBe("CLOSED");
  });
});

describe("school settings", () => {
  it("switching the desk off hides the school from parents", async () => {
    const owner = await person(schoolCtx, ALL, "ADMIN");
    const s = await request(app).put("/school/parent-desk/settings").set(auth(owner.token)).send({ enabled: false, firstResponseHours: 24 });
    expect(s.status).toBe(200);
    expect(s.body.data).toMatchObject({ enabled: false, firstResponseHours: 24 });
    const list = await request(app).get("/parent-desk/schools");
    expect(list.body.data.map((x: any) => x.slug)).not.toContain(school.slug);
    const r = await request(app).post("/parent-desk/cases").send(form({ schools: [school.slug], students: [{ name: "Ganza Mugisha", school: school.slug }] }));
    expect(r.status).toBe(400);
    expect(r.body.fields.schools).toBeTruthy();
    await request(app).put("/school/parent-desk/settings").set(auth(owner.token)).send({ enabled: true }).expect(200);
    const nobody = await person(schoolCtx, ["PARENT_DESK_VIEW"]);
    expect((await request(app).put("/school/parent-desk/settings").set(auth(nobody.token)).send({ enabled: false })).status).toBe(403);
  });
});
