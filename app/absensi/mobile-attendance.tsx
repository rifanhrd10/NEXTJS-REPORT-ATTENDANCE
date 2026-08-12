"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  DEMO_ATTENDANCE_CHANGED_EVENT,
  DEMO_ATTENDANCE_STORAGE_KEY,
  type DemoAttendanceRecord,
  readDemoAttendanceRecords,
  syncDemoAttendanceRecordsFromApi,
  writeDemoAttendanceRecord,
} from "../demo-attendance-storage";
import {
  DEMO_OUTLETS_CHANGED_EVENT,
  DEMO_OUTLETS_STORAGE_KEY,
  readDemoOutlets,
  syncDemoOutletsFromApi,
} from "../demo-outlet-storage";
import type { DemoStoredOutlet } from "../demo-outlet-storage";

type MobileStep = "login" | "menu" | "home" | "history" | "success";
type AttendanceMode = "Masuk" | "Pulang";
type AttendancePhase = "belum_masuk" | "sudah_masuk" | "sudah_pulang";
type SalaryPeriodKey = "period1" | "period2";
type ShiftKey = "shift1" | "shift2";
type FooterMenu = {
  icon: "home" | "attendance" | "history" | "logout";
  label: string;
};
type MediaPipeFaceDetector = {
  detectForVideo: (
    source: HTMLVideoElement,
    timestamp: number,
  ) => { detections: unknown[] };
};
type MobileOutletProfile = {
  id: string;
  regionId: string;
  name: string;
  outletLat: number;
  outletLng: number;
  radius: number;
  shifts: Record<ShiftKey, { name: string; start: string; end: string }>;
};
type MobileRegionProfile = {
  id: string;
  dailyBaseSalary?: number;
  name: string;
  status?: string;
};
type MobileEmployeeProfile = {
  id: string;
  name: string;
  code: string;
  birthDate: string;
  outletId: string;
  position: string;
  status?: string;
};
type MobileMasterPayload = {
  employees?: MobileEmployeeProfile[];
  outlets?: DemoStoredOutlet[];
  regions?: MobileRegionProfile[];
};
type LocationSnapshot = {
  latitude: number;
  longitude: number;
  accuracy: number;
  distance: number;
};

const MEDIAPIPE_WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm";
const FACE_DETECTOR_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite";
const DEMO_EMPLOYEE_ID = "emp-1";
const DEMO_OUTLET_ID = "outlet-1";
const MOBILE_SESSION_KEY = "attendance-control-mobile-session";
const SHIFT_DETECTION_WINDOW_MINUTES = 180;
const DEFAULT_MOBILE_SHIFTS: Record<ShiftKey, { name: string; start: string; end: string }> = {
  shift1: { name: "Pagi", start: "08:00", end: "16:00" },
  shift2: { name: "Sore", start: "14:00", end: "22:00" },
};

const employeeProfile = {
  id: DEMO_EMPLOYEE_ID,
  name: "Dina Prameswari",
  code: "1001",
  birthDate: "14/05/1998",
  outletId: DEMO_OUTLET_ID,
  position: "Kasir",
  outlet: "Outlet Sudirman",
  shift: "Shift 1",
  outletLat: -6.2088,
  outletLng: 106.8456,
  radius: 120,
};

