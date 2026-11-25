import { useState } from "react";
import { UiIcon } from "../ui-icon";
import { MAX_ROSTER_PLAN_DAYS, rosterSlots, type RosterPlanDay, type RosterSlot } from "./roster-plan";
import { formatDisplayDate, shiftDate } from "./time";

const weekdays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const monthLabel = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const slotMarks: Record<RosterSlot, string> = { shift1: "1", shift2: "2", off: "L" };

export function RosterDatePicker({ today, days, options, onChange }: {
  today: string;
  days: RosterPlanDay[];
  options: Record<RosterSlot, { label: string; hours?: string }>;
  onChange: (days: RosterPlanDay[]) => void;
}) {
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const [slot, setSlot] = useState<RosterSlot>("shift1");
  const byDate = new Map(days.map((day) => [day.workDate, day.slot]));
  const atLimit = days.length >= MAX_ROSTER_PLAN_DAYS;
  const first = new Date(`${month}T00:00:00Z`);
  const weekOffset = (first.getUTCDay() + 6) % 7;
  const dayCount = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();

  function moveMonth(offset: number) {
    const next = new Date(`${month}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + offset);
    setMonth(next.toISOString().slice(0, 10));
  }
  function setDay(workDate: string, nextSlot: RosterSlot) {
    if (byDate.get(workDate) === nextSlot || (atLimit && !byDate.has(workDate))) return;
    onChange([...days.filter((day) => day.workDate !== workDate), { workDate, slot: nextSlot }]
      .sort((a, b) => a.workDate.localeCompare(b.workDate)));
  }

  return (
    <fieldset className="roster-span roster-date-picker">
      <legend>Tanggal kerja</legend>
      <div className="roster-plan-palette" role="group" aria-label="Pilihan shift atau libur">
        {rosterSlots.map((option) => (
          <button type="button" className="roster-plan-choice" key={option} data-slot={option} aria-pressed={slot === option} onClick={() => setSlot(option)}>
            <strong>{options[option].label}</strong>
            {options[option].hours && <small>{options[option].hours}</small>}
          </button>
        ))}
      </div>
      <p className="roster-help">Pilih shift atau libur, lalu klik tanggal. Memilih jenis lain pada tanggal yang sama mengganti pilihan sebelumnya.</p>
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
          const currentSlot = byDate.get(date);
          const label = formatDisplayDate(date);
          return <button key={date} type="button" data-date={date} data-slot={currentSlot}
            aria-current={date === today ? "date" : undefined}
            aria-label={currentSlot ? `${label}, ${options[currentSlot].label}` : label}
            disabled={atLimit && currentSlot === undefined}
            onClick={() => setDay(date, slot)}>
            {index + 1}
            {currentSlot && <small aria-hidden="true">{slotMarks[currentSlot]}</small>}
          </button>;
        })}
      </div>
      <p className="roster-help" aria-live="polite">{days.length} tanggal dipilih{atLimit ? ` · Maksimal ${MAX_ROSTER_PLAN_DAYS} tanggal per simpan` : ""}</p>
      {days.length > 0 && <ul className="roster-date-selection" aria-label="Tanggal terpilih">
        {days.map(({workDate, slot: chosenSlot}) => <li key={workDate}>
          <button className="mini-button" type="button" data-slot={chosenSlot}
            onClick={() => onChange(days.filter((day) => day.workDate !== workDate))}
            aria-label={`Hapus ${formatDisplayDate(workDate)}, ${options[chosenSlot].label}`}>
            {formatDisplayDate(workDate)} · {options[chosenSlot].label} <UiIcon name="close" size={14} />
          </button>
        </li>)}
      </ul>}
    </fieldset>
  );
}
