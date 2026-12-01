import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("web attendance with photo evidence needs no biometric provider, but requires valid GPS and photo", async (t) => {
  const now = new Date("2026-11-30T01:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const { api, request, adminCookie, employees: [employee], outlets: [outlet], env, objects, db } = await createHarness();
  await api("/api/operations/roster", { cookie: adminCookie, body: {
    action: "assignment.create-many", employeeId: employee.id, outletId: outlet.id,
    days: [{ workDate: "2026-11-30", slot: "shift1" }],
  } }, 201);
  env.APP_ENV = "production";
  assert.equal((await api("/api/health")).status, "healthy");
  const login = await request("/api/v1/mobile/auth/login", { body: {
    code: employee.code, pin: "731946", device: { id: "web:attendance-photo-test", platform: "web" },
  } });
  assert.equal(login.status, 200, await login.clone().text());
  const cookie = login.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
  const location = { accuracy: 5, capturedAt: now.toISOString(), employeeId: employee.id, latitude: 0, longitude: 0, type: "Masuk" };
  const capture = { ...location, clientEventId: crypto.randomUUID(), facePhoto: `data:image/jpeg;base64,/9j/${"A".repeat(40)}` };
  const send = (action, body, expected = 200) => api(`/api/v1/mobile/attendance/${action}`, { cookie, body }, expected);
  const records = () => db.prepare("SELECT COUNT(*) AS count FROM attendance_records WHERE employee_id=?").get(employee.id).count;

  assert.equal((await send("verify", { ...location, latitude: 1 }, 422)).code, "OUT_OF_RADIUS");
  assert.deepEqual((await send("verify", location)).location, { outletName: outlet.name, distance: 0 });
  assert.equal((await send("submit", { ...capture, latitude: 1 }, 422)).code, "OUT_OF_RADIUS");
  assert.equal((await send("submit", { ...capture, facePhoto: undefined }, 422)).code, "INVALID_FIELD");
  assert.equal((await send("submit", { ...capture, facePhoto: "not an image".repeat(4) }, 422)).code, "INVALID_EVIDENCE");
  assert.equal(records(), 0);
  assert.equal(objects.size, 0);

  const accepted = await send("submit", capture);
  assert.equal(accepted.record.biometricStatus, "not-required");
  assert.equal((await send("submit", capture)).replay, true);
  assert.equal(records(), 1);
  assert.equal(objects.size, 1);

  const checkout = { ...capture, clientEventId: crypto.randomUUID(), type: "Pulang" };
  t.mock.timers.setTime(now.getTime() + 6 * 60_000);
  assert.equal((await send("submit", checkout, 422)).code, "STALE_CAPTURE");
  const fresh = { ...checkout, capturedAt: new Date().toISOString() };
  assert.equal((await send("submit", fresh)).record.type, "Pulang");
  assert.equal(records(), 2);
  assert.equal(objects.size, 2);
});
