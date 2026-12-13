/**
 * Getting back to a case without typing (owner request 2026-12-13):
 *
 * - One-tap e-mail key: every e-mail to the parent carries a long random key in the link's
 *   fragment (#k=...), so it is never sent to a server log or a Referer header. Only its
 *   SHA-256 is stored. It opens that submission's cases for 180 days. It is not the access
 *   code: a leaked link can't be used to learn the code, and the code stays the fallback.
 * - Device pass: opening the cases (by key or by reference + code) gives the browser a
 *   signed pass for 30 days, so amashuri.com/parents/track opens straight away. A new
 *   access code (resend) changes the submission's hash and voids every pass at once.
 */
import crypto from "crypto";
import { ParentDeskError } from "./validate";
import { exec, rows, sha256, utc } from "./store";

export const KEY_DAYS = 180;
export const PASS_DAYS = 30;

const b64 = (b: Buffer) => b.toString("base64url");
const expired = () => new ParentDeskError(404, "LINK_EXPIRED", "This link has expired. Open your case with the reference and access code.");

/** A fresh key for one e-mail. Returns the raw key (goes only into that e-mail). */
export async function mintOpenKey(submissionId: number, caseId: number): Promise<string> {
  const raw = b64(crypto.randomBytes(24)); // 32 characters, 192 bits
  const now = new Date();
  await exec("INSERT INTO ParentAccessKey (key_hash, submission_id, case_id, created_at, expires_at) VALUES (?,?,?,?,?)", [
    sha256(`key:${raw}`),
    submissionId,
    caseId,
    utc(now),
    utc(new Date(now.getTime() + KEY_DAYS * 86400_000)),
  ]);
  return raw;
}

/** The submission (and the case the e-mail was about) a key opens. */
export async function openByKey(raw: unknown): Promise<{ submissionId: number; caseId: number }> {
  const k = String(raw ?? "").trim();
  if (!/^[A-Za-z0-9_-]{32}$/.test(k)) throw expired();
  const [r] = await rows<any>("SELECT submission_id, case_id FROM ParentAccessKey WHERE key_hash = ? AND expires_at > UTC_TIMESTAMP()", [sha256(`key:${k}`)]);
  if (!r) throw expired();
  await exec("UPDATE ParentAccessKey SET used_at = ? WHERE key_hash = ?", [utc(), sha256(`key:${k}`)]);
  return { submissionId: Number(r.submission_id), caseId: Number(r.case_id) };
}

const secret = () => crypto.createHash("sha256").update(`parent-desk-pass:${process.env.JWT_SECRET ?? "dev-only"}`).digest();
const sign = (body: string) => b64(crypto.createHmac("sha256", secret()).update(body).digest());

async function accessHashOf(submissionId: number): Promise<string | null> {
  const [r] = await rows<any>("SELECT access_hash FROM ParentSubmission WHERE submission_id = ?", [submissionId]);
  return r ? String(r.access_hash) : null;
}

/** A 30-day pass for this browser, tied to the current access code. */
export async function passFor(submissionId: number): Promise<string> {
  const h = (await accessHashOf(submissionId)) ?? "";
  const body = b64(Buffer.from(JSON.stringify({ s: submissionId, e: Date.now() + PASS_DAYS * 86400_000, v: h.slice(0, 12) })));
  return `${body}.${sign(body)}`;
}

export async function openByPass(pass: unknown): Promise<number> {
  const bad = () => new ParentDeskError(401, "PASS_EXPIRED", "Please open your case again.");
  const [body, sig] = String(pass ?? "").split(".");
  if (!body || !sig) throw bad();
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw bad();
  let p: { s: number; e: number; v: string };
  try {
    p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw bad();
  }
  if (!p?.s || !p.e || p.e < Date.now()) throw bad();
  const h = await accessHashOf(Number(p.s));
  if (!h || h.slice(0, 12) !== p.v) throw bad();
  return Number(p.s);
}
