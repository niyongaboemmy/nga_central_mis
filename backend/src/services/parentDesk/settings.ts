/** A school's desk settings (PARENT_DESK_MANAGE): on/off, response target, intro, SMS. */
import { LIMITS } from "./constants";
import { cleanLine, ParentDeskError } from "./validate";
import { exec, settingFor, utc } from "./store";
import { smsConfigured } from "./channels";
import { invalidateSchoolDirectory } from "./directory";

export async function readSettings(tid: number) {
  const s = await settingFor(tid);
  return { ...s, smsAvailable: smsConfigured(), limits: LIMITS };
}

export async function saveSettings(tid: number, userId: number, body: any) {
  const cur = await settingFor(tid);
  const enabled = body.enabled === undefined ? cur.enabled : body.enabled === true;
  const hours = body.firstResponseHours === undefined ? cur.firstResponseHours : Number(body.firstResponseHours);
  if (!Number.isInteger(hours) || hours < 4 || hours > 240) throw new ParentDeskError(400, "VALIDATION", "Between 4 and 240 hours.", { firstResponseHours: "Between 4 and 240 hours." });
  const intro = body.introText === undefined ? cur.introText : cleanLine(body.introText) || null;
  if (intro && intro.length > 300) throw new ParentDeskError(400, "VALIDATION", "At most 300 characters.", { introText: "At most 300 characters." });
  const smsEnabled = body.smsEnabled === undefined ? cur.smsEnabled : body.smsEnabled === true;
  if (smsEnabled && !smsConfigured()) throw new ParentDeskError(400, "VALIDATION", "SMS isn't set up on this platform yet.", { smsEnabled: "SMS isn't set up on this platform yet." });
  const cap = body.smsMonthlyCap === undefined ? cur.smsMonthlyCap : Number(body.smsMonthlyCap);
  if (!Number.isInteger(cap) || cap < 0 || cap > 100000) throw new ParentDeskError(400, "VALIDATION", "A whole number, 0 = no cap.", { smsMonthlyCap: "A whole number, 0 = no cap." });
  await exec(
    `INSERT INTO ParentDeskSetting (tenant_id, enabled, first_response_hours, intro_text, sms_enabled, sms_monthly_cap, updated_by, updated_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), first_response_hours = VALUES(first_response_hours), intro_text = VALUES(intro_text),
       sms_enabled = VALUES(sms_enabled), sms_monthly_cap = VALUES(sms_monthly_cap), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
    [tid, enabled ? 1 : 0, hours, intro, smsEnabled ? 1 : 0, cap, userId, utc()],
  );
  invalidateSchoolDirectory();
  return readSettings(tid);
}
