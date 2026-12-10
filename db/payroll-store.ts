import { ApiProblem } from "../app/api/_lib/http";
import { dateInZone, shiftDate, zonedInstant } from "../app/operations/time";
import { deductionAmount, deductionRules, type AttendanceDeductionPolicy, type DeductionKey, type DeductionRates } from "../app/operations/attendance-deductions";
import { effectiveMealAmount } from "../app/operations/payroll-meal";
import { isValidCutoffDay, payrollCycleForDate } from "../app/operations/payroll-period";
import { listAttendanceRecords, listAdminMasterData, type ApiAttendanceRecord } from "./attendance-store";
import { appendAuditLog, type AuditActor } from "./audit-store";
import { getD1, type D1DatabaseLike, type D1PreparedStatementLike } from "./runtime";
import { ensureRosterSchema, type RosterAssignment } from "./roster-store";
import { listApprovedAbsences, type ApprovedAbsence } from "./workforce-store";

export type PayrollRate = {
  id: string;
  employeeId: string;
  monthlyBaseSalary: number;
  mealAllowanceDaily: number | null;
  payrollOutletId: string;
  overtimeHourlyRate: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
};

export type BulkMealRate = { employeeId: string; effectiveFrom: string; dailyAmount: number; revision: string };

export type OvertimeEntry = {
  id: string;
  employeeId: string;
  employeeName: string;
  outletId: string;
  outletName: string;
  workTimezone: string;
  workDate: string;
  scheduledEnd: string;
  checkIn: string;
  checkOut: string;
  actualMinutes: number;
  payableMinutes: number;
};

export type PayrollDayItem = {
  workDate: string;
  rosterStart: string | null;
  rosterEnd: string | null;
  absenceKind: ApprovedAbsence["kind"] | null;
  absencePaid: boolean;
  scheduledMinutes: number;
  actualRegularMinutes: number;
  payableRegularMinutes: number;
  /** Present only in preserved historical snapshots. */
  approvedOvertimeMinutes?: number;
  actualOvertimeMinutes: number;
  payableOvertimeMinutes: number;
  /** Present only in preserved historical snapshots. */
  breakMinutes?: number;
  regularAmount: number;
  overtimeAmount: number;
  mealAllowanceAmount?: number;
  deductionsAmount: number;
  deductionReason: string | null;
  attendancePolicy?: { effectiveFrom: string | null; monthlyBaseSalary: number };
  deductionLines?: Array<{ key: DeductionKey; basisPoints: number; amount: number }>;
  monthlyBaseSalary?: number;
  workTimezone?: string;
};

export type PayrollAddition = { id: string; label: string; amount: number };

export type PayrollSlipSnapshot = {
  employee: { id: string; code: string; name: string; position: string; outletId: string };
  outlet: { id: string; name: string; timezone: string };
  period: { id: string; dateFrom: string; dateTo: string; lockedAt: string | null };
  currency: string;
  /** Historical locked slips may still contain a daily or mixed scheme. */
  salaryScheme?: "daily" | "monthly" | "mixed";
  rates: Array<Pick<PayrollRate, "effectiveFrom" | "effectiveTo" | "overtimeHourlyRate"> & Partial<Pick<PayrollRate, "monthlyBaseSalary" | "mealAllowanceDaily" | "payrollOutletId">>>;
  items: PayrollDayItem[];
  additions?: PayrollAddition[];
  totals: {
    scheduledMinutes: number;
    actualRegularMinutes: number;
    payableRegularMinutes: number;
    /** Present only in preserved historical snapshots. */
    approvedOvertimeMinutes?: number;
    actualOvertimeMinutes: number;
    payableOvertimeMinutes: number;
    regularAmount: number;
    overtimeAmount: number;
    mealAllowanceAmount?: number;
    deductionsAmount: number;
    additionsAmount?: number;
    originalNetAmount: number;
  };
};

export type PayrollAdjustment = {
  id: string;
  amount: number;
  reason: string;
  createdByAdminId: string;
  createdAt: string;
};

export type PayrollSlip = {
  id: string;
  periodId: string;
  employeeId: string;
  outletId: string;
  snapshot: PayrollSlipSnapshot;
  originalNetAmount: number;
  adjustmentTotal: number;
  finalNetAmount: number;
  adjustments: PayrollAdjustment[];
  createdAt: string;
};

export type PayrollPeriodSummary = {
  id: string;
  outletId: string;
  outletName: string;
  dateFrom: string;
  dateTo: string;
  status: "preview" | "locked";
  employeeCount: number;
  regularAmount: number;
  overtimeAmount: number;
  deductionsAmount: number;
  originalNetAmount: number;
  adjustmentTotal: number;
  finalNetAmount: number;
  createdAt: string;
  lockedAt: string | null;
};

export type PayrollPreview = {
  period: PayrollPeriodSummary;
  slips: Array<Omit<PayrollSlip, "adjustments" | "adjustmentTotal" | "finalNetAmount">>;
  missingRateEmployees: Array<{ id: string; code: string; name: string; uncoveredWorkDates?: string[] }>;
  inactiveMonthlyEmployees: Array<{ id: string; code: string; name: string }>;
  unassignedAdditions: Array<PayrollAddition & { employeeId: string; employeeName: string }>;
  pendingRequests: PayrollPendingRequests | null;
  attendanceReview: {
    periodOpen: boolean;
    openShiftDate: string | null;
    unpaired: Array<{ employeeId: string; employeeName: string; workDate: string }>;
  };
};

export type PayrollPendingRequests = {
  pendingWorkforce: number;
  workforceIds: string[];
};

export type PayrollOutletSetting = {
  outletId: string;
  cutoffDay: number | null;
  updatedAt: string;
};

type RateRow = { id: string; employee_id: string; overtime_hourly_rate: number; effective_from: string; effective_to: string | null; created_at: string; monthly_base_salary: number; meal_allowance_daily: number | null; payroll_outlet_id: string };
type PeriodRow = { id: string; outlet_id: string; outlet_name: string; date_from: string; date_to: string; status: "preview" | "locked"; created_at: string; locked_at: string | null; employee_count: number; regular_amount: number; overtime_amount: number; deductions_amount: number; original_net_amount: number; adjustment_total: number };
type SlipRow = { id: string; period_id: string; employee_id: string; outlet_id: string; snapshot_json: string; original_net_amount: number; created_at: string; adjustment_total: number };
type AdjustmentRow = { id: string; slip_id: string; amount: number; reason: string; created_by_admin_id: string; created_at: string };
type PolicyRow = { outlet_id: string; effective_from: string; rates_json: string; revision: string };

let payrollSchemaPromise: Promise<void> | null = null;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RATE_SELECT = `SELECT r.id,r.employee_id,r.overtime_hourly_rate,r.effective_from,r.effective_to,r.created_at,m.monthly_base_salary,m.payroll_outlet_id,meal.daily_amount meal_allowance_daily
  FROM payroll_rates r JOIN payroll_monthly_rates m ON m.rate_id=r.id
  LEFT JOIN payroll_meal_rates meal ON meal.rate_id=m.rate_id`;
const EFFECTIVE_RATE_SQL = `SELECT r.id FROM payroll_rates r JOIN payroll_monthly_rates m ON m.rate_id=r.id WHERE r.employee_id=source.employee_id
  AND r.effective_from<=source.work_date AND COALESCE(r.effective_to,'9999-12-31')>=source.work_date`;
const DEFAULT_DEDUCTION_RATES = Object.fromEntries(deductionRules.map(({ key, basisPoints }) => [key, basisPoints])) as DeductionRates;
const PAYROLL_ADDITIONS_SQL = `SELECT json_group_array(json_array(id,employee_id,label,amount))
  FROM (SELECT id,employee_id,label,amount FROM payroll_additions WHERE period_id=? ORDER BY rowid)`;

function mapRate(row: RateRow): PayrollRate {
  return {
    id: row.id, employeeId: row.employee_id,
    monthlyBaseSalary: row.monthly_base_salary, payrollOutletId: row.payroll_outlet_id,
    mealAllowanceDaily: row.meal_allowance_daily,
    overtimeHourlyRate: row.overtime_hourly_rate,
    effectiveFrom: row.effective_from, effectiveTo: row.effective_to, createdAt: row.created_at,
  };
}

function datesBetween(from: string, to: string) {
  const dates: string[] = [];
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    dates.push(date);
    if (dates.length > 366) throw new ApiProblem(422, "PERIOD_TOO_LONG", "Periode payroll maksimal 366 hari.");
  }
  return dates;
}

function assertDateRange(from: string, to: string) {
  if (!DATE_PATTERN.test(from) || !DATE_PATTERN.test(to) || from > to) throw new ApiProblem(422, "INVALID_PERIOD", "Rentang tanggal payroll tidak valid.");
  datesBetween(from, to);
}


async function createConditionalCrossModuleTriggers() {
  const db = await getD1();
  const { results = [] } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('workforce_absences','roster_assignments')").all<{ name: string }>();
  const names = new Set(results.map((row) => row.name));
  const statements: D1PreparedStatementLike[] = [];
  if (names.has("workforce_absences")) statements.push(db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_absence_insert BEFORE INSERT ON workforce_absences WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id = NEW.employee_id AND l.work_date = NEW.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`));
  if (names.has("roster_assignments")) {
    statements.push(db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_roster_insert BEFORE INSERT ON roster_assignments WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id = NEW.employee_id AND l.work_date = NEW.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`));
    statements.push(db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_roster_update BEFORE UPDATE ON roster_assignments WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE (l.employee_id = OLD.employee_id AND l.work_date = OLD.work_date) OR (l.employee_id = NEW.employee_id AND l.work_date = NEW.work_date)) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`));
    statements.push(db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_roster_delete BEFORE DELETE ON roster_assignments WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id = OLD.employee_id AND l.work_date = OLD.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`));
  }
  if (statements.length) await db.batch(statements);
}

const SOURCE_FINGERPRINT_SQL = `
  COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at),'') FROM attendance_records WHERE employee_id=source.employee_id AND work_date=source.work_date),'0:')
  || '|' || COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(created_at),'') FROM attendance_adjustments WHERE employee_id=source.employee_id AND work_date=source.work_date),'0:')
  || '|' || COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at),'') FROM roster_assignments WHERE employee_id=source.employee_id AND work_date=source.work_date),'0:')
  || '|' || COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(created_at),'') FROM workforce_absences WHERE employee_id=source.employee_id AND work_date=source.work_date),'0:')
`;

