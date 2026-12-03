import { ApiProblem } from "../app/api/_lib/http";
import { dateInZone, shiftDate, shiftInterval, zonedInstant } from "../app/operations/time";
import { deductionAmount, deductionRules, type AttendanceDeductionPolicy, type DeductionKey, type DeductionRates } from "../app/operations/attendance-deductions";
import { effectiveMealAmount } from "../app/operations/payroll-meal";
import { listAttendanceRecords, listAdminMasterData, type ApiAttendanceRecord } from "./attendance-store";
import { appendAuditLog, type AuditActor } from "./audit-store";
import { getD1, type D1DatabaseLike, type D1PreparedStatementLike } from "./runtime";
import { listRosterAssignments, getRosterAssignment } from "./roster-store";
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
  workDate: string;
  requestedStart: string;
  requestedEnd: string;
  approvedStart: string | null;
  approvedEnd: string | null;
  reason: string;
  decisionReason: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  approvedMinutes: number;
  actualMinutes: number;
  payableMinutes: number;
  createdAt: string;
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
  approvedOvertimeMinutes: number;
  actualOvertimeMinutes: number;
  payableOvertimeMinutes: number;
  breakMinutes: number;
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
    approvedOvertimeMinutes: number;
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
};

export type PayrollPendingRequests = {
  pendingOvertime: number;
  pendingWorkforce: number;
  overtimeIds: string[];
  workforceIds: string[];
};

type RateRow = { id: string; employee_id: string; overtime_hourly_rate: number; effective_from: string; effective_to: string | null; created_at: string; monthly_base_salary: number; meal_allowance_daily: number | null; payroll_outlet_id: string };
type OvertimeRow = { id: string; employee_id: string; employee_name: string; outlet_id: string; work_date: string; requested_start: string; requested_end: string; approved_start: string | null; approved_end: string | null; reason: string; decision_reason: string | null; status: OvertimeEntry["status"]; created_at: string };
type BreakRow = { id: string; employee_id: string; outlet_id: string; work_date: string; started_at: string; ended_at: string | null };
type PeriodRow = { id: string; outlet_id: string; outlet_name: string; date_from: string; date_to: string; status: "preview" | "locked"; created_at: string; locked_at: string | null; employee_count: number; regular_amount: number; overtime_amount: number; deductions_amount: number; original_net_amount: number; adjustment_total: number };
type SlipRow = { id: string; period_id: string; employee_id: string; outlet_id: string; snapshot_json: string; original_net_amount: number; created_at: string; adjustment_total: number };
type AdjustmentRow = { id: string; slip_id: string; amount: number; reason: string; created_by_admin_id: string; created_at: string };
type PolicyRow = { outlet_id: string; effective_from: string; rates_json: string; revision: string };

let payrollSchemaPromise: Promise<void> | null = null;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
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

function assertTimeRange(start: string, end: string) {
  if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(end) || start === end) throw new ApiProblem(422, "INVALID_OVERTIME_WINDOW", "Jendela lembur tidak valid.");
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
  || '|' || COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(COALESCE(ended_at,started_at)),'') FROM employee_breaks WHERE employee_id=source.employee_id AND work_date=source.work_date),'0:')
  || '|' || COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at),'') FROM overtime_requests WHERE employee_id=source.employee_id AND work_date=source.work_date),'0:')
