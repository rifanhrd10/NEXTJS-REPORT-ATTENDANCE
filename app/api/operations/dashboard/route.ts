import {
  listAdminMasterData,
  listAttendanceRecords,
  type ApiAttendanceRecord,
  type ApiEmployee,
  type ApiOutlet,
} from "../../../../db/attendance-store";
import { payrollReviewSummary } from "../../../../db/payroll-store";
import { getD1 } from "../../../../db/runtime";
import { listRosterAssignments, type RosterAssignment } from "../../../../db/roster-store";
import {
  getDelegatedOutletIds,
  listApprovedAbsences,
  workforcePendingAbsenceCount,
  type ApprovedAbsence,
} from "../../../../db/workforce-store";
import {
  dashboardRowIsIncomplete,
  dashboardRowNeedsAttention,
  type DashboardAttendance,
  type DashboardData,
} from "../../../operations/dashboard-data";
import { buildMonitorRows } from "../../../operations/monitor-model";
import { dateInZone, shiftDate } from "../../../operations/time";
import { requireAdmin } from "../../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, requestId } from "../../_lib/http";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const DEFAULT_TIMEZONE = "Asia/Jakarta";
const ATTENDANCE_READ_LIMIT = 10_000;
const ADJUSTMENT_READ_LIMIT = 5_000;

function emptyAttendance(): DashboardAttendance {
  return {
    scheduled: 0,
    checkedIn: 0,
    notStarted: 0,
    waiting: 0,
    absent: 0,
    excused: 0,
    incomplete: 0,
  };
}

function scopedOutlets<T extends Pick<ApiOutlet, "id" | "name">>(
  outlets: T[],
  role: string,
  outletScope: string,
) {
  if (role !== "Outlet Manager") return outlets;
  return outlets.filter(
    (outlet) => outlet.id === outletScope || outlet.name === outletScope,
  );
}

function addAttendance(target: DashboardAttendance, value: DashboardAttendance) {
  target.scheduled += value.scheduled;
  target.checkedIn += value.checkedIn;
  target.notStarted += value.notStarted;
  target.waiting += value.waiting;
  target.absent += value.absent;
  target.excused += value.excused;
  target.incomplete += value.incomplete;
}

async function loadOutletRecords(
  outlet: ApiOutlet,
  date: string,
): Promise<ApiAttendanceRecord[]> {
  const database = await getD1();
  const count = await database.prepare(`
    SELECT COUNT(*) AS total
    FROM attendance_records
    WHERE outlet_id = ? AND work_date = ? AND deleted = 0
  `).bind(outlet.id, date).first<{ total: number }>();
  if (Number(count?.total ?? 0) >= ATTENDANCE_READ_LIMIT) {
    throw new ApiProblem(
      422,
      "DASHBOARD_ATTENDANCE_TOO_LARGE",
      "Data absensi hari ini terlalu banyak untuk ditampilkan lengkap.",
    );
  }
  const records = await listAttendanceRecords({
    fromWorkDate: date,
    limit: ATTENDANCE_READ_LIMIT,
    outletId: outlet.id,
    toWorkDate: date,
  });
  if (records.length >= ATTENDANCE_READ_LIMIT) {
    throw new ApiProblem(
      422,
      "DASHBOARD_ATTENDANCE_TOO_LARGE",
      "Data absensi hari ini terlalu banyak untuk ditampilkan lengkap.",
    );
  }
  return records;
}

