import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
  status: text("status", { enum: ["Aktif", "Cuti", "Nonaktif"] })
    .notNull()
    .default("Aktif"),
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

export const penaltyRules = sqliteTable("penalty_rules", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  fromMinute: integer("from_minute").notNull().default(0),
  toMinute: integer("to_minute").notNull().default(0),
  deduction: integer("deduction").notNull().default(0),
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
  shiftKey: text("shift_key", { enum: ["shift1", "shift2"] }).notNull(),
  type: text("type", { enum: ["Masuk", "Pulang"] }).notNull(),
  time: text("time").notNull(),
  workDate: text("work_date").notNull(),
  lateMinutes: integer("late_minutes").notNull().default(0),
  deduction: integer("deduction").notNull().default(0),
  status: text("status").notNull().default("Tepat waktu"),
  faceStatus: text("face_status").notNull().default("Wajah valid"),
  locationStatus: text("location_status").notNull().default("Lokasi valid"),
  antiSpoofScore: integer("anti_spoof_score").notNull().default(95),
  facePhoto: text("face_photo"),
  latitude: real("latitude"),
  longitude: real("longitude"),
  accuracy: real("accuracy"),
  distance: real("distance"),
  outletLatitude: real("outlet_latitude"),
  outletLongitude: real("outlet_longitude"),
  deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
