import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const payroll = "/api/operations/payroll";

test("custom earnings stay with the selected employee and period through refresh, lock, print, and export", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const post = (body, status = 200, cookie = h.adminCookie) => h.api(payroll, { cookie, body }, status);
  const [first, second, otherOutletEmployee] = h.employees;
  for (const { id: employeeId } of [first, second]) {
    await post({ action: "create-rate", employeeId, monthlyBaseSalary: 1_800_000, overtimeHourlyRate: 0, effectiveFrom: "2020-01-01" }, 201);
  }
  const createPreview = (dateFrom, dateTo) => post({ action: "create-preview", outletId: first.outletId, dateFrom, dateTo }, 201);
  const { preview: initial } = await createPreview("2020-01-01", "2020-01-31");
  const { preview: other } = await createPreview("2020-02-01", "2020-02-29");
  const periodId = initial.period.id;
  const add = { action: "add-earning", periodId, employeeId: first.id, label: "Bonus capai target", amount: 150_000 };
  assert.equal((await post(add, 403, h.managerCookies[0])).code, "FORBIDDEN");
  assert.equal((await post({ ...add, employeeId: otherOutletEmployee.id }, 422)).code, "PAYROLL_ADDITION_EMPLOYEE");
  assert.equal((await post({ ...add, amount: 15.5 }, 422)).code, "INVALID_ADDITION_AMOUNT");
  const { additionId } = await post(add, 201);
  const { additionId: secondItemId } = await post({ ...add, label: "Uang makan & transport", amount: 50_000 }, 201);
  const { additionId: removedId } = await post({ ...add, label: "Item dibatalkan", amount: 25_000 }, 201);
  const edit = { action: "edit-earning", periodId, additionId, label: "Bonus capai target", amount: 175_000 };
  assert.equal((await post({ ...edit, periodId: other.period.id }, 404)).code, "PAYROLL_ADDITION_NOT_FOUND");
  await post(edit);
  await post({ action: "delete-earning", periodId, additionId: removedId });
  const { preview } = await post({ action: "refresh-preview", periodId });
  const expected = [{ id: additionId, label: add.label, amount: 175_000 }, { id: secondItemId, label: "Uang makan & transport", amount: 50_000 }];
  assert.equal(preview.period.finalNetAmount, 3_825_000);
  const getSlip = (slips, employeeId) => slips.find(slip => slip.employeeId === employeeId);
  assert.deepEqual(getSlip(preview.slips, first.id).snapshot.additions, expected);
  assert.equal(getSlip(preview.slips, second.id).originalNetAmount, 1_800_000);
  assert.equal((await post({ action: "refresh-preview", periodId: other.period.id })).preview.period.finalNetAmount, 3_600_000);

  // The admin panel reloads GET after saving additions rather than posting refresh-preview.
  const reloaded = await h.api(`${payroll}?periodId=${periodId}&from=2020-01-01&to=2020-01-31`, { cookie: h.adminCookie });
  assert.deepEqual(getSlip(reloaded.preview.slips, first.id).snapshot.additions, expected);
  assert.equal(reloaded.preview.period.finalNetAmount, 3_825_000);

  // Simulate an edit arriving after the lock calculation, before the atomic DB batch.
  const batch = h.env.DB.batch;
  h.env.DB.batch = async (statements) => {
    if (statements.some(({ sql }) => sql.startsWith("INSERT INTO payroll_slips"))) {
      h.db.prepare("UPDATE payroll_additions SET amount=? WHERE id=?").run(180_000, additionId);
    }
    return batch(statements);
  };
  try {
    assert.equal((await post({ action: "lock", periodId }, 409)).code, "PAYROLL_SOURCE_CHANGED");
  } finally {
    h.env.DB.batch = batch;
  }
  await post({ action: "lock", periodId });
  expected[0].amount = 180_000;
  const locked = await h.api(`${payroll}?periodId=${periodId}&from=2020-01-01&to=2020-01-31`, { cookie: h.adminCookie });
  const slip = getSlip(locked.slips, first.id);
  assert.deepEqual(slip.snapshot.additions, expected);
  assert.equal(slip.finalNetAmount, 2_030_000);
  assert.equal(getSlip(locked.slips, second.id).finalNetAmount, 1_800_000);
  assert.equal(locked.periods.find(({ id }) => id === periodId).finalNetAmount, 3_830_000);
  assert.equal((await post(edit, 409)).code, "PAYROLL_ALREADY_LOCKED");
  assert.throws(() => h.db.prepare("DELETE FROM payroll_additions WHERE id=?").run(additionId), /PAYROLL_ALREADY_LOCKED/);

  const printed = await h.request(`/api/v1/mobile/payroll/slips/${slip.id}/print`, { headers: await h.mobile(0) });
  assert.equal(printed.status, 200);
  const html = await printed.text();
  assert.match(html, /Bonus capai target.*180\.000/);
  assert.match(html, /Uang makan &amp; transport.*50\.000/);
  assert.match(html, /Total akhir.*2\.030\.000/);
  const csv = await h.request(`${payroll}/export?periodId=${periodId}`, { cookie: h.adminCookie });
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /2030000,0,2030000,IDR,230000,180000: Bonus capai target \| 50000: Uang makan & transport/);
});
