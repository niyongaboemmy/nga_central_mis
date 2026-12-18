import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import app from "../app";
import { db } from "../db";
import { UserRole } from "../db/schema";
import { AccessGrant, AccessRole } from "../db/accessSchema";
import { createUser, signToken } from "../test/fixtures";
import { ensureAccessRegistry } from "../services/access/registry";
import { ensureLegacyAdminGrants } from "../services/access/backfill";
import { legacyRoleMirrorScope, syncLegacyRoleGrants } from "../services/access/legacyRoleSync";

/**
 * Production case (2026-12-18): a teacher was changed to SUPER_ADMIN on the
 * user's Roles tab. UserRole changed, the v2 grant did not, so every v2
 * screen (Parent Help Desk, ...) still treated them as a teacher.
 */
const roleByKey = async (key: string) =>
  (await db.select().from(AccessRole).where(eq(AccessRole.preset_key, key)).limit(1))[0];
const activeGrants = (userId: number) =>
  db.select().from(AccessGrant).where(and(eq(AccessGrant.user_id, userId), eq(AccessGrant.status, "ACTIVE")));
const caps = async (userId: number) => {
  const me = await request(app).get("/access/me?app=mis").set("Authorization", `Bearer ${signToken(userId)}`);
  return Object.keys(me.body.data?.caps ?? me.body.caps ?? {});
};

let manager: number, adminRole: number, teacherRole: number;

beforeAll(async () => {
  await ensureAccessRegistry();
  adminRole = (await roleByKey("school_administrator")).role_id;
  teacherRole = (await roleByKey("teaching_staff")).role_id;
  const ownerRole = (await roleByKey("platform_owner")).role_id;
  manager = await createUser({ userType: "ADMIN" });
  await db.insert(UserRole).values({ user_id: manager, role_id: ownerRole } as any);
  await ensureLegacyAdminGrants();
}, 60_000);

const changeRole = (userId: number, roleId: number) =>
  request(app).post(`/users/${userId}/roles`).set("Authorization", `Bearer ${signToken(manager)}`).send({ role_id: roleId });

describe("which legacy roles are mirrored", () => {
  it("mirrors school-wide roles only", () => {
    expect(legacyRoleMirrorScope({ name: "SUPER_ADMIN", preset_key: "platform_owner" })).toBe("PLATFORM");
    expect(legacyRoleMirrorScope({ name: "ADMIN", preset_key: "school_administrator" })).toBe("SCHOOL");
    // A provisioned school's SUPER_ADMIN row has no preset key.
    expect(legacyRoleMirrorScope({ name: "SUPER_ADMIN", preset_key: null, allowed_scope_types: "SCHOOL" })).toBe("SCHOOL");
    expect(legacyRoleMirrorScope({ name: "TEACHER", preset_key: "teaching_staff" })).toBeNull();
    expect(legacyRoleMirrorScope({ name: "CLASS_TEACHER", preset_key: "class_teacher" })).toBeNull();
    expect(legacyRoleMirrorScope({ name: "My custom role", preset_key: null })).toBeNull();
  });
});

describe("Change Role keeps the v2 grant in step", () => {
  it("gives a promoted teacher the school-wide grant and its v2 screens", async () => {
    const teacher = await createUser({ userType: "TEACHER" });
    await db.insert(UserRole).values({ user_id: teacher, role_id: teacherRole } as any);
    expect(await caps(teacher)).not.toContain("PARENT_DESK_VIEW");

    expect((await changeRole(teacher, adminRole)).status).toBe(200);

    const grants = await activeGrants(teacher);
    expect(grants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role_id: adminRole, scope_type: "SCHOOL", source: "MANUAL", granted_by: manager, source_ref: `userrole:${teacher}:${adminRole}` }),
      ]),
    );
    expect(await caps(teacher)).toContain("PARENT_DESK_VIEW");
  });

  it("ends the school-wide grant when the role is changed away", async () => {
    const person = await createUser({ userType: "TEACHER" });
    await db.insert(UserRole).values({ user_id: person, role_id: teacherRole } as any);
    await changeRole(person, adminRole);
    expect(await caps(person)).toContain("PARENT_DESK_VIEW");

    expect((await changeRole(person, teacherRole)).status).toBe(200);

    expect((await activeGrants(person)).some((g) => g.role_id === adminRole)).toBe(false);
    const [ended] = await db.select().from(AccessGrant).where(and(eq(AccessGrant.user_id, person), eq(AccessGrant.role_id, adminRole)));
    expect(ended).toMatchObject({ status: "ENDED", ended_by: manager });
    expect(await caps(person)).not.toContain("PARENT_DESK_VIEW");
  });

  it("does not duplicate a grant the person already holds, and never throws", async () => {
    const person = await createUser({ userType: "STAFF" });
    await db.insert(AccessGrant).values({ user_id: person, role_id: adminRole, scope_type: "SCHOOL" as any, source: "MANUAL", status: "ACTIVE" });
    const r = await syncLegacyRoleGrants({ userId: person, actorId: manager, added: [adminRole] });
    expect(r.created).toHaveLength(0);
    expect((await activeGrants(person)).filter((g) => g.role_id === adminRole)).toHaveLength(1);
    await expect(syncLegacyRoleGrants({ userId: person, added: [999_999_999] })).resolves.toMatchObject({ created: [] });
  });

  it("leaves scoped and persona roles to the rules", async () => {
    const person = await createUser({ userType: "STAFF" });
    const r = await syncLegacyRoleGrants({ userId: person, actorId: manager, added: [teacherRole] });
    expect(r.created).toHaveLength(0);
    expect((await activeGrants(person)).some((g) => g.role_id === teacherRole && g.scope_type === "SCHOOL")).toBe(false);
  });
});

describe("boot-time self-heal", () => {
  it("also covers a school's SUPER_ADMIN role that has no preset key", async () => {
    const [existing] = await db.select().from(AccessRole).where(eq(AccessRole.name, "SUPER_ADMIN")).limit(1);
    // Only meaningful on a database whose SUPER_ADMIN row is unlinked (every provisioned school).
    if (!existing || existing.preset_key) return;
    const person = await createUser({ userType: "TEACHER" });
    await db.insert(UserRole).values({ user_id: person, role_id: existing.role_id } as any);
    const healed = await ensureLegacyAdminGrants();
    expect(healed.map((h) => h.userId)).toContain(person);
    expect((await activeGrants(person)).some((g) => g.role_id === existing.role_id && g.scope_type === "SCHOOL")).toBe(true);
  });
});
