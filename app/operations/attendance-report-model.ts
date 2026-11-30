import type { ApiAttendanceRecord, ApiEmployee, ApiOutlet } from "../../db/attendance-store";
import type { ApprovedAbsence } from "../../db/workforce-store";
import { outletShift, shiftLabels } from "./shifts";
import { dateInZone, shiftDate, zonedInstant } from "./time";

export type ReportPunch = Pick<ApiAttendanceRecord, "employeeId" | "outletId" | "workDate" | "time" | "type" | "status" | "shiftKey" | "shiftStart" | "shiftEnd" | "lateMinutes" | "attendanceNote" | "faceStatus">;
export type ReportOutlet = Pick<ApiOutlet, "id" | "name" | "shifts" | "timezone">;
export type ReportEmployee = Pick<ApiEmployee, "id" | "name" | "code" | "position" | "status" | "outletId">;
export type ReportAbsence = Pick<ApprovedAbsence, "employeeId" | "workDate" | "outletId" | "kind">;
export type BulkAttendanceReport = {
  outlet: Pick<ReportOutlet, "id" | "name"> | null;
  employees: ReportEmployee[];
  outlets: ReportOutlet[];
  records: ReportPunch[];
  absences: ReportAbsence[];
};

type ReportDay = { key: string; label: string };
type ReportRow<T> = {
  date: string; dateKey: string; hasRecords: boolean;
  inRecord?: T; outRecord?: T; inTime: string; outTime: string;
  lateMinutes: number | null; earlyLeaveMinutes: number | null;
  outletName: string; shiftName: string; status: string; note: string;
};
export type AttendanceReportData<T extends ReportPunch> = {
  totals: { present: number; late: number; early: number; excused: number };
  rows: ReportRow<T>[];
};

const jakarta = "Asia/Jakarta";
const absenceLabels = { leave: "Cuti", permission: "Izin", sick: "Sakit" };
const reportClocks = new Map<string, Intl.DateTimeFormat>();

export function attendanceMonthBounds(month: string) {
  const from = `${month}-01`;
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { from, to: end.toISOString().slice(0, 10), dayCount: end.getUTCDate() };
}

function clockLabel(value: string | undefined, timeZone: string) {
  if (!value) return "-";
  let formatter = reportClocks.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone });
    reportClocks.set(timeZone, formatter);
  }
  return formatter.format(new Date(value));
}

export function attendanceLateMinutes(record: ReportPunch | undefined, outlet: ReportOutlet | undefined, workDate: string) {
  if (!record) return 0;
  if (record.lateMinutes > 0) return record.lateMinutes;
  const start = record.shiftStart ?? outletShift(outlet?.shifts, record.shiftKey)?.start;
  if (!start) return 0;
  const expected = zonedInstant(workDate, start, outlet?.timezone ?? jakarta);
  return Math.max(0, Math.floor((Date.parse(record.time) - expected) / 60_000));
}

export function attendanceDayPunches<T extends ReportPunch>(records: readonly T[] | undefined) {
  let checkIn: T | undefined;
  let checkOut: T | undefined;
  let rejectedIn: T | undefined;
  let rejectedOut: T | undefined;
  let noteRecord: T | undefined;
  if (records) for (const record of records) {
    if (record.type === "Masuk") {
      if (record.status === "Ditolak") {
        if (!rejectedIn || Date.parse(record.time) < Date.parse(rejectedIn.time)) rejectedIn = record;
      } else if (!checkIn || Date.parse(record.time) < Date.parse(checkIn.time)) checkIn = record;
    } else if (record.type === "Pulang") {
      if (record.status === "Ditolak") {
        if (!rejectedOut || Date.parse(record.time) > Date.parse(rejectedOut.time)) rejectedOut = record;
      } else if (!checkOut || Date.parse(record.time) > Date.parse(checkOut.time)) checkOut = record;
    } else if (record.status !== "Ditolak" && (!noteRecord || Date.parse(record.time) < Date.parse(noteRecord.time))) {
      noteRecord = record;
    }
  }
  return { checkIn, checkOut, rejectedIn, rejectedOut, noteRecord };
}

