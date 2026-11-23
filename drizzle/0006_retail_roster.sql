PRAGMA foreign_keys=ON;
--> statement-breakpoint
CREATE TABLE `roster_assignments` (
  `id` text PRIMARY KEY NOT NULL,
  `employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `outlet_id` text NOT NULL REFERENCES `outlets`(`id`),
  `work_date` text NOT NULL CHECK (`work_date` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  `shift_key` text NOT NULL CHECK (`shift_key` IN ('shift1','shift2')),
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
CREATE UNIQUE INDEX `roster_employee_date_uidx` ON `roster_assignments` (`employee_id`,`work_date`);
--> statement-breakpoint
CREATE INDEX `roster_outlet_date_idx` ON `roster_assignments` (`outlet_id`,`work_date`,`shift_key`);
--> statement-breakpoint
CREATE TABLE `staffing_requirements` (
  `id` text PRIMARY KEY NOT NULL,
  `outlet_id` text NOT NULL REFERENCES `outlets`(`id`),
  `shift_key` text NOT NULL CHECK (`shift_key` IN ('shift1','shift2')),
  `position` text NOT NULL DEFAULT '*',
  `minimum` integer NOT NULL CHECK (`minimum` >= 0),
  `created_by_admin_id` text NOT NULL REFERENCES `admins`(`id`),
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staffing_requirement_scope_uidx` ON `staffing_requirements` (`outlet_id`,`shift_key`,`position`);
--> statement-breakpoint
CREATE TABLE `shift_swap_requests` (
  `id` text PRIMARY KEY NOT NULL,
  `requester_employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `counterpart_employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `requester_assignment_id` text NOT NULL,
  `counterpart_assignment_id` text NOT NULL,
  `requester_assignment_version` integer NOT NULL,
  `counterpart_assignment_version` integer NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('pending_counterpart','accepted','approved','rejected','cancelled')),
  `reason` text NOT NULL,
  `decided_by_admin_id` text REFERENCES `admins`(`id`),
  `admin_note` text,
  `counterpart_responded_at` text,
  `decided_at` text,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (`requester_employee_id` <> `counterpart_employee_id`),
  CHECK (`requester_assignment_id` <> `counterpart_assignment_id`)
);
--> statement-breakpoint
CREATE INDEX `swap_requester_status_idx` ON `shift_swap_requests` (`requester_employee_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `swap_counterpart_status_idx` ON `shift_swap_requests` (`counterpart_employee_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `roster_change_history` (
  `id` text PRIMARY KEY NOT NULL,
  `assignment_id` text,
  `employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `work_date` text NOT NULL,
  `action` text NOT NULL CHECK (`action` IN ('created','updated','deleted','swap')),
  `before_json` text,
  `after_json` text,
  `reason` text NOT NULL,
  `actor_type` text NOT NULL CHECK (`actor_type` IN ('admin','employee')),
  `actor_id` text NOT NULL,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX `roster_history_employee_date_idx` ON `roster_change_history` (`employee_id`,`work_date`,`created_at`);
--> statement-breakpoint
-- Payroll migration 0008 creates payroll_employee_lock_days before application writes begin.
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
CREATE TRIGGER `roster_active_swap_insert`
BEFORE INSERT ON `shift_swap_requests`
WHEN EXISTS (
  SELECT 1 FROM `shift_swap_requests` s WHERE s.`status` IN ('pending_counterpart','accepted')
    AND (s.`requester_assignment_id` IN (NEW.`requester_assignment_id`,NEW.`counterpart_assignment_id`)
      OR s.`counterpart_assignment_id` IN (NEW.`requester_assignment_id`,NEW.`counterpart_assignment_id`))
)
BEGIN SELECT RAISE(ABORT, 'SWAP_PENDING'); END;
--> statement-breakpoint
CREATE TRIGGER `roster_active_swap_delete`
BEFORE DELETE ON `roster_assignments`
WHEN EXISTS (
  SELECT 1 FROM `shift_swap_requests` s WHERE s.`status` IN ('pending_counterpart','accepted')
    AND (s.`requester_assignment_id`=OLD.`id` OR s.`counterpart_assignment_id`=OLD.`id`)
)
BEGIN SELECT RAISE(ABORT, 'SWAP_PENDING'); END;
