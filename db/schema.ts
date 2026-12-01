import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const regions = sqliteTable("regions", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  dailyBaseSalary: integer("daily_base_salary").notNull().default(125000),
  status: text("status", { enum: ["Aktif", "Nonaktif"] }).notNull().default("Aktif"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const positions = sqliteTable("positions", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  status: text("status", { enum: ["Aktif", "Nonaktif"] }).notNull().default("Aktif"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const penaltyRules = sqliteTable("penalty_rules", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  fromMinute: integer("from_minute").notNull().default(0),
  toMinute: integer("to_minute").notNull().default(0),
  deduction: integer("deduction").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const outlets = sqliteTable("outlets", {
  id: text("id").primaryKey(),
  regionId: text("region_id")
    .notNull()
    .default("region-1")
    .references(() => regions.id),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  latitude: text("latitude").notNull(),
  longitude: text("longitude").notNull(),
  radius: integer("radius").notNull().default(120),
  timezone: text("timezone").notNull().default("Asia/Jakarta"),
  status: text("status", { enum: ["Aktif", "Nonaktif"] }).notNull().default("Aktif"),
  shift1Name: text("shift_1_name").notNull().default("Pagi"),
  shift1Start: text("shift_1_start").notNull().default("08:00"),
  shift1End: text("shift_1_end").notNull().default("16:00"),
  shift2Name: text("shift_2_name").notNull().default("Sore"),
  shift2Start: text("shift_2_start").notNull().default("14:00"),
  shift2End: text("shift_2_end").notNull().default("22:00"),
  shiftDetectionWindowMinutes: integer("shift_detection_window_minutes")
    .notNull()
    .default(180),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const employees = sqliteTable("employees", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  code: text("code").notNull().unique(),
  birthDate: text("birth_date").notNull(),
  outletId: text("outlet_id")
    .notNull()
    .references(() => outlets.id),
  fallbackShiftKey: text("fallback_shift_key", { enum: ["shift1", "shift2"] }),
  position: text("position").notNull().default("Karyawan"),
  status: text("status", { enum: ["Aktif", "Nonaktif"] })
    .notNull()
    .default("Aktif"),
  // Legacy metadata; attendance no longer uses face enrollment.
  faceEnrollment: text("face_enrollment", { enum: ["Terdaftar", "Belum"] })
    .notNull()
    .default("Belum"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const admins = sqliteTable("admins", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  username: text("username").notNull().default("").unique(),
  role: text("role", { enum: ["Super Admin", "HR Admin", "Outlet Manager"] })
    .notNull()
    .default("HR Admin"),
  outletScope: text("outlet_scope").notNull().default("all"),
  status: text("status", { enum: ["Aktif", "Nonaktif"] })
    .notNull()
    .default("Aktif"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const attendanceRecords = sqliteTable("attendance_records", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id")
    .notNull()
    .references(() => employees.id),
  outletId: text("outlet_id")
    .notNull()
    .references(() => outlets.id),
  shiftKey: text("shift_key", { enum: ["shift1", "shift2", "shiftFull"] }).notNull(),
  type: text("type", { enum: ["Masuk", "Pulang", "Izin", "Cuti"] }).notNull(),
  time: text("time").notNull(),
  workDate: text("work_date").notNull(),
  lateMinutes: integer("late_minutes").notNull().default(0),
  deduction: integer("deduction").notNull().default(0),
  status: text("status").notNull().default("Tepat waktu"),
  faceStatus: text("face_status").notNull().default("Bukti wajah tersimpan"),
  locationStatus: text("location_status").notNull().default("Lokasi valid"),
  biometricStatus: text("biometric_status", {
    enum: ["not-required", "pending", "rejected", "verified"],
  }),
  capturedAt: text("captured_at"),
  clientEventId: text("client_event_id"),
  deviceId: text("device_id"),
  evidenceKey: text("evidence_key"),
  antiSpoofScore: integer("anti_spoof_score").notNull().default(0),
  facePhoto: text("face_photo"),
  dailyBaseSalary: integer("daily_base_salary"),
  regionId: text("region_id"),
  regionName: text("region_name"),
  shiftStart: text("shift_start"),
  shiftEnd: text("shift_end"),
  attendanceNote: text("attendance_note"),
  latitude: real("latitude"),
  longitude: real("longitude"),
  accuracy: real("accuracy"),
  distance: real("distance"),
  outletLatitude: real("outlet_latitude"),
  outletLongitude: real("outlet_longitude"),
  receivedAt: text("received_at"),
  source: text("source", { enum: ["admin-adjustment", "legacy", "mobile"] })
    .notNull()
    .default("legacy"),
  deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("attendance_employee_date_idx").on(
    table.employeeId,
    table.workDate,
    table.type,
    table.deleted,
  ),
  index("attendance_outlet_date_idx").on(
    table.outletId,
    table.workDate,
    table.deleted,
  ),
  uniqueIndex("attendance_mobile_event_idx")
    .on(table.clientEventId)
    .where(sql`${table.clientEventId} IS NOT NULL`),
  uniqueIndex("attendance_mobile_day_type_idx")
    .on(table.employeeId, table.workDate, table.type)
    .where(sql`${table.source} = 'mobile' AND ${table.deleted} = 0`),
]);

export const attendanceAdjustments = sqliteTable("attendance_adjustments", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  workDate: text("work_date").notNull(),
  recordsJson: text("records_json").notNull(),
  reason: text("reason").notNull(),
  actorAdminId: text("actor_admin_id").notNull().references(() => admins.id),
  requestId: text("request_id").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("attendance_adjustment_day_idx").on(
    table.employeeId,
    table.workDate,
    table.createdAt,
  ),
]);

export const adminCredentials = sqliteTable("admin_credentials", {
  adminId: text("admin_id").primaryKey().references(() => admins.id),
  passwordHash: text("password_hash").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const employeeCredentials = sqliteTable("employee_credentials", {
  employeeId: text("employee_id").primaryKey().references(() => employees.id),
  pinHash: text("pin_hash").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const adminSessions = sqliteTable("admin_sessions", {
  id: text("id").primaryKey(),
  adminId: text("admin_id").notNull().references(() => admins.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
  revokedAt: integer("revoked_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  lastSeenAt: text("last_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("admin_sessions_admin_idx").on(table.adminId, table.revokedAt, table.expiresAt),
]);

export const mobileDevices = sqliteTable("mobile_devices", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  platform: text("platform", { enum: ["android", "ios", "web"] }).notNull(),
  attested: integer("attested", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  lastSeenAt: text("last_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("mobile_devices_employee_idx").on(table.employeeId, table.lastSeenAt),
]);

export const mobileSessions = sqliteTable("mobile_sessions", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  deviceId: text("device_id").notNull().references(() => mobileDevices.id),
  accessTokenHash: text("access_token_hash").notNull().unique(),
  refreshTokenHash: text("refresh_token_hash").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
  refreshExpiresAt: integer("refresh_expires_at").notNull(),
  revokedAt: integer("revoked_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  lastSeenAt: text("last_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("mobile_sessions_employee_idx").on(
    table.employeeId,
    table.revokedAt,
    table.refreshExpiresAt,
  ),
]);

export const authRateLimits = sqliteTable("auth_rate_limits", {
  key: text("key").primaryKey(),
  attempts: integer("attempts").notNull(),
  windowStartedAt: integer("window_started_at").notNull(),
  blockedUntil: integer("blocked_until").notNull().default(0),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const auditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  actorType: text("actor_type", { enum: ["admin", "employee", "system"] }).notNull(),
  actorId: text("actor_id").notNull(),
  actorRole: text("actor_role").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id"),
  requestId: text("request_id").notNull(),
  detailsJson: text("details_json").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("audit_logs_actor_idx").on(table.actorType, table.actorId, table.createdAt),
  index("audit_logs_target_idx").on(table.targetType, table.targetId, table.createdAt),
]);
