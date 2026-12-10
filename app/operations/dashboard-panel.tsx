"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { UiIcon } from "../ui-icon";
import { AdminRefreshButton } from "./admin-overview";
import type { DashboardAttendance, DashboardData } from "./dashboard-data";
import type { PayrollApprovalScope } from "./payroll-panel";
import "./dashboard-panel.css";

export type DashboardDestination =
  | { tab: "kalender"; outletId?: string; date?: string; alerts?: "incomplete" | "attention"; outletDates?: Record<string, string> }
  | { tab: "pengajuan"; payrollReview?: PayrollApprovalScope }
  | { tab: "payroll"; periodId?: string }
  | { tab: "laporan-payroll"; periodId?: string; month?: string }
  | { tab: "laporan" };

type DashboardPanelProps = {
  headerTools: HTMLDivElement | null;
  onNavigate: (destination: DashboardDestination) => void;
};

const dateFormatter = new Intl.DateTimeFormat("id-ID", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const rateFormatter = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 1,
  minimumFractionDigits: 0,
});

function formatDate(value: string) {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  const formatted = dateFormatter.format(parsed);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatUpdatedAt(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Baru saja diperbarui";
  return `Diperbarui ${new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(parsed)} WIB`;
}

function formatActivityTime(value: string, timezone: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Jakarta",
    }).format(parsed);
  }
}

function statusTone(value: string) {
  if (value === "Tepat waktu") return "good";
  if (value === "Terlambat" || value === "Pulang cepat") return "warning";
  if (value === "Ditolak") return "danger";
  return "neutral";
}

function attendanceRate(attendance: DashboardAttendance) {
  return attendance.scheduled > 0
    ? Math.min(100, attendance.checkedIn / attendance.scheduled * 100)
    : 0;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
}

