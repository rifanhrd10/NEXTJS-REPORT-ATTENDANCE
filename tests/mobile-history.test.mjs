import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("employee history covers whole calendar months, shows only recorded days, and isolates employees", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-25T11:00:00Z") });
  const h = await createHarness();
  t.after(() => h.db.close());
  const [employee, other] = h.employees;
  const [home, away] = h.outlets;
  const headers = await h.mobile();
  const base = "/api/v1/mobile/attendance/history";
  await h.api(base, {}, 401);
  await h.api(`${base}?month=2026-13`, { headers }, 422);
  await h.api(`${base}?month=2026-12`, { headers }, 422);

  const insert = h.db.prepare(`INSERT INTO attendance_records
    (id,employee_id,outlet_id,shift_key,type,time,work_date,status,late_minutes) VALUES (?,?,?,'shift1',?,?,?,?,?)`);
  insert.run("early-month", employee.id, home.id, "Masuk", "2026-11-10T01:13:00Z", "2026-11-10", "Terlambat", 13);
  insert.run("rejected", employee.id, home.id, "Masuk", "2026-11-25T00:55:00Z", "2026-11-25", "Ditolak", 0);
  insert.run("retry", employee.id, home.id, "Masuk", "2026-11-25T01:02:00Z", "2026-11-25", "Terlambat", 2);
  insert.run("other", other.id, home.id, "Masuk", "2026-11-24T01:00:00Z", "2026-11-24", "Tepat waktu", 0);
  insert.run("future", employee.id, home.id, "Masuk", "2026-11-26T01:00:00Z", "2026-11-26", "Tepat waktu", 0);
  insert.run("leap", employee.id, away.id, "Masuk", "2024-02-29T14:00:00Z", "2024-02-29", "Tepat waktu", 0);
  insert.run("overnight", employee.id, away.id, "Pulang", "2024-03-01T00:00:00Z", "2024-02-29", "Tepat waktu", 0);
  await h.api("/api/master", { cookie: h.adminCookie, body: { outlets: [{ ...away, timezone: "Asia/Makassar", status: "Nonaktif" }] } });

  await h.api("/api/operations/roster", { cookie: h.adminCookie, body: {
    action: "assignment.create-many", employeeId: employee.id, outletId: home.id,
    reason: "Monthly history approval fixture", days: [{ workDate: "2026-11-22", slot: "shift1" }],
  } }, 201);
  const { request } = await h.api("/api/operations/requests", { cookie: h.managerCookies[0], body: {
    action: "create", employeeId: employee.id, kind: "permission", startDate: "2026-11-22", endDate: "2026-11-22",
    reason: "Janji yang sudah dijadwalkan", paid: false,
  } }, 201);
  await h.api("/api/operations/requests", { cookie: h.adminCookie, body: {
    action: "decide", requestId: request.id, decision: "approve", decisionNote: "Izin sudah diperiksa dan disetujui",
  } });

  const current = await h.api(base, { headers });
  assert.equal(current.month, "2026-11");
  assert.deepEqual(current.rows.map(({ date, status, lateMinutes }) => [date, status, lateMinutes]), [
    ["2026-11-25", "missing-out", 2], ["2026-11-22", "permission", 0], ["2026-11-10", "missing-out", 13],
  ]);
  assert.equal(current.rows[0].checkIn.time, "2026-11-25T01:02:00Z");
  assert.equal(current.rows[0].checkOut, null);
  assert.deepEqual((await h.api(`${base}?month=2024-02`, { headers })).rows, [{
    date: "2024-02-29", status: "complete", lateMinutes: 0,
    checkIn: { time: "2024-02-29T14:00:00Z", timezone: "Asia/Makassar" },
    checkOut: { time: "2024-03-01T00:00:00Z", timezone: "Asia/Makassar" },
  }]);
  assert.deepEqual((await h.api(`${base}?month=2024-03`, { headers })).rows, []);
});
