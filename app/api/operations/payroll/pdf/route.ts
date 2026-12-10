import { listAdminMasterData } from "../../../../../db/attendance-store";
import { listPayrollPeriods, listPayrollSlips, previewPayrollPeriod } from "../../../../../db/payroll-store";
import { generatePayrollSlipPdf, type PrintablePayrollSlip } from "../../../../operations/payroll-slip-pdf";
import { requireAdmin } from "../../../_lib/admin-auth";
import { ApiProblem, handleApiError, requestId } from "../../../_lib/http";

function safeFilenameSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "karyawan";
}

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    const url = new URL(request.url);
    const periodId = url.searchParams.get("periodId")?.trim();
    const employeeId = url.searchParams.get("employeeId")?.trim() || undefined;
    const download = url.searchParams.get("download") === "1";

    if (!periodId || !/^[A-Za-z0-9._:-]{1,128}$/.test(periodId)) {
      throw new ApiProblem(422, "INVALID_PERIOD_ID", "periodId wajib dan tidak valid.");
    }
    if (employeeId && !/^[A-Za-z0-9._:-]{1,128}$/.test(employeeId)) {
      throw new ApiProblem(422, "INVALID_EMPLOYEE_ID", "employeeId tidak valid.");
    }

    const period = (await listPayrollPeriods()).find((item) => item.id === periodId);
    if (!period) throw new ApiProblem(404, "PAYROLL_PERIOD_NOT_FOUND", "Periode payroll tidak ditemukan.");

    let outletIds: string[] | undefined;
    if (admin.role === "Outlet Manager") {
      const outlet = (await listAdminMasterData()).outlets.find(
        (item) => item.id === admin.outletScope || item.name === admin.outletScope,
      );
      if (!outlet || outlet.id !== period.outletId) {
        throw new ApiProblem(403, "FORBIDDEN", "Periode berada di luar scope outlet admin.");
      }
      outletIds = [outlet.id];
    } else {
      outletIds = [period.outletId];
    }

    let printableSlips: PrintablePayrollSlip[];
    if (period.status === "locked") {
      const slips = await listPayrollSlips({ periodId: period.id, outletIds });
      printableSlips = slips.map((slip) => ({ ...slip, status: "locked" as const }));
    } else {
      const preview = await previewPayrollPeriod(period.id, admin.role === "Outlet Manager");
      printableSlips = preview.slips.map((slip) => ({ ...slip, status: "preview" as const }));
    }

    if (employeeId) {
      printableSlips = printableSlips.filter((slip) => slip.employeeId === employeeId);
    }
    if (!printableSlips.length) {
      throw new ApiProblem(404, "PAYROLL_SLIP_NOT_FOUND", "Slip payroll tidak ditemukan.");
    }

    const pdfBytes = generatePayrollSlipPdf(printableSlips);
    const filename = employeeId && printableSlips.length === 1
      ? `slip-gaji-${safeFilenameSlug(printableSlips[0].snapshot.employee.name)}-${period.dateFrom}-${period.dateTo}.pdf`
      : `slip-gaji-${safeFilenameSlug(period.outletName)}-${period.dateFrom}-${period.dateTo}.pdf`;

    return new Response(Buffer.from(pdfBytes), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
        "Content-Type": "application/pdf",
        "X-Content-Type-Options": "nosniff",
        "X-Request-Id": id,
      },
    });
  } catch (error) {
    return handleApiError(error, id);
  }
}
