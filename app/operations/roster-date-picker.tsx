import { useState } from "react";
import { UiIcon } from "../ui-icon";
import { MAX_ROSTER_PLAN_DAYS, rosterSlots, slotMarks, type RosterPlanDay, type RosterSlot, type SavedRosterDay } from "./roster-plan";
import { formatDisplayDate, shiftDate } from "./time";

const weekdays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const monthLabel = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
export type RosterShiftOptions = Record<RosterSlot, { label: string; hours?: string; disabled?: boolean }>;

export function RosterDatePicker({ today, initialDate = today, days, options, onPick, edit, disabled }: {
  today: string;
  initialDate?: string;
  days: RosterPlanDay[];
  options: RosterShiftOptions;
  onPick: (workDate: string, slot: RosterSlot | null) => void;
  edit?: { month: string; onMonthChange: (month: string) => void; saved: ReadonlyMap<string, SavedRosterDay>; deleteMode: boolean };
  disabled?: boolean;
}) {
  const [createMonth, setCreateMonth] = useState(`${initialDate.slice(0, 7)}-01`);
  const month = edit?.month ?? createMonth;
  const deleteMode = edit?.deleteMode;
  const [selectedSlot, setSlot] = useState<RosterSlot>("shift1");
  const slot = options[selectedSlot].disabled ? "shift1" : selectedSlot;
  const byDate = new Map(days.map((day) => [day.workDate, day.slot]));
  const atLimit = days.length >= MAX_ROSTER_PLAN_DAYS;
  const first = new Date(`${month}T00:00:00Z`);
  const weekOffset = (first.getUTCDay() + 6) % 7;
  const dayCount = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();

  function moveMonth(offset: number) {
    const next = new Date(`${month}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + offset);
    const date = next.toISOString().slice(0, 10);
    if (edit) edit.onMonthChange(date);
    else setCreateMonth(date);
  }

  return (
    <fieldset className="roster-span roster-date-picker" disabled={disabled}>
      <legend>{edit ? "Jadwal tersimpan" : "Tanggal kerja"}</legend>
      {!deleteMode && <div className="roster-plan-palette" role="group" aria-label="Pilihan shift atau libur">
        {rosterSlots.map((option) => (
          <button type="button" className="roster-plan-choice" key={option} data-slot={option} aria-pressed={slot === option} disabled={options[option].disabled} onClick={() => setSlot(option)}>
            <strong>{options[option].label}</strong>
            {options[option].hours && <small>{options[option].hours}</small>}
          </button>
        ))}
      </div>}
      <p className="roster-help">{deleteMode
        ? "Pilih tanggal yang akan dihapus. Klik lagi untuk membatalkan pilihan."
        : edit
          ? "Pilih shift atau libur, lalu klik tanggal yang sudah punya jadwal. Memilih jadwal awal membatalkan perubahan tanggal itu."
          : "Pilih shift atau libur, lalu klik tanggal. Memilih jenis lain pada tanggal yang sama mengganti pilihan sebelumnya."}</p>
      <div className="roster-date-navigation">
        <button type="button" className="period-step" onClick={() => moveMonth(-1)} aria-label="Bulan sebelumnya">‹</button>
        <strong aria-live="polite">{monthLabel.format(first)}</strong>
        <button type="button" className="period-step" onClick={() => moveMonth(1)} aria-label="Bulan berikutnya">›</button>
      </div>
      <div className="roster-date-grid">
        {weekdays.map((day) => <span className="roster-date-weekday" aria-hidden="true" key={day}>{day}</span>)}
        {Array.from({ length: weekOffset }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
        {Array.from({ length: dayCount }, (_, index) => {
          const date = shiftDate(month, index);
          const savedDay = edit?.saved.get(date);
          const draftSlot = byDate.get(date);
          const currentSlot = draftSlot ?? savedDay?.slot;
          const label = formatDisplayDate(date);
          return <button key={date} type="button" data-date={date} data-slot={currentSlot}
            data-changed={edit && !deleteMode && draftSlot ? true : undefined}
            data-delete={deleteMode && draftSlot ? true : undefined}
            data-blocked={savedDay?.blockedReason ? true : undefined}
            aria-current={date === today ? "date" : undefined}
            aria-pressed={deleteMode && savedDay ? Boolean(draftSlot) : undefined}
            aria-label={[label, currentSlot && options[currentSlot].label, draftSlot && edit && (deleteMode ? "Dipilih untuk dihapus" : "Belum disimpan"), savedDay?.blockedReason].filter(Boolean).join(", ")}
            disabled={Boolean(edit && (!savedDay || savedDay.blockedReason)) || (atLimit && !draftSlot)}
            onClick={() => onPick(date, deleteMode ? (draftSlot ? null : savedDay?.slot ?? null) : slot)}>
            {index + 1}
            {currentSlot && <small aria-hidden="true">{slotMarks[currentSlot]}{(savedDay?.blockedReason || (deleteMode && draftSlot)) && " ×"}</small>}
          </button>;
        })}
      </div>
      <p className="roster-help" aria-live="polite">{days.length} tanggal {deleteMode ? "dipilih untuk dihapus" : edit ? "diubah" : "dipilih"}{atLimit ? ` · Maksimal ${MAX_ROSTER_PLAN_DAYS} tanggal` : ""}</p>
      {!edit && days.length > 0 && <ul className="roster-date-selection" aria-label="Tanggal terpilih">
        {days.map(({workDate, slot: chosenSlot}) => <li key={workDate}>
          <button className="mini-button" type="button" data-slot={chosenSlot}
            onClick={() => onPick(workDate, null)}
            aria-label={`Hapus ${formatDisplayDate(workDate)}, ${options[chosenSlot].label}`}>
            {formatDisplayDate(workDate)} · {options[chosenSlot].label} <UiIcon name="close" size={14} />
          </button>
        </li>)}
      </ul>}
    </fieldset>
  );
}