async function installLockSourceGuard() {
  const db = await getD1();
  await db.batch([
    db.prepare("DROP TRIGGER IF EXISTS payroll_lock_pending_guard"),
    db.prepare(`CREATE TRIGGER payroll_lock_pending_guard BEFORE INSERT ON payroll_employee_lock_days WHEN EXISTS (SELECT 1 FROM workforce_requests w WHERE w.employee_id=NEW.employee_id AND w.start_date<=NEW.work_date AND w.end_date>=NEW.work_date AND w.status='pending') BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END`),
    db.prepare("DROP TRIGGER IF EXISTS payroll_lock_open_break_guard"),
    db.prepare("DROP TRIGGER IF EXISTS payroll_lock_unpaired_attendance_guard"),
    db.prepare("DROP TRIGGER IF EXISTS payroll_lock_unpaired_policy_guard"),
    db.prepare("DROP TRIGGER IF EXISTS payroll_lock_unpaired_salary_guard"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_lock_unpaired_monthly_guard BEFORE INSERT ON payroll_employee_lock_days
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
      )) BEGIN SELECT RAISE(ABORT, 'PAYROLL_UNPAIRED_ATTENDANCE'); END`),
    db.prepare("DROP TRIGGER IF EXISTS payroll_period_pending_guard"),
    db.prepare(`CREATE TRIGGER payroll_period_pending_guard BEFORE UPDATE OF status ON payroll_periods WHEN NEW.status='locked' AND EXISTS (SELECT 1 FROM workforce_requests w WHERE w.outlet_id=NEW.outlet_id AND w.start_date<=NEW.date_to AND w.end_date>=NEW.date_from AND w.status='pending') BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_lock_monthly_coverage_guard BEFORE UPDATE OF status ON payroll_periods
      WHEN NEW.status='locked' AND EXISTS (
        SELECT 1 FROM payroll_monthly_rates m JOIN payroll_rates r ON r.id=m.rate_id
        JOIN employees e ON e.id=r.employee_id
        JOIN payroll_period_days d ON d.period_id=NEW.id AND d.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31')
        WHERE m.payroll_outlet_id=NEW.outlet_id AND (
          (e.status='Nonaktif' AND r.effective_to IS NULL) OR NOT EXISTS (
            SELECT 1 FROM payroll_employee_lock_days l WHERE l.period_id=NEW.id AND l.employee_id=r.employee_id AND l.work_date=d.work_date
          )
        )
      ) BEGIN SELECT RAISE(ABORT, 'PAYROLL_SOURCE_CHANGED'); END`),
  ]);
}

function assertPayrollSourcesComplete(review: PayrollPreview["attendanceReview"]) {
  const punch = review.unpaired[0];
  if (punch) {
    throw new ApiProblem(409, "PAYROLL_UNPAIRED_ATTENDANCE", "Masih ada check-in atau check-out yang belum berpasangan.", {
      employeeId: punch.employeeId, workDate: punch.workDate,
    });
  }
}

async function initializePayrollSchema() {
  const db = await getD1();
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_rates (id TEXT PRIMARY KEY NOT NULL, employee_id TEXT NOT NULL, regular_daily_rate INTEGER CHECK (regular_daily_rate IS NULL OR regular_daily_rate >= 0), overtime_hourly_rate INTEGER NOT NULL CHECK (overtime_hourly_rate >= 0), late_grace_minutes INTEGER NOT NULL DEFAULT 10 CHECK (late_grace_minutes >= 0), late_deduction INTEGER NOT NULL DEFAULT 10000 CHECK (late_deduction >= 0), forfeit_after_minutes INTEGER DEFAULT 20 CHECK (forfeit_after_minutes IS NULL OR forfeit_after_minutes >= 0), currency TEXT NOT NULL DEFAULT 'IDR', effective_from TEXT NOT NULL, effective_to TEXT, created_by_admin_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (created_by_admin_id) REFERENCES admins(id), CHECK (effective_to IS NULL OR effective_to >= effective_from))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_monthly_rates (
      rate_id TEXT PRIMARY KEY NOT NULL REFERENCES payroll_rates(id),
      monthly_base_salary INTEGER NOT NULL CHECK (monthly_base_salary > 0),
      payroll_outlet_id TEXT NOT NULL REFERENCES outlets(id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_meal_rates (
      rate_id TEXT PRIMARY KEY NOT NULL REFERENCES payroll_monthly_rates(rate_id) ON DELETE CASCADE,
      daily_amount INTEGER NOT NULL CHECK (daily_amount BETWEEN 0 AND 1000000000)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_bulk_meal_rates (
      employee_id TEXT NOT NULL REFERENCES employees(id),
      effective_from TEXT NOT NULL,
      daily_amount INTEGER NOT NULL CHECK (daily_amount BETWEEN 0 AND 1000000000),
      revision TEXT NOT NULL,
      PRIMARY KEY (employee_id,effective_from)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS overtime_requests (id TEXT PRIMARY KEY NOT NULL, employee_id TEXT NOT NULL, outlet_id TEXT NOT NULL, work_date TEXT NOT NULL, requested_start TEXT NOT NULL, requested_end TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')), approved_start TEXT, approved_end TEXT, decision_reason TEXT, decided_by_admin_id TEXT, decided_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (outlet_id) REFERENCES outlets(id), FOREIGN KEY (decided_by_admin_id) REFERENCES admins(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS employee_breaks (id TEXT PRIMARY KEY NOT NULL, employee_id TEXT NOT NULL, outlet_id TEXT NOT NULL, work_date TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (outlet_id) REFERENCES outlets(id), CHECK (ended_at IS NULL OR ended_at >= started_at))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_periods (id TEXT PRIMARY KEY NOT NULL, outlet_id TEXT NOT NULL, date_from TEXT NOT NULL, date_to TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','locked')), created_by_admin_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, locked_by_admin_id TEXT, locked_at TEXT, expected_lock_days INTEGER NOT NULL DEFAULT 0, FOREIGN KEY (outlet_id) REFERENCES outlets(id), FOREIGN KEY (created_by_admin_id) REFERENCES admins(id), FOREIGN KEY (locked_by_admin_id) REFERENCES admins(id), CHECK (date_to >= date_from))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_period_days (outlet_id TEXT NOT NULL, work_date TEXT NOT NULL, period_id TEXT NOT NULL, FOREIGN KEY (outlet_id) REFERENCES outlets(id), FOREIGN KEY (period_id) REFERENCES payroll_periods(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_slips (id TEXT PRIMARY KEY NOT NULL, period_id TEXT NOT NULL, employee_id TEXT NOT NULL, outlet_id TEXT NOT NULL, snapshot_json TEXT NOT NULL, regular_amount INTEGER NOT NULL, overtime_amount INTEGER NOT NULL, deductions_amount INTEGER NOT NULL, original_net_amount INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (period_id) REFERENCES payroll_periods(id), FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (outlet_id) REFERENCES outlets(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_adjustments (id TEXT PRIMARY KEY NOT NULL, slip_id TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount <> 0), reason TEXT NOT NULL, created_by_admin_id TEXT NOT NULL, request_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (slip_id) REFERENCES payroll_slips(id), FOREIGN KEY (created_by_admin_id) REFERENCES admins(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_additions (
      id TEXT PRIMARY KEY NOT NULL, period_id TEXT NOT NULL REFERENCES payroll_periods(id),
      employee_id TEXT NOT NULL REFERENCES employees(id), label TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000000)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_employee_lock_days (employee_id TEXT NOT NULL, work_date TEXT NOT NULL, period_id TEXT NOT NULL, slip_id TEXT NOT NULL, FOREIGN KEY (employee_id) REFERENCES employees(id), FOREIGN KEY (period_id) REFERENCES payroll_periods(id), FOREIGN KEY (slip_id) REFERENCES payroll_slips(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_attendance_policies (outlet_id TEXT NOT NULL REFERENCES outlets(id), effective_from TEXT NOT NULL, monthly_base_salary INTEGER NOT NULL, rates_json TEXT NOT NULL, revision TEXT NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS payroll_outlet_settings (outlet_id TEXT PRIMARY KEY NOT NULL REFERENCES outlets(id), cutoff_day INTEGER CHECK (cutoff_day IS NULL OR (cutoff_day BETWEEN 1 AND 28)), updated_by_admin_id TEXT NOT NULL REFERENCES admins(id), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
  ]);
  await db.batch([
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_bulk_meal_no_locked_dates BEFORE INSERT ON payroll_bulk_meal_rates
      WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=NEW.employee_id AND l.work_date>=NEW.effective_from)
      BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_monthly_rate_no_locked_dates BEFORE INSERT ON payroll_monthly_rates
      WHEN EXISTS (
        SELECT 1 FROM payroll_rates r JOIN payroll_period_days d ON d.outlet_id=NEW.payroll_outlet_id
          AND d.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31') WHERE r.id=NEW.rate_id
      ) OR EXISTS (
        SELECT 1 FROM payroll_rates r JOIN payroll_employee_lock_days l ON l.employee_id=r.employee_id
          AND l.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31') WHERE r.id=NEW.rate_id
      ) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
  ]);
  await db.batch([
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS payroll_attendance_policy_date_idx ON payroll_attendance_policies(outlet_id,effective_from)"),
    db.prepare("DROP INDEX IF EXISTS payroll_rates_employee_effective_idx"),
    db.prepare("CREATE INDEX IF NOT EXISTS payroll_rates_lookup_idx ON payroll_rates(employee_id,effective_from,effective_to)"),
    db.prepare("CREATE INDEX IF NOT EXISTS overtime_requests_employee_day_idx ON overtime_requests(employee_id,work_date,status)"),
    db.prepare("CREATE INDEX IF NOT EXISTS overtime_requests_outlet_day_idx ON overtime_requests(outlet_id,work_date,status)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS employee_breaks_one_open_idx ON employee_breaks(employee_id) WHERE ended_at IS NULL"),
    db.prepare("CREATE INDEX IF NOT EXISTS employee_breaks_employee_day_idx ON employee_breaks(employee_id,work_date,started_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS payroll_periods_outlet_range_idx ON payroll_periods(outlet_id,date_from,date_to,status)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS payroll_period_days_outlet_day_idx ON payroll_period_days(outlet_id,work_date)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS overtime_requests_one_active_day_idx ON overtime_requests(employee_id,work_date) WHERE status IN ('pending','approved')"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS payroll_slips_period_employee_idx ON payroll_slips(period_id,employee_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS payroll_slips_employee_idx ON payroll_slips(employee_id,created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS payroll_adjustments_slip_idx ON payroll_adjustments(slip_id,created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS payroll_additions_period_idx ON payroll_additions(period_id)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS payroll_employee_lock_days_unique_idx ON payroll_employee_lock_days(employee_id,work_date)"),
    db.prepare("CREATE INDEX IF NOT EXISTS payroll_employee_lock_days_period_idx ON payroll_employee_lock_days(period_id)"),
  ]);
  await db.batch([
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_attendance_insert BEFORE INSERT ON attendance_records WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=NEW.employee_id AND l.work_date=NEW.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_attendance_update BEFORE UPDATE ON attendance_records WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE (l.employee_id=OLD.employee_id AND l.work_date=OLD.work_date) OR (l.employee_id=NEW.employee_id AND l.work_date=NEW.work_date)) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare("DROP TRIGGER IF EXISTS payroll_guard_checkout_open_break_insert"),
    db.prepare("DROP TRIGGER IF EXISTS payroll_guard_checkout_open_break_update"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_attendance_delete BEFORE DELETE ON attendance_records WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=OLD.employee_id AND l.work_date=OLD.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_attendance_adjustment_insert BEFORE INSERT ON attendance_adjustments WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=NEW.employee_id AND l.work_date=NEW.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_break_insert BEFORE INSERT ON employee_breaks WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=NEW.employee_id AND l.work_date=NEW.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_break_update BEFORE UPDATE ON employee_breaks WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=OLD.employee_id AND l.work_date=OLD.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_overtime_insert BEFORE INSERT ON overtime_requests WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=NEW.employee_id AND l.work_date=NEW.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_overtime_update BEFORE UPDATE ON overtime_requests WHEN EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=OLD.employee_id AND l.work_date=OLD.work_date) BEGIN SELECT RAISE(ABORT, 'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_slips_immutable_update BEFORE UPDATE ON payroll_slips BEGIN SELECT RAISE(ABORT, 'PAYROLL_SLIP_IMMUTABLE'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_slips_immutable_delete BEFORE DELETE ON payroll_slips BEGIN SELECT RAISE(ABORT, 'PAYROLL_SLIP_IMMUTABLE'); END`),

    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_locked_period_immutable_update BEFORE UPDATE ON payroll_periods WHEN OLD.status='locked' BEGIN SELECT RAISE(ABORT, 'PAYROLL_PERIOD_IMMUTABLE'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_locked_period_immutable_delete BEFORE DELETE ON payroll_periods WHEN OLD.status='locked' BEGIN SELECT RAISE(ABORT, 'PAYROLL_PERIOD_IMMUTABLE'); END`),
    db.prepare("DROP TRIGGER IF EXISTS payroll_rates_no_overlap"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_monthly_rates_no_overlap BEFORE INSERT ON payroll_monthly_rates
      WHEN EXISTS (
        SELECT 1 FROM payroll_rates n JOIN payroll_rates r ON r.employee_id=n.employee_id
        JOIN payroll_monthly_rates m ON m.rate_id=r.id
        WHERE n.id=NEW.rate_id AND COALESCE(r.effective_to,'9999-12-31')>=n.effective_from
          AND COALESCE(n.effective_to,'9999-12-31')>=r.effective_from
      ) BEGIN SELECT RAISE(ABORT, 'PAYROLL_RATE_OVERLAP'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_adjustments_immutable_update BEFORE UPDATE ON payroll_adjustments BEGIN SELECT RAISE(ABORT, 'PAYROLL_ADJUSTMENT_IMMUTABLE'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_adjustments_immutable_delete BEFORE DELETE ON payroll_adjustments BEGIN SELECT RAISE(ABORT, 'PAYROLL_ADJUSTMENT_IMMUTABLE'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_additions_guard_insert BEFORE INSERT ON payroll_additions
      WHEN (SELECT status FROM payroll_periods WHERE id=NEW.period_id)='locked' BEGIN SELECT RAISE(ABORT, 'PAYROLL_ALREADY_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_additions_guard_update BEFORE UPDATE ON payroll_additions
      WHEN EXISTS (SELECT 1 FROM payroll_periods WHERE id IN (OLD.period_id,NEW.period_id) AND status='locked')
      BEGIN SELECT RAISE(ABORT, 'PAYROLL_ALREADY_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_additions_guard_delete BEFORE DELETE ON payroll_additions
      WHEN (SELECT status FROM payroll_periods WHERE id=OLD.period_id)='locked' BEGIN SELECT RAISE(ABORT, 'PAYROLL_ALREADY_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_lock_expected_days BEFORE UPDATE OF status ON payroll_periods WHEN NEW.status='locked' AND (SELECT COUNT(*) FROM payroll_employee_lock_days l WHERE l.period_id=NEW.id)<>NEW.expected_lock_days BEGIN SELECT RAISE(ABORT, 'PAYROLL_SOURCE_CHANGED'); END`),
  ]);
  await createConditionalCrossModuleTriggers();
}

