import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { RosterDatePicker, type RosterShiftOptions } from "./roster-date-picker";
import { type RosterDayUpdate, type RosterPlanDay, type RosterSlot, type SavedRosterDay } from "./roster-plan";
import { formatDisplayDate } from "./time";

type DraftChange = RosterPlanDay & { before: SavedRosterDay };
type MonthResult = { month: string; days: SavedRosterDay[]; error?: string };
type Target = { employeeId: string; outletId: string; employeeName?: string; outletName?: string; workDate: string };

export function RosterBatchEditor({ today, target, options, loadDays, onSave, onCancel }: {
  today: string;
  target: Target;
  options: RosterShiftOptions;
  loadDays: (from: string, to: string, employeeId: string, outletId: string, signal: AbortSignal) => Promise<SavedRosterDay[]>;
  onSave: (updates: RosterDayUpdate[], reason: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { employeeId, outletId } = target;
  const [month, setMonth] = useState(`${target.workDate.slice(0, 7)}-01`);
  const [monthResult, setMonthResult] = useState<MonthResult>();
  const [changes, setChanges] = useState<DraftChange[]>([]);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    const last = new Date(`${month}T00:00:00Z`);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    loadDays(month, last.toISOString().slice(0, 10), employeeId, outletId, abort.signal)
      .then((days) => { if (!abort.signal.aborted) setMonthResult({ month, days }); })
      .catch((failure: unknown) => {
        if (!abort.signal.aborted) setMonthResult({ month, days: [], error: failure instanceof Error ? failure.message : "Jadwal gagal dimuat." });
      });
    return () => abort.abort();
  }, [month, employeeId, outletId, loadDays]);

  const result = monthResult?.month === month ? monthResult : undefined;
  const saved = new Map(result?.days.map((day) => [day.workDate, day]));
  const blocked = result?.days.filter((day) => day.blockedReason) ?? [];

  function pick(workDate: string, slot: RosterSlot | null) {
    const current = saved.get(workDate);
    if (!current || current.blockedReason || !slot) return;
    setChanges((draft) => {
      const existing = draft.find((day) => day.workDate === workDate);
      if (existing?.slot === slot) return draft;
      const before = existing?.before ?? current;
      const otherDays = draft.filter((day) => day.workDate !== workDate);
      return before.slot === slot ? otherDays : [...otherDays, { workDate, before, slot }]
        .sort((a, b) => a.workDate.localeCompare(b.workDate));
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !changes.length || !reason.trim()) return;
    setSaving(true);
    setError("");
    try {
      await onSave(changes.map(({ before, slot }) => ({ id: before.id, version: before.version, slot })), reason.trim());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Jadwal gagal disimpan.");
    } finally {
      setSaving(false);
    }
  }

  return <form className="roster-card form-grid roster-edit-form roster-batch-form" onSubmit={save}>
    <h3 ref={heading} tabIndex={-1}>Ubah beberapa tanggal</h3>
    <p className="roster-help roster-span"><strong>{target.employeeName ?? employeeId}</strong> · {target.outletName ?? outletId}</p>
    <div className="roster-batch-workspace roster-span">
      <div className="roster-batch-calendar">
        <RosterDatePicker today={today} days={changes} options={options} onPick={pick} disabled={saving}
          edit={{ month, onMonthChange: setMonth, saved }} />
        {!result && <p className="roster-help" role="status">Memuat jadwal bulan ini…</p>}
        {result?.error && <p className="form-error" role="alert">{result.error}</p>}
        {result && !result.error && !result.days.length && <p className="roster-help">Tidak ada jadwal tersimpan di outlet ini pada bulan tersebut.</p>}
        {blocked.length > 0 && <ul className="roster-batch-blocked roster-help" aria-label="Jadwal yang tidak bisa diubah">
          {blocked.map((day) => <li key={day.id}>{formatDisplayDate(day.workDate)} · {day.blockedReason}</li>)}
        </ul>}
      </div>
      {changes.length > 0 && <section className="roster-batch-preview" aria-label="Ringkasan perubahan">
        <h4>Ringkasan perubahan</h4>
        <ul>
          {changes.map(({ workDate, slot, before }) => <li key={workDate}>
            <strong>{formatDisplayDate(workDate)}</strong>
            <div className="roster-batch-transition">
              <span className="badge roster-slot-badge" data-slot={before.slot}>{options[before.slot].label}{before.slot !== "off" && ` · ${before.start}–${before.end}`}</span>
              <span aria-label="menjadi">→</span>
              <span className="badge roster-slot-badge" data-slot={slot}>{options[slot].label}{options[slot].hours && ` · ${options[slot].hours}`}</span>
            </div>
            <button type="button" className="ghost-button" disabled={saving} aria-label={`Urungkan ${formatDisplayDate(workDate)}`}
              onClick={() => setChanges((draft) => draft.filter((day) => day.workDate !== workDate))}>Urungkan</button>
          </li>)}
        </ul>
      </section>}
    </div>
    <label className="roster-span">Alasan perubahan<input required value={reason} maxLength={500} disabled={saving} onChange={(event) => setReason(event.target.value)} /></label>
    {error && <p className="form-error roster-span" role="alert">{error}</p>}
    <div className="button-row roster-span">
      <button className="primary-button" disabled={saving || !changes.length || !reason.trim()} type="submit">Simpan perubahan</button>
      <button className="ghost-button" disabled={saving} type="button" onClick={onCancel}>Batal</button>
    </div>
  </form>;
}
