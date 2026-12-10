import type { PayrollDayItem, PayrollSlip, PayrollSlipSnapshot } from "../../db/payroll-store";
import { formatDisplayDate, formatDisplayDateRange } from "./time";

export type PrintablePayrollSlip = Pick<PayrollSlip, "employeeId" | "originalNetAmount" | "snapshot"> &
  Partial<Pick<PayrollSlip, "adjustmentTotal" | "finalNetAmount" | "adjustments">> & {
    status: "preview" | "locked";
  };

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 42;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 511
const TOP_Y = PAGE_H - 42;
const BOTTOM_Y = 46;

type RGB = readonly [number, number, number];
// Restrained corporate slate & ink palette (print-ready, high contrast, zero neon/slop)
const C_INK: RGB = [0.078, 0.11, 0.173];      // #141C2C
const C_SLATE: RGB = [0.118, 0.161, 0.231];  // #1E293B
const C_MUTED: RGB = [0.392, 0.455, 0.545];  // #64748B
const C_SUBTLE: RGB = [0.58, 0.639, 0.722];  // #94A3B8
const C_RULE_DARK: RGB = [0.18, 0.23, 0.32];
const C_RULE: RGB = [0.824, 0.855, 0.898];   // #D2DAE5
const C_RULE_SOFT: RGB = [0.91, 0.929, 0.953];
const C_BG_SOFT: RGB = [0.973, 0.98, 0.988]; // #F8FAFC
const C_BG_HEAD: RGB = [0.945, 0.961, 0.98]; // #F1F5FA
const C_GOOD: RGB = [0.086, 0.431, 0.314];   // #166E50
const C_WARN: RGB = [0.573, 0.349, 0.059];   // #92590F
const C_WARN_BG: RGB = [0.996, 0.969, 0.902];
const C_GOOD_BG: RGB = [0.925, 0.976, 0.949];
const C_DANGER: RGB = [0.698, 0.184, 0.212]; // #B22F36
const C_PRIMARY: RGB = [0.114, 0.31, 0.651]; // #1D4FA6
const C_WHITE: RGB = [1, 1, 1];

// Standard Adobe Helvetica (regular & bold) character widths (1/1000 em) for ASCII 32..126.
const HELV_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELV_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

function sanitizeWinAnsi(input: string): string {
  return input
    .replaceAll("\u2212", "-")
    .replaceAll("\u2013", "-")
    .replaceAll("\u2014", "-")
    .replaceAll("\u00a0", " ")
    .replaceAll("\u2026", "...")
    .replace(/[^\x20-\x7e\u00b7]/g, " ");
}

function charWidth(code: number, bold: boolean): number {
  if (code === 0xb7) return 278;
  const idx = code - 32;
  const table = bold ? HELV_BOLD_WIDTHS : HELV_WIDTHS;
  return idx >= 0 && idx < table.length ? table[idx] : 556;
}

function textWidth(text: string, size: number, bold = false): number {
  const clean = sanitizeWinAnsi(text);
  let sum = 0;
  for (let i = 0; i < clean.length; i++) sum += charWidth(clean.charCodeAt(i), bold);
  return (sum * size) / 1000;
}

function truncateText(text: string, maxW: number, size: number, bold = false): string {
  const clean = sanitizeWinAnsi(text);
  if (textWidth(clean, size, bold) <= maxW) return clean;
  const ellipsis = "...";
  const ellW = textWidth(ellipsis, size, bold);
  let width = 0;
  let end = 0;
  for (let i = 0; i < clean.length; i++) {
    const w = (charWidth(clean.charCodeAt(i), bold) * size) / 1000;
    if (width + w + ellW > maxW) break;
    width += w;
    end = i + 1;
  }
  return clean.slice(0, end).trimEnd() + ellipsis;
}

function wrapText(text: string, maxW: number, size: number, bold = false): string[] {
  const clean = sanitizeWinAnsi(text).trim();
  if (!clean) return [""];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (textWidth(candidate, size, bold) <= maxW) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = textWidth(word, size, bold) <= maxW ? word : truncateText(word, maxW, size, bold);
    }
  }
  if (current) lines.push(current);
  return lines;
}

function escapePdfLiteral(text: string): string {
  const clean = sanitizeWinAnsi(text);
  let out = "";
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const code = clean.charCodeAt(i);
    if (ch === "\\" || ch === "(" || ch === ")") out += `\\${ch}`;
    else if (code === 0xb7) out += "\\267";
    else out += ch;
  }
  return out;
}

