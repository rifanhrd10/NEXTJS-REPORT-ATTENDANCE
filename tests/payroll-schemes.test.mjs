import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createHarness } from "./crud-harness.mjs";

const payrollPath = "/api/operations/payroll";
const deductionRates = { late30: 50, late60: 75, lateOver60: 100, early30: 50, early60: 75, earlyOver60: 100, missingPunch: 250, unexcused: 500 };

let h;
before(async () => { h = await createHarness(); });
after(() => h?.db.close());
const post = (body, expected = 200) => h.api(payrollPath, { cookie: h.adminCookie, body }, expected);

function rate(employeeId, effectiveFrom, overrides = {}) {
  return {
    action: "create-rate",
    employeeId,
    salaryScheme: "monthly",
    monthlyBaseSalary: 1_800_000,
    overtimeHourlyRate: 20_000,
    lateGraceMinutes: 10,
    lateDeduction: 10_000,
    forfeitAfterMinutes: 20,
    currency: "IDR",
    effectiveFrom,
    effectiveTo: null,
    ...overrides,
  };
}

function attendance(db, { id, employeeId, outletId, workDate, type, time, lateMinutes = 0 }) {
  db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date,late_minutes) VALUES (?,?,?,?,?,?,?,?)")
    .run(id, employeeId, outletId, "shift1", type, `${workDate}T${time}:00.000Z`, workDate, lateMinutes);
}

function roster(h, employeeId, outletId, workDate) {
  return h.api("/api/operations/roster", { cookie: h.adminCookie, body: { action: "assignment.save", employeeId, outletId, workDate, shiftKey: "shift1", kind: "work", start: "08:00", end: "16:00", reason: "Fixture skema payroll" } });
}

test("daily and monthly schemes share an outlet while monthly calendar shares total exactly", async () => {
  const [monthlyEmployee, dailyEmployee] = h.employees;
  const outletId = h.outlets[0].id;

  assert.equal((await post(rate(monthlyEmployee.id, "2020-01-01", { regularDailyRate: 125_000 }), 422)).code, "INVALID_SALARY_SCHEME");
  await post(rate(monthlyEmployee.id, "2020-01-01"), 201);
  await post(rate(dailyEmployee.id, "2020-01-01", { salaryScheme: "daily", monthlyBaseSalary: undefined, regularDailyRate: 150_000 }), 201);
  const listed = await h.api(`${payrollPath}?from=2020-01-01&to=2020-01-31`, { cookie: h.adminCookie });
  assert.deepEqual(listed.rates.map(({ employeeId, salaryScheme, monthlyBaseSalary, payrollOutletId }) => [employeeId, salaryScheme, monthlyBaseSalary, payrollOutletId]).sort(), [
    [dailyEmployee.id, "daily", null, null],
    [monthlyEmployee.id, "monthly", 1_800_000, outletId],
  ].sort());

  await roster(h, dailyEmployee.id, outletId, "2020-01-05");
  attendance(h.db, { id: "daily-in", employeeId: dailyEmployee.id, outletId, workDate: "2020-01-05", type: "Masuk", time: "01:00" });
  attendance(h.db, { id: "daily-out", employeeId: dailyEmployee.id, outletId, workDate: "2020-01-05", type: "Pulang", time: "09:00" });

  const first = (await post({ action: "create-preview", outletId, dateFrom: "2020-01-01", dateTo: "2020-01-15" }, 201)).preview;
  const second = (await post({ action: "create-preview", outletId, dateFrom: "2020-01-16", dateTo: "2020-01-31" }, 201)).preview;
  const monthlyFirst = first.slips.find((slip) => slip.employeeId === monthlyEmployee.id);
  const monthlySecond = second.slips.find((slip) => slip.employeeId === monthlyEmployee.id);
  assert.equal(monthlyFirst.snapshot.salaryScheme, "monthly");
  assert.equal(monthlySecond.snapshot.salaryScheme, "monthly");
  assert.equal(monthlyFirst.snapshot.totals.regularAmount + monthlySecond.snapshot.totals.regularAmount, 1_800_000);
  assert.equal(monthlyFirst.snapshot.items.length, 15, "monthly employees are paid for calendar days without a roster");
  assert.equal(monthlySecond.snapshot.items.length, 16);
  assert.ok(monthlyFirst.snapshot.items.every((item) => item.monthlyBaseSalary === 1_800_000));
  assert.equal(first.slips.find((slip) => slip.employeeId === dailyEmployee.id).snapshot.totals.regularAmount, 150_000);
  for (const { period } of [first, second]) await post({ action: "lock", periodId: period.id });
  const locked = await h.api(`${payrollPath}?periodId=${first.period.id}`, { cookie: h.adminCookie });
  const monthlyLocked = locked.slips.find((slip) => slip.employeeId === monthlyEmployee.id);
  assert.equal(monthlyLocked.snapshot.salaryScheme, "monthly");
  assert.equal(monthlyLocked.originalNetAmount, monthlyFirst.originalNetAmount);
  assert.equal((await post(rate(monthlyEmployee.id, "2020-01-16", { replaceOpenRate: true }), 409)).code, "RATE_OVERLAP");
  assert.deepEqual((await h.api(`${payrollPath}?periodId=${first.period.id}`, { cookie: h.adminCookie })).slips.find((slip) => slip.employeeId === monthlyEmployee.id), monthlyLocked);
});

