import { shiftKeys } from "./shifts";

export const MAX_ROSTER_PLAN_DAYS = 31;
export const MAX_ROSTER_COPY_ROWS = 500;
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

export function isRosterSlot(value: unknown): value is RosterSlot {
  return rosterSlots.some((slot) => slot === value);
}