function coordinateNumber(value: string | number, fallback: number) {
  const parsed = Number(String(value).trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatBirthDateInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  const day = digits.slice(0, 2);
  const month = digits.slice(2, 4);
  const year = digits.slice(4, 8);

  return [day, month, year].filter(Boolean).join("/");
}

function normalizeMobileEmployees(employees: MobileEmployeeProfile[] | undefined) {
  const normalizedEmployees = (employees ?? [])
    .filter(
      (employee) =>
        employee &&
        typeof employee.id === "string" &&
        typeof employee.code === "string" &&
        employee.status !== "Nonaktif",
    )
    .map((employee) => ({
      ...employee,
      birthDate: formatBirthDateInput(employee.birthDate),
      code: employee.code.replace(/\D/g, "").slice(0, 4),
      name: employee.name || "Karyawan",
      outletId: employee.outletId || DEMO_OUTLET_ID,
      position: employee.position || "-",
    }));

  return normalizedEmployees.length ? normalizedEmployees : [employeeProfile];
}

async function fetchMobileMasterFromApi() {
  try {
    const response = await fetch("/api/master", { cache: "no-store" });
    if (!response.ok) return null;

    return (await response.json()) as MobileMasterPayload;
  } catch {
    return null;
  }
}

function readMobileOutletProfile(
  outletId = DEMO_OUTLET_ID,
  outlets = readDemoOutlets(),
): MobileOutletProfile {
  const storedOutlet =
    outlets.find((outlet) => outlet.id === outletId) ??
    outlets.find((outlet) => outlet.id === DEMO_OUTLET_ID);
  if (!storedOutlet) {
    return {
      name: employeeProfile.outlet,
      id: DEMO_OUTLET_ID,
      regionId: "region-1",
      outletLat: employeeProfile.outletLat,
      outletLng: employeeProfile.outletLng,
      radius: employeeProfile.radius,
      shifts: DEFAULT_MOBILE_SHIFTS,
    };
  }

  const storedShifts = storedOutlet.shifts as Partial<
    Record<ShiftKey, { name: string; start: string; end: string }>
  > | undefined;

  return {
    id: storedOutlet.id,
    regionId: storedOutlet.regionId || "region-1",
    name: storedOutlet.name || employeeProfile.outlet,
    outletLat: coordinateNumber(storedOutlet.latitude, employeeProfile.outletLat),
    outletLng: coordinateNumber(storedOutlet.longitude, employeeProfile.outletLng),
    radius: Number.isFinite(storedOutlet.radius)
      ? storedOutlet.radius
      : employeeProfile.radius,
    shifts: {
      shift1: storedShifts?.shift1 ?? DEFAULT_MOBILE_SHIFTS.shift1,
      shift2: storedShifts?.shift2 ?? DEFAULT_MOBILE_SHIFTS.shift2,
    },
  };
}

function mobileOutletProfiles(outlets: DemoStoredOutlet[]) {
  const profiles = outlets
    .filter((outlet) => outlet.status !== "Nonaktif")
    .map((outlet) => readMobileOutletProfile(outlet.id, outlets));

  return profiles.length ? profiles : [readMobileOutletProfile(DEMO_OUTLET_ID, outlets)];
}

function findOutletLocationMatch(
  latitude: number,
  longitude: number,
  outlets: DemoStoredOutlet[],
  targetOutletId?: string | null,
) {
  const profiles = mobileOutletProfiles(outlets);
  const candidates = targetOutletId
    ? profiles.filter((outlet) => outlet.id === targetOutletId)
    : profiles;
  const measured = (candidates.length ? candidates : profiles)
    .map((outlet) => ({
      distance: Math.round(
        distanceMeters(latitude, longitude, outlet.outletLat, outlet.outletLng),
      ),
      outlet,
    }))
    .sort((first, second) => first.distance - second.distance);

  return measured[0] ?? {
    distance: 0,
    outlet: readMobileOutletProfile(DEMO_OUTLET_ID, outlets),
  };
}

function regionForOutlet(
  outlet: MobileOutletProfile,
  regions: MobileRegionProfile[],
) {
  return regions.find(
    (region) => region.status !== "Nonaktif" && region.id === outlet.regionId,
  );
}

function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
) {
  const earthRadius = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) *
      Math.cos(lat2 * rad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function minutesFromTime(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function minutesFromDate(value: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).formatToParts(value);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function shiftMinuteDistance(firstMinute: number, secondMinute: number) {
  const directDistance = Math.abs(firstMinute - secondMinute);
  return Math.min(directDistance, 24 * 60 - directDistance);
}

function detectShiftKeyByAttendanceTime(
  outletProfile: Pick<MobileOutletProfile, "shifts">,
  attendanceTime: Date,
  windowMinutes = SHIFT_DETECTION_WINDOW_MINUTES,
) {
  const attendanceMinutes = minutesFromDate(attendanceTime);
  const candidates = (["shift1", "shift2"] as ShiftKey[])
    .map((shiftKey) => ({
      distance: shiftMinuteDistance(
        attendanceMinutes,
        minutesFromTime(outletProfile.shifts[shiftKey].start),
      ),
      shiftKey,
    }))
    .filter((candidate) => candidate.distance <= windowMinutes)
    .sort((first, second) => first.distance - second.distance);

  return candidates[0]?.shiftKey ?? null;
}

function getLateMinutes(attendanceTime: Date, shiftStart: string) {
  return Math.max(0, minutesFromDate(attendanceTime) - minutesFromTime(shiftStart));
}

function getLateDeduction(lateMinutes: number) {
  if (lateMinutes > 10) return 10000;
  return 0;
}

function nowLabel() {
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(new Date());
}

function compactDateLabel() {
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(new Date());
}

function workDateKey(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Jakarta",
    year: "numeric",
  }).formatToParts(value);
  const dateParts = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
}

function localDateKeyFromDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateFromLocalDateKey(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function currentSalaryPeriodStartKey(now = new Date()) {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentDate = now.getDate();

  if (currentDate <= 13) {
    return localDateKeyFromDate(new Date(currentYear, currentMonth - 1, 29));
  }

  if (currentDate <= 28) {
    return localDateKeyFromDate(new Date(currentYear, currentMonth, 14));
  }

  return localDateKeyFromDate(new Date(currentYear, currentMonth, 29));
}

function salaryPeriodKeyFromStartDate(startDate: Date): SalaryPeriodKey {
  return startDate.getDate() === 14 ? "period2" : "period1";
}

function salaryPeriodEndDate(startDate: Date) {
  return startDate.getDate() === 14
    ? new Date(startDate.getFullYear(), startDate.getMonth(), 28)
    : new Date(startDate.getFullYear(), startDate.getMonth() + 1, 13);
}

function salaryPeriodFromStartKey(startKey: string) {
  const startDate = dateFromLocalDateKey(startKey);
  const endDate = salaryPeriodEndDate(startDate);
  const period = salaryPeriodKeyFromStartDate(startDate);
  const rangeFormatter = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    timeZone: "Asia/Jakarta",
  });
  const dayCount =
    Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;

  return {
    days: Array.from({ length: dayCount }, (_, index) => {
      const date = new Date(startDate);
      date.setDate(startDate.getDate() + index);
      return {
        key: localDateKeyFromDate(date),
        label: new Intl.DateTimeFormat("id-ID", {
          day: "2-digit",
          month: "short",
          timeZone: "Asia/Jakarta",
        }).format(date),
      };
    }),
    key: period,
    label: `${period === "period1" ? "Periode 1" : "Periode 2"} · ${rangeFormatter.format(startDate)}–${rangeFormatter.format(endDate)}`,
  };
}

