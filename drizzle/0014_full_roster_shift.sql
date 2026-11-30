-- Temporarily remove external triggers that query the table so SQLite can rename the replacement.
DROP TRIGGER IF EXISTS roster_guard_mobile_checkin;
--> statement-breakpoint
DROP TRIGGER IF EXISTS payroll_lock_unpaired_monthly_guard;
--> statement-breakpoint
CREATE TABLE `roster_assignments_next` (
  `id` text PRIMARY KEY NOT NULL,
  `employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `outlet_id` text NOT NULL REFERENCES `outlets`(`id`),
  `work_date` text NOT NULL CHECK (`work_date` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  `shift_key` text NOT NULL CHECK (`shift_key` IN ('shift1','shift2','shiftFull')),
  `kind` text NOT NULL DEFAULT 'work' CHECK (`kind` IN ('work','off')),
  `start` text NOT NULL CHECK (`start` GLOB '[0-2][0-9]:[0-5][0-9]'),
  `end` text NOT NULL CHECK (`end` GLOB '[0-2][0-9]:[0-5][0-9]'),
  `start_at` integer NOT NULL,
  `end_at` integer NOT NULL,
  `reason` text NOT NULL,
  `actor_admin_id` text NOT NULL REFERENCES `admins`(`id`),
  `version` integer NOT NULL DEFAULT 1 CHECK (`version` > 0),
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
INSERT INTO roster_assignments_next (id, employee_id, outlet_id, work_date, shift_key, kind, start, end, start_at, end_at, reason, actor_admin_id, version, created_at, updated_at)
SELECT id, employee_id, outlet_id, work_date, shift_key, kind, start, end, start_at, end_at, reason, actor_admin_id, version, created_at, updated_at
FROM roster_assignments;
--> statement-breakpoint
DROP TABLE roster_assignments;
--> statement-breakpoint
ALTER TABLE roster_assignments_next RENAME TO roster_assignments;
--> statement-breakpoint
CREATE UNIQUE INDEX `roster_employee_date_uidx` ON `roster_assignments` (`employee_id`,`work_date`);
--> statement-breakpoint
CREATE INDEX `roster_outlet_date_idx` ON `roster_assignments` (`outlet_id`,`work_date`,`shift_key`);
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_roster_insert`
BEFORE INSERT ON `roster_assignments`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id`=NEW.`employee_id` AND l.`work_date`=NEW.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_roster_update`
BEFORE UPDATE ON `roster_assignments`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE (l.`employee_id`=OLD.`employee_id` AND l.`work_date`=OLD.`work_date`) OR (l.`employee_id`=NEW.`employee_id` AND l.`work_date`=NEW.`work_date`))
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `payroll_guard_roster_delete`
BEFORE DELETE ON `roster_assignments`
WHEN EXISTS (SELECT 1 FROM `payroll_employee_lock_days` l WHERE l.`employee_id`=OLD.`employee_id` AND l.`work_date`=OLD.`work_date`)
BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END;
--> statement-breakpoint
CREATE TRIGGER `attendance_guard_roster_insert`
BEFORE INSERT ON `roster_assignments`
WHEN EXISTS (SELECT 1 FROM `attendance_records` a WHERE a.`employee_id`=NEW.`employee_id` AND a.`work_date`=NEW.`work_date` AND a.`source`='mobile' AND a.`deleted`=0)
BEGIN SELECT RAISE(ABORT, 'ATTENDANCE_EXISTS'); END;
--> statement-breakpoint
CREATE TRIGGER `attendance_guard_roster_update`
BEFORE UPDATE ON `roster_assignments`
WHEN EXISTS (SELECT 1 FROM `attendance_records` a WHERE a.`employee_id`=OLD.`employee_id` AND a.`work_date`=OLD.`work_date` AND a.`source`='mobile' AND a.`deleted`=0)
  OR EXISTS (SELECT 1 FROM `attendance_records` a WHERE a.`employee_id`=NEW.`employee_id` AND a.`work_date`=NEW.`work_date` AND a.`source`='mobile' AND a.`deleted`=0)
