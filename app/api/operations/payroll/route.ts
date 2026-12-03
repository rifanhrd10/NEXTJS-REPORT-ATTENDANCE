import type { AdminPrincipal } from "../../../../db/auth-store";
import { listAdminMasterData } from "../../../../db/attendance-store";
import {
  addPayrollAdjustment,
  changePayrollAddition,
  changeScheduledPayrollRate,
  createPayrollPreview,
  createPayrollRate,
  getOvertimeEntryById,
  decideOvertimeRequest,
  endMonthlyPayrollRate,
  listOvertimeEntries,
  listAttendanceDeductionPolicies,
  listBulkMealRates,
  listPayrollPeriods,
  listPayrollRates,
  listPayrollSlips,
  lockPayrollPeriod,
  previewPayrollPeriod,
  saveAttendanceDeductionPolicy,
  setBulkMealRate,
} from "../../../../db/payroll-store";
import { deductionRules, type DeductionRates } from "../../../operations/attendance-deductions";
import { requireAdmin } from "../../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, readJsonBody, requestId, requireSameOrigin } from "../../_lib/http";
import { booleanField, dateKeyField, enumField, numberField, stringField, timeField } from "../../_lib/validation";

async function scopedOutletIds(admin: AdminPrincipal) {
  if (admin.role !== "Outlet Manager") return undefined;
  const outlet = (await listAdminMasterData()).outlets.find(
    (item) => item.id === admin.outletScope || item.name === admin.outletScope,
  );
  return outlet ? [outlet.id] : [];
}

async function requireOutletScope(admin: AdminPrincipal, outletId: string) {
  const outletIds = await scopedOutletIds(admin);
  if (outletIds && !outletIds.includes(outletId)) {
    throw new ApiProblem(403, "FORBIDDEN", "Outlet berada di luar scope admin.");
  }
}

async function requireEmployeeScope(admin: AdminPrincipal, employeeId: string) {
  const employee = (await listAdminMasterData()).employees.find((item) => item.id === employeeId);
  if (!employee) throw new ApiProblem(404, "EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan.");
  await requireOutletScope(admin, employee.outletId);
  return employee;
}

function deductionInteger(body: Record<string, unknown>, key: string, min: number, max: number) {
  const value = numberField(body, key, { min, max });
  if (!Number.isInteger(value)) throw new ApiProblem(422, "INVALID_FIELD", `${key} harus berupa bilangan bulat.`, { field: key });
  return value;
}

