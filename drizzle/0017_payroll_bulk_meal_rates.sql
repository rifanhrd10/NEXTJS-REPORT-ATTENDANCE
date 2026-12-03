CREATE TABLE IF NOT EXISTS payroll_bulk_meal_rates (
  employee_id TEXT NOT NULL REFERENCES employees(id),
  effective_from TEXT NOT NULL,
  daily_amount INTEGER NOT NULL CHECK (daily_amount BETWEEN 0 AND 1000000000),
  revision TEXT NOT NULL,
  PRIMARY KEY (employee_id,effective_from)
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payroll_bulk_meal_no_locked_dates BEFORE INSERT ON payroll_bulk_meal_rates
WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=NEW.employee_id AND l.work_date>=NEW.effective_from)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
