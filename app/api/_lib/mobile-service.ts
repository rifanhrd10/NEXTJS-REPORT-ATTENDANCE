import { appendAuditLog } from "../../../db/audit-store";
import {
  deleteFaceEvidence,
  EvidenceStorageError,
  storeFaceEvidence,
} from "../../../db/evidence-store";
import type { StoredEvidence } from "../../../db/evidence-store";
import {
  findActiveRegionById,
  findMobileAttendanceByClientEvent,
  insertMobileAttendanceRecord,
  listActiveOutlets,
  listAttendanceRecords,
} from "../../../db/attendance-store";
import type {
  ApiAttendanceRecord,
  ApiEmployee,
  ApiOutlet,
  ApiRegion,
  ApiShiftKey,
} from "../../../db/attendance-store";
import type { MobilePrincipal } from "../../../db/auth-store";
import { ApiProblem } from "./http";
import { faceVerificationRequired, verifyFaceEvidence } from "./verification";

export type ValidatedMobileSubmit = {
  accuracy: number;
  capturedAt: Date;
  clientEventId: string;
  facePhoto: string;
  latitude: number;
  longitude: number;
  type: "Masuk" | "Pulang";
};

export type MobileContext = {
  homeOutlet: ApiOutlet;
  homeRegion: ApiRegion | null;
  outlets: ApiOutlet[];
};

const MAX_CAPTURE_SKEW_MS = 5 * 60 * 1000;

function coordinateNumber(value: string | number | undefined) {
  const parsed = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const earthRadius = 6_371_000;
  const radians = Math.PI / 180;
  const latitudeDelta = (lat2 - lat1) * radians;
  const longitudeDelta = (lon2 - lon1) * radians;
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(lat1 * radians) *
      Math.cos(lat2 * radians) *
      Math.sin(longitudeDelta / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function timeZoneParts(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(value);
  const values = Object.fromEntries(
    parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]),
  );
  return {
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    month: Number(values.month),
    year: Number(values.year),
  };
}

