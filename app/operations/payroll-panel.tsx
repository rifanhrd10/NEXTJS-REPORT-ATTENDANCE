"use client";

import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { BulkMealRate, OvertimeEntry, PayrollPendingRequests, PayrollPreview as Preview, PayrollRate as Rate, PayrollSlip as Slip } from "../../db/payroll-store";
import { UiIcon } from "../ui-icon";
import { AdminOverview } from "./admin-overview";
import { deductionRules, type AttendanceDeductionPolicy, type DeductionRates } from "./attendance-deductions";
import { attendanceMonthBounds } from "./attendance-report-model";
import { EmployeeSlipDetails, OvertimeDetails, PayrollCorrection, PayrollDialog, PayrollSlipList, PayrollTotal, PreviewResults, formatMoney, hours, overtimeStatus } from "./payroll-admin-details";
import { effectiveMealAmount } from "./payroll-meal";
import { RupiahInput } from "./rupiah-input";
import { dateInZone, formatDisplayDate, formatDisplayDateRange, isCalendarMonth, shiftCalendarMonth, shiftDate } from "./time";
import "./payroll-panel.css";

type Employee = { employeeId: string; code: string; name: string; outletId: string; position: string; status: string };
type Outlet = { id: string; name: string; status?: string; timezone?: string };
type Overtime = Pick<OvertimeEntry, "id" | "employeeName" | "outletId" | "workDate" | "requestedStart" | "requestedEnd" | "reason" | "decisionReason" | "status" | "approvedMinutes" | "actualMinutes" | "payableMinutes">;
type Period = Preview["period"];
export type PayrollApprovalScope = Pick<Period, "id" | "outletName" | "dateFrom" | "dateTo"> & { requestIds: string[] };
type AdminData = { employees: Employee[]; outlets: Outlet[]; rates: Rate[]; bulkMealRates: BulkMealRate[]; overtime: Overtime[]; periods: Period[]; slips: Slip[]; deductionPolicies: AttendanceDeductionPolicy[]; canEditDeductions: boolean; preview?: Preview };
type EmployeeData = { slips: Slip[]; overtime: Overtime[]; breaks: Array<{ id: string; workDate: string; startedAt: string; endedAt: string | null }>; openBreak: { id: string; workDate: string; startedAt: string } | null };

