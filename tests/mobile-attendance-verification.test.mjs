import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("web attendance requires matching location and verified evidence before creating a record", async (t) => {
  const now = new Date("2026-11-30T01:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const { api, request, adminCookie, employees: [employee], outlets: [outlet], env, objects, db } = await createHarness();
  // This fixture starts with an employee whose reference already exists at the provider.
  db.prepare("UPDATE employees SET face_enrollment='Terdaftar' WHERE id=?").run(employee.id);
  await api("/api/operations/roster", { cookie: adminCookie, body: {
    action: "assignment.create-many", employeeId: employee.id, outletId: outlet.id,
    days: [{ workDate: "2026-11-30", slot: "shift1" }],
  } }, 201);
  const signIn = async (device) => {
    const response = await request("/api/v1/mobile/auth/login", { body: {
      code: employee.code, pin: "731946", device: { id: device, platform: "web" },
    } });
    assert.equal(response.status, 200, await response.clone().text());
    return response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
  };
  const cookie = await signIn("web:attendance-verification-test");
  const base = "/api/v1/mobile/attendance/";
  const capture = {
    accuracy: 5, capturedAt: now.toISOString(), clientEventId: crypto.randomUUID(), employeeId: employee.id,
    facePhoto: `data:image/jpeg;base64,/9j/${"A".repeat(40)}`, latitude: 0, longitude: 0, type: "Masuk",
  };
  const send = (action, body = capture, status = 200, session = cookie) => api(base + action, { cookie: session, body }, status);
  const records = () => db.prepare("SELECT COUNT(*) AS count FROM attendance_records").get().count;

  assert.equal((await send("submit", capture, 422)).code, "VERIFICATION_REQUIRED");
  const unavailable = await send("verify");
  assert.equal(unavailable.face.verified, false);
  assert.equal(unavailable.expiresAt, undefined);

  env.FACE_VERIFICATION_URL = "https://face-verification.test/verify";
  env.FACE_VERIFICATION_API_KEY = "verification-fixture-key";
  let match = false;
  const verifier = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, env.FACE_VERIFICATION_URL);
    const body = JSON.parse(options.body);
    assert.equal(body.employeeId, employee.id);
    assert.equal(body.photo, capture.facePhoto);
    return Response.json({ verified: match, score: match ? 99 : 5 });
  });
  assert.equal((await send("verify", { ...capture, latitude: 1 }, 422)).code, "OUT_OF_RADIUS");
  assert.equal(verifier.mock.callCount(), 0);
  const rejected = await send("verify");
  assert.equal(rejected.location.outletName, outlet.name);
  assert.equal(rejected.face.verified, false);
  assert.equal((await send("submit", capture, 422)).code, "VERIFICATION_REQUIRED");

  match = true;
  const verified = await send("verify");
  assert.equal(verified.face.verified, true);
  assert.equal(verified.expiresAt, "2026-11-30T01:05:00.000Z");
  assert.equal((await send("submit", { ...capture, facePhoto: capture.facePhoto.replace(/A/g, "B") }, 422)).code, "VERIFICATION_REQUIRED");
  assert.equal((await send("submit", { ...capture, longitude: 0.0001 }, 422)).code, "VERIFICATION_REQUIRED");
  const otherSession = await signIn("web:another-verification-session");
  assert.equal((await send("submit", capture, 422, otherSession)).code, "VERIFICATION_REQUIRED");
  assert.equal(records(), 0);
  assert.equal(objects.size, 0);

  const accepted = await send("submit");
  assert.equal(accepted.record.biometricStatus, "verified");
  assert.equal((await send("submit")).replay, true);
  assert.equal(records(), 1);
  assert.equal(objects.size, 1);
  assert.equal(verifier.mock.callCount(), 2);

  const checkout = { ...capture, clientEventId: crypto.randomUUID(), type: "Pulang" };
  assert.equal((await send("verify", checkout)).face.verified, true);
  t.mock.timers.setTime(now.getTime() + 5 * 60_000);
  assert.equal((await send("submit", checkout, 422)).code, "VERIFICATION_REQUIRED");
  assert.equal(records(), 1);
  assert.equal(objects.size, 1);
});
