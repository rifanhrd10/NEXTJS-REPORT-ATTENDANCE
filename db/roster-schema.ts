import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { admins, employees, outlets } from "./schema";

export const rosterAssignments = sqliteTable("roster_assignments", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  workDate: text("work_date").notNull(),
  shiftKey: text("shift_key", { enum: ["shift1", "shift2", "shiftFull"] }).notNull(),
  kind: text("kind", { enum: ["work", "off"] }).notNull().default("work"),
  start: text("start").notNull(),
  end: text("end").notNull(),
  startAt: integer("start_at").notNull(),
  endAt: integer("end_at").notNull(),
  reason: text("reason").notNull(),
  actorAdminId: text("actor_admin_id").notNull().references(() => admins.id),
  version: integer("version").notNull().default(1),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("roster_employee_date_uidx").on(table.employeeId, table.workDate),
  index("roster_outlet_date_idx").on(table.outletId, table.workDate, table.shiftKey),
]);

// Retained for existing databases; the application no longer reads or writes these rules.
export const staffingRequirements = sqliteTable("staffing_requirements", {
  id: text("id").primaryKey(),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  shiftKey: text("shift_key", { enum: ["shift1", "shift2"] }).notNull(),
  position: text("position").notNull().default("*"),
  minimum: integer("minimum").notNull(),
  createdByAdminId: text("created_by_admin_id").notNull().references(() => admins.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("staffing_requirement_scope_uidx").on(table.outletId, table.shiftKey, table.position),
]);

// Archived records only. Keep the schema export so generated migrations preserve this table.
export const shiftSwapRequests = sqliteTable("shift_swap_requests", {
  id: text("id").primaryKey(),
  requesterEmployeeId: text("requester_employee_id").notNull().references(() => employees.id),
  counterpartEmployeeId: text("counterpart_employee_id").notNull().references(() => employees.id),
  requesterAssignmentId: text("requester_assignment_id").notNull(),
  counterpartAssignmentId: text("counterpart_assignment_id").notNull(),
  requesterAssignmentVersion: integer("requester_assignment_version").notNull(),
  counterpartAssignmentVersion: integer("counterpart_assignment_version").notNull(),
  status: text("status", { enum: ["pending_counterpart", "accepted", "approved", "rejected", "cancelled"] }).notNull(),
  reason: text("reason").notNull(),
  decidedByAdminId: text("decided_by_admin_id").references(() => admins.id),
  adminNote: text("admin_note"),
  counterpartRespondedAt: text("counterpart_responded_at"),
  decidedAt: text("decided_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("swap_requester_status_idx").on(table.requesterEmployeeId, table.status, table.createdAt),
  index("swap_counterpart_status_idx").on(table.counterpartEmployeeId, table.status, table.createdAt),
]);

export const rosterChangeHistory = sqliteTable("roster_change_history", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id"),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  workDate: text("work_date").notNull(),
  action: text("action", { enum: ["created", "updated", "deleted", "swap"] }).notNull(),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
  reason: text("reason").notNull(),
  actorType: text("actor_type", { enum: ["admin", "employee"] }).notNull(),
  actorId: text("actor_id").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("roster_history_employee_date_idx").on(table.employeeId, table.workDate, table.createdAt),
]);