`;

async function installLockSourceGuard() {
  const db = await getD1();
  await db.batch([
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_lock_pending_guard BEFORE INSERT ON payroll_employee_lock_days WHEN EXISTS (SELECT 1 FROM overtime_requests o WHERE o.employee_id=NEW.employee_id AND o.work_date=NEW.work_date AND o.status='pending') OR EXISTS (SELECT 1 FROM workforce_requests w WHERE w.employee_id=NEW.employee_id AND w.start_date<=NEW.work_date AND w.end_date>=NEW.work_date AND w.status='pending') BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_lock_open_break_guard BEFORE INSERT ON payroll_employee_lock_days WHEN EXISTS (SELECT 1 FROM employee_breaks b WHERE b.employee_id=NEW.employee_id AND b.work_date=NEW.work_date AND b.ended_at IS NULL) BEGIN SELECT RAISE(ABORT, 'PAYROLL_OPEN_BREAK'); END`),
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
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_period_pending_guard BEFORE UPDATE OF status ON payroll_periods WHEN NEW.status='locked' AND (EXISTS (SELECT 1 FROM overtime_requests o WHERE o.outlet_id=NEW.outlet_id AND o.work_date BETWEEN NEW.date_from AND NEW.date_to AND o.status='pending') OR EXISTS (SELECT 1 FROM workforce_requests w WHERE w.outlet_id=NEW.outlet_id AND w.start_date<=NEW.date_to AND w.end_date>=NEW.date_from AND w.status='pending')) BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END`),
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

async function assertPayrollSourcesComplete(preview: PayrollPreview, now: Date) {
  const nowMs = now.getTime();
  const timezone = preview.slips[0]?.snapshot.outlet.timezone ?? "Asia/Jakarta";
  const today = dateInZone(now, timezone);
  if (preview.period.dateTo >= today) {
    throw new ApiProblem(409, "PAYROLL_PERIOD_NOT_ENDED", "Payroll hanya dapat dikunci setelah seluruh periode berakhir.");
  }
  const db = await getD1();
  const openBreak = await db
    .prepare("SELECT employee_id,work_date FROM employee_breaks WHERE outlet_id=? AND work_date BETWEEN ? AND ? AND ended_at IS NULL LIMIT 1")
    .bind(preview.period.outletId, preview.period.dateFrom, preview.period.dateTo)
    .first<{ employee_id: string; work_date: string }>();
  if (openBreak) {
    throw new ApiProblem(409, "PAYROLL_OPEN_BREAK", "Masih ada istirahat yang belum diakhiri dalam periode.", { employeeId: openBreak.employee_id, workDate: openBreak.work_date });
  }
  for (const slip of preview.slips) {
    const records = await listAttendanceRecords({ employeeId: slip.employeeId, fromWorkDate: preview.period.dateFrom, toWorkDate: preview.period.dateTo, limit: 10_000 });
    for (const item of slip.snapshot.items) {
      const scheduled = item.rosterStart && item.rosterEnd
        ? shiftInterval(item.workDate, item.rosterStart, item.rosterEnd, item.workTimezone ?? timezone)
        : null;
      if (scheduled && scheduled.end > nowMs) {
        throw new ApiProblem(409, "PAYROLL_PERIOD_NOT_ENDED", "Masih ada shift dalam periode yang belum berakhir.", { workDate: item.workDate });
      }
      const dayRecords = records.filter((record) => record.workDate === item.workDate);
      const checkIns = dayRecords.filter((record) => record.type === "Masuk").length;
      const checkOuts = dayRecords.filter((record) => record.type === "Pulang").length;
      if (checkIns !== checkOuts && !(scheduled && checkIns + checkOuts === 1)) {
        throw new ApiProblem(409, "PAYROLL_UNPAIRED_ATTENDANCE", "Masih ada check-in atau check-out yang belum berpasangan.", { employeeId: slip.employeeId, workDate: item.workDate });
      }
    }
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
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_checkout_open_break_insert BEFORE INSERT ON attendance_records WHEN NEW.type='Pulang' AND EXISTS (SELECT 1 FROM employee_breaks b WHERE b.employee_id=NEW.employee_id AND b.ended_at IS NULL) BEGIN SELECT RAISE(ABORT, 'OPEN_BREAK'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_checkout_open_break_update BEFORE UPDATE OF type ON attendance_records WHEN NEW.type='Pulang' AND EXISTS (SELECT 1 FROM employee_breaks b WHERE b.employee_id=NEW.employee_id AND b.ended_at IS NULL) BEGIN SELECT RAISE(ABORT, 'OPEN_BREAK'); END`),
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
export async function assertNoOpenBreak(employeeId: string) {
  await ensurePayrollSchema();
  const db = await getD1();
  const open = await db
    .prepare("SELECT id,work_date FROM employee_breaks WHERE employee_id=? AND ended_at IS NULL LIMIT 1")
    .bind(employeeId)
    .first<{ id: string; work_date: string }>();
  if (open) {
    throw new ApiProblem(
      409,
      "OPEN_BREAK",
      "Akhiri istirahat aktif sebelum melakukan check-out.",
      { breakId: open.id, workDate: open.work_date },
    );
  }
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

export async function createPayrollRate(input: RateTerms & {
  employeeId: string; replaceOpenRate?: boolean; actorAdminId: string; requestId: string;
}) {
  await ensurePayrollSchema();
  validateRateTerms(input);
  const db = await getD1();
  const id = crypto.randomUUID();
  const mealAllowanceDaily = input.mealAllowanceDaily ?? null;
  const statements: D1PreparedStatementLike[] = [];
  if (input.replaceOpenRate) {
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
  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error).includes("PAYROLL_RATE_OVERLAP") || String(error).includes("UNIQUE")) throw new ApiProblem(409, "RATE_OVERLAP", "Periode tarif bertumpang tindih dengan konfigurasi yang sudah ada.");
    throw error;
  }
  await appendAuditLog({ action: "payroll.rate.create", actor: { id: input.actorAdminId, role: "admin", type: "admin" }, targetType: "payroll_rate", targetId: id, requestId: input.requestId, details: { employeeId: input.employeeId, effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null, monthlyBaseSalary: input.monthlyBaseSalary, overtimeHourlyRate: input.overtimeHourlyRate, mealAllowanceDaily, replaceOpenRate: input.replaceOpenRate ?? false } });
  return id;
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
function subtractBreakMinutes(interval: { start: number; end: number }, breaks: BreakRow[]) { return breaks.reduce((total, entry) => entry.ended_at ? total + intervalOverlapMinutes(interval, { start: Date.parse(entry.started_at), end: Date.parse(entry.ended_at) }) : total, 0); }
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

