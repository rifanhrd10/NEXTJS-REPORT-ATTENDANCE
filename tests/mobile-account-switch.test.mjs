import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const { request, api, employees: [first, second] } = await createHarness();
const auth = "/api/v1/mobile/auth";
const cookies = (response) => response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
const login = (employee, device, platform = "web") => request(`${auth}/login`, {
  body: { code: employee.code, pin: "731946", device: { id: device, platform } },
});

test("browser logout allows switching employees without releasing other devices or accepting stale attendance", async () => {
  const browser = "web:shared-browser-test";
  const oldLogin = await login(first, browser);
  assert.equal(oldLogin.status, 200);
  const oldCookie = cookies(oldLogin);
  const newerLogin = await login(first, browser);
  assert.equal(newerLogin.status, 200);
  const currentCookie = cookies(newerLogin);
  const otherLogin = await login(first, "web:other-browser-test");
  assert.equal(otherLogin.status, 200);
  const otherCookie = cookies(otherLogin);
  const native = await login(first, "android:separate-native-test", "android");
  assert.equal(native.status, 200);
  const nativeToken = (await native.json()).accessToken;

  const conflict = await login(second, browser);
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "DEVICE_ALREADY_REGISTERED");
  await api(`${auth}/logout`, { method: "POST", cookie: currentCookie });
  await api(`${auth}/refresh`, { cookie: oldCookie, body: {} }, 401);
  await api("/api/v1/mobile/me", { cookie: currentCookie }, 401);
  assert.equal((await api("/api/v1/mobile/me", { cookie: otherCookie })).employee.id, first.id);

  const switched = await login(second, browser);
  assert.equal(switched.status, 200);
  const newCookie = cookies(switched);
  const stalePunch = await api("/api/v1/mobile/attendance/submit", { cookie: newCookie, body: { employeeId: first.id } }, 409);
  assert.equal(stalePunch.code, "ATTENDANCE_ACCOUNT_CHANGED");
  assert.equal((await api("/api/v1/mobile/me", { cookie: newCookie })).employee.id, second.id);

  await api(`${auth}/logout`, { method: "POST", headers: { authorization: `Bearer ${nativeToken}` } });
  const nativeConflict = await login(second, "android:separate-native-test", "android");
  assert.equal(nativeConflict.status, 409);
  assert.equal((await nativeConflict.json()).code, "DEVICE_ALREADY_REGISTERED");
});

test("only one employee can claim an idle browser when both sign in concurrently", async () => {
  const browser = "web:concurrent-browser-test";
  const outcomes = await Promise.all([login(first, browser), login(second, browser)]);
  assert.deepEqual(outcomes.map((result) => result.status).sort(), [200, 409]);
  const winner = outcomes.findIndex((result) => result.ok);
  const result = await api("/api/v1/mobile/me", { cookie: cookies(outcomes[winner]) });
  assert.equal(result.employee.id, [first, second][winner].id);
});
