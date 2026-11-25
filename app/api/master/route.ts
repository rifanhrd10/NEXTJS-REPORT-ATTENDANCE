import {
  revokeEmployeeSessions,
  setAdminPassword,
  setEmployeePin,
} from "../../../db/auth-store";
import { appendAuditLog } from "../../../db/audit-store";
import {
  listAdminMasterData,
  saveAdminMasterData,
} from "../../../db/attendance-store";
import type { AdminPrincipal } from "../../../db/auth-store";
import type { AdminMasterData } from "../../../db/attendance-store";
import { requireAdmin } from "../_lib/admin-auth";
import {
  ApiProblem,
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
  requireSameOrigin,
} from "../_lib/http";
import { validateMasterPayload } from "../_lib/master-validation";

function scopeMasterData(
  admin: AdminPrincipal,
  master: AdminMasterData,
) {
  if (admin.role !== "Outlet Manager") return master;
  const outlets = master.outlets.filter(
    (outlet) =>
      outlet.id === admin.outletScope || outlet.name === admin.outletScope,
  );
  const outletIds = new Set(outlets.map((outlet) => outlet.id));
  const regionIds = new Set(outlets.map((outlet) => outlet.regionId));
  return {
    admins: master.admins.filter((item) => item.id === admin.id),
    employees: master.employees.filter((employee) =>
      outletIds.has(employee.outletId),
    ),
    outlets,
    positions: master.positions,
    regions: master.regions.filter((region) => regionIds.has(region.id)),
  };
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const master = await listAdminMasterData();
    return apiJson(
      { ok: true, ...scopeMasterData(admin, master) },
      { requestId: id },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, ["Super Admin", "HR Admin"]);
    const payload = validateMasterPayload(await readJsonBody(request, 2 * 1024 * 1024));
    if (
      admin.role !== "Super Admin" &&
      (payload.admins || payload.adminPasswords)
    ) {
      return apiJson(
        {
          code: "FORBIDDEN",
          error: "Hanya Super Admin yang dapat mengubah akun admin.",
          ok: false,
          requestId: id,
        },
        { requestId: id, status: 403 },
      );
    }

    await saveAdminMasterData(payload);
    if (payload.adminPasswords) {
      for (const credential of payload.adminPasswords) {
        await setAdminPassword(credential.adminId, credential.password);
      }
    }
    if (payload.employeePins) {
      for (const credential of payload.employeePins) {
        await setEmployeePin(credential.employeeId, credential.pin);
      }
    }
    if (payload.employees) {
      for (const employee of payload.employees) {
        if (employee.status !== "Aktif") await revokeEmployeeSessions(employee.id);
      }
    }
    await appendAuditLog({
      action: "master.update",
      actor: { id: admin.id, role: admin.role, type: "admin" },
      details: {
        admins: payload.admins?.length ?? 0,
        employees: payload.employees?.length ?? 0,
        employeePins: payload.employeePins?.length ?? 0,
        outlets: payload.outlets?.length ?? 0,
        positions: payload.positions?.length ?? 0,
        regions: payload.regions?.length ?? 0,
      },
      requestId: id,
      targetType: "master",
    });
    return apiJson({ ok: true }, { requestId: id });
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: admins.username")) {
      return handleApiError(
        new ApiProblem(409, "USERNAME_TAKEN", "Username admin sudah digunakan.", { field: "username" }),
        id,
      );
    }
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: positions.name")) {
      return handleApiError(
        new ApiProblem(409, "POSITION_NAME_TAKEN", "Nama posisi sudah dipakai. Jika posisinya nonaktif, buka filter Nonaktif di daftar Posisi untuk mengaktifkannya kembali.", { field: "name" }),
        id,
      );
    }
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed:")) {
      return handleApiError(
        new ApiProblem(409, "DUPLICATE_MASTER_FIELD", "Kode, email, atau nama master sudah digunakan."),
        id,
      );
    }
    if (error instanceof Error && error.message.includes("FOREIGN KEY constraint failed")) {
      return handleApiError(
        new ApiProblem(422, "INVALID_MASTER_REFERENCE", "Wilayah, outlet, atau akun yang dirujuk tidak ditemukan."),
        id,
      );
    }
    return handleApiError(error, id);
  }
}
