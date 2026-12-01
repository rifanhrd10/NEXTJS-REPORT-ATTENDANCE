CREATE TABLE IF NOT EXISTS payroll_additions (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES payroll_periods(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  label TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS payroll_additions_period_idx ON payroll_additions(period_id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payroll_additions_guard_insert BEFORE INSERT ON payroll_additions
WHEN (SELECT status FROM payroll_periods WHERE id=NEW.period_id)='locked'
BEGIN SELECT RAISE(ABORT, 'PAYROLL_ALREADY_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payroll_additions_guard_update BEFORE UPDATE ON payroll_additions
WHEN EXISTS (SELECT 1 FROM payroll_periods WHERE id IN (OLD.period_id,NEW.period_id) AND status='locked')
BEGIN SELECT RAISE(ABORT, 'PAYROLL_ALREADY_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payroll_additions_guard_delete BEFORE DELETE ON payroll_additions
WHEN (SELECT status FROM payroll_periods WHERE id=OLD.period_id)='locked'
BEGIN SELECT RAISE(ABORT, 'PAYROLL_ALREADY_LOCKED'); END;
