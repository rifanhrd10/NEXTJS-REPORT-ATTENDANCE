"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OvertimeEntry, PayrollPreview as Preview, PayrollSlip as Slip } from "../../db/payroll-store";
import { UiIcon } from "../ui-icon";
import { AdminOverview } from "./admin-overview";
import { deductionRules, type AttendanceDeductionPolicy, type DeductionRates } from "./attendance-deductions";
import { formatDisplayDate, formatDisplayDateRange } from "./time";
import "./payroll-panel.css";

type Employee = { employeeId: string; code: string; name: string; outletId: string; position: string; status: string };
type Outlet = { id: string; name: string; status?: string };
type Rate = { id: string; employeeId: string; monthlyBaseSalary: number; payrollOutletId: string; overtimeHourlyRate: number; effectiveFrom: string; effectiveTo: string | null; createdAt: string };
type Overtime = Pick<OvertimeEntry, "id" | "employeeName" | "workDate" | "requestedStart" | "requestedEnd" | "reason" | "status" | "approvedMinutes" | "actualMinutes" | "payableMinutes">;
type Period = { id: string; outletId: string; outletName: string; dateFrom: string; dateTo: string; status: "preview" | "locked"; employeeCount: number; regularAmount: number; overtimeAmount: number; deductionsAmount: number; originalNetAmount: number; adjustmentTotal: number; finalNetAmount: number };
type AdminData = { employees: Employee[]; outlets: Outlet[]; rates: Rate[]; overtime: Overtime[]; periods: Period[]; slips: Slip[]; deductionPolicies: AttendanceDeductionPolicy[]; canEditDeductions: boolean };
type EmployeeData = { slips: Slip[]; overtime: Overtime[]; breaks: Array<{ id: string; workDate: string; startedAt: string; endedAt: string | null }>; openBreak: { id: string; workDate: string; startedAt: string } | null };

