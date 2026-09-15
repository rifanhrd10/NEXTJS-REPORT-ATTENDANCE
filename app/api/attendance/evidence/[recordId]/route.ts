import { readFaceEvidence } from "../../../../../db/evidence-store";
import {
  attendanceEvidenceReference,
  findEmployeeById,
} from "../../../../../db/attendance-store";
import { adminCanAccessOutlet, requireAdmin } from "../../../_lib/admin-auth";
import { ApiProblem, handleApiError, requestId } from "../../../_lib/http";

const RECORD_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function legacyEvidenceResponse(dataUrl: string, id: string) {
  const match = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) throw new ApiProblem(404, "EVIDENCE_NOT_FOUND", "Bukti wajah tidak tersedia.");
  const contentType = match[1]!;
  const body = Uint8Array.from(atob(match[2]!), (character) => character.charCodeAt(0));
  return new Response(body, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename=\"attendance-${id}.${contentType === "image/webp" ? "webp" : "jpg"}\"`,
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ recordId: string }> },
) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const { recordId } = await context.params;
    if (!RECORD_ID_PATTERN.test(recordId)) {
      throw new ApiProblem(422, "INVALID_FIELD", "recordId tidak valid.");
    }
    const reference = await attendanceEvidenceReference(recordId);
    if (!reference) throw new ApiProblem(404, "EVIDENCE_NOT_FOUND", "Bukti wajah tidak ditemukan.");
    const employee = await findEmployeeById(reference.employee_id);
    if (!employee || !adminCanAccessOutlet(admin, employee.outletId)) {
      throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Bukti berada di luar cakupan admin.");
    }
    if (reference.evidence_key) {
      const object = await readFaceEvidence(reference.evidence_key);
      if (!object) throw new ApiProblem(404, "EVIDENCE_NOT_FOUND", "Bukti wajah tidak ditemukan.");
      return new Response(object.body, {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Disposition": `inline; filename=\"attendance-${recordId}\"`,
          "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (reference.face_photo) return legacyEvidenceResponse(reference.face_photo, recordId);
    throw new ApiProblem(404, "EVIDENCE_NOT_FOUND", "Bukti wajah tidak tersedia.");
  } catch (error) {
    return handleApiError(error, id);
  }
}
