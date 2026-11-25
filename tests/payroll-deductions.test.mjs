import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const path = "/api/operations/payroll";
const defaultRates = { late30: 50, late60: 75, lateOver60: 100, early30: 50, early60: 75, earlyOver60: 100, missingPunch: 250, unexcused: 500 };

test("percentage deductions follow completed roster days, outlet versions, and immutable slips", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const [employee] = h.employees;
  const outletId = employee.outletId;
  const post = (body, status = 200, cookie = h.adminCookie) => h.api(path, { cookie, body }, status);
  const rules = { action: "save-deduction-policy", outletId, effectiveFrom: "2020-04-02", basisPoints: defaultRates };
  await post({ action: "create-rate", employeeId: employee.id, effectiveFrom: "2020-04-01", monthlyBaseSalary: 1_800_000, overtimeHourlyRate: 0 }, 201);

  assert.equal((await post(rules, 403, h.managerCookies[0])).code, "FORBIDDEN");
  assert.equal((await post({ ...rules, basisPoints: { ...defaultRates, early60: 75.5 } }, 422)).code, "INVALID_FIELD");
  await post(rules);
  await post({ ...rules, effectiveFrom: "2020-04-09", basisPoints: { ...defaultRates, late30: 0, early30: 125 } });
  assert.deepEqual((await h.api(path, { cookie: h.managerCookies[1] })).deductionPolicies, []);
  assert.deepEqual((await h.api(path, { cookie: h.managerCookies[0] })).deductionPolicies.map(p => [p.effectiveFrom, p.basisPoints.late30]), [["2020-04-09", 0], ["2020-04-02", 50]]);

  const rows = [
    ["01", "01:30", "08:30", 18_000], // default percentages before any custom policy
    ["02", "01:30", "08:30", 18_000],
    ["03", "01:31", "07:59", 31_500],
    ["04", "02:00", "08:00", 27_000],
    ["05", "02:01", null, 45_000], // one missing punch, no additional lateness
    ["06", null, null, 90_000],
    ["07", null, null, 0], // approved leave
    ["08", "02:01", "07:59", 36_000],
    ["09", "01:01", "08:59", 22_500], // zero for lateness, edited early rate
    ["10", null, "09:00", 45_000],
    ["11", "01:00", "09:00", 0],
  ];
  const insert = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date,late_minutes) VALUES (?,?,?,?,?,?,?,?)");
  for (const [day, checkIn, checkOut] of rows) {
    const workDate = `2020-04-${day}`;
    await h.api("/api/operations/roster", { cookie: h.adminCookie, body: { action: "assignment.save", employeeId: employee.id, outletId, workDate, shiftKey: "shift1", kind: "work", start: "08:00", end: "16:00", reason: "Fixture potongan presensi" } });
    if (checkIn) insert.run(`in-${day}`, employee.id, outletId, "shift1", "Masuk", `${workDate}T${checkIn}:00.000Z`, workDate, day === "01" ? 30 : 0);
    if (checkOut) insert.run(`out-${day}`, employee.id, outletId, "shift1", "Pulang", `${workDate}T${checkOut}:00.000Z`, workDate, 0);
  }
  await h.api("/api/operations/requests?from=2020-04-07&to=2020-04-07", { cookie: h.adminCookie });
  h.db.prepare("INSERT INTO workforce_requests (id,employee_id,outlet_id,kind,start_date,end_date,reason,status,paid,created_by_type) VALUES ('paid-leave',?,?,'leave','2020-04-07','2020-04-07','Approved leave','approved',1,'employee')").run(employee.id, outletId);
  h.db.prepare("INSERT INTO workforce_absences (id,request_id,employee_id,outlet_id,work_date,kind,paid) VALUES ('absence','paid-leave',?,?,'2020-04-07','leave',1)").run(employee.id, outletId);

  const { preview } = await post({ action: "create-preview", outletId, dateFrom: "2020-04-01", dateTo: "2020-04-11" }, 201);
  const { items, totals } = preview.slips[0].snapshot;
  assert.deepEqual(items.map(item => [item.workDate.slice(-2), item.deductionsAmount]), rows.map(([day, , , amount]) => [day, amount]));
  assert.equal(items[0].regularAmount, 60_000, "lateness does not forfeit calendar pay");
  assert.deepEqual(items[8].deductionLines.map(line => [line.key, line.basisPoints, line.amount]), [["late30", 0, 0], ["early30", 125, 22_500]]);
  assert.equal(totals.originalNetAmount, totals.regularAmount - rows.reduce((sum, [, , , amount]) => sum + amount, 0));

  const periodId = preview.period.id;
  await post({ action: "lock", periodId });
  const read = () => h.api(`${path}?from=2020-04-01&to=2020-04-11&periodId=${periodId}`, { cookie: h.adminCookie });
  const savedSlip = (await read()).slips[0];
  assert.deepEqual(savedSlip.snapshot.items, items);
  await post({ ...rules, basisPoints: { ...defaultRates, missingPunch: 0 } });
  const updated = await read();
  assert.equal(updated.deductionPolicies.find(p => p.effectiveFrom === rules.effectiveFrom).basisPoints.missingPunch, 0);
  assert.deepEqual(updated.slips[0], savedSlip);
});
