"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

type MobileStep = "attendance" | "history" | "home" | "login" | "success";
type AttendanceMode = "Masuk" | "Pulang";
type PermissionStateLabel = "denied" | "granted" | "prompt" | "unsupported";

type MobileEmployee = {
  code: string;
  faceEnrollment: "Belum" | "Terdaftar";
  id: string;
  name: string;
  outletId: string;
  position: string;
  status: "Aktif" | "Cuti" | "Nonaktif";
};

type MobileOutlet = {
  address: string;
  id: string;
  latitude: number;
  longitude: number;
  name: string;
  radius: number;
  regionId: string;
  shiftDetectionWindowMinutes: number;
  shifts: Record<"shift1" | "shift2", { end: string; name: string; start: string }>;
  timezone: string;
};

type SalaryPeriod = {
  days: Array<{ key: string; label: string }>;
  endDate: string;
  key: "period1" | "period2";
  startDate: string;
};

type MobileProfile = {
  employee: MobileEmployee;
  homeOutlet: MobileOutlet;
  homeRegion: { code: string; dailyBaseSalary: number; id: string; name: string } | null;
  period: SalaryPeriod;
};

type MobileRecord = {
  biometricStatus: "pending" | "rejected" | "verified";
  deduction: number;
  id: string;
  lateMinutes: number;
  outletId: string;
  shiftKey: "shift1" | "shift2";
  status: string;
  time: string;
  type: "Cuti" | "Izin" | "Masuk" | "Pulang";
};

type TodayState = {
  checkIn: MobileRecord | null;
  checkOut: MobileRecord | null;
  date: string;
  note: MobileRecord | null;
  phase: "belum_masuk" | "sudah_masuk" | "sudah_pulang";
  records: MobileRecord[];
};

type HistoryState = {
  period: SalaryPeriod;
  rows: Array<{
    checkIn: MobileRecord | null;
    checkOut: MobileRecord | null;
    date: string;
    label: string;
    note: MobileRecord | null;
  }>;
};

type SubmitPayload = {
  accuracy: number;
  capturedAt: string;
  clientEventId: string;
  facePhoto: string;
  latitude: number;
  longitude: number;
  type: AttendanceMode;
};

type OutboxItem = {
  createdAt: string;
  id: string;
  payload: SubmitPayload;
};

class MobileApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "MobileApiError";
  }
}

const DEVICE_ID_KEY = "attendance-mobile-device-id";
const OUTBOX_DATABASE = "attendance-mobile-outbox";
const OUTBOX_STORE = "pending-attendance";
const OUTBOX_MAX_AGE_MS = 5 * 60 * 1000;

async function mobileApiRequest<T>(
  path: string,
  init?: RequestInit,
  allowRefresh = true,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: "no-store",
      credentials: "include",
    });
  } catch {
    throw new MobileApiError(0, "NETWORK_ERROR", "Jaringan tidak tersedia.");
  }
  if (response.status === 401 && allowRefresh && !path.includes("/auth/")) {
    const refresh = await fetch("/api/v1/mobile/auth/refresh", {
      body: "{}",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    if (refresh.ok) return mobileApiRequest<T>(path, init, false);
  }
  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    if (!response.ok) {
      throw new MobileApiError(response.status, "INVALID_RESPONSE", "Respons server tidak valid.");
    }
  }
  if (!response.ok) {
    throw new MobileApiError(
      response.status,
      typeof payload.code === "string" ? payload.code : "REQUEST_FAILED",
      typeof payload.error === "string" ? payload.error : "Request gagal.",
    );
  }
  return payload as T;
}

function getDeviceId() {
  const existing = window.localStorage.getItem(DEVICE_ID_KEY);
  if (existing && /^[A-Za-z0-9._:-]{16,128}$/.test(existing)) return existing;
  const created = `web:${crypto.randomUUID()}`;
  window.localStorage.setItem(DEVICE_ID_KEY, created);
  return created;
}

function openOutbox() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(OUTBOX_DATABASE, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(OUTBOX_STORE)) {
        database.createObjectStore(OUTBOX_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB gagal dibuka."));
  });
}

async function putOutboxItem(item: OutboxItem) {
  const database = await openOutbox();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(OUTBOX_STORE, "readwrite");
    transaction.objectStore(OUTBOX_STORE).put(item);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Outbox gagal disimpan."));
  });
  database.close();
}

