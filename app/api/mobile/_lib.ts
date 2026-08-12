import type {
  ApiAttendanceRecord,
  ApiEmployee,
  ApiOutlet,
  ApiRegion,
  ApiShiftKey,
} from "../../../db/attendance-store";
import {
  listAdminMasterData,
  listAttendanceRecords,
  upsertAttendanceRecords,
} from "../../../db/attendance-store";

type MobileTokenPayload = {
  employeeId: string;
  code: string;
  iat: number;
  exp: number;
};

export type MobileSubmitPayload = {
  type?: "Masuk" | "Pulang";
  capturedAt?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  facePhoto?: string;
  faceVerified?: boolean;
  faceStatus?: string;
  antiSpoofScore?: number;
};

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
const SHIFT_DETECTION_WINDOW_MINUTES = 180;
const JAKARTA_TIME_ZONE = "Asia/Jakarta";

export function jsonError(message: string, status = 400, code = "BAD_REQUEST") {
  return Response.json({ code, error: message, ok: false }, { status });
}

function apiSecret() {
  const processLike = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return (
    processLike.process?.env?.MOBILE_API_SECRET ??
    "attendance-control-mobile-development-secret"
  );
}

function base64UrlEncode(value: string | Uint8Array) {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    "=",
  );
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function hmacSha256(value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(apiSecret()),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value),
  );
  return base64UrlEncode(new Uint8Array(signature));
}

export async function createMobileToken(employee: ApiEmployee) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      code: employee.code,
      employeeId: employee.id,
      exp: now + TOKEN_TTL_SECONDS,
      iat: now,
    } satisfies MobileTokenPayload),
  );
  const signature = await hmacSha256(`${header}.${payload}`);

  return `${header}.${payload}.${signature}`;
}

export async function verifyMobileToken(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;

  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature) return null;
  const expectedSignature = await hmacSha256(`${header}.${payload}`);
  if (signature !== expectedSignature) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as MobileTokenPayload;
    if (!parsed.employeeId || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function formatBirthDateInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  const day = digits.slice(0, 2);
  const month = digits.slice(2, 4);
  const year = digits.slice(4, 8);

  return [day, month, year].filter(Boolean).join("/");
}

export function workDateKey(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: JAKARTA_TIME_ZONE,
    year: "numeric",
  }).formatToParts(value);
  const dateParts = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
}

function jakartaDateParts(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: JAKARTA_TIME_ZONE,
    year: "numeric",
  }).formatToParts(value);
  const dateParts = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return {
    day: Number(dateParts.day),
    month: Number(dateParts.month),
    year: Number(dateParts.year),
  };
}

function localDateKeyFromDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateFromLocalDateKey(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function currentSalaryPeriodStartKey(now = new Date()) {
  const { day: currentDate, month, year: currentYear } = jakartaDateParts(now);
  const currentMonth = month - 1;

  if (currentDate <= 13) {
    return localDateKeyFromDate(new Date(currentYear, currentMonth - 1, 29));
  }

  if (currentDate <= 28) {
    return localDateKeyFromDate(new Date(currentYear, currentMonth, 14));
  }

  return localDateKeyFromDate(new Date(currentYear, currentMonth, 29));
}

function salaryPeriodEndDate(startDate: Date) {
  return startDate.getDate() === 14
    ? new Date(startDate.getFullYear(), startDate.getMonth(), 28)
    : new Date(startDate.getFullYear(), startDate.getMonth() + 1, 13);
}

export function salaryPeriodFromStartKey(startKey: string) {
  const startDate = dateFromLocalDateKey(startKey);
  const endDate = salaryPeriodEndDate(startDate);
  const period = startDate.getDate() === 14 ? "period2" : "period1";
  const rangeFormatter = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    timeZone: JAKARTA_TIME_ZONE,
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
          timeZone: JAKARTA_TIME_ZONE,
        }).format(date),
      };
    }),
    endDate: localDateKeyFromDate(endDate),
    key: period,
    label: `${period === "period1" ? "Periode 1" : "Periode 2"} · ${rangeFormatter.format(startDate)}–${rangeFormatter.format(endDate)}`,
    startDate: localDateKeyFromDate(startDate),
  };
}

