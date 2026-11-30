import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("Shift Full uses saved overnight hours for one attendance pair and supports bulk changes without reasons", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-25T01:00:00Z") });
  const { api, login, env, adminCookie: cookie, employees: [employee], outlets: [original], mobile, db } = await createHarness();
  const outlet = { ...original, shifts: { ...original.shifts, shift2: { name: "Sore", start: "14:00", end: "02:00" } } };
  const saveOutlet = (value) => api("/api/master", { cookie, body: { outlets: [value] } });
  await saveOutlet(outlet);
  const target = { employeeId: employee.id, outletId: outlet.id };
  const path = "/api/operations/roster";
  const write = (body, status) => api(path, { cookie, body: { ...target, ...body } }, status);
  const workDate = "2026-11-25";
  const nextDate = "2026-11-26";
  const range = `from=${workDate}&to=${nextDate}`;
  const read = () => api(`${path}?${range}`, { cookie });
  const pick = ({ shiftKey, start, end }) => [shiftKey, start, end];

  const { assignments: [full, other] } = await write({ action: "assignment.create-many", days: [
    { workDate, slot: "shiftFull" }, { workDate: nextDate, slot: "shift1" },
  ] }, 201);
  assert.deepEqual(pick(full), ["shiftFull", "08:00", "02:00"]);
  assert.deepEqual(pick(other), ["shift1", "08:00", "16:00"]);
  await write({ action: "assignment.update-many", updates: [{ id: other.id, version: 1, slot: "shiftFull" }] });
  const updated = (await read()).assignments.find(({ id }) => id === other.id);
  assert.deepEqual(pick(updated), pick(full));
  await write({ action: "assignment.delete-many", selection: [{ id: updated.id, version: updated.version }] });
  assert.deepEqual((await read()).history.filter(({ assignment_id }) => assignment_id === other.id).map(({ action }) => action).sort(), ["created", "deleted", "updated"]);

  await saveOutlet({ ...original, shifts: { ...original.shifts, shift1: { name: "Pagi", start: "09:00", end: "16:00" } } });
  const { assignment: saved } = await write({ action: "assignment.save", id: full.id, workDate, shiftKey: "shiftFull", kind: "work", start: "10:00", end: "11:00" });
  assert.deepEqual(pick(saved), pick(full));

  const submit = async (type, status = 200) => api("/api/v1/mobile/attendance/submit", {
    headers: await mobile(),
    body: { type, accuracy: 5, latitude: 0, longitude: 0, capturedAt: new Date().toISOString(), clientEventId: crypto.randomUUID(), facePhoto: `data:image/jpeg;base64,/9j/${"A".repeat(40)}` },
  }, status);
  assert.equal((await submit("Masuk")).record.lateMinutes, 0);
  assert.equal((await submit("Masuk", 409)).code, "CHECK_IN_EXISTS");
  t.mock.timers.setTime(Date.parse("2026-11-25T19:00:00Z")); // 02:00 WIB on the following day
  await submit("Pulang");
  assert.equal((await submit("Pulang", 409)).code, "CHECK_OUT_EXISTS");
  const punches = db.prepare("SELECT type, work_date, shift_key, shift_start, shift_end FROM attendance_records WHERE employee_id=? ORDER BY time").all(employee.id);
  assert.deepEqual(punches.map(Object.values), [
    ["Masuk", workDate, "shiftFull", "08:00", "02:00"], ["Pulang", workDate, "shiftFull", "08:00", "02:00"],
  ]);
  const freshCookie = await login(env.ADMIN_BOOTSTRAP_USERNAME, env.ADMIN_BOOTSTRAP_PASSWORD);
  const monitor = await api(`/api/operations/monitor?${range}`, { cookie: freshCookie });
  const row = monitor.rows.find(({ employeeId, date }) => employeeId === employee.id && date === workDate);
  assert.deepEqual([row.shift, row.status, row.earlyMinutes], ["Shift Full", "complete", 0]);
});