function overtimeMetrics(row: OvertimeRow, records: ApiAttendanceRecord[], breaks: BreakRow[], timezone: string) {
  const approved = row.status === "approved" && row.approved_start && row.approved_end ? shiftInterval(row.work_date, row.approved_start, row.approved_end, timezone) : null;
  const approvedMinutes = approved ? (approved.end - approved.start) / 60_000 : 0;
  const actualAttendance = attendanceInterval(records);
  const actualMinutes = approved && actualAttendance ? intervalOverlapMinutes(approved, actualAttendance) : 0;
  const payableMinutes = approved && actualAttendance ? Math.max(0, actualMinutes - subtractBreakMinutes({ start: Math.max(approved.start, actualAttendance.start), end: Math.min(approved.end, actualAttendance.end) }, breaks)) : 0;
  return { approvedMinutes: Math.round(approvedMinutes), actualMinutes: Math.round(actualMinutes), payableMinutes: Math.round(payableMinutes) };
}

export async function listOvertimeEntries(input: { from: string; to: string; employeeId?: string; outletIds?: string[] }) {
  if (input.outletIds && input.outletIds.length === 0) return [];
  await ensurePayrollSchema(); assertDateRange(input.from, input.to);
  const db = await getD1(); const conditions = ["o.work_date>=?", "o.work_date<=?"]; const values: unknown[] = [input.from, input.to];
  if (input.employeeId) { conditions.push("o.employee_id=?"); values.push(input.employeeId); }
  if (input.outletIds?.length) { conditions.push(`o.outlet_id IN (${input.outletIds.map(() => "?").join(",")})`); values.push(...input.outletIds); }
  const { results = [] } = await db.prepare(`SELECT o.*,e.name employee_name FROM overtime_requests o JOIN employees e ON e.id=o.employee_id WHERE ${conditions.join(" AND ")} ORDER BY o.work_date DESC,o.created_at DESC`).bind(...values).all<OvertimeRow>();
  const master = await listAdminMasterData(); const outletMap = new Map(master.outlets.map((outlet) => [outlet.id, outlet]));
  const attendance = await listAttendanceRecords({ employeeId: input.employeeId, fromWorkDate: input.from, toWorkDate: input.to, limit: 10_000 });
  const { results: breaks = [] } = await db.prepare(`SELECT * FROM employee_breaks WHERE work_date>=? AND work_date<=?${input.employeeId ? " AND employee_id=?" : ""}`).bind(input.from, input.to, ...(input.employeeId ? [input.employeeId] : [])).all<BreakRow>();
  return results.map((row) => {
    const metrics = overtimeMetrics(row, attendance.filter((record) => record.employeeId === row.employee_id && record.workDate === row.work_date), breaks.filter((entry) => entry.employee_id === row.employee_id && entry.work_date === row.work_date), outletMap.get(row.outlet_id)?.timezone ?? "Asia/Jakarta");
    return { id: row.id, employeeId: row.employee_id, employeeName: row.employee_name, outletId: row.outlet_id, workDate: row.work_date, requestedStart: row.requested_start, requestedEnd: row.requested_end, approvedStart: row.approved_start, approvedEnd: row.approved_end, reason: row.reason, decisionReason: row.decision_reason, status: row.status, createdAt: row.created_at, ...metrics } satisfies OvertimeEntry;
  });
}

export async function createOvertimeRequest(input: { employeeId: string; outletId: string; workDate: string; start: string; end: string; reason: string; requestId: string }) {
  await ensurePayrollSchema(); await assertPayrollUnlocked(input.employeeId, input.workDate); assertDateRange(input.workDate, input.workDate); assertTimeRange(input.start, input.end);
  const roster = await getRosterAssignment(input.employeeId, input.workDate);
  if (!roster || roster.kind !== "work") throw new ApiProblem(409, "ROSTER_REQUIRED", "Lembur hanya dapat diajukan untuk hari kerja terjadwal.");
  const db = await getD1();
  const duplicate = await db.prepare("SELECT id FROM overtime_requests WHERE employee_id=? AND work_date=? AND status IN ('pending','approved') LIMIT 1").bind(input.employeeId, input.workDate).first<{ id: string }>();
  if (duplicate) throw new ApiProblem(409, "OVERTIME_EXISTS", "Pengajuan lembur aktif untuk tanggal ini sudah ada.");
  const id = crypto.randomUUID();
  await db.prepare("INSERT INTO overtime_requests (id,employee_id,outlet_id,work_date,requested_start,requested_end,reason) VALUES (?,?,?,?,?,?,?)").bind(id, input.employeeId, input.outletId, input.workDate, input.start, input.end, input.reason).run();
  await appendAuditLog({ action: "overtime.request.create", actor: { id: input.employeeId, role: "employee", type: "employee" }, targetType: "overtime_request", targetId: id, requestId: input.requestId, details: { workDate: input.workDate, start: input.start, end: input.end } });
  return id;
}

