import api, { API_BASE_URL } from "../services/api";
import { onboardingApi } from "./tenantMgmt";

/**
 * Parent Help Desk (PARENT_HELP_DESK_PLAN.md; backend routes/parentDesk.ts).
 *
 *  - publicDesk: amashuri.com/parents, no account (onboardingApi: same base URL, no MIS token)
 *  - schoolDesk: a school's inbox, /school/parent-desk (PARENT_DESK_* permissions)
 *  - platformDesk: Amashuri's console, /platform/parent-desk (PLATFORM_PARENT_DESK_*)
 */

export type CaseStatus = "RECEIVED" | "UNDER_REVIEW" | "IN_PROGRESS" | "AWAITING_PARENT" | "RESOLVED" | "CLOSED" | "REJECTED";
export type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type Relationship = "MOTHER" | "FATHER" | "GUARDIAN" | "OTHER";
export type ContactPref = "CALL" | "WHATSAPP" | "EMAIL" | "SMS";

export interface DeskSchool {
  slug: string;
  name: string;
  district: string | null;
  logoUrl: string | null;
  introText: string | null;
}

export interface DeskCategory {
  key: string;
  label: string;
  urgent: boolean;
  handledBy: "SCHOOL" | "AMASHURI";
}

export interface DeskLimits {
  nameMin: number;
  nameMax: number;
  subjectMin: number;
  subjectMax: number;
  descriptionMin: number;
  descriptionMax: number;
  solutionMin?: number;
  solutionMax?: number;
  studentNameMin: number;
  studentNameMax: number;
  maxStudents: number;
  maxSchools: number;
  maxConcerns?: number;
  replyMax: number;
  noteMax: number;
  resolutionMax: number;
}

export interface DeskConfig {
  captcha: { provider: "turnstile" | "hcaptcha" | null; siteKey: string | null };
  limits: DeskLimits;
  categories: DeskCategory[];
  relationships: Relationship[];
  contactPrefs: ContactPref[];
  smsAvailable: boolean;
}

export interface SubmissionBody {
  schools: string[];
  parentName: string;
  relationship: Relationship | "";
  phoneCountry: string;
  phone: string;
  email: string;
  contactPref: ContactPref;
  /** The language the parent used on the form: every e-mail follows it. */
  language: "rw" | "en";
  students: Array<{ name: string; school: string; gradeId?: number | null }>;
  category: string;
  subject: string;
  description: string;
  /** Optional: what the parent thinks would solve it. */
  proposedSolution?: string;
  /** More concerns sent at once; they share the parent and the children above. */
  moreConcerns?: ConcernBody[];
  consent: boolean;
  captchaToken?: string;
  website?: string;
}

export interface ConcernBody {
  category: string;
  subject: string;
  description: string;
  proposedSolution?: string;
}

export interface DeskGrade {
  id: number;
  label: string;
  program: string;
}

export interface TrackResult {
  cases: ParentCaseView[];
  /** Keeps this browser signed in to these cases for 30 days. */
  pass?: string;
}

export type ParentAuth = { pass: string } | { reference: string; accessCode: string };

export interface SubmittedCase {
  reference: string;
  subject?: string;
  /** Each child's grade, in the order of `students` (null when not picked). */
  grades?: Array<string | null>;
  school: { slug: string; name: string };
  students: string[];
  priority: Priority;
  dueAt: string;
  handledBy: "SCHOOL" | "AMASHURI";
}

export interface Submitted {
  accessCode: string;
  pass?: string;
  /** Whether the confirmation e-mail went out (absent from older servers). */
  receipt?: { emailed: boolean; to: string };
  cases: SubmittedCase[];
}

export interface ParentCaseView {
  reference: string;
  school: { name: string; logoUrl: string | null };
  handledBy: "SCHOOL" | "AMASHURI";
  category: string;
  categoryKey?: string;
  subject: string;
  /** What the parent wrote, and the children named on this case. */
  description?: string;
  proposedSolution?: string | null;
  students?: string[];
  grades?: Array<string | null>;
  urgent?: boolean;
  status: CaseStatus;
  statusLabel: string;
  createdAt: string;
  dueAt: string | null;
  answered: boolean;
  resolution: string | null;
  canReply: boolean;
  reopenUntil: string | null;
  events: Array<{ id: number; kind: string; at: string; by: string; status: string | null; statusCode?: string | null; actor?: string; text: string | null }>;
}

/** An API failure with the backend's code and per-field messages. */
export class DeskError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

const unwrap = async <T>(p: Promise<{ data: { data: T } }>): Promise<T> => {
  try {
    return (await p).data.data;
  } catch (e: any) {
    const r = e?.response;
    if (!r) throw new DeskError("You seem to be offline. Check your connection and try again.", "NETWORK", 0);
    throw new DeskError(r.data?.message || "Something went wrong. Please try again.", r.data?.code || "ERROR", r.status, r.data?.fields || {});
  }
};

