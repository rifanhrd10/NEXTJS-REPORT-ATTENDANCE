import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { createHarness } from "./crud-harness.mjs";

const { outputFiles } = await build({
  stdin: {
    contents: `export { generatePayrollSlipPdf } from "./app/operations/payroll-slip-pdf.ts";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
});
const compiled = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { generatePayrollSlipPdf } = compiled.exports;

function verifyPdfStructure(bytes) {
  const text = Buffer.from(bytes).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n"), "PDF must start with %PDF-1.4 header");
  assert.ok(text.endsWith("%%EOF\n"), "PDF must end with %%EOF");

  const startXrefMatch = text.match(/startxref\n(\d+)\n%%EOF\n$/);
  assert.ok(startXrefMatch, "PDF must contain startxref");
  const xrefOffset = Number(startXrefMatch[1]);
  assert.equal(text.slice(xrefOffset, xrefOffset + 4), "xref", "startxref must point directly to xref table");

  const objMatches = [...text.matchAll(/^(\d+) 0 obj\n/gm)];
  assert.ok(objMatches.length >= 6, "PDF must contain catalog, pages, fonts, page, and content objects");

  // Verify every xref byte offset points to the exact object header.
  const xrefSection = text.slice(xrefOffset);
  const entryLines = [...xrefSection.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(entryLines.length, objMatches.length);
  entryLines.forEach((offset, index) => {
    const expectedHeader = `${index + 1} 0 obj\n`;
    assert.equal(text.slice(offset, offset + expectedHeader.length), expectedHeader);
  });

  return text;
}

test("generatePayrollSlipPdf builds valid multi-page A4 PDF with exact xref offsets and daily details", () => {
  const items = Array.from({ length: 31 }, (_, i) => {
    const day = String(i + 1).padStart(2, "0");
    return {
      workDate: `2026-12-${day}`,
      rosterStart: "08:00",
      rosterEnd: "16:00",
      absenceKind: i === 2 ? "Sakit" : null,
      absencePaid: i === 2,
      scheduledMinutes: 480,
      actualRegularMinutes: i === 2 ? 0 : 480,
      payableRegularMinutes: 480,
      actualOvertimeMinutes: i === 0 ? 90 : 0,
      payableOvertimeMinutes: i === 0 ? 90 : 0,
      regularAmount: 80_000,
      overtimeAmount: i === 0 ? 30_000 : 0,
      mealAllowanceAmount: i < 5 ? 15_000 : 0,
      deductionsAmount: i >= 10 && i < 18 ? 50_000 : 0,
      deductionReason: i >= 10 && i < 18 ? "Tanpa keterangan (5%)" : null,
    };
  });

  const pdfBytes = generatePayrollSlipPdf([
    {
      employeeId: "emp-1",
      status: "preview",
      originalNetAmount: 2_255_000,
      snapshot: {
        employee: { id: "emp-1", code: "1001", name: "Testing Karyawan", position: "Kasir", outletId: "out-1" },
        outlet: { id: "out-1", name: "Mont Blanc", timezone: "Asia/Jakarta" },
        period: { id: "p-1", dateFrom: "2026-12-01", dateTo: "2026-12-31", lockedAt: null },
        currency: "IDR",
        salaryScheme: "monthly",
        rates: [],
        items,
        additions: [{ id: "add-1", label: "Bonus target", amount: 150_000 }],
        totals: {
          scheduledMinutes: 14_880,
          actualRegularMinutes: 14_400,
          payableRegularMinutes: 14_880,
          actualOvertimeMinutes: 90,
          payableOvertimeMinutes: 90,
          regularAmount: 2_480_000,
          overtimeAmount: 30_000,
          mealAllowanceAmount: 75_000,
          deductionsAmount: 400_000,
          additionsAmount: 150_000,
          originalNetAmount: 2_255_000,
        },
      },
    },
  ]);

  const text = verifyPdfStructure(pdfBytes);
  assert.match(text, /SLIP GAJI KARYAWAN/);
  assert.match(text, /DRAF ESTIMASI/);
  assert.match(text, /Testing Karyawan/);
  assert.match(text, /Bonus target/);
  assert.match(text, /RINCIAN HARIAN \\\(31 HARI\\\)/);
  assert.match(text, /Tanpa keterangan \\\(5%\\\)/);
  assert.match(text, /Halaman 1 dari 2/);
  assert.match(text, /Halaman 2 dari 2/);
});

test("GET /api/operations/payroll/pdf serves preview and locked PDFs and enforces admin outlet scope", async (t) => {
  const h = await createHarness();
  t.after(() => h.db.close());

  await h.api("/api/operations/payroll", {
    cookie: h.adminCookie,
    body: {
      action: "create-rate",
      employeeId: h.employees[0].id,
      monthlyBaseSalary: 1_800_000,
      overtimeHourlyRate: 25_000,
      mealAllowanceDaily: 15_000,
      effectiveFrom: "2020-02-01",
    },
  }, 201);

  await h.api("/api/operations/roster", {
    cookie: h.adminCookie,
    body: {
      action: "assignment.save",
      employeeId: h.employees[0].id,
      outletId: h.employees[0].outletId,
      workDate: "2020-02-01",
      shiftKey: "shift1",
      kind: "work",
      start: "08:00",
      end: "16:00",
      reason: "Payroll PDF fixture",
    },
  });

  const created = await h.api("/api/operations/payroll", {
    cookie: h.adminCookie,
    body: {
      action: "create-preview",
      outletId: h.employees[0].outletId,
      dateFrom: "2020-02-01",
      dateTo: "2020-02-01",
    },
  }, 201);
  const periodId = created.preview.period.id;

  // Preview PDF (single employee)
  const previewRes = await h.request(
    `/api/operations/payroll/pdf?periodId=${encodeURIComponent(periodId)}&employeeId=${encodeURIComponent(h.employees[0].id)}`,
    { cookie: h.adminCookie },
  );
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.headers.get("content-type"), "application/pdf");
  assert.match(previewRes.headers.get("content-disposition"), /^inline; filename="slip-gaji-.*-2020-02-01-2020-02-01\.pdf"$/);
  const previewText = verifyPdfStructure(new Uint8Array(await previewRes.arrayBuffer()));
  assert.match(previewText, /DRAF ESTIMASI/);
  assert.match(previewText, new RegExp(h.employees[0].name));

  // Scope and auth enforcement
  assert.equal(
    (await h.request(`/api/operations/payroll/pdf?periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[0] })).status,
    200,
  );
  assert.equal(
    (await h.request(`/api/operations/payroll/pdf?periodId=${encodeURIComponent(periodId)}`, { cookie: h.managerCookies[1] })).status,
    403,
  );
  assert.equal(
    (await h.request(`/api/operations/payroll/pdf?periodId=${encodeURIComponent(periodId)}`, {})).status,
    401,
  );

  // Lock period and verify locked PDF + download=1 attachment disposition
  await h.api("/api/operations/payroll", {
    cookie: h.adminCookie,
    body: { action: "lock", periodId },
  });
  const lockedRes = await h.request(
    `/api/operations/payroll/pdf?periodId=${encodeURIComponent(periodId)}&download=1`,
    { cookie: h.adminCookie },
  );
  assert.equal(lockedRes.status, 200);
  assert.match(lockedRes.headers.get("content-disposition"), /^attachment; filename="/);
  const lockedText = verifyPdfStructure(new Uint8Array(await lockedRes.arrayBuffer()));
  assert.match(lockedText, /SLIP FINAL/);

  // Open/future periods can also be locked anytime once employee rates and attendance checks pass
  const sameOutletEmployeeIds = h.employees
    .filter((emp) => emp.outletId === h.employees[0].outletId)
    .map((emp) => emp.id);
  await h.api("/api/operations/payroll", {
    cookie: h.adminCookie,
    body: {
      action: "set-bulk-employee-rates",
      employeeIds: sameOutletEmployeeIds,
      monthlyBaseSalary: 1_800_000,
      overtimeHourlyRate: 25_000,
      mealAllowanceDaily: 15_000,
      effectiveFrom: "2099-12-01",
      overwriteUnlockedOverlap: true,
    },
  }, 201);
  const futurePreview = await h.api("/api/operations/payroll", {
    cookie: h.adminCookie,
    body: {
      action: "create-preview",
      outletId: h.employees[0].outletId,
      dateFrom: "2099-12-01",
      dateTo: "2099-12-31",
    },
  }, 201);
  assert.equal(futurePreview.preview.attendanceReview.periodOpen, true);
  await h.api("/api/operations/payroll", {
    cookie: h.adminCookie,
    body: { action: "lock", periodId: futurePreview.preview.period.id },
  });
});
