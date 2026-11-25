import { apiJson, ApiProblem, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../../_lib/http";
import { bearerToken, requireMobileSession } from "../../../_lib/mobile-auth";
import {
  createShiftSwap,
  listEmployeeRosterChanges,
  listRosterAssignmentDetails,
  listShiftSwaps,
  respondShiftSwap,
} from "../../../../../db/roster-store";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function text(body: Record<string, unknown>, key: string) {
  const value = typeof body[key] === "string" ? body[key].trim() : "";
  if (!value || value.length > 500) throw new ApiProblem(422, "INVALID_FIELD", `${key} tidak valid.`);
  return value;
}
function range(request: Request) {
  const url = new URL(request.url);
  const now = new Date();
  const fallbackFrom = now.toISOString().slice(0, 10);
  now.setUTCDate(now.getUTCDate() + 30);
  const from = url.searchParams.get("from") ?? fallbackFrom;
  const to = url.searchParams.get("to") ?? now.toISOString().slice(0, 10);
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw new ApiProblem(422, "INVALID_RANGE", "Rentang tanggal tidak valid.");
  return { from, to };
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const { from, to } = range(request);
    const [allAssignments, swaps, changes] = await Promise.all([
      listRosterAssignmentDetails(from, to),
      listShiftSwaps({ employeeId: principal.employee.id }),
      listEmployeeRosterChanges(principal.employee.id, from, to),
    ]);
    const assignments = allAssignments.filter((item) => item.employeeId === principal.employee.id);
    const employeeOutletIds = new Set(assignments.map((item) => item.outletId));
    employeeOutletIds.add(principal.employee.outletId);
    const counterparts = allAssignments
      .filter((item) => item.employeeId !== principal.employee.id && item.employeeStatus === "Aktif" && employeeOutletIds.has(item.outletId) && item.kind === "work")
      .map(({ id, employeeId, outletId, workDate, shiftKey, kind, start, end, version, employeeName, outletName, position }) => ({ id, employeeId, outletId, workDate, shiftKey, kind, start, end, version, employeeName, outletName, position }));
    return apiJson({ ok: true, viewerEmployeeId: principal.employee.id, assignments, swaps, counterparts, changes }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    if (!bearerToken(request)) requireSameOrigin(request);
    const principal = await requireMobileSession(request);
    const body = await readJsonBody(request);
    const action = text(body, "action");
    if (action === "swap.create") {
      const swapId = await createShiftSwap(principal.employee.id, {
        assignmentId: text(body, "assignmentId"), counterpartEmployeeId: text(body, "counterpartEmployeeId"),
        counterpartAssignmentId: text(body, "counterpartAssignmentId"), reason: text(body, "reason"),
      });
      return apiJson({ ok: true, swapId }, { requestId: id, status: 201 });
    }
    if (action === "swap.accept" || action === "swap.reject" || action === "swap.cancel") {
      await respondShiftSwap(principal.employee.id, text(body, "swapId"), action.slice(5) as "accept" | "reject" | "cancel");
      return apiJson({ ok: true }, { requestId: id });
    }
    throw new ApiProblem(422, "INVALID_ACTION", "Aksi pertukaran tidak dikenal.");
  } catch (error) {
    return handleApiError(error, id);
  }
}
