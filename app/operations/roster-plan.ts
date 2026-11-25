export const MAX_ROSTER_PLAN_DAYS = 31;
export const rosterSlots = ["shift1", "shift2", "off"] as const;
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

export function isRosterSlot(value: unknown): value is RosterSlot {
  return value === "shift1" || value === "shift2" || value === "off";
}