async function listOutboxItems() {
  const database = await openOutbox();
  const items = await new Promise<OutboxItem[]>((resolve, reject) => {
    const transaction = database.transaction(OUTBOX_STORE, "readwrite");
    const store = transaction.objectStore(OUTBOX_STORE);
    const request = store.getAll();
    let activeItems: OutboxItem[] = [];
    request.onsuccess = () => {
      const cutoff = Date.now() - OUTBOX_MAX_AGE_MS;
      const storedItems = request.result as OutboxItem[];
      activeItems = storedItems
        .filter((item) => {
          const createdAt = new Date(item.createdAt).getTime();
          const fresh = Number.isFinite(createdAt) && createdAt >= cutoff;
          if (!fresh) store.delete(item.id);
          return fresh;
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    };
    transaction.oncomplete = () => resolve(activeItems);
    transaction.onerror = () => reject(transaction.error ?? new Error("Outbox gagal dibaca."));
  });
  database.close();
  return items;
}

async function deleteOutboxItem(id: string) {
  const database = await openOutbox();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(OUTBOX_STORE, "readwrite");
    transaction.objectStore(OUTBOX_STORE).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Outbox gagal dihapus."));
  });
  database.close();
}

async function clearOutbox() {
  const database = await openOutbox();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(OUTBOX_STORE, "readwrite");
    transaction.objectStore(OUTBOX_STORE).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Outbox gagal dibersihkan."));
  });
  database.close();
}

function clockLabel(value: string | undefined, timeZone: string) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(value));
}

function birthDateValue(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

function getCurrentPosition() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("GPS tidak didukung perangkat ini."));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15_000,
    });
  });
}

function FooterNavigation({
  active,
  onNavigate,
}: {
  active: MobileStep;
  onNavigate: (step: MobileStep) => void;
}) {
  return (
    <nav className="mobile-footer-nav" aria-label="Navigasi absensi">
      <button className={active === "home" ? "active" : ""} onClick={() => onNavigate("home")} type="button">
        <span className="mobile-nav-icon home" aria-hidden="true" />
        Beranda
      </button>
      <button className={active === "attendance" ? "active" : ""} onClick={() => onNavigate("attendance")} type="button">
        <span className="mobile-nav-icon attendance" aria-hidden="true" />
        Absensi
      </button>
      <button className={active === "history" ? "active" : ""} onClick={() => onNavigate("history")} type="button">
        <span className="mobile-nav-icon history" aria-hidden="true" />
        Riwayat
      </button>
    </nav>
  );
}