export function DashboardPanel({ headerTools, onNavigate }: DashboardPanelProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [outletId, setOutletId] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/operations/dashboard", {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        });
        const result = await response.json().catch(() => null) as (DashboardData & { error?: string }) | null;
        if (!response.ok || !result?.ok) {
          throw new Error(result?.error || "Dashboard operasional gagal dimuat.");
        }
        if (active) setData(result);
      } catch (failure) {
        if (!active || controller.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : "Dashboard operasional gagal dimuat.");
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshKey]);

  const retry = () => setRefreshKey((key) => key + 1);
  const selectedOutlet = data?.outlets.find((outlet) => outlet.id === outletId);
  const scopedAttendance = selectedOutlet ?? data?.attendance;
  const scopedOutlets = selectedOutlet ? [selectedOutlet] : data?.outlets ?? [];
  const scopedActivity = selectedOutlet
    ? data?.activity.filter((item) => item.outletId === selectedOutlet.id) ?? []
    : data?.activity ?? [];
  const displayDate = selectedOutlet?.date ?? data?.date;
  const rate = scopedAttendance ? attendanceRate(scopedAttendance) : 0;

  const openIncomplete = () => {
    if (!data) return;
    onNavigate(selectedOutlet
      ? { tab: "kalender", outletId: selectedOutlet.id, date: selectedOutlet.date, alerts: "incomplete" }
      : {
          tab: "kalender",
          date: data.date,
          alerts: "incomplete",
          outletDates: Object.fromEntries(data.outlets.map(({ id, date }) => [id, date])),
        });
  };

  return (
    <section className="dashboard-panel" aria-busy={loading}>
      {headerTools && createPortal(<div className="dashboard-panel__header-status">
        {data && <span className="dashboard-panel__updated">{formatUpdatedAt(data.generatedAt)}</span>}
        <AdminRefreshButton label="Perbarui dashboard" loading={loading} onClick={retry} />
      </div>, headerTools)}
      <header className="admin-page-heading dashboard-panel__page-header">
        <div>
          <h1>Ringkasan operasional</h1>
          <p>{displayDate ? formatDate(displayDate) : "Tanggal operasional"}</p>
        </div>
          <label className="dashboard-panel__outlet-filter">
            <UiIcon name="store" size={17} />
            <span className="sr-only">Filter outlet</span>
            <select value={selectedOutlet?.id ?? ""} onChange={(event) => setOutletId(event.target.value)} disabled={!data || data.outlets.length === 0}>
              <option value="">Semua outlet</option>
              {data?.outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
            </select>
            <UiIcon name="chevron-down" size={16} />
          </label>
      </header>

      {loading && !data ? (
        <div className="dashboard-panel__loading" role="status">
          <UiIcon name="refresh" size={20} />
          <div><strong>Memuat dashboard…</strong><span>Menyiapkan ringkasan operasional terbaru.</span></div>
        </div>
      ) : null}

      {error ? (
        <div className="dashboard-panel__error" role="alert">
          <UiIcon name="shield" size={18} />
          <div><strong>Pembaruan gagal</strong><span>{error}{data ? " Data sebelumnya tetap ditampilkan." : ""}</span></div>
          <button className="secondary-button" type="button" onClick={retry} disabled={loading}>Coba lagi</button>
        </div>
      ) : null}

      {data && scopedAttendance ? (
        <>
          <div className="dashboard-panel__row dashboard-panel__row--top">
            <section className="dashboard-panel__hero" aria-labelledby="dashboard-attendance-title">
              <div className="dashboard-panel__hero-summary">
                <h2 id="dashboard-attendance-title">Kehadiran hari ini</h2>
                {scopedAttendance.scheduled > 0 ? (
                  <>
                    <div className="dashboard-panel__attendance-total"><strong>{scopedAttendance.checkedIn} <span>/ {scopedAttendance.scheduled}</span></strong><p>karyawan terjadwal sudah masuk</p></div>
                    <div className="dashboard-panel__rate"><span>Tingkat kehadiran</span><b>{rateFormatter.format(rate)}%</b></div>
                  </>
                ) : (
                  <div className="dashboard-panel__no-schedule"><UiIcon name="calendar" size={20} /><p>Belum ada jadwal kerja hari ini.</p></div>
                )}
              </div>

              <div className="dashboard-panel__matrix">
                <b>Distribusi per outlet</b>
                {scopedOutlets.length === 0 ? (
                  <small>Tidak ada outlet dalam cakupan akses Anda.</small>
                ) : scopedOutlets.map((outlet) => {
                  const outletRate = attendanceRate(outlet);
                  return (
                    <button key={outlet.id} type="button" className="dashboard-panel__matrix-row" onClick={() => onNavigate({ tab: "kalender", outletId: outlet.id, date: outlet.date })}>
                      <small title={outlet.name}>{outlet.name}</small>
                      {outlet.scheduled === 0 ? (
                        <span className="dashboard-panel__matrix-empty">Belum ada jadwal</span>
                      ) : outlet.scheduled <= 32 ? (
                        <span className="dashboard-panel__matrix-cells" style={{ gridTemplateColumns: `repeat(${outlet.scheduled}, minmax(2px, 1fr))` }}>
                          {Array.from({ length: outlet.scheduled }, (_, index) => <i key={index} className={index < outlet.checkedIn ? "is-present" : undefined} />)}
                        </span>
                      ) : (
                        <span className="dashboard-panel__matrix-bar"><i style={{ width: `${outletRate}%` }} /></span>
                      )}
                      <b>{outlet.checkedIn}/{outlet.scheduled}</b>
                    </button>
                  );
                })}
                <div className="dashboard-panel__legend" aria-label="1 kotak mewakili 1 karyawan terjadwal">
                  <span>Sudah masuk</span><span>Belum tercatat masuk</span>
                </div>
              </div>

              <details className="dashboard-panel__breakdown">
                <summary>Rincian status kehadiran</summary>
                <div className="dashboard-panel__states">
                <article><span><UiIcon name="clock" size={15} />Belum waktunya</span><strong>{scopedAttendance.notStarted}</strong></article>
                <article><span><UiIcon name="bell" size={15} />Belum masuk</span><strong>{scopedAttendance.waiting}</strong></article>
                <article><span><UiIcon name="close" size={15} />Tanpa absensi</span><strong>{scopedAttendance.absent}</strong></article>
                <article><span><UiIcon name="check" size={15} />Cuti / izin / sakit</span><strong>{scopedAttendance.excused}</strong></article>
                </div>
              </details>
            </section>

            <section className="dashboard-panel__card dashboard-panel__actions" aria-labelledby="dashboard-actions-title">
              <h2 id="dashboard-actions-title">Perlu tindakan</h2>
              <button type="button" onClick={openIncomplete}>
                <span className="dashboard-panel__count dashboard-panel__count--danger">{scopedAttendance.incomplete}</span>
                <span><b>Absensi belum lengkap</b><small>Shift selesai, catatan perlu diperiksa</small></span>
                <UiIcon name="chevron-right" size={18} />
              </button>
              <button type="button" onClick={() => onNavigate({ tab: "pengajuan" })}>
                <span className="dashboard-panel__count dashboard-panel__count--warning">{data.pendingRequests}</span>
                <span><b>Pengajuan menunggu</b><small>Cuti, izin, dan sakit</small></span>
                <UiIcon name="chevron-right" size={18} />
              </button>
              <button type="button" onClick={() => onNavigate({ tab: "payroll", ...(data.payrollReview.periodId ? { periodId: data.payrollReview.periodId } : {}) })}>
                <span className="dashboard-panel__count dashboard-panel__count--blue">{data.payrollReview.count}</span>
                <span><b>Tinjauan payroll</b><small>{data.payrollReview.count === 0 ? "Tidak ada periode yang perlu ditinjau" : "Periode berakhir dan belum dikunci"}</small></span>
                <UiIcon name="chevron-right" size={18} />
              </button>
            </section>
          </div>

          <div className="dashboard-panel__row dashboard-panel__row--bottom">
            <section className="dashboard-panel__card dashboard-panel__outlets" aria-labelledby="dashboard-outlets-title">
              <header className="dashboard-panel__section-heading">
                <h2 id="dashboard-outlets-title">Kondisi outlet</h2>
                <span>{scopedOutlets.length} outlet</span>
              </header>
              {scopedOutlets.length === 0 ? (
                <div className="empty-state"><UiIcon name="store" size={21} /><p><strong>Belum ada outlet</strong><span>Tidak ada outlet dalam cakupan akses Anda.</span></p></div>
              ) : (
                <div className="dashboard-panel__table-wrap">
                  <table>
                    <thead><tr><th>Outlet</th><th>Sudah masuk</th><th>Perlu perhatian</th><th><span className="sr-only">Aksi</span></th></tr></thead>
                    <tbody>
                      {scopedOutlets.map((outlet) => {
                        const outletRate = attendanceRate(outlet);
                        return (
                          <tr key={outlet.id}>
                            <td><span className="dashboard-panel__outlet"><span className="dashboard-panel__avatar">{initials(outlet.name)}</span><strong>{outlet.name}</strong></span></td>
                            <td><strong>{outlet.checkedIn} / {outlet.scheduled}</strong><span className="dashboard-panel__progress"><i style={{ width: `${outletRate}%` }} /></span></td>
                            <td><span className={`dashboard-panel__attention${outlet.attention > 0 ? " dashboard-panel__attention--issue" : ""}`}>{outlet.attention > 0 ? `${outlet.attention} catatan` : "Lengkap"}</span></td>
                            <td><button type="button" className="dashboard-panel__text-link" onClick={() => onNavigate({ tab: "kalender", outletId: outlet.id, date: outlet.date, alerts: outlet.attention > 0 ? "attention" : undefined })}>Lihat <UiIcon name="chevron-right" size={14} /></button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="dashboard-panel__card dashboard-panel__activity" aria-labelledby="dashboard-activity-title">
              <header className="dashboard-panel__section-heading">
                <h2 id="dashboard-activity-title">Aktivitas terbaru</h2>
              </header>
              {scopedActivity.length === 0 ? (
                <div className="empty-state"><UiIcon name="clock" size={21} /><p><strong>Belum ada aktivitas hari ini</strong></p></div>
              ) : (
                <div className="dashboard-panel__activity-list">
                  {scopedActivity.map((item) => (
                    <article key={item.id}>
                      <time dateTime={item.time}>{formatActivityTime(item.time, item.timezone)}</time>
                      <span className="dashboard-panel__avatar">{initials(item.employeeName)}</span>
                      <div><strong>{item.employeeName}</strong><small>{item.outletName}</small></div>
                      <span className={`dashboard-panel__activity-status dashboard-panel__activity-status--${statusTone(item.status)}`}><b>{item.type}</b><small>{item.status}</small></span>
                    </article>
                  ))}
                </div>
              )}
              <button className="dashboard-panel__report-link" type="button" onClick={() => onNavigate({ tab: "laporan" })}>Lihat laporan absensi <UiIcon name="arrow-right" size={15} /></button>
            </section>
          </div>
        </>
      ) : null}
    </section>
  );
}
