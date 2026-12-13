/**
 * Server-side validation of the public form (PARENT_HELP_DESK_PLAN.md §3). The form runs
 * the same rules as the parent types (frontend/src/components/parentDesk/public/rules.ts);
 * this is the authority. Every failure names its field so the form can point at it.
 *
 * Phones: the parent picks a country, and the number must be a valid MOBILE number for it
 * (libphonenumber "mobile" metadata), because replies will also go by SMS (D2).
 */
import { CountryCode, isSupportedCountry, parsePhoneNumberFromString } from "libphonenumber-js/mobile";
import { CATEGORIES, CONTACT_PREFS, LIMITS, PARENT_LANGUAGES, RELATIONSHIPS } from "./constants";

export class ParentDeskError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

const fieldFail = (fields: Record<string, string>): never => {
  throw new ParentDeskError(400, "VALIDATION", "Please check the highlighted fields.", fields);
};

/** Trim, drop control characters, collapse runs of spaces (keeps line breaks in long text). */
export const cleanLine = (v: unknown): string =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f​-‍﻿]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
export const cleanText = (v: unknown): string =>
  String(v ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‍﻿]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’.\- ]*[\p{L}\p{M}.]$/u;
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** Throw-away inboxes: the access code and every reply go to this address. */
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
  "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc", "throwawaymail.com",
]);