function coordinateNumber(value: string | number | undefined, fallback = 0) {
  const parsed = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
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
    timeZone: JAKARTA_TIME_ZONE,
  }).formatToParts(value);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function shiftMinuteDistance(firstMinute: number, secondMinute: number) {
  const directDistance = Math.abs(firstMinute - secondMinute);
  return Math.min(directDistance, 24 * 60 - directDistance);
}

export function detectShiftKeyByAttendanceTime(
  outlet: ApiOutlet,
  attendanceTime: Date,
  windowMinutes = SHIFT_DETECTION_WINDOW_MINUTES,
) {
  const shifts = outlet.shifts;
  if (!shifts) return null;

  const attendanceMinutes = minutesFromDate(attendanceTime);
  const candidates = (["shift1", "shift2"] as ApiShiftKey[])
    .map((shiftKey) => ({
      distance: shiftMinuteDistance(attendanceMinutes, minutesFromTime(shifts[shiftKey].start)),
      shiftKey,
    }))
    .filter((candidate) => candidate.distance <= windowMinutes)
    .sort((first, second) => first.distance - second.distance);

  return candidates[0]?.shiftKey ?? null;
}

export function getLateMinutes(attendanceTime: Date, shiftStart: string) {
  return Math.max(0, minutesFromDate(attendanceTime) - minutesFromTime(shiftStart));
}

export function payrollLatePenalty(lateMinutes: number) {
  if (lateMinutes <= 10) return 0;
  return 10000;
}

function sanitizeEmployee(employee: ApiEmployee) {
  return {
    id: employee.id,
    name: employee.name,
    code: employee.code,
    birthDate: employee.birthDate,
    outletId: employee.outletId,
    position: employee.position,
    status: employee.status,
    faceEnrollment: employee.faceEnrollment,
  };
}

function sanitizeOutlet(outlet: ApiOutlet) {
  return {
    id: outlet.id,
    regionId: outlet.regionId,
    name: outlet.name,
    address: outlet.address,
    latitude: coordinateNumber(outlet.latitude),
    longitude: coordinateNumber(outlet.longitude),
    radius: outlet.radius,
    timezone: outlet.timezone ?? JAKARTA_TIME_ZONE,
    shifts: outlet.shifts,
  };
}

function sanitizeRegion(region?: ApiRegion) {
  return region
    ? {
        id: region.id,
        code: region.code,
        dailyBaseSalary: Number(region.dailyBaseSalary) || 0,
        name: region.name,
      }
    : null;
}

export async function getMobileMaster() {
  const master = await listAdminMasterData();
  return {
    attendance: (await listAttendanceRecords()).filter((record) => !record.deleted),
    employees: master.employees.filter((employee) => employee.status === "Aktif"),
    outlets: master.outlets.filter((outlet) => outlet.status !== "Nonaktif"),
    regions: master.regions.filter((region) => region.status === "Aktif"),
  };
}

export async function requireMobileEmployee(request: Request) {
  const token = await verifyMobileToken(request);
  if (!token) return null;
  const master = await getMobileMaster();
  const employee = master.employees.find((item) => item.id === token.employeeId);
  if (!employee) return null;

  return { employee, master, token };
}

export function buildMobileProfileResponse(
  employee: ApiEmployee,
  master: Awaited<ReturnType<typeof getMobileMaster>>,
) {
  const homeOutlet =
    master.outlets.find((outlet) => outlet.id === employee.outletId) ?? master.outlets[0];
  const homeRegion = master.regions.find((region) => region.id === homeOutlet?.regionId);
  const period = salaryPeriodFromStartKey(currentSalaryPeriodStartKey());

  return {
    employee: sanitizeEmployee(employee),
    homeOutlet: homeOutlet ? sanitizeOutlet(homeOutlet) : null,
    homeRegion: sanitizeRegion(homeRegion),
    period,
  };
}

