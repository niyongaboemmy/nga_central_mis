-- Parent Help Desk: the parent may suggest what would solve the problem (owner request
-- 2026-12-13). Optional, so NULL when left empty. Safe to run twice.
SET @col := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ParentCase' AND COLUMN_NAME = 'proposed_solution');
SET @sql := IF(@col = 0,
  'ALTER TABLE `ParentCase` ADD COLUMN `proposed_solution` TEXT NULL AFTER `description`',
  'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
