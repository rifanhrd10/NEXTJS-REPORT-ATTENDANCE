import type { BaseShiftKey, Shift, ShiftKey } from "../app/operations/shifts";
import { getD1 } from "./runtime";
import type { D1PreparedStatementLike } from "./runtime";

export type ApiShiftKey = ShiftKey;
export type ApiAttendanceType = "Masuk" | "Pulang" | "Izin" | "Cuti";

export type ApiOutlet = {
  id: string;
  regionId?: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: number;
  shiftDetectionWindowMinutes?: number;
  timezone?: string;
  status?: string;
  shifts?: Record<BaseShiftKey, Shift>;
};

export type ApiRegion = {
  id: string;
  code: string;
  name: string;
  status: "Aktif" | "Nonaktif";
};

export type ApiPosition = {
  id: string;
  name: string;
  status: "Aktif" | "Nonaktif";
};

export type ApiAttendanceRecord = {
  id: string;
  employeeId: string;
  outletId: string;
  shiftKey: ApiShiftKey;
  type: ApiAttendanceType;
  time: string;
  lateMinutes: number;
  deduction: number;
  status: string;
  faceStatus: string;
  locationStatus: string;
  antiSpoofScore: number;
  biometricStatus?: "not-required" | "pending" | "verified" | "rejected";
  capturedAt?: string;
  clientEventId?: string;
  deviceId?: string;
  evidenceKey?: string;
  facePhoto?: string;
  dailyBaseSalary?: number;
  regionId?: string;
  regionName?: string;
  shiftStart?: string;
  shiftEnd?: string;
  attendanceNote?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  distance?: number;
  outletLatitude?: number;
  outletLongitude?: number;
  receivedAt?: string;
  source?: "legacy" | "mobile" | "admin-adjustment";
  workDate?: string;
  deleted?: boolean;
};

export type ApiEmployee = {
  id: string;
  name: string;
  code: string;
  birthDate: string;
  outletId: string;
  shiftKey?: BaseShiftKey;
  fallbackShiftKey?: BaseShiftKey | null;
  position: string;
  status: "Aktif" | "Nonaktif";
  faceEnrollment: "Terdaftar" | "Belum";
};

export type EmployeeMasterInput = Omit<ApiEmployee, "faceEnrollment">;

export type ApiAdmin = {
  id: string;
  name: string;
  email: string;
  username: string;
  role: "Super Admin" | "HR Admin" | "Outlet Manager";
  outletScope: string;
  status: "Aktif" | "Nonaktif";
};
export type AdminMasterData = {
  admins: ApiAdmin[];
  employees: ApiEmployee[];
  outlets: ApiOutlet[];
  positions: ApiPosition[];
  regions: ApiRegion[];
};

type OutletRow = {
  id: string;
  region_id: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: number;
  timezone: string;
  status: string;
  shift_1_name: string;
  shift_1_start: string;
  shift_1_end: string;
  shift_2_name: string;
  shift_2_start: string;
  shift_detection_window_minutes: number;
  shift_2_end: string;
};

type RegionRow = {
  id: string;
  code: string;
  daily_base_salary: number;
  name: string;
  status: "Aktif" | "Nonaktif";
};

type PositionRow = {
  id: string;
  name: string;
  status: "Aktif" | "Nonaktif";
};

type AttendanceRow = {
  id: string;
  employee_id: string;
  outlet_id: string;
  shift_key: ApiShiftKey;
  type: ApiAttendanceType;
  time: string;
  late_minutes: number;
  deduction: number;
  status: string;
  face_status: string;
  location_status: string;
  biometric_status: ApiAttendanceRecord["biometricStatus"] | null;
  captured_at: string | null;
  client_event_id: string | null;
  device_id: string | null;
  evidence_key: string | null;
  anti_spoof_score: number;
  face_photo: string | null;
  daily_base_salary: number | null;
  region_id: string | null;
  region_name: string | null;
  shift_start: string | null;
  shift_end: string | null;
  attendance_note: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  distance: number | null;
  outlet_latitude: number | null;
  outlet_longitude: number | null;
  received_at: string | null;
  source: ApiAttendanceRecord["source"] | null;
  work_date: string;
  deleted: number;
};

type EmployeeRow = {
  id: string;
  name: string;
  code: string;
  birth_date: string;
  outlet_id: string;
  fallback_shift_key: BaseShiftKey | null;
  position: string;
  status: "Aktif" | "Nonaktif";
  face_enrollment: "Terdaftar" | "Belum";
};

type AdminRow = {
  id: string;
  name: string;
  email: string;
  username: string;
  role: "Super Admin" | "HR Admin" | "Outlet Manager";
  outlet_scope: string;
  status: "Aktif" | "Nonaktif";
};