export function checkName(v: unknown, min: number, max: number, twoWords: boolean): string | null {
  const s = cleanLine(v);
  if (s.length < min) return `At least ${min} characters.`;
  if (s.length > max) return `At most ${max} characters.`;
  if (!NAME_RE.test(s)) return "Letters only, with spaces, hyphens or apostrophes.";
  if (twoWords && s.split(" ").filter((w) => w.replace(/[.'’-]/g, "").length > 0).length < 2) return "Write the first and last name.";
  return null;
}

export const normEmail = (v: unknown) => cleanLine(v).toLowerCase();
export function checkEmail(v: unknown): string | null {
  const e = normEmail(v);
  if (!e) return "Your e-mail is needed: the program replies there.";
  if (e.length > 190 || !EMAIL_RE.test(e)) return "This e-mail address doesn't look right.";
  if (DISPOSABLE.has(e.split("@")[1])) return "Please use an e-mail address you keep.";
  return null;
}

export function normPhone(raw: unknown, country: unknown): { e164: string; country: CountryCode } | { error: string } {
  const c = String(country ?? "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(c) || !isSupportedCountry(c)) return { error: "Pick the phone's country." };
  const digits = String(raw ?? "").trim();
  if (!digits) return { error: "Your phone number is needed." };
  const p = parsePhoneNumberFromString(digits, c as CountryCode);
  if (!p || !p.isValid()) return { error: "This isn't a valid mobile number for the country you picked." };
  if (p.country && p.country !== c) return { error: "This number belongs to another country. Pick that country." };
  return { e164: p.number, country: c as CountryCode };
}

/** A message that is mostly links or one repeated character is spam. */
export function looksLikeSpam(text: string): boolean {
  const links = (text.match(/https?:\/\/|www\./gi) || []).length;
  if (links > 2) return true;
  if (/(.)\1{14,}/u.test(text)) return true;
  const letters = (text.match(/\p{L}/gu) || []).length;
  return text.length >= 40 && letters / text.length < 0.4;
}

export interface SubmissionInput {
  schools: string[];
  parentName: string;
  relationship: (typeof RELATIONSHIPS)[number];
  phone: string;
  phoneCountry: CountryCode;
  email: string;
  contactPref: (typeof CONTACT_PREFS)[number];
  language: (typeof PARENT_LANGUAGES)[number];
  students: Array<{ name: string; school: string; gradeId: number | null }>;
  category: string;
  subject: string;
  description: string;
  proposedSolution: string | null;
  /** Every concern, the first one included (it is also spread on the top level). */
  concerns: Concern[];
}

export interface Concern {
  category: string;
  subject: string;
  description: string;
  proposedSolution: string | null;
}

/** One concern's fields; errors go into `f` under `prefix` + field name. */
function checkConcern(b: any, prefix: string, f: Record<string, string>): Concern | null {
  const before = Object.keys(f).length;
  const category = String(b.category ?? "");
  if (!CATEGORIES.some((c) => c.key === category)) f[prefix + "category"] = "Choose what it is about.";
  const subject = cleanLine(b.subject);
  if (subject.length < LIMITS.subjectMin) f[prefix + "subject"] = `At least ${LIMITS.subjectMin} characters.`;
  else if (subject.length > LIMITS.subjectMax) f[prefix + "subject"] = `At most ${LIMITS.subjectMax} characters.`;
  const description = cleanText(b.description);
  if (description.length < LIMITS.descriptionMin) f[prefix + "description"] = `Tell a little more: at least ${LIMITS.descriptionMin} characters.`;
  else if (description.length > LIMITS.descriptionMax) f[prefix + "description"] = `At most ${LIMITS.descriptionMax} characters.`;
  else if (looksLikeSpam(description)) f[prefix + "description"] = "Please describe the problem in your own words (no links).";
  const proposedSolution = cleanText(b.proposedSolution ?? "");
  if (proposedSolution) {
    if (proposedSolution.length < LIMITS.solutionMin) f[prefix + "proposedSolution"] = `At least ${LIMITS.solutionMin} characters, or leave it empty.`;
    else if (proposedSolution.length > LIMITS.solutionMax) f[prefix + "proposedSolution"] = `At most ${LIMITS.solutionMax} characters.`;
    else if (looksLikeSpam(proposedSolution)) f[prefix + "proposedSolution"] = "Please write it in your own words (no links).";
  }
  return Object.keys(f).length === before ? { category, subject, description, proposedSolution: proposedSolution || null } : null;
}

export function validateSubmission(body: any): SubmissionInput {
  const f: Record<string, string> = {};
  const b = body ?? {};

  const schools = Array.isArray(b.schools) ? [...new Set(b.schools.map((s: unknown) => cleanLine(s).toLowerCase()).filter(Boolean))] as string[] : [];
  if (!schools.length) f.schools = "Pick at least one program.";
  else if (schools.length > LIMITS.maxSchools) f.schools = `At most ${LIMITS.maxSchools} programs at once.`;
  else if (schools.some((s) => !/^[a-z0-9][a-z0-9-]{0,59}$/.test(s))) f.schools = "Pick programs from the list.";

  const nameErr = checkName(b.parentName, LIMITS.nameMin, LIMITS.nameMax, true);
  if (nameErr) f.parentName = nameErr;
  const relationship = String(b.relationship ?? "").toUpperCase();
  if (!(RELATIONSHIPS as readonly string[]).includes(relationship)) f.relationship = "Choose how you are related to the child.";

  const phone = normPhone(b.phone, b.phoneCountry);
  if ("error" in phone) f.phone = phone.error;
  const emailErr = checkEmail(b.email);
  if (emailErr) f.email = emailErr;
  const contactPref = String(b.contactPref ?? "").toUpperCase();
  if (!(CONTACT_PREFS as readonly string[]).includes(contactPref)) f.contactPref = "Choose how the program should reach you.";
  // Every e-mail and SMS follows this, so it must be one we write in: Kinyarwanda or English.
  const language = b.language ? String(b.language).trim().toLowerCase() : null;
  if (!language || !(PARENT_LANGUAGES as readonly string[]).includes(language)) f.language = "Choose Kinyarwanda or English.";

  const rawStudents: any[] = Array.isArray(b.students) ? b.students : [];
  const students: Array<{ name: string; school: string; gradeId: number | null }> = [];
  if (!rawStudents.length) f.students = "Add at least one child.";
  else if (rawStudents.length > LIMITS.maxStudents) f.students = `At most ${LIMITS.maxStudents} children.`;
  else {
    rawStudents.forEach((s, i) => {
      const err = checkName(s?.name, LIMITS.studentNameMin, LIMITS.studentNameMax, false);
      const school = schools.length === 1 ? schools[0] : cleanLine(s?.school).toLowerCase();
      const g = s?.gradeId === undefined || s?.gradeId === null || s?.gradeId === "" ? null : Number(s.gradeId);
      if (err) f[`students.${i}.name`] = err;
      else if (!schools.includes(school)) f[`students.${i}.school`] = "Choose this child's program.";
      else if (g !== null && !(Number.isInteger(g) && g > 0)) f[`students.${i}.grade`] = "Choose a grade from the list.";
      else students.push({ name: cleanLine(s.name), school, gradeId: g });
    });
    const seen = new Set<string>();
    students.forEach((s, i) => {
      const k = `${s.school}|${s.name.toLowerCase()}`;
      if (seen.has(k)) f[`students.${i}.name`] = "This child is already on the list.";
      seen.add(k);
    });
    if (!f.schools) {
      const missing = schools.filter((sc) => !students.some((s) => s.school === sc));
      if (missing.length && !Object.keys(f).some((k) => k.startsWith("students."))) f.students = "Every program you picked needs at least one child.";
    }
  }

  // The first concern is the form's own fields; more concerns come in `moreConcerns` and
  // share the parent and children above. Errors on the extras are keyed moreConcerns.<i>.<field>.
  const first = checkConcern(b, "", f);
  const rawMore: any[] = Array.isArray(b.moreConcerns) ? b.moreConcerns : [];
  const more: Concern[] = [];
  if (rawMore.length > LIMITS.maxConcerns - 1) f.moreConcerns = `At most ${LIMITS.maxConcerns} concerns at once.`;
  else
    rawMore.forEach((m, i) => {
      const c = checkConcern(m ?? {}, `moreConcerns.${i}.`, f);
      if (c) more.push(c);
    });
  const concerns = [first, ...more].filter(Boolean) as Concern[];
  const titles = new Set<string>();
  concerns.forEach((c, i) => {
    const k = c.subject.toLowerCase();
    if (titles.has(k)) f[i === 0 ? "subject" : `moreConcerns.${i - 1}.subject`] = "Two concerns have the same title.";
    titles.add(k);
  });
  if (!f.schools && !f.moreConcerns && concerns.length * schools.length > LIMITS.maxCases) {
    f.moreConcerns = `Too many at once: ${concerns.length} concerns for ${schools.length} programs. Send the rest separately.`;
  }

  if (b.consent !== true) f.consent = "Please agree so the program may use these details.";

  if (Object.keys(f).length) fieldFail(f);
  const ph = phone as { e164: string; country: CountryCode };
  return {
    schools,
    parentName: cleanLine(b.parentName),
    relationship: relationship as SubmissionInput["relationship"],
    phone: ph.e164,
    phoneCountry: ph.country,
    email: normEmail(b.email),
    contactPref: contactPref as SubmissionInput["contactPref"],
    language: language as SubmissionInput["language"],
    students,
    ...first!,
    concerns,
  };
}