export async function decideOvertimeRequest(input: { id: string; decision: "approved" | "rejected"; approvedStart?: string; approvedEnd?: string; reason: string; actor: AuditActor; requestId: string }) {
  await ensurePayrollSchema(); const db = await getD1();
  const row = await db.prepare("SELECT o.*,e.name employee_name FROM overtime_requests o JOIN employees e ON e.id=o.employee_id WHERE o.id=?").bind(input.id).first<OvertimeRow>();
  if (!row) throw new ApiProblem(404, "OVERTIME_NOT_FOUND", "Pengajuan lembur tidak ditemukan.");
  await assertPayrollUnlocked(row.employee_id, row.work_date);
  const start = input.decision === "approved" ? input.approvedStart ?? row.requested_start : null;
  const end = input.decision === "approved" ? input.approvedEnd ?? row.requested_end : null;
  if (start && end) {
    assertTimeRange(start, end);
    const roster = await getRosterAssignment(row.employee_id, row.work_date);
    const master = await listAdminMasterData(); const timezone = master.outlets.find((outlet) => outlet.id === row.outlet_id)?.timezone ?? "Asia/Jakarta";
    if (roster?.kind === "work" && intervalOverlapMinutes(shiftInterval(row.work_date, start, end, timezone), shiftInterval(roster.workDate, roster.start, roster.end, timezone)) > 0) throw new ApiProblem(422, "OVERTIME_OVERLAPS_ROSTER", "Jendela lembur tidak boleh bertumpang tindih dengan jam kerja roster.");
  }
  const result = await db.prepare("UPDATE overtime_requests SET status=?,approved_start=?,approved_end=?,decision_reason=?,decided_by_admin_id=?,decided_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").bind(input.decision, start, end, input.reason, input.actor.id, input.id).run();
  if ((result.meta?.changes ?? 0) !== 1) throw new ApiProblem(409, "OVERTIME_ALREADY_DECIDED", "Pengajuan lembur sudah diproses oleh admin lain.");
  await appendAuditLog({ action: `overtime.request.${input.decision}`, actor: input.actor, targetType: "overtime_request", targetId: input.id, requestId: input.requestId, details: { approvedStart: start, approvedEnd: end, reason: input.reason } });
}

export async function cancelOvertimeRequest(employeeId: string, id: string, requestId: string) {
  await ensurePayrollSchema(); const db = await getD1();
  const row = await db.prepare("SELECT work_date FROM overtime_requests WHERE id=? AND employee_id=?").bind(id, employeeId).first<{ work_date: string }>();
  if (!row) throw new ApiProblem(404, "OVERTIME_NOT_FOUND", "Pengajuan lembur tidak ditemukan.");
  await assertPayrollUnlocked(employeeId, row.work_date);
  const result = await db.prepare("UPDATE overtime_requests SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=? AND employee_id=? AND status='pending'").bind(id, employeeId).run();
  if ((result.meta?.changes ?? 0) !== 1) throw new ApiProblem(409, "OVERTIME_NOT_CANCELLABLE", "Hanya pengajuan menunggu yang dapat dibatalkan.");
  await appendAuditLog({ action: "overtime.request.cancel", actor: { id: employeeId, role: "employee", type: "employee" }, targetType: "overtime_request", targetId: id, requestId });
}

export async function getOvertimeEntryById(id: string) {
  await ensurePayrollSchema();
  const db = await getD1();
  return db
    .prepare("SELECT id,employee_id,outlet_id,work_date,status FROM overtime_requests WHERE id=?")
    .bind(id)
    .first<{ id: string; employee_id: string; outlet_id: string; work_date: string; status: OvertimeEntry["status"] }>();
}

export async function getEmployeeBreakState(employeeId: string, from: string, to: string) {
  await ensurePayrollSchema(); const db = await getD1();
  const { results = [] } = await db.prepare("SELECT * FROM employee_breaks WHERE employee_id=? AND (ended_at IS NULL OR work_date BETWEEN ? AND ?) ORDER BY started_at DESC").bind(employeeId, from, to).all<BreakRow>();
  return results.map((row) => ({ id: row.id, employeeId: row.employee_id, outletId: row.outlet_id, workDate: row.work_date, startedAt: row.started_at, endedAt: row.ended_at }));
}

