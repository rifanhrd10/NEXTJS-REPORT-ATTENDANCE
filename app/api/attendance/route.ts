import { appendAuditLog } from "../../../db/audit-store";
import {
  findEmployeeById,
  findOutletById,
  listAttendanceRecords,
  saveAttendanceAdjustment,
} from "../../../db/attendance-store";
import type { ApiAttendanceRecord } from "../../../db/attendance-store";
import {
  adminCanAccessOutlet,
  requireAdmin,
} from "../_lib/admin-auth";
import {
  ApiProblem,
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
  requireSameOrigin,
} from "../_lib/http";
import {
  arrayField,
  dateKeyField,
  enumField,
  isoDateTimeField,
  numberField,
  stringField,
} from "../_lib/validation";

const IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function defaultDateRange() {
  const end = new Date();
  const start = new Date(end.getTime() - 31 * 86_400_000);
  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
  };
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const url = new URL(request.url);
    const defaults = defaultDateRange();
    const from = dateKeyField(url.searchParams.get("from") ?? defaults.from, "from");
    const to = dateKeyField(url.searchParams.get("to") ?? defaults.to, "to");
    if (from > to || Date.parse(to) - Date.parse(from) > 366 * 86_400_000) {
      throw new ApiProblem(
        422,
        "INVALID_DATE_RANGE",
        "Rentang tanggal harus berurutan dan maksimal 366 hari.",
      );
    }
    const requestedOutlet = url.searchParams.get("outletId")?.trim() || undefined;
    const requestedEmployee = url.searchParams.get("employeeId")?.trim() || undefined;
    if (requestedOutlet && !IDENTIFIER_PATTERN.test(requestedOutlet)) {
      throw new ApiProblem(422, "INVALID_FIELD", "outletId tidak valid.", { field: "outletId" });
    }
    if (requestedEmployee && !IDENTIFIER_PATTERN.test(requestedEmployee)) {
      throw new ApiProblem(422, "INVALID_FIELD", "employeeId tidak valid.", { field: "employeeId" });
    }
    const outletId = admin.role === "Outlet Manager" && admin.outletScope !== "Semua outlet"
      ? admin.outletScope
      : requestedOutlet;
    if (
      requestedOutlet &&
      outletId !== requestedOutlet
    ) {
      throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Outlet berada di luar cakupan admin.");
    }
    const records = await listAttendanceRecords({
      employeeId: requestedEmployee,
      fromWorkDate: from,
      limit: 10_000,
      outletId,
      toWorkDate: to,
    });
    return apiJson({ from, ok: true, records, to }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, [
      "Super Admin",
      "HR Admin",
      "Outlet Manager",
    ]);
    const payload = await readJsonBody(request, 128 * 1024);
    const employeeId = stringField(payload, "employeeId", {
      max: 64,
      pattern: IDENTIFIER_PATTERN,
    });
    const workDate = dateKeyField(stringField(payload, "workDate", { max: 10 }), "workDate");
    const reason = stringField(payload, "reason", { max: 500, min: 8 });
    const employee = await findEmployeeById(employeeId);
    if (!employee) {
      throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
    }
    if (!adminCanAccessOutlet(admin, employee.outletId)) {
      throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Karyawan berada di luar cakupan admin.");
    }

    const records = await Promise.all(
      arrayField(payload, "records", 4).map(async (value, index) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          throw new ApiProblem(422, "INVALID_FIELD", "records[] harus berupa object.");
        }
        const record = value as Record<string, unknown>;
        const outletId = stringField(record, "outletId", {
          max: 64,
          pattern: IDENTIFIER_PATTERN,
        });
        const outlet = await findOutletById(outletId);
        if (!outlet) {
          throw new ApiProblem(404, "OUTLET_NOT_FOUND", "Outlet tidak ditemukan.");
        }
        if (!adminCanAccessOutlet(admin, outletId)) {
          throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Outlet berada di luar cakupan admin.");
        }
        const type = enumField(record, "type", ["Masuk", "Pulang", "Izin", "Cuti"] as const);
        const time = isoDateTimeField(record, "time").toISOString();
        const lateMinutes = numberField(record, "lateMinutes", { max: 1440, min: 0 });
        return {
          accuracy: undefined,
          antiSpoofScore: 0,
          attendanceNote: stringField(record, "attendanceNote", {
            max: 500,
            optional: true,
          }),
          dailyBaseSalary: numberField(record, "dailyBaseSalary", {
            max: 100_000_000,
            min: 0,
            optional: true,
          }),
          deduction: numberField(record, "deduction", {
            max: 100_000_000,
            min: 0,
          }),
          distance: undefined,
          employeeId,
          faceStatus: "Tidak berlaku untuk penyesuaian admin",
          id: `pending-adjustment-${index + 1}`,
          lateMinutes,
          latitude: undefined,
          locationStatus: "Penyesuaian oleh admin",
          longitude: undefined,
          outletId,
          shiftKey: enumField(record, "shiftKey", ["shift1", "shift2"] as const),
          source: "admin-adjustment",
          status: enumField(record, "status", ["Tepat waktu", "Terlambat", "Ditolak"] as const),
          time,
          type,
          workDate,
        } satisfies ApiAttendanceRecord;
      }),
    );
    if (records.length === 0 || new Set(records.map((record) => record.type)).size !== records.length) {
      throw new ApiProblem(
        422,
        "INVALID_ADJUSTMENT",
        "Penyesuaian harus berisi record unik berdasarkan jenis absensi.",
      );
    }
    const adjustment = await saveAttendanceAdjustment({
      actorAdminId: admin.id,
      employeeId,
      reason,
      records,
      requestId: id,
      workDate,
    });
    await appendAuditLog({
      action: "attendance.adjust",
      actor: { id: admin.id, role: admin.role, type: "admin" },
      details: { reason, recordTypes: records.map((record) => record.type), workDate },
      requestId: id,
      targetId: adjustment.adjustmentId,
      targetType: "attendance-adjustment",
    });
    return apiJson(
      { adjustmentId: adjustment.adjustmentId, ok: true, records: adjustment.records },
      { requestId: id },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
