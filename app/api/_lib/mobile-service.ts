import { appendAuditLog } from "../../../db/audit-store";
import { findAttendanceVerification, saveAttendanceVerification } from "../../../db/attendance-verification-store";
import {
  deleteFaceEvidence,
  EvidenceStorageError,
  storeFaceEvidence,
  validateFaceEvidence,
} from "../../../db/evidence-store";
import type { StoredEvidence } from "../../../db/evidence-store";
import {
  findActiveRegionById,
  findOutletById,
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
  MobileAttendanceInsertResult,
} from "../../../db/attendance-store";
import type { MobilePrincipal } from "../../../db/auth-store";
import { ApiProblem } from "./http";
import { faceVerificationRequired, verifyFaceEvidence } from "./verification";
import { getRosterAssignment } from "../../../db/roster-store";
import { getEmployeeAbsence, listApprovedAbsences } from "../../../db/workforce-store";
import { assertNoOpenBreak, assertPayrollUnlocked } from "../../../db/payroll-store";
import { attendanceDayPunches, attendanceMonthBounds } from "../../operations/attendance-report-model";
import { outletShift } from "../../operations/shifts";
import { shiftInterval } from "../../operations/time";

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
  const [assignment, absence] = await Promise.all([getRosterAssignment(employee.id, date), getEmployeeAbsence(employee.id, date)]);
  const outlet = await findOutletById(checkIn?.outletId ?? assignment?.outletId ?? employee.outletId);
  return {
    outlet: outlet ? {id: outlet.id, name: outlet.name, timezone: outlet.timezone ?? "Asia/Jakarta"} : null,
    assignment,
    absence,
    checkIn: publicRecord(checkIn),
    checkOut: publicRecord(checkOut),
    date,
    note: publicRecord(note),
    phase: checkOut ? "sudah_pulang" : checkIn ? "sudah_masuk" : "belum_masuk",
    records: chronological.map((record) => publicRecord(record)),
  };
}

type HistoryPunch = { time: string; timezone: string };
type HistoryStatus = "complete" | "missing-in" | "missing-out" | "rejected" | "leave" | "permission" | "sick";
type MobileHistoryDay = {
  date: string;
  status: HistoryStatus;
  checkIn: HistoryPunch | null;
  checkOut: HistoryPunch | null;
  lateMinutes: number;
};
export type MobileAttendanceHistory = { month: string; rows: MobileHistoryDay[] };

export async function historyResponse(
  employeeId: string, month: string, today: string, context: MobileContext,
): Promise<MobileAttendanceHistory> {
  const { from, to } = attendanceMonthBounds(month);
  const end = to < today ? to : today;
  const [records, absences] = await Promise.all([
    listAttendanceRecords({ employeeId, fromWorkDate: from, toWorkDate: end, limit: null }),
    listApprovedAbsences(from, end, undefined, employeeId),
  ]);
  const absenceByDate = new Map(absences.map((absence) => [absence.workDate, absence]));
  const byDate = new Map<string, ApiAttendanceRecord[]>();
  const outlets = new Map(context.outlets.map((outlet) => [outlet.id, outlet.timezone]));
  const archivedOutletIds = new Set<string>();
  for (const record of records) {
    if (!record.workDate) continue;
    const row = byDate.get(record.workDate);
    if (row) row.push(record);
    else byDate.set(record.workDate, [record]);
    if (!outlets.has(record.outletId)) archivedOutletIds.add(record.outletId);
  }
  await Promise.all([...archivedOutletIds].map(async (id) => {
    outlets.set(id, (await findOutletById(id))?.timezone);
  }));
  const punch = (record: ApiAttendanceRecord | undefined) => record
    ? { time: record.time, timezone: outlets.get(record.outletId) ?? context.homeOutlet.timezone ?? "Asia/Jakarta" }
    : null;
  const dates = [...new Set([...byDate.keys(), ...absenceByDate.keys()])].sort().reverse();
  return {
    month,
    rows: dates.map((date) => {
      const { checkIn, checkOut, rejectedIn, rejectedOut, noteRecord } = attendanceDayPunches(byDate.get(date));
      const absence = absenceByDate.get(date)?.kind ?? (noteRecord?.type === "Cuti" ? "leave" : noteRecord ? "permission" : null);
      const rejected = (!checkIn && rejectedIn) || (!checkOut && rejectedOut);
      return {
        date,
        status: absence ?? (rejected ? "rejected" : !checkIn ? "missing-in" : !checkOut ? "missing-out" : "complete"),
        checkIn: punch(checkIn),
        checkOut: punch(checkOut),
        lateMinutes: checkIn?.lateMinutes ?? 0,
      };
    }),
  };
}

