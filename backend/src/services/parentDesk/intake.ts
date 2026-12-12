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
import { openTenantBySlug, schoolName } from "./directory";
import { addEvent, CaseRow, casesOfSubmission, codeHash, exec, rows, settingsFor, sha256, tx, utc } from "./store";
import { deliverToParent, parentEmailHtml, sendParentEmail, smsAvailableFor, trackUrl } from "./channels";
import { notifyCentral, notifySchool } from "./notify";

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
  cases: Array<{ reference: string; school: { slug: string; name: string }; students: string[]; priority: Priority; dueAt: string; handledBy: "SCHOOL" | "AMASHURI" }>;
}

export async function submit(body: any, meta: { ip?: string | null } = {}): Promise<SubmitResult> {
  const input: SubmissionInput = validateSubmission(body);
  const cat = categoryOf(input.category) ?? CATEGORIES[CATEGORIES.length - 1];

  // Schools must exist, be open to parents and have the desk on.
  const tenants: TenantCtx[] = [];
  for (const slug of input.schools) {
    const t = await openTenantBySlug(slug);
    if (!t) throw new ParentDeskError(400, "VALIDATION", "Please check the highlighted fields.", { schools: "One of the schools you picked can't receive concerns right now." });
    tenants.push(t);
  }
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
      WHERE s.phone_e164 = ? AND c.subject = ? AND c.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY) LIMIT 1`,
    [input.phone, input.subject],
  );
  if (dup) throw new ParentDeskError(409, "DUPLICATE", "You already sent this concern today. Use Track my case to follow it.");

  const settings = await settingsFor(tenants.map((t) => t.tid));
  const code = accessCode();
  const now = new Date();
  const urgent = cat.priority === "URGENT";

  const submissionId = await tx(async (c) => {
    const s = await exec(
      `INSERT INTO ParentSubmission (access_hash, school_count, email_norm, phone_e164, submit_ip_hash, created_at) VALUES (?,?,?,?,?,?)`,
      [codeHash(code), tenants.length, input.email, input.phone, meta.ip ? sha256(`ip:${meta.ip}`) : null, utc(now)],
      c,
    );
    for (const t of tenants) {
      const hours = urgent ? URGENT_RESPONSE_HOURS : (settings.get(t.tid)?.firstResponseHours ?? DEFAULT_RESPONSE_HOURS);
      const r = await exec(
        `INSERT INTO ParentCase (submission_id, reference, tenant_id, route, status, priority, category, subject, description, parent_name, relationship,
           phone_e164, phone_country, email_norm, contact_pref, language, first_response_due_at, consent_at, created_at, updated_at)
         VALUES (?,?,?,?, 'RECEIVED', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          s.insertId, `TMP-${crypto.randomBytes(6).toString("hex")}`, t.tid, cat.route, cat.priority, cat.key, input.subject, input.description,
          input.parentName, input.relationship, input.phone, input.phoneCountry, input.email, input.contactPref, input.language,
          utc(dueAt(now, hours, urgent)), utc(now), utc(now), utc(now),
        ],
        c,
      );
      await exec("UPDATE ParentCase SET reference = ? WHERE case_id = ?", [referenceOf(r.insertId, now), r.insertId], c);
      const kids = input.students.filter((k) => k.school === t.slug);
      for (const [i, k] of kids.entries()) {
        await exec("INSERT INTO ParentCaseStudent (case_id, position, student_name) VALUES (?,?,?)", [r.insertId, i + 1, k.name], c);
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

  void afterSubmit(cases, names, code, input, cat.priority).catch((err) => logger.error("[parentDesk] after-submit failed", { err, submissionId }));

  return {
    accessCode: code,
    cases: cases.map((c) => ({
      reference: c.reference,
      school: { slug: tenants.find((t) => t.tid === c.tenant_id)?.slug ?? "", name: names.get(c.case_id) ?? "" },
      students: kidsBy(c),
      priority: c.priority,
      dueAt: c.first_response_due_at,
      handledBy: c.route,
    })),
  };
}

async function afterSubmit(cases: CaseRow[], names: Map<number, string>, code: string, input: SubmissionInput, priority: Priority) {
  const urgent = priority === "URGENT";
  // 1) One acknowledgement e-mail for the whole submission (+ SMS per case when enabled).
  const lines = cases.map((c) => `• ${names.get(c.case_id)} — ${c.reference}`).join("\n");
  const text =
    `Thank you, ${input.parentName.split(" ")[0]}. We received your concern "${input.subject}".\n\n` +
    `${cases.length > 1 ? "It was sent as one case to each school:" : "Your case:"}\n${lines}\n\n` +
    `Your access code: ${code}\nKeep it: with a reference and this code you can follow ${cases.length > 1 ? "every case" : "your case"} and reply on the tracking page.\n\n` +
    (urgent ? "Because it is about a child's safety, the school's safeguarding team was told at once. If a child is in danger now, call 116 (Rwanda child helpline) or 112." : "The school aims to reply within 2 school days.");
  const html = parentEmailHtml({ schoolName: cases.length > 1 ? "Your schools" : (names.get(cases[0].case_id) ?? ""), heading: "We received your concern", text, reference: cases[0].reference });
  const subject = `Received: ${input.subject} (${cases.map((c) => c.reference).join(", ")})`;
  const first = cases[0];
  // The e-mail goes once; it is recorded against the first case. SMS (when on) per case.
  await deliverToParent(first, { kind: "ACK", subject, html, schoolName: names.get(first.case_id) ?? "", linkToken: await tokenOf(first.case_id) });
  for (const c of cases.slice(1)) {
    // Record the acknowledgement for the other cases without a second e-mail.
    await exec("INSERT INTO ParentCaseDelivery (case_id, channel, kind, status, provider, created_at, updated_at) VALUES (?, 'EMAIL', 'ACK', 'SENT', 'smtp:shared', ?, ?)", [c.case_id, utc(), utc()]);
  }

  // 2) Staff notices: each school about its own case only; central about every case.
  for (const c of cases) {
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
  const html = parentEmailHtml({
    schoolName: "Parent Help Desk",
    heading: "Your new access code",
    text: `Your new access code is ${code}.\nThe old one no longer works.\n\nYour cases: ${cases.map((c) => c.reference).join(", ")}`,
    reference: cases[0]?.reference,
  });
  await sendParentEmail(String(row.email_norm), "Your Parent Help Desk access code", html);
}

export { trackUrl };
