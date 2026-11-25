import { ApiProblem, apiJson, handleApiError, requestId } from "../../../../_lib/http";
import { requireMobileSession } from "../../../../_lib/mobile-auth";
import { historyResponse, loadMobileContext, workDateKey } from "../../../../_lib/mobile-service";
import { isCalendarMonth } from "../../../../../operations/time";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const context = await loadMobileContext(principal.employee);
    const today = workDateKey(new Date(), context.homeOutlet.timezone ?? "Asia/Jakarta");
    const currentMonth = today.slice(0, 7);
    const params = new URL(request.url).searchParams;
    const month = params.get("month") ?? currentMonth;
    if (params.has("periodStart") || !isCalendarMonth(month) || month > currentMonth) {
      throw new ApiProblem(422, "INVALID_HISTORY_MONTH", "Pilih bulan riwayat yang valid (YYYY-MM), tidak melebihi bulan ini.");
    }
    return apiJson({ ok: true, ...(await historyResponse(principal.employee.id, month, today, context)) }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
