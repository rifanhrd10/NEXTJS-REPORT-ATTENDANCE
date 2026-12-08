import { adminCanAccessOutlet, requireAdmin } from "../../_lib/admin-auth";
import { apiJson, ApiProblem, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../_lib/http";
import { isRosterSlot, MAX_ROSTER_COPY_ROWS, MAX_ROSTER_PLAN_DAYS } from "../../../operations/roster-plan";
import { shiftKeys } from "../../../operations/shifts";
import {
  copyRosterWeek,
  createRosterAssignments,
  deleteRosterAssignment,
  deleteRosterAssignments,
  listRosterAssignmentDetails,
  listRosterHistory,
  listRosterOptions,
  listSavedRosterDays,
  previewRosterWeekCopy,
  saveRosterAssignment,
  updateRosterAssignments,
} from "../../../../db/roster-store";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function date(value: string | null, fallback: string) {
  const answer = value ?? fallback;
  if (!DATE.test(answer)) throw new ApiProblem(422, "INVALID_DATE", "Tanggal tidak valid.");
  return answer;
}
function text(body: Record<string, unknown>, key: string, required = true) {
  const value = typeof body[key] === "string" ? body[key].trim() : "";
  if (required && !value) throw new ApiProblem(422, "INVALID_FIELD", `${key} wajib diisi.`);
  if (value.length > 500) throw new ApiProblem(422, "INVALID_FIELD", `${key} terlalu panjang.`);
  return value;
}
function shift(value: unknown) {
  const key = shiftKeys.find((key) => key === value);
  if (!key) throw new ApiProblem(422, "INVALID_FIELD", "shiftKey tidak valid.");
  return key;
}
function rosterDayUpdates(value: unknown, maxRows: number) {
  if (!Array.isArray(value) || !value.length || value.length > maxRows) {
    throw new ApiProblem(422, "INVALID_DATES", `Pilih 1–${maxRows} jadwal.`);
  }
  return value.map((item) => {
    if (!item || typeof item !== "object" || !Number.isSafeInteger(item.version) || item.version < 1 || !isRosterSlot(item.slot)) {
      throw new ApiProblem(422, "INVALID_DATES", "Setiap perubahan memerlukan jadwal, versi, dan pilihan shift atau libur.");
    }
    return { id: text(item, "id"), version: item.version, slot: item.slot };
  });
}
function defaultRange() {
  const now = new Date();
  const from = now.toISOString().slice(0, 10);
  now.setUTCDate(now.getUTCDate() + 13);
  return { from, to: now.toISOString().slice(0, 10) };
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const url = new URL(request.url);
    const copyWeek = url.searchParams.get("copyWeek");
    if (copyWeek !== null) {
      const days = await previewRosterWeekCopy(admin, {
        weekStart: copyWeek,
        outletId: url.searchParams.get("outletId")?.trim(),
        employeeId: url.searchParams.get("employeeId")?.trim(),
      });
      return apiJson({ ok: true, days }, { requestId: id });
    }
    const defaults = defaultRange();
    const from = date(url.searchParams.get("from"), defaults.from);
    const to = date(url.searchParams.get("to"), defaults.to);
    const requestedOutlet = url.searchParams.get("outletId")?.trim() || undefined;
    if (requestedOutlet && !adminCanAccessOutlet(admin, requestedOutlet)) {
      throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Outlet di luar cakupan admin.");
    }
    const employeeId = url.searchParams.get("employeeId")?.trim();
    if (employeeId) {
      if (!requestedOutlet) throw new ApiProblem(422, "INVALID_FIELD", "Outlet tugas wajib dipilih.");
      const days = await listSavedRosterDays(from, to, employeeId, requestedOutlet);
      return apiJson({ ok: true, days }, { requestId: id });
    }
    const outletId = admin.role === "Outlet Manager" ? admin.outletScope : requestedOutlet;
    const [assignments, history, options] = await Promise.all([
      listRosterAssignmentDetails(from, to, outletId),
      listRosterHistory(from, to, outletId),
      listRosterOptions(admin.role === "Outlet Manager" ? admin.outletScope : undefined),
    ]);
    return apiJson({ ok: true, assignments, history, options }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, ["Super Admin", "HR Admin", "Outlet Manager"]);
    const body = await readJsonBody(request);
    const action = text(body, "action");
    if (action === "assignment.copy-week") {
      const created = await copyRosterWeek(admin, {
        weekStart: text(body, "weekStart"),
        outletId: text(body, "outletId", false),
        employeeId: text(body, "employeeId", false),
        selection: rosterDayUpdates(body.selection, MAX_ROSTER_COPY_ROWS),
      });
      return apiJson({ ok: true, created }, { status: 201, requestId: id });
    }
    if (action === "assignment.create-many") {
      const reason = text(body, "reason", false) || "Jadwal dibuat";
      const outletId = text(body, "outletId");
      const employeeIds = Array.isArray(body.employeeIds)
        ? body.employeeIds.map((item) => {
            if (typeof item !== "string" || !item.trim() || item.length > 500) {
              throw new ApiProblem(422, "INVALID_FIELD", "employeeIds tidak valid.");
            }
            return item.trim();
          })
        : [text(body, "employeeId")];
      if (!employeeIds.length) throw new ApiProblem(422, "EMPLOYEE_INVALID", "Pilih minimal satu karyawan aktif.");
      if (!Array.isArray(body.days) || !body.days.length || body.days.length > MAX_ROSTER_PLAN_DAYS) {
        throw new ApiProblem(422, "INVALID_DATES", `Pilih 1–${MAX_ROSTER_PLAN_DAYS} tanggal.`);
      }
      const days = body.days.map((day) => {
        if (!day || typeof day !== "object" || typeof day.workDate !== "string" || !isRosterSlot(day.slot)) {
          throw new ApiProblem(422, "INVALID_DATES", "Setiap tanggal harus memiliki pilihan shift atau libur.");
        }
        return { workDate: day.workDate, slot: day.slot };
      });
      const skipExisting = body.skipExisting === true;
      const { assignments, skippedCount } = await createRosterAssignments(admin, { employeeIds, outletId, reason, days, skipExisting });
      return apiJson({ ok: true, assignments, skippedCount }, { status: 201, requestId: id });
    }
    if (action === "assignment.save" || action === "assignment.update-many") {
      const reason = text(body, "reason", false) || (!body.id && action === "assignment.save" ? "Jadwal dibuat" : "Jadwal diubah");
      const target = { employeeId: text(body, "employeeId"), outletId: text(body, "outletId"), reason };
      if (action === "assignment.update-many") {
        const updates = rosterDayUpdates(body.updates, MAX_ROSTER_PLAN_DAYS);
        const updated = await updateRosterAssignments(admin, { ...target, updates });
        return apiJson({ ok: true, updated }, { requestId: id });
      }
      const kind = body.kind;
      if (kind !== "work" && kind !== "off") throw new ApiProblem(422, "INVALID_FIELD", "kind tidak valid.");
      const assignment = await saveRosterAssignment(admin, {
        ...target, shiftKey: shift(body.shiftKey), kind, ...(body.id ? { id: text(body, "id") } : {}),
        workDate: text(body, "workDate"),
        ...(body.start !== undefined || body.end !== undefined ? { start: text(body, "start"), end: text(body, "end") } : {}),
      });
      return apiJson({ ok: true, assignment }, { requestId: id });
    }
    if (action === "assignment.delete-many") {
      if (!Array.isArray(body.selection) || !body.selection.length || body.selection.length > MAX_ROSTER_PLAN_DAYS) {
        throw new ApiProblem(422, "INVALID_DATES", `Pilih 1–${MAX_ROSTER_PLAN_DAYS} jadwal.`);
      }
      const selection = body.selection.map((item) => {
        if (!item || typeof item !== "object" || !Number.isSafeInteger(item.version) || item.version < 1) {
          throw new ApiProblem(422, "INVALID_DATES", "Setiap jadwal yang dipilih harus memiliki ID dan versi.");
        }
        return { id: text(item, "id"), version: item.version };
      });
      const deleted = await deleteRosterAssignments(admin, {
        employeeId: text(body, "employeeId"), outletId: text(body, "outletId"), reason: text(body, "reason", false) || "Jadwal dihapus", selection,
      });
      return apiJson({ ok: true, deleted }, { requestId: id });
    }
    if (action === "assignment.delete") {
      await deleteRosterAssignment(admin, text(body, "id"), text(body, "reason", false) || "Jadwal dihapus");
      return apiJson({ ok: true }, { requestId: id });
    }
    throw new ApiProblem(422, "INVALID_ACTION", "Aksi roster tidak dikenal.");
  } catch (error) {
    return handleApiError(error, id);
  }
}
