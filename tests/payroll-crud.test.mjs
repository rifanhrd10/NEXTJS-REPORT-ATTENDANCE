import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

function jakartaDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Jakarta",
    year: "numeric",
  }).formatToParts(now).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function attendancePayload(type) {
  return {
    accuracy: 5,
    capturedAt: new Date().toISOString(),
    clientEventId: crypto.randomUUID(),
    facePhoto: `data:image/jpeg;base64,/9j/${"A".repeat(40)}`,
    latitude: 0,
    longitude: 0,
    type,
  };
}

test("payroll supported CRUD, state transitions, immutability, and scopes", async t => {
  const h = await createHarness();
  t.after(() => h.db.close());

  const adminPost = (body, expected = 200) => h.api("/api/operations/payroll", { cookie: h.adminCookie, body }, expected);
  const mobile0 = await h.mobile(0);
  const mobile1 = await h.mobile(1);
  const mobile2 = await h.mobile(2);
  const expectCode = async (path, options, status, code) => {
    const payload = await h.api(path, options, status);
    assert.equal(payload.code, code);
    return payload;
  };
  const saveRoster = (employeeIndex, workDate) => h.api("/api/operations/roster", {
    cookie: h.adminCookie,
    body: {
      action: "assignment.save",
      employeeId: h.employees[employeeIndex].id,
      outletId: h.employees[employeeIndex].outletId,
      workDate,
      shiftKey: "shift1",
      kind: "work",
      start: "08:00",
      end: "16:00",
      reason: "Payroll CRUD fixture",
    },
  });

  await t.test("rate creation lists exact zero values and rejects overlap and manager writes", async () => {
    const created = await adminPost({
      action: "create-rate",
      employeeId: h.employees[0].id,
      regularDailyRate: 0,
      overtimeHourlyRate: 30000,
      lateGraceMinutes: 0,
      lateDeduction: 0,
      forfeitAfterMinutes: null,
      currency: "idr",
      effectiveFrom: "2020-01-01",
      effectiveTo: "2020-12-31",
    }, 201);
    assert.match(created.rateId, /^[0-9a-f-]{36}$/i);

    const listed = await h.api("/api/operations/payroll?from=2020-01-01&to=2020-12-31", { cookie: h.adminCookie });
    const rate = listed.rates.find(item => item.id === created.rateId);
    assert.deepEqual(rate, {
      id: created.rateId,
      employeeId: h.employees[0].id,
      regularDailyRate: 0,
      salaryScheme: "daily",
      monthlyBaseSalary: null,
      payrollOutletId: null,
      overtimeHourlyRate: 30000,
      lateGraceMinutes: 0,
      lateDeduction: 0,
      forfeitAfterMinutes: null,
      currency: "IDR",
      effectiveFrom: "2020-01-01",
      effectiveTo: "2020-12-31",
      createdAt: rate.createdAt,
    });

    await expectCode("/api/operations/payroll", { cookie: h.adminCookie, body: {
      action: "create-rate",
      employeeId: h.employees[0].id,
      overtimeHourlyRate: 40000,
      currency: "IDR",
      effectiveFrom: "2020-06-01",
      effectiveTo: "2021-01-01",
    } }, 409, "RATE_OVERLAP");
    await expectCode("/api/operations/payroll", { cookie: h.managerCookies[0], body: {
      action: "create-rate",
      employeeId: h.employees[0].id,
      overtimeHourlyRate: 40000,
      currency: "IDR",
      effectiveFrom: "2021-01-01",
    } }, 403, "FORBIDDEN");
    assert.equal((await h.api("/api/operations/payroll?from=2020-01-01&to=2020-12-31", { cookie: h.adminCookie })).rates.length, 1);
  });

  await t.test("employees create, read, and cancel overtime while scoped admins approve or reject", async () => {
    await saveRoster(0, "2020-01-10");
    await saveRoster(0, "2020-01-11");
    await saveRoster(2, "2020-01-12");

    const cancelled = await h.api("/api/v1/mobile/payroll", { headers: mobile0, body: {
      action: "request-overtime",
      workDate: "2020-01-10",
      start: "17:00",
      end: "19:00",
      reason: "Stock reconciliation",
    } }, 201);
    await h.api("/api/v1/mobile/payroll", { headers: mobile0, body: { action: "cancel-overtime", overtimeId: cancelled.overtimeId } });
    const ownAfterCancel = await h.api("/api/v1/mobile/payroll?from=2020-01-01&to=2020-01-31", { headers: mobile0 });
    assert.equal(ownAfterCancel.overtime.find(item => item.id === cancelled.overtimeId).status, "cancelled");
    await expectCode("/api/v1/mobile/payroll", { headers: mobile0, body: { action: "cancel-overtime", overtimeId: cancelled.overtimeId } }, 409, "OVERTIME_NOT_CANCELLABLE");

    const approved = await h.api("/api/v1/mobile/payroll", { headers: mobile0, body: {
      action: "request-overtime",
      workDate: "2020-01-11",
      start: "17:00",
      end: "19:00",
      reason: "Monthly inventory count",
    } }, 201);
    await h.api("/api/operations/payroll", { cookie: h.managerCookies[0], body: {
      action: "decide-overtime",
      overtimeId: approved.overtimeId,
      decision: "approved",
      approvedStart: "17:30",
      approvedEnd: "18:30",
      reason: "One hour approved",
    } });

    const rejected = await h.api("/api/v1/mobile/payroll", { headers: mobile2, body: {
      action: "request-overtime",
      workDate: "2020-01-12",
      start: "17:00",
      end: "18:00",
      reason: "Outlet B inventory",
    } }, 201);
    await expectCode("/api/operations/payroll", { cookie: h.managerCookies[0], body: {
      action: "decide-overtime",
      overtimeId: rejected.overtimeId,
      decision: "rejected",
      reason: "Wrong outlet cannot decide",
    } }, 403, "FORBIDDEN");
    await h.api("/api/operations/payroll", { cookie: h.managerCookies[1], body: {
      action: "decide-overtime",
      overtimeId: rejected.overtimeId,
      decision: "rejected",
      reason: "Coverage is already sufficient",
    } });

    const adminView = await h.api("/api/operations/payroll?from=2020-01-01&to=2020-01-31", { cookie: h.adminCookie });
    const approvedRow = adminView.overtime.find(item => item.id === approved.overtimeId);
    assert.equal(approvedRow.status, "approved");
    assert.equal(approvedRow.approvedStart, "17:30");
    assert.equal(approvedRow.approvedEnd, "18:30");
    assert.equal(approvedRow.approvedMinutes, 60);
    assert.equal(adminView.overtime.find(item => item.id === rejected.overtimeId).status, "rejected");
    assert.deepEqual((await h.api("/api/operations/payroll?from=2020-01-01&to=2020-01-31", { cookie: h.managerCookies[0] })).overtime.map(item => item.outletId), [h.outlets[0].id, h.outlets[0].id]);
    assert.deepEqual((await h.api("/api/v1/mobile/payroll?from=2020-01-01&to=2020-01-31", { headers: mobile1 })).overtime, []);
  });

  await t.test("break start and end use a real mobile attendance session and block checkout while open", async () => {
    const workDate = jakartaDate();
    await h.api("/api/operations/roster", { cookie: h.adminCookie, body: {
      action: "assignment.save",
      employeeId: h.employees[0].id,
      outletId: h.outlets[0].id,
      workDate,
      shiftKey: "shift1",
      kind: "work",
      start: "00:00",
      end: "00:00",
      reason: "Current attendance break fixture",
    } });
    await h.api("/api/v1/mobile/attendance/submit", { headers: mobile0, body: attendancePayload("Masuk") });

    const started = await h.api("/api/v1/mobile/payroll", { headers: mobile0, body: { action: "start-break" } }, 201);
    assert.match(started.breakId, /^[0-9a-f-]{36}$/i);
    const open = await h.api(`/api/v1/mobile/payroll?from=${workDate}&to=${workDate}`, { headers: mobile0 });
    assert.equal(open.openBreak.id, started.breakId);
    assert.equal(open.openBreak.endedAt, null);
    await expectCode("/api/v1/mobile/payroll", { headers: mobile0, body: { action: "start-break" } }, 409, "BREAK_ALREADY_OPEN");
    await expectCode("/api/v1/mobile/attendance/submit", { headers: mobile0, body: attendancePayload("Pulang") }, 409, "OPEN_BREAK");

    await h.api("/api/v1/mobile/payroll", { headers: mobile0, body: { action: "end-break" } });
    const ended = await h.api(`/api/v1/mobile/payroll?from=${workDate}&to=${workDate}`, { headers: mobile0 });
    assert.equal(ended.openBreak, null);
    assert.ok(ended.breaks.find(item => item.id === started.breakId).endedAt);
    await expectCode("/api/v1/mobile/payroll", { headers: mobile0, body: { action: "end-break" } }, 409, "NO_OPEN_BREAK");
    await h.api("/api/v1/mobile/attendance/submit", { headers: mobile0, body: attendancePayload("Pulang") });
  });

  await t.test("regional zero salary remains zero when no employee override exists", async () => {
    await h.api("/api/master", { cookie: h.adminCookie, body: { regions: [{ ...h.region, dailyBaseSalary: 0 }] } });
    const workDate = "2020-03-01";
    await saveRoster(1, workDate);
    const insert = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)");
    insert.run("payroll-region-zero-in", h.employees[1].id, h.outlets[0].id, "shift1", "Masuk", "2020-03-01T01:00:00.000Z", workDate);
    insert.run("payroll-region-zero-out", h.employees[1].id, h.outlets[0].id, "shift1", "Pulang", "2020-03-01T09:00:00.000Z", workDate);
    const { preview } = await adminPost({ action: "create-preview", outletId: h.outlets[0].id, dateFrom: workDate, dateTo: workDate }, 201);
    assert.equal(preview.slips.length, 1);
    assert.equal(preview.slips[0].employeeId, h.employees[1].id);
    assert.deepEqual(preview.slips[0].snapshot.rates, []);
    assert.equal(preview.slips[0].snapshot.totals.payableRegularMinutes, 480);
    assert.equal(preview.slips[0].snapshot.totals.regularAmount, 0);
    assert.equal(preview.period.originalNetAmount, 0);
  });

  let periodId;
  let slipId;
  let originalSnapshot;
  await t.test("preview creation, listing, refresh, and lock preserve a zero regular rate", async () => {
    const workDate = "2020-02-01";
    await saveRoster(0, workDate);
    const insert = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)");
    insert.run("payroll-crud-in", h.employees[0].id, h.outlets[0].id, "shift1", "Masuk", "2020-02-01T01:00:00.000Z", workDate);
    insert.run("payroll-crud-out", h.employees[0].id, h.outlets[0].id, "shift1", "Pulang", "2020-02-01T09:00:00.000Z", workDate);

    await expectCode("/api/operations/payroll", { cookie: h.managerCookies[1], body: {
      action: "create-preview", outletId: h.outlets[0].id, dateFrom: workDate, dateTo: workDate,
    } }, 403, "FORBIDDEN");
    const created = await h.api("/api/operations/payroll", { cookie: h.managerCookies[0], body: {
      action: "create-preview", outletId: h.outlets[0].id, dateFrom: workDate, dateTo: workDate,
    } }, 201);
    periodId = created.preview.period.id;
    assert.equal(created.preview.period.status, "preview");
    assert.equal(created.preview.slips.length, 1);
    assert.equal(created.preview.slips[0].snapshot.totals.actualRegularMinutes, 480);
    assert.equal(created.preview.slips[0].snapshot.totals.regularAmount, 0);
    assert.equal(created.preview.slips[0].snapshot.rates[0].regularDailyRate, 0);

    const listed = await h.api("/api/operations/payroll?from=2020-02-01&to=2020-02-01", { cookie: h.adminCookie });
    assert.equal(listed.periods.find(item => item.id === periodId).status, "preview");
    const readPreview = await h.api(`/api/operations/payroll?from=2020-02-01&to=2020-02-01&periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[0] });
    assert.equal(readPreview.preview.period.id, periodId);
    assert.equal(readPreview.preview.slips[0].snapshot.totals.regularAmount, 0);
    assert.deepEqual(readPreview.slips, []);
    assert.equal((await h.api("/api/operations/payroll?from=2020-02-01&to=2020-02-01", { cookie: h.managerCookies[1] })).periods.some(item => item.id === periodId), false);
    await expectCode(`/api/operations/payroll?from=2020-02-01&to=2020-02-01&periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[1] }, 404, "PAYROLL_PERIOD_NOT_FOUND");
    const refreshed = await h.api("/api/operations/payroll", { cookie: h.managerCookies[0], body: { action: "refresh-preview", periodId } });
    assert.equal(refreshed.preview.period.id, periodId);
    assert.equal(refreshed.preview.slips[0].snapshot.totals.regularAmount, 0);

    await expectCode("/api/operations/payroll", { cookie: h.managerCookies[0], body: { action: "lock", periodId } }, 403, "FORBIDDEN");
    await adminPost({ action: "lock", periodId });
    const locked = await h.api(`/api/operations/payroll?from=2020-02-01&to=2020-02-01&periodId=${encodeURIComponent(periodId)}`, { cookie: h.adminCookie });
    assert.equal(locked.periods.find(item => item.id === periodId).status, "locked");
    assert.equal(locked.slips.length, 1);
    slipId = locked.slips[0].id;
    originalSnapshot = structuredClone(locked.slips[0].snapshot);
    assert.ok(originalSnapshot.period.lockedAt);
    await expectCode("/api/operations/payroll", { cookie: h.adminCookie, body: { action: "refresh-preview", periodId } }, 409, "PAYROLL_ALREADY_LOCKED");
    await expectCode("/api/operations/payroll", { cookie: h.adminCookie, body: { action: "lock", periodId } }, 409, "PAYROLL_ALREADY_LOCKED");
  });

  await t.test("locked slips and periods are immutable while signed adjustments append", async () => {
    assert.throws(() => h.db.prepare("UPDATE payroll_slips SET original_net_amount=999 WHERE id=?").run(slipId), /PAYROLL_SLIP_IMMUTABLE/);
    assert.throws(() => h.db.prepare("DELETE FROM payroll_slips WHERE id=?").run(slipId), /PAYROLL_SLIP_IMMUTABLE/);
    assert.throws(() => h.db.prepare("UPDATE payroll_periods SET date_to='2020-02-02' WHERE id=?").run(periodId), /PAYROLL_PERIOD_IMMUTABLE/);
    assert.throws(() => h.db.prepare("DELETE FROM payroll_periods WHERE id=?").run(periodId), /PAYROLL_PERIOD_IMMUTABLE/);

    await expectCode("/api/operations/payroll", { cookie: h.managerCookies[0], body: { action: "add-adjustment", slipId, amount: 2500, reason: "Manager forbidden" } }, 403, "FORBIDDEN");
    await expectCode("/api/operations/payroll", { cookie: h.adminCookie, body: { action: "add-adjustment", slipId, amount: 0, reason: "Zero rejected" } }, 422, "INVALID_ADJUSTMENT");
    const positive = await adminPost({ action: "add-adjustment", slipId, amount: 2500, reason: "Transport allowance correction" }, 201);
    const negative = await adminPost({ action: "add-adjustment", slipId, amount: -500, reason: "Meal deduction correction" }, 201);
    assert.notEqual(positive.adjustmentId, negative.adjustmentId);

    const after = await h.api(`/api/operations/payroll?from=2020-02-01&to=2020-02-01&periodId=${encodeURIComponent(periodId)}`, { cookie: h.adminCookie });
    const slip = after.slips.find(item => item.id === slipId);
    assert.deepEqual(slip.snapshot, originalSnapshot);
    assert.equal(slip.originalNetAmount, 0);
    assert.equal(slip.adjustmentTotal, 2000);
    assert.equal(slip.finalNetAmount, 2000);
    assert.deepEqual(slip.adjustments.map(item => item.amount), [2500, -500]);
    assert.throws(() => h.db.prepare("UPDATE payroll_adjustments SET amount=1 WHERE id=?").run(positive.adjustmentId), /PAYROLL_ADJUSTMENT_IMMUTABLE/);
    assert.throws(() => h.db.prepare("DELETE FROM payroll_adjustments WHERE id=?").run(negative.adjustmentId), /PAYROLL_ADJUSTMENT_IMMUTABLE/);
  });

  await t.test("CSV export and printable slips enforce admin outlet and employee ownership", async () => {
    const exported = await h.request(`/api/operations/payroll/export?periodId=${encodeURIComponent(periodId)}`, { cookie: h.adminCookie });
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get("content-type"), /^text\/csv/);
    assert.match(exported.headers.get("content-disposition"), /payroll-2020-02-01-2020-02-01\.csv/);
    const csv = await exported.text();
    assert.match(csv, /employee_code,employee_name/);
    assert.match(csv, new RegExp(`${h.employees[0].code},${h.employees[0].name}`));
    assert.match(csv, /,0,2000,2000,IDR/);
    assert.equal((await h.request(`/api/operations/payroll/export?periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[0] })).status, 200);
    await expectCode(`/api/operations/payroll/export?periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[1] }, 403, "FORBIDDEN");
    await expectCode(`/api/operations/payroll/export?periodId=${encodeURIComponent(periodId)}`, {}, 401, "UNAUTHORIZED");

    const ownPrint = await h.request(`/api/v1/mobile/payroll/slips/${encodeURIComponent(slipId)}/print`, { headers: mobile0 });
    assert.equal(ownPrint.status, 200);
    assert.match(ownPrint.headers.get("content-type"), /^text\/html/);
    const html = await ownPrint.text();
    assert.match(html, new RegExp(h.employees[0].name));
    assert.match(html, /Transport allowance correction/);
    await expectCode(`/api/v1/mobile/payroll/slips/${encodeURIComponent(slipId)}/print`, { headers: mobile1 }, 404, "PAYROLL_SLIP_NOT_FOUND");
    await expectCode(`/api/v1/mobile/payroll/slips/${encodeURIComponent(slipId)}/print`, {}, 401, "UNAUTHORIZED");

    const ownPayroll = await h.api("/api/v1/mobile/payroll?from=2020-02-01&to=2020-02-01", { headers: mobile0 });
    assert.deepEqual(ownPayroll.slips.map(item => item.id), [slipId]);
    assert.deepEqual((await h.api("/api/v1/mobile/payroll?from=2020-02-01&to=2020-02-01", { headers: mobile1 })).slips, []);
    await expectCode("/api/operations/payroll?from=2020-01-01&to=2020-12-31", {}, 401, "UNAUTHORIZED");
    await expectCode("/api/v1/mobile/payroll?from=2020-01-01&to=2020-12-31", {}, 401, "UNAUTHORIZED");
  });
});
