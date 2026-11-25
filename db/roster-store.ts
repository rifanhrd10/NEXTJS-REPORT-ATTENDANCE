import { ApiProblem } from "../app/api/_lib/http";
import { MAX_ROSTER_PLAN_DAYS, type RosterDayUpdate, type RosterDayVersion, type RosterPlanDay, type RosterSlot, type SavedRosterDay } from "../app/operations/roster-plan";
import { shiftInterval } from "../app/operations/time";
import type { AdminPrincipal } from "./auth-store";
import { getD1, type D1DatabaseLike, type D1PreparedStatementLike } from "./runtime";

export type RosterAssignment = {
  id: string;
  employeeId: string;
  outletId: string;
  workDate: string;
  shiftKey: "shift1" | "shift2";
  kind: "work" | "off";
  start: string;
  end: string;
};

export type RosterAssignmentDetail = RosterAssignment & {
  reason: string;
  actorAdminId: string;
  version: number;
  employeeName?: string;
  outletName?: string;
  position?: string;
};

export type StaffingRequirement = {
  id: string;
  outletId: string;
  shiftKey: "shift1" | "shift2";
  position: string;
  minimum: number;
};

export type StaffingCoverage = StaffingRequirement & {
  workDate: string;
  scheduled: number;
  approvedAbsences: number;
  available: number;
  deficit: number;
};

export type ShiftSwapRequest = {
  id: string;
  requesterEmployeeId: string;
  requesterName?: string;
  counterpartEmployeeId: string;
  counterpartName?: string;
  requesterAssignmentId: string;
  counterpartAssignmentId: string;
  requesterAssignmentVersion: number;
  counterpartAssignmentVersion: number;
  status: "pending_counterpart" | "accepted" | "approved" | "rejected" | "cancelled";
  reason: string;
  adminNote: string | null;
  createdAt: string;
};

