import { appendAuditLog } from "../../../../../db/audit-store";
import { findEmployeeById } from "../../../../../db/attendance-store";
import {
  adminCanManageWorkforceOutlet,
  grantWorkforceEntitlement,
  listWorkforceBalances,
} from "../../../../../db/workforce-store";
import { requireAdmin } from "../../../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../../_lib/http";
import { dateKeyField, enumField, numberField, stringField } from "../../../_lib/validation";

const IDENTIFIER = /^[A-Za-z0-9._:-]{1,128}$/;

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const url = new URL(request.url);
    const employeeId = stringField({ employeeId: url.searchParams.get("employeeId") }, "employeeId", { max: 64, pattern: IDENTIFIER });
    const employee = await findEmployeeById(employeeId);
    if (!employee) throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
    const asOf = dateKeyField(url.searchParams.get("asOf") ?? new Date().toISOString().slice(0, 10), "asOf");
    if (!(await adminCanManageWorkforceOutlet(admin, employee.outletId, new Date().toISOString().slice(0, 10)))) {
      return apiJson({ error: { code: "OUTLET_FORBIDDEN", message: "Karyawan di luar cakupan admin." }, ok: false }, { requestId: id, status: 403 });
    }
    return apiJson({ balances: await listWorkforceBalances(employeeId, asOf), ok: true }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, ["Super Admin", "HR Admin"]);
    const payload = await readJsonBody(request, 16 * 1024);
    const employeeId = stringField(payload, "employeeId", { max: 64, pattern: IDENTIFIER });
    const grantId = await grantWorkforceEntitlement({
      actorAdminId: admin.id,
      days: numberField(payload, "days", { min: 1, max: 3660 }),
      employeeId,
      expiresOn: dateKeyField(stringField(payload, "expiresOn", { max: 10 }), "expiresOn"),
      kind: enumField(payload, "kind", ["leave", "permission", "sick"] as const),
      note: stringField(payload, "note", { min: 4, max: 500 }),
      validFrom: dateKeyField(stringField(payload, "validFrom", { max: 10 }), "validFrom"),
    });
    await appendAuditLog({ action: "workforce.entitlement.grant", actor: { id: admin.id, role: admin.role, type: "admin" }, details: { employeeId }, requestId: id, targetId: grantId, targetType: "workforce_entitlement" });
    return apiJson({ grantId, ok: true }, { requestId: id, status: 201 });
  } catch (error) {
    return handleApiError(error, id);
  }
}
