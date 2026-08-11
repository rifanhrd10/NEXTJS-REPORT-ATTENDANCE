type D1PreparedStatementLike = {
  bind: (...values: unknown[]) => D1PreparedStatementLike;
  run: () => Promise<unknown>;
  all: <T = unknown>() => Promise<{ results?: T[] }>;
  first: <T = unknown>() => Promise<T | null>;
};

type D1DatabaseLike = {
  prepare: (query: string) => D1PreparedStatementLike;
  batch: (statements: D1PreparedStatementLike[]) => Promise<unknown[]>;
};

export type ApiShiftKey = "shift1" | "shift2";

export type ApiOutlet = {
  id: string;
  regionId?: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: number;
  timezone?: string;
  status?: string;
  shifts?: Record<ApiShiftKey, { name: string; start: string; end: string }>;
};

export type ApiRegion = {
  id: string;
  code: string;
  dailyBaseSalary?: number;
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
  type: "Masuk" | "Pulang";
  time: string;
  lateMinutes: number;
  deduction: number;
  status: string;
  faceStatus: string;
  locationStatus: string;
  antiSpoofScore: number;
  facePhoto?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  distance?: number;
  outletLatitude?: number;
  outletLongitude?: number;
  deleted?: boolean;
};

export type ApiEmployee = {
  id: string;
  name: string;
  code: string;
  birthDate: string;
  outletId: string;
  shiftKey?: ApiShiftKey;
  fallbackShiftKey?: ApiShiftKey | null;
  position: string;
  status: "Aktif" | "Cuti" | "Nonaktif";
  faceEnrollment: "Terdaftar" | "Belum";
};

export type ApiAdmin = {
  id: string;
  name: string;
  email: string;
  role: "Super Admin" | "HR Admin" | "Outlet Manager";
  outletScope: string;
  status: "Aktif" | "Nonaktif";
};

export type ApiPenaltyRule = {
  id: string;
  label: string;
  fromMinute: number;
  toMinute: number;
  deduction: number;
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
  type: "Masuk" | "Pulang";
  time: string;
  late_minutes: number;
  deduction: number;
  status: string;
  face_status: string;
  location_status: string;
  anti_spoof_score: number;
  face_photo: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  distance: number | null;
  outlet_latitude: number | null;
  outlet_longitude: number | null;
  deleted: number;
};

type EmployeeRow = {
  id: string;
  name: string;
  code: string;
  birth_date: string;
  outlet_id: string;
  fallback_shift_key: ApiShiftKey | null;
  position: string;
  status: "Aktif" | "Cuti" | "Nonaktif";
  face_enrollment: "Terdaftar" | "Belum";
};

type AdminRow = {
  id: string;
  name: string;
  email: string;
  role: "Super Admin" | "HR Admin" | "Outlet Manager";
  outlet_scope: string;
  status: "Aktif" | "Nonaktif";
};

type PenaltyRuleRow = {
  id: string;
  label: string;
  from_minute: number;
  to_minute: number;
  deduction: number;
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
    role: "Super Admin",
    outletScope: "Semua outlet",
    status: "Aktif",
  },
];

const defaultPenaltyRules: ApiPenaltyRule[] = [];

async function getD1() {
  const { env } = await import("cloudflare:workers");

  if (!env.DB) {
    throw new Error(
      "Cloudflare D1 binding `DB` belum tersedia. Pastikan .openai/hosting.json memakai binding DB.",
    );
  }

  return env.DB as D1DatabaseLike;
}

