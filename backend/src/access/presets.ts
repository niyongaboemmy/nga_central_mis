import type { Depth, ScopeType } from "../vendor/nga-access";
import { SATELLITE_PRESET_CAPS } from "./presetsSatellite";

/**
 * Seeded role presets and default auto-assignment rules
 * (ACCESS_LEVELS_RBAC_IMPLEMENTATION_PLAN.md §5.1, §10).
 *
 * Presets are a STARTING POINT: every role is editable in Access Studio.
 * Seeding is insert-only and each (preset, capability) link is applied at most
 * once (AccessPresetLink), so a link leadership removes is never re-added.
 *
 * `existingName` maps a preset onto a role that already exists. Nothing is
 * ever removed from such a role, and while the role HAS HOLDERS it only gains
 * v2-only capabilities (see V2_ONLY_CAPABILITIES in registry.ts) -- names no
 * legacy route guard and no spoke-app keyword heuristic recognises -- so
 * nobody's current access changes. A mapped role nobody holds yet
 * (HEAD_TEACHER, ADMIN, ACCOUNTANT today) receives its full preset bundle.
 *
 * Capabilities are referenced by registry name: MIS names as-is, satellite
 * capabilities as "<app>:<KEY>". A link to a capability that is not
 * registered yet is simply deferred until that app publishes its manifest.
 *
 * READ links without an explicit depth mean "detail" (legacy meaning: full).
 *
 * Delegation (services/access/delegation.ts) only lets someone grant what they
 * hold themselves, so a leadership preset must contain the roles it appoints:
 * Head Teacher ⊇ deputies, DOS, HOD, grade coordinator, discipline lead,
 * counsellor, insights viewer, communications officer; Deputy Head (Academics)
 * ⊇ DOS, HOD. accessPhase2Engine.test.ts checks these chains.
 */

export type PresetCap = string | [string, Depth];

export interface PresetDef {
  key: string;
  name: string;
  existingName?: string;
  description: string;
  category:
    | "Platform"
    | "Leadership"
    | "Teaching"
    | "Operations"
    | "Welfare"
    | "Learner"
    | "Family";
  scopes: ScopeType[];
  maxHolders?: number;
  platformOnly?: boolean;
  caps: PresetCap[];
}

// AI_USE (AI tools outside an assessment, plan AI_USAGE_CONTROL_PLAN.md §3.2) goes to
// teaching, academic leadership, administration, mentors and counsellors; students,
// parents and support roles have none. AI_POLICY_MANAGE is the platform owner's alone.
// Migration 121 seeds the same links for roles that already have holders.

const ACCESS_ADMIN: PresetCap[] = [
  "ACCESS_STUDIO_VIEW",
  "ACCESS_GRANTS_MANAGE",
  "VIEW_LEADERSHIP_STRUCTURE",
];

// Tenant management (MULTI_TENANCY_TENANT_MANAGEMENT_PLAN.md §4): platform staff of the
// primary tenant. PLATFORM_* caps are dropped by the compiler outside the primary tenant.
const PLATFORM_VIEW: PresetCap[] = [["PLATFORM_TENANTS_VIEW", "detail"]];

// Student side projects (STUDENT_PROJECTS_IMPLEMENTATION_PLAN.md §4.3). Migration 128 seeds the
// same links for roles that already have holders.
const SIDE_PROJECTS_REVIEWER: PresetCap[] = [["SIDE_PROJECTS_VIEW", "detail"], "SIDE_PROJECTS_REVIEW", "SIDE_PROJECTS_CLASSIFY", "SIDE_PROJECTS_AI_SETUP"];
const SIDE_PROJECTS_FULL: PresetCap[] = [...SIDE_PROJECTS_REVIEWER, "SIDE_PROJECTS_MANAGE_ANY"];

