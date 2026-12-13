/**
 * Messages to the parent (PARENT_HELP_DESK_PLAN.md §6.3, decision D2). Staff never pick a
 * channel: every message goes through `deliverToParent`, which writes one ParentCaseDelivery
 * row per enabled channel, sends, and records the outcome. A failure never fails the staff
 * action; the sweep retries (3 attempts).
 *
 *   EMAIL  always (SMTP, utils/email). The parent's e-mail is required.
 *   SMS    only when SMS_API_URL + SMS_API_KEY are set AND the school switched SMS on
 *          (ParentDeskSetting.sms_enabled) AND its monthly cap is not reached. The provider
 *          is still to be chosen: the adapter posts JSON { to, from, message } with a Bearer
 *          key, which most HTTP SMS gateways accept or can be wrapped to accept.
 *          One segment only: a short notice + amashuri.com/p/<token>; the text itself stays
 *          on the tracking page and in the e-mail.
 */
import crypto from "crypto";
import emailService from "../../utils/email";
import logger from "../../utils/logger";
import { CaseRow, exec, rows, settingFor, utc } from "./store";
import { langOf, parentText } from "./parentText";

export type MessageKind = "ACK" | "REPLY" | "STATUS" | "CODE";
export type Channel = "EMAIL" | "SMS";

const siteBase = () =>
  (process.env.REGISTRATION_SITE_URL || process.env.FRONTEND_URL || "https://amashuri.com").replace(/\/$/, "");
export const trackUrl = (reference?: string) => `${siteBase()}/parents/track${reference ? `?ref=${encodeURIComponent(reference)}` : ""}`;
export const shortUrl = (token: string) => `${siteBase()}/p/${token}`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The one-tap link: the key rides in the fragment, never sent to a server. */
export const openUrl = (key: string) => `${siteBase()}/parents/track#k=${key}`;
/** Amashuri's own logo, for e-mails that speak for several schools or for Amashuri. */
export const amashuriLogoUrl = () => `${siteBase()}/amashuri/logo-light.png`;

export interface EmailFact {
  label: string;
  value: string;
  /** The access code: big, spaced, blue. */
  code?: boolean;
  /** A short line under the value. */
  sub?: string;
}

/**
 * One branded e-mail, built with tables and inline styles so Gmail, Outlook and phone mail
 * apps all show it the same way: the school's DOCUMENTS logo on top (owner 2026-12-13;
 * falls back to its name), a blue "Parent Help Desk" pill, the heading, the text, a card
 * with the reference / access code, an optional callout, then a pill button with the
 * plain link under it. Blue only, no shadows (house rules).
 */