export const publicDesk = {
  schools: () => unwrap<DeskSchool[]>(onboardingApi.get("/parent-desk/schools")),
  config: () => unwrap<DeskConfig>(onboardingApi.get("/parent-desk/config")),
  grades: (slug: string) => unwrap<DeskGrade[]>(onboardingApi.get(`/parent-desk/schools/${encodeURIComponent(slug)}/grades`)),
  submit: (body: SubmissionBody) => unwrap<Submitted>(onboardingApi.post("/parent-desk/cases", body)),
  track: (reference: string, accessCode: string) => unwrap<TrackResult>(onboardingApi.post("/parent-desk/track", { reference, accessCode })),
  /** One-tap link from an e-mail (#k=...). */
  open: (key: string) => unwrap<TrackResult & { focus: string | null }>(onboardingApi.post("/parent-desk/track/open", { key })),
  /** A remembered browser (30-day pass). */
  byPass: (pass: string) => unwrap<TrackResult>(onboardingApi.post("/parent-desk/track/pass", { pass })),
  reply: (auth: ParentAuth, caseReference: string, text: string) =>
    unwrap<TrackResult>(onboardingApi.post("/parent-desk/track/reply", { ...auth, caseReference, text })),
  resendCode: (reference: string, email: string) => unwrap<{ sent: boolean }>(onboardingApi.post("/parent-desk/track/resend-code", { reference, email })),
  link: (token: string) => unwrap<{ reference: string }>(onboardingApi.get(`/parent-desk/link/${encodeURIComponent(token)}`)),
};

// ---------------------------------------------------------------------------
// Staff (school inbox and platform console share the shapes)
// ---------------------------------------------------------------------------

export interface DeskCaps {
  view: boolean;
  respond: boolean;
  assign: boolean;
  manage: boolean;
  safety: boolean;
  platformView: boolean;
  platformManage: boolean;
}

export interface CaseRowView {
  id: number;
  reference: string;
  status: CaseStatus;
  priority: Priority;
  category: string;
  categoryLabel: string;
  safety: boolean;
  route: "SCHOOL" | "AMASHURI";
  subject: string;
  /** First 160 characters of the message (list preview). */
  snippet?: string;
  parentName: string;
  contactPref: ContactPref;
  students: string[];
  assignee: { id: number; name: string } | null;
  mine: boolean;
  createdAt: string;
  updatedAt: string;
  dueAt: string | null;
  firstResponseAt: string | null;
  overdue: boolean;
  escalated: boolean;
  school?: { tid: number | null; name: string };
  linked?: boolean;
}

export type CaseAction = "reply" | "note" | "status" | "assign" | "triage" | "escalate" | "reject" | "match" | "returnToSchool";

export interface CaseEventView {
  id: number;
  kind: string;
  at: string;
  from: CaseStatus | null;
  to: CaseStatus | null;
  text: string | null;
  visibleToParent: boolean;
  by: string;
  byKind: "PARENT" | "STAFF" | "PLATFORM" | "SYSTEM";
  delivery: Array<{ channel: "EMAIL" | "SMS"; status: string; error: string | null }> | null;
}

export interface CaseDetailView extends Omit<CaseRowView, "students"> {
  schoolName: string;
  description: string;
  proposedSolution: string | null;
  relationship: Relationship;
  phone: string | null;
  phoneCountry: string | null;
  email: string | null;
  language: string;
  resolution: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  escalatedAt: string | null;
  anonymised: boolean;
  students: Array<{ position: number; name: string; grade?: string | null; match: { id: number; name: string } | null }>;
  events: CaseEventView[];
  deliveryProblem: boolean;
  siblings: Array<{ id: number; reference: string; status: CaseStatus; tid: number | null; subject?: string }>;
  can: Record<CaseAction, boolean>;
  nextStatuses: CaseStatus[];
  replyStatuses: CaseStatus[];
  statusLabels: Record<CaseStatus, string>;
  delivery?: { email: boolean; sms: boolean | null };
}

export interface DeskSummary {
  open: number;
  new: number;
  urgent: number;
  overdue: number;
  awaitingParent: number;
  mine: number;
  resolved30d: number;
  medianFirstResponseHours: number | null;
  restricted: number;
  access: DeskCaps;
}

export interface DeskOverview {
  open: number;
  urgent: number;
  overdue: number;
  escalated: number;
  week: number;
  medianFirstResponseHours: number | null;
  bySchool: Array<{ tid: number | null; name: string; open: number; overdue: number; urgent: number; total: number }>;
  days: Array<{ day: string; received: number; resolved: number }>;
}

