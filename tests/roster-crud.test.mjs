import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHarness, seedLegacyStaffingRule } from "./crud-harness.mjs";

const harness = await createHarness();
const { api, adminCookie, employees, managerCookies, mobile, outlets } = harness;
const [employeeAHeaders, employeeBHeaders, employeeCHeaders] = await Promise.all([mobile(0), mobile(1), mobile(2)]);

const legacyStatements = readFileSync(new URL("../drizzle/0006_retail_roster.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint").map(statement => statement.trim());
const legacySwapTriggers = legacyStatements.filter(statement => /^CREATE TRIGGER `roster_active_swap_/.test(statement));
// Install the old schema and requests before the first roster access, exercising runtime upgrades.
harness.db.exec(legacyStatements.filter(statement =>
  /^CREATE TABLE `(roster_assignments|shift_swap_requests|roster_change_history)`/.test(statement)
  || /^CREATE (?:UNIQUE )?INDEX `(?:roster_|swap_)/.test(statement)
  || legacySwapTriggers.includes(statement)
).join("\n"));
const legacyAdminId = harness.db.prepare("SELECT id FROM admins WHERE role='Super Admin'").get().id;
const legacyPairs = ["pending_counterpart", "accepted"].map((status, statusIndex) => {
  const pairs = [0, 1].map(index => {
    const workDate = `2041-0${statusIndex + 1}-${10 + index}`;
    const rows = employees.slice(0, 2).map(employee => {
      const id = `legacy-${status}-${index}-${employee.id}`;
      harness.db.prepare(`INSERT INTO roster_assignments
        (id,employee_id,outlet_id,work_date,shift_key,kind,start,end,start_at,end_at,reason,actor_admin_id)
        VALUES (?,?,?,?,'shift1','work','08:00','16:00',0,0,'Jadwal lama',?)`)
        .run(id, employee.id, outlets[0].id, workDate, legacyAdminId);
      return { id, employeeId: employee.id, outletId: outlets[0].id, workDate, version: 1 };
    });
    const pair = { first: rows[0], second: rows[1] };
    seedArchivedSwap(pair, status);
    return pair;
  });
  return { status, pairs };
});
harness.db.prepare(`INSERT INTO roster_change_history
  (id,assignment_id,employee_id,work_date,action,before_json,after_json,reason,actor_type,actor_id)
  VALUES ('legacy-swap-audit',?,?,?,'swap',NULL,?,'Pertukaran historis','admin',?)`)
  .run(legacyPairs[0].pairs[0].first.id, employees[0].id, "2041-01-10",
    JSON.stringify(legacyPairs[0].pairs[0].first), legacyAdminId);
const archivedRequests = () => harness.db.prepare("SELECT * FROM shift_swap_requests ORDER BY id").all();
const originalRequests = archivedRequests();
const originalAudit = harness.db.prepare("SELECT * FROM roster_change_history WHERE id='legacy-swap-audit'").get();

function assignmentPayload(overrides = {}) {
  return {
    action: "assignment.save",
    id: "",
    employeeId: employees[0].id,
    outletId: outlets[0].id,
    workDate: "2040-01-10",
    shiftKey: "shift1",
    kind: "work",
    start: "08:00",
    end: "16:00",
    reason: "Penjadwalan CRUD",
    ...overrides,
  };
}

async function createAssignment(overrides = {}, cookie = adminCookie) {
  const body = await api("/api/operations/roster", { cookie, body: assignmentPayload(overrides) });
  return body.assignment;
}

async function expectProblem(path, options, status, code) {
  const body = await api(path, options, status);
  assert.equal(body.code, code);
  return body;
}

async function createPair(firstDate, secondDate) {
  const first = await createAssignment({ workDate: firstDate, reason: `Jadwal ${firstDate}` });
  const second = await createAssignment({
    employeeId: employees[1].id,
    workDate: secondDate,
    shiftKey: "shift2",
    start: "16:00",
    end: "23:00",
    reason: `Jadwal ${secondDate}`,
  });
  return { first, second };
}

