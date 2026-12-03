CREATE TABLE IF NOT EXISTS payroll_meal_rates (
  rate_id TEXT PRIMARY KEY NOT NULL REFERENCES payroll_monthly_rates(rate_id) ON DELETE CASCADE,
  daily_amount INTEGER NOT NULL CHECK (daily_amount BETWEEN 0 AND 1000000000)
);
