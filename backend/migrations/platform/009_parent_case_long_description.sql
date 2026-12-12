-- Parent Help Desk: "What happened?" may be up to 100,000 characters (owner request
-- 2026-12-12). TEXT holds 65,535 bytes, too little for 100,000 utf8mb4 characters;
-- MEDIUMTEXT holds 16 MB. Safe to run twice.
ALTER TABLE `ParentCase` MODIFY `description` MEDIUMTEXT NOT NULL;
