import { apiJson, handleApiError, requestId } from "../../../../_lib/http";
import { requireMobileSession } from "../../../../_lib/mobile-auth";
import {
  loadMobileContext,
  todayResponse,
  workDateKey,
} from "../../../../_lib/mobile-service";
import { dateKeyField } from "../../../../_lib/validation";
import { listAttendanceRecords } from "../../../../../../db/attendance-store";
import { shiftDate, shiftInterval } from "../../../../../operations/time";
import { getRosterAssignment } from "../../../../../../db/roster-store";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const context = await loadMobileContext(principal.employee);
    const suppliedDate = new URL(request.url).searchParams.get("date");
    const now = new Date();
    let date = suppliedDate
      ? dateKeyField(suppliedDate)
      : workDateKey(now, context.homeOutlet.timezone ?? "Asia/Jakarta");
    if (!suppliedDate) {
      const recent = await listAttendanceRecords({employeeId: principal.employee.id, fromWorkDate: shiftDate(date, -2), toWorkDate: shiftDate(date, 1), limit: 40});
      const open = recent.find((record) => record.type === "Masuk" &&
        now.getTime() - Date.parse(record.time) <= 24 * 60 * 60 * 1000 &&
        !recent.some((other) => other.type === "Pulang" && other.workDate === record.workDate));
      if (open?.workDate) {
        date = open.workDate;
      } else {
        const assignments = await Promise.all([-1, 0, 1].map((offset) => getRosterAssignment(principal.employee.id, shiftDate(date, offset))));
        const active = assignments.flatMap((assignment) => {
          if (!assignment || assignment.kind !== "work") return [];
          const outlet = context.outlets.find((item) => item.id === assignment.outletId);
          if (!outlet) return [];
          const interval = shiftInterval(assignment.workDate, assignment.start, assignment.end, outlet.timezone ?? "Asia/Jakarta");
          return now.getTime() >= interval.start - (outlet.shiftDetectionWindowMinutes ?? 180) * 60000 && now.getTime() <= interval.end
            ? [{date: assignment.workDate, distance: Math.abs(now.getTime() - interval.start)}] : [];
        }).sort((a, b) => a.distance - b.distance)[0];
        if (active) date = active.date;
      }
    }
    return apiJson(
      { ok: true, ...(await todayResponse(principal.employee, date)) },
      { requestId: id },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
