/**
 * Saved replies for the staff inbox. A school's own list (ParentDeskTemplate, managed with
 * PARENT_DESK_MANAGE) plus a few built-in ones every school starts with. Placeholders
 * {parent}, {children}, {reference} and {school} are filled in by the inbox on insert.
 */
import { ParentDeskError } from "./validate";
import { exec, rows, utc } from "./store";

export interface Template {
  id: number | string;
  title: string;
  body: string;
  builtIn: boolean;
}

export const MAX_TEMPLATES = 40;
const TITLE_MAX = 80;
const BODY_MAX = 2000;

/** Built-in replies (ids "b-…"): useful on day one, before a school writes its own. */
export const BUILT_IN: Template[] = [
  {
    id: "b-received",
    title: "We are looking into it",
    body: "Dear {parent},\n\nThank you for writing to us. We have received your concern ({reference}) and are looking into it with the staff concerned. We will get back to you soon.\n\nKind regards,\n{school}",
    builtIn: true,
  },
  {
    id: "b-more-info",
    title: "Ask for more details",
    body: "Dear {parent},\n\nThank you for your message about {children}. To help us look into it, could you tell us a little more: when it happened, and who was involved?\n\nKind regards,\n{school}",
    builtIn: true,
  },
  {
    id: "b-meeting",
    title: "Invite to a meeting",
    body: "Dear {parent},\n\nWe would like to talk with you about {children}. Please let us know a day and time this week that suits you, or call the school office.\n\nKind regards,\n{school}",
    builtIn: true,
  },
  {
    id: "b-resolved",
    title: "Resolved",
    body: "Dear {parent},\n\nWe have dealt with your concern ({reference}). If anything is still not right, reply to this message and we will reopen it.\n\nThank you for helping us look after {children}.\n{school}",
    builtIn: true,
  },
];

const clean = (v: unknown, max: number, field: string) => {
  const s = String(v ?? "").replace(/\r\n/g, "\n").trim();
  if (s.length < 2) throw new ParentDeskError(400, "VALIDATION", "Too short.", { [field]: "Too short." });
  if (s.length > max) throw new ParentDeskError(400, "VALIDATION", `At most ${max} characters.`, { [field]: `At most ${max} characters.` });
  return s;
};

export async function listTemplates(tid: number): Promise<Template[]> {
  const own = await rows<any>("SELECT template_id, title, body FROM ParentDeskTemplate WHERE tenant_id = ? ORDER BY position, template_id", [tid]);
  return [...own.map((t) => ({ id: Number(t.template_id), title: String(t.title), body: String(t.body), builtIn: false })), ...BUILT_IN];
}

export async function createTemplate(tid: number, userId: number, body: any): Promise<Template[]> {
  const [{ n }] = await rows<any>("SELECT COUNT(*) AS n FROM ParentDeskTemplate WHERE tenant_id = ?", [tid]);
  if (Number(n) >= MAX_TEMPLATES) throw new ParentDeskError(400, "VALIDATION", `At most ${MAX_TEMPLATES} saved replies.`);
  await exec("INSERT INTO ParentDeskTemplate (tenant_id, title, body, position, created_by, updated_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)", [
    tid,
    clean(body.title, TITLE_MAX, "title"),
    clean(body.body, BODY_MAX, "body"),
    Number(n),
    userId,
    userId,
    utc(),
    utc(),
  ]);
  return listTemplates(tid);
}

export async function updateTemplate(tid: number, userId: number, id: number, body: any): Promise<Template[]> {
  const r = await exec("UPDATE ParentDeskTemplate SET title = ?, body = ?, updated_by = ?, updated_at = ? WHERE template_id = ? AND tenant_id = ?", [
    clean(body.title, TITLE_MAX, "title"),
    clean(body.body, BODY_MAX, "body"),
    userId,
    utc(),
    id,
    tid,
  ]);
  if (!r.affectedRows) throw new ParentDeskError(404, "NOT_FOUND", "That saved reply no longer exists.");
  return listTemplates(tid);
}

export async function deleteTemplate(tid: number, id: number): Promise<Template[]> {
  await exec("DELETE FROM ParentDeskTemplate WHERE template_id = ? AND tenant_id = ?", [id, tid]);
  return listTemplates(tid);
}