const today = new Date().toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 7)}-01`;
const emptyAdmin: AdminData = { employees: [], outlets: [], rates: [], overtime: [], periods: [], slips: [], deductionPolicies: [], canEditDeductions: false };
const overtimeStatus: Record<Overtime["status"], string> = {
  pending: "Menunggu", approved: "Disetujui", rejected: "Ditolak", cancelled: "Dibatalkan",
};
const hoursFormatter = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatMoney(value: number, currency = "IDR") {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}
function formatSignedMoney(value: number, currency = "IDR") {
  if (value === 0) return formatMoney(value, currency);
  return `${value > 0 ? "+" : "−"}${formatMoney(Math.abs(value), currency)}`;
}
function hours(minutes: number) { return `${hoursFormatter.format(minutes / 60)} jam`; }
function overtimeHours(approvedMinutes: number, actualMinutes: number, payableMinutes: number) {
  return `${hoursFormatter.format(approvedMinutes / 60)} / ${hoursFormatter.format(actualMinutes / 60)} / ${hoursFormatter.format(payableMinutes / 60)}`;
}
function OvertimeHoursHeader() {
  return <th className="table-number">Lembur (jam)<small>Disetujui / aktual / dibayar</small></th>;
}
async function json(response: Response) {
  const payload = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(String(payload.error ?? "Permintaan gagal."));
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
  return <section className="payroll-card" aria-labelledby="attendance-deduction-title">
    <h4 id="attendance-deduction-title">Potongan presensi</h4>
    {outletId ? <>
      <label>Outlet<select value={outletId} onChange={(event) => setOutlet(event.target.value)} disabled={busy}>
        {outlets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <DeductionPolicyForm key={outletId} outletId={outletId} policies={policies.filter((policy) => policy.outletId === outletId)} today={today} busy={busy} onSave={onSave}/>
      <details className="payroll-help">
        <summary>Cara hitung potongan</summary>
        <p>Potongan dihitung dari gaji bulanan karyawan. Isi 0% jika jenis potongan tidak berlaku.</p>
      </details>
    </> : <p className="payroll-state">Belum ada outlet aktif.</p>}
  </section>;
}

export function PayrollAdminPanel({ today, initialPeriodId = "" }: { today: string; initialPeriodId?: string }) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const [section, setSection] = useState<"period" | "overtime" | "settings">("period");
  const [periodRange, setPeriodRange] = useState({ from: monthStart, to: today });
  const [overtimeRange, setOvertimeRange] = useState({ from: monthStart, to: today });
  const { from, to } = section === "overtime" ? overtimeRange : periodRange;
  const setRange = section === "overtime" ? setOvertimeRange : setPeriodRange;
  const [data, setData] = useState<AdminData>(emptyAdmin);
  const activeOutlets = useMemo(() => data.outlets.filter(({ status }) => status === "Aktif"), [data.outlets]);
  const activeEmployees = useMemo(() => data.employees.filter(({ status }) => status === "Aktif"), [data.employees]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState(initialPeriodId);
  const [preview, setPreview] = useState<Preview | null>(null);
  const lockDialog = useRef<HTMLDialogElement>(null);
  const loadSequence = useRef(0);
  const [rateForm, setRateForm] = useState({ employeeId: "", monthlyBaseSalary: "1800000", overtimeHourlyRate: "", effectiveFrom: today, effectiveTo: "", replaceOpenRate: false });
  const [periodForm, setPeriodForm] = useState({ outletId: "", dateFrom: monthStart, dateTo: today });
  const [monthlyEndForm, setMonthlyEndForm] = useState({ rateId: "", effectiveTo: today });
  const [decision, setDecision] = useState({ overtimeId: "", approvedStart: "", approvedEnd: "", reason: "" });
  const [adjustment, setAdjustment] = useState({ slipId: "", amount: "", reason: "" });

  const load = useCallback(async (periodId?: string) => {
    const sequence = ++loadSequence.current;
    const requestedPeriod = periodId ?? selectedPeriod;
    setLoading(true);
    try {
      const payload = await json(await fetch(`/api/operations/payroll?from=${from}&to=${to}${requestedPeriod ? `&periodId=${encodeURIComponent(requestedPeriod)}` : ""}`, { credentials: "include" }));
      if (sequence !== loadSequence.current) return;
      setData(payload as unknown as AdminData);
      setPreview(requestedPeriod ? (payload.preview as Preview | undefined) ?? null : null);
      setError("");
    } catch (reason) {
      if (sequence === loadSequence.current) setError(reason instanceof Error ? reason.message : "Data payroll gagal dimuat.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [from, to, selectedPeriod]);
  useEffect(() => { void load(selectedPeriod); }, [load, selectedPeriod]);

  async function mutate(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try { return await json(await fetch("/api/operations/payroll", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Perubahan payroll gagal disimpan."); throw reason; }
    finally { setBusy(false); }
  }
  async function reloadSelection() { await load(selectedPeriod || undefined); }
  async function submitRate(event: FormEvent) {
    event.preventDefault();
    try {
      await mutate({ action: "create-rate", employeeId: rateForm.employeeId, monthlyBaseSalary: Number(rateForm.monthlyBaseSalary), overtimeHourlyRate: Number(rateForm.overtimeHourlyRate), effectiveFrom: rateForm.effectiveFrom, ...(rateForm.effectiveTo ? { effectiveTo: rateForm.effectiveTo } : {}), ...(rateForm.replaceOpenRate ? { replaceOpenRate: true } : {}) });
      setRateForm((value) => ({ ...value, monthlyBaseSalary: "1800000", overtimeHourlyRate: "", replaceOpenRate: false }));
      await reloadSelection();
    } catch {}
  }
  async function endMonthlyRate(event: FormEvent) {
    event.preventDefault();
    try { await mutate({ action: "end-monthly-rate", rateId: monthlyEndForm.rateId, effectiveTo: monthlyEndForm.effectiveTo }); setMonthlyEndForm({ rateId: "", effectiveTo: today }); await reloadSelection(); } catch {}
  }
  async function submitPreview(event: FormEvent) {
    event.preventDefault();
    try { const payload = await mutate({ action: "create-preview", ...periodForm }); const next = payload.preview as Preview; setSelectedPeriod(next.period.id); setPreview(next); await load(next.period.id); } catch {}
  }
  async function refreshPreview(periodId: string) {
    try { const payload = await mutate({ action: "refresh-preview", periodId }); setPreview(payload.preview as Preview); setSelectedPeriod(periodId); } catch {}
  }
  async function lockPeriod(periodId: string) {
    try { await mutate({ action: "lock", periodId }); setPreview(null); await load(periodId); } catch {}
  }
  async function decide(decisionValue: "approved" | "rejected") {
    try { await mutate({ action: "decide-overtime", overtimeId: decision.overtimeId, decision: decisionValue, approvedStart: decision.approvedStart, approvedEnd: decision.approvedEnd, reason: decision.reason }); setDecision({ overtimeId: "", approvedStart: "", approvedEnd: "", reason: "" }); await reloadSelection(); } catch {}
  }
  async function submitAdjustment(event: FormEvent) {
    event.preventDefault();
    try { await mutate({ action: "add-adjustment", slipId: adjustment.slipId, amount: Number(adjustment.amount), reason: adjustment.reason }); setAdjustment({ slipId: "", amount: "", reason: "" }); await reloadSelection(); } catch {}
  }

  const configuredEmployeeCount = useMemo(() => {
    const employeeIds = new Set(data.rates.map((rate) => rate.employeeId));
    return activeEmployees.filter(({ employeeId }) => employeeIds.has(employeeId)).length;
  }, [activeEmployees, data.rates]);
  const currentRate = useMemo(() => data.rates.reduce((rates, rate) => {
    if (rate.effectiveFrom > today || (rate.effectiveTo != null && rate.effectiveTo < today)) return rates;
    const current = rates.get(rate.employeeId);
    if (!current || current.effectiveFrom < rate.effectiveFrom) rates.set(rate.employeeId, rate);
    return rates;
  }, new Map<string, Rate>()), [data.rates, today]);
  const nextRate = useMemo(() => data.rates.reduce((rates, rate) => {
    if (rate.effectiveFrom <= today) return rates;
    const next = rates.get(rate.employeeId);
    if (!next || next.effectiveFrom > rate.effectiveFrom) rates.set(rate.employeeId, rate);
    return rates;
  }, new Map<string, Rate>()), [data.rates, today]);
  const openMonthlyRates = useMemo(() => data.rates.filter((rate) => rate.effectiveTo == null), [data.rates]);
  const selectedOvertime = data.overtime.find((item) => item.id === decision.overtimeId && item.status === "pending");
  const dateFilter = <div className="payroll-filter">
    <label>Dari<input type="date" value={from} max={to} onChange={(event) => { const value = event.target.value; if (value) setRange((range) => ({ ...range, from: value })); }}/></label>
    <label>Sampai<input type="date" value={to} min={from} onChange={(event) => { const value = event.target.value; if (value) setRange((range) => ({ ...range, to: value })); }}/></label>
    <button type="button" className="secondary-button payroll-icon-button" onClick={() => void reloadSelection()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button>
  </div>;

  return <section className="payroll-panel" aria-label="Payroll dan lembur">
    <AdminOverview eyebrow="Penggajian" title={section === "period" ? "Buat pratinjau payroll" : section === "overtime" ? "Tinjau pengajuan lembur" : "Atur gaji dan potongan"}>
      <div className="workflow-switch" role="group" aria-label="Bagian payroll">
        <button type="button" aria-pressed={section === "period"} onClick={() => setSection("period")}>Periode</button>
        <button type="button" aria-pressed={section === "overtime"} onClick={() => setSection("overtime")}>Lembur</button>
        {data.canEditDeductions && <button type="button" aria-pressed={section === "settings"} onClick={() => setSection("settings")}>Pengaturan</button>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {loading && <p className="payroll-state" role="status">Memuat payroll…</p>}
      {section === "period" && <form className="payroll-period-create" onSubmit={submitPreview}>
        <label>Outlet<select required value={activeOutlets.some(({ id }) => id === periodForm.outletId) ? periodForm.outletId : ""} onChange={(event) => setPeriodForm({ ...periodForm, outletId: event.target.value })}><option value="">Pilih outlet</option>{activeOutlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}</select></label>
        <div className="payroll-two"><label>Dari<input required type="date" value={periodForm.dateFrom} onChange={(event) => setPeriodForm({ ...periodForm, dateFrom: event.target.value })}/></label><label>Sampai<input required type="date" value={periodForm.dateTo} onChange={(event) => setPeriodForm({ ...periodForm, dateTo: event.target.value })}/></label></div>
        <button className="primary-button" disabled={busy}>Hitung pratinjau</button>
      </form>}
    </AdminOverview>

    {section === "period" && <>
      {preview && <section className="payroll-card payroll-preview">
        <div className="payroll-heading"><div><h4>Pratinjau {formatDisplayDateRange(preview.period.dateFrom, preview.period.dateTo)}</h4>{preview.missingRateEmployees.length === 0 && <p>{preview.period.employeeCount} karyawan · Neto {formatMoney(preview.period.originalNetAmount)}</p>}</div>
          <div className="row-actions"><button type="button" className="secondary-button" disabled={busy || loading} onClick={() => void refreshPreview(preview.period.id)}>Hitung ulang</button>{data.canEditDeductions && <button type="button" className="primary-button" disabled={busy || loading || !preview.slips.length || preview.missingRateEmployees.length > 0 || preview.inactiveMonthlyEmployees.length > 0 || preview.unassignedAdditions.length > 0} onClick={() => lockDialog.current?.showModal()}>Kunci periode</button>}</div>
        </div>
        {data.canEditDeductions && <dialog ref={lockDialog} className="crud-modal payroll-lock-dialog" aria-labelledby="payroll-lock-title" aria-describedby="payroll-lock-description" key={preview.period.id}>
          <div className="modal-header"><h3 id="payroll-lock-title">Kunci periode payroll?</h3></div><form method="dialog" className="modal-confirm"><p><strong>{preview.period.outletName}</strong> · {formatDisplayDateRange(preview.period.dateFrom, preview.period.dateTo)}</p><p id="payroll-lock-description">Slip tidak bisa dihitung ulang setelah dikunci. Koreksi dicatat sebagai penyesuaian.</p><div className="button-row"><button className="ghost-button" type="submit">Batal</button><button className="primary-button" type="button" disabled={busy} onClick={() => { lockDialog.current?.close(); void lockPeriod(preview.period.id); }}>Ya, kunci payroll</button></div></form>
        </dialog>}
        {data.canEditDeductions && (preview.slips.length > 0 || preview.unassignedAdditions.length > 0) && (
          <PayrollAdditions key={preview.period.id} preview={preview} busy={busy || loading} onChange={async (fields) => {
            await mutate({ ...fields, periodId: preview.period.id });
            await load(preview.period.id);
          }}/>
        )}
        {preview.missingRateEmployees.length > 0 ? <div className="form-error payroll-issue"><strong>Gapok belum diisi untuk {preview.missingRateEmployees.length} karyawan</strong><p>{preview.missingRateEmployees.map(({ code, name }) => `${code} ${name}`).join(", ")}</p>{data.canEditDeductions && <button type="button" className="secondary-button" onClick={() => setSection("settings")}>Buka pengaturan tarif</button>}</div> : <SlipTable slips={preview.slips}/>}
        {preview.inactiveMonthlyEmployees.length > 0 && <p className="form-error">Isi tanggal terakhir dibayar: {preview.inactiveMonthlyEmployees.map(({ code, name }) => `${code} ${name}`).join(", ")}.</p>}
      </section>}
      <section className="payroll-card">
        <h4>Riwayat periode</h4>
        {dateFilter}
        {data.periods.length ? (
          <div className="table-wrap" role="region" aria-label="Daftar periode payroll" tabIndex={0}>
            <table className="payroll-period-table">
              <thead><tr><th>Periode</th><th>Outlet</th><th>Status</th><th className="table-number">Karyawan</th><th className="table-number">Reguler</th><th className="table-number">Lembur</th><th className="table-number">Potongan</th><th className="table-number">Neto akhir</th><th className="table-action">Aksi</th></tr></thead>
              <tbody>{data.periods.map((period) => (
                <tr key={period.id} className={period.id === selectedPeriod ? "is-selected" : undefined}>
                  <td>
                    <time dateTime={period.dateFrom}>{formatDisplayDate(period.dateFrom)}</time>
                    {period.dateTo !== period.dateFrom && <time dateTime={period.dateTo}>– {formatDisplayDate(period.dateTo)}</time>}
                  </td>
                  <td>{period.outletName}</td>
                  <td>{period.status === "locked" ? "Terkunci" : "Pratinjau"}</td>
                  <td className="table-number">{period.employeeCount}</td>
                  <td className="table-number">{formatMoney(period.regularAmount)}</td>
                  <td className="table-number">{formatMoney(period.overtimeAmount)}</td>
                  <td className="table-number">{formatMoney(period.deductionsAmount)}</td>
                  <td className="table-number"><strong>{formatMoney(period.finalNetAmount)}</strong></td>
                  <td className="table-action"><div className="row-actions">
                    <button type="button" className="secondary-button" onClick={() => { setSelectedPeriod(period.id); void load(period.id); }}>{period.status === "locked" ? "Lihat slip" : "Pratinjau"}</button>
                    {period.status === "locked" && <a className="payroll-link-button" href={`/api/operations/payroll/export?periodId=${encodeURIComponent(period.id)}`}>CSV</a>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : !loading && <p className="empty-state">Belum ada periode.</p>}
      </section>
      {data.slips.length > 0 && <section className="payroll-card"><h4>Slip terkunci</h4><SlipTable slips={data.slips}/>{data.canEditDeductions && <form className="payroll-adjustment" onSubmit={submitAdjustment}><h5>Penyesuaian pasca-kunci</h5><label>Slip<select required value={adjustment.slipId} onChange={(event) => setAdjustment({ ...adjustment, slipId: event.target.value })}><option value="">Pilih slip</option>{data.slips.map((slip) => <option key={slip.id} value={slip.id}>{slip.snapshot.employee.code} — {slip.snapshot.employee.name}</option>)}</select></label><div className="payroll-two"><label>Nilai bertanda<input required type="number" value={adjustment.amount} onChange={(event) => setAdjustment({ ...adjustment, amount: event.target.value })}/><small>Gunakan minus untuk pengurangan.</small></label><label>Alasan<textarea required minLength={3} value={adjustment.reason} onChange={(event) => setAdjustment({ ...adjustment, reason: event.target.value })}/></label></div><button className="primary-button" disabled={busy}>Tambahkan penyesuaian</button></form>}</section>}
    </>}

    {section === "overtime" && <section className="payroll-card">
      <div className="payroll-heading"><div><h4>Antrean lembur</h4><p>{data.overtime.filter((item) => item.status === "pending").length} pengajuan menunggu keputusan.</p></div></div>
      {dateFilter}
      {data.overtime.length ? <div className="table-wrap" role="region" aria-label="Daftar pengajuan lembur" tabIndex={0}><table><thead><tr><th>Karyawan</th><th>Tanggal</th><th>Diminta</th><th>Status</th><OvertimeHoursHeader/><th className="table-action">Aksi</th></tr></thead><tbody>{data.overtime.map((item) => <tr key={item.id} className={item.id === decision.overtimeId ? "is-selected" : undefined}><td><strong>{item.employeeName}</strong><small>{item.reason}</small></td><td><time dateTime={item.workDate}>{formatDisplayDate(item.workDate)}</time></td><td>{item.requestedStart}–{item.requestedEnd}</td><td>{overtimeStatus[item.status]}</td><td className="table-number">{overtimeHours(item.approvedMinutes, item.actualMinutes, item.payableMinutes)}</td><td className="table-action">{item.status === "pending" ? <button type="button" className="secondary-button" onClick={() => setDecision({ overtimeId: item.id, approvedStart: item.requestedStart, approvedEnd: item.requestedEnd, reason: "" })}>Tinjau</button> : "—"}</td></tr>)}</tbody></table></div> : !loading && <p className="empty-state">Tidak ada pengajuan pada rentang ini.</p>}
      {selectedOvertime && <div className="payroll-decision"><div className="payroll-heading"><div><h5>{selectedOvertime.employeeName}</h5><p>{selectedOvertime.workDate} · diminta {selectedOvertime.requestedStart}–{selectedOvertime.requestedEnd}</p></div><button type="button" className="ghost-button" onClick={() => setDecision({ overtimeId: "", approvedStart: "", approvedEnd: "", reason: "" })}>Batal tinjau</button></div><div className="payroll-two"><label>Mulai disetujui<input type="time" value={decision.approvedStart} onChange={(event) => setDecision({ ...decision, approvedStart: event.target.value })}/></label><label>Selesai disetujui<input type="time" value={decision.approvedEnd} onChange={(event) => setDecision({ ...decision, approvedEnd: event.target.value })}/></label></div><label>Alasan keputusan<textarea required value={decision.reason} onChange={(event) => setDecision({ ...decision, reason: event.target.value })}/></label><div className="row-actions"><button type="button" className="primary-button" disabled={busy || decision.reason.length < 3} onClick={() => void decide("approved")}>Setujui</button><button type="button" className="danger-button" disabled={busy || decision.reason.length < 3} onClick={() => void decide("rejected")}>Tolak</button></div></div>}
    </section>}

    {section === "settings" && data.canEditDeductions && <>
      <div className="payroll-metrics" aria-label="Ringkasan pengaturan"><article><span><UiIcon name="settings" size={18}/></span><div><small>Tarif dikonfigurasi</small><strong>{configuredEmployeeCount}<b>/{activeEmployees.length}</b></strong></div></article></div>
      <div className="payroll-grid"><form className="payroll-card" onSubmit={submitRate}><h4>Gaji bulanan dan lembur</h4>
        <label>Karyawan<select required value={activeEmployees.some(({ employeeId }) => employeeId === rateForm.employeeId) ? rateForm.employeeId : ""} onChange={(event) => setRateForm({ ...rateForm, employeeId: event.target.value })}><option value="">Pilih karyawan</option>{activeEmployees.map((employee) => <option key={employee.employeeId} value={employee.employeeId}>{employee.code} — {employee.name}</option>)}</select></label>
        <div className="payroll-two"><label>Gaji pokok bulanan (Rp)<input required min="1" step="1" type="number" value={rateForm.monthlyBaseSalary} onChange={(event) => setRateForm({ ...rateForm, monthlyBaseSalary: event.target.value })}/></label><label>Tarif lembur/jam<input required min="0" type="number" value={rateForm.overtimeHourlyRate} onChange={(event) => setRateForm({ ...rateForm, overtimeHourlyRate: event.target.value })}/></label></div><div className="payroll-two"><label>Mulai berlaku<input required type="date" value={rateForm.effectiveFrom} onChange={(event) => setRateForm({ ...rateForm, effectiveFrom: event.target.value })}/></label><label>Akhir (opsional)<input type="date" value={rateForm.effectiveTo} onChange={(event) => setRateForm({ ...rateForm, effectiveTo: event.target.value })}/></label></div><label className="payroll-replace-rate"><input type="checkbox" checked={rateForm.replaceOpenRate} onChange={(event) => setRateForm({ ...rateForm, replaceOpenRate: event.target.checked })}/> Akhiri tarif lama saat tarif baru berlaku</label><button className="primary-button" disabled={busy}>Simpan tarif</button></form>
        <section className="payroll-card"><h4>Tarif karyawan</h4><div className="payroll-chips">{activeEmployees.map((employee) => { const rate = currentRate.get(employee.employeeId); const future = nextRate.get(employee.employeeId); return <span className={rate ? "payroll-chip good" : "payroll-chip warning"} key={employee.employeeId}>{employee.name}: {rate ? `${formatMoney(rate.monthlyBaseSalary)} · lembur ${formatMoney(rate.overtimeHourlyRate)}/jam · berlaku ${rate.effectiveFrom}–${rate.effectiveTo ?? "seterusnya"}` : future ? `belum berlaku · ${formatMoney(future.monthlyBaseSalary)} mulai ${future.effectiveFrom}${future.effectiveTo ? `–${future.effectiveTo}` : ""}` : "gaji bulanan belum disetel"}</span>; })}</div>{!activeEmployees.length && !loading && <p className="payroll-state">Belum ada karyawan aktif.</p>}</section>
      </div>
      {openMonthlyRates.length > 0 && <form className="payroll-card" onSubmit={endMonthlyRate}><h4>Akhiri tarif bulanan</h4><div className="payroll-two"><label>Tarif bulanan terbuka<select required value={monthlyEndForm.rateId} onChange={(event) => setMonthlyEndForm({ ...monthlyEndForm, rateId: event.target.value })}><option value="">Pilih tarif</option>{openMonthlyRates.map((rate) => { const employee = data.employees.find((entry) => entry.employeeId === rate.employeeId); return <option key={rate.id} value={rate.id}>{employee ? `${employee.code} — ${employee.name}` : rate.employeeId} · mulai {rate.effectiveFrom} · {formatMoney(rate.monthlyBaseSalary)}</option>; })}</select></label><label>Tanggal terakhir dibayar<input required type="date" value={monthlyEndForm.effectiveTo} onChange={(event) => setMonthlyEndForm({ ...monthlyEndForm, effectiveTo: event.target.value })}/></label></div><button className="primary-button" disabled={busy}>Akhiri tarif</button></form>}
      <DeductionPolicyCard outlets={activeOutlets} policies={data.deductionPolicies} today={today} busy={busy} onSave={async (policy) => { await mutate({ action: "save-deduction-policy", ...policy }); await reloadSelection(); }}/>
    </>}
  </section>;
}

function PayrollAdditions({ preview, busy, onChange }: {
  preview: Preview; busy: boolean; onChange: (fields: Record<string, unknown>) => Promise<void>;
}) {
  const [form, setForm] = useState({ employeeId: "", label: "", amount: "", additionId: "" });
  const description = useRef<HTMLInputElement>(null);
  const employeeId = preview.slips.some((slip) => slip.employeeId === form.employeeId) ? form.employeeId : "";
  const entries = preview.slips.flatMap((slip) => (slip.snapshot.additions ?? []).map((entry) => ({
    ...entry, employeeId: slip.employeeId, employeeName: slip.snapshot.employee.name,
    unassigned: false,
  })));
  const total = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const clearFields = () => setForm((current) => ({ ...current, label: "", amount: "", additionId: "" }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await onChange({
        ...(form.additionId ? { action: "edit-earning", additionId: form.additionId } : { action: "add-earning", employeeId }),
        label: form.label, amount: Number(form.amount),
      });
      clearFields();
    } catch {}
  }

  async function remove(additionId: string) {
    try {
      await onChange({ action: "delete-earning", additionId });
      if (form.additionId === additionId) clearFields();
    } catch {}
  }

  return <section className="payroll-adjustment payroll-additions" aria-label="Tambahan gaji">
    <div className="payroll-additions-heading"><h5>Tambahan gaji</h5><strong>{formatMoney(total)}</strong></div>
    {preview.slips.length > 0 && <form className="payroll-earning-form" onSubmit={submit}>
      <label>Karyawan<select required disabled={busy || Boolean(form.additionId)} value={employeeId} onChange={(event) => setForm({ ...form, employeeId: event.target.value })}>
        <option value="">Pilih karyawan</option>
        {preview.slips.map((slip) => <option key={slip.employeeId} value={slip.employeeId}>{slip.snapshot.employee.code} — {slip.snapshot.employee.name}</option>)}
      </select></label>
      <label>Keterangan<input ref={description} required maxLength={120} placeholder="Contoh: Bonus capai target" disabled={busy} value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })}/></label>
      <label>Nominal (Rp)<input required type="number" min={1} max={1_000_000_000} step={1} inputMode="numeric" disabled={busy} value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })}/></label>
      <div className="row-actions">
        <button className="primary-button" disabled={busy || !employeeId || !form.label.trim() || !form.amount}>{form.additionId ? "Simpan perubahan" : "Tambah item"}</button>
        {form.additionId && <button type="button" className="secondary-button" disabled={busy} onClick={clearFields}>Batal</button>}
      </div>
    </form>}
    {preview.unassignedAdditions.length > 0 && <p className="payroll-warning">Ada tambahan untuk karyawan tanpa slip. Perbaiki data gaji atau hapus item tersebut sebelum mengunci periode.</p>}
    {[...entries, ...preview.unassignedAdditions.map((entry) => ({ ...entry, unassigned: true }))].map((entry) => (
      <div className="payroll-mobile-row payroll-earning-row" key={entry.id}>
        <div><strong>{entry.label}</strong><p>{entry.employeeName}{entry.unassigned ? " · Tanpa slip" : ""} · {formatMoney(entry.amount)}</p></div>
        <div className="row-actions">
          {!entry.unassigned && <button type="button" className="secondary-button" disabled={busy} aria-label={`Edit ${entry.label} untuk ${entry.employeeName}`} onClick={() => {
            setForm({ employeeId: entry.employeeId, label: entry.label, amount: String(entry.amount), additionId: entry.id });
            description.current?.focus();
          }}>Edit</button>}
          <button type="button" className="danger-button" disabled={busy} aria-label={`Hapus ${entry.label} untuk ${entry.employeeName}`} onClick={() => void remove(entry.id)}>Hapus</button>
        </div>
      </div>
    ))}
  </section>;
}

type SlipTableRow = Pick<Slip, "id" | "snapshot" | "originalNetAmount"> & Partial<Pick<Slip, "adjustmentTotal" | "finalNetAmount">>;

function SlipTable({ slips }: { slips: SlipTableRow[] }) {
  const showAdditions = slips.some(({ snapshot }) => Boolean(snapshot.additions?.length));
  return <div className="table-wrap" role="region" aria-label="Rincian slip payroll" tabIndex={0}><table className="payroll-slip-table">
    <thead><tr><th>Karyawan</th><th>Skema</th><OvertimeHoursHeader/><th className="table-number">Reguler</th><th className="table-number">Lembur</th><th className="table-number">Potongan</th>{showAdditions && <th className="table-number">Tambahan gaji</th>}<th className="table-number">Neto awal</th><th className="table-number">Penyesuaian</th><th className="table-number">Neto akhir</th></tr></thead>
    <tbody>{slips.map((slip) => {
      const { employee, currency, totals, items } = slip.snapshot;
      const deductions = items.filter((item) => item.deductionReason);
      const salaryScheme = slip.snapshot.salaryScheme ?? "daily";
      const monthlySalaries = [...new Set(items.map((item) => item.monthlyBaseSalary).filter((value): value is number => value != null))];
      return <tr key={slip.id}>
        <td><strong>{employee.name}</strong><small>{employee.code}</small></td>
        <td>{salaryScheme === "monthly" ? "Bulanan" : salaryScheme === "mixed" ? "Campuran (arsip)" : "Harian (arsip)"}{monthlySalaries.length > 0 && <small>{monthlySalaries.map((value) => formatMoney(value, currency)).join(" / ")}</small>}</td>
        <td className="table-number">{overtimeHours(totals.approvedOvertimeMinutes, totals.actualOvertimeMinutes, totals.payableOvertimeMinutes)}</td>
        <td className="table-number">{formatMoney(totals.regularAmount, currency)}</td>
        <td className="table-number">{formatMoney(totals.overtimeAmount, currency)}</td>
        <td className="table-number">{formatMoney(totals.deductionsAmount, currency)}
          {deductions.length > 0 && <details className="payroll-help"><summary>Rincian potongan</summary>
            {deductions.map((item) => <p key={item.workDate}>{item.workDate} · {item.deductionReason} · {formatMoney(item.deductionsAmount, currency)}</p>)}
          </details>}
        </td>
        {showAdditions && <td className="table-number">{formatMoney(totals.additionsAmount ?? 0, currency)}
          {Boolean(slip.snapshot.additions?.length) && <details className="payroll-help"><summary>Rincian tambahan</summary>
            {slip.snapshot.additions?.map((entry) => <p key={entry.id}>{entry.label} · {formatMoney(entry.amount, currency)}</p>)}
          </details>}
        </td>}
        <td className="table-number">{formatMoney(slip.originalNetAmount, currency)}</td>
        <td className="table-number">{formatSignedMoney(slip.adjustmentTotal ?? 0, currency)}</td>
        <td className="table-number"><strong>{formatMoney(slip.finalNetAmount ?? slip.originalNetAmount, currency)}</strong></td>
      </tr>;
    })}</tbody>
  </table></div>;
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
    {data.slips.length > 0 && <a className="payroll-link-button" href="#slip-gaji-karyawan">Lihat slip</a>}
    <div className="payroll-metrics" aria-label="Ringkasan payroll saya"><article><span><UiIcon name="coffee" size={18}/></span><div><small>Istirahat</small><strong className="payroll-metric-text">{data.openBreak?"Aktif":"Tidak aktif"}</strong></div></article><article><span><UiIcon name="clock" size={18}/></span><div><small>Lembur menunggu</small><strong>{data.overtime.filter((item)=>item.status==="pending").length}</strong></div></article><article><span><UiIcon name="file" size={18}/></span><div><small>Slip terkunci</small><strong>{data.slips.length}</strong></div></article></div>
    <section className="payroll-card"><div className="payroll-heading"><div><h4>Istirahat</h4>{data.openBreak && <p>Mulai {new Date(data.openBreak.startedAt).toLocaleTimeString("id-ID")} · {data.openBreak.workDate}</p>}</div><button type="button" className={data.openBreak ? "danger-button" : "primary-button"} disabled={busy} onClick={() => void action({ action: data.openBreak ? "end-break" : "start-break" })}>{data.openBreak ? "Akhiri istirahat" : "Mulai istirahat"}</button></div>{data.openBreak
      ? <p className="payroll-warning">Akhiri istirahat sebelum absen pulang.</p>
      : <details className="payroll-help"><summary>Jam istirahat</summary><p>Durasi istirahat tidak dihitung sebagai jam dibayar.</p></details>}
    </section>
    <form className="payroll-card" onSubmit={requestOvertime}><h4>Ajukan lembur</h4><div className="payroll-three"><label>Tanggal kerja<input required type="date" value={form.workDate} onChange={(event) => setForm({ ...form, workDate: event.target.value })}/></label><label>Mulai<input required type="time" value={form.start} onChange={(event) => setForm({ ...form, start: event.target.value })}/></label><label>Selesai<input required type="time" value={form.end} onChange={(event) => setForm({ ...form, end: event.target.value })}/></label></div><label>Alasan<textarea required minLength={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })}/></label><button className="primary-button" disabled={busy}>Kirim pengajuan</button></form>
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
            <div><dt>Reguler</dt><dd>{formatMoney(slip.snapshot.totals.regularAmount, slip.snapshot.currency)}</dd></div>
            <div><dt>Lembur</dt><dd>{formatMoney(slip.snapshot.totals.overtimeAmount, slip.snapshot.currency)}</dd></div>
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
            {slip.snapshot.items.map((item) => <p key={item.workDate}><strong>{item.workDate}</strong> · reguler aktual/dibayar {hours(item.actualRegularMinutes)}/{hours(item.payableRegularMinutes)} · lembur disetujui/aktual/dibayar {hours(item.approvedOvertimeMinutes)}/{hours(item.actualOvertimeMinutes)}/{hours(item.payableOvertimeMinutes)}{item.absenceKind ? ` · ${item.absenceKind} ${item.absencePaid ? "dibayar" : "tidak dibayar"}` : ""}</p>)}
            {slip.adjustments.map((entry) => <p key={entry.id}>{entry.reason}: {formatMoney(entry.amount, slip.snapshot.currency)}</p>)}
          </details>
        </article>
      ))}
    </section>
  </section>;
}