function seedArchivedSwap(pair, status) {
  const id = `archived-${pair.first.id}`;
  harness.db.prepare(`INSERT INTO shift_swap_requests
    (id,requester_employee_id,counterpart_employee_id,requester_assignment_id,counterpart_assignment_id,
     requester_assignment_version,counterpart_assignment_version,status,reason)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id, pair.first.employeeId, pair.second.employeeId, pair.first.id, pair.second.id,
      pair.first.version, pair.second.version, status, "Permintaan historis");
  return id;
}

test("manual roster CRUD and retired shift swaps", async (t) => {
  await t.test("mixed shifts and off days use outlet hours and save without partial writes", async () => {
    const path = "/api/operations/roster";
    const range = `${path}?from=2040-02-01&to=2040-02-12`;
    const body = {
      action: "assignment.create-many",
      employeeId: employees[0].id, outletId: outlets[0].id,
      reason: "Rencana rotasi kerja", start: "00:01", end: "00:02",
      days: [
        { workDate: "2040-02-02", slot: "shift1" },
        { workDate: "2040-02-06", slot: "off" },
        { workDate: "2040-02-12", slot: "shift2" },
      ],
    };
    await expectProblem(path, { cookie: managerCookies[1], body }, 403, "OUTLET_FORBIDDEN");
    await expectProblem(path, { cookie: adminCookie, body: { ...body, days: [{ workDate: "2040-02-30", slot: "shift1" }] } }, 422, "INVALID_DATE");
    await expectProblem(path, { cookie: adminCookie, body: { ...body, days: [...body.days, { ...body.days[0], slot: "off" }] } }, 422, "INVALID_DATES");
    const created = await api(path, { cookie: adminCookie, body }, 201);
    const expected = [
      ["2040-02-02", "work", "08:00", "16:00"],
      ["2040-02-06", "off", "00:00", "00:00"],
      ["2040-02-12", "work", "16:00", "23:00"],
    ];
    const snapshot = ({ workDate, kind, start, end }) => [workDate, kind, start, end];
    assert.deepEqual(created.assignments.map(snapshot), expected);

    await expectProblem(path, { cookie: adminCookie, body: {
      ...body, days: [{ workDate: "2040-02-01", slot: "shift2" }, body.days[1]], reason: "Rencana libur",
    } }, 409, "ROSTER_CONFLICT");

    const { assignments, history } = await api(range, { cookie: adminCookie });
    assert.deepEqual(assignments.map(item => item.id), created.assignments.map(item => item.id));
    assert.deepEqual(history.map(item => item.work_date).sort(), body.days.map(day => day.workDate));
    const employeeRead = await api("/api/v1/mobile/roster?from=2040-02-01&to=2040-02-12", { headers: employeeAHeaders });
    assert.deepEqual(employeeRead.assignments.map(snapshot), expected);
  });

  await t.test("create-many assigns multiple employees atomically and rejects partial conflicts", async () => {
    const path = "/api/operations/roster";
    const bulkBody = {
      action: "assignment.create-many",
      employeeIds: [employees[0].id, employees[1].id],
      outletId: outlets[0].id,
      days: [
        { workDate: "2040-03-01", slot: "shift1" },
        { workDate: "2040-03-02", slot: "off" },
      ],
    };
    const created = await api(path, { cookie: adminCookie, body: bulkBody }, 201);
    assert.equal(created.assignments.length, 4);
    assert.deepEqual(
      created.assignments.map((item) => [item.employeeId, item.workDate, item.kind]),
      [
        [employees[0].id, "2040-03-01", "work"],
        [employees[0].id, "2040-03-02", "off"],
        [employees[1].id, "2040-03-01", "work"],
        [employees[1].id, "2040-03-02", "off"],
      ],
    );

    // If one of the employees already has a date, neither employee receives any new date.
    const conflictBody = await expectProblem(path, {
      cookie: adminCookie,
      body: {
        action: "assignment.create-many",
        employeeIds: [employees[2].id, employees[1].id],
        outletId: outlets[0].id,
        days: [
          { workDate: "2040-03-03", slot: "shift1" },
          { workDate: "2040-03-01", slot: "shift2" },
        ],
      },
    }, 409, "ROSTER_CONFLICT");
    assert.match(conflictBody.error, new RegExp(employees[1].name));
    const afterConflict = await api(`${path}?from=2040-03-01&to=2040-03-03`, { cookie: adminCookie });
    assert.equal(afterConflict.assignments.some((item) => item.employeeId === employees[2].id && item.workDate === "2040-03-03"), false);

    // With skipExisting: true, existing employee/date pairs are skipped without overwriting or failing others.
    const skippedRes = await api(path, {
      cookie: adminCookie,
      body: {
        action: "assignment.create-many",
        employeeIds: [employees[2].id, employees[1].id],
        outletId: outlets[0].id,
        skipExisting: true,
        days: [
          { workDate: "2040-03-01", slot: "shift2" },
          { workDate: "2040-03-03", slot: "shift1" },
        ],
      },
    }, 201);
    assert.equal(skippedRes.skippedCount, 1);
    assert.equal(skippedRes.assignments.length, 3);
    const afterSkip = await api(`${path}?from=2040-03-01&to=2040-03-03`, { cookie: adminCookie });
    assert.equal(afterSkip.assignments.find((item) => item.employeeId === employees[1].id && item.workDate === "2040-03-01")?.shiftKey, "shift1");
    assert.equal(afterSkip.assignments.find((item) => item.employeeId === employees[1].id && item.workDate === "2040-03-03")?.shiftKey, "shift1");
    assert.equal(afterSkip.assignments.find((item) => item.employeeId === employees[2].id && item.workDate === "2040-03-01")?.shiftKey, "shift2");

    // If every selected date already exists for every selected employee, return 409 ROSTER_CONFLICT.
    await expectProblem(path, {
      cookie: adminCookie,
      body: {
        action: "assignment.create-many",
        employeeIds: [employees[1].id],
        outletId: outlets[0].id,
        skipExisting: true,
        days: [{ workDate: "2040-03-01", slot: "shift2" }],
      },
    }, 409, "ROSTER_CONFLICT");
  });

  await t.test("saved dates change atomically, using final overnight intervals and rejecting stale versions", async () => {
    const path = "/api/operations/roster";
    const range = `${path}?from=2040-09-01&to=2040-09-05`;
    const night = await createAssignment({ workDate: "2040-09-02", start: "23:00", end: "10:00" });
    const dayOff = await createAssignment({ workDate: "2040-09-03", kind: "off", start: "00:00", end: "00:00" });
    const unchanged = await createAssignment({ workDate: "2040-09-04" });
    const anotherOutlet = await createAssignment({ workDate: "2040-09-05", outletId: outlets[1].id });
    const calendar = `${range}&employeeId=${night.employeeId}&outletId=${night.outletId}`;
    const { days } = await api(calendar, { cookie: managerCookies[0] });
    const details = ({ id, slot, start, end }) => [id, slot, start, end];
    assert.deepEqual(days.map(details), [
      [night.id, "shift1", "23:00", "10:00"], [dayOff.id, "off", "00:00", "00:00"], [unchanged.id, "shift1", "08:00", "16:00"],
    ]);
    await expectProblem(calendar, { cookie: managerCookies[1] }, 403, "OUTLET_FORBIDDEN");
    const update = ({ id, version }, slot) => ({ id, version, slot });
    const body = { action: "assignment.update-many", employeeId: night.employeeId, outletId: night.outletId, reason: "Rotasi tersimpan" };
    const send = (updates) => ({ cookie: managerCookies[0], body: { ...body, updates } });
    await expectProblem(path, send([update(anotherOutlet, "off")]), 409, "ROSTER_STALE");
    await expectProblem(path, send([update(unchanged, "off"), update(dayOff, "shift1")]), 409, "SHIFT_OVERLAP");
    const afterConflict = await api(range, { cookie: adminCookie });
    assert.deepEqual(afterConflict.assignments.map(({ id, kind, version }) => [id, kind, version]), [
      [night.id, "work", 1], [dayOff.id, "off", 1], [unchanged.id, "work", 1], [anotherOutlet.id, "work", 1],
    ]);
    assert.ok(afterConflict.history.every((item) => item.action === "created"));

    const result = await api(path, send([update(dayOff, "shift1"), update(night, "off")]));
    assert.equal(result.updated, 2);
    await expectProblem(path, send([update(unchanged, "shift2"), update(night, "shift2")]), 409, "ROSTER_STALE");
    const after = await api(range, { cookie: adminCookie });
    assert.deepEqual(after.assignments.map(({ id, kind, start, end, version }) => [id, kind, start, end, version]), [
      [night.id, "off", "00:00", "00:00", 2], [dayOff.id, "work", "08:00", "16:00", 2],
      [unchanged.id, "work", "08:00", "16:00", 1], [anotherOutlet.id, "work", "08:00", "16:00", 1],
    ]);
    const history = after.history.filter((item) => item.action === "updated").sort((a, b) => a.work_date.localeCompare(b.work_date));
    assert.deepEqual(history.map((item) => [item.assignment_id, JSON.parse(item.before_json).kind, JSON.parse(item.after_json).kind]), [
      [night.id, "work", "off"], [dayOff.id, "off", "work"],
    ]);
  });

  await t.test("deletes selected saved dates together, keeps attendance and records each deletion", async () => {
    const path = "/api/operations/roster";
    const range = `${path}?from=2040-10-30&to=2040-11-04`;
    const first = await createAssignment({ workDate: "2040-10-30" });
    const second = await createAssignment({ workDate: "2040-11-01", kind: "off", start: "00:00", end: "00:00" });
    const attended = await createAssignment({ workDate: "2040-11-02" });
    const untouched = await createAssignment({ workDate: "2040-11-04" });
    harness.db.prepare(`INSERT INTO attendance_records
      (id,employee_id,outlet_id,shift_key,type,time,work_date,shift_start,shift_end,source) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run("bulk-delete-punch", attended.employeeId, attended.outletId, attended.shiftKey, "Masuk", "08:00", attended.workDate, attended.start, attended.end, "mobile");
    const { employeeId, outletId } = first;
    const reason = "Penugasan dibatalkan";
    const send = (rows, cookie = managerCookies[0]) => ({
      cookie, body: { action: "assignment.delete-many", employeeId, outletId, reason, selection: rows.map(({ id, version }) => ({ id, version })) },
    });
    await expectProblem(path, send([first, second], managerCookies[1]), 403, "OUTLET_FORBIDDEN");
    await expectProblem(path, send([first, first]), 422, "INVALID_DATES");
    await expectProblem(path, send([first, attended]), 409, "ATTENDANCE_EXISTS");
    const changed = await createAssignment({ id: second.id, workDate: second.workDate, shiftKey: "shift2", start: "16:00", end: "23:00" });
    await expectProblem(path, send([first, second]), 409, "ROSTER_STALE");
    const before = await api(range, { cookie: adminCookie });
    assert.deepEqual(before.assignments.map(({ id }) => id), [first.id, second.id, attended.id, untouched.id]);
    assert.equal(before.history.some(({ action }) => action === "deleted"), false);

    assert.equal((await api(path, send([first, changed]))).deleted, 2);
    const after = await api(range, { cookie: adminCookie });
    assert.deepEqual(after.assignments.map(({ id }) => id), [attended.id, untouched.id]);
    const deletions = after.history.filter(({ action }) => action === "deleted").sort((a, b) => a.work_date.localeCompare(b.work_date));
    assert.deepEqual(deletions.map((row) => [JSON.parse(row.before_json).id, row.after_json, row.reason]), [
      [first.id, null, reason], [second.id, null, reason],
    ]);
    const mobileView = await api(`/api/v1/mobile/roster?from=2040-10-30&to=2040-11-04`, { headers: employeeAHeaders });
    assert.deepEqual(mobileView.assignments.map(({ id }) => id), [attended.id, untouched.id]);
  });

  await t.test("a batch with a concurrently deleted date rejects every remaining change", async () => {
    const path = "/api/operations/roster";
    const first = await createAssignment({ workDate: "2040-12-10" });
    const removed = await createAssignment({ workDate: "2040-12-11" });
    const target = { employeeId: first.employeeId, outletId: first.outletId };
    await api(path, { cookie: adminCookie, body: { action: "assignment.delete", id: removed.id } });

    await expectProblem(path, {
      cookie: adminCookie,
      body: { action: "assignment.update-many", ...target, updates: [first, removed].map(({ id, version }) => ({ id, version, slot: "off" })) },
    }, 409, "ROSTER_STALE");
    await expectProblem(path, {
      cookie: adminCookie,
      body: { action: "assignment.delete-many", ...target, selection: [first, removed].map(({ id, version }) => ({ id, version })) },
    }, 409, "ROSTER_STALE");

    const after = await api(`${path}?from=2040-12-10&to=2040-12-11`, { cookie: adminCookie });
    assert.deepEqual(after.assignments.map(({ id, kind, version }) => [id, kind, version]), [[first.id, "work", first.version]]);
    assert.deepEqual(after.history.filter(({ assignment_id }) => assignment_id === first.id).map(({ action }) => action), ["created"]);
  });

  await t.test("editing without hour overrides preserves the old snapshot until the shift changes", async () => {
    const old = await createAssignment({ workDate: "2040-02-16", start: "08:30", end: "16:30" });
    const path = "/api/operations/roster";
    const body = {
      action: "assignment.save", id: old.id, employeeId: old.employeeId, outletId: old.outletId,
      workDate: old.workDate, kind: "work", shiftKey: old.shiftKey, reason: "Ralat catatan jadwal",
    };
    const same = await api(path, { cookie: adminCookie, body });
    assert.deepEqual([same.assignment.start, same.assignment.end], ["08:30", "16:30"]);
    const switched = await api(path, { cookie: adminCookie, body: { ...body, shiftKey: "shift2" } });
    assert.deepEqual([switched.assignment.start, switched.assignment.end], ["16:00", "23:00"]);
  });

  await t.test("assignment create, read, update, conflict, and delete", async () => {
    const created = await createAssignment();
    assert.equal(created.employeeId, employees[0].id);
    assert.equal(created.version, 1);

    const adminRead = await api("/api/operations/roster?from=2040-01-10&to=2040-01-10", { cookie: adminCookie });
    assert.equal(adminRead.assignments.length, 1);
    assert.equal(adminRead.assignments[0].id, created.id);

    const mobileRead = await api("/api/v1/mobile/roster?from=2040-01-10&to=2040-01-10", { headers: employeeAHeaders });
    assert.deepEqual(Object.keys(mobileRead).sort(), ["assignments", "changes", "ok"]);
    assert.deepEqual(mobileRead.assignments.map(item => item.id), [created.id]);

    const updatedBody = await api("/api/operations/roster", {
      cookie: adminCookie,
      body: assignmentPayload({
        id: created.id,
        shiftKey: "shift2",
        start: "16:00",
        end: "23:00",
        reason: "Rotasi ke shift sore",
      }),
    });
    assert.equal(updatedBody.assignment.id, created.id);
    assert.equal(updatedBody.assignment.shiftKey, "shift2");
    assert.equal(updatedBody.assignment.version, 2);

    await expectProblem("/api/operations/roster", {
      cookie: adminCookie,
      body: assignmentPayload({ kind: "off", start: "00:00", end: "00:00", reason: "Konflik tanggal" }),
    }, 409, "ROSTER_CONFLICT");

    await api("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "assignment.delete", id: created.id, reason: "Jadwal uji selesai" },
    });
    const afterDelete = await api("/api/operations/roster?from=2040-01-10&to=2040-01-10", { cookie: adminCookie });
    assert.equal(afterDelete.assignments.length, 0);
    const employeeChanges = await api("/api/v1/mobile/roster?from=2040-01-10&to=2040-01-10", { headers: employeeAHeaders });
    assert.deepEqual(new Set(employeeChanges.changes.map(item => item.action)), new Set(["created", "updated", "deleted"]));
    await expectProblem("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "assignment.delete", id: created.id, reason: "Tidak boleh terhapus dua kali" },
    }, 404, "ROSTER_NOT_FOUND");
  });

  await t.test("assignment reads and mutations enforce outlet-manager scope", async () => {
    await expectProblem("/api/operations/roster", {
      cookie: managerCookies[0],
      body: assignmentPayload({ workDate: "2040-02-10", outletId: outlets[1].id }),
    }, 403, "OUTLET_FORBIDDEN");

    const outside = await createAssignment({ workDate: "2040-02-11", outletId: outlets[1].id, reason: "Penugasan lintas outlet" });
    await expectProblem("/api/operations/roster", {
      cookie: managerCookies[0],
      body: assignmentPayload({ id: outside.id, workDate: "2040-02-11", outletId: outlets[0].id, reason: "Percobaan mengambil jadwal" }),
    }, 403, "OUTLET_FORBIDDEN");

    const scoped = await api("/api/operations/roster?from=2040-02-11&to=2040-02-11", { cookie: managerCookies[0] });
    assert.equal(scoped.assignments.length, 0);
    assert.deepEqual(scoped.options.outlets.map(item => item.id), [outlets[0].id]);
    await expectProblem("/api/operations/roster?from=2040-02-11&to=2040-02-11&outletId=" + outlets[1].id, { cookie: managerCookies[0] }, 403, "OUTLET_FORBIDDEN");

    await api("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "assignment.delete", id: outside.id, reason: "Bersihkan skenario scope" },
    });
  });

  await t.test("runtime upgrade leaves pending and accepted requests inert for single and bulk changes", async () => {
    seedLegacyStaffingRule(harness);
    assert.deepEqual(harness.db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'roster_active_swap_%'").all(), []);
    for (const { pairs } of legacyPairs) {
      const [firstPair, secondPair] = pairs;
      const { employeeId, outletId, workDate } = firstPair.first;
      const path = "/api/operations/roster";
      const calendar = await api(`${path}?from=${workDate}&to=${secondPair.first.workDate}&employeeId=${employeeId}&outletId=${outletId}`, { cookie: managerCookies[0] });
      assert.equal(calendar.days.length, 2);
      assert.ok(calendar.days.every(day => day.blockedReason === null));
      const edited = await createAssignment({
        ...firstPair.first, shiftKey: "shift2", start: "16:00", end: "23:00", reason: "Koreksi admin",
      }, managerCookies[0]);
      assert.equal(edited.version, 2);
      assert.equal((await api(path, { cookie: managerCookies[0], body: {
        action: "assignment.update-many", employeeId, outletId,
        updates: [edited, secondPair.first].map(({ id, version }) => ({ id, version, slot: "off" })),
      } })).updated, 2);
      await api(path, { cookie: managerCookies[0], body: { action: "assignment.delete", id: firstPair.second.id } });
      assert.equal((await api(path, { cookie: managerCookies[0], body: {
        action: "assignment.delete-many", employeeId, outletId,
        selection: [{ id: edited.id, version: 3 }, { id: secondPair.first.id, version: 2 }],
      } })).deleted, 2);
      const after = await api(`${path}?from=${workDate}&to=${secondPair.first.workDate}`, { cookie: adminCookie });
      assert.deepEqual(after.assignments.map(({ id }) => id), [secondPair.second.id]);
      assert.equal(after.history.filter(row => row.action === "updated").length, 3);
      assert.equal(after.history.filter(row => row.action === "deleted").length, 3);
    }
    assert.deepEqual(archivedRequests(), originalRequests);
    assert.deepEqual(harness.db.prepare("SELECT * FROM roster_change_history WHERE id='legacy-swap-audit'").get(), originalAudit);
  });

  await t.test("all old swap mutations are unavailable and reads expose no swap or counterpart data", async () => {
    const range = "from=2041-01-10&to=2041-02-11";
    const adminRead = await api(`/api/operations/roster?${range}`, { cookie: adminCookie });
    assert.deepEqual(Object.keys(adminRead).sort(), ["assignments", "history", "ok", "options"]);
    assert.ok(adminRead.history.some(row => row.id === originalAudit.id && row.action === "swap"));
    for (const [index, headers] of [employeeAHeaders, employeeBHeaders, employeeCHeaders].entries()) {
      const mobileRead = await api(`/api/v1/mobile/roster?${range}`, { headers });
      assert.deepEqual(Object.keys(mobileRead).sort(), ["assignments", "changes", "ok"]);
      assert.ok(mobileRead.assignments.every(row => row.employeeId === employees[index].id));
      if (index === 0) assert.ok(mobileRead.changes.some(row => row.id === originalAudit.id && row.action === "swap"));
      if (index === 2) assert.deepEqual(mobileRead.assignments, []);
    }
    const pair = legacyPairs[0].pairs[0];
    for (const action of ["swap.create", "swap.accept", "swap.reject", "swap.cancel", "swap.approve"]) {
      const body = {
        action, swapId: originalRequests[0].id, assignmentId: pair.first.id,
        counterpartAssignmentId: pair.second.id, counterpartEmployeeId: pair.second.employeeId, reason: "Alur dihapus",
      };
      for (const headers of [employeeAHeaders, employeeBHeaders]) {
        const response = await harness.request("/api/v1/mobile/roster", { headers, body });
        assert.equal(response.status, 405, `${action}: ${await response.text()}`);
      }
      await expectProblem("/api/operations/roster", { cookie: adminCookie, body }, 422, "INVALID_ACTION");
    }
    assert.deepEqual(archivedRequests(), originalRequests);
  });

  await t.test("migration removes legacy triggers idempotently without deleting archived requests or history", async () => {
    const pair = await createPair("2041-03-10", "2041-03-11");
    seedArchivedSwap(pair, "accepted");
    harness.db.exec(legacySwapTriggers.join("\n"));
    assert.throws(() => harness.db.prepare("DELETE FROM roster_assignments WHERE id=?").run(pair.first.id), /SWAP_PENDING/);
    const requests = archivedRequests();
    const history = harness.db.prepare("SELECT * FROM roster_change_history ORDER BY id").all();
    const migration = readFileSync(new URL("../drizzle/0018_retire_shift_swaps.sql", import.meta.url), "utf8");
    harness.db.exec(migration);
    harness.db.exec(migration);
    assert.deepEqual(harness.db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'roster_active_swap_%'").all(), []);
    assert.deepEqual(archivedRequests(), requests);
    assert.deepEqual(harness.db.prepare("SELECT * FROM roster_change_history ORDER BY id").all(), history);
    await api("/api/operations/roster", { cookie: adminCookie, body: { action: "assignment.delete", id: pair.first.id } });
    assert.deepEqual(archivedRequests(), requests);
  });
});

