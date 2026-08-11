CREATE TABLE `regions` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'Aktif' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `regions_code_unique` ON `regions` (`code`);--> statement-breakpoint
INSERT INTO `regions` (`id`, `code`, `name`, `status`) VALUES
	('region-1', 'JKT', 'Jakarta', 'Aktif'),
	('region-2', 'BDG', 'Bandung', 'Aktif'),
	('region-3', 'BODETABEK', 'Bodetabek', 'Aktif'),
	('region-4', 'TNG', 'Tangerang', 'Aktif');--> statement-breakpoint
ALTER TABLE `outlets` ADD `region_id` text DEFAULT 'region-1' NOT NULL REFERENCES regions(id);
