"use client";

import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { MONITOR_STATUS } from "./monitor-model";
import type { MonitorData, MonitorRow, MonitorStatus } from "./monitor-model";
import { dashboardRowIsIncomplete, dashboardRowNeedsAttention } from "./dashboard-data";
import { dateInZone, formatDisplayDateRange, shiftDate } from "./time";
import { UiIcon } from "../ui-icon";
import { AdminMetric, AdminOverview, AdminRefreshButton } from "./admin-overview";
import { CalendarAttendanceRows, CalendarOutletRecap, calendarClock } from "./calendar-results";
import "./calendar.css";

const alertStatuses: Partial<Record<MonitorStatus, true>> = {waiting: true, absent: true, incomplete: true, late: true, early: true, rejected: true, unplanned: true};
const todayKey = () => dateInZone(new Date(), "Asia/Jakarta");
const calendarDate = new Intl.DateTimeFormat("id-ID", {dateStyle: "long", timeZone: "UTC"});
const calendarMonth = new Intl.DateTimeFormat("id-ID", {month: "long", year: "numeric", timeZone: "UTC"});
const dateLabel = (date: string) => calendarDate.format(new Date(`${date}T00:00:00Z`));
const weekdays = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const phoneCalendarQuery = "(max-width: 720px)";
function subscribeToPhoneCalendar(onChange: () => void) {
  const query = window.matchMedia(phoneCalendarQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const getPhoneCalendar = () => window.matchMedia(phoneCalendarQuery).matches;
const getServerCalendar = () => null;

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
  const compact = isPhone === true;
  const phoneRecap = compact && view === "report";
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
  const [recapScope, setRecapScope] = useState<"outlet" | "employee">("outlet");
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
  const outletLabel = outletId ? activeOutlets?.find((outlet) => outlet.id === outletId)?.name : undefined;
  const employeeLabel = employeeId ? loaded?.data.employees.find((employee) => employee.id === employeeId)?.name : undefined;
  const filterSummary = [outletLabel, employeeLabel, status && MONITOR_STATUS[status]].filter(Boolean).join(" · ") || "Semua outlet dan karyawan";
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
  if (view !== "report") for (let date = range.from; date <= range.to; date = shiftDate(date, 1)) dates.push(date);
  const firstColumn = (new Date(`${range.from}T00:00:00Z`).getUTCDay() + 6) % 7;
  const trailingCells = compact && view === "month" ? (7 - (firstColumn + dates.length) % 7) % 7 : 0;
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
  const renderRows = (values: MonitorRow[]) => <CalendarAttendanceRows rows={values} phone={compact} />;
  const exportButton = (values: MonitorRow[]) => <button className="secondary-button calendar-icon-button" type="button"
    disabled={!data} onClick={() => exportRows(values)}><UiIcon name="download" size={16}/>Ekspor CSV</button>;
  const alertsPanel = <section className="calendar-detail calendar-alerts">
    <div className="calendar-heading">
      <h3>{alertTitle}{initialAlertFocus ? ` · ${alertDate}` : ""} {data && <b className="calendar-count">{visibleAlerts.length}</b>}</h3>
      <button className="ghost-button calendar-disclosure" type="button" aria-expanded={showAlerts} onClick={() => setShowAlerts(!showAlerts)}>
        {showAlerts ? "Tutup" : "Lihat detail"}<UiIcon name="chevron-down" size={16}/>
      </button>
    </div>
    {showAlerts && (loading ? <p role="status">Memuat absensi…</p> : data ? renderRows(visibleAlerts) : null)}
  </section>;
  return <section className="attendance-calendar" aria-label="Kalender monitoring absensi">
    <header className="admin-page-heading calendar-page-heading">
      <div><h1>Kalender kehadiran</h1><p>{view === "month" ? "Bulan" : view === "week" ? "Minggu" : "Rekap"} · {calendarMonth.format(new Date(`${anchor}T00:00:00Z`))}</p></div>
      <div className="calendar-view-switch" role="group" aria-label="Tampilan kalender">
        {([["month", "Bulan"], ["week", "Minggu"], ["report", "Rekap"]] as const).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={view === key} onClick={() => {setAnchor(selectedDate); setViewChoice(key);}}>{label}</button>)}
      </div>
    </header>
    <AdminOverview title="Filter kalender"
      meta={error ? "Pembaruan gagal" : loading ? "Memperbarui…" : data ? <>
        <span className="calendar-desktop-date">{dateLabel(today)} · </span>Diperbarui {calendarClock(data.generatedAt, "Asia/Jakarta")} WIB
      </> : null}
      actions={<AdminRefreshButton label="Perbarui kalender" loading={loading} onClick={() => setRefresh((value) => value + 1)} />}
    >
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="calendar-filter-bar">
        <span className="calendar-filter-summary">{filterSummary}</span>
        <button className="secondary-button calendar-filter-toggle" type="button" aria-controls={filterId} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
          Filter{activeFilterCount ? ` (${activeFilterCount})` : ""}<UiIcon name="chevron-down" size={16}/>
        </button>
      </div>
      <div className="calendar-filter-grid" id={filterId} role="group" aria-label="Filter kalender" data-expanded={showFilters}>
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
        <h3 aria-live="polite">{view === "week" ? formatDisplayDateRange(range.from, range.to) : calendarMonth.format(new Date(`${range.from}T00:00:00Z`))}</h3>
        <button className="secondary-button calendar-nav-button" type="button" aria-label="Periode berikutnya" onClick={() => move(1)}><span>Berikutnya</span><UiIcon name="arrow-right" size={16}/></button>
      </div>
      <button className="ghost-button" type="button" onClick={() => {const date = todayKey(); setAnchor(date); setSelectedDate(date);}}>Hari ini</button>
    </div>
    {loading && <p role="status">Memuat kalender…</p>}
    <div className={`calendar-body${view === "report" ? "" : " calendar-body--split"}`}>
    {phoneRecap ? <section className="calendar-detail calendar-mobile-recap" aria-label="Rekap bulanan">
      <div className="calendar-heading"><h3>Rekap bulanan</h3>{exportButton(rows)}</div>
      <div className="calendar-view-switch calendar-recap-switch" role="group" aria-label="Rincian rekap">
        <button type="button" aria-pressed={recapScope === "outlet"} onClick={() => setRecapScope("outlet")}>Per outlet</button>
        <button type="button" aria-pressed={recapScope === "employee"} onClick={() => setRecapScope("employee")}>Per karyawan</button>
      </div>
      {data && (recapScope === "outlet" ? <CalendarOutletRecap rows={rows} phone /> : renderRows(rows))}
    </section> : view === "report" ? renderRows(rows) :
      <div className="calendar-scroll" role={compact ? undefined : "region"} aria-label={compact ? undefined : "Kalender kehadiran"} tabIndex={compact ? undefined : 0}>
      <div className={`calendar-grid${compact ? ` calendar-grid--compact calendar-grid--${view}` : ""}`} role="group" aria-label="Pilih tanggal untuk detail">
      {weekdays.map((day, index) => <div className="calendar-weekday" key={day} title={compact ? day : undefined}>{compact ? (index === 6 ? "Min" : day.slice(0, 3)) : day}</div>)}
      {Array.from({length: firstColumn}, (_, index) => <div className="calendar-blank" key={`start-${index}`} aria-hidden="true" />)}
      {dates.map((date) => {
        const entries = days.get(date) ?? [];
        const dayNumber = Number(date.slice(-2));
        const counts = compact ? undefined : new Map<MonitorStatus, number>();
        let alertCount = 0;
        for (const row of entries) {
          if (counts) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
          else if (alertStatuses[row.status]) alertCount++;
        }
        return <button type="button" key={date} className={`calendar-day ${date === selectedDate ? "selected" : ""} ${date === today ? "today" : ""}`}
          aria-pressed={date === selectedDate} aria-current={date === today ? "date" : undefined}
          aria-label={`${dateLabel(date)}, ${entries.length} karyawan${alertCount ? `, ${alertCount} perlu tindakan` : ""}`} onClick={() => {setAnchor(date); setSelectedDate(date);}}>
          <span className="calendar-day-number">{dayNumber}{!compact && date === today ? <small>Hari ini</small> : null}</span>
          {counts
            ? <>{[...counts].slice(0, 3).map(([key, count]) => <span className={`calendar-status status-${key}`} key={key}>{count} {MONITOR_STATUS[key]}</span>)}
              {counts.size > 3 ? <small>+{counts.size - 3} status lainnya</small> : null}
              {entries.length === 0 ? <span className="calendar-no-roster">Belum ada data</span> : null}</>
            : <span className={`calendar-day-total${alertCount ? " status-waiting" : ""}`} aria-hidden="true">{entries.length || "–"}</span>}
        </button>;
      })}
      {Array.from({length: trailingCells}, (_, index) => <div className="calendar-blank" key={`end-${index}`} aria-hidden="true" />)}
      </div>
      {compact && <div className="calendar-legend"><span>Jumlah karyawan</span><span className="calendar-legend-warning">Perlu tindakan</span></div>}
    </div>}
    {!phoneRecap && <>
      <section className="calendar-detail calendar-inspector">
        <div className="calendar-heading"><h3>{dateLabel(selectedDate)}</h3>{exportButton(view === "report" ? rows : dayRows)}</div>
        {loading ? <p role="status">Memuat absensi…</p> : <CalendarAttendanceRows rows={dayRows} phone={compact || view !== "report"} />}
      </section>
    </>}
    </div>
    {!phoneRecap && <>
      {!initialAlertFocus && alertsPanel}
      <section className="calendar-detail calendar-report">
        <div className="calendar-heading"><h3>Rekap per outlet</h3><button className="ghost-button calendar-disclosure" type="button" aria-expanded={report} onClick={() => setReport(!report)}>{report ? "Tutup" : "Lihat rekap"}<UiIcon name="chevron-down" size={16}/></button></div>
        {report && data && <CalendarOutletRecap rows={rows} phone={compact} />}
      </section>
    </>}
    <details className="calendar-metrics calendar-help">
      <summary>Ringkasan status</summary>
      <div className="admin-summary-grid admin-summary-grid--compact">
        {metrics.map(([label, count, icon], index) => <AdminMetric key={label} label={label} value={count} icon={icon} tone={index === 3 && count > 0 ? "warn" : index === 1 ? "good" : "blue"} />)}
      </div>
    </details>
    <details className="calendar-help"><summary>Dasar perhitungan</summary><p>Waktu mengikuti zona outlet. Tidak hadir dihitung setelah shift berakhir. Keterlambatan ditandai setelah 10 menit; menit aktual tetap ditampilkan.</p></details>
  </section>;
}