test("copies the selected calendar week and scope without overwriting another outlet's roster", async () => {
  const path = "/api/operations/roster";
  const [a, b, c] = employees;
  const [home, other] = outlets;
  const seed = (workDate, employeeId = a.id, outletId = home.id, overrides = {}) =>
    createAssignment({ workDate, employeeId, outletId, ...overrides });
  const beforeSource = await seed("2026-12-27");
  const monday = await seed("2026-12-28", a.id, home.id, { start: "09:00", end: "15:00" });
  const tuesday = await seed("2026-12-29");
  const wednesday = await seed("2026-12-30");
  const acrossOutlet = await seed("2026-12-31", a.id, other.id);
  const omit = await seed("2026-12-31", b.id);
  const friday = await seed("2027-01-01", b.id);
  const saturday = await seed("2027-01-02", b.id);
  const acrossHome = await seed("2027-01-02", c.id);
  const sunday = await seed("2027-01-03", a.id, home.id, { kind: "off", start: "00:00", end: "00:00" });
  const occupiedOther = await seed("2027-01-05", a.id, other.id);
  const occupiedHome = await seed("2027-01-06");

  const weekStart = "2027-01-04";
  const preview = (scope = {}, cookie = adminCookie) => api(`${path}?${new URLSearchParams({ copyWeek: weekStart, ...scope })}`, { cookie });
  const ids = ({ days }) => days.map(({ id }) => id);
  const scope = { outletId: home.id };
  assert.deepEqual(ids(await preview(scope)), [monday.id, tuesday.id, wednesday.id, sunday.id, omit.id, friday.id, saturday.id, acrossHome.id]);
  assert.deepEqual(ids(await preview({ employeeId: a.id })), [monday.id, tuesday.id, wednesday.id, acrossOutlet.id, sunday.id]);
  assert.deepEqual(ids(await preview({ ...scope, employeeId: a.id })), [monday.id, tuesday.id, wednesday.id, sunday.id]);
  assert.deepEqual(ids(await preview({ employeeId: a.id }, managerCookies[1])), []);
  await expectProblem(`${path}?copyWeek=${weekStart}&outletId=${other.id}`, { cookie: managerCookies[0] }, 403, "OUTLET_FORBIDDEN");
  await expectProblem(`${path}?copyWeek=2027-01-05&outletId=${home.id}`, { cookie: adminCookie }, 422, "INVALID_WEEK");
  await expectProblem(`${path}?copyWeek=${weekStart}`, { cookie: adminCookie }, 422, "COPY_SCOPE_REQUIRED");

  const managerDraft = await preview({}, managerCookies[0]);
  assert.deepEqual(managerDraft.days.map(({ id, workDate, slot, blockedReason }) => [id, workDate, slot, blockedReason]), [
    [monday.id, "2027-01-04", "shift1", null],
    [tuesday.id, "2027-01-05", "shift1", "Sudah ada jadwal"],
    [wednesday.id, "2027-01-06", "shift1", "Sudah ada jadwal"],
    [sunday.id, "2027-01-10", "off", null],
    [omit.id, "2027-01-07", "shift1", null],
    [friday.id, "2027-01-08", "shift1", null],
    [saturday.id, "2027-01-09", "shift1", null],
  ]);
  assert.ok(managerDraft.days.every(({ outletId, outletName }) => outletId === home.id && outletName === home.name));
  assert.ok(!JSON.stringify(managerDraft).includes(occupiedOther.id));

  const select = ({ id, version }, slot = "off") => ({ id, version, slot });
  const save = (selection, filters = scope, cookie = managerCookies[0]) => ({
    cookie, body: { action: "assignment.copy-week", weekStart, ...filters, selection },
  });
  await expectProblem(path, save([select(acrossOutlet)]), 409, "ROSTER_STALE");
  await expectProblem(path, save([select(acrossHome)]), 409, "ROSTER_STALE");
  await expectProblem(path, save([select(beforeSource)]), 409, "ROSTER_STALE");
  await expectProblem(path, save([select(friday)], { ...scope, employeeId: a.id }), 409, "ROSTER_STALE");
  await expectProblem(path, save([select(tuesday)]), 409, "ROSTER_CONFLICT");
  await expectProblem(path, save([select(wednesday)]), 409, "ROSTER_CONFLICT");

  const setEmployeeStatus = harness.db.prepare("UPDATE employees SET status=? WHERE id=?");
  const setOutletStatus = harness.db.prepare("UPDATE outlets SET status=? WHERE id=?");
  try {
    setEmployeeStatus.run("Nonaktif", b.id);
    setOutletStatus.run("Nonaktif", other.id);
    assert.deepEqual(ids(await preview({ employeeId: a.id })), [monday.id, tuesday.id, wednesday.id, sunday.id]);
    assert.deepEqual(ids(await preview(scope)), [monday.id, tuesday.id, wednesday.id, sunday.id, acrossHome.id]);
    await expectProblem(path, save([select(friday)]), 409, "ROSTER_STALE");
    await expectProblem(path, save([select(acrossOutlet)], { employeeId: a.id }, adminCookie), 409, "ROSTER_STALE");
  } finally {
    setEmployeeStatus.run("Aktif", b.id);
    setOutletStatus.run("Aktif", other.id);
  }

  await createAssignment({ id: omit.id, employeeId: b.id, workDate: omit.workDate, shiftKey: "shift2", start: "16:00", end: "23:00" });
  await expectProblem(path, save([select(omit)]), 409, "ROSTER_STALE");

  const choice = [select(monday, "shift2"), select(sunday), select(saturday, "shift1")];
  const concurrent = await seed("2027-01-08", b.id, other.id);
  const readTarget = () => api(`${path}?from=${weekStart}&to=2027-01-10`, { cookie: adminCookie });
  const beforeSave = await readTarget();
  await expectProblem(path, save([...choice, select(friday, "shift2")]), 409, "ROSTER_CONFLICT");
  const afterConflict = await readTarget();
  assert.deepEqual(afterConflict.assignments, beforeSave.assignments);
  assert.deepEqual(afterConflict.history.map(({ id }) => id).sort(), beforeSave.history.map(({ id }) => id).sort());

  assert.equal((await api(path, save(choice), 201)).created, 3);
  const { assignments, history } = await readTarget();
  const unchanged = assignments.filter(({ id }) => [occupiedOther.id, occupiedHome.id, concurrent.id].includes(id));
  assert.deepEqual(unchanged, beforeSave.assignments);
  const copied = assignments.filter(({ reason }) => reason === "Salin jadwal minggu lalu");
  assert.deepEqual(copied.map(({ employeeId, outletId, workDate, shiftKey, kind, start, end }) =>
    [employeeId, outletId, workDate, shiftKey, kind, start, end]), [
    [a.id, home.id, "2027-01-04", "shift2", "work", "16:00", "23:00"],
    [b.id, home.id, "2027-01-09", "shift1", "work", "08:00", "16:00"],
    [a.id, home.id, "2027-01-10", "shift1", "off", "00:00", "00:00"],
  ]);
  assert.deepEqual(history.filter(({ reason }) => reason === "Salin jadwal minggu lalu").map(({ assignment_id }) => assignment_id).sort(),
    copied.map(({ id }) => id).sort());
});

