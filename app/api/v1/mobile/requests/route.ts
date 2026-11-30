import { appendAuditLog } from "../../../../../db/audit-store";
import type { ApiAttendanceRecord } from "../../../../../db/attendance-store";
import {
  cancelWorkforceRequest,
  createWorkforceRequest,
  listEmployeeCorrectionOptions,
  listWorkforceBalances,
  listWorkforceRequests,
} from "../../../../../db/workforce-store";
import type { RequestKind, RequestStatus } from "../../../../../db/workforce-store";
import { shiftKeys } from "../../../../operations/shifts";
import {
  ApiProblem,
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
  requireSameOrigin,
} from "../../../_lib/http";
import { bearerToken, requireMobileSession } from "../../../_lib/mobile-auth";
import { arrayField, dateKeyField, enumField, isoDateTimeField, stringField } from "../../../_lib/validation";

const IDENTIFIER = /^[A-Za-z0-9._:-]{1,128}$/;
const STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

function defaults() {
  const end = new Date();
  const start = new Date(end.getTime() - 180 * 86_400_000);
  return { from: start.toISOString().slice(0, 10), to: new Date(end.getTime() + 185 * 86_400_000).toISOString().slice(0, 10) };
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const url = new URL(request.url);
    const range = defaults();
    const from = dateKeyField(url.searchParams.get("from") ?? range.from, "from");
    const to = dateKeyField(url.searchParams.get("to") ?? range.to, "to");
    const rawStatus = url.searchParams.get("status") || undefined;
    const status = rawStatus ? enumField({ status: rawStatus }, "status", STATUSES) : undefined;
    const today = new Date().toISOString().slice(0, 10);
    const [requests, balances, correctionOptions] = await Promise.all([
      listWorkforceRequests({ employeeId: principal.employee.id, from, status: status as RequestStatus | undefined, to }),
      listWorkforceBalances(principal.employee.id, today),
      listEmployeeCorrectionOptions(principal.employee.id, from, to),
    ]);
    return apiJson({ balances, correctionOptions, from, ok: true, pendingCount: requests.filter((item) => item.status === "pending").length, requests, to }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    if (!bearerToken(request)) requireSameOrigin(request);
    const principal = await requireMobileSession(request);
    const payload = await readJsonBody(request, 32 * 1024);
    const action = enumField(payload, "action", ["create", "cancel"] as const);
    if (action === "cancel") {
      const cancelled = await cancelWorkforceRequest({
        employeeId: principal.employee.id,
        requestId: stringField(payload, "requestId", { max: 128, pattern: IDENTIFIER }),
      });
      await appendAuditLog({ action: "workforce.request.cancel", actor: { id: principal.employee.id, role: "employee", type: "employee" }, requestId: id, targetId: cancelled.id, targetType: "workforce_request" });
      return apiJson({ ok: true, request: cancelled }, { requestId: id });
    }
    const kind = enumField(payload, "kind", ["leave", "permission", "sick", "correction"] as const) as RequestKind;
    const startDate = dateKeyField(stringField(payload, "startDate", { max: 10 }), "startDate");
    const endDate = dateKeyField(stringField(payload, "endDate", { max: 10 }), "endDate");
    let correctionRecords: ApiAttendanceRecord[] | undefined;
    if (kind === "correction") {
      correctionRecords = arrayField(payload, "records", 2).map((value, index) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          throw new ApiProblem(422, "INVALID_FIELD", "records[] harus object.");
        }
        const record = value as Record<string, unknown>;
        return {
          antiSpoofScore: 0,
          deduction: 0,
          employeeId: principal.employee.id,
          faceStatus: "Tidak berlaku untuk koreksi",
          id: `pending-correction-${index + 1}`,
          lateMinutes: 0,
          locationStatus: "Menunggu persetujuan koreksi",
          outletId: stringField(record, "outletId", { max: 64, pattern: IDENTIFIER }),
          shiftKey: enumField(record, "shiftKey", shiftKeys),
          source: "admin-adjustment",
          status: "Tepat waktu",
          time: isoDateTimeField(record, "time").toISOString(),
          type: enumField(record, "type", ["Masuk", "Pulang"] as const),
          workDate: startDate,
        };
      });
      if (!correctionRecords.length || new Set(correctionRecords.map((record) => record.type)).size !== correctionRecords.length) {
        throw new ApiProblem(422, "INVALID_CORRECTION", "Koreksi wajib memiliki Masuk/Pulang yang unik.");
      }
    }
    const created = await createWorkforceRequest({
      correctionRecords,
      createdByType: "employee",
      employeeId: principal.employee.id,
      endDate,
      kind,
      paid: false,
      reason: stringField(payload, "reason", { min: 8, max: 1000 }),
      startDate,
    });
    await appendAuditLog({ action: "workforce.request.create", actor: { id: principal.employee.id, role: "employee", type: "employee" }, details: { kind }, requestId: id, targetId: created.id, targetType: "workforce_request" });
    return apiJson({ ok: true, request: created }, { requestId: id, status: 201 });
  } catch (error) {
    if (error instanceof ApiProblem) return handleApiError(error, id);
    return handleApiError(error, id);
  }
}
