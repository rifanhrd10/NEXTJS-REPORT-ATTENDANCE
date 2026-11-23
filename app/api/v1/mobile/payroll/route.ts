import { getRosterAssignment } from "../../../../../db/roster-store";
import {
  cancelOvertimeRequest,
  createOvertimeRequest,
  endEmployeeBreak,
  getEmployeeBreakState,
  listOvertimeEntries,
  listPayrollSlips,
  startEmployeeBreak,
} from "../../../../../db/payroll-store";
import { apiJson, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../../_lib/http";
import { bearerToken, requireMobileSession } from "../../../_lib/mobile-auth";
import { dateKeyField, enumField, stringField, timeField } from "../../../_lib/validation";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const url = new URL(request.url);
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(`${today}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 365);
    const from = dateKeyField(url.searchParams.get("from") ?? start.toISOString().slice(0, 10), "from");
    const to = dateKeyField(url.searchParams.get("to") ?? today, "to");
    const [slips, overtime, breaks] = await Promise.all([
      listPayrollSlips({ employeeId: principal.employee.id }),
      listOvertimeEntries({ from, to, employeeId: principal.employee.id }),
      getEmployeeBreakState(principal.employee.id, from, to),
    ]);
    return apiJson({ ok: true, slips, overtime, breaks, openBreak: breaks.find((entry) => !entry.endedAt) ?? null }, { requestId: id });
  } catch (error) { return handleApiError(error, id); }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    if (!bearerToken(request)) requireSameOrigin(request);
    const principal = await requireMobileSession(request);
    const body = await readJsonBody(request, 32 * 1024);
    const action = enumField(body, "action", ["request-overtime", "cancel-overtime", "start-break", "end-break"] as const);
    if (action === "request-overtime") {
      const workDate = dateKeyField(stringField(body, "workDate"), "workDate");
      const assignment = await getRosterAssignment(principal.employee.id, workDate);
      const overtimeId = await createOvertimeRequest({ employeeId: principal.employee.id, outletId: assignment?.outletId ?? principal.employee.outletId, workDate, start: timeField(stringField(body, "start"), "start"), end: timeField(stringField(body, "end"), "end"), reason: stringField(body, "reason", { min: 3, max: 500 }), requestId: id });
      return apiJson({ ok: true, overtimeId }, { requestId: id, status: 201 });
    }
    if (action === "cancel-overtime") {
      await cancelOvertimeRequest(principal.employee.id, stringField(body, "overtimeId", { min: 1, max: 128 }), id);
      return apiJson({ ok: true }, { requestId: id });
    }
    if (action === "start-break") {
      const breakId = await startEmployeeBreak({ employeeId: principal.employee.id, requestId: id });
      return apiJson({ ok: true, breakId }, { requestId: id, status: 201 });
    }
    await endEmployeeBreak(principal.employee.id, id);
    return apiJson({ ok: true }, { requestId: id });
  } catch (error) { return handleApiError(error, id); }
}
