DROP TABLE `penalty_rules`;--> statement-breakpoint
ALTER TABLE `attendance_records` ADD `daily_base_salary` integer;--> statement-breakpoint
ALTER TABLE `attendance_records` ADD `region_id` text;--> statement-breakpoint
ALTER TABLE `attendance_records` ADD `region_name` text;--> statement-breakpoint
ALTER TABLE `attendance_records` ADD `shift_start` text;--> statement-breakpoint
ALTER TABLE `attendance_records` ADD `shift_end` text;--> statement-breakpoint
ALTER TABLE `attendance_records` ADD `attendance_note` text;