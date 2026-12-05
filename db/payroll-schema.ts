import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { admins, employees, outlets } from "./schema";

export const payrollRates = sqliteTable("payroll_rates", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  regularDailyRate: integer("regular_daily_rate"),
  overtimeHourlyRate: integer("overtime_hourly_rate").notNull(),
  lateGraceMinutes: integer("late_grace_minutes").notNull().default(10),
  lateDeduction: integer("late_deduction").notNull().default(10000),
  forfeitAfterMinutes: integer("forfeit_after_minutes").default(20),
  currency: text("currency").notNull().default("IDR"),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to"),
  createdByAdminId: text("created_by_admin_id").notNull().references(() => admins.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("payroll_rates_lookup_idx").on(table.employeeId, table.effectiveFrom, table.effectiveTo),
]);

export const payrollMonthlyRates = sqliteTable("payroll_monthly_rates", {
  rateId: text("rate_id").primaryKey().notNull().references(() => payrollRates.id),
  monthlyBaseSalary: integer("monthly_base_salary").notNull(),
  payrollOutletId: text("payroll_outlet_id").notNull().references(() => outlets.id),
});

export const payrollMealRates = sqliteTable("payroll_meal_rates", {
  rateId: text("rate_id").primaryKey().notNull().references(() => payrollMonthlyRates.rateId, { onDelete: "cascade" }),
  dailyAmount: integer("daily_amount").notNull(),
});

export const payrollBulkMealRates = sqliteTable("payroll_bulk_meal_rates", {
  employeeId: text("employee_id").notNull().references(() => employees.id),
  effectiveFrom: text("effective_from").notNull(),
  dailyAmount: integer("daily_amount").notNull(),
  revision: text("revision").notNull(),
}, (table) => [primaryKey({ columns: [table.employeeId, table.effectiveFrom] })]);

export const payrollAttendancePolicies = sqliteTable("payroll_attendance_policies", {
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  effectiveFrom: text("effective_from").notNull(),
  monthlyBaseSalary: integer("monthly_base_salary").notNull(),
  ratesJson: text("rates_json").notNull(),
  revision: text("revision").notNull(),
}, (table) => [
  uniqueIndex("payroll_attendance_policy_date_idx").on(table.outletId, table.effectiveFrom),
]);

export const overtimeRequests = sqliteTable("overtime_requests", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  workDate: text("work_date").notNull(),
  requestedStart: text("requested_start").notNull(),
  requestedEnd: text("requested_end").notNull(),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected", "cancelled"] }).notNull().default("pending"),
  approvedStart: text("approved_start"),
  approvedEnd: text("approved_end"),
  decisionReason: text("decision_reason"),
  decidedByAdminId: text("decided_by_admin_id").references(() => admins.id),
  decidedAt: text("decided_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("overtime_requests_employee_day_idx").on(table.employeeId, table.workDate, table.status),
  index("overtime_requests_outlet_day_idx").on(table.outletId, table.workDate, table.status),
]);

// Historical rows only; attendance and payroll no longer consume this table.
export const employeeBreaks = sqliteTable("employee_breaks", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  workDate: text("work_date").notNull(),
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("employee_breaks_employee_day_idx").on(table.employeeId, table.workDate, table.startedAt),
  uniqueIndex("employee_breaks_one_open_idx").on(table.employeeId).where(sql`${table.endedAt} IS NULL`),
]);

export const payrollPeriods = sqliteTable("payroll_periods", {
  id: text("id").primaryKey(),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  dateFrom: text("date_from").notNull(),
  dateTo: text("date_to").notNull(),
  status: text("status", { enum: ["preview", "locked"] }).notNull().default("preview"),
  createdByAdminId: text("created_by_admin_id").notNull().references(() => admins.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  lockedByAdminId: text("locked_by_admin_id").references(() => admins.id),
  lockedAt: text("locked_at"),
  expectedLockDays: integer("expected_lock_days").notNull().default(0),
}, (table) => [
  index("payroll_periods_outlet_range_idx").on(table.outletId, table.dateFrom, table.dateTo, table.status),
]);

export const payrollAdditions = sqliteTable("payroll_additions", {
  id: text("id").primaryKey(),
  periodId: text("period_id").notNull().references(() => payrollPeriods.id),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  label: text("label").notNull(),
  amount: integer("amount").notNull(),
}, (table) => [index("payroll_additions_period_idx").on(table.periodId)]);

export const payrollPeriodDays = sqliteTable("payroll_period_days", {
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  workDate: text("work_date").notNull(),
  periodId: text("period_id").notNull().references(() => payrollPeriods.id),
}, (table) => [
  uniqueIndex("payroll_period_days_outlet_day_idx").on(table.outletId, table.workDate),
  index("payroll_period_days_period_idx").on(table.periodId),
]);

export const payrollSlips = sqliteTable("payroll_slips", {
  id: text("id").primaryKey(),
  periodId: text("period_id").notNull().references(() => payrollPeriods.id),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  snapshotJson: text("snapshot_json").notNull(),
  regularAmount: integer("regular_amount").notNull(),
  overtimeAmount: integer("overtime_amount").notNull(),
  deductionsAmount: integer("deductions_amount").notNull(),
  originalNetAmount: integer("original_net_amount").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("payroll_slips_period_employee_idx").on(table.periodId, table.employeeId),
  index("payroll_slips_employee_idx").on(table.employeeId, table.createdAt),
]);

export const payrollEmployeeLockDays = sqliteTable("payroll_employee_lock_days", {
  employeeId: text("employee_id").notNull().references(() => employees.id),
  workDate: text("work_date").notNull(),
  periodId: text("period_id").notNull().references(() => payrollPeriods.id),
  slipId: text("slip_id").notNull().references(() => payrollSlips.id),
}, (table) => [
  uniqueIndex("payroll_employee_lock_days_unique_idx").on(table.employeeId, table.workDate),
  index("payroll_employee_lock_days_period_idx").on(table.periodId),
]);
export const payrollAdjustments = sqliteTable("payroll_adjustments", {
  id: text("id").primaryKey(),

  slipId: text("slip_id").notNull().references(() => payrollSlips.id),
  amount: integer("amount").notNull(),
  reason: text("reason").notNull(),
  createdByAdminId: text("created_by_admin_id").notNull().references(() => admins.id),
  requestId: text("request_id").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("payroll_adjustments_slip_idx").on(table.slipId, table.createdAt)]);
