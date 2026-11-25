"use client";

import { useEffect, useState } from "react";
import { UiIcon } from "../ui-icon";
import type { DashboardData } from "./dashboard-data";
import "./dashboard-panel.css";

export type DashboardDestination =
  | { tab: "kalender"; outletId?: string; date?: string; alerts?: "incomplete" | "attention"; outletDates?: Record<string, string> }
  | { tab: "pengajuan" }
  | { tab: "payroll"; periodId?: string }
  | { tab: "laporan" };

type DashboardPanelProps = {
  onNavigate: (destination: DashboardDestination) => void;
};

const dateFormatter = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(value: string) {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? value : dateFormatter.format(parsed);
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
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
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

export function DashboardPanel({ onNavigate }: DashboardPanelProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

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

  return (
    <section className="dashboard-panel" aria-busy={loading}>
      <section className="dashboard-panel__actions" aria-labelledby="dashboard-actions-title">
        <header className="dashboard-panel__heading">
          <div>
            <span className="dashboard-panel__eyebrow">Ringkasan operasional</span>
            <h2 id="dashboard-actions-title">Perlu tindakan</h2>
            {data ? <p>{formatDate(data.date)} · {formatUpdatedAt(data.generatedAt)}</p> : null}
          </div>
          <button className="dashboard-panel__refresh" type="button" aria-label="Perbarui dashboard" onClick={retry} disabled={loading}>
            <UiIcon name="refresh" size={16} />
            <span>{loading && data ? "Memperbarui…" : "Perbarui"}</span>
          </button>
        </header>

        {loading && !data ? (
          <div className="dashboard-panel__loading" role="status">
            <UiIcon name="refresh" size={20} />
            <div><strong>Memuat dashboard…</strong><span>Mengambil data terbaru sesuai cakupan akses Anda.</span></div>
          </div>
        ) : null}

        {error ? (
          <div className="dashboard-panel__error" role="alert">
            <UiIcon name="shield" size={18} />
            <div><strong>Pembaruan gagal</strong><span>{error}{data ? " Data sebelumnya tetap ditampilkan." : ""}</span></div>
            <button type="button" onClick={retry} disabled={loading}>Coba lagi</button>
          </div>
        ) : null}

        {data ? (
          <div className="dashboard-panel__action-grid">
            <button type="button" onClick={() => onNavigate({
              tab: "kalender", date: data.date, alerts: "incomplete",
              outletDates: Object.fromEntries(data.outlets.map(({ id, date }) => [id, date])),
            })}>
              <span className="dashboard-panel__action-icon dashboard-panel__action-icon--danger"><UiIcon name="bell" size={19} /></span>
              <span className="dashboard-panel__action-copy"><strong>Absensi belum lengkap</strong><small>Shift selesai, absen masuk atau pulang belum ada</small></span>
              <b>{data.attendance.incomplete}</b>
              <UiIcon name="chevron-right" size={17} />
            </button>
            <button type="button" onClick={() => onNavigate({ tab: "pengajuan" })}>
              <span className="dashboard-panel__action-icon dashboard-panel__action-icon--warning"><UiIcon name="file" size={19} /></span>
              <span className="dashboard-panel__action-copy"><strong>Cuti, izin, dan sakit</strong><small>Menunggu keputusan</small></span>
              <b>{data.pendingRequests}</b>
              <UiIcon name="chevron-right" size={17} />
            </button>
            <button type="button" onClick={() => onNavigate({ tab: "payroll", ...(data.payrollReview.periodId ? { periodId: data.payrollReview.periodId } : {}) })}>
              <span className="dashboard-panel__action-icon"><UiIcon name="wallet" size={19} /></span>
              <span className="dashboard-panel__action-copy"><strong>Pratinjau payroll</strong><small>{data.payrollReview.count === 0 ? "Tidak ada periode yang perlu ditinjau" : "Periode berakhir, belum dikunci"}</small></span>
              <b>{data.payrollReview.count}</b>
              <UiIcon name="chevron-right" size={17} />
            </button>
          </div>
        ) : null}
      </section>

      {data ? (
        <>
          <section className="dashboard-panel__attendance" aria-labelledby="dashboard-attendance-title">
            <div className="dashboard-panel__attendance-main">
              <span className="dashboard-panel__eyebrow">Status terhadap jadwal outlet</span>
              <h2 id="dashboard-attendance-title">Kehadiran hari ini</h2>
              <div className="dashboard-panel__attendance-total">
                {data.attendance.scheduled > 0 ? <><strong>{data.attendance.checkedIn}<span> / {data.attendance.scheduled}</span></strong><p>karyawan terjadwal sudah masuk</p></>
                  : <p>Belum ada jadwal kerja hari ini.</p>}
              </div>
              <button type="button" onClick={() => onNavigate({ tab: "kalender", date: data.date })}>Lihat kalender <UiIcon name="arrow-right" size={16} /></button>
            </div>
            <div className="dashboard-panel__attendance-states" aria-label="Rincian status kehadiran">
              <article className="dashboard-panel__state dashboard-panel__state--upcoming"><span><UiIcon name="clock" size={17} />Belum waktunya</span><strong>{data.attendance.notStarted}</strong><small>shift belum mulai</small></article>
              <article className="dashboard-panel__state dashboard-panel__state--waiting"><span><UiIcon name="bell" size={17} />Belum masuk</span><strong>{data.attendance.waiting}</strong><small>jadwal sudah dimulai</small></article>
              <article className="dashboard-panel__state dashboard-panel__state--absent"><span><UiIcon name="close" size={17} />Tanpa absensi</span><strong>{data.attendance.absent}</strong><small>shift telah berakhir</small></article>
              <article className="dashboard-panel__state dashboard-panel__state--excused"><span><UiIcon name="check" size={17} />Cuti / izin / sakit</span><strong>{data.attendance.excused}</strong><small>pengajuan disetujui</small></article>
            </div>
          </section>

          <section className="dashboard-panel__outlets" aria-labelledby="dashboard-outlets-title">
            <header className="dashboard-panel__section-heading">
              <div><h2 id="dashboard-outlets-title">Kondisi outlet</h2><p>Outlet dengan isu terbanyak ditampilkan lebih dulu.</p></div>
              <span>{data.outlets.length} outlet</span>
            </header>
            {data.outlets.length === 0 ? (
              <div className="dashboard-panel__empty"><UiIcon name="store" size={21} /><p><strong>Belum ada outlet</strong><span>Tidak ada outlet dalam cakupan akses Anda.</span></p></div>
            ) : (
              <div className="dashboard-panel__outlet-list">
                <div className="dashboard-panel__outlet-labels" aria-hidden="true"><span>#</span><span>Outlet dan kehadiran</span><span>Perlu perhatian</span><span /></div>
                {data.outlets.map((outlet, index) => (
                  <button key={outlet.id} type="button" onClick={() => onNavigate({ tab: "kalender", outletId: outlet.id, date: outlet.date, alerts: outlet.attention > 0 ? "attention" : undefined })}>
                    <span className="dashboard-panel__rank">{index + 1}</span>
                    <span className="dashboard-panel__outlet-name"><strong>{outlet.name}</strong><small>{outlet.scheduled > 0 ? `${outlet.checkedIn} dari ${outlet.scheduled} sudah masuk` : "Belum ada jadwal kerja"}</small></span>
                    <span className={`dashboard-panel__attention${outlet.attention > 0 ? " dashboard-panel__attention--issue" : ""}`}>{outlet.attention > 0 ? `${outlet.attention} isu` : "—"}</span>
                    <UiIcon name="chevron-right" size={17} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="dashboard-panel__activity" aria-labelledby="dashboard-activity-title">
            <header className="dashboard-panel__section-heading">
              <div><h2 id="dashboard-activity-title">Aktivitas hari ini</h2><p>Catatan kehadiran terbaru berdasarkan waktu outlet.</p></div>
              <button type="button" aria-label="Buka laporan" onClick={() => onNavigate({ tab: "laporan" })}><span>Buka laporan</span><UiIcon name="arrow-right" size={16} /></button>
            </header>
            {data.activity.length === 0 ? (
              <div className="dashboard-panel__empty"><UiIcon name="clock" size={21} /><p><strong>Belum ada aktivitas</strong><span>Aktivitas kehadiran terbaru akan muncul di sini.</span></p></div>
            ) : (
              <div className="dashboard-panel__activity-list">
                {data.activity.map((item) => (
                  <article key={item.id}>
                    <span className="dashboard-panel__activity-icon"><UiIcon name={item.type === "Pulang" ? "logout" : "check"} size={17} /></span>
                    <div className="dashboard-panel__activity-person"><strong>{item.employeeName}</strong><span>{item.outletName}</span></div>
                    <div className="dashboard-panel__activity-detail"><strong>{item.type}</strong><span className={`dashboard-panel__activity-status dashboard-panel__activity-status--${statusTone(item.status)}`}>{item.status}</span></div>
                    <time dateTime={item.time}>{formatActivityTime(item.time, item.timezone)}</time>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}