export async function startEmployeeBreak(input: { employeeId: string; requestId: string }) {
  await ensurePayrollSchema(); const db = await getD1();
  const checkIn = await db.prepare("SELECT work_date,outlet_id FROM attendance_records WHERE employee_id=? AND type='Masuk' AND deleted=0 AND NOT EXISTS (SELECT 1 FROM attendance_records p WHERE p.employee_id=attendance_records.employee_id AND p.work_date=attendance_records.work_date AND p.type='Pulang' AND p.deleted=0) ORDER BY time DESC LIMIT 1").bind(input.employeeId).first<{ work_date: string; outlet_id: string }>();
  if (!checkIn) throw new ApiProblem(409, "ACTIVE_CHECK_IN_REQUIRED", "Istirahat hanya dapat dimulai saat sedang check-in.");
  await assertPayrollUnlocked(input.employeeId, checkIn.work_date);
  const id = crypto.randomUUID();
  try { await db.prepare("INSERT INTO employee_breaks (id,employee_id,outlet_id,work_date,started_at) VALUES (?,?,?,?,?)").bind(id, input.employeeId, checkIn.outlet_id, checkIn.work_date, new Date().toISOString()).run(); }
  catch (error) { if (String(error).includes("UNIQUE")) throw new ApiProblem(409, "BREAK_ALREADY_OPEN", "Masih ada istirahat yang belum diakhiri."); throw error; }
  await appendAuditLog({ action: "employee.break.start", actor: { id: input.employeeId, role: "employee", type: "employee" }, targetType: "employee_break", targetId: id, requestId: input.requestId, details: { workDate: checkIn.work_date } });
  return id;
}

