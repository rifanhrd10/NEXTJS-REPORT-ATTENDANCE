import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const path = "/api/operations/payroll";
const terms = { monthlyBaseSalary: 2_500_000, overtimeHourlyRate: 35_000, effectiveFrom: "2080-02-01", effectiveTo: "2080-02-28" };

test("scheduled rates can be corrected or canceled without changing active rates and locked pay", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const employeeId = h.employees[0].id;
  const outletId = h.outlets[0].id;
  const post = (body, status = 200, cookie = h.adminCookie) => h.api(path, { body, cookie }, status);
  const rates = async () => (await h.api(path, { cookie: h.adminCookie })).rates.filter((rate) => rate.employeeId === employeeId);
  const create = (overrides = {}) => post({ action: "create-rate", employeeId, ...terms, ...overrides }, 201);
  const active = await create({ effectiveFrom: "2020-01-01", effectiveTo: "2080-01-31", monthlyBaseSalary: 1_800_000 });
  const scheduled = await create({ mealAllowanceDaily: 15_000 });
  await create({ effectiveFrom: "2080-03-01", effectiveTo: "2080-03-31" });
  const edit = { action: "edit-scheduled-rate", rateId: scheduled.rateId, ...terms, monthlyBaseSalary: 2_750_000, overtimeHourlyRate: 45_000 };
  const cancel = { action: "cancel-scheduled-rate", rateId: scheduled.rateId };

  const before = await rates();
  for (const action of [edit, cancel]) {
    assert.equal((await post(action, 403, h.managerCookies[0])).code, "FORBIDDEN");
    assert.equal((await post({ ...action, rateId: active.rateId }, 409)).code, "RATE_ALREADY_EFFECTIVE");
  }
  assert.equal((await post({ ...edit, effectiveFrom: "2020-02-01" }, 409)).code, "RATE_ALREADY_EFFECTIVE");
  assert.equal((await post({ ...edit, effectiveTo: "2080-03-02" }, 409)).code, "RATE_OVERLAP");
  assert.deepEqual(await rates(), before, "overlap must roll back removal of the original rate");

  const correction = await post(edit);
  assert.notEqual(correction.rateId, scheduled.rateId, "a lock computed with the prior identity must become stale");
  const corrected = (await rates()).find(({ id }) => id === correction.rateId);
  assert.deepEqual(corrected, { id: correction.rateId, employeeId, payrollOutletId: outletId,
    ...terms, monthlyBaseSalary: edit.monthlyBaseSalary, overtimeHourlyRate: edit.overtimeHourlyRate, mealAllowanceDaily: 15_000, createdAt: corrected.createdAt });
  assert.equal((await post(cancel, 404)).code, "MONTHLY_RATE_NOT_FOUND");
  await post({ ...cancel, rateId: correction.rateId });
  assert.deepEqual(await rates(), before.filter(({ id }) => id !== scheduled.rateId), "cancel preserves all other versions and their dates");

  const guarded = await create();
  const lockedDate = "2080-04-01";
  const actor = h.db.prepare("SELECT created_by_admin_id AS id FROM payroll_rates WHERE id=?").get(active.rateId).id;
  // Normal payroll only locks elapsed periods; seed the lock directly to cover the write-side guard.
  h.db.prepare(`INSERT INTO payroll_periods (id,outlet_id,date_from,date_to,status,created_by_admin_id) VALUES ('future-lock',?,?,?,'locked',?)`)
    .run(outletId, lockedDate, lockedDate, actor);
  const lockDay = h.db.prepare("INSERT INTO payroll_period_days (outlet_id,work_date,period_id) VALUES (?,?,'future-lock')");
  lockDay.run(outletId, lockedDate);
  const priorGuard = await rates();
  assert.equal((await post({ ...edit, rateId: guarded.rateId, effectiveFrom: lockedDate, effectiveTo: lockedDate }, 409)).code, "PAYROLL_LOCKED");
  lockDay.run(outletId, terms.effectiveFrom);
  assert.equal((await post({ ...edit, rateId: guarded.rateId }, 409)).code, "RATE_CHANGE_CONFLICT");
  assert.equal((await post({ ...cancel, rateId: guarded.rateId }, 409)).code, "RATE_CHANGE_CONFLICT");
  assert.deepEqual(await rates(), priorGuard, "guarded dates must retain their original rates");
});