function rateTerms(body: Record<string, unknown>) {
  return {
    monthlyBaseSalary: numberField(body, "monthlyBaseSalary", { min: 1, max: 1_000_000_000 }),
    overtimeHourlyRate: numberField(body, "overtimeHourlyRate", { min: 0, max: 1_000_000_000 }),
    mealAllowanceDaily: body.mealAllowanceDaily === null ? null : numberField(body, "mealAllowanceDaily", { min: 0, max: 1_000_000_000, optional: true }),
    effectiveFrom: dateKeyField(stringField(body, "effectiveFrom"), "effectiveFrom"),
    effectiveTo: body.effectiveTo ? dateKeyField(stringField(body, "effectiveTo"), "effectiveTo") : null,
  };
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const url = new URL(request.url);
    const from = dateKeyField(url.searchParams.get("from") ?? `${new Date().getUTCFullYear()}-01-01`, "from");
    const to = dateKeyField(url.searchParams.get("to") ?? new Date().toISOString().slice(0, 10), "to");
    const periodId = url.searchParams.get("periodId")?.trim() || undefined;
    const master = await listAdminMasterData();
    const outletIds = await scopedOutletIds(admin);
    const periods = await listPayrollPeriods({ from, to, outletIds });
    let selectedPeriod = periodId ? periods.find((period) => period.id === periodId) : undefined;
    if (periodId && !selectedPeriod) selectedPeriod = (await listPayrollPeriods({ outletIds })).find((period) => period.id === periodId);
    if (periodId && !selectedPeriod) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan dalam scope admin.");
    const canEditDeductions = admin.role === "Super Admin" || admin.role === "HR Admin";
    const [overtime, rates, slips, preview, deductionPolicies, bulkMealRates] = await Promise.all([
      listOvertimeEntries({ from, to, outletIds }),
      listPayrollRates(),
      selectedPeriod?.status === "locked" ? listPayrollSlips({ periodId, outletIds }) : Promise.resolve([]),
      selectedPeriod?.status === "preview" ? previewPayrollPeriod(selectedPeriod.id) : Promise.resolve(null),
      listAttendanceDeductionPolicies(outletIds),
      canEditDeductions && url.searchParams.get("includeBulkMeals") === "1" ? listBulkMealRates() : Promise.resolve([]),
    ]);
    const employees = master.employees
      .filter((employee) => !outletIds || outletIds.includes(employee.outletId))
      .map(({ id: employeeId, code, name, outletId, position, status }) => ({ employeeId, code, name, outletId, position, status }));
    const scopedRates = !outletIds ? rates : rates.filter((rate) => outletIds.includes(rate.payrollOutletId));
    return apiJson({ ok: true, from, to, periods, overtime, rates: scopedRates, slips, employees, outlets: master.outlets.filter((outlet) => !outletIds || outletIds.includes(outlet.id)), deductionPolicies, bulkMealRates, canEditDeductions, ...(preview ? { preview } : {}) }, { requestId: id });
  } catch (error) { return handleApiError(error, id); }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const admin = await requireAdmin(request, ["Super Admin", "HR Admin", "Outlet Manager"]);
    const body = await readJsonBody(request, 64 * 1024);
    const action = enumField(body, "action", ["set-bulk-meal-rate", "create-rate", "edit-scheduled-rate", "cancel-scheduled-rate", "end-monthly-rate", "create-preview", "refresh-preview", "lock", "decide-overtime", "add-adjustment", "save-deduction-policy", "add-earning", "edit-earning", "delete-earning"] as const);
    if (action === "set-bulk-meal-rate") {
      if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat mengatur tarif payroll.");
      const employeeCount = await setBulkMealRate({
        dailyAmount: numberField(body, "dailyAmount", { min: 0, max: 1_000_000_000 }),
        effectiveFrom: dateKeyField(stringField(body, "effectiveFrom"), "effectiveFrom"),
        actor: { id: admin.id, type: "admin", role: admin.role }, requestId: id,
      });
      return apiJson({ ok: true, employeeCount }, { requestId: id });
    }
    if (action === "add-earning" || action === "edit-earning" || action === "delete-earning") {
      if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat mengubah tambahan gaji.");
      const context = { periodId: stringField(body, "periodId", { min: 1, max: 128 }), actor: { id: admin.id, type: "admin" as const, role: admin.role }, requestId: id };
      if (action === "delete-earning") {
        await changePayrollAddition({ ...context, action: "delete", additionId: stringField(body, "additionId", { min: 1, max: 128 }) });
        return apiJson({ ok: true }, { requestId: id });
      }
      const earning = { label: stringField(body, "label", { min: 1, max: 120 }), amount: numberField(body, "amount", { min: 1, max: 1_000_000_000 }) };
      const additionId = await changePayrollAddition(action === "add-earning"
        ? { ...context, ...earning, action: "add", employeeId: stringField(body, "employeeId", { min: 1, max: 128 }) }
        : { ...context, ...earning, action: "edit", additionId: stringField(body, "additionId", { min: 1, max: 128 }) });
      return apiJson({ ok: true, additionId }, { requestId: id, status: action === "add-earning" ? 201 : 200 });
    }

    if (action === "save-deduction-policy") {
      if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat mengatur potongan presensi.");
      const outletId = stringField(body, "outletId", { min: 1, max: 128 });
      const effectiveFrom = dateKeyField(stringField(body, "effectiveFrom"), "effectiveFrom");
      if (!body.basisPoints || typeof body.basisPoints !== "object" || Array.isArray(body.basisPoints)) {
        throw new ApiProblem(422, "INVALID_FIELD", "Isi persentase untuk semua jenis potongan.");
      }
      const rates = body.basisPoints as Record<string, unknown>;
      const basisPoints = Object.fromEntries(deductionRules.map(({ key }) => [key, deductionInteger(rates, key, 0, 10_000)])) as DeductionRates;
      await saveAttendanceDeductionPolicy({ outletId, effectiveFrom, basisPoints }, { id: admin.id, type: "admin", role: admin.role }, id);
      return apiJson({ ok: true }, { requestId: id });
    }
    if (action === "edit-scheduled-rate" || action === "cancel-scheduled-rate") {
      if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat mengatur tarif payroll.");
      const rateId = await changeScheduledPayrollRate({
        rateId: stringField(body, "rateId", { min: 1, max: 128 }),
        terms: action === "edit-scheduled-rate" ? rateTerms(body) : undefined,
        actor: { id: admin.id, type: "admin", role: admin.role }, requestId: id,
      });
      return apiJson({ ok: true, ...(rateId ? { rateId } : {}) }, { requestId: id });
    }
    if (action === "create-rate") {
      if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat mengatur tarif payroll.");
      const employeeId = stringField(body, "employeeId", { min: 1, max: 128 });
      await requireEmployeeScope(admin, employeeId);
      const rateId = await createPayrollRate({
        employeeId,
        ...rateTerms(body),
        replaceOpenRate: booleanField(body, "replaceOpenRate", { optional: true }),
        actorAdminId: admin.id, requestId: id,
      });
      return apiJson({ ok: true, rateId }, { requestId: id, status: 201 });
    }
    if (action === "end-monthly-rate") {
      if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat mengatur tarif payroll.");
      await endMonthlyPayrollRate({
        rateId: stringField(body, "rateId", { min: 1, max: 128 }),
        effectiveTo: dateKeyField(stringField(body, "effectiveTo"), "effectiveTo"),
        actorAdminId: admin.id, requestId: id,
      });
      return apiJson({ ok: true }, { requestId: id });
    }
    if (action === "create-preview") {
      const outletId = stringField(body, "outletId", { min: 1, max: 128 });
      await requireOutletScope(admin, outletId);
      const preview = await createPayrollPreview({ outletId, dateFrom: dateKeyField(stringField(body, "dateFrom"), "dateFrom"), dateTo: dateKeyField(stringField(body, "dateTo"), "dateTo"), actorAdminId: admin.id, requestId: id });
      return apiJson({ ok: true, preview }, { requestId: id, status: 201 });
    }
    if (action === "refresh-preview") {
      const preview = await previewPayrollPeriod(stringField(body, "periodId", { min: 1, max: 128 }));
      await requireOutletScope(admin, preview.period.outletId);
      return apiJson({ ok: true, preview }, { requestId: id });
    }
    if (action === "lock") {
      if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat mengunci payroll.");
      const periodId = stringField(body, "periodId", { min: 1, max: 128 });
      const period = (await listPayrollPeriods({})).find((item) => item.id === periodId);
      if (!period) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan.");
      await requireOutletScope(admin, period.outletId);
      await lockPayrollPeriod({ periodId, actorAdminId: admin.id, requestId: id });
      return apiJson({ ok: true }, { requestId: id });
    }
    if (action === "decide-overtime") {
      const overtimeId = stringField(body, "overtimeId", { min: 1, max: 128 });
      const overtime = await getOvertimeEntryById(overtimeId);
      if (!overtime) throw new ApiProblem(404, "OVERTIME_NOT_FOUND", "Pengajuan lembur tidak ditemukan.");
      await requireOutletScope(admin, overtime.outlet_id);
      const decision = enumField(body, "decision", ["approved", "rejected"] as const);
      await decideOvertimeRequest({ id: overtimeId, decision, approvedStart: decision === "approved" ? timeField(stringField(body, "approvedStart"), "approvedStart") : undefined, approvedEnd: decision === "approved" ? timeField(stringField(body, "approvedEnd"), "approvedEnd") : undefined, reason: stringField(body, "reason", { min: 3, max: 500 }), actor: { id: admin.id, role: admin.role, type: "admin" }, requestId: id });
      return apiJson({ ok: true }, { requestId: id });
    }
    if (admin.role === "Outlet Manager") throw new ApiProblem(403, "FORBIDDEN", "Manager outlet tidak dapat membuat penyesuaian payroll.");
    const slipId = stringField(body, "slipId", { min: 1, max: 128 });
    const slip = (await listPayrollSlips({ slipId, outletIds: await scopedOutletIds(admin) }))[0];
    if (!slip) throw new ApiProblem(404, "PAYROLL_SLIP_NOT_FOUND", "Slip payroll tidak ditemukan dalam scope admin.");
    const adjustmentId = await addPayrollAdjustment({ slipId, amount: numberField(body, "amount", { min: -1_000_000_000, max: 1_000_000_000 }), reason: stringField(body, "reason", { min: 3, max: 500 }), actorAdminId: admin.id, requestId: id });
    return apiJson({ ok: true, adjustmentId }, { requestId: id, status: 201 });
  } catch (error) { return handleApiError(error, id); }
}
