import { ApiProblem } from "../app/api/_lib/http";
import type { AdminPrincipal } from "./auth-store";
import {
  findActiveRegionById,
  findEmployeeById,
  findOutletById,
  listAttendanceRecords,
} from "./attendance-store";
import type { ApiAttendanceRecord } from "./attendance-store";
import { shiftInterval, dateInZone, shiftDate } from "../app/operations/time";
import { getD1 } from "./runtime";
import { assertStaffingAllowsAbsence, ensureRosterSchema, getRosterAssignment } from "./roster-store";
import type { RosterAssignment } from "./roster-store";
import { assertPayrollUnlocked } from "./payroll-store";

export type AbsenceKind = "leave" | "permission" | "sick";
export type RequestKind = AbsenceKind | "correction";
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";

export type ApprovedAbsence = {
  id: string;
  employeeId: string;
  outletId: string;
  workDate: string;
  kind: AbsenceKind;
  paid: boolean;
};

export type WorkforceRequest = {
  id: string;
  employeeId: string;
  employeeName: string;
  outletId: string;
  kind: RequestKind;
  startDate: string;
  endDate: string;
  reason: string;
  paid: boolean;
  status: RequestStatus;
  createdByType: "employee" | "admin";
  createdByAdminId: string | null;
  decidedByAdminId: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  capacityOverrideReason: string | null;
  approvedDays: number;
  chargedDays: number;
  hasAttachment: boolean;
  attachmentName: string | null;
  attachmentType: string | null;
  attachmentSize: number | null;
  correctionRecords: ApiAttendanceRecord[] | null;
  correctionSnapshot: ApiAttendanceRecord[] | null;
  createdAt: string;
  updatedAt: string;
};

export type WorkforceBalance = {
  employeeId: string;
  kind: AbsenceKind;
  grantedDays: number;
  remainingDays: number;
  validFrom: string;
  expiresOn: string;
  id: string;
  note: string;
};

export type ApproverDelegation = {
  id: string;
  principalAdminId: string;
  delegateAdminId: string;
  outletId: string;
  validFrom: string;
  validTo: string;
  reason: string;
  createdByAdminId: string;
  createdAt: string;
};

type RequestRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  outlet_id: string;
  kind: RequestKind;
  start_date: string;
  end_date: string;
  reason: string;
  paid: number;
  correction_records_json: string | null;
  correction_snapshot_json: string | null;
  status: RequestStatus;
  created_by_type: "employee" | "admin";
  created_by_admin_id: string | null;
  decided_by_admin_id: string | null;
  decided_at: string | null;
  decision_note: string | null;
  capacity_override_reason: string | null;
  approved_days: number;
  attachment_key: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
  created_at: string;
  updated_at: string;
};

type EntitlementRow = {
  id: string;
  employee_id: string;
  kind: AbsenceKind;
  granted_days: number;
  remaining_days: number;
  valid_from: string;
  expires_on: string;
  note: string;
};

type DelegationRow = {
  id: string;
  principal_admin_id: string;
  delegate_admin_id: string;
  outlet_id: string;
  valid_from: string;
  valid_to: string;
  reason: string;
  created_by_admin_id: string;
  created_at: string;
};

const REQUEST_SELECT = `
  SELECT r.*, e.name AS employee_name
  FROM workforce_requests r
  JOIN employees e ON e.id = r.employee_id
`;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
let workforceSchemaPromise: Promise<void> | null = null;
const APPROVAL_SOURCE_TOKEN_SQL = `(
  COALESCE((SELECT group_concat(value, '|') FROM (
    SELECT ra.id || ':' || ra.version || ':' || ra.kind || ':' || ra.outlet_id || ':' || ra.shift_key AS value
    FROM roster_assignments ra
    WHERE ra.employee_id = r.employee_id AND ra.work_date BETWEEN r.start_date AND r.end_date
    ORDER BY ra.work_date, ra.id
  )), '') || '#' ||
  COALESCE((SELECT group_concat(value, '|') FROM (
    SELECT rac.id || ':' || rac.version || ':' || rac.employee_id || ':' || rac.work_date || ':' || rac.kind || ':' || rac.outlet_id || ':' || rac.shift_key AS value
    FROM roster_assignments rac
    WHERE rac.work_date BETWEEN r.start_date AND r.end_date
      AND rac.outlet_id IN (
        SELECT DISTINCT rat.outlet_id FROM roster_assignments rat
        WHERE rat.employee_id = r.employee_id AND rat.work_date BETWEEN r.start_date AND r.end_date
      )
    ORDER BY rac.work_date, rac.id
  )), '') || '#' ||
  COALESCE((SELECT group_concat(value, '|') FROM (
    SELECT sr.id || ':' || sr.minimum || ':' || sr.updated_at AS value
    FROM staffing_requirements sr
    WHERE sr.outlet_id IN (
      SELECT DISTINCT ra2.outlet_id FROM roster_assignments ra2
      WHERE ra2.employee_id = r.employee_id AND ra2.work_date BETWEEN r.start_date AND r.end_date
    )
    ORDER BY sr.id
  )), '') || '#' ||
  COALESCE((SELECT group_concat(value, '|') FROM (
    SELECT e.id || ':' || e.position || ':' || e.status || ':' || e.outlet_id || ':' || e.updated_at AS value
    FROM employees e
    WHERE e.outlet_id IN (
      SELECT DISTINCT rae.outlet_id FROM roster_assignments rae
      WHERE rae.employee_id = r.employee_id AND rae.work_date BETWEEN r.start_date AND r.end_date
    )
    ORDER BY e.id
  )), '') || '#' ||
  COALESCE((SELECT group_concat(value, '|') FROM (
    SELECT wa.id || ':' || wa.employee_id || ':' || wa.work_date || ':' || wa.kind || ':' || wa.paid AS value
    FROM workforce_absences wa
    WHERE wa.work_date BETWEEN r.start_date AND r.end_date
      AND wa.outlet_id IN (
        SELECT DISTINCT ra3.outlet_id FROM roster_assignments ra3
        WHERE ra3.employee_id = r.employee_id AND ra3.work_date BETWEEN r.start_date AND r.end_date
      )
    ORDER BY wa.work_date, wa.id
  )), '') || '#' ||
  COALESCE((SELECT group_concat(value, '|') FROM (
    SELECT ar.id || ':' || ar.updated_at || ':' || ar.deleted AS value
    FROM attendance_records ar
    WHERE ar.employee_id = r.employee_id AND ar.work_date BETWEEN r.start_date AND r.end_date
    ORDER BY ar.id
  )), '') || '#' ||
  COALESCE((SELECT group_concat(value, '|') FROM (
    SELECT aa.id || ':' || aa.created_at AS value
    FROM attendance_adjustments aa
    WHERE aa.employee_id = r.employee_id AND aa.work_date BETWEEN r.start_date AND r.end_date
    ORDER BY aa.created_at, aa.id
  )), '')
)`;