export function MobileAttendance() {
  const [step, setStep] = useState<MobileStep>("login");
  const [ready, setReady] = useState(false);
  const [employeeCode, setEmployeeCode] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [pin, setPin] = useState("");
  const [profile, setProfile] = useState<MobileProfile | null>(null);
  const [today, setToday] = useState<TodayState | null>(null);
  const [history, setHistory] = useState<HistoryState | null>(null);
  const [mode, setMode] = useState<AttendanceMode>("Masuk");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [cameraPermission, setCameraPermission] = useState<PermissionStateLabel>("prompt");
  const [locationPermission, setLocationPermission] = useState<PermissionStateLabel>("prompt");
  const [cameraReady, setCameraReady] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [clock, setClock] = useState(new Date());
  const [lastSuccess, setLastSuccess] = useState<MobileRecord | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
  }, []);

  const loadAttendance = useCallback(async (activeProfile: MobileProfile) => {
    const [todayPayload, historyPayload] = await Promise.all([
      mobileApiRequest<TodayState & { ok: true }>("/api/v1/mobile/attendance/today"),
      mobileApiRequest<HistoryState & { ok: true }>(
        `/api/v1/mobile/attendance/history?periodStart=${encodeURIComponent(activeProfile.period.startDate)}`,
      ),
    ]);
    setToday(todayPayload);
    setHistory(historyPayload);
    setMode(todayPayload.phase === "belum_masuk" ? "Masuk" : "Pulang");
  }, []);
  const flushOutbox = useCallback(
    async (activeProfile: MobileProfile | null) => {
      if (!navigator.onLine || !activeProfile) return;
      let items: OutboxItem[];
      try {
        items = await listOutboxItems();
      } catch {
        return;
      }
      if (items.length === 0) {
        setPendingCount(0);
        return;
      }
      let acceptedCount = 0;
      let rejectedCount = 0;
      for (const item of items) {
        try {
          await mobileApiRequest("/api/v1/mobile/attendance/submit", {
            body: JSON.stringify(item.payload),
            headers: { "Content-Type": "application/json" },
            method: "POST",
          });
          await deleteOutboxItem(item.id);
          acceptedCount += 1;
        } catch (submitError) {
          if (
            submitError instanceof MobileApiError &&
            submitError.status >= 400 &&
            submitError.status < 500
          ) {
            await deleteOutboxItem(item.id);
            rejectedCount += 1;
            setError(`Absensi tertunda ditolak: ${submitError.message} Ambil bukti baru.`);
            continue;
          }
          break;
        }
      }
      const remaining = await listOutboxItems();
      setPendingCount(remaining.length);
      if (remaining.length === 0) {
        await loadAttendance(activeProfile);
        if (acceptedCount > 0 && rejectedCount === 0) {
          setMessage("Absensi tertunda berhasil diterima server.");
        }
      }
    },
    [loadAttendance],
  );

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/attendance-sw.js");
    }
    void listOutboxItems().then((items) => setPendingCount(items.length)).catch(() => undefined);
    if (navigator.permissions) {
      void navigator.permissions
        .query({ name: "camera" as PermissionName })
        .then((status) => {
          setCameraPermission(status.state);
          status.onchange = () => setCameraPermission(status.state);
        })
        .catch(() => setCameraPermission("unsupported"));
      void navigator.permissions
        .query({ name: "geolocation" })
        .then((status) => {
          setLocationPermission(status.state);
          status.onchange = () => setLocationPermission(status.state);
        })
        .catch(() => setLocationPermission("unsupported"));
    }
    let active = true;
    void mobileApiRequest<MobileProfile & { ok: true }>("/api/v1/mobile/me")
      .then(async (payload) => {
        if (!active) return;
        setProfile(payload);
        await loadAttendance(payload);
        await flushOutbox(payload);
        if (active) setStep("home");
      })
      .catch(() => {
        if (active) setStep("login");
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
      stopCamera();
    };
  }, [flushOutbox, loadAttendance, stopCamera]);

  useEffect(() => {
    const handleOnline = () => void flushOutbox(profile);
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [flushOutbox, profile]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const payload = await mobileApiRequest<MobileProfile & { ok: true }>(
        "/api/v1/mobile/auth/login",
        {
          body: JSON.stringify({
            birthDate,
            code: employeeCode,
            pin,
            device: { id: getDeviceId(), platform: "web" },
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        },
        false,
      );
      setProfile(payload);
      await loadAttendance(payload);
      await flushOutbox(payload);
      setEmployeeCode("");
      setBirthDate("");
      setPin("");
      setStep("home");
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Login gagal.");
    }
  }

  async function logout() {
    stopCamera();
    try {
      await mobileApiRequest("/api/v1/mobile/auth/logout", { method: "POST" }, false);
    } catch {
      // The local session is cleared even if the server session already expired.
    }
    try {
      await clearOutbox();
    } catch {
      // IndexedDB may be unavailable in restricted browser modes.
    }
    setPendingCount(0);
    setProfile(null);
    setToday(null);
    setHistory(null);
    setLastSuccess(null);
    setMessage("");
    setError("");
    setStep("login");
  }

  async function startCamera() {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraPermission("unsupported");
      setError("Kamera tidak didukung browser ini.");
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", height: { ideal: 720 }, width: { ideal: 720 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraPermission("granted");
      setCameraReady(true);
      setMessage("Kamera aktif. Posisikan satu wajah di dalam bingkai.");
    } catch {
      setCameraPermission("denied");
      setError("Akses kamera ditolak. Izinkan kamera dari pengaturan situs.");
    }
  }

  function captureFacePhoto() {
    const video = videoRef.current;
    if (!video || !cameraReady || video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error("Aktifkan kamera dan tunggu pratinjau muncul.");
    }
    const maxSide = 640;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Browser gagal mengambil foto.");
    context.translate(canvas.width, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL("image/jpeg", 0.72);
    if (photo.length > 420 * 1024) {
      throw new Error("Foto terlalu besar. Coba ulang dengan resolusi lebih rendah.");
    }
    return photo;
  }

  async function submitAttendance() {
    if (!profile || submitting) return;
    setSubmitting(true);
    setError("");
    setMessage("Mengambil lokasi presisi dan bukti wajah…");
    try {
      const position = await getCurrentPosition();
      setLocationPermission("granted");
      const payload: SubmitPayload = {
        accuracy: position.coords.accuracy,
        capturedAt: new Date().toISOString(),
        clientEventId: crypto.randomUUID(),
        facePhoto: captureFacePhoto(),
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        type: mode,
      };
      const item: OutboxItem = {
        createdAt: payload.capturedAt,
        id: payload.clientEventId,
        payload,
      };
      await putOutboxItem(item);
      setPendingCount((count) => count + 1);
      if (!navigator.onLine) {
        setMessage("Absensi tersimpan sebagai tertunda, belum diterima server. Sambungkan internet dalam lima menit.");
        setStep("home");
        return;
      }
      try {
        const result = await mobileApiRequest<{
          ok: true;
          record: MobileRecord;
          today: TodayState;
        }>("/api/v1/mobile/attendance/submit", {
          body: JSON.stringify(payload),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        await deleteOutboxItem(item.id);
        setPendingCount((count) => Math.max(0, count - 1));
        setToday(result.today);
        setLastSuccess(result.record);
        setMessage("");
        stopCamera();
        await loadAttendance(profile);
        setStep("success");
      } catch (submitError) {
        if (
          submitError instanceof MobileApiError &&
          submitError.status >= 400 &&
          submitError.status < 500
        ) {
          await deleteOutboxItem(item.id);
          setPendingCount((count) => Math.max(0, count - 1));
          throw submitError;
        }
        setMessage("Pengiriman tertunda, belum diterima server. Sistem akan mencoba lagi saat jaringan pulih.");
        setStep("home");
      }
    } catch (submitError) {
      if (
        submitError &&
        typeof submitError === "object" &&
        "code" in submitError &&
        submitError.code === 1
      ) {
        setLocationPermission("denied");
      }
      setError(submitError instanceof Error ? submitError.message : "Absensi gagal dikirim.");
    } finally {
      setSubmitting(false);
    }
  }

  function navigate(next: MobileStep) {
    if (next !== "attendance") stopCamera();
    setError("");
    setStep(next);
  }

  if (!ready) {
    return (
      <main className="mobile-attendance-page">
        <section className="phone-frame"><div className="mobile-login-screen"><p>Memeriksa sesi aman…</p></div></section>
      </main>
    );
  }

  if (step === "login" || !profile) {
    return (
      <main className="mobile-attendance-page">
        <section className="phone-frame">
          <div className="mobile-login-screen">
            <div className="mobile-brand"><span className="mobile-logo">AC</span><span>Attendance Control</span></div>
            <div className="mobile-login-copy">
              <h1>Absensi karyawan</h1>
              <p>Masuk dengan kode karyawan, tanggal lahir, dan PIN pribadi.</p>
            </div>
            <form className="mobile-login-form" onSubmit={login}>
              <label>
                Kode karyawan
                <input autoComplete="username" inputMode="numeric" maxLength={4} minLength={4} pattern="\d{4}" required value={employeeCode} onChange={(event) => setEmployeeCode(event.target.value.replace(/\D/g, "").slice(0, 4))} />
              </label>
              <label>
                Tanggal lahir
                <input autoComplete="bday" inputMode="numeric" maxLength={10} pattern="\d{2}/\d{2}/\d{4}" placeholder="dd/mm/yyyy" required value={birthDate} onChange={(event) => setBirthDate(birthDateValue(event.target.value))} />
              </label>
              <label>
                PIN absensi
                <input
                  autoComplete="current-password"
                  inputMode="numeric"
                  maxLength={12}
                  minLength={6}
                  pattern="\d{6,12}"
                  required
                  type="password"
                  value={pin}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 12))}
                />
              </label>
              {error ? <p className="mobile-error" role="alert">{error}</p> : null}
              <button className="mobile-primary" type="submit">Masuk</button>
            </form>
          </div>
        </section>
      </main>
    );
  }

  const timezone = profile.homeOutlet.timezone;
  const currentTime = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: timezone,
  }).format(clock);
  const currentDate = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "full",
    timeZone: timezone,
  }).format(clock);

  if (step === "success" && lastSuccess) {
    return (
      <main className="mobile-attendance-page">
        <section className="phone-frame">
          <div className="mobile-success-screen">
            <span className="mobile-logo">✓</span>
            <h1>Absensi diterima server</h1>
            <p>{lastSuccess.type} tercatat pukul {clockLabel(lastSuccess.time, timezone)}. Status biometrik: {lastSuccess.biometricStatus === "verified" ? "terverifikasi" : "menunggu verifikasi"}.</p>
            <button className="mobile-primary" onClick={() => navigate("home")} type="button">Kembali ke beranda</button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="mobile-attendance-page">
      <section className="phone-frame">
        <div className="mobile-home-screen compact">
          <header className="mobile-app-header">
            <div>
              <span>{profile.employee.code} · {profile.employee.position}</span>
              <h1>{profile.employee.name}</h1>
              <p>{profile.homeOutlet.name} · {profile.homeOutlet.address}</p>
            </div>
            <button className="mobile-header-badge" aria-label="Keluar" onClick={logout} type="button"><span className="mobile-nav-icon logout" /></button>
          </header>

          {pendingCount > 0 ? <p className="mobile-note" role="status">{pendingCount} absensi tertunda belum diterima server.</p> : null}
          {message ? <p className="mobile-note" role="status">{message}</p> : null}
          {error ? <p className="mobile-error" role="alert">{error}</p> : null}

          {step === "home" ? (
            <>
              <article className="mobile-home-card">
                <span>Waktu server outlet</span>
                <h2>{profile.homeOutlet.name}</h2>
                <p>{currentDate}</p>
                <div className="mobile-current-time"><small>{timezone}</small><strong>{currentTime}</strong></div>
              </article>
              <section className="mobile-history-card">
                <div className="mobile-history-heading"><div><span>Status hari kerja</span><h2>{today?.date ?? "-"}</h2></div><small>{today?.phase.replaceAll("_", " ") ?? "memuat"}</small></div>
                <div className="mobile-check-grid">
                  <article className={today?.checkIn ? "ok" : ""}><span>Masuk</span><strong>{clockLabel(today?.checkIn?.time, timezone)}</strong></article>
                  <article className={today?.checkOut ? "ok" : ""}><span>Pulang</span><strong>{clockLabel(today?.checkOut?.time, timezone)}</strong></article>
                </div>
                <button className="mobile-presence-menu" disabled={today?.phase === "sudah_pulang"} onClick={() => { setMode(today?.phase === "belum_masuk" ? "Masuk" : "Pulang"); navigate("attendance"); }} type="button">{today?.phase === "sudah_pulang" ? "Absensi hari ini lengkap" : "Mulai absensi"}</button>
              </section>
            </>
          ) : null}

          {step === "attendance" ? (
            <>
              <div className="mobile-segment">
                <button className={mode === "Masuk" ? "active" : ""} disabled={today?.phase !== "belum_masuk"} onClick={() => setMode("Masuk")} type="button">Masuk</button>
                <button className={mode === "Pulang" ? "active" : ""} disabled={today?.phase !== "sudah_masuk"} onClick={() => setMode("Pulang")} type="button">Pulang</button>
              </div>
              <div className="mobile-scan-time"><span>{currentDate}</span><strong>{currentTime}</strong></div>
              <div className="mobile-camera"><video ref={videoRef} autoPlay muted playsInline />{!cameraReady ? <span>Pratinjau kamera belum aktif</span> : null}</div>
              <div className="mobile-actions one"><button className={cameraReady ? "active" : ""} onClick={startCamera} type="button">{cameraReady ? "Mulai ulang kamera" : "Izinkan kamera"}</button></div>
              <div className="mobile-check-grid">
                <article className={cameraPermission === "granted" ? "ok" : ""}><span>Kamera</span><strong>{cameraPermission === "denied" ? "Izin ditolak" : cameraPermission === "granted" ? "Siap mengambil bukti" : "Memerlukan izin"}</strong></article>
                <article className={locationPermission === "granted" ? "ok" : ""}><span>GPS</span><strong>{locationPermission === "denied" ? "Izin ditolak" : locationPermission === "granted" ? "Izin tersedia" : "Diambil saat kirim"}</strong></article>
              </div>
              <p className="mobile-note">Server menentukan waktu, outlet terdekat, radius, shift, duplikasi, dan hasil verifikasi biometrik. Foto lokal bukan bukti verifikasi.</p>
              <button className="mobile-submit" disabled={!cameraReady || submitting} onClick={submitAttendance} type="button">{submitting ? "Mengirim…" : `Kirim absensi ${mode}`}</button>
            </>
          ) : null}

          {step === "history" ? (
            <section className="mobile-history-card">
              <div className="mobile-history-heading"><div><span>Riwayat penggajian</span><h2>{history?.period.startDate} – {history?.period.endDate}</h2></div></div>
              <table className="mobile-attendance-table"><thead><tr><th>Tanggal</th><th>Masuk</th><th>Pulang</th><th>Status</th></tr></thead><tbody>{history?.rows.map((row) => <tr key={row.date}><td>{row.label}</td><td>{clockLabel(row.checkIn?.time, timezone)}</td><td>{clockLabel(row.checkOut?.time, timezone)}</td><td>{row.note?.type ?? row.checkIn?.status ?? "-"}</td></tr>)}</tbody></table>
            </section>
          ) : null}
        </div>
        <FooterNavigation active={step} onNavigate={navigate} />
      </section>
    </main>
  );
}
