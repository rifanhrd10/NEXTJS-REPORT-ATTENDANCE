import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const payroll = "/api/operations/payroll";
const requests = "/api/operations/requests";

test("payroll reports exact blocking requests across outlets, including concurrent submissions", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const [home, away] = h.outlets;
  const [traveler, , awayCrew] = h.employees;
  const mobile = await Promise.all(h.employees.map((_, index) => h.mobile(index)));
  const adminPost = (path, body, status = 200) => h.api(path, { cookie: h.adminCookie, body }, status);
  const day = "2020-04-10", later = "2020-04-11";
  for (const [employeeId, workDate] of [[traveler.id, day], [traveler.id, later], [awayCrew.id, day]]) {
    await adminPost("/api/operations/roster", {
      action: "assignment.save", employeeId, outletId: away.id, workDate, kind: "work", shiftKey: "shift1", start: "08:00", end: "16:00",
      reason: "Cross-outlet payroll review fixture",
    });
  }
  await adminPost(payroll, { action: "create-rate", employeeId: traveler.id, monthlyBaseSalary: 1_800_000, overtimeHourlyRate: 20_000, effectiveFrom: "2020-01-01" }, 201);
  const archiveOvertime = (id, employeeId, outletId, workDate) => h.db.prepare(`INSERT INTO overtime_requests
    (id,employee_id,outlet_id,work_date,requested_start,requested_end,reason)
    VALUES (?,?,?,?,'17:00','19:00','Archived request')`).run(id, employeeId, outletId, workDate);
  const requestPermission = async (index) => (await h.api("/api/v1/mobile/requests", {
    headers: mobile[index], body: { action: "create", kind: "permission", startDate: day, endDate: day, reason: "Unsettled permission" },
  }, 201)).request.id;
  archiveOvertime("legacy-cross", traveler.id, away.id, day);
  archiveOvertime("legacy-outlet", awayCrew.id, home.id, day);
  archiveOvertime("legacy-later", traveler.id, away.id, later);
  const crossOutletPermission = await requestPermission(0);
  const homePermission = await requestPermission(1);
  const otherEmployeePermission = await requestPermission(2);
  const { preview } = await adminPost(payroll, { action: "create-preview", outletId: home.id, dateFrom: day, dateTo: day }, 201);
  const periodId = preview.period.id;
  assert.deepEqual(preview.slips.map(({ employeeId }) => employeeId), [traveler.id]);
  assert.equal(preview.pendingRequests.pendingWorkforce, 2);
  assert.deepEqual(preview.pendingRequests.workforceIds.toSorted(), [crossOutletPermission, homePermission].toSorted());
  const scopedPreview = (await h.api(`${payroll}?periodId=${periodId}`, { cookie: h.managerCookies[0] })).preview;
  assert.deepEqual(scopedPreview.pendingRequests.workforceIds, [homePermission]);
  const lock = (status) => adminPost(payroll, { action: "lock", periodId }, status);
  const blocked = await lock(409);
  assert.equal(blocked.code, "PAYROLL_PENDING_REQUESTS");
  assert.equal("overtimeIds" in blocked.details, false);
  assert.deepEqual(blocked.details.workforceIds.toSorted(), [crossOutletPermission, homePermission].toSorted());
  assert.equal("pendingOvertime" in blocked.details, false);
  assert.equal(blocked.details.pendingWorkforce, 2);
  const query = `${requests}?from=${day}&to=${day}&status=pending&requestIds=${encodeURIComponent(blocked.details.workforceIds.join(","))}`;
  const visible = async (cookie) => (await h.api(query, { cookie })).requests.map(({ id }) => id).toSorted();
  assert.deepEqual(await visible(h.adminCookie), [crossOutletPermission, homePermission].toSorted());
  assert.deepEqual(await visible(h.managerCookies[0]), [homePermission]);
  assert.deepEqual(await visible(h.managerCookies[1]), [crossOutletPermission]);

  for (const requestId of [crossOutletPermission, homePermission]) {
    await adminPost(requests, { action: "decide", requestId, decision: "reject", decisionNote: "Reviewed before payroll" });
  }
  const reviewed = await adminPost(payroll, { action: "refresh-preview", periodId });
  assert.equal(reviewed.preview.pendingRequests, null);

  const batch = h.env.DB.batch;
  let concurrentId;
  h.env.DB.batch = async (statements) => {
    if (!concurrentId && statements.some(({ sql }) => sql.startsWith("INSERT INTO payroll_slips"))) {
      concurrentId = await requestPermission(0);
    }
    return batch(statements);
  };
  try {
    const raced = await lock(409);
    assert.equal(raced.code, "PAYROLL_PENDING_REQUESTS");
    assert.deepEqual(raced.details.workforceIds, [concurrentId]);
  } finally {
    h.env.DB.batch = batch;
  }
  await adminPost(requests, { action: "decide", requestId: concurrentId, decision: "reject", decisionNote: "Reviewed concurrent request" });
  // Simulate an existing deployment whose trigger definitions still mention overtime.
  h.db.exec(`DROP TRIGGER payroll_lock_pending_guard;
    CREATE TRIGGER payroll_lock_pending_guard BEFORE INSERT ON payroll_employee_lock_days
    WHEN EXISTS (SELECT 1 FROM overtime_requests WHERE status='pending')
    BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END;
    DROP TRIGGER payroll_period_pending_guard;
    CREATE TRIGGER payroll_period_pending_guard BEFORE UPDATE OF status ON payroll_periods
    WHEN NEW.status='locked' AND EXISTS (SELECT 1 FROM overtime_requests WHERE status='pending')
    BEGIN SELECT RAISE(ABORT, 'PAYROLL_PENDING_REQUESTS'); END;`);
  await lock(200);
  const payrollData = await h.api(`${payroll}?from=${day}&to=${later}&periodId=${periodId}`, { cookie: h.adminCookie });
  assert.equal(payrollData.periods.find(({ id }) => id === periodId).status, "locked");
  assert.deepEqual(payrollData.overtime, []);
  assert.equal(h.db.prepare("SELECT COUNT(*) count FROM overtime_requests WHERE status='pending'").get().count, 3);
  const workforce = await h.api(`${requests}?from=${day}&to=${day}&status=pending`, { cookie: h.adminCookie });
  assert.deepEqual(workforce.requests.map(({ id }) => id), [otherEmployeePermission]);
});
