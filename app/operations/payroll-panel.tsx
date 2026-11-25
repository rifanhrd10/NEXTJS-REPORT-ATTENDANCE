"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { UiIcon } from "../ui-icon";
import { deductionAmount, deductionRules, type AttendanceDeductionPolicy, type DeductionRates } from "./attendance-deductions";
import "./payroll-panel.css";

type SalaryScheme = "daily" | "monthly";
type Employee = { employeeId: string; code: string; name: string; outletId: string; position: string; status: string };
type Outlet = { id: string; name: string };
type Rate = { id: string; employeeId: string; salaryScheme?: SalaryScheme; monthlyBaseSalary?: number | null; payrollOutletId?: string | null; regularDailyRate: number | null; overtimeHourlyRate: number; lateGraceMinutes: number; lateDeduction: number; forfeitAfterMinutes: number | null; currency: string; effectiveFrom: string; effectiveTo: string | null };
type Overtime = { id: string; employeeId: string; employeeName: string; outletId: string; workDate: string; requestedStart: string; requestedEnd: string; approvedStart: string | null; approvedEnd: string | null; reason: string; status: string; approvedMinutes: number; actualMinutes: number; payableMinutes: number };
type Period = { id: string; outletId: string; outletName: string; dateFrom: string; dateTo: string; status: "preview" | "locked"; employeeCount: number; regularAmount: number; overtimeAmount: number; deductionsAmount: number; originalNetAmount: number; adjustmentTotal: number; finalNetAmount: number };
type DayItem = { workDate: string; rosterStart: string | null; rosterEnd: string | null; absenceKind: string | null; absencePaid: boolean; actualRegularMinutes: number; payableRegularMinutes: number; approvedOvertimeMinutes: number; actualOvertimeMinutes: number; payableOvertimeMinutes: number; breakMinutes: number; regularAmount: number; overtimeAmount: number; deductionsAmount: number; deductionReason: string | null; monthlyBaseSalary?: number };
type Slip = { id: string; employeeId: string; originalNetAmount: number; adjustmentTotal: number; finalNetAmount: number; snapshot: { employee: { code: string; name: string; position: string }; currency: string; salaryScheme?: SalaryScheme | "mixed"; items: DayItem[]; totals: { regularAmount: number; overtimeAmount: number; deductionsAmount: number; approvedOvertimeMinutes: number; actualOvertimeMinutes: number; payableOvertimeMinutes: number } }; adjustments: Array<{ id: string; amount: number; reason: string; createdAt: string }> };
type Preview = { period: Period; slips: Array<Omit<Slip, "adjustments" | "adjustmentTotal" | "finalNetAmount">>; missingRateEmployees: Array<{ id: string; code: string; name: string }>; inactiveMonthlyEmployees?: Array<{ id: string; code: string; name: string }> };
type AdminData = { employees: Employee[]; outlets: Outlet[]; rates: Rate[]; overtime: Overtime[]; periods: Period[]; slips: Slip[]; deductionPolicies: AttendanceDeductionPolicy[]; canEditDeductions: boolean };
type EmployeeData = { slips: Slip[]; overtime: Overtime[]; breaks: Array<{ id: string; workDate: string; startedAt: string; endedAt: string | null }>; openBreak: { id: string; workDate: string; startedAt: string } | null };

