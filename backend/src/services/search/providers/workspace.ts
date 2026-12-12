import { sql } from "drizzle-orm";
import { db } from "../../../db";
import { getUserFilterAssociations, permissionMatchesFilter } from "../../../controllers/documentController";
import { projectFrom, scopeCondition } from "../../sideProjects/access";
import { fullName, line, matchAll, rank, rowsOf } from "../text";
import { Provider, SearchHit } from "../types";

const ext = (e?: string | null) => (e ? String(e).replace(/^\./, "").toUpperCase() : null);
const parseIds = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

/**
 * Documents (My Documents): your own files, and files shared with you
 * directly or through a role share whose filter you match -- the rule of
 * GET /documents/shared/with-me. Folders: your own.
 * Opens /documents?doc=ID (preview) or /documents?folder=ID.
 */
export const documentsProvider: Provider = {
  type: ["document", "folder"],
  applies: () => true,
  async run(ctx, q, limit) {
    const hits: SearchHit[] = [];
    const docFields = [sql`d.original_name`, sql`d.description`, sql`d.tags`];
    const [own, shared, folders] = await Promise.all([
      db.execute(sql`
        SELECT d.document_id, d.original_name, d.file_extension, d.updated_at, f.name AS folder
        FROM Document d
        LEFT JOIN DocumentFolder f ON f.folder_id = d.folder_id
        WHERE d.user_id = ${ctx.userId} AND ${matchAll(q.tokens, docFields)}
        ORDER BY d.updated_at DESC LIMIT ${limit * 3}`),
      db.execute(sql`
        SELECT d.document_id, d.original_name, d.file_extension, dp.filter_type, dp.filter_ids,
               sp.first_name, sp.last_name
        FROM DocumentPermission dp
        JOIN Document d ON d.document_id = dp.document_id
        LEFT JOIN UserProfile sp ON sp.user_id = dp.shared_by
        WHERE dp.user_id = ${ctx.userId} AND d.user_id <> ${ctx.userId}
          AND (dp.expires_at IS NULL OR dp.expires_at > NOW())
          AND ${matchAll(q.tokens, docFields)}
        ORDER BY d.updated_at DESC LIMIT ${limit * 4}`),
      db.execute(sql`
        SELECT f.folder_id, f.name, pf.name AS parent
        FROM DocumentFolder f
        LEFT JOIN DocumentFolder pf ON pf.folder_id = f.parent_folder_id
        WHERE f.user_id = ${ctx.userId} AND ${matchAll(q.tokens, [sql`f.name`, sql`f.description`])}
        ORDER BY f.updated_at DESC LIMIT ${limit * 2}`),
    ]);

    for (const r of rowsOf(own))
      hits.push({
        type: "document",
        id: Number(r.document_id),
        title: r.original_name,
        subtitle: line(ext(r.file_extension), r.folder ? `In ${r.folder}` : "My Documents"),
        url: `/documents?doc=${r.document_id}`,
        score: rank(q, r.original_name),
      });

    const sharedRows = rowsOf(shared);
    if (sharedRows.length) {
      const assoc = await getUserFilterAssociations(ctx.userId);
      const seen = new Set(hits.map((h) => h.id));
      for (const r of sharedRows) {
        const id = Number(r.document_id);
        if (seen.has(id) || !permissionMatchesFilter(r.filter_type, parseIds(r.filter_ids), assoc)) continue;
        seen.add(id);
        hits.push({
          type: "document",
          id,
          title: r.original_name,
          subtitle: line(ext(r.file_extension), `Shared by ${fullName(r.first_name, r.last_name, "someone")}`),
          url: `/documents?doc=${id}`,
          badges: ["Shared"],
          score: rank(q, r.original_name) - 2,
        });
      }
    }

    for (const r of rowsOf(folders))
      hits.push({
        type: "folder",
        id: Number(r.folder_id),
        title: r.name,
        subtitle: r.parent ? `In ${r.parent}` : "My Documents",
        url: `/documents?folder=${r.folder_id}`,
        score: rank(q, r.name),
      });
    return hits;
  },
};

/**
 * Side projects, by the rule of services/sideProjects/access.ts:
 *   owner / team member / invited  -> My projects
 *   supervisor                     -> Assigned projects
 *   SIDE_PROJECTS_VIEW (detail) or MANAGE_ANY, in scope -> All projects (monitor)
 */
