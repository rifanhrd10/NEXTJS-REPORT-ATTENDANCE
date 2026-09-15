import { appendAuditLog } from "../../../../../db/audit-store";
import { deleteExpiredAttendanceEvidence } from "../../../../../db/maintenance-store";
import { getEnvString } from "../../../../../db/runtime";
import { requireAdmin } from "../../../_lib/admin-auth";
import {
  apiJson,
  handleApiError,
  requestId,
  requireSameOrigin,
} from "../../../_lib/http";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, ["Super Admin"]);
    const configuredDays = Number(await getEnvString("EVIDENCE_RETENTION_DAYS"));
    const retentionDays = Number.isSafeInteger(configuredDays) && configuredDays >= 30
      ? Math.min(configuredDays, 3650)
      : 90;
    const result = await deleteExpiredAttendanceEvidence(retentionDays);
    await appendAuditLog({
      action: "maintenance.evidence-retention",
      actor: { id: admin.id, role: admin.role, type: "admin" },
      details: { ...result, retentionDays },
      requestId: id,
      targetType: "evidence",
    });
    return apiJson({ ok: true, ...result, retentionDays }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