export function buildAttendanceReport<T extends ReportPunch>(
  days: readonly ReportDay[], today: string, attendance: readonly T[] | undefined,
  absences: readonly ReportAbsence[] | undefined, outlets: ReadonlyMap<string, ReportOutlet>,
): AttendanceReportData<T> {
  const totals = { present: 0, late: 0, early: 0, excused: 0 };
  const groups = new Map<string, T[]>();
  if (attendance) for (const record of attendance) {
    const key = record.workDate ?? dateInZone(new Date(record.time), jakarta);
    const records = groups.get(key);
    if (records) records.push(record);
    else groups.set(key, [record]);
  }
  const absenceByDate = new Map(absences?.map((absence) => [absence.workDate, absence]));
  const rows = days.map((day) => {
    const records = groups.get(day.key);
    const absence = absenceByDate.get(day.key);
    if (!records && !absence) return {
      date: day.label, dateKey: day.key, hasRecords: false,
      inTime: "-", outTime: "-", lateMinutes: null, earlyLeaveMinutes: null,
      outletName: "-", shiftName: "-", status: day.key > today ? "Belum tiba" : "Belum ada absensi", note: "",
    };

    const { checkIn, checkOut, rejectedIn, rejectedOut, noteRecord } = attendanceDayPunches(records);
    const baseRecord = checkIn ?? checkOut ?? noteRecord ?? records?.[0];
    const outletId = baseRecord?.outletId ?? absence?.outletId;
    const outlet = outletId ? outlets.get(outletId) : undefined;
    const shift = baseRecord && outletShift(outlet?.shifts, baseRecord.shiftKey);
    const timeZone = outlet?.timezone ?? jakarta;
    const excusedStatus = absence ? absenceLabels[absence.kind] : noteRecord?.type;
    const lateMinutes = !excusedStatus && checkIn ? attendanceLateMinutes(checkIn, outlet, day.key) : null;
    let earlyLeaveMinutes: number | null = null;
    const startTime = checkOut?.shiftStart ?? shift?.start;
    const endTime = checkOut?.shiftEnd ?? shift?.end;
    if (!excusedStatus && checkOut && startTime && endTime) {
      const endDate = endTime <= startTime ? shiftDate(day.key, 1) : day.key;
      earlyLeaveMinutes = Math.max(0, Math.floor((zonedInstant(endDate, endTime, timeZone) - Date.parse(checkOut.time)) / 60_000));
    }
    if (excusedStatus) totals.excused++;
    else {
      if (checkIn) totals.present++;
      if (lateMinutes) totals.late++;
      if (earlyLeaveMinutes) totals.early++;
    }
    const rejected = (!checkIn && rejectedIn) || (!checkOut && rejectedOut);
    const status = excusedStatus ?? (rejected ? "Ditolak"
      : !checkIn || !checkOut ? "Absen belum lengkap"
      : earlyLeaveMinutes ? "Pulang cepat"
      : lateMinutes ? "Terlambat" : "Lengkap");
    return {
      date: day.label, dateKey: day.key, hasRecords: true,
      inRecord: checkIn ?? rejectedIn, outRecord: checkOut ?? rejectedOut,
      inTime: clockLabel(checkIn?.time, timeZone), outTime: clockLabel(checkOut?.time, timeZone),
      lateMinutes, earlyLeaveMinutes, outletName: outlet?.name ?? "-",
      shiftName: shift?.name || (baseRecord ? shiftLabels[baseRecord.shiftKey] : "-"),
      status, note: noteRecord?.attendanceNote ?? (rejected ? rejected.faceStatus : ""),
    };
  });
  return { totals, rows };
}

export function groupByEmployee<T extends { employeeId: string }>(items: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.employeeId);
    if (group) group.push(item);
    else groups.set(item.employeeId, [item]);
  }
  return groups;
}