type AssignmentRow = {
  id: string; employee_id: string; outlet_id: string; work_date: string;
  shift_key: RosterAssignment["shiftKey"]; kind: RosterAssignment["kind"];
  start: string; end: string; start_at: number; end_at: number; reason: string; actor_admin_id: string; version: number;
  employee_name?: string; outlet_name?: string; position?: string;
};
type RequirementRow = { id: string; outlet_id: string; shift_key: StaffingRequirement["shiftKey"]; position: string; minimum: number };
type SwapRow = {
  id: string; requester_employee_id: string; requester_name?: string; counterpart_employee_id: string;
  counterpart_name?: string; requester_assignment_id: string; counterpart_assignment_id: string;
  requester_assignment_version: number; counterpart_assignment_version: number; status: ShiftSwapRequest["status"];
  reason: string; admin_note: string | null; created_at: string;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
let schemaReady: Promise<void> | null = null;

function publicAssignment(row: AssignmentRow): RosterAssignment {
  return { id: row.id, employeeId: row.employee_id, outletId: row.outlet_id, workDate: row.work_date,
    shiftKey: row.shift_key, kind: row.kind, start: row.start, end: row.end };
}

function assignment(row: AssignmentRow): RosterAssignmentDetail {
  return { id: row.id, employeeId: row.employee_id, outletId: row.outlet_id, workDate: row.work_date,
    shiftKey: row.shift_key, kind: row.kind, start: row.start, end: row.end, reason: row.reason,
    actorAdminId: row.actor_admin_id, version: row.version, employeeName: row.employee_name,
    outletName: row.outlet_name, position: row.position };
}
function requirement(row: RequirementRow): StaffingRequirement {
  return { id: row.id, outletId: row.outlet_id, shiftKey: row.shift_key, position: row.position, minimum: row.minimum };
}
function swap(row: SwapRow): ShiftSwapRequest {
  return { id: row.id, requesterEmployeeId: row.requester_employee_id, requesterName: row.requester_name,
    counterpartEmployeeId: row.counterpart_employee_id, counterpartName: row.counterpart_name,
    requesterAssignmentId: row.requester_assignment_id, counterpartAssignmentId: row.counterpart_assignment_id,
    requesterAssignmentVersion: row.requester_assignment_version, counterpartAssignmentVersion: row.counterpart_assignment_version,
    status: row.status, reason: row.reason, adminNote: row.admin_note, createdAt: row.created_at };
}
function validDate(value: string, field = "tanggal") {
  const instant = Date.parse(`${value}T00:00:00Z`);
  if (!DATE.test(value) || Number.isNaN(instant) || new Date(instant).toISOString().slice(0, 10) !== value) {
    throw new ApiProblem(422, "INVALID_DATE", `${field} tidak valid.`);
  }
  return value;
}
function validRange(from: string, to: string) {
  validDate(from, "from"); validDate(to, "to");
  if (from > to) throw new ApiProblem(422, "INVALID_RANGE", "Rentang tanggal terbalik.");
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  if (days > 366) throw new ApiProblem(422, "RANGE_TOO_LARGE", "Rentang maksimum 366 hari.");
}
function dateOffset(date: string, amount: number) {
  const value = new Date(`${date}T00:00:00Z`); value.setUTCDate(value.getUTCDate() + amount); return value.toISOString().slice(0, 10);
}
function overlaps(leftStart: number, leftEnd: number, rightStart: number, rightEnd: number) {
  return leftStart < rightEnd && rightStart < leftEnd;
}
function canAccess(admin: AdminPrincipal, outletId: string) {
  return admin.role !== "Outlet Manager" || admin.outletScope === outletId;
}
function changed(result: unknown) {
  return Number((result as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0);
}
async function tableExists(db: D1DatabaseLike, name: string) {
  return Boolean(await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").bind(name).first());
}
async function rosterMutationBatch(db: D1DatabaseLike, statements: D1PreparedStatementLike[]) {
  try {
    return await db.batch(statements);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("PAYROLL_LOCKED")) throw new ApiProblem(409, "PAYROLL_LOCKED", "Payroll tanggal ini telah dikunci.");
    if (message.includes("APPROVED_ABSENCE")) throw new ApiProblem(409, "APPROVED_ABSENCE", "Karyawan memiliki ketidakhadiran yang telah disetujui.");
    if (message.includes("ATTENDANCE_EXISTS")) throw new ApiProblem(409, "ATTENDANCE_EXISTS", "Absensi mobile sudah tercatat; gunakan alur koreksi.");
    if (message.includes("SWAP_PENDING")) throw new ApiProblem(409, "SWAP_PENDING", "Jadwal memiliki permintaan pertukaran aktif.");
    if (message.includes("SHIFT_OVERLAP")) throw new ApiProblem(409, "SHIFT_OVERLAP", "Jadwal bertumpang tindih dengan shift lain.");
    if (message.includes("roster_employee_date_uidx") || message.includes("roster_assignments.employee_id")) {
      throw new ApiProblem(409, "ROSTER_CONFLICT", "Karyawan sudah memiliki jadwal pada tanggal tersebut.");
    }
    throw error;
  }
}
async function assertPayrollUnlocked(employeeId: string, workDate: string) {
  const db = await getD1();
  if (!(await tableExists(db, "payroll_employee_lock_days"))) return;
  const locked = await db.prepare("SELECT period_id FROM payroll_employee_lock_days WHERE employee_id=? AND work_date=?")
    .bind(employeeId, workDate).first<{ period_id: string }>();
  if (locked) throw new ApiProblem(409, "PAYROLL_LOCKED", "Payroll tanggal ini telah dikunci.", { periodId: locked.period_id });
}


async function ensureRosterIntervalColumns(db: D1DatabaseLike) {
  const { results = [] } = await db.prepare("PRAGMA table_info(roster_assignments)").all<{ name: string }>();
  const names = new Set(results.map((column) => column.name));
  const alters = [];
  if (!names.has("start_at")) alters.push(db.prepare("ALTER TABLE roster_assignments ADD COLUMN start_at INTEGER NOT NULL DEFAULT 0"));
  if (!names.has("end_at")) alters.push(db.prepare("ALTER TABLE roster_assignments ADD COLUMN end_at INTEGER NOT NULL DEFAULT 0"));
  if (alters.length) await db.batch(alters);
  const { results: stale = [] } = await db.prepare(`SELECT r.id,r.work_date,r.start,r.end,o.timezone
    FROM roster_assignments r JOIN outlets o ON o.id=r.outlet_id WHERE r.start_at=0 OR r.end_at=0`)
    .all<{ id: string; work_date: string; start: string; end: string; timezone: string }>();
  if (stale.length) {
    await db.batch(stale.map((row) => {
      const value = shiftInterval(row.work_date, row.start, row.end, row.timezone);
      return db.prepare("UPDATE roster_assignments SET start_at=?,end_at=? WHERE id=?").bind(value.start, value.end, row.id);
    }));
  }
}

async function ensureRosterPayrollGuards(db: D1DatabaseLike) {
  if (!(await tableExists(db, "payroll_employee_lock_days"))) return;
  await db.batch([
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_roster_insert BEFORE INSERT ON roster_assignments
      WHEN EXISTS(SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=NEW.employee_id AND l.work_date=NEW.work_date)
      BEGIN SELECT RAISE(ABORT,'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_roster_update BEFORE UPDATE ON roster_assignments
      WHEN EXISTS(SELECT 1 FROM payroll_employee_lock_days l
        WHERE (l.employee_id=OLD.employee_id AND l.work_date=OLD.work_date)
           OR (l.employee_id=NEW.employee_id AND l.work_date=NEW.work_date))
      BEGIN SELECT RAISE(ABORT,'PAYROLL_LOCKED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS payroll_guard_roster_delete BEFORE DELETE ON roster_assignments
      WHEN EXISTS(SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=OLD.employee_id AND l.work_date=OLD.work_date)
      BEGIN SELECT RAISE(ABORT,'PAYROLL_LOCKED'); END`),
  ]);
}
async function ensureAttendanceRosterGuards(db: D1DatabaseLike) {
  await db.batch([
    db.prepare(`CREATE TRIGGER IF NOT EXISTS attendance_guard_roster_insert BEFORE INSERT ON roster_assignments
      WHEN EXISTS(SELECT 1 FROM attendance_records a WHERE a.employee_id=NEW.employee_id AND a.work_date=NEW.work_date AND a.source='mobile' AND a.deleted=0)
      BEGIN SELECT RAISE(ABORT,'ATTENDANCE_EXISTS'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS attendance_guard_roster_update BEFORE UPDATE ON roster_assignments
      WHEN EXISTS(SELECT 1 FROM attendance_records a WHERE a.employee_id=OLD.employee_id AND a.work_date=OLD.work_date AND a.source='mobile' AND a.deleted=0)
        OR EXISTS(SELECT 1 FROM attendance_records a WHERE a.employee_id=NEW.employee_id AND a.work_date=NEW.work_date AND a.source='mobile' AND a.deleted=0)
      BEGIN SELECT RAISE(ABORT,'ATTENDANCE_EXISTS'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS attendance_guard_roster_delete BEFORE DELETE ON roster_assignments
      WHEN EXISTS(SELECT 1 FROM attendance_records a WHERE a.employee_id=OLD.employee_id AND a.work_date=OLD.work_date AND a.source='mobile' AND a.deleted=0)
      BEGIN SELECT RAISE(ABORT,'ATTENDANCE_EXISTS'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS roster_guard_mobile_checkin BEFORE INSERT ON attendance_records
      WHEN NEW.source='mobile' AND NEW.type='Masuk' AND NOT EXISTS(
        SELECT 1 FROM roster_assignments r WHERE r.employee_id=NEW.employee_id AND r.work_date=NEW.work_date
          AND r.kind='work' AND r.outlet_id=NEW.outlet_id AND r.shift_key=NEW.shift_key
          AND r.start=NEW.shift_start AND r.end=NEW.shift_end)
      BEGIN SELECT RAISE(ABORT,'ROSTER_CHANGED'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS roster_active_swap_insert BEFORE INSERT ON shift_swap_requests
      WHEN EXISTS(SELECT 1 FROM shift_swap_requests s WHERE s.status IN ('pending_counterpart','accepted')
        AND (s.requester_assignment_id IN (NEW.requester_assignment_id,NEW.counterpart_assignment_id)
          OR s.counterpart_assignment_id IN (NEW.requester_assignment_id,NEW.counterpart_assignment_id)))
      BEGIN SELECT RAISE(ABORT,'SWAP_PENDING'); END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS roster_active_swap_delete BEFORE DELETE ON roster_assignments
      WHEN EXISTS(SELECT 1 FROM shift_swap_requests s WHERE s.status IN ('pending_counterpart','accepted')
        AND (s.requester_assignment_id=OLD.id OR s.counterpart_assignment_id=OLD.id))
      BEGIN SELECT RAISE(ABORT,'SWAP_PENDING'); END`),
  ]);
}
async function ensureRosterIntegrityGuards(db: D1DatabaseLike) {
  const overlap = `(NEW.kind='work' AND EXISTS(
    SELECT 1 FROM roster_assignments r WHERE r.employee_id=NEW.employee_id AND r.id<>NEW.id AND r.kind='work'
      AND r.start_at < NEW.end_at AND NEW.start_at < r.end_at))`;
  const statements = [
    db.prepare("DROP TRIGGER IF EXISTS roster_overlap_insert"),
    db.prepare("DROP TRIGGER IF EXISTS roster_overlap_update"),
    db.prepare(`CREATE TRIGGER roster_overlap_insert BEFORE INSERT ON roster_assignments WHEN ${overlap}
      BEGIN SELECT RAISE(ABORT,'SHIFT_OVERLAP'); END`),
    db.prepare(`CREATE TRIGGER roster_overlap_update BEFORE UPDATE ON roster_assignments WHEN ${overlap}
      BEGIN SELECT RAISE(ABORT,'SHIFT_OVERLAP'); END`),
  ];
  if (await tableExists(db, "workforce_absences")) {
    statements.push(
      db.prepare(`CREATE TRIGGER IF NOT EXISTS workforce_guard_roster_insert BEFORE INSERT ON roster_assignments
        WHEN NEW.kind='work' AND EXISTS(SELECT 1 FROM workforce_absences w WHERE w.employee_id=NEW.employee_id AND w.work_date=NEW.work_date)
        BEGIN SELECT RAISE(ABORT,'APPROVED_ABSENCE'); END`),
      db.prepare(`CREATE TRIGGER IF NOT EXISTS workforce_guard_roster_update BEFORE UPDATE ON roster_assignments
        WHEN NEW.kind='work' AND EXISTS(SELECT 1 FROM workforce_absences w WHERE w.employee_id=NEW.employee_id AND w.work_date=NEW.work_date)
        BEGIN SELECT RAISE(ABORT,'APPROVED_ABSENCE'); END`),
    );
  }
  await db.batch(statements);
}




export function ensureRosterSchema(): Promise<void> {
  if (!schemaReady) schemaReady = (async () => {
    const db = await getD1();
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS roster_assignments (
        id TEXT PRIMARY KEY NOT NULL, employee_id TEXT NOT NULL, outlet_id TEXT NOT NULL, work_date TEXT NOT NULL,
        shift_key TEXT NOT NULL CHECK (shift_key IN ('shift1','shift2')), kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work','off')),
        start TEXT NOT NULL, end TEXT NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
        reason TEXT NOT NULL, actor_admin_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(employee_id) REFERENCES employees(id), FOREIGN KEY(outlet_id) REFERENCES outlets(id), FOREIGN KEY(actor_admin_id) REFERENCES admins(id))`),
      db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS roster_employee_date_uidx ON roster_assignments(employee_id,work_date)"),
      db.prepare("CREATE INDEX IF NOT EXISTS roster_outlet_date_idx ON roster_assignments(outlet_id,work_date,shift_key)"),
      db.prepare(`CREATE TABLE IF NOT EXISTS staffing_requirements (
        id TEXT PRIMARY KEY NOT NULL, outlet_id TEXT NOT NULL, shift_key TEXT NOT NULL CHECK (shift_key IN ('shift1','shift2')),
        position TEXT NOT NULL DEFAULT '*', minimum INTEGER NOT NULL CHECK (minimum >= 0), created_by_admin_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(outlet_id) REFERENCES outlets(id), FOREIGN KEY(created_by_admin_id) REFERENCES admins(id),
        UNIQUE(outlet_id,shift_key,position))`),
      db.prepare(`CREATE TABLE IF NOT EXISTS shift_swap_requests (
        id TEXT PRIMARY KEY NOT NULL, requester_employee_id TEXT NOT NULL, counterpart_employee_id TEXT NOT NULL,
        requester_assignment_id TEXT NOT NULL, counterpart_assignment_id TEXT NOT NULL,
        requester_assignment_version INTEGER NOT NULL, counterpart_assignment_version INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending_counterpart','accepted','approved','rejected','cancelled')), reason TEXT NOT NULL,
        decided_by_admin_id TEXT, admin_note TEXT, counterpart_responded_at TEXT, decided_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(requester_employee_id) REFERENCES employees(id), FOREIGN KEY(counterpart_employee_id) REFERENCES employees(id),
        FOREIGN KEY(decided_by_admin_id) REFERENCES admins(id), CHECK(requester_employee_id <> counterpart_employee_id),
        CHECK(requester_assignment_id <> counterpart_assignment_id))`),
      db.prepare("CREATE INDEX IF NOT EXISTS swap_requester_status_idx ON shift_swap_requests(requester_employee_id,status,created_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS swap_counterpart_status_idx ON shift_swap_requests(counterpart_employee_id,status,created_at)"),
      db.prepare(`CREATE TABLE IF NOT EXISTS roster_change_history (
        id TEXT PRIMARY KEY NOT NULL, assignment_id TEXT, employee_id TEXT NOT NULL, work_date TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN ('created','updated','deleted','swap')), before_json TEXT, after_json TEXT,
        reason TEXT NOT NULL, actor_type TEXT NOT NULL CHECK(actor_type IN ('admin','employee')), actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(employee_id) REFERENCES employees(id))`),
      db.prepare("CREATE INDEX IF NOT EXISTS roster_history_employee_date_idx ON roster_change_history(employee_id,work_date,created_at)"),
    ]);
    await ensureRosterIntervalColumns(db);
    await ensureAttendanceRosterGuards(db);
    await ensureRosterIntegrityGuards(db);
  })().catch((error) => { schemaReady = null; throw error; });
  return schemaReady;
}

export async function listRosterAssignments(
  from: string,
  to: string,
  outletIds?: string[],
): Promise<RosterAssignment[]> {
  validRange(from, to);
  if (outletIds && !outletIds.length) return [];
  await ensureRosterSchema();
  const db = await getD1();
  const outletScope = outletIds?.length
    ? ` AND outlet_id IN (${outletIds.map(() => "?").join(",")})`
    : "";
  const { results = [] } = await db.prepare(`SELECT id,employee_id,outlet_id,work_date,shift_key,kind,start,end,start_at,end_at,reason,actor_admin_id,version
    FROM roster_assignments WHERE work_date BETWEEN ? AND ?${outletScope} ORDER BY work_date,start,employee_id`)
    .bind(from, to, ...(outletIds ?? []))
    .all<AssignmentRow>();
  return results.map(publicAssignment);
}
export async function getRosterAssignment(employeeId: string, workDate: string): Promise<RosterAssignment | null> {
  validDate(workDate); await ensureRosterSchema(); const db = await getD1();
  const row = await db.prepare(`SELECT id,employee_id,outlet_id,work_date,shift_key,kind,start,end,start_at,end_at,reason,actor_admin_id,version
    FROM roster_assignments WHERE employee_id=? AND work_date=?`).bind(employeeId, workDate).first<AssignmentRow>();
  return row ? publicAssignment(row) : null;
}
export async function listRosterAssignmentDetails(from: string, to: string, outletId?: string) {
  validRange(from, to); await ensureRosterSchema(); const db = await getD1();
  const query = `SELECT r.*,e.name employee_name,e.position,o.name outlet_name FROM roster_assignments r
    JOIN employees e ON e.id=r.employee_id JOIN outlets o ON o.id=r.outlet_id
    WHERE r.work_date BETWEEN ? AND ? ${outletId ? "AND r.outlet_id=?" : ""} ORDER BY r.work_date,r.start,e.name`;
  const statement = db.prepare(query).bind(from, to, ...(outletId ? [outletId] : []));
  const { results = [] } = await statement.all<AssignmentRow>(); return results.map(assignment);
}

const rosterEditBlockMessages = {
  PAYROLL_LOCKED: "Payroll terkunci",
  ATTENDANCE_EXISTS: "Absensi sudah tercatat",
  SWAP_PENDING: "Pertukaran shift sedang diproses",
};
type RosterEditBlock = keyof typeof rosterEditBlockMessages;
type EditableAssignmentRow = AssignmentRow & { blocked: RosterEditBlock | null };

function activeRosterSwap(row: string) {
  return `EXISTS(SELECT 1 FROM shift_swap_requests s WHERE s.status IN ('pending_counterpart','accepted')
    AND (s.requester_assignment_id=${row}.id OR s.counterpart_assignment_id=${row}.id))`;
}

async function rosterEditBlock(db: D1DatabaseLike) {
  const payroll = await tableExists(db, "payroll_employee_lock_days")
    ? `WHEN EXISTS(SELECT 1 FROM payroll_employee_lock_days l WHERE l.employee_id=r.employee_id AND l.work_date=r.work_date) THEN 'PAYROLL_LOCKED'`
    : "";
  return `CASE ${payroll}
    WHEN EXISTS(SELECT 1 FROM attendance_records a WHERE a.employee_id=r.employee_id AND a.work_date=r.work_date AND a.source='mobile' AND a.deleted=0) THEN 'ATTENDANCE_EXISTS'
    WHEN ${activeRosterSwap("r")} THEN 'SWAP_PENDING' END`;
}

function assignmentSlot(row: AssignmentRow): RosterSlot {
  return row.kind === "off" ? "off" : row.shift_key;
}

export async function listSavedRosterDays(from: string, to: string, employeeId: string, outletId: string): Promise<SavedRosterDay[]> {
  validRange(from, to);
  await ensureRosterSchema();
  const db = await getD1();
  const { results = [] } = await db.prepare(`SELECT r.*, ${await rosterEditBlock(db)} AS blocked
    FROM roster_assignments r WHERE r.employee_id=? AND r.outlet_id=? AND r.work_date BETWEEN ? AND ? ORDER BY r.work_date`)
    .bind(employeeId, outletId, from, to).all<EditableAssignmentRow>();
  return results.map((row) => ({
    id: row.id, version: row.version, workDate: row.work_date, slot: assignmentSlot(row),
    start: row.start, end: row.end, blockedReason: row.blocked ? rosterEditBlockMessages[row.blocked] : null,
  }));
}

async function absenceSet(db: D1DatabaseLike, from: string, to: string) {
  if (!(await tableExists(db, "workforce_absences"))) return new Set<string>();
  const { results = [] } = await db.prepare("SELECT employee_id,work_date FROM workforce_absences WHERE work_date BETWEEN ? AND ?")
    .bind(from, to).all<{ employee_id: string; work_date: string }>();
  return new Set(results.map((row) => `${row.employee_id}|${row.work_date}`));
}
export async function listStaffingCoverage(from: string, to: string, outletId?: string): Promise<StaffingCoverage[]> {
  validRange(from, to); await ensureRosterSchema(); const db = await getD1();
  const { results: reqRows = [] } = await db.prepare(`SELECT id,outlet_id,shift_key,position,minimum FROM staffing_requirements
    ${outletId ? "WHERE outlet_id=?" : ""} ORDER BY outlet_id,shift_key,position`).bind(...(outletId ? [outletId] : [])).all<RequirementRow>();
  if (!reqRows.length) return [];
  const { results: rows = [] } = await db.prepare(`SELECT r.employee_id,r.outlet_id,r.work_date,r.shift_key,e.position FROM roster_assignments r
    JOIN employees e ON e.id=r.employee_id WHERE r.kind='work' AND r.work_date BETWEEN ? AND ? ${outletId ? "AND r.outlet_id=?" : ""}`)
    .bind(from, to, ...(outletId ? [outletId] : [])).all<{ employee_id: string; outlet_id: string; work_date: string; shift_key: string; position: string }>();
  const absent = await absenceSet(db, from, to); const answer: StaffingCoverage[] = [];
  for (let date = from; date <= to; date = dateOffset(date, 1)) for (const raw of reqRows) {
    const req = requirement(raw); const matching = rows.filter((row) => row.work_date === date && row.outlet_id === req.outletId && row.shift_key === req.shiftKey && (req.position === "*" || row.position === req.position));
    const approvedAbsences = matching.filter((row) => absent.has(`${row.employee_id}|${date}`)).length;
    const available = matching.length - approvedAbsences;
    answer.push({ ...req, workDate: date, scheduled: matching.length, approvedAbsences, available, deficit: Math.max(0, req.minimum - available) });
  }
  return answer;
}

export async function assertStaffingAllowsAbsence(employeeId: string, workDates: string[]) {
  const unique = [...new Set(workDates)]; if (!unique.length) return; unique.forEach((date) => validDate(date));
  await ensureRosterSchema(); const db = await getD1(); const from = unique.sort()[0]; const to = unique[unique.length - 1];
  const assignments = await Promise.all(unique.map((date) => getRosterAssignment(employeeId, date)));
  const affected = assignments.filter((item): item is RosterAssignment => Boolean(item && item.kind === "work"));
  if (!affected.length) return;
  const outletIds = [...new Set(affected.map((item) => item.outletId))];
  for (const outletId of outletIds) {
    const coverage = await listStaffingCoverage(from, to, outletId);
    const { position } = await db.prepare("SELECT position FROM employees WHERE id=?").bind(employeeId).first<{ position: string }>() ?? { position: "" };
    const blocked = coverage.find((item) => unique.includes(item.workDate) && affected.some((slot) => slot.workDate === item.workDate && slot.outletId === item.outletId && slot.shiftKey === item.shiftKey) && (item.position === "*" || item.position === position) && item.available - 1 < item.minimum);
    if (blocked) throw new ApiProblem(409, "STAFFING_MINIMUM", `Persetujuan membuat staf ${blocked.workDate} di bawah minimum.`, { coverage: blocked });
  }
}
async function assertSwapStaffing(db: D1DatabaseLike, first: AssignmentRow, second: AssignmentRow) {
  const dates = [...new Set([first.work_date, second.work_date])].sort();
  const { results: requirementRows = [] } = await db.prepare(`SELECT id,outlet_id,shift_key,position,minimum
    FROM staffing_requirements WHERE outlet_id IN (?,?)`).bind(first.outlet_id, second.outlet_id).all<RequirementRow>();
  if (!requirementRows.length) return;
  const { results: rosterRows = [] } = await db.prepare(`SELECT r.id,r.employee_id,r.outlet_id,r.work_date,r.shift_key,e.position
    FROM roster_assignments r JOIN employees e ON e.id=r.employee_id
    WHERE r.kind='work' AND r.work_date IN (?,?)`).bind(dates[0], dates[1] ?? dates[0])
    .all<{ id:string;employee_id:string;outlet_id:string;work_date:string;shift_key:string;position:string }>();
  const absent = await absenceSet(db, dates[0], dates[1] ?? dates[0]);
  const projected = rosterRows.map((row) => {
    if (row.id === first.id) return { ...row, outlet_id: second.outlet_id, work_date: second.work_date, shift_key: second.shift_key };
    if (row.id === second.id) return { ...row, outlet_id: first.outlet_id, work_date: first.work_date, shift_key: first.shift_key };
    return row;
  });
  for (const workDate of dates) for (const raw of requirementRows) {
    const item = requirement(raw);
    const available = projected.filter((row) =>
      row.work_date === workDate && row.outlet_id === item.outletId && row.shift_key === item.shiftKey &&
      (item.position === "*" || row.position === item.position) && !absent.has(`${row.employee_id}|${workDate}`),
    ).length;
    if (available < item.minimum) {
      throw new ApiProblem(409, "STAFFING_MINIMUM", `Pertukaran membuat staf ${workDate} di bawah minimum.`, {
        available, minimum: item.minimum, outletId: item.outletId, position: item.position, shiftKey: item.shiftKey, workDate,
      });
    }
  }
}


async function assertNoAbsence(db: D1DatabaseLike, employeeId: string, workDate: string, kind: RosterAssignment["kind"]) {
  if (kind === "off" || !(await tableExists(db, "workforce_absences"))) return;
  const row = await db.prepare("SELECT id FROM workforce_absences WHERE employee_id=? AND work_date=? LIMIT 1").bind(employeeId, workDate).first();
  if (row) throw new ApiProblem(409, "APPROVED_ABSENCE", "Karyawan memiliki ketidakhadiran yang telah disetujui pada tanggal ini.");
}
async function assertNoOverlap(db: D1DatabaseLike, employeeId: string, startAt: number, endAt: number, excludeId?: string) {
  const { results = [] } = await db.prepare(`SELECT id,employee_id,outlet_id,work_date,shift_key,kind,start,end,start_at,end_at,reason,actor_admin_id,version
    FROM roster_assignments WHERE employee_id=? AND kind='work' AND id<>?`)
    .bind(employeeId, excludeId ?? "").all<AssignmentRow>();
  if (results.some((row) => overlaps(startAt, endAt, row.start_at, row.end_at))) {
    throw new ApiProblem(409, "SHIFT_OVERLAP", "Jadwal bertumpang tindih dengan shift lain, termasuk shift lintas malam dan zona waktu berbeda.");
  }
}
type AssignmentContext = Pick<RosterAssignment, "employeeId" | "outletId"> & { reason: string };
type ShiftSelection = Pick<RosterAssignment, "shiftKey" | "kind">;
type AssignmentTarget = AssignmentContext & ShiftSelection;
type AssignmentOutlet = {
  timezone: string;
  shift_1_start: string; shift_1_end: string;
  shift_2_start: string; shift_2_end: string;
};

async function loadAssignmentTarget(admin: AdminPrincipal, input: AssignmentContext) {
  const reason = input.reason.trim();
  if (!reason) throw new ApiProblem(422, "REASON_REQUIRED", "Alasan perubahan wajib diisi.");
  if (!canAccess(admin, input.outletId)) throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Outlet di luar cakupan admin.");
  await ensureRosterSchema();
  const db = await getD1();
  const employee = await db.prepare("SELECT id,outlet_id,status FROM employees WHERE id=?").bind(input.employeeId).first<{ id: string; outlet_id: string; status: string }>();
  if (!employee || employee.status === "Nonaktif") throw new ApiProblem(422, "EMPLOYEE_INVALID", "Karyawan aktif tidak ditemukan.");
  if (admin.role === "Outlet Manager" && employee.outlet_id !== admin.outletScope) {
    throw new ApiProblem(403, "EMPLOYEE_FORBIDDEN", "Karyawan di luar cakupan outlet admin.");
  }
  const outlet = await db.prepare(`SELECT timezone,shift_1_start,shift_1_end,shift_2_start,shift_2_end
    FROM outlets WHERE id=? AND status='Aktif'`).bind(input.outletId).first<AssignmentOutlet>();
  if (!outlet) throw new ApiProblem(422, "OUTLET_INVALID", "Outlet aktif tidak ditemukan.");
  return { db, outlet, reason };
}

function shiftSelection(slot: RosterSlot): ShiftSelection {
  return slot === "off" ? { shiftKey: "shift1", kind: "off" } : { shiftKey: slot, kind: "work" };
}

function outletHours(outlet: AssignmentOutlet, input: ShiftSelection) {
  if (input.kind === "off") return { start: "00:00", end: "00:00" };
  return input.shiftKey === "shift1"
    ? { start: outlet.shift_1_start, end: outlet.shift_1_end }
    : { start: outlet.shift_2_start, end: outlet.shift_2_end };
}

function checkShiftHours(start: string, end: string) {
  if (!TIME.test(start) || !TIME.test(end)) throw new ApiProblem(422, "INVALID_TIME", "Jam shift harus HH:mm.");
}

export async function createRosterAssignments(admin: AdminPrincipal, input: AssignmentContext & { days: RosterPlanDay[] }) {
  const { days } = input;
  if (days.length < 1 || days.length > MAX_ROSTER_PLAN_DAYS || new Set(days.map((day) => day.workDate)).size !== days.length) {
    throw new ApiProblem(422, "INVALID_DATES", `Pilih 1–${MAX_ROSTER_PLAN_DAYS} tanggal berbeda. Satu tanggal hanya boleh memiliki satu shift atau libur.`);
  }
  for (const { workDate } of days) validDate(workDate);
  const { db, outlet, reason } = await loadAssignmentTarget(admin, input);
  await ensureRosterPayrollGuards(db);
  await ensureRosterIntegrityGuards(db);

  const assignments = days.map(({ workDate, slot }): RosterAssignment => {
    const selection = shiftSelection(slot);
    const { start, end } = outletHours(outlet, selection);
    checkShiftHours(start, end);
    return { id: crypto.randomUUID(), employeeId: input.employeeId, outletId: input.outletId, workDate, ...selection, start, end };
  });
  const rows = JSON.stringify(assignments.map((item) => ({
    interval: shiftInterval(item.workDate, item.start, item.end, outlet.timezone),
    historyId: crypto.randomUUID(), snapshot: item,
  })));
  // Both inserts are transactional. The roster triggers and unique index apply to every selected date.
  await rosterMutationBatch(db, [
    db.prepare(`INSERT INTO roster_assignments(id,employee_id,outlet_id,work_date,shift_key,kind,start,end,start_at,end_at,reason,actor_admin_id)
      SELECT value->>'$.snapshot.id',?,?,value->>'$.snapshot.workDate',
        value->>'$.snapshot.shiftKey',value->>'$.snapshot.kind',value->>'$.snapshot.start',value->>'$.snapshot.end',
        value->>'$.interval.start',value->>'$.interval.end',?,? FROM json_each(?)`)
      .bind(input.employeeId,input.outletId,reason,admin.id,rows),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id)
      SELECT value->>'$.historyId',value->>'$.snapshot.id',?,value->>'$.snapshot.workDate','created',NULL,value->'$.snapshot',?,'admin',?
      FROM json_each(?)`).bind(input.employeeId,reason,admin.id,rows),
  ]);
  return assignments;
}

function staleRosterPlan() {
  return new ApiProblem(409, "ROSTER_STALE", "Jadwal telah berubah. Tutup formulir dan buka kembali untuk memuat jadwal terbaru.");
}

async function loadRosterPlanRows<T extends RosterDayVersion>(db: D1DatabaseLike, input: AssignmentContext, selection: T[]) {
  if (selection.length < 1 || selection.length > MAX_ROSTER_PLAN_DAYS || new Set(selection.map(({ id }) => id)).size !== selection.length) {
    throw new ApiProblem(422, "INVALID_DATES", `Pilih 1–${MAX_ROSTER_PLAN_DAYS} jadwal berbeda.`);
  }
  const { results = [] } = await db.prepare(`SELECT r.*, ${await rosterEditBlock(db)} AS blocked
    FROM roster_assignments r JOIN json_each(?) p ON r.id=p.value->>'$.id'
    WHERE r.employee_id=? AND r.outlet_id=?`).bind(JSON.stringify(selection), input.employeeId, input.outletId).all<EditableAssignmentRow>();
  const byId = new Map(results.map((row) => [row.id, row]));
  return selection.map((item) => {
    const row = byId.get(item.id);
    if (!row || row.version !== item.version) throw staleRosterPlan();
    if (row.blocked) throw new ApiProblem(409, row.blocked, `${row.work_date}: ${rosterEditBlockMessages[row.blocked]}.`);
    return { item, row };
  });
}

export async function updateRosterAssignments(admin: AdminPrincipal, input: AssignmentContext & { updates: RosterDayUpdate[] }) {
  const { db, outlet, reason } = await loadAssignmentTarget(admin, input);
  await ensureRosterPayrollGuards(db);
  await ensureRosterIntegrityGuards(db);
  const rows = await loadRosterPlanRows(db, input, input.updates);
  const plan = JSON.stringify(rows.map(({ item: { id, version, slot }, row }) => {
    if (assignmentSlot(row) === slot) throw new ApiProblem(422, "ROSTER_UNCHANGED", "Pilih shift atau status libur yang berbeda dari jadwal tersimpan.");
    const selection = shiftSelection(slot);
    const { start, end } = outletHours(outlet, selection);
    checkShiftHours(start, end);
    return {
      id, version, historyId: crypto.randomUUID(), before: assignment(row),
      after: { ...publicAssignment(row), ...selection, start, end },
      interval: shiftInterval(row.work_date, start, end, outlet.timezone),
    };
  }));
  const count = rows.length;
  // Clear old work intervals only if every version still matches and none acquired an active swap.
  // Final intervals are then checked against each other and untouched rows by the existing overlap trigger.
  const [staged] = await rosterMutationBatch(db, [
    db.prepare(`WITH plan AS (SELECT value->>'$.id' AS id, value->>'$.version' AS version FROM json_each(?))
      UPDATE roster_assignments SET kind='off' WHERE id IN (SELECT id FROM plan)
      AND NOT EXISTS(
        SELECT 1 FROM plan p LEFT JOIN roster_assignments r ON r.id=p.id AND r.version=p.version
        WHERE r.id IS NULL OR ${activeRosterSwap("r")}
      )`).bind(plan),
    db.prepare(`UPDATE roster_assignments AS r SET
      shift_key=p.value->>'$.after.shiftKey', kind=p.value->>'$.after.kind',
      start=p.value->>'$.after.start', end=p.value->>'$.after.end',
      start_at=p.value->>'$.interval.start', end_at=p.value->>'$.interval.end',
      reason=?, actor_admin_id=?, version=r.version+1, updated_at=CURRENT_TIMESTAMP
      FROM json_each(?) p WHERE r.id=p.value->>'$.id' AND changes()=?`).bind(reason, admin.id, plan, count),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id)
      SELECT value->>'$.historyId',value->>'$.id',?,value->>'$.after.workDate','updated',value->'$.before',value->'$.after',?,'admin',?
      FROM json_each(?) WHERE changes()=?`).bind(input.employeeId, reason, admin.id, plan, count),
  ]);
  if (changed(staged) !== count) throw staleRosterPlan();
  return count;
}

export async function saveRosterAssignment(admin: AdminPrincipal, input: AssignmentTarget & { id?: string; workDate: string; start?: string; end?: string }) {
  validDate(input.workDate);
  const { db, outlet, reason } = await loadAssignmentTarget(admin, input);
  const previous = input.id ? await db.prepare("SELECT * FROM roster_assignments WHERE id=?").bind(input.id).first<AssignmentRow>() : null;
  if (input.id && !previous) throw new ApiProblem(404, "ROSTER_NOT_FOUND", "Jadwal tidak ditemukan.");
  if (previous && !canAccess(admin, previous.outlet_id)) throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Jadwal di luar cakupan admin.");
  if (previous) {
    const activeSwap = await db.prepare(`SELECT id FROM shift_swap_requests WHERE status IN ('pending_counterpart','accepted')
      AND (requester_assignment_id=? OR counterpart_assignment_id=?) LIMIT 1`).bind(previous.id,previous.id).first();
    if (activeSwap) throw new ApiProblem(409,"SWAP_PENDING","Jadwal memiliki permintaan pertukaran aktif.");
  }
  // Edits to other fields keep the original schedule snapshot unless the outlet, shift, or kind changes.
  const originalHours = previous && previous.outlet_id === input.outletId && previous.shift_key === input.shiftKey && previous.kind === input.kind
    ? { start: previous.start, end: previous.end }
    : outletHours(outlet, input);
  const { start, end } = input.start !== undefined && input.end !== undefined ? { start: input.start, end: input.end } : originalHours;
  checkShiftHours(start, end);
  await assertPayrollUnlocked(input.employeeId, input.workDate);
  if (previous && (previous.employee_id !== input.employeeId || previous.work_date !== input.workDate)) await assertPayrollUnlocked(previous.employee_id, previous.work_date);
  await ensureRosterPayrollGuards(db);
  await ensureRosterIntegrityGuards(db);
  await assertNoAbsence(db, input.employeeId, input.workDate, input.kind);
  const id = input.id ?? crypto.randomUUID(); const next: RosterAssignment = { id, employeeId: input.employeeId, outletId: input.outletId,
    workDate: input.workDate, shiftKey: input.shiftKey, kind: input.kind, start, end };
  const nextInterval = shiftInterval(input.workDate, start, end, outlet.timezone);
  if (input.kind === "work") await assertNoOverlap(db, input.employeeId, nextInterval.start, nextInterval.end, id);
  const historyId = crypto.randomUUID(); const after = JSON.stringify(next); const before = previous ? JSON.stringify(assignment(previous)) : null;
  let results: unknown[];
  if (previous) results = await rosterMutationBatch(db, [
    db.prepare(`UPDATE roster_assignments SET employee_id=?,outlet_id=?,work_date=?,shift_key=?,kind=?,start=?,end=?,start_at=?,end_at=?,reason=?,actor_admin_id=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=?`)
      .bind(input.employeeId,input.outletId,input.workDate,input.shiftKey,input.kind,start,end,nextInterval.start,nextInterval.end,reason,admin.id,id,previous.version),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE changes()=1`).bind(historyId,id,input.employeeId,input.workDate,"updated",before,after,reason,"admin",admin.id),
  ]);
  else results = await rosterMutationBatch(db, [
    db.prepare(`INSERT INTO roster_assignments(id,employee_id,outlet_id,work_date,shift_key,kind,start,end,start_at,end_at,reason,actor_admin_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,input.employeeId,input.outletId,input.workDate,input.shiftKey,input.kind,start,end,nextInterval.start,nextInterval.end,reason,admin.id),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(historyId,id,input.employeeId,input.workDate,"created",null,after,reason,"admin",admin.id),
  ]);
  if (previous && !changed(results[0])) throw new ApiProblem(409, "ROSTER_STALE", "Jadwal telah berubah. Muat ulang data.");
  return assignment((await db.prepare("SELECT * FROM roster_assignments WHERE id=?").bind(id).first<AssignmentRow>())!);
}

export async function deleteRosterAssignment(admin: AdminPrincipal, id: string, reason: string) {
  if (!reason.trim()) throw new ApiProblem(422, "REASON_REQUIRED", "Alasan penghapusan wajib diisi."); await ensureRosterSchema(); const db = await getD1();
  const row = await db.prepare("SELECT * FROM roster_assignments WHERE id=?").bind(id).first<AssignmentRow>();
  if (!row) throw new ApiProblem(404, "ROSTER_NOT_FOUND", "Jadwal tidak ditemukan.");
  if (!canAccess(admin,row.outlet_id)) throw new ApiProblem(403,"OUTLET_FORBIDDEN","Jadwal di luar cakupan admin.");
  await assertPayrollUnlocked(row.employee_id,row.work_date);
  await ensureRosterPayrollGuards(db);
  const results = await rosterMutationBatch(db, [
    db.prepare("DELETE FROM roster_assignments WHERE id=? AND version=?").bind(id,row.version),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE changes()=1`).bind(crypto.randomUUID(),id,row.employee_id,row.work_date,"deleted",JSON.stringify(assignment(row)),null,reason.trim(),"admin",admin.id),
  ]);
  if (!changed(results[0])) throw new ApiProblem(409,"ROSTER_STALE","Jadwal telah berubah. Muat ulang data.");
}

export async function deleteRosterAssignments(admin: AdminPrincipal, input: AssignmentContext & { selection: RosterDayVersion[] }) {
  const reason = input.reason.trim();
  if (!reason) throw new ApiProblem(422, "REASON_REQUIRED", "Alasan penghapusan wajib diisi.");
  if (!canAccess(admin, input.outletId)) throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Outlet di luar cakupan admin.");
  await ensureRosterSchema();
  const db = await getD1();
  await ensureRosterPayrollGuards(db);
  const rows = await loadRosterPlanRows(db, input, input.selection);
  const plan = JSON.stringify(rows.map(({ row }) => ({
    id: row.id, version: row.version, historyId: crypto.randomUUID(), workDate: row.work_date, before: assignment(row),
  })));
  const count = rows.length;
  // Snapshot the complete eligible set before deleting any row; existing DELETE triggers guard concurrent protection changes.
  const [deleted] = await rosterMutationBatch(db, [
    db.prepare(`WITH eligible AS MATERIALIZED (
      SELECT r.id FROM roster_assignments r JOIN json_each(?) p
        ON r.id=p.value->>'$.id' AND r.version=p.value->>'$.version'
      WHERE r.employee_id=? AND r.outlet_id=?
    )
    DELETE FROM roster_assignments WHERE id IN (SELECT id FROM eligible) AND (SELECT COUNT(*) FROM eligible)=?`)
      .bind(plan, input.employeeId, input.outletId, count),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id)
      SELECT value->>'$.historyId',value->>'$.id',?,value->>'$.workDate','deleted',value->'$.before',NULL,?,'admin',?
      FROM json_each(?) WHERE changes()=?`).bind(input.employeeId, reason, admin.id, plan, count),
  ]);
  if (changed(deleted) !== count) throw staleRosterPlan();
  return count;
}

export async function listStaffingRequirements(outletId?: string) {
  await ensureRosterSchema(); const db=await getD1(); const {results=[]}=await db.prepare(`SELECT id,outlet_id,shift_key,position,minimum FROM staffing_requirements ${outletId?"WHERE outlet_id=?":""} ORDER BY outlet_id,shift_key,position`).bind(...(outletId?[outletId]:[])).all<RequirementRow>(); return results.map(requirement);
}
export async function saveStaffingRequirement(admin: AdminPrincipal,input:{id?:string;outletId:string;shiftKey:"shift1"|"shift2";position:string;minimum:number}) {
  if(!canAccess(admin,input.outletId)) throw new ApiProblem(403,"OUTLET_FORBIDDEN","Outlet di luar cakupan admin.");
  if(!Number.isSafeInteger(input.minimum)||input.minimum<0||input.minimum>999) throw new ApiProblem(422,"INVALID_MINIMUM","Minimum harus bilangan 0–999.");
  const position=input.position.trim()||"*"; await ensureRosterSchema(); const db=await getD1();
  const previous=input.id
    ? await db.prepare("SELECT outlet_id FROM staffing_requirements WHERE id=?").bind(input.id).first<{outlet_id:string}>()
    : null;
  if(input.id&&!previous) throw new ApiProblem(404,"REQUIREMENT_NOT_FOUND","Aturan minimum tidak ditemukan.");
  if(previous&&!canAccess(admin,previous.outlet_id)) throw new ApiProblem(403,"OUTLET_FORBIDDEN","Aturan minimum di luar cakupan admin.");
  const outlet=await db.prepare("SELECT id FROM outlets WHERE id=? AND status='Aktif'").bind(input.outletId).first();
  if(!outlet) throw new ApiProblem(422,"OUTLET_INVALID","Outlet aktif tidak ditemukan.");
  const id=input.id??crypto.randomUUID();
  const duplicate=await db.prepare("SELECT id FROM staffing_requirements WHERE outlet_id=? AND shift_key=? AND position=? AND id<>?")
    .bind(input.outletId,input.shiftKey,position,id).first();
  if(duplicate) throw new ApiProblem(409,"REQUIREMENT_CONFLICT","Aturan minimum untuk outlet, shift, dan posisi tersebut sudah ada.");
  try {
    if(input.id) {
      const result=await db.prepare("UPDATE staffing_requirements SET outlet_id=?,shift_key=?,position=?,minimum=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(input.outletId,input.shiftKey,position,input.minimum,id).run();
      if(!changed(result)) throw new ApiProblem(404,"REQUIREMENT_NOT_FOUND","Aturan minimum tidak ditemukan.");
    }
    else await db.prepare("INSERT INTO staffing_requirements(id,outlet_id,shift_key,position,minimum,created_by_admin_id) VALUES(?,?,?,?,?,?)").bind(id,input.outletId,input.shiftKey,position,input.minimum,admin.id).run();
  } catch(error) {
    const message=error instanceof Error?error.message:String(error);
    if(message.includes("UNIQUE constraint failed")||message.includes("staffing_requirement_scope_uidx")) {
      throw new ApiProblem(409,"REQUIREMENT_CONFLICT","Aturan minimum untuk outlet, shift, dan posisi tersebut sudah ada.");
    }
    throw error;
  }
  return {id,outletId:input.outletId,shiftKey:input.shiftKey,position,minimum:input.minimum};
}
export async function deleteStaffingRequirement(admin:AdminPrincipal,id:string) { await ensureRosterSchema(); const db=await getD1(); const row=await db.prepare("SELECT outlet_id FROM staffing_requirements WHERE id=?").bind(id).first<{outlet_id:string}>(); if(!row) throw new ApiProblem(404,"REQUIREMENT_NOT_FOUND","Aturan minimum tidak ditemukan."); if(!canAccess(admin,row.outlet_id)) throw new ApiProblem(403,"OUTLET_FORBIDDEN","Outlet di luar cakupan admin."); await db.prepare("DELETE FROM staffing_requirements WHERE id=?").bind(id).run(); }

export async function listShiftSwaps(options:{employeeId?:string;outletId?:string}={}) { await ensureRosterSchema(); const db=await getD1();
  const clauses:string[]=[]; const binds:string[]=[]; if(options.employeeId){clauses.push("(s.requester_employee_id=? OR s.counterpart_employee_id=?)");binds.push(options.employeeId,options.employeeId);} if(options.outletId){clauses.push("(ra.outlet_id=? OR ca.outlet_id=?)");binds.push(options.outletId,options.outletId);}
  const {results=[]}=await db.prepare(`SELECT s.*,re.name requester_name,ce.name counterpart_name FROM shift_swap_requests s JOIN employees re ON re.id=s.requester_employee_id JOIN employees ce ON ce.id=s.counterpart_employee_id JOIN roster_assignments ra ON ra.id=s.requester_assignment_id JOIN roster_assignments ca ON ca.id=s.counterpart_assignment_id ${clauses.length?`WHERE ${clauses.join(" AND ")}`:""} ORDER BY s.created_at DESC`).bind(...binds).all<SwapRow>(); return results.map(swap);
}
export async function createShiftSwap(employeeId:string,input:{assignmentId:string;counterpartEmployeeId:string;counterpartAssignmentId:string;reason:string}) { if(employeeId===input.counterpartEmployeeId) throw new ApiProblem(422,"INVALID_COUNTERPART","Tidak dapat bertukar dengan diri sendiri."); if(!input.reason.trim()) throw new ApiProblem(422,"REASON_REQUIRED","Alasan pertukaran wajib diisi."); await ensureRosterSchema(); const db=await getD1();
  const first=await db.prepare("SELECT * FROM roster_assignments WHERE id=? AND employee_id=? AND kind='work'").bind(input.assignmentId,employeeId).first<AssignmentRow>(); const second=await db.prepare("SELECT * FROM roster_assignments WHERE id=? AND employee_id=? AND kind='work'").bind(input.counterpartAssignmentId,input.counterpartEmployeeId).first<AssignmentRow>(); if(!first||!second) throw new ApiProblem(422,"ASSIGNMENT_INVALID","Kedua jadwal kerja aktif wajib dipilih.");
  await assertPayrollUnlocked(employeeId,first.work_date); await assertPayrollUnlocked(employeeId,second.work_date); await assertPayrollUnlocked(input.counterpartEmployeeId,first.work_date); await assertPayrollUnlocked(input.counterpartEmployeeId,second.work_date);
  const pending=await db.prepare("SELECT id FROM shift_swap_requests WHERE status IN ('pending_counterpart','accepted') AND (requester_assignment_id IN (?,?) OR counterpart_assignment_id IN (?,?)) LIMIT 1").bind(first.id,second.id,first.id,second.id).first(); if(pending) throw new ApiProblem(409,"SWAP_PENDING","Salah satu jadwal sudah memiliki permintaan pertukaran aktif.");
  const id=crypto.randomUUID();
  try {
    await db.prepare(`INSERT INTO shift_swap_requests(id,requester_employee_id,counterpart_employee_id,requester_assignment_id,counterpart_assignment_id,requester_assignment_version,counterpart_assignment_version,status,reason) VALUES(?,?,?,?,?,?,?,'pending_counterpart',?)`).bind(id,employeeId,input.counterpartEmployeeId,first.id,second.id,first.version,second.version,input.reason.trim()).run();
  } catch (error) {
    if ((error instanceof Error ? error.message : String(error)).includes("SWAP_PENDING")) throw new ApiProblem(409,"SWAP_PENDING","Salah satu jadwal sudah memiliki permintaan pertukaran aktif.");
    throw error;
  }
  return id;
}
export async function respondShiftSwap(employeeId:string,swapId:string,action:"accept"|"reject"|"cancel") { await ensureRosterSchema(); const db=await getD1(); let statement;
  if(action==="cancel") statement=db.prepare("UPDATE shift_swap_requests SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=? AND requester_employee_id=? AND status IN ('pending_counterpart','accepted')").bind(swapId,employeeId);
  else statement=db.prepare(`UPDATE shift_swap_requests SET status=?,counterpart_responded_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND counterpart_employee_id=? AND status='pending_counterpart'`).bind(action==="accept"?"accepted":"rejected",swapId,employeeId);
  const result=await statement.run(); if(!changed(result)) throw new ApiProblem(409,"SWAP_STALE","Permintaan tidak tersedia atau telah diproses.");
}
async function swapRows(db:D1DatabaseLike,swapId:string){ const request=await db.prepare("SELECT * FROM shift_swap_requests WHERE id=?").bind(swapId).first<SwapRow>(); if(!request) throw new ApiProblem(404,"SWAP_NOT_FOUND","Permintaan pertukaran tidak ditemukan."); const first=await db.prepare("SELECT * FROM roster_assignments WHERE id=?").bind(request.requester_assignment_id).first<AssignmentRow>(); const second=await db.prepare("SELECT * FROM roster_assignments WHERE id=?").bind(request.counterpart_assignment_id).first<AssignmentRow>(); return {request,first,second}; }
export async function decideShiftSwap(admin:AdminPrincipal,swapId:string,approve:boolean,note:string) { await ensureRosterSchema(); const db=await getD1(); const {request,first,second}=await swapRows(db,swapId); if(request.status!=="accepted") throw new ApiProblem(409,"SWAP_NOT_ACCEPTED","Karyawan tujuan belum menerima atau permintaan telah diproses."); if(!first||!second||first.version!==request.requester_assignment_version||second.version!==request.counterpart_assignment_version) throw new ApiProblem(409,"SWAP_STALE","Jadwal berubah sejak pertukaran diajukan."); if(!canAccess(admin,first.outlet_id)||!canAccess(admin,second.outlet_id)) throw new ApiProblem(403,"OUTLET_FORBIDDEN","Pertukaran melibatkan outlet di luar cakupan admin.");
  if(!approve){const result=await db.prepare("UPDATE shift_swap_requests SET status='rejected',decided_by_admin_id=?,admin_note=?,decided_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='accepted'").bind(admin.id,note.trim()||null,swapId).run();if(!changed(result))throw new ApiProblem(409,"SWAP_STALE","Permintaan telah diproses.");return;}
  await assertPayrollUnlocked(first.employee_id,first.work_date);await assertPayrollUnlocked(first.employee_id,second.work_date);await assertPayrollUnlocked(second.employee_id,first.work_date);await assertPayrollUnlocked(second.employee_id,second.work_date);
  await ensureRosterPayrollGuards(db);
  await ensureRosterIntegrityGuards(db);
  await assertNoAbsence(db,first.employee_id,second.work_date,"work");await assertNoAbsence(db,second.employee_id,first.work_date,"work");
  const nextFirst={...publicAssignment(first),outletId:second.outlet_id,workDate:second.work_date,shiftKey:second.shift_key,start:second.start,end:second.end}; const nextSecond={...publicAssignment(second),outletId:first.outlet_id,workDate:first.work_date,shiftKey:first.shift_key,start:first.start,end:first.end};
  await assertNoOverlap(db,first.employee_id,second.start_at,second.end_at,first.id);
  await assertSwapStaffing(db,first,second);
  await assertNoOverlap(db,second.employee_id,first.start_at,first.end_at,second.id);
  const common=`EXISTS(SELECT 1 FROM shift_swap_requests s WHERE s.id=? AND s.status='accepted' AND s.requester_assignment_version=? AND s.counterpart_assignment_version=?) AND EXISTS(SELECT 1 FROM roster_assignments x WHERE x.id=? AND x.version=?) AND EXISTS(SELECT 1 FROM roster_assignments y WHERE y.id=? AND y.version=?)`;
  const results=await rosterMutationBatch(db, [
    db.prepare(`UPDATE roster_assignments SET outlet_id=?,work_date=?,shift_key=?,start=?,end=?,start_at=?,end_at=?,reason=?,actor_admin_id=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? AND ${common}`).bind(second.outlet_id,second.work_date,second.shift_key,second.start,second.end,second.start_at,second.end_at,`Pertukaran: ${request.reason}`,admin.id,first.id,first.version,swapId,first.version,second.version,first.id,first.version,second.id,second.version),
    db.prepare(`UPDATE roster_assignments SET outlet_id=?,work_date=?,shift_key=?,start=?,end=?,start_at=?,end_at=?,reason=?,actor_admin_id=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? AND ${common}`).bind(first.outlet_id,first.work_date,first.shift_key,first.start,first.end,first.start_at,first.end_at,`Pertukaran: ${request.reason}`,admin.id,second.id,second.version,swapId,first.version,second.version,first.id,first.version+1,second.id,second.version),
    db.prepare("UPDATE shift_swap_requests SET status='approved',decided_by_admin_id=?,admin_note=?,decided_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='accepted' AND requester_assignment_version=? AND counterpart_assignment_version=? AND changes()=1").bind(admin.id,note.trim()||null,swapId,first.version,second.version),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM shift_swap_requests WHERE id=? AND status='approved')`).bind(crypto.randomUUID(),first.id,first.employee_id,second.work_date,"swap",JSON.stringify(publicAssignment(first)),JSON.stringify(nextFirst),request.reason,"admin",admin.id,swapId),
    db.prepare(`INSERT INTO roster_change_history(id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM shift_swap_requests WHERE id=? AND status='approved')`).bind(crypto.randomUUID(),second.id,second.employee_id,first.work_date,"swap",JSON.stringify(publicAssignment(second)),JSON.stringify(nextSecond),request.reason,"admin",admin.id,swapId),
  ]);
  if(!changed(results[0])||!changed(results[1])||!changed(results[2])) throw new ApiProblem(409,"SWAP_STALE","Jadwal berubah saat persetujuan. Muat ulang data.");
}

export async function listRosterHistory(from:string,to:string,outletId?:string){
  validRange(from,to);await ensureRosterSchema();const db=await getD1();
  const {results=[]}=await db.prepare(`SELECT h.*,e.name employee_name FROM roster_change_history h
    JOIN employees e ON e.id=h.employee_id WHERE h.work_date BETWEEN ? AND ? ORDER BY h.created_at DESC LIMIT 500`)
    .bind(from,to).all<Record<string,unknown>>();
  if(!outletId)return results;
  return results.filter((row)=>{
    for(const key of ["before_json","after_json"]){
      const encoded=row[key];
      if(typeof encoded!=="string")continue;
      try{
        const parsed:unknown=JSON.parse(encoded);
        if(parsed&&typeof parsed==="object"&&"outletId" in parsed&&parsed.outletId===outletId)return true;
      }catch{/* Historical JSON is not trusted input. */}
    }
    return false;
  });
}
export async function listEmployeeRosterChanges(employeeId:string,from:string,to:string){
  validRange(from,to);await ensureRosterSchema();const db=await getD1();
  const {results=[]}=await db.prepare(`SELECT id,work_date,action,reason,created_at FROM roster_change_history
    WHERE employee_id=? AND work_date BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 50`)
    .bind(employeeId,from,to).all<{id:string;work_date:string;action:string;reason:string;created_at:string}>();
  return results.map((row)=>({id:row.id,workDate:row.work_date,action:row.action,reason:row.reason,createdAt:row.created_at}));
}

export async function listRosterOptions(outletId?:string){await ensureRosterSchema();const db=await getD1();const {results:employees=[]}=await db.prepare(`SELECT id,name,code,outlet_id,position FROM employees WHERE status<>'Nonaktif' ${outletId?"AND outlet_id=?":""} ORDER BY name`).bind(...(outletId?[outletId]:[])).all();const {results:outlets=[]}=await db.prepare(`SELECT id,name,timezone,shift_1_name,shift_1_start,shift_1_end,shift_2_name,shift_2_start,shift_2_end FROM outlets WHERE status='Aktif' ${outletId?"AND id=?":""} ORDER BY name`).bind(...(outletId?[outletId]:[])).all();return {employees,outlets};}