export async function ensurePayrollSchema() {
  if (payrollSchemaPromise) return payrollSchemaPromise;
  payrollSchemaPromise = initializePayrollSchema().catch((error) => { payrollSchemaPromise = null; throw error; });
  return payrollSchemaPromise;
}

export async function assertPayrollUnlocked(employeeId: string, workDate: string) {
  await ensurePayrollSchema();
  const db = await getD1();
  const row = await db.prepare("SELECT period_id FROM payroll_employee_lock_days WHERE employee_id=? AND work_date=? LIMIT 1").bind(employeeId, workDate).first<{ period_id: string }>();
  if (row) throw new ApiProblem(409, "PAYROLL_LOCKED", "Payroll tanggal ini telah dikunci dan data sumber tidak dapat diubah.", { periodId: row.period_id, workDate });
}

export async function listPayrollRates(employeeIds?: string[]) {
  await ensurePayrollSchema();
  const db = await getD1();
  if (employeeIds?.length === 0) return [];
  const where = employeeIds ? `WHERE r.employee_id IN (${employeeIds.map(() => "?").join(",")})` : "";
  const { results = [] } = await db.prepare(`${RATE_SELECT} ${where} ORDER BY r.employee_id,r.effective_from DESC`).bind(...(employeeIds ?? [])).all<RateRow>();
  return results.map(mapRate);
}

type RateTerms = { monthlyBaseSalary: number; overtimeHourlyRate: number; mealAllowanceDaily?: number | null; effectiveFrom: string; effectiveTo?: string | null };

const BULK_MEAL_SELECT = `SELECT employee_id employeeId,effective_from effectiveFrom,daily_amount dailyAmount,revision FROM payroll_bulk_meal_rates`;

export async function listBulkMealRates() {
  await ensurePayrollSchema();
  const db = await getD1();
  const { results = [] } = await db.prepare(`${BULK_MEAL_SELECT} ORDER BY employee_id,effective_from DESC`).all<BulkMealRate>();
  return results;
}

export async function setBulkMealRate(input: { effectiveFrom: string; dailyAmount: number; actor: AuditActor; requestId: string }) {
  await ensurePayrollSchema();
  validateMealAmount(input.dailyAmount);
  const db = await getD1();
  const revision = crypto.randomUUID();
  let employeeCount: number;
  try {
    const result = await db.prepare(`INSERT INTO payroll_bulk_meal_rates (employee_id,effective_from,daily_amount,revision)
      SELECT id,?,?,? FROM employees WHERE status='Aktif'
      ON CONFLICT(employee_id,effective_from) DO UPDATE SET daily_amount=excluded.daily_amount,revision=excluded.revision`)
      .bind(input.effectiveFrom, input.dailyAmount, revision).run();
    employeeCount = result.meta?.changes ?? 0;
  } catch (error) {
    if (String(error).includes("PAYROLL_LOCKED")) throw new ApiProblem(409, "PAYROLL_LOCKED", "Ada payroll terkunci pada atau setelah tanggal mulai. Pilih tanggal setelah periode terakhir yang terkunci. Tidak ada tarif yang diubah.");
    throw error;
  }
  if (!employeeCount) throw new ApiProblem(422, "NO_ACTIVE_EMPLOYEES", "Belum ada karyawan aktif.");
  await appendAuditLog({ action: "payroll.meal.bulk-set", actor: input.actor, requestId: input.requestId,
    targetType: "payroll_bulk_meal_rate", targetId: revision, details: { effectiveFrom: input.effectiveFrom, dailyAmount: input.dailyAmount, employeeCount } });
  return employeeCount;
}

function validateMealAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1_000_000_000) {
    throw new ApiProblem(422, "INVALID_RATE", "Uang makan per hari harus rupiah bulat antara 0 dan 1 miliar.");
  }
}

function validateRateTerms(input: RateTerms) {
  if (!Number.isSafeInteger(input.monthlyBaseSalary) || input.monthlyBaseSalary <= 0 ||
      !Number.isSafeInteger(input.overtimeHourlyRate) || input.overtimeHourlyRate < 0) {
    throw new ApiProblem(422, "INVALID_RATE", "Gapok bulanan harus bilangan bulat positif dan tarif lembur tidak boleh negatif.");
  }
  if (input.mealAllowanceDaily != null) validateMealAmount(input.mealAllowanceDaily);
  if (!DATE_PATTERN.test(input.effectiveFrom) ||
      (input.effectiveTo != null && (!DATE_PATTERN.test(input.effectiveTo) || input.effectiveTo < input.effectiveFrom))) {
    throw new ApiProblem(422, "INVALID_PERIOD", "Tanggal tarif tidak valid atau tanggal akhir mendahului tanggal mulai.");
  }
}

function buildCreateRateStatements(
  db: D1DatabaseLike,
  input: RateTerms & { employeeId: string; replaceOpenRate?: boolean; overwriteUnlockedOverlap?: boolean; actorAdminId: string },
) {
  const id = crypto.randomUUID();
  const mealAllowanceDaily = input.mealAllowanceDaily ?? null;
  const statements: D1PreparedStatementLike[] = [];
  if (input.overwriteUnlockedOverlap) {
    const newFrom = input.effectiveFrom;
    const newTo = input.effectiveTo ?? "9999-12-31";
    statements.push(
      db.prepare(`DELETE FROM payroll_monthly_rates
        WHERE rate_id IN (
          SELECT r.id FROM payroll_rates r
          JOIN payroll_monthly_rates m ON m.rate_id=r.id
          WHERE r.employee_id=?
            AND r.effective_from>=?
            AND COALESCE(r.effective_to,'9999-12-31')<=?
            AND NOT EXISTS (
              SELECT 1 FROM payroll_employee_lock_days l
              WHERE l.employee_id=r.employee_id
                AND l.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31')
            )
            AND NOT EXISTS (
              SELECT 1 FROM payroll_period_days d
              WHERE d.outlet_id=m.payroll_outlet_id
                AND d.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31')
            )
        )`).bind(input.employeeId, newFrom, newTo),
      db.prepare(`DELETE FROM payroll_rates
        WHERE employee_id=?
          AND regular_daily_rate IS NULL
          AND effective_from>=?
          AND COALESCE(effective_to,'9999-12-31')<=?
          AND NOT EXISTS (SELECT 1 FROM payroll_monthly_rates m WHERE m.rate_id=payroll_rates.id)`).bind(input.employeeId, newFrom, newTo),
      db.prepare(`UPDATE payroll_rates SET effective_to=?
        WHERE employee_id=?
          AND effective_from<?
          AND COALESCE(effective_to,'9999-12-31')>=?
          AND COALESCE(effective_to,'9999-12-31')<=?
          AND EXISTS (
            SELECT 1 FROM payroll_monthly_rates m
            WHERE m.rate_id=payroll_rates.id
              AND NOT EXISTS (
                SELECT 1 FROM payroll_period_days d
                WHERE d.outlet_id=m.payroll_outlet_id AND d.work_date>=?
              )
          )
          AND NOT EXISTS (
            SELECT 1 FROM payroll_employee_lock_days l
            WHERE l.employee_id=? AND l.work_date>=?
          )`).bind(shiftDate(newFrom, -1), input.employeeId, newFrom, newFrom, newTo, newFrom, input.employeeId, newFrom),
    );
    if (input.effectiveTo != null) {
      statements.push(
        db.prepare(`UPDATE payroll_rates SET effective_from=?
          WHERE employee_id=?
            AND effective_from>=?
            AND effective_from<=?
            AND COALESCE(effective_to,'9999-12-31')>?
            AND EXISTS (
              SELECT 1 FROM payroll_monthly_rates m
              WHERE m.rate_id=payroll_rates.id
                AND NOT EXISTS (
                  SELECT 1 FROM payroll_period_days d
                  WHERE d.outlet_id=m.payroll_outlet_id
                    AND d.work_date BETWEEN payroll_rates.effective_from AND ?
                )
            )
            AND NOT EXISTS (
              SELECT 1 FROM payroll_employee_lock_days l
              WHERE l.employee_id=?
                AND l.work_date BETWEEN payroll_rates.effective_from AND ?
            )`).bind(shiftDate(newTo, 1), input.employeeId, newFrom, newTo, newTo, newTo, input.employeeId, newTo),
      );
    }
  } else if (input.replaceOpenRate) {
    statements.push(db.prepare(`UPDATE payroll_rates SET effective_to=?
      WHERE employee_id=? AND effective_to IS NULL AND effective_from<?
      AND EXISTS (SELECT 1 FROM payroll_monthly_rates m WHERE m.rate_id=payroll_rates.id)
      AND NOT EXISTS (SELECT 1 FROM payroll_employee_lock_days WHERE employee_id=? AND work_date>=?)`)
      .bind(shiftDate(input.effectiveFrom, -1), input.employeeId, input.effectiveFrom, input.employeeId, input.effectiveFrom));
  }
  statements.push(
    db.prepare(`INSERT INTO payroll_rates (id,employee_id,overtime_hourly_rate,effective_from,effective_to,created_by_admin_id)
      VALUES (?,?,?,?,?,?)`).bind(id, input.employeeId, input.overtimeHourlyRate, input.effectiveFrom, input.effectiveTo ?? null, input.actorAdminId),
    db.prepare(`INSERT INTO payroll_monthly_rates (rate_id,monthly_base_salary,payroll_outlet_id)
      VALUES (?,?,(SELECT outlet_id FROM employees WHERE id=?))`).bind(id, input.monthlyBaseSalary, input.employeeId),
  );
  if (mealAllowanceDaily != null) {
    statements.push(db.prepare("INSERT INTO payroll_meal_rates (rate_id,daily_amount) VALUES (?,?)").bind(id, mealAllowanceDaily));
  }
  return { id, mealAllowanceDaily, statements };
}

