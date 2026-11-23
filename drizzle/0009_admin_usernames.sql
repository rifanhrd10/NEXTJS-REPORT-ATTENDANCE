ALTER TABLE `admins` ADD `username` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `admins`
SET `username` = CASE WHEN `id` = 'adm-1' THEN 'superadmin' ELSE 'admin-' || rowid END
WHERE `username` = '';
--> statement-breakpoint
CREATE UNIQUE INDEX `admins_username_unique` ON `admins` (`username`);