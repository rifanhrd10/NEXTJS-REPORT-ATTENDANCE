CREATE TABLE `payroll_attendance_policies` (
	`outlet_id` text NOT NULL,
	`effective_from` text NOT NULL,
	`monthly_base_salary` integer NOT NULL,
	`rates_json` text NOT NULL,
	`revision` text NOT NULL,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_attendance_policy_date_idx` ON `payroll_attendance_policies` (`outlet_id`,`effective_from`);