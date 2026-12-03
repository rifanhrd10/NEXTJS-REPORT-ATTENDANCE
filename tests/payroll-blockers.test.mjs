import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const payroll = "/api/operations/payroll";
const requests = "/api/operations/requests";

test("payroll reports exact blocking requests across outlets, including concurrent submissions", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const [home, away] = h.outlets;
  const [traveler, homeCrew, awayCrew] = h.employees;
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
  const requestOvertime = async (index, workDate) => (await h.api("/api/v1/mobile/payroll", {
    headers: mobile[index], body: { action: "request-overtime", workDate, start: "17:00", end: "19:00", reason: "Unsettled overtime" },
  }, 201)).overtimeId;
  const requestPermission = async (index) => (await h.api("/api/v1/mobile/requests", {
    headers: mobile[index], body: { action: "create", kind: "permission", startDate: day, endDate: day, reason: "Unsettled permission" },
  }, 201)).request.id;
  const crossOutletOvertime = await requestOvertime(0, day);
  const otherEmployeeOvertime = await requestOvertime(2, day);
  const otherDateOvertime = await requestOvertime(0, later);
  const crossOutletPermission = await requestPermission(0);
  const homePermission = await requestPermission(1);
  const otherEmployeePermission = await requestPermission(2);
  const { preview } = await adminPost(payroll, { action: "create-preview", outletId: home.id, dateFrom: day, dateTo: day }, 201);
  const periodId = preview.period.id;
  assert.deepEqual(preview.slips.map(({ employeeId }) => employeeId), [traveler.id]);
  const lock = (status) => adminPost(payroll, { action: "lock", periodId }, status);
  const blocked = await lock(409);
  assert.equal(blocked.code, "PAYROLL_PENDING_REQUESTS");
  assert.deepEqual(blocked.details.overtimeIds, [crossOutletOvertime]);
  assert.deepEqual(blocked.details.workforceIds.toSorted(), [crossOutletPermission, homePermission].toSorted());
  assert.equal(blocked.details.pendingOvertime, 1);
  assert.equal(blocked.details.pendingWorkforce, 2);
  const query = `${requests}?from=${day}&to=${day}&status=pending&requestIds=${encodeURIComponent(blocked.details.workforceIds.join(","))}`;
  const visible = async (cookie) => (await h.api(query, { cookie })).requests.map(({ id }) => id).toSorted();
  assert.deepEqual(await visible(h.adminCookie), [crossOutletPermission, homePermission].toSorted());
  assert.deepEqual(await visible(h.managerCookies[0]), [homePermission]);
  assert.deepEqual(await visible(h.managerCookies[1]), [crossOutletPermission]);

  const rejectOvertime = (overtimeId) => adminPost(payroll, { action: "decide-overtime", overtimeId, decision: "rejected", reason: "Reviewed before payroll" });
  await rejectOvertime(crossOutletOvertime);
  for (const requestId of [crossOutletPermission, homePermission]) {
    await adminPost(requests, { action: "decide", requestId, decision: "reject", decisionNote: "Reviewed before payroll" });
  }

  const batch = h.env.DB.batch;
  let concurrentId;
  h.env.DB.batch = async (statements) => {
    if (!concurrentId && statements.some(({ sql }) => sql.startsWith("INSERT INTO payroll_slips"))) {
      concurrentId = await requestOvertime(0, day);
    }
    return batch(statements);
  };
  try {
    const raced = await lock(409);
    assert.equal(raced.code, "PAYROLL_PENDING_REQUESTS");
    assert.deepEqual(raced.details.overtimeIds, [concurrentId]);
  } finally {
    h.env.DB.batch = batch;
  }
  await rejectOvertime(concurrentId);
  await lock(200);
  const payrollData = await h.api(`${payroll}?from=${day}&to=${later}&periodId=${periodId}`, { cookie: h.adminCookie });
  assert.equal(payrollData.periods.find(({ id }) => id === periodId).status, "locked");
  for (const id of [otherEmployeeOvertime, otherDateOvertime]) {
    assert.equal(payrollData.overtime.find((item) => item.id === id).status, "pending");
  }
  const workforce = await h.api(`${requests}?from=${day}&to=${day}&status=pending`, { cookie: h.adminCookie });
  assert.deepEqual(workforce.requests.map(({ id }) => id), [otherEmployeePermission]);
});
