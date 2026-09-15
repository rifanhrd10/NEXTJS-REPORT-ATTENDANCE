import { apiJson, handleApiError, requestId } from "../../../_lib/http";
import { requireMobileSession } from "../../../_lib/mobile-auth";
import { mobileProfileResponse } from "../../../_lib/mobile-service";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    return apiJson(
      { ok: true, ...(await mobileProfileResponse(principal.employee)) },
      { requestId: id },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
