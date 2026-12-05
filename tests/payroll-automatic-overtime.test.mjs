import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const payroll = "/api/operations/payroll";

test("automatic overtime uses accepted matching punches and dated roster ends, ignoring archived breaks", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const employeeId = h.employees[0].id;
  const [home, away] = h.outlets;
  const mobile = await h.mobile(0);
  const post = (path, body, status = 200) => h.api(path, { cookie: h.adminCookie, body }, status);
  const roster = (workDate, extra = {}) => post("/api/operations/roster", {
    action: "assignment.save", employeeId, outletId: home.id, workDate, shiftKey: "shift1",
    kind: "work", start: "08:00", end: "16:00", reason: "Automatic overtime fixture", ...extra,
  });
  await post(payroll, { action: "create-rate", employeeId, monthlyBaseSalary: 1_800_000,
    overtimeHourlyRate: 30_001, effectiveFrom: "2020-01-01", effectiveTo: "2020-01-31" }, 201);
  await post(payroll, { action: "create-rate", employeeId, monthlyBaseSalary: 1_800_000,
    overtimeHourlyRate: 30_000, effectiveFrom: "2020-02-01" }, 201);
  h.db.prepare(`INSERT INTO overtime_requests
    (id,employee_id,outlet_id,work_date,requested_start,requested_end,reason,status,approved_start,approved_end)
    VALUES ('archived-approved',?,?,'2020-02-03','17:00','19:00','Historical only','approved','17:00','19:00')`)
    .run(h.employees[2].id, home.id);
  const punch = (day, type, time, extra = {}) => h.db.prepare(`INSERT INTO attendance_records
    (id,employee_id,outlet_id,shift_key,type,time,work_date,status,deleted) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(crypto.randomUUID(), employeeId, extra.outletId ?? home.id, extra.shiftKey ?? "shift1", type,
      time.includes("T") ? time : `${day}T${time}:00.000Z`, day, extra.status ?? "Tepat waktu", extra.deleted ?? 0);
  const pair = (day, checkIn, checkOut, extra = {}) => {
    punch(day, "Masuk", checkIn, extra);
    punch(day, "Pulang", checkOut, extra);
  };
  const breakRow = (day, start, end, outletId = home.id) => h.db.prepare(`INSERT INTO employee_breaks
    (id,employee_id,outlet_id,work_date,started_at,ended_at) VALUES (?,?,?,?,?,?)`)
    .run(crypto.randomUUID(), employeeId, outletId, day, `${day}T${start}:00.000Z`, end ? `${day}T${end}:00.000Z` : null);

  for (let day = 1; day <= 16; day++) {
    if (day !== 9) await roster(`2020-01-${String(day).padStart(2, "0")}`, day === 10 ? { kind: "off" } : {});
  }
  pair("2020-01-01", "00:00", "11:00"); // early arrival adds nothing; two hours after scheduled end
  breakRow("2020-01-01", "08:45", "09:15"); // straddles scheduled end; neither regular nor overtime loses minutes
  breakRow("2020-01-01", "10:00", "10:10");
  breakRow("2020-01-01", "11:00", "11:30"); // outside attendance
  breakRow("2020-01-01", "09:30", "09:50", away.id); // wrong outlet
  pair("2020-01-02", "00:00", "09:00"); // early arrival only
  pair("2020-01-03", "10:00", "11:00"); // start after scheduled end: only actual hour
  punch("2020-01-04", "Masuk", "01:00");
  punch("2020-01-05", "Masuk", "01:00");
  punch("2020-01-05", "Pulang", "11:00", { status: "Ditolak" });
  punch("2020-01-06", "Masuk", "01:00");
  punch("2020-01-06", "Pulang", "11:00", { outletId: away.id });
  punch("2020-01-07", "Masuk", "01:00");
  punch("2020-01-07", "Pulang", "11:00", { shiftKey: "shift2" });
  pair("2020-01-08", "12:00", "11:00"); // reversed pair
  pair("2020-01-09", "01:00", "11:00"); // no roster
  pair("2020-01-10", "01:00", "11:00"); // off roster
  // Approved absence has no punches: the database rejects an absence with active attendance.
  await h.api("/api/operations/requests?from=2020-01-11&to=2020-01-11", { cookie: h.adminCookie });
  h.db.prepare(`INSERT INTO workforce_requests
    (id,employee_id,outlet_id,kind,start_date,end_date,reason,status,paid,created_by_type)
    VALUES ('overtime-absence',?,?,'leave','2020-01-11','2020-01-11','Approved leave','approved',1,'employee')`).run(employeeId, home.id);
  h.db.prepare(`INSERT INTO workforce_absences (id,request_id,employee_id,outlet_id,work_date,kind,paid)
    VALUES ('overtime-absence-day','overtime-absence',?,?,'2020-01-11','leave',1)`).run(employeeId, home.id);
  pair("2020-01-12", "01:00", "2020-01-12T09:00:59.999Z"); // no rounded-up minute
  pair("2020-01-13", "01:00", "2020-01-13T09:01:59.999Z");
  pair("2020-01-14", "01:00", "11:00");
  breakRow("2020-01-14", "08:00", "12:00"); // spans all overtime
  pair("2020-01-15", "01:00", "11:00");
  punch("2020-01-16", "Masuk", "01:00");
  punch("2020-01-16", "Pulang", "11:00", { deleted: 1 });
  breakRow("2020-01-15", "09:00", null); // open archive rows are not payroll inputs

  const listing = await h.api(`${payroll}?from=2020-01-01&to=2020-01-16`, { cookie: h.adminCookie });
  assert.deepEqual(listing.overtime.map((row) => row.workDate), ["2020-01-15", "2020-01-14", "2020-01-13", "2020-01-03", "2020-01-01"]);
  const first = listing.overtime.find((row) => row.workDate === "2020-01-01");
  assert.deepEqual([first.actualMinutes, first.payableMinutes], [120, 120]);
  assert.equal("breakMinutes" in first, false);
  assert.equal(listing.overtime.find((row) => row.workDate === "2020-01-14").payableMinutes, 120);
  assert.equal(first.scheduledEnd, "2020-01-01T09:00:00.000Z");
  assert.equal("status" in first, false);
  assert.equal("approvedMinutes" in first, false);
  const { preview } = await post(payroll, { action: "create-preview", outletId: home.id, dateFrom: "2020-01-01", dateTo: "2020-01-16" }, 201);
  for (const item of preview.slips[0].snapshot.items) {
    const entry = listing.overtime.find((row) => row.workDate === item.workDate);
    assert.equal(item.actualOvertimeMinutes, entry?.actualMinutes ?? 0, item.workDate);
    assert.equal(item.payableOvertimeMinutes, entry?.payableMinutes ?? 0, item.workDate);
    assert.equal(item.overtimeAmount, Math.round(30_001 * (entry?.payableMinutes ?? 0) / 60));
    assert.equal("approvedOvertimeMinutes" in item, false);
    assert.equal("breakMinutes" in item, false);
  }
  assert.equal(preview.slips[0].snapshot.items[0].actualRegularMinutes, 480);
  assert.equal(preview.slips[0].snapshot.items[0].overtimeAmount, 60_002);
  assert.equal("approvedOvertimeMinutes" in preview.slips[0].snapshot.totals, false);
  h.db.exec(`CREATE TRIGGER payroll_lock_open_break_guard BEFORE INSERT ON payroll_employee_lock_days
    WHEN EXISTS (SELECT 1 FROM employee_breaks WHERE employee_id=NEW.employee_id AND work_date=NEW.work_date AND ended_at IS NULL)
    BEGIN SELECT RAISE(ABORT, 'PAYROLL_OPEN_BREAK'); END;`);
  await post(payroll, { action: "lock", periodId: preview.period.id });
  const january = await h.api(`${payroll}?periodId=${preview.period.id}`, { cookie: h.adminCookie });
  assert.equal(january.slips[0].snapshot.items.find(({ workDate }) => workDate === "2020-01-15").overtimeAmount, 60_002);
  assert.equal(h.db.prepare("SELECT ended_at FROM employee_breaks WHERE employee_id=? AND work_date='2020-01-15'").get(employeeId).ended_at, null);

  // Work timezone is captured in the dated roster interval, not the employee's home outlet.
  h.db.prepare("UPDATE outlets SET timezone='Asia/Makassar' WHERE id=?").run(away.id);
  await roster("2020-02-01", { outletId: away.id, start: "22:00", end: "06:00" });
  pair("2020-02-01", "2020-02-01T14:00:00.000Z", "2020-02-01T23:30:00.000Z", { outletId: away.id });
  h.db.prepare("UPDATE outlets SET timezone='Asia/Jayapura' WHERE id=?").run(away.id);
  await roster("2020-02-02", { shiftKey: "shiftFull" }); // full shift ends at 23:00, not 16:00
  pair("2020-02-02", "01:00", "2020-02-02T17:00:00.000Z", { shiftKey: "shiftFull" });
  await roster("2020-02-03");
  pair("2020-02-03", "01:00", "09:00");
  const correction = await h.api("/api/v1/mobile/requests", { headers: mobile, body: {
    action: "create", kind: "correction", startDate: "2020-02-03", endDate: "2020-02-03", reason: "Correct actual overtime checkout",
    records: [
      { outletId: home.id, shiftKey: "shift1", type: "Masuk", time: "2020-02-03T01:00:00.000Z" },
      { outletId: home.id, shiftKey: "shift1", type: "Pulang", time: "2020-02-03T11:00:00.000Z" },
    ],
  } }, 201);
  await post("/api/operations/requests", { action: "decide", requestId: correction.request.id,
    decision: "approve", decisionNote: "Verified actual checkout", paid: false });
  const range = "from=2020-02-01&to=2020-02-03";
  const entries = (await h.api(`${payroll}?${range}`, { cookie: h.adminCookie })).overtime;
  assert.deepEqual(entries.map((row) => [row.workDate, row.payableMinutes]), [["2020-02-03", 120], ["2020-02-02", 60], ["2020-02-01", 90]]);
  assert.equal(entries[2].scheduledEnd, "2020-02-01T22:00:00.000Z");
  assert.equal(entries[2].outletName, away.name);
  assert.equal(entries[2].workTimezone, "Asia/Jayapura");
  assert.deepEqual((await h.api(`${payroll}?${range}`, { cookie: h.managerCookies[1] })).overtime.map((row) => row.workDate), ["2020-02-01"]);
  assert.deepEqual((await h.api(`/api/v1/mobile/payroll?${range}`, { headers: mobile })).overtime, entries);
  assert.deepEqual((await h.api(`/api/v1/mobile/payroll?${range}`, { headers: await h.mobile(1) })).overtime, []);
  const { preview: corrected } = await post(payroll, { action: "create-preview", outletId: home.id, dateFrom: "2020-02-01", dateTo: "2020-02-03" }, 201);
  assert.deepEqual(corrected.slips[0].snapshot.items.map((row) => [row.payableOvertimeMinutes, row.overtimeAmount]), [[90, 45_000], [60, 30_000], [120, 60_000]]);
  assert.deepEqual(corrected.missingRateEmployees, [], "archived approvals never create salary requirements");
  h.db.prepare(`INSERT INTO overtime_requests
    (id,employee_id,outlet_id,work_date,requested_start,requested_end,reason)
    VALUES ('archived-pending',?,?,'2020-02-03','17:00','19:00','Historical only')`).run(employeeId, home.id);
  breakRow("2020-02-03", "09:10", "09:20");
  const batch = h.env.DB.batch;
  h.env.DB.batch = async (statements) => {
    if (statements.some(({ sql }) => sql.startsWith("INSERT INTO payroll_slips"))) {
      h.db.prepare("UPDATE overtime_requests SET updated_at='2099-01-01' WHERE id='archived-pending'").run();
      h.db.prepare("UPDATE employee_breaks SET ended_at='2020-02-03T10:00:00Z' WHERE employee_id=? AND work_date='2020-02-03'").run(employeeId);
    }
    return batch(statements);
  };
  try {
    await post(payroll, { action: "lock", periodId: corrected.period.id });
  } finally {
    h.env.DB.batch = batch;
  }
  const locked = await h.api(`${payroll}?${range}&periodId=${corrected.period.id}`, { cookie: h.adminCookie });
  const original = locked.slips[0].snapshot;
  assert.throws(() => h.db.prepare("UPDATE attendance_records SET time='2020-02-03T12:00:00Z' WHERE employee_id=? AND work_date='2020-02-03'").run(employeeId), /PAYROLL_LOCKED/);
  assert.throws(() => h.db.prepare("UPDATE roster_assignments SET end='18:00' WHERE employee_id=? AND work_date='2020-02-03'").run(employeeId), /PAYROLL_LOCKED/);
  assert.throws(() => h.db.prepare("UPDATE payroll_slips SET snapshot_json='{}' WHERE id=?").run(locked.slips[0].id), /PAYROLL_SLIP_IMMUTABLE/);
  const migration = readFileSync(new URL("../drizzle/0019_automatic_overtime.sql", import.meta.url), "utf8");
  h.db.exec(migration);
  h.db.exec(migration);
  const after = await h.api(`${payroll}?${range}&periodId=${corrected.period.id}`, { cookie: h.adminCookie });
  assert.deepEqual(after.slips[0].snapshot, original);
  assert.equal(h.db.prepare("SELECT status FROM overtime_requests WHERE id='archived-approved'").get().status, "approved");
  assert.equal(h.db.prepare("SELECT status FROM overtime_requests WHERE id='archived-pending'").get().status, "pending");
  for (const name of ["payroll_lock_pending_guard", "payroll_period_pending_guard"]) {
    const { sql } = h.db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name);
    assert.match(sql, /workforce_requests/);
    assert.doesNotMatch(sql, /overtime_requests/);
  }
});
