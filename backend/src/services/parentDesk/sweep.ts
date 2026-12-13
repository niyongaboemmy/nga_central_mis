/**
 * Parent Help Desk housekeeping (PARENT_HELP_DESK_PLAN.md §5.5), every 15 minutes, control
 * plane only (one run covers every school). Idempotent: each step marks what it did.
 *
 *   1. first response overdue   -> tell the school (once per case: overdue_notified_at)
 *   2. overdue + 24 h           -> escalate to Amashuri (escalated_at)
 *   3. resolved 14 days ago     -> CLOSED
 *   4. closed ~24 months ago    -> anonymised (names, phone, e-mail, texts)
 *   5. failed deliveries        -> retried (3 attempts)
 */
import logger from "../../utils/logger";
import { ANONYMISE_AFTER_DAYS, AUTO_CLOSE_DAYS, AUTO_ESCALATE_AFTER_HOURS, OPEN_STATUSES } from "./constants";
import { addEvent, exec, getCase, listCases, rows, SYSTEM, utc } from "./store";
import { retryFailedDeliveries } from "./channels";
import { notifyCentral, notifySchool } from "./notify";
import { escalateCase, messageParent } from "./cases";
import { schoolName } from "./directory";

const IN_OPEN = `c.status IN (${OPEN_STATUSES.map((s) => `'${s}'`).join(",")})`;

export async function parentDeskSweep(): Promise<Record<string, number>> {
  const out = { overdue: 0, escalated: 0, closed: 0, anonymised: 0, retried: 0 };

  const overdue = await listCases(`${IN_OPEN} AND c.first_response_at IS NULL AND c.first_response_due_at < UTC_TIMESTAMP() AND c.overdue_notified_at IS NULL AND c.anonymised_at IS NULL`, [], "c.case_id", 100);
  for (const c of overdue) {
    await exec("UPDATE ParentCase SET overdue_notified_at = ? WHERE case_id = ?", [utc(), c.case_id]);
    await notifySchool(c, { title: `Reply overdue · ${c.reference}`, body: `The parent has waited past the response target: ${c.subject}`, urgent: c.priority === "URGENT", email: c.priority === "URGENT" });
    if (c.priority === "URGENT") await notifyCentral(c, "parent_case.overdue", { title: `Urgent case overdue · ${c.reference}`, body: `${await schoolName(c.tenant_id)} · ${c.subject}`, urgent: true });
    out.overdue++;
  }

  const late = await listCases(
    `${IN_OPEN} AND c.route = 'SCHOOL' AND c.escalated_at IS NULL AND c.first_response_at IS NULL AND c.anonymised_at IS NULL
       AND c.first_response_due_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${AUTO_ESCALATE_AFTER_HOURS} HOUR)`,
    [],
    "c.case_id",
    100,
  );
  for (const c of late) {
    await escalateCase(c, `No reply ${AUTO_ESCALATE_AFTER_HOURS} hours after the response target.`, SYSTEM);
    await notifySchool(c, { title: `Escalated to Amashuri · ${c.reference}`, body: "No reply reached the parent in time. Amashuri support is now following this case." });
    out.escalated++;
  }

  const toClose = await rows<any>(`SELECT case_id FROM ParentCase WHERE status = 'RESOLVED' AND resolved_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${AUTO_CLOSE_DAYS} DAY) LIMIT 200`);
  for (const r of toClose) {
    const n = await exec("UPDATE ParentCase SET status = 'CLOSED', closed_at = ?, updated_at = ? WHERE case_id = ? AND status = 'RESOLVED'", [utc(), utc(), r.case_id]);
    if (n.affectedRows) {
      await addEvent(Number(r.case_id), { kind: "STATUS", from: "RESOLVED", to: "CLOSED", body: `Closed automatically ${AUTO_CLOSE_DAYS} days after it was resolved.`, visibleToParent: true }, SYSTEM);
      out.closed++;
      const c = await getCase(Number(r.case_id));
      if (c) await messageParent(c, "STATUS", (t) => t.closedHeading, (t) => t.autoClosed(AUTO_CLOSE_DAYS), null);
    }
  }

  const old = await rows<any>(
    `SELECT case_id FROM ParentCase WHERE anonymised_at IS NULL AND status IN ('CLOSED','REJECTED')
      AND COALESCE(closed_at, updated_at) < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${ANONYMISE_AFTER_DAYS} DAY) LIMIT 200`,
  );
  for (const r of old) {
    await anonymiseCase(Number(r.case_id));
    out.anonymised++;
  }

  out.retried = await retryFailedDeliveries();
  return out;
}

/** Keep the facts for statistics, drop who and what. Also used when a school is archived. */
export async function anonymiseCase(caseId: number): Promise<void> {
  await exec(
    `UPDATE ParentCase SET parent_name = '—', phone_e164 = '—', email_norm = '—', description = '—', proposed_solution = NULL, subject = 'Anonymised case',
       resolution = NULL, anonymised_at = ?, updated_at = ? WHERE case_id = ?`,
    [utc(), utc(), caseId],
  );
  await exec("UPDATE ParentCaseStudent SET student_name = '—', student_user_id = NULL, grade_id = NULL, grade_name = NULL WHERE case_id = ?", [caseId]);
  await exec("UPDATE ParentCaseEvent SET body = NULL, actor_name = NULL WHERE case_id = ?", [caseId]);
  await exec("UPDATE ParentCaseDelivery SET payload = NULL WHERE case_id = ?", [caseId]);
  await exec("DELETE FROM ParentCaseLink WHERE case_id = ?", [caseId]);
}

/** A school was archived: anonymise all its cases at once (§3 privacy rule 3). */
export async function anonymiseTenantCases(tid: number): Promise<number> {
  const r = await rows<any>("SELECT case_id FROM ParentCase WHERE tenant_id = ? AND anonymised_at IS NULL", [tid]);
  for (const x of r) await anonymiseCase(Number(x.case_id));
  return r.length;
}

let timer: NodeJS.Timeout | null = null;
export function startParentDeskScheduler(): void {
  if (timer || process.env.PARENT_DESK_SWEEP === "false") return;
  const run = async () => {
    try {
      const r = await parentDeskSweep();
      if (Object.values(r).some((n) => n > 0)) logger.info("[parentDesk] sweep", r);
    } catch (err: any) {
      // No control plane yet (fresh install): stay quiet.
      if (!/ER_NO_SUCH_TABLE|ER_BAD_DB_ERROR/.test(String(err?.code ?? ""))) logger.error("[parentDesk] sweep failed", { err });
    }
  };
  setTimeout(run, 90_000).unref();
  timer = setInterval(run, 15 * 60_000);
  timer.unref();
}