const today = new Date().toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 7)}-01`;
const payrollMonthLabel = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const emptyAdmin: AdminData = { employees: [], outlets: [], rates: [], bulkMealRates: [], overtime: [], periods: [], slips: [], deductionPolicies: [], canEditDeductions: false };
const payrollSections = [
  ["period", "Penggajian"], ["overtime", "Persetujuan lembur"], ["history", "Riwayat gaji"], ["settings", "Pengaturan gaji"],
] as const;
type PayrollSection = typeof payrollSections[number][0];
type ActiveDialog = { kind: "lock" | "bulk-meal" } | { kind: "overtime"; id: string }
  | { kind: "slip" | "addition" | "correction" | "rate"; employeeId: string }
  | { kind: "edit-rate" | "cancel-rate"; rateId: string };

function MonthPicker({ label, month, onChange, disabled }: { label: string; month: string; onChange: (month: string) => void; disabled?: boolean }) {
  const id = useId();
  return <div className="payroll-month">
    <label htmlFor={id}>{label}</label>
    <div className="payroll-month-controls">
      <button type="button" className="period-step" aria-label="Bulan sebelumnya" disabled={disabled || month === "1000-01"} onClick={() => onChange(shiftCalendarMonth(month, -1))}><UiIcon name="arrow-left" size={16}/></button>
      <input key={month} id={id} type="month" min="1000-01" max="9999-12" defaultValue={month} disabled={disabled} placeholder="YYYY-MM"
        onChange={(event) => { if (isCalendarMonth(event.target.value)) onChange(event.target.value); }}
        onBlur={(event) => { if (!isCalendarMonth(event.currentTarget.value)) event.currentTarget.value = month; }}/>
      <button type="button" className="period-step" aria-label="Bulan berikutnya" disabled={disabled || month === "9999-12"} onClick={() => onChange(shiftCalendarMonth(month, 1))}><UiIcon name="arrow-right" size={16}/></button>
    </div>
  </div>;
}

function periodSelection(outletId: string, dateFrom: string, dateTo: string) {
  const month = dateFrom.slice(0, 7);
  const { from, to } = attendanceMonthBounds(month);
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
    <div className="payroll-two">
      <label>Versi aturan<select value={version} onChange={(event) => selectVersion(event.target.value)} disabled={busy}>
        <option value="">Aturan baru</option>
        {policies.map((policy) => <option key={policy.effectiveFrom} value={policy.effectiveFrom}>Mulai {policy.effectiveFrom}</option>)}
      </select></label>
      <label>Tanggal mulai berlaku<input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} required disabled={busy || Boolean(version)}/></label>
    </div>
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

function DeductionPolicyCard({ outlets, policies, today, busy, onSave }: {
  outlets: Outlet[]; policies: AttendanceDeductionPolicy[]; today: string; busy: boolean; onSave: (policy: AttendanceDeductionPolicy) => Promise<void>;
}) {
  const [outlet, setOutlet] = useState("");
  const outletId = outlets.some(({ id }) => id === outlet) ? outlet : outlets[0]?.id;
  return <details className="payroll-card payroll-fold">
    <summary>Potongan presensi</summary>
    <div className="payroll-pane">{outletId ? <>
      <label>Outlet<select value={outletId} onChange={(event) => setOutlet(event.target.value)} disabled={busy}>
        {outlets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <DeductionPolicyForm key={outletId} outletId={outletId} policies={policies.filter((policy) => policy.outletId === outletId)} today={today} busy={busy} onSave={onSave}/>
      <details className="payroll-help">
        <summary>Cara hitung potongan</summary>
        <p>Potongan dihitung dari gaji bulanan karyawan. Isi 0% jika jenis potongan tidak berlaku.</p>
      </details>
    </> : <p className="payroll-state">Belum ada outlet aktif.</p>}</div>
  </details>;
}

function EmployeeRateForm({ rate, meals, editing = false, today, busy, onSave, onCancel }: {
  rate?: Rate; meals?: BulkMealRate[]; editing?: boolean; today: string; busy: boolean;
  onSave: (fields: Record<string, unknown>) => Promise<void>; onCancel: () => void;
}) {
  const [form, setForm] = useState(() => {
    const nextDate = rate ? shiftDate(rate.effectiveTo ?? rate.effectiveFrom, 1) : today;
    const effectiveFrom = editing && rate ? rate.effectiveFrom : nextDate > today ? nextDate : today;
    const bulk = meals?.find((entry) => entry.effectiveFrom <= effectiveFrom);
    return {
      monthlyBaseSalary: rate ? String(rate.monthlyBaseSalary) : "1800000",
      overtimeHourlyRate: rate ? String(rate.overtimeHourlyRate) : "",
      mealAllowanceDaily: rate?.mealAllowanceDaily != null && (editing || !bulk || rate.effectiveFrom > bulk.effectiveFrom) ? String(rate.mealAllowanceDaily) : "",
      effectiveFrom,
      effectiveTo: editing ? rate?.effectiveTo ?? "" : "",
      replaceOpenRate: !editing && rate?.effectiveTo === null,
    };
  });
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await onSave({
        monthlyBaseSalary: Number(form.monthlyBaseSalary), overtimeHourlyRate: Number(form.overtimeHourlyRate),
        mealAllowanceDaily: form.mealAllowanceDaily === "" ? null : Number(form.mealAllowanceDaily),
        effectiveFrom: form.effectiveFrom, ...(form.effectiveTo ? { effectiveTo: form.effectiveTo } : {}),
        ...(form.replaceOpenRate ? { replaceOpenRate: true } : {}),
      });
    } catch {}
  }
  return <form className="payroll-pane" onSubmit={submit}>
    <div className="payroll-two">
      <label>Gaji pokok bulanan (Rp)<RupiahInput min={1} value={form.monthlyBaseSalary} disabled={busy} onChange={(monthlyBaseSalary) => setForm({ ...form, monthlyBaseSalary })}/></label>
      <label>Tarif lembur per jam (Rp)<RupiahInput value={form.overtimeHourlyRate} disabled={busy} onChange={(overtimeHourlyRate) => setForm({ ...form, overtimeHourlyRate })}/></label>
      <label>Uang makan per hari (Rp)<RupiahInput required={false} placeholder="Ikuti tarif massal" value={form.mealAllowanceDaily} disabled={busy} onChange={(mealAllowanceDaily) => setForm({ ...form, mealAllowanceDaily })}/></label>
      <label>{editing ? "Tanggal mulai berlaku" : "Tarif baru mulai berlaku"}<input required type="date"
        min={editing ? shiftDate(today, 1) : undefined} value={form.effectiveFrom} disabled={busy} onChange={(event) => setForm({ ...form, effectiveFrom: event.target.value })}/></label>
    </div>
    <small className="payroll-help">Kosongkan untuk mengikuti tarif massal. Isi 0 untuk menonaktifkan lewat tarif pribadi yang lebih baru.</small>
    {!editing && rate?.effectiveTo === null && <label className="payroll-replace-rate">
      <input type="checkbox" checked={form.replaceOpenRate} disabled={busy} onChange={(event) => setForm({ ...form, replaceOpenRate: event.target.checked })}/>
      Akhiri tarif lama sehari sebelum tarif baru berlaku
    </label>}
    <details className="payroll-fold" open={editing && !!rate?.effectiveTo ? true : undefined}>
      <summary>Tanggal berakhir (opsional)</summary>
      <label>Tanggal terakhir tarif<input type="date" min={form.effectiveFrom} value={form.effectiveTo} disabled={busy} onChange={(event) => setForm({ ...form, effectiveTo: event.target.value })}/></label>
    </details>
    <div className="row-actions">
      <button className="primary-button" disabled={busy}>Simpan tarif</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Batal</button>
    </div>
  </form>;
}

function RateAmounts({ rate, meal }: { rate: Rate; meal: number }) {
  return <dl className="payroll-rate-amounts">
    <div><dt>Gaji pokok</dt><dd>{formatMoney(rate.monthlyBaseSalary)}</dd></div>
    <div><dt>Lembur / jam</dt><dd>{formatMoney(rate.overtimeHourlyRate)}</dd></div>
    <div><dt>Uang makan / hari</dt><dd>{formatMoney(meal)}</dd></div>
  </dl>;
}

function BulkMealRateForm({ today, busy, onSave, onCancel }: {
  today: string; busy: boolean; onSave: (dailyAmount: number, effectiveFrom: string) => Promise<void>; onCancel: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  return <form className="payroll-pane" onSubmit={async (event) => {
    event.preventDefault();
    if (busy || amount === "") return;
    try { await onSave(Number(amount), effectiveFrom); } catch {}
  }}>
    <div className="payroll-two">
      <label>Uang makan per hari (Rp)<RupiahInput disabled={busy} value={amount} onChange={setAmount}/></label>
      <label>Tanggal mulai berlaku<input required type="date" disabled={busy} value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)}/></label>
    </div>
    <p className="payroll-help">Berlaku untuk semua karyawan aktif di semua outlet, termasuk yang belum diatur gajinya. Tarif pribadi dengan tanggal mulai lebih baru tetap berlaku.</p>
    <div className="row-actions">
      <button className="primary-button" disabled={busy}>Terapkan ke semua</button>
      <button className="secondary-button" type="button" disabled={busy} onClick={onCancel}>Batal</button>
    </div>
  </form>;
}

export function PayrollAdminPanel({ today, initialPeriodId = "", onReviewWorkforce }: {
  today: string; initialPeriodId?: string; onReviewWorkforce: (scope: PayrollApprovalScope) => void;
}) {
  const currentMonth = today.slice(0, 7);
  const [section, setSection] = useState<PayrollSection>("period");
  const [periodForm, setPeriodForm] = useState(() => {
    const { from, to } = attendanceMonthBounds(currentMonth);
    return periodSelection("", from, to);
  });
  const [historyMonth, setHistoryMonth] = useState(currentMonth);
  const [overtimeMonth, setOvertimeMonth] = useState(currentMonth);
  const [overtimeHistory, setOvertimeHistory] = useState(false);
  const [overtimeReview, setOvertimeReview] = useState<PayrollApprovalScope | null>(null);
  const [lockReview, setLockReview] = useState<PayrollPendingRequests | null>(null);
  const [draftId, setDraftId] = useState(initialPeriodId);
  const [historyId, setHistoryId] = useState("");
  const [dialog, setDialog] = useState<ActiveDialog | null>(null);
  const deepLink = useRef(initialPeriodId);
  const month = section === "overtime" ? overtimeMonth : section === "history" ? historyMonth : periodForm.month;
  const bounds = attendanceMonthBounds(month);
  const validPeriodRange = !periodForm.custom || periodForm.dateFrom <= periodForm.dateTo;
  const range = section === "overtime" && overtimeReview
    ? { from: overtimeReview.dateFrom, to: overtimeReview.dateTo }
    : section === "period" && periodForm.custom && validPeriodRange
      ? { from: periodForm.dateFrom, to: periodForm.dateTo } : bounds;
  const selectedId = section === "period" ? draftId : section === "history" ? historyId : "";
  const query = `/api/operations/payroll?from=${range.from}&to=${range.to}${selectedId ? `&periodId=${encodeURIComponent(selectedId)}` : ""}${section === "settings" ? "&includeBulkMeals=1" : ""}`;
  const selection = `${section}:${query}`;
  const [loadedSelection, setLoadedSelection] = useState("");
  const [data, setData] = useState<AdminData>(emptyAdmin);
  const activeOutlets = useMemo(() => data.outlets.filter(({ status }) => status === "Aktif"), [data.outlets]);
  const outletNames = useMemo(() => new Map(data.outlets.map(({ id, name }) => [id, name])), [data.outlets]);
  const activeEmployees = useMemo(() => data.employees.filter(({ status }) => status === "Aktif"), [data.employees]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = loadedSelection === selection;
  const preview = ready && data.preview?.period.id === draftId ? data.preview : null;
  const loadSequence = useRef(0);
  const [rateSearch, setRateSearch] = useState("");
  const [bulkMealNotice, setBulkMealNotice] = useState("");
  const lockedPeriod = ready && section === "history" ? data.periods.find((period) => period.id === historyId && period.status === "locked") : undefined;
  const [monthlyEndForm, setMonthlyEndForm] = useState({ rateId: "", effectiveTo: today });
  const changeSection = (next: PayrollSection) => {
    if (next !== "overtime") setOvertimeReview(null);
    setSection(next);
    setError("");
  };
  const openDialog = (next: ActiveDialog) => { setError(""); setDialog(next); };
  const closeDialog = () => { setDialog(null); setError(""); setLockReview(null); };
  function showDraft(period: Period) {
    setPeriodForm(periodSelection(period.outletId, period.dateFrom, period.dateTo));
    setDraftId(period.id);
    setError("");
  }
  function updatePeriod(next: typeof periodForm) {
    deepLink.current = "";
    setPeriodForm({ ...next, month: next.dateFrom.slice(0, 7) });
    setDraftId("");
    setError("");
  }
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    try {
      const payload = await json(await fetch(query, { credentials: "include" })) as unknown as AdminData;
      if (sequence !== loadSequence.current) return;
      setData(payload);
      setLoadedSelection(selection);
      if (deepLink.current && payload.preview?.period.id === deepLink.current) {
        const { outletId, dateFrom, dateTo } = payload.preview.period;
        deepLink.current = "";
        setPeriodForm(periodSelection(outletId, dateFrom, dateTo));
      }
    } catch (reason) {
      if (sequence === loadSequence.current) setError(reason instanceof Error ? reason.message : "Data penggajian gagal dimuat.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [query, selection]);
  useEffect(() => { void load(); return () => { loadSequence.current++; }; }, [load]);

  async function mutate(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try { return await json(await fetch("/api/operations/payroll", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Perubahan payroll gagal disimpan."); throw reason; }
    finally { setBusy(false); }
  }
  async function reloadSelection() { await load(); }
  async function endMonthlyRate(event: FormEvent) {
    event.preventDefault();
    try { await mutate({ action: "end-monthly-rate", rateId: monthlyEndForm.rateId, effectiveTo: monthlyEndForm.effectiveTo }); setMonthlyEndForm({ rateId: "", effectiveTo: today }); await reloadSelection(); } catch {}
  }
  const matchesSelection = (row: Period) => row.outletId === periodForm.outletId && row.dateFrom === range.from && row.dateTo === range.to;
  const exactPeriod = ready && section === "period"
    ? data.periods.find((row) => row.status === "locked" && matchesSelection(row))
      ?? data.periods.find((row) => row.id === draftId && matchesSelection(row))
      ?? data.periods.find(matchesSelection)
    : undefined;
  const periodAction = exactPeriod?.status === "locked" ? "Lihat slip"
    : preview ? "Hitung ulang" : exactPeriod ? "Buka draf" : "Hitung gaji";
  function showHistory(period: Period) {
    setHistoryMonth(period.dateFrom.slice(0, 7));
    setHistoryId(period.id);
    changeSection("history");
  }
  async function submitPreview(event: FormEvent) {
    event.preventDefault();
    if (!ready || loading || !validPeriodRange) return;
    if (exactPeriod?.status === "locked") return showHistory(exactPeriod);
    if (exactPeriod) {
      if (exactPeriod.id === draftId) await reloadSelection();
      else showDraft(exactPeriod);
      return;
    }
    try {
      const payload = await mutate({ action: "create-preview", outletId: periodForm.outletId, dateFrom: range.from, dateTo: range.to });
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
  function reviewOvertime(period: Period, requestIds: string[]) {
    closeDialog();
    setOvertimeMonth(period.dateFrom.slice(0, 7));
    setOvertimeHistory(false);
    setOvertimeReview({ ...period, requestIds });
    changeSection("overtime");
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
  const openMonthlyRates = useMemo(() => data.rates.filter((rate) => rate.effectiveTo == null), [data.rates]);
  const rateTerm = rateSearch.trim().toLocaleLowerCase("id-ID");
  const filteredEmployees = rateTerm ? activeEmployees.filter(({ name, code }) =>
    name.toLocaleLowerCase("id-ID").includes(rateTerm) || code.toLocaleLowerCase("id-ID").includes(rateTerm)) : activeEmployees;
  const rateEmployee = dialog?.kind === "rate" ? activeEmployees.find(({ employeeId }) => employeeId === dialog.employeeId) : undefined;
  const rateDialog = dialog?.kind === "edit-rate" || dialog?.kind === "cancel-rate" ? dialog : null;
  const selectedRate = rateDialog && data.rates.find(({ id }) => id === rateDialog.rateId);
  const scheduledEmployee = selectedRate && activeEmployees.find(({ employeeId }) => employeeId === selectedRate.employeeId);
  const pending = busy || loading || !ready;
  const draftPeriods = ready && section === "period" ? data.periods.filter(({ id, status }) => status === "preview" && id !== draftId) : [];
  const lockedPeriods = ready && section === "history" ? data.periods.filter(({ status }) => status === "locked") : [];
  const reviewIds = useMemo(() => overtimeReview ? new Set(overtimeReview.requestIds) : null, [overtimeReview]);
  const visibleOvertime = ready ? data.overtime.filter(({ id, status }) =>
    (!reviewIds || reviewIds.has(id)) && (overtimeHistory ? status !== "pending" : status === "pending")) : [];
  const currentOvertime = dialog?.kind === "overtime" ? data.overtime.find(({ id }) => id === dialog.id) : undefined;
  const selectedSlips = section === "period" ? preview?.slips : lockedPeriod && data.slips.filter(({ periodId }) => periodId === lockedPeriod.id);
  const selectedSlip = dialog?.kind === "slip" || dialog?.kind === "addition" || dialog?.kind === "correction"
    ? selectedSlips?.find(({ employeeId }) => employeeId === dialog.employeeId) : undefined;
  function showSlip(employeeId: string, kind: "slip" | "addition") { openDialog({ kind, employeeId }); }
  const shownMonth = section === "period" ? periodForm.month : section === "history" ? historyMonth : section === "overtime" ? overtimeMonth : currentMonth;
  const headingRange = section === "period" && periodForm.custom ? periodForm
    : section === "overtime" ? overtimeReview
      : section === "history" ? lockedPeriod : null;

  return <section className="payroll-panel" aria-label="Lembur dan penggajian">
    <header className="admin-page-heading payroll-page-heading">
      <h1>Lembur &amp; payroll</h1>
      <p>{payrollSections.find(([id]) => id === section)?.[1]} · {headingRange
        ? formatDisplayDateRange(headingRange.dateFrom, headingRange.dateTo)
        : payrollMonthLabel.format(new Date(`${shownMonth}-01T00:00:00Z`))}</p>
    </header>
      <div className="workflow-switch" role="group" aria-label="Bagian penggajian">
        {payrollSections.filter(([id]) => id !== "settings" || data.canEditDeductions).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={section === id} disabled={busy} onClick={() => changeSection(id)}>{label}</button>
        ))}
      </div>
      {error && !dialog && <p className="form-error" role="alert">{error}</p>}
      {loading && !ready && <p className="payroll-state" role="status">Memuat penggajian…</p>}
      {section === "period" && <AdminOverview title={periodForm.custom ? "Rentang perhitungan" : "Hitung periode"}><form className="payroll-period-create" onSubmit={submitPreview}>
        <label>Outlet<select required value={periodForm.outletId} disabled={busy} onChange={(event) => updatePeriod({ ...periodForm, outletId: event.target.value })}>
          <option value="">Pilih outlet</option>
          {activeOutlets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        {periodForm.custom ? <div className="payroll-two">
          <label>Dari<input required type="date" max={periodForm.dateTo} value={periodForm.dateFrom} disabled={busy} onChange={(event) => { if (event.target.value) updatePeriod({ ...periodForm, dateFrom: event.target.value }); }}/></label>
          <label>Sampai<input required type="date" min={periodForm.dateFrom} value={periodForm.dateTo} disabled={busy} onChange={(event) => { if (event.target.value) updatePeriod({ ...periodForm, dateTo: event.target.value }); }}/></label>
        </div> : <MonthPicker label="Bulan gaji" month={periodForm.month} disabled={busy} onChange={(month) => {
          const { from, to } = attendanceMonthBounds(month);
          updatePeriod(periodSelection(periodForm.outletId, from, to));
        }}/>}
        <button className="primary-button" disabled={pending || !validPeriodRange || (!exactPeriod && !activeOutlets.some(({ id }) => id === periodForm.outletId))}>{periodAction}</button>
        <div className="payroll-range-choice">
          {!periodForm.custom && <span>{formatDisplayDateRange(bounds.from, bounds.to)}</span>}
          <button type="button" className="ghost-button" disabled={busy} onClick={() => {
            if (periodForm.custom) updatePeriod(periodSelection(periodForm.outletId, bounds.from, bounds.to));
            else updatePeriod({ ...periodForm, custom: true });
          }}>{periodForm.custom ? "Gunakan sebulan penuh" : "Pilih rentang khusus"}</button>
        </div>
      </form></AdminOverview>}

    {section === "period" && <>
      {preview && <PreviewResults preview={preview} busy={pending} canEdit={data.canEditDeductions}
        onSettings={() => changeSection("settings")} onOpenSlip={showSlip}
        onLock={() => openDialog({ kind: "lock" })} onRemoveUnassigned={(additionId) => {
          void saveAndReload({ action: "delete-earning", periodId: preview.period.id, additionId }).catch(() => {});
        }}/>}
      {draftPeriods.length > 0 && <details className="payroll-card payroll-fold">
        <summary>Draf tersimpan ({draftPeriods.length})</summary>
        <div className="payroll-list">{draftPeriods.map((period) => <div className="payroll-line" key={period.id}>
          <div><strong>{period.outletName}</strong><small>{formatDisplayDateRange(period.dateFrom, period.dateTo)}</small></div>
          <button type="button" className="secondary-button" disabled={pending} onClick={() => showDraft(period)}>Lanjutkan</button>
        </div>)}</div>
      </details>}
    </>}

    {section === "history" && <section className="payroll-card">
      {lockedPeriod ? <>
        <div className="payroll-heading">
          <div><h4>Slip gaji · {lockedPeriod.outletName}</h4><p>{formatDisplayDateRange(lockedPeriod.dateFrom, lockedPeriod.dateTo)}</p></div>
          <div className="row-actions">
            <button type="button" className="secondary-button" onClick={() => { setHistoryId(""); setError(""); }}>Kembali ke daftar</button>
            <a className="payroll-link-button" href={`/api/operations/payroll/export?periodId=${encodeURIComponent(lockedPeriod.id)}`}>Unduh CSV</a>
          </div>
        </div>
        <PayrollSlipList slips={selectedSlips ?? []} onOpen={showSlip}/>
        <PayrollTotal amount={lockedPeriod.finalNetAmount}/>
      </> : <>
        <MonthPicker label="Bulan riwayat" month={historyMonth} onChange={(month) => { setHistoryMonth(month); setHistoryId(""); setError(""); }}/>
        {lockedPeriods.length > 0 && <div className="payroll-list">{lockedPeriods.map((period) => <div className="payroll-line" key={period.id}>
          <div><strong>{period.outletName}</strong><small>{formatDisplayDateRange(period.dateFrom, period.dateTo)} · {period.employeeCount} karyawan</small></div>
          <strong>{formatMoney(period.finalNetAmount)}</strong>
          <button type="button" className="secondary-button" onClick={() => { setHistoryId(period.id); setError(""); }}>Lihat slip</button>
        </div>)}</div>}
        {ready && !lockedPeriods.length && <p className="empty-state">Belum ada periode terkunci pada bulan ini.</p>}
      </>}
    </section>}

    {section === "overtime" && <section className="payroll-card">
      <div className="payroll-heading">
        <div className="workflow-switch" role="group" aria-label="Status pengajuan lembur">
          <button type="button" aria-pressed={!overtimeHistory} onClick={() => setOvertimeHistory(false)}>Menunggu</button>
          <button type="button" aria-pressed={overtimeHistory} onClick={() => setOvertimeHistory(true)}>Riwayat</button>
        </div>
        {!overtimeReview && <MonthPicker label="Bulan lembur" month={overtimeMonth} onChange={(month) => { setOvertimeMonth(month); setError(""); }}/>}
      </div>
      {overtimeReview && <div className="payroll-line">
        <div><strong>Payroll · {overtimeReview.outletName}</strong><small>{formatDisplayDateRange(overtimeReview.dateFrom, overtimeReview.dateTo)}</small></div>
        <div className="row-actions">
          <button type="button" className="secondary-button" onClick={() => changeSection("period")}>Kembali ke penggajian</button>
          <button type="button" className="secondary-button" onClick={() => setOvertimeReview(null)}>Lihat lembur per bulan</button>
        </div>
      </div>}
      {visibleOvertime.length > 0 && <div className="payroll-list">{visibleOvertime.map((item) => <div className="payroll-line" key={item.id}>
        <div><strong>{item.employeeName}</strong><small>{outletNames.get(item.outletId) ?? item.outletId} · {formatDisplayDate(item.workDate)} · {item.requestedStart}–{item.requestedEnd}</small></div>
        <span className={`payroll-chip ${item.status === "approved" ? "good" : item.status === "pending" ? "warning" : ""}`}>{overtimeStatus[item.status]}</span>
        <button type="button" className="secondary-button" onClick={() => openDialog({ kind: "overtime", id: item.id })}>{item.status === "pending" ? "Tinjau" : "Rincian"}</button>
      </div>)}</div>}
      {ready && !visibleOvertime.length && <p className="empty-state">{overtimeReview
        ? overtimeHistory ? "Belum ada riwayat untuk pengajuan ini." : "Tidak ada lagi lembur yang menahan payroll dari daftar ini."
        : overtimeHistory ? "Belum ada riwayat lembur bulan ini." : "Tidak ada pengajuan menunggu bulan ini."}</p>}
    </section>}

    {section === "settings" && ready && data.canEditDeductions && <>
      <section className="payroll-card" aria-label="Tarif karyawan">
        <div className="payroll-heading">
          <h4>Tarif karyawan</h4>
          <button type="button" className="primary-button" disabled={pending || !activeEmployees.length}
            onClick={() => { setBulkMealNotice(""); openDialog({ kind: "bulk-meal" }); }}>Atur uang makan massal</button>
        </div>
        {bulkMealNotice && <p className="payroll-help" role="status">{bulkMealNotice}</p>}
        <label className="payroll-rate-search">Cari karyawan<input type="search" placeholder="Nama atau kode karyawan" value={rateSearch} onChange={(event) => setRateSearch(event.target.value)}/></label>
        {filteredEmployees.length > 0 ? <ul className="payroll-list">
            {filteredEmployees.map(({ employeeId, name, code, outletId }) => {
              const current = currentRate.get(employeeId);
              const upcoming = scheduledRates.get(employeeId);
              const meals = bulkMealsByEmployee.get(employeeId);
              const date = outletToday.get(current?.payrollOutletId ?? outletId) ?? today;
              const bulk = meals?.find((entry) => entry.effectiveFrom <= date);
              const nextBulk = meals?.findLast((entry) => entry.effectiveFrom > date);
              const action = current || upcoming?.length ? "Atur tarif baru" : "Atur tarif";
              return <li className="payroll-rate" key={employeeId}>
                <div className="payroll-rate-identity">
                  <div><strong>{name}</strong><small>{code}</small></div>
                  {!current && <span className="payroll-chip warning">{upcoming?.length ? "Belum berlaku" : "Belum diatur"}</span>}
                  {!current && bulk && <small>Uang makan massal · {formatMoney(bulk.dailyAmount)} / hari</small>}
                  {nextBulk && <small>Uang makan massal {formatMoney(nextBulk.dailyAmount)} mulai {formatDisplayDate(nextBulk.effectiveFrom)}</small>}
                </div>
                {current && <>
                  <RateAmounts rate={current} meal={effectiveMealAmount(current, bulk)}/>
                  <details className="payroll-fold payroll-rate-dates">
                    <summary>Tanggal berlaku</summary>
                    <p>{current.effectiveTo ? formatDisplayDateRange(current.effectiveFrom, current.effectiveTo) : `${formatDisplayDate(current.effectiveFrom)} – seterusnya`}</p>
                  </details>
                </>}
                <div className="payroll-rate-action"><button type="button" className="secondary-button" disabled={pending}
                  aria-label={`${action} ${name} (${code})`} onClick={() => openDialog({ kind: "rate", employeeId })}>{action}</button></div>
                {upcoming?.map((rate, index) => <div className="payroll-rate-upcoming" key={rate.id}>
                  <div><strong>{index === 0 ? "Tarif berikutnya" : "Tarif terjadwal"}</strong>
                    <small>{rate.effectiveTo ? formatDisplayDateRange(rate.effectiveFrom, rate.effectiveTo) : `Mulai ${formatDisplayDate(rate.effectiveFrom)}`}</small></div>
                  <RateAmounts rate={rate} meal={effectiveMealAmount(rate, meals?.find((entry) => entry.effectiveFrom <= rate.effectiveFrom))}/>
                  <div className="row-actions payroll-rate-upcoming-actions">
                    <button type="button" className="secondary-button" disabled={pending}
                      onClick={() => openDialog({ kind: "edit-rate", rateId: rate.id })}>Edit tarif</button>
                    <button type="button" className="secondary-button danger" disabled={pending}
                      onClick={() => openDialog({ kind: "cancel-rate", rateId: rate.id })}>Batalkan jadwal</button>
                  </div>
                </div>)}
              </li>;
            })}
        </ul> : !loading && <p className="empty-state">{activeEmployees.length ? "Karyawan tidak ditemukan." : "Belum ada karyawan aktif."}</p>}
      </section>
      {openMonthlyRates.length > 0 && <details className="payroll-card payroll-fold">
        <summary>Akhiri tarif bulanan</summary>
        <form className="payroll-pane" onSubmit={endMonthlyRate}>
          <div className="payroll-two"><label>Tarif bulanan terbuka<select required disabled={pending} value={monthlyEndForm.rateId} onChange={(event) => setMonthlyEndForm({ ...monthlyEndForm, rateId: event.target.value })}>
            <option value="">Pilih tarif</option>
            {openMonthlyRates.map((rate) => { const employee = data.employees.find((entry) => entry.employeeId === rate.employeeId); return <option key={rate.id} value={rate.id}>{employee ? `${employee.code} — ${employee.name}` : rate.employeeId} · mulai {rate.effectiveFrom} · {formatMoney(rate.monthlyBaseSalary)}</option>; })}
          </select></label><label>Tanggal terakhir dibayar<input required type="date" disabled={pending} value={monthlyEndForm.effectiveTo} onChange={(event) => setMonthlyEndForm({ ...monthlyEndForm, effectiveTo: event.target.value })}/></label></div>
          <button className="primary-button" disabled={pending}>Akhiri tarif</button>
        </form>
      </details>}
      <DeductionPolicyCard outlets={activeOutlets} policies={data.deductionPolicies} today={today} busy={pending} onSave={async (policy) => { await mutate({ action: "save-deduction-policy", ...policy }); await reloadSelection(); }}/>
    </>}
    {dialog?.kind === "bulk-meal" && data.canEditDeductions && <PayrollDialog title="Atur uang makan massal" busy={pending} error={error} onClose={closeDialog}
      context={`${activeEmployees.length} karyawan aktif · semua outlet`}>
      <BulkMealRateForm today={today} busy={pending} onCancel={closeDialog} onSave={async (dailyAmount, effectiveFrom) => {
        const result = await mutate({ action: "set-bulk-meal-rate", dailyAmount, effectiveFrom });
        setBulkMealNotice(`${formatMoney(dailyAmount)} per hari mulai ${formatDisplayDate(effectiveFrom)} · ${result.employeeCount} karyawan aktif.`);
        await reloadSelection();
        setDialog(null);
      }}/>
    </PayrollDialog>}
    {rateEmployee && data.canEditDeductions && <PayrollDialog title="Atur tarif baru" busy={pending} error={error} onClose={closeDialog}
      context={`${rateEmployee.name} · ${rateEmployee.code}`}>
      <EmployeeRateForm key={rateEmployee.employeeId}
        rate={scheduledRates.get(rateEmployee.employeeId)?.at(-1) ?? currentRate.get(rateEmployee.employeeId)}
        meals={bulkMealsByEmployee.get(rateEmployee.employeeId)}
        today={today} busy={pending} onCancel={closeDialog} onSave={async (fields) => {
          await saveAndReload({ ...fields, action: "create-rate", employeeId: rateEmployee.employeeId });
          setDialog(null);
        }}/>
    </PayrollDialog>}
    {rateDialog && selectedRate && scheduledEmployee && data.canEditDeductions && <PayrollDialog
      title={rateDialog.kind === "edit-rate" ? "Edit tarif terjadwal" : "Batalkan jadwal tarif?"} busy={pending} error={error} onClose={closeDialog}
      context={`${scheduledEmployee.name} · ${scheduledEmployee.code}`}>
      {rateDialog.kind === "edit-rate" ? <EmployeeRateForm key={selectedRate.id} rate={selectedRate} editing
        today={outletToday.get(selectedRate.payrollOutletId) ?? today} busy={pending} onCancel={closeDialog} onSave={async (fields) => {
          await saveAndReload({ ...fields, action: "edit-scheduled-rate", rateId: selectedRate.id });
          closeDialog();
        }}/> : <>
        <p>{selectedRate.effectiveTo ? formatDisplayDateRange(selectedRate.effectiveFrom, selectedRate.effectiveTo)
          : `Mulai ${formatDisplayDate(selectedRate.effectiveFrom)}`}</p>
        <RateAmounts rate={selectedRate} meal={effectiveMealAmount(selectedRate, bulkMealsByEmployee.get(selectedRate.employeeId)?.find((entry) => entry.effectiveFrom <= selectedRate.effectiveFrom))}/>
        <p>Tarif sebelumnya tidak diperpanjang. Jika karyawan tetap digaji pada tanggal ini, atur tarif pengganti.</p>
        <div className="row-actions">
          <button type="button" className="secondary-button danger" disabled={pending} onClick={async () => {
            try {
              await saveAndReload({ action: "cancel-scheduled-rate", rateId: selectedRate.id });
              closeDialog();
            } catch {}
          }}>Ya, batalkan jadwal</button>
          <button type="button" className="secondary-button" disabled={pending} onClick={closeDialog}>Kembali</button>
        </div>
      </>}
    </PayrollDialog>}
    {dialog?.kind === "lock" && preview && <PayrollDialog title="Kunci periode?" busy={pending} error={error} onClose={closeDialog}
      context={`${preview.period.outletName} · ${formatDisplayDateRange(preview.period.dateFrom, preview.period.dateTo)}`}>
      <p>Setelah dikunci, slip tidak bisa dihitung ulang. Jika ada koreksi, buka slip terkait di Riwayat gaji.</p>
      {lockReview && <div className="row-actions">
        {lockReview.pendingOvertime > 0 && <button type="button" className="secondary-button" disabled={pending}
          onClick={() => reviewOvertime(preview.period, lockReview.overtimeIds)}>Tinjau pengajuan lembur ({lockReview.pendingOvertime})</button>}
        {lockReview.pendingWorkforce > 0 && <button type="button" className="secondary-button" disabled={pending}
          onClick={() => onReviewWorkforce({ ...preview.period, requestIds: lockReview.workforceIds })}>Tinjau cuti dan pengajuan lain ({lockReview.pendingWorkforce})</button>}
      </div>}
      <div className="row-actions">
        <button type="button" className="secondary-button" disabled={pending} onClick={closeDialog}>Batal</button>
        <button type="button" className="primary-button" disabled={pending} onClick={() => void lockPeriod(preview.period)}>Ya, kunci periode</button>
      </div>
    </PayrollDialog>}
    {currentOvertime && <PayrollDialog title={currentOvertime.status === "pending" ? "Tinjau lembur" : "Rincian lembur"}
      busy={pending} error={error} onClose={closeDialog}
      context={`${currentOvertime.employeeName} · ${outletNames.get(currentOvertime.outletId) ?? currentOvertime.outletId} · ${formatDisplayDate(currentOvertime.workDate)}`}>
      <OvertimeDetails item={currentOvertime} busy={pending} onDecide={async (fields) => {
        await mutate({ action: "decide-overtime", overtimeId: currentOvertime.id, ...fields });
        closeDialog();
        await reloadSelection();
      }}/>
    </PayrollDialog>}
    {selectedSlip && dialog && "employeeId" in dialog && <PayrollDialog
      title={dialog.kind === "addition" ? "Tambahan gaji" : dialog.kind === "correction" ? "Koreksi slip" : "Rincian gaji"}
      busy={pending} error={error} onClose={closeDialog}
      context={`${selectedSlip.snapshot.employee.name} · ${selectedSlip.snapshot.employee.code}`}>
      {dialog.kind === "correction" && lockedPeriod && data.canEditDeductions
        ? <PayrollCorrection busy={pending} onBack={() => showSlip(selectedSlip.employeeId, "slip")} onSave={async (fields) => {
          await saveAndReload({ action: "add-adjustment", slipId: selectedSlip.id, ...fields });
          setDialog({ kind: "slip", employeeId: selectedSlip.employeeId });
        }}/>
        : <EmployeeSlipDetails slip={selectedSlip} busy={pending} openAdditions={dialog.kind === "addition"}
          onAddition={preview && data.canEditDeductions ? (fields) => saveAndReload({ ...fields, periodId: preview.period.id }) : undefined}
          onOpenCorrection={lockedPeriod && data.canEditDeductions ? () => openDialog({ kind: "correction", employeeId: selectedSlip.employeeId }) : undefined}/>}
    </PayrollDialog>}
  </section>;
}

async function mobileFetch(url: string, init?: RequestInit) {
  let response = await fetch(url, { ...init, credentials: "include" });
  if (response.status === 401) {
    const refreshed = await fetch("/api/v1/mobile/auth/refresh", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (refreshed.ok) response = await fetch(url, { ...init, credentials: "include" });
  }
  return response;
}

export function PayrollEmployeePanel() {
  const [data, setData] = useState<EmployeeData>({ slips: [], overtime: [], breaks: [], openBreak: null }); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [form, setForm] = useState({ workDate: today, start: "", end: "", reason: "" });
  const load = useCallback(() => mobileFetch(`/api/v1/mobile/payroll?from=${monthStart}&to=${today}`).then(json).then((payload) => { setData(payload as unknown as EmployeeData); setError(""); }).catch((reason) => { setError(reason instanceof Error ? reason.message : "Data payroll gagal dimuat."); }).finally(() => setLoading(false)), []);
  useEffect(() => { void load(); }, [load]);
  async function action(body: Record<string, unknown>) { setBusy(true); setError(""); try { await json(await mobileFetch("/api/v1/mobile/payroll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })); await load(); return true; } catch (reason) { setError(reason instanceof Error ? reason.message : "Aksi gagal."); return false; } finally { setBusy(false); } }
  async function requestOvertime(event: FormEvent) { event.preventDefault(); if (await action({ action: "request-overtime", ...form })) setForm({ workDate: today, start: "", end: "", reason: "" }); }
  return <section className="payroll-panel payroll-employee" aria-labelledby="payroll-employee-title"><div className="section-toolbar"><h2 className="section-heading" id="payroll-employee-title">Gaji dan lembur</h2><button type="button" className="secondary-button payroll-icon-button" onClick={() => void load()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div>{error && <p className="form-error" role="alert">{error}</p>}{loading && <p className="payroll-state" role="status">Memuat gaji dan lembur…</p>}
    <details className="employee-disclosure employee-disclosure--action">
      <summary><strong>Ajukan lembur</strong><UiIcon name="chevron-down" size={16}/></summary>
      <form className="payroll-pane" onSubmit={requestOvertime}>
        <div className="payroll-employee-overtime-fields">
          <label>Tanggal kerja<input required type="date" value={form.workDate} onChange={(event) => setForm({ ...form, workDate: event.target.value })}/></label>
          <label>Mulai<input required type="time" value={form.start} onChange={(event) => setForm({ ...form, start: event.target.value })}/></label>
          <label>Selesai<input required type="time" value={form.end} onChange={(event) => setForm({ ...form, end: event.target.value })}/></label>
        </div>
        <label>Alasan<textarea required minLength={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })}/></label>
        <button className="primary-button" disabled={busy}>Kirim pengajuan</button>
      </form>
    </details>
    <dl className="employee-summary">
      <div><dt>Lembur menunggu</dt><dd>{data.overtime.filter((item) => item.status === "pending").length}</dd></div>
      <div><dt>Slip gaji</dt><dd>{data.slips.length}</dd></div>
    </dl>
    {data.slips.length > 0 && <a className="payroll-link-button" href="#slip-gaji-karyawan">Lihat slip</a>}
    <section className="payroll-card"><div className="payroll-heading"><div><h4>Istirahat</h4>{data.openBreak && <p>Mulai {new Date(data.openBreak.startedAt).toLocaleTimeString("id-ID")} · {data.openBreak.workDate}</p>}</div><button type="button" className={data.openBreak ? "danger-button" : "primary-button"} disabled={busy} onClick={() => void action({ action: data.openBreak ? "end-break" : "start-break" })}>{data.openBreak ? "Akhiri istirahat" : "Mulai istirahat"}</button></div>{data.openBreak
      ? <p className="payroll-warning">Akhiri istirahat sebelum absen pulang.</p>
      : <details className="payroll-help"><summary>Jam istirahat</summary><p>Durasi istirahat tidak dihitung sebagai jam dibayar.</p></details>}
    </section>
    <section className="payroll-card"><h4>Riwayat lembur</h4>{!data.overtime.length ? <p className="payroll-state">Belum ada pengajuan.</p> : data.overtime.map((item) => <article className="payroll-mobile-row" key={item.id}><div><strong>{item.workDate} · {item.requestedStart}–{item.requestedEnd}</strong><p>{item.reason}</p><small>{overtimeStatus[item.status]}{item.status === "approved" && ` · disetujui ${hours(item.approvedMinutes)} · aktual ${hours(item.actualMinutes)} · dibayar ${hours(item.payableMinutes)}`}</small></div>{item.status === "pending" && <button type="button" className="danger-button" disabled={busy} onClick={() => void action({ action: "cancel-overtime", overtimeId: item.id })}>Batalkan</button>}</article>)}</section>
    <section className="payroll-card" aria-labelledby="slip-gaji-karyawan">
      <h4 id="slip-gaji-karyawan" tabIndex={-1}>Slip payroll terkunci</h4>
      {!data.slips.length ? <p className="payroll-state">Belum ada slip terkunci.</p> : data.slips.map((slip) => (
        <article className="payroll-slip-card" key={slip.id}>
          <div className="payroll-heading">
            <div>
              <strong>{slip.snapshot.employee.name}</strong>
              <p>Neto akhir {formatMoney(slip.finalNetAmount, slip.snapshot.currency)}</p>
            </div>
            <a className="payroll-link-button" target="_blank" rel="noreferrer" href={`/api/v1/mobile/payroll/slips/${encodeURIComponent(slip.id)}/print`}>Cetak slip</a>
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
          {Boolean(slip.snapshot.additions?.length) && <details><summary>Rincian tambahan gaji</summary>
            {slip.snapshot.additions?.map((entry) => <p key={entry.id}>{entry.label} · {formatMoney(entry.amount, slip.snapshot.currency)}</p>)}
          </details>}
          <details>
            <summary>Rincian hari dan penyesuaian</summary>
            {slip.snapshot.items.map((item) => <p key={item.workDate}><strong>{item.workDate}</strong> · reguler aktual/dibayar {hours(item.actualRegularMinutes)}/{hours(item.payableRegularMinutes)} · lembur disetujui/aktual/dibayar {hours(item.approvedOvertimeMinutes)}/{hours(item.actualOvertimeMinutes)}/{hours(item.payableOvertimeMinutes)}{item.mealAllowanceAmount ? ` · uang makan ${formatMoney(item.mealAllowanceAmount, slip.snapshot.currency)}` : ""}{item.absenceKind ? ` · ${item.absenceKind} ${item.absencePaid ? "dibayar" : "tidak dibayar"}` : ""}</p>)}
            {slip.adjustments.map((entry) => <p key={entry.id}>{entry.reason}: {formatMoney(entry.amount, slip.snapshot.currency)}</p>)}
          </details>
        </article>
      ))}
    </section>
  </section>;
}
