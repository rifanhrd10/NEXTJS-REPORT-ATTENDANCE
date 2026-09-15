import { apiJson, handleApiError, requestId } from "../../../../_lib/http";
import { requireMobileSession } from "../../../../_lib/mobile-auth";
import {
  loadMobileContext,
  todayResponse,
  workDateKey,
} from "../../../../_lib/mobile-service";
import { dateKeyField } from "../../../../_lib/validation";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const context = await loadMobileContext(principal.employee);
    const suppliedDate = new URL(request.url).searchParams.get("date");
    const date = suppliedDate
      ? dateKeyField(suppliedDate)
      : workDateKey(new Date(), context.homeOutlet.timezone ?? "Asia/Jakarta");
    return apiJson(
      { ok: true, ...(await todayResponse(principal.employee, date)) },
      { requestId: id },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
