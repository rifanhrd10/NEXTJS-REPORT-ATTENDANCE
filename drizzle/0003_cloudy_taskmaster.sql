ALTER TABLE `regions` ADD `daily_base_salary` integer DEFAULT 125000 NOT NULL;
--> statement-breakpoint
UPDATE `regions` SET `daily_base_salary` = 150000 WHERE `id` = 'region-1';
--> statement-breakpoint
UPDATE `regions` SET `daily_base_salary` = 130000 WHERE `id` = 'region-2';
--> statement-breakpoint
UPDATE `regions` SET `daily_base_salary` = 140000 WHERE `id` = 'region-3';
--> statement-breakpoint
UPDATE `regions` SET `daily_base_salary` = 135000 WHERE `id` = 'region-4';
