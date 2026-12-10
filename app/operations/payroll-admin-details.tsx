import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { OvertimeEntry, PayrollPreview, PayrollSlip } from "../../db/payroll-store";
import { UiIcon, type UiIconName } from "../ui-icon";
import { RupiahInput } from "./rupiah-input";
import { formatDisplayDate, formatDisplayDateRange, shiftDate } from "./time";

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
  return spans;
}

function formatUncoveredSummary(dates: string[]) {
  const spans = formatDateSpans(dates);
  if (spans.length <= 2) return { summary: `Belum ada gaji pokok pada ${spans.join(", ")}`, full: spans.join(", ") };
  return {
    summary: `Belum ada gaji pokok di ${dates.length} hari kerja (${formatDisplayDateRange(dates[0], dates[dates.length - 1])})`,
    full: spans.join(", "),
  };
}

export function employeeInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts.length === 1 ? parts[0].slice(0, 2).toUpperCase() : `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

type SaveFields = (fields: Record<string, unknown>) => Promise<void>;
type SlipRow = PayrollPreview["slips"][number] & Partial<Pick<PayrollSlip, "adjustmentTotal" | "finalNetAmount" | "adjustments">>;
type OpenSlip = (employeeId: string, kind: "slip" | "addition" | "correction") => void;

export function PayrollSlipList({ slips, canAdd, canCorrect, flush, periodId, uncoveredByEmployee, onOpen }: {
  slips: SlipRow[]; canAdd?: boolean; canCorrect?: boolean; flush?: boolean; periodId?: string; uncoveredByEmployee?: Map<string, string[] | undefined>; onOpen: OpenSlip;
}) {
  const showMealColumn = slips.some(({ snapshot }) => (snapshot.totals?.mealAllowanceAmount ?? 0) > 0);
  return <div className={`table-wrap payroll-table-wrap${flush ? " is-flush" : ""}`} role="region" aria-label="Gaji per karyawan" tabIndex={0}>
    <table className="payroll-slip-table">
      <thead>
        <tr>
          <th scope="col">Karyawan</th>
          <th scope="col" className="table-number">Gaji pokok</th>
          <th scope="col" className="table-number">Lembur</th>
          {showMealColumn && <th scope="col" className="table-number">Uang makan</th>}
          <th scope="col" className="table-number">Potongan</th>
          <th scope="col" className="table-number">Bonus</th>
          <th scope="col" className="table-number">Gaji bersih</th>
          <th scope="col" className="table-action"><span className="sr-only">Aksi</span></th>
        </tr>
      </thead>
      <tbody>
        {slips.map(({ employeeId, snapshot, originalNetAmount, finalNetAmount, adjustmentTotal }, index) => {
          const currency = snapshot.currency ?? "IDR";
          const totals = snapshot.totals ?? {};
          const isUncovered = uncoveredByEmployee?.has(employeeId) ?? false;
          const regularAmount = totals.regularAmount;
          const overtimeAmount = totals.overtimeAmount ?? 0;
          const mealAmount = totals.mealAllowanceAmount ?? 0;
          const deductionsAmount = totals.deductionsAmount ?? 0;
          const additionsAmount = totals.additionsAmount ?? 0;
          const adjustment = adjustmentTotal ?? 0;
          return (
            <tr key={employeeId}>
              <td>
                <div className="employee-identity">
                  <span className="employee-initials" data-tone={index % 4} aria-hidden="true">{employeeInitials(snapshot.employee.name)}</span>
                  <div className="payroll-slip-cell-identity">
                    <div className="payroll-slip-name-row">
                      <strong>{snapshot.employee.name}</strong>
                      {isUncovered && <span className="payroll-chip warning">Gaji belum penuh</span>}
                    </div>
                    <small>{snapshot.employee.code} · {snapshot.employee.position}</small>
                    {Boolean(snapshot.additions?.length) && (
                      <div className="payroll-slip-additions-tags">
                        {snapshot.additions?.map((item) => (
                          <span key={item.id} className="payroll-chip good">
                            {item.label} · {formatMoney(item.amount, currency)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </td>
              <td className="table-number">{regularAmount != null ? formatMoney(regularAmount, currency) : "-"}</td>
              <td className="table-number">
                {overtimeAmount > 0 ? <span className="is-good">+{formatMoney(overtimeAmount, currency)}</span> : <span className="is-muted">Rp 0</span>}
              </td>
              {showMealColumn && (
                <td className="table-number">
                  {mealAmount > 0 ? <span className="is-good">+{formatMoney(mealAmount, currency)}</span> : <span className="is-muted">Rp 0</span>}
                </td>
              )}
              <td className="table-number">
                {deductionsAmount > 0 ? <span className="is-danger">−{formatMoney(deductionsAmount, currency)}</span> : <span className="is-muted">Rp 0</span>}
              </td>
              <td className="table-number">
                {additionsAmount > 0 ? <span className="is-primary">+{formatMoney(additionsAmount, currency)}</span> : <span className="is-muted">Rp 0</span>}
              </td>
              <td className="table-number">
                <strong>{formatMoney(finalNetAmount ?? originalNetAmount, currency)}</strong>
                {adjustment !== 0 && <small>Koreksi {signedMoney(adjustment, currency)}</small>}
              </td>
              <td className="table-action">
                <div className="row-actions">
                  {canAdd && (
                    <button type="button" className="secondary-button payroll-add-shortcut payroll-btn-bonus"
                      aria-label={`Tambah gaji untuk ${snapshot.employee.name}`} onClick={() => onOpen(employeeId, "addition")}>
                      <UiIcon name="plus" size={15}/> Bonus
                    </button>
                  )}
                  {canCorrect && (
                    <button type="button" className="secondary-button payroll-btn-correct"
                      aria-label={`Koreksi slip gaji ${snapshot.employee.name}`} onClick={() => onOpen(employeeId, "correction")}>
                      <UiIcon name="edit" size={15}/> Koreksi
                    </button>
                  )}
                  {!periodId && (
                    <button type="button" className="secondary-button" aria-label={`Rincian gaji ${snapshot.employee.name}`} onClick={() => onOpen(employeeId, "slip")}>
                      <UiIcon name="file" size={15}/> Rincian
                    </button>
                  )}
                  {periodId && (
                    <a className="secondary-button payroll-btn-pdf" target="_blank" rel="noreferrer"
                      aria-label={`Unduh PDF gaji ${snapshot.employee.name}`} title="Buka / Unduh PDF"
                      href={`/api/operations/payroll/pdf?periodId=${encodeURIComponent(periodId)}&employeeId=${encodeURIComponent(employeeId)}`}>
                      <UiIcon name="download" size={15}/> PDF
                    </a>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>;
}

export function PayrollTotal({ amount, partial, hint, children }: { amount: number; partial?: boolean; hint?: string; children?: ReactNode }) {
  return <div className="payroll-total">
    <div>
      <span>{partial ? "Total estimasi sementara" : "Total gaji bersih"}</span>
      <strong>{formatMoney(amount)}</strong>
      {hint && <small className="payroll-total-hint">{hint}</small>}
    </div>
    {children}
  </div>;
}

export function PreviewResults({ preview, busy, canEdit, onSettings, onSetupEmployeeRate, onEndEmployeeRate, onReviewRequests, onOpenSlip, onLock, onRemoveUnassigned }: {
  preview: PayrollPreview; busy: boolean; canEdit: boolean; onSettings: () => void;
  onSetupEmployeeRate?: (employeeId: string, uncoveredWorkDates?: string[]) => void;
  onEndEmployeeRate?: (employeeId: string) => void;
  onReviewRequests: (requests: NonNullable<PayrollPreview["pendingRequests"]>) => void;
  onOpenSlip: OpenSlip; onLock: () => void; onRemoveUnassigned: (id: string) => void;
}) {
  const { period, missingRateEmployees, inactiveMonthlyEmployees, unassignedAdditions, slips, pendingRequests, attendanceReview } = preview;
  const mealAllowanceAmount = slips.reduce((total, slip) => total + (slip.snapshot.totals.mealAllowanceAmount ?? 0), 0);
  const additionsAmount = slips.reduce((total, slip) => total + (slip.snapshot.totals.additionsAmount ?? 0), 0);
  const rateIssues = missingRateEmployees.length > 0 || inactiveMonthlyEmployees.length > 0;
  const timingNotice = attendanceReview.periodOpen || attendanceReview.openShiftDate !== null;
  const unpairedIssue = attendanceReview.unpaired.length > 0;
  const hasBlockers = rateIssues || unpairedIssue || pendingRequests !== null || unassignedAdditions.length > 0;
  const actionableCount = missingRateEmployees.length
    + inactiveMonthlyEmployees.length
    + (pendingRequests?.pendingWorkforce ?? 0)
    + attendanceReview.unpaired.length
    + unassignedAdditions.length;
  const uncoveredByEmployee = new Map(missingRateEmployees.map(({ id, uncoveredWorkDates }) => [id, uncoveredWorkDates]));
  const showSettingsFallback = canEdit && ((missingRateEmployees.length > 0 && !onSetupEmployeeRate) || (inactiveMonthlyEmployees.length > 0 && !onEndEmployeeRate));
  const lockBlockerHint = !canEdit || !hasBlockers ? undefined
    : missingRateEmployees.length > 0 ? "Lengkapi gaji pokok di atas sebelum mengunci periode."
      : inactiveMonthlyEmployees.length > 0 ? "Isi tanggal berakhir karyawan nonaktif terlebih dahulu."
        : pendingRequests ? "Putuskan pengajuan karyawan yang menunggu terlebih dahulu."
          : unpairedIssue ? "Perbaiki absensi yang belum lengkap terlebih dahulu."
            : "Hapus atau perbaiki tambahan gaji tanpa slip terlebih dahulu.";

  return <div className="payroll-workspace" aria-label="Tinjau hasil hitung gaji">
    <div className="payroll-hero-row">
      <section className="payroll-hero" aria-label="Ringkasan penggajian">
        <div className="payroll-hero-head">
          <div>
            <h2>{period.outletName}</h2>
            <p>{formatDisplayDateRange(period.dateFrom, period.dateTo)}</p>
          </div>
          <span className={`payroll-hero-pill ${hasBlockers ? "is-pending" : "is-ready"}`}>
            {hasBlockers ? "Belum siap dikunci" : "Siap dikunci"}
          </span>
        </div>

        <div className="payroll-hero-amount">
          <span>{hasBlockers ? "Estimasi gaji bersih" : "Total gaji bersih"}</span>
          <strong className={(period.finalNetAmount ?? 0) < 0 ? "is-negative" : undefined}>{formatMoney(period.finalNetAmount ?? 0)}</strong>
          {timingNotice && (
            <p className="payroll-hero-note">
              <UiIcon name="clock" size={14}/>
              {attendanceReview.periodOpen ? (
                <span><strong>Bulan gaji masih berjalan</strong> · Anda tetap dapat mengunci kapan saja bila hitungan sudah final.</span>
              ) : attendanceReview.openShiftDate && (
                <span><strong>Shift masih berlangsung</strong> · Shift {formatDisplayDate(attendanceReview.openShiftDate)} belum selesai. Tetap bisa dikunci kapan saja.</span>
              )}
            </p>
          )}
        </div>

        <dl className="payroll-hero-metrics" aria-label="Ringkasan total periode">
          <div><dt><UiIcon name="users" size={13}/> Karyawan</dt><dd>{slips.length} orang</dd></div>
          <div><dt><UiIcon name="wallet" size={13}/> Gaji pokok</dt><dd>{formatMoney(period.regularAmount ?? 0)}</dd></div>
          <div>
            <dt><UiIcon name="clock" size={13}/> Lembur</dt>
            <dd className={(period.overtimeAmount ?? 0) > 0 ? undefined : "is-muted"}>
              {(period.overtimeAmount ?? 0) > 0 ? `+${formatMoney(period.overtimeAmount ?? 0)}` : "Rp 0"}
            </dd>
          </div>
          <div>
            <dt><UiIcon name="coffee" size={13}/> Uang makan</dt>
            <dd className={mealAllowanceAmount > 0 ? undefined : "is-muted"}>
              {mealAllowanceAmount > 0 ? `+${formatMoney(mealAllowanceAmount)}` : "Rp 0"}
            </dd>
          </div>
          <div>
            <dt><UiIcon name="shield" size={13}/> Potongan</dt>
            <dd className={(period.deductionsAmount ?? 0) > 0 ? "is-coral" : "is-muted"}>
              {(period.deductionsAmount ?? 0) > 0 ? `−${formatMoney(period.deductionsAmount ?? 0)}` : "Rp 0"}
            </dd>
          </div>
          <div>
            <dt><UiIcon name="plus" size={13}/> Bonus</dt>
            <dd className={additionsAmount > 0 ? "is-sky" : "is-muted"}>
              {additionsAmount > 0 ? `+${formatMoney(additionsAmount)}` : "Rp 0"}
            </dd>
          </div>
        </dl>
      </section>

      <section className="payroll-card payroll-action-card" aria-label="Kesiapan dan tindakan">
        <div className="payroll-action-head">
          <h3 className="payroll-card-title"><span className="payroll-title-icon"><UiIcon name={hasBlockers ? "clock" : "check"} size={16}/></span>{actionableCount > 0 ? "Perlu diselesaikan" : hasBlockers ? "Status periode" : "Siap diterbitkan"}</h3>
          {actionableCount > 0 && <span className="payroll-action-total">{actionableCount}</span>}
        </div>

        <div className="payroll-action-list">
          {missingRateEmployees.length > 0 && (
            <div className="payroll-action-group is-danger">
              <div className="payroll-action-group-head">
                <span className="payroll-action-count is-danger">{missingRateEmployees.length}</span>
                <div>
                  <b>Gaji pokok belum lengkap</b>
                </div>
                {showSettingsFallback && <button type="button" className="ghost-button payroll-inline-action" disabled={busy} onClick={onSettings}>Buka pengaturan gaji</button>}
              </div>
              <ul className="payroll-action-rows">
                {missingRateEmployees.map(({ id, code, name, uncoveredWorkDates }) => {
                  const uncovered = uncoveredWorkDates?.length ? formatUncoveredSummary(uncoveredWorkDates) : null;
                  return <li className="payroll-action-row" key={id}>
                    <div className="payroll-action-row-info">
                      <strong>{name} · {code}</strong>
                      <small title={uncovered?.full}>{uncovered ? uncovered.summary : "Gaji pokok bulanan belum diatur pada periode ini."}</small>
                    </div>
                    {canEdit && onSetupEmployeeRate && (
                      <button type="button" className="primary-button payroll-inline-action" disabled={busy} onClick={() => onSetupEmployeeRate(id, uncoveredWorkDates)}>
                        <UiIcon name="edit" size={14}/> Isi gaji
                      </button>
                    )}
                  </li>;
                })}
              </ul>
            </div>
          )}

          {inactiveMonthlyEmployees.length > 0 && (
            <div className="payroll-action-group is-warning">
              <div className="payroll-action-group-head">
                <span className="payroll-action-count is-warning">{inactiveMonthlyEmployees.length}</span>
                <div>
                  <b>Karyawan nonaktif</b>
                  <small>Isi tanggal terakhir dibayar.</small>
                </div>
                {!onEndEmployeeRate && missingRateEmployees.length === 0 && canEdit && (
                  <button type="button" className="ghost-button payroll-inline-action" disabled={busy} onClick={onSettings}>Buka pengaturan gaji</button>
                )}
              </div>
              <ul className="payroll-action-rows">
                {inactiveMonthlyEmployees.map(({ id, code, name }) => (
                  <li className="payroll-action-row" key={id}>
                    <div className="payroll-action-row-info">
                      <strong>{name} · {code}</strong>
                      <small>Berhenti di hari kerja terakhir.</small>
                    </div>
                    {canEdit && onEndEmployeeRate && (
                      <button type="button" className="secondary-button payroll-inline-action" disabled={busy} onClick={() => onEndEmployeeRate(id)}>
                        Isi tanggal berakhir
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {pendingRequests && (
            <div className="payroll-action-group is-warning">
              <div className="payroll-action-group-head">
                <span className="payroll-action-count is-warning">{pendingRequests.pendingWorkforce}</span>
                <div>
                  <b>Pengajuan menunggu</b>
                  <small>{pendingRequests.pendingWorkforce} pengajuan perlu diputuskan sebelum slip gaji diterbitkan.</small>
                </div>
              </div>
              <div className="payroll-action-row-actions">
                <button type="button" className="secondary-button payroll-inline-action" disabled={busy} onClick={() => onReviewRequests(pendingRequests)}>Tinjau pengajuan</button>
              </div>
            </div>
          )}

          {unpairedIssue && (
            <div className="payroll-action-group is-warning">
              <div className="payroll-action-group-head">
                <span className="payroll-action-count is-warning">{attendanceReview.unpaired.length}</span>
                <div>
                  <b>Absensi belum lengkap</b>
                  <small>Perbaiki absen masuk/pulang yang belum berpasangan.</small>
                </div>
              </div>
              <div className="payroll-action-tags">
                {attendanceReview.unpaired.map(({ employeeId, employeeName, workDate }) => (
                  <span className="payroll-chip warning" key={`${employeeId}:${workDate}`}>
                    {employeeName} · {formatDisplayDate(workDate)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {unassignedAdditions.length > 0 && (
            <div className="payroll-action-group is-warning">
              <div className="payroll-action-group-head">
                <span className="payroll-action-count is-warning">{unassignedAdditions.length}</span>
                <div>
                  <b>Tambahan tanpa slip</b>
                  <small>Hapus bonus untuk karyawan tanpa slip.</small>
                </div>
              </div>
              <ul className="payroll-action-rows">
                {unassignedAdditions.map(({ id, label, amount, employeeName }) => (
                  <li className="payroll-action-row" key={id}>
                    <div className="payroll-action-row-info">
                      <strong>{employeeName}</strong>
                      <small>{label} · {formatMoney(amount)}</small>
                    </div>
                    {canEdit && <button type="button" className="secondary-button payroll-inline-action" disabled={busy} onClick={() => onRemoveUnassigned(id)}>Hapus</button>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {actionableCount === 0 && (
            <>
              <div className="payroll-action-ready is-good">
                <span className="payroll-action-count is-good">
                  <UiIcon name="check" size={16}/>
                </span>
                <div>
                  <b>Semua data sudah lengkap</b>
                  <small>
                    {timingNotice
                      ? "Periode masih berjalan, namun slip sudah siap diterbitkan & dikunci kapan saja."
                      : "Periksa daftar gaji di bawah, lalu kunci periode untuk menerbitkan slip final."}
                  </small>
                </div>
              </div>
              <ul className="payroll-readiness-checklist" aria-label="Checklist kesiapan periode">
                <li><UiIcon name="check" size={14}/><span>Hak gaji seluruh karyawan lengkap</span></li>
                <li><UiIcon name="check" size={14}/><span>Absensi masuk &amp; pulang berpasangan</span></li>
                <li><UiIcon name="check" size={14}/><span>Tidak ada pengajuan menunggu</span></li>
              </ul>
            </>
          )}
        </div>

        {slips.length > 0 && canEdit && (
          <div className="payroll-action-footer">
            <button type="button" className="primary-button full" disabled={busy || hasBlockers} onClick={onLock}>Kunci periode</button>
            {lockBlockerHint && actionableCount > 0 && <small className="payroll-total-hint">{lockBlockerHint}</small>}
          </div>
        )}
      </section>
    </div>

    <section className="payroll-card payroll-shell-card" aria-label="Daftar gaji karyawan">
      <div className="payroll-shell-head">
        <div>
          <h3>Daftar gaji karyawan</h3>
          <p className="payroll-help">Klik Bonus untuk insentif tambahan atau PDF untuk melihat rincian slip lengkap.</p>
        </div>
        <div className="payroll-shell-tools">
          <span className="payroll-chip">{slips.length} karyawan</span>
          {slips.length > 0 && period.id && (
            <a className="secondary-button payroll-inline-action payroll-btn-pdf" target="_blank" rel="noreferrer"
              href={`/api/operations/payroll/pdf?periodId=${encodeURIComponent(period.id)}`}>
              <UiIcon name="download" size={15}/> Unduh semua PDF
            </a>
          )}
        </div>
      </div>
      {slips.length ? <PayrollSlipList slips={slips} flush periodId={period.id} canAdd={canEdit} uncoveredByEmployee={uncoveredByEmployee} onOpen={onOpenSlip}/> : <p className="empty-state">Belum ada gaji yang bisa dihitung pada periode ini.</p>}
    </section>
  </div>;
}

export function PayrollDialog({ title, context, icon, size = "md", busy, error, onClose, children }: {
  title: string; context: string; icon?: UiIconName; size?: "sm" | "md" | "lg"; busy: boolean; error: string; onClose: () => void; children: ReactNode;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => { modal.current?.showModal(); }, []);
  useEffect(() => {
    modal.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [title]);
  return <dialog ref={modal} className={`crud-modal payroll-dialog payroll-dialog--${size}`} aria-labelledby={titleId}
    onCancel={(event) => { if (busy) event.preventDefault(); }} onClose={onClose}>
    <div className="modal-header payroll-dialog-head">
      <div className="payroll-dialog-title-wrap">
        {icon && <span className="payroll-dialog-icon"><UiIcon name={icon} size={18}/></span>}
        <div>
          <h3 ref={heading} tabIndex={-1} id={titleId}>{title}</h3>
          <p className="modal-context">{context}</p>
        </div>
      </div>
      <button type="button" className="modal-close" aria-label="Tutup" disabled={busy} onClick={() => modal.current?.close()}><UiIcon name="close" size={18}/></button>
    </div>
    <div className="modal-confirm payroll-dialog-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {children}
    </div>
  </dialog>;
}

export function OvertimeDetails({ item }: { item: OvertimeEntry }) {
  const attendanceTimestamp = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium", timeStyle: "long", timeZone: item.workTimezone,
  });
  return <>
    <p>{formatDisplayDate(item.workDate)}</p>
    <dl className="payroll-breakdown">
      <div><dt>Akhir jadwal</dt><dd><time dateTime={item.scheduledEnd}>{attendanceTimestamp.format(new Date(item.scheduledEnd))}</time></dd></div>
      <div><dt>Absen masuk</dt><dd><time dateTime={item.checkIn}>{attendanceTimestamp.format(new Date(item.checkIn))}</time></dd></div>
      <div><dt>Absen pulang</dt><dd><time dateTime={item.checkOut}>{attendanceTimestamp.format(new Date(item.checkOut))}</time></dd></div>
      <div><dt>Lembur dibayar</dt><dd>{hours(item.payableMinutes)}</dd></div>
    </dl>
  </>;
}

const additionQuickLabels = [
  "Bonus target",
  "Insentif shift",
  "Uang transport",
  "Tunjangan kerajinan",
] as const;

function PayrollAdditions({ slip, busy, onChange }: { slip: SlipRow; busy: boolean; onChange: SaveFields }) {
  const [form, setForm] = useState({ label: "", amount: "", additionId: "" });
  const description = useRef<HTMLInputElement>(null);
  const clearFields = () => setForm({ label: "", amount: "", additionId: "" });
  const additions = slip.snapshot.additions ?? [];
  const currency = slip.snapshot.currency ?? "IDR";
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
    <form className="payroll-dialog-section payroll-pane" onSubmit={submit}>
      <div className="payroll-two">
        <label>Keterangan<input ref={description} required maxLength={120} placeholder="Contoh: Bonus capai target" disabled={busy} value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })}/></label>
        <label>Nominal (Rp)<RupiahInput min={1} disabled={busy} value={form.amount} onChange={(amount) => setForm({ ...form, amount })}/></label>
      </div>
      {!form.additionId && (
        <div className="payroll-date-presets" role="group" aria-label="Pilihan cepat keterangan bonus">
          {additionQuickLabels.map((preset) => (
            <button key={preset} type="button" className="payroll-quick-pill is-compact" aria-pressed={form.label === preset} disabled={busy}
              onClick={() => setForm({ ...form, label: preset })}>
              {preset}
            </button>
          ))}
        </div>
      )}
      <div className="payroll-dialog-actions payroll-dialog-actions--flush">
        {form.additionId && <button type="button" className="secondary-button payroll-inline-action" disabled={busy} onClick={clearFields}>Batal edit</button>}
        <button className="primary-button payroll-inline-action" disabled={busy || !form.label.trim() || !form.amount}>
          <UiIcon name={form.additionId ? "check" : "plus"} size={15}/> {form.additionId ? "Simpan perubahan" : "Tambah bonus"}
        </button>
      </div>
    </form>
    {additions.length > 0 ? (
      <ul className="payroll-addition-list">
        {additions.map((entry) => (
          <li className="payroll-addition-item" key={entry.id}>
            <div className="payroll-addition-info">
              <strong>{entry.label}</strong>
              <span className="is-primary">+{formatMoney(entry.amount, currency)}</span>
            </div>
            <div className="row-actions">
              <button type="button" className="secondary-button payroll-inline-action" disabled={busy} aria-label={`Edit ${entry.label}`} onClick={() => {
                setForm({ label: entry.label, amount: String(entry.amount), additionId: entry.id });
                description.current?.focus();
              }}>Edit</button>
              <button type="button" className="secondary-button danger payroll-inline-action" disabled={busy} aria-label={`Hapus ${entry.label}`} onClick={async () => {
                try {
                  await onChange({ action: "delete-earning", additionId: entry.id });
                  if (form.additionId === entry.id) clearFields();
                } catch {}
              }}>Hapus</button>
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <p className="payroll-modal-empty">Belum ada bonus atau tambahan gaji di periode ini.</p>
    )}
  </div>;
}

export function EmployeeSlipDetails({ slip, busy, openAdditions, pdfUrl, onAddition, onOpenCorrection }: {
  slip: SlipRow; busy: boolean; openAdditions: boolean; pdfUrl?: string; onAddition?: SaveFields; onOpenCorrection?: () => void;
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
  const overtimeAmount = totals.overtimeAmount ?? 0;
  const mealAllowanceAmount = totals.mealAllowanceAmount ?? 0;
  const deductionsAmount = totals.deductionsAmount ?? 0;
  const additionsAmount = totals.additionsAmount ?? 0;
  return <div className="payroll-pane payroll-slip-detail-stack">
    {!openAdditions && <>
      <div className="payroll-slip-hero">
        <div className="payroll-slip-hero-top">
          <div>
            <span>Gaji bersih</span>
            <strong>{formatMoney(slip.finalNetAmount ?? slip.originalNetAmount, currency)}</strong>
          </div>
          <span className="payroll-hero-pill is-ready">
            {salaryScheme === "monthly" ? "Gaji bulanan" : salaryScheme === "mixed" ? "Campuran (arsip)" : "Harian (arsip)"}
          </span>
        </div>
        <div className="payroll-slip-hero-strip" aria-label="Ringkasan nominal slip">
          <div><span>Gaji pokok</span><b>{formatMoney(totals.regularAmount, currency)}</b></div>
          <div><span>Lembur</span><b className={overtimeAmount > 0 ? "is-good" : "is-muted"}>{overtimeAmount > 0 ? `+${formatMoney(overtimeAmount, currency)}` : "Rp 0"}</b></div>
          <div><span>Bonus &amp; makan</span><b className={(additionsAmount + mealAllowanceAmount) > 0 ? "is-primary" : "is-muted"}>{(additionsAmount + mealAllowanceAmount) > 0 ? `+${formatMoney(additionsAmount + mealAllowanceAmount, currency)}` : "Rp 0"}</b></div>
          <div><span>Potongan</span><b className={deductionsAmount > 0 ? "is-danger" : "is-muted"}>{deductionsAmount > 0 ? `−${formatMoney(deductionsAmount, currency)}` : "Rp 0"}</b></div>
        </div>
      </div>

      <section className="payroll-detail-subcard" aria-label="Rincian komponen gaji">
        <div className="payroll-detail-subcard-head"><UiIcon name="wallet" size={15}/><strong>Komponen gaji</strong></div>
        <dl className="payroll-breakdown">
          <div><dt>{salaryScheme === "monthly" ? "Gaji pokok periode ini" : "Upah periode ini"}</dt><dd>{formatMoney(totals.regularAmount, currency)}</dd></div>
          <div><dt>Upah lembur</dt><dd className={overtimeAmount > 0 ? "is-good" : "is-muted"}>{overtimeAmount > 0 ? `+${formatMoney(overtimeAmount, currency)}` : formatMoney(0, currency)}</dd></div>
          {totals.mealAllowanceAmount != null && <div><dt>Uang makan</dt><dd className={mealAllowanceAmount > 0 ? "is-good" : "is-muted"}>{mealAllowanceAmount > 0 ? `+${formatMoney(mealAllowanceAmount, currency)}` : formatMoney(0, currency)}</dd></div>}
          <div><dt>Potongan</dt><dd className={deductionsAmount > 0 ? "is-danger" : "is-muted"}>{deductionsAmount > 0 ? `−${formatMoney(deductionsAmount, currency)}` : formatMoney(0, currency)}</dd></div>
          <div><dt>Tambahan gaji</dt><dd className={additionsAmount > 0 ? "is-primary" : "is-muted"}>{additionsAmount > 0 ? `+${formatMoney(additionsAmount, currency)}` : formatMoney(0, currency)}</dd></div>
          {Boolean(slip.adjustments?.length) && <div><dt>Gaji bersih awal</dt><dd>{formatMoney(slip.originalNetAmount, currency)}</dd></div>}
        </dl>
      </section>

      {showBaseCalculation && <section className="payroll-detail-subcard" aria-label="Dasar perhitungan gaji pokok">
        <div className="payroll-detail-subcard-head"><UiIcon name="calendar" size={15}/><strong>Dasar perhitungan gaji pokok</strong></div>
        <p className="payroll-help">Gaji bulanan: {Array.from(monthlySalaries, (value) => formatMoney(value, currency)).join(" / ")}.</p>
        <p className="payroll-help">Dihitung: {payableDates.length} dari {calendarDays} hari kalender{payableDates.length ? ` · ${formatDateSpans(payableDates).join(", ")}` : ""}.</p>
      </section>}

      {((totals.approvedOvertimeMinutes ?? 0) > 0 || totals.actualOvertimeMinutes > 0) && <section className="payroll-detail-subcard" aria-label="Jam lembur">
        <div className="payroll-detail-subcard-head"><UiIcon name="clock" size={15}/><strong>Jam lembur</strong></div>
        <dl className="payroll-breakdown">
          <div><dt>Aktual</dt><dd>{hours(totals.actualOvertimeMinutes)}</dd></div>
          <div><dt>Dibayar</dt><dd>{hours(totals.payableOvertimeMinutes)}</dd></div>
          {totals.approvedOvertimeMinutes != null && <div><dt>Persetujuan lembur historis</dt><dd>{hours(totals.approvedOvertimeMinutes)}</dd></div>}
        </dl>
      </section>}

      {deductions.length > 0 && <section className="payroll-detail-subcard" aria-label="Rincian potongan">
        <div className="payroll-detail-subcard-head"><UiIcon name="shield" size={15}/><strong>Rincian potongan ({deductions.length} hari)</strong></div>
        <div className="payroll-detail-summary-row">
          <div>
            <strong>{deductions.length} hari terkena potongan</strong>
            <small>Detail potongan tiap tanggal tersedia lengkap di slip PDF.</small>
          </div>
          <span className="is-danger">−{formatMoney(deductionsAmount, currency)}</span>
        </div>
      </section>}

      {mealDays.length > 0 && <section className="payroll-detail-subcard" aria-label="Rincian uang makan">
        <div className="payroll-detail-subcard-head"><UiIcon name="coffee" size={15}/><strong>Rincian uang makan ({mealDays.length} hari)</strong></div>
        <div className="payroll-detail-summary-row">
          <div>
            <strong>{mealDays.length} hari kerja mendapat uang makan</strong>
            <small>Detail tanggal uang makan tersedia lengkap di slip PDF.</small>
          </div>
          <span className="is-good">+{formatMoney(mealAllowanceAmount, currency)}</span>
        </div>
      </section>}
    </>}
    {onAddition ? (
      editingAdditions && <PayrollAdditions slip={slip} busy={busy} onChange={onAddition}/>
    ) : Boolean(additions?.length) && <section className="payroll-detail-subcard" aria-label="Rincian tambahan gaji">
      <div className="payroll-detail-subcard-head"><UiIcon name="plus" size={15}/><strong>Rincian tambahan gaji</strong></div>
      <ul className="payroll-detail-list">{additions?.map(({ id, label, amount }) => (
        <li key={id}><strong>{label}</strong><span className="is-primary">+{formatMoney(amount, currency)}</span></li>
      ))}</ul>
    </section>}
    {Boolean(slip.adjustments?.length) && <section className="payroll-detail-subcard" aria-label="Koreksi tercatat">
      <div className="payroll-detail-subcard-head"><UiIcon name="edit" size={15}/><strong>Koreksi tercatat · {signedMoney(slip.adjustmentTotal ?? 0, currency)}</strong></div>
      <ul className="payroll-detail-list">{slip.adjustments?.map(({ id, reason, amount }) => (
        <li key={id}><strong>{reason}</strong><span className={amount < 0 ? "is-danger" : "is-good"}>{signedMoney(amount, currency)}</span></li>
      ))}</ul>
    </section>}
    {!openAdditions && (pdfUrl || onAddition || onOpenCorrection) && (
      <div className="payroll-dialog-actions">
        {onAddition && (
          <button type="button" className="secondary-button" aria-expanded={editingAdditions} onClick={() => setEditingAdditions(!editingAdditions)}>
            <UiIcon name={editingAdditions ? "close" : "plus"} size={15}/> {editingAdditions ? "Tutup tambahan gaji" : "Kelola bonus & tambahan"}
          </button>
        )}
        {onOpenCorrection && (
          <button type="button" className="secondary-button" disabled={busy} onClick={onOpenCorrection}>
            <UiIcon name="edit" size={15}/> Koreksi slip
          </button>
        )}
        {pdfUrl && (
          <a className="primary-button" target="_blank" rel="noreferrer" href={pdfUrl}>
            <UiIcon name="download" size={15}/> Buka / Unduh PDF
          </a>
        )}
      </div>
    )}
  </div>;
}

const correctionAmountPresets = [
  ["50000", "50 rb"],
  ["100000", "100 rb"],
  ["200000", "200 rb"],
  ["500000", "500 rb"],
] as const;

const correctionReasonPresets = [
  "Selisih lembur",
  "Revisi potongan absensi",
  "Tunjangan susulan",
  "Kelebihan bayar",
] as const;

export function PayrollCorrection({ currentNet, adjustments, currency = "IDR", busy, onSave, onBack }: {
  currentNet?: number; adjustments?: PayrollSlip["adjustments"]; currency?: string;
  busy: boolean; onSave: (fields: { amount: number; reason: string }) => Promise<void>; onBack: () => void;
}) {
  const [form, setForm] = useState({ direction: "add", amount: "", reason: "" });
  const numericAmount = Number(form.amount) || 0;
  const signedDelta = numericAmount > 0 ? numericAmount * (form.direction === "subtract" ? -1 : 1) : 0;
  const nextNet = currentNet != null ? currentNet + signedDelta : undefined;

  return <form className="payroll-pane payroll-modal-form" onSubmit={async (event) => {
    event.preventDefault();
    if (busy || !numericAmount) return;
    try {
      await onSave({ amount: numericAmount * (form.direction === "subtract" ? -1 : 1), reason: form.reason });
    } catch {}
  }}>
    {currentNet != null && (
      <div className="payroll-correction-summary" aria-live="polite">
        <div>
          <span>Gaji bersih saat ini</span>
          <strong>{formatMoney(currentNet, currency)}</strong>
        </div>
        <div className="payroll-correction-summary-next">
          <span>{signedDelta !== 0 ? "Estimasi setelah koreksi" : "Menunggu nominal"}</span>
          <strong className={signedDelta > 0 ? "is-good" : signedDelta < 0 ? "is-danger" : undefined}>
            {formatMoney(nextNet ?? currentNet, currency)}
          </strong>
          {signedDelta !== 0 && (
            <small className={signedDelta > 0 ? "is-good" : "is-danger"}>{signedMoney(signedDelta, currency)}</small>
          )}
        </div>
      </div>
    )}

    <div className="payroll-form-block payroll-form-block--tinted">
      <div className="payroll-field-stack">
        <span className="payroll-field-caption">Jenis penyesuaian</span>
        <div className="payroll-segment" role="group" aria-label="Jenis koreksi">
          <button type="button" className="payroll-segment-btn is-good" aria-pressed={form.direction === "add"} disabled={busy}
            onClick={() => setForm({ ...form, direction: "add" })}>
            <UiIcon name="plus" size={14}/> Tambah gaji
          </button>
          <button type="button" className="payroll-segment-btn is-danger" aria-pressed={form.direction === "subtract"} disabled={busy}
            onClick={() => setForm({ ...form, direction: "subtract" })}>
            − Kurangi gaji
          </button>
        </div>
      </div>

      <div className="payroll-field-stack">
        <label>Nominal koreksi (Rp)<RupiahInput min={1} disabled={busy} value={form.amount} onChange={(amount) => setForm({ ...form, amount })}/></label>
        <div className="payroll-date-presets" role="group" aria-label="Pilih cepat nominal koreksi">
          {correctionAmountPresets.map(([val, label]) => (
            <button key={val} type="button" className="payroll-quick-pill is-compact" aria-pressed={form.amount === val} disabled={busy}
              onClick={() => setForm({ ...form, amount: val })}>
              Rp {label}
            </button>
          ))}
        </div>
      </div>

      <div className="payroll-field-stack payroll-correction-reason">
        <label>Alasan koreksi<textarea rows={2} disabled={busy} required minLength={3} maxLength={500} placeholder="Contoh: Koreksi selisih lembur bulan lalu" value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })}/></label>
        <div className="payroll-date-presets" role="group" aria-label="Pilih cepat alasan koreksi">
          {correctionReasonPresets.map((preset) => (
            <button key={preset} type="button" className="payroll-quick-pill is-compact" aria-pressed={form.reason === preset} disabled={busy}
              onClick={() => setForm({ ...form, reason: preset })}>
              {preset}
            </button>
          ))}
        </div>
      </div>
    </div>

    {Boolean(adjustments?.length) && (
      <section className="payroll-detail-subcard" aria-label="Riwayat koreksi sebelumnya">
        <div className="payroll-detail-subcard-head"><UiIcon name="edit" size={14}/><strong>Koreksi sebelumnya ({adjustments!.length})</strong></div>
        <ul className="payroll-detail-list">
          {adjustments!.map((entry) => (
            <li key={entry.id}>
              <strong>{entry.reason}</strong>
              <span className={entry.amount < 0 ? "is-danger" : "is-good"}>{signedMoney(entry.amount, currency)}</span>
            </li>
          ))}
        </ul>
      </section>
    )}

    <div className="payroll-dialog-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onBack}>Batal</button>
      <button className="primary-button" disabled={busy || !numericAmount || form.reason.trim().length < 3}>
        <UiIcon name="check" size={15}/> Simpan koreksi
      </button>
    </div>
  </form>;
}
