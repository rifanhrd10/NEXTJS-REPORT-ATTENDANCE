import { appendAuditLog } from "../../../db/audit-store";
import { listOutlets, upsertOutlets } from "../../../db/attendance-store";
import { requireAdmin } from "../_lib/admin-auth";
import {
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
  requireSameOrigin,
} from "../_lib/http";
import { validateMasterPayload } from "../_lib/master-validation";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const allOutlets = await listOutlets();
    const outlets =
      admin.role === "Outlet Manager"
        ? allOutlets.filter(
            (outlet) =>
              outlet.id === admin.outletScope || outlet.name === admin.outletScope,
          )
        : allOutlets;
    return apiJson({ ok: true, outlets }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, ["Super Admin", "HR Admin"]);
    const payload = validateMasterPayload(await readJsonBody(request, 512 * 1024));
    if (!payload.outlets || Object.keys(payload).length !== 1) {
      return apiJson(
        {
          code: "INVALID_BODY",
          error: "Endpoint ini hanya menerima field outlets.",
          ok: false,
          requestId: id,
        },
        { requestId: id, status: 422 },
      );
    }
    await upsertOutlets(payload.outlets);
    await appendAuditLog({
      action: "outlets.update",
      actor: { id: admin.id, role: admin.role, type: "admin" },
      details: { count: payload.outlets.length },
      requestId: id,
      targetType: "outlet",
    });
    return apiJson({ ok: true }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
