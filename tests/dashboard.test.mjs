import assert from "node:assert/strict";
import test from "node:test";
import { createHarness, seedArchivedApproverDelegation } from "./crud-harness.mjs";

const path = "/api/operations/dashboard";

test("dashboard uses outlet-local rosters and only shows actions within admin scope", async (t) => {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date(`${today}T16:30:00Z`); // 23:30 in Jakarta, 00:30 next day in Makassar
  const dateOffset = (offset) => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
  const tomorrow = dateOffset(1);
  const yesterday = dateOffset(-1);
  t.mock.timers.enable({ apis: ["Date"], now });
  const h = await createHarness();
  t.after(() => h.db.close());
  await h.api(path, {}, 401);
  const [a, b, c] = h.employees;
  const [west, east] = h.outlets;
  const [absent, incomplete, excused] = ["absent", "incomplete", "excused"].map((key, index) => ({
    ...a, id: `dashboard-${key}`, code: String(8201 + index), name: `Dashboard ${key}`,
  }));
  const post = (route, body, expected = 200, cookie = h.adminCookie) => h.api(route, { cookie, body }, expected);
  const pin = "731946";
  await post("/api/master", { employees: [absent, incomplete, excused], employeePins: [{ employeeId: excused.id, pin }], outlets: [
    { ...west, name: "Zulu Outlet" }, { ...east, name: "Alpha Outlet", timezone: "Asia/Makassar" },
  ] });
  const roster = (employee, workDate, start, end) => post("/api/operations/roster", {
    action: "assignment.save", employeeId: employee.id, outletId: employee.outletId, workDate, shiftKey: "shift1", kind: "work", start, end, reason: "Dashboard test roster",
  });
  await roster(a, today, "22:00", "02:00");
  await roster(b, today, "23:45", "04:00");
  await roster(absent, today, "06:00", "14:00");
  await roster(incomplete, today, "08:00", "16:00");
  await roster(excused, today, "14:00", "22:00");
  await roster(c, tomorrow, "00:00", "08:00");

  const punch = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)");
  punch.run("west-checkin", incomplete.id, west.id, "shift1", "Masuk", `${today}T01:00:00Z`, today);
  punch.run("east-checkin", c.id, east.id, "shift1", "Masuk", `${today}T16:00:00Z`, tomorrow);
  punch.run("previous-checkin", b.id, west.id, "shift1", "Masuk", `${yesterday}T01:00:00Z`, yesterday);

  const requestPath = "/api/operations/requests";
  seedArchivedApproverDelegation(h, 1, yesterday, tomorrow);
  const { accessToken } = await h.api("/api/v1/mobile/auth/login", {
    body: { code: excused.code, pin, device: { id: "android:dashboard-excused", platform: "android" } },
  });
  const permission = (headers, date) => h.api("/api/v1/mobile/requests", {
    headers, body: { action: "create", kind: "permission", startDate: date, endDate: date, reason: "Documented appointment" },
  }, 201);
  const approved = await permission({ authorization: `Bearer ${accessToken}` }, today);
  const decision = await post(requestPath, { action: "decide", requestId: approved.request.id, decision: "approve", decisionNote: "Excused by Super Admin" });
  assert.equal(decision.request.status, "approved");
  await permission(await h.mobile(2), dateOffset(2));

  const preview = async (outletId, dateFrom) => (await post("/api/operations/payroll", { action: "create-preview", outletId, dateFrom, dateTo: dateFrom }, 201)).preview.period.id;
  const endedWest = await preview(west.id, yesterday);
  const endedEast = await preview(east.id, today); // Today in Jakarta is already yesterday in Makassar.
  await preview(east.id, tomorrow);

  const result = await h.api(path, { cookie: h.adminCookie });
  assert.deepEqual(result.attendance, { scheduled: 6, checkedIn: 2, notStarted: 1, waiting: 1, absent: 1, excused: 1, incomplete: 1 });
  assert.deepEqual(result.outlets.map(({ id, date, attention }) => [id, date, attention]), [[west.id, today, 3], [east.id, tomorrow, 0]]);
  assert.deepEqual(result.activity.map(({ id }) => id), ["east-checkin", "west-checkin"]);
  assert.equal(result.pendingRequests, 1);
  assert.deepEqual(result.payrollReview, { count: 2, periodId: endedEast });

  const manager = await h.api(path, { cookie: h.managerCookies[0] });
  assert.deepEqual(manager.outlets.map(({ id }) => id), [west.id]);
  assert.deepEqual(manager.activity.map(({ id }) => id), ["west-checkin"]);
  assert.equal(manager.pendingRequests, 0); // A historical delegation no longer expands the queue.
  assert.equal((await h.api(path, { cookie: h.managerCookies[1] })).pendingRequests, 1);
  assert.deepEqual(manager.payrollReview, { count: 1, periodId: endedWest });
});