function toWorkDate(time: string) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Jakarta",
    year: "numeric",
  }).format(date);
}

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
    dailyBaseSalary: row.daily_base_salary,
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
    deduction: row.deduction,
    deleted: Boolean(row.deleted),
    distance: row.distance ?? undefined,
    employeeId: row.employee_id,
    facePhoto: row.face_photo ?? undefined,
    faceStatus: row.face_status,
    id: row.id,
    lateMinutes: row.late_minutes,
    latitude: row.latitude ?? undefined,
    locationStatus: row.location_status,
    longitude: row.longitude ?? undefined,
    outletId: row.outlet_id,
    outletLatitude: row.outlet_latitude ?? undefined,
    outletLongitude: row.outlet_longitude ?? undefined,
    shiftKey: row.shift_key,
    status: row.status,
    time: row.time,
    type: row.type,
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
  };
}

function mapPenaltyRuleRow(row: PenaltyRuleRow): ApiPenaltyRule {
  return {
    deduction: row.deduction,
    fromMinute: row.from_minute,
    id: row.id,
    label: row.label,
    toMinute: row.to_minute,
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
        role TEXT NOT NULL DEFAULT 'HR Admin',
        outlet_scope TEXT NOT NULL DEFAULT 'all',
        status TEXT NOT NULL DEFAULT 'Aktif',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS penalty_rules (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        from_minute INTEGER NOT NULL DEFAULT 0,
        to_minute INTEGER NOT NULL DEFAULT 0,
        deduction INTEGER NOT NULL DEFAULT 0,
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
        anti_spoof_score INTEGER NOT NULL DEFAULT 95,
        face_photo TEXT,
        latitude REAL,
        longitude REAL,
        accuracy REAL,
        distance REAL,
        outlet_latitude REAL,
        outlet_longitude REAL,
        deleted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id),
        FOREIGN KEY (outlet_id) REFERENCES outlets(id)
      )
    `),
  ]);

  await seedDefaultRegions();
  await seedDefaultPositions();
  await ensureColumn("regions", "daily_base_salary", "INTEGER NOT NULL DEFAULT 125000");
  await ensureColumn("outlets", "region_id", "TEXT NOT NULL DEFAULT 'region-1'");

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

  const penaltyCount = await db
    .prepare("SELECT COUNT(*) as total FROM penalty_rules")
    .first<{ total: number }>();
  if ((penaltyCount?.total ?? 0) === 0) {
    await replacePenaltyRules(defaultPenaltyRules, false);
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
      "DELETE FROM penalty_rules WHERE id = 'pen-1' AND label = 'Toleransi' AND from_minute = 1 AND to_minute = 10 AND deduction = 0",
    ),
    db.prepare(
      "DELETE FROM penalty_rules WHERE id = 'pen-2' AND label = 'Telat ringan' AND from_minute = 11 AND to_minute = 30 AND deduction = 10000",
    ),
    db.prepare(
      "DELETE FROM penalty_rules WHERE id = 'pen-3' AND label = 'Telat sedang' AND from_minute = 31 AND to_minute = 60 AND deduction = 25000",
    ),
    db.prepare(
      "DELETE FROM penalty_rules WHERE id = 'pen-4' AND label = 'Telat berat' AND from_minute = 61 AND to_minute = 240 AND deduction = 50000",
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

export async function upsertOutlets(outlets: ApiOutlet[], ensureSchema = true) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const outlet of outlets) {
    if (!outlet?.id) continue;
    const values = outletToRowValues(outlet);
    await db
      .prepare(
        `
          INSERT INTO outlets (
            id, region_id, name, address, latitude, longitude, radius, timezone, status,
            shift_1_name, shift_1_start, shift_1_end,
            shift_2_name, shift_2_start, shift_2_end, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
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
      )
      .run();
  }
}

