import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("a monthly report includes month-end punches and only approved absences for the selected employee and outlet", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const [employee, other] = h.employees;
  const punch = h.db.prepare(`INSERT INTO attendance_records
    (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)`);
  punch.run("first-day", employee.id, employee.outletId, "shift1", "Masuk", "2024-02-01T01:00:00Z", "2024-02-01");
  punch.run("overnight-month-end", employee.id, employee.outletId, "shift1", "Pulang", "2024-03-01T01:00:00Z", "2024-02-29");
  punch.run("next-month", employee.id, employee.outletId, "shift1", "Masuk", "2024-03-01T04:00:00Z", "2024-03-01");

  const requests = "/api/operations/requests";
  const request = async (person, workDate, approve) => {
    await h.api("/api/operations/roster", { cookie: h.adminCookie, body: {
      action: "assignment.create-many", employeeId: person.id, outletId: person.outletId,
      reason: "Jadwal laporan bulanan", days: [{ workDate, slot: "shift1" }],
    } }, 201);
    const { request } = await h.api(requests, { cookie: h.managerCookies[0], body: {
      action: "create", employeeId: person.id, kind: "permission", startDate: workDate, endDate: workDate,
      reason: "Janji yang sudah dijadwalkan", paid: false,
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
});
