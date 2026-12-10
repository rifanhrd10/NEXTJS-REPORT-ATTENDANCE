import { attendanceMonthBounds } from "./attendance-report-model";
import { shiftCalendarMonth, shiftDate } from "./time";

function inclusiveDayCount(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function isValidCutoffDay(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 28;
}

export function payrollPeriodBounds(month: string, cutoffDay?: number | null) {
  if (!isValidCutoffDay(cutoffDay)) {
    return attendanceMonthBounds(month);
  }
  const dd = String(cutoffDay).padStart(2, "0");
  const prevMonth = shiftCalendarMonth(month, -1);
  const from = shiftDate(`${prevMonth}-${dd}`, 1);
  const to = `${month}-${dd}`;
  return { from, to, dayCount: inclusiveDayCount(from, to) };
}

export function defaultPayrollMonthForToday(today: string, cutoffDay?: number | null) {
  const month = today.slice(0, 7);
  if (!isValidCutoffDay(cutoffDay)) return month;
  return Number(today.slice(8)) > cutoffDay ? shiftCalendarMonth(month, 1) : month;
}

export function payrollCycleForDate(workDate: string, cutoffDay?: number | null) {
  if (!isValidCutoffDay(cutoffDay)) {
    const { from, to, dayCount } = attendanceMonthBounds(workDate.slice(0, 7));
    return { from, to, dayIndex: Number(workDate.slice(8)), cycleLength: dayCount };
  }
  const day = Number(workDate.slice(8));
  const cycleMonth = day > cutoffDay ? shiftCalendarMonth(workDate.slice(0, 7), 1) : workDate.slice(0, 7);
  const { from, to, dayCount } = payrollPeriodBounds(cycleMonth, cutoffDay);
  return { from, to, dayIndex: inclusiveDayCount(from, workDate), cycleLength: dayCount };
}

export function formatCutoffLabel(cutoffDay?: number | null) {
  return isValidCutoffDay(cutoffDay) ? `Tgl ${cutoffDay}` : "Akhir bulan";
}