export async function createPayrollRate(input: RateTerms & {
  employeeId: string; replaceOpenRate?: boolean; overwriteUnlockedOverlap?: boolean; actorAdminId: string; requestId: string;
}) {
  await ensurePayrollSchema();
  validateRateTerms(input);
  const db = await getD1();
  const { id, mealAllowanceDaily, statements } = buildCreateRateStatements(db, input);
  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error).includes("PAYROLL_RATE_OVERLAP") || String(error).includes("UNIQUE")) throw new ApiProblem(409, "RATE_OVERLAP", "Periode tarif bertumpang tindih dengan konfigurasi yang sudah ada.");
    throw error;
  }
  await appendAuditLog({ action: "payroll.rate.create", actor: { id: input.actorAdminId, role: "admin", type: "admin" }, targetType: "payroll_rate", targetId: id, requestId: input.requestId, details: { employeeId: input.employeeId, effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null, monthlyBaseSalary: input.monthlyBaseSalary, overtimeHourlyRate: input.overtimeHourlyRate, mealAllowanceDaily, replaceOpenRate: input.replaceOpenRate ?? false, overwriteUnlockedOverlap: input.overwriteUnlockedOverlap ?? false } });
  return id;
}

export async function setBulkPayrollRates(input: RateTerms & {
  employeeIds: string[]; overwriteUnlockedOverlap?: boolean; actor: AuditActor; requestId: string;
}) {
  await ensurePayrollSchema();
  validateRateTerms(input);
  const uniqueIds = Array.from(new Set(input.employeeIds.map((id) => id.trim()).filter(Boolean)));
  if (!uniqueIds.length) throw new ApiProblem(422, "INVALID_FIELD", "Pilih minimal satu karyawan aktif.");
  if (uniqueIds.length > 200) throw new ApiProblem(422, "INVALID_FIELD", "Maksimal 200 karyawan per simpan massal.");
  const db = await getD1();
  const revision = crypto.randomUUID();
  const statements: D1PreparedStatementLike[] = [];
  for (const employeeId of uniqueIds) {
    const built = buildCreateRateStatements(db, {
      ...input,
      employeeId,
      overwriteUnlockedOverlap: input.overwriteUnlockedOverlap ?? true,
      actorAdminId: input.actor.id,
    });
    statements.push(...built.statements);
  }
  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error).includes("PAYROLL_RATE_OVERLAP") || String(error).includes("UNIQUE")) {
      throw new ApiProblem(409, "RATE_OVERLAP", "Sebagian tarif karyawan bertumpang tindih dengan periode terkunci atau konfigurasi yang sudah ada.");
    }
    throw error;
  }
  await appendAuditLog({
    action: "payroll.rate.bulk-set",
    actor: input.actor,
    targetType: "payroll_bulk_rate",
    targetId: revision,
    requestId: input.requestId,
    details: {
      employeeIds: uniqueIds,
      employeeCount: uniqueIds.length,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      monthlyBaseSalary: input.monthlyBaseSalary,
      overtimeHourlyRate: input.overtimeHourlyRate,
      mealAllowanceDaily: input.mealAllowanceDaily ?? null,
    },
  });
  return uniqueIds.length;
}

export async function changeScheduledPayrollRate(input: {
  rateId: string; actor: AuditActor; requestId: string; terms?: RateTerms;
}) {
  await ensurePayrollSchema();
  const db = await getD1();
  const rate = await db.prepare(`SELECT scheduled.*,o.timezone FROM (${RATE_SELECT}) scheduled
    JOIN outlets o ON o.id=scheduled.payroll_outlet_id WHERE scheduled.id=?`).bind(input.rateId).first<RateRow & { timezone: string }>();
  if (!rate) throw new ApiProblem(404, "MONTHLY_RATE_NOT_FOUND", "Tarif bulanan tidak ditemukan. Muat ulang daftar tarif.");
  const terms = input.terms;
  if (terms) validateRateTerms(terms);
  const earliestStart = terms && terms.effectiveFrom < rate.effective_from ? terms.effectiveFrom : rate.effective_from;
  const deadline = zonedInstant(earliestStart, "00:00", rate.timezone);
  if (Date.now() >= deadline) {
    throw new ApiProblem(409, "RATE_ALREADY_EFFECTIVE", "Tarif terjadwal hanya bisa diubah atau dibatalkan sebelum tanggal mulai berlaku.");
  }

  const statements = [
    db.prepare(`DELETE FROM payroll_monthly_rates WHERE rate_id=? AND EXISTS (
      SELECT 1 FROM payroll_rates r WHERE r.id=payroll_monthly_rates.rate_id
        AND r.effective_to IS ? AND julianday('now') < julianday(?)
        AND NOT EXISTS (SELECT 1 FROM payroll_period_days d WHERE d.outlet_id=payroll_monthly_rates.payroll_outlet_id
          AND d.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31'))
        AND NOT EXISTS (SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=r.employee_id
          AND l.work_date BETWEEN r.effective_from AND COALESCE(r.effective_to,'9999-12-31'))
    )`).bind(rate.id, rate.effective_to, new Date(deadline).toISOString()),
  ];
  const replacementId = terms ? crypto.randomUUID() : null;
  const mealAllowanceDaily = terms?.mealAllowanceDaily === undefined ? rate.meal_allowance_daily : terms.mealAllowanceDaily;
  if (terms) {
    // A fresh ID also invalidates a concurrent lock computed with the old terms.
    statements.push(
      db.prepare(`INSERT INTO payroll_rates (id,employee_id,overtime_hourly_rate,effective_from,effective_to,created_by_admin_id)
        SELECT ?,employee_id,?,?,?,? FROM payroll_rates r WHERE r.id=?
          AND NOT EXISTS (SELECT 1 FROM payroll_monthly_rates m WHERE m.rate_id=r.id)`)
        .bind(replacementId, terms.overtimeHourlyRate, terms.effectiveFrom, terms.effectiveTo ?? null, input.actor.id, rate.id),
      db.prepare(`INSERT INTO payroll_monthly_rates (rate_id,monthly_base_salary,payroll_outlet_id)
        SELECT id,?,? FROM payroll_rates WHERE id=?`).bind(terms.monthlyBaseSalary, rate.payroll_outlet_id, replacementId),
    );
    if (mealAllowanceDaily != null) {
      statements.push(db.prepare(`INSERT INTO payroll_meal_rates (rate_id,daily_amount)
        SELECT rate_id,? FROM payroll_monthly_rates WHERE rate_id=?`).bind(mealAllowanceDaily, replacementId));
    }
  }
  statements.push(db.prepare(`DELETE FROM payroll_rates WHERE id=? AND NOT EXISTS (
    SELECT 1 FROM payroll_monthly_rates m WHERE m.rate_id=payroll_rates.id
  )`).bind(rate.id));

  try {
    const [removed] = await db.batch(statements);
    // At most one parent row can match; D1 may also count the cascaded meal rate deletion.
    if (!((removed as { meta?: { changes?: number } }).meta?.changes ?? 0)) {
      throw new ApiProblem(409, "RATE_CHANGE_CONFLICT", "Tarif sudah berubah, mulai berlaku, atau mencakup payroll terkunci. Muat ulang daftar tarif.");
    }
  } catch (error) {
    if (String(error).includes("PAYROLL_RATE_OVERLAP")) throw new ApiProblem(409, "RATE_OVERLAP", "Periode tarif bertumpang tindih dengan konfigurasi yang sudah ada.");
    if (String(error).includes("PAYROLL_LOCKED")) throw new ApiProblem(409, "PAYROLL_LOCKED", "Tanggal tarif mencakup payroll yang sudah dikunci.");
    throw error;
  }
  await appendAuditLog({
    action: terms ? "payroll.rate.edit-scheduled" : "payroll.rate.cancel-scheduled", actor: input.actor,
    targetType: "payroll_rate", targetId: rate.id, requestId: input.requestId,
    details: { previous: mapRate(rate), ...(terms ? { replacementId, ...terms, mealAllowanceDaily } : {}) },
  });
  return replacementId;
}

export async function endMonthlyPayrollRate(input: { rateId: string; effectiveTo: string; actorAdminId: string; requestId: string }) {
  await ensurePayrollSchema();
  const db = await getD1();
  const rate = await db.prepare(`SELECT r.employee_id,r.effective_from,r.effective_to
    FROM payroll_rates r JOIN payroll_monthly_rates m ON m.rate_id=r.id WHERE r.id=?`).bind(input.rateId)
    .first<Pick<RateRow, "employee_id" | "effective_from" | "effective_to">>();
  if (!rate) throw new ApiProblem(404, "MONTHLY_RATE_NOT_FOUND", "Tarif bulanan tidak ditemukan.");
  if (input.effectiveTo < rate.effective_from) throw new ApiProblem(422, "INVALID_PERIOD", "Tanggal terakhir dibayar tidak boleh sebelum tarif mulai berlaku.");
  const result = await db.prepare(`UPDATE payroll_rates SET effective_to=? WHERE id=? AND effective_to IS NULL AND NOT EXISTS (
    SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=payroll_rates.employee_id AND l.work_date>?
  )`).bind(input.effectiveTo, input.rateId, input.effectiveTo).run();
  if (result.meta?.changes !== 1) throw new ApiProblem(409, "MONTHLY_RATE_END_CONFLICT", "Tarif sudah memiliki tanggal akhir atau tanggal yang akan dihapus sudah masuk payroll terkunci.");
  await appendAuditLog({ action: "payroll.rate.end", actor: { id: input.actorAdminId, role: "admin", type: "admin" }, targetType: "payroll_rate", targetId: input.rateId, requestId: input.requestId, details: { employeeId: rate.employee_id, effectiveTo: input.effectiveTo } });
}

function intervalOverlapMinutes(first: { start: number; end: number }, second: { start: number; end: number }) { return Math.max(0, Math.min(first.end, second.end) - Math.max(first.start, second.start)) / 60_000; }
function attendanceInterval(records: ApiAttendanceRecord[]) {
  const starts = records.filter((record) => record.type === "Masuk").map((record) => Date.parse(record.time)).filter(Number.isFinite);
  const ends = records.filter((record) => record.type === "Pulang").map((record) => Date.parse(record.time)).filter(Number.isFinite);
  if (!starts.length || !ends.length) return null;
  const start = Math.min(...starts); const end = Math.max(...ends);
  return end > start ? { start, end } : null;
}
function hasMealAttendancePair(records: ApiAttendanceRecord[]) {
  for (const checkIn of records) {
    if (checkIn.type !== "Masuk") continue;
    const start = Date.parse(checkIn.time);
    if (Number.isFinite(start) && records.some((checkOut) => checkOut.type === "Pulang"
      && checkOut.outletId === checkIn.outletId && checkOut.shiftKey === checkIn.shiftKey
      && Date.parse(checkOut.time) > start)) return true;
  }
  return false;
}

