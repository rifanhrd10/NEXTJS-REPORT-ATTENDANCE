-- Keep historical break rows and locked slips; neither checkout nor payroll lock reads them.
DROP TRIGGER IF EXISTS payroll_guard_checkout_open_break_insert;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payroll_guard_checkout_open_break_update;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payroll_lock_open_break_guard;
