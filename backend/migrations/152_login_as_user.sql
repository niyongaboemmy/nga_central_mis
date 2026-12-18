-- 152: "Sign in as this user" (docs/LOGIN_AS_USER.md).
--
-- A super administrator opens a session AS another person of the same school, to see
-- and test exactly what that person sees. Every such session is a row here: it is the
-- record of who acted as whom, and the thing every request of the session is checked
-- against (ended / expired / the administrator signed out -> the session is refused).
--
--   LOGIN_AS_USER   restricted, school-wide only, v2-only (access/v2Only.ts: never in the
--                   legacy permission list or the SSO token). Held by the super
--                   administrator presets only: Platform Owner (legacy SUPER_ADMIN) and
--                   School Owner. Anyone else needs a restricted grant in Access Studio.
--
-- Idempotent; MySQL 5.7 and 8.

CREATE TABLE IF NOT EXISTS `ImpersonationSession` (
  `session_id` INT NOT NULL AUTO_INCREMENT,
  -- The MIS browser session id (`sid` claim, nga_school cookie) of the acting session.
  `sid` VARCHAR(40) NOT NULL,
  `actor_user_id` INT NOT NULL,
  -- The administrator's own browser session, replaced by this one: its tokens (also the
  -- copies the other apps hold) are refused from now on, so every app follows.
  `actor_sid` VARCHAR(40) NOT NULL,
  -- The administrator's User.token_version at the start: signing out everywhere ends this too.
  `actor_token_version` INT NOT NULL DEFAULT 0,
  -- How the administrator's own session was proven ("pwd" / "google"); restored on return.
  `actor_amr` VARCHAR(16) NULL,
  `target_user_id` INT NOT NULL,
  `reason` VARCHAR(255) NULL,
  `ip` VARCHAR(64) NULL,
  `user_agent` VARCHAR(255) NULL,
  `started_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at` DATETIME NOT NULL,
  `ended_at` DATETIME NULL,
  -- returned | signed_out | replaced
  `end_reason` VARCHAR(24) NULL,
  PRIMARY KEY (`session_id`),
  UNIQUE KEY `uq_impersonation_sid` (`sid`),
  KEY `idx_impersonation_actor` (`actor_user_id`, `ended_at`),
  KEY `idx_impersonation_started` (`started_at`),
  KEY `idx_impersonation_target` (`target_user_id`, `started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `Permission` (`name`, `description`, `status`, `app`, `cap_key`, `label`, `domain`, `kind`, `depths`, `restricted`, `scopeable`)
SELECT 'LOGIN_AS_USER', 'Sign in as another user to see and test their account', 'ACTIVE', 'mis', 'LOGIN_AS_USER',
       'Sign in as another user to see and test their account', 'ACCESS', 'WRITE', NULL, 1, 0
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `Permission` p WHERE p.`app` = 'mis' AND (p.`cap_key` = 'LOGIN_AS_USER' OR p.`name` = 'LOGIN_AS_USER'));

UPDATE `Permission` SET `status` = 'ACTIVE', `deprecated_at` = NULL, `app` = 'mis', `cap_key` = `name`, `restricted` = 1, `scopeable` = 0
WHERE `name` = 'LOGIN_AS_USER' AND (`app` IS NULL OR `app` = 'mis');

-- Super administrators only: the Platform Owner preset (or the legacy SUPER_ADMIN role
-- where presets were never applied) and each school's own School Owner.
INSERT INTO `RolePermission` (`role_id`, `perm_id`, `depth`)
SELECT r.`role_id`, p.`perm_id`, NULL
FROM `Role` r
JOIN `Permission` p ON p.`app` = 'mis' AND p.`name` = 'LOGIN_AS_USER'
WHERE (r.`preset_key` IN ('platform_owner', 'school_owner') OR (r.`preset_key` IS NULL AND r.`name` = 'SUPER_ADMIN'))
  AND NOT EXISTS (SELECT 1 FROM `RolePermission` x WHERE x.`role_id` = r.`role_id` AND x.`perm_id` = p.`perm_id`);

INSERT IGNORE INTO `AccessPresetLink` (`preset_key`, `perm_name`)
SELECT DISTINCT r.`preset_key`, 'LOGIN_AS_USER'
FROM `Role` r
WHERE r.`preset_key` IN ('platform_owner', 'school_owner');

-- Holders compile a fresh access snapshot at their next request.
UPDATE `User` u
JOIN (
  SELECT DISTINCT ur.`user_id` FROM `UserRole` ur
  JOIN `RolePermission` rp ON rp.`role_id` = ur.`role_id`
  JOIN `Permission` p ON p.`perm_id` = rp.`perm_id` AND p.`name` = 'LOGIN_AS_USER'
) h ON h.`user_id` = u.`user_id`
SET u.`access_version` = u.`access_version` + 1;

UPDATE `User` u
JOIN (
  SELECT DISTINCT g.`user_id` FROM `AccessGrant` g
  JOIN `RolePermission` rp ON rp.`role_id` = g.`role_id`
  JOIN `Permission` p ON p.`perm_id` = rp.`perm_id` AND p.`name` = 'LOGIN_AS_USER'
  WHERE g.`status` = 'ACTIVE'
) h ON h.`user_id` = u.`user_id`
SET u.`access_version` = u.`access_version` + 1;
