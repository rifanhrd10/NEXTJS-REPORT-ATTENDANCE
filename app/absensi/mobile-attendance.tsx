"use client";

import { Activity, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { MobileAttendanceHistory } from "../api/_lib/mobile-service";
import { PasswordInput } from "../password-input";
import { UiIcon } from "../ui-icon";
import { EmployeeOperations } from "../operations/employee-operations";
import type { BaseShiftKey, Shift, ShiftKey } from "../operations/shifts";
import { dateInZone, isCalendarMonth, shiftCalendarMonth } from "../operations/time";
import { encodeAttendancePhoto } from "./attendance-photo";
import "./mobile-attendance.css";

type MobileStep = "attendance" | "history" | "home" | "login" | "success" | "services";
type AttendanceMode = "Masuk" | "Pulang";

type MobileEmployee = {
  code: string;
  id: string;
  name: string;
  outletId: string;
  position: string;
  status: "Aktif" | "Nonaktif";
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
  shifts: Record<BaseShiftKey, Shift>;
  timezone: string;
};

type MobileProfile = {
  employee: MobileEmployee;
  homeOutlet: MobileOutlet;
  homeRegion: { code: string; id: string; name: string } | null;
};

type MobileRecord = {
  id: string;
  lateMinutes: number;
  outletId: string;
  shiftKey: ShiftKey;
  status: string;
  time: string;
  type: "Cuti" | "Izin" | "Masuk" | "Pulang";
};

type TodayState = {
  outlet: {id: string; name: string; timezone: string} | null;
  assignment: {kind: "work" | "off"; start: string; end: string} | null;
  checkInOpensLabel: string | null;
  checkInWaitMs: number;
  absence: {kind: "leave" | "permission" | "sick"; paid: boolean} | null;
  checkIn: MobileRecord | null;
  checkOut: MobileRecord | null;
  date: string;
  note: MobileRecord | null;
  phase: "belum_masuk" | "sudah_masuk" | "sudah_pulang";
  records: MobileRecord[];
};

type HistoryResult = MobileAttendanceHistory | { month: string; error: string };

type SubmitPayload = {
  accuracy: number;
  capturedAt: string;
  clientEventId: string;
  employeeId: string;
  facePhoto: string;
  latitude: number;
  longitude: number;
  type: AttendanceMode;
};

type CapturedPhoto = Pick<SubmitPayload, "capturedAt" | "clientEventId" | "employeeId" | "facePhoto" | "type">;
type AttendanceReview =
  | { state: "checking" }
  | { state: "failed"; kind: "schedule" | "location" | "photo" | "attendance"; message: string }
  | { state: "checked"; location: { outletName: string; distance: number }; payload: SubmitPayload };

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
    throw new MobileApiError(0, "NETWORK_ERROR", "Tidak dapat terhubung. Periksa koneksi internet.");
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
      throw new MobileApiError(response.status, "INVALID_RESPONSE", "Server tidak dapat memproses permintaan.");
    }
  }
  if (!response.ok) {
    throw new MobileApiError(
      response.status,
      typeof payload.code === "string" ? payload.code : "REQUEST_FAILED",
      typeof payload.error === "string" ? payload.error : "Permintaan gagal diproses.",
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

async function listOutboxItems(employeeId: string, discard = false) {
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
          const own = item.payload.employeeId === employeeId;
          if (!fresh || !item.payload.employeeId || (discard && own)) store.delete(item.id);
          return fresh && own && !discard;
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

function clockLabel(value: string | undefined, timeZone: string) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(value));
}

function dateLabel(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(date);
}

const approvedAbsenceLabels = { leave: "Cuti", permission: "Izin", sick: "Sakit" };
const clockZoneLabels: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

const historyStatuses: Record<MobileAttendanceHistory["rows"][number]["status"], { label: string; tone: string }> = {
  complete: { label: "Lengkap", tone: "complete" },
  "missing-in": { label: "Belum absen masuk", tone: "warning" },
  "missing-out": { label: "Belum absen pulang", tone: "warning" },
  rejected: { label: "Absensi ditolak", tone: "danger" },
  leave: { label: approvedAbsenceLabels.leave, tone: "quiet" },
  permission: { label: approvedAbsenceLabels.permission, tone: "quiet" },
  sick: { label: approvedAbsenceLabels.sick, tone: "quiet" },
};

function homeAttendanceStatus(today: TodayState | null) {
  if (!today) return "Belum tersedia";
  if (today.phase === "sudah_pulang") return "Absensi lengkap";
  if (today.phase === "sudah_masuk") return "Sudah masuk";
  if (today.absence) return approvedAbsenceLabels[today.absence.kind];
  if (today.assignment?.kind === "off") return "Libur";
  if (!today.assignment) return "Belum ada jadwal";
  return "Belum masuk";
}

function attendanceBlockReason(today: TodayState | null) {
  if (!today) return "Jadwal belum dapat diperiksa.";
  if (today.phase === "sudah_masuk") return null;
  if (today.phase === "sudah_pulang") return "Absensi hari ini sudah lengkap.";
  if (today.absence) return "Ada cuti, izin, atau sakit yang sudah disetujui untuk tanggal ini.";
  if (today.assignment?.kind === "off") return "Hari ini dijadwalkan libur.";
  if (!today.assignment) return "Belum ada jadwal kerja. Minta kepala toko atau admin menambahkannya di menu Jadwal Kerja.";
  return null;
}

function locationErrorMessage(error: unknown) {
  if (error && typeof error === "object" && "code" in error) {
    if (error.code === 1) return "Akses lokasi ditolak. Izinkan lokasi dari pengaturan situs.";
    if (error.code === 2) return "Lokasi tidak ditemukan. Aktifkan GPS lalu coba lagi.";
    if (error.code === 3) return "Pencarian lokasi terlalu lama. Coba lagi di area terbuka.";
  }
  return error instanceof Error ? error.message : "Lokasi tidak dapat diambil.";
}

function attendanceReviewFailure(error: unknown): Extract<AttendanceReview, { state: "failed" }> {
  const code = error instanceof MobileApiError ? error.code : null;
  const kind = code === "SHIFT_NOT_MATCHED" || code === "SCHEDULED_OFF" || code === "ROSTER_REQUIRED" || code === "APPROVED_ABSENCE"
    ? "schedule" : code === "STALE_CAPTURE" ? "photo"
    : code === null || code === "OUT_OF_RADIUS" || code === "NO_ACTIVE_OUTLET" ? "location" : "attendance";
  return { state: "failed", kind, message: locationErrorMessage(error) };
}

const reviewLabels = { schedule: "Jadwal kerja", location: "Lokasi", photo: "Foto absensi", attendance: "Pemeriksaan absensi" } as const;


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
  const items = [
    { icon: "grid", label: "Beranda", step: "home" },
    { icon: "clock", label: "Absensi", step: "attendance" },
    { icon: "calendar", label: "Riwayat", step: "history" },
    { icon: "briefcase", label: "Layanan", step: "services" },
  ] as const;

  return (
    <nav className="mobile-footer-nav" aria-label="Navigasi utama">
      {items.map((item) => (
        <button
          aria-current={active === item.step ? "page" : undefined}
          key={item.step}
          onClick={() => onNavigate(item.step)}
          type="button"
        >
          <span className="mobile-footer-icon"><UiIcon name={item.icon} size={20} /></span>
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

export function MobileAttendance() {
  const [step, setStep] = useState<MobileStep>("login");
  const [ready, setReady] = useState(false);
  const [employeeCode, setEmployeeCode] = useState("");
  const [pin, setPin] = useState("");
  const [profile, setProfile] = useState<MobileProfile | null>(null);
  const [today, setToday] = useState<TodayState | null>(null);
  const [checkingSchedule, setCheckingSchedule] = useState(false);
  const [scheduleError, setScheduleError] = useState("");
  const [history, setHistory] = useState<HistoryResult | null>(null);
  const [historyMonth, setHistoryMonth] = useState("");
  const [historyRevision, setHistoryRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [takingPhoto, setTakingPhoto] = useState(false);
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [review, setReview] = useState<AttendanceReview | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [clock, setClock] = useState(new Date());
  const [lastSuccess, setLastSuccess] = useState<MobileRecord | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraStartId = useRef(0);
  const screenRef = useRef<HTMLDivElement>(null);
  const scheduleBlockReason = scheduleError || attendanceBlockReason(today);
  const checkInHint = today?.phase === "belum_masuk" && !scheduleBlockReason && today.checkInOpensLabel
    ? `Absen masuk mulai pukul ${today.checkInOpensLabel}.` : null;
  const waitingForCheckIn = Boolean(checkInHint && today && today.checkInWaitMs > 0);
  const blockedReason = waitingForCheckIn ? checkInHint : scheduleBlockReason;
  const canCapture = !checkingSchedule && !blockedReason;
  const mode = today?.phase === "sudah_masuk" ? "Pulang" : "Masuk";
  const showSubmit = step === "attendance" && canCapture && photo !== null;
  const checked = review?.state === "checked" ? review : null;
  const failedReview = review?.state === "failed" ? review : null;
  const photoExpiresAt = photo ? Date.parse(photo.capturedAt) + OUTBOX_MAX_AGE_MS : 0;
  const expired = photoExpiresAt > 0 && clock.getTime() >= photoExpiresAt;
  const canSend = showSubmit && checked?.payload.type === mode && !expired;
  const currentHistoryMonth = step === "history" && profile ? dateInZone(clock, profile.homeOutlet.timezone).slice(0, 7) : "";
  const selectedHistoryMonth = historyMonth || currentHistoryMonth;
  const visibleHistory = selectedHistoryMonth === history?.month ? history : null;

  useLayoutEffect(() => {
    screenRef.current?.scrollTo(0, 0);
  }, [step]);

  const stopCamera = useCallback(() => {
    cameraStartId.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
    setCameraError("");
    setCameraStarting(false);
  }, []);

  const resetCapture = useCallback(() => {
    stopCamera();
    setTakingPhoto(false);
    setPhoto(null);
    setReview(null);
  }, [stopCamera]);

  const loadAttendance = useCallback(async () => {
    setToday(await mobileApiRequest<TodayState>("/api/v1/mobile/attendance/today"));
  }, []);
  const flushOutbox = useCallback(
    async (activeProfile: MobileProfile | null) => {
      if (!navigator.onLine || !activeProfile) return;
      let items: OutboxItem[];
      try {
        items = await listOutboxItems(activeProfile.employee.id);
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
            setError(`Absensi tertunda ditolak: ${submitError.message} Ambil foto dan lokasi baru.`);
            continue;
          }
          break;
        }
      }
      const remaining = await listOutboxItems(activeProfile.employee.id);
      setPendingCount(remaining.length);
      if (remaining.length === 0) {
        setHistory(null);
        setHistoryRevision((revision) => revision + 1);
        await loadAttendance();
        if (acceptedCount > 0 && rejectedCount === 0) {
          setMessage("Absensi tertunda telah tersimpan.");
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
    if (!today?.checkInWaitMs) return;
    const timer = window.setTimeout(() => {
      setToday((current) => current === today ? { ...today, checkInWaitMs: 0 } : current);
    }, today.checkInWaitMs);
    return () => window.clearTimeout(timer);
  }, [today]);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/attendance-sw.js");
    }
    let active = true;
    void mobileApiRequest<MobileProfile & { ok: true }>("/api/v1/mobile/me")
      .then(async (payload) => {
        if (!active) return;
        setProfile(payload);
        await loadAttendance();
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

  useEffect(() => {
    if (step !== "attendance" || !checkingSchedule) return;
    const controller = new AbortController();
    void mobileApiRequest<TodayState>("/api/v1/mobile/attendance/today", { signal: controller.signal })
      .then((value) => {
        if (controller.signal.aborted) return;
        setToday(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setScheduleError("Jadwal tidak dapat diperiksa. Periksa koneksi lalu coba lagi.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setCheckingSchedule(false);
      });
    return () => controller.abort();
  }, [step, checkingSchedule]);

  useEffect(() => {
    if (step !== "history" || !selectedHistoryMonth) return;
    const controller = new AbortController();
    const month = selectedHistoryMonth;
    void mobileApiRequest<MobileAttendanceHistory>(`/api/v1/mobile/attendance/history?month=${month}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setHistory(result); })
      .catch(() => {
        if (!controller.signal.aborted) setHistory({ month, error: "Riwayat tidak dapat dimuat. Coba lagi." });
      });
    return () => controller.abort();
  }, [step, selectedHistoryMonth, historyRevision]);

  function changeHistoryMonth(value: string) {
    if (value === selectedHistoryMonth || !isCalendarMonth(value) || value > currentHistoryMonth) return;
    setHistory(null);
    setHistoryMonth(value === currentHistoryMonth ? "" : value);
  }

  function recheckSchedule() {
    resetCapture();
    setScheduleError("");
    setCheckingSchedule(true);
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const payload = await mobileApiRequest<MobileProfile & { ok: true }>(
        "/api/v1/mobile/auth/login",
        {
          body: JSON.stringify({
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
      await loadAttendance();
      await flushOutbox(payload);
      setEmployeeCode("");
      setPin("");
      setStep("home");
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Tidak dapat masuk.");
    }
  }

  async function logout() {
    resetCapture();
    try {
      await mobileApiRequest("/api/v1/mobile/auth/logout", { method: "POST" }, false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Tidak dapat keluar dari akun.");
      return;
    }
    try {
      if (profile) await listOutboxItems(profile.employee.id, true);
    } catch {
      // IndexedDB may be unavailable in restricted browser modes.
    }
    setPendingCount(0);
    setProfile(null);
    setToday(null);
    setCheckingSchedule(false);
    setScheduleError("");
    setHistory(null);
    setHistoryMonth("");
    setLastSuccess(null);
    setMessage("");
    setError("");
    setStep("login");
  }

  async function startCamera() {
    if (!canCapture || submitting || cameraStarting) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Browser ini tidak mendukung kamera.");
      return;
    }
    resetCapture();
    const startId = cameraStartId.current;
    setCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", height: { ideal: 720 }, width: { ideal: 720 } },
      });
      if (startId !== cameraStartId.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      if (startId !== cameraStartId.current) return;
      setCameraReady(true);
    } catch (failure) {
      if (startId !== cameraStartId.current) return;
      stopCamera();
      const denied = failure instanceof DOMException && (failure.name === "NotAllowedError" || failure.name === "SecurityError");
      setCameraError(denied
        ? "Izin kamera ditolak. Izinkan kamera di pengaturan situs, lalu coba lagi."
        : "Kamera tidak dapat dibuka. Pastikan kamera tersedia dan tidak dipakai aplikasi lain.");
    } finally {
      if (startId === cameraStartId.current) setCameraStarting(false);
    }
  }

  async function verifyCapture(capture: CapturedPhoto) {
    const attempt = cameraStartId.current;
    setReview({ state: "checking" });
    setError("");
    try {
      const { coords } = await getCurrentPosition();
      if (attempt !== cameraStartId.current) return;
      const locationPayload = { capturedAt: capture.capturedAt, employeeId: capture.employeeId, type: capture.type,
        accuracy: coords.accuracy, latitude: coords.latitude, longitude: coords.longitude };
      const result = await mobileApiRequest<{ location: { outletName: string; distance: number } }>("/api/v1/mobile/attendance/verify", {
        body: JSON.stringify(locationPayload),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      if (attempt === cameraStartId.current) {
        setReview({ state: "checked", location: result.location, payload: { ...capture, ...locationPayload } });
      }
    } catch (failure) {
      if (attempt === cameraStartId.current) setReview(attendanceReviewFailure(failure));
    }
  }

  async function takePhoto() {
    const video = videoRef.current;
    if (!profile || !canCapture || takingPhoto || !cameraReady || !video?.videoWidth || !video.videoHeight) return;
    const attempt = cameraStartId.current;
    const capturedAt = new Date().toISOString();
    setTakingPhoto(true);
    setError("");
    try {
      const facePhoto = await encodeAttendancePhoto(video);
      if (attempt !== cameraStartId.current) return;
      const capture: CapturedPhoto = {
        capturedAt, facePhoto, clientEventId: crypto.randomUUID(), employeeId: profile.employee.id, type: mode,
      };
      setTakingPhoto(false);
      stopCamera();
      setPhoto(capture);
      void verifyCapture(capture);
    } catch (failure) {
      if (attempt === cameraStartId.current) setError(failure instanceof Error ? failure.message : "Foto tidak dapat diambil.");
    } finally {
      if (attempt === cameraStartId.current) setTakingPhoto(false);
    }
  }

  async function submitAttendance() {
    if (!checked || !canSend || submitting || photoExpiresAt <= Date.now()) return;
    const { payload } = checked;
    setSubmitting(true);
    setError("");
    try {
      const item: OutboxItem = {
        createdAt: payload.capturedAt,
        id: payload.clientEventId,
        payload,
      };
      await putOutboxItem(item);
      setPendingCount((count) => count + 1);
      if (!navigator.onLine) {
        setMessage("Absensi menunggu dikirim. Sambungkan internet dalam lima menit.");
        resetCapture();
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
        resetCapture();
        setHistory(null);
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
        setMessage("Absensi menunggu dikirim dan akan dicoba lagi saat jaringan pulih.");
        resetCapture();
        setStep("home");
      }
    } catch (submitError) {
      setMessage("");
      if (submitError instanceof MobileApiError && ["ROSTER_REQUIRED", "SCHEDULED_OFF", "APPROVED_ABSENCE"].includes(submitError.code)) {
        recheckSchedule();
        return;
      }
      if (submitError instanceof MobileApiError && ["SHIFT_NOT_MATCHED", "STALE_CAPTURE", "OUT_OF_RADIUS"].includes(submitError.code)) {
        setReview(attendanceReviewFailure(submitError));
        return;
      }
      setError(locationErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  function navigate(next: MobileStep) {
    if (submitting) return;
    if (next === "attendance" && step !== "attendance" && navigator.onLine) {
      recheckSchedule();
    } else if (next !== "attendance") {
      resetCapture();
      setCheckingSchedule(false);
    }
    setMessage("");
    setError("");
    setStep(next);
    if (next === "history" && step !== "history") setHistory(null);
  }

  if (!ready) {
    return (
      <main className="mobile-attendance-page">
        <section className="phone-frame">
          <div className="mobile-login-screen mobile-session-screen" aria-live="polite">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mobile-brand-wordmark" src="/sora-logo.png" alt="SORA Software" width="800" height="187" />
            <p>Memeriksa sesi…</p>
          </div>
        </section>
      </main>
    );
  }

  if (step === "login" || !profile) {
    return (
      <main className="mobile-attendance-page">
        <section className="phone-frame">
          <div className="mobile-login-screen">
            <div className="mobile-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="mobile-brand-wordmark" src="/sora-logo.png" alt="SORA Software" width="800" height="187" />
            </div>
            <div className="mobile-login-copy">
              <h1>Masuk</h1>
            </div>
            <form className="mobile-login-form" onSubmit={login}>
              <label>
                <span>Kode karyawan</span>
                <input autoComplete="username" inputMode="numeric" maxLength={4} minLength={4} pattern="\d{4}" placeholder="Contoh: 0123" required value={employeeCode} onChange={(event) => setEmployeeCode(event.target.value.replace(/\D/g, "").slice(0, 4))} />
              </label>
              <label>
                <span>PIN absensi</span>
                <PasswordInput
                  autoComplete="current-password"
                  inputMode="numeric"
                  maxLength={12}
                  minLength={6}
                  pattern="\d{6,12}"
                  placeholder="6–12 digit PIN"
                  required
                  toggleLabel="PIN absensi"
                  value={pin}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 12))}
                />
              </label>
              {error ? <p className="mobile-error" role="alert"><UiIcon name="shield" size={18} />{error}</p> : null}
              <button className="mobile-primary" type="submit">
                <span>Masuk</span>
                <UiIcon name="arrow-right" size={19} />
              </button>
            </form>
          </div>
        </section>
      </main>
    );
  }

  const timezone = today?.outlet?.timezone ?? profile.homeOutlet.timezone;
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
  const homeMode = canCapture && today ? mode : null;
  const complete = today?.phase === "sudah_pulang";
  const homeStatus = checkingSchedule ? "Memeriksa jadwal" : scheduleError && !complete ? "Jadwal belum diperiksa"
    : waitingForCheckIn ? "Belum waktunya absen" : homeAttendanceStatus(today);
  const homeNote = scheduleError && !complete ? scheduleError
    : today?.absence ? `${approvedAbsenceLabels[today.absence.kind]} disetujui · ${today.absence.paid ? "Berbayar" : "Tidak berbayar"}`
    : today?.assignment?.kind === "off" ? "Tidak ada shift kerja hari ini."
    : today?.assignment ? `Shift ${today.assignment.start} – ${today.assignment.end}`
    : !complete && !homeMode ? "Jadwal belum tersedia. Hubungi kepala toko." : "";
  const overnight = step === "home" && today !== null && today.date !== dateInZone(clock, timezone);

  const success = step === "success" ? lastSuccess : null;
  return (
    <main className="mobile-attendance-page">
      <section className={success ? "phone-frame" : "phone-frame phone-frame--app"}>
        <div className={success ? "mobile-success-screen" : "mobile-home-screen"} ref={screenRef}>
          {success && <>
            <span className="mobile-success-mark"><UiIcon name="check" size={32} /></span>
            <div className="mobile-success-copy">
              <h1>Absensi tersimpan</h1>
            </div>
            <dl className="mobile-success-summary">
              <div><dt>Jenis</dt><dd>{success.type}</dd></div>
              <div><dt>Waktu</dt><dd>{clockLabel(success.time, timezone)}</dd></div>
              <div><dt>Kehadiran</dt><dd>{success.status}</dd></div>
            </dl>
            <button className="mobile-primary" onClick={() => navigate("home")} type="button">
              <span>Kembali ke beranda</span>
              <UiIcon name="arrow-right" size={19} />
            </button>
          </>}
          {!success && step !== "attendance" && step !== "history" && <header className="mobile-app-header">
            <div className="mobile-header-identity">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/sora-mark.png" alt="" width="420" height="300" />
              <div>
                <span>{profile.employee.code} · {profile.employee.position}</span>
                <h1>{profile.employee.name}</h1>
              </div>
            </div>
            <button className="mobile-header-badge" aria-label="Keluar dari akun" onClick={logout} type="button">
              <UiIcon name="logout" size={21} />
            </button>
            <div className="mobile-header-outlet">
              <strong>{profile.homeOutlet.name}</strong>
              {profile.homeOutlet.address && <p>{profile.homeOutlet.address}</p>}
            </div>
          </header>}

          {!success && <div className="mobile-alert-stack" aria-live="polite">
            {pendingCount > 0 ? (
              <p className="mobile-alert mobile-alert--pending" role="status">
                <UiIcon name="clock" size={18} />
                <span><strong>{pendingCount} absensi menunggu</strong>Tetap buka aplikasi hingga jaringan kembali.</span>
              </p>
            ) : null}
            {message ? <p className="mobile-alert mobile-alert--info" role="status"><UiIcon name="bell" size={18} /><span>{message}</span></p> : null}
            {error && step !== "attendance" ? <p className="mobile-error" role="alert"><UiIcon name="shield" size={18} /><span>{error}</span></p> : null}
          </div>}

          {step === "home" ? (
            <section className="mobile-home-card" aria-labelledby="mobile-home-title">
              <div className="mobile-home-heading">
                <h2 id="mobile-home-title">{overnight ? "Kehadiran shift" : "Kehadiran hari ini"}</h2>
                <span className={`mobile-status-pill${complete ? " mobile-status-pill--complete" : homeMode ? "" : " mobile-status-pill--quiet"}`} aria-live="polite">{homeStatus}</span>
              </div>
              <div className="mobile-home-context">
                <div>
                  <span>{overnight ? "Tanggal shift" : "Tanggal"}</span>
                  {today ? <time dateTime={today.date}>{dateLabel(today.date)}</time> : <strong>{currentDate}</strong>}
                </div>
                <div className="mobile-home-clock">
                  <span>Jam outlet · {clockZoneLabels[timezone] ?? timezone}</span>
                  <strong>{currentTime}</strong>
                </div>
              </div>
              {homeNote && <p className="mobile-note">{homeNote}</p>}
              {checkInHint && <p className="mobile-note">{checkInHint}</p>}
              <div className="mobile-check-grid">
                <article className={today?.checkIn ? "ok" : ""}>
                  <div><UiIcon name={today?.checkIn ? "check" : "clock"} size={18} /><span>Masuk</span></div>
                  <strong>{clockLabel(today?.checkIn?.time, timezone)}</strong>
                </article>
                <article className={today?.checkOut ? "ok" : ""}>
                  <div><UiIcon name={today?.checkOut ? "check" : "clock"} size={18} /><span>Pulang</span></div>
                  <strong>{clockLabel(today?.checkOut?.time, timezone)}</strong>
                </article>
              </div>
              {homeMode && (
                <button className="mobile-presence-menu" onClick={() => navigate("attendance")} type="button">
                  <span>{homeMode === "Masuk" ? "Absen masuk" : "Absen pulang"}</span>
                  <UiIcon name="arrow-right" size={19} />
                </button>
              )}
            </section>
          ) : null}

          {step === "attendance" ? (
            <section className="mobile-attendance-flow" aria-labelledby="mobile-attendance-title">
              <header className="mobile-screen-heading mobile-capture-heading">
                <div>
                  <h2 className="section-heading" id="mobile-attendance-title">{canCapture ? `Absensi ${mode}` : "Absensi"}</h2>
                  <p>{today?.outlet?.name ?? profile.homeOutlet.name}</p>
                </div>
                <div className="mobile-capture-time">
                  <strong>{currentTime}</strong>
                  <span>{today ? dateLabel(today.date) : currentDate}</span>
                </div>
              </header>
              {checkingSchedule ? <p className="mobile-alert mobile-alert--info" role="status">Memeriksa jadwal absensi…</p> : blockedReason ? (
                <div className="mobile-history-card">
                  {waitingForCheckIn && <strong>Belum waktunya absen masuk</strong>}
                  <p className="mobile-note" role="status">{blockedReason}</p>
                  {(scheduleError || today?.phase !== "sudah_pulang") && <button className="secondary-button" type="button" onClick={recheckSchedule}>Periksa jadwal</button>}
                </div>
              ) : <>
                {checkInHint && failedReview?.kind !== "schedule" && <p className="mobile-note">{checkInHint}</p>}
                <div className="mobile-camera">
                  <video ref={videoRef} aria-label="Pratinjau kamera" autoPlay muted playsInline />
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="mobile-captured-photo" src={photo.facePhoto} alt="Foto absensi yang baru diambil" />
                  ) : cameraReady ? <div className="mobile-camera-frame" aria-hidden="true" /> : (
                    <div className="mobile-camera-prompt">
                      <UiIcon name="shield" size={24} />
                      {cameraError ? <p role="alert">{cameraError}</p> : <p>Aktifkan kamera untuk foto absensi.</p>}
                      <button className="mobile-camera-start primary-button" disabled={cameraStarting || submitting} onClick={startCamera} type="button">
                        {cameraStarting ? "Membuka kamera…" : cameraError ? "Coba lagi" : "Aktifkan kamera"}
                      </button>
                    </div>
                  )}
                </div>
                {cameraReady && <div className="mobile-capture-tools">
                  <p className="mobile-note" role="status">Posisikan wajah di dalam bingkai.</p>
                  <button className="primary-button" disabled={takingPhoto} onClick={takePhoto} type="button">{takingPhoto ? "Mengambil foto…" : "Ambil foto"}</button>
                </div>}
                {photo && <>
                  <div className="mobile-capture-check" data-status={checked && !expired ? "valid" : expired || failedReview ? "invalid" : undefined} role="status">
                    <UiIcon name={failedReview?.kind === "schedule" && !expired ? "clock" : expired || failedReview && failedReview.kind !== "location" ? "shield" : "location"} size={18} />
                    <div><strong>{expired ? "Foto absensi" : failedReview ? reviewLabels[failedReview.kind] : "Lokasi"}</strong><p>{expired ? "Foto kedaluwarsa. Ambil foto baru." : checked
                      ? `Dalam radius ${checked.location.outletName} · ${checked.location.distance} m`
                      : failedReview?.message ?? "Memeriksa lokasi…"}</p></div>
                  </div>
                  <div className="mobile-capture-tools">
                    <button className="secondary-button" disabled={submitting || cameraStarting} onClick={startCamera} type="button">Foto ulang</button>
                    {!expired && failedReview?.kind === "schedule"
                      ? <button className="secondary-button" disabled={submitting} onClick={recheckSchedule} type="button">Periksa jadwal</button>
                      : !expired && failedReview && failedReview.kind !== "photo" &&
                        <button className="secondary-button" disabled={submitting} onClick={() => void verifyCapture(photo)} type="button">
                          {failedReview.kind === "location" ? "Cek lokasi lagi" : "Coba lagi"}
                        </button>}
                  </div>
                </>}
              </>}
              {error && <p className="mobile-error" role="alert"><UiIcon name="shield" size={18} /><span>{error}</span></p>}
            </section>
          ) : null}

          {step === "history" ? (
            <section className="mobile-history-section" aria-labelledby="mobile-history-title">
              <div className="mobile-history-card mobile-history-month">
                <div className="mobile-screen-heading mobile-history-month-heading">
                  <h2 className="section-heading" id="mobile-history-title">Riwayat absensi</h2>
                  <div className="mobile-history-month-nav" role="group" aria-label="Navigasi bulan riwayat">
                    <button className="period-step" type="button" aria-label="Bulan sebelumnya" disabled={selectedHistoryMonth === "1000-01"} onClick={() => changeHistoryMonth(shiftCalendarMonth(selectedHistoryMonth, -1))}><UiIcon name="arrow-left" size={16} /></button>
                    <button className="period-step" type="button" aria-label="Bulan berikutnya" disabled={selectedHistoryMonth >= currentHistoryMonth} onClick={() => changeHistoryMonth(shiftCalendarMonth(selectedHistoryMonth, 1))}><UiIcon name="arrow-right" size={16} /></button>
                  </div>
                </div>
                <input aria-label="Bulan riwayat" type="month" min="1000-01" max={currentHistoryMonth} value={selectedHistoryMonth} onChange={(event) => changeHistoryMonth(event.target.value)} />
              </div>
              {!visibleHistory ? <p className="mobile-empty-state" role="status">Memuat riwayat…</p> : "error" in visibleHistory ? (
                <div className="mobile-history-card">
                  <p className="mobile-note" role="alert">{visibleHistory.error}</p>
                  <button className="secondary-button" type="button" onClick={() => { setHistory(null); setHistoryRevision((revision) => revision + 1); }}>Coba lagi</button>
                </div>
              ) : visibleHistory.rows.length === 0 ? (
                <p className="mobile-empty-state" role="status">Belum ada riwayat absensi bulan ini.</p>
              ) : (
                <ul className="mobile-history-list" aria-label="Catatan absensi harian">
                  {visibleHistory.rows.map((row) => {
                    const status = historyStatuses[row.status];
                    return <li className="mobile-history-day" key={row.date}>
                      <div className="mobile-history-day-heading">
                        <time dateTime={row.date}>{dateLabel(row.date)}</time>
                        <span className={`mobile-status-pill mobile-status-pill--${status.tone}`}>{status.label}</span>
                      </div>
                      <dl>
                        <div><dt>Masuk</dt><dd>{row.checkIn ? clockLabel(row.checkIn.time, row.checkIn.timezone) : "—"}</dd></div>
                        <div><dt>Pulang</dt><dd>{row.checkOut ? clockLabel(row.checkOut.time, row.checkOut.timezone) : "—"}</dd></div>
                      </dl>
                      {row.lateMinutes > 0 && <p className="mobile-history-late"><UiIcon name="clock" size={15} /> Terlambat {row.lateMinutes} menit</p>}
                    </li>;
                  })}
                </ul>
              )}
            </section>
          ) : null}
          <Activity mode={step === "services" ? "visible" : "hidden"}>
            <EmployeeOperations key={profile.employee.id} />
          </Activity>
        </div>
        {!success && <div className="mobile-bottom-dock">
          {showSubmit && <div className="mobile-submit-bar">
            <button className="mobile-submit" disabled={submitting || !canSend} onClick={submitAttendance} type="button">
              <span>{submitting ? "Menyimpan…" : `Kirim absensi ${mode.toLowerCase()}`}</span>
              <UiIcon name={submitting ? "refresh" : "arrow-right"} size={19} />
            </button>
          </div>}
          <FooterNavigation active={step} onNavigate={navigate} />
        </div>}
      </section>
    </main>
  );
}
