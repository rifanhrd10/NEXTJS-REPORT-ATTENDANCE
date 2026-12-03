import { appendAuditLog } from "../../../../db/audit-store";
import { findEmployeeById, listOutlets } from "../../../../db/attendance-store";
import type { ApiAttendanceRecord } from "../../../../db/attendance-store";
import {
  adminCanManageWorkforceOutlet,
  cancelWorkforceRequest,
  createWorkforceRequest,
  datedRequestOutlet,
  decideWorkforceRequest,
  getDelegatedOutletIds,
  listWorkforceRequests,
  workforceDateKeys,
} from "../../../../db/workforce-store";
import type { RequestKind, RequestStatus } from "../../../../db/workforce-store";
import { shiftKeys } from "../../../operations/shifts";
import { requireAdmin } from "../../_lib/admin-auth";
import {
  ApiProblem,
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
  requireSameOrigin,
} from "../../_lib/http";
import {
  arrayField,
  booleanField,
  dateKeyField,
  enumField,
  isoDateTimeField,
  stringField,
} from "../../_lib/validation";

const IDENTIFIER = /^[A-Za-z0-9._:-]{1,128}$/;
const KINDS = ["leave", "permission", "sick", "correction"] as const;
const STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

function defaults() {
  const end = new Date();
  const start = new Date(end.getTime() - 90 * 86_400_000);
  return { from: start.toISOString().slice(0, 10), to: new Date(end.getTime() + 275 * 86_400_000).toISOString().slice(0, 10) };
}

function correctionRecords(payload: Record<string, unknown>, employeeId: string, workDate: string) {
  const records = arrayField(payload, "records", 4).map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new ApiProblem(422, "INVALID_FIELD", "records[] harus object.");
    }
    const record = value as Record<string, unknown>;
    const time = isoDateTimeField(record, "time").toISOString();
    return {
      antiSpoofScore: 0,
      deduction: 0,
      employeeId,
      faceStatus: "Tidak berlaku untuk koreksi",
      id: `pending-correction-${index + 1}`,
      lateMinutes: 0,
      locationStatus: "Menunggu persetujuan koreksi",
      outletId: stringField(record, "outletId", { max: 64, pattern: IDENTIFIER }),
      shiftKey: enumField(record, "shiftKey", shiftKeys),
      source: "admin-adjustment" as const,
      status: "Tepat waktu",
      time,
      type: enumField(record, "type", ["Masuk", "Pulang"] as const),
      workDate,
    } satisfies ApiAttendanceRecord;
  });
  if (!records.length || new Set(records.map((record) => record.type)).size !== records.length) {
    throw new ApiProblem(422, "INVALID_CORRECTION", "Koreksi wajib memiliki record Masuk/Pulang yang unik.");
  }
  return records;
}
export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const url = new URL(request.url);
    const range = defaults();
    const from = dateKeyField(url.searchParams.get("from") ?? range.from, "from");
    const to = dateKeyField(url.searchParams.get("to") ?? range.to, "to");
    const requestedOutlet = url.searchParams.get("outletId");
    const outletId = requestedOutlet === null ? undefined : stringField({ outletId: requestedOutlet }, "outletId", { min: 1, max: 128 });
    const requestIds = url.searchParams.get("requestIds")?.split(",");
    if (requestIds && (requestIds.length > 100 || requestIds.some((value) => !IDENTIFIER.test(value)))) {
      throw new ApiProblem(422, "INVALID_FIELD", "requestIds harus berisi maksimal 100 ID permohonan yang valid.", { field: "requestIds" });
    }
    const statusValue = url.searchParams.get("status") || undefined;
    const status = statusValue
      ? enumField({ status: statusValue }, "status", STATUSES)
      : undefined;
    const accessDate = new Date().toISOString().slice(0, 10);
    let outletIds: string[] | undefined;
    if (admin.role === "Outlet Manager") {
      const outlets = await listOutlets();
      const own = outlets.filter((outlet) => outlet.id === admin.outletScope || outlet.name === admin.outletScope).map((outlet) => outlet.id);
      outletIds = [...new Set([...own, ...(await getDelegatedOutletIds(admin.id, accessDate))])];
    }
    if (outletId) outletIds = !outletIds || outletIds.includes(outletId) ? [outletId] : [];
    const requests = await listWorkforceRequests({ from, outletIds, requestIds, status: status as RequestStatus | undefined, to });
    const pendingCount = requests.filter((item) => item.status === "pending").length;
    return apiJson({ from, ok: true, pendingCount, requests, to }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request);
    const payload = await readJsonBody(request, 160 * 1024);
    const action = enumField(payload, "action", ["create", "decide", "cancel"] as const);
    if (action === "create") {
      const employeeId = stringField(payload, "employeeId", { max: 64, pattern: IDENTIFIER });
      const employee = await findEmployeeById(employeeId);
      if (!employee) throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
      const startDate = dateKeyField(stringField(payload, "startDate", { max: 10 }), "startDate");
      const endDate = dateKeyField(stringField(payload, "endDate", { max: 10 }), "endDate");
      const requestOutletId = await datedRequestOutlet(
        employee.id,
        employee.outletId,
        workforceDateKeys(startDate, endDate),
      );
      if (!(await adminCanManageWorkforceOutlet(admin, requestOutletId, new Date().toISOString().slice(0, 10)))) {
        throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Karyawan berada di luar cakupan admin atau delegasi aktif.");
      }
      const kind = enumField(payload, "kind", KINDS) as RequestKind;
      const paid = booleanField(payload, "paid", { optional: true }) ?? false;
      const records = kind === "correction" ? correctionRecords(payload, employeeId, startDate) : undefined;
      const created = await createWorkforceRequest({
        correctionRecords: records,
        createdByAdminId: admin.id,
        createdByType: "admin",
        employeeId,
        endDate,
        kind,
        paid,
        reason: stringField(payload, "reason", { min: 8, max: 1000 }),
        startDate,
      });
      await appendAuditLog({ action: "workforce.request.create", actor: { id: admin.id, role: admin.role, type: "admin" }, details: { kind }, requestId: id, targetId: created.id, targetType: "workforce_request" });
      return apiJson({ ok: true, request: created }, { requestId: id, status: 201 });
    }
    const requestIdValue = stringField(payload, "requestId", { max: 128, pattern: IDENTIFIER });
    if (action === "cancel") {
      const cancelled = await cancelWorkforceRequest({ actorAdmin: admin, requestId: requestIdValue });
      await appendAuditLog({ action: "workforce.request.cancel", actor: { id: admin.id, role: admin.role, type: "admin" }, requestId: id, targetId: cancelled.id, targetType: "workforce_request" });
      return apiJson({ ok: true, request: cancelled }, { requestId: id });
    }
    const decision = enumField(payload, "decision", ["approve", "reject"] as const);
    const decided = await decideWorkforceRequest({
      actor: admin,
      decision,
      decisionNote: stringField(payload, "decisionNote", { min: 4, max: 1000 }),
      paid: booleanField(payload, "paid", { optional: true }),
      requestId: requestIdValue,
    });
    await appendAuditLog({ action: `workforce.request.${decision}`, actor: { id: admin.id, role: admin.role, type: "admin" }, requestId: id, targetId: decided.id, targetType: "workforce_request" });
    return apiJson({ ok: true, request: decided }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
