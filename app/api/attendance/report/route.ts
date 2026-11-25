import { listAdminMasterData, listAttendanceRecords } from "../../../../db/attendance-store";
import { listApprovedAbsences } from "../../../../db/workforce-store";
import { isAttendanceReportMonth } from "../../../admin-session";
import { attendanceMonthBounds, type BulkAttendanceReport } from "../../../operations/attendance-report-model";
import { dateInZone } from "../../../operations/time";
import { requireAdmin } from "../../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, requestId } from "../../_lib/http";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const params = new URL(request.url).searchParams;
    const month = params.get("month");
    if (!isAttendanceReportMonth(month) || month > dateInZone(new Date(), "Asia/Jakarta").slice(0, 7)) {
      throw new ApiProblem(422, "INVALID_REPORT_MONTH", "Pilih bulan laporan yang valid.");
    }
    const { from, to } = attendanceMonthBounds(month);
    const includeArchive = params.get("includeArchive") === "1";
    const requestedOutletId = params.get("outletId")?.trim();
    const master = await listAdminMasterData();
    const adminOutlet = admin.role === "Outlet Manager"
      ? master.outlets.find((outlet) => outlet.id === admin.outletScope) ?? master.outlets.find((outlet) => outlet.name === admin.outletScope)
      : undefined;
    if (admin.role === "Outlet Manager" && (!adminOutlet || (requestedOutletId && requestedOutletId !== adminOutlet.id))) {
      throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Outlet berada di luar cakupan admin.");
    }
    const scope = requestedOutletId
      ? master.outlets.find((outlet) => outlet.id === requestedOutletId && outlet.status === "Aktif")
      : adminOutlet;
    if (requestedOutletId && !scope) {
      throw new ApiProblem(422, "OUTLET_UNAVAILABLE", "Pilih outlet yang aktif.");
    }
    const outletId = scope?.id;
    const employees = master.employees
      .filter((employee) => (!outletId || employee.outletId === outletId) && (includeArchive || employee.status === "Aktif"))
      .map(({ id, name, code, position, status, outletId }) => ({ id, name, code, position, status, outletId }));
    const employeeIds = new Set(employees.map((employee) => employee.id));
    const [records, absences] = employees.length ? await Promise.all([
      listAttendanceRecords({ fromWorkDate: from, toWorkDate: to, outletId, limit: null }),
      listApprovedAbsences(from, to, outletId ? [outletId] : undefined),
    ]) : [[], []];

    const report: BulkAttendanceReport = {
      employees,
      outlet: scope ? { id: scope.id, name: scope.name } : null,
      outlets: (scope ? [scope] : master.outlets).map(({ id, name, shifts, timezone }) => ({ id, name, shifts, timezone })),
      records: records.filter((record) => employeeIds.has(record.employeeId)).map(({
        employeeId, outletId, workDate, time, type, status, shiftKey, shiftStart, shiftEnd, lateMinutes, attendanceNote, faceStatus,
      }) => ({ employeeId, outletId, workDate, time, type, status, shiftKey, shiftStart, shiftEnd, lateMinutes, attendanceNote, faceStatus })),
      absences: absences.filter((absence) => employeeIds.has(absence.employeeId))
        .map(({ employeeId, outletId, workDate, kind }) => ({ employeeId, outletId, workDate, kind })),
    };
    return apiJson({ ok: true, ...report }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
