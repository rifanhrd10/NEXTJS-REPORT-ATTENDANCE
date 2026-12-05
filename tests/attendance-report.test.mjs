import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("a monthly report includes month-end punches and only approved absences for the selected employee and outlet", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const [employee, other, outside] = h.employees;
  const punch = h.db.prepare(`INSERT INTO attendance_records
    (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)`);
  punch.run("first-day", employee.id, employee.outletId, "shift1", "Masuk", "2024-02-01T01:00:00Z", "2024-02-01");
  punch.run("overnight-month-end", employee.id, employee.outletId, "shift1", "Pulang", "2024-03-01T01:00:00Z", "2024-02-29");
  punch.run("next-month", employee.id, employee.outletId, "shift1", "Masuk", "2024-03-01T04:00:00Z", "2024-03-01");

  const requests = "/api/operations/requests";
  const employeeHeaders = new Map([[employee.id, await h.mobile(0)], [other.id, await h.mobile(1)]]);
  const request = async (person, workDate, approve) => {
    await h.api("/api/operations/roster", { cookie: h.adminCookie, body: {
      action: "assignment.create-many", employeeId: person.id, outletId: person.outletId,
      reason: "Jadwal laporan bulanan", days: [{ workDate, slot: "shift1" }],
    } }, 201);
    const { request } = await h.api("/api/v1/mobile/requests", { headers: employeeHeaders.get(person.id), body: {
      action: "create", kind: "permission", startDate: workDate, endDate: workDate,
      reason: "Janji yang sudah dijadwalkan",
    } }, 201);
    if (approve) await h.api(requests, { cookie: h.adminCookie, body: {
      action: "decide", requestId: request.id, decision: "approve", decisionNote: "Izin diperiksa dan disetujui",
    } });
  };
  await request(employee, "2024-02-14", true);
  await request(employee, "2024-02-18", false);
  await request(other, "2024-02-14", true);
  await request(employee, "2024-03-05", true);
  await h.api("/api/master", { cookie: h.adminCookie, body: { employees: [{ ...employee, status: "Nonaktif" }] } });

  const report = `/api/attendance?employeeId=${employee.id}&from=2024-02-01&to=2024-02-29&includeAbsences=1`;
  const ownOutlet = await h.api(report, { cookie: h.managerCookies[0] });
  assert.deepEqual(ownOutlet.records.map(({ id }) => id).sort(), ["first-day", "overnight-month-end"]);
  assert.deepEqual(ownOutlet.absences.map(({ employeeId, workDate, kind }) => [employeeId, workDate, kind]),
    [[employee.id, "2024-02-14", "permission"]]);
  const otherOutlet = await h.api(report, { cookie: h.managerCookies[1] });
  assert.deepEqual(otherOutlet.records, []);
  assert.deepEqual(otherOutlet.absences, []);

  punch.run("local", other.id, other.outletId, "shift1", "Masuk", "2024-02-01T02:00:00Z", "2024-02-01");
  punch.run("across-outlets", other.id, outside.outletId, "shift1", "Pulang", "2024-02-05T09:00:00Z", "2024-02-05");
  punch.run("outside", outside.id, outside.outletId, "shift1", "Masuk", "2024-02-06T01:00:00Z", "2024-02-06");
  h.db.prepare("UPDATE attendance_records SET evidence_key = ?, latitude = ? WHERE id = 'local'").run("private-image", -6.1);
  const bulkPath = "/api/attendance/report?month=2024-02";
  await h.api(bulkPath, {}, 401);
  await h.api("/api/attendance/report?month=2024-13", { cookie: h.adminCookie }, 422);
  const activeBulk = await h.api(bulkPath, { cookie: h.adminCookie });
  assert.deepEqual(activeBulk.employees.map(({ id }) => id).sort(), [other.id, outside.id].sort());
  assert.equal(activeBulk.records.length, 3);
  assert.ok(activeBulk.records.every((record) => !("evidenceKey" in record) && !("latitude" in record)));
  assert.deepEqual(activeBulk.absences.map(({ employeeId }) => employeeId), [other.id]);
  assert.equal(activeBulk.outlet, null);

  const archiveBulk = await h.api(`${bulkPath}&includeArchive=1`, { cookie: h.managerCookies[0] });
  assert.deepEqual(archiveBulk.employees.map(({ id }) => id).sort(), [employee.id, other.id].sort());
  assert.deepEqual(archiveBulk.records.map(({ time }) => time).sort(), [
    "2024-02-01T01:00:00Z", "2024-02-01T02:00:00Z", "2024-03-01T01:00:00Z",
  ]);
  assert.deepEqual(archiveBulk.absences.map(({ employeeId }) => employeeId).sort(), [employee.id, other.id].sort());
  const filteredPath = `${bulkPath}&includeArchive=1&outletId=${other.outletId}`;
  const filtered = await h.api(filteredPath, { cookie: h.adminCookie });
  assert.deepEqual(filtered.outlet, { id: other.outletId, name: h.outlets[0].name });
  assert.deepEqual(filtered.employees, archiveBulk.employees);
  assert.deepEqual(filtered.records, archiveBulk.records);
  assert.deepEqual(filtered.absences, archiveBulk.absences);
  const denied = await h.api(filteredPath, { cookie: h.managerCookies[1] }, 403);
  assert.equal(denied.code, "OUTLET_FORBIDDEN");

  h.db.prepare(`WITH RECURSIVE entries(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM entries WHERE n < 10001)
    INSERT INTO attendance_records (id, employee_id, outlet_id, shift_key, type, time, work_date)
    SELECT 'bulk-' || n, ?, ?, 'shift1', 'Masuk', '2024-02-28T01:00:00Z', '2024-02-28' FROM entries`)
    .run(other.id, other.outletId);
  const largeMonth = await h.api(bulkPath, { cookie: h.managerCookies[0] });
  assert.equal(largeMonth.records.length, 10002);
  assert.ok(largeMonth.records.some(({ workDate }) => workDate === "2024-02-01"));

  await h.api("/api/master", { cookie: h.adminCookie, body: { outlets: [{ ...h.outlets[1], status: "Nonaktif" }] } });
  const unavailable = await h.api(`${bulkPath}&outletId=${outside.outletId}`, { cookie: h.adminCookie }, 422);
  assert.equal(unavailable.code, "OUTLET_UNAVAILABLE");
  const historical = await h.api(bulkPath, { cookie: h.adminCookie });
  assert.ok(historical.records.some((record) => record.employeeId === outside.id && record.outletId === outside.outletId));
});
