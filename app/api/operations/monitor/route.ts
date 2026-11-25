import { listAdminMasterData, listAttendanceRecords } from "../../../../db/attendance-store";
import { listRosterAssignments } from "../../../../db/roster-store";
import { listApprovedAbsences } from "../../../../db/workforce-store";
import { getD1 } from "../../../../db/runtime";
import { buildMonitorRows } from "../../../operations/monitor-model";
import { requireAdmin } from "../../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, requestId } from "../../_lib/http";
import { dateKeyField } from "../../_lib/validation";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const url = new URL(request.url);
    const from = dateKeyField(url.searchParams.get("from") ?? "", "from");
    const to = dateKeyField(url.searchParams.get("to") ?? "", "to");
    if (from > to || Date.parse(to) - Date.parse(from) > 62 * 86400000) {
      throw new ApiProblem(422, "INVALID_DATE_RANGE", "Monitoring maksimal 63 hari berurutan.");
    }
    const master = await listAdminMasterData();
    const outlets = master.outlets.filter((outlet) => admin.role !== "Outlet Manager" || outlet.id === admin.outletScope || outlet.name === admin.outletScope);
    const allowed = new Set(outlets.map((outlet) => outlet.id));
    const requestedOutlet = url.searchParams.get("outletId");
    if (requestedOutlet && !allowed.has(requestedOutlet)) throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Outlet di luar cakupan admin.");
    const selected = requestedOutlet ? new Set([requestedOutlet]) : allowed;
    const [allAssignments, allAbsences] = await Promise.all([listRosterAssignments(from, to), listApprovedAbsences(from, to)]);
    const assignments = allAssignments.filter((row) => selected.has(row.outletId));
    const absences = allAbsences.filter((row) => selected.has(row.outletId));
    const requestedEmployee = url.searchParams.get("employeeId");
    const employeeIds = new Set(master.employees.filter((employee) => allowed.has(employee.outletId)).map((employee) => employee.id));
    for (const assignment of allAssignments) if (allowed.has(assignment.outletId)) employeeIds.add(assignment.employeeId);
    if (requestedEmployee && !employeeIds.has(requestedEmployee)) throw new ApiProblem(403, "EMPLOYEE_FORBIDDEN", "Karyawan di luar cakupan admin.");
    const database = await getD1();
    const adjustmentCount = await database.prepare(`SELECT COUNT(*) AS total FROM attendance_adjustments WHERE work_date BETWEEN ? AND ?${requestedEmployee ? " AND employee_id = ?" : ""}`)
      .bind(from, to, ...(requestedEmployee ? [requestedEmployee] : [])).first<{total: number}>();
    if ((adjustmentCount?.total ?? 0) >= 5000) throw new ApiProblem(422, "MONITOR_RANGE_TOO_LARGE", "Persempit rentang atau pilih karyawan agar semua koreksi tercakup.");
    const records = (await Promise.all([...selected].map(async (outletId) => {
      // The legacy store caps reads. Fail explicitly rather than show a falsely complete calendar.
      const count = await database.prepare(`SELECT COUNT(*) AS total FROM attendance_records WHERE outlet_id = ? AND work_date BETWEEN ? AND ? AND deleted = 0${requestedEmployee ? " AND employee_id = ?" : ""}`)
        .bind(outletId, from, to, ...(requestedEmployee ? [requestedEmployee] : [])).first<{total: number}>();
      if ((count?.total ?? 0) >= 10000) throw new ApiProblem(422, "MONITOR_RANGE_TOO_LARGE", "Persempit rentang atau pilih karyawan untuk menampilkan semua data.");
      return listAttendanceRecords({outletId, employeeId: requestedEmployee ?? undefined, fromWorkDate: from, toWorkDate: to, limit: 10000});
    }))).flat();
    for (const record of records) employeeIds.add(record.employeeId);
    const employees = master.employees.filter((employee) => employeeIds.has(employee.id));
    const generatedAt = new Date().toISOString();
    const rows = buildMonitorRows({employees, outlets, assignments, absences, records, now: Date.parse(generatedAt)})
      .filter((row) => !requestedEmployee || row.employeeId === requestedEmployee);
    return apiJson({ok: true, from, to, generatedAt, rows,
      outlets: outlets.map(({id, name, status}) => ({id, name, active: status === "Aktif"})),
      employees: employees.filter(({status}) => status === "Aktif").map(({id, name}) => ({id, name})),
    }, {requestId: id});
  } catch (error) { return handleApiError(error, id); }
}
