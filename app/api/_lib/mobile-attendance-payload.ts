import { ApiProblem, readJsonBody } from "./http";
import type { AttendanceLocation, ValidatedMobileSubmit } from "./mobile-service";
import { enumField, isoDateTimeField, numberField, stringField } from "./validation";

function parseLocation(payload: Record<string, unknown>, employeeId: string): AttendanceLocation {
  if (payload.employeeId !== undefined && payload.employeeId !== employeeId) {
    throw new ApiProblem(409, "ATTENDANCE_ACCOUNT_CHANGED", "Akun absensi telah berganti. Masuk ke akun yang benar sebelum mengirim absensi.");
  }
  return {
    accuracy: numberField(payload, "accuracy", { min: 1 }),
    capturedAt: isoDateTimeField(payload, "capturedAt"),
    latitude: numberField(payload, "latitude", { max: 90, min: -90 }),
    longitude: numberField(payload, "longitude", { max: 180, min: -180 }),
    type: enumField(payload, "type", ["Masuk", "Pulang"] as const),
  };
}

export async function readAttendanceLocation(request: Request, employeeId: string) {
  return parseLocation(await readJsonBody(request, 4096), employeeId);
}

export async function readAttendanceCapture(request: Request, employeeId: string): Promise<ValidatedMobileSubmit> {
  const payload = await readJsonBody(request, 450 * 1024);
  return {
    ...parseLocation(payload, employeeId),
    clientEventId: stringField(payload, "clientEventId", { max: 128, min: 16, pattern: /^[A-Za-z0-9._:-]+$/ }),
    facePhoto: stringField(payload, "facePhoto", { max: 420 * 1024, min: 32 }),
  };
}
