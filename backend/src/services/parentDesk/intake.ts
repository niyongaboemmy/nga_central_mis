/**
 * A parent's submission (PARENT_HELP_DESK_PLAN.md §3, §3.1, §5.5): validate, then one
 * ParentSubmission + one ParentCase per picked school in a single transaction, each case
 * holding only that school's children (decision D3). One access code opens all of them.
 * After the commit: the acknowledgement e-mail (one, listing every school) and the staff
 * notices. Neither can fail the submission.
 */
import crypto from "crypto";
import { TenantCtx } from "../../vendor/nga-tenancy";
import logger from "../../utils/logger";
import { CATEGORIES, categoryOf, DEFAULT_RESPONSE_HOURS, Priority, URGENT_RESPONSE_HOURS } from "./constants";
import { ParentDeskError, SubmissionInput, validateSubmission } from "./validate";
import { emailBrand, gradesOf, openTenantBySlug, schoolName } from "./directory";
import { addEvent, CaseRow, casesOfSubmission, codeHash, exec, rows, settingsFor, sha256, tx, utc } from "./store";
import { amashuriLogoUrl, deliverToParent, parentEmailHtml, sendParentEmail, smsAvailableFor, trackUrl } from "./channels";
import { notifyCentral, notifySchool } from "./notify";
import { parentText } from "./parentText";
import { mintOpenKey, passFor } from "./access";

/** Weekend days in Kigali don't count towards a normal response target. */
export function dueAt(from: Date, hours: number, urgent: boolean): Date {
  if (urgent) return new Date(from.getTime() + hours * 3600_000);
  const KIGALI = 2 * 3600_000;
  let t = from.getTime();
  let left = hours;
  while (left > 0) {
    t += 3600_000;
    const day = new Date(t + KIGALI).getUTCDay();
    if (day !== 0 && day !== 6) left--;
  }
  return new Date(t);
}

export const accessCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
const linkToken = () => crypto.randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 7);
export const referenceOf = (id: number, at: Date = new Date()) => `PHD-${at.getUTCFullYear()}-${String(id).padStart(5, "0")}`;

/** Per phone and per e-mail: at most this many submissions a day (the IP limit is in the route). */
const DAILY_PER_CONTACT = 3;

export interface SubmitResult {
  accessCode: string;
  pass: string;
  /** The confirmation e-mail: sent, or not (the parent then keeps the code from the screen). */
  receipt: { emailed: boolean; to: string };
  cases: Array<{ reference: string; subject: string; school: { slug: string; name: string }; students: string[]; grades: Array<string | null>; priority: Priority; dueAt: string; handledBy: "SCHOOL" | "AMASHURI" }>;
}

