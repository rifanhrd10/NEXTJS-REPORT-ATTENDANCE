import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

class D1Statement {
  constructor(database, query, bindings = []) {
    this.database = database;
    this.query = query;
    this.bindings = bindings;
  }

  bind(...bindings) {
    return new D1Statement(this.database, this.query, bindings);
  }

  async all() {
    return { results: this.database.prepare(this.query).all(...this.bindings) };
  }

  async first() {
    return this.database.prepare(this.query).get(...this.bindings) ?? null;
  }

  async run() {
    const result = this.database.prepare(this.query).run(...this.bindings);
    return { meta: { changes: Number(result.changes) } };
  }
}

class TestD1 {
  constructor() {
    this.database = new DatabaseSync(":memory:");
    this.database.exec("PRAGMA foreign_keys = ON");
  }

  prepare(query) {
    return new D1Statement(this.database, query);
  }

  async batch(statements) {
    const results = [];
    this.database.exec("BEGIN");
    try {
      for (const statement of statements) {
        const result = this.database.prepare(statement.query).run(...statement.bindings);
        results.push({meta: {changes: Number(result.changes)}});
      }
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  scalar(query) {
    return this.database.prepare(query).get();
  }
}

class TestR2 {
  constructor() {
    this.objects = new Map();
  }

  async delete(key) {
    this.objects.delete(key);
  }

  async get(key) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return {
      body: new Response(stored.bytes).body,
      httpMetadata: { contentType: stored.contentType },
    };
  }

  async put(key, value, options) {
    let bytes;
    if (typeof value === "string") bytes = new TextEncoder().encode(value);
    else if (value instanceof Blob) bytes = new Uint8Array(await value.arrayBuffer());
    else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
    else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    else bytes = new Uint8Array(await new Response(value).arrayBuffer());
    this.objects.set(key, {
      bytes,
      contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
    });
  }
}

const workerUrl = new URL("../dist/server/index.js", import.meta.url);
workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
const { default: worker } = await import(workerUrl.href);
const d1 = new TestD1();
const r2 = new TestR2();
const env = {
  ADMIN_BOOTSTRAP_USERNAME: "superadmin",
  ADMIN_BOOTSTRAP_PASSWORD: "local-admin-password-2026",
  APP_ENV: "test",
  ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  DB: d1,
  EVIDENCE: r2,
};
const executionContext = {
  passThroughOnException() {},
  waitUntil() {},
};

function setCookies(response) {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const value = response.headers.get("set-cookie");
  return value ? [value] : [];
}

function cookieHeader(response) {
  return setCookies(response)
    .map((cookie) => cookie.split(";", 1)[0])
    .join("; ");
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("accept", options.html ? "text/html" : "application/json");
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    headers.set("origin", "http://localhost");
  }
  return worker.fetch(
    new Request(`http://localhost${path}`, {
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      headers,
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    }),
    env,
    executionContext,
  );
}

async function json(response) {
  const body = await response.json();
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  if (body.requestId) assert.match(body.requestId, /^[0-9a-f-]{36}$/i);
  return body;
}

async function adminLogin(username, password) {
  const response = await request("/api/admin/auth/login", {
    body: { username, password },
  });
  return { body: await json(response), cookie: cookieHeader(response), response };
}

async function mobileLogin(code, pin, deviceId) {
  const response = await request("/api/v1/mobile/auth/login", {
    body: {
      code,
      device: { id: deviceId, platform: "android" },
      pin,
    },
  });
  return { body: await json(response), response };
}

function attendancePayload(overrides = {}) {
  return {
    accuracy: 5,
    capturedAt: new Date().toISOString(),
    clientEventId: crypto.randomUUID(),
    facePhoto: `data:image/jpeg;base64,/9j/${"A".repeat(40)}`,
    latitude: 0,
    longitude: 0,
    type: "Masuk",
    ...overrides,
  };
}