// Parent Help Desk (PARENT_HELP_DESK_PLAN.md §5.4, decision D1): admins by default. Migration 151
// seeds the same links for roles that already exist.
const PARENT_DESK_WORK: PresetCap[] = [["PARENT_DESK_VIEW", "detail"], "PARENT_DESK_RESPOND", "PARENT_DESK_ASSIGN"];
const PARENT_DESK_ADMIN: PresetCap[] = [...PARENT_DESK_WORK, "PARENT_DESK_MANAGE"];

const MIS_PRESETS: PresetDef[] = [
  {
    key: "platform_owner",
    name: "Platform Owner",
    existingName: "SUPER_ADMIN",
    description: "Runs the platform. No default access to marks, discipline or welfare content.",
    category: "Platform",
    scopes: ["PLATFORM"],
    maxHolders: 2,
    platformOnly: true,
    caps: [...PARENT_DESK_ADMIN, "PARENT_DESK_SAFETY", ["PLATFORM_PARENT_DESK_VIEW", "detail"], "PLATFORM_PARENT_DESK_MANAGE", ...SIDE_PROJECTS_FULL, "AI_USE", "AI_POLICY_MANAGE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "AI_PROVIDERS_MANAGE", "STAFF_COVER_MANAGE", ["EARLY_WARNING_VIEW", "detail"], "SAFEGUARDING_MANAGE", "OFFICE_HOURS_MANAGE_ANY", ["OFFICE_HOURS_VIEW", "detail"], "OFFICE_HOURS_CONFIGURE", "DESKTOP_TOOLS_CONFIGURE", "TOOLS_TRANSLATIONS_MANAGE", ["USAGE_INSIGHTS_VIEW", "summary"], 
      ...ACCESS_ADMIN,
      "ACCESS_ROLES_MANAGE",
      "ACCESS_RULES_MANAGE",
      "ACCESS_GRANTS_RESTRICTED",
      "ACCESS_PREVIEW_AS",
      "LOGIN_AS_USER",
      "ACCESS_AUDIT_VIEW",
      "MANAGE_DEPARTMENTS",
      "ANALYTICS_VIEW",
      "ANALYTICS_LIVE_VIEW",
      "ANALYTICS_USER_VIEW",
      "ANALYTICS_LOCATION_VIEW",
      "ANALYTICS_USER_CONTROL",
      "ANALYTICS_CONFIGURE",
      ...PLATFORM_VIEW,
      "PLATFORM_APPLICATIONS_REVIEW",
      "PLATFORM_APPLICATIONS_DECIDE",
      "PLATFORM_BILLING_INVOICE",
      "PLATFORM_BILLING_CONFIRM",
      "PLATFORM_BILLING_WAIVE",
      "PLATFORM_TENANTS_LIFECYCLE",
      "PLATFORM_TENANTS_ENTITLEMENTS",
      "PLATFORM_PACKAGES_MANAGE",
      "PLATFORM_SUPPORT_ACCESS",
      ["PLATFORM_AUDIT_VIEW", "detail"],
      "SCHOOL_SETTINGS_MANAGE",
      "SCHOOL_BILLING_MANAGE",
    ],
  },
  {
    key: "platform_reviewer",
    name: "Platform Reviewer",
    description: "Reviews school applications and recommends a decision. No school data.",
    category: "Platform",
    scopes: ["PLATFORM"],
    platformOnly: true,
    caps: [...PLATFORM_VIEW, "PLATFORM_APPLICATIONS_REVIEW"],
  },
  {
    key: "platform_finance",
    name: "Platform Finance",
    description: "Issues invoices and confirms payments. No school data.",
    category: "Platform",
    scopes: ["PLATFORM"],
    platformOnly: true,
    caps: [...PLATFORM_VIEW, "PLATFORM_BILLING_INVOICE", "PLATFORM_BILLING_CONFIRM"],
  },
  {
    key: "platform_support",
    name: "Platform Support",
    description: "Sees school health and opens support sessions a school granted.",
    category: "Platform",
    scopes: ["PLATFORM"],
    platformOnly: true,
    caps: [["PLATFORM_PARENT_DESK_VIEW", "detail"], ...PLATFORM_VIEW, "PLATFORM_SUPPORT_ACCESS"],
  },
  {
    key: "school_owner",
    name: "School Owner",
    description: "The school's own super administrator: people, access, apps, branding and subscription.",
    category: "Leadership",
    scopes: ["SCHOOL"],
    maxHolders: 2,
    caps: [...PARENT_DESK_ADMIN, "PARENT_DESK_SAFETY", ...SIDE_PROJECTS_FULL, 
      ...ACCESS_ADMIN,
      "ACCESS_ROLES_MANAGE",
      "ACCESS_RULES_MANAGE",
      "ACCESS_GRANTS_RESTRICTED",
      "ACCESS_PREVIEW_AS",
      "LOGIN_AS_USER",
      "ACCESS_AUDIT_VIEW",
      "MANAGE_DEPARTMENTS",
      "SCHOOL_SETTINGS_MANAGE",
      "SCHOOL_BILLING_MANAGE",
      // Not AI_POLICY_MANAGE: the school switch stays with the platform owner preset
      // (a new school's super admin holds it through SUPER_ADMIN).
      "AI_USE",
      "OFFICE_HOURS_CONFIGURE",
      "DESKTOP_TOOLS_CONFIGURE",
      ["USAGE_INSIGHTS_VIEW", "summary"],
      "ANALYTICS_VIEW",
      "ANALYTICS_CONFIGURE",
    ],
  },
  {
    key: "head_teacher",
    name: "Head Teacher",
    existingName: "HEAD_TEACHER",
    description: "Leads the school: reads everything academic, approves and publishes.",
    category: "Leadership",
    scopes: ["SCHOOL"],
    maxHolders: 1,
    caps: [...PARENT_DESK_WORK, "PARENT_DESK_SAFETY", ...SIDE_PROJECTS_FULL, "AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "STAFF_COVER_MANAGE", ["EARLY_WARNING_VIEW", "detail"], "SAFEGUARDING_MANAGE", "OFFICE_HOURS_MANAGE_ANY", ["OFFICE_HOURS_VIEW", "detail"], "OFFICE_HOURS_CONFIGURE", "DESKTOP_TOOLS_CONFIGURE", ["USAGE_INSIGHTS_VIEW", "summary"], 
      ...ACCESS_ADMIN,
      "ACCESS_ROLES_MANAGE",
      "ACCESS_RULES_MANAGE",
      "ACCESS_GRANTS_RESTRICTED",
      "ACCESS_AUDIT_VIEW",
      "MANAGE_DEPARTMENTS",
      "VIEW_ACADEMICS",
      "VIEW_ACADEMIC_CALENDAR",
      "MANAGE_ACADEMIC_CALENDAR",
      "ASSIGN_TEACHER_SUBJECTS",
      "ASSIGN_GRADE_TO_CLASS_TEACHER",
      "MANAGE_MENTOR_ASSIGNMENTS",
      "VIEW_PROGRAM_USERS",
      "VIEW_PROGRAM_ACADEMICS",
      "VIEW_SUBJECT_DOCUMENTS",
      "VALIDATE_SCHEME_OF_WORK",
      "VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST",
      "VIEW_LESSON_PLANS",
      "VIEW_CALENDAR_SUBJECT_LESSON_PLAN",
      "VIEW_ALL_COURSES",
      ["VIEW_RESULTS", "detail"],
      ["VIEW_ATTENDANCE", "detail"],
      ["VIEW_REPORTS", "detail"],
      "EXPORT_REPORTS",
      "SUPER_ADMIN_DASHBOARD",
      "SEND_ANNOUNCEMENTS",
      ["VIEW_FINANCE", "summary"],
    ],
  },
  {
    key: "deputy_head_academics",
    name: "Deputy Head — Academics",
    description: "School-wide Director of Studies: timetable, curriculum quality, results.",
    category: "Leadership",
    scopes: ["SCHOOL"],
    maxHolders: 1,
    caps: [...SIDE_PROJECTS_REVIEWER, "AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "STAFF_COVER_MANAGE", ["EARLY_WARNING_VIEW", "detail"], "OFFICE_HOURS_MANAGE_ANY", ["OFFICE_HOURS_VIEW", "detail"], ["USAGE_INSIGHTS_VIEW", "summary"], 
      ...ACCESS_ADMIN,
      "MANAGE_DEPARTMENTS",
      "VIEW_ACADEMICS",
      "VIEW_PROGRAM_USERS",
      "VIEW_PROGRAM_ACADEMICS",
      "VIEW_SUBJECT_DOCUMENTS",
      "MANAGE_ACADEMIC_CALENDAR",
      "VIEW_ACADEMIC_CALENDAR",
      "ASSIGN_TEACHER_SUBJECTS",
      "ASSIGN_GRADE_TO_CLASS_TEACHER",
      "MANAGE_MENTOR_ASSIGNMENTS",
      "VALIDATE_SCHEME_OF_WORK",
      "VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST",
      "VIEW_LESSON_PLANS",
      "VIEW_CALENDAR_SUBJECT_LESSON_PLAN",
      "VIEW_ALL_COURSES",
      ["VIEW_RESULTS", "detail"],
      ["VIEW_ATTENDANCE", "summary"],
      ["VIEW_REPORTS", "detail"],
      "EXPORT_REPORTS",
      "SEND_ANNOUNCEMENTS",
    ],
  },
  {
    key: "director_of_studies",
    name: "Director of Studies",
    description: "Academic lead for one or more programmes.",
    category: "Leadership",
    scopes: ["PROGRAM", "SCHOOL"],
    caps: [...SIDE_PROJECTS_REVIEWER, "AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "STAFF_COVER_MANAGE", ["EARLY_WARNING_VIEW", "detail"], "OFFICE_HOURS_MANAGE_ANY", ["OFFICE_HOURS_VIEW", "detail"], ["USAGE_INSIGHTS_VIEW", "summary"], 
      ...ACCESS_ADMIN,
      "VIEW_ACADEMICS",
      "VIEW_PROGRAM_USERS",
      "VIEW_PROGRAM_ACADEMICS",
      "VIEW_SUBJECT_DOCUMENTS",
      "MANAGE_ACADEMIC_CALENDAR",
      "VIEW_ACADEMIC_CALENDAR",
      "ASSIGN_TEACHER_SUBJECTS",
      "ASSIGN_GRADE_TO_CLASS_TEACHER",
      "MANAGE_MENTOR_ASSIGNMENTS",
      "VALIDATE_SCHEME_OF_WORK",
      "VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST",
      "VIEW_LESSON_PLANS",
      "VIEW_CALENDAR_SUBJECT_LESSON_PLAN",
      "VIEW_ALL_COURSES",
      ["VIEW_RESULTS", "detail"],
      ["VIEW_ATTENDANCE", "summary"],
      ["VIEW_REPORTS", "detail"],
      "EXPORT_REPORTS",
      "SEND_ANNOUNCEMENTS",
    ],
  },
  {
    key: "programme_coordinator",
    name: "Programme Coordinator",
    existingName: "PROGRAM_MANAGER",
    description: "Coordinates a programme; granted automatically from programme-lead assignments.",
    category: "Leadership",
    scopes: ["PROGRAM"],
    caps: [...SIDE_PROJECTS_REVIEWER, "AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", ["EARLY_WARNING_VIEW", "detail"], "OFFICE_HOURS_MANAGE_ANY", ["OFFICE_HOURS_VIEW", "detail"], ["USAGE_INSIGHTS_VIEW", "summary"], ...ACCESS_ADMIN, ["VIEW_ATTENDANCE", "summary"], ["VIEW_RESULTS", "summary"]],
  },
  {
    key: "deputy_head_discipline",
    name: "Deputy Head — Discipline",
    description: "School-wide discipline and attendance lead.",
    category: "Leadership",
    scopes: ["SCHOOL"],
    maxHolders: 1,
    caps: [["EARLY_WARNING_VIEW", "detail"], ["OFFICE_HOURS_VIEW", "detail"],
      ...ACCESS_ADMIN,
      "VIEW_PROGRAM_USERS",
      "VIEW_ACADEMIC_CALENDAR",
      ["VIEW_ATTENDANCE", "detail"],
      "SEND_ANNOUNCEMENTS",
    ],
  },
  {
    key: "discipline_lead",
    name: "Discipline Lead",
    description: "Discipline and attendance for a programme or grade.",
    category: "Leadership",
    scopes: ["PROGRAM", "GRADE"],
    caps: ["VIEW_LEADERSHIP_STRUCTURE", "VIEW_PROGRAM_USERS", "VIEW_ACADEMIC_CALENDAR", ["VIEW_ATTENDANCE", "detail"]],
  },
  {
    key: "head_of_department",
    name: "Head of Department",
    description: "Curriculum quality and assessment moderation for a department's subjects.",
    category: "Leadership",
    scopes: ["DEPARTMENT"],
    caps: ["AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", 
      "VIEW_LEADERSHIP_STRUCTURE",
      "VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST",
      "VIEW_LESSON_PLANS",
      "VIEW_CALENDAR_SUBJECT_LESSON_PLAN",
      "VIEW_SUBJECT_DOCUMENTS",
      "VIEW_ALL_COURSES",
      ["VIEW_RESULTS", "detail"],
      ["VIEW_REPORTS", "detail"],
    ],
  },
  {
    key: "grade_coordinator",
    name: "Grade Coordinator",
    description: "Year-group lead: attendance and first-line discipline across a grade.",
    category: "Leadership",
    scopes: ["GRADE"],
    caps: ["AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", ["EARLY_WARNING_VIEW", "detail"], ["OFFICE_HOURS_VIEW", "detail"], ["USAGE_INSIGHTS_VIEW", "summary"], 
      "VIEW_LEADERSHIP_STRUCTURE",
      "VIEW_PROGRAM_USERS",
      "VIEW_ACADEMIC_CALENDAR",
      ["VIEW_ATTENDANCE", "detail"],
      ["VIEW_RESULTS", "summary"],
    ],
  },
  {
    key: "class_teacher",
    name: "Class Teacher",
    existingName: "CLASS_TEACHER",
    description: "Homeroom teacher of a class group; granted automatically from class-teacher assignments.",
    category: "Teaching",
    scopes: ["CLASS_GROUP", "GRADE"],
    // No SIDE_PROJECTS_VIEW/REVIEW (migration 135): "All projects" is for leadership and explicit
    // grants; a class teacher follows the projects they supervise under Assigned projects.
    caps: ["SIDE_PROJECTS_CLASSIFY", "SIDE_PROJECTS_AI_SETUP", "AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", ["EARLY_WARNING_VIEW", "detail"], "OFFICE_HOURS_MANAGE_OWN", ["OFFICE_HOURS_VIEW", "detail"], ["USAGE_INSIGHTS_VIEW", "summary"], "VIEW_LEADERSHIP_STRUCTURE", ["VIEW_ATTENDANCE", "detail"], ["VIEW_RESULTS", "detail"]],
  },
  {
    key: "subject_teacher",
    name: "Subject Teacher",
    description: "Teaches one subject in one class; granted automatically from subject assignments.",
    category: "Teaching",
    scopes: ["SUBJECT_CLASS"],
    caps: ["AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "OFFICE_HOURS_MANAGE_OWN",
      "ENTER_MARKS",
      "MARK_ATTENDANCE",
      ["VIEW_ATTENDANCE", "detail"],
      ["VIEW_RESULTS", "detail"],
      "VIEW_MY_STUDENTS",
      "VIEW_LESSON_PLANS",
      "MANAGE_LESSON_NOTES",
      "MANAGE_COURSE_CONTENT",
      "OVERRIDE_COURSE_PROGRESS",
      "UPLOAD_SUBJECT_DOCUMENTS",
      "VIEW_SUBJECT_DOCUMENTS",
      "SUBMIT_REPORTING",
    ],
  },
  {
    key: "mentor",
    name: "Mentor",
    description: "Mentors a list of students; granted automatically from mentor assignments.",
    category: "Welfare",
    scopes: ["MENTEES"],
    caps: ["AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "OFFICE_HOURS_MANAGE_OWN", ["VIEW_RESULTS", "detail"], ["VIEW_ATTENDANCE", "detail"]],
  },
  {
    key: "school_administrator",
    name: "School Administrator",
    existingName: "ADMIN",
    description: "Runs school operations. No marks or discipline access by default.",
    category: "Operations",
    scopes: ["SCHOOL"],
    caps: [...PARENT_DESK_ADMIN, "AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "OFFICE_HOURS_MANAGE_ANY", ["OFFICE_HOURS_VIEW", "summary"], "OFFICE_HOURS_CONFIGURE", "DESKTOP_TOOLS_CONFIGURE", "TOOLS_TRANSLATIONS_MANAGE",
      ["USAGE_INSIGHTS_VIEW", "summary"],
      ...ACCESS_ADMIN,
      "VIEW_ACADEMICS",
      "VIEW_ACADEMIC_CALENDAR",
      // Usage & Monitoring: reports, who is online, and a person's activity
      // (migration 099). Control (sign out, block) and settings stay with the
      // platform owner.
      "ANALYTICS_VIEW",
      "ANALYTICS_LIVE_VIEW",
      "ANALYTICS_USER_VIEW",
      "ANALYTICS_LOCATION_VIEW",
    ],
  },
  {
    key: "academic_insights_viewer",
    name: "Academic Insights Viewer",
    description:
      "Add-on: programme dashboards and grade/class summaries (results, attendance, discipline trends) with no individual records.",
    category: "Leadership",
    scopes: ["SCHOOL", "PROGRAM"],
    caps: [["SIDE_PROJECTS_VIEW", "summary"], ["USAGE_INSIGHTS_VIEW", "summary"], 
      ["VIEW_RESULTS", "summary"],
      ["VIEW_ATTENDANCE", "summary"],
      ["VIEW_REPORTS", "summary"],
      ["VIEW_ALL_COURSES", "summary"],
      ["VIEW_ALL_TEACHERS_SCHEME_OF_WORK_LIST", "summary"],
      ["VIEW_ACADEMICS", "summary"],
    ],
  },
  {
    key: "side_projects_lead",
    name: "Student Projects Lead",
    description: "Runs the students' side-projects programme: follows, reviews and verifies every project, imports the list.",
    category: "Leadership",
    scopes: ["SCHOOL"],
    caps: [...SIDE_PROJECTS_FULL, "VIEW_LEADERSHIP_STRUCTURE"],
  },
  {
    key: "registrar",
    name: "Registrar",
    description: "Admissions, enrolment and student/parent accounts.",
    category: "Operations",
    scopes: ["SCHOOL"],
    caps: [
      "MANAGE_USERS",
      "MANAGE_STUDENT_ENROLLMENTS",
      "ASSIGN_STUDENT_CLASS_GROUPS",
      "VIEW_ACADEMICS",
      "VIEW_LEADERSHIP_STRUCTURE",
    ],
  },
  {
    key: "bursar",
    name: "Bursar",
    existingName: "ACCOUNTANT",
    description: "Fees and finance.",
    category: "Operations",
    scopes: ["SCHOOL"],
    caps: ["MANAGE_FEES", ["VIEW_FINANCE", "detail"], "VIEW_LEADERSHIP_STRUCTURE"],
  },
  {
    key: "counsellor",
    name: "Counsellor",
    description: "Student welfare; case files are restricted and granted with justification.",
    category: "Welfare",
    scopes: ["SCHOOL", "PROGRAM"],
    caps: ["AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", ["EARLY_WARNING_VIEW", "detail"], "SAFEGUARDING_MANAGE", "VIEW_LEADERSHIP_STRUCTURE", ["VIEW_ATTENDANCE", "summary"], ["VIEW_RESULTS", "summary"]],
  },
  {
    key: "safeguarding_lead",
    name: "Safeguarding Lead",
    description: "Safeguarding and communication oversight (restricted, audited).",
    category: "Welfare",
    scopes: ["SCHOOL"],
    caps: ["PARENT_DESK_SAFETY", "SAFEGUARDING_MANAGE", "VIEW_LEADERSHIP_STRUCTURE", ["VIEW_ATTENDANCE", "summary"]],
  },
  {
    key: "communications_officer",
    name: "Communications Officer",
    description: "Announcements, feed pages and bulk communication.",
    category: "Operations",
    scopes: ["SCHOOL"],
    caps: ["SEND_ANNOUNCEMENTS", "VIEW_LEADERSHIP_STRUCTURE"],
  },
  {
    key: "it_support",
    name: "IT Support",
    description: "Accounts, systems and SSO. No academic, welfare or finance content.",
    category: "Platform",
    scopes: ["SCHOOL"],
    platformOnly: true,
    caps: [
      "MANAGE_USERS",
      "ENABLE_DISABLE_USERS",
      "MANAGE_SYSTEMS",
      "MANAGE_SSO_CLIENTS",
      "VIEW_ALL_LOGS_HISTORY",
      "ACCESS_STUDIO_VIEW",
      "ACCESS_PREVIEW_AS",
      "ACCESS_AUDIT_VIEW",
      "ANALYTICS_VIEW",
      "ANALYTICS_LIVE_VIEW",
    ],
  },
  // Personas -- baseline self-service, granted by rules at SELF / CHILDREN.
  {
    key: "teaching_staff",
    name: "Teaching Staff",
    existingName: "TEACHER",
    description: "Baseline for every teacher (own calendar, own records). Teaching power comes from Subject/Class Teacher grants.",
    category: "Teaching",
    scopes: ["SELF"],
    caps: ["AI_USE", "AI_PERSONAL_PROVIDERS", "AI_EXTERNAL_CONNECT", "OFFICE_HOURS_MANAGE_OWN", "VIEW_LEADERSHIP_STRUCTURE", "CODE_PLAYGROUND_USE", "SIDE_PROJECTS_MANAGE_OWN", ["SIDE_PROJECTS_ASSIGNED", "detail"], "SIDE_PROJECTS_CLASSIFY", "SIDE_PROJECTS_AI_SETUP"],
  },
  {
    key: "support_staff",
    name: "Staff Member",
    existingName: "STAFF",
    description: "Baseline for non-teaching staff.",
    category: "Operations",
    scopes: ["SELF"],
    caps: ["VIEW_LEADERSHIP_STRUCTURE", "CODE_PLAYGROUND_USE", "SIDE_PROJECTS_MANAGE_OWN", ["SIDE_PROJECTS_ASSIGNED", "detail"], "SIDE_PROJECTS_CLASSIFY", "SIDE_PROJECTS_AI_SETUP"],
  },
  {
    key: "student",
    name: "Student",
    existingName: "STUDENT",
    description: "Learner self-service.",
    category: "Learner",
    scopes: ["SELF"],
    caps: ["SIDE_PROJECTS_MANAGE_OWN", ["OFFICE_HOURS_VIEW_SELF", "detail"], "SUBMIT_MENTEE_CHECKIN", "CODE_PLAYGROUND_USE"],
  },
  {
    key: "parent",
    name: "Parent",
    existingName: "PARENT",
    description: "Parent/guardian: their children's records.",
    category: "Family",
    scopes: ["CHILDREN", "SELF"],
    caps: [["OFFICE_HOURS_VIEW_SELF", "detail"], "CODE_PLAYGROUND_USE", "SIDE_PROJECTS_MANAGE_OWN", "SIDE_PROJECTS_AI_SETUP"],
  },
];

const DEPTH_RANK: Record<string, number> = { summary: 1, detail: 2, sensitive: 3 };

/**
 * One entry per capability, keeping the deepest: presets are assembled from
 * shared blocks, so e.g. the Head Teacher lists attendance at "summary"
 * (insights) and at "detail" (discipline lead). A plain entry means "detail".
 */
export function mergePresetCaps(caps: PresetCap[]): PresetCap[] {
  const byName = new Map<string, PresetCap>();
  for (const c of caps) {
    const name = Array.isArray(c) ? c[0] : c;
    const rank = Array.isArray(c) ? DEPTH_RANK[c[1]] : DEPTH_RANK.detail;
    const prev = byName.get(name);
    const prevRank = prev === undefined ? 0 : Array.isArray(prev) ? DEPTH_RANK[prev[1]] : DEPTH_RANK.detail;
    if (prev === undefined || rank > prevRank) byName.set(name, c);
  }
  return [...byName.values()];
}

/** MIS presets plus their capabilities in the other apps (presetsSatellite.ts). */
export const PRESETS: PresetDef[] = MIS_PRESETS.map((p) => ({
  ...p,
  caps: mergePresetCaps([...p.caps, ...(SATELLITE_PRESET_CAPS[p.key] ?? [])]),
}));

export interface RuleDef {
  key: string;
  name: string;
  trigger: "PERSONA" | "CLASS_TEACHER" | "SUBJECT_TEACHER" | "PROGRAM_LEAD" | "MENTOR" | "PARENT";
  filter?: { user_type?: string };
  preset: string;
}

export const DEFAULT_RULES: RuleDef[] = [
  { key: "persona_student", name: "Students get the Student baseline", trigger: "PERSONA", filter: { user_type: "STUDENT" }, preset: "student" },
  { key: "persona_parent", name: "Parents get the Parent baseline", trigger: "PERSONA", filter: { user_type: "PARENT" }, preset: "parent" },
  { key: "persona_teacher", name: "Teachers get the Teaching Staff baseline", trigger: "PERSONA", filter: { user_type: "TEACHER" }, preset: "teaching_staff" },
  { key: "persona_staff", name: "Staff get the Staff Member baseline", trigger: "PERSONA", filter: { user_type: "STAFF" }, preset: "support_staff" },
  { key: "persona_admin", name: "Administrators get the Staff Member baseline", trigger: "PERSONA", filter: { user_type: "ADMIN" }, preset: "support_staff" },
  { key: "parent_children", name: "Parents see their children", trigger: "PARENT", preset: "parent" },
  { key: "class_teacher", name: "Class teachers lead their class", trigger: "CLASS_TEACHER", preset: "class_teacher" },
  { key: "subject_teacher", name: "Subject teachers teach their subject in their class", trigger: "SUBJECT_TEACHER", preset: "subject_teacher" },
  { key: "programme_lead", name: "Programme leads coordinate their programme", trigger: "PROGRAM_LEAD", preset: "programme_coordinator" },
  { key: "mentor", name: "Mentors follow their mentees", trigger: "MENTOR", preset: "mentor" },
];

/** Legacy UserRole -> grant scope during the one-off backfill (§11 Phase 1). */
export const LEGACY_ROLE_BACKFILL: Record<string, ScopeType | "RULE"> = {
  platform_owner: "PLATFORM",
  head_teacher: "SCHOOL",
  school_administrator: "SCHOOL",
  bursar: "SCHOOL",
  // Scoped roles come from their placements through the rules; a holder with
  // no placement is reported, never widened to the whole school.
  class_teacher: "RULE",
  programme_coordinator: "RULE",
  // Personas come from UserProfile.user_type through the persona rules.
  teaching_staff: "RULE",
  support_staff: "RULE",
  student: "RULE",
  parent: "RULE",
};