function rateForDate(rates: PayrollRate[], date: string) { return rates.find((rate) => rate.effectiveFrom <= date && (!rate.effectiveTo || rate.effectiveTo >= date)) ?? null; }
function roundMoney(rate: number, minutes: number) { return Math.round(rate * minutes / 60); }

type PayrollRoster = RosterAssignment & { startAt: number; endAt: number };

async function payrollRoster(from: string, to: string) {
  await ensureRosterSchema();
  const db = await getD1();
  const { results = [] } = await db.prepare(`SELECT id,employee_id employeeId,outlet_id outletId,
    work_date workDate,shift_key shiftKey,kind,start,end,start_at startAt,end_at endAt
    FROM roster_assignments WHERE work_date BETWEEN ? AND ? ORDER BY work_date DESC,employee_id`)
    .bind(from, to).all<PayrollRoster>();
  return results;
}

function overtimeMetrics(assignment: PayrollRoster | undefined, records: ApiAttendanceRecord[], absent: boolean) {
  if (!assignment || assignment.kind !== "work" || absent) return null;
  let checkIn: ApiAttendanceRecord | undefined;
  let checkOut: ApiAttendanceRecord | undefined;
  for (const record of records) {
    if (record.deleted || record.status === "Ditolak") continue;
    if (record.outletId !== assignment.outletId || record.shiftKey !== assignment.shiftKey ||
        record.workDate !== assignment.workDate || record.employeeId !== assignment.employeeId) continue;
    if (record.type === "Masuk") {
      if (checkIn) return null;
      checkIn = record;
    } else if (record.type === "Pulang") {
      if (checkOut) return null;
      checkOut = record;
    }
  }
  if (!checkIn || !checkOut) return null;
  const start = Date.parse(checkIn.time), end = Date.parse(checkOut.time);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
      !Number.isFinite(assignment.endAt) || assignment.endAt <= assignment.startAt) return null;
  const minutes = Math.max(0, Math.floor((end - Math.max(assignment.endAt, start)) / 60_000));
  return {
    scheduledEnd: new Date(assignment.endAt).toISOString(),
    checkIn: new Date(start).toISOString(), checkOut: new Date(end).toISOString(),
    actualMinutes: minutes, payableMinutes: minutes,
  };
}

export async function listOvertimeEntries(input: { from: string; to: string; employeeId?: string; outletIds?: string[] }): Promise<OvertimeEntry[]> {
  if (input.outletIds?.length === 0) return [];
  await ensurePayrollSchema();
  assertDateRange(input.from, input.to);
  const [roster, attendance, absences, master] = await Promise.all([
    payrollRoster(input.from, input.to),
    listAttendanceRecords({ employeeId: input.employeeId, fromWorkDate: input.from, toWorkDate: input.to, limit: null }),
    listApprovedAbsences(input.from, input.to),
    listAdminMasterData(),
  ]);
  const dayKey = (employeeId: string, workDate: string | undefined) => `${employeeId}:${workDate}`;
  const punches = groupPayrollRows(attendance, (row) => dayKey(row.employeeId, row.workDate));
  const absenceDays = new Set(absences.map((row) => dayKey(row.employeeId, row.workDate)));
  const names = new Map(master.employees.map((row) => [row.id, row.name]));
  const outlets = new Map(master.outlets.map((row) => [row.id, row]));
  const entries: OvertimeEntry[] = [];
  for (const assignment of roster) {
    if (input.employeeId && assignment.employeeId !== input.employeeId) continue;
    if (input.outletIds && !input.outletIds.includes(assignment.outletId)) continue;
    const key = dayKey(assignment.employeeId, assignment.workDate);
    const metrics = overtimeMetrics(assignment, punches.get(key) ?? [], absenceDays.has(key));
    if (!metrics || metrics.actualMinutes <= 0) continue;
    entries.push({ id: assignment.id, employeeId: assignment.employeeId,
      employeeName: names.get(assignment.employeeId) ?? assignment.employeeId,
      outletId: assignment.outletId, outletName: outlets.get(assignment.outletId)?.name ?? assignment.outletId,
      workTimezone: outlets.get(assignment.outletId)?.timezone ?? "Asia/Jakarta",
      workDate: assignment.workDate, ...metrics });
  }
  return entries;
}

async function attendancePolicyRows(outletIds?: string[], through?: string) {
  if (outletIds?.length === 0) return [];
  await ensurePayrollSchema();
  const conditions: string[] = [];
  if (outletIds) conditions.push(`outlet_id IN (${outletIds.map(() => "?").join(",")})`);
  if (through) conditions.push("effective_from<=?");
  const db = await getD1();
  const { results = [] } = await db.prepare(
    `SELECT outlet_id,effective_from,rates_json,revision FROM payroll_attendance_policies ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} ORDER BY effective_from DESC`,
  ).bind(...(outletIds ?? []), ...(through ? [through] : [])).all<PolicyRow>();
  return results;
}

function mapAttendancePolicy(row: PolicyRow): AttendanceDeductionPolicy {
  return { outletId: row.outlet_id, effectiveFrom: row.effective_from, basisPoints: JSON.parse(row.rates_json) as DeductionRates };
}

export async function listPayrollOutletSettings(outletIds?: string[]): Promise<PayrollOutletSetting[]> {
  if (outletIds?.length === 0) return [];
  await ensurePayrollSchema();
  const db = await getD1();
  const where = outletIds?.length ? `WHERE outlet_id IN (${outletIds.map(() => "?").join(",")})` : "";
  const { results = [] } = await db.prepare(
    `SELECT outlet_id,cutoff_day,updated_at FROM payroll_outlet_settings ${where}`,
  ).bind(...(outletIds ?? [])).all<{ outlet_id: string; cutoff_day: number | null; updated_at: string }>();
  return results.map((row) => ({
    outletId: row.outlet_id,
    cutoffDay: row.cutoff_day,
    updatedAt: row.updated_at,
  }));
}

export async function savePayrollOutletCutoff(input: {
  outletId: string;
  cutoffDay: number | null;
  actorAdminId: string;
  requestId: string;
}): Promise<PayrollOutletSetting> {
  await ensurePayrollSchema();
  if (input.cutoffDay !== null && !isValidCutoffDay(input.cutoffDay)) {
    throw new ApiProblem(422, "INVALID_CUTOFF_DAY", "Tanggal cut-off harus antara 1 sampai 28 atau akhir bulan.");
  }
  const db = await getD1();
  if (!(await db.prepare("SELECT id FROM outlets WHERE id=?").bind(input.outletId).first())) {
    throw new ApiProblem(404, "OUTLET_NOT_FOUND", "Outlet tidak ditemukan.");
  }
  const updatedAt = new Date().toISOString();
  await db.prepare(
    `INSERT INTO payroll_outlet_settings(outlet_id,cutoff_day,updated_by_admin_id,updated_at) VALUES (?,?,?,?)
     ON CONFLICT(outlet_id) DO UPDATE SET cutoff_day=excluded.cutoff_day,updated_by_admin_id=excluded.updated_by_admin_id,updated_at=excluded.updated_at`,
  ).bind(input.outletId, input.cutoffDay, input.actorAdminId, updatedAt).run();
  await appendAuditLog({
    action: "payroll.cutoff.save",
    actor: { id: input.actorAdminId, role: "admin", type: "admin" },
    targetType: "outlet",
    targetId: input.outletId,
    requestId: input.requestId,
    details: { outletId: input.outletId, cutoffDay: input.cutoffDay },
  });
  return { outletId: input.outletId, cutoffDay: input.cutoffDay, updatedAt };
}

export async function listAttendanceDeductionPolicies(outletIds?: string[]) {
  return (await attendancePolicyRows(outletIds)).map(mapAttendancePolicy);
}

export async function saveAttendanceDeductionPolicy(policy: AttendanceDeductionPolicy, actor: AuditActor, requestId: string) {
  await ensurePayrollSchema();
  const db = await getD1();
  if (!(await db.prepare("SELECT id FROM outlets WHERE id=?").bind(policy.outletId).first())) {
    throw new ApiProblem(404, "OUTLET_NOT_FOUND", "Outlet tidak ditemukan.");
  }
  // The unused reference salary column is kept for historical database compatibility.
  await db.prepare(`INSERT INTO payroll_attendance_policies(outlet_id,effective_from,monthly_base_salary,rates_json,revision)
    VALUES (?,?,0,?,?) ON CONFLICT(outlet_id,effective_from) DO UPDATE SET
    rates_json=excluded.rates_json,revision=excluded.revision`)
    .bind(policy.outletId, policy.effectiveFrom, JSON.stringify(policy.basisPoints), crypto.randomUUID()).run();
  await appendAuditLog({ action: "payroll.attendance_policy.save", actor, targetType: "outlet", targetId: policy.outletId, requestId, details: policy });
}

function attendanceDeductionKeys(scheduled: { start: number; end: number }, records: ApiAttendanceRecord[], now: number): DeductionKey[] {
  let start = Infinity;
  let end = -Infinity;
  for (const record of records) {
    if (record.status === "Ditolak") continue;
    const time = Date.parse(record.time);
    if (!Number.isFinite(time)) continue;
    if (record.type === "Masuk") start = Math.min(start, time);
    if (record.type === "Pulang") end = Math.max(end, time);
  }
  const hasStart = Number.isFinite(start);
  const hasEnd = Number.isFinite(end);
  if (!hasStart || !hasEnd) {
    if (scheduled.end > now) return [];
    return [hasStart || hasEnd ? "missingPunch" : "unexcused"];
  }
  const late = Math.floor((start - scheduled.start) / 60_000);
  const early = Math.floor((scheduled.end - end) / 60_000);
  const keys: DeductionKey[] = [];
  if (late > 0) keys.push(late <= 30 ? "late30" : late <= 60 ? "late60" : "lateOver60");
  if (early > 0) keys.push(early <= 30 ? "early30" : early <= 60 ? "early60" : "earlyOver60");
  return keys;
}

function groupPayrollRows<T, K>(rows: T[], keyFor: (row: T) => K) {
  const group = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyFor(row);
    const existing = group.get(key);
    if (existing) existing.push(row);
    else group.set(key, [row]);
  }
  return group;
}

type PayrollLockSources = {
  now: Date;
  policyRevisions: Map<string, string>;
  ratesBySlip: Map<string, Map<string, { rateId: string; mealRevision: string }>>;
  additionsJson: string;
};