export function workDateKey(value: Date, timeZone: string) {
  const parts = timeZoneParts(value, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function shiftDateKey(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year!, month! - 1, day! + days));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

function minutesFromTime(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour! * 60 + minute!;
}

function minutesAt(value: Date, timeZone: string) {
  const parts = timeZoneParts(value, timeZone);
  return parts.hour * 60 + parts.minute;
}

function minuteDistance(first: number, second: number) {
  const direct = Math.abs(first - second);
  return Math.min(direct, 24 * 60 - direct);
}

function detectShift(
  employee: ApiEmployee,
  outlet: ApiOutlet,
  attendanceTime: Date,
) {
  if (!outlet.shifts) return null;
  const attendanceMinutes = minutesAt(
    attendanceTime,
    outlet.timezone ?? "Asia/Jakarta",
  );
  const windowMinutes = outlet.shiftDetectionWindowMinutes ?? 180;
  const candidates = (["shift1", "shift2"] as ApiShiftKey[])
    .map((shiftKey) => ({
      distance: minuteDistance(
        attendanceMinutes,
        minutesFromTime(outlet.shifts![shiftKey].start),
      ),
      shiftKey,
    }))
    .filter((candidate) => candidate.distance <= windowMinutes)
    .sort((first, second) => first.distance - second.distance);
  if (
    employee.fallbackShiftKey &&
    candidates.some((candidate) => candidate.shiftKey === employee.fallbackShiftKey)
  ) {
    return employee.fallbackShiftKey;
  }
  return candidates[0]?.shiftKey ?? null;
}

function workDateForShift(value: Date, outlet: ApiOutlet, shiftKey: ApiShiftKey) {
  const timeZone = outlet.timezone ?? "Asia/Jakarta";
  const dateKey = workDateKey(value, timeZone);
  const shift = outlet.shifts?.[shiftKey];
  if (!shift) return dateKey;
  const start = minutesFromTime(shift.start);
  const end = minutesFromTime(shift.end);
  const current = minutesAt(value, timeZone);
  return end <= start && current <= end ? shiftDateKey(dateKey, -1) : dateKey;
}

function lateMinutes(value: Date, outlet: ApiOutlet, shiftKey: ApiShiftKey) {
  const shift = outlet.shifts?.[shiftKey];
  if (!shift) return 0;
  const start = minutesFromTime(shift.start);
  const end = minutesFromTime(shift.end);
  let current = minutesAt(value, outlet.timezone ?? "Asia/Jakarta");
  if (end <= start && current <= end) current += 24 * 60;
  return Math.max(0, current - start);
}

function latePenalty(minutes: number) {
  return minutes > 10 ? 10_000 : 0;
}

function nearestOutlet(latitude: number, longitude: number, outlets: ApiOutlet[]) {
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
    .filter(
      (candidate) =>
        Number.isFinite(candidate.outletLatitude) &&
        Number.isFinite(candidate.outletLongitude),
    )
    .sort((first, second) => first.distance - second.distance)[0] ?? null;
}

function publicRecord(record: ApiAttendanceRecord | null) {
  if (!record) return null;
  return {
    biometricStatus: record.biometricStatus ?? "pending",
    deduction: record.deduction,
    id: record.id,
    lateMinutes: record.lateMinutes,
    outletId: record.outletId,
    shiftKey: record.shiftKey,
    status: record.status,
    time: record.time,
    type: record.type,
  };
}

export async function loadMobileContext(employee: ApiEmployee): Promise<MobileContext> {
  const outlets = await listActiveOutlets();
  const homeOutlet = outlets.find((outlet) => outlet.id === employee.outletId);
  if (!homeOutlet) {
    throw new ApiProblem(
      422,
      "HOME_OUTLET_UNAVAILABLE",
      "Outlet utama karyawan tidak aktif atau belum tersedia.",
    );
  }
  const homeRegion = homeOutlet.regionId
    ? await findActiveRegionById(homeOutlet.regionId)
    : null;
  return { homeOutlet, homeRegion, outlets };
}

function sanitizeEmployee(employee: ApiEmployee) {
  return {
    code: employee.code,
    faceEnrollment: employee.faceEnrollment,
    id: employee.id,
    name: employee.name,
    outletId: employee.outletId,
    position: employee.position,
    status: employee.status,
  };
}

function sanitizeOutlet(outlet: ApiOutlet) {
  return {
    address: outlet.address,
    id: outlet.id,
    latitude: coordinateNumber(outlet.latitude),
    longitude: coordinateNumber(outlet.longitude),
    name: outlet.name,
    radius: outlet.radius,
    regionId: outlet.regionId,
    shiftDetectionWindowMinutes: outlet.shiftDetectionWindowMinutes ?? 180,
    shifts: outlet.shifts,
    timezone: outlet.timezone ?? "Asia/Jakarta",
  };
}

export function currentSalaryPeriodStartKey(value: Date, timeZone: string) {
  const parts = timeZoneParts(value, timeZone);
  if (parts.day <= 13) {
    const previousMonth = new Date(Date.UTC(parts.year, parts.month - 2, 29));
    return `${previousMonth.getUTCFullYear()}-${String(previousMonth.getUTCMonth() + 1).padStart(2, "0")}-29`;
  }
  if (parts.day <= 28) {
    return `${parts.year}-${String(parts.month).padStart(2, "0")}-14`;
  }
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-29`;
}

export function salaryPeriodFromStartKey(startKey: string) {
  const [year, month, day] = startKey.split("-").map(Number);
  if (day !== 14 && day !== 29) {
    throw new ApiProblem(
      422,
      "INVALID_PERIOD_START",
      "periodStart harus jatuh pada tanggal 14 atau 29.",
    );
  }
  const start = new Date(Date.UTC(year!, month! - 1, day));
  const end = day === 14
    ? new Date(Date.UTC(year!, month! - 1, 28))
    : new Date(Date.UTC(year!, month!, 13));
  const dayCount = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  return {
    days: Array.from({ length: dayCount }, (_, index) => {
      const date = new Date(start.getTime() + index * 86_400_000);
      return {
        key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`,
        label: new Intl.DateTimeFormat("id-ID", {
          day: "2-digit",
          month: "short",
          timeZone: "UTC",
        }).format(date),
      };
    }),
    endDate: `${end.getUTCFullYear()}-${String(end.getUTCMonth() + 1).padStart(2, "0")}-${String(end.getUTCDate()).padStart(2, "0")}`,
    key: day === 14 ? "period2" : "period1",
    startDate: startKey,
  };
}

