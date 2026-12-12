-- 008: Parent Help Desk (PARENT_HELP_DESK_PLAN.md §5.2).
--
-- A parent writes one concern on amashuri.com/parents and picks one or more schools.
-- The submission becomes one ParentCase per school (D3): each case carries only that
-- school's children, and a school never learns about the other cases of the same
-- submission (only the platform sees submission_id).
--
--   ParentSubmission    one form sent by one parent (one access code for all its cases)
--   ParentCase          one school's case (tenant_id NULL = an Amashuri-only case)
--   ParentCaseStudent   the children named for that school (names only)
--   ParentCaseEvent     the timeline: status changes, replies, notes, assignment...
--   ParentCaseDelivery  each message sent to the parent, per channel (EMAIL now, SMS later)
--   ParentCaseLink      short links amashuri.com/p/<token> used in SMS (no PII)
--   ParentDeskSetting   per-school switch, response target, intro text, SMS switch
--
-- All DATETIME values are UTC. Idempotent; MySQL 5.7 and 8 (no CHECK constraints).

CREATE TABLE IF NOT EXISTS `ParentSubmission` (
  `submission_id`  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `access_hash`    CHAR(64) NOT NULL,
  `track_attempts` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `locked_until`   DATETIME NULL,
  `school_count`   TINYINT UNSIGNED NOT NULL,
  `email_norm`     VARCHAR(190) NOT NULL,
  `phone_e164`     VARCHAR(20) NOT NULL,
  `submit_ip_hash` CHAR(64) NULL,
  `created_at`     DATETIME NOT NULL,
  PRIMARY KEY (`submission_id`),
  KEY `idx_parent_sub_phone` (`phone_e164`, `created_at`),
  KEY `idx_parent_sub_email` (`email_norm`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ParentCase` (
  `case_id`        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `submission_id`  BIGINT UNSIGNED NOT NULL,
  `reference`      VARCHAR(20) NOT NULL,
  `tenant_id`      INT UNSIGNED NULL,
  `route`          VARCHAR(10) NOT NULL DEFAULT 'SCHOOL',
  `status`         VARCHAR(20) NOT NULL DEFAULT 'RECEIVED',
  `priority`       VARCHAR(10) NOT NULL DEFAULT 'NORMAL',
  `category`       VARCHAR(30) NOT NULL,
  `subject`        VARCHAR(120) NOT NULL,
  `description`    TEXT NOT NULL,
  `parent_name`    VARCHAR(120) NOT NULL,
  `relationship`   VARCHAR(20) NOT NULL,
  `phone_e164`     VARCHAR(20) NOT NULL,
  `phone_country`  CHAR(2) NOT NULL,
  `email_norm`     VARCHAR(190) NOT NULL,
  `contact_pref`   VARCHAR(10) NOT NULL,
  `language`       VARCHAR(5) NULL,
  `assignee_user_id` BIGINT NULL,
  `escalated_at`   DATETIME NULL,
  `first_response_due_at` DATETIME NOT NULL,
  `first_response_at` DATETIME NULL,
  `overdue_notified_at` DATETIME NULL,
  `resolved_at`    DATETIME NULL,
  `closed_at`      DATETIME NULL,
  `resolution`     VARCHAR(500) NULL,
  `consent_at`     DATETIME NOT NULL,
  `anonymised_at`  DATETIME NULL,
  `created_at`     DATETIME NOT NULL,
  `updated_at`     DATETIME NOT NULL,
  PRIMARY KEY (`case_id`),
  UNIQUE KEY `uq_parent_case_ref` (`reference`),
  KEY `idx_parent_case_tenant_status` (`tenant_id`, `status`, `created_at`),
  KEY `idx_parent_case_submission` (`submission_id`),
  KEY `idx_parent_case_due` (`status`, `first_response_due_at`),
  KEY `idx_parent_case_assignee` (`tenant_id`, `assignee_user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ParentCaseStudent` (
  `case_id`         BIGINT UNSIGNED NOT NULL,
  `position`        TINYINT UNSIGNED NOT NULL,
  `student_name`    VARCHAR(120) NOT NULL,
  `student_user_id` BIGINT NULL,
  `matched_by`      BIGINT NULL,
  PRIMARY KEY (`case_id`, `position`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ParentCaseEvent` (
  `event_id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `case_id`           BIGINT UNSIGNED NOT NULL,
  `kind`              VARCHAR(20) NOT NULL,
  `from_status`       VARCHAR(20) NULL,
  `to_status`         VARCHAR(20) NULL,
  `body`              TEXT NULL,
  `visible_to_parent` TINYINT(1) NOT NULL DEFAULT 0,
  `actor_kind`        VARCHAR(10) NOT NULL DEFAULT 'SYSTEM',
  `actor_tenant_id`   INT UNSIGNED NULL,
  `actor_user_id`     BIGINT NULL,
  `actor_name`        VARCHAR(150) NULL,
  `created_at`        DATETIME NOT NULL,
  PRIMARY KEY (`event_id`),
  KEY `idx_parent_case_event_case` (`case_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ParentCaseDelivery` (
  `delivery_id`  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `case_id`      BIGINT UNSIGNED NOT NULL,
  `event_id`     BIGINT UNSIGNED NULL,
  `channel`      VARCHAR(10) NOT NULL,
  `kind`         VARCHAR(10) NOT NULL,
  `status`       VARCHAR(10) NOT NULL DEFAULT 'QUEUED',
  `provider`     VARCHAR(40) NULL,
  `provider_ref` VARCHAR(120) NULL,
  `error`        VARCHAR(300) NULL,
  `attempts`     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `payload`      TEXT NULL,
  `created_at`   DATETIME NOT NULL,
  `updated_at`   DATETIME NOT NULL,
  PRIMARY KEY (`delivery_id`),
  KEY `idx_pcd_case` (`case_id`),
  KEY `idx_pcd_retry` (`status`, `updated_at`),
  KEY `idx_pcd_provider_ref` (`provider_ref`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ParentCaseLink` (
  `token`         VARCHAR(12) NOT NULL,
  `submission_id` BIGINT UNSIGNED NOT NULL,
  `case_id`       BIGINT UNSIGNED NOT NULL,
  `created_at`    DATETIME NOT NULL,
  PRIMARY KEY (`token`),
  KEY `idx_pcl_case` (`case_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `ParentDeskSetting` (
  `tenant_id`            INT UNSIGNED NOT NULL,
  `enabled`              TINYINT(1) NOT NULL DEFAULT 1,
  `first_response_hours` SMALLINT UNSIGNED NOT NULL DEFAULT 48,
  `intro_text`           VARCHAR(300) NULL,
  `sms_enabled`          TINYINT(1) NOT NULL DEFAULT 0,
  `sms_monthly_cap`      INT UNSIGNED NOT NULL DEFAULT 0,
  `updated_by`           BIGINT NULL,
  `updated_at`           DATETIME NOT NULL,
  PRIMARY KEY (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
