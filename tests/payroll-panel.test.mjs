import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

// Render the real TSX components without a browser or a running app/database.
const { outputFiles } = await build({
  stdin: {
    contents: `export { PreviewResults, OvertimeDetails, EmployeeSlipDetails } from "./app/operations/payroll-admin-details.tsx";
      export { createElement } from "react";
      export { renderToStaticMarkup } from "react-dom/server";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
});
const compiled = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { PreviewResults, OvertimeDetails, EmployeeSlipDetails, createElement, renderToStaticMarkup } = compiled.exports;

test("payroll cannot navigate to settings while a preview mutation is pending", () => {
  const preview = {
    period: { outletName: "Outlet test", dateFrom: "2020-01-01", dateTo: "2020-01-31" },
    missingRateEmployees: [{ id: "employee", code: "1001", name: "Test employee", uncoveredWorkDates: ["2020-01-01"] }],
    inactiveMonthlyEmployees: [], unassignedAdditions: [], slips: [],
    pendingRequests: null, attendanceReview: { periodOpen: false, openShiftDate: null, unpaired: [] },
  };
  const render = (busy) => renderToStaticMarkup(createElement(PreviewResults, {
    preview, busy, canEdit: true,
  }));
  assert.match(render(true), /<button[^>]*disabled=""[^>]*>Buka pengaturan gaji<\/button>/);
  assert.match(render(false), /<button(?![^>]*disabled)[^>]*>Buka pengaturan gaji<\/button>/);
});

test("automatic overtime shows punches and paid minutes without retired controls", () => {
  const item = {
    id: "overtime", employeeId: "employee", employeeName: "Test employee", outletId: "outlet",
    outletName: "Outlet test", workTimezone: "Asia/Jakarta",
    workDate: "2026-12-03", scheduledEnd: "2026-12-03T16:00:00Z",
    checkIn: "2026-12-03T08:00:00Z", checkOut: "2026-12-03T18:00:00Z",
    actualMinutes: 120, payableMinutes: 120,
  };
  const markup = renderToStaticMarkup(createElement(OvertimeDetails, { item }));
  for (const timestamp of [item.scheduledEnd, item.checkIn, item.checkOut]) {
    assert.ok(markup.toLowerCase().includes(`datetime="${timestamp.toLowerCase()}"`));
  }
  assert.match(markup, /23\.00\.00/);
  assert.match(markup, /4 Des 2026/);
  assert.match(markup, /Lembur dibayar<\/dt><dd>2,00 jam/);
  assert.doesNotMatch(markup, /<button|<form|Disetujui|Menunggu|Alasan keputusan|Istirahat/);
});

test("pending requests must be reviewed before locking payroll", () => {
  const preview = {
    period: { outletName: "Outlet test", dateFrom: "2020-01-01", dateTo: "2020-01-31", finalNetAmount: 100000 },
    missingRateEmployees: [], inactiveMonthlyEmployees: [], unassignedAdditions: [],
    attendanceReview: { periodOpen: false, openShiftDate: null, unpaired: [] },
    slips: [{
      employeeId: "employee", originalNetAmount: 100000,
      snapshot: { employee: { code: "1001", name: "Test employee", position: "Crew" }, currency: "IDR", totals: {} },
    }],
    pendingRequests: { pendingWorkforce: 2, workforceIds: ["leave", "correction"] },
  };
  const render = () => renderToStaticMarkup(createElement(PreviewResults, { preview, busy: false, canEdit: true }));
  const blocked = render();
  assert.match(blocked, /2 pengajuan perlu diputuskan/);
  assert.match(blocked, /<button(?![^>]*disabled)[^>]*>Tinjau pengajuan<\/button>/);
  assert.match(blocked, /<button[^>]*disabled=""[^>]*>Kunci periode<\/button>/);
  preview.pendingRequests = null;
  assert.match(render(), /<button(?![^>]*disabled)[^>]*>Kunci periode<\/button>/);
});

test("new slips omit approval hours and preserved snapshots label historical approval only", () => {
  const slip = {
    originalNetAmount: 125000,
    snapshot: {
      currency: "IDR", salaryScheme: "monthly", items: [], additions: [],
      period: { dateFrom: "2026-12-01", dateTo: "2026-12-31" },
      totals: {
        regularAmount: 100000, overtimeAmount: 25000, deductionsAmount: 0,
        actualOvertimeMinutes: 120, payableOvertimeMinutes: 90,
      },
    },
  };
  const render = () => renderToStaticMarkup(createElement(EmployeeSlipDetails, {
    slip, busy: false, openAdditions: false,
  }));
  const current = render();
  assert.match(current, /Aktual<\/dt><dd>2,00 jam/);
  assert.match(current, /Dibayar<\/dt><dd>1,50 jam/);
  assert.doesNotMatch(current, /Persetujuan|Disetujui|NaN/);
  slip.snapshot.totals.approvedOvertimeMinutes = 180;
  const historical = render();
  assert.match(historical, /Persetujuan lembur historis<\/dt><dd>3,00 jam/);
  assert.match(historical, /Dibayar<\/dt><dd>1,50 jam/);
  assert.doesNotMatch(historical, /NaN/);
});