test("monthly absence and attendance deductions use the employee salary basis without forfeiting calendar pay", async () => {
  const employee = h.employees[0];
  const outletId = employee.outletId;
  await post(rate(employee.id, "2020-04-01", { replaceOpenRate: true }), 201);
  await post({ action: "save-deduction-policy", outletId, effectiveFrom: "2020-04-01", monthlyBaseSalary: 2_000_000, basisPoints: deductionRates });

  await roster(h, employee.id, outletId, "2020-04-02");
  attendance(h.db, { id: "late-in", employeeId: employee.id, outletId, workDate: "2020-04-02", type: "Masuk", time: "01:30", lateMinutes: 30 });
  attendance(h.db, { id: "late-out", employeeId: employee.id, outletId, workDate: "2020-04-02", type: "Pulang", time: "09:00" });
  await roster(h, employee.id, outletId, "2020-04-03");
  attendance(h.db, { id: "missing-out-in", employeeId: employee.id, outletId, workDate: "2020-04-03", type: "Masuk", time: "01:00" });

  await h.api("/api/operations/requests?from=2020-04-07&to=2020-04-07", { cookie: h.adminCookie });
  h.db.prepare("INSERT INTO workforce_requests (id,employee_id,outlet_id,kind,start_date,end_date,reason,status,paid,created_by_type) VALUES ('monthly-unpaid',?,?,'permission','2020-04-07','2020-04-07','Izin tidak dibayar','approved',0,'employee')").run(employee.id, outletId);
  h.db.prepare("INSERT INTO workforce_absences (id,request_id,employee_id,outlet_id,work_date,kind,paid) VALUES ('monthly-absence','monthly-unpaid',?,?,'2020-04-07','permission',0)").run(employee.id, outletId);

  const { preview } = await post({ action: "create-preview", outletId, dateFrom: "2020-04-01", dateTo: "2020-04-30" }, 201);
  const slip = preview.slips.find((entry) => entry.employeeId === employee.id);
  const late = slip.snapshot.items.find((item) => item.workDate === "2020-04-02");
  const missing = slip.snapshot.items.find((item) => item.workDate === "2020-04-03");
  const absent = slip.snapshot.items.find((item) => item.workDate === "2020-04-07");
  assert.deepEqual(late.deductionLines.map(({ key, amount }) => [key, amount]), [["late30", 9_000]]);
  assert.deepEqual(missing.deductionLines.map(({ key, amount }) => [key, amount]), [["missingPunch", 45_000]]);
  assert.equal(late.regularAmount, 60_000);
  assert.equal(missing.regularAmount, 60_000, "missing checkout is a deduction, not loss of monthly calendar pay");
  assert.equal(absent.regularAmount, 0, "approved unpaid absence excludes that date's calendar share");
  assert.equal(slip.snapshot.totals.regularAmount, 1_740_000);
  assert.equal(slip.snapshot.totals.deductionsAmount, 54_000);
  assert.equal(slip.snapshot.totals.originalNetAmount, 1_686_000);
  await post({ action: "lock", periodId: preview.period.id });
});

