import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

test("master data CRUD preserves values, credentials, and access boundaries", async t => {
  const h = await createHarness();
  t.after(() => h.db.close());
  const save = body => h.api("/api/master", { cookie: h.adminCookie, body });
  const read = () => h.api("/api/master", { cookie: h.adminCookie });

  await t.test("regions create, update, deactivate, and reactivate", async () => {
    const region = { ...h.region, id: "crud-region-extra", code: "EXTRA", name: "Extra region" };
    await save({ regions: [region] });
    assert.deepEqual((await read()).regions.find(r => r.id === region.id), region);
    region.name = "Updated region";
    await save({ regions: [region] });
    assert.deepEqual((await read()).regions.find(r => r.id === region.id), region);
    await save({ regions: [{ ...region, status: "Nonaktif" }] });
    assert.equal((await read()).regions.find(r => r.id === region.id).status, "Nonaktif");
    await save({ regions: [region] });
    assert.equal((await read()).regions.find(r => r.id === region.id).status, "Aktif");
  });

  await t.test("outlets and shift snapshots create, update, deactivate, reactivate", async () => {
    const outlet = { ...h.outlets[0], id: "crud-outlet-extra", name: "Extra outlet" };
    await save({ outlets: [outlet] });
    assert.equal((await read()).outlets.find(r => r.id === outlet.id).name, outlet.name);
    outlet.shifts = { shift1: { name: "Overnight", start: "22:00", end: "06:00" }, shift2: { name: "Day", start: "08:00", end: "16:00" } };
    outlet.timezone = "Asia/Makassar";
    outlet.radius = 300;
    await save({ outlets: [outlet] });
    const stored = (await read()).outlets.find(r => r.id === outlet.id);
    assert.deepEqual(stored.shifts, outlet.shifts);
    assert.equal(stored.timezone, outlet.timezone);
    assert.equal(stored.radius, 300);
    await save({ outlets: [{ ...outlet, status: "Nonaktif" }] });
    assert.equal((await read()).outlets.find(r => r.id === outlet.id).status, "Nonaktif");
    await save({ outlets: [outlet] });
    assert.equal((await read()).outlets.find(r => r.id === outlet.id).status, "Aktif");
  });

  await t.test("positions create, rename linked employees, and deactivate", async () => {
    const position = { id: "crud-position-extra", name: "Cashier", status: "Aktif" };
    await save({ positions: [position] });
    await save({ employees: [{ ...h.employees[0], position: position.name }] });
    position.name = "Senior Cashier";
    await save({ positions: [position], employees: [{ ...h.employees[0], position: position.name }] });
    const master = await read();
    assert.equal(master.positions.find(r => r.id === position.id).name, position.name);
    assert.equal(master.employees.find(r => r.id === h.employees[0].id).position, position.name);
    const inactive = { id: "crud-position-inactive", name: "Kasir", status: "Nonaktif" };
    await save({ positions: [inactive] });
    const conflict = await h.api("/api/master", { cookie: h.adminCookie, body: {
      positions: [{ ...position, name: inactive.name }],
      employees: [{ ...h.employees[0], position: inactive.name }],
    } }, 409);
    assert.equal(conflict.code, "POSITION_NAME_TAKEN");
    const unchanged = await read();
    assert.equal(unchanged.positions.find(r => r.id === position.id).name, position.name);
    assert.equal(unchanged.employees.find(r => r.id === h.employees[0].id).position, position.name);
    await save({ positions: [{ ...inactive, status: "Aktif" }] });
    assert.deepEqual((await read()).positions.filter(r => r.name === inactive.name), [{ ...inactive, status: "Aktif" }]);
    await save({ positions: [{ ...position, status: "Nonaktif" }] });
    assert.equal((await read()).positions.find(r => r.id === position.id).status, "Nonaktif");
  });

  await t.test("employee deactivation revokes sessions without losing attendance or locked payroll", async () => {
    const employee = { ...h.employees[0], id: "crud-employee-extra", code: "8199", name: "Extra employee" };
    await save({ employees: [employee], employeePins: [{ employeeId: employee.id, pin: "819973" }] });
    async function employeeLogin(pin, expected = 200) {
      return h.api("/api/v1/mobile/auth/login", { body: { code: employee.code, pin, device: { id: "android:crud-extra-employee", platform: "android" } } }, expected);
    }
    const first = await employeeLogin("819973");
    employee.name = "Updated employee";
    employee.outletId = h.outlets[1].id;
    employee.fallbackShiftKey = "shift2";
    await save({ employees: [employee] });
    const stored = (await read()).employees.find(r => r.id === employee.id);
    assert.equal(stored.name, employee.name);
    assert.equal(stored.outletId, employee.outletId);
    assert.equal(stored.fallbackShiftKey, "shift2");
    await save({ employeePins: [{ employeeId: employee.id, pin: "947361" }] });
    await h.api("/api/v1/mobile/me", { headers: { authorization: `Bearer ${first.accessToken}` } }, 401);
    await employeeLogin("819973", 401);
    const second = await employeeLogin("947361");
    const workDate = "2020-02-01";
    await h.api("/api/operations/roster", { cookie: h.adminCookie, body: {
      action: "assignment.save", employeeId: employee.id, outletId: employee.outletId,
      workDate, shiftKey: "shift1", kind: "work", start: "08:00", end: "16:00", reason: "Historical attendance fixture",
    } });
    const insert = h.db.prepare("INSERT INTO attendance_records (id,employee_id,outlet_id,shift_key,type,time,work_date) VALUES (?,?,?,?,?,?,?)");
    insert.run("offboard-checkin", employee.id, employee.outletId, "shift1", "Masuk", `${workDate}T01:00:00Z`, workDate);
    insert.run("offboard-checkout", employee.id, employee.outletId, "shift1", "Pulang", `${workDate}T09:00:00Z`, workDate);
    await h.api("/api/operations/payroll", { cookie: h.adminCookie, body: {
      action: "create-rate", employeeId: employee.id, monthlyBaseSalary: 1800000,
      overtimeHourlyRate: 0, effectiveFrom: workDate,
    } }, 201);
    const { preview } = await h.api("/api/operations/payroll", { cookie: h.adminCookie, body: {
      action: "create-preview", outletId: employee.outletId, dateFrom: workDate, dateTo: workDate,
    } }, 201);
    const periodId = preview.period.id;
    await h.api("/api/operations/payroll", { cookie: h.adminCookie, body: { action: "lock", periodId } });
    const readSlip = async () => (await h.api(`/api/operations/payroll?from=${workDate}&to=${workDate}&periodId=${periodId}`, { cookie: h.adminCookie })).slips[0];
    const originalSlip = await readSlip();
    assert.equal(originalSlip.employeeId, employee.id);
    await save({ employees: [{ ...employee, status: "Nonaktif" }] });
    assert.equal((await read()).employees.find(r => r.id === employee.id).status, "Nonaktif");
    await h.api("/api/v1/mobile/me", { headers: { authorization: `Bearer ${second.accessToken}` } }, 401);
    await employeeLogin("947361", 401);
    const history = await h.api(`/api/attendance?employeeId=${employee.id}&from=${workDate}&to=${workDate}`, { cookie: h.adminCookie });
    assert.deepEqual(history.records.map(record => record.id).sort(), ["offboard-checkin", "offboard-checkout"]);
    assert.deepEqual(await readSlip(), originalSlip);
    await save({ employees: [employee] });
    await employeeLogin("947361");
  });

  await t.test("admin create, username edit, password reset and deactivate", async () => {
    const admin = { ...h.managers[0], id: "crud-admin-extra", username: "crud-extra", email: "extra@crud.test", role: "HR Admin", outletScope: "Semua outlet" };
    await save({ admins: [admin], adminPasswords: [{ adminId: admin.id, password: "extra-password-2026" }] });
    const cookie = await h.login(admin.username, "extra-password-2026");
    await h.api("/api/master", { cookie, body: { admins: [{ ...admin, role: "Super Admin" }] } }, 403);
    await h.api("/api/master", { cookie, body: { positions: [{ id: "hr-created", name: "HR Created", status: "Aktif" }] } });
    admin.username = "crud-extra-updated";
    admin.name = "Updated HR";
    await save({ admins: [admin] });
    await h.api("/api/admin/auth/login", { body: { username: "crud-extra", password: "extra-password-2026" } }, 401);
    await h.login(admin.username, "extra-password-2026");
    await save({ adminPasswords: [{ adminId: admin.id, password: "changed-password-2026" }] });
    await h.api("/api/admin/auth/me", { cookie }, 401);
    await h.api("/api/admin/auth/login", { body: { username: admin.username, password: "extra-password-2026" } }, 401);
    const updatedCookie = await h.login(admin.username, "changed-password-2026");
    await save({ admins: [{ ...admin, status: "Nonaktif" }] });
    await h.api("/api/admin/auth/me", { cookie: updatedCookie }, 401);
    await h.api("/api/admin/auth/login", { body: { username: admin.username, password: "changed-password-2026" } }, 401);
  });

  await t.test("duplicate keys and invalid references fail without partially saving master rows", async () => {
    const response = await h.api("/api/master", { cookie: h.adminCookie, body: { regions: [{ ...h.region, id: "must-not-persist", code: "UNSAVED" }], employees: [{ ...h.employees[1], code: h.employees[0].code }] } }, 409);
    assert.equal(response.code, "DUPLICATE_MASTER_FIELD");
    assert.equal((await read()).regions.some(r => r.id === "must-not-persist"), false);
    await h.api("/api/master", { cookie: h.adminCookie, body: { outlets: [{ ...h.outlets[0], regionId: "not-a-region" }] } }, 422);
    assert.equal((await read()).outlets.find(r => r.id === h.outlets[0].id).regionId, h.region.id);
    await h.api("/api/master", { cookie: h.managerCookies[0], body: { regions: [h.region] } }, 403);
    const managerMaster = await h.api("/api/master", { cookie: h.managerCookies[0] });
    assert.deepEqual(managerMaster.outlets.map(o => o.id), [h.outlets[0].id]);
  });

  await t.test("retiring manual leave keeps prior accounts blocked and rejects new manual leave", async () => {
    const [active, legacy] = h.employees;
    const rejected = await h.api("/api/master", {
      cookie: h.adminCookie,
      body: { employees: [{ ...legacy, status: "Cuti" }] },
    }, 422);
    assert.equal(rejected.code, "INVALID_FIELD");
    assert.equal((await read()).employees.find(row => row.id === legacy.id).status, "Aktif");

    h.db.prepare("UPDATE employees SET status='Cuti' WHERE id=?").run(legacy.id);
    h.db.exec(readFileSync(new URL("../drizzle/0013_employee_active_inactive.sql", import.meta.url), "utf8"));
    const { employees } = await read();
    assert.equal(employees.find(row => row.id === legacy.id).status, "Nonaktif");
    assert.equal(employees.find(row => row.id === active.id).status, "Aktif");
    await h.api("/api/v1/mobile/auth/login", {
      body: { code: legacy.code, pin: "731946", device: { id: "android:legacy-employee", platform: "android" } },
    }, 401);
  });
});
