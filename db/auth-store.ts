import { ensureAttendanceSchema } from "./attendance-store";
import type { ApiAdmin, ApiEmployee } from "./attendance-store";
import { getD1, getEnvString } from "./runtime";

export type AdminPrincipal = Pick<ApiAdmin, "email" | "id" | "name" | "outletScope" | "role" | "username">;
export type MobilePrincipal = {
  deviceId: string;
  platform: "android" | "ios" | "web";
  employee: ApiEmployee;
  sessionId: string;
};

type AdminRow = {
  email: string;
  id: string;
  name: string;
  outlet_scope: string;
  role: ApiAdmin["role"];
  status: ApiAdmin["status"];
  username: string;
};

type AdminSessionRow = AdminRow & {
  expires_at: number;
  session_id: string;
};

type CredentialRow = { password_hash: string };
type MobileSessionRow = {
  device_id: string;
  employee_id: string;
  expires_at: number;
  id: string;
  refresh_expires_at: number;
  revoked_at: number | null;
  platform?: "android" | "ios" | "web";
};

type EmployeeRow = {
  birth_date: string;
  code: string;
  face_enrollment: ApiEmployee["faceEnrollment"];
  fallback_shift_key: ApiEmployee["fallbackShiftKey"];
  id: string;
  name: string;
  outlet_id: string;
  position: string;
  status: ApiEmployee["status"];
};