export interface CaseFilter {
  status?: string;
  priority?: string;
  category?: string;
  assignee?: string;
  overdue?: string;
  escalated?: string;
  q?: string;
  tid?: string;
  /** priority (default), newest, oldest, due, updated */
  sort?: string;
}

/** A saved reply. Built-in ones (string ids) come with every school and cannot be changed. */
export interface DeskTemplate {
  id: number | string;
  title: string;
  body: string;
  builtIn: boolean;
}

/** What the live stream says: only ids and kinds, the client refetches what it may see. */
export type DeskLiveMessage =
  | { type: "hello" }
  | { type: "case"; id: number; tid: number | null; kind: string; actorKind: string; actorUserId: number | null; at: string }
  | { type: "presence"; id: number; viewers: Array<{ userId: number; name: string; typing: boolean }> };

export interface DeskSettings {
  enabled: boolean;
  firstResponseHours: number;
  introText: string | null;
  smsEnabled: boolean;
  smsMonthlyCap: number;
  /** the platform has an SMS provider (SMS_API_URL/KEY) */
  smsAvailable: boolean;
  slug: string | null;
}

/** The body each action takes (backend services/parentDesk/cases.ts). */
export type ActionBody =
  | { action: "reply"; text: string; status?: CaseStatus }
  | { action: "note"; text: string }
  | { action: "status"; status: CaseStatus; reason?: string }
  | { action: "assign"; userId: number | null }
  | { action: "triage"; priority?: Priority; category?: string }
  | { action: "escalate"; reason: string }
  | { action: "reject"; reason: string; kind: "SPAM" | "OUT_OF_SCOPE" | "DUPLICATE" }
  | { action: "match"; position: number; userId: number | null }
  | { action: "return"; reason: string };

const deskOf = (base: string) => ({
  liveTicket: async () => (await unwrap<{ ticket: string }>(api.post(`${base}/live/ticket`))).ticket,
  streamUrl: (ticket: string) => `${API_BASE_URL}${base}/live?ticket=${encodeURIComponent(ticket)}`,
  presence: (id: number, body: { typing?: boolean; leave?: boolean }) => unwrap<null>(api.post(`${base}/cases/${id}/presence`, body)),
  templates: () => unwrap<DeskTemplate[]>(api.get(`${base}/templates`)),
  cases: (f: CaseFilter = {}) => unwrap<{ cases: CaseRowView[]; restricted: number }>(api.get(`${base}/cases`, { params: f })),
  detail: (id: number) => unwrap<CaseDetailView>(api.get(`${base}/cases/${id}`)),
  act: ({ action, ...body }: ActionBody, id: number) => unwrap<CaseDetailView>(api.post(`${base}/cases/${id}/${action}`, body)),
  exportUrl: (f: CaseFilter = {}) => `${base}/export.csv?${new URLSearchParams(f as Record<string, string>).toString()}`,
  /** Downloads the CSV through the authenticated client. */
  exportCsv: async (f: CaseFilter = {}) => {
    const r = await api.get(`${base}/export.csv`, { params: f, responseType: "blob" });
    const url = URL.createObjectURL(r.data as Blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `parent-cases-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
});

export const schoolDesk = {
  ...deskOf("/school/parent-desk"),
  summary: () => unwrap<DeskSummary>(api.get("/school/parent-desk/summary")),
  staff: (q = "") => unwrap<Array<{ id: number; name: string; email: string | null }>>(api.get("/school/parent-desk/staff", { params: { q } })),
  suggestions: (id: number, position: number) =>
    unwrap<Array<{ id: number; name: string; exact: boolean }>>(api.get(`/school/parent-desk/cases/${id}/students/${position}/suggestions`)),
  settings: () => unwrap<DeskSettings>(api.get("/school/parent-desk/settings")),
  saveSettings: (s: Partial<DeskSettings>) => unwrap<DeskSettings>(api.put("/school/parent-desk/settings", s)),
  createTemplate: (t: { title: string; body: string }) => unwrap<DeskTemplate[]>(api.post("/school/parent-desk/templates", t)),
  updateTemplate: (id: number, t: { title: string; body: string }) => unwrap<DeskTemplate[]>(api.put(`/school/parent-desk/templates/${id}`, t)),
  deleteTemplate: (id: number) => unwrap<DeskTemplate[]>(api.delete(`/school/parent-desk/templates/${id}`)),
};

export const platformDesk = {
  ...deskOf("/platform/parent-desk"),
  overview: () => unwrap<DeskOverview>(api.get("/platform/parent-desk/overview")),
};

export type DeskApi = typeof schoolDesk | typeof platformDesk;

/** Words staff see for a status. */
export const STAFF_STATUS: Record<CaseStatus, string> = {
  RECEIVED: "New",
  UNDER_REVIEW: "Under review",
  IN_PROGRESS: "In progress",
  AWAITING_PARENT: "Waiting for parent",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
  REJECTED: "Rejected",
};
