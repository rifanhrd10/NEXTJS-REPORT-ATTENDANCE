import { shiftKeys } from "./shifts";

export const MAX_ROSTER_PLAN_DAYS = 31;
export const MAX_ROSTER_COPY_ROWS = 500;
export const MAX_ROSTER_CREATE_ROWS = 1550;
export const rosterSlots = [...shiftKeys, "off"] as const;
export const slotMarks: Record<RosterSlot, string> = { shift1: "1", shift2: "2", shiftFull: "F", off: "L" };
export type RosterSlot = (typeof rosterSlots)[number];
export type RosterPlanDay = { workDate: string; slot: RosterSlot };
export type SavedRosterDay = RosterPlanDay & {
  id: string;
  version: number;
  start: string;
  end: string;
  blockedReason: string | null;
};
export type RosterDayVersion = Pick<SavedRosterDay, "id" | "version">;
export type RosterDayUpdate = RosterDayVersion & Pick<SavedRosterDay, "slot">;
export type RosterCopyDay = RosterPlanDay & RosterDayVersion & {
  employeeName: string;
  outletId: string;
  outletName: string;
  blockedReason: string | null;
  hasAbsence: boolean;
};

export type RosterPickEntry = { workDate: string; slot: RosterSlot | null };
export type RosterQuickPattern =
  | "weekdays_weekend_off"
  | "weekdays_only"
  | "mon_sat_sunday_off"
  | "mon_sat_only"
  | "all_work"
  | "weekend_off"
  | "sunday_off"
  | "clear_weekend";

export function isRosterSlot(value: unknown): value is RosterSlot {
  return rosterSlots.some((slot) => slot === value);
}

function isoDateUtc(year: number, monthIndex: number, day: number) {
  return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
}

/** Return inclusive YYYY-MM-DD dates between two ISO dates regardless of order. */
export function listDateRange(fromDate: string, toDate: string): string[] {
  const start = fromDate <= toDate ? fromDate : toDate;
  const end = fromDate <= toDate ? toDate : fromDate;
  const cursor = new Date(`${start}T00:00:00Z`);
  const limit = new Date(`${end}T00:00:00Z`);
  if (!Number.isFinite(cursor.getTime()) || !Number.isFinite(limit.getTime())) return [];
  const dates: string[] = [];
  while (cursor <= limit) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/** Merge slot updates into a sorted roster plan while respecting the max day limit. */
export function mergeRosterPlanDays(
  current: RosterPlanDay[],
  entries: RosterPickEntry[],
  maxDays = MAX_ROSTER_PLAN_DAYS,
): { days: RosterPlanDay[]; skippedByLimit: number } {
  const map = new Map(current.map((day) => [day.workDate, day.slot]));
  let skippedByLimit = 0;
  for (const { workDate, slot } of entries) {
    if (slot === null) {
      map.delete(workDate);
      continue;
    }
    if (!map.has(workDate) && map.size >= maxDays) {
      skippedByLimit += 1;
      continue;
    }
    map.set(workDate, slot);
  }
  const days = [...map]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([workDate, slot]) => ({ workDate, slot }));
  return { days, skippedByLimit };
}

/** Build quick-fill schedule entries for a day range within the given YYYY-MM-01 month. */
export function buildQuickPatternEntries({
  month,
  fromDay,
  toDay,
  pattern,
  workSlot,
}: {
  month: string;
  fromDay: number;
  toDay: number;
  pattern: RosterQuickPattern;
  workSlot: RosterSlot;
}): RosterPickEntry[] {
  const first = new Date(`${month}T00:00:00Z`);
  if (!Number.isFinite(first.getTime())) return [];
  const year = first.getUTCFullYear();
  const monthIndex = first.getUTCMonth();
  const dayCount = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const start = Math.max(1, Math.min(dayCount, Math.trunc(Math.min(fromDay, toDay))));
  const end = Math.max(start, Math.min(dayCount, Math.trunc(Math.max(fromDay, toDay))));
  const entries: RosterPickEntry[] = [];

  for (let day = start; day <= end; day += 1) {
    const workDate = isoDateUtc(year, monthIndex, day);
    const weekday = new Date(`${workDate}T00:00:00Z`).getUTCDay();
    const isSunday = weekday === 0;
    const isWeekend = isSunday || weekday === 6;
    if (pattern === "weekdays_weekend_off") entries.push({ workDate, slot: isWeekend ? "off" : workSlot });
    else if (pattern === "weekdays_only") entries.push({ workDate, slot: isWeekend ? null : workSlot });
    else if (pattern === "mon_sat_sunday_off") entries.push({ workDate, slot: isSunday ? "off" : workSlot });
    else if (pattern === "mon_sat_only") entries.push({ workDate, slot: isSunday ? null : workSlot });
    else if (pattern === "all_work") entries.push({ workDate, slot: workSlot });
    else if (pattern === "weekend_off" && isWeekend) entries.push({ workDate, slot: "off" });
    else if (pattern === "sunday_off" && isSunday) entries.push({ workDate, slot: "off" });
    else if (pattern === "clear_weekend" && isWeekend) entries.push({ workDate, slot: null });
  }
  return entries;
}