function parseJsonRecords(value: string | null) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed as ApiAttendanceRecord[] : null;
  } catch {
    return null;
  }
}

function mapRequest(row: RequestRow): WorkforceRequest {
  return {
    approvedDays: row.approved_days,
    chargedDays: row.approved_days,
    attachmentName: row.attachment_name,
    attachmentSize: row.attachment_size,
    attachmentType: row.attachment_type,
    capacityOverrideReason: row.capacity_override_reason,
    correctionRecords: parseJsonRecords(row.correction_records_json),
    correctionSnapshot: parseJsonRecords(row.correction_snapshot_json),
    createdAt: row.created_at,
    createdByAdminId: row.created_by_admin_id,
    createdByType: row.created_by_type,
    decidedAt: row.decided_at,
    decidedByAdminId: row.decided_by_admin_id,
    decisionNote: row.decision_note,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    endDate: row.end_date,
    hasAttachment: Boolean(row.attachment_key),
    id: row.id,
    kind: row.kind,
    outletId: row.outlet_id,
    paid: Boolean(row.paid),
    reason: row.reason,
    startDate: row.start_date,
    status: row.status,
    updatedAt: row.updated_at,
  };
}

function validDate(value: string, field: string) {
  if (!DATE_KEY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new ApiProblem(422, "INVALID_DATE", `${field} tidak valid.`, { field });
  }
  return value;
}

export function workforceDateKeys(from: string, to: string, maximum = 366) {
  validDate(from, "startDate");
  validDate(to, "endDate");
  if (from > to) throw new ApiProblem(422, "INVALID_DATE_RANGE", "Tanggal awal harus sebelum tanggal akhir.");
  const keys: string[] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end && keys.length <= maximum) {
    keys.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  if (keys.length > maximum) {
    throw new ApiProblem(422, "DATE_RANGE_TOO_LONG", `Rentang maksimal ${maximum} hari.`);
  }
  return keys;
}

async function installPayrollAbsenceGuard() {
  const db = await getD1();
  const lockTable = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'payroll_employee_lock_days'",
  ).first<{ name: string }>();
  if (!lockTable) return;
  await db.prepare(`
    CREATE TRIGGER IF NOT EXISTS workforce_absence_payroll_lock_guard
    BEFORE INSERT ON workforce_absences
    WHEN EXISTS (
      SELECT 1 FROM payroll_employee_lock_days
      WHERE employee_id = NEW.employee_id AND work_date = NEW.work_date
    )
    BEGIN
      SELECT RAISE(ABORT, 'PAYROLL_LOCKED');
    END
  `).run();
}