test("monthly payroll stays with the captured home outlet and explicit replacement is date effective", async () => {
  const employee = h.employees[0];
  const homeOutletId = h.outlets[0].id;
  const otherOutletId = h.outlets[1].id;

  await post(rate(employee.id, "2020-05-01", { replaceOpenRate: true }), 201);
  await roster(h, employee.id, otherOutletId, "2020-05-09");
  attendance(h.db, { id: "cross-missing", employeeId: employee.id, outletId: otherOutletId, workDate: "2020-05-09", type: "Masuk", time: "01:00" });
  await roster(h, employee.id, otherOutletId, "2020-05-10");
  attendance(h.db, { id: "cross-in", employeeId: employee.id, outletId: otherOutletId, workDate: "2020-05-10", type: "Masuk", time: "01:00" });
  attendance(h.db, { id: "cross-out", employeeId: employee.id, outletId: otherOutletId, workDate: "2020-05-10", type: "Pulang", time: "09:00" });

  const home = (await post({ action: "create-preview", outletId: homeOutletId, dateFrom: "2020-05-01", dateTo: "2020-05-31" }, 201)).preview;
  const away = (await post({ action: "create-preview", outletId: otherOutletId, dateFrom: "2020-05-01", dateTo: "2020-05-31" }, 201)).preview;
  const homeSlip = home.slips.find((slip) => slip.employeeId === employee.id);
  assert.equal(homeSlip.snapshot.items.find((item) => item.workDate === "2020-05-10").actualRegularMinutes, 480);
  assert.equal(homeSlip.snapshot.items.find((item) => item.workDate === "2020-05-09").deductionsAmount, 45_000);
  assert.equal(away.slips.some((slip) => slip.employeeId === employee.id), false, "cross-outlet work must not pay the monthly employee twice");
  assert.equal(homeSlip.snapshot.outlet.id, homeOutletId);

  assert.equal((await post(rate(employee.id, "2020-05-16", { monthlyBaseSalary: 2_000_000 }), 409)).code, "RATE_OVERLAP");
  await post(rate(employee.id, "2020-05-16", { monthlyBaseSalary: 2_000_000, replaceOpenRate: true }), 201);
  const rates = (await h.api(`${payrollPath}?from=2020-05-01&to=2020-05-31`, { cookie: h.adminCookie })).rates.filter((entry) => entry.employeeId === employee.id);
  assert.deepEqual(rates.slice(0, 2).map(({ effectiveFrom, effectiveTo, monthlyBaseSalary, payrollOutletId }) => [effectiveFrom, effectiveTo, monthlyBaseSalary, payrollOutletId]), [
    ["2020-05-16", null, 2_000_000, homeOutletId],
    ["2020-05-01", "2020-05-15", 1_800_000, homeOutletId],
  ]);

  const transition = (await post({ action: "create-preview", outletId: homeOutletId, dateFrom: "2020-05-01", dateTo: "2020-05-31" }, 201)).preview.slips.find((slip) => slip.employeeId === employee.id);
  assert.equal(transition.snapshot.salaryScheme, "monthly");
  assert.equal(transition.snapshot.items.find((item) => item.workDate === "2020-05-15").monthlyBaseSalary, 1_800_000);
  assert.equal(transition.snapshot.items.find((item) => item.workDate === "2020-05-16").monthlyBaseSalary, 2_000_000);
  await h.api("/api/master", { cookie: h.adminCookie, body: { employees: [{ ...employee, status: "Nonaktif" }] } });
  const refresh = (await post({ action: "refresh-preview", periodId: home.period.id })).preview;
  assert.deepEqual(refresh.inactiveMonthlyEmployees.map(({ id }) => id), [employee.id]);
  assert.equal((await post({ action: "lock", periodId: home.period.id }, 409)).code, "MONTHLY_RATE_END_REQUIRED");
  await post({ action: "end-monthly-rate", rateId: rates[0].id, effectiveTo: "2020-05-20" });
  await post({ action: "lock", periodId: home.period.id });
  const { slips } = await h.api(`${payrollPath}?periodId=${home.period.id}`, { cookie: h.adminCookie });
  assert.equal(slips.find((slip) => slip.employeeId === employee.id).snapshot.items.at(-1).workDate, "2020-05-20");
});