export function buildTodayResponse(
  employee: ApiEmployee,
  master: Awaited<ReturnType<typeof getMobileMaster>>,
  date = workDateKey(),
) {
  const dayRecords = master.attendance
    .filter(
      (record) =>
        record.employeeId === employee.id && workDateKey(new Date(record.time)) === date,
    )
    .sort(
      (first, second) =>
        new Date(first.time).getTime() - new Date(second.time).getTime(),
    );
  const checkIn = dayRecords.find((record) => record.type === "Masuk") ?? null;
  const checkOut =
    [...dayRecords].reverse().find((record) => record.type === "Pulang") ?? null;
  const note =
    dayRecords.find((record) => record.type === "Izin" || record.type === "Cuti") ??
    null;
  const phase = checkOut ? "sudah_pulang" : checkIn ? "sudah_masuk" : "belum_masuk";

  return {
    date,
    phase,
    checkIn,
    checkOut,
    note,
    records: dayRecords,
  };
}

export function buildHistoryResponse(
  employee: ApiEmployee,
  master: Awaited<ReturnType<typeof getMobileMaster>>,
  periodStart = currentSalaryPeriodStartKey(),
) {
  const period = salaryPeriodFromStartKey(periodStart);
  const rows = period.days.map((day) => {
    const dayRecords = master.attendance
      .filter(
        (record) =>
          record.employeeId === employee.id &&
          workDateKey(new Date(record.time)) === day.key,
      )
      .sort(
        (first, second) =>
          new Date(first.time).getTime() - new Date(second.time).getTime(),
      );
    const checkIn = dayRecords.find((record) => record.type === "Masuk") ?? null;
    const checkOut =
      [...dayRecords].reverse().find((record) => record.type === "Pulang") ?? null;
    const note =
      dayRecords.find((record) => record.type === "Izin" || record.type === "Cuti") ??
      null;

    return {
      date: day.key,
      label: day.label,
      checkIn,
      checkOut,
      note,
    };
  });

  return { period, rows };
}

function nearestOutletForLocation(
  latitude: number,
  longitude: number,
  outlets: ApiOutlet[],
) {
  return outlets
    .map((outlet) => {
      const outletLatitude = coordinateNumber(outlet.latitude);
      const outletLongitude = coordinateNumber(outlet.longitude);
      return {
        distance: Math.round(
          distanceMeters(latitude, longitude, outletLatitude, outletLongitude),
        ),
        outlet,
        outletLatitude,
        outletLongitude,
      };
    })
    .sort((first, second) => first.distance - second.distance)[0];
}

