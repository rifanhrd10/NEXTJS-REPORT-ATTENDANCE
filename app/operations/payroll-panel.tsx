"use client";

import { type FormEvent, Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { BulkMealRate, OvertimeEntry, PayrollOutletSetting, PayrollPendingRequests, PayrollPreview as Preview, PayrollRate as Rate, PayrollSlip as Slip } from "../../db/payroll-store";
import { UiIcon } from "../ui-icon";
import { deductionRules, type AttendanceDeductionPolicy, type DeductionRates } from "./attendance-deductions";
import { EmployeeSlipDetails, OvertimeDetails, PayrollCorrection, PayrollDialog, PayrollSlipList, PreviewResults, employeeInitials, formatMoney, hours } from "./payroll-admin-details";
import { effectiveMealAmount } from "./payroll-meal";
import { defaultPayrollMonthForToday, formatCutoffLabel, payrollPeriodBounds } from "./payroll-period";
import { RupiahInput } from "./rupiah-input";
import { dateInZone, formatDisplayDate, formatDisplayDateRange, shiftCalendarMonth, shiftDate } from "./time";
import "./payroll-panel.css";

type Employee = { employeeId: string; code: string; name: string; outletId: string; position: string; status: string };
type Outlet = { id: string; name: string; status?: string; timezone?: string };
type Period = Preview["period"];
export type PayrollApprovalScope = Pick<Period, "id" | "outletName" | "dateFrom" | "dateTo"> & { requestIds: string[] };
type AdminData = { employees: Employee[]; outlets: Outlet[]; rates: Rate[]; bulkMealRates: BulkMealRate[]; overtime: OvertimeEntry[]; periods: Period[]; slips: Slip[]; deductionPolicies: AttendanceDeductionPolicy[]; cutoffSettings?: PayrollOutletSetting[]; canEditDeductions: boolean; preview?: Preview };
type EmployeeData = { slips: Slip[]; overtime: OvertimeEntry[] };

const today = new Date().toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 7)}-01`;
const payrollMonthLabel = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const emptyAdmin: AdminData = { employees: [], outlets: [], rates: [], bulkMealRates: [], overtime: [], periods: [], slips: [], deductionPolicies: [], cutoffSettings: [], canEditDeductions: false };
type PayrollSection = "period" | "overtime" | "history";
type PayrollView = "run" | "rates";
type ActiveDialog = { kind: "lock" | "bulk-meal" | "bulk-salary" | "cutoff" }
  | { kind: "slip" | "addition" | "correction"; employeeId: string }
  | { kind: "rate"; employeeId: string; defaultEffectiveFrom?: string }
  | { kind: "edit-rate" | "cancel-rate" | "end-rate"; rateId: string };

function formatClockTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(iso));
}

const monthShortNames = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"] as const;

function MonthPicker({ label, ariaLabel, month, onChange, onSelectCustomRange, disabled }: {
  label?: string; ariaLabel?: string; month: string; onChange: (month: string) => void; onSelectCustomRange?: () => void; disabled?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const activeYear = Number(month.slice(0, 4)) || new Date().getUTCFullYear();
  const [pickerYear, setPickerYear] = useState(activeYear);
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);
  const displayLabel = payrollMonthLabel.format(new Date(`${month}-01T00:00:00Z`));
  return <div ref={root} className={label ? "payroll-month" : "payroll-month-inline"}>
    {label && <label htmlFor={id}>{label}</label>}
    <div className="payroll-period-capsule" role="group" aria-label={ariaLabel ?? label ?? "Pilih bulan"}>
      <button type="button" className="payroll-capsule-step" aria-label="Bulan sebelumnya" disabled={disabled || month === "1000-01"}
        onClick={() => { setOpen(false); onChange(shiftCalendarMonth(month, -1)); }}>
        <UiIcon name="arrow-left" size={15}/>
      </button>
      <button id={id} type="button" className="payroll-capsule-label" aria-expanded={open} aria-haspopup="dialog" disabled={disabled}
        onClick={() => { setPickerYear(activeYear); setOpen((prev) => !prev); }}>
        <UiIcon name="calendar" size={15}/>
        <span>{displayLabel}</span>
        <UiIcon name="chevron-down" size={13}/>
      </button>
      <button type="button" className="payroll-capsule-step" aria-label="Bulan berikutnya" disabled={disabled || month === "9999-12"}
        onClick={() => { setOpen(false); onChange(shiftCalendarMonth(month, 1)); }}>
        <UiIcon name="arrow-right" size={15}/>
      </button>
    </div>
    {open && (
      <div className="payroll-month-popover" role="dialog" aria-label="Pilih bulan dan tahun">
        <div className="payroll-month-popover-year">
          <button type="button" aria-label="Tahun sebelumnya" disabled={pickerYear <= 1000} onClick={() => setPickerYear((y) => y - 1)}>
            <UiIcon name="arrow-left" size={14}/>
          </button>
          <strong>{pickerYear}</strong>
          <button type="button" aria-label="Tahun berikutnya" disabled={pickerYear >= 9999} onClick={() => setPickerYear((y) => y + 1)}>
            <UiIcon name="arrow-right" size={14}/>
          </button>
        </div>
        <div className="payroll-month-popover-grid">
          {monthShortNames.map((shortName, index) => {
            const mm = String(index + 1).padStart(2, "0");
            const nextMonth = `${String(pickerYear).padStart(4, "0")}-${mm}`;
            const isSelected = nextMonth === month;
            return (
              <button key={mm} type="button" className={isSelected ? "is-selected" : undefined} aria-pressed={isSelected}
                onClick={() => { onChange(nextMonth); setOpen(false); }}>
                {shortName}
              </button>
            );
          })}
        </div>
        {onSelectCustomRange && (
          <div className="payroll-month-popover-footer">
            <button type="button" className="payroll-popover-action" onClick={() => { setOpen(false); onSelectCustomRange(); }}>
              <UiIcon name="calendar" size={14}/>
              <span>Pilih tanggal khusus</span>
            </button>
          </div>
        )}
      </div>
    )}
  </div>;
}

function PayrollLoadingSkeleton({ mode }: { mode: "payroll" | "overtime-report" | "payroll-report" }) {
  return <div className="payroll-skeleton" role="status" aria-label="Memuat data penggajian">
    <span className="sr-only">Memuat data…</span>
    {mode === "payroll" ? (
      <div className="payroll-skeleton-rail" aria-hidden="true">
        <div className="payroll-shimmer payroll-sk-rail-item"/>
        <div className="payroll-shimmer payroll-sk-rail-item"/>
      </div>
    ) : (
      <div className="payroll-report-kpis" aria-hidden="true">
        {[0, 1, 2].map((idx) => (
          <div className="payroll-skeleton-card" key={idx}>
            <div className="payroll-shimmer payroll-sk-icon"/>
            <div className="payroll-sk-lines">
              <div className="payroll-shimmer payroll-sk-sub"/>
              <div className="payroll-shimmer payroll-sk-title"/>
            </div>
          </div>
        ))}
      </div>
    )}
    <div className="payroll-card payroll-skeleton-table-card" aria-hidden="true">
      <div className="payroll-skeleton-table-head">
        <div className="payroll-sk-lines">
          <div className="payroll-shimmer payroll-sk-title"/>
          <div className="payroll-shimmer payroll-sk-sub"/>
        </div>
        <div className="payroll-shimmer payroll-sk-btn"/>
      </div>
      <div className="payroll-skeleton-rows">
        {[0, 1, 2, 3].map((row) => (
          <div className="payroll-skeleton-row" key={row}>
            <div className="payroll-shimmer payroll-sk-avatar"/>
            <div className="payroll-sk-lines">
              <div className="payroll-shimmer payroll-sk-line"/>
              <div className="payroll-shimmer payroll-sk-sub"/>
            </div>
            <div className="payroll-shimmer payroll-sk-num"/>
            <div className="payroll-shimmer payroll-sk-num"/>
            <div className="payroll-shimmer payroll-sk-btn-sm"/>
          </div>
        ))}
      </div>
    </div>
  </div>;
}

function periodSelection(outletId: string, dateFrom: string, dateTo: string, cutoffDay?: number | null, preferredMonth?: string) {
  const month = preferredMonth ?? (cutoffDay ? dateTo.slice(0, 7) : dateFrom.slice(0, 7));
  const { from, to } = payrollPeriodBounds(month, cutoffDay);
  return { outletId, month, custom: dateFrom !== from || dateTo !== to, dateFrom, dateTo };
}

class PayrollRequestError extends Error {
  constructor(readonly payload: Record<string, unknown>) {
    super(String(payload.error ?? "Permintaan gagal."));
  }
}
async function json(response: Response) {
  const payload = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new PayrollRequestError(payload);
  return payload;
}

function DeductionPolicyForm({ outletId, policies, today, busy, onSave }: {
  outletId: string; policies: AttendanceDeductionPolicy[]; today: string; busy: boolean;
  onSave: (policy: AttendanceDeductionPolicy) => Promise<void>;
}) {
  const [version, setVersion] = useState(policies[0]?.effectiveFrom ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState(version || today);
  const [percentages, setPercentages] = useState(() => deductionRules.map(({ key, basisPoints }) => String((policies[0]?.basisPoints[key] ?? basisPoints) / 100)));
  const [saved, setSaved] = useState("");
  const [showVersionControls, setShowVersionControls] = useState(false);
  const duplicateDate = !version && policies.some((policy) => policy.effectiveFrom === effectiveFrom);

  function selectVersion(date: string) {
    const policy = policies.find((entry) => entry.effectiveFrom === date) ?? policies[0];
    setVersion(date);
    setEffectiveFrom(date || today);
    setPercentages(deductionRules.map(({ key, basisPoints }) => String((policy?.basisPoints[key] ?? basisPoints) / 100)));
    setSaved("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (duplicateDate) return;
    setSaved("");
    const basisPoints = Object.fromEntries(deductionRules.map(({ key }, index) => [key, Math.round(Number(percentages[index]) * 100)])) as DeductionRates;
    try {
      await onSave({ outletId, effectiveFrom, basisPoints });
      setVersion(effectiveFrom);
      setSaved(`Aturan potongan mulai ${effectiveFrom} disimpan.`);
    } catch { /* The panel shows the API error. */ }
  }

  return <form className="payroll-deduction-form" onSubmit={submit} onChange={() => setSaved("")}>
    <div className="payroll-date-summary">
      <span>{version ? `Aturan berlaku mulai ${formatDisplayDate(effectiveFrom)}` : `Aturan baru mulai ${formatDisplayDate(effectiveFrom)}`}</span>
      <button type="button" className="ghost-button payroll-inline-action" disabled={busy} onClick={() => setShowVersionControls((open) => !open)}>
        {showVersionControls || duplicateDate ? "Sembunyikan" : "Ubah tanggal / versi"}
      </button>
    </div>
    {(showVersionControls || duplicateDate) && (
      <div className="payroll-date-drawer">
        <div className="payroll-two">
          <label>Versi aturan<select value={version} onChange={(event) => selectVersion(event.target.value)} disabled={busy}>
            <option value="">Aturan baru</option>
            {policies.map((policy) => <option key={policy.effectiveFrom} value={policy.effectiveFrom}>Mulai {policy.effectiveFrom}</option>)}
          </select></label>
          <label>Tanggal mulai berlaku<input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} required disabled={busy || Boolean(version)}/></label>
        </div>
      </div>
    )}
    <div className="table-wrap" role="region" aria-label="Persentase potongan presensi" tabIndex={0}>
      <table className="payroll-deduction-table">
        <thead><tr><th scope="col">Jenis potongan</th><th scope="col" className="table-number">Persentase (%)</th></tr></thead>
        <tbody>{deductionRules.map(({ key, label }, index) => <tr key={key}>
          <th scope="row">{label}</th>
          <td className="table-number"><input aria-label={`${label} (%)`} type="number" min="0" max="100" step="0.01" value={percentages[index]}
            onChange={(event) => {
              const value = event.target.value;
              setPercentages((rates) => rates.map((rate, i) => i === index ? value : rate));
            }} required disabled={busy}/></td>
        </tr>)}</tbody>
      </table>
    </div>
    {duplicateDate && <p className="form-error" role="alert">Tanggal ini sudah punya aturan. Pilih versinya untuk mengedit.</p>}
    <button className="primary-button" disabled={busy || duplicateDate}>Simpan aturan potongan</button>
    {saved && <p className="payroll-help" role="status">{saved}</p>}
  </form>;
}

function DeductionPolicyPanel({ outlets, defaultOutletId, policies, today, busy, onSave }: {
  outlets: Outlet[]; defaultOutletId?: string; policies: AttendanceDeductionPolicy[]; today: string; busy: boolean; onSave: (policy: AttendanceDeductionPolicy) => Promise<void>;
}) {
  const [outlet, setOutlet] = useState(defaultOutletId ?? "");
  const outletId = outlets.some(({ id }) => id === outlet) ? outlet : (defaultOutletId || outlets[0]?.id);
  const outletPolicies = policies.filter((policy) => policy.outletId === outletId);
  const activePolicy = outletPolicies.find((policy) => policy.effectiveFrom <= today);
  return <div className="payroll-pane payroll-deduction-embed" aria-label="Potongan presensi">
    <div className="payroll-heading">
      <div>
        <strong>Aturan potongan absensi (%)</strong>
        <p className="payroll-help">Persentase dipotong dari gaji pokok bulanan tiap kali terlambat, pulang cepat, atau tidak hadir.</p>
      </div>
      <span className={`payroll-chip ${activePolicy ? "good" : ""}`}>
        {activePolicy ? `Mulai ${formatDisplayDate(activePolicy.effectiveFrom)}` : "Aturan standar"}
      </span>
    </div>
    {outletId ? <>
      {outlets.length > 1 && (
        <label>Outlet<select value={outletId} onChange={(event) => setOutlet(event.target.value)} disabled={busy}>
          {outlets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
      )}
      <DeductionPolicyForm key={outletId} outletId={outletId} policies={outletPolicies} today={today} busy={busy} onSave={onSave}/>
    </> : <p className="payroll-state">Belum ada outlet aktif.</p>}
  </div>;
}

const salaryQuickPresets = [
  ["2000000", "2 jt"],
  ["2500000", "2,5 jt"],
  ["3000000", "3 jt"],
  ["3500000", "3,5 jt"],
  ["4000000", "4 jt"],
] as const;

const mealQuickPresets = [
  ["15000", "15 rb"],
  ["20000", "20 rb"],
  ["25000", "25 rb"],
  ["30000", "30 rb"],
] as const;

export function EmployeeRateForm({ rate, employeeRates, meals, editing = false, defaultEffectiveFrom, periodStart, periodEnd, today, busy, onSave, onCancel }: {
  rate?: Rate; employeeRates?: Rate[]; meals?: BulkMealRate[]; editing?: boolean; defaultEffectiveFrom?: string; periodStart?: string; periodEnd?: string; today: string; busy: boolean;
  onSave: (fields: Record<string, unknown>) => Promise<void>; onCancel: () => void;
}) {
  const monthStartDate = `${today.slice(0, 7)}-01`;
  const initialSeed = rate ?? employeeRates?.[0];
  const [showDates, setShowDates] = useState(editing);
  const [form, setForm] = useState(() => {
    const nextDate = rate ? shiftDate(rate.effectiveTo ?? rate.effectiveFrom, 1) : (defaultEffectiveFrom || periodStart || monthStartDate);
    const effectiveFrom = editing && rate
      ? rate.effectiveFrom
      : defaultEffectiveFrom || (nextDate > today ? nextDate : (periodStart || monthStartDate));
    const bulk = meals?.find((entry) => entry.effectiveFrom <= effectiveFrom);
    return {
      monthlyBaseSalary: initialSeed ? String(initialSeed.monthlyBaseSalary) : "",
      overtimeHourlyRate: initialSeed ? String(initialSeed.overtimeHourlyRate) : "0",
      mealAllowanceDaily: initialSeed?.mealAllowanceDaily != null && (editing || !bulk || initialSeed.effectiveFrom > bulk.effectiveFrom) ? String(initialSeed.mealAllowanceDaily) : "",
      effectiveFrom,
      effectiveTo: editing ? rate?.effectiveTo ?? "" : "",
    };
  });
  const activeBulkMeal = meals?.find((entry) => entry.effectiveFrom <= form.effectiveFrom);
  const targetTo = form.effectiveTo || "9999-12-31";
  const overlapping = (employeeRates ?? []).filter((entry) =>
    (!editing || entry.id !== rate?.id)
    && (entry.effectiveTo ?? "9999-12-31") >= form.effectiveFrom
    && targetTo >= entry.effectiveFrom,
  );
  const onlyEarlierOpenRate = !editing
    && overlapping.length === 1
    && overlapping[0].effectiveTo === null
    && overlapping[0].effectiveFrom < form.effectiveFrom;
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await onSave({
        monthlyBaseSalary: Number(form.monthlyBaseSalary), overtimeHourlyRate: Number(form.overtimeHourlyRate || 0),
        mealAllowanceDaily: form.mealAllowanceDaily === "" ? null : Number(form.mealAllowanceDaily),
        effectiveFrom: form.effectiveFrom, ...(form.effectiveTo ? { effectiveTo: form.effectiveTo } : {}),
        ...(!editing && onlyEarlierOpenRate
          ? { replaceOpenRate: true }
          : !editing && overlapping.length > 0 ? { overwriteUnlockedOverlap: true } : {}),
      });
    } catch {}
  }
  const salaryNumber = Number(form.monthlyBaseSalary || 0);
  const overtimeNumber = Number(form.overtimeHourlyRate || 0);
  const mealNumber = form.mealAllowanceDaily !== "" ? Number(form.mealAllowanceDaily) : activeBulkMeal?.dailyAmount;
  return <form className="payroll-pane payroll-modal-form" onSubmit={submit}>
    {!editing && defaultEffectiveFrom && periodStart && periodEnd && (
      <div className="payroll-modal-callout">
        <UiIcon name="calendar" size={16}/>
        <p>Tanggal mulai disarankan <strong>{formatDisplayDate(defaultEffectiveFrom)}</strong> agar periode <strong>{formatDisplayDateRange(periodStart, periodEnd)}</strong> tercakup penuh.</p>
      </div>
    )}
    <div className="payroll-form-block">
      <div className="payroll-field-stack">
        <label>Gaji pokok per bulan<RupiahInput min={1} placeholder="Contoh: 2500000" value={form.monthlyBaseSalary} disabled={busy} onChange={(monthlyBaseSalary) => setForm({ ...form, monthlyBaseSalary })}/></label>
        <div className="payroll-date-presets" role="group" aria-label="Nominal cepat gaji pokok">
          {salaryQuickPresets.map(([val, label]) => (
            <button key={val} type="button" className="payroll-quick-pill is-compact" aria-pressed={form.monthlyBaseSalary === val} disabled={busy}
              onClick={() => setForm({ ...form, monthlyBaseSalary: val })}>
              Rp {label}
            </button>
          ))}
        </div>
      </div>
      <div className="payroll-two">
        <label>Upah lembur per jam<RupiahInput value={form.overtimeHourlyRate} disabled={busy} onChange={(overtimeHourlyRate) => setForm({ ...form, overtimeHourlyRate })}/></label>
        <label>Uang makan per hari<RupiahInput required={false} placeholder={activeBulkMeal ? `Massal: ${formatMoney(activeBulkMeal.dailyAmount)}` : "Ikuti massal"} value={form.mealAllowanceDaily} disabled={busy} onChange={(mealAllowanceDaily) => setForm({ ...form, mealAllowanceDaily })}/></label>
      </div>
    </div>
    <div className="payroll-date-summary">
      <span className="payroll-date-summary-copy">
        <UiIcon name="calendar" size={15}/>
        <span>Berlaku mulai <strong>{formatDisplayDate(form.effectiveFrom)}</strong>{form.effectiveTo ? ` s.d. ${formatDisplayDate(form.effectiveTo)}` : " · seterusnya"}</span>
      </span>
      {!editing && (
        <button type="button" className="ghost-button payroll-inline-action" disabled={busy} onClick={() => setShowDates((open) => !open)}>
          {showDates ? "Tutup" : "Ubah tanggal"}
        </button>
      )}
    </div>
    {showDates && (
      <div className="payroll-date-drawer">
        <div className="payroll-two">
          <label>{editing ? "Berlaku mulai tanggal" : "Berlaku mulai"}<input required type="date"
            min={editing ? shiftDate(today, 1) : undefined} value={form.effectiveFrom} disabled={busy} onChange={(event) => setForm({ ...form, effectiveFrom: event.target.value })}/></label>
          <label>Berlaku sampai (opsional)<input type="date" min={form.effectiveFrom} value={form.effectiveTo} disabled={busy} onChange={(event) => setForm({ ...form, effectiveTo: event.target.value })}/></label>
        </div>
        {!editing && (
          <div className="payroll-date-presets" role="group" aria-label="Pilih cepat tanggal mulai berlaku">
            {periodStart && periodStart !== monthStartDate && (
              <button type="button" className="payroll-quick-pill is-compact" aria-pressed={form.effectiveFrom === periodStart} disabled={busy}
                onClick={() => setForm({ ...form, effectiveFrom: periodStart })}>
                Awal periode ({formatDisplayDate(periodStart)})
              </button>
            )}
            <button type="button" className="payroll-quick-pill is-compact" aria-pressed={form.effectiveFrom === monthStartDate} disabled={busy}
              onClick={() => setForm({ ...form, effectiveFrom: monthStartDate })}>
              Awal bulan ini ({formatDisplayDate(monthStartDate)})
            </button>
            {today !== monthStartDate && (
              <button type="button" className="payroll-quick-pill is-compact" aria-pressed={form.effectiveFrom === today} disabled={busy}
                onClick={() => setForm({ ...form, effectiveFrom: today })}>
                Hari ini ({formatDisplayDate(today)})
              </button>
            )}
          </div>
        )}
        <small className="payroll-help">Gaji bulanan berlaku terus setiap bulan berikutnya sampai diubah.</small>
      </div>
    )}
    {salaryNumber > 0 && (
      <div className="payroll-rate-preview" aria-label="Ringkasan hak gaji">
        <div><span>Pokok / bln</span><strong>{formatMoney(salaryNumber)}</strong></div>
        <div><span>Lembur / jam</span><strong>{formatMoney(overtimeNumber)}</strong></div>
        <div><span>Makan / hari</span><strong>{mealNumber != null ? formatMoney(mealNumber) : "Ikut massal"}</strong></div>
      </div>
    )}
    <div className="payroll-dialog-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Batal</button>
      <button className="primary-button" disabled={busy || !form.monthlyBaseSalary}><UiIcon name="check" size={15}/> Simpan hak gaji</button>
    </div>
  </form>;
}

function describeRateCoverageGap(rates: Rate[], from: string, to: string): { missing: false } | { missing: true; partial: boolean; chip: string; reason: string; suggestFrom: string } {
  if (!rates.length) return { missing: true, partial: false, chip: "Belum diisi", reason: "Belum ada gaji pokok bulanan", suggestFrom: from };
  const sorted = [...rates].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const hasAnyInRange = sorted.some((rate) => rate.effectiveFrom <= to && (rate.effectiveTo ?? "9999-12-31") >= from);
  let cursor = from;
  for (const rate of sorted) {
    const rateEnd = rate.effectiveTo ?? "9999-12-31";
    if (rateEnd < cursor) continue;
    if (rate.effectiveFrom > cursor) {
      const gapEnd = shiftDate(rate.effectiveFrom, -1);
      const span = gapEnd <= cursor ? formatDisplayDate(cursor) : formatDisplayDateRange(cursor, gapEnd < to ? gapEnd : to);
      return {
        missing: true,
        partial: hasAnyInRange,
        chip: hasAnyInRange ? `Kurang ${span}` : "Belum diisi",
        reason: `Belum ada gaji pokok ${span}`,
        suggestFrom: cursor,
      };
    }
    if (rateEnd >= to) return { missing: false };
    cursor = shiftDate(rateEnd, 1);
  }
  const span = cursor === from ? "di periode ini" : formatDisplayDateRange(cursor, to);
  return {
    missing: true,
    partial: hasAnyInRange,
    chip: hasAnyInRange ? `Kurang ${formatDisplayDateRange(cursor, to)}` : "Belum diisi",
    reason: cursor === from ? "Belum ada gaji pokok di periode ini" : `Belum ada gaji pokok ${span}`,
    suggestFrom: cursor,
  };
}

function RateAmounts({ rate, meal }: { rate: Rate; meal: number }) {
  return <dl className="payroll-rate-amounts">
    <div><dt>Gaji pokok</dt><dd>{formatMoney(rate.monthlyBaseSalary)}</dd></div>
    <div><dt>Lembur / jam</dt><dd>{formatMoney(rate.overtimeHourlyRate)}</dd></div>
    <div><dt>Uang makan / hari</dt><dd>{formatMoney(meal)}</dd></div>
  </dl>;
}

export function BulkMealRateForm({ periodStart, today, busy, onSave, onCancel }: {
  periodStart?: string; today: string; busy: boolean; onSave: (dailyAmount: number, effectiveFrom: string) => Promise<void>; onCancel: () => void;
}) {
  const monthStartDate = `${today.slice(0, 7)}-01`;
  const [amount, setAmount] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(periodStart || monthStartDate);
  return <form className="payroll-pane payroll-modal-form" onSubmit={async (event) => {
    event.preventDefault();
    if (busy || amount === "") return;
    try { await onSave(Number(amount), effectiveFrom); } catch {}
  }}>
    <div className="payroll-form-block">
      <div className="payroll-field-stack">
        <label>Uang makan per hari (Rp)<RupiahInput min={0} placeholder="Contoh: 20000" disabled={busy} value={amount} onChange={setAmount}/></label>
        <div className="payroll-date-presets" role="group" aria-label="Nominal cepat uang makan">
          {mealQuickPresets.map(([val, label]) => (
            <button key={val} type="button" className="payroll-quick-pill is-compact" aria-pressed={amount === val} disabled={busy}
              onClick={() => setAmount(val)}>
              Rp {label}
            </button>
          ))}
        </div>
      </div>
      <div className="payroll-field-stack">
        <label>Berlaku mulai tanggal<input required type="date" disabled={busy} value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)}/></label>
        <div className="payroll-date-presets" role="group" aria-label="Pilih cepat tanggal uang makan">
          {periodStart && periodStart !== monthStartDate && (
            <button type="button" className="payroll-quick-pill is-compact" aria-pressed={effectiveFrom === periodStart} disabled={busy}
              onClick={() => setEffectiveFrom(periodStart)}>
              Awal periode ({formatDisplayDate(periodStart)})
            </button>
          )}
          <button type="button" className="payroll-quick-pill is-compact" aria-pressed={effectiveFrom === monthStartDate} disabled={busy}
            onClick={() => setEffectiveFrom(monthStartDate)}>
            Awal bulan ini ({formatDisplayDate(monthStartDate)})
          </button>
          {today !== monthStartDate && (
            <button type="button" className="payroll-quick-pill is-compact" aria-pressed={effectiveFrom === today} disabled={busy}
              onClick={() => setEffectiveFrom(today)}>
              Hari ini ({formatDisplayDate(today)})
            </button>
          )}
        </div>
      </div>
    </div>
    <div className="payroll-modal-callout">
      <UiIcon name="coffee" size={16}/>
      <p>Berlaku untuk semua karyawan aktif di seluruh outlet. Tarif pribadi dengan tanggal mulai lebih baru tetap dipertahankan.</p>
    </div>
    <div className="payroll-dialog-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Batal</button>
      <button className="primary-button" disabled={busy || amount === ""}><UiIcon name="check" size={15}/> Terapkan ke semua</button>
    </div>
  </form>;
}

type BulkSalaryCandidate = Employee & { missingReason?: string; missingChip?: string; currentSalary?: number };

export const cutoffPresets: ReadonlyArray<{ day: number | null; label: string }> = [
  { day: null, label: "Akhir bulan" },
  { day: 20, label: "Tgl 20" },
  { day: 25, label: "Tgl 25" },
  { day: 28, label: "Tgl 28" },
];

export function CutoffSettingForm({ outletName, initialCutoffDay, previewMonth, busy, onSave, onCancel }: {
  outletName: string; initialCutoffDay: number | null; previewMonth: string; busy: boolean;
  onSave: (cutoffDay: number | null) => Promise<void>; onCancel: () => void;
}) {
  const [useMonthEnd, setUseMonthEnd] = useState(initialCutoffDay == null);
  const [dayText, setDayText] = useState(initialCutoffDay != null ? String(initialCutoffDay) : "25");
  const parsedDay = useMonthEnd ? null : Number(dayText);
  const validDay = useMonthEnd || (Number.isInteger(parsedDay) && parsedDay! >= 1 && parsedDay! <= 28);
  const effectivePreviewDay = useMonthEnd ? null : (validDay ? parsedDay : initialCutoffDay);
  const sampleBounds = payrollPeriodBounds(previewMonth, effectivePreviewDay);
  const monthText = payrollMonthLabel.format(new Date(`${previewMonth}-01T00:00:00Z`));

  return <form className="payroll-pane payroll-modal-form" onSubmit={async (event: FormEvent) => {
    event.preventDefault();
    if (!validDay) return;
    try { await onSave(useMonthEnd ? null : parsedDay); } catch {}
  }}>
    <div className="payroll-dialog-section">
      <div className="payroll-field-stack">
        <span className="payroll-field-caption">Pilih aturan tanggal tutup periode untuk <strong>{outletName}</strong></span>
        <div className="payroll-date-presets" role="group" aria-label="Pilih cepat cut-off">
          {cutoffPresets.map((preset) => {
            const active = preset.day === null ? useMonthEnd : (!useMonthEnd && dayText === String(preset.day));
            return (
              <button key={preset.label} type="button" className="payroll-quick-pill" aria-pressed={active} disabled={busy}
                onClick={() => {
                  if (preset.day === null) {
                    setUseMonthEnd(true);
                  } else {
                    setUseMonthEnd(false);
                    setDayText(String(preset.day));
                  }
                }}>
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
      {!useMonthEnd && (
        <label>Tanggal tutup buku setiap bulan (1 - 28)
          <input type="number" min={1} max={28} step={1} required disabled={busy} value={dayText}
            onChange={(event) => setDayText(event.target.value)}/>
          <small className="payroll-help">Batas maksimal tanggal 28 agar konsisten termasuk pada bulan Februari.</small>
        </label>
      )}
    </div>

    <div className="payroll-rate-preview payroll-cutoff-preview" aria-live="polite">
      <div><span>Aturan cut-off</span><strong>{formatCutoffLabel(effectivePreviewDay)}</strong></div>
      <div><span>Contoh gaji {monthText}</span><strong>{formatDisplayDateRange(sampleBounds.from, sampleBounds.to)}</strong></div>
      <div><span>Durasi siklus</span><strong>{sampleBounds.dayCount} hari</strong></div>
    </div>

    <div className="payroll-modal-callout">
      <UiIcon name="calendar" size={16}/>
      <p>Gaji pokok bulanan tetap dibayar 100% untuk siklus penuh meskipun jumlah hari kalendernya 28 - 31 hari.</p>
    </div>

    <div className="payroll-dialog-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Batal</button>
      <button className="primary-button" disabled={busy || !validDay}><UiIcon name="check" size={15}/> Simpan cut-off</button>
    </div>
  </form>;
}

export function BulkEmployeeRateForm({ candidates, initialSelectedIds, periodStart, today, busy, onSave, onCancel }: {
  candidates: BulkSalaryCandidate[];
  initialSelectedIds: string[];
  periodStart: string;
  today: string;
  busy: boolean;
  onSave: (fields: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const monthStartDate = `${today.slice(0, 7)}-01`;
  const [selected, setSelected] = useState<string[]>(initialSelectedIds);
  const [search, setSearch] = useState("");
  const [showDates, setShowDates] = useState(false);
  const [form, setForm] = useState({
    monthlyBaseSalary: "",
    overtimeHourlyRate: "0",
    mealAllowanceDaily: "",
    effectiveFrom: periodStart || monthStartDate,
  });
  const missingIds = useMemo(() => candidates.filter((c) => Boolean(c.missingReason)).map((c) => c.employeeId), [candidates]);
  const allIds = useMemo(() => candidates.map((c) => c.employeeId), [candidates]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const term = search.trim().toLocaleLowerCase("id-ID");
  const visibleCandidates = useMemo(
    () => (term ? candidates.filter((c) => c.name.toLocaleLowerCase("id-ID").includes(term) || c.code.toLocaleLowerCase("id-ID").includes(term)) : candidates),
    [candidates, term],
  );
  function toggleEmployee(employeeId: string) {
    setSelected((current) => (current.includes(employeeId) ? current.filter((id) => id !== employeeId) : [...current, employeeId]));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !selected.length || !form.monthlyBaseSalary) return;
    try {
      await onSave({
        action: "set-bulk-employee-rates",
        employeeIds: selected,
        monthlyBaseSalary: Number(form.monthlyBaseSalary),
        overtimeHourlyRate: Number(form.overtimeHourlyRate || 0),
        mealAllowanceDaily: form.mealAllowanceDaily === "" ? null : Number(form.mealAllowanceDaily),
        effectiveFrom: form.effectiveFrom,
        overwriteUnlockedOverlap: true,
      });
    } catch {}
  }
  return <form className="payroll-pane payroll-modal-form" onSubmit={submit}>
    <div className="payroll-form-block">
      <div className="payroll-bulk-head">
        <div className="payroll-step-inline-title">
          <span className="payroll-step-badge">1</span>
          <strong>Pilih karyawan penerima</strong>
          <span className="payroll-chip">{selected.length}/{candidates.length}</span>
        </div>
        <div className="payroll-date-presets">
          {missingIds.length > 0 && (
            <button type="button" className="payroll-quick-pill is-compact" disabled={busy}
              aria-pressed={selected.length === missingIds.length && missingIds.every((id) => selectedSet.has(id))}
              onClick={() => setSelected(missingIds)}>
              Belum lengkap ({missingIds.length})
            </button>
          )}
          <button type="button" className="payroll-quick-pill is-compact" disabled={busy}
            aria-pressed={selected.length === allIds.length && allIds.length > 0}
            onClick={() => setSelected(allIds)}>
            Semua ({allIds.length})
          </button>
          {selected.length > 0 && (
            <button type="button" className="payroll-quick-pill is-compact" disabled={busy} onClick={() => setSelected([])}>Kosongkan</button>
          )}
        </div>
      </div>
      {candidates.length > 4 && (
        <div className="payroll-search-field">
          <UiIcon name="search" size={15}/>
          <input type="search" aria-label="Cari karyawan" placeholder="Cari nama atau kode karyawan" value={search} onChange={(event) => setSearch(event.target.value)}/>
        </div>
      )}
      <div className="payroll-bulk-employee-list" role="group" aria-label="Daftar karyawan terpilih">
        {visibleCandidates.length > 0 ? visibleCandidates.map((employee, index) => {
          const checked = selectedSet.has(employee.employeeId);
          return (
            <label key={employee.employeeId} className={`payroll-bulk-employee-item ${checked ? "is-checked" : ""}`}>
              <input type="checkbox" checked={checked} disabled={busy} onChange={() => toggleEmployee(employee.employeeId)}/>
              <span className="employee-initials" data-tone={index % 4} aria-hidden="true">{employeeInitials(employee.name)}</span>
              <span className="payroll-bulk-employee-info">
                <strong>{employee.name}</strong>
                <small>{employee.code} · {employee.position}</small>
              </span>
              <span className={`payroll-chip ${employee.missingReason ? "warning" : "good"}`}>
                {employee.missingChip ?? (employee.missingReason ? "Belum lengkap" : formatMoney(employee.currentSalary ?? 0))}
              </span>
            </label>
          );
        }) : <p className="payroll-modal-empty">Karyawan tidak ditemukan.</p>}
      </div>
    </div>

    <div className="payroll-form-block payroll-form-block--tinted">
      <div className="payroll-step-inline-title">
        <span className="payroll-step-badge">2</span>
        <strong>Atur nominal hak gaji</strong>
      </div>
      <div className="payroll-field-stack">
        <label>Gaji pokok per bulan<RupiahInput min={1} placeholder="Contoh: 2500000" value={form.monthlyBaseSalary} disabled={busy} onChange={(monthlyBaseSalary) => setForm({ ...form, monthlyBaseSalary })}/></label>
        <div className="payroll-date-presets" role="group" aria-label="Nominal cepat gaji pokok">
          {salaryQuickPresets.map(([val, label]) => (
            <button key={val} type="button" className="payroll-quick-pill is-compact" aria-pressed={form.monthlyBaseSalary === val} disabled={busy}
              onClick={() => setForm({ ...form, monthlyBaseSalary: val })}>
              Rp {label}
            </button>
          ))}
        </div>
      </div>
      <div className="payroll-two">
        <label>Upah lembur per jam<RupiahInput value={form.overtimeHourlyRate} disabled={busy} onChange={(overtimeHourlyRate) => setForm({ ...form, overtimeHourlyRate })}/></label>
        <label>Uang makan per hari<RupiahInput required={false} placeholder="Ikuti massal" value={form.mealAllowanceDaily} disabled={busy} onChange={(mealAllowanceDaily) => setForm({ ...form, mealAllowanceDaily })}/></label>
      </div>
      <div className="payroll-date-summary">
        <span className="payroll-date-summary-copy">
          <UiIcon name="calendar" size={15}/>
          <span>Berlaku mulai <strong>{formatDisplayDate(form.effectiveFrom)}</strong> · seterusnya</span>
        </span>
        <button type="button" className="ghost-button payroll-inline-action" disabled={busy} onClick={() => setShowDates((open) => !open)}>
          {showDates ? "Tutup" : "Ubah tanggal"}
        </button>
      </div>
      {showDates && (
        <div className="payroll-date-drawer">
          <label>Berlaku mulai<input required type="date" value={form.effectiveFrom} disabled={busy} onChange={(event) => setForm({ ...form, effectiveFrom: event.target.value })}/></label>
          <div className="payroll-date-presets" role="group" aria-label="Pilih cepat tanggal mulai berlaku">
            {periodStart && periodStart !== monthStartDate && (
              <button type="button" className="payroll-quick-pill is-compact" aria-pressed={form.effectiveFrom === periodStart} disabled={busy}
                onClick={() => setForm({ ...form, effectiveFrom: periodStart })}>
                Awal periode ({formatDisplayDate(periodStart)})
              </button>
            )}
            <button type="button" className="payroll-quick-pill is-compact" aria-pressed={form.effectiveFrom === monthStartDate} disabled={busy}
              onClick={() => setForm({ ...form, effectiveFrom: monthStartDate })}>
              Awal bulan ini ({formatDisplayDate(monthStartDate)})
            </button>
            {today !== monthStartDate && (
              <button type="button" className="payroll-quick-pill is-compact" aria-pressed={form.effectiveFrom === today} disabled={busy}
                onClick={() => setForm({ ...form, effectiveFrom: today })}>
                Hari ini ({formatDisplayDate(today)})
              </button>
            )}
          </div>
        </div>
      )}
    </div>

    <div className="payroll-dialog-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Batal</button>
      <button className="primary-button" disabled={busy || !selected.length || !form.monthlyBaseSalary}>
        <UiIcon name="check" size={15}/> Terapkan ke {selected.length} karyawan
      </button>
    </div>
  </form>;
}

export function PayrollAdminPanel({
  today,
  initialPeriodId = "",
  initialMonth,
  mode = "payroll",
  onReviewWorkforce,
  onOpenPayrollReport,
  onOpenPayrollTransaction,
}: {
  today: string;
  initialPeriodId?: string;
  initialMonth?: string;
  mode?: "payroll" | "overtime-report" | "payroll-report";
  onReviewWorkforce: (scope: PayrollApprovalScope) => void;
  onOpenPayrollReport?: (period?: Period) => void;
  onOpenPayrollTransaction?: () => void;
}) {
  const currentMonth = today.slice(0, 7);
  const section: PayrollSection = mode === "overtime-report" ? "overtime" : mode === "payroll-report" ? "history" : "period";
  const [payrollView, setPayrollView] = useState<PayrollView>("run");
  const [periodForm, setPeriodForm] = useState(() => {
    const initialTargetMonth = initialMonth && mode === "payroll" ? initialMonth : currentMonth;
    const { from, to } = payrollPeriodBounds(initialTargetMonth, null);
    return periodSelection("", from, to, null, initialTargetMonth);
  });
  const [historyMonth, setHistoryMonth] = useState(initialMonth && mode === "payroll-report" ? initialMonth : currentMonth);
  const [overtimeMonth, setOvertimeMonth] = useState(currentMonth);
  const [reportOutletFilter, setReportOutletFilter] = useState("");
  const [lockReview, setLockReview] = useState<PayrollPendingRequests | null>(null);
  const [draftId, setDraftId] = useState(mode === "payroll" ? initialPeriodId : "");
  const [historyId, setHistoryId] = useState(mode === "payroll-report" ? initialPeriodId : "");
  const [dialog, setDialog] = useState<ActiveDialog | null>(null);
  const deepLink = useRef(initialPeriodId);
  const [data, setData] = useState<AdminData>(emptyAdmin);
  const cutoffByOutlet = useMemo(
    () => new Map((data.cutoffSettings ?? []).map((item) => [item.outletId, item.cutoffDay] as const)),
    [data.cutoffSettings],
  );
  const currentOutletCutoff = section === "period" && periodForm.outletId ? (cutoffByOutlet.get(periodForm.outletId) ?? null) : null;
  const month = section === "overtime" ? overtimeMonth : section === "history" ? historyMonth : periodForm.month;
  const validPeriodRange = !periodForm.custom || periodForm.dateFrom <= periodForm.dateTo;
  const { from: rangeFrom, to: rangeTo } = useMemo(
    () => (section === "period" && periodForm.custom && validPeriodRange
      ? { from: periodForm.dateFrom, to: periodForm.dateTo }
      : payrollPeriodBounds(month, currentOutletCutoff)),
    [section, periodForm.custom, validPeriodRange, periodForm.dateFrom, periodForm.dateTo, month, currentOutletCutoff],
  );
  const selectedId = section === "period" ? draftId : section === "history" ? historyId : "";
  const query = `/api/operations/payroll?from=${rangeFrom}&to=${rangeTo}${selectedId ? `&periodId=${encodeURIComponent(selectedId)}` : ""}${section === "period" ? "&includeBulkMeals=1" : ""}`;
  const selection = `${section}:${query}`;
  const [loadedSelection, setLoadedSelection] = useState("");
  const activeOutlets = useMemo(() => data.outlets.filter(({ status }) => status === "Aktif"), [data.outlets]);
  const outletNames = useMemo(() => new Map(data.outlets.map(({ id, name }) => [id, name])), [data.outlets]);
  const activeEmployees = useMemo(() => data.employees.filter(({ status }) => status === "Aktif"), [data.employees]);
  const [loading, setLoading] = useState(true);
  const [loadingSelection, setLoadingSelection] = useState(selection);
  if (loadingSelection !== selection) {
    setLoadingSelection(selection);
    setLoading(true);
  }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = loadedSelection === selection;
  const preview = ready && data.preview?.period.id === draftId ? data.preview : null;
  const loadSequence = useRef(0);
  const [rateSearch, setRateSearch] = useState("");
  const [rateAllOutlets, setRateAllOutlets] = useState(false);
  const [rateStatusFilter, setRateStatusFilter] = useState<"all" | "missing" | "configured">("all");
  const [setupTab, setSetupTab] = useState<"rates" | "deductions">("rates");
  const [overtimeSearch, setOvertimeSearch] = useState("");
  const [bulkSalaryNotice, setBulkSalaryNotice] = useState("");
  const [bulkMealNotice, setBulkMealNotice] = useState("");
  const lockedPeriod = ready && section === "history" ? data.periods.find((period) => period.id === historyId && period.status === "locked") : undefined;
  const [endDateDraft, setEndDateDraft] = useState(today);
  const openRatesInPayroll = () => {
    setPayrollView("rates");
    setError("");
  };
  const openDialog = (next: ActiveDialog) => { setError(""); setDialog(next); };
  const closeDialog = () => { setDialog(null); setError(""); setLockReview(null); };
  function showDraft(period: Period) {
    const periodCutoff = cutoffByOutlet.get(period.outletId) ?? null;
    setPeriodForm(periodSelection(period.outletId, period.dateFrom, period.dateTo, periodCutoff));
    setDraftId(period.id);
    setError("");
  }
  function updatePeriod(next: typeof periodForm, preferredMonth?: string) {
    deepLink.current = "";
    const resolvedMonth = preferredMonth ?? next.month ?? (currentOutletCutoff ? next.dateTo.slice(0, 7) : next.dateFrom.slice(0, 7));
    setPeriodForm({ ...next, month: resolvedMonth });
    setDraftId("");
    setError("");
  }
  const load = useCallback(() => {
    const sequence = ++loadSequence.current;
    return fetch(query, { credentials: "include" }).then(json).then((result) => {
      const payload = result as unknown as AdminData;
      if (sequence !== loadSequence.current) return;
      setData(payload);
      setLoadedSelection(selection);
      const loadedActiveOutlets = payload.outlets.filter(({ status }) => status === "Aktif");
      const activeSet = new Set(loadedActiveOutlets.map(({ id }) => id));
      const loadedCutoffMap = new Map((payload.cutoffSettings ?? []).map((item) => [item.outletId, item.cutoffDay] as const));
      const autoOutletId = payload.periods.find(
        (row) => row.status === "preview" && row.dateFrom === rangeFrom && row.dateTo === rangeTo && activeSet.has(row.outletId),
      )?.outletId
        ?? payload.periods.find((row) => row.status === "preview" && activeSet.has(row.outletId))?.outletId
        ?? loadedActiveOutlets[0]?.id ?? "";
      const targetOutletId = periodForm.outletId || autoOutletId;
      const targetCutoff = targetOutletId ? (loadedCutoffMap.get(targetOutletId) ?? null) : null;
      const nextMonth = !periodForm.outletId && targetOutletId
        ? (initialMonth && mode === "payroll" ? periodForm.month : defaultPayrollMonthForToday(today, targetCutoff))
        : periodForm.month;
      const targetBounds = payrollPeriodBounds(nextMonth, targetCutoff);
      if (!periodForm.outletId && targetOutletId) {
        setPeriodForm((current) => (
          current.outletId
            ? current
            : periodSelection(targetOutletId, targetBounds.from, targetBounds.to, targetCutoff, nextMonth)
        ));
      }
      if (deepLink.current && payload.preview?.period.id === deepLink.current) {
        const { outletId, dateFrom, dateTo } = payload.preview.period;
        deepLink.current = "";
        setPeriodForm(periodSelection(outletId, dateFrom, dateTo, loadedCutoffMap.get(outletId) ?? null));
      } else if (section === "period" && !draftId && targetOutletId) {
        const matchFrom = periodForm.custom ? rangeFrom : targetBounds.from;
        const matchTo = periodForm.custom ? rangeTo : targetBounds.to;
        const matchingDraft = payload.periods.find(
          (row) => row.status === "preview" && row.outletId === targetOutletId && row.dateFrom === matchFrom && row.dateTo === matchTo,
        );
        if (matchingDraft) setDraftId(matchingDraft.id);
      }
    }).catch((reason) => {
      if (sequence === loadSequence.current) setError(reason instanceof Error ? reason.message : "Data penggajian gagal dimuat.");
    }).finally(() => {
      if (sequence === loadSequence.current) setLoading(false);
    });
  }, [query, selection, section, draftId, periodForm.outletId, periodForm.month, periodForm.custom, rangeFrom, rangeTo, initialMonth, mode, today]);
  useEffect(() => {
    const sequence = loadSequence;
    void load();
    return () => { sequence.current++; };
  }, [load]);

  async function mutate(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try { return await json(await fetch("/api/operations/payroll", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Perubahan payroll gagal disimpan."); throw reason; }
    finally { setBusy(false); }
  }
  async function reloadSelection() { setLoading(true); await load(); }
  const matchesSelection = (row: Period) => row.outletId === periodForm.outletId && row.dateFrom === rangeFrom && row.dateTo === rangeTo;
  const exactPeriod = ready && section === "period"
    ? data.periods.find((row) => row.status === "locked" && matchesSelection(row))
      ?? data.periods.find((row) => row.id === draftId && matchesSelection(row))
      ?? data.periods.find(matchesSelection)
    : undefined;
  function showHistory(period: Period) {
    if (onOpenPayrollReport) {
      onOpenPayrollReport(period);
      return;
    }
    setHistoryMonth(period.dateFrom.slice(0, 7));
    setHistoryId(period.id);
  }
  async function runPreviewAction() {
    if (!ready || loading || !validPeriodRange) return;
    if (exactPeriod?.status === "locked") return showHistory(exactPeriod);
    if (exactPeriod) {
      if (exactPeriod.id === draftId) await reloadSelection();
      else showDraft(exactPeriod);
      return;
    }
    try {
      const payload = await mutate({ action: "create-preview", outletId: periodForm.outletId, dateFrom: rangeFrom, dateTo: rangeTo });
      setDraftId((payload.preview as Preview).period.id);
    } catch {}
  }
  async function lockPeriod(period: Period) {
    setLockReview(null);
    try {
      await mutate({ action: "lock", periodId: period.id });
      closeDialog();
      setDraftId("");
      showHistory(period);
    } catch (reason) {
      if (!(reason instanceof PayrollRequestError) || reason.payload.code !== "PAYROLL_PENDING_REQUESTS") return;
      setLockReview(reason.payload.details as PayrollPendingRequests);
    }
  }
  async function saveAndReload(fields: Record<string, unknown>) {
    await mutate(fields);
    await reloadSelection();
  }

  const outletToday = useMemo(() => {
    const now = new Date();
    return new Map(data.outlets.map(({ id, timezone }) => [id, dateInZone(now, timezone ?? "Asia/Jakarta")]));
  }, [data.outlets]);
  const currentRate = useMemo(() => data.rates.reduce((rates, rate) => {
    const date = outletToday.get(rate.payrollOutletId) ?? today;
    if (rate.effectiveFrom <= date && (rate.effectiveTo == null || rate.effectiveTo >= date) && !rates.has(rate.employeeId)) rates.set(rate.employeeId, rate);
    return rates;
  }, new Map<string, Rate>()), [data.rates, outletToday, today]);
  const scheduledRates = useMemo(() => {
    const byEmployee = new Map<string, Rate[]>();
    // The API returns each employee's rates newest first.
    for (const rate of data.rates) {
      if (rate.effectiveFrom <= (outletToday.get(rate.payrollOutletId) ?? today)) continue;
      const rates = byEmployee.get(rate.employeeId) ?? [];
      rates.push(rate);
      byEmployee.set(rate.employeeId, rates);
    }
    for (const rates of byEmployee.values()) rates.reverse();
    return byEmployee;
  }, [data.rates, outletToday, today]);
  const bulkMealsByEmployee = useMemo(() => {
    const map = new Map<string, BulkMealRate[]>();
    for (const row of data.bulkMealRates) {
      const entries = map.get(row.employeeId);
      if (entries) entries.push(row);
      else map.set(row.employeeId, [row]);
    }
    return map;
  }, [data.bulkMealRates]);
  const employeeRatesMap = useMemo(() => {
    const map = new Map<string, Rate[]>();
    for (const rate of data.rates) {
      const list = map.get(rate.employeeId);
      if (list) list.push(rate);
      else map.set(rate.employeeId, [rate]);
    }
    return map;
  }, [data.rates]);
  const openMonthlyRates = useMemo(() => data.rates.filter((rate) => rate.effectiveTo == null), [data.rates]);
  const missingRateEmployeesAll = useMemo(
    () => activeEmployees.filter(({ employeeId }) => !currentRate.has(employeeId)),
    [activeEmployees, currentRate],
  );
  const openNonactiveRates = useMemo(() => {
    const byId = new Map(data.employees.map((employee) => [employee.employeeId, employee]));
    return openMonthlyRates.flatMap((rate) => {
      const employee = byId.get(rate.employeeId);
      return employee && employee.status === "Nonaktif" ? [{ rate, employee }] : [];
    });
  }, [data.employees, openMonthlyRates]);
  const scopedActiveEmployees = useMemo(
    () => (periodForm.outletId ? activeEmployees.filter(({ outletId }) => outletId === periodForm.outletId) : []),
    [activeEmployees, periodForm.outletId],
  );
  const prePreviewMissingEmployees = useMemo(() => {
    if (!ready || !periodForm.outletId) return [];
    return scopedActiveEmployees.flatMap((employee) => {
      const gap = describeRateCoverageGap(employeeRatesMap.get(employee.employeeId) ?? [], rangeFrom, rangeTo);
      return gap.missing ? [{ ...employee, reason: gap.reason, suggestFrom: gap.suggestFrom }] : [];
    });
  }, [ready, periodForm.outletId, scopedActiveEmployees, employeeRatesMap, rangeFrom, rangeTo]);
  const deductionOutletId = activeOutlets.some(({ id }) => id === periodForm.outletId) ? periodForm.outletId : activeOutlets[0]?.id;
  const activeDeductionPolicy = useMemo(
    () => data.deductionPolicies.find((policy) => policy.outletId === deductionOutletId && policy.effectiveFrom <= today),
    [data.deductionPolicies, deductionOutletId, today],
  );
  const prePreviewInactiveOpen = useMemo(
    () => (!ready || !periodForm.outletId ? [] : openNonactiveRates.filter(({ employee }) => employee.outletId === periodForm.outletId)),
    [ready, periodForm.outletId, openNonactiveRates],
  );
  const previewRateBlockers = Boolean(
    preview && (preview.missingRateEmployees.length > 0 || preview.inactiveMonthlyEmployees.length > 0),
  );
  const periodMissingCount = prePreviewMissingEmployees.length + prePreviewInactiveOpen.length;
  const hasIncompletePeriodRights = Boolean(periodForm.outletId) && (periodMissingCount > 0 || previewRateBlockers);
  const showLockedPeriodBanner = section === "period" && exactPeriod?.status === "locked";
  const effectivePayrollView: PayrollView = section !== "period"
    ? payrollView
    : showLockedPeriodBanner
      ? "run"
      : data.canEditDeductions && hasIncompletePeriodRights
        ? "rates"
        : payrollView;
  const rateBaseEmployees = useMemo(
    () => (periodForm.outletId && !rateAllOutlets ? scopedActiveEmployees : activeEmployees),
    [periodForm.outletId, rateAllOutlets, scopedActiveEmployees, activeEmployees],
  );
  const periodCoverageMissingCount = useMemo(
    () => rateBaseEmployees.filter((employee) => {
      const gap = describeRateCoverageGap(employeeRatesMap.get(employee.employeeId) ?? [], rangeFrom, rangeTo);
      return gap.missing;
    }).length,
    [rateBaseEmployees, employeeRatesMap, rangeFrom, rangeTo],
  );
  const rateTerm = rateSearch.trim().toLocaleLowerCase("id-ID");
  const filteredEmployees = useMemo(() => {
    const matched = rateBaseEmployees.filter(({ employeeId, name, code }) => {
      const gap = describeRateCoverageGap(employeeRatesMap.get(employeeId) ?? [], rangeFrom, rangeTo);
      if (rateStatusFilter === "missing" && !gap.missing) return false;
      if (rateStatusFilter === "configured" && gap.missing) return false;
      if (!rateTerm) return true;
      return name.toLocaleLowerCase("id-ID").includes(rateTerm) || code.toLocaleLowerCase("id-ID").includes(rateTerm);
    });
    return matched.sort((a, b) => {
      const aMissing = describeRateCoverageGap(employeeRatesMap.get(a.employeeId) ?? [], rangeFrom, rangeTo).missing ? 0 : 1;
      const bMissing = describeRateCoverageGap(employeeRatesMap.get(b.employeeId) ?? [], rangeFrom, rangeTo).missing ? 0 : 1;
      return aMissing - bMissing;
    });
  }, [rateBaseEmployees, employeeRatesMap, rangeFrom, rangeTo, rateStatusFilter, rateTerm]);
  const bulkCandidates = useMemo<BulkSalaryCandidate[]>(() => {
    const base = scopedActiveEmployees.length ? scopedActiveEmployees : activeEmployees;
    return [...base]
      .map((employee) => {
        const gap = describeRateCoverageGap(employeeRatesMap.get(employee.employeeId) ?? [], rangeFrom, rangeTo);
        const current = currentRate.get(employee.employeeId);
        return {
          ...employee,
          ...(gap.missing ? { missingReason: gap.reason, missingChip: gap.chip } : {}),
          ...(current ? { currentSalary: current.monthlyBaseSalary } : {}),
        };
      })
      .sort((a, b) => Number(!a.missingReason) - Number(!b.missingReason));
  }, [scopedActiveEmployees, activeEmployees, employeeRatesMap, rangeFrom, rangeTo, currentRate]);
  const rateEmployee = dialog?.kind === "rate" ? activeEmployees.find(({ employeeId }) => employeeId === dialog.employeeId) : undefined;
  const rateDialog = dialog?.kind === "edit-rate" || dialog?.kind === "cancel-rate" || dialog?.kind === "end-rate" ? dialog : null;
  const selectedRate = rateDialog && data.rates.find(({ id }) => id === rateDialog.rateId);
  const scheduledEmployee = selectedRate && data.employees.find(({ employeeId }) => employeeId === selectedRate.employeeId);
  const setupTotal = scopedActiveEmployees.length;
  const setupReadyCount = Math.max(0, setupTotal - prePreviewMissingEmployees.length);
  const setupProgressPct = setupTotal > 0 ? Math.round((setupReadyCount / setupTotal) * 100) : 100;
  const setupComplete = !hasIncompletePeriodRights;
  const pending = busy || loading || !ready;
  const coldLoading = !loadedSelection;
  const revalidating = Boolean(loadedSelection) && (loading || !ready);
  const draftPeriods = ready && section === "period" && effectivePayrollView === "run" ? data.periods.filter(({ id, status }) => status === "preview" && id !== draftId) : [];
  const lockedPeriods = useMemo(() => {
    if (section !== "history") return [];
    const rows = data.periods.filter(({ status }) => status === "locked");
    return reportOutletFilter ? rows.filter((row) => row.outletId === reportOutletFilter) : rows;
  }, [section, data.periods, reportOutletFilter]);
  const overtimeTerm = overtimeSearch.trim().toLocaleLowerCase("id-ID");
  const visibleOvertime = useMemo(() => {
    const outletScoped = reportOutletFilter ? data.overtime.filter((item) => item.outletId === reportOutletFilter) : data.overtime;
    if (!overtimeTerm) return outletScoped;
    return outletScoped.filter((item) => {
      const outletLabel = (outletNames.get(item.outletId) ?? "").toLocaleLowerCase("id-ID");
      return item.employeeName.toLocaleLowerCase("id-ID").includes(overtimeTerm) || outletLabel.includes(overtimeTerm);
    });
  }, [data.overtime, reportOutletFilter, overtimeTerm, outletNames]);
  const totalOvertimeMinutes = useMemo(
    () => visibleOvertime.reduce((total, item) => total + item.payableMinutes, 0),
    [visibleOvertime],
  );
  const uniqueOvertimeEmployees = useMemo(
    () => new Set(visibleOvertime.map((item) => item.employeeId)).size,
    [visibleOvertime],
  );
  const totalLockedNet = useMemo(
    () => lockedPeriods.reduce((sum, period) => sum + period.finalNetAmount, 0),
    [lockedPeriods],
  );
  const totalLockedEmployees = useMemo(
    () => lockedPeriods.reduce((sum, period) => sum + period.employeeCount, 0),
    [lockedPeriods],
  );
  const selectedSlips = section === "period" ? preview?.slips : lockedPeriod && data.slips.filter(({ periodId }) => periodId === lockedPeriod.id);
  const selectedSlip = dialog?.kind === "slip" || dialog?.kind === "addition" || dialog?.kind === "correction"
    ? selectedSlips?.find(({ employeeId }) => employeeId === dialog.employeeId) : undefined;
  function showSlip(employeeId: string, kind: "slip" | "addition" | "correction") { openDialog({ kind, employeeId }); }
  const shownMonth = section === "period" ? periodForm.month : section === "history" ? historyMonth : section === "overtime" ? overtimeMonth : currentMonth;
  const pageTitle = mode === "overtime-report" ? "Laporan lembur" : mode === "payroll-report" ? "Laporan penggajian" : "Transaksi penggajian";
  const pageSubtitle = mode === "overtime-report"
    ? `Rekap lembur otomatis karyawan · ${payrollMonthLabel.format(new Date(`${shownMonth}-01T00:00:00Z`))}`
    : `Arsip slip gaji final · ${lockedPeriod
      ? formatDisplayDateRange(lockedPeriod.dateFrom, lockedPeriod.dateTo)
      : payrollMonthLabel.format(new Date(`${shownMonth}-01T00:00:00Z`))}`;

  return <section className={`payroll-panel${revalidating ? " is-revalidating" : ""}`} aria-label={pageTitle} aria-busy={pending}>
    {revalidating && <div className="payroll-revalidating-bar" role="progressbar" aria-label="Memperbarui data"/>}
    <header className="admin-page-heading payroll-page-header">
      <div className="payroll-page-title-block">
        <div className="payroll-title-row">
          <h1>{pageTitle}</h1>
          {section === "period" && activeOutlets.length === 1 && (
            <span className="payroll-outlet-badge" aria-label="Outlet aktif">
              <UiIcon name="store" size={14}/> {activeOutlets[0].name}
            </span>
          )}
        </div>
        {section === "period" ? (
          <div className="payroll-subtitle-row">
            <span>{periodForm.custom ? `Tanggal khusus ${formatDisplayDateRange(rangeFrom, rangeTo)}` : `Periode ${formatDisplayDateRange(rangeFrom, rangeTo)}`}</span>
            {!periodForm.custom && periodForm.outletId && (
              data.canEditDeductions ? (
                <button type="button" className={`payroll-inline-cutoff${currentOutletCutoff ? " is-configured" : ""}`}
                  disabled={busy} aria-label="Atur periode cut-off"
                  onClick={() => openDialog({ kind: "cutoff" })}>
                  <UiIcon name="calendar" size={13}/>
                  <span>Cut-off: {formatCutoffLabel(currentOutletCutoff)}</span>
                </button>
              ) : (
                <span className={`payroll-inline-cutoff is-readonly${currentOutletCutoff ? " is-configured" : ""}`}>
                  <UiIcon name="calendar" size={13}/>
                  <span>Cut-off: {formatCutoffLabel(currentOutletCutoff)}</span>
                </span>
              )
            )}
          </div>
        ) : <p>{pageSubtitle}</p>}
      </div>
      <div className="payroll-header-controls">
        {section === "period" && <>
          {activeOutlets.length > 1 && (
            <label className="payroll-outlet-picker">
              <UiIcon name="store" size={16}/>
              <span className="sr-only">Outlet</span>
              <select value={periodForm.outletId} disabled={busy} onChange={(event) => {
                const nextOutletId = event.target.value;
                const nextCutoff = nextOutletId ? (cutoffByOutlet.get(nextOutletId) ?? null) : null;
                if (periodForm.custom) {
                  updatePeriod({ ...periodForm, outletId: nextOutletId }, periodForm.month);
                } else {
                  const { from, to } = payrollPeriodBounds(periodForm.month, nextCutoff);
                  updatePeriod(periodSelection(nextOutletId, from, to, nextCutoff, periodForm.month), periodForm.month);
                }
              }}>
                <option value="">Pilih outlet</option>
                {activeOutlets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
              <UiIcon name="chevron-down" size={15}/>
            </label>
          )}
          {periodForm.custom ? (
            <div className="payroll-period-toolbar">
              <div className="payroll-header-range">
                <input required type="date" aria-label="Dari tanggal" max={periodForm.dateTo} value={periodForm.dateFrom} disabled={busy}
                  onChange={(event) => { if (event.target.value) updatePeriod({ ...periodForm, dateFrom: event.target.value }, periodForm.dateTo.slice(0, 7)); }}/>
                <span>s.d.</span>
                <input required type="date" aria-label="Sampai tanggal" min={periodForm.dateFrom} value={periodForm.dateTo} disabled={busy}
                  onChange={(event) => { if (event.target.value) updatePeriod({ ...periodForm, dateTo: event.target.value }, event.target.value.slice(0, 7)); }}/>
              </div>
              <button type="button" className="secondary-button payroll-range-toggle" disabled={busy}
                onClick={() => {
                  const { from, to } = payrollPeriodBounds(periodForm.month, currentOutletCutoff);
                  updatePeriod(periodSelection(periodForm.outletId, from, to, currentOutletCutoff, periodForm.month), periodForm.month);
                }}>
                Bulanan
              </button>
            </div>
          ) : (
            <MonthPicker
              ariaLabel="Bulan gaji"
              month={periodForm.month}
              disabled={busy}
              onSelectCustomRange={() => updatePeriod({ ...periodForm, dateFrom: rangeFrom, dateTo: rangeTo, custom: true }, periodForm.month)}
              onChange={(nextMonth) => {
                const { from, to } = payrollPeriodBounds(nextMonth, currentOutletCutoff);
                updatePeriod(periodSelection(periodForm.outletId, from, to, currentOutletCutoff, nextMonth), nextMonth);
              }}
            />
          )}
          {effectivePayrollView === "run" && preview && !hasIncompletePeriodRights && (
            <button type="button" className="secondary-button payroll-refresh-btn" aria-label="Perbarui hitungan" title="Perbarui hitungan"
              disabled={pending || !validPeriodRange} onClick={() => void runPreviewAction()}>
              <UiIcon name="refresh" size={16}/>
            </button>
          )}
        </>}
        {section === "history" && lockedPeriod && (
          <button type="button" className="secondary-button" onClick={() => { setHistoryId(""); setError(""); }}>
            <UiIcon name="arrow-left" size={15}/> Kembali ke daftar
          </button>
        )}
        {(section === "overtime" || (section === "history" && !lockedPeriod)) && <>
          {activeOutlets.length > 1 && (
            <label className="payroll-outlet-picker">
              <UiIcon name="store" size={16}/>
              <span className="sr-only">Filter outlet</span>
              <select value={reportOutletFilter} disabled={busy} onChange={(event) => setReportOutletFilter(event.target.value)}>
                <option value="">Semua outlet</option>
                {activeOutlets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
              <UiIcon name="chevron-down" size={15}/>
            </label>
          )}
          <MonthPicker
            ariaLabel={section === "overtime" ? "Bulan lembur" : "Bulan laporan penggajian"}
            month={section === "overtime" ? overtimeMonth : historyMonth}
            disabled={busy}
            onChange={(month) => {
              if (section === "overtime") setOvertimeMonth(month);
              else { setHistoryMonth(month); setHistoryId(""); }
              setError("");
            }}
          />
          <button type="button" className="secondary-button payroll-refresh-btn" aria-label="Muat ulang laporan" title="Muat ulang laporan"
            disabled={pending} onClick={() => void reloadSelection()}>
            <UiIcon name="refresh" size={16}/>
          </button>
        </>}
      </div>
    </header>

    {section === "period" && data.canEditDeductions && !showLockedPeriodBanner && Boolean(loadedSelection) && activeOutlets.length > 0 && (
      <nav className="payroll-stepper" aria-label="Tahapan transaksi penggajian">
        <button type="button" className={`payroll-stepper-item ${effectivePayrollView === "rates" ? "is-active" : ""} ${setupComplete ? "is-done" : ""}`}
          aria-current={effectivePayrollView === "rates" ? "step" : undefined}
          disabled={busy} onClick={() => openRatesInPayroll()}>
          <span className="payroll-stepper-num">{setupComplete ? <UiIcon name="check" size={14}/> : "1"}</span>
          <span className="payroll-stepper-copy">
            <strong>Hak gaji &amp; potongan</strong>
            <small>
              {setupTotal > 0
                ? setupComplete
                  ? `Seluruh ${setupTotal} karyawan lengkap`
                  : `${setupReadyCount} dari ${setupTotal} karyawan siap`
                : "Atur gaji pokok, lembur, & potongan"}
            </small>
          </span>
          <span className={`payroll-chip ${setupComplete ? "good" : "warning"}`}>
            {setupComplete ? "Lengkap" : `${periodMissingCount || missingRateEmployeesAll.length} perlu diisi`}
          </span>
        </button>
        <button type="button"
          className={`payroll-stepper-item ${effectivePayrollView === "run" ? "is-active" : ""} ${hasIncompletePeriodRights ? "is-locked" : ""}`}
          aria-current={effectivePayrollView === "run" ? "step" : undefined}
          disabled={busy || hasIncompletePeriodRights || scopedActiveEmployees.length === 0}
          title={hasIncompletePeriodRights ? "Lengkapi hak gaji semua karyawan di Langkah 1 dulu" : undefined}
          onClick={() => { setPayrollView("run"); setError(""); }}>
          <span className="payroll-stepper-num">{hasIncompletePeriodRights ? <UiIcon name="lock" size={13}/> : "2"}</span>
          <span className="payroll-stepper-copy">
            <strong>Hitung &amp; terbitkan gaji</strong>
            <small>
              {hasIncompletePeriodRights
                ? "Terbuka setelah hak gaji lengkap"
                : preview ? "Tinjau estimasi & terbitkan slip" : "Hitung gaji periode terpilih"}
            </small>
          </span>
          <span className={`payroll-chip ${hasIncompletePeriodRights ? "" : "good"}`}>
            {hasIncompletePeriodRights ? "Terkunci" : preview ? "Draf aktif" : "Siap"}
          </span>
        </button>
      </nav>
    )}

    {showLockedPeriodBanner && exactPeriod && (
      <div className="payroll-inline-banner">
        <span className="payroll-inline-banner-copy">
          <UiIcon name="check" size={16}/>
          <span>Periode <strong>{exactPeriod.outletName}</strong> ({formatDisplayDateRange(exactPeriod.dateFrom, exactPeriod.dateTo)}) sudah diterbitkan dan dikunci.</span>
        </span>
        <button type="button" className="secondary-button payroll-inline-action" disabled={pending} onClick={() => showHistory(exactPeriod)}>
          <UiIcon name="file" size={15}/> Buka laporan penggajian
        </button>
      </div>
    )}
    {section === "period" && effectivePayrollView === "run" && !hasIncompletePeriodRights && draftPeriods.length > 0 && (
      <div className="payroll-other-drafts">
        <span><UiIcon name="file" size={14}/> Draf lain:</span>
        {draftPeriods.map((period) => (
          <button key={period.id} type="button" className="payroll-quick-pill" disabled={pending} onClick={() => showDraft(period)}>
            {period.outletName} · {formatDisplayDateRange(period.dateFrom, period.dateTo)}
          </button>
        ))}
      </div>
    )}

    {error && !dialog && <p className="form-error" role="alert">{error}</p>}
    {coldLoading && <PayrollLoadingSkeleton mode={mode}/>}

    {section === "period" && Boolean(loadedSelection) && !activeOutlets.length && (
      <div className="payroll-card payroll-empty-card">
        <span className="payroll-empty-icon"><UiIcon name="store" size={24}/></span>
        <h3>Belum ada outlet aktif</h3>
        <p className="payroll-help">Aktifkan minimal satu outlet di Data master sebelum memproses penggajian.</p>
      </div>
    )}

    {section === "period" && effectivePayrollView === "run" && Boolean(loadedSelection) && activeOutlets.length > 0 && !showLockedPeriodBanner && periodForm.outletId && (
      hasIncompletePeriodRights ? (
        <section className="payroll-card payroll-gate-card" aria-label="Hak gaji belum lengkap">
          <div className="payroll-heading">
            <div>
              <h3 className="payroll-card-title"><span className="payroll-title-icon is-warning"><UiIcon name="lock" size={16}/></span>Hak gaji karyawan belum lengkap</h3>
              <p className="payroll-help">Penggajian hanya dapat diproses setelah HR Admin / Super Admin melengkapi gaji pokok, lembur, dan uang makan semua karyawan pada periode {formatDisplayDateRange(rangeFrom, rangeTo)}.</p>
            </div>
            <span className="payroll-chip warning">{periodMissingCount} belum lengkap</span>
          </div>
          {prePreviewMissingEmployees.length > 0 && (
            <ul className="payroll-action-rows">
              {prePreviewMissingEmployees.map(({ employeeId, name, code, position, reason }, index) => (
                <li className="payroll-action-row" key={employeeId}>
                  <div className="payroll-action-row-identity">
                    <span className="employee-initials" data-tone={index % 4} aria-hidden="true">{employeeInitials(name)}</span>
                    <div className="payroll-action-row-info">
                      <strong>{name} · {code}</strong>
                      <small>{position} · {reason}</small>
                    </div>
                  </div>
                  <span className="payroll-chip warning">Belum diisi</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : !preview ? (
        <section className="payroll-card payroll-launch-card" aria-label="Hitung gaji periode">
          {scopedActiveEmployees.length === 0 ? (
            <div className="payroll-empty-inline">
              <span className="payroll-empty-icon"><UiIcon name="users" size={22}/></span>
              <div>
                <strong>Belum ada karyawan aktif di {outletNames.get(periodForm.outletId) ?? "outlet ini"}</strong>
                <p className="payroll-help">Tambahkan atau aktifkan karyawan di Data master terlebih dahulu.</p>
              </div>
            </div>
          ) : (
            <div className="payroll-launch-row">
              <div className="payroll-launch-copy">
                <div className="payroll-launch-badges">
                  <span className="payroll-chip good"><UiIcon name="check" size={13}/> Hak gaji {scopedActiveEmployees.length} karyawan lengkap</span>
                  <span className="payroll-chip"><UiIcon name="calendar" size={13}/> {outletNames.get(periodForm.outletId) ?? "Outlet"} · {formatDisplayDateRange(rangeFrom, rangeTo)}</span>
                </div>
                <h3>Siap menghitung gaji periode ini</h3>
                <p className="payroll-help">Gaji pokok bulanan, jam lembur otomatis, uang makan harian, dan potongan absensi akan dihitung sesuai jadwal dan presensi.</p>
              </div>
              <div className="payroll-launch-actions">
                {data.canEditDeductions && (
                  <button type="button" className="secondary-button" disabled={pending} onClick={() => openRatesInPayroll()}>
                    <UiIcon name="settings" size={15}/> Ubah hak gaji
                  </button>
                )}
                <button type="button" className="primary-button" disabled={pending || !validPeriodRange} onClick={() => void runPreviewAction()}>
                  <UiIcon name="refresh" size={16}/> Hitung gaji sekarang
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <PreviewResults preview={preview} busy={pending} canEdit={data.canEditDeductions}
          onSettings={() => openRatesInPayroll()}
          onSetupEmployeeRate={(employeeId, uncoveredWorkDates) => openDialog({
            kind: "rate",
            employeeId,
            defaultEffectiveFrom: uncoveredWorkDates?.[0] ?? preview.period.dateFrom,
          })}
          onEndEmployeeRate={(employeeId) => {
            const openRate = openMonthlyRates.find((rate) => rate.employeeId === employeeId);
            if (!openRate) {
              openRatesInPayroll();
              return;
            }
            setEndDateDraft(today);
            openDialog({ kind: "end-rate", rateId: openRate.id });
          }}
          onOpenSlip={showSlip}
          onReviewRequests={({ workforceIds }) => onReviewWorkforce({ ...preview.period, requestIds: workforceIds })}
          onLock={() => openDialog({ kind: "lock" })} onRemoveUnassigned={(additionId) => {
            void saveAndReload({ action: "delete-earning", periodId: preview.period.id, additionId }).catch(() => {});
          }}/>
      )
    )}

    {section === "history" && Boolean(loadedSelection) && (lockedPeriod ? (() => {
      const lockedSlips = data.slips.filter(({ periodId }) => periodId === lockedPeriod.id);
      const lockedTotals = lockedSlips.reduce(
        (acc, slip) => ({
          regular: acc.regular + slip.snapshot.totals.regularAmount,
          overtime: acc.overtime + slip.snapshot.totals.overtimeAmount,
          meal: acc.meal + (slip.snapshot.totals.mealAllowanceAmount ?? 0),
          deductions: acc.deductions + slip.snapshot.totals.deductionsAmount,
          additions: acc.additions + (slip.snapshot.totals.additionsAmount ?? 0),
          adjustments: acc.adjustments + slip.adjustmentTotal,
        }),
        { regular: 0, overtime: 0, meal: 0, deductions: 0, additions: 0, adjustments: 0 },
      );
      return (
      <div className="payroll-workspace">
        <section className="payroll-hero" aria-label="Ringkasan slip final">
          <div className="payroll-hero-head">
            <div>
              <h2>{lockedPeriod.outletName}</h2>
              <p>{formatDisplayDateRange(lockedPeriod.dateFrom, lockedPeriod.dateTo)} · {lockedPeriod.employeeCount} karyawan</p>
            </div>
            <span className="payroll-hero-pill is-ready">Terbit &amp; final</span>
          </div>

          <div className="payroll-locked-summary-row">
            <div className="payroll-hero-amount">
              <span>Total gaji bersih dibayarkan</span>
              <strong className={lockedPeriod.finalNetAmount < 0 ? "is-negative" : undefined}>{formatMoney(lockedPeriod.finalNetAmount)}</strong>
            </div>
            <div className="payroll-hero-actions">
              <a className="secondary-button payroll-inline-action payroll-btn-pdf" target="_blank" rel="noreferrer" href={`/api/operations/payroll/pdf?periodId=${encodeURIComponent(lockedPeriod.id)}`}>
                <UiIcon name="file" size={15}/> Unduh PDF
              </a>
              <a className="primary-button payroll-inline-action" href={`/api/operations/payroll/export?periodId=${encodeURIComponent(lockedPeriod.id)}`}>
                <UiIcon name="download" size={15}/> Unduh CSV
              </a>
            </div>
          </div>

          <dl className="payroll-hero-metrics payroll-hero-metrics--report" aria-label="Rincian komponen gaji periode ini">
            <div><dt><UiIcon name="wallet" size={13}/> Gaji pokok</dt><dd>{formatMoney(lockedTotals.regular)}</dd></div>
            <div>
              <dt><UiIcon name="clock" size={13}/> Lembur</dt>
              <dd className={lockedTotals.overtime > 0 ? undefined : "is-muted"}>
                {lockedTotals.overtime > 0 ? `+${formatMoney(lockedTotals.overtime)}` : "Rp 0"}
              </dd>
            </div>
            <div>
              <dt><UiIcon name="coffee" size={13}/> Uang makan</dt>
              <dd className={lockedTotals.meal > 0 ? undefined : "is-muted"}>
                {lockedTotals.meal > 0 ? `+${formatMoney(lockedTotals.meal)}` : "Rp 0"}
              </dd>
            </div>
            <div>
              <dt><UiIcon name="shield" size={13}/> Potongan</dt>
              <dd className={lockedTotals.deductions > 0 ? "is-coral" : "is-muted"}>
                {lockedTotals.deductions > 0 ? `−${formatMoney(lockedTotals.deductions)}` : "Rp 0"}
              </dd>
            </div>
            <div>
              <dt><UiIcon name="plus" size={13}/> Bonus</dt>
              <dd className={lockedTotals.additions > 0 ? "is-sky" : "is-muted"}>
                {lockedTotals.additions > 0 ? `+${formatMoney(lockedTotals.additions)}` : "Rp 0"}
              </dd>
            </div>
            <div>
              <dt><UiIcon name="edit" size={13}/> Koreksi</dt>
              <dd className={lockedTotals.adjustments > 0 ? "is-sky" : lockedTotals.adjustments < 0 ? "is-coral" : "is-muted"}>
                {lockedTotals.adjustments > 0 ? `+${formatMoney(lockedTotals.adjustments)}` : lockedTotals.adjustments !== 0 ? formatMoney(lockedTotals.adjustments) : "Rp 0"}
              </dd>
            </div>
          </dl>
        </section>
        <section className="payroll-card payroll-shell-card">
          <div className="payroll-shell-head">
            <div>
              <h3>Slip gaji karyawan</h3>
              <p className="payroll-help">Klik PDF untuk melihat rincian slip lengkap{data.canEditDeductions ? " atau Koreksi untuk menyesuaikan nominal." : "."}</p>
            </div>
            <div className="payroll-shell-tools">
              <span className="payroll-chip">{lockedSlips.length} karyawan</span>
            </div>
          </div>
          <PayrollSlipList flush periodId={lockedPeriod.id} canCorrect={data.canEditDeductions} slips={lockedSlips} onOpen={showSlip}/>
        </section>
      </div>
      );
    })() : (
      <div className="payroll-workspace">
        <div className="payroll-report-kpis" aria-label="Ringkasan laporan penggajian">
          <article className="payroll-kpi-card">
            <span className="payroll-kpi-icon is-primary"><UiIcon name="wallet" size={18}/></span>
            <div><small>Total gaji dibayarkan</small><strong>{formatMoney(totalLockedNet)}</strong></div>
          </article>
          <article className="payroll-kpi-card">
            <span className="payroll-kpi-icon is-good"><UiIcon name="users" size={18}/></span>
            <div><small>Penerima slip final</small><strong>{totalLockedEmployees} orang</strong></div>
          </article>
          <article className="payroll-kpi-card">
            <span className="payroll-kpi-icon"><UiIcon name="file" size={18}/></span>
            <div><small>Periode terbit</small><strong>{lockedPeriods.length} periode</strong></div>
          </article>
        </div>

        <section className="payroll-card payroll-table-card">
          <div className="payroll-heading">
            <div>
              <h3 className="payroll-card-title"><span className="payroll-title-icon"><UiIcon name="file" size={16}/></span>Arsip periode &amp; slip final</h3>
              <p className="payroll-help">Daftar periode penggajian yang sudah diterbitkan dan dapat diunduh sebagai CSV.</p>
            </div>
          </div>
          {lockedPeriods.length > 0 ? (
            <div className="table-wrap" role="region" aria-label="Laporan penggajian final" tabIndex={0}>
              <table className="payroll-history-table">
                <thead>
                  <tr>
                    <th scope="col">Outlet</th>
                    <th scope="col">Periode</th>
                    <th scope="col" className="table-number">Karyawan</th>
                    <th scope="col" className="table-number">Total gaji bersih</th>
                    <th scope="col" className="table-action"><span className="sr-only">Aksi</span></th>
                  </tr>
                </thead>
                <tbody>
                  {lockedPeriods.map((period) => (
                    <tr key={period.id}>
                      <td><strong>{period.outletName}</strong></td>
                      <td>{formatDisplayDateRange(period.dateFrom, period.dateTo)}</td>
                      <td className="table-number">{period.employeeCount} orang</td>
                      <td className="table-number"><strong>{formatMoney(period.finalNetAmount)}</strong></td>
                      <td className="table-action">
                        <div className="row-actions">
                          <button type="button" className="secondary-button" onClick={() => { setHistoryId(period.id); setError(""); }}>
                            <UiIcon name="file" size={15}/> Lihat slip
                          </button>
                          <a className="payroll-link-button" href={`/api/operations/payroll/export?periodId=${encodeURIComponent(period.id)}`}>
                            <UiIcon name="download" size={15}/> CSV
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="payroll-empty-block">
              <span className="payroll-empty-icon"><UiIcon name="file" size={24}/></span>
              <strong>Belum ada laporan penggajian final</strong>
              <p className="payroll-help">Laporan muncul setelah periode gaji dihitung dan dikunci di menu Transaksi Penggajian.</p>
              {onOpenPayrollTransaction && (
                <button type="button" className="primary-button" onClick={onOpenPayrollTransaction}>
                  <UiIcon name="wallet" size={15}/> Ke Transaksi Penggajian
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    ))}

    {section === "overtime" && Boolean(loadedSelection) && <div className="payroll-workspace">
      <div className="payroll-report-kpis" aria-label="Ringkasan laporan lembur">
        <article className="payroll-kpi-card">
          <span className="payroll-kpi-icon is-good"><UiIcon name="clock" size={18}/></span>
          <div><small>Total lembur dibayar</small><strong>{hours(totalOvertimeMinutes)}</strong></div>
        </article>
        <article className="payroll-kpi-card">
          <span className="payroll-kpi-icon is-primary"><UiIcon name="chart" size={18}/></span>
          <div><small>Jumlah kejadian</small><strong>{visibleOvertime.length} kali</strong></div>
        </article>
        <article className="payroll-kpi-card">
          <span className="payroll-kpi-icon"><UiIcon name="users" size={18}/></span>
          <div><small>Karyawan lembur</small><strong>{uniqueOvertimeEmployees} orang</strong></div>
        </article>
      </div>

      <section className="payroll-card payroll-table-card">
        <div className="payroll-heading">
          <div>
            <h3 className="payroll-card-title"><span className="payroll-title-icon"><UiIcon name="clock" size={16}/></span>Rincian catatan lembur</h3>
            <p className="payroll-help">Lembur dihitung otomatis saat absen pulang melewati akhir jadwal.</p>
          </div>
          <div className="payroll-overtime-tools">
            {data.overtime.length > 0 && (
              <div className="payroll-search-field">
                <UiIcon name="search" size={15}/>
                <input type="search" className="payroll-inline-search" aria-label="Cari karyawan atau outlet" placeholder="Cari karyawan atau outlet" value={overtimeSearch} onChange={(event) => setOvertimeSearch(event.target.value)}/>
              </div>
            )}
          </div>
        </div>
        {visibleOvertime.length > 0 ? (
          <div className="table-wrap" role="region" aria-label="Laporan lembur karyawan" tabIndex={0}>
            <table className="payroll-overtime-table">
              <thead>
                <tr>
                  <th scope="col">Karyawan</th>
                  <th scope="col">Tanggal</th>
                  <th scope="col">Akhir jadwal</th>
                  <th scope="col">Masuk / Pulang</th>
                  <th scope="col" className="table-number">Lembur dibayar</th>
                </tr>
              </thead>
              <tbody>
                {visibleOvertime.map((item, index) => (
                  <tr key={item.id}>
                    <td>
                      <div className="employee-identity">
                        <span className="employee-initials" data-tone={index % 4} aria-hidden="true">{employeeInitials(item.employeeName)}</span>
                        <div>
                          <strong>{item.employeeName}</strong>
                          <small>{outletNames.get(item.outletId) ?? item.outletId}</small>
                        </div>
                      </div>
                    </td>
                    <td>{formatDisplayDate(item.workDate)}</td>
                    <td><time dateTime={item.scheduledEnd}>{formatClockTime(item.scheduledEnd, item.workTimezone)}</time></td>
                    <td>
                      <time dateTime={item.checkIn}>{formatClockTime(item.checkIn, item.workTimezone)}</time>
                      {" s.d. "}
                      <time dateTime={item.checkOut}>{formatClockTime(item.checkOut, item.workTimezone)}</time>
                    </td>
                    <td className="table-number"><strong className="is-good">{hours(item.payableMinutes)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="payroll-empty-block">
            <span className="payroll-empty-icon"><UiIcon name="clock" size={24}/></span>
            <strong>{data.overtime.length ? "Tidak ada data lembur yang cocok" : "Belum ada lembur di bulan ini"}</strong>
            <p className="payroll-help">{data.overtime.length ? "Coba ubah kata kunci pencarian atau filter outlet di atas." : "Catatan lembur otomatis muncul ketika karyawan pulang melewati akhir jadwal."}</p>
          </div>
        )}
      </section>
    </div>}

    {section === "period" && effectivePayrollView === "rates" && Boolean(loadedSelection) && data.canEditDeductions && (
      <section className="payroll-card payroll-surface-card" aria-label="Pengaturan hak gaji dan potongan">
        <div className="payroll-surface-head">
          <div className="payroll-card-tabs" role="tablist" aria-label="Pengaturan hak dan potongan">
            <button type="button" role="tab" aria-selected={setupTab === "rates"}
              className={`payroll-card-tab ${setupTab === "rates" ? "is-active" : ""}`}
              onClick={() => setSetupTab("rates")}>
              <UiIcon name="users" size={15}/>
              <span>Hak gaji karyawan</span>
              <span className={`payroll-tab-count ${setupComplete ? "is-good" : "is-warning"}`}>
                {setupTotal > 0 ? `${setupReadyCount}/${setupTotal}` : activeEmployees.length}
              </span>
            </button>
            <button type="button" role="tab" aria-selected={setupTab === "deductions"}
              className={`payroll-card-tab ${setupTab === "deductions" ? "is-active" : ""}`}
              onClick={() => setSetupTab("deductions")}>
              <UiIcon name="shield" size={15}/>
              <span>Potongan absensi (%)</span>
              <span className={`payroll-tab-count ${activeDeductionPolicy ? "is-good" : ""}`}>
                {activeDeductionPolicy ? formatDisplayDate(activeDeductionPolicy.effectiveFrom) : "Standar"}
              </span>
            </button>
          </div>
          {setupTab === "rates" && (
            <div className="payroll-setup-actions">
              <button type="button" className={setupComplete ? "secondary-button" : "primary-button"} disabled={pending || !bulkCandidates.length}
                onClick={() => { setBulkSalaryNotice(""); openDialog({ kind: "bulk-salary" }); }}>
                <UiIcon name="users" size={15}/> Isi gaji massal
              </button>
              <button type="button" className="secondary-button" disabled={pending || !activeEmployees.length}
                onClick={() => { setBulkMealNotice(""); openDialog({ kind: "bulk-meal" }); }}>
                <UiIcon name="coffee" size={15}/> Uang makan massal
              </button>
            </div>
          )}
        </div>

        {setupTab === "rates" && periodForm.outletId && setupTotal > 0 && (
          <div className={`payroll-readiness-strip ${setupComplete ? "is-ready" : ""}`}>
            <div className="payroll-readiness-info">
              <span className={`payroll-readiness-icon ${setupComplete ? "is-ready" : ""}`}>
                <UiIcon name={setupComplete ? "check" : "wallet"} size={14}/>
              </span>
              <span className="payroll-readiness-text">
                {setupComplete
                  ? <>Seluruh <strong>{setupTotal} karyawan</strong> sudah lengkap untuk {formatDisplayDateRange(rangeFrom, rangeTo)}.</>
                  : <><strong>{periodMissingCount} karyawan</strong> belum memiliki cakupan gaji penuh untuk {formatDisplayDateRange(rangeFrom, rangeTo)}.</>}
              </span>
            </div>
            {setupComplete ? (
              <button type="button" className="primary-button payroll-inline-action" disabled={pending || !validPeriodRange}
                onClick={() => {
                  setPayrollView("run");
                  if (!exactPeriod) void runPreviewAction();
                  else if (exactPeriod.id !== draftId) showDraft(exactPeriod);
                }}>
                Lanjut hitung gaji <UiIcon name="arrow-right" size={15}/>
              </button>
            ) : (
              <div className="payroll-readiness-meter" aria-label={`Kelengkapan ${setupReadyCount} dari ${setupTotal} karyawan`}>
                <div className="payroll-readiness-track">
                  <div className="payroll-progress-bar" style={{ width: `${setupProgressPct}%` }}/>
                </div>
                <small>{setupReadyCount}/{setupTotal} siap</small>
              </div>
            )}
          </div>
        )}

        {setupTab === "rates" ? (
          <div className="payroll-surface-body">
            {(bulkSalaryNotice || bulkMealNotice) && (
              <p className="payroll-setup-notice" role="status">
                <UiIcon name="check" size={14}/> {bulkSalaryNotice || bulkMealNotice}
              </p>
            )}

            {openNonactiveRates.length > 0 && (
              <div className="payroll-action-group is-danger" aria-label="Karyawan nonaktif dengan tarif terbuka">
                <div className="payroll-action-group-head">
                  <span className="payroll-action-count is-danger">{openNonactiveRates.length}</span>
                  <div>
                    <b>Karyawan nonaktif masih tercatat aktif di daftar gaji</b>
                    <small>Isi tanggal terakhir dibayar agar perhitungannya berhenti di hari kerja terakhir.</small>
                  </div>
                </div>
                <ul className="payroll-action-rows">
                  {openNonactiveRates.map(({ rate, employee }) => (
                    <li className="payroll-action-row" key={rate.id}>
                      <div className="payroll-action-row-info">
                        <strong>{employee.name} · {employee.code}</strong>
                        <small>Mulai {formatDisplayDate(rate.effectiveFrom)} · {formatMoney(rate.monthlyBaseSalary)}</small>
                      </div>
                      <button type="button" className="secondary-button payroll-inline-action" disabled={pending}
                        onClick={() => { setEndDateDraft(today); openDialog({ kind: "end-rate", rateId: rate.id }); }}>
                        Isi tanggal berakhir
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(rateBaseEmployees.length > 0 || activeOutlets.length > 1) && (
              <div className="payroll-rates-toolbar">
                {rateBaseEmployees.length > 2 ? (
                  <div className="payroll-search-field">
                    <UiIcon name="search" size={15}/>
                    <input type="search" aria-label="Cari karyawan" placeholder="Cari nama atau kode karyawan" value={rateSearch} onChange={(event) => setRateSearch(event.target.value)}/>
                  </div>
                ) : (
                  <span className="payroll-rates-caption">
                    <UiIcon name="users" size={15}/> {rateBaseEmployees.length} karyawan aktif
                  </span>
                )}
                <div className="payroll-rates-toolbar-right">
                  {activeOutlets.length > 1 && periodForm.outletId && (
                    <select className="payroll-compact-select" aria-label="Tampilan outlet" value={rateAllOutlets ? "all" : "current"} onChange={(event) => setRateAllOutlets(event.target.value === "all")}>
                      <option value="current">Outlet ini ({outletNames.get(periodForm.outletId) ?? "-"})</option>
                      <option value="all">Semua outlet ({activeEmployees.length})</option>
                    </select>
                  )}
                  <div className="payroll-filter-pills" role="group" aria-label="Filter status periode">
                    <button type="button" className="payroll-quick-pill is-compact" aria-pressed={rateStatusFilter === "all"}
                      onClick={() => setRateStatusFilter("all")}>Semua ({rateBaseEmployees.length})</button>
                    <button type="button" className="payroll-quick-pill is-compact" aria-pressed={rateStatusFilter === "missing"}
                      onClick={() => setRateStatusFilter("missing")}>Belum lengkap ({periodCoverageMissingCount})</button>
                    <button type="button" className="payroll-quick-pill is-compact" aria-pressed={rateStatusFilter === "configured"}
                      onClick={() => setRateStatusFilter("configured")}>Lengkap ({rateBaseEmployees.length - periodCoverageMissingCount})</button>
                  </div>
                </div>
              </div>
            )}

            {filteredEmployees.length > 0 ? (
              <div className="table-wrap payroll-table-wrap is-flush" role="region" aria-label="Daftar gaji karyawan" tabIndex={0}>
                <table className="payroll-rates-table">
                  <thead>
                    <tr>
                      <th scope="col">Karyawan</th>
                      <th scope="col">Status periode</th>
                      <th scope="col" className="table-number">Gaji pokok / bln</th>
                      <th scope="col" className="table-number">Lembur / jam</th>
                      <th scope="col" className="table-number">Uang makan / hari</th>
                      <th scope="col" className="table-action"><span className="sr-only">Aksi</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEmployees.map(({ employeeId, name, code, position, outletId }, rowIndex) => {
                      const rates = employeeRatesMap.get(employeeId) ?? [];
                      const periodGap = describeRateCoverageGap(rates, rangeFrom, rangeTo);
                      const periodRate = rates.find((rate) => rate.effectiveFrom <= rangeTo && (rate.effectiveTo == null || rate.effectiveTo >= rangeFrom));
                      const current = currentRate.get(employeeId) ?? periodRate;
                      const upcoming = scheduledRates.get(employeeId);
                      const lastRate = !current && !upcoming?.length ? rates[0] : undefined;
                      const meals = bulkMealsByEmployee.get(employeeId);
                      const date = outletToday.get(current?.payrollOutletId ?? outletId) ?? today;
                      const bulk = meals?.find((entry) => entry.effectiveFrom <= date);
                      const nextBulk = meals?.findLast((entry) => entry.effectiveFrom > date);
                      const action = periodGap.missing ? (periodGap.partial ? "Lengkapi" : "Isi gaji") : "Ubah";
                      const homeOutlet = outletNames.get(outletId);
                      return (
                        <Fragment key={employeeId}>
                          <tr>
                            <td>
                              <div className="employee-identity">
                                <span className="employee-initials" data-tone={rowIndex % 4} aria-hidden="true">{employeeInitials(name)}</span>
                                <div className="payroll-slip-cell-identity">
                                  <strong>{name}</strong>
                                  <small>{code} · {position}{rateAllOutlets && homeOutlet ? ` · ${homeOutlet}` : ""}</small>
                                  {lastRate && (
                                    <small>Terakhir {formatMoney(lastRate.monthlyBaseSalary)} (berakhir {formatDisplayDate(lastRate.effectiveTo ?? lastRate.effectiveFrom)})</small>
                                  )}
                                  {nextBulk && <small>Uang makan massal {formatMoney(nextBulk.dailyAmount)} mulai {formatDisplayDate(nextBulk.effectiveFrom)}</small>}
                                </div>
                              </div>
                            </td>
                            <td>
                              {periodGap.missing ? (
                                <span className="payroll-chip warning" title={periodGap.reason}>{periodGap.chip}</span>
                              ) : (
                                <span className="payroll-chip good">Lengkap</span>
                              )}
                            </td>
                            <td className="table-number">
                              {current ? (
                                <div className="payroll-rate-cell">
                                  <strong>{formatMoney(current.monthlyBaseSalary)}</strong>
                                  <small>{current.effectiveTo ? formatDisplayDateRange(current.effectiveFrom, current.effectiveTo) : `Mulai ${formatDisplayDate(current.effectiveFrom)}`}</small>
                                </div>
                              ) : <span className="is-muted">-</span>}
                            </td>
                            <td className="table-number">
                              {current ? (
                                current.overtimeHourlyRate > 0 ? formatMoney(current.overtimeHourlyRate) : <span className="is-muted">Rp 0</span>
                              ) : <span className="is-muted">-</span>}
                            </td>
                            <td className="table-number">
                              {current ? (
                                <div className="payroll-rate-cell">
                                  <span className={effectiveMealAmount(current, bulk) === 0 ? "is-muted" : undefined}>{formatMoney(effectiveMealAmount(current, bulk))}</span>
                                  {current.mealAllowanceDaily == null && bulk && <small>Massal</small>}
                                </div>
                              ) : bulk ? <small>Massal · {formatMoney(bulk.dailyAmount)}</small> : <span className="is-muted">-</span>}
                            </td>
                            <td className="table-action">
                              <div className="row-actions">
                                <button type="button" className={periodGap.missing ? "payroll-row-cta" : "secondary-button"} disabled={pending}
                                  aria-label={`${action} ${name} (${code})`}
                                  onClick={() => openDialog({ kind: "rate", employeeId, ...(periodGap.missing ? { defaultEffectiveFrom: periodGap.suggestFrom } : {}) })}>
                                  <UiIcon name={periodGap.missing && !periodGap.partial ? "plus" : "edit"} size={14}/> {action}
                                </button>
                              </div>
                            </td>
                          </tr>
                          {upcoming?.map((rate, index) => (
                            <tr className="payroll-rate-scheduled-row" key={rate.id}>
                              <td>
                                <div className="payroll-rate-scheduled-label">
                                  <strong>{index === 0 ? "Perubahan gaji berikutnya" : "Gaji terjadwal"}</strong>
                                  <small>{rate.effectiveTo ? formatDisplayDateRange(rate.effectiveFrom, rate.effectiveTo) : `Berlaku mulai ${formatDisplayDate(rate.effectiveFrom)}`}</small>
                                </div>
                              </td>
                              <td><span className="payroll-chip">Terjadwal</span></td>
                              <td className="table-number">{formatMoney(rate.monthlyBaseSalary)}</td>
                              <td className="table-number">{formatMoney(rate.overtimeHourlyRate)}</td>
                              <td className="table-number">{formatMoney(effectiveMealAmount(rate, meals?.find((entry) => entry.effectiveFrom <= rate.effectiveFrom)))}</td>
                              <td className="table-action">
                                <div className="row-actions">
                                  <button type="button" className="secondary-button" disabled={pending}
                                    onClick={() => openDialog({ kind: "edit-rate", rateId: rate.id })}>Edit jadwal</button>
                                  <button type="button" className="secondary-button danger" disabled={pending}
                                    onClick={() => openDialog({ kind: "cancel-rate", rateId: rate.id })}>Batalkan</button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : !loading && (
              <div className="payroll-empty-block">
                <span className="payroll-empty-icon"><UiIcon name="users" size={24}/></span>
                <strong>{rateBaseEmployees.length ? "Karyawan tidak ditemukan" : "Belum ada karyawan aktif"}</strong>
                <p className="payroll-help">{rateBaseEmployees.length ? "Ubah filter status atau kata kunci pencarian di atas." : "Tambahkan karyawan aktif di menu Karyawan terlebih dahulu."}</p>
              </div>
            )}
          </div>
        ) : (
          <div className="payroll-surface-body">
            <DeductionPolicyPanel
              outlets={activeOutlets}
              defaultOutletId={periodForm.outletId}
              policies={data.deductionPolicies}
              today={today}
              busy={pending}
              onSave={async (policy) => { await mutate({ action: "save-deduction-policy", ...policy }); await reloadSelection(); }}
            />
          </div>
        )}
      </section>
    )}
    {dialog?.kind === "cutoff" && data.canEditDeductions && periodForm.outletId && <PayrollDialog
      title="Atur periode cut-off"
      icon="calendar"
      size="sm"
      busy={pending}
      error={error}
      onClose={closeDialog}
      context={`${outletNames.get(periodForm.outletId) ?? "Outlet"} · Berlaku per outlet`}>
      <CutoffSettingForm
        key={`${periodForm.outletId}:${currentOutletCutoff ?? "end"}`}
        outletName={outletNames.get(periodForm.outletId) ?? "Outlet"}
        initialCutoffDay={currentOutletCutoff}
        previewMonth={periodForm.month}
        busy={pending}
        onCancel={closeDialog}
        onSave={async (cutoffDay) => {
          const targetOutletId = periodForm.outletId;
          const result = await mutate({ action: "save-cutoff-setting", outletId: targetOutletId, cutoffDay });
          const savedSetting = (result.setting as PayrollOutletSetting | undefined) ?? {
            outletId: targetOutletId,
            cutoffDay,
            updatedAt: new Date().toISOString(),
          };
          setData((current) => ({
            ...current,
            cutoffSettings: [
              ...(current.cutoffSettings ?? []).filter((item) => item.outletId !== targetOutletId),
              savedSetting,
            ],
          }));
          const { from, to } = payrollPeriodBounds(periodForm.month, cutoffDay);
          setPeriodForm(periodSelection(targetOutletId, from, to, cutoffDay, periodForm.month));
          setDraftId("");
          if (from === rangeFrom && to === rangeTo) await reloadSelection();
          setDialog(null);
        }}
      />
    </PayrollDialog>}
    {dialog?.kind === "bulk-salary" && data.canEditDeductions && <PayrollDialog title="Isi gaji massal" icon="users" size="lg" busy={pending} error={error} onClose={closeDialog}
      context={`${periodForm.outletId ? (outletNames.get(periodForm.outletId) ?? "Outlet") : "Semua outlet"} · ${formatDisplayDateRange(rangeFrom, rangeTo)}`}>
      <BulkEmployeeRateForm
        key={`${periodForm.outletId}:${rangeFrom}`}
        candidates={bulkCandidates}
        initialSelectedIds={
          bulkCandidates.some((c) => Boolean(c.missingReason))
            ? bulkCandidates.filter((c) => Boolean(c.missingReason)).map((c) => c.employeeId)
            : bulkCandidates.map((c) => c.employeeId)
        }
        periodStart={rangeFrom}
        today={today}
        busy={pending}
        onCancel={closeDialog}
        onSave={async (fields) => {
          const result = await mutate(fields);
          setBulkSalaryNotice(`Hak gaji berhasil diterapkan ke ${result.employeeCount} karyawan mulai ${formatDisplayDate(String(fields.effectiveFrom))}.`);
          await reloadSelection();
          setDialog(null);
        }}/>
    </PayrollDialog>}
    {dialog?.kind === "bulk-meal" && data.canEditDeductions && <PayrollDialog title="Atur uang makan massal" icon="coffee" size="sm" busy={pending} error={error} onClose={closeDialog}
      context={`${activeEmployees.length} karyawan aktif · semua outlet`}>
      <BulkMealRateForm periodStart={rangeFrom} today={today} busy={pending} onCancel={closeDialog} onSave={async (dailyAmount, effectiveFrom) => {
        const result = await mutate({ action: "set-bulk-meal-rate", dailyAmount, effectiveFrom });
        setBulkMealNotice(`${formatMoney(dailyAmount)} per hari mulai ${formatDisplayDate(effectiveFrom)} · ${result.employeeCount} karyawan aktif.`);
        await reloadSelection();
        setDialog(null);
      }}/>
    </PayrollDialog>}
    {rateEmployee && data.canEditDeductions && <PayrollDialog title={currentRate.has(rateEmployee.employeeId) ? "Ubah gaji karyawan" : "Isi gaji karyawan"} icon="wallet" size="md" busy={pending} error={error} onClose={closeDialog}
      context={`${rateEmployee.name} · ${rateEmployee.code}${outletNames.get(rateEmployee.outletId) ? ` · ${outletNames.get(rateEmployee.outletId)}` : ""}`}>
      <EmployeeRateForm key={`${rateEmployee.employeeId}:${dialog?.kind === "rate" ? dialog.defaultEffectiveFrom ?? "" : ""}`}
        rate={scheduledRates.get(rateEmployee.employeeId)?.at(-1) ?? currentRate.get(rateEmployee.employeeId)}
        employeeRates={employeeRatesMap.get(rateEmployee.employeeId)}
        meals={bulkMealsByEmployee.get(rateEmployee.employeeId)}
        defaultEffectiveFrom={dialog?.kind === "rate" ? dialog.defaultEffectiveFrom : undefined}
        periodStart={rangeFrom}
        periodEnd={rangeTo}
        today={outletToday.get(rateEmployee.outletId) ?? today} busy={pending} onCancel={closeDialog} onSave={async (fields) => {
          await saveAndReload({ ...fields, action: "create-rate", employeeId: rateEmployee.employeeId });
          setDialog(null);
        }}/>
    </PayrollDialog>}
    {rateDialog && selectedRate && scheduledEmployee && data.canEditDeductions && <PayrollDialog
      title={rateDialog.kind === "edit-rate" ? "Edit jadwal gaji" : rateDialog.kind === "end-rate" ? "Hentikan gaji karyawan" : "Batalkan jadwal gaji?"}
      icon={rateDialog.kind === "edit-rate" ? "edit" : rateDialog.kind === "end-rate" ? "calendar" : "shield"}
      size={rateDialog.kind === "edit-rate" ? "md" : "sm"}
      busy={pending} error={error} onClose={closeDialog}
      context={`${scheduledEmployee.name} · ${scheduledEmployee.code}`}>
      {rateDialog.kind === "edit-rate" ? <EmployeeRateForm key={selectedRate.id} rate={selectedRate} editing
        today={outletToday.get(selectedRate.payrollOutletId) ?? today} busy={pending} onCancel={closeDialog} onSave={async (fields) => {
          await saveAndReload({ ...fields, action: "edit-scheduled-rate", rateId: selectedRate.id });
          closeDialog();
        }}/> : rateDialog.kind === "end-rate" ? (
        <form className="payroll-pane payroll-modal-form" onSubmit={async (event) => {
          event.preventDefault();
          try {
            await saveAndReload({ action: "end-monthly-rate", rateId: selectedRate.id, effectiveTo: endDateDraft });
            closeDialog();
          } catch {}
        }}>
          <div className="payroll-modal-callout">
            <UiIcon name="wallet" size={16}/>
            <p>Gaji pokok <strong>{formatMoney(selectedRate.monthlyBaseSalary)}</strong> (berlaku mulai {formatDisplayDate(selectedRate.effectiveFrom)}).</p>
          </div>
          <label>Tanggal terakhir dibayar
            <input required type="date" min={selectedRate.effectiveFrom} disabled={pending} value={endDateDraft}
              onChange={(event) => setEndDateDraft(event.target.value)}/>
          </label>
          <div className="payroll-dialog-actions">
            <button type="button" className="secondary-button" disabled={pending} onClick={closeDialog}>Batal</button>
            <button className="primary-button" disabled={pending}><UiIcon name="check" size={15}/> Simpan tanggal berhenti</button>
          </div>
        </form>
      ) : <div className="payroll-pane payroll-modal-form">
        <div className="payroll-dialog-section">
          <p className="payroll-modal-period">{selectedRate.effectiveTo ? formatDisplayDateRange(selectedRate.effectiveFrom, selectedRate.effectiveTo)
            : `Berlaku mulai ${formatDisplayDate(selectedRate.effectiveFrom)}`}</p>
          <RateAmounts rate={selectedRate} meal={effectiveMealAmount(selectedRate, bulkMealsByEmployee.get(selectedRate.employeeId)?.find((entry) => entry.effectiveFrom <= selectedRate.effectiveFrom))}/>
        </div>
        <div className="payroll-modal-callout is-warning">
          <UiIcon name="shield" size={16}/>
          <p>Aturan gaji sebelumnya tidak diperpanjang otomatis. Jika karyawan tetap digaji pada tanggal ini, buat aturan gaji pengganti.</p>
        </div>
        <div className="payroll-dialog-actions">
          <button type="button" className="secondary-button" disabled={pending} onClick={closeDialog}>Kembali</button>
          <button type="button" className="secondary-button danger" disabled={pending} onClick={async () => {
            try {
              await saveAndReload({ action: "cancel-scheduled-rate", rateId: selectedRate.id });
              closeDialog();
            } catch {}
          }}>Ya, batalkan jadwal</button>
        </div>
      </div>}
    </PayrollDialog>}
    {dialog?.kind === "lock" && preview && <PayrollDialog title="Terbitkan slip final?" icon="shield" size="sm" busy={pending} error={error} onClose={closeDialog}
      context={`${preview.period.outletName} · ${formatDisplayDateRange(preview.period.dateFrom, preview.period.dateTo)}`}>
      <div className="payroll-pane payroll-modal-form">
        <div className="payroll-modal-summary">
          <div className="payroll-modal-summary-copy">
            <span>Total gaji bersih</span>
            <small>{preview.slips.length} karyawan penerima slip</small>
          </div>
          <strong className="payroll-modal-summary-amount">{formatMoney(preview.period.finalNetAmount)}</strong>
        </div>
        <ul className="payroll-lock-notes">
          <li>
            <span className="payroll-lock-note-icon"><UiIcon name="shield" size={15}/></span>
            <div>
              <strong>Slip bersifat final</strong>
              <p>Tidak dapat dihitung ulang setelah terbit. Revisi nominal tetap bisa ditambahkan lewat koreksi di Laporan penggajian.</p>
            </div>
          </li>
          {(preview.attendanceReview.periodOpen || preview.attendanceReview.openShiftDate) && (
            <li className="is-warning">
              <span className="payroll-lock-note-icon"><UiIcon name="clock" size={15}/></span>
              <div>
                <strong>Periode atau shift masih berjalan</strong>
                <p>Nominal dikunci berdasarkan catatan absensi yang masuk hingga saat ini.</p>
              </div>
            </li>
          )}
        </ul>
        {lockReview && lockReview.pendingWorkforce > 0 && (
          <button type="button" className="secondary-button" disabled={pending}
            onClick={() => onReviewWorkforce({ ...preview.period, requestIds: lockReview.workforceIds })}>
            Tinjau pengajuan menunggu ({lockReview.pendingWorkforce})
          </button>
        )}
        <div className="payroll-dialog-actions">
          <button type="button" className="secondary-button" disabled={pending} onClick={closeDialog}>Batal</button>
          <button type="button" className="primary-button" disabled={pending} onClick={() => void lockPeriod(preview.period)}><UiIcon name="check" size={15}/> Ya, terbitkan &amp; kunci</button>
        </div>
      </div>
    </PayrollDialog>}
    {selectedSlip && dialog && "employeeId" in dialog && <PayrollDialog
      title={dialog.kind === "addition" ? "Bonus & tambahan gaji" : dialog.kind === "correction" ? "Koreksi slip gaji" : "Rincian slip gaji"}
      icon={dialog.kind === "addition" ? "plus" : dialog.kind === "correction" ? "edit" : "file"}
      size={dialog.kind === "slip" ? "lg" : "md"}
      busy={pending} error={error} onClose={closeDialog}
      context={`${selectedSlip.snapshot.employee.name} · ${selectedSlip.snapshot.employee.code}`}>
      {dialog.kind === "correction" && lockedPeriod && data.canEditDeductions
        ? <PayrollCorrection
          currentNet={(selectedSlip as Partial<Slip>).finalNetAmount ?? selectedSlip.originalNetAmount}
          adjustments={(selectedSlip as Partial<Slip>).adjustments}
          currency={selectedSlip.snapshot.currency}
          busy={pending} onBack={closeDialog} onSave={async (fields) => {
          await saveAndReload({ action: "add-adjustment", slipId: selectedSlip.id, ...fields });
          closeDialog();
        }}/>
        : <EmployeeSlipDetails slip={selectedSlip} busy={pending} openAdditions={dialog.kind === "addition"}
          pdfUrl={(preview?.period.id ?? lockedPeriod?.id)
            ? `/api/operations/payroll/pdf?periodId=${encodeURIComponent((preview?.period.id ?? lockedPeriod?.id)!)}&employeeId=${encodeURIComponent(selectedSlip.employeeId)}`
            : undefined}
          onAddition={preview && data.canEditDeductions ? (fields) => saveAndReload({ ...fields, periodId: preview.period.id }) : undefined}
          onOpenCorrection={lockedPeriod && data.canEditDeductions ? () => openDialog({ kind: "correction", employeeId: selectedSlip.employeeId }) : undefined}/>}
    </PayrollDialog>}
  </section>;
}

async function mobileFetch(url: string) {
  let response = await fetch(url, { credentials: "include" });
  if (response.status === 401) {
    const refreshed = await fetch("/api/v1/mobile/auth/refresh", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (refreshed.ok) response = await fetch(url, { credentials: "include" });
  }
  return response;
}

export function PayrollEmployeePanel() {
  const [data, setData] = useState<EmployeeData>({ slips: [], overtime: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(() => mobileFetch(`/api/v1/mobile/payroll?from=${monthStart}&to=${today}`).then(json).then((payload) => { setData(payload as unknown as EmployeeData); setError(""); }).catch((reason) => { setError(reason instanceof Error ? reason.message : "Data payroll gagal dimuat."); }).finally(() => setLoading(false)), []);
  useEffect(() => { void load(); }, [load]);
  return <section className="payroll-panel payroll-employee" aria-labelledby="payroll-employee-title"><div className="section-toolbar"><h2 className="section-heading" id="payroll-employee-title">Gaji dan lembur</h2><button type="button" className="secondary-button payroll-icon-button" onClick={() => void load()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div>{error && <p className="form-error" role="alert">{error}</p>}{loading && <p className="payroll-state" role="status">Memuat gaji dan lembur…</p>}
    <dl className="employee-summary">
      <div><dt>Lembur dibayar bulan ini</dt><dd>{hours(data.overtime.reduce((total, item) => total + item.payableMinutes, 0))}</dd></div>
      <div><dt>Slip gaji</dt><dd>{data.slips.length}</dd></div>
    </dl>
    {data.slips.length > 0 && <a className="payroll-link-button" href="#slip-gaji-karyawan"><UiIcon name="file" size={16}/>Lihat slip</a>}
    <section className="payroll-card"><h4 className="payroll-card-title"><span className="payroll-title-icon"><UiIcon name="clock" size={16}/></span>Lembur · {payrollMonthLabel.format(new Date(`${monthStart}T00:00:00Z`))}</h4>
      <p className="payroll-help">Lembur dihitung dari waktu kerja setelah jam pulang pada jadwal.</p>
      {!data.overtime.length ? <p className="payroll-state">Belum ada lembur otomatis pada bulan ini.</p> : data.overtime.map((item) => <article className="payroll-overtime-row" key={item.id}>
        <h4>{item.outletName}</h4><OvertimeDetails item={item}/>
      </article>)}
    </section>
    <section className="payroll-card" aria-labelledby="slip-gaji-karyawan">
      <h4 className="payroll-card-title" id="slip-gaji-karyawan" tabIndex={-1}><span className="payroll-title-icon"><UiIcon name="wallet" size={16}/></span>Slip payroll terkunci</h4>
      {!data.slips.length ? <p className="payroll-state">Belum ada slip terkunci.</p> : data.slips.map((slip) => (
        <article className="payroll-slip-card" key={slip.id}>
          <div className="payroll-heading">
            <div>
              <strong>{slip.snapshot.employee.name}</strong>
              <p>Neto akhir {formatMoney(slip.finalNetAmount, slip.snapshot.currency)}</p>
            </div>
            <a className="payroll-link-button" target="_blank" rel="noreferrer" href={`/api/v1/mobile/payroll/slips/${encodeURIComponent(slip.id)}/print`}><UiIcon name="file" size={16}/>Cetak slip</a>
          </div>
          <dl>
            <div><dt>{slip.snapshot.salaryScheme === "monthly" ? "Gaji pokok periode ini" : "Upah periode ini"}</dt><dd>{formatMoney(slip.snapshot.totals.regularAmount, slip.snapshot.currency)}</dd></div>
            <div><dt>Lembur</dt><dd>{formatMoney(slip.snapshot.totals.overtimeAmount, slip.snapshot.currency)}</dd></div>
            {slip.snapshot.totals.mealAllowanceAmount != null && <div><dt>Uang makan</dt><dd>{formatMoney(slip.snapshot.totals.mealAllowanceAmount, slip.snapshot.currency)}</dd></div>}
            <div><dt>Potongan</dt><dd>{formatMoney(slip.snapshot.totals.deductionsAmount, slip.snapshot.currency)}</dd></div>
            {Boolean(slip.snapshot.additions?.length) && <div><dt>Tambahan gaji</dt><dd>{formatMoney(slip.snapshot.totals.additionsAmount ?? 0, slip.snapshot.currency)}</dd></div>}
            <div><dt>Neto awal</dt><dd>{formatMoney(slip.originalNetAmount, slip.snapshot.currency)}</dd></div>
            <div><dt>Penyesuaian</dt><dd>{formatMoney(slip.adjustmentTotal, slip.snapshot.currency)}</dd></div>
          </dl>
          {Boolean(slip.snapshot.additions?.length) && <section className="payroll-detail-subcard" aria-label="Rincian tambahan gaji">
            <h5 className="payroll-detail-subcard-head"><UiIcon name="plus" size={15}/>Rincian tambahan gaji</h5>
            <ul className="payroll-detail-list">
              {slip.snapshot.additions?.map((entry) => <li key={entry.id}><span>{entry.label}</span><strong className="is-good">{formatMoney(entry.amount, slip.snapshot.currency)}</strong></li>)}
            </ul>
          </section>}
          <section className="payroll-detail-subcard" aria-label="Rincian hari dan penyesuaian">
            <h5 className="payroll-detail-subcard-head"><UiIcon name="calendar" size={15}/>Rincian hari &amp; penyesuaian</h5>
            <ul className="payroll-detail-list">
              {slip.snapshot.items.map((item) => <li key={item.workDate}><span><strong>{item.workDate}</strong> · reguler {hours(item.actualRegularMinutes)} / dibayar {hours(item.payableRegularMinutes)} · lembur {hours(item.actualOvertimeMinutes)} / dibayar {hours(item.payableOvertimeMinutes)}{item.approvedOvertimeMinutes != null ? ` · disetujui ${hours(item.approvedOvertimeMinutes)}` : ""}{item.mealAllowanceAmount ? ` · uang makan ${formatMoney(item.mealAllowanceAmount, slip.snapshot.currency)}` : ""}{item.absenceKind ? ` · ${item.absenceKind} ${item.absencePaid ? "dibayar" : "tidak dibayar"}` : ""}</span></li>)}
              {slip.adjustments.map((entry) => <li key={entry.id}><span>Koreksi: {entry.reason}</span><strong className={entry.amount < 0 ? "is-danger" : "is-good"}>{formatMoney(entry.amount, slip.snapshot.currency)}</strong></li>)}
            </ul>
          </section>
        </article>
      ))}
    </section>
  </section>;
}