test("copy respects attendance, approved absences, payroll locks and overnight overlaps", async () => {
  const path = "/api/operations/roster";
  const employeeId = employees[0].id;
  const outletId = outlets[0].id;
  const weekStart = "2027-01-25";
  const dates = "from=2027-01-25&to=2027-01-31";
  const [mon, tue, wed, thu, fri] = await api(path, { cookie: adminCookie, body: {
    action: "assignment.create-many", employeeId, outletId,
    days: ["18", "19", "20", "21", "22"].map(day => ({ workDate: `2027-01-${day}`, slot: "shift1" })),
  } }, 201).then(({ assignments }) => assignments);
  await createAssignment({ outletId: outlets[1].id, workDate: "2027-01-24", start: "23:00", end: "10:00" });
  await api(`/api/operations/requests?${dates}`, { cookie: adminCookie });
  await api(`/api/operations/payroll?${dates}`, { cookie: adminCookie });
  harness.db.prepare(`INSERT INTO attendance_records
    (id,employee_id,outlet_id,shift_key,type,time,work_date,source) VALUES (?,?,?,'shift1','Masuk','08:00','2027-01-26','admin-adjustment')`)
    .run("copy-corrected-attendance", employeeId, outlets[1].id);
  harness.db.prepare(`INSERT INTO workforce_requests(id,employee_id,outlet_id,kind,start_date,end_date,reason,status,created_by_type,decided_by_admin_id)
    VALUES ('copy-approved-request',?,?,'sick','2027-01-27','2027-01-27','Sakit','approved','employee',?)`)
    .run(employeeId, outletId, legacyAdminId);
  harness.db.prepare(`INSERT INTO workforce_absences(id,request_id,employee_id,outlet_id,work_date,kind)
    VALUES ('copy-approved-absence','copy-approved-request',?,?,'2027-01-27','sick')`).run(employeeId, outletId);
  harness.db.prepare(`INSERT INTO payroll_periods(id,outlet_id,date_from,date_to,created_by_admin_id)
    VALUES ('copy-locked-period',?,'2027-01-28','2027-01-28',?)`).run(outletId, legacyAdminId);
  harness.db.prepare(`INSERT INTO payroll_slips(id,period_id,employee_id,outlet_id,snapshot_json,regular_amount,overtime_amount,deductions_amount,original_net_amount)
    VALUES ('copy-locked-slip','copy-locked-period',?,?,'{}',0,0,0,0)`).run(employeeId, outletId);
  harness.db.prepare(`INSERT INTO payroll_employee_lock_days(employee_id,work_date,period_id,slip_id)
    VALUES (?,'2027-01-28','copy-locked-period','copy-locked-slip')`).run(employeeId);
  harness.db.prepare(`UPDATE payroll_periods SET status='locked',expected_lock_days=1,locked_by_admin_id=?,locked_at=CURRENT_TIMESTAMP
    WHERE id='copy-locked-period'`).run(legacyAdminId);

  const { days } = await api(`${path}?copyWeek=${weekStart}&outletId=${outletId}`, { cookie: managerCookies[0] });
  assert.deepEqual(days.map(({ id, blockedReason, hasAbsence }) => [id, blockedReason, hasAbsence]), [
    [mon.id, null, false], [tue.id, "Absensi sudah tercatat", false], [wed.id, null, true],
    [thu.id, "Payroll terkunci", false], [fri.id, null, false],
  ]);
  const versions = new Map(days.map(({ id, version }) => [id, version]));
  const select = ({ id }, slot = "shift1") => ({ id, version: versions.get(id), slot });
  const send = (selection) => ({
    cookie: managerCookies[0], body: { action: "assignment.copy-week", weekStart, outletId, selection },
  });
  for (const [source, code] of [[mon, "SHIFT_OVERLAP"], [tue, "ROSTER_STALE"], [wed, "APPROVED_ABSENCE"], [thu, "PAYROLL_LOCKED"]]) {
    await expectProblem(path, send([select(fri), select(source)]), 409, code);
  }
  const before = await api(`${path}?${dates}`, { cookie: adminCookie });
  assert.deepEqual([before.assignments, before.history], [[], []]);
  await api(path, send([select(mon, "shift2"), select(wed, "off"), select(fri)]), 201);
  const after = await api(`${path}?${dates}`, { cookie: adminCookie });
  assert.deepEqual(after.assignments.map(({ workDate, shiftKey, kind }) => [workDate, shiftKey, kind]), [
    ["2027-01-25", "shift2", "work"], ["2027-01-27", "shift1", "off"], ["2027-01-29", "shift1", "work"],
  ]);
});

test("an inactive colleague’s roster stays in admin history without being exposed to other employees", async () => {
  const [viewer, colleague] = employees;
  const workDate = "2042-01-10";
  const range = `from=${workDate}&to=${workDate}`;
  const headers = employeeAHeaders;
  const { assignment } = await api("/api/operations/roster", {
    cookie: adminCookie,
    body: assignmentPayload({ employeeId: colleague.id, workDate }),
  });
  const mobileRoster = () => api(`/api/v1/mobile/roster?${range}`, { headers });
  assert.deepEqual((await mobileRoster()).assignments, []);

  await api("/api/master", { cookie: adminCookie, body: { employees: [{ ...colleague, status: "Nonaktif" }] } });

  assert.deepEqual((await mobileRoster()).assignments, []);
  const roster = await api(`/api/operations/roster?${range}`, { cookie: adminCookie });
  assert.equal(roster.assignments.find(({ id }) => id === assignment.id)?.employeeName, colleague.name);
  assert.deepEqual(roster.options.employees.map(({ id }) => id).filter((id) => [viewer.id, colleague.id].includes(id)), [viewer.id]);
});
