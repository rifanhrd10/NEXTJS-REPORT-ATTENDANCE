import { apiJson, handleApiError, requestId } from "../../../../_lib/http";
import { requireMobileSession } from "../../../../_lib/mobile-auth";
import {
  currentSalaryPeriodStartKey,
  historyResponse,
  loadMobileContext,
} from "../../../../_lib/mobile-service";
import { dateKeyField } from "../../../../_lib/validation";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const context = await loadMobileContext(principal.employee);
    const suppliedStart = new URL(request.url).searchParams.get("periodStart");
    const periodStart = suppliedStart
      ? dateKeyField(suppliedStart, "periodStart")
      : currentSalaryPeriodStartKey(
          new Date(),
          context.homeOutlet.timezone ?? "Asia/Jakarta",
        );
    return apiJson(
      { ok: true, ...(await historyResponse(principal.employee, periodStart)) },
      { requestId: id },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
