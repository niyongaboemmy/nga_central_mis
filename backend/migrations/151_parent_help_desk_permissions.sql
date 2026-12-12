-- 151: Parent Help Desk permissions (PARENT_HELP_DESK_PLAN.md §5.4, owner decision D1).
--
-- Access is by permission only. Admin presets hold them by default; anyone else gets
-- them through a grant in Access Studio. The cases themselves live in the control
-- plane (platform migration 008).
--
--   PARENT_DESK_VIEW            see the school's inbox and every case; told about new cases
--   PARENT_DESK_RESPOND         reply to parents, add notes, change status, resolve
--   PARENT_DESK_ASSIGN          assign cases, set priority and category, reject as spam, escalate
--   PARENT_DESK_MANAGE          desk settings (on/off, response target, intro, SMS) and export
--   PARENT_DESK_SAFETY          see and handle child-safety cases (restricted)
--   PLATFORM_PARENT_DESK_VIEW   the platform console tab: every school's cases (audited)
--   PLATFORM_PARENT_DESK_MANAGE act on escalated and Amashuri-app cases
--
-- The registry sync on boot does the same from access/manifest.ts + presets.ts; this
-- migration makes it immediate and records the preset links, so a school that later
-- removes a permission from a role never gets it back. Idempotent; MySQL 5.7 and 8.

INSERT INTO `Permission` (`name`, `description`, `status`, `app`, `cap_key`, `label`, `domain`, `kind`, `depths`, `restricted`, `scopeable`)
SELECT x.name, x.label, 'ACTIVE', 'mis', x.name, x.label, x.domain, x.kind, x.depths, x.restricted, 0
FROM (
  SELECT 'PARENT_DESK_VIEW' AS name, 'See the Parent Help Desk inbox and its cases' AS label, 'WELFARE' AS domain, 'READ' AS kind, 'detail' AS depths, 0 AS restricted
  UNION ALL SELECT 'PARENT_DESK_RESPOND', 'Reply to parents and work on Parent Help Desk cases', 'WELFARE', 'WRITE', NULL, 0
  UNION ALL SELECT 'PARENT_DESK_ASSIGN', 'Assign, prioritise and escalate Parent Help Desk cases', 'WELFARE', 'WRITE', NULL, 0
  UNION ALL SELECT 'PARENT_DESK_MANAGE', 'Manage the Parent Help Desk settings', 'WELFARE', 'WRITE', NULL, 0
  UNION ALL SELECT 'PARENT_DESK_SAFETY', 'See and handle child-safety Parent Help Desk cases', 'WELFARE', 'WRITE', NULL, 1
  UNION ALL SELECT 'PLATFORM_PARENT_DESK_VIEW', 'See every school''s Parent Help Desk cases (audited)', 'SYSTEM', 'READ', 'detail', 1
  UNION ALL SELECT 'PLATFORM_PARENT_DESK_MANAGE', 'Act on escalated and Amashuri Parent Help Desk cases', 'SYSTEM', 'WRITE', NULL, 1
) x
WHERE NOT EXISTS (SELECT 1 FROM `Permission` p WHERE p.`app` = 'mis' AND (p.`cap_key` = x.name OR p.`name` = x.name));

INSERT INTO `RolePermission` (`role_id`, `perm_id`, `depth`)
SELECT r.`role_id`, p.`perm_id`, CASE WHEN p.`name` IN ('PARENT_DESK_VIEW', 'PLATFORM_PARENT_DESK_VIEW') THEN 'detail' ELSE NULL END
FROM (
  SELECT 'platform_owner' AS preset, 'SUPER_ADMIN' AS legacy, 'PARENT_DESK_VIEW' AS perm
  UNION ALL SELECT 'platform_owner', 'SUPER_ADMIN', 'PARENT_DESK_RESPOND'
  UNION ALL SELECT 'platform_owner', 'SUPER_ADMIN', 'PARENT_DESK_ASSIGN'
  UNION ALL SELECT 'platform_owner', 'SUPER_ADMIN', 'PARENT_DESK_MANAGE'
  UNION ALL SELECT 'platform_owner', 'SUPER_ADMIN', 'PARENT_DESK_SAFETY'
  UNION ALL SELECT 'platform_owner', 'SUPER_ADMIN', 'PLATFORM_PARENT_DESK_VIEW'
  UNION ALL SELECT 'platform_owner', 'SUPER_ADMIN', 'PLATFORM_PARENT_DESK_MANAGE'
  UNION ALL SELECT 'platform_support', '-', 'PLATFORM_PARENT_DESK_VIEW'
  UNION ALL SELECT 'school_owner', '-', 'PARENT_DESK_VIEW'
  UNION ALL SELECT 'school_owner', '-', 'PARENT_DESK_RESPOND'
  UNION ALL SELECT 'school_owner', '-', 'PARENT_DESK_ASSIGN'
  UNION ALL SELECT 'school_owner', '-', 'PARENT_DESK_MANAGE'
  UNION ALL SELECT 'school_owner', '-', 'PARENT_DESK_SAFETY'
  UNION ALL SELECT 'head_teacher', 'HEAD_TEACHER', 'PARENT_DESK_VIEW'
  UNION ALL SELECT 'head_teacher', 'HEAD_TEACHER', 'PARENT_DESK_RESPOND'
  UNION ALL SELECT 'head_teacher', 'HEAD_TEACHER', 'PARENT_DESK_ASSIGN'
  UNION ALL SELECT 'head_teacher', 'HEAD_TEACHER', 'PARENT_DESK_SAFETY'
  UNION ALL SELECT 'school_administrator', 'ADMIN', 'PARENT_DESK_VIEW'
  UNION ALL SELECT 'school_administrator', 'ADMIN', 'PARENT_DESK_RESPOND'
  UNION ALL SELECT 'school_administrator', 'ADMIN', 'PARENT_DESK_ASSIGN'
  UNION ALL SELECT 'school_administrator', 'ADMIN', 'PARENT_DESK_MANAGE'
  UNION ALL SELECT 'safeguarding_lead', 'SAFEGUARDING_LEAD', 'PARENT_DESK_SAFETY'
) l
JOIN `Role` r ON (r.`preset_key` = l.preset OR (r.`preset_key` IS NULL AND r.`name` = l.legacy))
JOIN `Permission` p ON p.`app` = 'mis' AND p.`name` = l.perm
WHERE NOT EXISTS (SELECT 1 FROM `RolePermission` x WHERE x.`role_id` = r.`role_id` AND x.`perm_id` = p.`perm_id`);

