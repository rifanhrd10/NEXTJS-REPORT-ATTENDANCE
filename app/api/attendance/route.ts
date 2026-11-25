import { listAttendanceRecords } from "../../../db/attendance-store";
import { listApprovedAbsences } from "../../../db/workforce-store";
import { requireAdmin } from "../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, requestId } from "../_lib/http";
import { dateKeyField } from "../_lib/validation";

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
    const [records, absences] = await Promise.all([
      listAttendanceRecords({ employeeId: requestedEmployee, fromWorkDate: from, limit: 10_000, outletId, toWorkDate: to }),
      requestedEmployee && url.searchParams.get("includeAbsences") === "1"
        ? listApprovedAbsences(from, to, outletId ? [outletId] : undefined, requestedEmployee)
        : undefined,
    ]);
    return apiJson({ from, ok: true, records, to, ...(absences && { absences }) }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

