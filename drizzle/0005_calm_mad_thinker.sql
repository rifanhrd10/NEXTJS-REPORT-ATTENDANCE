CREATE TABLE `admin_credentials` (
	`admin_id` text PRIMARY KEY NOT NULL,
	`password_hash` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`admin_id`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `admin_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`admin_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`last_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`admin_id`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_sessions_token_hash_unique` ON `admin_sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `admin_sessions_admin_idx` ON `admin_sessions` (`admin_id`,`revoked_at`,`expires_at`);--> statement-breakpoint
CREATE TABLE `attendance_adjustments` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`work_date` text NOT NULL,
	`records_json` text NOT NULL,
	`reason` text NOT NULL,
	`actor_admin_id` text NOT NULL,
	`request_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_admin_id`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `attendance_adjustment_day_idx` ON `attendance_adjustments` (`employee_id`,`work_date`,`created_at`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_type` text NOT NULL,
	`actor_id` text NOT NULL,
	`actor_role` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text,
	`request_id` text NOT NULL,
	`details_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_logs_actor_idx` ON `audit_logs` (`actor_type`,`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_target_idx` ON `audit_logs` (`target_type`,`target_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `auth_rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`attempts` integer NOT NULL,
	`window_started_at` integer NOT NULL,
	`blocked_until` integer DEFAULT 0 NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `employee_credentials` (
	`employee_id` text PRIMARY KEY NOT NULL,
	`pin_hash` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `mobile_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`platform` text NOT NULL,
	`attested` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`last_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `mobile_devices_employee_idx` ON `mobile_devices` (`employee_id`,`last_seen_at`);--> statement-breakpoint
CREATE TABLE `mobile_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`device_id` text NOT NULL,
	`access_token_hash` text NOT NULL,
	`refresh_token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`refresh_expires_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`last_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`device_id`) REFERENCES `mobile_devices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mobile_sessions_access_token_hash_unique` ON `mobile_sessions` (`access_token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `mobile_sessions_refresh_token_hash_unique` ON `mobile_sessions` (`refresh_token_hash`);--> statement-breakpoint
CREATE INDEX `mobile_sessions_employee_idx` ON `mobile_sessions` (`employee_id`,`revoked_at`,`refresh_expires_at`);--> statement-breakpoint
CREATE TABLE `penalty_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`from_minute` integer DEFAULT 0 NOT NULL,
	`to_minute` integer DEFAULT 0 NOT NULL,
	`deduction` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_attendance_records` (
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
	`face_status` text DEFAULT 'Bukti wajah tersimpan' NOT NULL,
	`location_status` text DEFAULT 'Lokasi valid' NOT NULL,
	`biometric_status` text,
	`captured_at` text,
	`client_event_id` text,
	`device_id` text,
	`evidence_key` text,
	`anti_spoof_score` integer DEFAULT 0 NOT NULL,
	`face_photo` text,
	`daily_base_salary` integer,
	`region_id` text,
	`region_name` text,
	`shift_start` text,
	`shift_end` text,
	`attendance_note` text,
	`latitude` real,
	`longitude` real,
	`accuracy` real,
	`distance` real,
	`outlet_latitude` real,
	`outlet_longitude` real,
	`received_at` text,
	`source` text DEFAULT 'legacy' NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_attendance_records`("id", "employee_id", "outlet_id", "shift_key", "type", "time", "work_date", "late_minutes", "deduction", "status", "face_status", "location_status", "anti_spoof_score", "face_photo", "daily_base_salary", "region_id", "region_name", "shift_start", "shift_end", "attendance_note", "latitude", "longitude", "accuracy", "distance", "outlet_latitude", "outlet_longitude", "deleted", "created_at", "updated_at") SELECT "id", "employee_id", "outlet_id", "shift_key", "type", "time", "work_date", "late_minutes", "deduction", "status", "face_status", "location_status", "anti_spoof_score", "face_photo", "daily_base_salary", "region_id", "region_name", "shift_start", "shift_end", "attendance_note", "latitude", "longitude", "accuracy", "distance", "outlet_latitude", "outlet_longitude", "deleted", "created_at", "updated_at" FROM `attendance_records`;--> statement-breakpoint
DROP TABLE `attendance_records`;--> statement-breakpoint
ALTER TABLE `__new_attendance_records` RENAME TO `attendance_records`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `attendance_employee_date_idx` ON `attendance_records` (`employee_id`,`work_date`,`type`,`deleted`);--> statement-breakpoint
CREATE INDEX `attendance_outlet_date_idx` ON `attendance_records` (`outlet_id`,`work_date`,`deleted`);--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_mobile_event_idx` ON `attendance_records` (`client_event_id`) WHERE "attendance_records"."client_event_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_mobile_day_type_idx` ON `attendance_records` (`employee_id`,`work_date`,`type`) WHERE "attendance_records"."source" = 'mobile' AND "attendance_records"."deleted" = 0;