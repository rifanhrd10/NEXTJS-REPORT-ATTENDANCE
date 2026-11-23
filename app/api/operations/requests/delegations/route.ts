import { appendAuditLog } from "../../../../../db/audit-store";
import {
  createApproverDelegation,
  deleteApproverDelegation,
  listApproverDelegations,
} from "../../../../../db/workforce-store";
import { requireAdmin } from "../../../_lib/admin-auth";
import { apiJson, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../../_lib/http";
import { dateKeyField, enumField, stringField } from "../../../_lib/validation";

const IDENTIFIER = /^[A-Za-z0-9._:-]{1,128}$/;

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const all = await listApproverDelegations();
    const delegations = admin.role === "Super Admin" || admin.role === "HR Admin"
      ? all
      : all.filter((item) => item.principalAdminId === admin.id || item.delegateAdminId === admin.id);
    return apiJson({ delegations, ok: true }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request);
    const payload = await readJsonBody(request, 16 * 1024);
    const action = enumField(payload, "action", ["create", "delete"] as const);
    if (action === "delete") {
      const delegationId = stringField(payload, "delegationId", { max: 128, pattern: IDENTIFIER });
      await deleteApproverDelegation(delegationId, admin);
      await appendAuditLog({ action: "workforce.delegation.delete", actor: { id: admin.id, role: admin.role, type: "admin" }, requestId: id, targetId: delegationId, targetType: "workforce_delegation" });
      return apiJson({ ok: true }, { requestId: id });
    }
    const delegationId = await createApproverDelegation({
      actor: admin,
      delegateAdminId: stringField(payload, "delegateAdminId", { max: 64, pattern: IDENTIFIER }),
      outletId: stringField(payload, "outletId", { max: 64, pattern: IDENTIFIER }),
      principalAdminId: stringField(payload, "principalAdminId", { max: 64, pattern: IDENTIFIER }),
      reason: stringField(payload, "reason", { min: 8, max: 500 }),
      validFrom: dateKeyField(stringField(payload, "validFrom", { max: 10 }), "validFrom"),
      validTo: dateKeyField(stringField(payload, "validTo", { max: 10 }), "validTo"),
    });
    await appendAuditLog({ action: "workforce.delegation.create", actor: { id: admin.id, role: admin.role, type: "admin" }, requestId: id, targetId: delegationId, targetType: "workforce_delegation" });
    return apiJson({ delegationId, ok: true }, { requestId: id, status: 201 });
  } catch (error) {
    return handleApiError(error, id);
  }
}