export async function listAdminMasterData() {
  await ensureAttendanceSchema();
  const db = await getD1();

  const [
    { results: outletRows = [] },
    { results: employeeRows = [] },
    { results: adminRows = [] },
    { results: regionRows = [] },
    { results: positionRows = [] },
    { results: penaltyRows = [] },
  ] = await Promise.all([
    db.prepare("SELECT * FROM outlets ORDER BY name ASC").all<OutletRow>(),
    db.prepare("SELECT * FROM employees ORDER BY name ASC").all<EmployeeRow>(),
    db.prepare("SELECT * FROM admins ORDER BY name ASC").all<AdminRow>(),
    db.prepare("SELECT * FROM regions ORDER BY name ASC").all<RegionRow>(),
    db.prepare("SELECT * FROM positions ORDER BY name ASC").all<PositionRow>(),
    db
      .prepare("SELECT * FROM penalty_rules ORDER BY from_minute ASC")
      .all<PenaltyRuleRow>(),
  ]);

  return {
    admins: adminRows.map(mapAdminRow),
    employees: employeeRows.map(mapEmployeeRow),
    outlets: outletRows.map(mapOutletRow),
    penalties: penaltyRows.map(mapPenaltyRuleRow),
    positions: positionRows.map(mapPositionRow),
    regions: regionRows.map(mapRegionRow),
  };
}

export async function upsertRegions(regions: ApiRegion[], ensureSchema = true) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const region of regions) {
    if (!region?.id) continue;
    await db
      .prepare(
        `
          INSERT INTO regions (id, code, name, daily_base_salary, status, updated_at)
          VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            code = excluded.code,
            name = excluded.name,
            daily_base_salary = excluded.daily_base_salary,
            status = excluded.status,
            updated_at = CURRENT_TIMESTAMP
        `,
      )
      .bind(
        region.id,
        region.code,
        region.name,
        Number(region.dailyBaseSalary) || 125000,
        region.status === "Nonaktif" ? "Nonaktif" : "Aktif",
      )
      .run();
  }
}

export async function upsertPositions(
  positions: ApiPosition[],
  ensureSchema = true,
) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const position of positions) {
    if (!position?.id) continue;
    await db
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
      )
      .run();
  }
}

export async function upsertEmployees(
  employees: ApiEmployee[],
  ensureSchema = true,
) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const employee of employees) {
    if (!employee?.id) continue;
    await db
      .prepare(
        `
          INSERT INTO employees (
            id, name, code, birth_date, outlet_id, fallback_shift_key, position,
            status, face_enrollment, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            code = excluded.code,
            birth_date = excluded.birth_date,
            outlet_id = excluded.outlet_id,
            fallback_shift_key = excluded.fallback_shift_key,
            position = excluded.position,
            status = excluded.status,
            face_enrollment = excluded.face_enrollment,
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
        employee.faceEnrollment,
      )
      .run();
  }
}

export async function upsertAdmins(admins: ApiAdmin[], ensureSchema = true) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  for (const admin of admins) {
    if (!admin?.id) continue;
    await db
      .prepare(
        `
          INSERT INTO admins (
            id, name, email, role, outlet_scope, status, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            email = excluded.email,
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
        admin.role,
        admin.outletScope,
        admin.status,
      )
      .run();
  }
}

export async function replacePenaltyRules(
  penalties: ApiPenaltyRule[],
  ensureSchema = true,
) {
  if (ensureSchema) await ensureAttendanceSchema();
  const db = await getD1();

  await db.prepare("DELETE FROM penalty_rules").run();

  for (const penalty of penalties) {
    if (!penalty?.id) continue;
    await db
      .prepare(
        `
          INSERT INTO penalty_rules (
            id, label, from_minute, to_minute, deduction, updated_at
          )
          VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `,
      )
      .bind(
        penalty.id,
        penalty.label,
        Number(penalty.fromMinute) || 0,
        Number(penalty.toMinute) || 0,
        Number(penalty.deduction) || 0,
      )
      .run();
  }
}

export async function saveAdminMasterData({
  admins,
  employees,
  outlets,
  penalties,
  positions,
  regions,
}: {
  admins?: ApiAdmin[];
  employees?: ApiEmployee[];
  outlets?: ApiOutlet[];
  penalties?: ApiPenaltyRule[];
  positions?: ApiPosition[];
  regions?: ApiRegion[];
}) {
  await ensureAttendanceSchema();
  if (regions) await upsertRegions(regions, false);
  if (outlets) await upsertOutlets(outlets, false);
  if (positions) await upsertPositions(positions, false);
  if (employees) await upsertEmployees(employees, false);
  if (admins) await upsertAdmins(admins, false);
  if (penalties) await replacePenaltyRules(penalties, false);
}

