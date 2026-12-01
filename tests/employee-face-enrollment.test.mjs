import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("only authorized, consented provider enrollment can update employee face status", async (t) => {
  const { api, login, adminCookie, employees: [employee, inactive], managerCookies: [managerCookie], env, objects, db } = await createHarness();
  const hr = { id: "enrollment-hr", username: "enrollment-hr", email: "hr@enrollment.test", name: "HR", role: "HR Admin", outletScope: "all", status: "Aktif" };
  const password = "enrollment-hr-test-password";
  await api("/api/master", { cookie: adminCookie, body: { admins: [hr], adminPasswords: [{ adminId: hr.id, password }], employees: [{ ...inactive, status: "Nonaktif" }] } });
  const hrCookie = await login(hr.username, password);
  const status = async () => (await api("/api/master", { cookie: adminCookie })).employees.find(({ id }) => id === employee.id).faceEnrollment;
  const photo = `data:image/jpeg;base64,/9j/${"A".repeat(40)}`;
  const body = { employeeId: employee.id, photo, consentConfirmed: true };
  const path = "/api/admin/employees/face-enrollment";
  const enroll = (cookie, params, expected) => api(path, { cookie, body: params }, expected);
  const check = (cookie, expected) => api(path, { cookie }, expected);

  // This fixture's master data includes an obsolete caller-supplied Terdaftar value.
  assert.equal(await status(), "Belum");
  await check(undefined, 401);
  await check(managerCookie, 403);
  assert.equal((await check(hrCookie, 503)).code, "FACE_ENROLLMENT_NOT_CONFIGURED");
  assert.equal((await enroll(undefined, body, 401)).code, "UNAUTHORIZED");
  assert.equal((await enroll(managerCookie, body, 403)).code, "FORBIDDEN");
  assert.equal((await enroll(hrCookie, { ...body, consentConfirmed: false }, 422)).code, "FACE_CONSENT_REQUIRED");
  assert.equal((await enroll(hrCookie, { ...body, employeeId: inactive.id }, 409)).code, "EMPLOYEE_INACTIVE");
  assert.equal((await enroll(hrCookie, body, 503)).code, "FACE_ENROLLMENT_NOT_CONFIGURED");

  env.FACE_ENROLLMENT_URL = "https://face.test/enroll";
  env.FACE_VERIFICATION_URL = "https://face.test/verify";
  env.FACE_VERIFICATION_API_KEY = "face-test-secret";
  let confirmation = { employeeId: employee.id, enrolled: false };
  const provider = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, env.FACE_ENROLLMENT_URL);
    assert.equal(init.headers.Authorization, `Bearer ${env.FACE_VERIFICATION_API_KEY}`);
    assert.deepEqual(JSON.parse(init.body), { employeeId: employee.id, photo });
    return Response.json(confirmation);
  });
  assert.deepEqual(await check(hrCookie, 200), { ok: true });
  assert.equal((await enroll(hrCookie, { ...body, photo: 'invalid-photo'.repeat(4) }, 422)).code, "INVALID_EVIDENCE");
  assert.equal(provider.mock.callCount(), 0);
  assert.equal((await enroll(hrCookie, body, 422)).code, "FACE_ENROLLMENT_REJECTED");
  confirmation = { employeeId: inactive.id, enrolled: true };
  assert.equal((await enroll(hrCookie, body, 503)).code, "VERIFICATION_INVALID_RESPONSE");
  assert.equal(await status(), "Belum");

  confirmation = { employeeId: employee.id, enrolled: true };
  assert.equal((await enroll(hrCookie, body, 200)).faceEnrollment, "Terdaftar");
  await api("/api/master", { cookie: adminCookie, body: { employees: [{ ...employee, faceEnrollment: "Belum", name: "Updated name" }] } });
  assert.equal(await status(), "Terdaftar");
  assert.equal((await enroll(adminCookie, body, 409)).code, "FACE_ALREADY_ENROLLED");
  assert.equal(provider.mock.callCount(), 3);
  assert.equal(objects.size, 0);
  const audit = db.prepare("SELECT actor_id, details_json FROM audit_logs WHERE action='employee.face.enroll' AND target_id=?").get(employee.id);
  assert.equal(audit.actor_id, hr.id);
  assert.deepEqual(JSON.parse(audit.details_json), { consentConfirmed: true });
});
