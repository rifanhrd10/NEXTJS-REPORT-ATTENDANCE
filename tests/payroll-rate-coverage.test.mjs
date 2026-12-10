import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createHarness } from "./crud-harness.mjs";

const payroll = "/api/operations/payroll";
let h;
before(async () => { h = await createHarness(); });
after(() => h?.db.close());

test("a partial salary reports the work dates without a rate and preserves its prorated base", async () => {
  const [partial, missing] = h.employees;
  const post = (path, body, status = 200) => h.api(path, { cookie: h.adminCookie, body }, status);
  await post(payroll, { action: "create-rate", employeeId: partial.id, monthlyBaseSalary: 1_800_000, overtimeHourlyRate: 0, effectiveFrom: "2020-12-03" }, 201);
  for (const workDate of ["2020-12-01", "2020-12-02"]) {
    await post("/api/operations/roster", { action: "assignment.save", employeeId: partial.id, outletId: partial.outletId,
      workDate, shiftKey: "shift1", kind: "work", start: "08:00", end: "16:00" });
  }
  h.db.prepare("UPDATE employees SET created_at='2020-11-25 00:00:00' WHERE id=?").run(missing.id);
  const { preview } = await post(payroll, { action: "create-preview", outletId: partial.outletId, dateFrom: "2020-12-01", dateTo: "2020-12-31" }, 201);
  const warnings = new Map(preview.missingRateEmployees.map((entry) => [entry.id, entry]));
  assert.deepEqual(warnings.get(partial.id).uncoveredWorkDates, ["2020-12-01", "2020-12-02"]);
  assert.ok(warnings.has(missing.id));
  assert.equal(warnings.get(missing.id).uncoveredWorkDates, undefined);
  const slip = preview.slips.find(({ employeeId }) => employeeId === partial.id);
  assert.equal(slip.snapshot.totals.regularAmount, 1_683_871);
  assert.equal(slip.snapshot.items[0].workDate, "2020-12-03");
  const blocked = await post(payroll, { action: "lock", periodId: preview.period.id }, 409);
  assert.equal(blocked.code, "PAYROLL_RATE_MISSING");
  assert.deepEqual(blocked.details.employees.find(({ id }) => id === partial.id).uncoveredWorkDates, ["2020-12-01", "2020-12-02"]);
});

test("overwriteUnlockedOverlap replaces unlocked overlapping fragments without altering locked payroll", async () => {
  const employee = h.employees[2];
  const post = (body, status = 200) => h.api(payroll, { cookie: h.adminCookie, body }, status);

  await post({
    action: "create-rate",
    employeeId: employee.id,
    monthlyBaseSalary: 1_800_000,
    overtimeHourlyRate: 0,
    effectiveFrom: "2020-12-08",
    effectiveTo: "2020-12-08",
  }, 201);

  const overlapErr = await post({
    action: "create-rate",
    employeeId: employee.id,
    monthlyBaseSalary: 1_800_000,
    overtimeHourlyRate: 0,
    effectiveFrom: "2020-12-01",
  }, 409);
  assert.equal(overlapErr.code, "RATE_OVERLAP");

  await post({
    action: "create-rate",
    employeeId: employee.id,
    monthlyBaseSalary: 1_800_000,
    overtimeHourlyRate: 0,
    effectiveFrom: "2020-12-01",
    overwriteUnlockedOverlap: true,
  }, 201);

  const { preview } = await post({
    action: "create-preview",
    outletId: employee.outletId,
    dateFrom: "2020-12-01",
    dateTo: "2020-12-31",
  }, 201);
  assert.deepEqual(preview.missingRateEmployees, []);
  const slip = preview.slips.find(({ employeeId }) => employeeId === employee.id);
  assert.equal(slip.snapshot.totals.regularAmount, 1_800_000);

  await post({ action: "lock", periodId: preview.period.id }, 200);

  const lockedRes = await h.request(payroll, {
    cookie: h.adminCookie,
    body: {
      action: "create-rate",
      employeeId: employee.id,
      monthlyBaseSalary: 2_200_000,
      overtimeHourlyRate: 0,
      effectiveFrom: "2020-12-01",
      overwriteUnlockedOverlap: true,
    },
  });
  assert.equal(lockedRes.status, 409);
  const lockedPayload = await lockedRes.json();
  assert.ok(lockedPayload.code === "PAYROLL_LOCKED" || lockedPayload.code === "RATE_OVERLAP");

  const lockedSlips = await h.api(`${payroll}?periodId=${preview.period.id}&from=2020-12-01&to=2020-12-31`, { cookie: h.adminCookie });
  assert.equal(lockedSlips.slips[0].originalNetAmount, 1_800_000);
});

test("set-bulk-employee-rates sets base salary, overtime, and meal allowance atomically across employees", async () => {
  const [first, second, lockedThird] = h.employees;

  // Outlet Manager is forbidden from modifying salary rights.
  await h.api(payroll, {
    cookie: h.managerCookies[0],
    body: {
      action: "set-bulk-employee-rates",
      employeeIds: [first.id, second.id],
      monthlyBaseSalary: 2_400_000,
      overtimeHourlyRate: 20_000,
      mealAllowanceDaily: 15_000,
      effectiveFrom: "2021-01-01",
    },
  }, 403);

  // Admin can bulk-assign rights to multiple active employees in one request.
  const bulkRes = await h.api(payroll, {
    cookie: h.adminCookie,
    body: {
      action: "set-bulk-employee-rates",
      employeeIds: [first.id, second.id],
      monthlyBaseSalary: 2_400_000,
      overtimeHourlyRate: 20_000,
      mealAllowanceDaily: 15_000,
      effectiveFrom: "2021-01-01",
      overwriteUnlockedOverlap: true,
    },
  }, 201);
  assert.equal(bulkRes.employeeCount, 2);

  const list = await h.api(`${payroll}?from=2021-01-01&to=2021-01-31`, { cookie: h.adminCookie });
  const rateForFirst = list.rates.find((r) => r.employeeId === first.id && r.effectiveFrom === "2021-01-01");
  const rateForSecond = list.rates.find((r) => r.employeeId === second.id && r.effectiveFrom === "2021-01-01");
  assert.equal(rateForFirst?.monthlyBaseSalary, 2_400_000);
  assert.equal(rateForFirst?.overtimeHourlyRate, 20_000);
  assert.equal(rateForFirst?.mealAllowanceDaily, 15_000);
  assert.equal(rateForSecond?.monthlyBaseSalary, 2_400_000);

  // Bulk write overlapping a locked employee period rejects atomically without partially writing the other employee.
  const atomicReject = await h.request(payroll, {
    cookie: h.adminCookie,
    body: {
      action: "set-bulk-employee-rates",
      employeeIds: [first.id, lockedThird.id],
      monthlyBaseSalary: 3_000_000,
      overtimeHourlyRate: 25_000,
      effectiveFrom: "2020-12-01",
      overwriteUnlockedOverlap: true,
    },
  });
  assert.equal(atomicReject.status, 409);
  const afterReject = await h.api(`${payroll}?from=2020-12-01&to=2020-12-31`, { cookie: h.adminCookie });
  assert.equal(afterReject.rates.some((r) => r.employeeId === first.id && r.monthlyBaseSalary === 3_000_000), false);
});
