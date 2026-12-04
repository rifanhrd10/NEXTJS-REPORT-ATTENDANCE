import { apiJson, ApiProblem, handleApiError, requestId } from "../../../_lib/http";
import { requireMobileSession } from "../../../_lib/mobile-auth";
import {
  listEmployeeRosterChanges,
  listRosterAssignmentDetails,
} from "../../../../../db/roster-store";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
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
    const [assignments, changes] = await Promise.all([
      listRosterAssignmentDetails(from, to, undefined, principal.employee.id),
      listEmployeeRosterChanges(principal.employee.id, from, to),
    ]);
    return apiJson({ ok: true, assignments, changes }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