export async function submit(body: any, meta: { ip?: string | null } = {}): Promise<SubmitResult> {
  const input: SubmissionInput = validateSubmission(body);
  const catOf = (key: string) => categoryOf(key) ?? CATEGORIES[CATEGORIES.length - 1];

  // Schools must exist, be open to parents and have the desk on.
  const tenants: TenantCtx[] = [];
  for (const slug of input.schools) {
    const t = await openTenantBySlug(slug);
    if (!t) throw new ParentDeskError(400, "VALIDATION", "Please check the highlighted fields.", { schools: "One of the programs you picked can't receive concerns right now." });
    tenants.push(t);
  }
  // A picked grade must be one of that school's grades; the label is kept with the case.
  const gradeLabel = new Map<string, string>();
  const badGrade: Record<string, string> = {};
  for (const t of tenants) {
    const grades = input.students.some((k) => k.school === t.slug && k.gradeId !== null) ? await gradesOf(t) : [];
    input.students.forEach((k, i) => {
      if (k.school !== t.slug || k.gradeId === null) return;
      const g = grades.find((x) => x.id === k.gradeId);
      if (g) gradeLabel.set(`${t.slug}|${k.gradeId}`, g.label);
      else badGrade[`students.${i}.grade`] = "Choose a grade from the list.";
    });
  }
  if (Object.keys(badGrade).length) throw new ParentDeskError(400, "VALIDATION", "Please check the highlighted fields.", badGrade);
  if (input.contactPref === "SMS" && !(await Promise.all(tenants.map((t) => smsAvailableFor(t.tid)))).every(Boolean)) {
    throw new ParentDeskError(400, "VALIDATION", "Please check the highlighted fields.", { contactPref: "SMS replies aren't available yet. Choose another way." });
  }

  // Abuse limits that survive restarts and several processes.
  const [lim] = await rows<any>(
    `SELECT SUM(phone_e164 = ?) AS byPhone, SUM(email_norm = ?) AS byEmail FROM ParentSubmission
      WHERE created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY) AND (phone_e164 = ? OR email_norm = ?)`,
    [input.phone, input.email, input.phone, input.email],
  );
  if (Number(lim?.byPhone ?? 0) >= DAILY_PER_CONTACT || Number(lim?.byEmail ?? 0) >= DAILY_PER_CONTACT) {
    throw new ParentDeskError(429, "RATE_LIMITED", "You have sent several concerns today. Please follow them with Track my case, or try again tomorrow.");
  }
  const [dup] = await rows<any>(
    `SELECT c.reference FROM ParentCase c JOIN ParentSubmission s ON s.submission_id = c.submission_id
      WHERE s.phone_e164 = ? AND c.subject IN (?) AND c.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY) LIMIT 1`,
    [input.phone, input.concerns.map((x) => x.subject)],
  );
  if (dup) throw new ParentDeskError(409, "DUPLICATE", "You already sent this concern today. Use Track my case to follow it.");

  const settings = await settingsFor(tenants.map((t) => t.tid));
  const code = accessCode();
  const now = new Date();

  const submissionId = await tx(async (c) => {
    const s = await exec(
      `INSERT INTO ParentSubmission (access_hash, school_count, email_norm, phone_e164, submit_ip_hash, created_at) VALUES (?,?,?,?,?,?)`,
      [codeHash(code), tenants.length, input.email, input.phone, meta.ip ? sha256(`ip:${meta.ip}`) : null, utc(now)],
      c,
    );
    // Every concern goes to every picked school, each school with only its own children.
    for (const concern of input.concerns)
    for (const t of tenants) {
      const cat = catOf(concern.category);
      const urgent = cat.priority === "URGENT";
      const hours = urgent ? URGENT_RESPONSE_HOURS : (settings.get(t.tid)?.firstResponseHours ?? DEFAULT_RESPONSE_HOURS);
      const r = await exec(
        `INSERT INTO ParentCase (submission_id, reference, tenant_id, route, status, priority, category, subject, description, proposed_solution, parent_name, relationship,
           phone_e164, phone_country, email_norm, contact_pref, language, first_response_due_at, consent_at, created_at, updated_at)
         VALUES (?,?,?,?, 'RECEIVED', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          s.insertId, `TMP-${crypto.randomBytes(6).toString("hex")}`, t.tid, cat.route, cat.priority, cat.key, concern.subject, concern.description, concern.proposedSolution,
          input.parentName, input.relationship, input.phone, input.phoneCountry, input.email, input.contactPref, input.language,
          utc(dueAt(now, hours, urgent)), utc(now), utc(now), utc(now),
        ],
        c,
      );
      await exec("UPDATE ParentCase SET reference = ? WHERE case_id = ?", [referenceOf(r.insertId, now), r.insertId], c);
      const kids = input.students.filter((k) => k.school === t.slug);
      for (const [i, k] of kids.entries()) {
        await exec("INSERT INTO ParentCaseStudent (case_id, position, student_name, grade_id, grade_name) VALUES (?,?,?,?,?)", [
          r.insertId,
          i + 1,
          k.name,
          k.gradeId,
          k.gradeId === null ? null : (gradeLabel.get(`${t.slug}|${k.gradeId}`) ?? null),
        ], c);
      }
      await exec("INSERT INTO ParentCaseLink (token, submission_id, case_id, created_at) VALUES (?,?,?,?)", [linkToken(), s.insertId, r.insertId, utc(now)], c);
      await addEvent(
        r.insertId,
        { kind: "STATUS", to: "RECEIVED", body: cat.route === "AMASHURI" ? "Received. Amashuri support will help with this." : "Received.", visibleToParent: true },
        { kind: "PARENT", name: input.parentName },
        c,
      );
    }
    return s.insertId;
  });

  const cases = await casesOfSubmission(submissionId);
  const names = new Map<number, string>();
  for (const c of cases) names.set(c.case_id, await schoolName(c.tenant_id));
  const kidsBy = (c: CaseRow) => input.students.filter((k) => k.school === tenants.find((t) => t.tid === c.tenant_id)?.slug).map((k) => k.name);
  const gradesBy = (c: CaseRow) => {
    const slug = tenants.find((t) => t.tid === c.tenant_id)?.slug;
    return input.students.filter((k) => k.school === slug).map((k) => (k.gradeId === null ? null : (gradeLabel.get(`${slug}|${k.gradeId}`) ?? null)));
  };

  // The parent waits for the confirmation e-mail (bounded) so the screen can say it went;
  // the staff notices run behind.
  const emailed = await Promise.race([
    sendAck(cases, names, code, input).catch((err) => (logger.error("[parentDesk] confirmation e-mail failed", { err, submissionId }), false)),
    new Promise<boolean>((done) => setTimeout(() => done(false), ACK_WAIT_MS).unref?.()),
  ]);
  void notifyStaff(cases, names).catch((err) => logger.error("[parentDesk] staff notices failed", { err, submissionId }));

  return {
    accessCode: code,
    /** This browser stays signed in to these cases for 30 days. */
    pass: await passFor(submissionId),
    receipt: { emailed, to: input.email },
    cases: cases.map((c) => ({
      reference: c.reference,
      subject: c.subject,
      school: { slug: tenants.find((t) => t.tid === c.tenant_id)?.slug ?? "", name: names.get(c.case_id) ?? "" },
      students: kidsBy(c),
      grades: gradesBy(c),
      priority: c.priority,
      dueAt: c.first_response_due_at,
      handledBy: c.route,
    })),
  };
}

/** How long the form waits for the confirmation e-mail before answering anyway. */
const ACK_WAIT_MS = 12_000;

/** One confirmation e-mail for the whole submission (+ SMS per case when enabled), in the parent's language. */
async function sendAck(cases: CaseRow[], names: Map<number, string>, code: string, input: SubmissionInput): Promise<boolean> {
  const t = parentText(input.language);
  const several = input.concerns.length > 1;
  const lines = cases.map((c) => `• ${several ? `${c.subject} — ` : ""}${names.get(c.case_id)} — ${c.reference}`).join("\n");
  const subjectLine = several ? t.concernsCount(input.concerns.length) : input.subject;
  const schools = new Set(cases.map((c) => c.tenant_id));
  // One school: its documents logo. Several schools (or Amashuri support): Amashuri's.
  const brand = schools.size === 1 && cases[0].route !== "AMASHURI" ? await emailBrand(cases[0].tenant_id) : { name: t.yourSchools, logoUrl: amashuriLogoUrl() };
  const html = parentEmailHtml({
    schoolName: schools.size === 1 ? (names.get(cases[0].case_id) ?? brand.name) : t.yourSchools,
    logoUrl: brand.logoUrl,
    heading: t.ackHeading,
    text: t.ackIntro(input.parentName.split(" ")[0], subjectLine),
    facts: [
      ...cases.map((c) => ({ label: several ? `${c.subject} · ${names.get(c.case_id)}` : cases.length > 1 ? String(names.get(c.case_id)) : t.caseLabel, value: c.reference })),
      { label: t.codeLabel, value: code, code: true, sub: t.codeNote(cases.length > 1) },
    ],
    note: { text: t.ackNext({ urgent: cases.some((c) => c.priority === "URGENT"), amashuri: cases.every((c) => c.route === "AMASHURI") }), urgent: cases.some((c) => c.priority === "URGENT") },
    reference: cases[0].reference,
    lang: input.language,
    openKey: await mintOpenKey(cases[0].submission_id, cases[0].case_id),
  });
  const subject = t.ackSubject(subjectLine, cases.map((c) => c.reference).join(", "));
  const first = cases[0];
  // The e-mail goes once; it is recorded against the first case. SMS (when on) per case.
  const out = await deliverToParent(first, { kind: "ACK", subject, html, schoolName: names.get(first.case_id) ?? "", linkToken: await tokenOf(first.case_id) });
  for (const c of cases.slice(1)) {
    // Record the acknowledgement for the other cases without a second e-mail.
    await exec("INSERT INTO ParentCaseDelivery (case_id, channel, kind, status, provider, created_at, updated_at) VALUES (?, 'EMAIL', 'ACK', ?, 'smtp:shared', ?, ?)", [
      c.case_id,
      out.email ? "SENT" : "FAILED",
      utc(),
      utc(),
    ]);
  }
  return out.email;
}

/** Staff notices: each school about its own case only; central about every case. */
async function notifyStaff(cases: CaseRow[], names: Map<number, string>) {
  for (const c of cases) {
    const urgent = c.priority === "URGENT";
    const cat = categoryOf(c.category);
    const title = `${urgent ? "Urgent parent case" : "New parent case"} · ${c.reference}`;
    const body = `${cat?.label ?? c.category}: ${c.subject}`;
    if (c.route === "AMASHURI") {
      await notifyCentral(c, "parent_case.amashuri", { title: `Parent needs Amashuri support · ${c.reference}`, body: `${names.get(c.case_id)} · ${c.subject}`, email: true });
      await notifySchool(c, { title: `Parent case (Amashuri support) · ${c.reference}`, body: `Amashuri support is handling: ${c.subject}` });
    } else {
      await notifySchool(c, { title, body, urgent, email: urgent });
      await notifyCentral(c, urgent ? "parent_case.urgent" : "parent_case.submitted", { title, body: `${names.get(c.case_id)} · ${body}`, urgent, email: urgent });
    }
  }
}

export async function tokenOf(caseId: number): Promise<string | null> {
  const [r] = await rows<any>("SELECT token FROM ParentCaseLink WHERE case_id = ? LIMIT 1", [caseId]);
  return r ? String(r.token) : null;
}

/** Plain "resend my access code": a fresh code e-mailed to the address on file. */
export async function resendCode(reference: string, email: string): Promise<void> {
  const [row] = await rows<any>(
    "SELECT s.submission_id, s.email_norm FROM ParentCase c JOIN ParentSubmission s ON s.submission_id = c.submission_id WHERE c.reference = ?",
    [String(reference).trim().toUpperCase()],
  );
  if (!row || String(row.email_norm) !== String(email).trim().toLowerCase()) return; // say nothing either way
  const code = accessCode();
  await exec("UPDATE ParentSubmission SET access_hash = ?, track_attempts = 0, locked_until = NULL WHERE submission_id = ?", [codeHash(code), row.submission_id]);
  const cases = await casesOfSubmission(Number(row.submission_id));
  const t = parentText(cases[0]?.language);
  const html = parentEmailHtml({
    schoolName: t.desk,
    logoUrl: amashuriLogoUrl(),
    heading: t.codeHeading,
    text: t.codeIntro,
    facts: [
      { label: t.codeLabel, value: code, code: true },
      { label: t.casesWord, value: cases.map((c) => c.reference).join(", ") },
    ],
    reference: cases[0]?.reference,
    lang: cases[0]?.language,
    openKey: cases[0] ? await mintOpenKey(cases[0].submission_id, cases[0].case_id) : undefined,
  });
  await sendParentEmail(String(row.email_norm), t.codeSubject, html);
}

export { trackUrl };
