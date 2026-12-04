import type { MonitorRow, MonitorStatus } from "./monitor-model";

const ACTIONABLE_MONITOR_STATUS: Partial<Record<MonitorStatus, true>> = {
  waiting: true,
  absent: true,
  incomplete: true,
  rejected: true,
  late: true,
  early: true,
};

export function dashboardRowIsIncomplete(row: MonitorRow, now: number) {
  if (!row.scheduled || !row.scheduledStart || !row.scheduledEnd) return false;
  const shiftStart = Date.parse(row.scheduledStart);
  const shiftEnd = Date.parse(row.scheduledEnd);
  if (!Number.isFinite(shiftStart) || !Number.isFinite(shiftEnd) || now < shiftEnd) {
    return false;
  }
  return (row.checkIn === null) !== (row.checkOut === null);
}

export function dashboardRowNeedsAttention(row: MonitorRow, now: number) {
  if (!row.scheduled) return false;
  if (row.status === "leave" || row.status === "permission" || row.status === "sick") {
    return false;
  }
  if (dashboardRowIsIncomplete(row, now)) return true;
  if (row.status === "waiting") {
    return row.scheduledStart !== null && now >= Date.parse(row.scheduledStart);
  }
  return Boolean(ACTIONABLE_MONITOR_STATUS[row.status]) ||
    row.lateMinutes > 10 ||
    row.earlyMinutes > 0;
}

export type DashboardAttendance = {
  scheduled: number;
  checkedIn: number;
  notStarted: number;
  waiting: number;
  absent: number;
  excused: number;
  incomplete: number;
};

export type DashboardData = {
  ok: true;
  generatedAt: string;
  date: string;
  attendance: DashboardAttendance;
  outlets: Array<DashboardAttendance & {
    id: string;
    name: string;
    date: string;
    attention: number;
  }>;
  pendingRequests: number;
  payrollReview: {
    count: number;
    periodId: string | null;
  };
  activity: Array<{
    id: string;
    time: string;
    employeeName: string;
    outletId: string;
    outletName: string;
    timezone: string;
    type: string;
    status: string;
  }>;
};
