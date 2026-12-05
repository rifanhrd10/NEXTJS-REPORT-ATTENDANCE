import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
    monthlyBaseSalary: 1_800_000,
    overtimeHourlyRate: 20_000,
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

test("legacy daily rates and locked slips survive without feeding new monthly payroll", async () => {
  const [monthlyEmployee, legacyEmployee] = h.employees;
  const outletId = h.outlets[0].id;

  await post(rate(monthlyEmployee.id, "2020-01-01"), 201);
  const legacyRate = "archived-daily-rate";
  const actor = h.db.prepare("SELECT created_by_admin_id AS id FROM payroll_rates WHERE employee_id=?").get(monthlyEmployee.id).id;
  h.db.prepare(`INSERT INTO payroll_rates
    (id,employee_id,regular_daily_rate,overtime_hourly_rate,effective_from,created_by_admin_id) VALUES (?,?,150000,20000,'2020-01-01',?)`)
    .run(legacyRate, legacyEmployee.id, actor);
  h.db.prepare("UPDATE employees SET created_at='2019-12-01 00:00:00' WHERE id=?").run(legacyEmployee.id);
  const lockDate = "2019-12-31";
  const lockedAt = `${lockDate}T09:00:00.000Z`;
  const legacySnapshot = {
    employee: { id: legacyEmployee.id, code: legacyEmployee.code, name: legacyEmployee.name, position: legacyEmployee.position, outletId },
    outlet: { id: outletId, name: h.outlets[0].name, timezone: "Asia/Jakarta" },
    period: { id: "daily-history", dateFrom: lockDate, dateTo: lockDate, lockedAt },
    currency: "IDR", salaryScheme: "daily", rates: [],
    items: [{
      workDate: lockDate, rosterStart: "08:00", rosterEnd: "16:00", absenceKind: null, absencePaid: false,
      scheduledMinutes: 480, actualRegularMinutes: 450, payableRegularMinutes: 450, breakMinutes: 30,
      actualOvertimeMinutes: 60, payableOvertimeMinutes: 30, regularAmount: 150_000, overtimeAmount: 10_000, deductionsAmount: 0,
    }],
    totals: {
      scheduledMinutes: 480, actualRegularMinutes: 450, payableRegularMinutes: 450,
      actualOvertimeMinutes: 60, payableOvertimeMinutes: 30, regularAmount: 150_000, overtimeAmount: 10_000,
      deductionsAmount: 0, originalNetAmount: 160_000,
    },
  };
  h.db.prepare(`INSERT INTO payroll_periods (id,outlet_id,date_from,date_to,status,created_by_admin_id,locked_by_admin_id,locked_at)
    VALUES ('daily-history',?,?,?,'locked',?,?,?)`).run(outletId, lockDate, lockDate, actor, actor, lockedAt);
  h.db.prepare(`INSERT INTO payroll_slips
    (id,period_id,employee_id,outlet_id,snapshot_json,regular_amount,overtime_amount,deductions_amount,original_net_amount)
    VALUES ('daily-slip','daily-history',?,?,?,150000,10000,0,160000)`).run(legacyEmployee.id, outletId, JSON.stringify(legacySnapshot));
  const archiveStart = `${lockDate}T04:00:00.000Z`;
  h.db.prepare(`INSERT INTO employee_breaks (id,employee_id,outlet_id,work_date,started_at)
    VALUES ('daily-break',?,?,?,?)`).run(legacyEmployee.id, outletId, lockDate, archiveStart);
  const originalMigration = readFileSync(new URL("../drizzle/0008_payroll_operations.sql", import.meta.url), "utf8");
  h.db.exec(originalMigration.split("--> statement-breakpoint")
    .filter((statement) => /CREATE TRIGGER `payroll_(?:guard_checkout_open_break_(?:insert|update)|lock_open_break_guard)`/.test(statement)).join("\n"));
  const migration = readFileSync(new URL("../drizzle/0020_retire_employee_breaks.sql", import.meta.url), "utf8");
  h.db.exec(migration);
  h.db.exec(migration);
  h.db.prepare(`INSERT INTO payroll_employee_lock_days (employee_id,work_date,period_id,slip_id)
    VALUES (?,?,'daily-history','daily-slip')`).run(legacyEmployee.id, lockDate);
  const updatedDate = "2019-12-30";
  attendance(h.db, { id: "archive-checkout-update", employeeId: legacyEmployee.id, outletId, workDate: updatedDate, type: "Masuk", time: "09:00" });
  h.db.prepare("UPDATE attendance_records SET type='Pulang' WHERE id='archive-checkout-update'").run();

  const readRates = () => h.api(`${payrollPath}?from=2020-01-01&to=2020-01-31`, { cookie: h.adminCookie });
  assert.deepEqual((await readRates()).rates.map(({ employeeId }) => employeeId), [monthlyEmployee.id]);
  assert.equal((await post({ action: "create-rate", employeeId: legacyEmployee.id, effectiveFrom: "2020-01-01",
    regularDailyRate: 150_000, overtimeHourlyRate: 20_000 }, 422)).code, "INVALID_FIELD");
  // No roster is required for an active employee to be owed monthly pay.

  const blocked = (await post({ action: "create-preview", outletId, dateFrom: "2020-01-01", dateTo: "2020-01-15" }, 201)).preview;
  assert.deepEqual(blocked.missingRateEmployees.map(({ id }) => id), [legacyEmployee.id]);
  assert.equal((await post({ action: "lock", periodId: blocked.period.id }, 409)).code, "PAYROLL_RATE_MISSING");
  await roster(h, legacyEmployee.id, outletId, "2020-01-05");
  attendance(h.db, { id: "daily-in", employeeId: legacyEmployee.id, outletId, workDate: "2020-01-05", type: "Masuk", time: "01:00" });
  attendance(h.db, { id: "daily-out", employeeId: legacyEmployee.id, outletId, workDate: "2020-01-05", type: "Pulang", time: "09:00" });
  await post(rate(legacyEmployee.id, "2020-01-01", { effectiveTo: "2020-01-31" }), 201);
  const archivedRate = h.db.prepare("SELECT regular_daily_rate, effective_to FROM payroll_rates WHERE id=?").get(legacyRate);
  assert.equal(archivedRate.regular_daily_rate, 150_000);
  assert.equal(archivedRate.effective_to, null);

  const first = (await post({ action: "refresh-preview", periodId: blocked.period.id })).preview;
  const second = (await post({ action: "create-preview", outletId, dateFrom: "2020-01-16", dateTo: "2020-01-31" }, 201)).preview;
  const monthlyFirst = first.slips.find((slip) => slip.employeeId === monthlyEmployee.id);
  const monthlySecond = second.slips.find((slip) => slip.employeeId === monthlyEmployee.id);
  assert.equal(monthlyFirst.snapshot.salaryScheme, "monthly");
  assert.equal(monthlySecond.snapshot.salaryScheme, "monthly");
  assert.equal(monthlyFirst.snapshot.totals.regularAmount + monthlySecond.snapshot.totals.regularAmount, 1_800_000);
  assert.equal(monthlyFirst.snapshot.items.length, 15, "monthly employees are paid for calendar days without a roster");
  assert.equal(monthlySecond.snapshot.items.length, 16);
  assert.ok(monthlyFirst.snapshot.items.every((item) => item.monthlyBaseSalary === 1_800_000));
  assert.deepEqual(first.missingRateEmployees, []);
  assert.equal(first.slips.find((slip) => slip.employeeId === legacyEmployee.id).snapshot.totals.regularAmount, 870_968);
  for (const { period } of [first, second]) await post({ action: "lock", periodId: period.id });
  const locked = await h.api(`${payrollPath}?periodId=${first.period.id}`, { cookie: h.adminCookie });
  const monthlyLocked = locked.slips.find((slip) => slip.employeeId === monthlyEmployee.id);
  assert.equal(monthlyLocked.snapshot.salaryScheme, "monthly");
  assert.equal(monthlyLocked.originalNetAmount, monthlyFirst.originalNetAmount);
  assert.equal((await post(rate(monthlyEmployee.id, "2020-01-16", { replaceOpenRate: true }), 409)).code, "RATE_OVERLAP");
  assert.deepEqual((await h.api(`${payrollPath}?periodId=${first.period.id}`, { cookie: h.adminCookie })).slips.find((slip) => slip.employeeId === monthlyEmployee.id), monthlyLocked);
  const history = await h.api(`${payrollPath}?periodId=daily-history`, { cookie: h.adminCookie });
  assert.deepEqual(history.slips[0].snapshot, legacySnapshot);
  assert.equal(history.slips[0].originalNetAmount, 160_000);
  assert.deepEqual({ ...h.db.prepare("SELECT started_at,ended_at FROM employee_breaks WHERE id='daily-break'").get() },
    { started_at: archiveStart, ended_at: null });
  const mobile = await h.mobile(1);
  const employeePayroll = await h.api("/api/v1/mobile/payroll", { headers: mobile });
  const [item] = employeePayroll.slips.find(({ id }) => id === "daily-slip").snapshot.items;
  assert.equal("breakMinutes" in item, false);
  assert.equal(item.overtimeAmount, 10_000);
  assert.equal(item.payableOvertimeMinutes, 30);
  const printed = await h.request("/api/v1/mobile/payroll/slips/daily-slip/print", { headers: mobile });
  assert.equal(printed.status, 200);
  const printHtml = await printed.text();
  assert.match(printHtml, /Harian/);
  assert.match(printHtml, /<td>7\.50<\/td><td>7\.50<\/td><td>1\.00<\/td><td>0\.50<\/td>/);
  assert.match(printHtml, /Total akhir<\/span><b>Rp\s*160\.000/);
});

test("monthly absence and attendance deductions use the employee salary basis without forfeiting calendar pay", async () => {
  const employee = h.employees[0];
  const outletId = employee.outletId;
  await post(rate(employee.id, "2020-04-01", { replaceOpenRate: true }), 201);
  await post({ action: "save-deduction-policy", outletId, effectiveFrom: "2020-04-01", basisPoints: deductionRates });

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
