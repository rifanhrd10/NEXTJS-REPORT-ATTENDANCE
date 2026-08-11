CREATE TABLE `positions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'Aktif' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `positions_name_unique` ON `positions` (`name`);
--> statement-breakpoint
INSERT INTO `positions` (`id`, `name`, `status`) VALUES
	('position-1', 'Kasir', 'Aktif'),
	('position-2', 'Supervisor', 'Aktif'),
	('position-3', 'Barista', 'Aktif'),
	('position-4', 'Crew', 'Aktif');
