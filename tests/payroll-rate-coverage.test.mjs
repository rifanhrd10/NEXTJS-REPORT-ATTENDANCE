import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const payroll = "/api/operations/payroll";

test("a partial salary reports the work dates without a rate and preserves its prorated base", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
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