async function recentEmployeeRecords(employee: ApiEmployee, now: Date, timeZone: string) {
  const currentDate = workDateKey(now, timeZone);
  return listAttendanceRecords({
    employeeId: employee.id,
    fromWorkDate: shiftDateKey(currentDate, -2),
    limit: 40,
    toWorkDate: shiftDateKey(currentDate, 1),
  });
}

async function resolveAttendanceTarget(principal: MobilePrincipal, payload: ValidatedMobileSubmit, now: Date) {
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
  let shiftKey: ApiShiftKey;
  let shiftStart: string;
  let shiftEnd: string;
  let date: string;

  if (payload.type === "Masuk") {
    const currentDate = workDateKey(now, homeTimeZone);
    const assignments = await Promise.all([-1, 0, 1].map((offset) =>
      getRosterAssignment(principal.employee.id, shiftDateKey(currentDate, offset)),
    ));
    const candidates = assignments.flatMap((assignment) => {
      if (!assignment || assignment.kind !== "work") return [];
      const outlet = context.outlets.find((item) => item.id === assignment.outletId);
      if (!outlet) return [];
      const interval = shiftInterval(assignment.workDate, assignment.start, assignment.end, outlet.timezone ?? "Asia/Jakarta");
      const window = (outlet.shiftDetectionWindowMinutes ?? 180) * 60000;
      return now.getTime() >= interval.start - window && now.getTime() <= interval.end
        ? [{assignment, outlet, interval}] : [];
    }).sort((first, second) => Math.abs(now.getTime() - first.interval.start) - Math.abs(now.getTime() - second.interval.start));
    const scheduled = candidates[0];
    if (!scheduled) {
      const current = assignments[1];
      throw new ApiProblem(422, current?.kind === "off" ? "SCHEDULED_OFF" : current ? "SHIFT_NOT_MATCHED" : "ROSTER_REQUIRED",
        current?.kind === "off" ? "Hari ini dijadwalkan libur." : current ? "Waktu server di luar jadwal kerja." : "Jadwal kerja belum tersedia. Hubungi kepala toko.");
    }
    const {assignment, outlet} = scheduled;
    if (await getEmployeeAbsence(principal.employee.id, assignment.workDate)) {
      throw new ApiProblem(409, "APPROVED_ABSENCE", "Tanggal ini memiliki cuti, izin, atau sakit yang telah disetujui.");
    }
    const openCheckIn = recent.find((record) => record.type === "Masuk" &&
      !recent.some((other) => other.type === "Pulang" && other.workDate === record.workDate));
    if (openCheckIn) throw new ApiProblem(409, "CHECK_IN_EXISTS", "Selesaikan absen pulang pada hari kerja yang masih terbuka.");
    target = nearestOutlet(payload.latitude, payload.longitude, [outlet]);
    if (!target) throw new ApiProblem(422, "NO_ACTIVE_OUTLET", "Outlet jadwal tidak memiliki koordinat valid.");
    shiftKey = assignment.shiftKey;
    shiftStart = assignment.start;
    shiftEnd = assignment.end;
    date = assignment.workDate;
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
    const shift = outletShift(outlet.shifts, shiftKey);
    shiftStart = openCheckIn.shiftStart ?? shift?.start ?? "";
    shiftEnd = openCheckIn.shiftEnd ?? shift?.end ?? "";
    if (!shiftStart || !shiftEnd) throw new ApiProblem(409, "ROSTER_REQUIRED", "Jam absen masuk tidak tersedia. Hubungi admin untuk koreksi.");
    await assertNoOpenBreak(principal.employee.id);
  }
  await assertPayrollUnlocked(principal.employee.id, date);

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
  return { context, date, shiftKey, shiftStart, shiftEnd, target };
}

type AttendanceTarget = Awaited<ReturnType<typeof resolveAttendanceTarget>>;