async function initializeWorkforceSchema() {
  const db = await getD1();
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS workforce_requests (
      id TEXT PRIMARY KEY NOT NULL,
      employee_id TEXT NOT NULL REFERENCES employees(id),
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      kind TEXT NOT NULL CHECK (kind IN ('leave','permission','sick','correction')),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0,1)),
      correction_records_json TEXT,
      correction_snapshot_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
      created_by_type TEXT NOT NULL CHECK (created_by_type IN ('employee','admin')),
      created_by_admin_id TEXT REFERENCES admins(id),
      decided_by_admin_id TEXT REFERENCES admins(id),
      decided_at TEXT,
      decision_note TEXT,
      capacity_override_reason TEXT,
      approved_days INTEGER NOT NULL DEFAULT 0 CHECK (approved_days >= 0),
      attachment_key TEXT,
      attachment_name TEXT,
      attachment_type TEXT,
      attachment_size INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (start_date <= end_date),
      CHECK ((kind = 'correction' AND start_date = end_date AND paid = 0 AND correction_records_json IS NOT NULL AND correction_snapshot_json IS NOT NULL) OR (kind <> 'correction' AND correction_records_json IS NULL AND correction_snapshot_json IS NULL)),
      CHECK ((created_by_type = 'admin' AND created_by_admin_id IS NOT NULL) OR (created_by_type = 'employee' AND created_by_admin_id IS NULL))
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS workforce_requests_employee_date_idx ON workforce_requests(employee_id,start_date,end_date)"),
    db.prepare("CREATE INDEX IF NOT EXISTS workforce_requests_outlet_status_idx ON workforce_requests(outlet_id,status,start_date)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS workforce_absences (
      id TEXT PRIMARY KEY NOT NULL,
      request_id TEXT NOT NULL REFERENCES workforce_requests(id),
      employee_id TEXT NOT NULL REFERENCES employees(id),
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      work_date TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('leave','permission','sick')),
      paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0,1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS workforce_absences_employee_day_idx ON workforce_absences(employee_id,work_date)"),
    db.prepare("CREATE INDEX IF NOT EXISTS workforce_absences_outlet_day_idx ON workforce_absences(outlet_id,work_date)"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS workforce_absence_attendance_guard
      BEFORE INSERT ON workforce_absences
      WHEN EXISTS (
        SELECT 1 FROM attendance_records
        WHERE employee_id = NEW.employee_id AND work_date = NEW.work_date
          AND deleted = 0 AND type IN ('Masuk','Pulang')
      )
      BEGIN
        SELECT RAISE(ABORT, 'ACTIVE_ATTENDANCE');
      END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS attendance_mobile_absence_guard
      BEFORE INSERT ON attendance_records
      WHEN NEW.source = 'mobile' AND NEW.deleted = 0 AND NEW.type = 'Masuk'
        AND EXISTS (
          SELECT 1 FROM workforce_absences
          WHERE employee_id = NEW.employee_id AND work_date = NEW.work_date
        )
      BEGIN
        SELECT RAISE(ABORT, 'ABSENCE_CONFLICT');
      END`),
    db.prepare(`CREATE TABLE IF NOT EXISTS workforce_entitlements (
      id TEXT PRIMARY KEY NOT NULL,
      employee_id TEXT NOT NULL REFERENCES employees(id),
      kind TEXT NOT NULL CHECK (kind IN ('leave','permission','sick')),
      granted_days INTEGER NOT NULL CHECK (granted_days > 0),
      remaining_days INTEGER NOT NULL CHECK (remaining_days >= 0 AND remaining_days <= granted_days),
      valid_from TEXT NOT NULL,
      expires_on TEXT NOT NULL,
      note TEXT NOT NULL,
      created_by_admin_id TEXT NOT NULL REFERENCES admins(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (valid_from <= expires_on)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS workforce_entitlements_employee_validity_idx ON workforce_entitlements(employee_id,kind,valid_from,expires_on)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS workforce_entitlement_usage (
      id TEXT PRIMARY KEY NOT NULL,
      entitlement_id TEXT NOT NULL REFERENCES workforce_entitlements(id),
      request_id TEXT NOT NULL REFERENCES workforce_requests(id),
      days INTEGER NOT NULL CHECK (days > 0),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS workforce_entitlement_usage_grant_request_idx ON workforce_entitlement_usage(entitlement_id,request_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS workforce_entitlement_usage_request_idx ON workforce_entitlement_usage(request_id)"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS workforce_usage_balance_guard
      BEFORE INSERT ON workforce_entitlement_usage
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM workforce_entitlements
          WHERE id = NEW.entitlement_id AND remaining_days >= NEW.days
        ) THEN RAISE(ABORT, 'WORKFORCE_INSUFFICIENT_BALANCE') END;
      END`),
    db.prepare(`CREATE TABLE IF NOT EXISTS workforce_approver_delegations (
      id TEXT PRIMARY KEY NOT NULL,
      principal_admin_id TEXT NOT NULL REFERENCES admins(id),
      delegate_admin_id TEXT NOT NULL REFERENCES admins(id),
      outlet_id TEXT NOT NULL REFERENCES outlets(id),
      valid_from TEXT NOT NULL,
      valid_to TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_by_admin_id TEXT NOT NULL REFERENCES admins(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (principal_admin_id <> delegate_admin_id),
      CHECK (valid_from <= valid_to)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS workforce_delegations_delegate_dates_idx ON workforce_approver_delegations(delegate_admin_id,valid_from,valid_to)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS workforce_delegations_unique_idx ON workforce_approver_delegations(principal_admin_id,delegate_admin_id,outlet_id,valid_from,valid_to)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS workforce_decision_claims (
      request_id TEXT PRIMARY KEY NOT NULL REFERENCES workforce_requests(id),
      actor_admin_id TEXT NOT NULL REFERENCES admins(id),
      source_token TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare("CREATE TRIGGER IF NOT EXISTS attendance_adjustments_immutable_update BEFORE UPDATE ON attendance_adjustments BEGIN SELECT RAISE(ABORT,'ATTENDANCE_ADJUSTMENT_IMMUTABLE'); END"),
    db.prepare("CREATE TRIGGER IF NOT EXISTS attendance_adjustments_immutable_delete BEFORE DELETE ON attendance_adjustments BEGIN SELECT RAISE(ABORT,'ATTENDANCE_ADJUSTMENT_IMMUTABLE'); END"),
  ]);
  const claimColumns = await db.prepare("PRAGMA table_info(workforce_decision_claims)").all<{ name:string }>();
  if (!(claimColumns.results ?? []).some((column) => column.name === "source_token")) {
    await db.prepare("ALTER TABLE workforce_decision_claims ADD COLUMN source_token TEXT").run();
  }
  await db.prepare(`CREATE TRIGGER IF NOT EXISTS workforce_approval_claim_guard
    BEFORE UPDATE OF status ON workforce_requests
    WHEN NEW.status = 'approved' AND OLD.status = 'pending'
      AND NOT EXISTS (
        SELECT 1 FROM workforce_decision_claims
        WHERE request_id = NEW.id AND source_token IS NOT NULL
      )
    BEGIN
      SELECT RAISE(ABORT, 'APPROVAL_SOURCE_STALE');
    END`).run();
  await installPayrollAbsenceGuard();
}

export async function ensureWorkforceSchema(): Promise<void> {
  if (!workforceSchemaPromise) {
    workforceSchemaPromise = initializeWorkforceSchema().catch((error) => {
      workforceSchemaPromise = null;
      throw error;
    });
  }
  return workforceSchemaPromise;
}

export async function listApprovedAbsences(
  from: string,
  to: string,
  outletIds?: string[],
): Promise<ApprovedAbsence[]> {
  workforceDateKeys(from, to);
  if (outletIds && !outletIds.length) return [];
  await ensureWorkforceSchema();
  const db = await getD1();
  const outletScope = outletIds?.length
    ? ` AND outlet_id IN (${outletIds.map(() => "?").join(",")})`
    : "";
  const { results = [] } = await db.prepare(`
    SELECT id, employee_id, outlet_id, work_date, kind, paid
    FROM workforce_absences
    WHERE work_date >= ? AND work_date <= ?${outletScope}
    ORDER BY work_date,id
  `).bind(from, to, ...(outletIds ?? [])).all<{
    id: string; employee_id: string; outlet_id: string; work_date: string; kind: AbsenceKind; paid: number;
  }>();
  return results.map((row) => ({
    employeeId: row.employee_id,
    id: row.id,
    kind: row.kind,
    outletId: row.outlet_id,
    paid: Boolean(row.paid),
    workDate: row.work_date,
  }));
}

export async function getEmployeeAbsence(employeeId: string, workDate: string): Promise<ApprovedAbsence | null> {
  validDate(workDate, "workDate");
  await ensureWorkforceSchema();
  const db = await getD1();
  const row = await db.prepare(`
    SELECT id, employee_id, outlet_id, work_date, kind, paid
    FROM workforce_absences WHERE employee_id = ? AND work_date = ? LIMIT 1
  `).bind(employeeId, workDate).first<{
    id: string; employee_id: string; outlet_id: string; work_date: string; kind: AbsenceKind; paid: number;
  }>();
  return row ? {
    employeeId: row.employee_id,
    id: row.id,
    kind: row.kind,
    outletId: row.outlet_id,
    paid: Boolean(row.paid),
    workDate: row.work_date,
  } : null;
}

export async function getDelegatedOutletIds(adminId: string, date: string): Promise<string[]> {
  validDate(date, "date");
  await ensureWorkforceSchema();
  const db = await getD1();
  const { results = [] } = await db.prepare(`
    SELECT DISTINCT outlet_id FROM workforce_approver_delegations
    WHERE delegate_admin_id = ? AND valid_from <= ? AND valid_to >= ?
  `).bind(adminId, date, date).all<{ outlet_id: string }>();
  return results.map((row) => row.outlet_id);
}

export async function adminCanManageWorkforceOutlet(admin: AdminPrincipal, outletId: string, date: string) {
  if (admin.role === "Super Admin" || admin.role === "HR Admin") return true;
  if (admin.outletScope === outletId) return true;
  const db = await getD1();
  const outlet = await db.prepare("SELECT name FROM outlets WHERE id=?").bind(outletId).first<{ name:string }>();
  if (outlet?.name === admin.outletScope) return true;
  return (await getDelegatedOutletIds(admin.id, date)).includes(outletId);
}

export async function listWorkforceRequests(input: {
  employeeId?: string;
  from: string;
  outletIds?: string[];
  status?: RequestStatus;
  to: string;
}) {
  workforceDateKeys(input.from, input.to);
  await ensureWorkforceSchema();
  const conditions = ["r.end_date >= ?", "r.start_date <= ?"];
  const bindings: unknown[] = [input.from, input.to];
  if (input.employeeId) {
    conditions.push("r.employee_id = ?");
    bindings.push(input.employeeId);
  }
  if (input.status) {
    conditions.push("r.status = ?");
    bindings.push(input.status);
  }
  if (input.outletIds) {
    if (!input.outletIds.length) return [];
    conditions.push(`r.outlet_id IN (${input.outletIds.map(() => "?").join(",")})`);
    bindings.push(...input.outletIds);
  }
  const db = await getD1();
  const { results = [] } = await db.prepare(
    `${REQUEST_SELECT} WHERE ${conditions.join(" AND ")} ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 2000`,
  ).bind(...bindings).all<RequestRow>();
  return results.map(mapRequest);
}

export async function getWorkforceRequest(requestId: string) {
  await ensureWorkforceSchema();
  const db = await getD1();
  const row = await db.prepare(`${REQUEST_SELECT} WHERE r.id = ? LIMIT 1`).bind(requestId).first<RequestRow>();
  return row ? mapRequest(row) : null;
}

export async function workforcePendingCount(outletIds?: string[]) {
  await ensureWorkforceSchema();
  if (outletIds && !outletIds.length) return 0;
  const db = await getD1();
  const where = outletIds
    ? `status = 'pending' AND outlet_id IN (${outletIds.map(() => "?").join(",")})`
    : "status = 'pending'";
  const row = await db.prepare(`SELECT COUNT(*) AS count FROM workforce_requests WHERE ${where}`)
    .bind(...(outletIds ?? [])).first<{ count: number }>();
  return Number(row?.count ?? 0);
}

export async function workforcePendingAbsenceCount(input: {
  from: string;
  outletIds?: string[];
  to: string;
}) {
  workforceDateKeys(input.from, input.to);
  await ensureWorkforceSchema();
  if (input.outletIds && !input.outletIds.length) return 0;
  const conditions = [
    "status = 'pending'",
    "kind IN ('leave','permission','sick')",
    "end_date >= ?",
    "start_date <= ?",
  ];
  const bindings: unknown[] = [input.from, input.to];
  if (input.outletIds) {
    conditions.push(`outlet_id IN (${input.outletIds.map(() => "?").join(",")})`);
    bindings.push(...input.outletIds);
  }
  const db = await getD1();
  const row = await db.prepare(
    `SELECT COUNT(*) AS count FROM workforce_requests WHERE ${conditions.join(" AND ")}`,
  ).bind(...bindings).first<{ count: number }>();
  return Number(row?.count ?? 0);
}

function normalizedSnapshot(records: ApiAttendanceRecord[]) {
  return records.map((record) => ({
    antiSpoofScore: Number(record.antiSpoofScore ?? 0),
    attendanceNote: record.attendanceNote,
    dailyBaseSalary: record.dailyBaseSalary,
    deduction: Number(record.deduction ?? 0),
    employeeId: record.employeeId,
    faceStatus: record.faceStatus,
    id: record.id,
    lateMinutes: Number(record.lateMinutes ?? 0),
    locationStatus: record.locationStatus,
    outletId: record.outletId,
    regionId: record.regionId,
    regionName: record.regionName,
    shiftEnd: record.shiftEnd,
    shiftKey: record.shiftKey,
    shiftStart: record.shiftStart,
    source: record.source,
    status: record.status,
    time: record.time,
    type: record.type,
    workDate: record.workDate,
  })).sort((a, b) => `${a.time}:${a.id}`.localeCompare(`${b.time}:${b.id}`));
}

export async function attendanceSnapshot(employeeId: string, workDate: string) {
  const records = await listAttendanceRecords({ employeeId, fromWorkDate: workDate, limit: 20, toWorkDate: workDate });
  return normalizedSnapshot(records.filter((record) => record.workDate === workDate));
}

export async function datedRequestOutlet(employeeId: string, employeeOutletId: string, workDates: string[]) {
  const outlets = new Set<string>();
  for (const workDate of workDates) {
    const roster = await getRosterAssignment(employeeId, workDate);
    if (roster) outlets.add(roster.outletId);
    else outlets.add(employeeOutletId);
  }
  if (outlets.size !== 1) {
    throw new ApiProblem(422, "MULTIPLE_OUTLETS", "Permohonan lintas outlet harus dipisahkan per outlet.");
  }
  return [...outlets][0]!;
}
export async function listEmployeeCorrectionOptions(employeeId:string, from:string, to:string) {
  workforceDateKeys(from,to);
  await ensureRosterSchema();
  const db = await getD1();
  const { results=[] } = await db.prepare(`SELECT r.employee_id,r.outlet_id,r.work_date,r.shift_key,r.kind,r.start,r.end,o.timezone
    FROM roster_assignments r JOIN outlets o ON o.id=r.outlet_id
    WHERE r.employee_id=? AND r.work_date>=? AND r.work_date<=? AND r.kind='work'
    ORDER BY r.work_date`).bind(employeeId,from,to).all<{
      employee_id:string; outlet_id:string; work_date:string; shift_key:"shift1"|"shift2"; kind:"work"; start:string; end:string; timezone:string;
    }>();
  return results.map((row)=>({employeeId:row.employee_id,outletId:row.outlet_id,workDate:row.work_date,shiftKey:row.shift_key,kind:row.kind,start:row.start,end:row.end,timezone:row.timezone||"Asia/Jakarta"}));
}


export async function prepareCorrectionRecords(
  employeeId: string,
  workDate: string,
  supplied: ApiAttendanceRecord[],
) {
  const employee = await findEmployeeById(employeeId);
  if (!employee) throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
  const roster = await getRosterAssignment(employeeId, workDate);
  if (!roster) {
    throw new ApiProblem(409, "ROSTER_INCOMPLETE", "Roster tanggal koreksi belum ditetapkan.");
  }
  if (roster.kind === "off") {
    throw new ApiProblem(409, "ROSTER_DAY_OFF", "Koreksi absensi tidak dapat dibuat pada roster libur.");
  }
  const outletId = roster.outletId;
  const shiftKey = roster.shiftKey;
  const outlet = await findOutletById(outletId);
  if (!outlet) throw new ApiProblem(404, "OUTLET_NOT_FOUND", "Outlet tanggal koreksi tidak ditemukan.");
  const shift = { start: roster.start, end: roster.end };
  const timezone = outlet.timezone ?? "Asia/Jakarta";
  const interval = shiftInterval(workDate, shift.start, shift.end, timezone);
  const region = outlet.regionId ? await findActiveRegionById(outlet.regionId) : null;
  const db = await getD1();
  const currentRecords = await listAttendanceRecords({
    employeeId,
    fromWorkDate: workDate,
    limit: 20,
    toWorkDate: workDate,
  });
  const suppliedTypes = new Set(supplied.map((record) => record.type));
  const candidates = [
    ...supplied,
    ...currentRecords.filter((record) =>
      record.workDate === workDate &&
      (record.type === "Masuk" || record.type === "Pulang") &&
      !suppliedTypes.has(record.type),
    ),
  ];
  const result: ApiAttendanceRecord[] = [];
  for (const [index, suppliedRecord] of candidates.entries()) {
    if (suppliedRecord.type !== "Masuk" && suppliedRecord.type !== "Pulang") {
      throw new ApiProblem(422, "INVALID_CORRECTION_TYPE", "Koreksi hanya menerima record Masuk atau Pulang.");
    }
    if (suppliedRecord.outletId !== outletId || suppliedRecord.shiftKey !== shiftKey) {
      throw new ApiProblem(422, "ROSTER_MISMATCH", "Outlet atau shift koreksi tidak sesuai roster tanggal tersebut.");
    }
    const instant = new Date(suppliedRecord.time);
    if (Number.isNaN(instant.getTime())) throw new ApiProblem(422, "INVALID_TIME", "Waktu koreksi tidak valid.");
    const localDate = dateInZone(instant, timezone);
    const allowedDate = suppliedRecord.type === "Pulang" && shift.end <= shift.start
      ? shiftDate(workDate, 1)
      : workDate;
    if (localDate !== allowedDate) {
      throw new ApiProblem(422, "CORRECTION_DATE_MISMATCH", "Waktu koreksi tidak berada pada tanggal lokal shift yang diizinkan.");
    }
    const lateMinutes = suppliedRecord.type === "Masuk"
      ? Math.max(0, Math.floor((instant.getTime() - interval.start) / 60_000))
      : 0;
    const penalty = suppliedRecord.type === "Masuk"
      ? await db.prepare(`SELECT deduction FROM penalty_rules
          WHERE from_minute <= ? AND to_minute >= ?
          ORDER BY from_minute DESC LIMIT 1`)
        .bind(lateMinutes, lateMinutes).first<{ deduction: number }>()
      : null;
    result.push({
      antiSpoofScore: 0,
      dailyBaseSalary: Number(region?.dailyBaseSalary ?? 0),
      deduction: Number(penalty?.deduction ?? 0),
      employeeId,
      faceStatus: "Tidak berlaku untuk koreksi",
      id: `pending-correction-${index + 1}`,
      lateMinutes,
      locationStatus: "Koreksi disetujui admin",
      outletId,
      regionId: region?.id,
      regionName: region?.name,
      shiftEnd: shift.end,
      shiftKey,
      shiftStart: shift.start,
      source: "admin-adjustment",
      status: lateMinutes > 0 ? "Terlambat" : "Tepat waktu",
      time: instant.toISOString(),
      type: suppliedRecord.type,
      workDate,
    });
  }
  return result;
}

export async function createWorkforceRequest(input: {
  correctionRecords?: ApiAttendanceRecord[];
  createdByAdminId?: string;
  createdByType: "employee" | "admin";
  employeeId: string;
  endDate: string;
  kind: RequestKind;
  paid: boolean;
  reason: string;
  startDate: string;
}) {
  const workDates = workforceDateKeys(input.startDate, input.endDate);
  if (input.reason.trim().length < 8 || input.reason.trim().length > 1000) {
    throw new ApiProblem(422, "INVALID_REASON", "Alasan wajib 8–1000 karakter.");
  }
  if ((input.createdByType === "admin") !== Boolean(input.createdByAdminId)) {
    throw new ApiProblem(422, "INVALID_CREATOR", "Identitas pembuat permohonan tidak konsisten.");
  }
  const employee = await findEmployeeById(input.employeeId);
  if (!employee) throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
  if (employee.status === "Nonaktif") throw new ApiProblem(409, "EMPLOYEE_INACTIVE", "Karyawan tidak aktif.");
  const paid = input.createdByType === "admin" && input.kind !== "correction"
    ? input.paid
    : false;
  const outletId = await datedRequestOutlet(input.employeeId, employee.outletId, workDates);
  let correctionRecordsJson: string | null = null;
  let correctionSnapshotJson: string | null = null;
  if (input.kind === "correction") {
    if (workDates.length !== 1 || paid || !input.correctionRecords?.length) {
      throw new ApiProblem(422, "INVALID_CORRECTION", "Koreksi hanya untuk satu tanggal dan wajib berisi record pengganti.");
    }
    const authoritativeRecords = await prepareCorrectionRecords(
      input.employeeId,
      input.startDate,
      input.correctionRecords,
    );
    correctionRecordsJson = JSON.stringify(normalizedSnapshot(authoritativeRecords));
    correctionSnapshotJson = JSON.stringify(await attendanceSnapshot(input.employeeId, input.startDate));
  } else if (input.correctionRecords) {
    throw new ApiProblem(422, "INVALID_REQUEST", "Record koreksi hanya boleh untuk permohonan koreksi.");
  }
  await ensureWorkforceSchema();
  const db = await getD1();
  for (const workDate of workDates) await assertPayrollUnlocked(input.employeeId, workDate);
  const overlap = await db.prepare(`
    SELECT id FROM workforce_requests
    WHERE employee_id = ? AND (status = 'pending' OR (status = 'approved' AND kind <> 'correction'))
      AND end_date >= ? AND start_date <= ? LIMIT 1
  `).bind(input.employeeId, input.startDate, input.endDate).first<{ id: string }>();
  if (overlap) throw new ApiProblem(409, "REQUEST_OVERLAP", "Sudah ada permohonan aktif pada rentang tersebut.");
  const id = crypto.randomUUID();
  await db.prepare(`
    INSERT INTO workforce_requests (
      id,employee_id,outlet_id,kind,start_date,end_date,reason,paid,
      correction_records_json,correction_snapshot_json,created_by_type,created_by_admin_id
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  `).bind(
    id, input.employeeId, outletId, input.kind, input.startDate, input.endDate,
    input.reason.trim(), paid ? 1 : 0, correctionRecordsJson, correctionSnapshotJson,
    input.createdByType, input.createdByAdminId ?? null,
  ).run();
  return (await getWorkforceRequest(id))!;
}

export async function listWorkforceBalances(employeeId: string, asOf?: string) {
  if (asOf) validDate(asOf, "asOf");
  await ensureWorkforceSchema();
  const db = await getD1();
  const condition = asOf ? "AND valid_from <= ? AND expires_on >= ?" : "";
  const values = asOf ? [employeeId, asOf, asOf] : [employeeId];
  const { results = [] } = await db.prepare(`
    SELECT id,employee_id,kind,granted_days,remaining_days,valid_from,expires_on,note
    FROM workforce_entitlements WHERE employee_id = ? ${condition}
    ORDER BY expires_on,valid_from,created_at
  `).bind(...values).all<EntitlementRow>();
  return results.map((row): WorkforceBalance => ({
    employeeId: row.employee_id,
    expiresOn: row.expires_on,
    grantedDays: row.granted_days,
    id: row.id,
    kind: row.kind,
    note: row.note,
    remainingDays: row.remaining_days,
    validFrom: row.valid_from,
  }));
}

export async function grantWorkforceEntitlement(input: {
  actorAdminId: string;
  days: number;
  employeeId: string;
  expiresOn: string;
  kind: AbsenceKind;
  note: string;
  validFrom: string;
}) {
  workforceDateKeys(input.validFrom, input.expiresOn, 3660);
  if (!Number.isSafeInteger(input.days) || input.days < 1 || input.days > 3660) {
    throw new ApiProblem(422, "INVALID_DAYS", "Jumlah saldo harus bilangan bulat 1–3660 hari.");
  }
  if (input.note.trim().length < 4 || input.note.trim().length > 500) {
    throw new ApiProblem(422, "INVALID_NOTE", "Catatan saldo wajib 4–500 karakter.");
  }
  const employee = await findEmployeeById(input.employeeId);
  if (!employee) throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
  await ensureWorkforceSchema();
  const db = await getD1();
  const id = crypto.randomUUID();
  await db.prepare(`
    INSERT INTO workforce_entitlements
      (id,employee_id,kind,granted_days,remaining_days,valid_from,expires_on,note,created_by_admin_id)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).bind(id,input.employeeId,input.kind,input.days,input.days,input.validFrom,input.expiresOn,input.note.trim(),input.actorAdminId).run();
  return id;
}

async function entitlementAllocation(request: WorkforceRequest, workDates: string[]) {
  if (!request.paid || request.kind === "correction") return new Map<string, number>();
  const balances = await listWorkforceBalances(request.employeeId) as WorkforceBalance[];
  const available = balances
    .filter((balance) => balance.kind === request.kind && balance.remainingDays > 0)
    .map((balance) => ({ ...balance, available: balance.remainingDays }));
  const allocation = new Map<string, number>();
  for (const workDate of workDates) {
    const grant = available.find((balance) =>
      balance.validFrom <= workDate && balance.expiresOn >= workDate && balance.available > 0,
    );
    if (!grant) {
      throw new ApiProblem(409, "INSUFFICIENT_BALANCE", "Saldo berbayar tidak cukup atau tidak berlaku untuk seluruh tanggal.", { workDate });
    }
    grant.available -= 1;
    allocation.set(grant.id, (allocation.get(grant.id) ?? 0) + 1);
  }
  return allocation;
}

function normalizedApprovedRecords(request: WorkforceRequest, adjustmentId: string) {
  return (request.correctionRecords ?? []).map((record, index) => ({
    ...record,
    clientEventId: undefined,
    evidenceKey: undefined,
    facePhoto: undefined,
    id: `adjustment-${adjustmentId}-${index + 1}`,
    source: "admin-adjustment" as const,
    workDate: request.startDate,
  }));
}

function databaseProblem(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("PAYROLL_LOCKED")) {
    throw new ApiProblem(409, "PAYROLL_LOCKED", "Periode payroll tanggal terkait sudah dikunci.");
  }
  if (message.includes("WORKFORCE_INSUFFICIENT_BALANCE")) {
    throw new ApiProblem(409, "INSUFFICIENT_BALANCE", "Saldo berbayar berubah dan tidak lagi cukup.");
  }
  if (message.includes("APPROVAL_SOURCE_STALE")) {
    throw new ApiProblem(409, "APPROVAL_SOURCE_STALE", "Roster, kapasitas, absensi, atau data kehadiran berubah saat persetujuan. Tinjau ulang permohonan.");
  }
  if (message.includes("ACTIVE_ATTENDANCE")) {
    throw new ApiProblem(409, "ACTIVE_ATTENDANCE", "Ketidakhadiran tidak dapat disetujui karena sudah ada absensi aktif.");
  }
  if (message.includes("workforce_absences_employee_day_idx")) {
    throw new ApiProblem(409, "ABSENCE_CONFLICT", "Tanggal sudah memiliki ketidakhadiran yang disetujui.");
  }
  if (message.includes("workforce_decision_claims")) {
    throw new ApiProblem(409, "REQUEST_ALREADY_DECIDED", "Permohonan telah diproses admin lain.");
  }
  throw error;
}

export async function decideWorkforceRequest(input: {
  actor: AdminPrincipal;
  capacityOverrideReason?: string;
  decision: "approve" | "reject";
  decisionNote: string;
  paid?: boolean;
  requestId: string;
}) {
  const request = await getWorkforceRequest(input.requestId);
  if (!request) throw new ApiProblem(404, "REQUEST_NOT_FOUND", "Permohonan tidak ditemukan.");
  if (request.status !== "pending") throw new ApiProblem(409, "REQUEST_ALREADY_DECIDED", "Permohonan tidak lagi menunggu keputusan.");
  if (!(await adminCanManageWorkforceOutlet(input.actor, request.outletId, new Date().toISOString().slice(0, 10)))) {
    throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Permohonan berada di luar cakupan admin atau delegasi aktif.");
  }
  if (request.createdByAdminId === input.actor.id) {
    throw new ApiProblem(409, "SELF_APPROVAL_FORBIDDEN", "Pembuat permohonan tidak boleh memutus permohonannya sendiri.");
  }
  const note = input.decisionNote.trim();
  if (note.length < 4 || note.length > 1000) {
    throw new ApiProblem(422, "INVALID_DECISION_NOTE", "Catatan keputusan wajib 4–1000 karakter.");
  }
  const db = await getD1();
  if (input.decision === "reject") {
    try {
      await db.batch([
        db.prepare("INSERT INTO workforce_decision_claims(request_id,actor_admin_id) VALUES (?,?)").bind(request.id,input.actor.id),
        db.prepare(`UPDATE workforce_requests SET status='rejected',decided_by_admin_id=?,decided_at=CURRENT_TIMESTAMP,decision_note=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'`).bind(input.actor.id,note,request.id),
      ]);
    } catch (error) {
      databaseProblem(error);
    }
    return (await getWorkforceRequest(request.id))!;
  }

  const workDates = workforceDateKeys(request.startDate, request.endDate);
  const approvedPaid = request.kind === "correction" ? false : (input.paid ?? request.paid);
  if (request.kind === "correction" && input.paid) {
    throw new ApiProblem(422, "INVALID_PAID_CORRECTION", "Koreksi absensi tidak dapat ditandai berbayar.");
  }
  for (const workDate of workDates) await assertPayrollUnlocked(request.employeeId, workDate);
  let scheduledWorkDates = workDates;
  const rosterByDate = new Map<string, RosterAssignment | null>();
  if (request.kind !== "correction") {
    const assignments = await Promise.all(workDates.map(async (workDate) => [workDate, await getRosterAssignment(request.employeeId, workDate)] as const));
    const missingDate = assignments.find(([, assignment]) => !assignment)?.[0];
    if (missingDate) {
      throw new ApiProblem(409, "ROSTER_INCOMPLETE", "Roster wajib lengkap sebelum permohonan ketidakhadiran disetujui.", { workDate: missingDate });
    }
    assignments.forEach(([workDate, assignment]) => rosterByDate.set(workDate, assignment));
    scheduledWorkDates = assignments.filter(([, assignment]) => assignment?.kind === "work").map(([workDate]) => workDate);
  }
  let capacityOverrideReason: string | null = null;
  if (request.kind !== "correction") {
    try {
      await assertStaffingAllowsAbsence(request.employeeId, workDates);
    } catch (error) {
      if (!(error instanceof ApiProblem) || error.code !== "STAFFING_MINIMUM") throw error;
      const override = input.capacityOverrideReason?.trim() ?? "";
      if (override.length < 12 || override.length > 1000) {
        throw new ApiProblem(409, "STAFFING_OVERRIDE_REQUIRED", "Kebutuhan staf minimum tidak terpenuhi. Override wajib disertai alasan 12–1000 karakter.", error.details);
      }
      capacityOverrideReason = override;
    }
  }
  const allocation = await entitlementAllocation({ ...request, paid: approvedPaid }, scheduledWorkDates);
  const sourceRow = await db.prepare(`SELECT ${APPROVAL_SOURCE_TOKEN_SQL} AS token FROM workforce_requests r WHERE r.id=?`)
    .bind(request.id).first<{ token:string }>();
  if (!sourceRow) throw new ApiProblem(404, "REQUEST_NOT_FOUND", "Permohonan tidak ditemukan.");
  const statements = [
    db.prepare(`INSERT INTO workforce_decision_claims(request_id,actor_admin_id,source_token)
      SELECT r.id, ?, ? FROM workforce_requests r
      WHERE r.id=? AND r.status='pending' AND ? = ${APPROVAL_SOURCE_TOKEN_SQL}`)
      .bind(input.actor.id,sourceRow.token,request.id,sourceRow.token),
  ];
  for (const [entitlementId, days] of allocation) {
    statements.push(db.prepare("INSERT INTO workforce_entitlement_usage(id,entitlement_id,request_id,days) VALUES (?,?,?,?)")
      .bind(crypto.randomUUID(),entitlementId,request.id,days));
    statements.push(db.prepare("UPDATE workforce_entitlements SET remaining_days=remaining_days-? WHERE id=? AND remaining_days>=?")
      .bind(days,entitlementId,days));
  }
  let adjustmentId: string | null = null;
  if (request.kind === "correction") {
    const currentSnapshot = await attendanceSnapshot(request.employeeId, request.startDate);
    if (JSON.stringify(currentSnapshot) !== JSON.stringify(request.correctionSnapshot ?? [])) {
      throw new ApiProblem(409, "CORRECTION_SNAPSHOT_STALE", "Data absensi berubah sejak permohonan dibuat. Buat permohonan koreksi baru.");
    }
    adjustmentId = crypto.randomUUID();
    const records = normalizedApprovedRecords(request, adjustmentId);
    statements.push(db.prepare(`
      INSERT INTO attendance_adjustments(id,employee_id,work_date,records_json,reason,actor_admin_id,request_id)
      VALUES (?,?,?,?,?,?,?)
    `).bind(adjustmentId,request.employeeId,request.startDate,JSON.stringify(records),request.reason,input.actor.id,request.id));
  } else {
    for (const workDate of workDates) {
      statements.push(db.prepare(`
        INSERT INTO workforce_absences(id,request_id,employee_id,outlet_id,work_date,kind,paid)
        VALUES (?,?,?,?,?,?,?)
      `).bind(crypto.randomUUID(),request.id,request.employeeId,request.outletId,workDate,request.kind,approvedPaid && rosterByDate.get(workDate)?.kind === "work" ? 1 : 0));
    }
  }
  statements.push(db.prepare(`
    UPDATE workforce_requests SET status='approved',paid=?,decided_by_admin_id=?,decided_at=CURRENT_TIMESTAMP,
      decision_note=?,capacity_override_reason=?,approved_days=?,updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND status='pending'
  `).bind(approvedPaid ? 1 : 0,input.actor.id,note,capacityOverrideReason,request.kind === "correction" ? 0 : scheduledWorkDates.length,request.id));
  try {
    await db.batch(statements);
  } catch (error) {
    databaseProblem(error);
  }
  const approved = (await getWorkforceRequest(request.id))!;
  if (approved.status !== "approved" || (request.kind === "correction" && !adjustmentId)) {
    throw new ApiProblem(409, "REQUEST_APPROVAL_FAILED", "Persetujuan tidak dapat disimpan secara atomik.");
  }
  return approved;
}

export async function cancelWorkforceRequest(input: {
  actorAdmin?: AdminPrincipal;
  employeeId?: string;
  requestId: string;
}) {
  const request = await getWorkforceRequest(input.requestId);
  if (!request) throw new ApiProblem(404, "REQUEST_NOT_FOUND", "Permohonan tidak ditemukan.");
  if (request.status !== "pending") {
    throw new ApiProblem(409, "CANCEL_NOT_ALLOWED", "Hanya permohonan yang masih menunggu yang dapat dibatalkan.");
  }
  if (input.employeeId && request.employeeId !== input.employeeId) {
    throw new ApiProblem(403, "REQUEST_FORBIDDEN", "Permohonan bukan milik karyawan ini.");
  }
  if (input.actorAdmin && !(await adminCanManageWorkforceOutlet(input.actorAdmin, request.outletId, new Date().toISOString().slice(0, 10)))) {
    throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Permohonan berada di luar cakupan admin.");
  }
  const db = await getD1();
  const result = await db.prepare("UPDATE workforce_requests SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'")
    .bind(request.id).run();
  if (Number(result.meta?.changes ?? 0) !== 1) throw new ApiProblem(409, "REQUEST_ALREADY_DECIDED", "Status permohonan telah berubah.");
  return (await getWorkforceRequest(request.id))!;
}

export async function listApproverDelegations() {
  await ensureWorkforceSchema();
  const db = await getD1();
  const { results = [] } = await db.prepare("SELECT * FROM workforce_approver_delegations ORDER BY valid_from DESC,created_at DESC")
    .all<DelegationRow>();
  return results.map((row): ApproverDelegation => ({
    createdAt: row.created_at,
    createdByAdminId: row.created_by_admin_id,
    delegateAdminId: row.delegate_admin_id,
    id: row.id,
    outletId: row.outlet_id,
    principalAdminId: row.principal_admin_id,
    reason: row.reason,
    validFrom: row.valid_from,
    validTo: row.valid_to,
  }));
}

export async function createApproverDelegation(input: {
  actor: AdminPrincipal;
  delegateAdminId: string;
  outletId: string;
  principalAdminId: string;
  reason: string;
  validFrom: string;
  validTo: string;
}) {
  workforceDateKeys(input.validFrom,input.validTo,3660);
  if (input.delegateAdminId === input.principalAdminId) {
    throw new ApiProblem(422,"INVALID_DELEGATION","Pemberi dan penerima delegasi harus berbeda.");
  }
  if (input.reason.trim().length < 8 || input.reason.trim().length > 500) {
    throw new ApiProblem(422,"INVALID_REASON","Alasan delegasi wajib 8–500 karakter.");
  }
  await ensureWorkforceSchema();
  const db = await getD1();
  const principal = await db.prepare(`SELECT a.id,a.role,a.outlet_scope,a.status,o.name AS outlet_name
      FROM admins a LEFT JOIN outlets o ON o.id=? WHERE a.id=?`)
    .bind(input.outletId,input.principalAdminId)
    .first<{ id:string; role:string; outlet_scope:string; outlet_name:string|null; status:string }>();
  const delegate = await db.prepare("SELECT id,status FROM admins WHERE id=?")
    .bind(input.delegateAdminId).first<{ id:string; status:string }>();
  if (!principal || !delegate || principal.status !== "Aktif" || delegate.status !== "Aktif") {
    throw new ApiProblem(404,"ADMIN_NOT_FOUND","Admin aktif pemberi/penerima delegasi tidak ditemukan.");
  }
  if (principal.role !== "Outlet Manager" || (principal.outlet_scope !== input.outletId && principal.outlet_scope !== principal.outlet_name)) {
    throw new ApiProblem(422,"INVALID_PRINCIPAL_SCOPE","Pemberi delegasi harus Outlet Manager untuk outlet tersebut.");
  }
  if (input.actor.role !== "Super Admin" && input.actor.role !== "HR Admin" && input.actor.id !== input.principalAdminId) {
    throw new ApiProblem(403,"FORBIDDEN","Admin tidak boleh membuat delegasi untuk principal tersebut.");
  }
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO workforce_approver_delegations
    (id,principal_admin_id,delegate_admin_id,outlet_id,valid_from,valid_to,reason,created_by_admin_id)
    VALUES (?,?,?,?,?,?,?,?)`)
    .bind(id,input.principalAdminId,input.delegateAdminId,input.outletId,input.validFrom,input.validTo,input.reason.trim(),input.actor.id).run();
  return id;
}

export async function deleteApproverDelegation(id: string, actor: AdminPrincipal) {
  await ensureWorkforceSchema();
  const db = await getD1();
  const delegation = await db.prepare("SELECT principal_admin_id FROM workforce_approver_delegations WHERE id=?")
    .bind(id).first<{ principal_admin_id:string }>();
  if (!delegation) throw new ApiProblem(404,"DELEGATION_NOT_FOUND","Delegasi tidak ditemukan.");
  if (actor.role !== "Super Admin" && actor.role !== "HR Admin" && actor.id !== delegation.principal_admin_id) {
    throw new ApiProblem(403,"FORBIDDEN","Admin tidak boleh menghapus delegasi ini.");
  }
  await db.prepare("DELETE FROM workforce_approver_delegations WHERE id=?").bind(id).run();
}

export async function getAttachmentReference(requestId: string) {
  await ensureWorkforceSchema();
  const db = await getD1();
  return db.prepare(`SELECT employee_id,outlet_id,start_date,status,attachment_key,attachment_name,attachment_type,attachment_size
    FROM workforce_requests WHERE id=?`).bind(requestId).first<{
      employee_id:string; outlet_id:string; start_date:string; status:RequestStatus;
      attachment_key:string|null; attachment_name:string|null; attachment_type:string|null; attachment_size:number|null;
    }>();
}

export async function setAttachmentReference(input: {
  contentType:string; key:string; name:string; requestId:string; size:number;
}) {
  await ensureWorkforceSchema();
  const db = await getD1();
  const result = await db.prepare(`UPDATE workforce_requests SET attachment_key=?,attachment_name=?,attachment_type=?,attachment_size=?,updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND status='pending' AND attachment_key IS NULL`)
    .bind(input.key,input.name,input.contentType,input.size,input.requestId).run();
  if (Number(result.meta?.changes ?? 0) !== 1) {
    throw new ApiProblem(409,"ATTACHMENT_NOT_ALLOWED","Lampiran hanya dapat ditambahkan sekali saat permohonan masih menunggu.");
  }
}

export async function clearAttachmentReference(requestId:string, expectedKey:string) {
  await ensureWorkforceSchema();
  const db = await getD1();
  const result = await db.prepare(`UPDATE workforce_requests SET attachment_key=NULL,attachment_name=NULL,attachment_type=NULL,attachment_size=NULL,updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND status='pending' AND attachment_key=?`).bind(requestId,expectedKey).run();
  if (Number(result.meta?.changes ?? 0) !== 1) {
    throw new ApiProblem(409,"ATTACHMENT_NOT_ALLOWED","Lampiran tidak dapat dihapus setelah permohonan diproses.");
  }
}