function formatMoney(value: number, currency = "IDR"): string {
  const formatted = new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: currency || "IDR",
    maximumFractionDigits: 0,
  }).format(Math.abs(value));
  const normalized = sanitizeWinAnsi(formatted);
  return value < 0 ? `-${normalized}` : normalized;
}

function formatSignedMoney(value: number, currency = "IDR"): string {
  if (value === 0) return formatMoney(0, currency);
  const base = formatMoney(Math.abs(value), currency);
  return value > 0 ? `+${base}` : `-${base}`;
}

function formatHours(minutes: number): string {
  return `${new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minutes / 60)} jam`;
}

function n(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

class PageCanvas {
  readonly commands: string[] = [];

  rect(x: number, y: number, w: number, h: number, fill?: RGB, stroke?: RGB, lineWidth = 0.6) {
    if (fill) this.commands.push(`${n(fill[0])} ${n(fill[1])} ${n(fill[2])} rg`);
    if (stroke) this.commands.push(`${n(lineWidth)} w ${n(stroke[0])} ${n(stroke[1])} ${n(stroke[2])} RG`);
    const op = fill && stroke ? "B" : fill ? "f" : "S";
    this.commands.push(`${n(x)} ${n(y)} ${n(w)} ${n(h)} re ${op}`);
  }

  line(x1: number, y1: number, x2: number, y2: number, stroke: RGB, lineWidth = 0.6) {
    this.commands.push(`${n(lineWidth)} w ${n(stroke[0])} ${n(stroke[1])} ${n(stroke[2])} RG ${n(x1)} ${n(y1)} m ${n(x2)} ${n(y2)} l S`);
  }

  text(
    str: string,
    x: number,
    y: number,
    opts: { size?: number; bold?: boolean; color?: RGB; align?: "left" | "right" | "center"; maxW?: number } = {},
  ) {
    const size = opts.size ?? 9;
    const bold = opts.bold ?? false;
    const color = opts.color ?? C_INK;
    const fitted = opts.maxW ? truncateText(str, opts.maxW, size, bold) : sanitizeWinAnsi(str);
    const w = textWidth(fitted, size, bold);
    const drawX = opts.align === "right" ? x - w : opts.align === "center" ? x - w / 2 : x;
    this.commands.push(
      `BT /${bold ? "F2" : "F1"} ${n(size)} Tf ${n(color[0])} ${n(color[1])} ${n(color[2])} rg 1 0 0 1 ${n(drawX)} ${n(y)} Tm (${escapePdfLiteral(fitted)}) Tj ET`,
    );
  }
}

function encodeWinAnsi(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    bytes[i] = code <= 0xff ? code : 0x20;
  }
  return bytes;
}

