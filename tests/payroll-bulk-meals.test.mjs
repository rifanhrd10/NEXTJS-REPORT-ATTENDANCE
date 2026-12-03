import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const path = "/api/operations/payroll";

test("bulk meal allowance reaches all active employees without rewriting pay rates or locked payroll", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const [first, second, otherOutlet] = h.employees;
  const post = (body, status = 200, cookie = h.adminCookie) => h.api(path, { body, cookie }, status);
  const load = () => h.api(`${path}?includeBulkMeals=1`, { cookie: h.adminCookie });
  const bulk = (effectiveFrom, dailyAmount, status, cookie) => post({ action: "set-bulk-meal-rate", effectiveFrom, dailyAmount }, status, cookie);
  const rate = (employee, effectiveFrom, overrides = {}) => post({ action: "create-rate", employeeId: employee.id,
    monthlyBaseSalary: 1_800_000, overtimeHourlyRate: 50_000, effectiveFrom, ...overrides }, 201);
  const day = (n) => `2020-01-0${n}`;

  await rate(first, day(1), { employeeId: first.id, mealAllowanceDaily: 12_000, effectiveTo: day(3) });
  await rate(first, day(4), { mealAllowanceDaily: 0 });
  const initialRates = (await load()).rates;
  assert.equal((await bulk(day(2), 20_000, 403, h.managerCookies[0])).code, "FORBIDDEN");
  assert.equal((await bulk(day(2), 20_000.5, 422)).code, "INVALID_RATE");
  assert.equal((await bulk(day(2), 20_000)).employeeCount, 3);
  assert.deepEqual((await load()).rates, initialRates);
  assert.equal((await load()).bulkMealRates.find((entry) => entry.employeeId === otherOutlet.id)?.dailyAmount, 20_000);
  h.db.prepare("UPDATE employees SET status='Nonaktif' WHERE id=?").run(otherOutlet.id);
  assert.equal((await bulk(day(2), 21_000)).employeeCount, 2);
  assert.equal((await load()).bulkMealRates.find((entry) => entry.employeeId === otherOutlet.id)?.dailyAmount, 20_000);
  await rate(second, day(2)); // Salary added after the bulk action still inherits it.
  const punch = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,'shift1',?,?,?)");
  for (const [employee, dates] of [[first, [1, 2, 3, 4]], [second, [2, 3, 4]]]) {
    for (const n of dates) for (const [type, time] of [["Masuk", "01:00"], ["Pulang", "09:00"]]) {
      punch.run(`${employee.id}-${n}-${type}`, employee.id, employee.outletId, type, `${day(n)}T${time}:00.000Z`, day(n));
    }
  }
  const { preview } = await post({ action: "create-preview", outletId: first.outletId, dateFrom: day(1), dateTo: day(4) }, 201);
  const periodId = preview.period.id;
  const amounts = (slips, employee) => slips.find((slip) => slip.employeeId === employee.id).snapshot.items.map((item) => item.mealAllowanceAmount);
  assert.deepEqual(amounts(preview.slips, first), [12_000, 21_000, 21_000, 0]);
  assert.deepEqual(amounts(preview.slips, second), [21_000, 21_000, 21_000]);

  // A new rate arriving after computation but before the lock must not produce a stale slip.
  const batch = h.env.DB.batch;
  h.env.DB.batch = async (statements) => {
    if (statements.some(({ sql }) => sql.startsWith("INSERT INTO payroll_slips"))) {
      h.db.prepare("UPDATE payroll_bulk_meal_rates SET daily_amount=24000,revision='changed-by-race' WHERE employee_id=? AND effective_from=?").run(second.id, day(2));
    }
    return batch(statements);
  };
  try { assert.equal((await post({ action: "lock", periodId }, 409)).code, "PAYROLL_SOURCE_CHANGED"); }
  finally { h.env.DB.batch = batch; }
  await post({ action: "lock", periodId });
  const before = (await load()).bulkMealRates;
  assert.equal((await bulk(day(2), 50_000, 409)).code, "PAYROLL_LOCKED");
  assert.deepEqual((await load()).bulkMealRates, before);
  assert.equal((await bulk(day(5), 0)).employeeCount, 2);
  const locked = await h.api(`${path}?periodId=${periodId}`, { cookie: h.adminCookie });
  assert.deepEqual(amounts(locked.slips, second), [24_000, 24_000, 24_000]);
});
