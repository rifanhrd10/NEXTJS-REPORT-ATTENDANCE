export const shiftKeys = ["shift1", "shift2", "shiftFull"] as const;
export type ShiftKey = (typeof shiftKeys)[number];
export type BaseShiftKey = Exclude<ShiftKey, "shiftFull">;
export type Shift = { name: string; start: string; end: string };
export const shiftLabels: Record<ShiftKey, string> = { shift1: "Shift 1", shift2: "Shift 2", shiftFull: "Shift Full" };

export function fullShiftHours(first: string, firstEnd: string, second: string, end: string) {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  if (![first, firstEnd, second, end].every((time) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) return undefined;
  const startMinutes = minutes(first);
  const secondMinutes = minutes(second);
  const endMinutes = minutes(end);
  const duration = endMinutes + (endMinutes <= secondMinutes ? 1440 : 0) + (secondMinutes < startMinutes ? 1440 : 0) - startMinutes;
  const firstDuration = (minutes(firstEnd) - startMinutes + 1440) % 1440;
  return firstDuration > 0 && duration >= firstDuration && duration < 1440 ? { start: first, end } : undefined;
}

export function outletShift(shifts: Record<BaseShiftKey, Shift> | undefined, key: ShiftKey): Shift | undefined {
  if (!shifts) return undefined;
  if (key !== "shiftFull") return shifts[key];
  const hours = fullShiftHours(shifts.shift1.start, shifts.shift1.end, shifts.shift2.start, shifts.shift2.end);
  return hours && { name: shiftLabels.shiftFull, ...hours };
}