async function computePreview(periodId: string, outletId: string, dateFrom: string, dateTo: string, lock?: PayrollLockSources): Promise<Omit<PayrollPreview, "pendingRequests">> {
  const db = await getD1();
  const [master, roster, absences, { results: rateRows = [] }, { results: bulkMeals = [] }, attendance, additionsRow, outletSettings] = await Promise.all([
    listAdminMasterData(),
    payrollRoster(dateFrom, dateTo),
    listApprovedAbsences(dateFrom, dateTo),
    db.prepare(`${RATE_SELECT} WHERE r.effective_from<=? AND COALESCE(r.effective_to,'9999-12-31')>=? ORDER BY r.effective_from DESC`).bind(dateTo, dateFrom).all<RateRow>(),
    db.prepare(`${BULK_MEAL_SELECT} WHERE effective_from<=? ORDER BY effective_from DESC`).bind(dateTo).all<BulkMealRate>(),
    listAttendanceRecords({ fromWorkDate: dateFrom, toWorkDate: dateTo, limit: null }),
    db.prepare(`SELECT (${PAYROLL_ADDITIONS_SQL}) additions`).bind(periodId).first<{ additions: string }>(),
    listPayrollOutletSettings([outletId]),
  ]);
  const outletCutoffDay = outletSettings[0]?.cutoffDay ?? null;
  const outlet = master.outlets.find((item) => item.id === outletId);
  if (!outlet) throw new ApiProblem(404, "OUTLET_NOT_FOUND", "Outlet tidak ditemukan.");
  const additionsJson = additionsRow?.additions ?? "[]";
  if (lock) lock.additionsJson = additionsJson;
  const additionsByEmployee = new Map<string, PayrollAddition[]>();
  for (const [id, employeeId, label, amount] of JSON.parse(additionsJson) as Array<[string, string, string, number]>) {
    const entry = { id, label, amount };
    const entries = additionsByEmployee.get(employeeId);
    if (entries) entries.push(entry);
    else additionsByEmployee.set(employeeId, [entry]);
  }
  const employeeIds = new Set<string>();
  for (const row of roster) if (row.kind === "work" && row.outletId === outletId) employeeIds.add(row.employeeId);
  for (const row of absences) if (row.outletId === outletId) employeeIds.add(row.employeeId);
  for (const row of attendance) if (row.outletId === outletId) employeeIds.add(row.employeeId);
  for (const row of rateRows) if (row.payroll_outlet_id === outletId) employeeIds.add(row.employee_id);
  const employees = master.employees.filter((employee) => employeeIds.has(employee.id));
  const rateGroups = groupPayrollRows(rateRows.filter((row) => employeeIds.has(row.employee_id)).map(mapRate), (row) => row.employeeId);
  const rosterGroups = groupPayrollRows(roster.filter((row) => row.kind === "work"), (row) => row.employeeId);
  const absenceGroups = groupPayrollRows(absences, (row) => row.employeeId);
  const attendanceGroups = groupPayrollRows(attendance, (row) => row.employeeId);
  const timezones = new Map(master.outlets.map((row) => [row.id, row.timezone ?? "Asia/Jakarta"]));
  const timezone = timezones.get(outletId) ?? "Asia/Jakarta";
  const now = lock?.now.getTime() ?? Date.now();
  const attendanceReview: PayrollPreview["attendanceReview"] = {
    periodOpen: dateTo >= dateInZone(new Date(now), timezone),
    openShiftDate: null,
    unpaired: [],
  };
  const datedPolicies = (await attendancePolicyRows([outletId], dateTo)).map((row) => ({
    policy: mapAttendancePolicy(row), revision: row.revision,
  }));
  const days = datesBetween(dateFrom, dateTo);
  const policyByDay = new Map(days.map((day) => [day, datedPolicies.find(({ policy }) => policy.effectiveFrom <= day)]));
  if (lock) {
    for (const [day, entry] of policyByDay) lock.policyRevisions.set(day, entry?.revision ?? "");
  }
  const missingRateEmployees: PayrollPreview["missingRateEmployees"] = [];
  const { results: unconfiguredEmployees = [] } = await db.prepare(`SELECT e.id,e.code,e.name FROM employees e
    WHERE e.outlet_id=? AND e.status<>'Nonaktif' AND DATE(e.created_at)<=? AND NOT EXISTS (
      SELECT 1 FROM payroll_rates r JOIN payroll_monthly_rates m ON m.rate_id=r.id WHERE r.employee_id=e.id AND r.effective_from<=?
    ) ORDER BY e.name`).bind(outletId, dateTo, dateTo).all<(typeof missingRateEmployees)[number]>();
  missingRateEmployees.push(...unconfiguredEmployees);
  const missingEmployeeIds = new Set(unconfiguredEmployees.map(({ id }) => id));
  const inactiveMonthlyEmployees: PayrollPreview["inactiveMonthlyEmployees"] = [];
  const bulkMealsByEmployee = groupPayrollRows(bulkMeals, (row) => row.employeeId);
  const slips: PayrollPreview["slips"] = [];
  for (const employee of employees) {
    const employeeMeals = bulkMealsByEmployee.get(employee.id);
    const employeeRates = rateGroups.get(employee.id) ?? [];
    const employeeRoster = new Map(rosterGroups.get(employee.id)?.map((row) => [row.workDate, row]));
    const employeeAbsences = new Map(absenceGroups.get(employee.id)?.map((row) => [row.workDate, row]));
    const employeePunches = groupPayrollRows(attendanceGroups.get(employee.id) ?? [], (row) => row.workDate);
    const rateIds = lock ? new Map<string, { rateId: string; mealRevision: string }>() : undefined;
    const items: PayrollDayItem[] = [];
    const uncoveredWorkDates: string[] = [];
    let needsEndDate = false;
    for (const workDate of days) {
      const rate = rateForDate(employeeRates, workDate);
      if (rate && rate.payrollOutletId !== outletId) continue;
      const assignment = employeeRoster.get(workDate);
      const absence = employeeAbsences.get(workDate);
      const records = employeePunches.get(workDate) ?? [];
      if (!rate) {
        if (assignment?.outletId === outletId || absence?.outletId === outletId ||
            records.some((record) => record.outletId === outletId)) uncoveredWorkDates.push(workDate);
        continue;
      }
      const monthlySalary = rate.monthlyBaseSalary;
      const acceptedRecords = records.filter((record) => record.status !== "Ditolak");
      const attendanceTime = attendanceInterval(acceptedRecords);
      const bulkMeal = employeeMeals?.find((entry) => entry.effectiveFrom <= workDate);
      const dailyMeal = effectiveMealAmount(rate, bulkMeal);
      const mealAllowanceAmount = dailyMeal > 0 && !absence && attendanceTime && hasMealAttendancePair(acceptedRecords)
        ? dailyMeal : 0;
      const workTimezone = assignment ? timezones.get(assignment.outletId) ?? timezone : timezone;
      const scheduled = assignment ? { start: assignment.startAt, end: assignment.endAt } : null;
      if (scheduled && scheduled.end > now) attendanceReview.openShiftDate ??= workDate;
      if (records.length > 1 || (records.length === 1 && !scheduled)) {
        let checkIns = 0, checkOuts = 0;
        for (const { type } of records) {
          if (type === "Masuk") checkIns++;
          else if (type === "Pulang") checkOuts++;
        }
        if (checkIns !== checkOuts && !(scheduled && checkIns + checkOuts === 1)) {
          attendanceReview.unpaired.push({ employeeId: employee.id, employeeName: employee.name, workDate });
        }
      }
      const scheduledMinutes = scheduled ? Math.round((scheduled.end - scheduled.start) / 60_000) : 0;
      const actualRegularMinutes = scheduled && attendanceTime ? Math.round(intervalOverlapMinutes(scheduled, attendanceTime)) : 0;
      const payableRegularMinutes = absence ? (absence.paid ? scheduledMinutes : 0) : actualRegularMinutes;
      const { actualMinutes: actualOvertimeMinutes, payableMinutes: payableOvertimeMinutes } =
        overtimeMetrics(assignment, records, !!absence) ?? { actualMinutes: 0, payableMinutes: 0 };
      if (employee.status === "Nonaktif" && !rate.effectiveTo) needsEndDate = true;
      const attendancePolicy = policyByDay.get(workDate)?.policy;
      const deductionRates = attendancePolicy?.basisPoints ?? DEFAULT_DEDUCTION_RATES;
      const deductionKeys = scheduled && !absence ? attendanceDeductionKeys(scheduled, records, now) : [];
      const deductionLines = deductionKeys.map((key) => ({
        key, basisPoints: deductionRates[key], amount: deductionAmount(monthlySalary, deductionRates[key]),
      }));
      const deductionsAmount = deductionLines.reduce((total, line) => total + line.amount, 0);
      const deductionReason = deductionLines.map(({ key, basisPoints }) =>
        `${deductionRules.find((rule) => rule.key === key)!.label} (${basisPoints / 100}%)`,
      ).join("; ") || null;
      const { dayIndex, cycleLength } = payrollCycleForDate(workDate, outletCutoffDay);
      // Cumulative rounding makes adjacent slices sum to the exact monthly rate across the configured cycle.
      const regularAmount = absence && !absence.paid ? 0
        : Math.round(monthlySalary * dayIndex / cycleLength) - Math.round(monthlySalary * (dayIndex - 1) / cycleLength);
      rateIds?.set(workDate, { rateId: rate.id, mealRevision: bulkMeal?.revision ?? "" });
      items.push({
        workDate, rosterStart: assignment?.start ?? null, rosterEnd: assignment?.end ?? null,
        absenceKind: absence?.kind ?? null, absencePaid: absence?.paid ?? false,
        scheduledMinutes, actualRegularMinutes, payableRegularMinutes, actualOvertimeMinutes, payableOvertimeMinutes,
        regularAmount, overtimeAmount: roundMoney(rate.overtimeHourlyRate, payableOvertimeMinutes),
        mealAllowanceAmount,
        deductionsAmount, deductionReason, deductionLines,
        attendancePolicy: { effectiveFrom: attendancePolicy?.effectiveFrom ?? null, monthlyBaseSalary: monthlySalary },
        monthlyBaseSalary: monthlySalary, ...(workTimezone !== timezone ? { workTimezone } : {}),
      });
    }
    if (uncoveredWorkDates.length && !missingEmployeeIds.has(employee.id)) {
      missingRateEmployees.push({ id: employee.id, code: employee.code, name: employee.name, uncoveredWorkDates });
    }
    if (!items.length) continue;
    if (needsEndDate) inactiveMonthlyEmployees.push({ id: employee.id, code: employee.code, name: employee.name });
    const sum = (key: keyof PayrollDayItem) => items.reduce((total, item) => total + Number(item[key] ?? 0), 0);
    const additions = additionsByEmployee.get(employee.id) ?? [];
    additionsByEmployee.delete(employee.id);
    const additionsAmount = additions.reduce((total, entry) => total + entry.amount, 0);
    const regularAmount = sum("regularAmount"), overtimeAmount = sum("overtimeAmount"), deductionsAmount = sum("deductionsAmount");
    const mealAllowanceAmount = sum("mealAllowanceAmount");
    const totals = { scheduledMinutes: sum("scheduledMinutes"), actualRegularMinutes: sum("actualRegularMinutes"), payableRegularMinutes: sum("payableRegularMinutes"), actualOvertimeMinutes: sum("actualOvertimeMinutes"), payableOvertimeMinutes: sum("payableOvertimeMinutes"), regularAmount, overtimeAmount, mealAllowanceAmount, deductionsAmount, additionsAmount, originalNetAmount: regularAmount + overtimeAmount + mealAllowanceAmount + additionsAmount - deductionsAmount };
    const snapshot: PayrollSlipSnapshot = {
      employee: { id: employee.id, code: employee.code, name: employee.name, position: employee.position, outletId },
      outlet: { id: outletId, name: outlet.name, timezone }, period: { id: periodId, dateFrom, dateTo, lockedAt: null },
      salaryScheme: "monthly", currency: "IDR",
      rates: employeeRates.filter((rate) => rate.payrollOutletId === outletId)
        .map(({ effectiveFrom, effectiveTo, monthlyBaseSalary, mealAllowanceDaily, payrollOutletId, overtimeHourlyRate }) =>
          ({ effectiveFrom, effectiveTo, monthlyBaseSalary, mealAllowanceDaily, payrollOutletId, overtimeHourlyRate })),
      items, additions, totals,
    };
    const slipId = crypto.randomUUID();
    if (lock && rateIds) lock.ratesBySlip.set(slipId, rateIds);
    slips.push({ id: slipId, periodId, employeeId: employee.id, outletId, snapshot, originalNetAmount: totals.originalNetAmount, createdAt: new Date(now).toISOString() });
  }
  const total = (key: "regularAmount" | "overtimeAmount" | "deductionsAmount" | "originalNetAmount") => slips.reduce((sum, slip) => sum + slip.snapshot.totals[key], 0);
  const unassignedAdditions = Array.from(additionsByEmployee, ([employeeId, entries]) => {
    const employeeName = master.employees.find(({ id }) => id === employeeId)?.name ?? employeeId;
    return entries.map((entry) => ({ ...entry, employeeId, employeeName }));
  }).flat();
  return { period: { id: periodId, outletId, outletName: outlet.name, dateFrom, dateTo, status: "preview", employeeCount: slips.length, regularAmount: total("regularAmount"), overtimeAmount: total("overtimeAmount"), deductionsAmount: total("deductionsAmount"), originalNetAmount: total("originalNetAmount"), adjustmentTotal: 0, finalNetAmount: total("originalNetAmount"), createdAt: new Date(now).toISOString(), lockedAt: null }, slips, missingRateEmployees, inactiveMonthlyEmployees, unassignedAdditions, attendanceReview };
}

