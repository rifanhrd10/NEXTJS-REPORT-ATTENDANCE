import { adminCanAccessOutlet, requireAdmin } from "../../_lib/admin-auth";
import { apiJson, ApiProblem, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../_lib/http";
import { isRosterSlot, MAX_ROSTER_PLAN_DAYS } from "../../../operations/roster-plan";
import {
  createRosterAssignments,
  decideShiftSwap,
  deleteRosterAssignment,
  deleteRosterAssignments,
  deleteStaffingRequirement,
  listRosterAssignmentDetails,
  listRosterHistory,
  listRosterOptions,
  listSavedRosterDays,
  listShiftSwaps,
  listStaffingCoverage,
  listStaffingRequirements,
  saveRosterAssignment,
  saveStaffingRequirement,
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
  if (value !== "shift1" && value !== "shift2") throw new ApiProblem(422, "INVALID_FIELD", "shiftKey tidak valid.");
  return value;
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
    const defaults = defaultRange();
    const url = new URL(request.url);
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
    const [assignments, requirements, coverage, swaps, history, options] = await Promise.all([
      listRosterAssignmentDetails(from, to, outletId),
      listStaffingRequirements(outletId),
      listStaffingCoverage(from, to, outletId),
      listShiftSwaps({ outletId }),
      listRosterHistory(from, to, outletId),
      listRosterOptions(outletId),
    ]);
    const pendingSwapCount = swaps.filter((item) => item.status === "accepted").length;
    return apiJson({ ok: true, assignments, requirements, coverage, swaps, pendingSwapCount, history, options }, { requestId: id });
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
    if (action === "assignment.save" || action === "assignment.create-many" || action === "assignment.update-many") {
      const target = { employeeId: text(body, "employeeId"), outletId: text(body, "outletId"), reason: text(body, "reason") };
      if (action === "assignment.update-many") {
        if (!Array.isArray(body.updates) || !body.updates.length || body.updates.length > MAX_ROSTER_PLAN_DAYS) {
          throw new ApiProblem(422, "INVALID_DATES", `Pilih 1–${MAX_ROSTER_PLAN_DAYS} jadwal.`);
        }
        const updates = body.updates.map((item) => {
          if (!item || typeof item !== "object" || !Number.isSafeInteger(item.version) || item.version < 1 || !isRosterSlot(item.slot)) {
            throw new ApiProblem(422, "INVALID_DATES", "Setiap perubahan memerlukan jadwal, versi, dan pilihan shift atau libur.");
          }
          return { id: text(item, "id"), version: item.version, slot: item.slot };
        });
        const updated = await updateRosterAssignments(admin, { ...target, updates });
        return apiJson({ ok: true, updated }, { requestId: id });
      }
      if (action === "assignment.create-many") {
        if (!Array.isArray(body.days) || !body.days.length || body.days.length > MAX_ROSTER_PLAN_DAYS) {
          throw new ApiProblem(422, "INVALID_DATES", `Pilih 1–${MAX_ROSTER_PLAN_DAYS} tanggal.`);
        }
        const days = body.days.map((day) => {
          if (!day || typeof day !== "object" || typeof day.workDate !== "string" || !isRosterSlot(day.slot)) {
            throw new ApiProblem(422, "INVALID_DATES", "Setiap tanggal harus memiliki pilihan shift atau libur.");
          }
          return { workDate: day.workDate, slot: day.slot };
        });
        const assignments = await createRosterAssignments(admin, { ...target, days });
        return apiJson({ ok: true, assignments }, { status: 201, requestId: id });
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
        employeeId: text(body, "employeeId"), outletId: text(body, "outletId"), reason: text(body, "reason"), selection,
      });
      return apiJson({ ok: true, deleted }, { requestId: id });
    }
    if (action === "assignment.delete") {
      await deleteRosterAssignment(admin, text(body, "id"), text(body, "reason"));
      return apiJson({ ok: true }, { requestId: id });
    }
    if (action === "requirement.save") {
      const minimum = Number(body.minimum);
      const requirement = await saveStaffingRequirement(admin, {
        ...(body.id ? { id: text(body, "id") } : {}), outletId: text(body, "outletId"),
        shiftKey: shift(body.shiftKey), position: text(body, "position", false) || "*", minimum,
      });
      return apiJson({ ok: true, requirement }, { requestId: id });
    }
    if (action === "requirement.delete") {
      await deleteStaffingRequirement(admin, text(body, "id"));
      return apiJson({ ok: true }, { requestId: id });
    }
    if (action === "swap.approve" || action === "swap.reject") {
      await decideShiftSwap(admin, text(body, "swapId"), action === "swap.approve", text(body, "reason", false));
      return apiJson({ ok: true }, { requestId: id });
    }
    throw new ApiProblem(422, "INVALID_ACTION", "Aksi roster tidak dikenal.");
  } catch (error) {
    return handleApiError(error, id);
  }
}
