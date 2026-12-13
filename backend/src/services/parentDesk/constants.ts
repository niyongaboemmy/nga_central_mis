/**
 * Parent Help Desk vocabulary (PARENT_HELP_DESK_PLAN.md §1.2, §4). The frontend mirrors
 * these in frontend/src/api/parentDesk.ts -- keep the two lists in step.
 */

export const CAPS = {
  view: "PARENT_DESK_VIEW",
  respond: "PARENT_DESK_RESPOND",
  assign: "PARENT_DESK_ASSIGN",
  manage: "PARENT_DESK_MANAGE",
  safety: "PARENT_DESK_SAFETY",
  platformView: "PLATFORM_PARENT_DESK_VIEW",
  platformManage: "PLATFORM_PARENT_DESK_MANAGE",
} as const;

export type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type Route = "SCHOOL" | "AMASHURI";

export interface CategoryDef {
  key: string;
  label: string;
  priority: Priority;
  route: Route;
  /** Only holders of PARENT_DESK_SAFETY see these cases. */
  safety?: boolean;
}

export const CATEGORIES: CategoryDef[] = [
  { key: "teaching", label: "Teaching & learning", priority: "NORMAL", route: "SCHOOL" },
  { key: "marks", label: "Marks, reports & exams", priority: "NORMAL", route: "SCHOOL" },
  { key: "fees", label: "Fees & payments", priority: "NORMAL", route: "SCHOOL" },
  { key: "discipline", label: "Discipline & behaviour", priority: "NORMAL", route: "SCHOOL" },
  { key: "safety", label: "Child safety & wellbeing", priority: "URGENT", route: "SCHOOL", safety: true },
  { key: "staff", label: "Staff conduct", priority: "HIGH", route: "SCHOOL" },
  { key: "facilities", label: "Transport, meals & facilities", priority: "LOW", route: "SCHOOL" },
  { key: "communication", label: "Communication with the program", priority: "NORMAL", route: "SCHOOL" },
  { key: "app", label: "Amashuri app & sign-in", priority: "NORMAL", route: "AMASHURI" },
  { key: "other", label: "Something else", priority: "NORMAL", route: "SCHOOL" },
];
export const categoryOf = (key: string): CategoryDef | undefined => CATEGORIES.find((c) => c.key === key);

export const STATUSES = ["RECEIVED", "UNDER_REVIEW", "IN_PROGRESS", "AWAITING_PARENT", "RESOLVED", "CLOSED", "REJECTED"] as const;
export type CaseStatus = (typeof STATUSES)[number];
export const OPEN_STATUSES: CaseStatus[] = ["RECEIVED", "UNDER_REVIEW", "IN_PROGRESS", "AWAITING_PARENT"];

/** Words the parent sees (tracking page, e-mails). */
export const PARENT_STATUS_LABEL: Record<CaseStatus, string> = {
  RECEIVED: "Received",
  UNDER_REVIEW: "Under review",
  IN_PROGRESS: "In progress",
  AWAITING_PARENT: "Awaiting your reply",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
  REJECTED: "Closed",
};

export const RELATIONSHIPS = ["MOTHER", "FATHER", "GUARDIAN", "OTHER"] as const;
export const CONTACT_PREFS = ["CALL", "WHATSAPP", "EMAIL", "SMS"] as const;
export const LANGUAGES = ["rw", "en", "fr"] as const;
/** What a parent may choose today: every parent text exists in these two ("fr" is older cases only). */
export const PARENT_LANGUAGES = ["rw", "en"] as const;

/** Field limits, shared with the form (§3). */
export const LIMITS = {
  nameMin: 3,
  nameMax: 120,
  subjectMin: 5,
  subjectMax: 120,
  descriptionMin: 20,
  descriptionMax: 100_000,
  /** "What would help?" is optional; when given, at least this long. */
  solutionMin: 5,
  solutionMax: 5_000,
  /** Several concerns in one submission share the parent and children (owner 2026-12-13). */
  maxConcerns: 5,
  /** Concerns x schools: every pair is its own case. */
  maxCases: 15,
  studentNameMin: 3,
  studentNameMax: 80,
  maxStudents: 8,
  maxSchools: 5,
  replyMax: 2000,
  noteMax: 2000,
  resolutionMax: 500,
} as const;

/** First-response targets (hours). Urgent is fixed; schools may change the default. */
export const URGENT_RESPONSE_HOURS = 4;
export const DEFAULT_RESPONSE_HOURS = 48;
/** A resolved case closes by itself after this many days unless the parent reopens it. */
export const AUTO_CLOSE_DAYS = 14;
/** Overdue cases escalate to Amashuri this many hours after the target. */
export const AUTO_ESCALATE_AFTER_HOURS = 24;
/** Closed cases are anonymised after this many days (about 24 months). */
export const ANONYMISE_AFTER_DAYS = 730;
/** Tracking: wrong codes before the submission locks for TRACK_LOCK_MINUTES. */
export const TRACK_MAX_ATTEMPTS = 10;
export const TRACK_LOCK_MINUTES = 30;