async function ensureAttendanceReferences(record: ApiAttendanceRecord) {
  const db = await getD1();

  await db
    .prepare(
      `
        INSERT INTO outlets (
          id, name, address, latitude, longitude, radius, timezone, status, updated_at
        )
        VALUES (?, ?, '', ?, ?, ?, 'Asia/Jakarta', 'Aktif', CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO NOTHING
      `,
    )
    .bind(
      record.outletId,
      record.outletId,
      String(record.outletLatitude ?? ""),
      String(record.outletLongitude ?? ""),
      120,
    )
    .run();

  await db
    .prepare(
      `
        INSERT INTO employees (
          id, name, code, birth_date, outlet_id, fallback_shift_key, position,
          status, face_enrollment, updated_at
        )
        VALUES (?, ?, ?, '', ?, NULL, 'Karyawan', 'Aktif', 'Belum', CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO NOTHING
      `,
    )
    .bind(record.employeeId, record.employeeId, record.employeeId, record.outletId)
    .run();
}

export async function listAttendanceRecords() {
  await ensureAttendanceSchema();

  const db = await getD1();
  const { results = [] } = await db
    .prepare("SELECT * FROM attendance_records ORDER BY time DESC")
    .all<AttendanceRow>();

  return results.map(mapAttendanceRow);
}

export async function upsertAttendanceRecords(records: ApiAttendanceRecord[]) {
  await ensureAttendanceSchema();
  const db = await getD1();

  for (const record of records) {
    if (!record?.id || !record.employeeId || !record.outletId || !record.time) {
      continue;
    }

    await ensureAttendanceReferences(record);
    await db
      .prepare(
        `
          INSERT INTO attendance_records (
            id, employee_id, outlet_id, shift_key, type, time, work_date,
            late_minutes, deduction, status, face_status, location_status,
            anti_spoof_score, face_photo, latitude, longitude, accuracy, distance,
            outlet_latitude, outlet_longitude, deleted, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
            employee_id = excluded.employee_id,
            outlet_id = excluded.outlet_id,
            shift_key = excluded.shift_key,
            type = excluded.type,
            time = excluded.time,
            work_date = excluded.work_date,
            late_minutes = excluded.late_minutes,
            deduction = excluded.deduction,
            status = excluded.status,
            face_status = excluded.face_status,
            location_status = excluded.location_status,
            anti_spoof_score = excluded.anti_spoof_score,
            face_photo = excluded.face_photo,
            latitude = excluded.latitude,
            longitude = excluded.longitude,
            accuracy = excluded.accuracy,
            distance = excluded.distance,
            outlet_latitude = excluded.outlet_latitude,
            outlet_longitude = excluded.outlet_longitude,
            deleted = excluded.deleted,
            updated_at = CURRENT_TIMESTAMP
        `,
      )
      .bind(
        record.id,
        record.employeeId,
        record.outletId,
        record.shiftKey,
        record.type,
        record.time,
        toWorkDate(record.time),
        Number(record.lateMinutes) || 0,
        Number(record.deduction) || 0,
        record.status || "Tepat waktu",
        record.faceStatus || "Wajah valid",
        record.locationStatus || "Lokasi valid",
        Number(record.antiSpoofScore) || 95,
        record.facePhoto ?? null,
        nullableNumber(record.latitude),
        nullableNumber(record.longitude),
        nullableNumber(record.accuracy),
        nullableNumber(record.distance),
        nullableNumber(record.outletLatitude),
        nullableNumber(record.outletLongitude),
        record.deleted ? 1 : 0,
      )
      .run();
  }
}