function buildPdfDocument(pages: PageCanvas[]): Uint8Array {
  const objects: Array<Uint8Array> = [];
  const pageCount = pages.length;
  const pageIds: number[] = [];
  for (let i = 0; i < pageCount; i++) pageIds.push(5 + i * 2);

  objects.push(encodeWinAnsi(`<< /Type /Catalog /Pages 2 0 R >>`));
  objects.push(encodeWinAnsi(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`));
  objects.push(encodeWinAnsi(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`));
  objects.push(encodeWinAnsi(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`));

  for (let i = 0; i < pageCount; i++) {
    const pageId = 5 + i * 2;
    const contentId = pageId + 1;
    const streamStr = pages[i].commands.join("\n");
    const streamBytes = encodeWinAnsi(streamStr);
    objects.push(
      encodeWinAnsi(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
      ),
    );
    const header = encodeWinAnsi(`<< /Length ${streamBytes.length} >>\nstream\n`);
    const footer = encodeWinAnsi(`\nendstream`);
    const combined = new Uint8Array(header.length + streamBytes.length + footer.length);
    combined.set(header, 0);
    combined.set(streamBytes, header.length);
    combined.set(footer, header.length + streamBytes.length);
    objects.push(combined);
  }

  const parts: Uint8Array[] = [];
  const offsets: number[] = [0];
  let totalLen = 0;
  const push = (bytes: Uint8Array) => {
    parts.push(bytes);
    totalLen += bytes.length;
  };

  push(encodeWinAnsi("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"));
  for (let i = 0; i < objects.length; i++) {
    offsets.push(totalLen);
    push(encodeWinAnsi(`${i + 1} 0 obj\n`));
    push(objects[i]);
    push(encodeWinAnsi(`\nendobj\n`));
  }

  const xrefOffset = totalLen;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  push(encodeWinAnsi(xrefLines.join("")));
  push(encodeWinAnsi(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`));

  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function describeDayStatus(item: PayrollDayItem): string {
  if (item.absenceKind) {
    const base = `${item.absenceKind} (${item.absencePaid ? "dibayar" : "tidak dibayar"})`;
    return item.deductionReason ? `${base} · ${item.deductionReason}` : base;
  }
  if (item.deductionReason) return item.deductionReason;
  if (item.actualRegularMinutes > 0) return "Hadir";
  if (item.rosterStart && item.rosterEnd) return "Terjadwal";
  return "Hari kerja";
}

function renderPayslipSummaryPage(slip: PrintablePayrollSlip): PageCanvas {
  const snap: PayrollSlipSnapshot = slip.snapshot;
  const currency = snap.currency || "IDR";
  const totals = snap.totals;
  const netFinal = slip.finalNetAmount ?? slip.originalNetAmount;
  const adjustment = slip.adjustmentTotal ?? 0;
  const mealTotal = totals.mealAllowanceAmount ?? 0;
  const additions = snap.additions ?? [];
  const additionsTotal = totals.additionsAmount ?? 0;
  const adjustments = slip.adjustments ?? [];
  const deductionDays = snap.items.filter((item) => item.deductionsAmount > 0).length;
  const presentDays = snap.items.filter((item) => !item.absenceKind || item.absencePaid).length;
  const schemeLabel =
    snap.salaryScheme === "monthly" ? "Gaji bulanan" : snap.salaryScheme === "mixed" ? "Campuran (arsip)" : "Harian (arsip)";
  const statusLabel = slip.status === "locked" ? "SLIP FINAL" : "DRAF ESTIMASI";
  const periodLabel = formatDisplayDateRange(snap.period.dateFrom, snap.period.dateTo);
  const monthlySalaries = [...new Set(snap.items.map((item) => item.monthlyBaseSalary).filter((v): v is number => v != null))];

  const page = new PageCanvas();
  let y = TOP_Y;

  // --- 1. Formal Letterhead / Document Header ---
  // Store / Outlet Name is prominently anchored on top-left
  page.text(snap.outlet.name.toUpperCase(), MARGIN_X, y - 4, {
    size: 16,
    bold: true,
    color: C_INK,
    maxW: 310,
  });
  page.text("SLIP GAJI KARYAWAN", MARGIN_X, y - 21, {
    size: 9.5,
    bold: true,
    color: C_PRIMARY,
  });
  page.text(`Periode Penggajian: ${periodLabel}`, MARGIN_X, y - 35, {
    size: 8.5,
    color: C_MUTED,
  });

  // Right document metadata & crisp status tag
  const badgeW = textWidth(statusLabel, 7.8, true) + 16;
  const badgeX = MARGIN_X + CONTENT_W - badgeW;
  page.rect(
    badgeX,
    y - 11,
    badgeW,
    17,
    slip.status === "locked" ? C_GOOD_BG : C_WARN_BG,
    slip.status === "locked" ? C_GOOD : C_WARN,
    0.6,
  );
  page.text(statusLabel, badgeX + badgeW / 2, y - 5.5, {
    size: 7.8,
    bold: true,
    color: slip.status === "locked" ? C_GOOD : C_WARN,
    align: "center",
  });
  page.text(`Skema: ${schemeLabel}`, MARGIN_X + CONTENT_W, y - 25, {
    size: 8.5,
    color: C_MUTED,
    align: "right",
  });
  page.text(
    snap.period.lockedAt
      ? `Diterbitkan: ${formatDisplayDate(snap.period.lockedAt.slice(0, 10))}`
      : `Mata uang: ${currency}`,
    MARGIN_X + CONTENT_W,
    y - 37,
    { size: 8.2, color: C_MUTED, align: "right" },
  );

  y -= 48;
  page.line(MARGIN_X, y, MARGIN_X + CONTENT_W, y, C_RULE_DARK, 1.5);
  y -= 18;

  // --- 2. Highlighted Employee & Period Details Block ---
  const infoH = 68;
  page.rect(MARGIN_X, y - infoH, CONTENT_W, infoH, C_BG_SOFT, C_RULE, 0.7);
  const midX = MARGIN_X + 278;
  page.line(midX, y - 10, midX, y - infoH + 10, C_RULE, 0.6);

  // Left: Employee Identity (prominent)
  page.text("DATA KARYAWAN", MARGIN_X + 14, y - 14, { size: 7.2, bold: true, color: C_MUTED });
  page.text(snap.employee.name, MARGIN_X + 14, y - 30, {
    size: 13.5,
    bold: true,
    color: C_INK,
    maxW: 250,
  });
  page.text("ID Karyawan", MARGIN_X + 14, y - 45, { size: 8.3, color: C_MUTED });
  page.text(`: ${snap.employee.code}`, MARGIN_X + 72, y - 45, { size: 8.5, bold: true, color: C_SLATE, maxW: 190 });
  page.text("Jabatan", MARGIN_X + 14, y - 58, { size: 8.3, color: C_MUTED });
  page.text(`: ${snap.employee.position}`, MARGIN_X + 72, y - 58, { size: 8.5, color: C_INK, maxW: 190 });

  // Right: Outlet & Attendance Context
  const rx = midX + 16;
  page.text("RINGKASAN PENUGASAN", rx, y - 14, { size: 7.2, bold: true, color: C_MUTED });
  page.text("Outlet / Toko", rx, y - 30, { size: 8.3, color: C_MUTED });
  page.text(`: ${snap.outlet.name}`, rx + 62, y - 30, { size: 8.8, bold: true, color: C_INK, maxW: CONTENT_W - (rx - MARGIN_X) - 70 });
  page.text("Periode", rx, y - 44, { size: 8.3, color: C_MUTED });
  page.text(`: ${periodLabel}`, rx + 62, y - 44, { size: 8.4, color: C_INK, maxW: CONTENT_W - (rx - MARGIN_X) - 70 });
  page.text("Hari Tercatat", rx, y - 58, { size: 8.3, color: C_MUTED });
  page.text(`: ${snap.items.length} hari (${presentDays} hari terhitung)`, rx + 62, y - 58, {
    size: 8.4,
    color: C_INK,
    maxW: CONTENT_W - (rx - MARGIN_X) - 70,
  });

  y -= infoH + 22;

  // --- 3. Structured Financial Statement: PENERIMAAN & POTONGAN ---
  const earnings: Array<{ label: string; detail?: string; amount: number; tone?: RGB }> = [
    {
      label: snap.salaryScheme === "monthly" ? "Gaji Pokok Periode Ini" : "Upah Periode Ini",
      detail: monthlySalaries.length
        ? `Tarif bulanan ${monthlySalaries.map((v) => formatMoney(v, currency)).join(" / ")}`
        : undefined,
      amount: totals.regularAmount,
    },
    {
      label: "Upah Lembur",
      detail: `${formatHours(totals.payableOvertimeMinutes)} dibayar (aktual ${formatHours(totals.actualOvertimeMinutes)})`,
      amount: totals.overtimeAmount,
      tone: totals.overtimeAmount > 0 ? C_GOOD : C_MUTED,
    },
  ];
  if (totals.mealAllowanceAmount != null) {
    const mealDaysCount = snap.items.filter((item) => (item.mealAllowanceAmount ?? 0) > 0).length;
    earnings.push({
      label: "Uang Makan",
      detail: mealDaysCount > 0 ? `${mealDaysCount} hari kerja` : "Tidak ada uang makan",
      amount: mealTotal,
      tone: mealTotal > 0 ? C_GOOD : C_MUTED,
    });
  }
  if (additions.length > 0) {
    for (const add of additions) {
      earnings.push({
        label: `Tambahan: ${add.label}`,
        amount: add.amount,
        tone: C_PRIMARY,
      });
    }
  } else {
    earnings.push({
      label: "Bonus & Tambahan Gaji",
      amount: additionsTotal,
      tone: additionsTotal > 0 ? C_PRIMARY : C_MUTED,
    });
  }

  const grossTotal = totals.regularAmount + totals.overtimeAmount + mealTotal + additionsTotal;

  // Section A: PENERIMAAN
  page.rect(MARGIN_X, y - 22, CONTENT_W, 22, C_SLATE);
  page.text("A. PENERIMAAN", MARGIN_X + 12, y - 14.5, { size: 8.5, bold: true, color: C_WHITE });
  page.text("JUMLAH", MARGIN_X + CONTENT_W - 12, y - 14.5, { size: 8, bold: true, color: C_WHITE, align: "right" });
  y -= 22;

  for (const row of earnings) {
    const rowH = row.detail ? 30 : 22;
    page.rect(MARGIN_X, y - rowH, CONTENT_W, rowH, C_WHITE, C_RULE_SOFT, 0.5);
    page.text(row.label, MARGIN_X + 12, y - 14, { size: 8.8, bold: true, color: C_INK, maxW: 340 });
    if (row.detail) {
      page.text(row.detail, MARGIN_X + 12, y - 24.5, { size: 7.6, color: C_MUTED, maxW: 340 });
    }
    page.text(formatMoney(row.amount, currency), MARGIN_X + CONTENT_W - 12, y - 14, {
      size: 8.8,
      bold: true,
      color: row.tone ?? C_INK,
      align: "right",
    });
    y -= rowH;
  }

  page.rect(MARGIN_X, y - 24, CONTENT_W, 24, C_BG_HEAD, C_RULE, 0.6);
  page.text("Total Penerimaan Kotor", MARGIN_X + 12, y - 15.5, { size: 8.8, bold: true, color: C_INK });
  page.text(formatMoney(grossTotal, currency), MARGIN_X + CONTENT_W - 12, y - 15.5, {
    size: 9.2,
    bold: true,
    color: C_INK,
    align: "right",
  });
  y -= 36;

  // Section B: POTONGAN & PENYESUAIAN
  const deductions: Array<{ label: string; detail?: string; valueText: string; tone?: RGB }> = [
    {
      label: "Potongan Absensi & Keterlambatan",
      detail: deductionDays > 0 ? `${deductionDays} hari terkena potongan (rincian per tanggal di Halaman 2)` : "Tidak ada potongan",
      valueText: totals.deductionsAmount > 0 ? `-${formatMoney(totals.deductionsAmount, currency)}` : formatMoney(0, currency),
      tone: totals.deductionsAmount > 0 ? C_DANGER : C_MUTED,
    },
  ];
  for (const adj of adjustments) {
    deductions.push({
      label: `Koreksi: ${adj.reason}`,
      detail: `Dicatat ${formatDisplayDate(adj.createdAt.slice(0, 10))}`,
      valueText: formatSignedMoney(adj.amount, currency),
      tone: adj.amount < 0 ? C_DANGER : C_GOOD,
    });
  }

  page.rect(MARGIN_X, y - 22, CONTENT_W, 22, C_SLATE);
  page.text("B. POTONGAN & PENYESUAIAN", MARGIN_X + 12, y - 14.5, { size: 8.5, bold: true, color: C_WHITE });
  page.text("JUMLAH", MARGIN_X + CONTENT_W - 12, y - 14.5, { size: 8, bold: true, color: C_WHITE, align: "right" });
  y -= 22;

  for (const row of deductions) {
    const rowH = row.detail ? 30 : 22;
    page.rect(MARGIN_X, y - rowH, CONTENT_W, rowH, C_WHITE, C_RULE_SOFT, 0.5);
    page.text(row.label, MARGIN_X + 12, y - 14, { size: 8.8, bold: true, color: C_INK, maxW: 340 });
    if (row.detail) {
      page.text(row.detail, MARGIN_X + 12, y - 24.5, { size: 7.6, color: C_MUTED, maxW: 340 });
    }
    page.text(row.valueText, MARGIN_X + CONTENT_W - 12, y - 14, {
      size: 8.8,
      bold: true,
      color: row.tone ?? C_INK,
      align: "right",
    });
    y -= rowH;
  }

  const netAdjustmentLine = adjustment - totals.deductionsAmount;
  page.rect(MARGIN_X, y - 24, CONTENT_W, 24, C_BG_HEAD, C_RULE, 0.6);
  page.text("Total Potongan & Penyesuaian", MARGIN_X + 12, y - 15.5, { size: 8.8, bold: true, color: C_INK });
  page.text(
    netAdjustmentLine === 0 ? formatMoney(0, currency) : formatSignedMoney(netAdjustmentLine, currency),
    MARGIN_X + CONTENT_W - 12,
    y - 15.5,
    {
      size: 9.2,
      bold: true,
      color: netAdjustmentLine < 0 ? C_DANGER : netAdjustmentLine > 0 ? C_GOOD : C_MUTED,
      align: "right",
    },
  );
  y -= 36;

  // --- 4. Net Take-Home Pay Box (clean double-ruled executive total) ---
  const netBoxH = adjustment !== 0 ? 58 : 48;
  page.rect(MARGIN_X, y - netBoxH, CONTENT_W, netBoxH, C_BG_SOFT);
  page.line(MARGIN_X, y, MARGIN_X + CONTENT_W, y, C_RULE_DARK, 1.5);
  page.line(MARGIN_X, y - netBoxH, MARGIN_X + CONTENT_W, y - netBoxH, C_RULE_DARK, 1.5);

  page.text(
    slip.status === "locked" ? "GAJI BERSIH DITERIMA (TAKE-HOME PAY)" : "ESTIMASI GAJI BERSIH (TAKE-HOME PAY)",
    MARGIN_X + 14,
    y - 19,
    { size: 9, bold: true, color: C_SLATE },
  );
  page.text(
    adjustment !== 0
      ? `Neto sebelum koreksi: ${formatMoney(slip.originalNetAmount, currency)} | Koreksi: ${formatSignedMoney(adjustment, currency)}`
      : "Rincian absensi, jam kerja, dan potongan per tanggal terlampir di halaman berikutnya.",
    MARGIN_X + 14,
    y - 35,
    { size: 7.8, color: C_MUTED, maxW: 300 },
  );
  if (adjustment !== 0) {
    page.text("Rincian absensi & potongan per tanggal terlampir di halaman berikutnya.", MARGIN_X + 14, y - 47, {
      size: 7.6,
      color: C_MUTED,
      maxW: 300,
    });
  }
  page.text(formatMoney(netFinal, currency), MARGIN_X + CONTENT_W - 14, y - 28, {
    size: 17,
    bold: true,
    color: netFinal < 0 ? C_DANGER : C_INK,
    align: "right",
  });

  // --- 5. Sign-off / Verification Block near bottom of Page 1 ---
  const sigTopY = Math.min(y - netBoxH - 36, 158);
  if (sigTopY >= 104) {
    const colW = 190;
    const rightColX = MARGIN_X + CONTENT_W - colW;
    page.text("Disetujui oleh,", MARGIN_X, sigTopY, { size: 8.2, color: C_MUTED });
    page.text("Diterima oleh,", rightColX, sigTopY, { size: 8.2, color: C_MUTED });

    const lineY = sigTopY - 42;
    page.line(MARGIN_X, lineY, MARGIN_X + colW, lineY, C_SUBTLE, 0.7);
    page.line(rightColX, lineY, rightColX + colW, lineY, C_SUBTLE, 0.7);

    page.text(`HR / Manajemen · ${snap.outlet.name}`, MARGIN_X, lineY - 12, {
      size: 8.2,
      bold: true,
      color: C_INK,
      maxW: colW,
    });
    page.text(`${snap.employee.name} (${snap.employee.code})`, rightColX, lineY - 12, {
      size: 8.2,
      bold: true,
      color: C_INK,
      maxW: colW,
    });
  }

  return page;
}

function renderDailyAppendixPages(slip: PrintablePayrollSlip, allPages: PageCanvas[]) {
  const snap: PayrollSlipSnapshot = slip.snapshot;
  const currency = snap.currency || "IDR";
  const totals = snap.totals;
  const periodLabel = formatDisplayDateRange(snap.period.dateFrom, snap.period.dateTo);
  const mealTotal = totals.mealAllowanceAmount ?? 0;

  let page = new PageCanvas();
  allPages.push(page);
  let y = TOP_Y;

  const drawAppendixHeader = (continued: boolean) => {
    page.text(snap.outlet.name.toUpperCase(), MARGIN_X, y - 2, {
      size: 11.5,
      bold: true,
      color: C_INK,
      maxW: 260,
    });
    page.text(
      continued ? `LAMPIRAN RINCIAN HARIAN (LANJUTAN)` : `LAMPIRAN RINCIAN HARIAN (${snap.items.length} HARI)`,
      MARGIN_X + CONTENT_W,
      y - 2,
      { size: 9, bold: true, color: C_PRIMARY, align: "right" },
    );
    page.text(
      `${snap.employee.name} · ID ${snap.employee.code} (${snap.employee.position})`,
      MARGIN_X,
      y - 16,
      { size: 8.5, bold: true, color: C_SLATE, maxW: 310 },
    );
    page.text(`Periode ${periodLabel}`, MARGIN_X + CONTENT_W, y - 16, {
      size: 8.2,
      color: C_MUTED,
      align: "right",
    });
    y -= 24;
    page.line(MARGIN_X, y, MARGIN_X + CONTENT_W, y, C_RULE_DARK, 1.1);
    y -= 14;
  };

  drawAppendixHeader(false);

  // Compact totals bar above table (single crisp line)
  page.text(
    `Ringkasan: Pokok ${formatMoney(totals.regularAmount, currency)}  |  Lembur ${formatMoney(totals.overtimeAmount, currency)}${totals.mealAllowanceAmount != null ? `  |  Uang Makan ${formatMoney(mealTotal, currency)}` : ""}  |  Potongan -${formatMoney(totals.deductionsAmount, currency)}`,
    MARGIN_X,
    y,
    { size: 7.8, color: C_MUTED, maxW: CONTENT_W },
  );
  y -= 11;

  const showMealCol = totals.mealAllowanceAmount != null;
  const cols = showMealCol
    ? {
        dateX: MARGIN_X + 7,
        schedX: MARGIN_X + 64,
        descX: MARGIN_X + 118,
        descW: 120,
        regX: MARGIN_X + 296,
        otX: MARGIN_X + 345,
        mealX: MARGIN_X + 394,
        dedX: MARGIN_X + 444,
        netX: MARGIN_X + CONTENT_W - 7,
      }
    : {
        dateX: MARGIN_X + 7,
        schedX: MARGIN_X + 64,
        descX: MARGIN_X + 118,
        descW: 158,
        regX: MARGIN_X + 334,
        otX: MARGIN_X + 388,
        mealX: 0,
        dedX: MARGIN_X + 442,
        netX: MARGIN_X + CONTENT_W - 7,
      };

  const drawTableHeader = () => {
    const hdrH = 20;
    page.rect(MARGIN_X, y - hdrH, CONTENT_W, hdrH, C_SLATE);
    page.text("Tanggal", cols.dateX, y - 13, { size: 7.4, bold: true, color: C_WHITE });
    page.text("Jadwal", cols.schedX, y - 13, { size: 7.4, bold: true, color: C_WHITE });
    page.text("Status / Keterangan", cols.descX, y - 13, { size: 7.4, bold: true, color: C_WHITE });
    page.text("Pokok", cols.regX, y - 13, { size: 7.4, bold: true, color: C_WHITE, align: "right" });
    page.text("Lembur", cols.otX, y - 13, { size: 7.4, bold: true, color: C_WHITE, align: "right" });
    if (showMealCol) {
      page.text("Makan", cols.mealX, y - 13, { size: 7.4, bold: true, color: C_WHITE, align: "right" });
    }
    page.text("Potongan", cols.dedX, y - 13, { size: 7.4, bold: true, color: C_WHITE, align: "right" });
    page.text("Subtotal", cols.netX, y - 13, { size: 7.4, bold: true, color: C_WHITE, align: "right" });
    y -= hdrH;
  };

  drawTableHeader();

  if (snap.items.length === 0) {
    page.rect(MARGIN_X, y - 24, CONTENT_W, 24, C_WHITE, C_RULE, 0.5);
    page.text("Tidak ada catatan harian pada periode ini.", MARGIN_X + 12, y - 15, { size: 8, color: C_MUTED });
    return;
  }

  let dayTotalSum = 0;
  snap.items.forEach((item, idx) => {
    const descLines = wrapText(describeDayStatus(item), cols.descW, 7.2, false).slice(0, 2);
    const rowH = descLines.length > 1 ? 25 : 18.5;
    if (y - rowH < BOTTOM_Y + 26) {
      page = new PageCanvas();
      allPages.push(page);
      y = TOP_Y;
      drawAppendixHeader(true);
      drawTableHeader();
    }
    const bg = idx % 2 === 1 ? C_BG_SOFT : C_WHITE;
    page.rect(MARGIN_X, y - rowH, CONTENT_W, rowH, bg, C_RULE_SOFT, 0.45);
    const textY = y - 12;
    const dateStr = formatDisplayDate(item.workDate);
    const schedStr = item.rosterStart && item.rosterEnd ? `${item.rosterStart}-${item.rosterEnd}` : "-";
    const meal = item.mealAllowanceAmount ?? 0;
    const dayNet = item.regularAmount + item.overtimeAmount + meal - item.deductionsAmount;
    dayTotalSum += dayNet;

    page.text(dateStr, cols.dateX, textY, { size: 7.3, color: C_INK, maxW: 54 });
    page.text(schedStr, cols.schedX, textY, { size: 7.2, color: C_MUTED, maxW: 52 });
    descLines.forEach((line, lineIdx) => {
      page.text(line, cols.descX, textY - lineIdx * 9.5, {
        size: 7.2,
        color: item.deductionReason ? C_DANGER : C_INK,
        maxW: cols.descW,
      });
    });
    page.text(formatMoney(item.regularAmount, currency), cols.regX, textY, { size: 7.3, color: C_INK, align: "right" });
    page.text(
      item.overtimeAmount > 0 ? `+${formatMoney(item.overtimeAmount, currency)}` : "-",
      cols.otX,
      textY,
      { size: 7.3, color: item.overtimeAmount > 0 ? C_GOOD : C_MUTED, align: "right" },
    );
    if (showMealCol) {
      page.text(
        meal > 0 ? `+${formatMoney(meal, currency)}` : "-",
        cols.mealX,
        textY,
        { size: 7.3, color: meal > 0 ? C_GOOD : C_MUTED, align: "right" },
      );
    }
    page.text(
      item.deductionsAmount > 0 ? `-${formatMoney(item.deductionsAmount, currency)}` : "-",
      cols.dedX,
      textY,
      { size: 7.3, color: item.deductionsAmount > 0 ? C_DANGER : C_MUTED, align: "right" },
    );
    page.text(formatMoney(dayNet, currency), cols.netX, textY, {
      size: 7.3,
      bold: true,
      color: dayNet < 0 ? C_DANGER : C_INK,
      align: "right",
    });
    y -= rowH;
  });

  // Appendix Total Row
  const totH = 22;
  if (y - totH < BOTTOM_Y + 6) {
    page = new PageCanvas();
    allPages.push(page);
    y = TOP_Y;
    drawAppendixHeader(true);
    drawTableHeader();
  }
  page.rect(MARGIN_X, y - totH, CONTENT_W, totH, C_BG_HEAD, C_RULE, 0.65);
  page.text("TOTAL RINCIAN HARIAN", cols.dateX, y - 14, { size: 7.6, bold: true, color: C_INK });
  page.text(formatMoney(totals.regularAmount, currency), cols.regX, y - 14, {
    size: 7.5,
    bold: true,
    color: C_INK,
    align: "right",
  });
  page.text(
    totals.overtimeAmount > 0 ? `+${formatMoney(totals.overtimeAmount, currency)}` : "-",
    cols.otX,
    y - 14,
    { size: 7.5, bold: true, color: totals.overtimeAmount > 0 ? C_GOOD : C_MUTED, align: "right" },
  );
  if (showMealCol) {
    page.text(
      mealTotal > 0 ? `+${formatMoney(mealTotal, currency)}` : "-",
      cols.mealX,
      y - 14,
      { size: 7.5, bold: true, color: mealTotal > 0 ? C_GOOD : C_MUTED, align: "right" },
    );
  }
  page.text(
    totals.deductionsAmount > 0 ? `-${formatMoney(totals.deductionsAmount, currency)}` : "-",
    cols.dedX,
    y - 14,
    { size: 7.5, bold: true, color: totals.deductionsAmount > 0 ? C_DANGER : C_MUTED, align: "right" },
  );
  page.text(formatMoney(dayTotalSum, currency), cols.netX, y - 14, {
    size: 7.8,
    bold: true,
    color: dayTotalSum < 0 ? C_DANGER : C_INK,
    align: "right",
  });
}

export function generatePayrollSlipPdf(slips: PrintablePayrollSlip[]): Uint8Array {
  if (!slips.length) {
    throw new Error("Minimal satu slip gaji diperlukan untuk membuat PDF.");
  }
  const allPages: PageCanvas[] = [];
  for (const slip of slips) {
    // Page 1: Executive 1-Page Payslip Summary
    allPages.push(renderPayslipSummaryPage(slip));
    // Page 2+: Daily Attendance & Calculation Appendix
    renderDailyAppendixPages(slip, allPages);
  }

  const totalPages = allPages.length;
  allPages.forEach((p, index) => {
    p.line(MARGIN_X, 34, MARGIN_X + CONTENT_W, 34, C_RULE, 0.6);
    p.text("Dokumen dihasilkan otomatis dari sistem absensi & penggajian.", MARGIN_X, 22, { size: 7.5, color: C_MUTED });
    p.text(`Halaman ${index + 1} dari ${totalPages}`, MARGIN_X + CONTENT_W, 22, {
      size: 7.5,
      color: C_MUTED,
      align: "right",
    });
  });

  return buildPdfDocument(allPages);
}
