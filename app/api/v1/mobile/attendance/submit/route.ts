import {
  ApiProblem,
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
  requireSameOrigin,
} from "../../../../_lib/http";
import { bearerToken, requireMobileSession } from "../../../../_lib/mobile-auth";
import { submitMobileAttendance } from "../../../../_lib/mobile-service";
import {
  enumField,
  isoDateTimeField,
  numberField,
  stringField,
} from "../../../../_lib/validation";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    if (!bearerToken(request)) requireSameOrigin(request);
    const principal = await requireMobileSession(request);
    const payload = await readJsonBody(request, 450 * 1024);
    if (payload.employeeId !== undefined && payload.employeeId !== principal.employee.id) {
      throw new ApiProblem(409, "ATTENDANCE_ACCOUNT_CHANGED", "Akun absensi telah berganti. Masuk ke akun yang benar sebelum mengirim absensi.");
    }
    const result = await submitMobileAttendance(
      principal,
      {
        accuracy: numberField(payload, "accuracy", { max: 150, min: 1 }),
        capturedAt: isoDateTimeField(payload, "capturedAt"),
        clientEventId: stringField(payload, "clientEventId", {
          max: 128,
          min: 16,
          pattern: /^[A-Za-z0-9._:-]+$/,
        }),
        facePhoto: stringField(payload, "facePhoto", { max: 420 * 1024, min: 32 }),
        latitude: numberField(payload, "latitude", { max: 90, min: -90 }),
        longitude: numberField(payload, "longitude", { max: 180, min: -180 }),
        type: enumField(payload, "type", ["Masuk", "Pulang"] as const),
      },
      id,
    );
    return apiJson({ ok: true, ...result }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
