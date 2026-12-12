/**
 * Staff notices (PARENT_HELP_DESK_PLAN.md §6.1-6.2). Every notice is a Notification row in
 * the recipient's school (MIS bell; NGA Desktop raises it as an OS notification through its
 * bell watcher) plus a Web Push to their browsers (services/reminders/pushNotice.ts).
 * Urgent ones are also e-mailed. Recipients are permission holders (decision D1).
 * Never throws: a notice must not fail the action that caused it.
 */
import { sql } from "drizzle-orm";
import { PRIMARY_TENANT_ID, runWithTenant, primaryTenantCtx } from "../../vendor/nga-tenancy";
import { getTenant } from "../../tenancy/registry";
import { db } from "../../db";
import { notifyUsers } from "../../utils/notifications";
import { notifyPlatformStaff, platformStaffWith, sendMail } from "../tenantMgmt/notify";
import { pushNotice } from "../reminders/pushNotice";
import logger from "../../utils/logger";
import { CAPS, categoryOf } from "./constants";
import { CaseRow } from "./store";
import { holdersOfCap } from "./schoolSide";

const isSafety = (c: CaseRow) => !!categoryOf(c.category)?.safety;
export const schoolLink = (c: CaseRow) => `/parent-desk?case=${c.case_id}`;
export const platformLink = (c: CaseRow) => `/platform/parent-desk?case=${c.case_id}`;

/** Who in the school hears about this case: VIEW holders (SAFETY holders for child-safety cases) + the assignee. */
export async function schoolRecipients(c: CaseRow): Promise<number[]> {
  const ids = new Set<number>(await holdersOfCap(isSafety(c) ? CAPS.safety : CAPS.view));
  if (c.assignee_user_id) ids.add(c.assignee_user_id);
  return [...ids];
}

async function emailUsers(ids: number[], subject: string, body: string, link: string) {
  if (!ids.length) return;
  try {
    const r: any = await db.execute(sql`SELECT email FROM User WHERE user_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) AND email IS NOT NULL`);
    const list = (Array.isArray(r) && Array.isArray(r[0]) ? r[0] : r) as any[];
    for (const u of list) await sendMail(String(u.email), subject, body, link, "Open the case");
  } catch (err) {
    logger.warn("[parentDesk] staff e-mail failed", { err });
  }
}

export interface Notice {
  title: string;
  body?: string;
  urgent?: boolean;
  /** Also e-mail (urgent cases, escalations). */
  email?: boolean;
  /** Only these users (e.g. the assignee) instead of every holder. */
  only?: number[];
  /** Leave these users out (the person who did the action). */
  except?: number | null;
}

/** Tell the school's team. Runs inside the case's school. */
export async function notifySchool(c: CaseRow, n: Notice): Promise<number> {
  if (!c.tenant_id) return 0;
  try {
    const tenant = await getTenant(c.tenant_id);
    if (!tenant) return 0;
    return await runWithTenant(tenant, async () => {
      const ids = (n.only ?? (await schoolRecipients(c))).filter((i) => i !== n.except);
      if (!ids.length) {
        logger.warn("[parentDesk] nobody in the school holds the desk permissions", { caseId: c.case_id, tid: c.tenant_id });
        return 0;
      }
      const link = schoolLink(c);
      await notifyUsers(ids, { kind: "parent_case", title: n.title, body: n.body, link, subjectType: "parent_case", subjectId: c.case_id });
      await pushNotice(ids, { title: n.title, body: n.body, link, tag: `parent_case-${c.case_id}`, urgent: n.urgent });
      if (n.email) await emailUsers(ids, n.title, n.body ?? "", link);
      return ids.length;
    });
  } catch (err) {
    logger.error("[parentDesk] school notice failed", { err, caseId: c.case_id });
    return 0;
  }
}

/** Tell the Amashuri central team (tenant 1, PLATFORM_PARENT_DESK_* holders). */
export async function notifyCentral(
  c: CaseRow,
  event: "parent_case.submitted" | "parent_case.urgent" | "parent_case.escalated" | "parent_case.amashuri" | "parent_case.overdue",
  n: Notice & { manageOnly?: boolean },
): Promise<number> {
  try {
    const ids = (await platformStaffWith(n.manageOnly ? [CAPS.platformManage] : [CAPS.platformView, CAPS.platformManage])).filter((i) => i !== n.except);
    if (!ids.length) return 0;
    const link = platformLink(c);
    const sent = await notifyPlatformStaff({ event, userIds: ids, title: n.title, body: n.body, link, subjectType: "parent_case", subjectId: c.case_id, email: !!n.email });
    const primary = (await getTenant(PRIMARY_TENANT_ID).catch(() => null)) ?? primaryTenantCtx();
    await runWithTenant(primary, () => pushNotice(ids, { title: n.title, body: n.body, link, tag: `parent_case-${c.case_id}`, urgent: n.urgent }));
    return sent;
  } catch (err) {
    logger.error("[parentDesk] central notice failed", { err, caseId: c.case_id });
    return 0;
  }
}
