import assert from "node:assert/strict";
import test from "node:test";
import { createHarness } from "./crud-harness.mjs";

const harness = await createHarness();
const { api, adminCookie, employees, managerCookies, mobile, outlets, position } = harness;
const [employeeAHeaders, employeeBHeaders, employeeCHeaders] = await Promise.all([mobile(0), mobile(1), mobile(2)]);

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

async function createSwap(pair, reason) {
  return api("/api/v1/mobile/roster", {
    headers: employeeAHeaders,
    body: {
      action: "swap.create",
      assignmentId: pair.first.id,
      counterpartAssignmentId: pair.second.id,
      counterpartEmployeeId: employees[1].id,
      reason,
    },
  }, 201);
}

test("roster assignment, staffing requirement, and shift swap CRUD", async (t) => {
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
    assert.equal(mobileRead.viewerEmployeeId, employees[0].id);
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

  await t.test("staffing requirement create, read, update, conflict, scope, and delete", async () => {
    const createdBody = await api("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "requirement.save", id: "", outletId: outlets[0].id, shiftKey: "shift1", position: position.name, minimum: 1 },
    });
    const requirement = createdBody.requirement;
    assert.equal(requirement.minimum, 1);

    const initialRead = await api("/api/operations/roster?from=2040-03-10&to=2040-03-10&outletId=" + outlets[0].id, { cookie: adminCookie });
    assert.deepEqual(initialRead.requirements.map(item => item.id), [requirement.id]);
    assert.deepEqual(initialRead.coverage.map(item => ({ minimum: item.minimum, available: item.available, deficit: item.deficit })), [{ minimum: 1, available: 0, deficit: 1 }]);

    const updatedBody = await api("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "requirement.save", id: requirement.id, outletId: outlets[0].id, shiftKey: "shift2", position: "*", minimum: 2 },
    });
    assert.deepEqual(updatedBody.requirement, { id: requirement.id, outletId: outlets[0].id, shiftKey: "shift2", position: "*", minimum: 2 });

    await expectProblem("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "requirement.save", id: "", outletId: outlets[0].id, shiftKey: "shift2", position: "*", minimum: 3 },
    }, 409, "REQUIREMENT_CONFLICT");

    const outsideBody = await api("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "requirement.save", id: "", outletId: outlets[1].id, shiftKey: "shift1", position: "Scoped B", minimum: 1 },
    });
    await expectProblem("/api/operations/roster", {
      cookie: managerCookies[0],
      body: { action: "requirement.save", id: outsideBody.requirement.id, outletId: outlets[0].id, shiftKey: "shift1", position: "Scoped A", minimum: 1 },
    }, 403, "OUTLET_FORBIDDEN");
    await expectProblem("/api/operations/roster", {
      cookie: managerCookies[0],
      body: { action: "requirement.delete", id: outsideBody.requirement.id },
    }, 403, "OUTLET_FORBIDDEN");

    await api("/api/operations/roster", { cookie: adminCookie, body: { action: "requirement.delete", id: requirement.id } });
    await api("/api/operations/roster", { cookie: adminCookie, body: { action: "requirement.delete", id: outsideBody.requirement.id } });
    const afterDelete = await api("/api/operations/roster?from=2040-03-10&to=2040-03-10&outletId=" + outlets[0].id, { cookie: adminCookie });
    assert.equal(afterDelete.requirements.length, 0);
    assert.equal(afterDelete.coverage.length, 0);
  });

  await t.test("active swaps are unique and keep both assignments immutable", async () => {
    const pair = await createPair("2041-01-10", "2041-01-11");
    await expectProblem("/api/v1/mobile/roster", {
      headers: employeeCHeaders,
      body: { action: "swap.create", assignmentId: pair.first.id, counterpartAssignmentId: pair.second.id, counterpartEmployeeId: employees[1].id, reason: "Mencoba jadwal karyawan lain" },
    }, 422, "ASSIGNMENT_INVALID");
    const { swapId } = await createSwap(pair, "Tukar untuk urusan keluarga");

    await expectProblem("/api/v1/mobile/roster", {
      headers: employeeBHeaders,
      body: { action: "swap.create", assignmentId: pair.second.id, counterpartAssignmentId: pair.first.id, counterpartEmployeeId: employees[0].id, reason: "Permintaan duplikat" },
    }, 409, "SWAP_PENDING");
    await expectProblem("/api/operations/roster", {
      cookie: adminCookie,
      body: assignmentPayload({ id: pair.first.id, workDate: "2041-01-10", reason: "Tidak boleh berubah saat swap" }),
    }, 409, "SWAP_PENDING");
    const { id, version, workDate, employeeId, outletId } = pair.first;
    const { days } = await api(`/api/operations/roster?from=${workDate}&to=${workDate}&employeeId=${employeeId}&outletId=${outletId}`, { cookie: adminCookie });
    assert.match(days[0].blockedReason, /Pertukaran shift/);
    await expectProblem("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "assignment.update-many", employeeId, outletId, updates: [{ id, version, slot: "off" }], reason: "Uji perlindungan edit massal" },
    }, 409, "SWAP_PENDING");
    await expectProblem("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "assignment.delete-many", employeeId, outletId, selection: [{ id, version }], reason: "Uji perlindungan hapus massal" },
    }, 409, "SWAP_PENDING");
    await expectProblem("/api/operations/roster", {
      cookie: adminCookie,
      body: { action: "assignment.delete", id: pair.second.id, reason: "Tidak boleh dihapus saat swap" },
    }, 409, "SWAP_PENDING");

    await api("/api/v1/mobile/roster", { headers: employeeAHeaders, body: { action: "swap.cancel", swapId } });
    const cancelled = await api("/api/v1/mobile/roster?from=2041-01-10&to=2041-01-11", { headers: employeeAHeaders });
    assert.equal(cancelled.swaps.find(item => item.id === swapId).status, "cancelled");
    await expectProblem("/api/v1/mobile/roster", { headers: employeeBHeaders, body: { action: "swap.accept", swapId } }, 409, "SWAP_STALE");
  });

  await t.test("counterpart accepts and outlet manager approves an offered swap", async () => {
    const pair = await createPair("2041-02-10", "2041-02-11");
    const offered = await api("/api/v1/mobile/roster?from=2041-02-10&to=2041-02-11", { headers: employeeAHeaders });
    assert.ok(offered.counterparts.some(item => item.id === pair.second.id && item.employeeId === employees[1].id));

    const { swapId } = await createSwap(pair, "Tukar shift disepakati");
    const requesterRead = await api("/api/v1/mobile/roster?from=2041-02-10&to=2041-02-11", { headers: employeeAHeaders });
    const counterpartRead = await api("/api/v1/mobile/roster?from=2041-02-10&to=2041-02-11", { headers: employeeBHeaders });
    const unrelatedRead = await api("/api/v1/mobile/roster?from=2041-02-10&to=2041-02-11", { headers: employeeCHeaders });
    assert.equal(requesterRead.swaps.find(item => item.id === swapId).status, "pending_counterpart");
    assert.equal(counterpartRead.swaps.find(item => item.id === swapId).status, "pending_counterpart");
    assert.equal(unrelatedRead.swaps.some(item => item.id === swapId), false);
    await expectProblem("/api/v1/mobile/roster", { headers: employeeCHeaders, body: { action: "swap.accept", swapId } }, 409, "SWAP_STALE");

    await api("/api/v1/mobile/roster", { headers: employeeBHeaders, body: { action: "swap.accept", swapId } });
    const awaitingAdmin = await api("/api/operations/roster?from=2041-02-10&to=2041-02-11", { cookie: managerCookies[0] });
    assert.equal(awaitingAdmin.swaps.find(item => item.id === swapId).status, "accepted");
    assert.equal(awaitingAdmin.pendingSwapCount, 1);
    const outsideManagerRead = await api("/api/operations/roster?from=2041-02-10&to=2041-02-11", { cookie: managerCookies[1] });
    assert.equal(outsideManagerRead.swaps.some(item => item.id === swapId), false);
    await expectProblem("/api/operations/roster", {
      cookie: managerCookies[1],
      body: { action: "swap.approve", swapId, reason: "Di luar scope" },
    }, 403, "OUTLET_FORBIDDEN");

    await api("/api/operations/roster", {
      cookie: managerCookies[0],
      body: { action: "swap.approve", swapId, reason: "Sesuai kebutuhan operasional" },
    });
    const approved = await api("/api/operations/roster?from=2041-02-10&to=2041-02-11", { cookie: managerCookies[0] });
    assert.equal(approved.swaps.find(item => item.id === swapId).status, "approved");
    assert.equal(approved.pendingSwapCount, 0);
    const firstAfter = approved.assignments.find(item => item.id === pair.first.id);
    const secondAfter = approved.assignments.find(item => item.id === pair.second.id);
    assert.deepEqual({ employeeId: firstAfter.employeeId, workDate: firstAfter.workDate, shiftKey: firstAfter.shiftKey }, { employeeId: employees[0].id, workDate: "2041-02-11", shiftKey: "shift2" });
    assert.deepEqual({ employeeId: secondAfter.employeeId, workDate: secondAfter.workDate, shiftKey: secondAfter.shiftKey }, { employeeId: employees[1].id, workDate: "2041-02-10", shiftKey: "shift1" });
    await expectProblem("/api/v1/mobile/roster", { headers: employeeAHeaders, body: { action: "swap.cancel", swapId } }, 409, "SWAP_STALE");
    await expectProblem("/api/operations/roster", { cookie: adminCookie, body: { action: "swap.approve", swapId, reason: "Tidak boleh dua kali" } }, 409, "SWAP_NOT_ACCEPTED");
  });

  await t.test("counterpart rejection, requester cancellation, and admin rejection are terminal", async () => {
    const rejectedPair = await createPair("2041-03-10", "2041-03-11");
    const rejectedSwap = await createSwap(rejectedPair, "Permintaan untuk ditolak");
    await api("/api/v1/mobile/roster", { headers: employeeBHeaders, body: { action: "swap.reject", swapId: rejectedSwap.swapId } });
    const rejectedRead = await api("/api/v1/mobile/roster?from=2041-03-10&to=2041-03-11", { headers: employeeAHeaders });
    assert.equal(rejectedRead.swaps.find(item => item.id === rejectedSwap.swapId).status, "rejected");
    await expectProblem("/api/operations/roster", { cookie: adminCookie, body: { action: "swap.approve", swapId: rejectedSwap.swapId, reason: "Tidak boleh" } }, 409, "SWAP_NOT_ACCEPTED");

    const cancelledPair = await createPair("2041-04-10", "2041-04-11");
    const cancelledSwap = await createSwap(cancelledPair, "Permintaan untuk dibatalkan");
    await api("/api/v1/mobile/roster", { headers: employeeAHeaders, body: { action: "swap.cancel", swapId: cancelledSwap.swapId } });
    await expectProblem("/api/v1/mobile/roster", { headers: employeeBHeaders, body: { action: "swap.accept", swapId: cancelledSwap.swapId } }, 409, "SWAP_STALE");

    const adminRejectedPair = await createPair("2041-05-10", "2041-05-11");
    const adminRejectedSwap = await createSwap(adminRejectedPair, "Permintaan ditinjau admin");
    await api("/api/v1/mobile/roster", { headers: employeeBHeaders, body: { action: "swap.accept", swapId: adminRejectedSwap.swapId } });
    await api("/api/operations/roster", { cookie: managerCookies[0], body: { action: "swap.reject", swapId: adminRejectedSwap.swapId, reason: "Kebutuhan staf tidak memungkinkan" } });
    const adminRejectedRead = await api("/api/operations/roster?from=2041-05-10&to=2041-05-11", { cookie: managerCookies[0] });
    const terminal = adminRejectedRead.swaps.find(item => item.id === adminRejectedSwap.swapId);
    assert.equal(terminal.status, "rejected");
    assert.equal(terminal.adminNote, "Kebutuhan staf tidak memungkinkan");
    await expectProblem("/api/v1/mobile/roster", { headers: employeeAHeaders, body: { action: "swap.cancel", swapId: adminRejectedSwap.swapId } }, 409, "SWAP_STALE");
  });
});
