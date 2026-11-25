import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("monitoring hides inactive filter choices without losing historical attendance or widening scope", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const [current, former, historical] = h.employees;
  const [open, closed] = h.outlets;
  const workDate = "2024-06-12";
  const monitor = `/api/operations/monitor?from=${workDate}&to=${workDate}`;
  const punch = h.db.prepare(`INSERT INTO attendance_records
    (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)`);
  for (const employee of [current, former, historical]) {
    await h.api("/api/operations/roster", { cookie: h.adminCookie, body: {
      action: "assignment.create-many", employeeId: employee.id, outletId: employee.outletId,
      reason: "Historical monitoring fixture", days: [{ workDate, slot: "shift1" }],
    } }, 201);
    punch.run(`${employee.id}-in`, employee.id, employee.outletId, "shift1", "Masuk", `${workDate}T01:00:00Z`, workDate);
    punch.run(`${employee.id}-out`, employee.id, employee.outletId, "shift1", "Pulang", `${workDate}T09:00:00Z`, workDate);
  }
  await h.api("/api/master", { cookie: h.adminCookie, body: {
    outlets: [{ ...closed, status: "Nonaktif" }], employees: [former, historical].map((employee) => ({ ...employee, status: "Nonaktif" })),
  } });

  const data = await h.api(monitor, { cookie: h.adminCookie });
  assert.deepEqual(data.outlets.filter(({ active }) => active).map(({ id }) => id), [open.id]);
  assert.ok(data.outlets.some(({ id, active }) => id === closed.id && active === false)); // Used by the outlet recap.
  assert.deepEqual(data.employees.map(({ id }) => id), [current.id]);
  assert.deepEqual(data.rows.map(({ employeeId, outletId, status, checkIn }) => [employeeId, outletId, status, checkIn]),
    [current, former, historical].map((employee) => [employee.id, employee.outletId, "complete", `${workDate}T01:00:00Z`]));

  const east = await h.api(monitor, { cookie: h.managerCookies[1] });
  assert.deepEqual(east.outlets.map(({ id, active }) => [id, active]), [[closed.id, false]]);
  assert.deepEqual(east.employees, []);
  assert.deepEqual(east.rows.map(({ employeeId }) => employeeId), [historical.id]);
  const denied = await h.api(`${monitor}&outletId=${closed.id}`, { cookie: h.managerCookies[0] }, 403);
  assert.equal(denied.code, "OUTLET_FORBIDDEN");
});