test("rendered surfaces ship defensive headers and no demo credentials", async () => {
  const admin = await request("/", { html: true });
  assert.equal(admin.status, 200);
  assert.match(admin.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(admin.headers.get("x-frame-options"), "DENY");
  const adminHtml = await admin.text();
  assert.match(adminHtml, /aria-label="Login admin"/);
  assert.doesNotMatch(adminHtml, /aria-label="Navigasi admin"/);
  assert.doesNotMatch(adminHtml, /admin123|Demo:/i);

  const mobile = await request("/absensi", { html: true });
  assert.equal(mobile.status, 200);
  const mobileHtml = await mobile.text();
  assert.doesNotMatch(mobileHtml, /admin123|faceVerified|demo/i);
});

test("authentication, authorization, attendance, and evidence are isolated end to end", async () => {
    for (const path of ["/api/master", "/api/outlets", "/api/attendance"]) {
      const response = await request(path);
      assert.equal(response.status, 401, path);
      const body = await json(response);
      assert.equal(body.code, "UNAUTHORIZED");
    }

  const emailLogin = await request("/api/admin/auth/login", {
    body: { email: "admin@attendance.local", password: "local-admin-password-2026" },
  });
  assert.equal(emailLogin.status, 422);
  assert.equal((await adminLogin("superadmin", "shortpwd")).response.status, 422);
  const bootstrap = await adminLogin("SuperAdmin", "local-admin-password-2026");
  assert.equal(bootstrap.response.status, 200);
  assert.equal(bootstrap.body.admin.role, "Super Admin");
  assert.equal(bootstrap.body.admin.username, "superadmin");
  assert.match(bootstrap.cookie, /^attendance_admin=/);
  const adminCookie = bootstrap.cookie;

  const adminMe = await request("/api/admin/auth/me", { cookie: adminCookie });
  assert.equal(adminMe.status, 200);

  const adminPage = await request("/", { cookie: adminCookie, html: true });
  assert.equal(adminPage.status, 200);
  assert.match(adminPage.headers.get("cache-control") ?? "", /\bno-store\b/);
  const adminHtml = await adminPage.text();
  assert.match(adminHtml, /aria-label="Navigasi admin"/);
  assert.doesNotMatch(adminHtml, /aria-label="Login admin"/);

  const invalidSessionPage = await request("/", { cookie: "attendance_admin=invalid", html: true });
  assert.equal(invalidSessionPage.status, 200);
  const invalidSessionHtml = await invalidSessionPage.text();
  assert.match(invalidSessionHtml, /aria-label="Login admin"/);
  assert.doesNotMatch(invalidSessionHtml, /aria-label="Navigasi admin"/);

  const masterBeforeResponse = await request("/api/master", { cookie: adminCookie });
  assert.equal(masterBeforeResponse.status, 200);
  const masterBefore = await json(masterBeforeResponse);
  const manager = {
    email: "manager@attendance.local",
    id: "admin-manager",
    name: "Manager Satu",
    outletScope: "outlet-secure-a",
    role: "Outlet Manager",
    status: "Aktif",
    username: "manager-satu",
  };
  const region = {
    code: "SEC",
    dailyBaseSalary: 150000,
    id: "region-secure",
    name: "Wilayah Aman",
    status: "Aktif",
  };
  const outlets = [
    {
      address: "Lokasi A",
      id: "outlet-secure-a",
      latitude: "0",
      longitude: "0",
      name: "Outlet Aman A",
      radius: 250,
      regionId: region.id,
      shiftDetectionWindowMinutes: 720,
      shifts: {
        shift1: { end: "23:59", name: "Harian", start: "00:00" },
        shift2: { end: "13:00", name: "Cadangan", start: "12:00" },
      },
      status: "Aktif",
      timezone: "Asia/Jakarta",
    },
    {
      address: "Lokasi B",
      id: "outlet-secure-b",
      latitude: "1",
      longitude: "1",
      name: "Outlet Aman B",
      radius: 250,
      regionId: region.id,
      shiftDetectionWindowMinutes: 720,
      shifts: {
        shift1: { end: "23:59", name: "Harian", start: "00:00" },
        shift2: { end: "13:00", name: "Cadangan", start: "12:00" },
      },
      status: "Aktif",
      timezone: "Asia/Jakarta",
    },
    {
      address: "Lokasi C",
      id: "outlet-secure-c",
      latitude: "2",
      longitude: "2",
      name: "Outlet Overnight",
      radius: 250,
      regionId: region.id,
      shiftDetectionWindowMinutes: 720,
      shifts: {
        shift1: { end: "17:59", name: "Overnight", start: "18:00" },
        shift2: { end: "17:59", name: "Overnight Cadangan", start: "18:00" },
      },
      status: "Aktif",
      timezone: "Asia/Jakarta",
    },
  ];
  const employees = [
    {
      birthDate: "10/10/1995",
      code: "9001",
      faceEnrollment: "Terdaftar",
      fallbackShiftKey: "shift1",
      id: "employee-secure-a",
      name: "Karyawan A",
      outletId: outlets[0].id,
      position: "Crew",
      shiftKey: "shift1",
      status: "Aktif",
    },
    {
      birthDate: "11/11/1996",
      code: "9002",
      faceEnrollment: "Terdaftar",
      fallbackShiftKey: "shift1",
      id: "employee-secure-b",
      name: "Karyawan B",
      outletId: outlets[1].id,
      position: "Crew",
      shiftKey: "shift1",
      status: "Aktif",
    },
    {
      birthDate: "12/12/1997",
      code: "9003",
      faceEnrollment: "Terdaftar",
      fallbackShiftKey: "shift1",
      id: "employee-secure-c",
      name: "Karyawan C",
      outletId: outlets[2].id,
      position: "Crew",
      shiftKey: "shift1",
      status: "Aktif",
    },
  ];
  const provision = await request("/api/master", {
    body: {
      adminPasswords: [{ adminId: manager.id, password: "manager-password-2026" }],
      admins: [...masterBefore.admins, manager],
      employeePins: [
        { employeeId: employees[0].id, pin: "731946" },
        { employeeId: employees[1].id, pin: "842057" },
        { employeeId: employees[2].id, pin: "953168" },
      ],
      employees,
      outlets,
      positions: [{ id: "position-secure", name: "Crew", status: "Aktif" }],
      regions: [region],
    },
    cookie: adminCookie,
  });
  assert.equal(provision.status, 200, JSON.stringify(await provision.clone().json()));
  const nowInJakarta = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).reduce((parts, part) => ({...parts, [part.type]: part.value}), {});
  const todayDate = `${nowInJakarta.year}-${nowInJakarta.month}-${nowInJakarta.day}`;
  for (const [index, employee] of employees.entries()) {
    const date = new Date(`${todayDate}T00:00:00Z`);
    if (index === 2 && Number(nowInJakarta.hour) < 18) date.setUTCDate(date.getUTCDate() - 1);
    const assignment = await request("/api/operations/roster", {
      cookie: adminCookie,
      body: {action: "assignment.save", employeeId: employee.id, outletId: employee.outletId,
        workDate: date.toISOString().slice(0, 10), shiftKey: "shift1", kind: "work",
        start: outlets[index].shifts.shift1.start, end: outlets[index].shifts.shift1.end,
        reason: "Jadwal operasional terverifikasi"},
    });
    assert.equal(assignment.status, 200, JSON.stringify(await assignment.clone().json()));
  }
  const duplicateUsername = await request("/api/master", {
    body: {
      admins: [{
        ...manager,
        id: "admin-duplicate",
        email: "duplicate@attendance.local",
        username: "MANAGER-SATU",
      }],
    },
    cookie: adminCookie,
  });
  assert.equal(duplicateUsername.status, 409);
  assert.equal((await json(duplicateUsername)).code, "USERNAME_TAKEN");
  const wildcardManager = await request("/api/master", {
    body: {
      admins: [
        {
          ...manager,
          email: "wildcard@attendance.local",
          id: "admin-wildcard",
          outletScope: "Semua outlet",
          username: "wildcard",
        },
      ],
    },
    cookie: adminCookie,
  });
  assert.equal(wildcardManager.status, 422);
  assert.equal((await json(wildcardManager)).code, "INVALID_OUTLET_SCOPE");

    const login = await adminLogin("manager-satu", "manager-password-2026");
    assert.equal(login.response.status, 200);
    const scoped = await request("/api/master", { cookie: login.cookie });
    assert.equal(scoped.status, 200);
    const scopedBody = await json(scoped);
    assert.deepEqual(scopedBody.outlets.map((outlet) => outlet.id), ["outlet-secure-a"]);
    assert.deepEqual(scopedBody.employees.map((employee) => employee.id), ["employee-secure-a"]);
    const forbidden = await request("/api/master", {
      body: { positions: [{ id: "x", name: "Forbidden", status: "Aktif" }] },
      cookie: login.cookie,
    });
    assert.equal(forbidden.status, 403);

  const employeeA = await mobileLogin("9001", "731946", "android:secure-device-a");
  assert.equal(employeeA.response.status, 200);
  assert.ok(employeeA.body.accessToken);
  assert.ok(employeeA.body.refreshToken);
  assert.equal(employeeA.body.employee.birthDate, undefined);
  const authA = { authorization: `Bearer ${employeeA.body.accessToken}` };
  const webLogin = await request("/api/v1/mobile/auth/login", {
    body: {
      code: "9001",
      device: { id: "web:secure-device-a", platform: "web" },
      pin: "731946",
    },
  });
  assert.equal(webLogin.status, 200);
  const webLoginBody = await json(webLogin);
  assert.equal(webLoginBody.accessToken, undefined);
  assert.equal(webLoginBody.refreshToken, undefined);
  assert.match(cookieHeader(webLogin), /^attendance_mobile_access=.*attendance_mobile_refresh=/);
  const stolenDevice = await mobileLogin(
    "9002",
    "842057",
    "android:secure-device-a",
  );
  assert.equal(stolenDevice.response.status, 409);
  assert.equal(stolenDevice.body.code, "DEVICE_ALREADY_REGISTERED");

    let latest;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      latest = await mobileLogin("9001", "000000", `android:wrong-${attempt}-device`);
    }
    assert.equal(latest.response.status, 429);
    assert.equal(latest.body.code, "RATE_LIMITED");

  const firstPayload = attendancePayload();
  const firstSubmit = await request("/api/v1/mobile/attendance/submit", {
    body: firstPayload,
    headers: authA,
  });
  assert.equal(firstSubmit.status, 200, JSON.stringify(await firstSubmit.clone().json()));
  const firstBody = await json(firstSubmit);
  assert.equal(firstBody.replay, false);
  assert.equal(firstBody.record.type, "Masuk");
  assert.equal(firstBody.record.biometricStatus, "pending");

    const replay = await request("/api/v1/mobile/attendance/submit", {
      body: firstPayload,
      headers: authA,
    });
    assert.equal(replay.status, 200);
    const replayBody = await json(replay);
    assert.equal(replayBody.replay, true);
    assert.equal(replayBody.record.id, firstBody.record.id);

    const replayConflict = await request("/api/v1/mobile/attendance/submit", {
      body: { ...firstPayload, latitude: 0.0001 },
      headers: authA,
    });
    assert.equal(replayConflict.status, 409);
    assert.equal((await json(replayConflict)).code, "IDEMPOTENCY_CONFLICT");

    const duplicate = await request("/api/v1/mobile/attendance/submit", {
      body: attendancePayload(),
      headers: authA,
    });
    assert.equal(duplicate.status, 409);
    assert.equal((await json(duplicate)).code, "CHECK_IN_EXISTS");

    const stale = await request("/api/v1/mobile/attendance/submit", {
      body: attendancePayload({
        capturedAt: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
        type: "Pulang",
      }),
      headers: authA,
    });
    assert.equal(stale.status, 422);
    assert.equal((await json(stale)).code, "STALE_CAPTURE");

    const outside = await request("/api/v1/mobile/attendance/submit", {
      body: attendancePayload({ latitude: 0.01, longitude: 0.01, type: "Pulang" }),
      headers: authA,
    });
    assert.equal(outside.status, 422);
    assert.equal((await json(outside)).code, "OUT_OF_RADIUS");

    const employeeB = await mobileLogin("9002", "842057", "android:secure-device-b");
    assert.equal(employeeB.response.status, 200);
    const todayB = await request("/api/v1/mobile/attendance/today", {
      headers: { authorization: `Bearer ${employeeB.body.accessToken}` },
    });
    assert.equal(todayB.status, 200);
    assert.equal((await json(todayB)).records.length, 0);

    const privateEvidence = await request(`/api/attendance/evidence/${firstBody.record.id}`);
    assert.equal(privateEvidence.status, 401);
    const authorizedEvidence = await request(`/api/attendance/evidence/${firstBody.record.id}`, {
      cookie: adminCookie,
    });
    assert.equal(authorizedEvidence.status, 200);
    assert.equal(authorizedEvidence.headers.get("content-type"), "image/jpeg");
    assert.ok((await authorizedEvidence.arrayBuffer()).byteLength > 0);

    const concurrentPayloads = [
      attendancePayload({ latitude: 1, longitude: 1 }),
      attendancePayload({ latitude: 1, longitude: 1 }),
    ];
    const concurrent = await Promise.all(
      concurrentPayloads.map((body) =>
        request("/api/v1/mobile/attendance/submit", {
          body,
          headers: { authorization: `Bearer ${employeeB.body.accessToken}` },
        }),
      ),
    );
    assert.deepEqual(
      concurrent.map((response) => response.status).sort(),
      [200, 409],
    );

    const employeeC = await mobileLogin("9003", "953168", "android:secure-device-c");
    assert.equal(employeeC.response.status, 200);
    const overnight = await request("/api/v1/mobile/attendance/submit", {
      body: attendancePayload({ latitude: 2, longitude: 2 }),
      headers: { authorization: `Bearer ${employeeC.body.accessToken}` },
    });
    assert.equal(overnight.status, 200, JSON.stringify(await overnight.clone().json()));
    const overnightBody = await json(overnight);
    const overnightStored = d1.scalar(
      `SELECT received_at, work_date FROM attendance_records WHERE id = '${overnightBody.record.id}'`,
    );
    const jakartaParts = new Intl.DateTimeFormat("en-CA", {
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      month: "2-digit",
      timeZone: "Asia/Jakarta",
      year: "numeric",
    })
      .formatToParts(new Date(overnightStored.received_at))
      .reduce((parts, part) => ({ ...parts, [part.type]: part.value }), {});
    const jakartaDate = new Date(`${jakartaParts.year}-${jakartaParts.month}-${jakartaParts.day}T00:00:00Z`);
    if (Number(jakartaParts.hour) < 18) jakartaDate.setUTCDate(jakartaDate.getUTCDate() - 1);
    assert.equal(overnightStored.work_date, jakartaDate.toISOString().slice(0, 10));

    const rawBefore = d1.scalar("SELECT time, status FROM attendance_records WHERE id = '" + firstBody.record.id + "'");
    const adjustment = await request("/api/operations/requests", {
      body: {
        action: "create",
        kind: "correction",
        startDate: firstBody.today.date,
        endDate: firstBody.today.date,
        paid: false,
        employeeId: employees[0].id,
        reason: "Koreksi terverifikasi oleh supervisor",
        records: [
          {
            attendanceNote: "Bukti operasional",
            dailyBaseSalary: 150000,
            deduction: 0,
            lateMinutes: 0,
            outletId: outlets[0].id,
            shiftKey: "shift1",
            status: "Tepat waktu",
            time: firstBody.record.time,
            type: "Masuk",
          },
        ],
      },
      cookie: adminCookie,
    });
    assert.equal(adjustment.status, 201, JSON.stringify(await adjustment.clone().json()));
    const correction = await json(adjustment);
    assert.equal(d1.scalar("SELECT COUNT(*) AS total FROM attendance_adjustments").total, 0);
    const selfApproval = await request("/api/operations/requests", {
      cookie: adminCookie,
      body: {action: "decide", requestId: correction.request.id, decision: "approve", decisionNote: "Koreksi diperiksa dari bukti"},
    });
    assert.equal(selfApproval.status, 409);
    const approvedCorrection = await request("/api/operations/requests", {
      cookie: login.cookie,
      body: {action: "decide", requestId: correction.request.id, decision: "approve", decisionNote: "Koreksi diperiksa dari bukti"},
    });
    assert.equal(approvedCorrection.status, 200, JSON.stringify(await approvedCorrection.clone().json()));
    const rawAfter = d1.scalar("SELECT time, status FROM attendance_records WHERE id = '" + firstBody.record.id + "'");
    assert.deepEqual(rawAfter, rawBefore);
    assert.equal(d1.scalar("SELECT COUNT(*) AS total FROM attendance_adjustments").total, 1);
    assert.throws(() => d1.database.prepare("UPDATE attendance_adjustments SET records_json='[]'").run(), /ATTENDANCE_ADJUSTMENT_IMMUTABLE/);
    const nextCorrection = await request("/api/operations/requests", {
      cookie: adminCookie,
      body: {action: "create", employeeId: employees[0].id, kind: "correction", startDate: firstBody.today.date, endDate: firstBody.today.date, reason: "Perbaikan lanjutan bukti supervisor", records: [{outletId: outlets[0].id, shiftKey: "shift1", type: "Masuk", time: firstBody.record.time}]},
    });
    assert.equal(nextCorrection.status, 201, await nextCorrection.clone().text());
    const nextRequest = await json(nextCorrection);
    const cancelCorrection = await request("/api/operations/requests", {cookie: adminCookie, body: {action: "cancel", requestId: nextRequest.request.id}});
    assert.equal(cancelCorrection.status, 200);
    assert.ok(d1.scalar("SELECT COUNT(*) AS total FROM audit_logs").total >= 4);
    const retainedEvidence = d1.scalar(
      `SELECT evidence_key FROM attendance_records WHERE id = '${overnightBody.record.id}'`,
    );
    assert.equal(r2.objects.has(retainedEvidence.evidence_key), true);
    d1.database
      .prepare("UPDATE attendance_records SET work_date = ? WHERE id = ?")
      .run("2000-01-01", overnightBody.record.id);
    const retention = await request("/api/admin/maintenance/retention", {
      body: {},
      cookie: adminCookie,
    });
    assert.equal(retention.status, 200);
    const retentionBody = await json(retention);
    assert.equal(retentionBody.deleted, 1);
    assert.equal(r2.objects.has(retainedEvidence.evidence_key), false);
    assert.equal(
      d1.scalar(
        `SELECT evidence_key FROM attendance_records WHERE id = '${overnightBody.record.id}'`,
      ).evidence_key,
      null,
    );

    const refresh = await request("/api/v1/mobile/auth/refresh", {
      body: { refreshToken: employeeA.body.refreshToken },
      headers: { authorization: `Bearer ${employeeA.body.refreshToken}` },
    });
    assert.equal(refresh.status, 200);
    const refreshBody = await json(refresh);
    assert.notEqual(refreshBody.accessToken, employeeA.body.accessToken);
    const oldAccess = await request("/api/v1/mobile/me", { headers: authA });
    assert.equal(oldAccess.status, 401);
    const logout = await request("/api/v1/mobile/auth/logout", {
      headers: { authorization: `Bearer ${refreshBody.accessToken}` },
      method: "POST",
    });
    assert.equal(logout.status, 200);
    const revoked = await request("/api/v1/mobile/me", {
      headers: { authorization: `Bearer ${refreshBody.accessToken}` },
    });
    assert.equal(revoked.status, 401);

  const health = await request("/api/health");
  assert.equal(health.status, 200);
  assert.equal((await json(health)).status, "healthy");
});
