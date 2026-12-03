import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const path = "/api/operations/payroll";

test("only matched accepted punches earn one date-effective meal allowance per workday", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const employeeId = h.employees[0].id;
  const [{ id: outletId }, { id: workOutletId }] = h.outlets;
  const post = (body, status = 200) => h.api(path, { body, cookie: h.adminCookie }, status);
  const date = (day) => `2020-01-${String(day).padStart(2, "0")}`;
  const rate = { action: "create-rate", employeeId, monthlyBaseSalary: 1_800_000, overtimeHourlyRate: 0 };
  assert.equal((await post({ ...rate, effectiveFrom: date(1), mealAllowanceDaily: 0.5 }, 422)).code, "INVALID_RATE");
  await post({ ...rate, effectiveFrom: date(1), effectiveTo: date(5), mealAllowanceDaily: 15_000 }, 201);
  await post({ ...rate, effectiveFrom: date(6), mealAllowanceDaily: 20_000 }, 201);

  for (const day of [2, 3, 4, 5, 6, 10]) {
    await h.api("/api/operations/roster", { cookie: h.adminCookie, body: {
      action: "assignment.save", employeeId, outletId: day === 6 ? workOutletId : outletId, workDate: date(day),
      shiftKey: "shift1", kind: "work", start: day === 5 ? "22:00" : "08:00", end: day === 5 ? "06:00" : "16:00",
    } });
  }
  let counter = 0;
  const insert = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date,status,deleted) VALUES (?,?,?,?,?,?,?,?,?)");
  function punch(day, type, time, options = {}) {
    insert.run(`meal-${++counter}`, employeeId, options.outletId ?? outletId, options.shiftKey ?? "shift1", type,
      `${date(options.nextDay ? day + 1 : day)}T${time}:00.000Z`, date(day), options.status ?? "Tepat waktu", options.deleted ?? 0);
  }
  punch(1, "Masuk", "01:00"); punch(1, "Pulang", "04:00");
  punch(1, "Masuk", "05:00"); punch(1, "Pulang", "09:00");
  punch(2, "Masuk", "01:00"); punch(2, "Pulang", "09:00", { status: "Ditolak" });
  punch(3, "Masuk", "01:00");
  punch(4, "Pulang", "09:00");
  punch(5, "Masuk", "15:00"); punch(5, "Pulang", "00:00", { nextDay: true });
  punch(6, "Masuk", "01:35", { outletId: workOutletId, status: "Terlambat" });
  punch(6, "Pulang", "08:30", { outletId: workOutletId });
  punch(7, "Masuk", "01:00"); punch(7, "Pulang", "09:00", { outletId: workOutletId });
  punch(8, "Masuk", "01:00"); punch(8, "Pulang", "09:00", { shiftKey: "shift2" });
  punch(9, "Masuk", "09:00"); punch(9, "Pulang", "01:00");
  punch(10, "Masuk", "01:00"); punch(10, "Pulang", "09:00", { deleted: 1 });
  const dates = `from=${date(1)}&to=${date(11)}`;
  const { preview } = await post({ action: "create-preview", outletId, dateFrom: date(1), dateTo: date(11) }, 201);
  const periodId = preview.period.id;
  await post({ action: "add-earning", periodId, employeeId, label: "Bonus", amount: 55_000 }, 201);
  const refreshed = (await post({ action: "refresh-preview", periodId })).preview;
  const slip = refreshed.slips.find((item) => item.employeeId === employeeId);
  assert.deepEqual(slip.snapshot.items.map((item) => item.mealAllowanceAmount), [15000, 0, 0, 0, 15000, 20000, 0, 0, 0, 0, 0]);
  const totals = slip.snapshot.totals;
  assert.equal(totals.mealAllowanceAmount, 50_000);
  assert.equal(totals.regularAmount, Math.round(1_800_000 * 11 / 31));
  assert.equal(slip.originalNetAmount, totals.regularAmount - totals.deductionsAmount + 50_000 + 55_000);
  assert.equal(refreshed.period.finalNetAmount, slip.originalNetAmount);

  await post({ action: "lock", periodId });
  await post({ ...rate, effectiveFrom: date(12), replaceOpenRate: true, mealAllowanceDaily: 25_000 }, 201);
  const locked = await h.api(`${path}?periodId=${periodId}&${dates}`, { cookie: h.adminCookie });
  const archived = locked.slips.find((item) => item.employeeId === employeeId);
  assert.deepEqual(archived.snapshot.totals, totals);
  assert.equal(archived.finalNetAmount, slip.originalNetAmount);
  const csv = await h.request(`${path}/export?periodId=${periodId}`, { cookie: h.adminCookie });
  assert.equal(csv.status, 200);
  const [header, row] = (await csv.text()).split("\r\n");
  assert.equal(header.split(",").at(-1), "meal_allowance_amount");
  assert.equal(row.split(",").at(-1), "50000");
  const printed = await h.request(`/api/v1/mobile/payroll/slips/${archived.id}/print`, { headers: await h.mobile(0) });
  assert.equal(printed.status, 200);
  const html = await printed.text();
  assert.match(html, /<th>Uang makan<\/th>/);
  assert.match(html, /Uang makan<\/span><b>Rp\s*50\.000/);
});