let schemaReadyPromise: Promise<void> | null = null;

const defaultOutlets: ApiOutlet[] = [];

const defaultRegions: ApiRegion[] = [];

const defaultPositions: ApiPosition[] = [];

const defaultEmployees: ApiEmployee[] = [];

const defaultAdmins: ApiAdmin[] = [
  {
    id: "adm-1",
    name: "Super Admin",
    email: "admin@attendance.local",
    username: "superadmin",
    role: "Super Admin",
    outletScope: "Semua outlet",
    status: "Aktif",
  },
];



function nullableNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function outletToRowValues(outlet: ApiOutlet) {
  const shift1 = outlet.shifts?.shift1 ?? {
    name: "Pagi",
    start: "08:00",
    end: "16:00",
  };
  const shift2 = outlet.shifts?.shift2 ?? {
    name: "Sore",
    start: "14:00",
    end: "22:00",
  };

  return {
    address: String(outlet.address ?? ""),
    id: String(outlet.id),
    latitude: String(outlet.latitude ?? ""),
    longitude: String(outlet.longitude ?? ""),
    name: String(outlet.name ?? "Outlet"),
    regionId: String(outlet.regionId ?? "region-1"),
    radius: Number.isFinite(Number(outlet.radius)) ? Number(outlet.radius) : 120,
    shiftDetectionWindowMinutes:
      Number.isFinite(Number(outlet.shiftDetectionWindowMinutes))
        ? Number(outlet.shiftDetectionWindowMinutes)
        : 180,
    shift1,
    shift2,
    status: outlet.status === "Nonaktif" ? "Nonaktif" : "Aktif",
    timezone: outlet.timezone ?? "Asia/Jakarta",
  };
}

function mapOutletRow(row: OutletRow): ApiOutlet {
  return {
    address: row.address,
    id: row.id,
    latitude: row.latitude,
    longitude: row.longitude,
    name: row.name,
    regionId: row.region_id,
    radius: row.radius,
    shiftDetectionWindowMinutes: row.shift_detection_window_minutes,
    shifts: {
      shift1: {
        end: row.shift_1_end,
        name: row.shift_1_name,
        start: row.shift_1_start,
      },
      shift2: {
        end: row.shift_2_end,
        name: row.shift_2_name,
        start: row.shift_2_start,
      },
    },
    status: row.status,
    timezone: row.timezone,
  };
}

function mapRegionRow(row: RegionRow): ApiRegion {
  return {
    code: row.code,
    id: row.id,
    name: row.name,
    status: row.status,
  };
}

function mapPositionRow(row: PositionRow): ApiPosition {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
  };
}

function mapAttendanceRow(row: AttendanceRow): ApiAttendanceRecord {
  return {
    accuracy: row.accuracy ?? undefined,
    antiSpoofScore: row.anti_spoof_score,
    biometricStatus: row.biometric_status ?? undefined,
    capturedAt: row.captured_at ?? undefined,
    clientEventId: row.client_event_id ?? undefined,
    dailyBaseSalary: row.daily_base_salary ?? undefined,
    deduction: row.deduction,
    deleted: Boolean(row.deleted),
    deviceId: row.device_id ?? undefined,
    distance: row.distance ?? undefined,
    employeeId: row.employee_id,
    evidenceKey: row.evidence_key ?? undefined,
    faceStatus: row.face_status,
    id: row.id,
    lateMinutes: row.late_minutes,
    latitude: row.latitude ?? undefined,
    locationStatus: row.location_status,
    longitude: row.longitude ?? undefined,
    outletId: row.outlet_id,
    outletLatitude: row.outlet_latitude ?? undefined,
    outletLongitude: row.outlet_longitude ?? undefined,
    receivedAt: row.received_at ?? undefined,
    regionId: row.region_id ?? undefined,
    regionName: row.region_name ?? undefined,
    shiftEnd: row.shift_end ?? undefined,
    shiftKey: row.shift_key,
    shiftStart: row.shift_start ?? undefined,
    source: row.source ?? "legacy",
    attendanceNote: row.attendance_note ?? undefined,
    status: row.status,
    time: row.time,
    type: row.type,
    workDate: row.work_date,
  };
}

function mapEmployeeRow(row: EmployeeRow): ApiEmployee {
  return {
    birthDate: row.birth_date,
    code: row.code,
    faceEnrollment: row.face_enrollment,
    fallbackShiftKey: row.fallback_shift_key,
    id: row.id,
    name: row.name,
    outletId: row.outlet_id,
    position: row.position,
    shiftKey: row.fallback_shift_key ?? undefined,
    status: row.status,
  };
}

function mapAdminRow(row: AdminRow): ApiAdmin {
  return {
    email: row.email,
    id: row.id,
    name: row.name,
    outletScope: row.outlet_scope,
    role: row.role,
    status: row.status,
    username: row.username,
  };
}