function summarizeOutlet(input: {
  absences: ApprovedAbsence[];
  assignments: RosterAssignment[];
  date: string;
  employees: ApiEmployee[];
  now: number;
  outlet: ApiOutlet;
  records: ApiAttendanceRecord[];
}) {
  const assignments = input.assignments.filter(
    (assignment) =>
      assignment.outletId === input.outlet.id &&
      assignment.workDate === input.date,
  );
  const workAssignments = assignments.filter(
    (assignment) => assignment.kind === "work",
  );
  const absences = input.absences.filter(
    (absence) =>
      absence.outletId === input.outlet.id && absence.workDate === input.date,
  );
  const absenceEmployees = new Set(absences.map((absence) => absence.employeeId));
  const rows = buildMonitorRows({
    absences,
    assignments,
    employees: input.employees,
    now: input.now,
    outlets: [input.outlet],
    records: input.records,
  });
  const rowsByEmployee = new Map(
    rows
      .filter((row) => row.date === input.date && row.outletId === input.outlet.id)
      .map((row) => [row.employeeId, row]),
  );
  const attendance = emptyAttendance();
  const attention = new Set<string>();

  for (const assignment of workAssignments) {
    attendance.scheduled += 1;
    const row = rowsByEmployee.get(assignment.employeeId);
    if (!row || !row.scheduledStart || !row.scheduledEnd) {
      throw new ApiProblem(
        500,
        "DASHBOARD_DATA_INCONSISTENT",
        "Data jadwal dashboard tidak konsisten.",
      );
    }
    const excused = absenceEmployees.has(assignment.employeeId);
    const shiftStart = Date.parse(row.scheduledStart);
    const shiftEnd = Date.parse(row.scheduledEnd);

    if (excused) {
      attendance.excused += 1;
    } else {
      if (row.checkIn) attendance.checkedIn += 1;
      if (dashboardRowIsIncomplete(row, input.now)) {
        attendance.incomplete += 1;
      } else if (!row.checkIn) {
        if (input.now < shiftStart) attendance.notStarted += 1;
        else if (input.now < shiftEnd) attendance.waiting += 1;
        else if (!row.checkOut) attendance.absent += 1;
      }
    }

    if (!excused && dashboardRowNeedsAttention(row, input.now)) {
      attention.add(assignment.employeeId);
    }
  }

  return { attendance, attention: attention.size };
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const generatedAt = new Date().toISOString();
    const now = Date.parse(generatedAt);
    const master = await listAdminMasterData();
    const allScopedOutlets = scopedOutlets(
      master.outlets,
      admin.role,
      admin.outletScope,
    );
    const outlets = allScopedOutlets.filter((outlet) => outlet.status === "Aktif");
    const outletDates = outlets.map((outlet) => ({
      date: dateInZone(new Date(now), outlet.timezone ?? DEFAULT_TIMEZONE),
      outlet,
    }));
    const dates = [...new Set(outletDates.map(({ date }) => date))].sort();
    const from = dates[0];
    const to = dates.at(-1);
    const outletIds = outlets.map((outlet) => outlet.id);
    const [assignments, absences, delegatedOutletIds] = await Promise.all([
      from && to ? listRosterAssignments(from, to, outletIds) : Promise.resolve([]),
      from && to ? listApprovedAbsences(from, to, outletIds) : Promise.resolve([]),
      admin.role === "Outlet Manager"
        ? getDelegatedOutletIds(admin.id, generatedAt.slice(0, 10))
        : Promise.resolve([]),
    ]);

    if (dates.length) {
      const database = await getD1();
      const adjustmentCount = await database.prepare(`
        SELECT COUNT(*) AS total
        FROM attendance_adjustments
        WHERE work_date IN (${dates.map(() => "?").join(",")})
      `).bind(...dates).first<{ total: number }>();
      if (Number(adjustmentCount?.total ?? 0) >= ADJUSTMENT_READ_LIMIT) {
        throw new ApiProblem(
          422,
          "DASHBOARD_ATTENDANCE_TOO_LARGE",
          "Data koreksi absensi hari ini terlalu banyak untuk ditampilkan lengkap.",
        );
      }
    }

    const recordsByOutlet = new Map(
      await Promise.all(
        outletDates.map(async ({ date, outlet }) => [
          outlet.id,
          await loadOutletRecords(outlet, date),
        ] as const),
      ),
    );
    const outletSummaries = outletDates.map(({ date, outlet }) => {
      const summary = summarizeOutlet({
        absences,
        assignments,
        date,
        employees: master.employees,
        now,
        outlet,
        records: recordsByOutlet.get(outlet.id) ?? [],
      });
      return {
        ...summary.attendance,
        attention: summary.attention,
        date,
        id: outlet.id,
        name: outlet.name,
      };
    }).sort(
      (first, second) =>
        second.attention - first.attention ||
        first.name.localeCompare(second.name, "id-ID"),
    );
    const attendance = emptyAttendance();
    for (const outlet of outletSummaries) addAttendance(attendance, outlet);

    const utcDate = generatedAt.slice(0, 10);
    const requestOutletIds = admin.role === "Outlet Manager"
      ? [...new Set([
          ...allScopedOutlets.map((outlet) => outlet.id),
          ...delegatedOutletIds,
        ])]
      : undefined;
    const [pendingRequests, payrollReview] = await Promise.all([
      workforcePendingAbsenceCount({
        from: shiftDate(utcDate, -90),
        outletIds: requestOutletIds,
        to: shiftDate(utcDate, 275),
      }),
      payrollReviewSummary(
        allScopedOutlets.map((outlet) => ({
          date: dateInZone(new Date(now), outlet.timezone ?? DEFAULT_TIMEZONE),
          outletId: outlet.id,
        })),
      ),
    ]);

    const employees = new Map(
      master.employees.map((employee) => [employee.id, employee.name]),
    );
    const scopedOutletMap = new Map(outlets.map((outlet) => [outlet.id, outlet]));
    const activity = [...recordsByOutlet.values()]
      .flat()
      .map((record) => {
        const outlet = scopedOutletMap.get(record.outletId);
        if (!outlet) return null;
        return {
          employeeName: employees.get(record.employeeId) ?? "Karyawan tidak dikenal",
          id: record.id,
          outletId: outlet.id,
          outletName: outlet.name,
          status: record.status,
          time: record.time,
          timezone: outlet.timezone ?? DEFAULT_TIMEZONE,
          type: record.type,
        };
      })
      .filter((record): record is NonNullable<typeof record> => record !== null)
      .sort(
        (first, second) =>
          Date.parse(second.time) - Date.parse(first.time) ||
          second.id.localeCompare(first.id),
      )
      .slice(0, 8);

    const data = {
      activity,
      attendance,
      date: dateInZone(new Date(now), DEFAULT_TIMEZONE),
      generatedAt,
      ok: true,
      outlets: outletSummaries,
      payrollReview,
      pendingRequests,
    } satisfies DashboardData;
    return apiJson(data, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
