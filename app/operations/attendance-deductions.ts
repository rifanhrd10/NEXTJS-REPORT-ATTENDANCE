export const deductionRules = [
  { key: "late30", label: "Terlambat 1–30 menit", basisPoints: 50 },
  { key: "late60", label: "Terlambat 31–60 menit", basisPoints: 75 },
  { key: "lateOver60", label: "Terlambat >60 menit", basisPoints: 100 },
  { key: "early30", label: "Pulang cepat 1–30 menit", basisPoints: 50 },
  { key: "early60", label: "Pulang cepat 31–60 menit", basisPoints: 75 },
  { key: "earlyOver60", label: "Pulang cepat >60 menit", basisPoints: 100 },
  { key: "missingPunch", label: "Tidak absen masuk atau pulang", basisPoints: 250 },
  { key: "unexcused", label: "Tanpa keterangan", basisPoints: 500 },
] as const;

export type DeductionKey = (typeof deductionRules)[number]["key"];
export type DeductionRates = Record<DeductionKey, number>;
export type AttendanceDeductionPolicy = {
  outletId: string;
  effectiveFrom: string;
  monthlyBaseSalary: number;
  basisPoints: DeductionRates;
};

export function deductionAmount(baseSalary: number, basisPoints: number) {
  return Math.round(baseSalary * basisPoints / 10_000);
}
