"use client";

import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { MONITOR_STATUS } from "./monitor-model";
import type { MonitorData, MonitorRow, MonitorStatus } from "./monitor-model";
import { dashboardRowIsIncomplete, dashboardRowNeedsAttention } from "./dashboard-data";
import { dateInZone, formatDisplayDate, formatDisplayDateRange, shiftDate } from "./time";
import { UiIcon } from "../ui-icon";
import { AdminMetric, AdminOverview, AdminRefreshButton } from "./admin-overview";
import "./calendar.css";

const alertStatuses: Partial<Record<MonitorStatus, true>> = {waiting: true, absent: true, incomplete: true, late: true, early: true, rejected: true, unplanned: true};
const todayKey = () => dateInZone(new Date(), "Asia/Jakarta");
const dateLabel = (date: string) => new Intl.DateTimeFormat("id-ID", {dateStyle: "long", timeZone: "UTC"}).format(new Date(`${date}T00:00:00Z`));
const weekdays = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const phoneCalendarQuery = "(max-width: 720px)";
function subscribeToPhoneCalendar(onChange: () => void) {
  const query = window.matchMedia(phoneCalendarQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const getPhoneCalendar = () => window.matchMedia(phoneCalendarQuery).matches;
const getServerCalendar = () => null;
function clock(value: string | null, timezone: string) {
  return value ? new Intl.DateTimeFormat("id-ID", {hour: "2-digit", minute: "2-digit", timeZone: timezone}).format(new Date(value)) : "—";
}
function exportRows(rows: MonitorRow[]) {
  const cells = [["Tanggal", "Karyawan", "Posisi", "Outlet", "Zona waktu", "Shift", "Jadwal masuk", "Jadwal pulang", "Masuk aktual", "Pulang aktual", "Status", "Terlambat (menit)", "Pulang awal (menit)", "Lintas outlet", "Dikoreksi"],
    ...rows.map((row) => [row.date, row.employeeName, row.position, row.outletName, row.timezone, row.shift, row.scheduledStart ?? "", row.scheduledEnd ?? "", row.checkIn ?? "", row.checkOut ?? "", MONITOR_STATUS[row.status], String(row.lateMinutes), String(row.earlyMinutes), row.crossOutlet ? "Ya" : "Tidak", row.corrected ? "Ya" : "Tidak"])];
  const csv = cells.map((row) => row.map((cell) => `"${(/^[=+@\-\t\r]/.test(cell) ? "'" + cell : cell).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], {type: "text/csv;charset=utf-8"}));
  link.href = url; link.download = "monitoring-kehadiran.csv"; link.click(); URL.revokeObjectURL(url);
}

export function AttendanceCalendar({ initialDate, initialOutletId = "", initialAlertFocus, initialOutletDates }: {
  initialDate: string;
  initialOutletId?: string;
  initialAlertFocus?: "incomplete" | "attention";
  initialOutletDates?: Record<string, string>;
}) {
  const [anchor, setAnchor] = useState(initialDate);
  const [viewChoice, setViewChoice] = useState<"month" | "week" | "report">();
  const isPhone = useSyncExternalStore(subscribeToPhoneCalendar, getPhoneCalendar, getServerCalendar);
  const viewportReady = isPhone !== null;
  const view = viewChoice ?? (isPhone ? "week" : "month");
  const compactWeek = isPhone && view === "week";
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [outletId, setOutletId] = useState(initialOutletId);
  const [employeeId, setEmployeeId] = useState("");
  const [status, setStatus] = useState<MonitorStatus | "">("");
  const [showFilters, setShowFilters] = useState(false);
  const filterId = useId();
  const activeFilterCount = Number(Boolean(outletId)) + Number(Boolean(employeeId)) + Number(Boolean(status));
  const [loaded, setLoaded] = useState<{key: string; data: MonitorData} | null>(null);
  const [failure, setFailure] = useState<{key: string; message: string} | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [showAlerts, setShowAlerts] = useState(Boolean(initialAlertFocus));
  const [report, setReport] = useState(false);
  const range = useMemo(() => {
    const first = view === "week" ? shiftDate(anchor, -(new Date(`${anchor}T00:00:00Z`).getUTCDay() + 6) % 7) : `${anchor.slice(0, 7)}-01`;
    const last = view === "week" ? shiftDate(first, 6) : new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return {from: first, to: last};
  }, [anchor, view]);
  const localDates = selectedDate === initialDate && !outletId ? initialOutletDates : undefined;
  let { from, to } = range;
  if (localDates) {
    for (const date of Object.values(localDates)) {
      if (date < from) from = date;
      if (date > to) to = date;
    }
  }
  const queryKey = new URLSearchParams({ from, to, ...(outletId ? { outletId } : {}), ...(employeeId ? { employeeId } : {}) }).toString();
  const data = loaded?.key === queryKey ? loaded.data : null;
  // Retain the last successful options while a new period or selection loads.
  const filterOutlets = loaded?.data.outlets;
  const activeOutlets = useMemo(() => filterOutlets?.filter((outlet) => outlet.active), [filterOutlets]);
  const today = data ? dateInZone(new Date(data.generatedAt), "Asia/Jakarta") : initialDate;
  const error = failure?.key === queryKey ? failure.message : "";
  const loading = !data && !error;
  useEffect(() => {
    if (!viewportReady) return;
    let disposed = false;
    let inFlight = false;
    const controller = new AbortController();
    async function load() {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`/api/operations/monitor?${queryKey}`, {cache: "no-store", credentials: "include", signal: controller.signal});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Monitoring gagal dimuat.");
        if (!disposed) {
          const next: MonitorData = result;
          setLoaded({key: queryKey, data: next});
          setFailure(null);
          if (outletId && !next.outlets.some((outlet) => outlet.id === outletId && outlet.active)) {
            setOutletId("");
            setEmployeeId("");
          } else if (employeeId && !next.employees.some((employee) => employee.id === employeeId)) {
            setEmployeeId("");
          }
        }
      } catch (failure) {
        if (!disposed) setFailure({key: queryKey, message: failure instanceof Error ? failure.message : "Monitoring gagal dimuat."});
      } finally { inFlight = false; }
    }
    void load();
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(onVisible, 30000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {disposed = true; controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible);};
  }, [viewportReady, queryKey, refresh, outletId, employeeId]);
  const rows = useMemo(() => (data?.rows ?? []).filter((row) =>
    row.date >= range.from && row.date <= range.to && (!status || row.status === status)
  ), [data, range, status]);
  const days = useMemo(() => {
    const byDate = new Map<string, MonitorRow[]>();
    for (const row of rows) { const values = byDate.get(row.date) ?? []; values.push(row); byDate.set(row.date, values); }
    return byDate;
  }, [rows]);
  const dates: string[] = [];
  for (let date = range.from; date <= range.to; date = shiftDate(date, 1)) dates.push(date);
  const alertRows = rows.filter((row) => alertStatuses[row.status]);
  const dayRows = days.get(selectedDate) ?? [];
  const alertTitle = initialAlertFocus === "incomplete" ? "Absensi belum lengkap" : "Perlu tindakan";
  const alertDate = localDates ? "Hari ini per outlet" : dateLabel(selectedDate);
  const generatedAt = data ? Date.parse(data.generatedAt) : 0;
  const visibleAlerts = initialAlertFocus && data
    ? (localDates ? data.rows.filter((row) => row.date === localDates[row.outletId] && (!status || row.status === status)) : dayRows)
      .filter((row) => initialAlertFocus === "incomplete" ? dashboardRowIsIncomplete(row, generatedAt) : dashboardRowNeedsAttention(row, generatedAt))
    : alertRows;
  const metrics = [
    ["Jadwal kerja", rows.filter((row) => row.scheduled).length, "calendar"],
    ["Hadir", rows.filter((row) => row.checkIn).length, "check"],
    ["Cuti / izin / sakit", rows.filter((row) => ["leave", "permission", "sick"].includes(row.status)).length, "coffee"],
    ["Perlu perhatian", alertRows.length, "bell"],
  ] as const;
  const move = useCallback((amount: number) => {
    const next = view === "week" ? shiftDate(anchor, amount * 7) : new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)) - 1 + amount, 1)).toISOString().slice(0, 10);
    setAnchor(next); setSelectedDate(next);
  }, [anchor, view]);
  function renderTable(values: MonitorRow[]) {
    if (!values.length) return <p className="empty-state">Tidak ada data untuk pilihan ini.</p>;
    return <div className="table-wrap" role="region" aria-label="Rincian kalender kehadiran" tabIndex={0}><table className="calendar-detail-table"><thead><tr><th>Karyawan / tanggal</th><th>Outlet / shift</th><th>Jadwal</th><th>Aktual</th><th>Status</th></tr></thead><tbody>{values.map((row) => <tr key={row.id}>
      <td><strong>{row.employeeName}</strong><small>{formatDisplayDate(row.date)} · {row.position}</small></td>
      <td>{row.outletName}<small>{row.shift} · {row.timezone}</small>{row.crossOutlet ? <small>Bantuan lintas outlet</small> : null}</td>
      <td>{clock(row.scheduledStart, row.timezone)} – {clock(row.scheduledEnd, row.timezone)}</td>
      <td>{clock(row.checkIn, row.timezone)} – {clock(row.checkOut, row.timezone)}{row.corrected ? <small>Penyesuaian tercatat</small> : null}</td>
      <td><span className={`calendar-status status-${row.status}`}>{MONITOR_STATUS[row.status]}</span>{row.lateMinutes > 0 ? <small>Terlambat {row.lateMinutes} menit</small> : null}{row.earlyMinutes > 0 ? <small>Pulang awal {row.earlyMinutes} menit</small> : null}</td>
    </tr>)}</tbody></table></div>;
  }
  const alertsPanel = <section className="calendar-detail calendar-alerts">
    <div className="calendar-heading">
      <h3>{alertTitle}{initialAlertFocus ? ` · ${alertDate}` : ""} {data && <b className="calendar-count">{visibleAlerts.length}</b>}</h3>
      <button className="ghost-button calendar-disclosure" type="button" aria-expanded={showAlerts} onClick={() => setShowAlerts(!showAlerts)}>
        {showAlerts ? "Tutup" : "Lihat detail"}<UiIcon name="chevron-down" size={16}/>
      </button>
    </div>
    {showAlerts && (loading ? <p role="status">Memuat absensi…</p> : data ? renderTable(visibleAlerts) : null)}
  </section>;
  return <section className="attendance-calendar" aria-label="Kalender monitoring absensi">
    <AdminOverview title="Status kehadiran"
      meta={error ? "Pembaruan gagal" : loading ? "Memperbarui…" : data ? `${dateLabel(today)} · Diperbarui ${clock(data.generatedAt, "Asia/Jakarta")} WIB` : null}
      actions={<AdminRefreshButton label="Perbarui kalender" loading={loading} onClick={() => setRefresh((value) => value + 1)} />}
    >
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="admin-summary-grid admin-summary-grid--compact">
        {metrics.map(([label, count, icon], index) => <AdminMetric key={label} label={label} value={count} icon={icon} tone={index === 3 && count > 0 ? "warn" : index === 1 ? "good" : "blue"} />)}
      </div>
      <button className="secondary-button calendar-filter-toggle" type="button" aria-controls={filterId} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
        Filter{activeFilterCount ? ` (${activeFilterCount})` : ""}<UiIcon name="chevron-down" size={16}/>
      </button>
      <div className="calendar-filter-grid" id={filterId} role="group" aria-label="Filter kalender">
        <label>Outlet<select value={outletId} onChange={(event) => {setOutletId(event.target.value); setEmployeeId("");}}><option value="">Semua outlet dalam akses</option>{activeOutlets?.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}</select></label>
        <label>Karyawan<select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}><option value="">Semua karyawan</option>{loaded?.data.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
        <label>Status<select value={status} onChange={(event) => setStatus(event.target.value as MonitorStatus | "")}><option value="">Semua status</option>{Object.entries(MONITOR_STATUS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Tanggal<input type="date" value={anchor} onChange={(event) => {if (event.target.value) {setAnchor(event.target.value); setSelectedDate(event.target.value);}}} /></label>
      </div>
    </AdminOverview>
    {initialAlertFocus && alertsPanel}
    <div className="calendar-navigation">
      <div className="calendar-period-actions">
        <button className="secondary-button calendar-nav-button" type="button" aria-label="Periode sebelumnya" onClick={() => move(-1)}><UiIcon name="arrow-left" size={16}/><span>Sebelumnya</span></button>
        <button className="ghost-button" type="button" onClick={() => {const date = todayKey(); setAnchor(date); setSelectedDate(date);}}>Hari ini</button>
        <button className="secondary-button calendar-nav-button" type="button" aria-label="Periode berikutnya" onClick={() => move(1)}><span>Berikutnya</span><UiIcon name="arrow-right" size={16}/></button>
      </div>
      <h3>{view === "week" ? formatDisplayDateRange(range.from, range.to) : new Intl.DateTimeFormat("id-ID", {month: "long", year: "numeric", timeZone: "UTC"}).format(new Date(`${range.from}T00:00:00Z`))}</h3>
      <div className="calendar-view-switch" role="group" aria-label="Tampilan kalender">
        {([["month", "Bulan"], ["week", "Minggu"], ["report", "Rekap"]] as const).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={view === key} onClick={() => {setAnchor(selectedDate); setViewChoice(key);}}>{label}</button>)}
      </div>
    </div>
    {loading && !data ? <p role="status">Memuat kalender…</p> : null}
    {view === "report" ? renderTable(rows) : <div className="calendar-scroll" role={compactWeek ? undefined : "region"} aria-label={compactWeek ? undefined : "Kalender kehadiran"} tabIndex={compactWeek ? undefined : 0}><div className={`calendar-grid${compactWeek ? " calendar-grid--compact-week" : ""}`} role="group" aria-label="Pilih tanggal untuk detail">
      {weekdays.map((day, index) => <div className="calendar-weekday" key={day} title={compactWeek ? day : undefined}>{compactWeek ? (index === 6 ? "Min" : day.slice(0, 3)) : day}</div>)}
      {Array.from({length: (new Date(`${range.from}T00:00:00Z`).getUTCDay() + 6) % 7}, (_, index) => <div className="calendar-blank" key={`blank-${index}`} />)}
      {dates.map((date) => {
        const entries = days.get(date) ?? [];
        const dayNumber = Number(date.slice(-2));
        const counts = new Map<MonitorStatus, number>();
        if (!compactWeek) for (const row of entries) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
        return <button type="button" key={date} className={`calendar-day ${date === selectedDate ? "selected" : ""} ${date === today ? "today" : ""}`}
          aria-pressed={date === selectedDate} aria-current={date === today ? "date" : undefined}
          aria-label={`${dateLabel(date)}, ${entries.length} karyawan`} onClick={() => {setAnchor(date); setSelectedDate(date);}}>
          <span className="calendar-day-number">{dayNumber}{!compactWeek && date === today ? <small>Hari ini</small> : null}</span>
          {compactWeek
            ? <span className={`calendar-week-total${entries.some((row) => alertStatuses[row.status]) ? " status-waiting" : ""}`}>{entries.length || "–"}</span>
            : <>{[...counts].slice(0, 3).map(([key, count]) => <span className={`calendar-status status-${key}`} key={key}>{count} {MONITOR_STATUS[key]}</span>)}
              {counts.size > 3 ? <small>+{counts.size - 3} status lainnya</small> : null}
              {entries.length === 0 ? <span className="calendar-no-roster">Belum ada data</span> : null}</>}
        </button>;
      })}
    </div></div>}
    <details className="calendar-help"><summary>Dasar perhitungan</summary><p>Waktu mengikuti zona outlet. Tidak hadir dihitung setelah shift berakhir. Keterlambatan ditandai setelah 10 menit; menit aktual tetap ditampilkan.</p></details>
    <section className="calendar-detail calendar-inspector"><div className="calendar-heading"><h3>{dateLabel(selectedDate)}</h3><button className="secondary-button calendar-icon-button" type="button" disabled={!data} onClick={() => exportRows(view === "report" ? rows : dayRows)}><UiIcon name="download" size={16}/>Ekspor CSV</button></div>{renderTable(dayRows)}</section>
    {!initialAlertFocus && alertsPanel}
    <section className="calendar-detail calendar-report"><div className="calendar-heading"><h3>Rekap per outlet</h3><button className="ghost-button calendar-disclosure" type="button" aria-expanded={report} onClick={() => setReport(!report)}>{report ? "Tutup" : "Lihat rekap"}<UiIcon name="chevron-down" size={16}/></button></div>{report ? <div className="table-wrap" role="region" aria-label="Rekap kehadiran per outlet" tabIndex={0}><table>
      <thead><tr><th>Outlet</th><th className="table-number">Terjadwal</th><th className="table-number">Hadir</th><th className="table-number">Tidak hadir</th><th className="table-number">Cuti / izin / sakit</th><th className="table-number">Terlambat</th><th className="table-number">Belum lengkap</th></tr></thead>
      <tbody>{data?.outlets.map((outlet) => {const list = rows.filter((row) => row.outletId === outlet.id); return <tr key={outlet.id}><th scope="row">{outlet.name}</th><td className="table-number">{list.filter((row) => row.scheduled).length}</td><td className="table-number">{list.filter((row) => row.checkIn).length}</td><td className="table-number">{list.filter((row) => row.status === "absent").length}</td><td className="table-number">{list.filter((row) => ["leave", "permission", "sick"].includes(row.status)).length}</td><td className="table-number">{list.filter((row) => row.lateMinutes > 10).length}</td><td className="table-number">{list.filter((row) => row.status === "incomplete").length}</td></tr>;})}</tbody>
    </table></div> : null}</section>
  </section>;
}
