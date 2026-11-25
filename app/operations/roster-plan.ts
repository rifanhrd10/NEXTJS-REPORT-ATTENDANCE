export const MAX_ROSTER_PLAN_DAYS = 31;
export const rosterSlots = ["shift1", "shift2", "off"] as const;
export type RosterSlot = (typeof rosterSlots)[number];
export type RosterPlanDay = { workDate: string; slot: RosterSlot };

export function isRosterSlot(value: unknown): value is RosterSlot {
  return value === "shift1" || value === "shift2" || value === "off";
}
