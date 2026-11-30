import { apiJson, handleApiError, requestId, requireSameOrigin } from "../../../../_lib/http";
import { readAttendanceCapture } from "../../../../_lib/mobile-attendance-payload";
import { bearerToken, requireMobileSession } from "../../../../_lib/mobile-auth";
import { verifyMobileAttendance } from "../../../../_lib/mobile-service";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    if (!bearerToken(request)) requireSameOrigin(request);
    const principal = await requireMobileSession(request);
    const payload = await readAttendanceCapture(request, principal.employee.id);
    return apiJson({ ok: true, ...await verifyMobileAttendance(principal, payload) }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