export async function ensureAttendanceSchema() {
  if (schemaReadyPromise) return schemaReadyPromise;

  schemaReadyPromise = initializeAttendanceSchema().catch((error) => {
    schemaReadyPromise = null;
    throw error;
  });

  return schemaReadyPromise;
}

async function initializeAttendanceSchema() {
  const db = await getD1();

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS regions (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        daily_base_salary INTEGER NOT NULL DEFAULT 125000,
        status TEXT NOT NULL DEFAULT 'Aktif',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS positions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'Aktif',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS outlets (
        id TEXT PRIMARY KEY,
        region_id TEXT NOT NULL DEFAULT 'region-1',
        name TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        latitude TEXT NOT NULL,
        longitude TEXT NOT NULL,
        radius INTEGER NOT NULL DEFAULT 120,
        timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
        status TEXT NOT NULL DEFAULT 'Aktif',
        shift_1_name TEXT NOT NULL DEFAULT 'Pagi',
        shift_1_start TEXT NOT NULL DEFAULT '08:00',
        shift_1_end TEXT NOT NULL DEFAULT '16:00',
        shift_2_name TEXT NOT NULL DEFAULT 'Sore',
        shift_2_start TEXT NOT NULL DEFAULT '14:00',
        shift_2_end TEXT NOT NULL DEFAULT '22:00',
        shift_detection_window_minutes INTEGER NOT NULL DEFAULT 180,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (region_id) REFERENCES regions(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        birth_date TEXT NOT NULL,
        outlet_id TEXT NOT NULL,
        fallback_shift_key TEXT,
        position TEXT NOT NULL DEFAULT 'Karyawan',
        status TEXT NOT NULL DEFAULT 'Aktif',
        face_enrollment TEXT NOT NULL DEFAULT 'Belum',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (outlet_id) REFERENCES outlets(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admins (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'HR Admin',
        outlet_scope TEXT NOT NULL DEFAULT 'all',
        status TEXT NOT NULL DEFAULT 'Aktif',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS attendance_records (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        outlet_id TEXT NOT NULL,
        shift_key TEXT NOT NULL,
        type TEXT NOT NULL,
        time TEXT NOT NULL,
        work_date TEXT NOT NULL,
        late_minutes INTEGER NOT NULL DEFAULT 0,
        deduction INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Tepat waktu',
        face_status TEXT NOT NULL DEFAULT 'Wajah valid',
        location_status TEXT NOT NULL DEFAULT 'Lokasi valid',
        biometric_status TEXT,
        captured_at TEXT,
        client_event_id TEXT,
        device_id TEXT,
        evidence_key TEXT,
        anti_spoof_score INTEGER NOT NULL DEFAULT 95,
        face_photo TEXT,
        daily_base_salary INTEGER,
        region_id TEXT,
        region_name TEXT,
        shift_start TEXT,
        shift_end TEXT,
        attendance_note TEXT,
        latitude REAL,
        longitude REAL,
        accuracy REAL,
        distance REAL,
        outlet_latitude REAL,
        outlet_longitude REAL,
        received_at TEXT,
        source TEXT NOT NULL DEFAULT 'legacy',
        deleted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id),
        FOREIGN KEY (outlet_id) REFERENCES outlets(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS attendance_adjustments (
        id TEXT PRIMARY KEY NOT NULL,
        employee_id TEXT NOT NULL,
        work_date TEXT NOT NULL,
        records_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        actor_admin_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id),
        FOREIGN KEY (actor_admin_id) REFERENCES admins(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS penalty_rules (
        id TEXT PRIMARY KEY NOT NULL,
        label TEXT NOT NULL,
        from_minute INTEGER NOT NULL DEFAULT 0,
        to_minute INTEGER NOT NULL DEFAULT 0,
        deduction INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
  ]);

  await seedDefaultRegions();
  await seedDefaultPositions();
  await ensureColumn("regions", "daily_base_salary", "INTEGER NOT NULL DEFAULT 125000");
  await ensureColumn("outlets", "region_id", "TEXT NOT NULL DEFAULT 'region-1'");
  await ensureColumn("admins", "username", "TEXT NOT NULL DEFAULT ''");
  await ensureColumn("attendance_records", "daily_base_salary", "INTEGER");
  await ensureColumn("attendance_records", "region_id", "TEXT");
  await ensureColumn("attendance_records", "region_name", "TEXT");
  await ensureColumn("attendance_records", "shift_start", "TEXT");
  await ensureColumn("attendance_records", "shift_end", "TEXT");
  await ensureColumn("attendance_records", "attendance_note", "TEXT");
  await ensureColumn("outlets", "shift_detection_window_minutes", "INTEGER NOT NULL DEFAULT 180");
  await ensureColumn("attendance_records", "biometric_status", "TEXT");
  await ensureColumn("attendance_records", "captured_at", "TEXT");
  await ensureColumn("attendance_records", "client_event_id", "TEXT");
  await ensureColumn("attendance_records", "device_id", "TEXT");
  await ensureColumn("attendance_records", "evidence_key", "TEXT");
  await ensureColumn("attendance_records", "received_at", "TEXT");
  await ensureColumn("attendance_records", "source", "TEXT NOT NULL DEFAULT 'legacy'");
  await db.batch([
    // The retired manual leave status already blocked employee sign-in.
    db.prepare("UPDATE employees SET status = 'Nonaktif', updated_at = CURRENT_TIMESTAMP WHERE status = 'Cuti'"),
    db.prepare(`
      UPDATE admins
      SET username = CASE WHEN id = 'adm-1' THEN 'superadmin' ELSE 'admin-' || rowid END
      WHERE username = ''
    `),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS admins_username_unique ON admins(username)"),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS attendance_employee_date_idx ON attendance_records(employee_id, work_date, type, deleted)",
    ),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS attendance_outlet_date_idx ON attendance_records(outlet_id, work_date, deleted)",
    ),
    db.prepare(
      "CREATE UNIQUE INDEX IF NOT EXISTS attendance_mobile_event_idx ON attendance_records(client_event_id) WHERE client_event_id IS NOT NULL",
    ),
    db.prepare(
      "CREATE UNIQUE INDEX IF NOT EXISTS attendance_mobile_day_type_idx ON attendance_records(employee_id, work_date, type) WHERE source = 'mobile' AND deleted = 0",
    ),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS attendance_adjustment_day_idx ON attendance_adjustments(employee_id, work_date, created_at)",
    ),
  ]);

  await seedDefaultRows();
  await hideDefaultSampleRows();
}

async function ensureColumn(tableName: string, columnName: string, columnSql: string) {
  const db = await getD1();
  const { results = [] } = await db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all<{ name: string }>();

  if (results.some((column) => column.name === columnName)) return;

  await db
    .prepare(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnSql}`)
    .run();
}

async function seedDefaultRows() {
  const db = await getD1();

  const outletCount = await db
    .prepare("SELECT COUNT(*) as total FROM outlets")
    .first<{ total: number }>();

  if ((outletCount?.total ?? 0) === 0) {
    await upsertOutlets(defaultOutlets, false);
  }

  const employeeCount = await db
    .prepare("SELECT COUNT(*) as total FROM employees")
    .first<{ total: number }>();
  if ((employeeCount?.total ?? 0) === 0) {
    await upsertEmployees(defaultEmployees, false);
  }

  const adminCount = await db
    .prepare("SELECT COUNT(*) as total FROM admins")
    .first<{ total: number }>();
  if ((adminCount?.total ?? 0) === 0) {
    await upsertAdmins(defaultAdmins, false);
  }

}

async function hideDefaultSampleRows() {
  const db = await getD1();
  const cleanupMeta = await db
    .prepare("SELECT value FROM app_meta WHERE key = 'default_sample_cleanup_v1'")
    .first<{ value: string }>();

  if (cleanupMeta?.value === "done") return;

  await db.batch([
    db.prepare(
      "UPDATE regions SET status = 'Nonaktif' WHERE id = 'region-1' AND code = 'JKT' AND name = 'Jakarta'",
    ),
    db.prepare(
      "UPDATE regions SET status = 'Nonaktif' WHERE id = 'region-2' AND code = 'BDG' AND name = 'Bandung'",
    ),
    db.prepare(
      "UPDATE regions SET status = 'Nonaktif' WHERE id = 'region-3' AND code = 'BODETABEK' AND name = 'Bodetabek'",
    ),
    db.prepare(
      "UPDATE regions SET status = 'Nonaktif' WHERE id = 'region-4' AND code = 'TNG' AND name = 'Tangerang'",
    ),
    db.prepare(
      "UPDATE positions SET status = 'Nonaktif' WHERE id = 'position-1' AND name = 'Kasir'",
    ),
    db.prepare(
      "UPDATE positions SET status = 'Nonaktif' WHERE id = 'position-2' AND name = 'Supervisor'",
    ),
    db.prepare(
      "UPDATE positions SET status = 'Nonaktif' WHERE id = 'position-3' AND name = 'Barista'",
    ),
    db.prepare(
      "UPDATE positions SET status = 'Nonaktif' WHERE id = 'position-4' AND name = 'Crew'",
    ),
    db.prepare(
      "UPDATE outlets SET status = 'Nonaktif' WHERE id = 'outlet-1' AND name = 'Outlet Sudirman'",
    ),
    db.prepare(
      "UPDATE outlets SET status = 'Nonaktif' WHERE id = 'outlet-2' AND name = 'Outlet Bandung'",
    ),
    db.prepare(
      "UPDATE outlets SET status = 'Nonaktif' WHERE id = 'outlet-3' AND name = 'Outlet Bekasi'",
    ),
    db.prepare(
      "UPDATE outlets SET status = 'Nonaktif' WHERE id = 'outlet-4' AND name = 'Outlet Depok'",
    ),
    db.prepare(
      "UPDATE outlets SET status = 'Nonaktif' WHERE id = 'outlet-5' AND name = 'Outlet Tangerang'",
    ),
    db.prepare(
      "UPDATE employees SET status = 'Nonaktif' WHERE id = 'emp-1' AND code = '1001' AND name = 'Dina Prameswari'",
    ),
    db.prepare(
      "UPDATE employees SET status = 'Nonaktif' WHERE id = 'emp-2' AND code = '1002' AND name = 'Rafi Nugraha'",
    ),
    db.prepare(
      "UPDATE employees SET status = 'Nonaktif' WHERE id = 'emp-3' AND code = '1003' AND name = 'Maya Lestari'",
    ),
    db.prepare(
      "UPDATE employees SET status = 'Nonaktif' WHERE id = 'emp-4' AND code = '1004' AND name = 'Bima Pratama'",
    ),
    db.prepare(
      "UPDATE admins SET status = 'Nonaktif' WHERE id = 'adm-2' AND email = 'sudirman@attendance.local'",
    ),
    db.prepare(
      `
        INSERT INTO app_meta (key, value, updated_at)
        VALUES ('default_sample_cleanup_v1', 'done', CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = CURRENT_TIMESTAMP
      `,
    ),
  ]);
}

async function seedDefaultRegions() {
  const db = await getD1();
  const regionCount = await db
    .prepare("SELECT COUNT(*) as total FROM regions")
    .first<{ total: number }>();

  if ((regionCount?.total ?? 0) === 0) {
    await upsertRegions(defaultRegions, false);
  }
}

async function seedDefaultPositions() {
  const db = await getD1();
  const positionCount = await db
    .prepare("SELECT COUNT(*) as total FROM positions")
    .first<{ total: number }>();

  if ((positionCount?.total ?? 0) === 0) {
    await upsertPositions(defaultPositions, false);
  }
}

export async function listOutlets() {
  await ensureAttendanceSchema();

  const db = await getD1();
  const { results = [] } = await db
    .prepare("SELECT * FROM outlets ORDER BY name ASC")
    .all<OutletRow>();

  return results.map(mapOutletRow);
}

export async function upsertOutlets(outlets: ApiOutlet[], ensureSchema = true, statements?: D1PreparedStatementLike[]) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const outlet of outlets) {
    if (!outlet?.id) continue;
    const values = outletToRowValues(outlet);
    const statement = db
      .prepare(
        `
          INSERT INTO outlets (
            id, region_id, name, address, latitude, longitude, radius, timezone, status,
            shift_1_name, shift_1_start, shift_1_end,
            shift_2_name, shift_2_start, shift_2_end,
            shift_detection_window_minutes, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            region_id = excluded.region_id,
            name = excluded.name,
            address = excluded.address,
            latitude = excluded.latitude,
            longitude = excluded.longitude,
            radius = excluded.radius,
            timezone = excluded.timezone,
            status = excluded.status,
            shift_1_name = excluded.shift_1_name,
            shift_1_start = excluded.shift_1_start,
            shift_1_end = excluded.shift_1_end,
            shift_2_name = excluded.shift_2_name,
            shift_2_start = excluded.shift_2_start,
            shift_2_end = excluded.shift_2_end,
            shift_detection_window_minutes = excluded.shift_detection_window_minutes,
            updated_at = CURRENT_TIMESTAMP
        `,
      )
      .bind(
        values.id,
        values.regionId,
        values.name,
        values.address,
        values.latitude,
        values.longitude,
        values.radius,
        values.timezone,
        values.status,
        values.shift1.name,
        values.shift1.start,
        values.shift1.end,
        values.shift2.name,
        values.shift2.start,
        values.shift2.end,
        values.shiftDetectionWindowMinutes,
      );
    if (statements) statements.push(statement);
    else await statement.run();
  }
}

export async function listAdminMasterData(): Promise<AdminMasterData> {
  await ensureAttendanceSchema();
  const db = await getD1();

  const [
    { results: outletRows = [] },
    { results: employeeRows = [] },
    { results: adminRows = [] },
    { results: regionRows = [] },
    { results: positionRows = [] },
  ] = await Promise.all([
    db.prepare("SELECT * FROM outlets ORDER BY name ASC").all<OutletRow>(),
    db.prepare("SELECT * FROM employees ORDER BY name ASC").all<EmployeeRow>(),
    db.prepare("SELECT * FROM admins ORDER BY name ASC").all<AdminRow>(),
    db.prepare("SELECT * FROM regions ORDER BY name ASC").all<RegionRow>(),
    db.prepare("SELECT * FROM positions ORDER BY name ASC").all<PositionRow>(),
  ]);

  return {
    admins: adminRows.map(mapAdminRow),
    employees: employeeRows.map(mapEmployeeRow),
    outlets: outletRows.map(mapOutletRow),
    positions: positionRows.map(mapPositionRow),
    regions: regionRows.map(mapRegionRow),
  };
}

export async function upsertRegions(regions: ApiRegion[], ensureSchema = true, statements?: D1PreparedStatementLike[]) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const region of regions) {
    if (!region?.id) continue;
    const statement = db
      .prepare(
        `
          INSERT INTO regions (id, code, name, status, updated_at)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            code = excluded.code,
            name = excluded.name,
            status = excluded.status,
            updated_at = CURRENT_TIMESTAMP
        `,
      )
      .bind(
        region.id,
        region.code,
        region.name,
        region.status === "Nonaktif" ? "Nonaktif" : "Aktif",
      );
    if (statements) statements.push(statement);
    else await statement.run();
  }
}

export async function upsertPositions(
  positions: ApiPosition[],
  ensureSchema = true,
  statements?: D1PreparedStatementLike[],
) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const position of positions) {
    if (!position?.id) continue;
    const statement = db
      .prepare(
        `
          INSERT INTO positions (id, name, status, updated_at)
          VALUES (?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            status = excluded.status,
            updated_at = CURRENT_TIMESTAMP
        `,
      )
      .bind(
        position.id,
        position.name,
        position.status === "Nonaktif" ? "Nonaktif" : "Aktif",
      );
    if (statements) statements.push(statement);
    else await statement.run();
  }
}

async function upsertEmployees(
  employees: EmployeeMasterInput[],
  ensureSchema = true,
  statements?: D1PreparedStatementLike[],
) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const employee of employees) {
    if (!employee?.id) continue;
    const statement = db
      .prepare(
        `
          INSERT INTO employees (
            id, name, code, birth_date, outlet_id, fallback_shift_key, position,
            status, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            code = excluded.code,
            birth_date = excluded.birth_date,
            outlet_id = excluded.outlet_id,
            fallback_shift_key = excluded.fallback_shift_key,
            position = excluded.position,
            status = excluded.status,
            updated_at = CURRENT_TIMESTAMP
        `,
      )
      .bind(
        employee.id,
        employee.name,
        employee.code,
        employee.birthDate,
        employee.outletId,
        employee.fallbackShiftKey ?? employee.shiftKey ?? null,
        employee.position,
        employee.status,
      );
    if (statements) statements.push(statement);
    else await statement.run();
  }
}

export async function upsertAdmins(admins: ApiAdmin[], ensureSchema = true, statements?: D1PreparedStatementLike[]) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const admin of admins) {
    if (!admin?.id) continue;
    const statement = db
      .prepare(
        `
          INSERT INTO admins (
            id, name, email, username, role, outlet_scope, status, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            email = excluded.email,
            username = excluded.username,
            role = excluded.role,
            outlet_scope = excluded.outlet_scope,
            status = excluded.status,
            updated_at = CURRENT_TIMESTAMP
        `,
      )
      .bind(
        admin.id,
        admin.name,
        admin.email,
        admin.username,
        admin.role,
        admin.outletScope,
        admin.status,
      );
    if (statements) statements.push(statement);
    else await statement.run();
  }
}

export async function saveAdminMasterData({
  admins,
  employees,
  outlets,
  positions,
  regions,
}: {
  admins?: ApiAdmin[];
  employees?: EmployeeMasterInput[];
  outlets?: ApiOutlet[];
  positions?: ApiPosition[];
  regions?: ApiRegion[];
}) {
  await ensureAttendanceSchema();
  const statements: D1PreparedStatementLike[] = [];
  if (regions) await upsertRegions(regions, false, statements);
  if (outlets) await upsertOutlets(outlets, false, statements);
  if (positions) await upsertPositions(positions, false, statements);
  if (employees) await upsertEmployees(employees, false, statements);
  if (admins) await upsertAdmins(admins, false, statements);
  if (statements.length) await (await getD1()).batch(statements);
}


export async function findActiveEmployeeByCredentials(code: string, birthDate: string) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const row = await db
    .prepare(
      "SELECT * FROM employees WHERE code = ? AND birth_date = ? AND status = 'Aktif' LIMIT 1",
    )
    .bind(code, birthDate)
    .first<EmployeeRow>();
  return row ? mapEmployeeRow(row) : null;
}

export async function findActiveEmployeeById(employeeId: string) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const row = await db
    .prepare("SELECT * FROM employees WHERE id = ? AND status = 'Aktif' LIMIT 1")
    .bind(employeeId)
    .first<EmployeeRow>();
  return row ? mapEmployeeRow(row) : null;
}
export async function findEmployeeById(employeeId: string) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const row = await db
    .prepare("SELECT * FROM employees WHERE id = ? LIMIT 1")
    .bind(employeeId)
    .first<EmployeeRow>();
  return row ? mapEmployeeRow(row) : null;
}

export async function markEmployeeFaceEnrolled(employeeId: string) {
  const db = await getD1();
  return db.prepare(`UPDATE employees SET face_enrollment='Terdaftar', updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND status='Aktif' AND face_enrollment='Belum' RETURNING id`)
    .bind(employeeId).first<{ id: string }>();
}

export async function findOutletById(outletId: string) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const row = await db
    .prepare("SELECT * FROM outlets WHERE id = ? LIMIT 1")
    .bind(outletId)
    .first<OutletRow>();
  return row ? mapOutletRow(row) : null;
}

export async function listActiveOutlets() {
  await ensureAttendanceSchema();
  const db = await getD1();
  const { results = [] } = await db
    .prepare("SELECT * FROM outlets WHERE status = 'Aktif' ORDER BY name ASC")
    .all<OutletRow>();
  return results.map(mapOutletRow);
}

export async function findActiveRegionById(regionId: string) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const row = await db
    .prepare("SELECT * FROM regions WHERE id = ? AND status = 'Aktif' LIMIT 1")
    .bind(regionId)
    .first<RegionRow>();
  return row ? mapRegionRow(row) : null;
}

export async function findMobileAttendanceByClientEvent(
  clientEventId: string,
  employeeId: string,
) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const row = await db
    .prepare(
      "SELECT * FROM attendance_records WHERE client_event_id = ? AND employee_id = ? LIMIT 1",
    )
    .bind(clientEventId, employeeId)
    .first<AttendanceRow>();
  return row ? mapAttendanceRow(row) : null;
}

export type AttendanceQuery = {
  employeeId?: string;
  fromWorkDate?: string;
  includeDeleted?: boolean;
  limit?: number | null; // null means the complete range when both date bounds are provided.
  outletId?: string;
  toWorkDate?: string;
};

type AttendanceAdjustmentRow = {
  created_at: string;
  employee_id: string;
  records_json: string;
  work_date: string;
};

export async function listAttendanceRecords(query: AttendanceQuery = {}) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  if (!query.includeDeleted) conditions.push("deleted = 0");
  if (query.employeeId) {
    conditions.push("employee_id = ?");
    bindings.push(query.employeeId);
  }
  if (query.outletId) {
    conditions.push("outlet_id = ?");
    bindings.push(query.outletId);
  }
  if (query.fromWorkDate) {
    conditions.push("work_date >= ?");
    bindings.push(query.fromWorkDate);
  }
  if (query.toWorkDate) {
    conditions.push("work_date <= ?");
    bindings.push(query.toWorkDate);
  }
  const limit = query.limit === null && query.fromWorkDate && query.toWorkDate
    ? null : Math.min(Math.max(query.limit ?? 5_000, 1), 10_000);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const statement = db
    .prepare(`SELECT * FROM attendance_records ${where} ORDER BY time DESC${limit === null ? "" : " LIMIT ?"}`)
    .bind(...bindings, ...(limit === null ? [] : [limit]));
  const { results = [] } = await statement.all<AttendanceRow>();

  const adjustmentConditions: string[] = [];
  const adjustmentBindings: unknown[] = [];
  if (query.employeeId) {
    adjustmentConditions.push("employee_id = ?");
    adjustmentBindings.push(query.employeeId);
  }
  if (query.fromWorkDate) {
    adjustmentConditions.push("work_date >= ?");
    adjustmentBindings.push(query.fromWorkDate);
  }
  if (query.toWorkDate) {
    adjustmentConditions.push("work_date <= ?");
    adjustmentBindings.push(query.toWorkDate);
  }
  const adjustmentWhere = adjustmentConditions.length
    ? `WHERE ${adjustmentConditions.join(" AND ")}`
    : "";
  const { results: adjustmentRows = [] } = await db
    .prepare(
      `SELECT employee_id, work_date, records_json, created_at
       FROM attendance_adjustments ${adjustmentWhere}
       ORDER BY created_at ASC${limit === null ? "" : " LIMIT 5000"}`,
    )
    .bind(...adjustmentBindings)
    .all<AttendanceAdjustmentRow>();

  const recordsByDay = new Map<string, ApiAttendanceRecord[]>();
  for (const row of results) {
    const record = mapAttendanceRow(row);
    const key = `${record.employeeId}:${record.workDate}`;
    const records = recordsByDay.get(key);
    if (records) records.push(record);
    else recordsByDay.set(key, [record]);
  }
  for (const adjustment of adjustmentRows) {
    try {
      const records = JSON.parse(adjustment.records_json) as ApiAttendanceRecord[];
      if (!Array.isArray(records)) continue;
      recordsByDay.set(
        `${adjustment.employee_id}:${adjustment.work_date}`,
        records.map((record) => ({
          ...record,
          employeeId: adjustment.employee_id,
          source: "admin-adjustment",
          workDate: adjustment.work_date,
        })),
      );
    } catch {
      console.error(
        JSON.stringify({
          employeeId: adjustment.employee_id,
          event: "invalid_attendance_adjustment",
          workDate: adjustment.work_date,
        }),
      );
    }
  }

  const records = [...recordsByDay.values()]
    .flat()
    .filter((record) => !query.outletId || record.outletId === query.outletId)
    .sort(
      (first, second) =>
        new Date(second.time).getTime() - new Date(first.time).getTime(),
    );
  return limit === null ? records : records.slice(0, limit);
}

export type MobileAttendanceInsertResult =
  | { kind: "created"; record: ApiAttendanceRecord }
  | { kind: "duplicate"; record: ApiAttendanceRecord }
  | { kind: "replay"; record: ApiAttendanceRecord };

export async function insertMobileAttendanceRecord(
  record: ApiAttendanceRecord & {
    clientEventId: string;
    deviceId: string;
    receivedAt: string;
    workDate: string;
  },
): Promise<MobileAttendanceInsertResult> {
  await ensureAttendanceSchema();
  const db = await getD1();
  const inserted = await db
    .prepare(`
      INSERT INTO attendance_records (
        id, employee_id, outlet_id, shift_key, type, time, work_date,
        late_minutes, deduction, status, face_status, location_status,
        biometric_status, captured_at, client_event_id, device_id, evidence_key,
        anti_spoof_score, face_photo, daily_base_salary, region_id, region_name,
        shift_start, shift_end, attendance_note, latitude, longitude, accuracy,
        distance, outlet_latitude, outlet_longitude, received_at, source, deleted
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
      ON CONFLICT DO NOTHING
      RETURNING *
    `)
    .bind(
      record.id,
      record.employeeId,
      record.outletId,
      record.shiftKey,
      record.type,
      record.time,
      record.workDate,
      record.lateMinutes,
      record.deduction,
      record.status,
      record.faceStatus,
      record.locationStatus,
      record.biometricStatus ?? "pending",
      record.capturedAt ?? null,
      record.clientEventId,
      record.deviceId,
      record.evidenceKey ?? null,
      record.antiSpoofScore,
      null,
      null,
      record.regionId ?? null,
      record.regionName ?? null,
      record.shiftStart ?? null,
      record.shiftEnd ?? null,
      record.attendanceNote ?? null,
      nullableNumber(record.latitude),
      nullableNumber(record.longitude),
      nullableNumber(record.accuracy),
      nullableNumber(record.distance),
      nullableNumber(record.outletLatitude),
      nullableNumber(record.outletLongitude),
      record.receivedAt,
      "mobile",
      0,
    )
    .first<AttendanceRow>();
  if (inserted) return { kind: "created", record: mapAttendanceRow(inserted) };

  const replay = await db
    .prepare("SELECT * FROM attendance_records WHERE client_event_id = ?")
    .bind(record.clientEventId)
    .first<AttendanceRow>();
  if (
    replay &&
    replay.employee_id === record.employeeId &&
    replay.work_date === record.workDate &&
    replay.type === record.type
  ) {
    return { kind: "replay", record: mapAttendanceRow(replay) };
  }
  const duplicate = await db
    .prepare(
      "SELECT * FROM attendance_records WHERE employee_id = ? AND work_date = ? AND type = ? AND source = 'mobile' AND deleted = 0 LIMIT 1",
    )
    .bind(record.employeeId, record.workDate, record.type)
    .first<AttendanceRow>();
  if (duplicate) return { kind: "duplicate", record: mapAttendanceRow(duplicate) };
  throw new Error("Attendance insert failed without a persisted conflict row.");
}


export async function attendanceEvidenceReference(recordId: string) {
  await ensureAttendanceSchema();
  const db = await getD1();
  return db
    .prepare(
      "SELECT employee_id, evidence_key, face_photo FROM attendance_records WHERE id = ? AND deleted = 0",
    )
    .bind(recordId)
    .first<{ employee_id: string; evidence_key: string | null; face_photo: string | null }>();
}