async function reviewPreview(periodId: string, outletId: string, dateFrom: string, dateTo: string, outletRequestsOnly: boolean): Promise<PayrollPreview> {
  const preview = await computePreview(periodId, outletId, dateFrom, dateTo);
  const db = await getD1();
  const days = outletRequestsOnly ? [] : preview.slips.flatMap(({ employeeId, snapshot }) =>
    snapshot.items.map(({ workDate }) => ({ employeeId, workDate })));
  const pendingRequests = await payrollPendingRequests(db, { outlet_id: outletId, date_from: dateFrom, date_to: dateTo }, JSON.stringify(days));
  return { ...preview, pendingRequests };
}

export async function createPayrollPreview(input: { outletId: string; dateFrom: string; dateTo: string; actorAdminId: string; requestId: string; outletRequestsOnly: boolean }) {
  await ensurePayrollSchema(); assertDateRange(input.dateFrom, input.dateTo); const db = await getD1();
  const locked = await db.prepare("SELECT id FROM payroll_periods WHERE outlet_id=? AND status='locked' AND date_from<=? AND date_to>=? LIMIT 1").bind(input.outletId, input.dateTo, input.dateFrom).first<{ id: string }>();
  if (locked) throw new ApiProblem(409, "PAYROLL_PERIOD_OVERLAP", "Rentang payroll bertumpang tindih dengan periode terkunci.", { periodId: locked.id });
  const id = crypto.randomUUID(); await db.prepare("INSERT INTO payroll_periods (id,outlet_id,date_from,date_to,created_by_admin_id) VALUES (?,?,?,?,?)").bind(id, input.outletId, input.dateFrom, input.dateTo, input.actorAdminId).run();
  const preview = await reviewPreview(id, input.outletId, input.dateFrom, input.dateTo, input.outletRequestsOnly);
  await appendAuditLog({ action: "payroll.preview.create", actor: { id: input.actorAdminId, role: "admin", type: "admin" }, targetType: "payroll_period", targetId: id, requestId: input.requestId, details: { outletId: input.outletId, dateFrom: input.dateFrom, dateTo: input.dateTo } });
  return preview;
}

export async function previewPayrollPeriod(periodId: string, outletRequestsOnly: boolean) {
  await ensurePayrollSchema(); const db = await getD1(); const row = await db.prepare("SELECT * FROM payroll_periods WHERE id=?").bind(periodId).first<{ id: string; outlet_id: string; date_from: string; date_to: string; status: string }>();
  if (!row) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan.");
  if (row.status !== "preview") throw new ApiProblem(409, "PAYROLL_ALREADY_LOCKED", "Periode telah dikunci; gunakan slip snapshot.");
  return reviewPreview(row.id, row.outlet_id, row.date_from, row.date_to, outletRequestsOnly);
}

export async function changePayrollAddition(input: {
  periodId: string; actor: AuditActor; requestId: string;
} & ({ action: "add"; employeeId: string; label: string; amount: number }
  | { action: "edit"; additionId: string; label: string; amount: number }
  | { action: "delete"; additionId: string })) {
  await ensurePayrollSchema();
  const db = await getD1();
  const previewOnly = "EXISTS (SELECT 1 FROM payroll_periods WHERE id=? AND status='preview')";
  const period = await db.prepare("SELECT status,outlet_id,date_from,date_to FROM payroll_periods WHERE id=?")
    .bind(input.periodId).first<Pick<PeriodRow, "status" | "outlet_id" | "date_from" | "date_to">>();
  if (!period) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan.");
  const alreadyLocked = () => new ApiProblem(409, "PAYROLL_ALREADY_LOCKED", "Tambahan gaji hanya dapat diubah sebelum periode dikunci.");
  if (period.status !== "preview") throw alreadyLocked();
  if (input.action !== "delete" && !Number.isInteger(input.amount)) {
    throw new ApiProblem(422, "INVALID_ADDITION_AMOUNT", "Nominal tambahan harus berupa rupiah bulat.");
  }
  let additionId: string;
  let statement: D1PreparedStatementLike;
  if (input.action === "add") {
    const preview = await computePreview(input.periodId, period.outlet_id, period.date_from, period.date_to);
    if (!preview.slips.some(({ employeeId }) => employeeId === input.employeeId)) {
      throw new ApiProblem(422, "PAYROLL_ADDITION_EMPLOYEE", "Karyawan tidak memiliki slip dalam pratinjau periode ini.");
    }
    additionId = crypto.randomUUID();
    statement = db.prepare(`INSERT INTO payroll_additions (id,period_id,employee_id,label,amount)
      SELECT ?,?,?,?,? WHERE ${previewOnly}`).bind(additionId, input.periodId, input.employeeId, input.label, input.amount, input.periodId);
  } else {
    additionId = input.additionId;
    statement = input.action === "edit"
      ? db.prepare(`UPDATE payroll_additions SET label=?,amount=? WHERE period_id=? AND id=? AND ${previewOnly}`)
        .bind(input.label, input.amount, input.periodId, additionId, input.periodId)
      : db.prepare(`DELETE FROM payroll_additions WHERE period_id=? AND id=? AND ${previewOnly}`)
        .bind(input.periodId, additionId, input.periodId);
  }
  const { meta } = await statement.run();
  if (!meta?.changes) {
    const current = await db.prepare("SELECT status FROM payroll_periods WHERE id=?").bind(input.periodId).first<{ status: string }>();
    if (current?.status === "locked") throw alreadyLocked();
    throw new ApiProblem(404, "PAYROLL_ADDITION_NOT_FOUND", "Tambahan gaji tidak ditemukan dalam periode ini.");
  }
  await appendAuditLog({
    action: `payroll.addition.${input.action}`, actor: input.actor, targetType: "payroll_addition", targetId: additionId, requestId: input.requestId,
    details: { periodId: input.periodId, ...(input.action === "add" ? { employeeId: input.employeeId } : {}),
      ...(input.action === "delete" ? {} : { label: input.label, amount: input.amount }) },
  });
  return additionId;
}

const PENDING_PAYROLL_MESSAGE = "Tinjau pengajuan yang menahan penguncian payroll.";

async function payrollPendingRequests(db: D1DatabaseLike,
  period: Pick<PeriodRow, "outlet_id" | "date_from" | "date_to">, lockItemsJson: string): Promise<PayrollPendingRequests | null> {
  // Match both lock guards: pending work in the payroll outlet, or on any employee day being locked.
  const { results = [] } = await db.prepare(`WITH bounds AS (
    SELECT ? outlet_id, ? date_from, ? date_to
  ), source AS (
    SELECT value->>'employeeId' employee_id, value->>'workDate' work_date FROM json_each(?)
  )
  SELECT w.id FROM workforce_requests w CROSS JOIN bounds b
    WHERE w.status='pending' AND w.start_date<=b.date_to AND w.end_date>=b.date_from
      AND (w.outlet_id=b.outlet_id OR EXISTS (
        SELECT 1 FROM source s WHERE s.employee_id=w.employee_id AND s.work_date BETWEEN w.start_date AND w.end_date
      ))`).bind(period.outlet_id, period.date_from, period.date_to, lockItemsJson)
    .all<{ id: string }>();
  if (!results.length) return null;
  const workforceIds = results.map(({ id }) => id);
  return { pendingWorkforce: workforceIds.length, workforceIds };
}

