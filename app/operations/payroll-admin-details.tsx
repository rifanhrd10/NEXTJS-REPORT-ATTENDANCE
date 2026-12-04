import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { OvertimeEntry, PayrollPreview, PayrollSlip } from "../../db/payroll-store";
import { UiIcon } from "../ui-icon";
import { RupiahInput } from "./rupiah-input";
import { formatDisplayDate, formatDisplayDateRange, shiftDate } from "./time";

export const overtimeStatus: Record<OvertimeEntry["status"], string> = {
  pending: "Menunggu", approved: "Disetujui", rejected: "Ditolak", cancelled: "Dibatalkan",
};
const hoursFormatter = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupiahFormatter = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export function formatMoney(value: number, currency = "IDR") {
  return (currency === "IDR" ? rupiahFormatter : new Intl.NumberFormat("id-ID", { style: "currency", currency, maximumFractionDigits: 0 })).format(value);
}
export function hours(minutes: number) { return `${hoursFormatter.format(minutes / 60)} jam`; }
function signedMoney(value: number, currency: string) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatMoney(Math.abs(value), currency)}`;
}

function formatDateSpans(dates: string[]) {
  const spans: string[] = [];
  for (let start = 0; start < dates.length;) {
    let end = start;
    while (end + 1 < dates.length && shiftDate(dates[end], 1) === dates[end + 1]) end++;
    spans.push(start === end ? formatDisplayDate(dates[start]) : formatDisplayDateRange(dates[start], dates[end]));
    start = end + 1;
  }
  return spans.join(", ");
}

type SaveFields = (fields: Record<string, unknown>) => Promise<void>;
type SlipRow = PayrollPreview["slips"][number] & Partial<Pick<PayrollSlip, "adjustmentTotal" | "finalNetAmount" | "adjustments">>;
type OpenSlip = (employeeId: string, kind: "slip" | "addition") => void;

export function PayrollSlipList({ slips, canAdd, onOpen }: { slips: SlipRow[]; canAdd?: boolean; onOpen: OpenSlip }) {
  return <ul className="payroll-list payroll-slip-list" aria-label="Gaji per karyawan">
    {slips.map(({ employeeId, snapshot, originalNetAmount, finalNetAmount }) => (
      <li className="payroll-line" key={employeeId}>
        <div><strong>{snapshot.employee.name}</strong><small>{snapshot.employee.code} · {snapshot.employee.position}</small></div>
        <div className="payroll-net"><small>Gaji bersih</small><strong>{formatMoney(finalNetAmount ?? originalNetAmount, snapshot.currency)}</strong></div>
        <div className="row-actions">
          {canAdd && <button type="button" className="secondary-button payroll-add-shortcut"
            aria-label={`Tambah gaji untuk ${snapshot.employee.name}`} onClick={() => onOpen(employeeId, "addition")}>+ Tambahan gaji</button>}
          <button type="button" className="secondary-button" aria-label={`Rincian gaji ${snapshot.employee.name}`} onClick={() => onOpen(employeeId, "slip")}>Rincian</button>
        </div>
      </li>
    ))}
  </ul>;
}

export function PayrollTotal({ amount, partial, children }: { amount: number; partial?: boolean; children?: ReactNode }) {
  return <div className="payroll-total">
    <div><span>{partial ? "Total sementara" : "Total gaji bersih"}</span><strong>{formatMoney(amount)}</strong></div>
    {children}
  </div>;
}

export function PreviewResults({ preview, busy, canEdit, onSettings, onOpenSlip, onLock, onRemoveUnassigned }: {
  preview: PayrollPreview; busy: boolean; canEdit: boolean; onSettings: () => void;
  onOpenSlip: OpenSlip; onLock: () => void; onRemoveUnassigned: (id: string) => void;
}) {
  const { period, missingRateEmployees, inactiveMonthlyEmployees, unassignedAdditions, slips } = preview;
  const mealAllowanceAmount = slips.reduce((total, slip) => total + (slip.snapshot.totals.mealAllowanceAmount ?? 0), 0);
  const hasBlockers = missingRateEmployees.length > 0 || inactiveMonthlyEmployees.length > 0;
  return <section className="payroll-card payroll-preview" aria-label="Hasil hitung gaji">
    <header className="payroll-heading">
      <div><h4>Hasil hitung gaji</h4><p>{period.outletName} · {formatDisplayDateRange(period.dateFrom, period.dateTo)}</p></div>
      {mealAllowanceAmount > 0 && <div><small>Total uang makan</small><div><strong>{formatMoney(mealAllowanceAmount)}</strong></div></div>}
    </header>
    {hasBlockers && <div className="form-error payroll-issue">
      {missingRateEmployees.length > 0 && <div>
        <strong>Tarif gaji pokok belum mencakup periode</strong>
        <ul className="payroll-item-list">{missingRateEmployees.map(({ id, code, name, uncoveredWorkDates }) => <li key={id}>
          <b>{name} · {code}</b> — {uncoveredWorkDates?.length
            ? `Belum tercakup: ${formatDateSpans(uncoveredWorkDates)}`
            : "Tidak ada tarif yang berlaku di periode ini."}
        </li>)}</ul>
      </div>}
      {inactiveMonthlyEmployees.length > 0 && <div><strong>Tanggal terakhir dibayar belum diisi</strong>
        <p>{inactiveMonthlyEmployees.map(({ code, name }) => `${code} ${name}`).join(", ")}</p>
      </div>}
      {canEdit && <button type="button" className="secondary-button" disabled={busy} onClick={onSettings}>Buka pengaturan gaji</button>}
    </div>}
    {unassignedAdditions.length > 0 && <section className="payroll-list" aria-label="Tambahan gaji tanpa slip">
      <p className="payroll-warning">Perbaiki data gaji atau hapus tambahan untuk karyawan yang tidak lagi memiliki slip.</p>
      {unassignedAdditions.map(({ id, label, amount, employeeName }) => <div className="payroll-line" key={id}>
        <div><strong>{employeeName}</strong><small>{label} · {formatMoney(amount)}</small></div>
        {canEdit && <button type="button" className="secondary-button" disabled={busy} onClick={() => onRemoveUnassigned(id)}>Hapus</button>}
      </div>)}
    </section>}
    {slips.length ? <PayrollSlipList slips={slips} canAdd={canEdit} onOpen={onOpenSlip}/> : <p className="empty-state">Belum ada gaji yang bisa dihitung untuk periode ini.</p>}
    {slips.length > 0 && <PayrollTotal amount={period.finalNetAmount} partial={missingRateEmployees.length > 0}>
      {canEdit && <button type="button" className="primary-button" disabled={busy || hasBlockers || unassignedAdditions.length > 0} onClick={onLock}>Kunci periode</button>}
    </PayrollTotal>}
  </section>;
}

export function PayrollDialog({ title, context, busy, error, onClose, children }: {
  title: string; context: string; busy: boolean; error: string; onClose: () => void; children: ReactNode;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => { modal.current?.showModal(); }, []);
  useEffect(() => {
    modal.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [title]);
  return <dialog ref={modal} className="crud-modal payroll-dialog" aria-labelledby={titleId}
    onCancel={(event) => { if (busy) event.preventDefault(); }} onClose={onClose}>
    <div className="modal-header">
      <div><h3 ref={heading} tabIndex={-1} id={titleId}>{title}</h3><p className="modal-context">{context}</p></div>
      <button type="button" className="modal-close" aria-label="Tutup" disabled={busy} onClick={() => modal.current?.close()}><UiIcon name="close" size={19}/></button>
    </div>
    <div className="modal-confirm payroll-dialog-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {children}
    </div>
  </dialog>;
}

function OvertimeBreakdown({ approvedMinutes, actualMinutes, payableMinutes }: Pick<OvertimeEntry, "approvedMinutes" | "actualMinutes" | "payableMinutes">) {
  return <dl className="payroll-breakdown">
    <div><dt>Disetujui</dt><dd>{hours(approvedMinutes)}</dd></div><div><dt>Aktual</dt><dd>{hours(actualMinutes)}</dd></div><div><dt>Dibayar</dt><dd>{hours(payableMinutes)}</dd></div>
  </dl>;
}

export function OvertimeDetails({ item, busy, onDecide }: {
  item: Pick<OvertimeEntry, "requestedStart" | "requestedEnd" | "status" | "reason" | "decisionReason" | "approvedMinutes" | "actualMinutes" | "payableMinutes">;
  busy: boolean; onDecide: SaveFields;
}) {
  const [decision, setDecision] = useState({ approvedStart: item.requestedStart, approvedEnd: item.requestedEnd, reason: "" });
  return <>
    <dl className="payroll-breakdown"><div><dt>Jam diajukan</dt><dd>{item.requestedStart}–{item.requestedEnd}</dd></div>
      <div><dt>Status</dt><dd>{overtimeStatus[item.status]}</dd></div>
    </dl>
    <p>{item.reason}</p>
    {item.status === "pending" ? <form className="payroll-pane" onSubmit={async (event) => {
      event.preventDefault();
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const value = submitter instanceof HTMLButtonElement && submitter.value === "rejected" ? "rejected" : "approved";
      try { await onDecide({ ...decision, decision: value }); } catch {}
    }}>
      <details className="payroll-fold"><summary>Ubah jam yang disetujui</summary>
        <div className="payroll-two">
          <label>Mulai disetujui<input type="time" value={decision.approvedStart} onChange={(event) => setDecision({ ...decision, approvedStart: event.target.value })}/></label>
          <label>Selesai disetujui<input type="time" value={decision.approvedEnd} onChange={(event) => setDecision({ ...decision, approvedEnd: event.target.value })}/></label>
        </div>
      </details>
      <label>Alasan keputusan<textarea required minLength={3} maxLength={500} value={decision.reason} onChange={(event) => setDecision({ ...decision, reason: event.target.value })}/></label>
      <div className="row-actions">
        <button className="primary-button" value="approved" disabled={busy || !decision.approvedStart || !decision.approvedEnd || decision.reason.trim().length < 3}>Setujui</button>
        <button className="secondary-button" value="rejected" disabled={busy || decision.reason.trim().length < 3}>Tolak</button>
      </div>
    </form> : <>
      <OvertimeBreakdown {...item}/>
      {item.decisionReason && <p><strong>Alasan keputusan:</strong> {item.decisionReason}</p>}
    </>}
  </>;
}

function PayrollAdditions({ slip, busy, onChange }: { slip: SlipRow; busy: boolean; onChange: SaveFields }) {
  const [form, setForm] = useState({ label: "", amount: "", additionId: "" });
  const description = useRef<HTMLInputElement>(null);
  const clearFields = () => setForm({ label: "", amount: "", additionId: "" });
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await onChange({
        ...(form.additionId ? { action: "edit-earning", additionId: form.additionId } : { action: "add-earning", employeeId: slip.employeeId }),
        label: form.label, amount: Number(form.amount),
      });
      clearFields();
    } catch {}
  }
  return <div className="payroll-pane" aria-label="Tambahan gaji karyawan">
    <form className="payroll-pane" onSubmit={submit}>
      <div className="payroll-two">
        <label>Keterangan<input ref={description} required maxLength={120} placeholder="Contoh: Bonus capai target" disabled={busy} value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })}/></label>
        <label>Nominal (Rp)<RupiahInput min={1} disabled={busy} value={form.amount} onChange={(amount) => setForm({ ...form, amount })}/></label>
      </div>
      <div className="row-actions">
        <button className="primary-button" disabled={busy || !form.label.trim() || !form.amount}>{form.additionId ? "Simpan perubahan" : "Tambah item"}</button>
        {form.additionId && <button type="button" className="secondary-button" disabled={busy} onClick={clearFields}>Batal edit</button>}
      </div>
    </form>
    {slip.snapshot.additions?.map((entry) => <div className="payroll-line" key={entry.id}>
      <div><strong>{entry.label}</strong><small>{formatMoney(entry.amount, slip.snapshot.currency)}</small></div>
      <div className="row-actions">
        <button type="button" className="secondary-button" disabled={busy} aria-label={`Edit ${entry.label}`} onClick={() => {
          setForm({ label: entry.label, amount: String(entry.amount), additionId: entry.id });
          description.current?.focus();
        }}>Edit</button>
        <button type="button" className="secondary-button" disabled={busy} aria-label={`Hapus ${entry.label}`} onClick={async () => {
          try {
            await onChange({ action: "delete-earning", additionId: entry.id });
            if (form.additionId === entry.id) clearFields();
          } catch {}
        }}>Hapus</button>
      </div>
    </div>)}
  </div>;
}

export function EmployeeSlipDetails({ slip, busy, openAdditions, onAddition, onOpenCorrection }: {
  slip: SlipRow; busy: boolean; openAdditions: boolean; onAddition?: SaveFields; onOpenCorrection?: () => void;
}) {
  const [editingAdditions, setEditingAdditions] = useState(openAdditions);
  const { currency, totals, salaryScheme, items, additions, period } = slip.snapshot;
  const deductions = [];
  const mealDays = [];
  const payableDates: string[] = [];
  const monthlySalaries = new Set<number>();
  if (!openAdditions) for (const item of items) {
    if (item.deductionReason) deductions.push(item);
    if (item.mealAllowanceAmount) mealDays.push(item);
    if (item.monthlyBaseSalary != null) monthlySalaries.add(item.monthlyBaseSalary);
    if (!item.absenceKind || item.absencePaid) payableDates.push(item.workDate);
  }
  const calendarDays = (Date.parse(`${period.dateTo}T00:00:00Z`) - Date.parse(`${period.dateFrom}T00:00:00Z`)) / 86_400_000 + 1;
  const showBaseCalculation = salaryScheme === "monthly" && monthlySalaries.size > 0
    && (monthlySalaries.size > 1 || !monthlySalaries.has(totals.regularAmount) || payableDates.length !== calendarDays);
  return <>
    {!openAdditions && <>
      <dl className="payroll-breakdown">
        {salaryScheme !== "monthly" && <div><dt>Skema</dt><dd>{salaryScheme === "mixed" ? "Campuran (arsip)" : "Harian (arsip)"}</dd></div>}
        <div><dt>{salaryScheme === "monthly" ? "Gaji pokok periode ini" : "Upah periode ini"}</dt><dd>{formatMoney(totals.regularAmount, currency)}</dd></div>
        <div><dt>Upah lembur</dt><dd>{formatMoney(totals.overtimeAmount, currency)}</dd></div>
        {totals.mealAllowanceAmount != null && <div><dt>Uang makan</dt><dd>{formatMoney(totals.mealAllowanceAmount, currency)}</dd></div>}
        <div><dt>Potongan</dt><dd>{formatMoney(totals.deductionsAmount, currency)}</dd></div>
        <div><dt>Tambahan gaji</dt><dd>{formatMoney(totals.additionsAmount ?? 0, currency)}</dd></div>
        {Boolean(slip.adjustments?.length) && <div><dt>Gaji bersih awal</dt><dd>{formatMoney(slip.originalNetAmount, currency)}</dd></div>}
      </dl>
      {showBaseCalculation && <details className="payroll-fold">
        <summary>Dasar perhitungan gaji pokok</summary>
        <p className="payroll-help">Tarif bulanan: {Array.from(monthlySalaries, (value) => formatMoney(value, currency)).join(" / ")}.</p>
        <p className="payroll-help">Dihitung: {payableDates.length} dari {calendarDays} hari kalender{payableDates.length ? ` · ${formatDateSpans(payableDates)}` : ""}.</p>
      </details>}
      {(totals.approvedOvertimeMinutes > 0 || totals.actualOvertimeMinutes > 0) && <details className="payroll-fold"><summary>Jam lembur</summary>
        <OvertimeBreakdown approvedMinutes={totals.approvedOvertimeMinutes} actualMinutes={totals.actualOvertimeMinutes} payableMinutes={totals.payableOvertimeMinutes}/>
      </details>}
      {deductions.length > 0 && <details className="payroll-fold"><summary>Rincian potongan</summary>
        <ul className="payroll-item-list">{deductions.map(({ workDate, deductionReason, deductionsAmount }) => <li key={workDate}>{formatDisplayDate(workDate)} · {deductionReason} · {formatMoney(deductionsAmount, currency)}</li>)}</ul>
      </details>}
      {mealDays.length > 0 && <details className="payroll-fold"><summary>Rincian uang makan · {mealDays.length} hari</summary>
        <ul className="payroll-item-list">{mealDays.map(({ workDate, mealAllowanceAmount }) => <li key={workDate}>{formatDisplayDate(workDate)} · {formatMoney(mealAllowanceAmount ?? 0, currency)}</li>)}</ul>
      </details>}
    </>}
    {onAddition ? <>
      {!openAdditions && <button type="button" className="secondary-button" aria-expanded={editingAdditions} onClick={() => setEditingAdditions(!editingAdditions)}>
        {editingAdditions ? "Tutup tambahan gaji" : "+ Tambahan gaji"}
      </button>}
      {editingAdditions && <PayrollAdditions slip={slip} busy={busy} onChange={onAddition}/>}
    </> : Boolean(additions?.length) && <details className="payroll-fold"><summary>Rincian tambahan gaji</summary>
      <ul className="payroll-item-list">{additions?.map(({ id, label, amount }) => <li key={id}>{label} · {formatMoney(amount, currency)}</li>)}</ul>
    </details>}
    {Boolean(slip.adjustments?.length) && <details className="payroll-fold"><summary>Koreksi tercatat · {signedMoney(slip.adjustmentTotal ?? 0, currency)}</summary>
      <ul className="payroll-item-list">{slip.adjustments?.map(({ id, reason, amount }) => <li key={id}>{reason} · {signedMoney(amount, currency)}</li>)}</ul>
    </details>}
    <div className="payroll-total"><div><span>Gaji bersih</span><strong>{formatMoney(slip.finalNetAmount ?? slip.originalNetAmount, currency)}</strong></div></div>
    {onOpenCorrection && <div className="row-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onOpenCorrection}>Koreksi slip</button></div>}
  </>;
}

export function PayrollCorrection({ busy, onSave, onBack }: {
  busy: boolean; onSave: (fields: { amount: number; reason: string }) => Promise<void>; onBack: () => void;
}) {
  const [form, setForm] = useState({ direction: "add", amount: "", reason: "" });
  return <form className="payroll-pane" onSubmit={async (event) => {
    event.preventDefault();
    if (busy) return;
    try {
      await onSave({ amount: Number(form.amount) * (form.direction === "subtract" ? -1 : 1), reason: form.reason });
    } catch {}
  }}>
    <div className="payroll-two">
      <label>Jenis koreksi<select disabled={busy} value={form.direction} onChange={(event) => setForm({ ...form, direction: event.target.value })}><option value="add">Tambah gaji</option><option value="subtract">Kurangi gaji</option></select></label>
      <label>Nominal (Rp)<RupiahInput min={1} disabled={busy} value={form.amount} onChange={(amount) => setForm({ ...form, amount })}/></label>
    </div>
    <label>Alasan<textarea disabled={busy} required minLength={3} maxLength={500} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })}/></label>
    <div className="row-actions">
      <button className="primary-button" disabled={busy || !form.amount || form.reason.trim().length < 3}>Simpan koreksi</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onBack}>Batal</button>
    </div>
  </form>;
}
