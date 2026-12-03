import { listAdminMasterData } from "../../../../../db/attendance-store";
import { listPayrollPeriods, listPayrollSlips } from "../../../../../db/payroll-store";
import { requireAdmin } from "../../../_lib/admin-auth";
import { ApiProblem, handleApiError, requestId } from "../../../_lib/http";

function csvCell(value: string | number) {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const periodId = new URL(request.url).searchParams.get("periodId")?.trim();
    if (!periodId || !/^[A-Za-z0-9._:-]{1,128}$/.test(periodId)) throw new ApiProblem(422, "INVALID_PERIOD_ID", "periodId wajib dan tidak valid.");
    const period = (await listPayrollPeriods()).find((item) => item.id === periodId);
    if (!period) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan.");
    if (admin.role === "Outlet Manager") {
      const outlet = (await listAdminMasterData()).outlets.find((item) => item.id === admin.outletScope || item.name === admin.outletScope);
      if (!outlet || outlet.id !== period.outletId) throw new ApiProblem(403, "FORBIDDEN", "Periode berada di luar scope outlet admin.");
    }
    const slips = await listPayrollSlips({ periodId, outletIds: [period.outletId] });
    const rows: Array<Array<string | number>> = [["period_id", "date_from", "date_to", "employee_code", "employee_name", "scheduled_hours", "actual_regular_hours", "payable_regular_hours", "approved_overtime_hours", "actual_overtime_hours", "payable_overtime_hours", "regular_amount", "overtime_amount", "deductions_amount", "original_net_amount", "adjustment_total", "final_net_amount", "currency", "additions_amount", "addition_items", "meal_allowance_amount"]];
    for (const slip of slips) {
      const totals = slip.snapshot.totals;
      const additions = slip.snapshot.additions ?? [];
      rows.push([period.id, period.dateFrom, period.dateTo, slip.snapshot.employee.code, slip.snapshot.employee.name, (totals.scheduledMinutes / 60).toFixed(2), (totals.actualRegularMinutes / 60).toFixed(2), (totals.payableRegularMinutes / 60).toFixed(2), (totals.approvedOvertimeMinutes / 60).toFixed(2), (totals.actualOvertimeMinutes / 60).toFixed(2), (totals.payableOvertimeMinutes / 60).toFixed(2), totals.regularAmount, totals.overtimeAmount, totals.deductionsAmount, slip.originalNetAmount, slip.adjustmentTotal, slip.finalNetAmount, slip.snapshot.currency, totals.additionsAmount ?? 0, additions.map(({ label, amount }) => `${amount}: ${label}`).join(" | "), totals.mealAllowanceAmount ?? 0]);
    }
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
    return new Response(csv, { headers: { "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="payroll-${period.dateFrom}-${period.dateTo}.csv"`, "Content-Type": "text/csv; charset=utf-8", "X-Content-Type-Options": "nosniff", "X-Request-Id": id } });
  } catch (error) { return handleApiError(error, id); }
}
