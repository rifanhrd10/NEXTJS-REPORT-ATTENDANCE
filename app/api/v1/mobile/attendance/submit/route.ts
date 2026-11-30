import {
  apiJson,
  handleApiError,
  requestId,
  requireSameOrigin,
} from "../../../../_lib/http";
import { readAttendanceCapture } from "../../../../_lib/mobile-attendance-payload";
import { bearerToken, requireMobileSession } from "../../../../_lib/mobile-auth";
import { submitMobileAttendance } from "../../../../_lib/mobile-service";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    if (!bearerToken(request)) requireSameOrigin(request);
    const principal = await requireMobileSession(request);
    const payload = await readAttendanceCapture(request, principal.employee.id);
    const result = await submitMobileAttendance(principal, payload, id);
    return apiJson({ ok: true, ...result }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