BEGIN SELECT RAISE(ABORT, 'ATTENDANCE_EXISTS'); END;
--> statement-breakpoint
CREATE TRIGGER `attendance_guard_roster_delete`
BEFORE DELETE ON `roster_assignments`
WHEN EXISTS (SELECT 1 FROM `attendance_records` a WHERE a.`employee_id`=OLD.`employee_id` AND a.`work_date`=OLD.`work_date` AND a.`source`='mobile' AND a.`deleted`=0)
BEGIN SELECT RAISE(ABORT, 'ATTENDANCE_EXISTS'); END;
--> statement-breakpoint
CREATE TRIGGER `roster_overlap_insert`
BEFORE INSERT ON `roster_assignments`
WHEN NEW.`kind`='work' AND EXISTS (
  SELECT 1 FROM `roster_assignments` r WHERE r.`employee_id`=NEW.`employee_id` AND r.`id`<>NEW.`id` AND r.`kind`='work'
    AND r.`start_at` < NEW.`end_at` AND NEW.`start_at` < r.`end_at`
)
BEGIN SELECT RAISE(ABORT, 'SHIFT_OVERLAP'); END;
--> statement-breakpoint
CREATE TRIGGER `roster_overlap_update`
BEFORE UPDATE ON `roster_assignments`
WHEN NEW.`kind`='work' AND EXISTS (
  SELECT 1 FROM `roster_assignments` r WHERE r.`employee_id`=NEW.`employee_id` AND r.`id`<>NEW.`id` AND r.`kind`='work'
    AND r.`start_at` < NEW.`end_at` AND NEW.`start_at` < r.`end_at`
)
BEGIN SELECT RAISE(ABORT, 'SHIFT_OVERLAP'); END;
--> statement-breakpoint
CREATE TRIGGER `workforce_guard_roster_insert`
BEFORE INSERT ON `roster_assignments`
WHEN NEW.`kind`='work' AND EXISTS (SELECT 1 FROM `workforce_absences` w WHERE w.`employee_id`=NEW.`employee_id` AND w.`work_date`=NEW.`work_date`)
BEGIN SELECT RAISE(ABORT, 'APPROVED_ABSENCE'); END;
--> statement-breakpoint
CREATE TRIGGER `workforce_guard_roster_update`
BEFORE UPDATE ON `roster_assignments`
WHEN NEW.`kind`='work' AND EXISTS (SELECT 1 FROM `workforce_absences` w WHERE w.`employee_id`=NEW.`employee_id` AND w.`work_date`=NEW.`work_date`)
BEGIN SELECT RAISE(ABORT, 'APPROVED_ABSENCE'); END;
--> statement-breakpoint
CREATE TRIGGER `roster_active_swap_delete`
BEFORE DELETE ON `roster_assignments`
WHEN EXISTS (
  SELECT 1 FROM `shift_swap_requests` s WHERE s.`status` IN ('pending_counterpart','accepted')
    AND (s.`requester_assignment_id`=OLD.`id` OR s.`counterpart_assignment_id`=OLD.`id`)
)
BEGIN SELECT RAISE(ABORT, 'SWAP_PENDING'); END;
--> statement-breakpoint
CREATE TRIGGER `roster_guard_mobile_checkin`
BEFORE INSERT ON `attendance_records`
WHEN NEW.`source`='mobile' AND NEW.`type`='Masuk' AND NOT EXISTS (
  SELECT 1 FROM `roster_assignments` r
  WHERE r.`employee_id`=NEW.`employee_id` AND r.`work_date`=NEW.`work_date` AND r.`kind`='work'
    AND r.`outlet_id`=NEW.`outlet_id` AND r.`shift_key`=NEW.`shift_key`
    AND r.`start`=NEW.`shift_start` AND r.`end`=NEW.`shift_end`
)
BEGIN SELECT RAISE(ABORT, 'ROSTER_CHANGED'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS payroll_lock_unpaired_monthly_guard BEFORE INSERT ON payroll_employee_lock_days
      WHEN EXISTS (SELECT 1 FROM payroll_periods p
        JOIN payroll_monthly_rates m ON m.payroll_outlet_id=p.outlet_id
        JOIN payroll_rates r ON r.id=m.rate_id AND r.employee_id=NEW.employee_id
        WHERE p.id=NEW.period_id AND NEW.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31'))
      AND (
        (SELECT COUNT(*) FROM attendance_records a WHERE a.employee_id=NEW.employee_id AND a.work_date=NEW.work_date AND a.deleted=0 AND a.type='Masuk')
        <> (SELECT COUNT(*) FROM attendance_records a WHERE a.employee_id=NEW.employee_id AND a.work_date=NEW.work_date AND a.deleted=0 AND a.type='Pulang')
      AND NOT (
        (SELECT COUNT(*) FROM attendance_records a WHERE a.employee_id=NEW.employee_id AND a.work_date=NEW.work_date AND a.deleted=0 AND a.type IN ('Masuk','Pulang'))=1
        AND EXISTS (SELECT 1 FROM roster_assignments r
          WHERE r.employee_id=NEW.employee_id AND r.work_date=NEW.work_date AND r.kind='work')
      )) BEGIN SELECT RAISE(ABORT, 'PAYROLL_UNPAIRED_ATTENDANCE'); END;
