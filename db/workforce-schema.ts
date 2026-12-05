import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { admins, employees, outlets } from "./schema";

export const workforceRequests = sqliteTable("workforce_requests", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  kind: text("kind", { enum: ["leave", "permission", "sick", "correction"] }).notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  reason: text("reason").notNull(),
  paid: integer("paid", { mode: "boolean" }).notNull().default(false),
  correctionRecordsJson: text("correction_records_json"),
  correctionSnapshotJson: text("correction_snapshot_json"),
  status: text("status", { enum: ["pending", "approved", "rejected", "cancelled"] }).notNull().default("pending"),
  createdByType: text("created_by_type", { enum: ["employee", "admin"] }).notNull(),
  createdByAdminId: text("created_by_admin_id").references(() => admins.id),
  decidedByAdminId: text("decided_by_admin_id").references(() => admins.id),
  decidedAt: text("decided_at"),
  decisionNote: text("decision_note"),
  // Historical decisions retain the original override note; new approvals do not use it.
  capacityOverrideReason: text("capacity_override_reason"),
  approvedDays: integer("approved_days").notNull().default(0),
  attachmentKey: text("attachment_key"),
  attachmentName: text("attachment_name"),
  attachmentType: text("attachment_type"),
  attachmentSize: integer("attachment_size"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("workforce_requests_employee_date_idx").on(table.employeeId, table.startDate, table.endDate),
  index("workforce_requests_outlet_status_idx").on(table.outletId, table.status, table.startDate),
]);

export const workforceAbsences = sqliteTable("workforce_absences", {
  id: text("id").primaryKey(),
  requestId: text("request_id").notNull().references(() => workforceRequests.id),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  workDate: text("work_date").notNull(),
  kind: text("kind", { enum: ["leave", "permission", "sick"] }).notNull(),
  paid: integer("paid", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("workforce_absences_employee_day_idx").on(table.employeeId, table.workDate),
  index("workforce_absences_outlet_day_idx").on(table.outletId, table.workDate),
]);

export const workforceEntitlements = sqliteTable("workforce_entitlements", {
  id: text("id").primaryKey(),
  employeeId: text("employee_id").notNull().references(() => employees.id),
  kind: text("kind", { enum: ["leave", "permission", "sick"] }).notNull(),
  grantedDays: integer("granted_days").notNull(),
  remainingDays: integer("remaining_days").notNull(),
  validFrom: text("valid_from").notNull(),
  expiresOn: text("expires_on").notNull(),
  note: text("note").notNull(),
  createdByAdminId: text("created_by_admin_id").notNull().references(() => admins.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("workforce_entitlements_employee_validity_idx").on(table.employeeId, table.kind, table.validFrom, table.expiresOn),
]);

export const workforceEntitlementUsage = sqliteTable("workforce_entitlement_usage", {
  id: text("id").primaryKey(),
  entitlementId: text("entitlement_id").notNull().references(() => workforceEntitlements.id),
  requestId: text("request_id").notNull().references(() => workforceRequests.id),
  days: integer("days").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("workforce_entitlement_usage_grant_request_idx").on(table.entitlementId, table.requestId),
  index("workforce_entitlement_usage_request_idx").on(table.requestId),
]);

// Historical table kept in the migration schema; it no longer grants approval scope.
export const workforceApproverDelegations = sqliteTable("workforce_approver_delegations", {
  id: text("id").primaryKey(),
  principalAdminId: text("principal_admin_id").notNull().references(() => admins.id),
  delegateAdminId: text("delegate_admin_id").notNull().references(() => admins.id),
  outletId: text("outlet_id").notNull().references(() => outlets.id),
  validFrom: text("valid_from").notNull(),
  validTo: text("valid_to").notNull(),
  reason: text("reason").notNull(),
  createdByAdminId: text("created_by_admin_id").notNull().references(() => admins.id),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("workforce_delegations_delegate_dates_idx").on(table.delegateAdminId, table.validFrom, table.validTo),
  uniqueIndex("workforce_delegations_unique_idx").on(table.principalAdminId, table.delegateAdminId, table.outletId, table.validFrom, table.validTo),
]);

export const workforceDecisionClaims = sqliteTable("workforce_decision_claims", {
  requestId: text("request_id").primaryKey().references(() => workforceRequests.id),
  actorAdminId: text("actor_admin_id").notNull().references(() => admins.id),
  sourceToken: text("source_token"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
