import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../../db";
import { AccessGrant, AccessRole } from "../../db/accessSchema";
import { User } from "../../db/schema";
import { LEGACY_ROLE_BACKFILL } from "../../access/presets";
import logger from "../../utils/logger";
import { bumpAccessVersion } from "./ruleEngine";
import { writeAudit } from "./registry";
import { defaultSchoolId } from "./backfill";

/**
 * Keeps access control v2 in step with the legacy "Change Role" screens.
 *
 * Those screens only write UserRole. The legacy permission check reads
 * UserRole, but every v2 screen (Parent Help Desk, Access Studio, Usage &
 * Monitoring, ...) reads the person's grants -- so someone promoted to
 * SUPER_ADMIN there kept only their Teacher baseline in v2 and saw nothing,
 * and someone demoted kept their school-wide grant.
 *
 * Only school-wide roles are mirrored. Scoped roles (class teacher, programme
 * coordinator) and personas get their grants from the auto-assignment rules.
 */

type MirrorScope = "PLATFORM" | "SCHOOL";

/** Legacy admin role names of a school whose role rows carry no preset key. */
const ADMIN_ROLE_NAMES = new Set(["SUPER_ADMIN", "ADMIN"]);

/** The node a legacy holder of this role is granted at in v2, or null when the role is not mirrored. */
export function legacyRoleMirrorScope(role: {
  name: string;
  preset_key: string | null;
  allowed_scope_types?: string | null;
}): MirrorScope | null {
  const mapped = role.preset_key ? LEGACY_ROLE_BACKFILL[role.preset_key] : undefined;
  let scope: MirrorScope | null = null;
  if (mapped === "PLATFORM" || mapped === "SCHOOL") scope = mapped;
  else if (!role.preset_key && ADMIN_ROLE_NAMES.has(role.name)) scope = "SCHOOL";
  if (!scope) return null;
  const allowed = (role.allowed_scope_types ?? "").split(",").filter(Boolean);
  return allowed.length > 0 && !allowed.includes(scope) ? null : scope;
}

export const legacyRoleSourceRef = (userId: number, roleId: number) => `userrole:${userId}:${roleId}`;

export interface LegacyRoleSyncResult {
  created: Array<{ roleId: number; role: string; scope: MirrorScope }>;
  ended: number[];
  skipped: Array<{ roleId: number; role: string; reason: string }>;
}

/**
 * Call after a UserRole write. `added` are the roles the person now holds
 * because of it, `removed` the ones they just lost. Never throws: a role
 * change must not fail because of the access engine.
 */
export async function syncLegacyRoleGrants(input: {
  userId: number;
  actorId?: number | null;
  added?: number[];
  removed?: number[];
}): Promise<LegacyRoleSyncResult> {
  const result: LegacyRoleSyncResult = { created: [], ended: [], skipped: [] };
  const clean = (ids?: number[]) =>
    Array.from(new Set((ids ?? []).map(Number))).filter((n) => Number.isInteger(n) && n > 0);
  const added = clean(input.added);
  const removed = clean(input.removed).filter((id) => !added.includes(id));
  const { userId } = input;
  const actorId = input.actorId ?? null;
  if (!Number.isInteger(userId) || userId <= 0 || added.length + removed.length === 0) return result;

  try {
    const roles = await db
      .select()
      .from(AccessRole)
      .where(inArray(AccessRole.role_id, [...added, ...removed]));
    const byId = new Map(roles.map((r) => [r.role_id, r]));

    // 1. Roles the person lost: end their school-wide grants of those roles.
    const lost = removed.filter((id) => {
      const r = byId.get(id);
      return !!r && legacyRoleMirrorScope(r) !== null;
    });
    if (lost.length > 0) {
      const open = await db
        .select({ grant_id: AccessGrant.grant_id, role_id: AccessGrant.role_id, scope_type: AccessGrant.scope_type })
        .from(AccessGrant)
        .where(
          and(
            eq(AccessGrant.user_id, userId),
            inArray(AccessGrant.role_id, lost),
            inArray(AccessGrant.scope_type, ["SCHOOL", "PLATFORM"]),
            ne(AccessGrant.status, "ENDED"),
          ),
        );
      for (const g of open) {
        await db
          .update(AccessGrant)
          .set({
            status: "ENDED",
            ended_by: actorId,
            ended_at: sql`CURRENT_TIMESTAMP`,
            end_reason: "Role removed on the user's Roles tab",
          })
          .where(eq(AccessGrant.grant_id, g.grant_id));
        result.ended.push(g.grant_id);
        await writeAudit({
          actorId,
          subjectUserId: userId,
          action: "grant.end",
          target: { grantId: g.grant_id, roleId: g.role_id, scopeType: g.scope_type },
          reason: "Role removed on the user's Roles tab",
        });
      }
    }

    // 2. Roles the person gained: one ACTIVE school-wide grant each.
    const [user] = await db.select({ status: User.status }).from(User).where(eq(User.user_id, userId)).limit(1);
    for (const roleId of added) {
      const role = byId.get(roleId);
      if (!role) continue;
      const scope = legacyRoleMirrorScope(role);
      if (!scope) continue;
      const skip = (reason: string) => result.skipped.push({ roleId, role: role.name, reason });
      if (role.status !== "ACTIVE") { skip("role is not active"); continue; }
      if (user?.status !== "ACTIVE") { skip("user is not active"); continue; }

      const [have] = await db
        .select({ grant_id: AccessGrant.grant_id })
        .from(AccessGrant)
        .where(
          and(
            eq(AccessGrant.user_id, userId),
            eq(AccessGrant.role_id, roleId),
            eq(AccessGrant.scope_type, scope),
            eq(AccessGrant.status, "ACTIVE"),
          ),
        )
        .limit(1);
      if (have) continue;

      if (role.max_holders) {
        const [row] = await db
          .select({ n: sql<number>`COUNT(DISTINCT ${AccessGrant.user_id})` })
          .from(AccessGrant)
          .where(
            and(eq(AccessGrant.role_id, roleId), eq(AccessGrant.status, "ACTIVE"), ne(AccessGrant.user_id, userId)),
          );
        if (Number(row?.n ?? 0) >= role.max_holders) {
          skip(`${role.name} already has its maximum of ${role.max_holders} holder(s)`);
          continue;
        }
      }

      const [res] = (await db.insert(AccessGrant).values({
        user_id: userId,
        role_id: roleId,
        school_id: await defaultSchoolId(),
        scope_type: scope,
        source: "MANUAL",
        source_ref: legacyRoleSourceRef(userId, roleId),
        status: "ACTIVE",
        title: role.name,
        justification: "Role assigned on the user's Roles tab",
        granted_by: actorId,
      })) as any;
      result.created.push({ roleId, role: role.name, scope });
      await writeAudit({
        actorId,
        subjectUserId: userId,
        action: "grant.create",
        target: { grantId: res?.insertId, roleId, scopeType: scope },
        reason: "Role assigned on the user's Roles tab",
      });
    }

    // Any role change alters what the person may do: drop their cached snapshot.
    await bumpAccessVersion([userId]);
    if (result.skipped.length > 0) {
      logger.warn("[access] legacy role change not fully mirrored", { userId, skipped: result.skipped });
    }
  } catch (err: any) {
    logger.error(`[access] legacy role sync failed for user ${userId}: ${err?.message ?? err}`);
  }
  return result;
}
