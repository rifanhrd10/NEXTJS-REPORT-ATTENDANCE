CREATE TABLE `admins` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`role` text DEFAULT 'HR Admin' NOT NULL,
	`outlet_scope` text DEFAULT 'all' NOT NULL,
	`status` text DEFAULT 'Aktif' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admins_email_unique` ON `admins` (`email`);--> statement-breakpoint
CREATE TABLE `attendance_records` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`shift_key` text NOT NULL,
	`type` text NOT NULL,
	`time` text NOT NULL,
	`work_date` text NOT NULL,
	`late_minutes` integer DEFAULT 0 NOT NULL,
	`deduction` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'Tepat waktu' NOT NULL,
	`face_status` text DEFAULT 'Wajah valid' NOT NULL,
	`location_status` text DEFAULT 'Lokasi valid' NOT NULL,
	`anti_spoof_score` integer DEFAULT 95 NOT NULL,
	`face_photo` text,
	`latitude` real,
	`longitude` real,
	`accuracy` real,
	`distance` real,
	`outlet_latitude` real,
	`outlet_longitude` real,
	`deleted` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `employees` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`birth_date` text NOT NULL,
	`outlet_id` text NOT NULL,
	`fallback_shift_key` text,
	`position` text DEFAULT 'Karyawan' NOT NULL,
	`status` text DEFAULT 'Aktif' NOT NULL,
	`face_enrollment` text DEFAULT 'Belum' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `employees_code_unique` ON `employees` (`code`);--> statement-breakpoint
CREATE TABLE `outlets` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`latitude` text NOT NULL,
	`longitude` text NOT NULL,
	`radius` integer DEFAULT 120 NOT NULL,
	`timezone` text DEFAULT 'Asia/Jakarta' NOT NULL,
	`status` text DEFAULT 'Aktif' NOT NULL,
	`shift_1_name` text DEFAULT 'Pagi' NOT NULL,
	`shift_1_start` text DEFAULT '08:00' NOT NULL,
	`shift_1_end` text DEFAULT '16:00' NOT NULL,
	`shift_2_name` text DEFAULT 'Sore' NOT NULL,
	`shift_2_start` text DEFAULT '14:00' NOT NULL,
	`shift_2_end` text DEFAULT '22:00' NOT NULL,
	`shift_detection_window_minutes` integer DEFAULT 180 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `penalty_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`from_minute` integer DEFAULT 0 NOT NULL,
	`to_minute` integer DEFAULT 0 NOT NULL,
	`deduction` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