export function parentEmailHtml(input: {
  schoolName: string;
  logoUrl?: string | null;
  heading: string;
  text: string;
  reference?: string;
  facts?: EmailFact[];
  note?: { text: string; urgent?: boolean } | null;
  button?: string;
  footer?: string;
  lang?: unknown;
  openKey?: string;
}) {
  const href = input.openKey ? openUrl(input.openKey) : trackUrl(input.reference);
  const t = parentText(input.lang);
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const facts = input.facts ?? (input.reference ? [{ label: t.reference, value: input.reference }] : []);
  const logo = input.logoUrl
    ? `<img src="${esc(input.logoUrl)}" alt="${esc(input.schoolName)}" height="56" style="display:block;height:56px;max-height:56px;width:auto;max-width:240px;border:0;outline:none">`
    : `<div style="font-size:18px;font-weight:700;color:#0f172a;letter-spacing:-0.01em">${esc(input.schoolName)}</div>`;
  const factRows = facts
    .map(
      (f, i) => `<tr><td style="padding:${i ? "14px" : "0"} 0 0;${i ? "border-top:1px solid #e2e8f0;" : ""}">
<div style="font-size:12px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.06em">${esc(f.label)}</div>
<div style="margin-top:6px"><span style="display:inline-block;-webkit-user-select:all;user-select:all;background:#ffffff;border:1px dashed #93c5fd;border-radius:12px;padding:${f.code ? "6px 14px" : "6px 12px"};${f.code ? "font-family:'SF Mono',Menlo,Consolas,monospace;font-size:28px;letter-spacing:6px;color:#1d4ed8;font-weight:700" : "font-family:'SF Mono',Menlo,Consolas,monospace;font-size:17px;color:#0f172a;font-weight:700"}">${esc(f.value)}</span></div>
${f.sub ? `<div style="margin-top:4px;font-size:13px;line-height:1.5;color:#475569">${esc(f.sub)}</div>` : ""}
<div style="height:${i < facts.length - 1 ? "14px" : "0"};line-height:0;font-size:0">&nbsp;</div></td></tr>`,
    )
    .join("");
  const note = input.note
    ? `<tr><td style="padding:16px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate"><tr><td style="background:${input.note.urgent ? "#fef2f2" : "#eff6ff"};border-radius:14px;padding:14px 16px;font-size:14px;line-height:1.55;color:${input.note.urgent ? "#991b1b" : "#1e3a8a"}">${esc(input.note.text)}</td></tr></table></td></tr>`
    : "";
  return `<!DOCTYPE html><html lang="${langOf(input.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(input.heading)}</title></head>
<body style="margin:0;padding:0;background:#eef2f7;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(input.heading)} · ${esc(input.schoolName)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7;font-family:${font}"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:24px;border-collapse:separate">
<tr><td style="padding:28px 32px 0">${logo}</td></tr>
<tr><td style="padding:22px 32px 0"><span style="display:inline-block;background:#eff6ff;color:#1d4ed8;border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600">${esc(t.desk)}</span></td></tr>
<tr><td style="padding:12px 32px 0;font-size:24px;line-height:1.25;font-weight:700;color:#0f172a;letter-spacing:-0.02em">${esc(input.heading)}</td></tr>
<tr><td style="padding:12px 32px 0;font-size:15px;line-height:1.6;color:#334155;white-space:pre-line">${esc(input.text)}</td></tr>
${facts.length ? `<tr><td style="padding:20px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:16px;border-collapse:separate"><tr><td style="padding:18px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${factRows}</table></td></tr></table><div style="margin-top:8px;font-size:12px;color:#64748b">${esc(t.copyHint)}</div></td></tr>` : ""}
${note}
<tr><td style="padding:24px 32px 0"><a href="${esc(href)}" style="display:inline-block;background:#2563eb;color:#ffffff;border-radius:999px;padding:14px 28px;font-size:15px;font-weight:600;text-decoration:none">${esc(input.button ?? t.track)} &rarr;</a></td></tr>
<tr><td style="padding:14px 32px 28px;font-size:12px;line-height:1.5;color:#64748b">${esc(t.orOpen)}<br><a href="${esc(href)}" style="color:#2563eb;word-break:break-all">${esc(href)}</a></td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:18px 24px 0;font-size:12px;line-height:1.6;color:#64748b;text-align:center">${esc(input.footer ?? t.footer)}<br>${esc(input.schoolName)} · ${esc(t.sentBy)}</td></tr></table>
</td></tr></table></body></html>`;
}

export async function sendParentEmail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!emailService.isAvailable()) return { ok: false, error: "e-mail not configured" };
    const ok = await emailService.sendEmail({ to, subject, html }, false);
    return ok ? { ok: true } : { ok: false, error: "send failed" };
  } catch (err: any) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 300) };
  }
}

// ---------------------------------------------------------------------------
// SMS
// ---------------------------------------------------------------------------

export const smsConfigured = () => Boolean(process.env.SMS_API_URL && process.env.SMS_API_KEY);

/** GSM-7 friendly, one segment (160). */
export function smsText(schoolName: string, kind: MessageKind, reference: string, link: string, lang: unknown = "en"): string {
  const t = parentText(lang).sms;
  const what = t[kind];
  const ascii = (s: string) => s.normalize("NFKD").replace(/[^\x20-\x7e]/g, "");
  const tail = ` ${reference}. ${t.read}: ${link}`;
  const head = `${ascii(schoolName)} ${what}`;
  const room = 160 - tail.length;
  return (head.length > room ? `${head.slice(0, Math.max(0, room - 1))}.` : head) + tail;
}

export type SmsSender = (to: string, message: string) => Promise<{ ok: boolean; ref?: string; error?: string }>;

export const httpSmsSender: SmsSender = async (to, message) => {
  try {
    const r = await fetch(String(process.env.SMS_API_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.SMS_API_KEY}` },
      body: JSON.stringify({ to, from: process.env.SMS_SENDER_ID || "Amashuri", message }),
      signal: AbortSignal.timeout(10_000),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: `HTTP ${r.status} ${String(j?.message ?? "").slice(0, 200)}` };
    return { ok: true, ref: String(j?.id ?? j?.messageId ?? j?.message_id ?? "") || undefined };
  } catch (err: any) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 300) };
  }
};

let smsSender: SmsSender = httpSmsSender;
/** Tests: replace the SMS sender. */
export const setSmsSenderForTests = (s: SmsSender | null) => {
  smsSender = s ?? httpSmsSender;
};

async function smsAllowed(tid: number | null): Promise<boolean> {
  if (!smsConfigured() || !tid) return false;
  const s = await settingFor(tid);
  if (!s.smsEnabled) return false;
  if (s.smsMonthlyCap > 0) {
    const [r] = await rows<any>(
      `SELECT COUNT(*) AS n FROM ParentCaseDelivery d JOIN ParentCase c ON c.case_id = d.case_id
        WHERE c.tenant_id = ? AND d.channel = 'SMS' AND d.status IN ('SENT','DELIVERED')
          AND d.created_at >= DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-01')`,
      [tid],
    );
    if (Number(r?.n ?? 0) >= s.smsMonthlyCap) return false;
  }
  return true;
}

/** Is SMS available for this school right now? (the form greys "SMS" out otherwise) */
export const smsAvailableFor = (tid: number | null) => smsAllowed(tid);

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

export interface ParentMessage {
  kind: MessageKind;
  subject: string;
  html: string;
  /** For SMS: the case's short link token. */
  linkToken?: string | null;
  schoolName: string;
}

