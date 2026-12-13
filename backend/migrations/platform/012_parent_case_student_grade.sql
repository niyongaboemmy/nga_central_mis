-- Parent Help Desk: the parent picks each child's grade from the school's own list
-- (owner request 2026-12-13). Kept as the grade id in that school's database plus the
-- label shown at the time ("Year 2" or "Cambridge · Grade 5"), so the case still reads
-- right if the school renames or removes the grade. Optional: NULL when not picked.
-- Safe to run twice.
SET @col := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ParentCaseStudent' AND COLUMN_NAME = 'grade_id');
SET @sql := IF(@col = 0,
  'ALTER TABLE `ParentCaseStudent` ADD COLUMN `grade_id` BIGINT NULL AFTER `student_name`, ADD COLUMN `grade_name` VARCHAR(160) NULL AFTER `grade_id`',
  'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