export async function endEmployeeBreak(employeeId: string, requestId: string) {
  await ensurePayrollSchema(); const db = await getD1();
  const open = await db.prepare("SELECT * FROM employee_breaks WHERE employee_id=? AND ended_at IS NULL LIMIT 1").bind(employeeId).first<BreakRow>();
  if (!open) throw new ApiProblem(409, "NO_OPEN_BREAK", "Tidak ada istirahat aktif.");
  await assertPayrollUnlocked(employeeId, open.work_date);
  const endedAt = new Date().toISOString();
  const result = await db.prepare("UPDATE employee_breaks SET ended_at=? WHERE id=? AND ended_at IS NULL").bind(endedAt, open.id).run();
  if ((result.meta?.changes ?? 0) !== 1) throw new ApiProblem(409, "BREAK_ALREADY_ENDED", "Istirahat sudah diakhiri.");
  await appendAuditLog({ action: "employee.break.end", actor: { id: employeeId, role: "employee", type: "employee" }, targetType: "employee_break", targetId: open.id, requestId, details: { endedAt } });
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

async function computePreview(periodId: string, outletId: string, dateFrom: string, dateTo: string, lock?: PayrollLockSources): Promise<PayrollPreview> {
  const db = await getD1();
  const [master, roster, absences, { results: rateRows = [] }, { results: bulkMeals = [] }, { results: overtime = [] }, { results: breaks = [] }, { results: attendanceEmployees = [] }, additionsRow] = await Promise.all([
    listAdminMasterData(),
    listRosterAssignments(dateFrom, dateTo),
    listApprovedAbsences(dateFrom, dateTo),
    db.prepare(`${RATE_SELECT} WHERE r.effective_from<=? AND COALESCE(r.effective_to,'9999-12-31')>=? ORDER BY r.effective_from DESC`).bind(dateTo, dateFrom).all<RateRow>(),
    db.prepare(`${BULK_MEAL_SELECT} WHERE effective_from<=? ORDER BY effective_from DESC`).bind(dateTo).all<BulkMealRate>(),
    db.prepare(`SELECT * FROM overtime_requests WHERE work_date BETWEEN ? AND ? AND status='approved'`).bind(dateFrom, dateTo).all<OvertimeRow>(),
    db.prepare("SELECT * FROM employee_breaks WHERE work_date BETWEEN ? AND ?").bind(dateFrom, dateTo).all<BreakRow>(),
    db.prepare("SELECT DISTINCT employee_id FROM attendance_records WHERE outlet_id=? AND work_date BETWEEN ? AND ? AND deleted=0").bind(outletId, dateFrom, dateTo).all<{ employee_id: string }>(),
    db.prepare(`SELECT (${PAYROLL_ADDITIONS_SQL}) additions`).bind(periodId).first<{ additions: string }>(),
  ]);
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
  for (const row of overtime) if (row.outlet_id === outletId) employeeIds.add(row.employee_id);
  for (const row of attendanceEmployees) employeeIds.add(row.employee_id);
  for (const row of rateRows) if (row.payroll_outlet_id === outletId) employeeIds.add(row.employee_id);
  const employees = master.employees.filter((employee) => employeeIds.has(employee.id));
  const attendance = await Promise.all(employees.map((employee) => listAttendanceRecords({
    employeeId: employee.id, fromWorkDate: dateFrom, toWorkDate: dateTo, limit: 10_000,
  })));
  const rateGroups = groupPayrollRows(rateRows.filter((row) => employeeIds.has(row.employee_id)).map(mapRate), (row) => row.employeeId);
  const rosterGroups = groupPayrollRows(roster.filter((row) => row.kind === "work"), (row) => row.employeeId);
  const absenceGroups = groupPayrollRows(absences, (row) => row.employeeId);
  const overtimeGroups = groupPayrollRows(overtime, (row) => row.employee_id);
  const breakGroups = groupPayrollRows(breaks, (row) => row.employee_id);
  const timezones = new Map(master.outlets.map((row) => [row.id, row.timezone ?? "Asia/Jakarta"]));
  const timezone = timezones.get(outletId) ?? "Asia/Jakarta";
  const now = lock?.now.getTime() ?? Date.now();
  const datedPolicies = (await attendancePolicyRows([outletId], dateTo)).map((row) => ({
    policy: mapAttendancePolicy(row), revision: row.revision,
  }));
  const days = datesBetween(dateFrom, dateTo);
  const monthLengths = new Map<string, number>();
  for (const day of days) {
    const month = day.slice(0, 7);
    if (!monthLengths.has(month)) monthLengths.set(month, new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate());
  }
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
  for (const [index, employee] of employees.entries()) {
    const employeeMeals = bulkMealsByEmployee.get(employee.id);
    const employeeRates = rateGroups.get(employee.id) ?? [];
    const employeeRoster = new Map(rosterGroups.get(employee.id)?.map((row) => [row.workDate, row]));
    const employeeAbsences = new Map(absenceGroups.get(employee.id)?.map((row) => [row.workDate, row]));
    const employeeOvertime = new Map(overtimeGroups.get(employee.id)?.map((row) => [row.work_date, row]));
    const employeePunches = groupPayrollRows(attendance[index], (row) => row.workDate);
    const employeeBreaks = groupPayrollRows(breakGroups.get(employee.id) ?? [], (row) => row.work_date);
    const rateIds = lock ? new Map<string, { rateId: string; mealRevision: string }>() : undefined;
    const items: PayrollDayItem[] = [];
    const uncoveredWorkDates: string[] = [];
    let needsEndDate = false;
    for (const workDate of days) {
      const rate = rateForDate(employeeRates, workDate);
      if (rate && rate.payrollOutletId !== outletId) continue;
      const assignment = employeeRoster.get(workDate);
      const absence = employeeAbsences.get(workDate);
      const dayOvertime = employeeOvertime.get(workDate);
      const records = employeePunches.get(workDate) ?? [];
      if (!rate) {
        if (assignment?.outletId === outletId || absence?.outletId === outletId ||
            dayOvertime?.outlet_id === outletId || records.some((record) => record.outletId === outletId)) uncoveredWorkDates.push(workDate);
        continue;
      }
      const monthlySalary = rate.monthlyBaseSalary;
      const dayBreaks = employeeBreaks.get(workDate) ?? [];
      const acceptedRecords = records.filter((record) => record.status !== "Ditolak");
      const attendanceTime = attendanceInterval(acceptedRecords);
      const bulkMeal = employeeMeals?.find((entry) => entry.effectiveFrom <= workDate);
      const dailyMeal = effectiveMealAmount(rate, bulkMeal);
      const mealAllowanceAmount = dailyMeal > 0 && !absence && attendanceTime && hasMealAttendancePair(acceptedRecords)
        ? dailyMeal : 0;
      const workTimezone = assignment ? timezones.get(assignment.outletId) ?? timezone : timezone;
      const scheduled = assignment ? shiftInterval(workDate, assignment.start, assignment.end, workTimezone) : null;
      const scheduledMinutes = scheduled ? Math.round((scheduled.end - scheduled.start) / 60_000) : 0;
      const actualRegularRaw = scheduled && attendanceTime ? intervalOverlapMinutes(scheduled, attendanceTime) : 0;
      const breakMinutes = scheduled && attendanceTime ? subtractBreakMinutes({ start: Math.max(scheduled.start, attendanceTime.start), end: Math.min(scheduled.end, attendanceTime.end) }, dayBreaks) : 0;
      const actualRegularMinutes = Math.max(0, Math.round(actualRegularRaw - breakMinutes));
      const payableRegularMinutes = absence ? (absence.paid ? scheduledMinutes : 0) : actualRegularMinutes;
      const { approvedMinutes: approvedOvertimeMinutes, actualMinutes: actualOvertimeMinutes, payableMinutes: payableOvertimeMinutes } = dayOvertime
        ? overtimeMetrics(dayOvertime, acceptedRecords, dayBreaks, timezones.get(dayOvertime.outlet_id) ?? timezone)
        : { approvedMinutes: 0, actualMinutes: 0, payableMinutes: 0 };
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
      const day = Number(workDate.slice(8));
      const daysInMonth = monthLengths.get(workDate.slice(0, 7))!;
      // Cumulative rounding makes adjacent slices sum to the exact monthly rate.
      const regularAmount = absence && !absence.paid ? 0
        : Math.round(monthlySalary * day / daysInMonth) - Math.round(monthlySalary * (day - 1) / daysInMonth);
      rateIds?.set(workDate, { rateId: rate.id, mealRevision: bulkMeal?.revision ?? "" });
      items.push({
        workDate, rosterStart: assignment?.start ?? null, rosterEnd: assignment?.end ?? null,
        absenceKind: absence?.kind ?? null, absencePaid: absence?.paid ?? false,
        scheduledMinutes, actualRegularMinutes, payableRegularMinutes, approvedOvertimeMinutes, actualOvertimeMinutes, payableOvertimeMinutes,
        breakMinutes: Math.round(breakMinutes), regularAmount, overtimeAmount: roundMoney(rate.overtimeHourlyRate, payableOvertimeMinutes),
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
    const totals = { scheduledMinutes: sum("scheduledMinutes"), actualRegularMinutes: sum("actualRegularMinutes"), payableRegularMinutes: sum("payableRegularMinutes"), approvedOvertimeMinutes: sum("approvedOvertimeMinutes"), actualOvertimeMinutes: sum("actualOvertimeMinutes"), payableOvertimeMinutes: sum("payableOvertimeMinutes"), regularAmount, overtimeAmount, mealAllowanceAmount, deductionsAmount, additionsAmount, originalNetAmount: regularAmount + overtimeAmount + mealAllowanceAmount + additionsAmount - deductionsAmount };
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
  return { period: { id: periodId, outletId, outletName: outlet.name, dateFrom, dateTo, status: "preview", employeeCount: slips.length, regularAmount: total("regularAmount"), overtimeAmount: total("overtimeAmount"), deductionsAmount: total("deductionsAmount"), originalNetAmount: total("originalNetAmount"), adjustmentTotal: 0, finalNetAmount: total("originalNetAmount"), createdAt: new Date(now).toISOString(), lockedAt: null }, slips, missingRateEmployees, inactiveMonthlyEmployees, unassignedAdditions };
}

export async function createPayrollPreview(input: { outletId: string; dateFrom: string; dateTo: string; actorAdminId: string; requestId: string }) {
  await ensurePayrollSchema(); assertDateRange(input.dateFrom, input.dateTo); const db = await getD1();
  const locked = await db.prepare("SELECT id FROM payroll_periods WHERE outlet_id=? AND status='locked' AND date_from<=? AND date_to>=? LIMIT 1").bind(input.outletId, input.dateTo, input.dateFrom).first<{ id: string }>();
  if (locked) throw new ApiProblem(409, "PAYROLL_PERIOD_OVERLAP", "Rentang payroll bertumpang tindih dengan periode terkunci.", { periodId: locked.id });
  const id = crypto.randomUUID(); await db.prepare("INSERT INTO payroll_periods (id,outlet_id,date_from,date_to,created_by_admin_id) VALUES (?,?,?,?,?)").bind(id, input.outletId, input.dateFrom, input.dateTo, input.actorAdminId).run();
  const preview = await computePreview(id, input.outletId, input.dateFrom, input.dateTo);
  await appendAuditLog({ action: "payroll.preview.create", actor: { id: input.actorAdminId, role: "admin", type: "admin" }, targetType: "payroll_period", targetId: id, requestId: input.requestId, details: { outletId: input.outletId, dateFrom: input.dateFrom, dateTo: input.dateTo } });
  return preview;
}

export async function previewPayrollPeriod(periodId: string) {
  await ensurePayrollSchema(); const db = await getD1(); const row = await db.prepare("SELECT * FROM payroll_periods WHERE id=?").bind(periodId).first<{ id: string; outlet_id: string; date_from: string; date_to: string; status: string }>();
  if (!row) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan.");
  if (row.status !== "preview") throw new ApiProblem(409, "PAYROLL_ALREADY_LOCKED", "Periode telah dikunci; gunakan slip snapshot.");
  return computePreview(row.id, row.outlet_id, row.date_from, row.date_to);
}

export async function changePayrollAddition(input: {
  periodId: string; actor: AuditActor; requestId: string;
} & ({ action: "add"; employeeId: string; label: string; amount: number }
  | { action: "edit"; additionId: string; label: string; amount: number }
  | { action: "delete"; additionId: string })) {
  await ensurePayrollSchema();
  const db = await getD1();
  const previewOnly = "EXISTS (SELECT 1 FROM payroll_periods WHERE id=? AND status='preview')";
  const period = await db.prepare("SELECT status FROM payroll_periods WHERE id=?").bind(input.periodId).first<{ status: string }>();
  if (!period) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan.");
  const alreadyLocked = () => new ApiProblem(409, "PAYROLL_ALREADY_LOCKED", "Tambahan gaji hanya dapat diubah sebelum periode dikunci.");
  if (period.status !== "preview") throw alreadyLocked();
  if (input.action !== "delete" && !Number.isInteger(input.amount)) {
    throw new ApiProblem(422, "INVALID_ADDITION_AMOUNT", "Nominal tambahan harus berupa rupiah bulat.");
  }
  let additionId: string;
  let statement: D1PreparedStatementLike;
  if (input.action === "add") {
    const preview = await previewPayrollPeriod(input.periodId);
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

async function payrollPendingProblem(db: D1DatabaseLike,
  period: Pick<PeriodRow, "outlet_id" | "date_from" | "date_to">, lockItemsJson: string) {
  // Match both lock guards: pending work in the payroll outlet, or on any employee day being locked.
  const { results = [] } = await db.prepare(`WITH bounds AS (
    SELECT ? outlet_id, ? date_from, ? date_to
  ), source AS (
    SELECT value->>'employeeId' employee_id, value->>'workDate' work_date FROM json_each(?)
  )
  SELECT 'overtime' kind, o.id FROM overtime_requests o CROSS JOIN bounds b
    WHERE o.status='pending' AND o.work_date BETWEEN b.date_from AND b.date_to
      AND (o.outlet_id=b.outlet_id OR EXISTS (
        SELECT 1 FROM source s WHERE s.employee_id=o.employee_id AND s.work_date=o.work_date
      ))
  UNION ALL
  SELECT 'workforce' kind, w.id FROM workforce_requests w CROSS JOIN bounds b
    WHERE w.status='pending' AND w.start_date<=b.date_to AND w.end_date>=b.date_from
      AND (w.outlet_id=b.outlet_id OR EXISTS (
        SELECT 1 FROM source s WHERE s.employee_id=w.employee_id AND s.work_date BETWEEN w.start_date AND w.end_date
      ))`).bind(period.outlet_id, period.date_from, period.date_to, lockItemsJson)
    .all<{ kind: "overtime" | "workforce"; id: string }>();
  if (!results.length) return null;
  const overtimeIds: string[] = [], workforceIds: string[] = [];
  for (const { kind, id } of results) (kind === "overtime" ? overtimeIds : workforceIds).push(id);
  return new ApiProblem(409, "PAYROLL_PENDING_REQUESTS", "Tinjau pengajuan yang menahan penguncian payroll.", {
    pendingOvertime: overtimeIds.length, pendingWorkforce: workforceIds.length, overtimeIds, workforceIds,
  } satisfies PayrollPendingRequests);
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
  const pendingProblem = await payrollPendingProblem(db, period, lockItemsJson);
  if (pendingProblem) throw pendingProblem;
  if (preview.unassignedAdditions.length) throw new ApiProblem(409, "PAYROLL_ADDITION_UNASSIGNED", "Hapus tambahan untuk karyawan yang tidak lagi memiliki slip, atau perbaiki data gajinya.");
  if (preview.missingRateEmployees.length) throw new ApiProblem(409, "PAYROLL_RATE_MISSING", "Tetapkan gaji pokok bulanan yang berlaku untuk karyawan dalam periode sebelum mengunci payroll.", { employees: preview.missingRateEmployees });
  if (!preview.slips.length) throw new ApiProblem(409, "PAYROLL_EMPTY", "Tidak ada data payroll yang dapat dikunci pada periode ini.");
  if (preview.inactiveMonthlyEmployees.length) throw new ApiProblem(409, "MONTHLY_RATE_END_REQUIRED", "Tentukan tanggal terakhir dibayar untuk karyawan nonaktif sebelum mengunci payroll.", { employees: preview.inactiveMonthlyEmployees });
  await assertPayrollSourcesComplete(preview, now);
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
      const pending = await payrollPendingProblem(db, period, lockItemsJson);
      if (pending) throw pending;
      throw new ApiProblem(409, "PAYROLL_SOURCE_CHANGED", "Data payroll berubah saat penguncian. Hitung ulang pratinjau.");
    }
    if (message.includes("PAYROLL_OPEN_BREAK")) throw new ApiProblem(409, "PAYROLL_OPEN_BREAK", "Istirahat aktif muncul saat penguncian. Akhiri istirahat lalu hitung ulang.");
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
