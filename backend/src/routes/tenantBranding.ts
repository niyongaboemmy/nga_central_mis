import express from "express";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { School } from "../db/schema";
import { PRIMARY_TENANT_ID, TenantCtx, isTenantUsable, runWithTenant } from "../vendor/nga-tenancy";
import { findTenant, primaryTenant, responseTenant } from "../tenancy";
import { listTenants } from "../tenancy/registry";
import { perMinute, rateLimitByIp } from "../middleware/rateLimit";
import { publicApiBase } from "../services/avatar/urls";
import { LOGO_SLOT_COLUMN, SchoolLogoSlot, isServableLogo, schoolLogoUrl } from "../controllers/schoolController";

/**
 * GET /tenant/branding?slug=<slug>|tid=<tid>  (public, MIS-S10)
 *
 * What a sign-in page or app shell needs to look like the school before anyone is
 * signed in: name, logo URLs (through the existing public School logo endpoint) and
 * the primary colour when the school has set one (PlatformSetting 'branding').
 * Without a slug it answers for the caller's school (token) -- NGA for a stranger.
 *
 * Logos are institutional branding, not sensitive data (same rule as /schools/:id/logo).
 */
const router = express.Router();

type LogoSlot = SchoolLogoSlot;
const SLOTS = Object.entries(LOGO_SLOT_COLUMN) as Array<[LogoSlot, (typeof LOGO_SLOT_COLUMN)[LogoSlot]]>;

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

async function readPrimaryColor(): Promise<string | null> {
  try {
    const r: any = await db.execute(sql`SELECT value FROM PlatformSetting WHERE setting_key = 'branding' LIMIT 1`);
    const row = (Array.isArray(r) && Array.isArray(r[0]) ? r[0] : r)?.[0];
    if (!row) return null;
    const v = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
    const c = v?.primary_color ?? v?.primaryColor;
    return typeof c === "string" && HEX.test(c) ? c : null;
  } catch {
    return null; // no table / no row / bad JSON: no colour
  }
}

export async function brandingFor(tenant: TenantCtx) {
  return runWithTenant(tenant, async () => {
    let school: typeof School.$inferSelect | undefined;
    try {
      [school] = await db.select().from(School).where(eq(School.status, "ACTIVE")).orderBy(asc(School.school_id)).limit(1);
    } catch {
      school = undefined;
    }
    const logos: Record<LogoSlot, string | null> = { primary: null, partner: null, documents: null, footer: null };
    if (school) {
      // ?v= changes with every upload (School.updated_at), so a new logo shows at once.
      const v = school.updated_at ? new Date(school.updated_at as any).getTime() : NaN;
      for (const [slot, col] of SLOTS) {
        if (isServableLogo(school[col])) logos[slot] = schoolLogoUrl(publicApiBase(), school.school_id, slot, tenant, Number.isFinite(v) ? v : null);
      }
    }
    const primaryColor = await readPrimaryColor();
    return {
      tid: tenant.tid,
      slug: tenant.slug,
      name: tenant.name,
      status: tenant.status,
      isPrimary: tenant.isPrimary,
      school_name: school?.name ?? null,
      school_id: school?.school_id ?? null,
      logos,
      // The letterhead footer's text lines (the footer image is logos.footer).
      documents_footer_text: (school as any)?.documents_footer_text ?? null,
      logo_url: logos.primary,
      primary_color: primaryColor,
      // camelCase aliases: frontend/src/api/tenantMgmt.ts publicApi.branding
      logoUrl: logos.primary,
      primaryColor,
    };
  });
}

router.get("/branding", async (req, res) => {
  const ref = req.query.slug ?? req.query.tid ?? req.query.tenant;
  let tenant: TenantCtx | null;
  if (ref !== undefined && ref !== "") {
    tenant = await findTenant(String(ref)).catch(() => null);
    // Public: only schools people can actually use (ACTIVE / GRACE). A PENDING,
    // SUSPENDED or ARCHIVED school answers exactly like an unknown one, so its
    // name, logos and status are never handed to anybody who guesses a slug/tid.
    if (!tenant || !isTenantUsable(tenant.status)) {
      return res.status(404).json({ success: false, code: "TENANT_UNKNOWN", message: "This school is not known." });
    }
  } else {
    tenant = (req as any).tenant ?? responseTenant();
    if (!tenant) tenant = await primaryTenant();
  }
  res.set("Cache-Control", "public, max-age=300");
  return res.json({ success: true, data: await brandingFor(tenant!) });
});

/**
 * GET /tenant/find?q=<2+ letters>  (public)
 *
 * The sign-in page's "Staff check-in": a person types their school's name or
 * code and picks it, to open that school's check-in page. Search only -- no
 * list without at least 2 letters, at most 6 answers, only schools people can
 * use (ACTIVE / GRACE: a PENDING or SUSPENDED school is never named, like
 * /branding), rate-limited per IP. Names and logos are institutional branding.
 */
const FIND_MIN = 2;
const FIND_MAX = 6;
export function matchSchools<T extends { name: string; slug: string; status: string }>(tenants: T[], raw: unknown): T[] {
  const q = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 60);
  if (q.length < FIND_MIN) return [];
  const score = (t: T) => {
    const name = t.name.toLowerCase();
    const slug = t.slug.toLowerCase();
    if (slug === q) return 0;
    if (name.startsWith(q) || slug.startsWith(q)) return 1;
    if (name.split(/[^a-z0-9]+/).some((w) => w.startsWith(q))) return 2;
    return name.includes(q) || slug.includes(q) ? 3 : -1;
  };
  return tenants
    .filter((t) => isTenantUsable(t.status as any))
    .map((t) => ({ t, s: score(t) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.t.name.localeCompare(b.t.name))
    .slice(0, FIND_MAX)
    .map((x) => x.t);
}

router.get("/find", rateLimitByIp(perMinute(30), "Too many searches, try again in a minute."), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const found = matchSchools(await listTenants(), req.query.q);
  const schools = await Promise.all(
    found.map(async (t) => {
      const brand = await Promise.race([
        brandingFor(t).catch(() => null),
        new Promise<null>((r) => setTimeout(() => r(null), 1500)),
      ]);
      return { slug: t.slug, name: brand?.school_name || t.name, logoUrl: brand?.logoUrl ?? null };
    })
  );
  return res.json({ success: true, data: { schools } });
});

export default router;
