-- Parent Help Desk: saved replies a school's staff insert into a reply
-- ({parent}, {children}, {reference}, {school} are filled in on insert).
-- Managed by PARENT_DESK_MANAGE; anyone who may reply can use them. Safe to run twice.
CREATE TABLE IF NOT EXISTS `ParentDeskTemplate` (
  `template_id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   INT UNSIGNED NOT NULL,
  `title`       VARCHAR(80) NOT NULL,
  `body`        TEXT NOT NULL,
  `position`    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `created_by`  BIGINT NULL,
  `updated_by`  BIGINT NULL,
  `created_at`  DATETIME NOT NULL,
  `updated_at`  DATETIME NOT NULL,
  PRIMARY KEY (`template_id`),
  KEY `idx_parent_tpl_tenant` (`tenant_id`, `position`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
