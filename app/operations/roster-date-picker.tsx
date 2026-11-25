import { useState } from "react";
import { UiIcon } from "../ui-icon";
import { formatDisplayDate, shiftDate } from "./time";

const weekdays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const monthLabel = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });

export function RosterDatePicker({ today, dates, onChange }: {
  today: string;
  dates: string[];
  onChange: (dates: string[]) => void;
}) {
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const first = new Date(`${month}T00:00:00Z`);
  const weekOffset = (first.getUTCDay() + 6) % 7;
  const dayCount = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();

  function moveMonth(offset: number) {
    const next = new Date(`${month}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + offset);
    setMonth(next.toISOString().slice(0, 10));
  }
  function toggleDate(date: string) {
    onChange(dates.includes(date) ? dates.filter((item) => item !== date) : [...dates, date].sort());
  }

  return (
    <fieldset className="roster-span roster-date-picker">
      <legend>Tanggal kerja</legend>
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
          return <button key={date} type="button" aria-pressed={dates.includes(date)} aria-current={date === today ? "date" : undefined}
            aria-label={formatDisplayDate(date)} onClick={() => toggleDate(date)}>{index + 1}</button>;
        })}
      </div>
      <p className="roster-help" aria-live="polite">{dates.length ? `${dates.length} tanggal dipilih` : "Pilih tanggal yang akan dijadwalkan."}</p>
      {dates.length > 0 && <ul className="roster-date-selection" aria-label="Tanggal terpilih">
        {dates.map((date) => <li key={date}>
          <button className="mini-button" type="button" onClick={() => toggleDate(date)} aria-label={`Hapus ${formatDisplayDate(date)}`}>
            {formatDisplayDate(date)} <UiIcon name="close" size={14} />
          </button>
        </li>)}
      </ul>}
    </fieldset>
  );
}