let authSchemaPromise: Promise<void> | null = null;
const ADMIN_SESSION_SECONDS = 12 * 60 * 60;
const ACCESS_SESSION_SECONDS = 15 * 60;
const REFRESH_SESSION_SECONDS = 30 * 24 * 60 * 60;
const PASSWORD_ITERATIONS = 310_000;

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function randomToken(prefix: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `${prefix}_${bytesToBase64Url(bytes)}`;
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function derivePassword(password: string, salt: Uint8Array, iterations: number) {
  const saltBytes = new Uint8Array(salt.byteLength);
  saltBytes.set(salt);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { hash: "SHA-256", iterations, name: "PBKDF2", salt: saltBytes },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function constantTimeEqual(first: Uint8Array, second: Uint8Array) {
  if (first.length !== second.length) return false;
  let difference = 0;
  for (let index = 0; index < first.length; index += 1) {
    difference |= first[index] ^ second[index];
  }
  return difference === 0;
}

async function hashCredential(secret: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePassword(secret, salt, PASSWORD_ITERATIONS);
  return `pbkdf2-sha256$${PASSWORD_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(hash)}`;
}

async function verifyCredential(secret: string, encoded: string) {
  const [algorithm, iterationValue, saltValue, hashValue] = encoded.split("$");
  const iterations = Number(iterationValue);
  if (
    algorithm !== "pbkdf2-sha256" ||
    !Number.isSafeInteger(iterations) ||
    iterations < 100_000 ||
    !saltValue ||
    !hashValue
  ) {
    return false;
  }
  try {
    const expected = base64UrlToBytes(hashValue);
    const actual = await derivePassword(secret, base64UrlToBytes(saltValue), iterations);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

async function initializeAuthSchema() {
  await ensureAttendanceSchema();
  const db = await getD1();
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admin_credentials (
        admin_id TEXT PRIMARY KEY NOT NULL,
        password_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (admin_id) REFERENCES admins(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS employee_credentials (
        employee_id TEXT PRIMARY KEY NOT NULL,
        pin_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        admin_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (admin_id) REFERENCES admins(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS mobile_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        employee_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        access_token_hash TEXT NOT NULL UNIQUE,
        refresh_token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        refresh_expires_at INTEGER NOT NULL,
        revoked_at INTEGER,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS mobile_devices (
        id TEXT PRIMARY KEY NOT NULL,
        employee_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        attested INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (employee_id) REFERENCES employees(id)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS auth_rate_limits (
        key TEXT PRIMARY KEY NOT NULL,
        attempts INTEGER NOT NULL,
        window_started_at INTEGER NOT NULL,
        blocked_until INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare("CREATE INDEX IF NOT EXISTS admin_sessions_admin_idx ON admin_sessions(admin_id, revoked_at, expires_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS mobile_sessions_employee_idx ON mobile_sessions(employee_id, revoked_at, refresh_expires_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS mobile_devices_employee_idx ON mobile_devices(employee_id, last_seen_at)"),
  ]);
}

export async function ensureAuthSchema() {
  if (authSchemaPromise) return authSchemaPromise;
  authSchemaPromise = initializeAuthSchema().catch((error) => {
    authSchemaPromise = null;
    throw error;
  });
  return authSchemaPromise;
}

function mapAdmin(row: AdminRow): AdminPrincipal {
  return {
    email: row.email,
    id: row.id,
    name: row.name,
    outletScope: row.outlet_scope,
    role: row.role,
    username: row.username,
  };
}

function mapEmployee(row: EmployeeRow): ApiEmployee {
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

export async function consumeRateLimit(
  key: string,
  options: { blockSeconds: number; maxAttempts: number; windowSeconds: number },
) {
  await ensureAuthSchema();
  const db = await getD1();
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(`
      INSERT INTO auth_rate_limits (key, attempts, window_started_at, blocked_until, updated_at)
      VALUES (?, 1, ?, 0, CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET
        attempts = CASE
          WHEN auth_rate_limits.blocked_until > ? THEN auth_rate_limits.attempts
          WHEN ? - auth_rate_limits.window_started_at < ?
            THEN auth_rate_limits.attempts + 1
          ELSE 1
        END,
        window_started_at = CASE
          WHEN auth_rate_limits.blocked_until > ? THEN auth_rate_limits.window_started_at
          WHEN ? - auth_rate_limits.window_started_at < ?
            THEN auth_rate_limits.window_started_at
          ELSE ?
        END,
        blocked_until = CASE
          WHEN auth_rate_limits.blocked_until > ? THEN auth_rate_limits.blocked_until
          WHEN ? - auth_rate_limits.window_started_at < ?
            AND auth_rate_limits.attempts + 1 > ?
            THEN ? + ?
          ELSE 0
        END,
        updated_at = CURRENT_TIMESTAMP
      RETURNING attempts, blocked_until, window_started_at
    `)
    .bind(
      key,
      now,
      now,
      now,
      options.windowSeconds,
      now,
      now,
      options.windowSeconds,
      now,
      now,
      now,
      options.windowSeconds,
      options.maxAttempts,
      now,
      options.blockSeconds,
    )
    .first<{ attempts: number; blocked_until: number; window_started_at: number }>();
  if (!result) throw new Error("Rate limit gagal diperbarui.");
  return result.blocked_until > now
    ? { allowed: false, retryAfter: result.blocked_until - now }
    : { allowed: true, retryAfter: 0 };
}

export async function clearRateLimit(key: string) {
  await ensureAuthSchema();
  const db = await getD1();
  await db.prepare("DELETE FROM auth_rate_limits WHERE key = ?").bind(key).run();
}

export async function authenticateAdminCredentials(username: string, password: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const admin = await db
    .prepare("SELECT * FROM admins WHERE username = ? AND status = 'Aktif'")
    .bind(username)
    .first<AdminRow>();
  if (!admin) return null;

  const credential = await db
    .prepare("SELECT password_hash FROM admin_credentials WHERE admin_id = ?")
    .bind(admin.id)
    .first<CredentialRow>();
  if (credential && (await verifyCredential(password, credential.password_hash))) {
    return mapAdmin(admin);
  }

  if (credential) return null;
  const bootstrapUsername = await getEnvString("ADMIN_BOOTSTRAP_USERNAME");
  const bootstrapPassword = await getEnvString("ADMIN_BOOTSTRAP_PASSWORD");
  if (!bootstrapPassword || admin.username !== bootstrapUsername?.toLowerCase()) return null;

  const supplied = new TextEncoder().encode(password);
  const expected = new TextEncoder().encode(bootstrapPassword);
  if (!constantTimeEqual(supplied, expected)) return null;

  await setAdminPassword(admin.id, password);
  return mapAdmin(admin);
}

export async function setAdminPassword(adminId: string, password: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const passwordHash = await hashCredential(password);
  await db
    .prepare(`
      INSERT INTO admin_credentials (admin_id, password_hash, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(admin_id) DO UPDATE SET
        password_hash = excluded.password_hash,
        updated_at = CURRENT_TIMESTAMP
    `)
    .bind(adminId, passwordHash)
    .run();
  await db
    .prepare("UPDATE admin_sessions SET revoked_at = ? WHERE admin_id = ? AND revoked_at IS NULL")
    .bind(Math.floor(Date.now() / 1000), adminId)
    .run();
}
export async function authenticateEmployeeCredentials(code: string, pin: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const employee = await db
    .prepare("SELECT * FROM employees WHERE code = ? AND status = 'Aktif' LIMIT 1")
    .bind(code)
    .first<EmployeeRow>();
  if (!employee) return null;
  const credential = await db
    .prepare("SELECT pin_hash FROM employee_credentials WHERE employee_id = ?")
    .bind(employee.id)
    .first<{ pin_hash: string }>();
  if (!credential || !(await verifyCredential(pin, credential.pin_hash))) return null;
  return mapEmployee(employee);
}

export async function setEmployeePin(employeeId: string, pin: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const pinHash = await hashCredential(pin);
  await db
    .prepare(`
      INSERT INTO employee_credentials (employee_id, pin_hash, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(employee_id) DO UPDATE SET
        pin_hash = excluded.pin_hash,
        updated_at = CURRENT_TIMESTAMP
    `)
    .bind(employeeId, pinHash)
    .run();
  await revokeEmployeeSessions(employeeId);
}

export async function createAdminSession(adminId: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const token = randomToken("adm");
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + ADMIN_SESSION_SECONDS;
  await db
    .prepare("INSERT INTO admin_sessions (id, admin_id, token_hash, expires_at) VALUES (?, ?, ?, ?)")
    .bind(crypto.randomUUID(), adminId, await sha256(token), expiresAt)
    .run();
  return { expiresAt, token };
}

export async function findAdminSession(token: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(`
      SELECT a.*, s.id AS session_id, s.expires_at
      FROM admin_sessions s
      JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND a.status = 'Aktif'
    `)
    .bind(await sha256(token), now)
    .first<AdminSessionRow>();
  if (!row) return null;
  await db
    .prepare("UPDATE admin_sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(row.session_id)
    .run();
  return mapAdmin(row);
}

export async function revokeAdminSession(token: string) {
  await ensureAuthSchema();
  const db = await getD1();
  await db
    .prepare("UPDATE admin_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL")
    .bind(Math.floor(Date.now() / 1000), await sha256(token))
    .run();
}

export async function createMobileSession({ attested, deviceId, employeeId, platform }: {
  attested: boolean;
  deviceId: string;
  employeeId: string;
  platform: "android" | "ios" | "web";
}) {
  await ensureAuthSchema();
  const db = await getD1();
  const accessToken = randomToken("at");
  const refreshToken = randomToken("rt");
  const now = Math.floor(Date.now() / 1000);
  const sessionId = crypto.randomUUID();
  // Claim the browser and create the session in one transaction so two accounts
  // cannot both claim an idle browser. Native device ownership does not change.
  const [, session] = await db.batch([
    db.prepare(`
      INSERT INTO mobile_devices (id, employee_id, platform, attested, last_seen_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        employee_id = excluded.employee_id,
        attested = CASE WHEN mobile_devices.employee_id = excluded.employee_id
          THEN max(mobile_devices.attested, excluded.attested) ELSE excluded.attested END,
        last_seen_at = CURRENT_TIMESTAMP
      WHERE mobile_devices.platform = excluded.platform AND (
        mobile_devices.employee_id = excluded.employee_id OR (
          excluded.platform = 'web' AND NOT EXISTS (
            SELECT 1 FROM mobile_sessions s WHERE s.device_id = mobile_devices.id
              AND s.employee_id = mobile_devices.employee_id
              AND s.revoked_at IS NULL AND s.refresh_expires_at > ?
          )
        )
      )
    `).bind(deviceId, employeeId, platform, attested ? 1 : 0, now),
    db.prepare(`
      INSERT INTO mobile_sessions (
        id, employee_id, device_id, access_token_hash, refresh_token_hash,
        expires_at, refresh_expires_at
      )
      SELECT ?, employee_id, id, ?, ?, ?, ? FROM mobile_devices
      WHERE id = ? AND employee_id = ? AND platform = ?
    `).bind(sessionId, await sha256(accessToken), await sha256(refreshToken),
      now + ACCESS_SESSION_SECONDS, now + REFRESH_SESSION_SECONDS, deviceId, employeeId, platform),
  ]);
  // D1DatabaseLike leaves batch result metadata untyped.
  const result = session as { meta?: { changes?: number } };
  if (!result.meta?.changes) return null;

  return {
    accessToken,
    expiresIn: ACCESS_SESSION_SECONDS,
    refreshExpiresIn: REFRESH_SESSION_SECONDS,
    refreshToken,
    sessionId,
  };
}

export async function findMobileSession(accessToken: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(`
      SELECT
        e.id, e.name, e.code, e.birth_date, e.outlet_id, e.fallback_shift_key,
        e.position, e.status, e.face_enrollment,
        s.id AS session_id, s.device_id, d.platform
      FROM mobile_sessions s
      JOIN employees e ON e.id = s.employee_id
      JOIN mobile_devices d ON d.id = s.device_id AND d.employee_id = s.employee_id
      WHERE s.access_token_hash = ? AND s.revoked_at IS NULL
        AND s.expires_at > ? AND e.status = 'Aktif'
    `)
    .bind(await sha256(accessToken), now)
    .first<
      EmployeeRow & {
        device_id: string;
        platform: "android" | "ios" | "web";
        session_id: string;
      }
    >();
  if (!row) return null;
  await db
    .prepare("UPDATE mobile_sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(row.session_id)
    .run();
  return {
    deviceId: row.device_id,
    employee: mapEmployee(row),
    platform: row.platform,
    sessionId: row.session_id,
  };
}

export async function rotateMobileSession(refreshToken: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(`
      SELECT id, employee_id, device_id, expires_at, refresh_expires_at, revoked_at
      FROM mobile_sessions
      WHERE refresh_token_hash = ? AND revoked_at IS NULL AND refresh_expires_at > ?
    `)
    .bind(await sha256(refreshToken), now)
    .first<MobileSessionRow>();
  if (!row) return null;

  const accessToken = randomToken("at");
  const nextRefreshToken = randomToken("rt");
  await db
    .prepare(`
      UPDATE mobile_sessions SET
        access_token_hash = ?, refresh_token_hash = ?, expires_at = ?,
        refresh_expires_at = ?, last_seen_at = CURRENT_TIMESTAMP
      WHERE id = ? AND revoked_at IS NULL
    `)
    .bind(
      await sha256(accessToken),
      await sha256(nextRefreshToken),
      now + ACCESS_SESSION_SECONDS,
      now + REFRESH_SESSION_SECONDS,
      row.id,
    )
    .run();
  return {
    accessToken,
    deviceId: row.device_id,
    expiresIn: ACCESS_SESSION_SECONDS,
    refreshExpiresIn: REFRESH_SESSION_SECONDS,
    refreshToken: nextRefreshToken,
    sessionId: row.id,
  };
}

export async function revokeMobileSession(token: string) {
  await ensureAuthSchema();
  const db = await getD1();
  const tokenHash = await sha256(token);
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(`
    WITH target AS MATERIALIZED (
      SELECT s.id, s.employee_id, s.device_id, d.platform
      FROM mobile_sessions s
      JOIN mobile_devices d ON d.id = s.device_id AND d.employee_id = s.employee_id
      WHERE s.revoked_at IS NULL AND s.refresh_expires_at > ?
        AND (s.access_token_hash = ? OR s.refresh_token_hash = ?)
    )
    UPDATE mobile_sessions AS s SET revoked_at = ?
    WHERE s.revoked_at IS NULL AND EXISTS (
      SELECT 1 FROM target t WHERE t.id = s.id OR
        (t.platform = 'web' AND t.device_id = s.device_id AND t.employee_id = s.employee_id)
    )
  `).bind(now, tokenHash, tokenHash, now).run();
}

export async function revokeEmployeeSessions(employeeId: string) {
  await ensureAuthSchema();
  const db = await getD1();
  await db
    .prepare("UPDATE mobile_sessions SET revoked_at = ? WHERE employee_id = ? AND revoked_at IS NULL")
    .bind(Math.floor(Date.now() / 1000), employeeId)
    .run();
}