export async function mobileProfileResponse(employee: ApiEmployee, now = new Date()) {
  const context = await loadMobileContext(employee);
  const timezone = context.homeOutlet.timezone ?? "Asia/Jakarta";
  return {
    employee: sanitizeEmployee(employee),
    homeOutlet: sanitizeOutlet(context.homeOutlet),
    homeRegion: context.homeRegion
      ? {
          code: context.homeRegion.code,
          dailyBaseSalary: Number(context.homeRegion.dailyBaseSalary) || 0,
          id: context.homeRegion.id,
          name: context.homeRegion.name,
        }
      : null,
    period: salaryPeriodFromStartKey(currentSalaryPeriodStartKey(now, timezone)),
  };
}

export async function todayResponse(employee: ApiEmployee, date: string) {
  const records = await listAttendanceRecords({
    employeeId: employee.id,
    fromWorkDate: date,
    limit: 20,
    toWorkDate: date,
  });
  const chronological = records.sort(
    (first, second) => new Date(first.time).getTime() - new Date(second.time).getTime(),
  );
  const checkIn = chronological.find((record) => record.type === "Masuk") ?? null;
  const checkOut = [...chronological].reverse().find((record) => record.type === "Pulang") ?? null;
  const note = chronological.find(
    (record) => record.type === "Izin" || record.type === "Cuti",
  ) ?? null;
  return {
    checkIn: publicRecord(checkIn),
    checkOut: publicRecord(checkOut),
    date,
    note: publicRecord(note),
    phase: checkOut ? "sudah_pulang" : checkIn ? "sudah_masuk" : "belum_masuk",
    records: chronological.map((record) => publicRecord(record)),
  };
}

export async function historyResponse(employee: ApiEmployee, periodStart: string) {
  const period = salaryPeriodFromStartKey(periodStart);
  const records = await listAttendanceRecords({
    employeeId: employee.id,
    fromWorkDate: period.startDate,
    limit: 100,
    toWorkDate: period.endDate,
  });
  const byDate = new Map<string, ApiAttendanceRecord[]>();
  for (const record of records) {
    const key = record.workDate ?? "";
    byDate.set(key, [...(byDate.get(key) ?? []), record]);
  }
  return {
    period,
    rows: period.days.map((day) => {
      const dayRecords = (byDate.get(day.key) ?? []).sort(
        (first, second) => new Date(first.time).getTime() - new Date(second.time).getTime(),
      );
      return {
        checkIn: publicRecord(dayRecords.find((record) => record.type === "Masuk") ?? null),
        checkOut: publicRecord(
          [...dayRecords].reverse().find((record) => record.type === "Pulang") ?? null,
        ),
        date: day.key,
        label: day.label,
        note: publicRecord(
          dayRecords.find((record) => record.type === "Izin" || record.type === "Cuti") ?? null,
        ),
      };
    }),
  };
}

async function recentEmployeeRecords(employee: ApiEmployee, now: Date, timeZone: string) {
  const currentDate = workDateKey(now, timeZone);
  return listAttendanceRecords({
    employeeId: employee.id,
    fromWorkDate: shiftDateKey(currentDate, -1),
    limit: 20,
    toWorkDate: currentDate,
  });
}

