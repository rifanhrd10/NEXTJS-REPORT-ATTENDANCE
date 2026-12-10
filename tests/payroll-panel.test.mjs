import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

// Render the real TSX components without a browser or a running app/database.
const { outputFiles } = await build({
  stdin: {
    contents: `export { PreviewResults, OvertimeDetails, EmployeeSlipDetails, PayrollDialog, PayrollCorrection } from "./app/operations/payroll-admin-details.tsx";
      export { PayrollAdminPanel, EmployeeRateForm, BulkMealRateForm, BulkEmployeeRateForm, CutoffSettingForm } from "./app/operations/payroll-panel.tsx";
      export { createElement } from "react";
      export { renderToStaticMarkup } from "react-dom/server";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  loader: { ".css": "empty" },
  bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
});
const compiled = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { PreviewResults, OvertimeDetails, EmployeeSlipDetails, PayrollDialog, PayrollCorrection, PayrollAdminPanel, EmployeeRateForm, BulkMealRateForm, BulkEmployeeRateForm, CutoffSettingForm, createElement, renderToStaticMarkup } = compiled.exports;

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

test("PreviewResults renders inline rate setup action, period totals strip, and addition chips", () => {
  const preview = {
    period: {
      id: "p1", outletId: "o1", outletName: "Mont Blanc", dateFrom: "2026-12-01", dateTo: "2026-12-31",
      regularAmount: 1800000, overtimeAmount: 50000, deductionsAmount: 9000, originalNetAmount: 2091000, finalNetAmount: 2091000,
    },
    missingRateEmployees: [{ id: "emp2", code: "1002", name: "Budi" }],
    inactiveMonthlyEmployees: [],
    unassignedAdditions: [],
    pendingRequests: null,
    attendanceReview: { periodOpen: false, openShiftDate: null, unpaired: [] },
    slips: [{
      employeeId: "emp1",
      originalNetAmount: 2091000,
      snapshot: {
        currency: "IDR",
        employee: { code: "1001", name: "Testing", position: "Kasir" },
        additions: [{ id: "add1", label: "Bonus capai target", amount: 250000 }],
        totals: { regularAmount: 1800000, overtimeAmount: 50000, mealAllowanceAmount: 0, deductionsAmount: 9000, additionsAmount: 250000 },
      },
    }],
  };
  const html = renderToStaticMarkup(createElement(PreviewResults, {
    preview: {
      ...preview,
      inactiveMonthlyEmployees: [{ id: "emp3", code: "1003", name: "Citra" }],
    },
    busy: false, canEdit: true, onSetupEmployeeRate: () => {}, onEndEmployeeRate: () => {},
  }));
  assert.match(html, /payroll-hero/);
  assert.match(html, /payroll-action-card/);
  assert.match(html, /payroll-slip-table/);
  assert.match(html, /<table[\s>]/);
  assert.match(html, /Isi gaji/);
  assert.match(html, /Isi tanggal berakhir/);
  assert.match(html, /Ringkasan total periode/);
  assert.match(html, /Bonus capai target/);
  assert.match(html, /Potongan/);
  assert.match(html, /Unduh semua PDF/);
  assert.match(html, /\/api\/operations\/payroll\/pdf\?periodId=p1/);
  assert.match(html, /payroll-btn-bonus/);
  assert.match(html, /payroll-btn-pdf/);
  assert.doesNotMatch(html, /Rincian gaji Testing/);
  assert.doesNotMatch(html, /Buka pengaturan gaji/);
});

test("EmployeeSlipDetails renders visual subcards without native details accordions", () => {
  const html = renderToStaticMarkup(createElement(EmployeeSlipDetails, {
    busy: false,
    openAdditions: false,
    pdfUrl: "/api/operations/payroll/pdf?periodId=p1&employeeId=emp1",
    slip: {
      originalNetAmount: 1850000,
      snapshot: {
        currency: "IDR",
        salaryScheme: "monthly",
        period: { dateFrom: "2026-12-01", dateTo: "2026-12-31" },
        items: [{
          workDate: "2026-12-08",
          monthlyBaseSalary: 2000000,
          deductionReason: "Terlambat 15 menit",
          deductionsAmount: 100000,
        }],
        additions: [{ id: "a1", label: "Bonus", amount: 150000 }],
        totals: {
          regularAmount: 1900000,
          overtimeAmount: 0,
          deductionsAmount: 100000,
          additionsAmount: 150000,
          actualOvertimeMinutes: 0,
          payableOvertimeMinutes: 0,
        },
      },
    },
  }));
  assert.doesNotMatch(html, /<details[\s>]/);
  assert.match(html, /payroll-slip-hero/);
  assert.match(html, /payroll-slip-hero-strip/);
  assert.match(html, /payroll-detail-subcard/);
  assert.match(html, /Dasar perhitungan gaji pokok/);
  assert.match(html, /Rincian potongan/);
  assert.match(html, /Buka \/ Unduh PDF/);
  assert.match(html, /\/api\/operations\/payroll\/pdf\?periodId=p1&amp;employeeId=emp1/);
});

test("PreviewResults renders urgent actions before period info and totals", () => {
  const html = renderToStaticMarkup(createElement(PreviewResults, {
    busy: false,
    canEdit: true,
    onSettings: () => {},
    onSetupEmployeeRate: () => {},
    onReviewRequests: () => {},
    onOpenSlip: () => {},
    onLock: () => {},
    onRemoveUnassigned: () => {},
    preview: {
      period: {
        id: "p1",
        outletId: "o1",
        outletName: "Mont Blanc",
        dateFrom: "2026-12-01",
        dateTo: "2026-12-31",
        regularAmount: 58064,
        overtimeAmount: 0,
        deductionsAmount: 90000,
        originalNetAmount: -31936,
        finalNetAmount: -31936,
      },
      missingRateEmployees: [{ id: "emp1", code: "1001", name: "Testing", uncoveredWorkDates: ["2026-12-01"] }],
      inactiveMonthlyEmployees: [],
      unassignedAdditions: [],
      pendingRequests: { pendingWorkforce: 1, workforceIds: ["req1"] },
      attendanceReview: { periodOpen: true, openShiftDate: null, unpaired: [] },
      slips: [{
        employeeId: "emp1",
        originalNetAmount: -31936,
        snapshot: {
          currency: "IDR",
          employee: { code: "1001", name: "Testing", position: "Kasir" },
          additions: [],
          totals: { regularAmount: 58064, overtimeAmount: 0, mealAllowanceAmount: 0, deductionsAmount: 90000, additionsAmount: 0 },
        },
      }],
    },
  }));
  const heroIdx = html.indexOf("payroll-hero");
  const actionIdx = html.indexOf("payroll-action-card");
  const tableIdx = html.indexOf("payroll-slip-table");
  const rateIdx = html.indexOf("Isi gaji");
  const reqIdx = html.indexOf("Tinjau pengajuan");
  assert.ok(heroIdx > -1 && actionIdx > heroIdx && tableIdx > actionIdx);
  assert.ok(rateIdx > actionIdx && reqIdx > rateIdx);
  assert.match(html, /Bulan gaji masih berjalan/);
  assert.match(html, /Ringkasan total periode/);
  assert.match(html, /Gaji belum penuh/);
  assert.match(html, /Lengkapi gaji pokok di atas sebelum mengunci periode\./);
  assert.doesNotMatch(html, /Buka pengaturan gaji/);
});

test("PreviewResults allows locking open periods when all employee data and attendance checks are complete", () => {
  const html = renderToStaticMarkup(createElement(PreviewResults, {
    busy: false,
    canEdit: true,
    onSettings: () => {},
    onReviewRequests: () => {},
    onOpenSlip: () => {},
    onLock: () => {},
    onRemoveUnassigned: () => {},
    preview: {
      period: {
        id: "p-open",
        outletId: "o1",
        outletName: "Mont Blanc",
        dateFrom: "2026-12-01",
        dateTo: "2026-12-31",
        regularAmount: 1800000,
        overtimeAmount: 0,
        deductionsAmount: 0,
        originalNetAmount: 1800000,
        finalNetAmount: 1800000,
      },
      missingRateEmployees: [],
      inactiveMonthlyEmployees: [],
      unassignedAdditions: [],
      pendingRequests: null,
      attendanceReview: { periodOpen: true, openShiftDate: null, unpaired: [] },
      slips: [{
        employeeId: "emp1",
        originalNetAmount: 1800000,
        snapshot: {
          currency: "IDR",
          employee: { code: "1001", name: "Testing", position: "Kasir" },
          additions: [],
          totals: { regularAmount: 1800000, overtimeAmount: 0, mealAllowanceAmount: 0, deductionsAmount: 0, additionsAmount: 0 },
        },
      }],
    },
  }));
  assert.match(html, /Siap dikunci/);
  assert.match(html, /<button(?![^>]*disabled)[^>]*>Kunci periode<\/button>/);
});

test("PayrollDialog, PayrollCorrection, and additions panel render structured modal classes", () => {
  const dialogHtml = renderToStaticMarkup(createElement(PayrollDialog, {
    title: "Kunci periode gaji",
    context: "Outlet · 1–31 Des 2026",
    icon: "lock",
    size: "sm",
    busy: false,
    error: "",
    onClose: () => {},
  }, createElement("p", null, "Konfirmasi kunci periode.")));
  assert.match(dialogHtml, /payroll-dialog--sm/);
  assert.match(dialogHtml, /payroll-dialog-icon/);
  assert.match(dialogHtml, /payroll-dialog-title-wrap/);
  assert.match(dialogHtml, /payroll-dialog-head/);
  assert.match(dialogHtml, /payroll-dialog-body/);

  const correctionHtml = renderToStaticMarkup(createElement(PayrollCorrection, {
    currentNet: 1800000,
    adjustments: [{ id: "adj-1", amount: 50000, reason: "Selisih lembur" }],
    busy: false,
    onSave: async () => {},
    onBack: () => {},
  }));
  assert.match(correctionHtml, /payroll-segment/);
  assert.match(correctionHtml, /payroll-correction-summary/);
  assert.match(correctionHtml, /payroll-modal-form/);
  assert.match(correctionHtml, /Tambah gaji/);
  assert.match(correctionHtml, /Kurangi gaji/);
  assert.match(correctionHtml, /Rp\s1\.800\.000/);
  assert.match(correctionHtml, /Selisih lembur/);
  assert.match(correctionHtml, /payroll-dialog-actions/);

  const additionsEmptyHtml = renderToStaticMarkup(createElement(EmployeeSlipDetails, {
    busy: false,
    openAdditions: true,
    onAddition: async () => {},
    slip: {
      id: "slip-2",
      employeeId: "employee",
      employeeCode: "1001",
      employeeName: "Test employee",
      originalNetAmount: 100000,
      snapshot: {
        currency: "IDR",
        salaryScheme: "monthly",
        period: { dateFrom: "2026-12-01", dateTo: "2026-12-31" },
        totals: { regularAmount: 100000, overtimeAmount: 0, mealAllowanceAmount: 0, deductionsAmount: 0, additionsAmount: 0, actualOvertimeMinutes: 0, payableOvertimeMinutes: 0 },
        items: [],
        additions: [],
      },
    },
  }));
  assert.match(additionsEmptyHtml, /payroll-dialog-section/);
  assert.match(additionsEmptyHtml, /Bonus target/);
  assert.match(additionsEmptyHtml, /Insentif shift/);
  assert.match(additionsEmptyHtml, /payroll-modal-empty/);

  const additionsListHtml = renderToStaticMarkup(createElement(EmployeeSlipDetails, {
    busy: false,
    openAdditions: true,
    onAddition: async () => {},
    slip: {
      id: "slip-3",
      employeeId: "employee",
      employeeCode: "1001",
      employeeName: "Test employee",
      originalNetAmount: 150000,
      snapshot: {
        currency: "IDR",
        salaryScheme: "monthly",
        period: { dateFrom: "2026-12-01", dateTo: "2026-12-31" },
        totals: { regularAmount: 100000, overtimeAmount: 0, mealAllowanceAmount: 0, deductionsAmount: 0, additionsAmount: 50000, actualOvertimeMinutes: 0, payableOvertimeMinutes: 0 },
        items: [],
        additions: [{ id: "add-1", label: "Bonus target", amount: 50000 }],
      },
    },
  }));
  assert.match(additionsListHtml, /payroll-dialog-section/);
  assert.match(additionsListHtml, /payroll-addition-list/);
  assert.match(additionsListHtml, /Bonus target/);
});

test("PayrollAdminPanel separates transaction and reports, includes icons, and renders shimmer skeleton on initial load", () => {
  const txHtml = renderToStaticMarkup(createElement(PayrollAdminPanel, {
    today: "2026-12-09",
    mode: "payroll",
    onReviewWorkforce: () => {},
  }));
  assert.match(txHtml, /Transaksi penggajian/);
  assert.match(txHtml, /payroll-subtitle-row/);
  assert.match(txHtml, /payroll-period-capsule/);
  assert.match(txHtml, /Desember 2026/);
  assert.match(txHtml, /payroll-skeleton/);
  assert.match(txHtml, /payroll-shimmer/);
  assert.doesNotMatch(txHtml, /Memuat penggajian/);

  const overtimeHtml = renderToStaticMarkup(createElement(PayrollAdminPanel, {
    today: "2026-12-09",
    mode: "overtime-report",
    onReviewWorkforce: () => {},
  }));
  assert.match(overtimeHtml, /Laporan lembur/);
  assert.match(overtimeHtml, /payroll-report-kpis/);

  const reportHtml = renderToStaticMarkup(createElement(PayrollAdminPanel, {
    today: "2026-12-09",
    mode: "payroll-report",
    onReviewWorkforce: () => {},
  }));
  assert.match(reportHtml, /Laporan penggajian/);
  assert.match(reportHtml, /payroll-report-kpis/);
});

test("EmployeeRateForm, BulkMealRateForm, and BulkEmployeeRateForm render quick presets, structured blocks, and live preview", () => {
  const rateHtml = renderToStaticMarkup(createElement(EmployeeRateForm, {
    rate: {
      id: "r1",
      employeeId: "e1",
      payrollOutletId: "o1",
      monthlyBaseSalary: 2500000,
      overtimeHourlyRate: 15000,
      mealAllowanceDaily: 20000,
      effectiveFrom: "2026-12-08",
      effectiveTo: null,
    },
    defaultEffectiveFrom: "2026-12-01",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    today: "2026-12-09",
    busy: false,
    onSave: async () => {},
    onCancel: () => {},
  }));
  assert.match(rateHtml, /payroll-form-block/);
  assert.match(rateHtml, /Rp 2,5 jt/);
  assert.match(rateHtml, /payroll-rate-preview/);
  assert.match(rateHtml, /Tanggal mulai disarankan/);

  const mealHtml = renderToStaticMarkup(createElement(BulkMealRateForm, {
    periodStart: "2026-11-15",
    today: "2026-12-09",
    busy: false,
    onSave: async () => {},
    onCancel: () => {},
  }));
  assert.match(mealHtml, /payroll-form-block/);
  assert.match(mealHtml, /Rp 20 rb/);
  assert.match(mealHtml, /Awal periode/);
  assert.match(mealHtml, /Awal bulan ini/);

  const bulkHtml = renderToStaticMarkup(createElement(BulkEmployeeRateForm, {
    candidates: [
      { employeeId: "e1", code: "1001", name: "Testing", outletId: "o1", position: "Kasir", status: "Aktif", missingReason: "Belum ada gaji pokok", missingChip: "Kurang 1–7 Des 2026" },
      { employeeId: "e2", code: "1002", name: "Testing 2", outletId: "o1", position: "Barista", status: "Aktif", currentSalary: 2500000 },
    ],
    initialSelectedIds: ["e1"],
    periodStart: "2026-12-01",
    today: "2026-12-09",
    busy: false,
    onSave: async () => {},
    onCancel: () => {},
  }));
  assert.match(bulkHtml, /payroll-step-inline-title/);
  assert.match(bulkHtml, /payroll-form-block--tinted/);
  assert.match(bulkHtml, /data-tone="0"/);
  assert.match(bulkHtml, /Kurang 1–7 Des 2026/);
  assert.match(bulkHtml, /Terapkan ke 1 karyawan/);

  const cutoffHtml = renderToStaticMarkup(createElement(CutoffSettingForm, {
    outletName: "Mont Blanc",
    initialCutoffDay: 25,
    previewMonth: "2026-12",
    busy: false,
    onSave: async () => {},
    onCancel: () => {},
  }));
  assert.match(cutoffHtml, /Akhir bulan/);
  assert.match(cutoffHtml, /Aturan cut-off/);
  assert.match(cutoffHtml, /Tgl 25/);
  assert.match(cutoffHtml, /26 Nov.*25 Des 2026/);
  assert.match(cutoffHtml, /30 hari/);
  assert.match(cutoffHtml, /Simpan cut-off/);
});
