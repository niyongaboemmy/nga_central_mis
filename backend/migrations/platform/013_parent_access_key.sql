-- Parent Help Desk: one-tap links in e-mails (owner request 2026-12-13). Each e-mail to a
-- parent carries a long random key (in the URL fragment, so it never reaches server logs)
-- that opens their cases without typing the reference and access code. Only a SHA-256 of
-- the key is kept. A key works for 180 days and never reveals or replaces the access code.
CREATE TABLE IF NOT EXISTS `ParentAccessKey` (
  `key_hash`      CHAR(64) NOT NULL,
  `submission_id` BIGINT UNSIGNED NOT NULL,
  `case_id`       BIGINT UNSIGNED NOT NULL,
  `created_at`    DATETIME NOT NULL,
  `expires_at`    DATETIME NOT NULL,
  `used_at`       DATETIME NULL,
  PRIMARY KEY (`key_hash`),
  KEY `idx_pak_submission` (`submission_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
