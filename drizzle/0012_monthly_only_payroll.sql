DROP INDEX IF EXISTS `payroll_rates_employee_effective_idx`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `payroll_rates_no_overlap`;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payroll_monthly_rates_no_overlap BEFORE INSERT ON payroll_monthly_rates
  WHEN EXISTS (
    SELECT 1 FROM payroll_rates n JOIN payroll_rates r ON r.employee_id=n.employee_id
    JOIN payroll_monthly_rates m ON m.rate_id=r.id
    WHERE n.id=NEW.rate_id AND COALESCE(r.effective_to,'9999-12-31')>=n.effective_from
      AND COALESCE(n.effective_to,'9999-12-31')>=r.effective_from
  ) BEGIN SELECT RAISE(ABORT, 'PAYROLL_RATE_OVERLAP'); END;