function clockLabel(value: Date | null) {
  if (!value) return "--:--";
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(value);
}

function liveClockLabel(value: Date) {
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(value);
}

function scanDateLabel(value: Date) {
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(value);
}

function MobileAppHeader({
  eyebrow,
  title,
  caption,
  icon,
}: {
  eyebrow: string;
  title: string;
  caption: string;
  icon: "home" | "attendance" | "history";
}) {
  return (
    <header className="mobile-app-header">
      <div>
        <span>{eyebrow}</span>
        <h1>{title}</h1>
        <p>{caption}</p>
      </div>
      <div aria-hidden="true" className={`mobile-header-badge ${icon}`}>
        <span className={`mobile-nav-icon ${icon}`} />
      </div>
    </header>
  );
}

function LiveClockLabel() {
  const [time, setTime] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setTime(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return <>{liveClockLabel(time)}</>;
}

function LiveScanTime() {
  const [time, setTime] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setTime(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <>
      <strong>{liveClockLabel(time)}</strong>
      <span>{scanDateLabel(time)}</span>
    </>
  );
}

export function MobileAttendance() {
  const [step, setStep] = useState<MobileStep>("login");
  const [employeeCode, setEmployeeCode] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [loginError, setLoginError] = useState("");
  const [employeeDirectory, setEmployeeDirectory] = useState<MobileEmployeeProfile[]>([
    employeeProfile,
  ]);
  const [currentEmployeeProfile, setCurrentEmployeeProfile] =
    useState<MobileEmployeeProfile>(employeeProfile);
  const [mobileOutlets, setMobileOutlets] = useState<DemoStoredOutlet[]>(() =>
    readDemoOutlets(),
  );
  const [mobileRegions, setMobileRegions] = useState<MobileRegionProfile[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<DemoAttendanceRecord[]>(() =>
    readDemoAttendanceRecords().filter((record) => !record.deleted),
  );
  const [attendanceOutletId, setAttendanceOutletId] = useState(DEMO_OUTLET_ID);
  const [workDate, setWorkDate] = useState(() => workDateKey());
  const [mode, setMode] = useState<AttendanceMode>("Masuk");
  const [attendancePhase, setAttendancePhase] =
    useState<AttendancePhase>("belum_masuk");
  const [cameraReady, setCameraReady] = useState(false);
  const [faceDetected, setFaceDetected] = useState(false);
  const [faceStatus, setFaceStatus] = useState("Belum validasi");
  const [locationStatus, setLocationStatus] = useState("Belum ambil lokasi");
  const [distance, setDistance] = useState<number | null>(null);
  const [submittedAt, setSubmittedAt] = useState("");
  const [submittedMode, setSubmittedMode] = useState<AttendanceMode>("Masuk");
  const [submittedFacePhoto, setSubmittedFacePhoto] = useState("");
  const [submittedLocation, setSubmittedLocation] = useState<LocationSnapshot | null>(null);
  const [checkInAt, setCheckInAt] = useState<Date | null>(null);
  const [checkOutAt, setCheckOutAt] = useState<Date | null>(null);
  const [checkInOutletId, setCheckInOutletId] = useState<string | null>(null);
  const [submittedOutletName, setSubmittedOutletName] = useState("");
  const [locationSnapshot, setLocationSnapshot] = useState<LocationSnapshot | null>(
    null,
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const faceScanTimerRef = useRef<number | null>(null);
  const faceDetectorRef = useRef<MediaPipeFaceDetector | null>(null);
  const locationRequestKeyRef = useRef("");
  const currentEmployeeId = currentEmployeeProfile.id;
  const currentOutletId = currentEmployeeProfile.outletId || DEMO_OUTLET_ID;
  const targetOutletId =
    mode === "Pulang" && checkInOutletId ? checkInOutletId : attendanceOutletId;
  const outletProfile = useMemo(
    () => readMobileOutletProfile(targetOutletId || currentOutletId, mobileOutlets),
    [currentOutletId, mobileOutlets, targetOutletId],
  );
  const outletRegion = useMemo(
    () => regionForOutlet(outletProfile, mobileRegions),
    [mobileRegions, outletProfile],
  );

  const facePassed = cameraReady && faceDetected;
  const locationPassed =
    locationSnapshot !== null && distance !== null && distance <= outletProfile.radius;
  const attendanceComplete = attendancePhase === "sudah_pulang";
  const canSubmit = facePassed && locationPassed && !attendanceComplete;
  const historyPeriod = useMemo(
    () => salaryPeriodFromStartKey(currentSalaryPeriodStartKey(dateFromLocalDateKey(workDate))),
    [workDate],
  );
  const phaseLabel =
    attendancePhase === "belum_masuk"
      ? "Belum absen masuk"
      : attendancePhase === "sudah_masuk"
        ? "Sudah absen masuk, lanjut absen pulang"
        : "Absensi hari ini sudah lengkap";
  const attendanceTimeLabel = `Masuk ${clockLabel(checkInAt)} - Pulang ${clockLabel(checkOutAt)}`;
  const attendanceRows = useMemo(
    () =>
      historyPeriod.days.map((day) => {
        const dayRecords = attendanceRecords
          .filter(
            (record) =>
              record.employeeId === currentEmployeeId &&
              workDateKey(new Date(record.time)) === day.key,
          )
          .sort(
            (first, second) =>
              new Date(first.time).getTime() - new Date(second.time).getTime(),
          );
        const noteRecord = dayRecords.find(
          (record) => record.type === "Izin" || record.type === "Cuti",
        );
        const checkInRecord = dayRecords.find((record) => record.type === "Masuk");
        const checkOutRecord = [...dayRecords]
          .reverse()
          .find((record) => record.type === "Pulang");

        return {
          date: day.label,
          masuk: noteRecord
            ? noteRecord.type
            : clockLabel(checkInRecord ? new Date(checkInRecord.time) : null),
          pulang: noteRecord
            ? noteRecord.attendanceNote || "-"
            : clockLabel(checkOutRecord ? new Date(checkOutRecord.time) : null),
        };
      }),
    [attendanceRecords, currentEmployeeId, historyPeriod.days],
  );

  function findLoginEmployee(
    employees: MobileEmployeeProfile[],
    code: string,
    dateOfBirth: string,
  ) {
    const normalizedCode = code.replace(/\D/g, "").slice(0, 4);
    const normalizedBirthDate = formatBirthDateInput(dateOfBirth);

    return employees.find(
      (employee) =>
        employee.status !== "Nonaktif" &&
        employee.code === normalizedCode &&
        employee.birthDate === normalizedBirthDate,
    );
  }

  function findSessionEmployee(employees: MobileEmployeeProfile[], sessionValue: string) {
    return employees.find(
      (employee) =>
        employee.status !== "Nonaktif" &&
        (employee.id === sessionValue || employee.code === sessionValue),
    );
  }

  const activateEmployee = useCallback((employee: MobileEmployeeProfile) => {
    setCurrentEmployeeProfile(employee);
    setAttendanceOutletId(employee.outletId || DEMO_OUTLET_ID);
    setCheckInOutletId(null);
    setEmployeeCode(employee.code);
    setBirthDate(employee.birthDate);
  }, []);

  const getFaceDetector = useCallback(async () => {
    if (faceDetectorRef.current) return faceDetectorRef.current;

    const { FaceDetector, FilesetResolver } =
      await import("@mediapipe/tasks-vision");
    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
    const detector = await FaceDetector.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: FACE_DETECTOR_MODEL_URL,
        delegate: "CPU",
      },
      runningMode: "VIDEO",
      minDetectionConfidence: 0.65,
    });
    faceDetectorRef.current = detector;
    return detector;
  }, []);

  const startFaceDetectionLoop = useCallback(async () => {
    if (faceScanTimerRef.current) return;
    setFaceStatus("Memuat model deteksi wajah...");

    let detector: MediaPipeFaceDetector;
    try {
      detector = await getFaceDetector();
    } catch {
      setFaceDetected(false);
      setFaceStatus("Model deteksi wajah gagal dimuat.");
      return;
    }

    faceScanTimerRef.current = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }
      try {
        const result = detector.detectForVideo(video, performance.now());
        const hasFace = result.detections.length > 0;
        setFaceDetected(hasFace);
        setFaceStatus(
          hasFace ? "Wajah terdeteksi." : "Wajah belum terdeteksi.",
        );
      } catch {
        setFaceDetected(false);
        setFaceStatus("Wajah belum terdeteksi.");
      }
    }, 900);
  }, [getFaceDetector]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    function registerAttendanceServiceWorker() {
      void navigator.serviceWorker
        .register("/attendance-sw.js", { scope: "/absensi" })
        .catch(() => undefined);
    }

    if (document.readyState === "complete") {
      registerAttendanceServiceWorker();
      return;
    }

    window.addEventListener("load", registerAttendanceServiceWorker, { once: true });
    return () => {
      window.removeEventListener("load", registerAttendanceServiceWorker);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (faceScanTimerRef.current) {
        window.clearInterval(faceScanTimerRef.current);
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    const clockTimer = window.setInterval(() => {
      const nextWorkDate = workDateKey();
      setWorkDate((currentWorkDate) =>
        currentWorkDate === nextWorkDate ? currentWorkDate : nextWorkDate,
      );
    }, 60000);

    return () => window.clearInterval(clockTimer);
  }, []);

  useEffect(() => {
    let isActive = true;

    void fetchMobileMasterFromApi().then((payload) => {
      if (!isActive || !payload) return;

      setEmployeeDirectory(normalizeMobileEmployees(payload.employees));
      if (Array.isArray(payload.outlets)) {
        setMobileOutlets(payload.outlets);
      }
      if (Array.isArray(payload.regions)) {
        setMobileRegions(payload.regions);
      }
    });

    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    function syncAttendanceFromStorage() {
      const activeRecords = readDemoAttendanceRecords().filter(
        (record) => !record.deleted,
      );
      setAttendanceRecords(activeRecords);

      const storedRecords = activeRecords
        .filter(
          (record) =>
            record.employeeId === currentEmployeeId &&
            workDateKey(new Date(record.time)) === workDate,
        )
        .sort(
          (first, second) =>
            new Date(first.time).getTime() - new Date(second.time).getTime(),
        );
      const storedCheckIn = storedRecords.find((record) => record.type === "Masuk");
      const storedCheckOut = [...storedRecords]
        .reverse()
        .find((record) => record.type === "Pulang");

      setCheckInAt(storedCheckIn ? new Date(storedCheckIn.time) : null);
      setCheckOutAt(storedCheckOut ? new Date(storedCheckOut.time) : null);
      setCheckInOutletId(storedCheckIn?.outletId ?? null);
      if (storedCheckIn?.outletId) {
        setAttendanceOutletId(storedCheckIn.outletId);
      }

      if (storedCheckOut) {
        setAttendancePhase("sudah_pulang");
        setMode("Pulang");
        return;
      }

      if (storedCheckIn) {
        setAttendancePhase("sudah_masuk");
        setMode("Pulang");
        return;
      }

      setAttendancePhase("belum_masuk");
      setMode("Masuk");
    }

    function handleStorage(event: StorageEvent) {
      if (event.key && event.key !== DEMO_ATTENDANCE_STORAGE_KEY) return;
      syncAttendanceFromStorage();
    }

    const syncTimer = window.setTimeout(syncAttendanceFromStorage, 0);
    void syncDemoAttendanceRecordsFromApi().then(syncAttendanceFromStorage);
    window.addEventListener("storage", handleStorage);
    window.addEventListener(DEMO_ATTENDANCE_CHANGED_EVENT, syncAttendanceFromStorage);
    return () => {
      window.clearTimeout(syncTimer);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(DEMO_ATTENDANCE_CHANGED_EVENT, syncAttendanceFromStorage);
    };
  }, [currentEmployeeId, workDate]);

  useEffect(() => {
    const sessionValue = window.localStorage.getItem(MOBILE_SESSION_KEY);
    if (!sessionValue) {
      return;
    }

    let isActive = true;

    async function restoreSession() {
      let restoredEmployee = findSessionEmployee(employeeDirectory, sessionValue);

      if (!restoredEmployee) {
        const payload = await fetchMobileMasterFromApi();
        const apiEmployees = normalizeMobileEmployees(payload?.employees);
        setEmployeeDirectory(apiEmployees);
        if (Array.isArray(payload?.outlets)) {
          setMobileOutlets(payload.outlets);
        }
        if (Array.isArray(payload?.regions)) {
          setMobileRegions(payload.regions);
        }
        restoredEmployee = findSessionEmployee(apiEmployees, sessionValue);
      }

      if (!isActive || !restoredEmployee) return;

      activateEmployee(restoredEmployee);
      setLoginError("");
      setStep("menu");
    }

    const restoreTimer = window.setTimeout(() => {
      void restoreSession();
    }, 0);

    return () => {
      isActive = false;
      window.clearTimeout(restoreTimer);
    };
  }, [activateEmployee, employeeDirectory]);

  useEffect(() => {
    function syncOutletProfile() {
      const storedOutlets = readDemoOutlets();
      setMobileOutlets(storedOutlets);
    }

    function handleStorage(event: StorageEvent) {
      if (event.key && event.key !== DEMO_OUTLETS_STORAGE_KEY) return;
      syncOutletProfile();
    }

    const syncTimer = window.setTimeout(syncOutletProfile, 0);
    void syncDemoOutletsFromApi().then((apiOutlets) => {
      setMobileOutlets(apiOutlets);
    });
    window.addEventListener("storage", handleStorage);
    window.addEventListener(DEMO_OUTLETS_CHANGED_EVENT, syncOutletProfile);
    return () => {
      window.clearTimeout(syncTimer);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(DEMO_OUTLETS_CHANGED_EVENT, syncOutletProfile);
    };
  }, [currentOutletId]);

  useEffect(() => {
    if (step !== "home" || streamRef.current) return;

    async function startCameraAndDetectFace() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: 720, height: 720 },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setCameraReady(true);
        setFaceDetected(false);
        setFaceStatus("Mencari wajah...");
        startFaceDetectionLoop();
      } catch {
        setCameraReady(false);
        setFaceDetected(false);
        setFaceStatus("Kamera gagal dibuka.");
      }
    }

    void startCameraAndDetectFace();
  }, [startFaceDetectionLoop, step]);

  useEffect(() => {
    if (step !== "home" || !streamRef.current || !videoRef.current) return;

    if (videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }

    void startFaceDetectionLoop();
  }, [startFaceDetectionLoop, step]);

  function stopCamera() {
    if (faceScanTimerRef.current) {
      window.clearInterval(faceScanTimerRef.current);
      faceScanTimerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
    setFaceDetected(false);
  }

  useEffect(() => {
    if (step === "home") return;
    if (!streamRef.current && !faceScanTimerRef.current) return;

    if (faceScanTimerRef.current) {
      window.clearInterval(faceScanTimerRef.current);
      faceScanTimerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
    setFaceDetected(false);
  }, [step]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedCode = employeeCode.replace(/\D/g, "").slice(0, 4);
    const normalizedBirthDate = formatBirthDateInput(birthDate);
    let matchedEmployee = findLoginEmployee(
      employeeDirectory,
      normalizedCode,
      normalizedBirthDate,
    );

    if (!matchedEmployee) {
      const payload = await fetchMobileMasterFromApi();
      const apiEmployees = normalizeMobileEmployees(payload?.employees);
      setEmployeeDirectory(apiEmployees);
      if (Array.isArray(payload?.outlets)) {
        setMobileOutlets(payload.outlets);
      }
      if (Array.isArray(payload?.regions)) {
        setMobileRegions(payload.regions);
      }
      matchedEmployee = findLoginEmployee(
        apiEmployees,
        normalizedCode,
        normalizedBirthDate,
      );
    }

    if (!matchedEmployee) {
      setLoginError("Kode karyawan atau tanggal lahir tidak cocok.");
      return;
    }

    activateEmployee(matchedEmployee);
    setLoginError("");
    window.localStorage.setItem(MOBILE_SESSION_KEY, matchedEmployee.id);
    setStep("menu");
  }

  function logout() {
    window.localStorage.removeItem(MOBILE_SESSION_KEY);
    stopCamera();
    setStep("login");
    setLoginError("");
  }

  function openPresence() {
    if (attendanceComplete) {
      return;
    }
    const nextMode = attendancePhase === "sudah_masuk" ? "Pulang" : "Masuk";
    setMode(nextMode);
    setAttendanceOutletId(
      nextMode === "Pulang" && checkInOutletId
        ? checkInOutletId
        : currentOutletId,
    );
    setFaceDetected(false);
    setFaceStatus("Mencari wajah...");
    setDistance(null);
    setLocationSnapshot(null);
    setLocationStatus("Mengambil lokasi otomatis...");
    locationRequestKeyRef.current = "";
    setStep("home");
  }

  const requestLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationStatus("GPS tidak tersedia di browser ini.");
      return;
    }
    setLocationStatus("Mengambil lokasi otomatis...");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const targetCheckOutOutletId =
          mode === "Pulang" && checkInOutletId ? checkInOutletId : null;
        const locationMatch = findOutletLocationMatch(
          position.coords.latitude,
          position.coords.longitude,
          mobileOutlets,
          targetCheckOutOutletId,
        );
        const measuredDistance = locationMatch.distance;
        const matchedOutlet = locationMatch.outlet;
        setAttendanceOutletId(matchedOutlet.id);
        setDistance(measuredDistance);
        setLocationSnapshot({
          accuracy: Math.round(position.coords.accuracy),
          distance: measuredDistance,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        setLocationStatus(
          measuredDistance <= matchedOutlet.radius
            ? `Valid di ${matchedOutlet.name}, ${measuredDistance} m dari outlet.`
            : `Di luar radius ${matchedOutlet.name}, ${measuredDistance} m dari outlet.`,
        );
      },
      () => {
        setLocationStatus("Lokasi gagal diambil. Pastikan izin lokasi aktif.");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  }, [checkInOutletId, mobileOutlets, mode]);

  useEffect(() => {
    if (step !== "home") return;
    const outletSignature = mobileOutlets
      .map((outlet) => `${outlet.id}:${outlet.latitude}:${outlet.longitude}:${outlet.radius}`)
      .join("|");
    const requestKey = `${mode}-${checkInOutletId ?? "nearest"}-${outletSignature}`;
    if (locationRequestKeyRef.current === requestKey) return;
    locationRequestKeyRef.current = requestKey;
    setDistance(null);
    setLocationSnapshot(null);
    requestLocation();
  }, [checkInOutletId, mobileOutlets, mode, requestLocation, step]);

  function captureFacePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return "";

    const canvas = document.createElement("canvas");
    const size = 240;
    const sourceSize = Math.min(video.videoWidth, video.videoHeight);
    const sourceX = (video.videoWidth - sourceSize) / 2;
    const sourceY = (video.videoHeight - sourceSize) / 2;
    const context = canvas.getContext("2d");
    if (!context) return "";

    canvas.width = size;
    canvas.height = size;
    context.translate(size, 0);
    context.scale(-1, 1);
    context.drawImage(
      video,
      sourceX,
      sourceY,
      sourceSize,
      sourceSize,
      0,
      0,
      size,
      size,
    );

    return canvas.toDataURL("image/jpeg", 0.5);
  }

  function submitAttendance() {
    if (attendanceComplete) {
      return;
    }
    if (attendancePhase === "sudah_masuk" && mode === "Masuk") {
      setMode("Pulang");
      return;
    }
    if (!canSubmit) {
      return;
    }
    const submittedDate = new Date();
    const facePhoto = captureFacePhoto();
    const attendanceOutlet = outletProfile;
    const attendanceRegion = outletRegion;
    const submittedLocationSnapshot = locationSnapshot;
    const locationEvidence = locationSnapshot
      ? {
          accuracy: locationSnapshot.accuracy,
          distance: locationSnapshot.distance,
          latitude: locationSnapshot.latitude,
          longitude: locationSnapshot.longitude,
          outletLatitude: attendanceOutlet.outletLat,
          outletLongitude: attendanceOutlet.outletLng,
        }
      : {};
    setSubmittedAt(nowLabel());
    setSubmittedMode(mode);
    setSubmittedFacePhoto(facePhoto);
    setSubmittedLocation(submittedLocationSnapshot);
    setSubmittedOutletName(attendanceOutlet.name);
    if (mode === "Masuk") {
      const detectedShiftKey =
        detectShiftKeyByAttendanceTime(attendanceOutlet, submittedDate) ?? "shift1";
      const detectedShift = attendanceOutlet.shifts[detectedShiftKey];
      const lateMinutes = getLateMinutes(
        submittedDate,
        detectedShift.start,
      );
      const lateDeduction = getLateDeduction(lateMinutes);
      setCheckInAt(submittedDate);
      setCheckInOutletId(attendanceOutlet.id);
      setAttendanceOutletId(attendanceOutlet.id);
      setAttendancePhase("sudah_masuk");
      setMode("Pulang");
      writeDemoAttendanceRecord({
        id: `att-demo-${currentEmployeeId}-masuk-${workDate}`,
        employeeId: currentEmployeeId,
        outletId: attendanceOutlet.id,
        shiftKey: detectedShiftKey,
        type: "Masuk",
        time: submittedDate.toISOString(),
        lateMinutes,
        deduction: lateDeduction,
        status: lateMinutes > 10 ? "Terlambat" : "Tepat waktu",
        faceStatus: "Wajah valid",
        locationStatus: locationStatus,
        antiSpoofScore: 95,
        facePhoto,
        dailyBaseSalary: Number(attendanceRegion?.dailyBaseSalary) || 0,
        regionId: attendanceOutlet.regionId,
        regionName: attendanceRegion?.name ?? "",
        shiftStart: detectedShift.start,
        shiftEnd: detectedShift.end,
        ...locationEvidence,
      });
    } else {
      const storedCheckIn = readDemoAttendanceRecords()
        .filter(
          (record) =>
            !record.deleted &&
            record.employeeId === currentEmployeeId &&
            record.type === "Masuk" &&
            workDateKey(new Date(record.time)) === workDate,
        )
        .sort(
          (first, second) =>
            new Date(first.time).getTime() - new Date(second.time).getTime(),
        )[0];
      const detectedShiftKey =
        (storedCheckIn?.shiftKey as ShiftKey | undefined) ??
        detectShiftKeyByAttendanceTime(attendanceOutlet, submittedDate) ??
        "shift1";
      const detectedShift = attendanceOutlet.shifts[detectedShiftKey];
      const checkOutOutletId = storedCheckIn?.outletId ?? attendanceOutlet.id;
      setCheckOutAt(submittedDate);
      setAttendancePhase("sudah_pulang");
      writeDemoAttendanceRecord({
        id: `att-demo-${currentEmployeeId}-pulang-${workDate}`,
        employeeId: currentEmployeeId,
        outletId: checkOutOutletId,
        shiftKey: detectedShiftKey,
        type: "Pulang",
        time: submittedDate.toISOString(),
        lateMinutes: 0,
        deduction: 0,
        status: "Tepat waktu",
        faceStatus: "Wajah valid",
        locationStatus: locationStatus,
        antiSpoofScore: 95,
        facePhoto,
        dailyBaseSalary:
          Number(storedCheckIn?.dailyBaseSalary) ||
          Number(attendanceRegion?.dailyBaseSalary) ||
          0,
        regionId: storedCheckIn?.regionId ?? attendanceOutlet.regionId,
        regionName: storedCheckIn?.regionName ?? attendanceRegion?.name ?? "",
        shiftStart: storedCheckIn?.shiftStart ?? detectedShift.start,
        shiftEnd: storedCheckIn?.shiftEnd ?? detectedShift.end,
        ...locationEvidence,
      });
    }
    setStep("success");
  }

  function returnToAttendanceMenu() {
    setStep("menu");
    if (attendancePhase === "belum_masuk") {
      setMode("Masuk");
      return;
    }
    if (attendancePhase === "sudah_masuk") {
      setMode("Pulang");
      return;
    }
  }

  const footerMenus: FooterMenu[] = [
    { icon: "home", label: "Home" },
    { icon: "attendance", label: "Absensi" },
    { icon: "history", label: "Riwayat" },
    { icon: "logout", label: "Logout" },
  ];

  function renderFooterMenu() {
    if (step === "login" || step === "success") return null;

    return (
      <nav className="mobile-footer-nav" aria-label="Menu absensi">
        {footerMenus.map((item) => {
          const active =
            (item.icon === "home" && step === "menu") ||
            (item.icon === "attendance" && step === "home") ||
            (item.icon === "history" && step === "history");

          return (
            <button
              aria-current={active ? "page" : undefined}
              className={active ? "active" : ""}
              key={item.label}
              onClick={() => {
                if (item.icon === "home") setStep("menu");
                if (item.icon === "attendance") openPresence();
                if (item.icon === "history") setStep("history");
                if (item.icon === "logout") logout();
              }}
              type="button"
            >
              <span
                aria-hidden="true"
                className={`mobile-nav-icon ${item.icon}`}
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <main className="mobile-attendance-page">
      <section className="phone-frame" aria-label="Aplikasi absensi mobile">
        {step === "login" ? (
          <section className="mobile-login-screen">
            <div className="mobile-brand">
              <div className="mobile-logo">AC</div>
              <p>Attendance Control</p>
            </div>
            <div className="mobile-login-copy">
              <h1>Welcome Back</h1>
              <p>Sign in untuk melanjutkan absensi karyawan</p>
            </div>
            <form className="mobile-login-form" onSubmit={handleLogin}>
              <label>
                Kode karyawan 4 digit
                <input
                  value={employeeCode}
                  onChange={(event) =>
                    setEmployeeCode(
                      event.target.value.replace(/\D/g, "").slice(0, 4),
                    )
                  }
                  inputMode="numeric"
                  maxLength={4}
                  pattern="[0-9]{4}"
                  placeholder="1001"
                />
              </label>
              <label>
                Tanggal lahir
                <input
                  value={birthDate}
                  onChange={(event) =>
                    setBirthDate(formatBirthDateInput(event.target.value))
                  }
                  inputMode="numeric"
                  maxLength={10}
                  pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}"
                  placeholder="dd/mm/yyyy"
                  type="text"
                />
              </label>
              {loginError ? <p className="mobile-error">{loginError}</p> : null}
              <button className="mobile-primary" type="submit">
                Sign In
              </button>
              <small>Gunakan kode karyawan dan tanggal lahir sesuai data master.</small>
            </form>
          </section>
        ) : null}

        {step === "menu" ? (
          <section className="mobile-menu-screen">
            <MobileAppHeader
              caption={`${currentEmployeeProfile.position} · ${outletProfile.name}`}
              eyebrow="Home"
              icon="home"
              title={currentEmployeeProfile.name}
            />

            <section className="mobile-home-card">
              <span>{compactDateLabel()}</span>
              <h2>{outletProfile.name}</h2>
              <div className="mobile-current-time">
                <small>Jam Saat Ini</small>
                <strong>
                  <LiveClockLabel />
                </strong>
              </div>
              <p>{phaseLabel}</p>
              <div className="mobile-attendance-time">
                <strong>{attendanceTimeLabel}</strong>
              </div>
            </section>

            <button
              className="mobile-presence-menu"
              disabled={attendanceComplete}
              onClick={openPresence}
              type="button"
            >
              {attendancePhase === "sudah_masuk"
                ? "Presensi Pulang"
                : attendanceComplete
                  ? "Presensi Selesai"
                  : "Presensi Masuk"}
            </button>
          </section>
        ) : null}

        {step === "history" ? (
          <section className="mobile-menu-screen">
            <MobileAppHeader
              caption={`Kode karyawan ${currentEmployeeProfile.code}`}
              eyebrow="Riwayat"
              icon="history"
              title="Absensi Saya"
            />
            <section className="mobile-history-card">
              <div className="mobile-history-heading">
                <div>
                  <span>Riwayat Absensi</span>
                  <h2>{historyPeriod.label}</h2>
                </div>
                <small>{currentEmployeeProfile.code}</small>
              </div>

              <table className="mobile-attendance-table">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Masuk</th>
                    <th>Pulang</th>
                  </tr>
                </thead>
                <tbody>
                  {attendanceRows.map((row) => (
                    <tr key={row.date}>
                      <td>{row.date}</td>
                      <td>{row.masuk}</td>
                      <td>{row.pulang}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </section>
        ) : null}

        {step === "home" ? (
          <section className="mobile-home-screen compact">
            <MobileAppHeader
              caption={`${outletProfile.name} · ${mode}`}
              eyebrow="Presensi"
              icon="attendance"
              title={`Absen ${mode}`}
            />
            <div className="mobile-segment">
              {(["Masuk", "Pulang"] as const).map((item) => (
                <button
                  className={mode === item ? "active" : ""}
                  disabled={
                    (item === "Masuk" && attendancePhase !== "belum_masuk") ||
                    (item === "Pulang" && attendancePhase === "belum_masuk")
                  }
                  key={item}
                  onClick={() => {
                    if (attendancePhase === "sudah_masuk") setMode("Pulang");
                    if (attendancePhase === "belum_masuk") setMode("Masuk");
                  }}
                  type="button"
                >
                  {item}
                </button>
              ))}
            </div>
            <div className="mobile-scan-time">
              <LiveScanTime />
            </div>
            <div className="mobile-camera">
              <video ref={videoRef} autoPlay muted playsInline />
              {!cameraReady ? <span>Face scan</span> : null}
            </div>

            <div className="mobile-check-grid">
              <article className={facePassed ? "ok" : ""}>
                <span>Wajah</span>
                <strong>{faceStatus}</strong>
              </article>
              <article className={locationPassed ? "ok" : ""}>
                <span>Lokasi</span>
                <strong>{locationStatus}</strong>
              </article>
            </div>

            <button
              className="mobile-submit"
              disabled={!canSubmit}
              onClick={submitAttendance}
              type="button"
            >
              {attendanceComplete ? "Absensi Selesai" : `Absen ${mode}`}
            </button>
          </section>
        ) : null}

        {step === "success" ? (
          <section className="mobile-success-screen">
            <div className="success-mark">OK</div>
            <h1>Absensi berhasil</h1>
            <p>
              {submittedMode} tercatat untuk {currentEmployeeProfile.name} pada{" "}
              {submittedAt}.
            </p>
            <div className="success-summary">
              <span>Outlet</span>
              <strong>{submittedOutletName || outletProfile.name}</strong>
              <span>Jam absen</span>
              <strong>{attendanceTimeLabel}</strong>
              <span>Status</span>
              <strong>
                {attendancePhase === "sudah_masuk"
                  ? "Masuk tersimpan, lanjut absen pulang"
                  : "Absensi hari ini lengkap"}
              </strong>
            </div>
            <div className="success-evidence-card">
              <div
                aria-label="Foto absensi tersimpan"
                className="success-photo"
                role="img"
                style={
                  submittedFacePhoto
                    ? { backgroundImage: `url(${submittedFacePhoto})` }
                    : undefined
                }
              >
                {!submittedFacePhoto ? "Foto" : null}
              </div>
              <div>
                <span>Bukti lokasi</span>
                <strong>
                  {submittedLocation
                    ? `${submittedLocation.latitude.toFixed(6)}, ${submittedLocation.longitude.toFixed(6)}`
                    : "-"}
                </strong>
                <small>
                  {submittedLocation
                    ? `Jarak ${submittedLocation.distance} m · Akurasi ${submittedLocation.accuracy} m`
                    : "Lokasi tidak tersedia"}
                </small>
              </div>
            </div>
            <button
              className="mobile-primary"
              onClick={returnToAttendanceMenu}
              type="button"
            >
              Kembali ke menu
            </button>
          </section>
        ) : null}

        {renderFooterMenu()}
      </section>
    </main>
  );
}
