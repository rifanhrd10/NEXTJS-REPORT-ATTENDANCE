import { appendAuditLog } from "../../../../../db/audit-store";
import { findEmployeeById, markEmployeeFaceEnrolled } from "../../../../../db/attendance-store";
import { EvidenceStorageError, validateFaceEvidence } from "../../../../../db/evidence-store";
import { requireAdmin } from "../../../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../../_lib/http";
import { stringField } from "../../../_lib/validation";
import { enrollEmployeeFace, requireFaceEnrollmentConfiguration } from "../../../_lib/verification";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    await requireAdmin(request, ["Super Admin", "HR Admin"]);
    await requireFaceEnrollmentConfiguration();
    return apiJson({ ok: true }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, ["Super Admin", "HR Admin"]);
    const body = await readJsonBody(request, 140 * 1024);
    const employeeId = stringField(body, "employeeId", { max: 64, pattern: /^[A-Za-z0-9_-]+$/ });
    if (body.consentConfirmed !== true) {
      throw new ApiProblem(422, "FACE_CONSENT_REQUIRED", "Konfirmasi persetujuan karyawan sebelum mendaftarkan wajah.");
    }
    const photo = stringField(body, "photo", { min: 32, max: 132 * 1024 });
    const employee = await findEmployeeById(employeeId);
    if (!employee) throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
    if (employee.status !== "Aktif") throw new ApiProblem(409, "EMPLOYEE_INACTIVE", "Wajah hanya dapat didaftarkan untuk karyawan aktif.");
    if (employee.faceEnrollment === "Terdaftar") throw new ApiProblem(409, "FACE_ALREADY_ENROLLED", "Wajah karyawan ini sudah terdaftar.");

    validateFaceEvidence(photo);
    await enrollEmployeeFace(employeeId, photo);
    if (!(await markEmployeeFaceEnrolled(employeeId))) {
      throw new ApiProblem(409, "FACE_ENROLLMENT_STATE_CHANGED", "Data karyawan berubah saat pendaftaran. Muat ulang daftar karyawan.");
    }
    await appendAuditLog({
      action: "employee.face.enroll",
      actor: { id: admin.id, role: admin.role, type: "admin" },
      details: { consentConfirmed: true },
      requestId: id,
      targetId: employeeId,
      targetType: "employee",
    });
    return apiJson({ ok: true, employeeId, faceEnrollment: "Terdaftar" }, { requestId: id });
  } catch (error) {
    return handleApiError(error instanceof EvidenceStorageError
      ? new ApiProblem(422, error.code, error.message) : error, id);
  }
}
