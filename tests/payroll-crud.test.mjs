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
  for (const [name, event] of [["insert", "INSERT"], ["update", "UPDATE OF type"]]) {
    h.db.exec(`CREATE TRIGGER payroll_guard_checkout_open_break_${name} BEFORE ${event} ON attendance_records
      WHEN NEW.type='Pulang' AND EXISTS (SELECT 1 FROM employee_breaks WHERE employee_id=NEW.employee_id AND ended_at IS NULL)
      BEGIN SELECT RAISE(ABORT, 'OPEN_BREAK'); END;`);
  }

  const adminPost = (body, expected = 200) => h.api("/api/operations/payroll", { cookie: h.adminCookie, body }, expected);
  const mobile0 = await h.mobile(0);
  const mobile1 = await h.mobile(1);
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

  await t.test("monthly rate creation lists exact values and rejects overlap and manager writes", async () => {
    const created = await adminPost({
      action: "create-rate",
      employeeId: h.employees[0].id,
      monthlyBaseSalary: 1_800_000,
      overtimeHourlyRate: 30000,
      effectiveFrom: "2020-01-01",
      effectiveTo: "2020-12-31",
    }, 201);
    assert.match(created.rateId, /^[0-9a-f-]{36}$/i);

    const listed = await h.api("/api/operations/payroll?from=2020-01-01&to=2020-12-31", { cookie: h.adminCookie });
    const rate = listed.rates.find(item => item.id === created.rateId);
    assert.deepEqual(rate, {
      id: created.rateId,
      employeeId: h.employees[0].id,
      monthlyBaseSalary: 1_800_000,
      mealAllowanceDaily: null,
      payrollOutletId: h.outlets[0].id,
      overtimeHourlyRate: 30000,
      effectiveFrom: "2020-01-01",
      effectiveTo: "2020-12-31",
      createdAt: rate.createdAt,
    });

    await expectCode("/api/operations/payroll", { cookie: h.adminCookie, body: {
      action: "create-rate",
      employeeId: h.employees[0].id,
      overtimeHourlyRate: 40000,
      monthlyBaseSalary: 1_800_000,
      effectiveFrom: "2020-06-01",
      effectiveTo: "2021-01-01",
    } }, 409, "RATE_OVERLAP");
    await expectCode("/api/operations/payroll", { cookie: h.managerCookies[0], body: {
      action: "create-rate",
      employeeId: h.employees[0].id,
      overtimeHourlyRate: 40000,
      monthlyBaseSalary: 1_800_000,
      effectiveFrom: "2021-01-01",
    } }, 403, "FORBIDDEN");
    assert.equal((await h.api("/api/operations/payroll?from=2020-01-01&to=2020-12-31", { cookie: h.adminCookie })).rates.length, 1);
  });

  await t.test("employee payroll is read-only and retired admin overtime actions are rejected", async () => {
    for (const action of ["request-overtime", "cancel-overtime", "start-break", "end-break"]) {
      const response = await h.request("/api/v1/mobile/payroll", { headers: mobile0, body: { action } });
      assert.equal(response.status, 405, action);
    }
    await expectCode("/api/operations/payroll", {
      cookie: h.adminCookie, body: { action: "decide-overtime" },
    }, 422, "INVALID_FIELD");
  });

  await t.test("a legacy open break is not exposed and does not block real mobile checkout", async () => {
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
      reason: "Current attendance checkout fixture",
    } });
    await h.api("/api/v1/mobile/attendance/submit", { headers: mobile0, body: attendancePayload("Masuk") });

    const breakId = "open-break-archive";
    h.db.prepare(`INSERT INTO employee_breaks (id,employee_id,outlet_id,work_date,started_at)
      VALUES (?,?,?,?,?)`).run(breakId, h.employees[0].id, h.outlets[0].id, workDate, new Date().toISOString());
    const payrollData = await h.api(`/api/v1/mobile/payroll?from=${workDate}&to=${workDate}`, { headers: mobile0 });
    assert.deepEqual(payrollData, { ok: true, slips: [], overtime: [] });

    const checkout = await h.api("/api/v1/mobile/attendance/submit", { headers: mobile0, body: attendancePayload("Pulang") });
    assert.equal(checkout.record.type, "Pulang");
    const stored = h.db.prepare("SELECT type,work_date FROM attendance_records WHERE id=?").get(checkout.record.id);
    assert.deepEqual({ ...stored }, { type: "Pulang", work_date: workDate });
    assert.deepEqual({ ...h.db.prepare("SELECT id,ended_at FROM employee_breaks WHERE id=?").get(breakId) }, { id: breakId, ended_at: null });
  });

  await t.test("work without a monthly salary blocks lock without generating a zero-pay slip", async () => {
    const workDate = "2020-03-01";
    await saveRoster(1, workDate);
    const insert = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)");
    insert.run("payroll-region-zero-in", h.employees[1].id, h.outlets[0].id, "shift1", "Masuk", "2020-03-01T01:00:00.000Z", workDate);
    insert.run("payroll-region-zero-out", h.employees[1].id, h.outlets[0].id, "shift1", "Pulang", "2020-03-01T09:00:00.000Z", workDate);
    const { preview } = await adminPost({ action: "create-preview", outletId: h.outlets[0].id, dateFrom: workDate, dateTo: workDate }, 201);
    assert.deepEqual(preview.missingRateEmployees.map(({ id }) => id), [h.employees[1].id]);
    assert.ok(preview.slips.every(({ employeeId }) => employeeId !== h.employees[1].id));
    const blocked = await adminPost({ action: "lock", periodId: preview.period.id }, 409);
    assert.equal(blocked.code, "PAYROLL_RATE_MISSING");
  });

  let periodId;
  let slipId;
  let originalSnapshot;
  await t.test("preview creation, listing, refresh, and lock preserve the calendar share", async () => {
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
    assert.equal(created.preview.slips[0].snapshot.totals.regularAmount, 62_069);
    assert.equal(created.preview.slips[0].snapshot.rates[0].monthlyBaseSalary, 1_800_000);

    const listed = await h.api("/api/operations/payroll?from=2020-02-01&to=2020-02-01", { cookie: h.adminCookie });
    assert.equal(listed.periods.find(item => item.id === periodId).status, "preview");
    const readPreview = await h.api(`/api/operations/payroll?from=2020-02-01&to=2020-02-01&periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[0] });
    assert.equal(readPreview.preview.period.id, periodId);
    assert.equal(readPreview.preview.slips[0].snapshot.totals.regularAmount, 62_069);
    assert.deepEqual(readPreview.slips, []);
    assert.equal((await h.api("/api/operations/payroll?from=2020-02-01&to=2020-02-01", { cookie: h.managerCookies[1] })).periods.some(item => item.id === periodId), false);
    await expectCode(`/api/operations/payroll?from=2020-02-01&to=2020-02-01&periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[1] }, 404, "PAYROLL_PERIOD_NOT_FOUND");
    const refreshed = await h.api("/api/operations/payroll", { cookie: h.managerCookies[0], body: { action: "refresh-preview", periodId } });
    assert.equal(refreshed.preview.period.id, periodId);
    assert.equal(refreshed.preview.slips[0].snapshot.totals.regularAmount, 62_069);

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
    assert.equal(slip.originalNetAmount, 62_069);
    assert.equal(slip.adjustmentTotal, 2000);
    assert.equal(slip.finalNetAmount, 64_069);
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
    assert.match(csv, /,62069,2000,64069,IDR/);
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
