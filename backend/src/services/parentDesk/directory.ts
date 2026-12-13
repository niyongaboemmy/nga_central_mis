/**
 * The public school list of amashuri.com/parents: ACTIVE and GRACE schools whose desk is
 * switched on, with logo and district. Cached for 5 minutes (it reads every school's
 * branding), invalidated when a school changes its desk settings.
 */
import { RowDataPacket } from "mysql2/promise";
import { sql } from "drizzle-orm";
import { runWithTenant, TenantCtx } from "../../vendor/nga-tenancy";
import { db } from "../../db";
import { getTenantBySlug, listTenants } from "../../tenancy/registry";
import { brandingFor } from "../../routes/tenantBranding";
import { controlPool } from "../../db/platform";
import logger from "../../utils/logger";
import { settingsFor, DEFAULT_SETTING } from "./store";

export interface PublicSchool {
  slug: string;
  name: string;
  district: string | null;
  logoUrl: string | null;
  introText: string | null;
}

const OPEN_FOR_PARENTS = new Set(["ACTIVE", "GRACE"]);
const TTL_MS = 5 * 60_000;
let cache: { at: number; list: PublicSchool[] } | null = null;

export const invalidateSchoolDirectory = () => {
  cache = null;
};

async function districts(tids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!tids.length) return out;
  try {
    const [r] = await controlPool().query<RowDataPacket[]>(
      "SELECT tenant_id, district FROM TenantApplication WHERE tenant_id IN (?) AND district IS NOT NULL ORDER BY application_id DESC",
      [tids],
    );
    for (const row of r) if (!out.has(Number(row.tenant_id))) out.set(Number(row.tenant_id), String(row.district));
  } catch {
    /* no applications table (older control plane): no districts */
  }
  return out;
}

export async function openTenants(): Promise<TenantCtx[]> {
  const tenants = (await listTenants()).filter((t) => OPEN_FOR_PARENTS.has(String(t.status)));
  const settings = await settingsFor(tenants.map((t) => t.tid));
  return tenants.filter((t) => (settings.get(t.tid) ?? DEFAULT_SETTING).enabled);
}

export async function listSchools(): Promise<PublicSchool[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.list;
  const tenants = await openTenants();
  const [d, settings] = await Promise.all([districts(tenants.map((t) => t.tid)), settingsFor(tenants.map((t) => t.tid))]);
  const list = await Promise.all(
    tenants.map(async (t) => {
      let logoUrl: string | null = null;
      let name = t.name;
      try {
        const b = await brandingFor(t);
        logoUrl = b.logoUrl ?? null;
        name = b.school_name || t.name;
      } catch (err) {
        logger.warn("[parentDesk] branding unavailable", { tid: t.tid, err });
      }
      return { slug: t.slug, name, district: d.get(t.tid) ?? null, logoUrl, introText: settings.get(t.tid)?.introText ?? null };
    }),
  );
  list.sort((a, b) => a.name.localeCompare(b.name));
  cache = { at: Date.now(), list };
  return list;
}

/** A school a parent may write to, by slug; null when unknown, closed or switched off. */
export async function openTenantBySlug(slug: string): Promise<TenantCtx | null> {
  const t = await getTenantBySlug(slug);
  if (!t || !OPEN_FOR_PARENTS.has(String(t.status))) return null;
  const s = (await settingsFor([t.tid])).get(t.tid) ?? DEFAULT_SETTING;
  return s.enabled ? t : null;
}

export interface PublicGrade {
  id: number;
  /** What the parent sees: the grade, with its programme when the school has several. */
  label: string;
  program: string;
}

const gradeCache = new Map<number, { at: number; list: PublicGrade[] }>();

/** A school's grades in teaching order, for the child window of the form. */
export async function gradesOf(t: TenantCtx): Promise<PublicGrade[]> {
  const hit = gradeCache.get(t.tid);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.list;
  let list: PublicGrade[] = [];
  try {
    const r: any = await runWithTenant(t, () =>
      db.execute(sql`SELECT g.grade_id, g.name, p.name AS program FROM Grade g JOIN Program p ON p.program_id = g.program_id ORDER BY p.name, g.level_order, g.name`),
    );
    const raw = (r?.[0] ?? []) as any[];
    const programs = new Set(raw.map((x) => String(x.program)));
    list = raw.map((x) => ({
      id: Number(x.grade_id),
      program: String(x.program),
      label: programs.size > 1 ? `${x.program} · ${x.name}` : String(x.name),
    }));
  } catch (err) {
    logger.warn("[parentDesk] grades unavailable", { tid: t.tid, err });
  }
  gradeCache.set(t.tid, { at: Date.now(), list });
  return list;
}

export async function schoolName(tid: number | null): Promise<string> {
  if (!tid) return "Amashuri";
  const list = cache?.list;
  const t = (await listTenants()).find((x) => x.tid === tid);
  if (!t) return "the school";
  return list?.find((s) => s.slug === t.slug)?.name ?? t.name;
}
