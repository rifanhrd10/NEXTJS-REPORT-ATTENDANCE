import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

class Statement {
  constructor(db, sql, values = []) { this.db = db; this.sql = sql; this.values = values; }
  bind(...values) { return new Statement(this.db, this.sql, values); }
  async first() { return this.db.prepare(this.sql).get(...this.values) ?? null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.values) }; }
  async run() { return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.values).changes) } }; }
}

export function seedLegacyStaffingRule({ db, outlets }) {
  db.exec(`CREATE TABLE staffing_requirements (
    id TEXT PRIMARY KEY, outlet_id TEXT, shift_key TEXT, position TEXT, minimum INTEGER, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`);
  db.prepare("INSERT INTO staffing_requirements(id,outlet_id,shift_key,position,minimum) VALUES (?,?,?,?,?)")
    .run("legacy-staffing-rule", outlets[0].id, "shift1", "*", 20);
}

export function seedArchivedApproverDelegation({ db, managers, outlets }, principalIndex, validFrom, validTo) {
  const principal = managers[principalIndex];
  const delegate = managers[1 - principalIndex];
  db.exec(`CREATE TABLE IF NOT EXISTS workforce_approver_delegations (
    id TEXT PRIMARY KEY NOT NULL,
    principal_admin_id TEXT NOT NULL REFERENCES admins(id),
    delegate_admin_id TEXT NOT NULL REFERENCES admins(id),
    outlet_id TEXT NOT NULL REFERENCES outlets(id),
    valid_from TEXT NOT NULL,
    valid_to TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_by_admin_id TEXT NOT NULL REFERENCES admins(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  const id = "archived-approver-delegation";
  db.prepare(`INSERT INTO workforce_approver_delegations
    (id,principal_admin_id,delegate_admin_id,outlet_id,valid_from,valid_to,reason,created_by_admin_id)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, principal.id, delegate.id, outlets[principalIndex].id, validFrom, validTo, "Historical approval coverage", principal.id);
  return id;
}

export async function createHarness() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const objects = new Map();
  const env = {
    APP_ENV: "test", ADMIN_BOOTSTRAP_USERNAME: "superadmin", ADMIN_BOOTSTRAP_PASSWORD: "crud-admin-password-2026",
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
    DB: {
      prepare: sql => new Statement(db, sql),
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const results = statements.map(s => ({ meta: { changes: Number(db.prepare(s.sql).run(...s.values).changes) } }));
          db.exec("COMMIT"); return results;
        } catch (error) { db.exec("ROLLBACK"); throw error; }
      },
    },
    EVIDENCE: {
      async put(key, value, options) { objects.set(key, { bytes: new Uint8Array(await new Response(value).arrayBuffer()), contentType: options?.httpMetadata?.contentType }); },
      async get(key) { const object = objects.get(key); return object ? { body: new Response(object.bytes).body, httpMetadata: { contentType: object.contentType } } : null; },
      async delete(key) { objects.delete(key); },
    },
  };
  const { default: worker } = await import("../dist/server/index.js");
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  async function request(path, { body, raw, cookie, headers: input, method } = {}) {
    const headers = new Headers(input);
    if (cookie) headers.set("cookie", cookie);
    if (body !== undefined) headers.set("content-type", "application/json");
    if (body !== undefined || raw !== undefined || (method && method !== "GET")) headers.set("origin", "http://localhost");
    return worker.fetch(new Request(`http://localhost${path}`, { method: method ?? (body !== undefined || raw !== undefined ? "POST" : "GET"), headers, body: body !== undefined ? JSON.stringify(body) : raw }), env, ctx);
  }
  async function api(path, options = {}, expected = 200) {
    const response = await request(path, options);
    const text = await response.text();
    assert.equal(response.status, expected, `${options.body?.action ?? options.method ?? "GET"} ${path}: ${text}`);
    return text ? JSON.parse(text) : null;
  }
  async function login(username, password) {
    const response = await request("/api/admin/auth/login", { body: { username, password } });
    assert.equal(response.status, 200, await response.clone().text());
    return response.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  }
  const adminCookie = await login("superadmin", env.ADMIN_BOOTSTRAP_PASSWORD);
  const region = { id: "crud-region", code: "CRUD", name: "CRUD Region", status: "Aktif" };
  const position = { id: "crud-position", name: "Crew", status: "Aktif" };
  const outlets = ["a", "b"].map(suffix => ({ id: `crud-outlet-${suffix}`, regionId: region.id, name: `CRUD Outlet ${suffix}`, address: `Outlet ${suffix}`, latitude: "0", longitude: "0", radius: 250, shiftDetectionWindowMinutes: 180, status: "Aktif", timezone: "Asia/Jakarta", shifts: { shift1: { name: "Morning", start: "08:00", end: "16:00" }, shift2: { name: "Evening", start: "16:00", end: "23:00" } } }));
  const employees = ["a", "b", "c"].map((suffix, index) => ({ id: `crud-employee-${suffix}`, code: String(8101 + index), name: `CRUD Employee ${suffix}`, birthDate: "01/01/1995", outletId: outlets[index === 2 ? 1 : 0].id, position: position.name, status: "Aktif", fallbackShiftKey: "shift1" }));
  const managers = outlets.map((outlet, index) => ({ id: `crud-manager-${index}`, username: `crud-manager-${index}`, email: `manager-${index}@crud.test`, name: `CRUD Manager ${index}`, role: "Outlet Manager", outletScope: outlet.id, status: "Aktif" }));
  await api("/api/master", { cookie: adminCookie, body: { regions: [region], positions: [position], outlets, employees, admins: managers, adminPasswords: managers.map(a => ({ adminId: a.id, password: "crud-manager-password-2026" })), employeePins: employees.map(e => ({ employeeId: e.id, pin: "731946" })) } });
  const managerCookies = await Promise.all(managers.map(a => login(a.username, "crud-manager-password-2026")));
  async function mobile(index = 0) {
    const data = await api("/api/v1/mobile/auth/login", { body: { code: employees[index].code, pin: "731946", device: { id: `android:crud-employee-${index}`, platform: "android" } } });
    return { authorization: `Bearer ${data.accessToken}` };
  }
  return { db, objects, env, request, api, login, mobile, adminCookie, managerCookies, managers, region, position, outlets, employees };
}
