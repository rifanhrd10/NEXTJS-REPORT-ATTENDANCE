-- Overtime requests remain historical archive rows, not payroll blockers.
DROP TRIGGER IF EXISTS payroll_lock_pending_guard;
--> statement-breakpoint
CREATE TRIGGER payroll_lock_pending_guard BEFORE INSERT ON payroll_employee_lock_days
WHEN EXISTS (
  SELECT 1 FROM workforce_requests w
  WHERE w.employee_id=NEW.employee_id AND w.start_date<=NEW.work_date
    AND w.end_date>=NEW.work_date AND w.status='pending'
)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payroll_period_pending_guard;
--> statement-breakpoint
CREATE TRIGGER payroll_period_pending_guard BEFORE UPDATE OF status ON payroll_periods
WHEN NEW.status='locked' AND EXISTS (
  SELECT 1 FROM workforce_requests w
  WHERE w.outlet_id=NEW.outlet_id AND w.start_date<=NEW.date_to
    AND w.end_date>=NEW.date_from AND w.status='pending'
)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END;
