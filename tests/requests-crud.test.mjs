import assert from "node:assert/strict";
import test from "node:test";
import { createHarness, seedArchivedApproverDelegation, seedLegacyStaffingRule } from "./crud-harness.mjs";

function dateFromToday(days) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function expectProblem(h, path, options, status, code) {
  const response = await h.request(path, options);
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(body.code, code, JSON.stringify(body));
  return body;
}

test("workforce requests cover supported CRUD, private evidence, grants, and approval scope", async t => {
  const h = await createHarness();
  t.after(() => h.db.close());

  const from = dateFromToday(-2);
  const to = dateFromToday(90);
  const dates = {
    leave: dateFromToday(10),
    permission: dateFromToday(14),
    sickCancel: dateFromToday(18),
    correction: dateFromToday(22),
    awaySick: dateFromToday(26),
    employeeCancel: dateFromToday(30),
  };
  const mobile = await Promise.all([h.mobile(0), h.mobile(1), h.mobile(2)]);
  const adminRequests = (cookie, query = "") => h.api(`/api/operations/requests?from=${from}&to=${to}${query}`, { cookie });
  const mobileRequests = (index, query = "") => h.api(`/api/v1/mobile/requests?from=${from}&to=${to}${query}`, { headers: mobile[index] });
  const saveRoster = (employeeIndex, workDate, outletId = h.employees[employeeIndex].outletId) => h.api("/api/operations/roster", {
    cookie: h.adminCookie,
    body: {
      action: "assignment.save",
      employeeId: h.employees[employeeIndex].id,
      outletId,
      workDate,
      shiftKey: "shift1",
      kind: "work",
      start: "08:00",
      end: "16:00",
      reason: "Roster prerequisite for request regression",
    },
  });
  const createMobile = (index, kind, workDate, reason, extra = {}) => h.api("/api/v1/mobile/requests", {
    headers: mobile[index],
    body: { action: "create", kind, startDate: workDate, endDate: workDate, reason, ...extra },
  }, 201);
  const decide = (cookie, requestId, decision, extra = {}) => h.api("/api/operations/requests", {
    cookie,
    body: { action: "decide", requestId, decision, decisionNote: `${decision} after complete review`, ...extra },
  });

  await t.test("provisions dated roster through the public API", async () => {
    for (const workDate of [dates.leave, dates.correction]) {
      await saveRoster(0, workDate);
    }
    await saveRoster(0, dates.awaySick, h.outlets[1].id);
    const options = await mobileRequests(0);
    assert.deepEqual(
      options.correctionOptions.map(item => item.workDate).filter(value => Object.values(dates).includes(value)).sort(),
      [dates.correction, dates.awaySick, dates.leave].sort(),
    );
  });

  let leaveId;
  await t.test("grants dated leave, keeps attachment private, and consumes usage on approval", async () => {
    await expectProblem(h, "/api/operations/requests/balances", {
      cookie: h.managerCookies[0],
      body: { employeeId: h.employees[0].id, kind: "leave", days: 2, validFrom: from, expiresOn: to, note: "Manager grant denied" },
    }, 403, "FORBIDDEN");

    const grant = await h.api("/api/operations/requests/balances", {
      cookie: h.adminCookie,
      body: { employeeId: h.employees[0].id, kind: "leave", days: 2, validFrom: from, expiresOn: to, note: "Annual leave grant" },
    }, 201);
    assert.match(grant.grantId, /^[0-9a-f-]{36}$/i);

    const futureGrant = await h.api("/api/operations/requests/balances", {
      cookie: h.adminCookie,
      body: {
        employeeId: h.employees[0].id,
        kind: "leave",
        days: 3,
        validFrom: dateFromToday(120),
        expiresOn: dateFromToday(150),
        note: "Future leave grant",
      },
    }, 201);
    const mobileBalances = (await mobileRequests(0)).balances;
    assert.equal(mobileBalances.some(item => item.id === grant.grantId), true);
    assert.equal(mobileBalances.some(item => item.id === futureGrant.grantId), false);

    await expectProblem(h, `/api/operations/requests/balances?employeeId=${h.employees[2].id}&asOf=${dates.leave}`, {
      cookie: h.managerCookies[0],
    }, 403, "OUTLET_FORBIDDEN");
    const before = await h.api(`/api/operations/requests/balances?employeeId=${h.employees[0].id}&asOf=${dates.leave}`, {
      cookie: h.managerCookies[0],
    });
    assert.deepEqual(before.balances.map(item => [item.kind, item.remainingDays]), [["leave", 2]]);

    const created = await createMobile(0, "leave", dates.leave, "Annual family leave request");
    leaveId = created.request.id;
    assert.equal(created.request.paid, false);
    assert.equal(created.request.status, "pending");

    const evidence = new TextEncoder().encode("private leave evidence");
    const uploadPath = `/api/v1/mobile/requests/${leaveId}/attachment`;
    const uploaded = await h.api(uploadPath, {
      method: "PUT",
      headers: { ...mobile[0], "content-type": "application/pdf", "x-file-name": "doctor/note.pdf" },
      raw: evidence,
    }, 201);
    assert.deepEqual(uploaded.attachment, { contentType: "application/pdf", name: "doctor_note.pdf", size: evidence.byteLength });
    assert.equal(h.objects.size, 1);

    await expectProblem(h, uploadPath, {
      method: "GET",
      headers: mobile[1],
    }, 403, "REQUEST_FORBIDDEN");
    await expectProblem(h, `/api/operations/requests/${leaveId}/attachment`, {
      cookie: h.managerCookies[1],
    }, 403, "OUTLET_FORBIDDEN");

    const managerRead = await h.request(`/api/operations/requests/${leaveId}/attachment`, { cookie: h.managerCookies[0] });
    assert.equal(managerRead.status, 200);
    assert.equal(managerRead.headers.get("cache-control"), "private, no-store");
    assert.match(managerRead.headers.get("content-disposition"), /doctor_note\.pdf/);
    assert.deepEqual(new Uint8Array(await managerRead.arrayBuffer()), evidence);

    await h.api(uploadPath, { method: "DELETE", headers: mobile[0] });
    assert.equal(h.objects.size, 0);
    const adminUploadPath = `/api/operations/requests/${leaveId}/attachment`;
    await h.api(adminUploadPath, {
      method: "PUT",
      cookie: h.managerCookies[0],
      headers: { "content-type": "image/png", "x-file-name": "proof.png" },
      raw: evidence,
    }, 201);
    const employeeRead = await h.request(uploadPath, { headers: mobile[0] });
    assert.equal(employeeRead.status, 200);
    assert.equal(employeeRead.headers.get("content-type"), "image/png");
    assert.deepEqual(new Uint8Array(await employeeRead.arrayBuffer()), evidence);

    seedLegacyStaffingRule(h);
    const approved = await decide(h.managerCookies[0], leaveId, "approve", { paid: true });
    assert.equal(approved.request.status, "approved");
    assert.equal(approved.request.decidedByAdminId, h.managers[0].id);
    assert.equal(approved.request.paid, true);
    assert.equal(approved.request.chargedDays, 1);
    const master = await h.api("/api/master", { cookie: h.adminCookie });
    assert.equal(master.employees.find(employee => employee.id === h.employees[0].id).status, "Aktif");
    await expectProblem(h, adminUploadPath, { method: "DELETE", cookie: h.managerCookies[0] }, 409, "ATTACHMENT_NOT_ALLOWED");

    const balance = await h.api(`/api/operations/requests/balances?employeeId=${h.employees[0].id}&asOf=${dates.leave}`, {
      cookie: h.adminCookie,
    });
    assert.equal(balance.balances.find(item => item.id === grant.grantId).remainingDays, 1);
    const usage = h.db.prepare("SELECT entitlement_id,request_id,days FROM workforce_entitlement_usage WHERE request_id=?").get(leaveId);
    assert.equal(usage.entitlement_id, grant.grantId);
    assert.equal(usage.request_id, leaveId);
    assert.equal(usage.days, 1);
    assert.equal(h.db.prepare("SELECT paid FROM workforce_absences WHERE request_id=?").get(leaveId).paid, 1);
  });

  let permissionId;
  await t.test("takes absence requests only from employees and lets the outlet manager reject directly", async () => {
    for (const kind of ["leave", "permission", "sick"]) {
      await expectProblem(h, "/api/operations/requests", {
        cookie: h.adminCookie,
        body: {
          action: "create", employeeId: h.employees[0].id, kind,
          startDate: dates.permission, endDate: dates.permission,
          reason: "Personal administration appointment", paid: false,
        },
      }, 422, "INVALID_FIELD");
    }
    const created = await createMobile(0, "permission", dates.permission, "Personal administration appointment");
    permissionId = created.request.id;

    await expectProblem(h, "/api/operations/requests", {
      cookie: h.managerCookies[0],
      body: { action: "decide", requestId: permissionId, decision: "reject", decisionNote: "" },
    }, 422, "INVALID_FIELD");
    const rejected = await decide(h.managerCookies[0], permissionId, "reject");
    assert.equal(rejected.request.status, "rejected");
    assert.equal(rejected.request.decisionNote, "reject after complete review");
    assert.equal(rejected.request.decidedByAdminId, h.managers[0].id);
    await expectProblem(h, "/api/operations/requests", {
      cookie: h.adminCookie,
      body: { action: "decide", requestId: permissionId, decision: "approve", decisionNote: "Already decided by the manager" },
    }, 409, "REQUEST_ALREADY_DECIDED");
    assert.equal(h.db.prepare("SELECT COUNT(*) AS count FROM workforce_absences WHERE request_id=?").get(permissionId).count, 0);
  });

  let sickCancelledId;
  await t.test("cancels only the employee's own pending sick request", async () => {
    const created = await createMobile(2, "sick", dates.sickCancel, "Medical recovery and doctor instruction");
    sickCancelledId = created.request.id;
    await expectProblem(h, "/api/v1/mobile/requests", {
      headers: mobile[0],
      body: { action: "cancel", requestId: sickCancelledId },
    }, 403, "REQUEST_FORBIDDEN");
    await expectProblem(h, "/api/operations/requests", {
      cookie: h.managerCookies[0],
      body: { action: "cancel", requestId: sickCancelledId },
    }, 403, "OUTLET_FORBIDDEN");
    const cancelled = await h.api("/api/v1/mobile/requests", {
      headers: mobile[2],
      body: { action: "cancel", requestId: sickCancelledId },
    });
    assert.equal(cancelled.request.status, "cancelled");
  });

  let correctionId;
  await t.test("approves a correction into immutable adjustment records", async () => {
    const checkIn = `${dates.correction}T01:05:00.000Z`;
    const checkOut = `${dates.correction}T09:00:00.000Z`;
    const created = await createMobile(0, "correction", dates.correction, "Correct missing attendance punches", {
      records: [
        { outletId: h.outlets[0].id, shiftKey: "shift1", type: "Masuk", time: checkIn },
        { outletId: h.outlets[0].id, shiftKey: "shift1", type: "Pulang", time: checkOut },
      ],
    });
    correctionId = created.request.id;
    assert.equal(created.request.correctionRecords[0].outletId, h.outlets[0].id);
    assert.equal(created.request.correctionRecords[0].lateMinutes, 5);

    const approved = await decide(h.managerCookies[0], correctionId, "approve", { paid: false });
    assert.equal(approved.request.status, "approved");
    assert.equal(approved.request.chargedDays, 0);
    const adjustment = h.db.prepare("SELECT id,records_json FROM attendance_adjustments WHERE request_id=?").get(correctionId);
    assert.ok(adjustment);
    assert.deepEqual(JSON.parse(adjustment.records_json).map(record => record.type), ["Masuk", "Pulang"]);
    assert.throws(() => h.db.prepare("UPDATE attendance_adjustments SET reason='changed' WHERE id=?").run(adjustment.id), /ATTENDANCE_ADJUSTMENT_IMMUTABLE/);
    assert.throws(() => h.db.prepare("DELETE FROM attendance_adjustments WHERE id=?").run(adjustment.id), /ATTENDANCE_ADJUSTMENT_IMMUTABLE/);
  });

  let awaySickId;
  await t.test("routes to the dated work outlet and ignores active historical delegations", async () => {
    const delegationId = seedArchivedApproverDelegation(h, 1, dateFromToday(-1), dateFromToday(60));
    assert.equal((await h.request("/api/operations/requests/delegations", { cookie: h.adminCookie })).status, 404);
    const created = await createMobile(0, "sick", dates.awaySick, "Recovery leave with supporting evidence");
    awaySickId = created.request.id;
    assert.equal(created.request.outletId, h.outlets[1].id);

    const query = `&status=pending&requestIds=${awaySickId}`;
    assert.deepEqual((await adminRequests(h.managerCookies[0], query)).requests, []);
    assert.deepEqual((await adminRequests(h.managerCookies[1], query)).requests.map(item => item.id), [awaySickId]);
    for (const decision of ["approve", "reject"]) {
      await expectProblem(h, "/api/operations/requests", {
        cookie: h.managerCookies[0],
        body: { action: "decide", requestId: awaySickId, decision, decisionNote: "Outside the manager's outlet scope" },
      }, 403, "OUTLET_FORBIDDEN");
    }

    const evidence = new TextEncoder().encode("private sick evidence");
    const upload = { method: "PUT", headers: { "content-type": "application/pdf" }, raw: evidence };
    const attachment = `/api/operations/requests/${awaySickId}/attachment`;
    await expectProblem(h, attachment, { ...upload, cookie: h.managerCookies[0] }, 403, "OUTLET_FORBIDDEN");
    await h.api(`/api/v1/mobile/requests/${awaySickId}/attachment`, {
      ...upload, headers: { ...upload.headers, ...mobile[0] },
    }, 201);
    for (const method of ["GET", "DELETE"]) {
      await expectProblem(h, attachment, { method, cookie: h.managerCookies[0] }, 403, "OUTLET_FORBIDDEN");
    }
    const response = await h.request(attachment, { cookie: h.managerCookies[1] });
    assert.equal(response.status, 200);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), evidence);
    await expectProblem(h, `/api/operations/requests/balances?employeeId=${h.employees[2].id}&asOf=${dates.awaySick}`, {
      cookie: h.managerCookies[0],
    }, 403, "OUTLET_FORBIDDEN");

    const approved = await decide(h.managerCookies[1], awaySickId, "approve", { paid: false });
    assert.equal(approved.request.status, "approved");
    assert.equal(approved.request.decidedByAdminId, h.managers[1].id);
    assert.equal(h.db.prepare("SELECT id FROM workforce_approver_delegations WHERE id=?").get(delegationId).id, delegationId);
  });

  await t.test("rejects new requests on immutable payroll lock days", async () => {
    const lockedDate = dateFromToday(34);
    const adminId = h.db.prepare("SELECT id FROM admins WHERE role='Super Admin' LIMIT 1").get().id;
    h.db.prepare(`INSERT INTO payroll_periods
      (id,outlet_id,date_from,date_to,status,created_by_admin_id,locked_by_admin_id,locked_at,expected_lock_days)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run("request-crud-locked-period", h.outlets[0].id, lockedDate, lockedDate, "locked", adminId, adminId, new Date().toISOString(), 1);
    h.db.prepare(`INSERT INTO payroll_slips
      (id,period_id,employee_id,outlet_id,snapshot_json,regular_amount,overtime_amount,deductions_amount,original_net_amount)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run("request-crud-locked-slip", "request-crud-locked-period", h.employees[0].id, h.outlets[0].id, "{}", 0, 0, 0, 0);
    h.db.prepare("INSERT INTO payroll_employee_lock_days(employee_id,work_date,period_id,slip_id) VALUES (?,?,?,?)")
      .run(h.employees[0].id, lockedDate, "request-crud-locked-period", "request-crud-locked-slip");

    await expectProblem(h, "/api/v1/mobile/requests", {
      headers: mobile[0],
      body: {
        action: "create",
        kind: "permission",
        startDate: lockedDate,
        endDate: lockedDate,
        reason: "Locked payroll request must be rejected",
      },
    }, 409, "PAYROLL_LOCKED");
  });

  let employeeCancelledId;
  await t.test("reads every kind and status without exposing other employees", async () => {
    const created = await createMobile(0, "leave", dates.employeeCancel, "Pending request cancelled by manager");
    employeeCancelledId = created.request.id;
    const cancelled = await h.api("/api/operations/requests", {
      cookie: h.managerCookies[0],
      body: { action: "cancel", requestId: employeeCancelledId },
    });
    assert.equal(cancelled.request.status, "cancelled");

    const all = await adminRequests(h.adminCookie);
    const expected = new Map([
      [leaveId, ["leave", "approved"]],
      [permissionId, ["permission", "rejected"]],
      [sickCancelledId, ["sick", "cancelled"]],
      [correctionId, ["correction", "approved"]],
      [awaySickId, ["sick", "approved"]],
      [employeeCancelledId, ["leave", "cancelled"]],
    ]);
    for (const [id, [kind, status]] of expected) {
      const item = all.requests.find(request => request.id === id);
      assert.ok(item, `missing request ${id}`);
      assert.equal(item.kind, kind);
      assert.equal(item.status, status);
    }
    const approvedOnly = await adminRequests(h.adminCookie, "&status=approved");
    assert.ok(approvedOnly.requests.length >= 3);
    assert.ok(approvedOnly.requests.every(item => item.status === "approved"));

    const employee0 = await mobileRequests(0);
    assert.ok(employee0.requests.some(item => item.id === leaveId));
    assert.equal(employee0.requests.some(item => item.id === sickCancelledId), false);
    const employee2 = await mobileRequests(2);
    assert.deepEqual(employee2.requests.map(item => item.id), [sickCancelledId]);
    assert.equal((await adminRequests(h.managerCookies[0])).requests.some(item => item.id === sickCancelledId), false);
    assert.equal((await adminRequests(h.managerCookies[1])).requests.some(item => item.id === sickCancelledId), true);
  });

  await t.test("payroll approval filter selects pending requests in one outlet without extending manager scope", async () => {
    const workDate = dateFromToday(40);
    const first = await createMobile(0, "permission", workDate, "Permission pending in the payroll outlet");
    const second = await createMobile(2, "permission", workDate, "Permission pending in the other outlet");
    const query = `/api/operations/requests?from=${workDate}&to=${workDate}&status=pending&outletId=`;
    const inOutlet = (cookie, outletId) => h.api(`${query}${encodeURIComponent(outletId)}`, { cookie });
    assert.deepEqual((await inOutlet(h.adminCookie, h.outlets[0].id)).requests.map(({ id }) => id), [first.request.id]);
    assert.deepEqual((await inOutlet(h.adminCookie, h.outlets[1].id)).requests.map(({ id }) => id), [second.request.id]);
    assert.deepEqual((await inOutlet(h.managerCookies[0], h.outlets[1].id)).requests, []);
  });

  const createAdminCorrection = async (cookie, workDate) => (await h.api("/api/operations/requests", {
    cookie,
    body: {
      action: "create", kind: "correction", employeeId: h.employees[0].id,
      startDate: workDate, endDate: workDate, reason: "Review missing attendance from admin",
      records: [{ outletId: h.outlets[0].id, shiftKey: "shift1", type: "Masuk", time: `${workDate}T01:05:00.000Z` }],
    },
  }, 201)).request;

  await t.test("Super Admin can approve, reject, and cancel own corrections with audit history", async () => {
    for (const [index, action] of ["approve", "reject", "cancel"].entries()) {
      const workDate = dateFromToday(45 + index);
      await saveRoster(0, workDate);
      const created = await createAdminCorrection(h.adminCookie, workDate);
      const result = action === "cancel"
        ? await h.api("/api/operations/requests", { cookie: h.adminCookie, body: { action, requestId: created.id } })
        : await decide(h.adminCookie, created.id, action);
      assert.equal(result.request.status, { approve: "approved", reject: "rejected", cancel: "cancelled" }[action]);
      const audit = h.db.prepare("SELECT actor_id,actor_role FROM audit_logs WHERE target_id=? AND action=?")
        .get(created.id, `workforce.request.${action}`);
      assert.equal(audit.actor_id, created.createdByAdminId);
      assert.equal(audit.actor_role, "Super Admin");
      const adjustment = h.db.prepare("SELECT records_json FROM attendance_adjustments WHERE request_id=?").get(created.id);
      if (action === "approve") {
        assert.equal(JSON.parse(adjustment.records_json)[0].time, `${workDate}T01:05:00.000Z`);
      } else {
        assert.equal(adjustment, undefined);
      }
      await expectProblem(h, "/api/operations/requests", {
        cookie: h.adminCookie,
        body: { action: "decide", requestId: created.id, decision: "approve", decisionNote: "Attempt repeated decision" },
      }, 409, "REQUEST_ALREADY_DECIDED");
    }
  });

  await t.test("HR Admin and Outlet Manager cannot approve or reject their own corrections", async () => {
    const hr = { id: "request-hr", username: "request-hr", email: "hr@crud.test", name: "Request HR", role: "HR Admin", outletScope: "Semua outlet", status: "Aktif" };
    await h.api("/api/master", {
      cookie: h.adminCookie,
      body: { admins: [hr], adminPasswords: [{ adminId: hr.id, password: "request-hr-password-2026" }] },
    });
    const hrCookie = await h.login(hr.username, "request-hr-password-2026");
    for (const [index, cookie] of [hrCookie, h.managerCookies[0]].entries()) {
      const workDate = dateFromToday(50 + index);
      await saveRoster(0, workDate);
      const created = await createAdminCorrection(cookie, workDate);
      for (const decision of ["approve", "reject"]) {
        await expectProblem(h, "/api/operations/requests", {
          cookie, body: { action: "decide", requestId: created.id, decision, decisionNote: "Review own correction" },
        }, 409, "SELF_APPROVAL_FORBIDDEN");
      }
      assert.equal(h.db.prepare("SELECT status FROM workforce_requests WHERE id=?").get(created.id).status, "pending");
      assert.equal(h.db.prepare("SELECT COUNT(*) count FROM attendance_adjustments WHERE request_id=?").get(created.id).count, 0);
    }
  });

  await t.test("Super Admin self-approval still respects locked payroll dates", async () => {
    const workDate = dateFromToday(55);
    await saveRoster(0, workDate);
    const created = await createAdminCorrection(h.adminCookie, workDate);
    const adminId = created.createdByAdminId;
    h.db.prepare(`INSERT INTO payroll_periods
      (id,outlet_id,date_from,date_to,status,created_by_admin_id,locked_by_admin_id,locked_at,expected_lock_days)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run("self-approval-lock", h.outlets[0].id, workDate, workDate, "locked", adminId, adminId, new Date().toISOString(), 1);
    h.db.prepare(`INSERT INTO payroll_slips
      (id,period_id,employee_id,outlet_id,snapshot_json,regular_amount,overtime_amount,deductions_amount,original_net_amount)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run("self-approval-slip", "self-approval-lock", h.employees[0].id, h.outlets[0].id, "{}", 0, 0, 0, 0);
    h.db.prepare("INSERT INTO payroll_employee_lock_days(employee_id,work_date,period_id,slip_id) VALUES (?,?,?,?)")
      .run(h.employees[0].id, workDate, "self-approval-lock", "self-approval-slip");
    await expectProblem(h, "/api/operations/requests", {
      cookie: h.adminCookie,
      body: { action: "decide", requestId: created.id, decision: "approve", decisionNote: "Review locked payroll" },
    }, 409, "PAYROLL_LOCKED");
    assert.equal(h.db.prepare("SELECT status FROM workforce_requests WHERE id=?").get(created.id).status, "pending");
    assert.equal(h.db.prepare("SELECT COUNT(*) count FROM attendance_adjustments WHERE request_id=?").get(created.id).count, 0);
  });
});
