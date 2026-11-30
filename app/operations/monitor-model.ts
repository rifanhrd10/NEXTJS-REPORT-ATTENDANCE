import type { ApiAttendanceRecord, ApiEmployee, ApiOutlet } from "../../db/attendance-store";
import type { RosterAssignment } from "../../db/roster-store";
import type { ApprovedAbsence } from "../../db/workforce-store";
import { outletShift, shiftLabels } from "./shifts";
import { shiftInterval } from "./time";

export const MONITOR_STATUS = {
  scheduled: "Terjadwal", waiting: "Belum masuk", absent: "Tidak hadir", present: "Sedang bekerja", complete: "Lengkap",
  late: "Terlambat", incomplete: "Lupa pulang", early: "Pulang awal", leave: "Cuti", permission: "Izin", sick: "Sakit", off: "Libur", unplanned: "Tanpa jadwal", rejected: "Ditolak",
} as const;
export type MonitorStatus = keyof typeof MONITOR_STATUS;
export type MonitorRow = {
  id: string; date: string; employeeId: string; employeeName: string; position: string;
  outletId: string; outletName: string; timezone: string; shift: string; scheduledStart: string | null; scheduledEnd: string | null;
  checkIn: string | null; checkOut: string | null; status: MonitorStatus; lateMinutes: number; earlyMinutes: number; scheduled: boolean; crossOutlet: boolean; corrected: boolean;
};
export type MonitorData = {
  ok: boolean; from: string; to: string; generatedAt: string; rows: MonitorRow[];
  outlets: Array<{id: string; name: string; active: boolean}>; employees: Array<{id: string; name: string}>;
};

export function buildMonitorRows(input: {
  employees: Pick<ApiEmployee, "id" | "name" | "position" | "outletId">[];
  outlets: ApiOutlet[]; assignments: RosterAssignment[]; absences: ApprovedAbsence[]; records: ApiAttendanceRecord[]; now: number;
}): MonitorRow[] {
  const employees = new Map(input.employees.map((value) => [value.id, value]));
  const outlets = new Map(input.outlets.map((value) => [value.id, value]));
  const groups = new Map<string, {employeeId: string; date: string; assignment?: RosterAssignment; absence?: ApprovedAbsence; records: ApiAttendanceRecord[]}>();
  const group = (employeeId: string, date: string) => {
    const key = `${employeeId}:${date}`;
    let entry = groups.get(key);
    if (!entry) { entry = {employeeId, date, records: []}; groups.set(key, entry); }
    return entry;
  };
  for (const value of input.assignments) group(value.employeeId, value.workDate).assignment = value;
  for (const value of input.absences) group(value.employeeId, value.workDate).absence = value;
  for (const value of input.records) if (value.workDate) group(value.employeeId, value.workDate).records.push(value);
  const rows: MonitorRow[] = [];
  for (const [id, value] of groups) {
    const employee = employees.get(value.employeeId);
    if (!employee) continue;
    const ordered = value.records.toSorted((a, b) => Date.parse(a.time) - Date.parse(b.time));
    const checkIn = ordered.find((record) => record.type === "Masuk" && record.status !== "Ditolak");
    const checkOut = ordered.findLast((record) => record.type === "Pulang" && record.status !== "Ditolak");
    const note = ordered.find((record) => record.type === "Cuti" || record.type === "Izin");
    const assignment = value.assignment;
    const outletId = assignment?.outletId ?? checkIn?.outletId ?? value.absence?.outletId ?? ordered[0]?.outletId ?? employee.outletId;
    const outlet = outlets.get(outletId);
    if (!outlet) continue;
    const timezone = outlet.timezone ?? "Asia/Jakarta";
    const scheduled = assignment?.kind === "work";
    const shift = assignment?.shiftKey ?? checkIn?.shiftKey;
    const interval = scheduled ? shiftInterval(value.date, assignment.start, assignment.end, timezone) : null;
    const actualIn = checkIn ? Date.parse(checkIn.time) : null;
    const actualOut = checkOut ? Date.parse(checkOut.time) : null;
    const lateMinutes = interval && actualIn !== null ? Math.max(0, Math.floor((actualIn - interval.start) / 60000)) : checkIn?.lateMinutes ?? 0;
    const earlyMinutes = interval && actualOut !== null ? Math.max(0, Math.floor((interval.end - actualOut) / 60000)) : 0;
    let status: MonitorStatus;
    if (checkIn) {
      if (!scheduled) status = "unplanned";
      else if (earlyMinutes > 0) status = "early";
      else if (!checkOut && input.now > interval!.end) status = "incomplete";
      else if (lateMinutes > 10) status = "late";
      else status = checkOut ? "complete" : "present";
    } else if (value.absence) status = value.absence.kind;
    else if (note) status = note.type === "Cuti" ? "leave" : "permission";
    else if (checkOut) status = "incomplete";
    else if (ordered.some((record) => record.status === "Ditolak")) status = "rejected";
    else if (assignment?.kind === "off") status = "off";
    else if (interval && input.now >= interval.end) status = "absent";
    else if (interval && input.now >= interval.start) status = "waiting";
    else status = "scheduled";
    rows.push({id, date: value.date, employeeId: employee.id, employeeName: employee.name, position: employee.position,
      outletId, outletName: outlet.name, timezone, shift: shift ? outletShift(outlet.shifts, shift)?.name ?? shiftLabels[shift] : "—",
      scheduledStart: interval ? new Date(interval.start).toISOString() : null, scheduledEnd: interval ? new Date(interval.end).toISOString() : null,
      checkIn: checkIn?.time ?? null, checkOut: checkOut?.time ?? null, status, lateMinutes, earlyMinutes, scheduled,
      crossOutlet: outletId !== employee.outletId, corrected: ordered.some((record) => record.source === "admin-adjustment")});
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName));
}
