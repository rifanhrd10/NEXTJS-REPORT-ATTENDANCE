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
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: number;
  timezone?: string;
  status?: string;
  shifts?: Record<ApiShiftKey, { name: string; start: string; end: string }>;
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

type OutletRow = {
  id: string;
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

const defaultOutlets: ApiOutlet[] = [
  {
    id: "outlet-1",
    name: "Outlet Sudirman",
    address: "Jl. Jend. Sudirman, Jakarta",
    latitude: "-6.2088",
    longitude: "106.8456",
    radius: 120,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "08:00", end: "16:00" },
      shift2: { name: "Sore", start: "14:00", end: "22:00" },
    },
  },
  {
    id: "outlet-2",
    name: "Outlet Bandung",
    address: "Jl. Asia Afrika, Bandung",
    latitude: "-6.9219",
    longitude: "107.6071",
    radius: 100,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "07:30", end: "15:30" },
      shift2: { name: "Malam", start: "15:00", end: "23:00" },
    },
  },
  {
    id: "outlet-3",
    name: "Outlet Bekasi",
    address: "Jl. Ahmad Yani, Bekasi",
    latitude: "-6.2383",
    longitude: "106.9756",
    radius: 90,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "09:00", end: "17:00" },
      shift2: { name: "Sore", start: "16:00", end: "00:00" },
    },
  },
  {
    id: "outlet-4",
    name: "Outlet Depok",
    address: "Jl. Margonda Raya, Depok",
    latitude: "-6.4025",
    longitude: "106.7942",
    radius: 110,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "08:30", end: "16:30" },
      shift2: { name: "Malam", start: "18:00", end: "02:00" },
    },
  },
  {
    id: "outlet-5",
    name: "Outlet Tangerang",
    address: "Jl. BSD Raya, Tangerang",
    latitude: "-6.3016",
    longitude: "106.6527",
    radius: 130,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "07:00", end: "15:00" },
      shift2: { name: "Sore", start: "13:00", end: "21:00" },
    },
  },
];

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

export async function ensureAttendanceSchema() {
  const db = await getD1();

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS outlets (
        id TEXT PRIMARY KEY,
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
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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

  await seedDefaultRows();
}

async function seedDefaultRows() {
  const db = await getD1();
  const outletCount = await db
    .prepare("SELECT COUNT(*) as total FROM outlets")
    .first<{ total: number }>();

  if ((outletCount?.total ?? 0) === 0) {
    await upsertOutlets(defaultOutlets, false);
  }

  await db
    .prepare(
      `
        INSERT INTO employees (
          id, name, code, birth_date, outlet_id, fallback_shift_key, position,
          status, face_enrollment, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO NOTHING
      `,
    )
    .bind(
      "emp-1",
      "Dina Prameswari",
      "1001",
      "14/05/1998",
      "outlet-1",
      null,
      "Kasir",
      "Aktif",
      "Terdaftar",
    )
    .run();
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
            id, name, address, latitude, longitude, radius, timezone, status,
            shift_1_name, shift_1_start, shift_1_end,
            shift_2_name, shift_2_start, shift_2_end, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET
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
