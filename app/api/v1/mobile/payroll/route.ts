import { listOvertimeEntries, listPayrollSlips } from "../../../../../db/payroll-store";
import { apiJson, handleApiError, requestId } from "../../../_lib/http";
import { requireMobileSession } from "../../../_lib/mobile-auth";
import { dateKeyField } from "../../../_lib/validation";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const url = new URL(request.url);
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(`${today}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 365);
    const from = dateKeyField(url.searchParams.get("from") ?? start.toISOString().slice(0, 10), "from");
    const to = dateKeyField(url.searchParams.get("to") ?? today, "to");
    const [slips, overtime] = await Promise.all([
      listPayrollSlips({ employeeId: principal.employee.id }),
      listOvertimeEntries({ from, to, employeeId: principal.employee.id }),
    ]);
    // Strip archived metadata from the response, not from the stored snapshot.
    for (const { snapshot } of slips) {
      for (const item of snapshot.items) delete item.breakMinutes;
    }
    return apiJson({ ok: true, slips, overtime }, { requestId: id });
  } catch (error) { return handleApiError(error, id); }
}
