import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";
import { build } from "esbuild";
import { createHarness } from "./crud-harness.mjs";

const { outputFiles } = await build({
  entryPoints: ["./app/operations/payroll-period.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const periodMod = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), periodMod, periodMod.exports);
const {
  isValidCutoffDay,
  payrollPeriodBounds,
  defaultPayrollMonthForToday,
  payrollCycleForDate,
  formatCutoffLabel,
} = periodMod.exports;

const payroll = "/api/operations/payroll";
let h;
before(async () => { h = await createHarness(); });
after(() => h?.db.close());

test("payrollPeriodBounds, payrollCycleForDate, and defaultPayrollMonthForToday compute cut-off ranges cleanly", () => {
  assert.equal(isValidCutoffDay(null), false);
  assert.equal(isValidCutoffDay(25), true);
  assert.equal(isValidCutoffDay(28), true);
  assert.equal(isValidCutoffDay(29), false);
  assert.equal(isValidCutoffDay(0), false);
  assert.equal(isValidCutoffDay(15.5), false);

  assert.deepEqual(payrollPeriodBounds("2026-12", null), { from: "2026-12-01", to: "2026-12-31", dayCount: 31 });
  assert.deepEqual(payrollPeriodBounds("2026-12", 25), { from: "2026-11-26", to: "2026-12-25", dayCount: 30 });
  assert.deepEqual(payrollPeriodBounds("2026-03", 25), { from: "2026-02-26", to: "2026-03-25", dayCount: 28 });
  assert.deepEqual(payrollPeriodBounds("2026-01", 20), { from: "2025-12-21", to: "2026-01-20", dayCount: 31 });

  assert.deepEqual(payrollCycleForDate("2026-12-20", 25), { from: "2026-11-26", to: "2026-12-25", dayIndex: 25, cycleLength: 30 });
  assert.deepEqual(payrollCycleForDate("2026-12-26", 25), { from: "2026-12-26", to: "2027-01-25", dayIndex: 1, cycleLength: 31 });

  assert.equal(defaultPayrollMonthForToday("2026-12-25", 25), "2026-12");
  assert.equal(defaultPayrollMonthForToday("2026-12-26", 25), "2027-01");
  assert.equal(defaultPayrollMonthForToday("2026-12-26", null), "2026-12");

  assert.equal(formatCutoffLabel(null), "Akhir bulan");
  assert.equal(formatCutoffLabel(25), "Tgl 25");
});

test("save-cutoff-setting enforces role, validates 1..28, persists per outlet, and prorates full cycle to 100%", async () => {
  const employee = h.employees[0];
  const outletId = employee.outletId;

  // Outlet Manager cannot configure cut-off.
  await h.api(payroll, {
    cookie: h.managerCookies[0],
    body: { action: "save-cutoff-setting", outletId, cutoffDay: 25 },
  }, 403);

  // Days > 28 or non-integers are rejected.
  await h.api(payroll, {
    cookie: h.adminCookie,
    body: { action: "save-cutoff-setting", outletId, cutoffDay: 29 },
  }, 422);
  await h.api(payroll, {
    cookie: h.adminCookie,
    body: { action: "save-cutoff-setting", outletId, cutoffDay: 15.5 },
  }, 422);

  // Admin sets cut-off day 25 on the outlet.
  const saved = await h.api(payroll, {
    cookie: h.adminCookie,
    body: { action: "save-cutoff-setting", outletId, cutoffDay: 25 },
  }, 200);
  assert.equal(saved.setting.outletId, outletId);
  assert.equal(saved.setting.cutoffDay, 25);

  const fetched = await h.api(`${payroll}?from=2026-02-26&to=2026-03-25`, { cookie: h.adminCookie });
  const outletSetting = fetched.cutoffSettings.find((item) => item.outletId === outletId);
  assert.equal(outletSetting?.cutoffDay, 25);

  // Set base salary and run full cut-off cycle across Feb 26 - Mar 25, 2026 (28 days across 28-day Feb & 31-day Mar).
  await h.api(payroll, {
    cookie: h.adminCookie,
    body: {
      action: "create-rate",
      employeeId: employee.id,
      monthlyBaseSalary: 2_800_000,
      overtimeHourlyRate: 0,
      effectiveFrom: "2026-02-26",
      overwriteUnlockedOverlap: true,
    },
  }, 201);

  const { preview } = await h.api(payroll, {
    cookie: h.adminCookie,
    body: { action: "create-preview", outletId, dateFrom: "2026-02-26", dateTo: "2026-03-25" },
  }, 201);
  const slip = preview.slips.find((entry) => entry.employeeId === employee.id);
  assert.equal(slip.snapshot.totals.regularAmount, 2_800_000);

  // Resetting to null restores Akhir bulan.
  const reset = await h.api(payroll, {
    cookie: h.adminCookie,
    body: { action: "save-cutoff-setting", outletId, cutoffDay: null },
  }, 200);
  assert.equal(reset.setting.cutoffDay, null);
});
