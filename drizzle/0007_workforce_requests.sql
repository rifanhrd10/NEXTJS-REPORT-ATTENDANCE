PRAGMA foreign_keys = ON;

CREATE TABLE `workforce_requests` (
  `id` text PRIMARY KEY NOT NULL,
  `employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `outlet_id` text NOT NULL REFERENCES `outlets`(`id`),
  `kind` text NOT NULL CHECK (`kind` IN ('leave','permission','sick','correction')),
  `start_date` text NOT NULL,
  `end_date` text NOT NULL,
  `reason` text NOT NULL,
  `paid` integer NOT NULL DEFAULT 0 CHECK (`paid` IN (0,1)),
  `correction_records_json` text,
  `correction_snapshot_json` text,
  `status` text NOT NULL DEFAULT 'pending' CHECK (`status` IN ('pending','approved','rejected','cancelled')),
  `created_by_type` text NOT NULL CHECK (`created_by_type` IN ('employee','admin')),
  `created_by_admin_id` text REFERENCES `admins`(`id`),
  `decided_by_admin_id` text REFERENCES `admins`(`id`),
  `decided_at` text,
  `decision_note` text,
  `capacity_override_reason` text,
  `approved_days` integer NOT NULL DEFAULT 0 CHECK (`approved_days` >= 0),
  `attachment_key` text,
  `attachment_name` text,
  `attachment_type` text,
  `attachment_size` integer,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (`start_date` <= `end_date`),
  CHECK ((`kind` = 'correction' AND `start_date` = `end_date` AND `paid` = 0 AND `correction_records_json` IS NOT NULL AND `correction_snapshot_json` IS NOT NULL) OR (`kind` <> 'correction' AND `correction_records_json` IS NULL AND `correction_snapshot_json` IS NULL)),
  CHECK ((`created_by_type` = 'admin' AND `created_by_admin_id` IS NOT NULL) OR (`created_by_type` = 'employee' AND `created_by_admin_id` IS NULL))
);
CREATE INDEX `workforce_requests_employee_date_idx` ON `workforce_requests` (`employee_id`,`start_date`,`end_date`);
CREATE INDEX `workforce_requests_outlet_status_idx` ON `workforce_requests` (`outlet_id`,`status`,`start_date`);

CREATE TABLE `workforce_absences` (
  `id` text PRIMARY KEY NOT NULL,
  `request_id` text NOT NULL REFERENCES `workforce_requests`(`id`),
  `employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `outlet_id` text NOT NULL REFERENCES `outlets`(`id`),
  `work_date` text NOT NULL,
  `kind` text NOT NULL CHECK (`kind` IN ('leave','permission','sick')),
  `paid` integer NOT NULL DEFAULT 0 CHECK (`paid` IN (0,1)),
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX `workforce_absences_employee_day_idx` ON `workforce_absences` (`employee_id`,`work_date`);
CREATE INDEX `workforce_absences_outlet_day_idx` ON `workforce_absences` (`outlet_id`,`work_date`);
CREATE TRIGGER `workforce_absence_attendance_guard`
BEFORE INSERT ON `workforce_absences`
WHEN EXISTS (
  SELECT 1 FROM `attendance_records`
  WHERE `employee_id` = NEW.`employee_id` AND `work_date` = NEW.`work_date`
    AND `deleted` = 0 AND `type` IN ('Masuk','Pulang')
)
BEGIN
  SELECT RAISE(ABORT, 'ACTIVE_ATTENDANCE');
END;
CREATE TRIGGER `attendance_mobile_absence_guard`
BEFORE INSERT ON `attendance_records`
WHEN NEW.`source` = 'mobile' AND NEW.`deleted` = 0 AND NEW.`type` = 'Masuk'
  AND EXISTS (
    SELECT 1 FROM `workforce_absences`
    WHERE `employee_id` = NEW.`employee_id` AND `work_date` = NEW.`work_date`
  )
BEGIN
  SELECT RAISE(ABORT, 'ABSENCE_CONFLICT');
END;


CREATE TABLE `workforce_entitlements` (
  `id` text PRIMARY KEY NOT NULL,
  `employee_id` text NOT NULL REFERENCES `employees`(`id`),
  `kind` text NOT NULL CHECK (`kind` IN ('leave','permission','sick')),
  `granted_days` integer NOT NULL CHECK (`granted_days` > 0),
  `remaining_days` integer NOT NULL CHECK (`remaining_days` >= 0 AND `remaining_days` <= `granted_days`),
  `valid_from` text NOT NULL,
  `expires_on` text NOT NULL,
  `note` text NOT NULL,
  `created_by_admin_id` text NOT NULL REFERENCES `admins`(`id`),
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (`valid_from` <= `expires_on`)
);
CREATE INDEX `workforce_entitlements_employee_validity_idx` ON `workforce_entitlements` (`employee_id`,`kind`,`valid_from`,`expires_on`);

CREATE TABLE `workforce_entitlement_usage` (
  `id` text PRIMARY KEY NOT NULL,
  `entitlement_id` text NOT NULL REFERENCES `workforce_entitlements`(`id`),
  `request_id` text NOT NULL REFERENCES `workforce_requests`(`id`),
  `days` integer NOT NULL CHECK (`days` > 0),
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX `workforce_entitlement_usage_grant_request_idx` ON `workforce_entitlement_usage` (`entitlement_id`,`request_id`);
CREATE INDEX `workforce_entitlement_usage_request_idx` ON `workforce_entitlement_usage` (`request_id`);
CREATE TRIGGER `workforce_usage_balance_guard`
BEFORE INSERT ON `workforce_entitlement_usage`
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM `workforce_entitlements`
    WHERE `id` = NEW.`entitlement_id` AND `remaining_days` >= NEW.`days`
  ) THEN RAISE(ABORT, 'WORKFORCE_INSUFFICIENT_BALANCE') END;
END;

CREATE TABLE `workforce_approver_delegations` (
  `id` text PRIMARY KEY NOT NULL,
  `principal_admin_id` text NOT NULL REFERENCES `admins`(`id`),
  `delegate_admin_id` text NOT NULL REFERENCES `admins`(`id`),
  `outlet_id` text NOT NULL REFERENCES `outlets`(`id`),
  `valid_from` text NOT NULL,
  `valid_to` text NOT NULL,
  `reason` text NOT NULL,
  `created_by_admin_id` text NOT NULL REFERENCES `admins`(`id`),
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (`principal_admin_id` <> `delegate_admin_id`),
  CHECK (`valid_from` <= `valid_to`)
);
CREATE INDEX `workforce_delegations_delegate_dates_idx` ON `workforce_approver_delegations` (`delegate_admin_id`,`valid_from`,`valid_to`);
CREATE UNIQUE INDEX `workforce_delegations_unique_idx` ON `workforce_approver_delegations` (`principal_admin_id`,`delegate_admin_id`,`outlet_id`,`valid_from`,`valid_to`);

CREATE TABLE `workforce_decision_claims` (
  `request_id` text PRIMARY KEY NOT NULL REFERENCES `workforce_requests`(`id`),
  `actor_admin_id` text NOT NULL REFERENCES `admins`(`id`),
  `source_token` text,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER `workforce_approval_claim_guard`
BEFORE UPDATE OF `status` ON `workforce_requests`
WHEN NEW.`status` = 'approved' AND OLD.`status` = 'pending'
  AND NOT EXISTS (SELECT 1 FROM `workforce_decision_claims` WHERE `request_id` = NEW.`id` AND `source_token` IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'APPROVAL_SOURCE_STALE');
END;

CREATE TRIGGER `attendance_adjustments_immutable_update` BEFORE UPDATE ON `attendance_adjustments`
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_ADJUSTMENT_IMMUTABLE'); END;
CREATE TRIGGER `attendance_adjustments_immutable_delete` BEFORE DELETE ON `attendance_adjustments`
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_ADJUSTMENT_IMMUTABLE'); END;
