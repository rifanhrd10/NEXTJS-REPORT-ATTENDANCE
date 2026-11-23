CREATE TABLE `payroll_rates` (
  `id` text PRIMARY KEY NOT NULL,
  `employee_id` text NOT NULL,
  `regular_daily_rate` integer CHECK (`regular_daily_rate` IS NULL OR `regular_daily_rate` >= 0),
  `overtime_hourly_rate` integer NOT NULL CHECK (`overtime_hourly_rate` >= 0),
  `late_grace_minutes` integer NOT NULL DEFAULT 10 CHECK (`late_grace_minutes` >= 0),
  `late_deduction` integer NOT NULL DEFAULT 10000 CHECK (`late_deduction` >= 0),
  `forfeit_after_minutes` integer DEFAULT 20 CHECK (`forfeit_after_minutes` IS NULL OR `forfeit_after_minutes` >= 0),
  `currency` text NOT NULL DEFAULT 'IDR',
  `effective_from` text NOT NULL,
  `effective_to` text,
  `created_by_admin_id` text NOT NULL,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`),
  FOREIGN KEY (`created_by_admin_id`) REFERENCES `admins`(`id`),
  CHECK (`effective_to` IS NULL OR `effective_to` >= `effective_from`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_rates_employee_effective_idx` ON `payroll_rates` (`employee_id`,`effective_from`);
--> statement-breakpoint
CREATE INDEX `payroll_rates_lookup_idx` ON `payroll_rates` (`employee_id`,`effective_from`,`effective_to`);
--> statement-breakpoint
CREATE TABLE `overtime_requests` (
  `id` text PRIMARY KEY NOT NULL,
  `employee_id` text NOT NULL,
  `outlet_id` text NOT NULL,
  `work_date` text NOT NULL,
  `requested_start` text NOT NULL,
  `requested_end` text NOT NULL,
  `reason` text NOT NULL,
  `status` text NOT NULL DEFAULT 'pending' CHECK (`status` IN ('pending','approved','rejected','cancelled')),
  `approved_start` text,
  `approved_end` text,
  `decision_reason` text,
  `decided_by_admin_id` text,
  `decided_at` text,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`),
  FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`),
  FOREIGN KEY (`decided_by_admin_id`) REFERENCES `admins`(`id`),
  CHECK ((`status` = 'approved' AND `approved_start` IS NOT NULL AND `approved_end` IS NOT NULL) OR `status` <> 'approved')
);
--> statement-breakpoint
CREATE INDEX `overtime_requests_employee_day_idx` ON `overtime_requests` (`employee_id`,`work_date`,`status`);
--> statement-breakpoint
CREATE INDEX `overtime_requests_outlet_day_idx` ON `overtime_requests` (`outlet_id`,`work_date`,`status`);
--> statement-breakpoint
CREATE UNIQUE INDEX `overtime_requests_one_active_day_idx` ON `overtime_requests` (`employee_id`,`work_date`) WHERE `status` IN ('pending','approved');
--> statement-breakpoint
CREATE TABLE `employee_breaks` (
  `id` text PRIMARY KEY NOT NULL,
  `employee_id` text NOT NULL,
  `outlet_id` text NOT NULL,
  `work_date` text NOT NULL,
  `started_at` text NOT NULL,
  `ended_at` text,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`),
  FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`),
  CHECK (`ended_at` IS NULL OR `ended_at` >= `started_at`)
);
--> statement-breakpoint
CREATE INDEX `employee_breaks_employee_day_idx` ON `employee_breaks` (`employee_id`,`work_date`,`started_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `employee_breaks_one_open_idx` ON `employee_breaks` (`employee_id`) WHERE `ended_at` IS NULL;
--> statement-breakpoint
CREATE TABLE `payroll_periods` (
  `id` text PRIMARY KEY NOT NULL,
  `outlet_id` text NOT NULL,
  `date_from` text NOT NULL,
  `date_to` text NOT NULL,
  `status` text NOT NULL DEFAULT 'preview' CHECK (`status` IN ('preview','locked')),
  `created_by_admin_id` text NOT NULL,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `locked_by_admin_id` text,
  `locked_at` text,
  `expected_lock_days` integer NOT NULL DEFAULT 0,
  FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`),
  FOREIGN KEY (`created_by_admin_id`) REFERENCES `admins`(`id`),
  FOREIGN KEY (`locked_by_admin_id`) REFERENCES `admins`(`id`),
  CHECK (`date_to` >= `date_from`),
  CHECK ((`status` = 'locked' AND `locked_at` IS NOT NULL AND `locked_by_admin_id` IS NOT NULL) OR `status` = 'preview')
);
--> statement-breakpoint
CREATE INDEX `payroll_periods_outlet_range_idx` ON `payroll_periods` (`outlet_id`,`date_from`,`date_to`,`status`);
--> statement-breakpoint
CREATE TABLE `payroll_period_days` (
  `outlet_id` text NOT NULL,
  `work_date` text NOT NULL,
  `period_id` text NOT NULL,
  FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`),
  FOREIGN KEY (`period_id`) REFERENCES `payroll_periods`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_period_days_outlet_day_idx` ON `payroll_period_days` (`outlet_id`,`work_date`);
--> statement-breakpoint
CREATE INDEX `payroll_period_days_period_idx` ON `payroll_period_days` (`period_id`);
--> statement-breakpoint
CREATE TABLE `payroll_slips` (
  `id` text PRIMARY KEY NOT NULL,
  `period_id` text NOT NULL,
  `employee_id` text NOT NULL,
  `outlet_id` text NOT NULL,
  `snapshot_json` text NOT NULL,
  `regular_amount` integer NOT NULL CHECK (`regular_amount` >= 0),
  `overtime_amount` integer NOT NULL CHECK (`overtime_amount` >= 0),
  `deductions_amount` integer NOT NULL CHECK (`deductions_amount` >= 0),
  `original_net_amount` integer NOT NULL,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`period_id`) REFERENCES `payroll_periods`(`id`),
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`),
  FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_slips_period_employee_idx` ON `payroll_slips` (`period_id`,`employee_id`);
--> statement-breakpoint
CREATE INDEX `payroll_slips_employee_idx` ON `payroll_slips` (`employee_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `payroll_adjustments` (
  `id` text PRIMARY KEY NOT NULL,
  `slip_id` text NOT NULL,
  `amount` integer NOT NULL CHECK (`amount` <> 0),
  `reason` text NOT NULL,
  `created_by_admin_id` text NOT NULL,
  `request_id` text NOT NULL,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`slip_id`) REFERENCES `payroll_slips`(`id`),
  FOREIGN KEY (`created_by_admin_id`) REFERENCES `admins`(`id`)
);
--> statement-breakpoint
CREATE INDEX `payroll_adjustments_slip_idx` ON `payroll_adjustments` (`slip_id`,`created_at`);

--> statement-breakpoint
CREATE TABLE `payroll_employee_lock_days` (
  `employee_id` text NOT NULL,
  `work_date` text NOT NULL,
  `period_id` text NOT NULL,
  `slip_id` text NOT NULL,
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`),
  FOREIGN KEY (`period_id`) REFERENCES `payroll_periods`(`id`),
  FOREIGN KEY (`slip_id`) REFERENCES `payroll_slips`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_employee_lock_days_unique_idx` ON `payroll_employee_lock_days` (`employee_id`,`work_date`);
--> statement-breakpoint
CREATE INDEX `payroll_employee_lock_days_period_idx` ON `payroll_employee_lock_days` (`period_id`);
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_attendance_insert`
BEFORE INSERT ON `attendance_records`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id` = NEW.`employee_id` AND l.`work_date` = NEW.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_checkout_open_break_insert`
BEFORE INSERT ON `attendance_records`
WHEN NEW.`type` = 'Pulang' AND EXISTS (SELECT 1 FROM `employee_breaks` b WHERE b.`employee_id` = NEW.`employee_id` AND b.`ended_at` IS NULL)
BEGIN SELECT RAISE(ABORT, 'OPEN_BREAK'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_checkout_open_break_update`
BEFORE UPDATE OF `type` ON `attendance_records`
WHEN NEW.`type` = 'Pulang' AND EXISTS (SELECT 1 FROM `employee_breaks` b WHERE b.`employee_id` = NEW.`employee_id` AND b.`ended_at` IS NULL)
BEGIN SELECT RAISE(ABORT, 'OPEN_BREAK'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_attendance_update`
BEFORE UPDATE ON `attendance_records`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE (l.`employee_id` = OLD.`employee_id` AND l.`work_date` = OLD.`work_date`) OR (l.`employee_id` = NEW.`employee_id` AND l.`work_date` = NEW.`work_date`))
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_attendance_delete`
BEFORE DELETE ON `attendance_records`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id` = OLD.`employee_id` AND l.`work_date` = OLD.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_attendance_adjustment_insert`
BEFORE INSERT ON `attendance_adjustments`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id` = NEW.`employee_id` AND l.`work_date` = NEW.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_break_insert`
BEFORE INSERT ON `employee_breaks`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id` = NEW.`employee_id` AND l.`work_date` = NEW.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_break_update`
BEFORE UPDATE ON `employee_breaks`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id` = OLD.`employee_id` AND l.`work_date` = OLD.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_overtime_insert`
BEFORE INSERT ON `overtime_requests`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id` = NEW.`employee_id` AND l.`work_date` = NEW.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_overtime_update`
BEFORE UPDATE ON `overtime_requests`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id` = OLD.`employee_id` AND l.`work_date` = OLD.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_slips_immutable_update`
BEFORE UPDATE ON `payroll_slips`
BEGIN SELECT RAISE(ABORT, 'PAYROLL_SLIP_IMMUTABLE'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_slips_immutable_delete`
BEFORE DELETE ON `payroll_slips`
BEGIN SELECT RAISE(ABORT, 'PAYROLL_SLIP_IMMUTABLE'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_locked_period_immutable_update`
BEFORE UPDATE ON `payroll_periods`
WHEN OLD.`status` = 'locked'
BEGIN SELECT RAISE(ABORT, 'PAYROLL_PERIOD_IMMUTABLE'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_adjustments_immutable_update`
BEFORE UPDATE ON `payroll_adjustments`
BEGIN SELECT RAISE(ABORT, 'PAYROLL_ADJUSTMENT_IMMUTABLE'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_adjustments_immutable_delete`
BEFORE DELETE ON `payroll_adjustments`
BEGIN SELECT RAISE(ABORT, 'PAYROLL_ADJUSTMENT_IMMUTABLE'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_lock_expected_days`
BEFORE UPDATE OF `status` ON `payroll_periods`
WHEN NEW.`status` = 'locked' AND (SELECT COUNT(*) FROM `payroll_employee_lock_days` l WHERE l.`period_id` = NEW.`id`) <> NEW.`expected_lock_days`
BEGIN SELECT RAISE(ABORT, 'PAYROLL_SOURCE_CHANGED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_locked_period_immutable_delete`
BEFORE DELETE ON `payroll_periods`
WHEN OLD.`status` = 'locked'
BEGIN SELECT RAISE(ABORT, 'PAYROLL_PERIOD_IMMUTABLE'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_lock_pending_guard`
BEFORE INSERT ON `payroll_employee_lock_days`
WHEN EXISTS (SELECT 1 FROM `overtime_requests` o WHERE o.`employee_id`=NEW.`employee_id` AND o.`work_date`=NEW.`work_date` AND o.`status`='pending')
  OR EXISTS (SELECT 1 FROM `workforce_requests` w WHERE w.`employee_id`=NEW.`employee_id` AND w.`start_date`<=NEW.`work_date` AND w.`end_date`>=NEW.`work_date` AND w.`status`='pending')
BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_lock_open_break_guard`
BEFORE INSERT ON `payroll_employee_lock_days`
WHEN EXISTS (SELECT 1 FROM `employee_breaks` b WHERE b.`employee_id`=NEW.`employee_id` AND b.`work_date`=NEW.`work_date` AND b.`ended_at` IS NULL)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_OPEN_BREAK'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_lock_unpaired_attendance_guard`
BEFORE INSERT ON `payroll_employee_lock_days`
WHEN (SELECT COUNT(*) FROM `attendance_records` a WHERE a.`employee_id`=NEW.`employee_id` AND a.`work_date`=NEW.`work_date` AND a.`deleted`=0 AND a.`type`='Masuk')
  <> (SELECT COUNT(*) FROM `attendance_records` a WHERE a.`employee_id`=NEW.`employee_id` AND a.`work_date`=NEW.`work_date` AND a.`deleted`=0 AND a.`type`='Pulang')
BEGIN SELECT RAISE(ABORT, 'PAYROLL_UNPAIRED_ATTENDANCE'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_period_pending_guard`
BEFORE UPDATE OF `status` ON `payroll_periods`
WHEN NEW.`status`='locked' AND (
  EXISTS (SELECT 1 FROM `overtime_requests` o WHERE o.`outlet_id`=NEW.`outlet_id` AND o.`work_date` BETWEEN NEW.`date_from` AND NEW.`date_to` AND o.`status`='pending')
  OR EXISTS (SELECT 1 FROM `workforce_requests` w WHERE w.`outlet_id`=NEW.`outlet_id` AND w.`start_date`<=NEW.`date_to` AND w.`end_date`>=NEW.`date_from` AND w.`status`='pending')
)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END;