export async function submitMobileAttendance(
  employee: ApiEmployee,
  master: Awaited<ReturnType<typeof getMobileMaster>>,
  payload: MobileSubmitPayload,
) {
  const type = payload.type === "Pulang" ? "Pulang" : "Masuk";
  const attendanceTime = payload.capturedAt ? new Date(payload.capturedAt) : new Date();
  const latitude = Number(payload.latitude);
  const longitude = Number(payload.longitude);
  const accuracy = Number(payload.accuracy);
  const today = workDateKey(attendanceTime);
  const todayState = buildTodayResponse(employee, master, today);

  if (Number.isNaN(attendanceTime.getTime())) {
    return { error: jsonError("Format capturedAt tidak valid.", 422, "INVALID_TIME") };
  }
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { error: jsonError("Latitude dan longitude wajib dikirim.", 422, "LOCATION_REQUIRED") };
  }
  if (!Number.isFinite(accuracy) || accuracy > 150) {
    return { error: jsonError("Akurasi GPS terlalu rendah.", 422, "LOW_GPS_ACCURACY") };
  }
  if (payload.faceVerified !== true) {
    return { error: jsonError("Verifikasi wajah belum valid.", 422, "FACE_NOT_VERIFIED") };
  }
  if (type === "Masuk" && todayState.checkIn) {
    return { error: jsonError("Karyawan sudah absen masuk hari ini.", 409, "CHECK_IN_EXISTS") };
  }
  if (type === "Pulang" && !todayState.checkIn) {
    return { error: jsonError("Karyawan belum absen masuk hari ini.", 409, "CHECK_IN_REQUIRED") };
  }
  if (type === "Pulang" && todayState.checkOut) {
    return { error: jsonError("Karyawan sudah absen pulang hari ini.", 409, "CHECK_OUT_EXISTS") };
  }

  const checkInOutlet =
    todayState.checkIn &&
    master.outlets.find((outlet) => outlet.id === todayState.checkIn?.outletId);
  const nearest =
    type === "Pulang" && checkInOutlet
      ? {
          distance: Math.round(
            distanceMeters(
              latitude,
              longitude,
              coordinateNumber(checkInOutlet.latitude),
              coordinateNumber(checkInOutlet.longitude),
            ),
          ),
          outlet: checkInOutlet,
          outletLatitude: coordinateNumber(checkInOutlet.latitude),
          outletLongitude: coordinateNumber(checkInOutlet.longitude),
        }
      : nearestOutletForLocation(latitude, longitude, master.outlets);

  if (!nearest) {
    return { error: jsonError("Belum ada outlet aktif untuk absensi.", 422, "NO_ACTIVE_OUTLET") };
  }
  if (nearest.distance > nearest.outlet.radius) {
    return {
      error: jsonError(
        `Lokasi di luar radius ${nearest.outlet.name}.`,
        422,
        "OUT_OF_RADIUS",
      ),
    };
  }

  const shiftKey =
    type === "Pulang"
      ? todayState.checkIn?.shiftKey ?? detectShiftKeyByAttendanceTime(nearest.outlet, attendanceTime)
      : detectShiftKeyByAttendanceTime(nearest.outlet, attendanceTime);
  if (!shiftKey) {
    return {
      error: jsonError(
        "Jam absen tidak masuk rentang deteksi shift outlet.",
        422,
        "SHIFT_NOT_MATCHED",
      ),
    };
  }

  const shift = nearest.outlet.shifts?.[shiftKey];
  if (!shift) {
    return { error: jsonError("Konfigurasi shift outlet tidak lengkap.", 422, "SHIFT_NOT_FOUND") };
  }

  const region = master.regions.find((item) => item.id === nearest.outlet.regionId);
  const lateMinutes =
    type === "Masuk" ? getLateMinutes(attendanceTime, shift.start) : 0;
  const deduction = type === "Masuk" ? payrollLatePenalty(lateMinutes) : 0;
  const record: ApiAttendanceRecord = {
    accuracy,
    antiSpoofScore: Number(payload.antiSpoofScore) || 95,
    dailyBaseSalary:
      Number(todayState.checkIn?.dailyBaseSalary) ||
      Number(region?.dailyBaseSalary) ||
      0,
    deduction,
    distance: nearest.distance,
    employeeId: employee.id,
    facePhoto: payload.facePhoto,
    faceStatus: payload.faceStatus || "Wajah valid",
    id: `att-mobile-${employee.id}-${type.toLowerCase()}-${today}`,
    lateMinutes,
    latitude,
    locationStatus: `Valid di ${nearest.outlet.name}, ${nearest.distance} m dari outlet.`,
    longitude,
    outletId: nearest.outlet.id,
    outletLatitude: nearest.outletLatitude,
    outletLongitude: nearest.outletLongitude,
    regionId: nearest.outlet.regionId,
    regionName: region?.name ?? "",
    shiftEnd: shift.end,
    shiftKey,
    shiftStart: shift.start,
    status: lateMinutes > 10 ? "Terlambat" : "Tepat waktu",
    time: attendanceTime.toISOString(),
    type,
  };

  await upsertAttendanceRecords([record]);

  return {
    record,
    today: buildTodayResponse(employee, {
      ...master,
      attendance: [record, ...master.attendance],
    }, today),
  };
}
