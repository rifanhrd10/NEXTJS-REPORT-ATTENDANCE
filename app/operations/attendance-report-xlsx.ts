import writeXlsxFile, { type Cell, type SheetData } from "write-excel-file/browser";

import { buildAttendanceReport, groupByEmployee } from "./attendance-report-model";
import type { AttendanceReportData, BulkAttendanceReport, ReportEmployee, ReportPunch } from "./attendance-report-model";

type Report = AttendanceReportData<ReportPunch>;
const dailyHeadings = ["Tanggal", "Outlet", "Shift", "Masuk", "Pulang", "Terlambat (menit)", "Pulang cepat (menit)", "Status", "Catatan"];
const dailyWidths = [14, 34, 16, 11, 11, 21, 24, 24, 45];

function header(value: string): Cell {
  return { value, fontWeight: "bold", textColor: "#FFFFFF", backgroundColor: "#224C91" };
}

function dateCell(key: string): Cell {
  return key < "1900-01-01" ? key : { value: new Date(`${key}T00:00:00Z`), format: "dd/mm/yyyy" };
}

function timeCell(label: string): Cell {
  const match = /^(\d{2})[.:](\d{2})$/.exec(label);
  return match ? { value: (Number(match[1]) * 60 + Number(match[2])) / 1440, format: "hh:mm" } : null;
}

function dailyCells(row: Report["rows"][number]): Cell[] {
  return [
    dateCell(row.dateKey), row.outletName === "-" ? null : row.outletName, row.shiftName === "-" ? null : row.shiftName,
    timeCell(row.inTime), timeCell(row.outTime), row.lateMinutes, row.earlyLeaveMinutes, row.status,
    row.note ? { value: row.note, wrap: true } : null,
  ];
}

export function downloadAttendanceReport(
  employee: ReportEmployee,
  month: string,
  range: { from: string; to: string },
  { rows, totals }: Report,
) {
  const summary: SheetData = [
    [header("Laporan Absensi Bulanan"), header("Nilai")],
    ["Nama karyawan", employee.name],
    ["Kode karyawan", employee.code],
    ["Posisi", employee.position],
    ["Status karyawan", employee.status],
    ["Tanggal awal", dateCell(range.from)],
    ["Tanggal akhir", dateCell(range.to)],
    [],
    [header("Ringkasan"), header("Hari")],
    ["Hadir", totals.present],
    ["Terlambat", totals.late],
    ["Pulang cepat", totals.early],
    ["Cuti, izin, sakit", totals.excused],
  ];
  const daily: SheetData = [dailyHeadings.map(header), ...rows.map(dailyCells)];
  const code = employee.code.replace(/[^a-zA-Z0-9_-]/g, "-");
  return writeXlsxFile([
    { sheet: "Ringkasan", data: summary, columns: [{ width: 29 }, { width: 42 }] },
    { sheet: "Rincian Harian", data: daily, stickyRowsCount: 1, columns: dailyWidths.map((width) => ({ width })) },
  ]).toFile(`laporan-absensi-${code}-${month}.xlsx`);
}

export function downloadBulkAttendanceReport(
  month: string,
  range: { from: string; to: string; days: readonly { key: string; label: string }[] },
  today: string,
  data: BulkAttendanceReport,
) {
  const summary: SheetData = [
    ["Tanggal awal", dateCell(range.from)],
    ["Tanggal akhir", dateCell(range.to)],
    ["Outlet", data.outlet?.name ?? "Semua outlet dalam akses"],
    ["Kode karyawan", "Nama karyawan", "Posisi", "Status karyawan", "Outlet asal", "Hadir", "Terlambat", "Pulang cepat", "Cuti, izin, sakit"].map(header),
  ];
  const daily: SheetData = [["Kode karyawan", "Nama karyawan", ...dailyHeadings].map(header)];
  const outlets = new Map(data.outlets.map((outlet) => [outlet.id, outlet]));
  const records = groupByEmployee(data.records);
  const absences = groupByEmployee(data.absences);
  for (const employee of data.employees) {
    const { id, code, name, position, status, outletId } = employee;
    const { totals, rows } = buildAttendanceReport(range.days, today, records.get(id), absences.get(id), outlets);
    summary.push([code, name, position, status, outlets.get(outletId)?.name ?? null, totals.present, totals.late, totals.early, totals.excused]);
    for (const row of rows) daily.push([code, name, ...dailyCells(row)]);
  }
  const outletSuffix = data.outlet ? `outlet-${data.outlet.id.replace(/[^a-zA-Z0-9_-]/g, "-")}` : "semua";
  return writeXlsxFile([
    { sheet: "Ringkasan", data: summary, stickyRowsCount: 4, columns: [19, 36, 24, 19, 34, 12, 14, 16, 20].map((width) => ({ width })) },
    { sheet: "Rincian Harian", data: daily, stickyRowsCount: 1, columns: [19, 36, ...dailyWidths].map((width) => ({ width })) },
  ]).toFile(`laporan-absensi-${outletSuffix}-${month}.xlsx`);
}