export async function submitMobileAttendance(
  principal: MobilePrincipal,
  payload: ValidatedMobileSubmit,
  requestId: string,
  now = new Date(),
) {
  const replay = await findMobileAttendanceByClientEvent(
    payload.clientEventId,
    principal.employee.id,
  );
  if (replay) {
    if (
      replay.type !== payload.type ||
      replay.capturedAt !== payload.capturedAt.toISOString() ||
      replay.latitude !== payload.latitude ||
      replay.longitude !== payload.longitude ||
      replay.accuracy !== payload.accuracy ||
      replay.deviceId !== principal.deviceId ||
      !replay.workDate
    ) {
      throw new ApiProblem(
        409,
        "IDEMPOTENCY_CONFLICT",
        "clientEventId sudah digunakan untuk payload berbeda.",
      );
    }
    return {
      record: publicRecord(replay),
      replay: true,
      today: await todayResponse(principal.employee, replay.workDate),
    };
  }

  if (Math.abs(now.getTime() - payload.capturedAt.getTime()) > MAX_CAPTURE_SKEW_MS) {
    throw new ApiProblem(
      422,
      "STALE_CAPTURE",
      "Waktu pengambilan bukti harus berada dalam lima menit dari waktu server.",
    );
  }

  const context = await loadMobileContext(principal.employee);
  const homeTimeZone = context.homeOutlet.timezone ?? "Asia/Jakarta";
  const recent = await recentEmployeeRecords(principal.employee, now, homeTimeZone);
  let target:
    | {
        distance: number;
        outlet: ApiOutlet;
        outletLatitude: number;
        outletLongitude: number;
      }
    | null = null;
  let shiftKey: ApiShiftKey | null = null;
  let date: string;

  if (payload.type === "Masuk") {
    target = nearestOutlet(payload.latitude, payload.longitude, context.outlets);
    if (!target) throw new ApiProblem(422, "NO_ACTIVE_OUTLET", "Tidak ada outlet aktif dengan koordinat valid.");
    shiftKey = detectShift(principal.employee, target.outlet, now);
    if (!shiftKey) {
      throw new ApiProblem(422, "SHIFT_NOT_MATCHED", "Waktu server tidak cocok dengan shift yang diizinkan.");
    }
    date = workDateForShift(now, target.outlet, shiftKey);
  } else {
    const checkIns = recent
      .filter((record) => record.type === "Masuk")
      .sort((first, second) => new Date(second.time).getTime() - new Date(first.time).getTime());
    const openCheckIn = checkIns.find(
      (checkIn) =>
        !recent.some(
          (record) =>
            record.type === "Pulang" && record.workDate === checkIn.workDate,
        ),
    );
    if (!openCheckIn) {
      const latestCheckIn = checkIns[0];
      if (
        latestCheckIn &&
        recent.some(
          (record) => record.type === "Pulang" && record.workDate === latestCheckIn.workDate,
        )
      ) {
        throw new ApiProblem(409, "CHECK_OUT_EXISTS", "Karyawan sudah absen pulang.");
      }
      throw new ApiProblem(409, "CHECK_IN_REQUIRED", "Karyawan belum absen masuk.");
    }
    const checkInAge = now.getTime() - new Date(openCheckIn.time).getTime();
    if (!Number.isFinite(checkInAge) || checkInAge < 0 || checkInAge > 24 * 60 * 60 * 1000) {
      throw new ApiProblem(
        409,
        "CHECK_IN_EXPIRED",
        "Absen masuk terlalu lama atau tidak valid. Hubungi admin untuk koreksi.",
      );
    }
    const outlet = context.outlets.find((item) => item.id === openCheckIn.outletId);
    if (!outlet) throw new ApiProblem(422, "CHECK_IN_OUTLET_UNAVAILABLE", "Outlet saat absen masuk tidak aktif.");
    const outletLatitude = coordinateNumber(outlet.latitude);
    const outletLongitude = coordinateNumber(outlet.longitude);
    target = {
      distance: Math.round(
        distanceMeters(payload.latitude, payload.longitude, outletLatitude, outletLongitude),
      ),
      outlet,
      outletLatitude,
      outletLongitude,
    };
    shiftKey = openCheckIn.shiftKey;
    date = openCheckIn.workDate!;
  }

  if (
    payload.accuracy > 150 ||
    target.distance + payload.accuracy > target.outlet.radius
  ) {
    throw new ApiProblem(
      422,
      "OUT_OF_RADIUS",
      `Lokasi dan ketidakpastian GPS berada di luar radius ${target.outlet.name}.`,
      {
        accuracy: payload.accuracy,
        distance: target.distance,
        radius: target.outlet.radius,
      },
    );
  }
  const dayRecords = recent.filter((record) => record.workDate === date);
  if (payload.type === "Masuk" && dayRecords.some((record) => record.type === "Masuk")) {
    throw new ApiProblem(409, "CHECK_IN_EXISTS", "Karyawan sudah absen masuk.");
  }
  if (payload.type === "Pulang" && dayRecords.some((record) => record.type === "Pulang")) {
    throw new ApiProblem(409, "CHECK_OUT_EXISTS", "Karyawan sudah absen pulang.");
  }

  if (
    principal.employee.faceEnrollment !== "Terdaftar" &&
    (await faceVerificationRequired())
  ) {
    throw new ApiProblem(422, "FACE_NOT_ENROLLED", "Karyawan belum memiliki enrollment wajah.");
  }
  const verification = await verifyFaceEvidence({
    employeeId: principal.employee.id,
    photo: payload.facePhoto,
  });
  if (verification.status === "rejected") {
    throw new ApiProblem(422, "FACE_REJECTED", verification.summary);
  }

  const eventId = crypto.randomUUID();
  let evidence: StoredEvidence;
  try {
    evidence = await storeFaceEvidence({
      dataUrl: payload.facePhoto,
      employeeId: principal.employee.id,
      eventId,
    });
  } catch (error) {
    if (error instanceof EvidenceStorageError) {
      throw new ApiProblem(
        error.code === "INVALID_EVIDENCE" ? 422 : 503,
        error.code,
        error.message,
      );
    }
    throw error;
  }

  const region = target.outlet.regionId
    ? await findActiveRegionById(target.outlet.regionId)
    : null;
  const delay = payload.type === "Masuk" ? lateMinutes(now, target.outlet, shiftKey) : 0;
  const receivedAt = now.toISOString();
  const record: ApiAttendanceRecord & {
    clientEventId: string;
    deviceId: string;
    receivedAt: string;
    workDate: string;
  } = {
    accuracy: payload.accuracy,
    antiSpoofScore: verification.score ?? 0,
    biometricStatus: verification.status,
    capturedAt: payload.capturedAt.toISOString(),
    clientEventId: payload.clientEventId,
    dailyBaseSalary: Number(region?.dailyBaseSalary) || 0,
    deduction: payload.type === "Masuk" ? latePenalty(delay) : 0,
    deviceId: principal.deviceId,
    distance: target.distance,
    evidenceKey: evidence.key,
    employeeId: principal.employee.id,
    faceStatus: verification.summary,
    id: eventId,
    lateMinutes: delay,
    latitude: payload.latitude,
    locationStatus: `Valid di ${target.outlet.name}, ${target.distance} m dari outlet.`,
    longitude: payload.longitude,
    outletId: target.outlet.id,
    outletLatitude: target.outletLatitude,
    outletLongitude: target.outletLongitude,
    receivedAt,
    regionId: target.outlet.regionId,
    regionName: region?.name ?? "",
    shiftEnd: target.outlet.shifts?.[shiftKey].end,
    shiftKey,
    shiftStart: target.outlet.shifts?.[shiftKey].start,
    source: "mobile",
    status: delay > 10 ? "Terlambat" : "Tepat waktu",
    time: receivedAt,
    type: payload.type,
    workDate: date,
  };
  const stored = await insertMobileAttendanceRecord(record);
  if (stored.kind === "duplicate") {
    await deleteFaceEvidence(evidence.key);
    throw new ApiProblem(
      409,
      payload.type === "Masuk" ? "CHECK_IN_EXISTS" : "CHECK_OUT_EXISTS",
      payload.type === "Masuk" ? "Karyawan sudah absen masuk." : "Karyawan sudah absen pulang.",
    );
  }
  if (stored.kind === "replay") {
    await deleteFaceEvidence(evidence.key);
  }
  await appendAuditLog({
    action: `attendance.${payload.type === "Masuk" ? "check-in" : "check-out"}`,
    actor: { id: principal.employee.id, role: "employee", type: "employee" },
    details: {
      biometricStatus: stored.record.biometricStatus,
      deviceId: principal.deviceId,
      distance: stored.record.distance,
      replay: stored.kind === "replay",
    },
    requestId,
    targetId: stored.record.id,
    targetType: "attendance",
  });
  return {
    record: publicRecord(stored.record),
    replay: stored.kind === "replay",
    today: await todayResponse(principal.employee, date),
  };
}
