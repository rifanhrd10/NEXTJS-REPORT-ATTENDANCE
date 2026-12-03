export function effectiveMealAmount(
  individual: { mealAllowanceDaily: number | null; effectiveFrom: string } | undefined,
  bulk: { dailyAmount: number; effectiveFrom: string } | undefined,
) {
  if (individual?.mealAllowanceDaily != null && (!bulk || individual.effectiveFrom > bulk.effectiveFrom)) {
    return individual.mealAllowanceDaily;
  }
  return bulk?.dailyAmount ?? 0;
}
