import { MONITOR_STATUS, type MonitorRow } from "./monitor-model";
import { formatDisplayDate } from "./time";

const clocks = new Map<string, Intl.DateTimeFormat>();
export function calendarClock(value: string | null, timezone: string) {
  if (!value) return "—";
  let formatter = clocks.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("id-ID", {hour: "2-digit", minute: "2-digit", timeZone: timezone});
    clocks.set(timezone, formatter);
  }
  return formatter.format(new Date(value));
}

function clockRange(start: string | null, end: string | null, timezone: string) {
  return start || end ? `${calendarClock(start, timezone)} – ${calendarClock(end, timezone)}` : "—";
}

function RowStatus({ row }: { row: MonitorRow }) {
  return <span className={`calendar-status status-${row.status}`}>{MONITOR_STATUS[row.status]}</span>;
}

function TimingNotes({ row }: { row: MonitorRow }) {
  return <>
    {row.lateMinutes > 0 && <small>Terlambat {row.lateMinutes} menit</small>}
    {row.earlyMinutes > 0 && <small>Pulang awal {row.earlyMinutes} menit</small>}
  </>;
}

export function CalendarAttendanceRows({ rows, phone }: { rows: MonitorRow[]; phone: boolean }) {
  if (!rows.length) return <p className="empty-state">Tidak ada data untuk pilihan ini.</p>;
  if (phone) return <ul className="calendar-mobile-list" aria-label="Rincian kalender kehadiran">
    {rows.map((row) => <li className="calendar-mobile-card" key={row.id}>
      <header><strong>{row.employeeName}</strong><RowStatus row={row} /></header>
      <p className="calendar-card-meta"><time dateTime={row.date}>{formatDisplayDate(row.date)}</time> · {row.position}</p>
      <p className="calendar-card-outlet">{row.outletName}<small>{row.shift} · {row.timezone}</small></p>
      <dl className="calendar-card-totals">
        <div><dt>Jadwal</dt><dd>{clockRange(row.scheduledStart, row.scheduledEnd, row.timezone)}</dd></div>
        <div><dt>Aktual</dt><dd>{clockRange(row.checkIn, row.checkOut, row.timezone)}</dd></div>
      </dl>
      {(row.lateMinutes > 0 || row.earlyMinutes > 0 || row.crossOutlet || row.corrected) && <div className="calendar-card-notes">
        <TimingNotes row={row} />
        {row.crossOutlet && <small>Bantuan lintas outlet</small>}
        {row.corrected && <small>Penyesuaian tercatat</small>}
      </div>}
    </li>)}
  </ul>;
  return <div className="table-wrap" role="region" aria-label="Rincian kalender kehadiran" tabIndex={0}>
    <table className="calendar-detail-table">
      <thead><tr><th>Karyawan / tanggal</th><th>Outlet / shift</th><th>Jadwal</th><th>Aktual</th><th>Status</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td><strong>{row.employeeName}</strong><small>{formatDisplayDate(row.date)} · {row.position}</small></td>
        <td>{row.outletName}<small>{row.shift} · {row.timezone}</small>{row.crossOutlet && <small>Bantuan lintas outlet</small>}</td>
        <td>{clockRange(row.scheduledStart, row.scheduledEnd, row.timezone)}</td>
        <td>{clockRange(row.checkIn, row.checkOut, row.timezone)}{row.corrected && <small>Penyesuaian tercatat</small>}</td>
        <td><RowStatus row={row} /><TimingNotes row={row} /></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

const recapLabels = ["Terjadwal", "Hadir", "Tidak hadir", "Cuti / izin / sakit", "Terlambat", "Belum lengkap"] as const;

const outletSort = new Intl.Collator("id-ID");

export function CalendarOutletRecap({ rows, phone }: { rows: MonitorRow[]; phone: boolean }) {
  if (!rows.length) return <p className="empty-state">Tidak ada data outlet untuk periode dan filter ini.</p>;
  const totalsByOutlet = new Map<string, { name: string; totals: number[] }>();
  for (const row of rows) {
    let entry = totalsByOutlet.get(row.outletId);
    if (!entry) {
      entry = { name: row.outletName, totals: [0, 0, 0, 0, 0, 0] };
      totalsByOutlet.set(row.outletId, entry);
    }
    const { totals } = entry;
    if (row.scheduled) totals[0]++;
    if (row.checkIn) totals[1]++;
    if (row.status === "absent") totals[2]++;
    if (row.status === "leave" || row.status === "permission" || row.status === "sick") totals[3]++;
    if (row.lateMinutes > 10) totals[4]++;
    if (row.status === "incomplete") totals[5]++;
  }
  const entries = [...totalsByOutlet].sort((a, b) => outletSort.compare(a[1].name, b[1].name));
  if (phone) return <ul className="calendar-mobile-list" aria-label="Rekap kehadiran per outlet">
    {entries.map(([id, { name, totals }]) => <li className="calendar-mobile-card" key={id}>
      <strong>{name}</strong>
      <dl className="calendar-card-totals calendar-outlet-totals">
        {recapLabels.map((label, index) => <div key={label}><dt>{label}</dt><dd>{totals[index]}</dd></div>)}
      </dl>
    </li>)}
  </ul>;
  return <div className="table-wrap" role="region" aria-label="Rekap kehadiran per outlet" tabIndex={0}>
    <table>
      <thead><tr><th>Outlet</th>{recapLabels.map((label) => <th className="table-number" key={label}>{label}</th>)}</tr></thead>
      <tbody>{entries.map(([id, { name, totals }]) => <tr key={id}>
        <th scope="row">{name}</th>{recapLabels.map((label, index) => <td className="table-number" key={label}>{totals[index]}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}