export async function lockPayrollPeriod(input: { periodId: string; actorAdminId: string; requestId: string }) {
  await ensurePayrollSchema(); const db = await getD1(); const period = await db.prepare("SELECT * FROM payroll_periods WHERE id=?").bind(input.periodId).first<{ id: string; outlet_id: string; date_from: string; date_to: string; status: string }>();
  if (!period) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan."); if (period.status !== "preview") throw new ApiProblem(409, "PAYROLL_ALREADY_LOCKED", "Periode payroll sudah dikunci.");
  const now = new Date();
  const policyRevisions = new Map<string, string>();
  const ratesBySlip: PayrollLockSources["ratesBySlip"] = new Map();
  const sources = { now, policyRevisions, ratesBySlip, additionsJson: "[]" };
  const preview = await computePreview(period.id, period.outlet_id, period.date_from, period.date_to, sources);
  const lockItems = preview.slips.flatMap((slip) => {
    const rateIds = ratesBySlip.get(slip.id)!;
    return slip.snapshot.items.map(({ workDate }) => ({
      employeeId: slip.employeeId, slipId: slip.id, workDate, ...rateIds.get(workDate)!,
      policyRevision: policyRevisions.get(workDate),
    }));
  });
  const lockItemsJson = JSON.stringify(lockItems);
  const pendingRequests = await payrollPendingRequests(db, period, lockItemsJson);
  if (pendingRequests) throw new ApiProblem(409, "PAYROLL_PENDING_REQUESTS", PENDING_PAYROLL_MESSAGE, pendingRequests);
  if (preview.unassignedAdditions.length) throw new ApiProblem(409, "PAYROLL_ADDITION_UNASSIGNED", "Hapus tambahan untuk karyawan yang tidak lagi memiliki slip, atau perbaiki data gajinya.");
  if (preview.missingRateEmployees.length) throw new ApiProblem(409, "PAYROLL_RATE_MISSING", "Tetapkan gaji pokok bulanan yang berlaku untuk karyawan dalam periode sebelum mengunci payroll.", { employees: preview.missingRateEmployees });
  if (!preview.slips.length) throw new ApiProblem(409, "PAYROLL_EMPTY", "Tidak ada data payroll yang dapat dikunci pada periode ini.");
  if (preview.inactiveMonthlyEmployees.length) throw new ApiProblem(409, "MONTHLY_RATE_END_REQUIRED", "Tentukan tanggal terakhir dibayar untuk karyawan nonaktif sebelum mengunci payroll.", { employees: preview.inactiveMonthlyEmployees });
  assertPayrollSourcesComplete(preview.attendanceReview);
  await installLockSourceGuard();
  const { results: fingerprints = [] } = await db.prepare(`WITH source AS (
    SELECT key, value->>'employeeId' employee_id, value->>'workDate' work_date FROM json_each(?)
  ) SELECT key, ${SOURCE_FINGERPRINT_SQL} fingerprint FROM source ORDER BY key`)
    .bind(lockItemsJson).all<{ key: number; fingerprint: string }>();
  const lockRows = lockItems.map((item, index) => [item.employeeId, item.workDate, item.slipId,
    item.rateId, item.policyRevision, fingerprints[index]?.fingerprint, item.mealRevision]);
  const lockedAt = new Date().toISOString();
  const dates = datesBetween(period.date_from, period.date_to);
  const statements: D1PreparedStatementLike[] = [];
  for (const slip of preview.slips) {
    const snapshot = { ...slip.snapshot, period: { ...slip.snapshot.period, lockedAt } };
    statements.push(db.prepare("INSERT INTO payroll_slips (id,period_id,employee_id,outlet_id,snapshot_json,regular_amount,overtime_amount,deductions_amount,original_net_amount,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(slip.id, period.id, slip.employeeId, slip.outletId, JSON.stringify(snapshot), snapshot.totals.regularAmount, snapshot.totals.overtimeAmount, snapshot.totals.deductionsAmount, snapshot.totals.originalNetAmount, lockedAt));
  }
  statements.push(db.prepare(`WITH source AS (
    SELECT value->>0 employee_id, value->>1 work_date, value->>2 slip_id,
      value->>3 rate_id, value->>4 policy_revision, value->>5 fingerprint, value->>6 meal_revision FROM json_each(?)
  ) INSERT INTO payroll_employee_lock_days (employee_id,work_date,period_id,slip_id)
    SELECT employee_id,work_date,?,slip_id FROM source WHERE source.fingerprint=(${SOURCE_FINGERPRINT_SQL})
    AND source.rate_id=COALESCE((${EFFECTIVE_RATE_SQL}),'')
    AND source.meal_revision=COALESCE((SELECT revision FROM payroll_bulk_meal_rates
      WHERE employee_id=source.employee_id AND effective_from<=source.work_date ORDER BY effective_from DESC LIMIT 1),'')
    AND source.policy_revision=COALESCE((SELECT revision FROM payroll_attendance_policies
      WHERE outlet_id=? AND effective_from<=source.work_date ORDER BY effective_from DESC LIMIT 1),'')`)
    .bind(JSON.stringify(lockRows), period.id, period.outlet_id));
  statements.push(db.prepare("INSERT INTO payroll_period_days (outlet_id,work_date,period_id) SELECT ?,value,? FROM json_each(?)")
    .bind(period.outlet_id, period.id, JSON.stringify(dates)));
  // A concurrent addition must not disappear from a newly locked slip.
  statements.push(db.prepare(`UPDATE payroll_periods SET expected_lock_days=CASE WHEN (${PAYROLL_ADDITIONS_SQL})=? THEN ? ELSE -1 END,
    status='locked',locked_by_admin_id=?,locked_at=? WHERE id=? AND status='preview'`)
    .bind(period.id, sources.additionsJson, lockItems.length, input.actorAdminId, lockedAt, period.id));
  try {
    await db.batch(statements);
  } catch (error) {
    const message = String(error);
    if (message.includes("PAYROLL_PENDING_REQUESTS") || message.includes("PAYROLL_SOURCE_CHANGED")) {
      const pending = await payrollPendingRequests(db, period, lockItemsJson);
      if (pending) throw new ApiProblem(409, "PAYROLL_PENDING_REQUESTS", PENDING_PAYROLL_MESSAGE, pending);
      throw new ApiProblem(409, "PAYROLL_SOURCE_CHANGED", "Data payroll berubah saat penguncian. Hitung ulang pratinjau.");
    }
    if (message.includes("PAYROLL_UNPAIRED_ATTENDANCE")) throw new ApiProblem(409, "PAYROLL_UNPAIRED_ATTENDANCE", "Masih ada check-in atau check-out yang belum berpasangan.");
    if (message.includes("UNIQUE") || message.includes("constraint")) throw new ApiProblem(409, "PAYROLL_LOCK_CONFLICT", "Periode bertumpang tindih atau dikunci bersamaan oleh proses lain. Muat ulang data.");
    throw error;
  }
  await appendAuditLog({ action: "payroll.period.lock", actor: { id: input.actorAdminId, role: "admin", type: "admin" }, targetType: "payroll_period", targetId: period.id, requestId: input.requestId, details: { outletId: period.outlet_id, dateFrom: period.date_from, dateTo: period.date_to, slipCount: preview.slips.length, lockedEmployeeDays: lockItems.length } });
}

function mapPeriod(row: PeriodRow): PayrollPeriodSummary { const finalNetAmount = row.original_net_amount + row.adjustment_total; return { id: row.id, outletId: row.outlet_id, outletName: row.outlet_name, dateFrom: row.date_from, dateTo: row.date_to, status: row.status, employeeCount: row.employee_count, regularAmount: row.regular_amount, overtimeAmount: row.overtime_amount, deductionsAmount: row.deductions_amount, originalNetAmount: row.original_net_amount, adjustmentTotal: row.adjustment_total, finalNetAmount, createdAt: row.created_at, lockedAt: row.locked_at }; }

export async function listPayrollPeriods(input: { from?: string; to?: string; outletIds?: string[] } = {}) {
  if (input.outletIds && input.outletIds.length === 0) return [];
  await ensurePayrollSchema(); const db = await getD1(); const conditions: string[] = []; const values: unknown[] = [];
  if (input.from) { conditions.push("p.date_to>=?"); values.push(input.from); } if (input.to) { conditions.push("p.date_from<=?"); values.push(input.to); } if (input.outletIds?.length) { conditions.push(`p.outlet_id IN (${input.outletIds.map(() => "?").join(",")})`); values.push(...input.outletIds); }
  const { results = [] } = await db.prepare(`SELECT p.*,o.name outlet_name,COUNT(DISTINCT s.id) employee_count,COALESCE(SUM(s.regular_amount),0) regular_amount,COALESCE(SUM(s.overtime_amount),0) overtime_amount,COALESCE(SUM(s.deductions_amount),0) deductions_amount,COALESCE(SUM(s.original_net_amount),0) original_net_amount,COALESCE((SELECT SUM(a.amount) FROM payroll_adjustments a JOIN payroll_slips sx ON sx.id=a.slip_id WHERE sx.period_id=p.id),0) adjustment_total FROM payroll_periods p JOIN outlets o ON o.id=p.outlet_id LEFT JOIN payroll_slips s ON s.period_id=p.id ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} GROUP BY p.id ORDER BY p.date_from DESC,p.created_at DESC`).bind(...values).all<PeriodRow>();
  return results.map(mapPeriod);
}

export async function payrollReviewSummary(
  outletDates: Array<{ date: string; outletId: string }>,
) {
  if (!outletDates.length) return { count: 0, periodId: null };
  await ensurePayrollSchema();
  const db = await getD1();
  const conditions = outletDates.map(() => "(outlet_id = ? AND date_to < ?)").join(" OR ");
  const bindings = outletDates.flatMap(({ date, outletId }) => [outletId, date]);
  const row = await db.prepare(`
    WITH review AS (
      SELECT id, date_to, created_at
      FROM payroll_periods
      WHERE status = 'preview' AND (${conditions})
    )
    SELECT COUNT(*) AS count, (
      SELECT id FROM review ORDER BY date_to DESC, created_at DESC, id DESC LIMIT 1
    ) AS period_id
    FROM review
  `).bind(...bindings).first<{ count: number; period_id: string | null }>();
  return { count: Number(row?.count ?? 0), periodId: row?.period_id ?? null };
}

export async function listPayrollSlips(input: { employeeId?: string; periodId?: string; outletIds?: string[]; slipId?: string }) {
  if (input.outletIds && input.outletIds.length === 0) return [];
  await ensurePayrollSchema(); const db = await getD1(); const conditions: string[] = []; const values: unknown[] = [];
  if (input.employeeId) { conditions.push("s.employee_id=?"); values.push(input.employeeId); } if (input.periodId) { conditions.push("s.period_id=?"); values.push(input.periodId); } if (input.slipId) { conditions.push("s.id=?"); values.push(input.slipId); } if (input.outletIds?.length) { conditions.push(`s.outlet_id IN (${input.outletIds.map(() => "?").join(",")})`); values.push(...input.outletIds); }
  const { results = [] } = await db.prepare(`SELECT s.*,COALESCE(SUM(a.amount),0) adjustment_total FROM payroll_slips s LEFT JOIN payroll_adjustments a ON a.slip_id=s.id ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} GROUP BY s.id ORDER BY s.created_at DESC`).bind(...values).all<SlipRow>();
  if (!results.length) return [];
  const ids = results.map((row) => row.id); const { results: adjustmentRows = [] } = await db.prepare(`SELECT * FROM payroll_adjustments WHERE slip_id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at`).bind(...ids).all<AdjustmentRow>();
  return results.map((row) => { const adjustments = adjustmentRows.filter((entry) => entry.slip_id === row.id).map((entry) => ({ id: entry.id, amount: entry.amount, reason: entry.reason, createdByAdminId: entry.created_by_admin_id, createdAt: entry.created_at })); return { id: row.id, periodId: row.period_id, employeeId: row.employee_id, outletId: row.outlet_id, snapshot: JSON.parse(row.snapshot_json) as PayrollSlipSnapshot, originalNetAmount: row.original_net_amount, adjustmentTotal: row.adjustment_total, finalNetAmount: row.original_net_amount + row.adjustment_total, adjustments, createdAt: row.created_at } satisfies PayrollSlip; });
}

export async function addPayrollAdjustment(input: { slipId: string; amount: number; reason: string; actorAdminId: string; requestId: string }) {
  await ensurePayrollSchema(); if (!Number.isSafeInteger(input.amount) || input.amount === 0) throw new ApiProblem(422, "INVALID_ADJUSTMENT", "Nilai penyesuaian harus bilangan bulat bertanda dan tidak boleh nol.");
  const db = await getD1(); const slip = await db.prepare("SELECT s.id,s.outlet_id,p.status FROM payroll_slips s JOIN payroll_periods p ON p.id=s.period_id WHERE s.id=?").bind(input.slipId).first<{ id: string; outlet_id: string; status: string }>(); if (!slip) throw new ApiProblem(404, "PAYROLL_SLIP_NOT_FOUND", "Slip payroll tidak ditemukan."); if (slip.status !== "locked") throw new ApiProblem(409, "PAYROLL_NOT_LOCKED", "Penyesuaian hanya dapat ditambahkan setelah payroll dikunci.");
  const id = crypto.randomUUID(); await db.prepare("INSERT INTO payroll_adjustments (id,slip_id,amount,reason,created_by_admin_id,request_id) VALUES (?,?,?,?,?,?)").bind(id, input.slipId, input.amount, input.reason, input.actorAdminId, input.requestId).run();
  await appendAuditLog({ action: "payroll.adjustment.create", actor: { id: input.actorAdminId, role: "admin", type: "admin" }, targetType: "payroll_adjustment", targetId: id, requestId: input.requestId, details: { slipId: input.slipId, amount: input.amount, reason: input.reason } }); return id;
}
