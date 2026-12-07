import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("check-in explains the outlet opening time and accepts the exact window boundaries", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-07T02:35:47Z") });
  const { api, mobile, adminCookie, employees: [employee], outlets: [outlet], db } = await createHarness();
  t.after(() => db.close());
  await api("/api/operations/roster", { cookie: adminCookie, body: {
    action: "assignment.save", employeeId: employee.id, outletId: outlet.id,
    workDate: "2026-12-07", shiftKey: "shift2", kind: "work", start: "14:00", end: "22:00",
  } });
  const check = async (at, status) => {
    t.mock.timers.setTime(Date.parse(at));
    return api("/api/v1/mobile/attendance/verify", { headers: await mobile(), body: {
      type: "Masuk", employeeId: employee.id, capturedAt: new Date().toISOString(),
      accuracy: 5, latitude: 0, longitude: 0,
    } }, status);
  };
  const readToday = async () => api("/api/v1/mobile/attendance/today", { headers: await mobile() });
  const today = await readToday();
  assert.equal(today.checkInOpensLabel, "11.00 WIB");
  assert.equal(today.checkInWaitMs, 5_053_000);
  const early = await check("2026-12-07T02:35:47Z", 422);
  assert.equal(early.code, "SHIFT_NOT_MATCHED");
  assert.match(early.error, /mulai absen pukul 11\.00 WIB/);
  assert.equal((await check("2026-12-07T03:59:59Z", 422)).code, "SHIFT_NOT_MATCHED");
  assert.equal((await readToday()).checkInWaitMs, 1_000);
  assert.equal((await check("2026-12-07T04:00:00Z", 200)).location.outletName, outlet.name);
  assert.equal((await readToday()).checkInWaitMs, 0);
  assert.equal((await check("2026-12-07T15:00:00Z", 200)).location.outletName, outlet.name);
  const late = await check("2026-12-07T15:00:01Z", 422);
  assert.equal(late.code, "SHIFT_NOT_MATCHED");
  assert.match(late.error, /sudah ditutup pukul 22\.00 WIB/);
});