export const projectsProvider: Provider = {
  type: "project",
  applies: () => true,
  async run(ctx, q, limit) {
    const viewer = await ctx.projectViewer();
    const from = await projectFrom();
    const inDetail = viewer.detail ? scopeCondition(viewer.detail) : sql`0`;
    const owner = sql`CONCAT(COALESCE(up.first_name, ''), ' ', COALESCE(up.last_name, ''))`;
    const rows = rowsOf(
      await db.execute(sql`
        SELECT sp.project_id, sp.title, sp.status, sp.owner_user_id, sp.supervisor_user_id, sp.archived_at,
               ${owner} AS owner_name, mb.status AS member_status, ${inDetail} AS in_detail
        ${from}
        LEFT JOIN SideProjectMember mb ON mb.project_id = sp.project_id AND mb.user_id = ${ctx.userId}
        WHERE sp.deleted_at IS NULL
          AND ${matchAll(q.tokens, [sql`sp.title`, sql`sp.tech_tags`, owner])}
          AND (sp.owner_user_id = ${ctx.userId} OR mb.status IN ('ACCEPTED', 'INVITED')
               OR sp.supervisor_user_id = ${ctx.userId} OR ${inDetail})
        ORDER BY sp.owner_user_id = ${ctx.userId} DESC, sp.updated_at DESC
        LIMIT ${limit * 3}`),
    );
    return rows.map((r: any): SearchHit => {
      const id = Number(r.project_id);
      const mine = Number(r.owner_user_id) === ctx.userId || r.member_status === "ACCEPTED" || r.member_status === "INVITED";
      const supervises = Number(r.supervisor_user_id) === ctx.userId;
      const url = mine ? `/my-projects?project=${id}` : supervises ? `/assigned-projects?project=${id}` : `/projects-monitor?project=${id}`;
      const status = String(r.status || "").replace("_", " ").toLowerCase();
      const badges = [status.charAt(0).toUpperCase() + status.slice(1)];
      if (r.archived_at) badges.push("Archived");
      if (r.member_status === "INVITED") badges.push("Invited");
      return {
        type: "project",
        id,
        title: r.title,
        subtitle: line(Number(r.owner_user_id) === ctx.userId ? "Yours" : String(r.owner_name || "").trim(), supervises ? "You supervise" : null),
        url,
        badges,
        score: rank(q, r.title, [r.owner_name]),
      };
    });
  },
};

/**
 * Safeguarding concerns: the safeguarding team only (SAFEGUARDING_MANAGE,
 * school-wide, the same v2 check as routes/safeguarding.ts). Never anyone
 * else -- not even the student a concern is about.
 */
export const concernsProvider: Provider = {
  type: "concern",
  applies: (ctx) => ctx.can("SAFEGUARDING_MANAGE", { type: "SCHOOL" } as any),
  async run(ctx, q, limit) {
    const student = sql`CONCAT(COALESCE(p.first_name, ''), ' ', COALESCE(p.last_name, ''))`;
    const rows = rowsOf(
      await db.execute(sql`
        SELECT c.concern_id, c.category, c.severity, c.status, ${student} AS student
        FROM SafeguardingConcern c
        LEFT JOIN UserProfile p ON p.user_id = c.student_id
        WHERE ${matchAll(q.tokens, [student, sql`c.category`, sql`c.summary`])}
        ORDER BY c.status = 'closed', FIELD(c.severity, 'high', 'medium', 'low'), c.updated_at DESC
        LIMIT ${limit * 2}`),
    );
    return rows.map((r: any): SearchHit => {
      const name = String(r.student || "").trim() || "Unknown student";
      return {
        type: "concern",
        id: Number(r.concern_id),
        title: name,
        subtitle: line(String(r.category || "").replace(/_/g, " "), `${r.severity} priority`),
        url: `/safeguarding?concern=${r.concern_id}`,
        badges: [String(r.status).replace("_", " ")],
        score: rank(q, name, [r.category]),
      };
    });
  },
};

/** Connected systems (SSO clients): MANAGE_SYSTEMS. */
export const systemsProvider: Provider = {
  type: "system",
  applies: (ctx) => ctx.perms.has("MANAGE_SYSTEMS"),
  async run(_ctx, q, limit) {
    // `System` is reserved in MySQL 8: always backticked.
    const rows = rowsOf(
      await db.execute(sql`
        SELECT system_id, name, description, status FROM \`System\`
        WHERE ${matchAll(q.tokens, [sql`name`, sql`description`, sql`home_url`])}
        ORDER BY name LIMIT ${limit * 2}`),
    );
    return rows.map(
      (r: any): SearchHit => ({
        type: "system",
        id: Number(r.system_id),
        title: r.name,
        subtitle: r.description ? String(r.description).slice(0, 90) : null,
        url: `/systems/${r.system_id}`,
        badges: r.status && r.status !== "ACTIVE" ? [String(r.status).toLowerCase()] : undefined,
        score: rank(q, r.name),
      }),
    );
  },
};
