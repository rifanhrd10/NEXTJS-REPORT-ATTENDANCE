CREATE TABLE IF NOT EXISTS `payroll_monthly_rates` (
	`rate_id` text PRIMARY KEY NOT NULL,
	`monthly_base_salary` integer NOT NULL CHECK (`monthly_base_salary` > 0),
	`payroll_outlet_id` text NOT NULL,
	FOREIGN KEY (`rate_id`) REFERENCES `payroll_rates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action
);