const today = new Date().toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 7)}-01`;
const emptyAdmin: AdminData = { employees: [], outlets: [], rates: [], overtime: [], periods: [], slips: [], deductionPolicies: [], canEditDeductions: false };

function formatMoney(value: number, currency = "IDR") {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}
function hours(minutes: number) { return `${(minutes / 60).toFixed(2)} jam`; }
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
  const [baseSalary, setBaseSalary] = useState(String(policies[0]?.monthlyBaseSalary ?? 1_800_000));
  const [percentages, setPercentages] = useState(() => deductionRules.map(({ key, basisPoints }) => String((policies[0]?.basisPoints[key] ?? basisPoints) / 100)));
  const [saved, setSaved] = useState("");
  const duplicateDate = !version && policies.some((policy) => policy.effectiveFrom === effectiveFrom);

  function selectVersion(date: string) {
    const policy = policies.find((entry) => entry.effectiveFrom === date) ?? policies[0];
    setVersion(date);
    setEffectiveFrom(date || today);
    setBaseSalary(String(policy?.monthlyBaseSalary ?? 1_800_000));
    setPercentages(deductionRules.map(({ key, basisPoints }) => String((policy?.basisPoints[key] ?? basisPoints) / 100)));
    setSaved("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (duplicateDate) return;
    setSaved("");
    const basisPoints = Object.fromEntries(deductionRules.map(({ key }, index) => [key, Math.round(Number(percentages[index]) * 100)])) as DeductionRates;
    try {
      await onSave({ outletId, effectiveFrom, monthlyBaseSalary: Number(baseSalary), basisPoints });
      setVersion(effectiveFrom);
      setSaved(`Aturan potongan mulai ${effectiveFrom} disimpan.`);
    } catch { /* The panel shows the API error. */ }
  }

  return <form className="payroll-deduction-form" onSubmit={submit} onChange={() => setSaved("")}>
    <div className="payroll-three">
      <label>Versi aturan<select value={version} onChange={(event) => selectVersion(event.target.value)} disabled={busy}>
        <option value="">Aturan baru</option>
        {policies.map((policy) => <option key={policy.effectiveFrom} value={policy.effectiveFrom}>Mulai {policy.effectiveFrom}</option>)}
      </select></label>
      <label>Tanggal mulai berlaku<input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} required disabled={busy || Boolean(version)}/></label>
      <label>Gapok bulanan acuan (Rp)<input type="number" min="1" max="1000000000" step="1" value={baseSalary} onChange={(event) => setBaseSalary(event.target.value)} required disabled={busy}/></label>
    </div>
    <div className="payroll-table-wrap payroll-deduction-table">
      <table>
        <thead><tr><th scope="col">Jenis potongan</th><th scope="col">Persentase (%)</th><th scope="col">Nominal</th></tr></thead>
        <tbody>{deductionRules.map(({ key, label }, index) => <tr key={key}>
          <th scope="row">{label}</th>
          <td><input aria-label={`${label} (%)`} type="number" min="0" max="100" step="0.01" value={percentages[index]}
            onChange={(event) => {
              const value = event.target.value;
              setPercentages((rates) => rates.map((rate, i) => i === index ? value : rate));
            }} required disabled={busy}/></td>
          <td>{baseSalary && percentages[index] ? formatMoney(deductionAmount(Number(baseSalary), Math.round(Number(percentages[index]) * 100))) : "—"}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {duplicateDate && <p className="form-error" role="alert">Tanggal ini sudah punya aturan. Pilih versinya untuk mengedit.</p>}
    <button className="primary-button" disabled={busy || duplicateDate}>Simpan aturan potongan</button>
    {saved && <p className="payroll-help" role="status">{saved}</p>}
  </form>;
}

function DeductionPolicyCard({ data, today, busy, onSave }: {
  data: AdminData; today: string; busy: boolean; onSave: (policy: AttendanceDeductionPolicy) => Promise<void>;
}) {
  const [outlet, setOutlet] = useState("");
  const outletId = data.outlets.some(({ id }) => id === outlet) ? outlet : data.outlets[0]?.id;
  return <section className="payroll-card" aria-labelledby="attendance-deduction-title">
    <div className="payroll-heading"><div>
      <h4 id="attendance-deduction-title">Potongan presensi</h4>
      <p>Nominal pratinjau = persentase × gapok acuan tarif harian. Isi 0% untuk menonaktifkan satu jenis potongan.</p>
      <p>Aturan berlaku per outlet mulai tanggal yang dipilih. Karyawan bulanan selalu memakai gaji bulanan masing-masing sebagai dasar persentase. Slip terkunci dan tarif gaji harian tidak berubah.</p>
    </div></div>
    {outletId ? <>
      <label>Outlet untuk potongan<select value={outletId} onChange={(event) => setOutlet(event.target.value)} disabled={busy}>
        {data.outlets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <DeductionPolicyForm key={outletId} outletId={outletId} policies={data.deductionPolicies.filter((policy) => policy.outletId === outletId)} today={today} busy={busy} onSave={onSave}/>
    </> : <p className="payroll-state">Tambahkan outlet sebelum mengatur potongan.</p>}
  </section>;
}

export function PayrollAdminPanel({ today, initialPeriodId = "" }: { today: string; initialPeriodId?: string }) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const [from, setFrom] = useState(monthStart); const [to, setTo] = useState(today);
  const [data, setData] = useState<AdminData>(emptyAdmin); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState(initialPeriodId); const [preview, setPreview] = useState<Preview | null>(null);
  const [rateForm, setRateForm] = useState({ employeeId: "", salaryScheme: "daily" as SalaryScheme, regularDailyRate: "", monthlyBaseSalary: "", overtimeHourlyRate: "", lateGraceMinutes: "10", lateDeduction: "10000", forfeitAfterMinutes: "20", currency: "IDR", effectiveFrom: today, effectiveTo: "", replaceOpenRate: false });
  const [periodForm, setPeriodForm] = useState({ outletId: "", dateFrom: monthStart, dateTo: today });
  const [monthlyEndForm, setMonthlyEndForm] = useState({ rateId: "", effectiveTo: today });
  const [decision, setDecision] = useState({ overtimeId: "", approvedStart: "", approvedEnd: "", reason: "" });
  const [adjustment, setAdjustment] = useState({ slipId: "", amount: "", reason: "" });

  const load = useCallback((periodId = selectedPeriod) => fetch(`/api/operations/payroll?from=${from}&to=${to}${periodId ? `&periodId=${encodeURIComponent(periodId)}` : ""}`, { credentials: "include" })
    .then(json).then((payload) => { setData(payload as unknown as AdminData); if (periodId) setPreview((payload.preview as Preview | undefined) ?? null); setError(""); })
    .catch((reason) => { setError(reason instanceof Error ? reason.message : "Data payroll gagal dimuat."); })
    .finally(() => setLoading(false)), [from, to, selectedPeriod]);
  useEffect(() => { void load(); }, [load]);

  async function mutate(body: Record<string, unknown>) {
    setBusy(true); setError("");
    try { return await json(await fetch("/api/operations/payroll", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Perubahan payroll gagal disimpan."); throw reason; }
    finally { setBusy(false); }
  }

  async function submitRate(event: FormEvent) {
    event.preventDefault();
    const monthly = rateForm.salaryScheme === "monthly";
    try {
      await mutate({
        action: "create-rate", employeeId: rateForm.employeeId, salaryScheme: rateForm.salaryScheme,
        ...(monthly ? { monthlyBaseSalary: Number(rateForm.monthlyBaseSalary) } : rateForm.regularDailyRate ? { regularDailyRate: Number(rateForm.regularDailyRate) } : {}),
        overtimeHourlyRate: Number(rateForm.overtimeHourlyRate), lateGraceMinutes: Number(rateForm.lateGraceMinutes),
        lateDeduction: Number(rateForm.lateDeduction), forfeitAfterMinutes: rateForm.forfeitAfterMinutes === "" ? null : Number(rateForm.forfeitAfterMinutes),
        currency: rateForm.currency, effectiveFrom: rateForm.effectiveFrom, effectiveTo: rateForm.effectiveTo || null, replaceOpenRate: rateForm.replaceOpenRate,
      });
      setRateForm((value) => ({ ...value, regularDailyRate: "", monthlyBaseSalary: value.salaryScheme === "monthly" ? "1800000" : "", overtimeHourlyRate: "", replaceOpenRate: false }));
      await load();
    } catch {}
  }
  async function endMonthlyRate(event: FormEvent) {
    event.preventDefault();
    try {
      await mutate({ action: "end-monthly-rate", rateId: monthlyEndForm.rateId, effectiveTo: monthlyEndForm.effectiveTo });
      setMonthlyEndForm({ rateId: "", effectiveTo: today });
      await load();
    } catch {}
  }
  async function submitPreview(event: FormEvent) {
    event.preventDefault();
    try { const payload = await mutate({ action: "create-preview", ...periodForm }); const next = payload.preview as Preview; setPreview(next); setSelectedPeriod(next.period.id); await load(next.period.id); } catch {}
  }
  async function refreshPreview(periodId: string) {
    try { const payload = await mutate({ action: "refresh-preview", periodId }); setPreview(payload.preview as Preview); setSelectedPeriod(periodId); } catch {}
  }
  async function lockPeriod(periodId: string) {
    try { await mutate({ action: "lock", periodId }); setPreview(null); await load(periodId); } catch {}
  }
  async function decide(decisionValue: "approved" | "rejected") {
    try { await mutate({ action: "decide-overtime", overtimeId: decision.overtimeId, decision: decisionValue, approvedStart: decision.approvedStart, approvedEnd: decision.approvedEnd, reason: decision.reason }); setDecision({ overtimeId: "", approvedStart: "", approvedEnd: "", reason: "" }); await load(); } catch {}
  }
  async function submitAdjustment(event: FormEvent) {
    event.preventDefault();
    try { await mutate({ action: "add-adjustment", slipId: adjustment.slipId, amount: Number(adjustment.amount), reason: adjustment.reason }); setAdjustment({ slipId: "", amount: "", reason: "" }); await load(selectedPeriod); } catch {}
  }

  const configuredEmployees = useMemo(() => new Set(data.rates.map((rate) => rate.employeeId)), [data.rates]);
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
  const openMonthlyRates = useMemo(() => data.rates.filter((rate) => rate.salaryScheme === "monthly" && rate.effectiveTo == null), [data.rates]);
  return <section className="payroll-panel" aria-label="Payroll dan lembur">
    <div className="section-toolbar"><div className="payroll-filter"><label>Dari<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="Dari tanggal"/></label><label>Sampai<input type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="Sampai tanggal"/></label><button type="button" className="secondary-button payroll-icon-button" onClick={() => void load()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div></div>
    {error && <p className="form-error" role="alert">{error}</p>}{loading && <p className="payroll-state" role="status">Memuat payroll…</p>}
    {preview && <section className="payroll-card"><div className="payroll-heading"><div><h4>Pratinjau {preview.period.dateFrom}–{preview.period.dateTo}</h4><p>{preview.period.employeeCount} karyawan · Neto {formatMoney(preview.period.originalNetAmount)}</p></div><div><button type="button" className="secondary-button" disabled={busy} onClick={() => void refreshPreview(preview.period.id)}>Hitung ulang</button> <button type="button" className="primary-button" disabled={busy || preview.missingRateEmployees.length > 0 || (preview.inactiveMonthlyEmployees?.length ?? 0) > 0} onClick={() => void lockPeriod(preview.period.id)}>Kunci periode</button></div></div><p className="payroll-warning">Periode yang dikunci tidak dapat dihitung ulang. Koreksi berikutnya dicatat sebagai penyesuaian.</p>{preview.missingRateEmployees.length > 0 && <p className="form-error">Tarif belum lengkap: {preview.missingRateEmployees.map((employee) => `${employee.code} ${employee.name}`).join(", ")}. Periode tidak dapat dikunci.</p>}{(preview.inactiveMonthlyEmployees?.length ?? 0) > 0 && <p className="form-error">Akhiri tarif bulanan karyawan nonaktif terlebih dahulu: {preview.inactiveMonthlyEmployees!.map((employee) => `${employee.code} ${employee.name}`).join(", ")}. Nilai di bawah masih pratinjau dan periode belum dapat dikunci.</p>}<SlipTable slips={preview.slips as Slip[]}/></section>}
    <div className="payroll-metrics" aria-label="Ringkasan payroll"><article><span><UiIcon name="settings" size={18}/></span><div><small>Tarif dikonfigurasi</small><strong>{configuredEmployees.size}<b>/{data.employees.length}</b></strong></div></article><article><span><UiIcon name="clock" size={18}/></span><div><small>Lembur menunggu</small><strong>{data.overtime.filter((item)=>item.status==="pending").length}</strong></div></article><article><span><UiIcon name="shield" size={18}/></span><div><small>Periode terkunci</small><strong>{data.periods.filter((item)=>item.status==="locked").length}</strong></div></article></div>
    <div className="payroll-grid">
      <form className="payroll-card" onSubmit={submitRate}>
        <h4>Tarif gaji dan lembur</h4>
        <label>Karyawan<select required value={rateForm.employeeId} onChange={(event) => setRateForm({ ...rateForm, employeeId: event.target.value })}><option value="">Pilih karyawan</option>{data.employees.map((employee) => <option key={employee.employeeId} value={employee.employeeId}>{employee.code} — {employee.name}</option>)}</select></label>
        <label>Skema gaji<select value={rateForm.salaryScheme} onChange={(event) => {
          const salaryScheme = event.target.value as SalaryScheme;
          setRateForm({ ...rateForm, salaryScheme, monthlyBaseSalary: salaryScheme === "monthly" ? (rateForm.monthlyBaseSalary || "1800000") : "" });
        }}><option value="daily">Harian</option><option value="monthly">Bulanan</option></select></label>
        <div className="payroll-two">
          {rateForm.salaryScheme === "daily"
            ? <label>Gaji harian khusus (opsional)<input min="0" type="number" value={rateForm.regularDailyRate} onChange={(event) => setRateForm({ ...rateForm, regularDailyRate: event.target.value })}/><small>Jika kosong, gunakan tarif harian wilayah.</small></label>
            : <label>Gaji bulanan (Rp)<input required min="1" step="1" type="number" value={rateForm.monthlyBaseSalary} onChange={(event) => setRateForm({ ...rateForm, monthlyBaseSalary: event.target.value })}/><small>Dasar gaji dan persentase potongan karyawan ini.</small></label>}
          <label>Tarif lembur/jam<input required min="0" type="number" value={rateForm.overtimeHourlyRate} onChange={(event) => setRateForm({ ...rateForm, overtimeHourlyRate: event.target.value })}/></label>
        </div>
        {rateForm.salaryScheme === "monthly" && <p className="payroll-help">Satu bulan kalender penuh dibayar sesuai gaji bulanan. Periode sebagian bulan dihitung prorata berdasarkan hari kalender.</p>}
        {rateForm.salaryScheme === "daily" && <details className="payroll-help">
          <summary>Potongan terlambat lama</summary>
          <p>Hanya berlaku pada tanggal yang belum memiliki aturan potongan presensi outlet. Kosongkan batas gugur untuk menonaktifkannya.</p>
          <div className="payroll-three">
            <label>Toleransi terlambat (menit)<input required min="0" type="number" value={rateForm.lateGraceMinutes} onChange={(event) => setRateForm({ ...rateForm, lateGraceMinutes: event.target.value })}/></label>
            <label>Potongan terlambat (Rp)<input required min="0" type="number" value={rateForm.lateDeduction} onChange={(event) => setRateForm({ ...rateForm, lateDeduction: event.target.value })}/></label>
            <label>Gugur setelah menit (opsional)<input min="0" type="number" value={rateForm.forfeitAfterMinutes} onChange={(event) => setRateForm({ ...rateForm, forfeitAfterMinutes: event.target.value })}/></label>
          </div>
        </details>}
        <div className="payroll-two">
          <label>Mulai berlaku<input required type="date" value={rateForm.effectiveFrom} onChange={(event) => setRateForm({ ...rateForm, effectiveFrom: event.target.value })}/></label>
          <label>Akhir (opsional)<input type="date" value={rateForm.effectiveTo} onChange={(event) => setRateForm({ ...rateForm, effectiveTo: event.target.value })}/></label>
        </div>
        <label className="payroll-replace-rate"><input type="checkbox" checked={rateForm.replaceOpenRate} onChange={(event) => setRateForm({ ...rateForm, replaceOpenRate: event.target.checked })}/> Akhiri tarif lama yang belum punya tanggal akhir saat tarif baru mulai.</label>
        <button className="primary-button" disabled={busy}>Simpan tarif</button>
      </form>
      <form className="payroll-card" onSubmit={submitPreview}><h4>Pratinjau periode</h4><label>Outlet<select required value={periodForm.outletId} onChange={(event) => setPeriodForm({ ...periodForm, outletId: event.target.value })}><option value="">Pilih outlet</option>{data.outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}</select></label><div className="payroll-two"><label>Dari<input required type="date" value={periodForm.dateFrom} onChange={(event) => setPeriodForm({ ...periodForm, dateFrom: event.target.value })}/></label><label>Sampai<input required type="date" value={periodForm.dateTo} onChange={(event) => setPeriodForm({ ...periodForm, dateTo: event.target.value })}/></label></div><button className="primary-button" disabled={busy}>Hitung pratinjau</button></form>
    </div>
    {data.canEditDeductions && <DeductionPolicyCard data={data} today={today} busy={busy} onSave={async (policy) => {
      await mutate({ action: "save-deduction-policy", ...policy });
      await load();
    }}/>}
    {data.canEditDeductions && openMonthlyRates.length > 0 && <form className="payroll-card" onSubmit={endMonthlyRate}>
      <h4>Akhiri tarif bulanan</h4>
      <p className="payroll-help">Tetapkan tanggal terakhir dibayar agar tarif terbuka, termasuk milik karyawan nonaktif, tidak terus terakumulasi.</p>
      <div className="payroll-two">
        <label>Tarif bulanan terbuka<select required value={monthlyEndForm.rateId} onChange={(event) => setMonthlyEndForm({ ...monthlyEndForm, rateId: event.target.value })}><option value="">Pilih tarif</option>{openMonthlyRates.map((rate) => {
          const employee = data.employees.find((entry) => entry.employeeId === rate.employeeId);
          return <option key={rate.id} value={rate.id}>{employee ? `${employee.code} — ${employee.name}` : rate.employeeId} · mulai {rate.effectiveFrom} · {formatMoney(rate.monthlyBaseSalary ?? 0)}</option>;
        })}</select></label>
        <label>Tanggal terakhir dibayar<input required type="date" value={monthlyEndForm.effectiveTo} onChange={(event) => setMonthlyEndForm({ ...monthlyEndForm, effectiveTo: event.target.value })}/></label>
      </div>
      <button className="primary-button" disabled={busy || !openMonthlyRates.length}>Akhiri tarif</button>
    </form>}
    <section className="payroll-card"><h4>Tarif gaji dan lembur</h4><div className="payroll-chips">{data.employees.map((employee) => {
      const rate = currentRate.get(employee.employeeId);
      const future = nextRate.get(employee.employeeId);
      const scheme = rate?.salaryScheme === "monthly" ? `Bulanan · ${formatMoney(rate.monthlyBaseSalary ?? 0)}` : rate ? `Harian · ${rate.regularDailyRate != null ? `khusus ${formatMoney(rate.regularDailyRate)}` : "mengikuti wilayah"}` : "";
      return <span className={rate ? "payroll-chip good" : future ? "payroll-chip warning" : "payroll-chip warning"} key={employee.employeeId}>{employee.name}: {rate ? `${scheme} · lembur ${formatMoney(rate.overtimeHourlyRate)}/jam · berlaku ${rate.effectiveFrom}–${rate.effectiveTo ?? "seterusnya"}` : future ? `belum berlaku · ${future.salaryScheme === "monthly" ? "Bulanan" : "Harian"} mulai ${future.effectiveFrom}${future.effectiveTo ? `–${future.effectiveTo}` : ""}` : "tarif belum disetel"}</span>;
    })}</div>{!data.employees.length && !loading && <p className="payroll-state">Tidak ada karyawan.</p>}</section>
    <section className="payroll-card"><div className="payroll-heading"><h4>Pengajuan lembur</h4><span className="payroll-chip warning">{data.overtime.filter((item) => item.status === "pending").length} menunggu</span></div>{!data.overtime.length ? <p className="payroll-state">Tidak ada pengajuan pada rentang ini.</p> : <div className="payroll-table-wrap"><table><thead><tr><th>Karyawan</th><th>Tanggal</th><th>Diminta</th><th>Status</th><th>Disetujui / aktual / dibayar</th><th>Aksi</th></tr></thead><tbody>{data.overtime.map((item) => <tr key={item.id}><td>{item.employeeName}<small>{item.reason}</small></td><td>{item.workDate}</td><td>{item.requestedStart}–{item.requestedEnd}</td><td>{item.status}</td><td>{hours(item.approvedMinutes)} / {hours(item.actualMinutes)} / {hours(item.payableMinutes)}</td><td>{item.status === "pending" ? <button type="button" className="secondary-button" onClick={() => setDecision({ overtimeId: item.id, approvedStart: item.requestedStart, approvedEnd: item.requestedEnd, reason: "" })}>Proses</button> : "—"}</td></tr>)}</tbody></table></div>}
      {decision.overtimeId && <div className="payroll-decision"><div className="payroll-two"><label>Mulai disetujui<input type="time" value={decision.approvedStart} onChange={(event) => setDecision({ ...decision, approvedStart: event.target.value })}/></label><label>Selesai disetujui<input type="time" value={decision.approvedEnd} onChange={(event) => setDecision({ ...decision, approvedEnd: event.target.value })}/></label></div><label>Alasan keputusan<textarea required value={decision.reason} onChange={(event) => setDecision({ ...decision, reason: event.target.value })}/></label><div><button type="button" className="primary-button" disabled={busy || decision.reason.length < 3} onClick={() => void decide("approved")}>Setujui</button> <button type="button" className="danger-button" disabled={busy || decision.reason.length < 3} onClick={() => void decide("rejected")}>Tolak</button></div></div>}
    </section>
    <section className="payroll-card"><h4>Ringkasan periode & ekspor</h4>{!data.periods.length ? <p className="payroll-state">Belum ada periode.</p> : <div className="payroll-table-wrap"><table><thead><tr><th>Periode</th><th>Outlet</th><th>Status</th><th>Karyawan</th><th>Reguler</th><th>Lembur</th><th>Potongan</th><th>Neto akhir</th><th>Aksi</th></tr></thead><tbody>{data.periods.map((period) => <tr key={period.id}><td>{period.dateFrom}<br/>{period.dateTo}</td><td>{period.outletName}</td><td>{period.status}</td><td>{period.employeeCount}</td><td>{formatMoney(period.regularAmount)}</td><td>{formatMoney(period.overtimeAmount)}</td><td>{formatMoney(period.deductionsAmount)}</td><td>{formatMoney(period.finalNetAmount)}</td><td><button type="button" className="secondary-button" onClick={() => { setSelectedPeriod(period.id); void load(period.id); }}>{period.status === "locked" ? "Lihat slip" : "Pratinjau"}</button>{period.status === "locked" && <> <a className="payroll-link-button" href={`/api/operations/payroll/export?periodId=${encodeURIComponent(period.id)}`}>CSV</a></>}</td></tr>)}</tbody></table></div>}</section>
    {data.slips.length > 0 && <section className="payroll-card"><h4>Slip terkunci</h4><SlipTable slips={data.slips}/><form className="payroll-adjustment" onSubmit={submitAdjustment}><h5>Penyesuaian pasca-kunci</h5><label>Slip<select required value={adjustment.slipId} onChange={(event) => setAdjustment({ ...adjustment, slipId: event.target.value })}><option value="">Pilih slip</option>{data.slips.map((slip) => <option key={slip.id} value={slip.id}>{slip.snapshot.employee.code} — {slip.snapshot.employee.name}</option>)}</select></label><div className="payroll-two"><label>Nilai bertanda<input required type="number" value={adjustment.amount} onChange={(event) => setAdjustment({ ...adjustment, amount: event.target.value })}/><small>Gunakan minus untuk pengurangan.</small></label><label>Alasan<textarea required minLength={3} value={adjustment.reason} onChange={(event) => setAdjustment({ ...adjustment, reason: event.target.value })}/></label></div><button className="primary-button" disabled={busy}>Tambahkan penyesuaian</button></form></section>}
  </section>;
}

function SlipTable({ slips }: { slips: Slip[] }) {
  return <div className="payroll-table-wrap"><table>
    <thead><tr><th>Karyawan</th><th>Skema</th><th>Lembur disetujui / aktual / dibayar</th><th>Reguler</th><th>Lembur</th><th>Potongan</th><th>Neto awal</th><th>Penyesuaian</th><th>Neto akhir</th></tr></thead>
    <tbody>{slips.map((slip) => {
      const { employee, currency, totals, items } = slip.snapshot;
      const deductions = items.filter((item) => item.deductionReason);
      const salaryScheme = slip.snapshot.salaryScheme ?? "daily";
      const monthlySalaries = [...new Set(items.map((item) => item.monthlyBaseSalary).filter((value): value is number => value != null))];
      return <tr key={slip.id}>
        <td>{employee.name}<small>{employee.code}</small></td>
        <td>{salaryScheme === "monthly" ? "Bulanan" : salaryScheme === "mixed" ? "Campuran" : "Harian"}{monthlySalaries.length > 0 && <small>{monthlySalaries.map((value) => formatMoney(value, currency)).join(" / ")}</small>}</td>
        <td>{hours(totals.approvedOvertimeMinutes)} / {hours(totals.actualOvertimeMinutes)} / {hours(totals.payableOvertimeMinutes)}</td>
        <td>{formatMoney(totals.regularAmount, currency)}</td>
        <td>{formatMoney(totals.overtimeAmount, currency)}</td>
        <td>{formatMoney(totals.deductionsAmount, currency)}
          {deductions.length > 0 && <details className="payroll-help"><summary>Rincian potongan</summary>
            {deductions.map((item) => <p key={item.workDate}>{item.workDate} · {item.deductionReason} · {formatMoney(item.deductionsAmount, currency)}</p>)}
          </details>}
        </td>
        <td>{formatMoney(slip.originalNetAmount, currency)}</td>
        <td>{formatMoney(slip.adjustmentTotal ?? 0, currency)}</td>
        <td><strong>{formatMoney(slip.finalNetAmount ?? slip.originalNetAmount, currency)}</strong></td>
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
  return <section className="payroll-panel payroll-employee" aria-labelledby="payroll-employee-title"><div className="section-toolbar"><h2 className="section-heading" id="payroll-employee-title">Payroll</h2><button type="button" className="secondary-button payroll-icon-button" onClick={() => void load()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div>{error && <p className="form-error" role="alert">{error}</p>}{loading && <p className="payroll-state" role="status">Memuat payroll…</p>}
    <div className="payroll-metrics" aria-label="Ringkasan payroll saya"><article><span><UiIcon name="coffee" size={18}/></span><div><small>Istirahat</small><strong className="payroll-metric-text">{data.openBreak?"Aktif":"Tidak aktif"}</strong></div></article><article><span><UiIcon name="clock" size={18}/></span><div><small>Lembur menunggu</small><strong>{data.overtime.filter((item)=>item.status==="pending").length}</strong></div></article><article><span><UiIcon name="file" size={18}/></span><div><small>Slip terkunci</small><strong>{data.slips.length}</strong></div></article></div>
    <section className="payroll-card"><div className="payroll-heading"><div><h4>Istirahat</h4><p>{data.openBreak ? `Dimulai ${new Date(data.openBreak.startedAt).toLocaleTimeString("id-ID")} · ${data.openBreak.workDate}` : "Tidak ada istirahat aktif."}</p></div><button type="button" className={data.openBreak ? "danger-button" : "primary-button"} disabled={busy} onClick={() => void action({ action: data.openBreak ? "end-break" : "start-break" })}>{data.openBreak ? "Akhiri istirahat" : "Mulai istirahat"}</button></div><p className="payroll-warning">Istirahat mengurangi jam yang dibayar. Akhiri istirahat sebelum check-out.</p></section>
    <form className="payroll-card" onSubmit={requestOvertime}><h4>Ajukan lembur</h4><div className="payroll-three"><label>Tanggal roster<input required type="date" value={form.workDate} onChange={(event) => setForm({ ...form, workDate: event.target.value })}/></label><label>Mulai<input required type="time" value={form.start} onChange={(event) => setForm({ ...form, start: event.target.value })}/></label><label>Selesai<input required type="time" value={form.end} onChange={(event) => setForm({ ...form, end: event.target.value })}/></label></div><label>Alasan<textarea required minLength={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })}/></label><button className="primary-button" disabled={busy}>Kirim pengajuan</button></form>
    <section className="payroll-card"><h4>Riwayat lembur</h4>{!data.overtime.length ? <p className="payroll-state">Belum ada pengajuan.</p> : data.overtime.map((item) => <article className="payroll-mobile-row" key={item.id}><div><strong>{item.workDate} · {item.requestedStart}–{item.requestedEnd}</strong><p>{item.reason}</p><small>{item.status} · disetujui {hours(item.approvedMinutes)} · aktual {hours(item.actualMinutes)} · dibayar {hours(item.payableMinutes)}</small></div>{item.status === "pending" && <button type="button" className="danger-button" disabled={busy} onClick={() => void action({ action: "cancel-overtime", overtimeId: item.id })}>Batalkan</button>}</article>)}</section>
    <section className="payroll-card"><h4>Slip payroll terkunci</h4>{!data.slips.length ? <p className="payroll-state">Belum ada slip terkunci.</p> : data.slips.map((slip) => <article className="payroll-slip-card" key={slip.id}><div className="payroll-heading"><div><strong>{slip.snapshot.employee.name}</strong><p>Neto akhir {formatMoney(slip.finalNetAmount, slip.snapshot.currency)}</p></div><a className="payroll-link-button" target="_blank" rel="noreferrer" href={`/api/v1/mobile/payroll/slips/${encodeURIComponent(slip.id)}/print`}>Cetak slip</a></div><dl><div><dt>Reguler</dt><dd>{formatMoney(slip.snapshot.totals.regularAmount, slip.snapshot.currency)}</dd></div><div><dt>Lembur</dt><dd>{formatMoney(slip.snapshot.totals.overtimeAmount, slip.snapshot.currency)}</dd></div><div><dt>Potongan</dt><dd>{formatMoney(slip.snapshot.totals.deductionsAmount, slip.snapshot.currency)}</dd></div><div><dt>Neto awal</dt><dd>{formatMoney(slip.originalNetAmount, slip.snapshot.currency)}</dd></div><div><dt>Penyesuaian</dt><dd>{formatMoney(slip.adjustmentTotal, slip.snapshot.currency)}</dd></div></dl><details><summary>Rincian hari dan penyesuaian</summary>{slip.snapshot.items.map((item) => <p key={item.workDate}><strong>{item.workDate}</strong> · reguler aktual/dibayar {hours(item.actualRegularMinutes)}/{hours(item.payableRegularMinutes)} · lembur disetujui/aktual/dibayar {hours(item.approvedOvertimeMinutes)}/{hours(item.actualOvertimeMinutes)}/{hours(item.payableOvertimeMinutes)}{item.absenceKind ? ` · ${item.absenceKind} ${item.absencePaid ? "dibayar" : "tidak dibayar"}` : ""}</p>)}{slip.adjustments.map((entry) => <p key={entry.id}>{entry.reason}: {formatMoney(entry.amount, slip.snapshot.currency)}</p>)}</details></article>)}</section>
  </section>;
}