async function captureDigest(payload: ValidatedMobileSubmit, resolved: AttendanceTarget) {
  const bytes = new TextEncoder().encode(JSON.stringify([
    payload.type, payload.capturedAt.toISOString(), payload.latitude, payload.longitude,
    payload.accuracy, payload.facePhoto, resolved.target.outlet.id, resolved.date,
    resolved.shiftKey, resolved.shiftStart, resolved.shiftEnd,
  ]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return btoa(String.fromCharCode(...hash));
}

async function checkAttendanceFace(principal: MobilePrincipal, payload: ValidatedMobileSubmit) {
  if (
    principal.employee.faceEnrollment !== "Terdaftar" &&
    (await faceVerificationRequired())
  ) {
    throw new ApiProblem(422, "FACE_NOT_ENROLLED", "Karyawan belum memiliki enrollment wajah.");
  }
  return verifyFaceEvidence({ employeeId: principal.employee.id, photo: payload.facePhoto });
}

export async function verifyMobileAttendance(principal: MobilePrincipal, payload: ValidatedMobileSubmit, now = new Date()) {
  const resolved = await resolveAttendanceTarget(principal, payload, now);
  const location = { outletName: resolved.target.outlet.name, distance: resolved.target.distance };
  if (principal.employee.faceEnrollment !== "Terdaftar") {
    return { location, face: { verified: false as const, message: "Wajah belum terdaftar. Hubungi admin." } };
  }
  let verification;
  try {
    validateFaceEvidence(payload.facePhoto);
    verification = await checkAttendanceFace(principal, payload);
  } catch (error) {
    if (error instanceof ApiProblem || error instanceof EvidenceStorageError) {
      return { location, face: { verified: false as const, message: error.message } };
    }
    throw error;
  }
  if (verification.status !== "verified") {
    return { location, face: { verified: false as const, message: verification.status === "rejected"
      ? verification.summary : "Verifikasi wajah belum tersedia. Hubungi admin." } };
  }

  const expiresAt = Math.min(payload.capturedAt.getTime(), now.getTime()) + MAX_CAPTURE_SKEW_MS;
  await saveAttendanceVerification({
    sessionId: principal.sessionId, clientEventId: payload.clientEventId,
    digest: await captureDigest(payload, resolved), expiresAt, now: now.getTime(), score: verification.score,
  });
  return { location, face: { verified: true as const }, expiresAt: new Date(expiresAt).toISOString() };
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

  const resolved = await resolveAttendanceTarget(principal, payload, now);
  const { context, date, shiftKey, shiftStart, shiftEnd, target } = resolved;
  let verification;
  if (principal.platform === "web") {
    if (principal.employee.faceEnrollment !== "Terdaftar") {
      throw new ApiProblem(422, "FACE_NOT_ENROLLED", "Wajah belum terdaftar. Hubungi admin.");
    }
    const proof = await findAttendanceVerification(
      principal.sessionId, payload.clientEventId, await captureDigest(payload, resolved), now.getTime(),
    );
    if (!proof) {
      throw new ApiProblem(422, "VERIFICATION_REQUIRED", "Verifikasi foto dan lokasi belum lengkap atau sudah kedaluwarsa.");
    }
    verification = { score: proof.score, status: "verified" as const, summary: "Wajah terverifikasi oleh provider." };
  } else {
    verification = await checkAttendanceFace(principal, payload);
    if (verification.status === "rejected") {
      throw new ApiProblem(422, "FACE_REJECTED", verification.summary);
    }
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

  const region = target.outlet.regionId === context.homeOutlet.regionId
    ? context.homeRegion
    : target.outlet.regionId ? await findActiveRegionById(target.outlet.regionId) : null;
  const delay = payload.type === "Masuk"
    ? Math.max(0, Math.floor((now.getTime() - shiftInterval(date, shiftStart, shiftEnd, target.outlet.timezone ?? "Asia/Jakarta").start) / 60000))
    : 0;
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
    deduction: 0,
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
    shiftEnd,
    shiftKey,
    shiftStart,
    source: "mobile",
    status: delay > 10 ? "Terlambat" : "Tepat waktu",
    time: receivedAt,
    type: payload.type,
    workDate: date,
  };
  let stored: MobileAttendanceInsertResult;
  try {
    stored = await insertMobileAttendanceRecord(record);
  } catch (error) {
    await deleteFaceEvidence(evidence.key);
    throw error;
  }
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