INSERT IGNORE INTO `AccessPresetLink` (`preset_key`, `perm_name`)
SELECT 'platform_owner', 'PARENT_DESK_VIEW' UNION ALL SELECT 'platform_owner', 'PARENT_DESK_RESPOND'
UNION ALL SELECT 'platform_owner', 'PARENT_DESK_ASSIGN' UNION ALL SELECT 'platform_owner', 'PARENT_DESK_MANAGE'
UNION ALL SELECT 'platform_owner', 'PARENT_DESK_SAFETY' UNION ALL SELECT 'platform_owner', 'PLATFORM_PARENT_DESK_VIEW'
UNION ALL SELECT 'platform_owner', 'PLATFORM_PARENT_DESK_MANAGE' UNION ALL SELECT 'platform_support', 'PLATFORM_PARENT_DESK_VIEW'
UNION ALL SELECT 'school_owner', 'PARENT_DESK_VIEW' UNION ALL SELECT 'school_owner', 'PARENT_DESK_RESPOND'
UNION ALL SELECT 'school_owner', 'PARENT_DESK_ASSIGN' UNION ALL SELECT 'school_owner', 'PARENT_DESK_MANAGE'
UNION ALL SELECT 'school_owner', 'PARENT_DESK_SAFETY' UNION ALL SELECT 'head_teacher', 'PARENT_DESK_VIEW'
UNION ALL SELECT 'head_teacher', 'PARENT_DESK_RESPOND' UNION ALL SELECT 'head_teacher', 'PARENT_DESK_ASSIGN'
UNION ALL SELECT 'head_teacher', 'PARENT_DESK_SAFETY' UNION ALL SELECT 'school_administrator', 'PARENT_DESK_VIEW'
UNION ALL SELECT 'school_administrator', 'PARENT_DESK_RESPOND' UNION ALL SELECT 'school_administrator', 'PARENT_DESK_ASSIGN'
UNION ALL SELECT 'school_administrator', 'PARENT_DESK_MANAGE' UNION ALL SELECT 'safeguarding_lead', 'PARENT_DESK_SAFETY';

-- Holders of a role that just gained permissions refresh their cached access snapshots.
UPDATE `User` u
JOIN (
  SELECT DISTINCT ur.`user_id` FROM `UserRole` ur
  JOIN `Role` r ON r.`role_id` = ur.`role_id`
  WHERE r.`preset_key` IN ('platform_owner', 'platform_support', 'school_owner', 'head_teacher', 'school_administrator', 'safeguarding_lead')
     OR r.`name` IN ('SUPER_ADMIN', 'HEAD_TEACHER', 'ADMIN', 'SAFEGUARDING_LEAD')
  UNION
  SELECT DISTINCT g.`user_id` FROM `AccessGrant` g
  JOIN `Role` r ON r.`role_id` = g.`role_id`
  WHERE g.`status` = 'ACTIVE' AND (r.`preset_key` IN ('platform_owner', 'platform_support', 'school_owner', 'head_teacher', 'school_administrator', 'safeguarding_lead')
     OR r.`name` IN ('SUPER_ADMIN', 'HEAD_TEACHER', 'ADMIN', 'SAFEGUARDING_LEAD'))
) h ON h.`user_id` = u.`user_id`
SET u.`access_version` = u.`access_version` + 1;