async function record(caseRow: CaseRow, eventId: number | null, channel: Channel, kind: MessageKind, payload: unknown): Promise<number> {
  const r = await exec(
    "INSERT INTO ParentCaseDelivery (case_id, event_id, channel, kind, status, payload, created_at, updated_at) VALUES (?,?,?,?, 'QUEUED', ?, ?, ?)",
    [caseRow.case_id, eventId, channel, kind, JSON.stringify(payload), utc(), utc()],
  );
  return r.insertId;
}

async function finish(id: number, res: { ok: boolean; ref?: string; error?: string }, provider: string) {
  await exec(
    "UPDATE ParentCaseDelivery SET status = ?, provider = ?, provider_ref = ?, error = ?, attempts = attempts + 1, updated_at = ? WHERE delivery_id = ?",
    [res.ok ? "SENT" : "FAILED", provider, res.ref ?? null, res.ok ? null : (res.error ?? "failed").slice(0, 300), utc(), id],
  );
}

async function sendOne(channel: Channel, to: string, payload: any): Promise<{ ok: boolean; ref?: string; error?: string }> {
  if (channel === "EMAIL") return sendParentEmail(to, payload.subject, payload.html);
  return smsSender(to, payload.text);
}

/** Send `msg` to the case's parent on every enabled channel. Never throws. */
export async function deliverToParent(caseRow: CaseRow, msg: ParentMessage, eventId: number | null = null): Promise<{ email: boolean; sms: boolean | null }> {
  const out = { email: false, sms: null as boolean | null };
  if (caseRow.anonymised_at) return out;
  try {
    const emailPayload = { to: caseRow.email_norm, subject: msg.subject, html: msg.html };
    const id = await record(caseRow, eventId, "EMAIL", msg.kind, emailPayload);
    const r = await sendOne("EMAIL", caseRow.email_norm, emailPayload);
    await finish(id, r, "smtp");
    out.email = r.ok;
  } catch (err) {
    logger.error("[parentDesk] e-mail delivery failed", { err, caseId: caseRow.case_id });
  }
  try {
    if (await smsAllowed(caseRow.tenant_id)) {
      const text = smsText(msg.schoolName, msg.kind, caseRow.reference, msg.linkToken ? shortUrl(msg.linkToken) : trackUrl(), caseRow.language);
      const payload = { to: caseRow.phone_e164, text };
      const id = await record(caseRow, eventId, "SMS", msg.kind, payload);
      const r = await sendOne("SMS", caseRow.phone_e164, payload);
      await finish(id, r, process.env.SMS_PROVIDER || "http");
      out.sms = r.ok;
    }
  } catch (err) {
    logger.error("[parentDesk] SMS delivery failed", { err, caseId: caseRow.case_id });
  }
  return out;
}

/** Sweep: retry FAILED deliveries (3 attempts, 10 minutes apart). */
export async function retryFailedDeliveries(): Promise<number> {
  const due = await rows<any>(
    `SELECT delivery_id, channel, payload FROM ParentCaseDelivery
      WHERE status = 'FAILED' AND attempts < 3 AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 10 MINUTE) LIMIT 50`,
  );
  let n = 0;
  for (const d of due) {
    try {
      const payload = JSON.parse(String(d.payload || "{}"));
      const channel = String(d.channel) as Channel;
      if (channel === "SMS" && !smsConfigured()) continue;
      const r = await sendOne(channel, String(payload.to), payload);
      await finish(Number(d.delivery_id), r, channel === "EMAIL" ? "smtp" : process.env.SMS_PROVIDER || "http");
      if (r.ok) n++;
    } catch (err) {
      logger.warn("[parentDesk] retry failed", { err, id: d.delivery_id });
    }
  }
  return n;
}

/** Provider delivery report: { providerRef, status: "DELIVERED" | "FAILED", error? } */
export async function applyDeliveryReport(providerRef: string, status: string, error?: string): Promise<boolean> {
  const s = status.toUpperCase() === "DELIVERED" ? "DELIVERED" : status.toUpperCase() === "FAILED" ? "FAILED" : null;
  if (!providerRef || !s) return false;
  const r = await exec("UPDATE ParentCaseDelivery SET status = ?, error = ?, updated_at = ? WHERE provider_ref = ? AND channel = 'SMS'", [
    s,
    s === "FAILED" ? String(error ?? "undelivered").slice(0, 300) : null,
    utc(),
    providerRef,
  ]);
  return r.affectedRows > 0;
}

/** Webhook secret check (constant time). */
export function webhookSecretOk(given: unknown): boolean {
  const secret = process.env.SMS_WEBHOOK_SECRET || "";
  if (!secret) return false;
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** What staff see per reply: e-mail / SMS outcome. */
export async function deliveriesOf(caseId: number): Promise<Array<{ eventId: number | null; channel: Channel; status: string; error: string | null }>> {
  const r = await rows<any>("SELECT event_id, channel, status, error FROM ParentCaseDelivery WHERE case_id = ? ORDER BY delivery_id", [caseId]);
  return r.map((d) => ({ eventId: d.event_id === null ? null : Number(d.event_id), channel: d.channel, status: d.status, error: d.error ?? null }));
}
