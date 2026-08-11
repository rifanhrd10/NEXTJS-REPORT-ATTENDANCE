"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

import {
  ADMIN_ACTIVE_TAB_STORAGE_KEY,
  ADMIN_REPORT_STATE_STORAGE_KEY,
  ADMIN_SESSION_STORAGE_KEY,
  AdminReportSheet,
  AdminTabId,
  clearCookie,
  serializeCookie,
} from "./admin-session";
import {
  DEMO_ATTENDANCE_CHANGED_EVENT,
  DEMO_ATTENDANCE_STORAGE_KEY,
  mergeDemoAttendanceRecords,
  readDemoAttendanceRecords,
  syncDemoAttendanceRecordsFromApi,
  writeDemoAttendanceRecords,
} from "./demo-attendance-storage";
import {
  DEMO_OUTLETS_CHANGED_EVENT,
  DEMO_OUTLETS_STORAGE_KEY,
  readDemoOutlets,
  syncDemoOutletsFromApi,
  writeDemoOutlets,
} from "./demo-outlet-storage";

type ShiftKey = "shift1" | "shift2";
type AttendanceStatus = "Tepat waktu" | "Terlambat" | "Ditolak";
type AdminRole = "Super Admin" | "HR Admin" | "Outlet Manager";
type EmploymentStatus = "Aktif" | "Cuti" | "Nonaktif";

type Shift = {
  name: string;
  start: string;
  end: string;
};

type Outlet = {
  id: string;
  regionId: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: number;
  timezone: string;
  status: "Aktif" | "Nonaktif";
  shifts: Record<ShiftKey, Shift>;
};

type Region = {
  id: string;
  code: string;
  dailyBaseSalary: number;
  name: string;
  status: "Aktif" | "Nonaktif";
};

type Position = {
  id: string;
  name: string;
  status: "Aktif" | "Nonaktif";
};

type Employee = {
  id: string;
  name: string;
  code: string;
  birthDate: string;
  outletId: string;
  shiftKey: ShiftKey;
  position: string;
  status: EmploymentStatus;
  faceEnrollment: "Terdaftar" | "Belum";
};

type Admin = {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  outletScope: string;
  status: "Aktif" | "Nonaktif";
};

type PenaltyRule = {
  id: string;
  label: string;
  fromMinute: number;
  toMinute: number;
  deduction: number;
};

type CrudModal =
  | { type: "employee"; mode: "create" | "edit" }
  | { type: "region"; mode: "create" | "edit" }
  | { type: "position"; mode: "create" | "edit" }
  | { type: "outlet"; mode: "create" | "edit" }
  | { type: "admin"; mode: "create" | "edit" }
  | { type: "penalty"; mode: "create" | "edit" }
  | { type: "attendance"; mode: "edit" }
  | {
      type: "delete";
      entity: "employee" | "region" | "position" | "outlet" | "admin" | "penalty";
      id: string;
      label: string;
    }
  | null;

type AttendanceRecord = {
  id: string;
  employeeId: string;
  outletId: string;
  shiftKey: ShiftKey;
  type: "Masuk" | "Pulang";
  time: string;
  lateMinutes: number;
  deduction: number;
  status: AttendanceStatus;
  faceStatus: string;
  locationStatus: string;
  antiSpoofScore: number;
  facePhoto?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  distance?: number;
  outletLatitude?: number;
  outletLongitude?: number;
};

type AttendanceEditDraft = {
  employeeId: string;
  workDate: string;
  outletId: string;
  shiftKey: ShiftKey;
  checkIn: string;
  checkOut: string;
  status: AttendanceStatus;
  lateMinutes: number;
};

const SHIFT_DETECTION_WINDOW_MINUTES = 180;

type LocationCheck = {
  latitude: number;
  longitude: number;
  accuracy: number;
  distance: number;
  status: "valid" | "warning" | "blocked";
  label: string;
  signals: string[];
};

const ADMIN_NAV_GROUPS: Array<{
  title: string;
  items: Array<[AdminTabId, string]>;
}> = [
  {
    title: "Overview",
    items: [
      ["dashboard", "Dashboard"],
      ["laporan", "Laporan Absensi"],
    ],
  },
  {
    title: "Data Master",
    items: [
      ["wilayah", "Wilayah"],
      ["outlet", "Outlet & Shift"],
      ["posisi", "Posisi"],
      ["karyawan", "Karyawan"],
    ],
  },
  {
    title: "Sistem",
    items: [
      ["admin", "Admin"],
      ["aturan", "Aturan Potongan"],
    ],
  },
];

const outletsSeed: Outlet[] = [
  {
    id: "outlet-1",
    regionId: "region-1",
    name: "Outlet Sudirman",
    address: "Jl. Jend. Sudirman, Jakarta",
    latitude: "-6.2088",
    longitude: "106.8456",
    radius: 120,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "08:00", end: "16:00" },
      shift2: { name: "Sore", start: "14:00", end: "22:00" },
    },
  },
  {
    id: "outlet-2",
    regionId: "region-2",
    name: "Outlet Bandung",
    address: "Jl. Asia Afrika, Bandung",
    latitude: "-6.9219",
    longitude: "107.6071",
    radius: 100,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "07:30", end: "15:30" },
      shift2: { name: "Malam", start: "15:00", end: "23:00" },
    },
  },
  {
    id: "outlet-3",
    regionId: "region-3",
    name: "Outlet Bekasi",
    address: "Jl. Ahmad Yani, Bekasi",
    latitude: "-6.2383",
    longitude: "106.9756",
    radius: 90,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "09:00", end: "17:00" },
      shift2: { name: "Sore", start: "16:00", end: "00:00" },
    },
  },
  {
    id: "outlet-4",
    regionId: "region-3",
    name: "Outlet Depok",
    address: "Jl. Margonda Raya, Depok",
    latitude: "-6.4025",
    longitude: "106.7942",
    radius: 110,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "08:30", end: "16:30" },
      shift2: { name: "Malam", start: "18:00", end: "02:00" },
    },
  },
  {
    id: "outlet-5",
    regionId: "region-4",
    name: "Outlet Tangerang",
    address: "Jl. BSD Raya, Tangerang",
    latitude: "-6.3016",
    longitude: "106.6527",
    radius: 130,
    timezone: "Asia/Jakarta",
    status: "Aktif",
    shifts: {
      shift1: { name: "Pagi", start: "07:00", end: "15:00" },
      shift2: { name: "Sore", start: "13:00", end: "21:00" },
    },
  },
];

const regionsSeed: Region[] = [
  { id: "region-1", code: "JKT", dailyBaseSalary: 150000, name: "Jakarta", status: "Aktif" },
  { id: "region-2", code: "BDG", dailyBaseSalary: 130000, name: "Bandung", status: "Aktif" },
  { id: "region-3", code: "BODETABEK", dailyBaseSalary: 140000, name: "Bodetabek", status: "Aktif" },
  { id: "region-4", code: "TNG", dailyBaseSalary: 135000, name: "Tangerang", status: "Aktif" },
];

const positionsSeed: Position[] = [
  { id: "position-1", name: "Kasir", status: "Aktif" },
  { id: "position-2", name: "Supervisor", status: "Aktif" },
  { id: "position-3", name: "Barista", status: "Aktif" },
  { id: "position-4", name: "Crew", status: "Aktif" },
];

const employeesSeed: Employee[] = [
  {
    id: "emp-1",
    name: "Dina Prameswari",
    code: "1001",
    birthDate: "14/05/1998",
    outletId: "outlet-1",
    shiftKey: "shift1",
    position: "Kasir",
    status: "Aktif",
    faceEnrollment: "Terdaftar",
  },
  {
    id: "emp-2",
    name: "Rafi Nugraha",
    code: "1002",
    birthDate: "22/11/1994",
    outletId: "outlet-2",
    shiftKey: "shift2",
    position: "Supervisor",
    status: "Aktif",
    faceEnrollment: "Terdaftar",
  },
  {
    id: "emp-3",
    name: "Maya Lestari",
    code: "1003",
    birthDate: "03/02/2000",
    outletId: "outlet-3",
    shiftKey: "shift1",
    position: "Barista",
    status: "Aktif",
    faceEnrollment: "Belum",
  },
  {
    id: "emp-4",
    name: "Bima Pratama",
    code: "1004",
    birthDate: "19/08/1996",
    outletId: "outlet-4",
    shiftKey: "shift2",
    position: "Crew",
    status: "Cuti",
    faceEnrollment: "Terdaftar",
  },
];

const adminsSeed: Admin[] = [
  {
    id: "adm-1",
    name: "Super Admin",
    email: "admin@attendance.local",
    role: "Super Admin",
    outletScope: "Semua outlet",
    status: "Aktif",
  },
  {
    id: "adm-2",
    name: "Manager Sudirman",
    email: "sudirman@attendance.local",
    role: "Outlet Manager",
    outletScope: "Outlet Sudirman",
    status: "Aktif",
  },
];

const penaltiesSeed: PenaltyRule[] = [
  { id: "pen-1", label: "Toleransi", fromMinute: 1, toMinute: 10, deduction: 0 },
  { id: "pen-2", label: "Telat ringan", fromMinute: 11, toMinute: 30, deduction: 10000 },
  { id: "pen-3", label: "Telat sedang", fromMinute: 31, toMinute: 60, deduction: 25000 },
  { id: "pen-4", label: "Telat berat", fromMinute: 61, toMinute: 240, deduction: 50000 },
];

const attendanceSeed: AttendanceRecord[] = [];

const emptyEmployee: Omit<Employee, "id"> = {
  name: "",
  code: "",
  birthDate: "",
  outletId: "outlet-1",
  shiftKey: "shift1",
  position: "Kasir",
  status: "Aktif",
  faceEnrollment: "Belum",
};

const emptyAdmin: Omit<Admin, "id"> = {
  name: "",
  email: "",
  role: "HR Admin",
  outletScope: "Semua outlet",
  status: "Aktif",
};

const emptyOutlet: Omit<Outlet, "id"> = {
  regionId: "region-1",
  name: "",
  address: "",
  latitude: "-6.2088",
  longitude: "106.8456",
  radius: 100,
  timezone: "Asia/Jakarta",
  status: "Aktif",
  shifts: {
    shift1: { name: "Pagi", start: "08:00", end: "16:00" },
    shift2: { name: "Sore", start: "14:00", end: "22:00" },
  },
};

const emptyRegion: Omit<Region, "id"> = {
  code: "",
  dailyBaseSalary: 125000,
  name: "",
  status: "Aktif",
};

const emptyPosition: Omit<Position, "id"> = {
  name: "",
  status: "Aktif",
};

const emptyPenalty: Omit<PenaltyRule, "id"> = {
  label: "",
  fromMinute: 1,
  toMinute: 10,
  deduction: 0,
};

const emptyAttendanceEditDraft: AttendanceEditDraft = {
  employeeId: "",
  workDate: "",
  outletId: "outlet-1",
  shiftKey: "shift1",
  checkIn: "",
  checkOut: "",
  status: "Tepat waktu",
  lateMinutes: 0,
};

function currency(value: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);
}

function rupiahInputValue(value: number) {
  return `Rp ${new Intl.NumberFormat("id-ID").format(Number(value) || 0)}`;
}

function parseRupiahInput(value: string) {
  return Number(value.replace(/\D/g, "")) || 0;
}

function timeLabel(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

function dateKey(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Jakarta",
    year: "numeric",
  }).formatToParts(new Date(value));
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

function dateOnlyLabel(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

function clockOnlyLabel(value?: string) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(new Date(value));
}

function clockInputValue(value?: string) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).formatToParts(new Date(value));
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}

function localDateTimeIso(workDate: string, time: string) {
  return new Date(`${workDate}T${time}:00+07:00`).toISOString();
}

function minutesFromIso(value: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).formatToParts(new Date(value));
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function currentMonthDays() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  return Array.from({ length: daysInMonth }, (_, index) => {
    const day = index + 1;
    const date = new Date(year, month, day);
    return {
      key: `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      label: new Intl.DateTimeFormat("id-ID", {
        day: "2-digit",
        month: "short",
        timeZone: "Asia/Jakarta",
      }).format(date),
    };
  });
}

function currentMonthLabel() {
  return new Intl.DateTimeFormat("id-ID", {
    month: "long",
    timeZone: "Asia/Jakarta",
    year: "numeric",
  }).format(new Date());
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
  outlet: Outlet,
  attendanceTime: Date,
  windowMinutes = SHIFT_DETECTION_WINDOW_MINUTES,
) {
  const attendanceMinutes = minutesFromDate(attendanceTime);
  const candidates = (["shift1", "shift2"] as ShiftKey[])
    .map((shiftKey) => ({
      distance: shiftMinuteDistance(
        attendanceMinutes,
        minutesFromTime(outlet.shifts[shiftKey].start),
      ),
      shiftKey,
    }))
    .filter((candidate) => candidate.distance <= windowMinutes)
    .sort((first, second) => first.distance - second.distance);

  return candidates[0]?.shiftKey ?? null;
}

function getLateMinutes(now: Date, shift: Shift) {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const startMinutes = minutesFromTime(shift.start);
  return Math.max(0, nowMinutes - startMinutes);
}

function getPenalty(lateMinutes: number, rules: PenaltyRule[]) {
  if (lateMinutes <= 0) return 0;
  const rule = rules.find(
    (item) => lateMinutes >= item.fromMinute && lateMinutes <= item.toMinute,
  );
  return rule?.deduction ?? rules.at(-1)?.deduction ?? 0;
}

function payrollLatePenalty(lateMinutes: number) {
  if (lateMinutes > 20) return 20000;
  if (lateMinutes > 10) return 10000;
  return 0;
}

function payrollStatus(lateMinutes: number, hasValidCheckIn: boolean) {
  if (!hasValidCheckIn) return "Tidak masuk";
  if (lateMinutes > 20) return "Telat > 20 menit";
  if (lateMinutes > 10) return "Telat > 10 menit";
  return "Dibayar";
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

function coordinateNumber(value: string) {
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function coordinateIsValid(value: string) {
  const normalized = value.trim().replace(",", ".");
  return normalized.length > 0 && Number.isFinite(Number(normalized));
}

function outletCoordinates(outlet: Pick<Outlet, "latitude" | "longitude">) {
  return {
    latitude: coordinateNumber(outlet.latitude),
    longitude: coordinateNumber(outlet.longitude),
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function longitudeToTileX(longitude: number, zoom: number) {
  return ((longitude + 180) / 360) * 2 ** zoom;
}

function latitudeToTileY(latitude: number, zoom: number) {
  const latitudeRadians = (clamp(latitude, -85.0511, 85.0511) * Math.PI) / 180;
  return (
    ((1 -
      Math.log(Math.tan(latitudeRadians) + 1 / Math.cos(latitudeRadians)) /
        Math.PI) /
      2) *
    2 ** zoom
  );
}

function mapMetersPerPixel(latitude: number, zoom: number) {
  return (156543.03392 * Math.cos((latitude * Math.PI) / 180)) / 2 ** zoom;
}

function nextId(prefix: string) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function nextRegionCode(regions: Region[]) {
  const usedCodes = new Set(regions.map((region) => region.code.toUpperCase()));
  const largestGeneratedNumber = regions.reduce((largestNumber, region) => {
    const match = region.code.toUpperCase().match(/^WLY-(\d+)$/);
    return match ? Math.max(largestNumber, Number(match[1])) : largestNumber;
  }, 0);
  let nextNumber = Math.max(largestGeneratedNumber, regions.length) + 1;
  let nextCode = `WLY-${String(nextNumber).padStart(3, "0")}`;

  while (usedCodes.has(nextCode)) {
    nextNumber += 1;
    nextCode = `WLY-${String(nextNumber).padStart(3, "0")}`;
  }

  return nextCode;
}

function nextEmployeeCode(employees: Employee[]) {
  const usedCodes = new Set(employees.map((employee) => employee.code));
  const largestNumericCode = employees.reduce((largestCode, employee) => {
    return /^\d{4}$/.test(employee.code)
      ? Math.max(largestCode, Number(employee.code))
      : largestCode;
  }, 1000);
  let nextNumber = largestNumericCode + 1;
  let nextCode = String(nextNumber).padStart(4, "0").slice(-4);

  while (usedCodes.has(nextCode)) {
    nextNumber += 1;
    nextCode = String(nextNumber).padStart(4, "0").slice(-4);
  }

  return nextCode;
}

function statusTone(status: string) {
  if (
    status.includes("Ditolak") ||
    status.includes("Nonaktif") ||
    status.includes("Tidak masuk")
  ) {
    return "danger";
  }
  if (
    status.includes("Terlambat") ||
    status.includes("Cuti") ||
    status.includes("Belum") ||
    status.includes("Pulang cepat") ||
    status.includes("Telat >")
  ) {
    return "warn";
  }
  return "good";
}

function evidenceLocationLabel(record?: AttendanceRecord) {
  if (
    !record ||
    typeof record.latitude !== "number" ||
    typeof record.longitude !== "number"
  ) {
    return "-";
  }

  const distance = typeof record.distance === "number"
    ? ` · ${Math.round(record.distance)} m`
    : "";
  return `${record.latitude.toFixed(6)}, ${record.longitude.toFixed(6)}${distance}`;
}

function storedDemoRecordsForAdmin() {
  return readDemoAttendanceRecords().map((record) => ({
    ...record,
    shiftKey: record.shiftKey as ShiftKey,
    status: record.status as AttendanceStatus,
  }));
}

function outletNameKey(name: string) {
  return name.trim().toLowerCase();
}

function storedDemoOutletsForAdmin() {
  const storedOutlets = readDemoOutlets();
  if (storedOutlets.length === 0) return outletsSeed;

  const seedIds = new Set(outletsSeed.map((outlet) => outlet.id));
  const seedNames = new Set(outletsSeed.map((outlet) => outletNameKey(outlet.name)));
  const storedOutletsById = new Map(storedOutlets.map((outlet) => [outlet.id, outlet]));
  const mergedSeedOutlets = outletsSeed.map((seedOutlet) => {
    const storedOutlet = storedOutletsById.get(seedOutlet.id);
    return storedOutlet
      ? {
          ...seedOutlet,
          ...storedOutlet,
          radius: Number.isFinite(storedOutlet.radius)
            ? storedOutlet.radius
            : seedOutlet.radius,
          regionId: storedOutlet.regionId ?? seedOutlet.regionId,
          shifts: (storedOutlet.shifts as Record<ShiftKey, Shift> | undefined) ?? seedOutlet.shifts,
          status: storedOutlet.status === "Nonaktif" ? "Nonaktif" : "Aktif",
          timezone: storedOutlet.timezone ?? seedOutlet.timezone,
        }
      : seedOutlet;
  });
  const customOutlets = storedOutlets
    .filter((outlet) => !seedIds.has(outlet.id))
    .filter((outlet) => !seedNames.has(outletNameKey(outlet.name)))
    .map((outlet) => ({
      ...emptyOutlet,
      ...outlet,
      radius: Number.isFinite(outlet.radius) ? outlet.radius : emptyOutlet.radius,
      regionId: outlet.regionId ?? emptyOutlet.regionId,
      shifts: (outlet.shifts as Record<ShiftKey, Shift> | undefined) ?? emptyOutlet.shifts,
      status: outlet.status === "Nonaktif" ? "Nonaktif" : "Aktif",
      timezone: outlet.timezone ?? emptyOutlet.timezone,
    }));
  return [...mergedSeedOutlets, ...customOutlets];
}

function persistDemoOutlets(outlets: Outlet[]) {
  writeDemoOutlets(
    outlets.map((outlet) => ({
      address: outlet.address,
      id: outlet.id,
      latitude: outlet.latitude,
      longitude: outlet.longitude,
      name: outlet.name,
      regionId: outlet.regionId,
      radius: outlet.radius,
      shifts: outlet.shifts,
      status: outlet.status,
      timezone: outlet.timezone,
    })),
  );
}

type AdminMasterPayload = {
  admins: Admin[];
  employees: Employee[];
  penalties: PenaltyRule[];
  positions: Position[];
  regions: Region[];
};

async function fetchAdminMasterFromApi() {
  try {
    const response = await fetch("/api/master", { cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as AdminMasterPayload;
  } catch {
    return null;
  }
}

async function pushAdminMasterToApi(payload: Partial<AdminMasterPayload>) {
  try {
    await fetch("/api/master", {
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
  } catch {
    // The in-memory UI state remains usable when the API/D1 binding is unavailable locally.
  }
}

export function AttendanceApp({
  initialActiveTab = "dashboard",
  initialAdminEmail = null,
  initialReportEmployeeDetailId = null,
  initialReportOutletId = "outlet-1",
  initialReportSheet = "employee",
}: {
  initialActiveTab?: AdminTabId;
  initialAdminEmail?: string | null;
  initialReportEmployeeDetailId?: string | null;
  initialReportOutletId?: string;
  initialReportSheet?: AdminReportSheet;
}) {
  const initialAdmin = initialAdminEmail
    ? adminsSeed.find(
        (item) =>
          item.email.toLowerCase() === initialAdminEmail.toLowerCase() &&
          item.status === "Aktif",
      )
    : null;
  const [isLoggedIn, setIsLoggedIn] = useState(() => initialAdmin !== null);
  const [activeTab, setActiveTab] = useState<AdminTabId>(initialActiveTab);
  const [loginEmail, setLoginEmail] = useState(
    initialAdmin?.email ?? "admin@attendance.local",
  );
  const [loginPassword, setLoginPassword] = useState("admin123");
  const [loginError, setLoginError] = useState("");
  const [outlets, setOutlets] = useState(outletsSeed);
  const [regions, setRegions] = useState(regionsSeed);
  const [positions, setPositions] = useState(positionsSeed);
  const [employees, setEmployees] = useState(employeesSeed);
  const [admins, setAdmins] = useState(adminsSeed);
  const [penalties, setPenalties] = useState(penaltiesSeed);
  const [attendance, setAttendance] = useState(attendanceSeed);
  const [employeeDraft, setEmployeeDraft] =
    useState<Omit<Employee, "id">>(emptyEmployee);
  const [adminDraft, setAdminDraft] = useState<Omit<Admin, "id">>(emptyAdmin);
  const [outletDraft, setOutletDraft] = useState<Omit<Outlet, "id">>(emptyOutlet);
  const [regionDraft, setRegionDraft] = useState<Omit<Region, "id">>(emptyRegion);
  const [positionDraft, setPositionDraft] =
    useState<Omit<Position, "id">>(emptyPosition);
  const [penaltyDraft, setPenaltyDraft] =
    useState<Omit<PenaltyRule, "id">>(emptyPenalty);
  const [attendanceEditDraft, setAttendanceEditDraft] = useState<AttendanceEditDraft>(
    emptyAttendanceEditDraft,
  );
  const [editingEmployee, setEditingEmployee] = useState<string | null>(null);
  const [editingAdmin, setEditingAdmin] = useState<string | null>(null);
  const [editingOutlet, setEditingOutlet] = useState<string | null>(null);
  const [editingRegion, setEditingRegion] = useState<string | null>(null);
  const [editingPosition, setEditingPosition] = useState<string | null>(null);
  const [editingPenalty, setEditingPenalty] = useState<string | null>(null);
  const [crudModal, setCrudModal] = useState<CrudModal>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("emp-1");
  const [reportSheet, setReportSheet] =
    useState<AdminReportSheet>(initialReportSheet);
  const [reportEmployeeDetailId, setReportEmployeeDetailId] = useState<string | null>(
    initialReportEmployeeDetailId,
  );
  const [reportOutletId, setReportOutletId] = useState(initialReportOutletId);
  const [attendanceType, setAttendanceType] = useState<"Masuk" | "Pulang">(
    "Masuk",
  );
  const [cameraReady, setCameraReady] = useState(false);
  const [faceVerified, setFaceVerified] = useState(false);
  const [liveness, setLiveness] = useState({
    blink: false,
    turn: false,
    smile: false,
  });
  const [locationCheck, setLocationCheck] = useState<LocationCheck | null>(null);
  const [scanNote, setScanNote] = useState(
    "Nyalakan kamera dan ambil lokasi untuk memulai validasi.",
  );
  const [outletLocationNote, setOutletLocationNote] = useState("");
  const [outletMapZoom, setOutletMapZoom] = useState(17);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const activeOutlets = useMemo(
    () => outlets.filter((outlet) => outlet.status === "Aktif"),
    [outlets],
  );
  const activeRegions = useMemo(
    () => regions.filter((region) => region.status === "Aktif"),
    [regions],
  );
  const activePositions = useMemo(
    () => positions.filter((position) => position.status === "Aktif"),
    [positions],
  );
  const activeReportOutletId = activeOutlets.some((outlet) => outlet.id === reportOutletId)
    ? reportOutletId
    : activeOutlets[0]?.id ?? reportOutletId;
  const selectedEmployee = employees.find((item) => item.id === selectedEmployeeId);
  const selectedOutlet = activeOutlets.find(
    (item) => item.id === selectedEmployee?.outletId,
  );
  const autoDetectedShiftKey = selectedOutlet
    ? detectShiftKeyByAttendanceTime(selectedOutlet, new Date())
    : null;
  const selectedShift =
    selectedOutlet?.shifts[autoDetectedShiftKey ?? selectedEmployee?.shiftKey ?? "shift1"];
  const outletDraftCoordinatesValid =
    coordinateIsValid(outletDraft.latitude) && coordinateIsValid(outletDraft.longitude);
  const outletDraftCoordinates = outletCoordinates(outletDraft);
  const outletMapCenter = outletDraftCoordinatesValid
    ? outletDraftCoordinates
    : { latitude: -6.2088, longitude: 106.8456 };
  const outletMapTileX = longitudeToTileX(outletMapCenter.longitude, outletMapZoom);
  const outletMapTileY = latitudeToTileY(outletMapCenter.latitude, outletMapZoom);
  const outletMapBaseX = Math.floor(outletMapTileX) - 2;
  const outletMapBaseY = Math.floor(outletMapTileY) - 2;
  const outletMapTileCount = 2 ** outletMapZoom;
  const outletMapTiles = Array.from({ length: 25 }, (_, index) => {
    const column = index % 5;
    const row = Math.floor(index / 5);
    const rawX = outletMapBaseX + column;
    const rawY = outletMapBaseY + row;
    const x = ((rawX % outletMapTileCount) + outletMapTileCount) % outletMapTileCount;
    const y = clamp(rawY, 0, outletMapTileCount - 1);
    return {
      column,
      key: `${outletMapZoom}-${x}-${y}`,
      row,
      x,
      y,
    };
  });
  const outletMapLayerStyle = {
    left: `calc(50% - ${2 * 256 + (outletMapTileX - Math.floor(outletMapTileX)) * 256}px)`,
    top: `calc(50% - ${2 * 256 + (outletMapTileY - Math.floor(outletMapTileY)) * 256}px)`,
  };
  const outletMapRadiusPixels = clamp(
    ((Number.isFinite(outletDraft.radius) ? outletDraft.radius : 0) * 2) /
      Math.max(mapMetersPerPixel(outletMapCenter.latitude, outletMapZoom), 0.01),
    24,
    920,
  );

  const metrics = useMemo(() => {
    const today = attendance.filter((item) => item.type === "Masuk");
    return {
      present: today.filter((item) => item.status !== "Ditolak").length,
      late: today.filter((item) => item.status === "Terlambat").length,
      rejected: today.filter((item) => item.status === "Ditolak").length,
      deduction: today.reduce((sum, item) => sum + item.deduction, 0),
    };
  }, [attendance]);

  const outletSummary = useMemo(() => {
    return outlets.map((outlet) => {
      const outletEmployees = employees.filter(
        (employee) => employee.outletId === outlet.id && employee.status === "Aktif",
      );
      const records = attendance.filter((item) => item.outletId === outlet.id);
      return {
        ...outlet,
        employees: outletEmployees.length,
        late: records.filter((item) => item.status === "Terlambat").length,
        rejected: records.filter((item) => item.status === "Ditolak").length,
      };
    });
  }, [attendance, employees, outlets]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    let isActive = true;

    void fetchAdminMasterFromApi().then((payload) => {
      if (!isActive || !payload) return;

      setEmployees(payload.employees);
      setAdmins(payload.admins);
      setPenalties(payload.penalties);
      setPositions(payload.positions ?? positionsSeed);
      setRegions(payload.regions ?? regionsSeed);
    });

    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    function syncDemoOutlets() {
      setOutlets(storedDemoOutletsForAdmin());
    }

    function handleStorage(event: StorageEvent) {
      if (event.key && event.key !== DEMO_OUTLETS_STORAGE_KEY) return;
      syncDemoOutlets();
    }

    const syncTimer = window.setTimeout(syncDemoOutlets, 0);
    void syncDemoOutletsFromApi().then(syncDemoOutlets);
    window.addEventListener("storage", handleStorage);
    window.addEventListener(DEMO_OUTLETS_CHANGED_EVENT, syncDemoOutlets);
    return () => {
      window.clearTimeout(syncTimer);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(DEMO_OUTLETS_CHANGED_EVENT, syncDemoOutlets);
    };
  }, []);

  useEffect(() => {
    function syncDemoAttendance() {
      setAttendance(
        mergeDemoAttendanceRecords(attendanceSeed, storedDemoRecordsForAdmin()),
      );
    }

    function handleStorage(event: StorageEvent) {
      if (event.key && event.key !== DEMO_ATTENDANCE_STORAGE_KEY) return;
      syncDemoAttendance();
    }

    syncDemoAttendance();
    void syncDemoAttendanceRecordsFromApi().then(syncDemoAttendance);
    window.addEventListener("storage", handleStorage);
    window.addEventListener(DEMO_ATTENDANCE_CHANGED_EVENT, syncDemoAttendance);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(DEMO_ATTENDANCE_CHANGED_EVENT, syncDemoAttendance);
    };
  }, []);

  useEffect(() => {
    const reportState = JSON.stringify({
      employeeDetailId: reportEmployeeDetailId,
      outletId: activeReportOutletId,
      sheet: reportSheet,
    });

    window.localStorage.setItem(ADMIN_REPORT_STATE_STORAGE_KEY, reportState);
    document.cookie = serializeCookie(
      ADMIN_REPORT_STATE_STORAGE_KEY,
      reportState,
      60 * 60 * 24 * 30,
    );
  }, [activeReportOutletId, reportEmployeeDetailId, reportSheet]);

  function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const admin = admins.find(
      (item) =>
        item.email.toLowerCase() === loginEmail.toLowerCase() &&
        item.status === "Aktif",
    );
    if (!admin || loginPassword !== "admin123") {
      setLoginError("Email admin atau password demo tidak cocok.");
      return;
    }
    setLoginError("");
    const sessionPayload = JSON.stringify({
      email: admin.email,
      loggedAt: new Date().toISOString(),
    });
    window.localStorage.setItem(
      ADMIN_SESSION_STORAGE_KEY,
      sessionPayload,
    );
    document.cookie = serializeCookie(
      ADMIN_SESSION_STORAGE_KEY,
      sessionPayload,
      60 * 60 * 24 * 30,
    );
    setIsLoggedIn(true);
  }

  function handleLogout() {
    window.localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
    window.localStorage.removeItem(ADMIN_ACTIVE_TAB_STORAGE_KEY);
    window.localStorage.removeItem(ADMIN_REPORT_STATE_STORAGE_KEY);
    document.cookie = clearCookie(ADMIN_SESSION_STORAGE_KEY);
    document.cookie = clearCookie(ADMIN_ACTIVE_TAB_STORAGE_KEY);
    document.cookie = clearCookie(ADMIN_REPORT_STATE_STORAGE_KEY);
    setIsLoggedIn(false);
    setActiveTab("dashboard");
    setReportSheet("employee");
    setReportEmployeeDetailId(null);
    setReportOutletId("outlet-1");
  }

  function handleAdminTabChange(tab: AdminTabId) {
    window.localStorage.setItem(ADMIN_ACTIVE_TAB_STORAGE_KEY, tab);
    document.cookie = serializeCookie(
      ADMIN_ACTIVE_TAB_STORAGE_KEY,
      tab,
      60 * 60 * 24 * 30,
    );
    setActiveTab(tab);
  }

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: 720, height: 720 },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraReady(true);
      setScanNote("Kamera aktif. Lanjutkan liveness: kedip, toleh, dan senyum.");
    } catch {
      setScanNote("Kamera tidak dapat diakses. Izinkan akses kamera di browser.");
    }
  }

  function verifyFace() {
    const passed = cameraReady && Object.values(liveness).every(Boolean);
    setFaceVerified(passed);
    setScanNote(
      passed
        ? "Wajah dan liveness valid untuk demo. Produksi harus memakai face embedding dan anti-photo/video spoofing."
        : "Lengkapi semua instruksi liveness sebelum absen.",
    );
  }

  function simulateAtOutlet() {
    if (!selectedOutlet) return;
    const coordinates = outletCoordinates(selectedOutlet);
    assessLocation({
      latitude: coordinates.latitude + 0.00018,
      longitude: coordinates.longitude + 0.00012,
      accuracy: 18,
      timestamp: 1,
    });
  }

  function getLocation() {
    if (!navigator.geolocation) {
      setScanNote("Geolocation tidak tersedia di browser ini.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        assessLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
        }),
      () => setScanNote("Lokasi gagal diambil. Pastikan izin lokasi aktif."),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  }

  function assessLocation(position: {
    latitude: number;
    longitude: number;
    accuracy: number;
    timestamp: number;
  }) {
    if (!selectedOutlet) return;
    const coordinates = outletCoordinates(selectedOutlet);
    const distance = distanceMeters(
      position.latitude,
      position.longitude,
      coordinates.latitude,
      coordinates.longitude,
    );
    const signals: string[] = [];
    if (distance <= selectedOutlet.radius) signals.push("Koordinat dalam radius outlet");
    if (position.accuracy <= 80) signals.push("Akurasi GPS memadai");
    if (position.timestamp > 0) signals.push("Timestamp lokasi tersedia");
    if (Intl.DateTimeFormat().resolvedOptions().timeZone === selectedOutlet.timezone) {
      signals.push("Timezone perangkat sesuai outlet");
    }
    const score = signals.length * 25;
    const status =
      distance > selectedOutlet.radius || position.accuracy > 150
        ? "blocked"
        : score < 75
          ? "warning"
          : "valid";
    setLocationCheck({
      latitude: position.latitude,
      longitude: position.longitude,
      accuracy: position.accuracy,
      distance,
      status,
      label:
        status === "valid"
          ? "Valid"
          : status === "warning"
            ? "Perlu review"
            : "Ditolak",
      signals,
    });
    setScanNote(
      status === "valid"
        ? "Lokasi valid dan siap dipakai untuk absensi."
        : "Lokasi belum aman. Sistem produksi perlu blokir jika GPS palsu, akurasi buruk, atau di luar radius.",
    );
  }

  function submitAttendance() {
    if (!selectedEmployee || !selectedOutlet) return;
    const submittedDate = new Date();
    const submittedWorkDate = dateKey(submittedDate.toISOString());
    const dayCheckIn = attendance
      .filter(
        (record) =>
          record.employeeId === selectedEmployee.id &&
          record.type === "Masuk" &&
          dateKey(record.time) === submittedWorkDate,
      )
      .sort(
        (first, second) =>
          new Date(first.time).getTime() - new Date(second.time).getTime(),
      )[0];
    const detectedShiftKey =
      attendanceType === "Masuk"
        ? detectShiftKeyByAttendanceTime(selectedOutlet, submittedDate) ??
          selectedEmployee.shiftKey
        : dayCheckIn?.shiftKey ??
          detectShiftKeyByAttendanceTime(selectedOutlet, submittedDate) ??
          selectedEmployee.shiftKey;
    const detectedShift = selectedOutlet.shifts[detectedShiftKey];
    const lateMinutes =
      attendanceType === "Masuk" ? getLateMinutes(submittedDate, detectedShift) : 0;
    const deduction = attendanceType === "Masuk" ? getPenalty(lateMinutes, penalties) : 0;
    const blocked =
      !faceVerified ||
      selectedEmployee.faceEnrollment !== "Terdaftar" ||
      locationCheck?.status === "blocked" ||
      !locationCheck;
    const status: AttendanceStatus = blocked
      ? "Ditolak"
      : lateMinutes > 10
        ? "Terlambat"
        : "Tepat waktu";

    setAttendance((items) => [
      {
        id: nextId("att"),
        employeeId: selectedEmployee.id,
        outletId: selectedOutlet.id,
        shiftKey: detectedShiftKey,
        type: attendanceType,
        time: submittedDate.toISOString(),
        lateMinutes,
        deduction: status === "Ditolak" ? 0 : deduction,
        status,
        faceStatus:
          selectedEmployee.faceEnrollment === "Terdaftar" && faceVerified
            ? "Liveness valid"
            : "Wajah ditolak",
        locationStatus: locationCheck?.label ?? "Belum dicek",
        antiSpoofScore:
          (faceVerified ? 35 : 0) +
          (locationCheck?.signals.length ?? 0) * 15 +
          (selectedEmployee.faceEnrollment === "Terdaftar" ? 20 : 0),
      },
      ...items,
    ]);
    setScanNote(
      status === "Ditolak"
        ? "Absensi ditolak karena validasi wajah/lokasi belum memenuhi aturan."
        : "Absensi berhasil direkam.",
    );
  }

  function saveEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedEmployeeDraft = {
      ...employeeDraft,
      code:
        employeeDraft.code.trim().replace(/\D/g, "").slice(0, 4) ||
        nextEmployeeCode(employees),
      position:
        employeeDraft.position.trim() ||
        activePositions[0]?.name ||
        positionsSeed[0].name,
    };
    const nextEmployees = editingEmployee
      ? employees.map((item) =>
          item.id === editingEmployee
            ? { ...normalizedEmployeeDraft, id: editingEmployee }
            : item,
        )
      : [{ ...normalizedEmployeeDraft, id: nextId("emp") }, ...employees];

    setEmployees(nextEmployees);
    void pushAdminMasterToApi({ employees: nextEmployees });

    if (editingEmployee) {
      setEditingEmployee(null);
    }
    setEmployeeDraft(emptyEmployee);
    setCrudModal(null);
  }

  function savePosition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const oldPositionName =
      editingPosition ? positions.find((item) => item.id === editingPosition)?.name : null;
    const normalizedPositionDraft = {
      ...positionDraft,
      name: positionDraft.name.trim(),
    };
    const nextPositions = editingPosition
      ? positions.map((item) =>
          item.id === editingPosition
            ? { ...normalizedPositionDraft, id: editingPosition }
            : item,
        )
      : [{ ...normalizedPositionDraft, id: nextId("position") }, ...positions];
    const nextEmployees =
      oldPositionName && oldPositionName !== normalizedPositionDraft.name
        ? employees.map((employee) =>
            employee.position === oldPositionName
              ? { ...employee, position: normalizedPositionDraft.name }
              : employee,
          )
        : employees;

    setPositions(nextPositions);
    if (nextEmployees !== employees) setEmployees(nextEmployees);
    void pushAdminMasterToApi({
      employees: nextEmployees !== employees ? nextEmployees : undefined,
      positions: nextPositions,
    });

    if (editingPosition) {
      setEditingPosition(null);
    }
    setPositionDraft(emptyPosition);
    setCrudModal(null);
  }

  function saveAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextAdmins = editingAdmin
      ? admins.map((item) =>
          item.id === editingAdmin ? { ...adminDraft, id: editingAdmin } : item,
        )
      : [{ ...adminDraft, id: nextId("adm") }, ...admins];

    setAdmins(nextAdmins);
    void pushAdminMasterToApi({ admins: nextAdmins });

    if (editingAdmin) {
      setEditingAdmin(null);
    }
    setAdminDraft(emptyAdmin);
    setCrudModal(null);
  }

  function saveOutlet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editingOutlet) {
      const nextOutlets = outlets.map((item) =>
        item.id === editingOutlet ? { ...outletDraft, id: editingOutlet } : item,
      );
      setOutlets(nextOutlets);
      persistDemoOutlets(nextOutlets);
      setEditingOutlet(null);
    } else {
      const nextOutlets = [{ ...outletDraft, id: nextId("outlet") }, ...outlets];
      setOutlets(nextOutlets);
      persistDemoOutlets(nextOutlets);
    }
    setOutletDraft(emptyOutlet);
    setCrudModal(null);
  }

  function saveRegion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedRegionDraft = {
      ...regionDraft,
      code: regionDraft.code.trim() || nextRegionCode(regions),
      dailyBaseSalary: Number(regionDraft.dailyBaseSalary) || 0,
      name: regionDraft.name.trim(),
    };
    const nextRegions = editingRegion
      ? regions.map((item) =>
          item.id === editingRegion
            ? { ...normalizedRegionDraft, id: editingRegion }
            : item,
        )
      : [{ ...normalizedRegionDraft, id: nextId("region") }, ...regions];

    setRegions(nextRegions);
    void pushAdminMasterToApi({ regions: nextRegions });

    if (editingRegion) {
      setEditingRegion(null);
    }
    setRegionDraft(emptyRegion);
    setCrudModal(null);
  }

  function savePenalty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextPenalties = editingPenalty
      ? penalties.map((item) =>
          item.id === editingPenalty ? { ...penaltyDraft, id: editingPenalty } : item,
        )
      : [{ ...penaltyDraft, id: nextId("pen") }, ...penalties];

    setPenalties(nextPenalties);
    void pushAdminMasterToApi({ penalties: nextPenalties });

    if (editingPenalty) {
      setEditingPenalty(null);
    }
    setPenaltyDraft(emptyPenalty);
    setCrudModal(null);
  }

  function openAttendanceEditModal(employeeId: string, workDate: string) {
    const employee = employees.find((item) => item.id === employeeId);
    const dayRecords = attendance
      .filter(
        (record) =>
          record.employeeId === employeeId && dateKey(record.time) === workDate,
      )
      .sort(
        (first, second) =>
          new Date(first.time).getTime() - new Date(second.time).getTime(),
      );
    const inRecord = dayRecords.find((record) => record.type === "Masuk");
    const outRecord = [...dayRecords]
      .reverse()
      .find((record) => record.type === "Pulang");
    const baseRecord = inRecord ?? outRecord;

    setAttendanceEditDraft({
      employeeId,
      workDate,
      outletId: baseRecord?.outletId ?? employee?.outletId ?? outlets[0]?.id ?? "outlet-1",
      shiftKey: baseRecord?.shiftKey ?? employee?.shiftKey ?? "shift1",
      checkIn: clockInputValue(inRecord?.time),
      checkOut: clockInputValue(outRecord?.time),
      status: baseRecord?.status ?? "Tepat waktu",
      lateMinutes: inRecord?.lateMinutes ?? 0,
    });
    setCrudModal({ type: "attendance", mode: "edit" });
  }

  function saveAttendanceEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!attendanceEditDraft.employeeId || !attendanceEditDraft.workDate) return;

    const dayRecords = attendance.filter(
      (record) =>
        record.employeeId === attendanceEditDraft.employeeId &&
        dateKey(record.time) === attendanceEditDraft.workDate,
    );
    const existingInRecord = dayRecords.find((record) => record.type === "Masuk");
    const existingOutRecord = [...dayRecords]
      .reverse()
      .find((record) => record.type === "Pulang");
    const editedOutlet = outlets.find((outlet) => outlet.id === attendanceEditDraft.outletId);
    const hasCheckIn = attendanceEditDraft.checkIn.trim().length > 0;
    const hasCheckOut = attendanceEditDraft.checkOut.trim().length > 0;
    const editedCheckInDate = hasCheckIn
      ? new Date(
          `${attendanceEditDraft.workDate}T${attendanceEditDraft.checkIn}:00+07:00`,
        )
      : null;
    const detectedShiftKey =
      editedOutlet && editedCheckInDate
        ? detectShiftKeyByAttendanceTime(editedOutlet, editedCheckInDate) ??
          attendanceEditDraft.shiftKey
        : attendanceEditDraft.shiftKey;
    const editedShift = editedOutlet?.shifts[detectedShiftKey];
    const normalizedLateMinutes = hasCheckIn && editedShift
      ? Math.max(0, minutesFromTime(attendanceEditDraft.checkIn) - minutesFromTime(editedShift.start))
      : 0;
    const computedStatus: AttendanceStatus =
      (hasCheckIn || hasCheckOut) &&
      (existingInRecord?.status === "Ditolak" || existingOutRecord?.status === "Ditolak")
        ? "Ditolak"
        : normalizedLateMinutes > 10
          ? "Terlambat"
          : "Tepat waktu";
    const deduction =
      computedStatus === "Ditolak" ? 0 : getPenalty(normalizedLateMinutes, penalties);

    const editedRecords: AttendanceRecord[] = [];

    if (hasCheckIn) {
      editedRecords.push({
        ...(existingInRecord ?? {}),
        antiSpoofScore: existingInRecord?.antiSpoofScore ?? 100,
        deduction,
        employeeId: attendanceEditDraft.employeeId,
        faceStatus: existingInRecord?.faceStatus ?? "Diubah admin",
        id:
          existingInRecord?.id ??
          `att-edit-${attendanceEditDraft.employeeId}-masuk-${attendanceEditDraft.workDate}`,
        lateMinutes: normalizedLateMinutes,
        locationStatus: existingInRecord?.locationStatus ?? "Diubah admin",
        outletId: attendanceEditDraft.outletId,
        shiftKey: detectedShiftKey,
        status: computedStatus,
        time: localDateTimeIso(attendanceEditDraft.workDate, attendanceEditDraft.checkIn),
        type: "Masuk",
      });
    }

    if (hasCheckOut) {
      editedRecords.push({
        ...(existingOutRecord ?? {}),
        antiSpoofScore: existingOutRecord?.antiSpoofScore ?? 100,
        deduction: 0,
        employeeId: attendanceEditDraft.employeeId,
        faceStatus: existingOutRecord?.faceStatus ?? "Diubah admin",
        id:
          existingOutRecord?.id ??
          `att-edit-${attendanceEditDraft.employeeId}-pulang-${attendanceEditDraft.workDate}`,
        lateMinutes: 0,
        locationStatus: existingOutRecord?.locationStatus ?? "Diubah admin",
        outletId: attendanceEditDraft.outletId,
        shiftKey: detectedShiftKey,
        status: computedStatus,
        time: localDateTimeIso(attendanceEditDraft.workDate, attendanceEditDraft.checkOut),
        type: "Pulang",
      });
    }

    const replacingTypes = new Set<AttendanceRecord["type"]>(["Masuk", "Pulang"]);
    const replacedRecords = attendance.filter(
      (record) =>
        record.employeeId === attendanceEditDraft.employeeId &&
        dateKey(record.time) === attendanceEditDraft.workDate &&
        replacingTypes.has(record.type),
    );
    const nextAttendance = [
      ...editedRecords,
      ...attendance.filter(
        (record) =>
          !(
            record.employeeId === attendanceEditDraft.employeeId &&
            dateKey(record.time) === attendanceEditDraft.workDate &&
            replacingTypes.has(record.type)
          ),
      ),
    ];
    const editedRecordIds = new Set(editedRecords.map((record) => record.id));
    const deletedRecords = replacedRecords
      .filter((record) => !editedRecordIds.has(record.id))
      .map((record) => ({ ...record, deleted: true }));

    setAttendance(nextAttendance);
    writeDemoAttendanceRecords([...nextAttendance, ...deletedRecords]);
    setAttendanceEditDraft(emptyAttendanceEditDraft);
    setCrudModal(null);
  }

  function closeCrudModal() {
    setCrudModal(null);
    setOutletLocationNote("");
    setEditingEmployee(null);
    setEditingAdmin(null);
    setEditingOutlet(null);
    setEditingRegion(null);
    setEditingPosition(null);
    setEditingPenalty(null);
    setEmployeeDraft(emptyEmployee);
    setAdminDraft(emptyAdmin);
    setOutletDraft(emptyOutlet);
    setRegionDraft(emptyRegion);
    setPositionDraft(emptyPosition);
    setPenaltyDraft(emptyPenalty);
    setAttendanceEditDraft(emptyAttendanceEditDraft);
  }

  function openEmployeeModal(employee?: Employee) {
    if (employee) {
      setEditingEmployee(employee.id);
      setEmployeeDraft(employee);
      setCrudModal({ type: "employee", mode: "edit" });
      return;
    }
    setEditingEmployee(null);
    setEmployeeDraft({
      ...emptyEmployee,
      code: nextEmployeeCode(employees),
      outletId: activeOutlets[0]?.id ?? emptyEmployee.outletId,
      position: activePositions[0]?.name ?? positionsSeed[0].name,
    });
    setCrudModal({ type: "employee", mode: "create" });
  }

  function openOutletModal(outlet?: Outlet) {
    setOutletLocationNote("");
    if (outlet) {
      setEditingOutlet(outlet.id);
      setOutletDraft(outlet);
      setCrudModal({ type: "outlet", mode: "edit" });
      return;
    }
    setEditingOutlet(null);
    setOutletDraft(emptyOutlet);
    setCrudModal({ type: "outlet", mode: "create" });
  }

  function openRegionModal(region?: Region) {
    if (region) {
      setEditingRegion(region.id);
      setRegionDraft(region);
      setCrudModal({ type: "region", mode: "edit" });
      return;
    }
    setEditingRegion(null);
    setRegionDraft({ ...emptyRegion, code: nextRegionCode(regions) });
    setCrudModal({ type: "region", mode: "create" });
  }

  function openPositionModal(position?: Position) {
    if (position) {
      setEditingPosition(position.id);
      setPositionDraft(position);
      setCrudModal({ type: "position", mode: "edit" });
      return;
    }
    setEditingPosition(null);
    setPositionDraft(emptyPosition);
    setCrudModal({ type: "position", mode: "create" });
  }

  function useDeviceLocationForOutlet() {
    if (!navigator.geolocation) {
      setOutletLocationNote("GPS tidak tersedia di browser ini.");
      return;
    }

    setOutletLocationNote("Mengambil lokasi perangkat...");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = position.coords.latitude.toFixed(6);
        const longitude = position.coords.longitude.toFixed(6);
        setOutletDraft((draft) => ({
          ...draft,
          latitude,
          longitude,
        }));
        setOutletLocationNote(
          `Titik outlet diisi dari GPS perangkat: ${latitude}, ${longitude}. Klik Simpan perubahan.`,
        );
      },
      () => {
        setOutletLocationNote("Gagal mengambil lokasi. Pastikan izin lokasi aktif.");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  }

  function openAdminModal(admin?: Admin) {
    if (admin) {
      setEditingAdmin(admin.id);
      setAdminDraft(admin);
      setCrudModal({ type: "admin", mode: "edit" });
      return;
    }
    setEditingAdmin(null);
    setAdminDraft(emptyAdmin);
    setCrudModal({ type: "admin", mode: "create" });
  }

  function openPenaltyModal(rule?: PenaltyRule) {
    if (rule) {
      setEditingPenalty(rule.id);
      setPenaltyDraft(rule);
      setCrudModal({ type: "penalty", mode: "edit" });
      return;
    }
    setEditingPenalty(null);
    setPenaltyDraft(emptyPenalty);
    setCrudModal({ type: "penalty", mode: "create" });
  }

  function confirmDelete() {
    if (!crudModal || crudModal.type !== "delete") return;
    if (crudModal.entity === "employee") {
      const nextEmployees = employees.map((item) =>
        item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
      );
      setEmployees(nextEmployees);
      void pushAdminMasterToApi({ employees: nextEmployees });
    }
    if (crudModal.entity === "outlet") {
      const nextOutlets = outlets.map((item) =>
        item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
      );
      const nextActiveOutletId =
        nextOutlets.find((item) => item.status === "Aktif")?.id ?? "outlet-1";
      setOutlets(nextOutlets);
      if (reportOutletId === crudModal.id) setReportOutletId(nextActiveOutletId);
      persistDemoOutlets(nextOutlets);
    }
    if (crudModal.entity === "region") {
      const nextRegions = regions.map((item) =>
        item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
      );
      const fallbackRegionId =
        nextRegions.find((region) => region.status === "Aktif")?.id ??
        regions.find((region) => region.id !== crudModal.id)?.id ??
        "region-1";
      const nextOutlets = outlets.map((outlet) =>
        outlet.regionId === crudModal.id
          ? { ...outlet, regionId: fallbackRegionId }
          : outlet,
      );
      setRegions(nextRegions);
      setOutlets(nextOutlets);
      void pushAdminMasterToApi({ regions: nextRegions });
      persistDemoOutlets(nextOutlets);
    }
    if (crudModal.entity === "position") {
      const nextPositions = positions.map((item) =>
        item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
      );
      setPositions(nextPositions);
      void pushAdminMasterToApi({ positions: nextPositions });
    }
    if (crudModal.entity === "admin") {
      const nextAdmins = admins.map((item) =>
        item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
      );
      setAdmins(nextAdmins);
      void pushAdminMasterToApi({ admins: nextAdmins });
    }
    if (crudModal.entity === "penalty") {
      const nextPenalties = penalties.filter((item) => item.id !== crudModal.id);
      setPenalties(nextPenalties);
      void pushAdminMasterToApi({ penalties: nextPenalties });
    }
    setCrudModal(null);
  }

  if (!isLoggedIn) {
    return (
      <main className="login-shell">
        <section className="login-panel" aria-label="Login admin">
          <div>
            <p className="eyebrow">Attendance Control</p>
            <h1>Login admin absensi</h1>
            <p className="muted">
              Masuk sebagai admin untuk memonitor absensi, mengelola outlet,
              karyawan, shift, dan aturan potongan telat.
            </p>
          </div>
          <form className="login-form" onSubmit={handleLogin}>
            <label>
              Email admin
              <input
                value={loginEmail}
                onChange={(event) => setLoginEmail(event.target.value)}
                type="email"
              />
            </label>
            <label>
              Password
              <input
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                type="password"
              />
            </label>
            {loginError ? <p className="form-error">{loginError}</p> : null}
            <button className="primary-button" type="submit">
              Masuk dashboard
            </button>
            <p className="hint">Demo: admin@attendance.local / admin123</p>
          </form>
        </section>
        <aside className="login-aside" aria-label="Ringkasan keamanan">
          <h2>Guardrail absensi</h2>
          <p>
            Verifikasi harus menggabungkan wajah hidup, enrollment karyawan,
            radius outlet, akurasi GPS, timestamp segar, dan audit trail.
          </p>
          <div className="security-stack">
            <span>Liveness</span>
            <span>Face match</span>
            <span>GPS radius</span>
            <span>Anti spoof</span>
          </div>
        </aside>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-logo">AC</span>
          <div>
            <p className="eyebrow">Attendance Control</p>
            <h1>Admin Console</h1>
          </div>
        </div>
        <nav aria-label="Navigasi admin">
          {ADMIN_NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.title}>
              <p>{group.title}</p>
              <div className="nav-stack">
                {group.items.map(([id, label]) => (
                  <button
                    className={activeTab === id ? "nav-item active" : "nav-item"}
                    key={id}
                    onClick={() => handleAdminTabChange(id)}
                    type="button"
                  >
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button className="ghost-button" onClick={handleLogout} type="button">
            Keluar
          </button>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="topbar-title">
            <span className="date-chip">24 Juli 2026</span>
            <div>
              <p>Admin Control Panel</p>
              <h2>{tabTitle(activeTab)}</h2>
            </div>
          </div>
          <div className="admin-pill">
            <span className="admin-avatar">SA</span>
            <div>
              <small>Super Admin</small>
              <strong>Semua outlet</strong>
            </div>
          </div>
        </header>

        {activeTab === "dashboard" ? (
          <Dashboard
            attendance={attendance}
            employees={employees}
            metrics={metrics}
            outlets={outletSummary}
          />
        ) : null}

        {activeTab === "laporan" ? (
          <AttendanceReport
            activeOutlets={activeOutlets}
            attendance={attendance}
            employees={employees}
            onEditAttendanceDay={openAttendanceEditModal}
            outlets={outlets}
            regions={regions}
            reportEmployeeDetailId={reportEmployeeDetailId}
            reportOutletId={activeReportOutletId}
            reportSheet={reportSheet}
            setReportEmployeeDetailId={setReportEmployeeDetailId}
            setReportOutletId={setReportOutletId}
            setReportSheet={setReportSheet}
          />
        ) : null}

        {activeTab === "absensi" ? (
          <section className="content-grid two">
            <div className="panel">
              <div className="section-title">
                <div>
                  <p className="eyebrow">Check-in online</p>
                  <h3>Verifikasi wajah dan lokasi</h3>
                </div>
                <span className={`badge ${faceVerified ? "good" : "warn"}`}>
                  {faceVerified ? "Face valid" : "Face pending"}
                </span>
              </div>
              <div className="form-grid">
                <label>
                  Karyawan
                  <select
                    value={selectedEmployeeId}
                    onChange={(event) => {
                      setSelectedEmployeeId(event.target.value);
                      setFaceVerified(false);
                      setLocationCheck(null);
                    }}
                  >
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.code} - {employee.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Tipe absensi
                  <select
                    value={attendanceType}
                    onChange={(event) =>
                      setAttendanceType(event.target.value as "Masuk" | "Pulang")
                    }
                  >
                    <option>Masuk</option>
                    <option>Pulang</option>
                  </select>
                </label>
              </div>
              {selectedEmployee && selectedOutlet && selectedShift ? (
                <div className="employee-context">
                  <span>{selectedOutlet.name}</span>
                  <span>
                    {autoDetectedShiftKey
                      ? `Terdeteksi ${autoDetectedShiftKey === "shift1" ? "Shift 1" : "Shift 2"}`
                      : "Deteksi shift otomatis"}
                    : {selectedShift.start}-{selectedShift.end}
                  </span>
                  <span>Enrollment wajah: {selectedEmployee.faceEnrollment}</span>
                </div>
              ) : null}
              <div className="camera-box">
                <video ref={videoRef} autoPlay muted playsInline />
                {!cameraReady ? <span>Kamera belum aktif</span> : null}
              </div>
              <div className="button-row">
                <button className="secondary-button" onClick={startCamera} type="button">
                  Nyalakan kamera
                </button>
                {(["blink", "turn", "smile"] as const).map((key) => (
                  <button
                    className={liveness[key] ? "toggle active" : "toggle"}
                    key={key}
                    onClick={() =>
                      setLiveness((value) => ({ ...value, [key]: !value[key] }))
                    }
                    type="button"
                  >
                    {key === "blink" ? "Kedip" : key === "turn" ? "Toleh" : "Senyum"}
                  </button>
                ))}
                <button className="secondary-button" onClick={verifyFace} type="button">
                  Validasi wajah
                </button>
              </div>
              <div className="button-row">
                <button className="secondary-button" onClick={getLocation} type="button">
                  Ambil lokasi asli
                </button>
                <button className="ghost-button" onClick={simulateAtOutlet} type="button">
                  Simulasi di outlet
                </button>
              </div>
              {locationCheck ? (
                <div className={`location-result ${locationCheck.status}`}>
                  <strong>{locationCheck.label}</strong>
                  <span>
                    Jarak {Math.round(locationCheck.distance)} m, akurasi{" "}
                    {Math.round(locationCheck.accuracy)} m
                  </span>
                  <small>{locationCheck.signals.join(" | ")}</small>
                </div>
              ) : null}
              <p className="hint">{scanNote}</p>
              <button className="primary-button full" onClick={submitAttendance} type="button">
                Simpan absensi
              </button>
            </div>
            <AttendanceTable
              attendance={attendance}
              employees={employees}
              outlets={outlets}
              title="Log absensi terbaru"
            />
          </section>
        ) : null}

        {activeTab === "karyawan" ? (
          <section className="content-grid">
            <DataPanel
              actions={
                <button className="secondary-button" onClick={() => openEmployeeModal()} type="button">
                  Tambah karyawan
                </button>
              }
              title="Daftar karyawan"
            >
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Karyawan</th>
                      <th>Outlet</th>
                      <th>Shift Absensi</th>
                      <th>Status</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {employees.map((employee) => {
                      const outlet = outlets.find((item) => item.id === employee.outletId);
                      return (
                        <tr key={employee.id}>
                          <td>
                            <strong>{employee.name}</strong>
                            <small>
                              Kode {employee.code} | Lahir {employee.birthDate} |{" "}
                              {employee.position}
                            </small>
                          </td>
                          <td>{outlet?.name}</td>
                          <td>Otomatis dari jam absen</td>
                          <td>
                            <span className={`badge ${statusTone(employee.status)}`}>
                              {employee.status}
                            </span>
                          </td>
                          <td>
                            <ActionButtons
                              onEdit={() => openEmployeeModal(employee)}
                              onDelete={() =>
                                setCrudModal({
                                  type: "delete",
                                  entity: "employee",
                                  id: employee.id,
                                  label: employee.name,
                                })
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </DataPanel>
          </section>
        ) : null}

        {activeTab === "wilayah" ? (
          <section className="content-grid">
            <DataPanel
              actions={
                <button className="secondary-button" onClick={() => openRegionModal()} type="button">
                  Tambah wilayah
                </button>
              }
              title="Master wilayah"
            >
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Wilayah</th>
                      <th>Kode</th>
                      <th>Gaji harian</th>
                      <th>Outlet</th>
                      <th>Status</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRegions.map((region) => {
                      const outletCount = outlets.filter(
                        (outlet) => outlet.regionId === region.id,
                      ).length;
                      return (
                        <tr key={region.id}>
                          <td>
                            <strong>{region.name}</strong>
                            <small>Area operasional outlet</small>
                          </td>
                          <td>{region.code}</td>
                          <td>{currency(region.dailyBaseSalary)}</td>
                          <td>{outletCount} outlet</td>
                          <td>
                            <span className={`badge ${statusTone(region.status)}`}>
                              {region.status}
                            </span>
                          </td>
                          <td>
                            <ActionButtons
                              deleteLabel="Hapus"
                              onEdit={() => openRegionModal(region)}
                              onDelete={() =>
                                setCrudModal({
                                  type: "delete",
                                  entity: "region",
                                  id: region.id,
                                  label: region.name,
                                })
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </DataPanel>
          </section>
        ) : null}

        {activeTab === "posisi" ? (
          <section className="content-grid">
            <DataPanel
              actions={
                <button className="secondary-button" onClick={() => openPositionModal()} type="button">
                  Tambah posisi
                </button>
              }
              title="Master posisi"
            >
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Posisi</th>
                      <th>Karyawan</th>
                      <th>Status</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activePositions.map((position) => {
                      const employeeCount = employees.filter(
                        (employee) => employee.position === position.name,
                      ).length;
                      return (
                        <tr key={position.id}>
                          <td>
                            <strong>{position.name}</strong>
                            <small>Dipakai sebagai pilihan posisi karyawan</small>
                          </td>
                          <td>{employeeCount} karyawan</td>
                          <td>
                            <span className={`badge ${statusTone(position.status)}`}>
                              {position.status}
                            </span>
                          </td>
                          <td>
                            <ActionButtons
                              deleteLabel="Hapus"
                              onEdit={() => openPositionModal(position)}
                              onDelete={() =>
                                setCrudModal({
                                  type: "delete",
                                  entity: "position",
                                  id: position.id,
                                  label: position.name,
                                })
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </DataPanel>
          </section>
        ) : null}

        {activeTab === "outlet" ? (
          <section className="content-grid">
            <DataPanel
              actions={
                <button className="secondary-button" onClick={() => openOutletModal()} type="button">
                  Tambah outlet
                </button>
              }
              title="Outlet dan jam kerja"
            >
              <div className="outlet-list">
                {activeOutlets.map((outlet) => (
                  <article className="outlet-row" key={outlet.id}>
                    <div>
                      <strong>{outlet.name}</strong>
                      <span className={`badge ${statusTone(outlet.status)}`}>
                        {outlet.status}
                      </span>
                      <span>{outlet.address}</span>
                      <span>
                        Wilayah:{" "}
                        {regions.find((region) => region.id === outlet.regionId)?.name ??
                          "Belum dipilih"}
                      </span>
                      <small>
                        Radius {outlet.radius} m | {outlet.latitude}, {outlet.longitude}
                      </small>
                    </div>
                    <div className="shift-stack">
                      <span>
                        Shift 1 {outlet.shifts.shift1.start}-{outlet.shifts.shift1.end}
                      </span>
                      <span>
                        Shift 2 {outlet.shifts.shift2.start}-{outlet.shifts.shift2.end}
                      </span>
                    </div>
                    <ActionButtons
                      deleteLabel="Hapus"
                      onEdit={() => openOutletModal(outlet)}
                      onDelete={() =>
                        setCrudModal({
                          type: "delete",
                          entity: "outlet",
                          id: outlet.id,
                          label: outlet.name,
                        })
                      }
                    />
                  </article>
                ))}
              </div>
            </DataPanel>
          </section>
        ) : null}

        {activeTab === "admin" ? (
          <section className="content-grid">
            <DataPanel
              actions={
                <button className="secondary-button" onClick={() => openAdminModal()} type="button">
                  Tambah admin
                </button>
              }
              title="Daftar admin"
            >
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Admin</th>
                      <th>Role</th>
                      <th>Scope</th>
                      <th>Status</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {admins.map((admin) => (
                      <tr key={admin.id}>
                        <td>
                          <strong>{admin.name}</strong>
                          <small>{admin.email}</small>
                        </td>
                        <td>{admin.role}</td>
                        <td>{admin.outletScope}</td>
                        <td>
                          <span className={`badge ${statusTone(admin.status)}`}>
                            {admin.status}
                          </span>
                        </td>
                        <td>
                          <ActionButtons
                            onEdit={() => openAdminModal(admin)}
                            onDelete={() =>
                              setCrudModal({
                                type: "delete",
                                entity: "admin",
                                id: admin.id,
                                label: admin.name,
                              })
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </DataPanel>
          </section>
        ) : null}

        {activeTab === "aturan" ? (
          <section className="content-grid two">
            <DataPanel
              actions={
                <button className="secondary-button" onClick={() => openPenaltyModal()} type="button">
                  Tambah aturan
                </button>
              }
              title="Potongan keterlambatan"
            >
              <div className="penalty-list">
                {penalties.map((rule) => (
                  <div className="penalty-row penalty-row-display" key={rule.id}>
                    <strong>{rule.label}</strong>
                    <span>{rule.fromMinute} menit</span>
                    <span>{rule.toMinute} menit</span>
                    <span>{currency(rule.deduction)}</span>
                    <ActionButtons
                      onEdit={() => openPenaltyModal(rule)}
                      onDelete={() =>
                        setCrudModal({
                          type: "delete",
                          entity: "penalty",
                          id: rule.id,
                          label: rule.label,
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            </DataPanel>
            <div className="panel">
              <div className="section-title">
                <div>
                  <p className="eyebrow">Policy engine</p>
                  <h3>Catatan implementasi produksi</h3>
                </div>
              </div>
              <ul className="plain-list">
                <li>Shift absensi otomatis dibaca dari jam absen masuk terhadap jam shift outlet dengan range 3 jam sebelum dan sesudah.</li>
                <li>Absen pulang mengikuti shift dari record absen masuk pada tanggal yang sama.</li>
                <li>Shift malam perlu work date khusus agar pulang lewat tengah malam tetap satu jadwal.</li>
                <li>Potongan harus tersimpan sebagai snapshot di record absensi, bukan dihitung ulang dari aturan terbaru.</li>
                <li>Lokasi palsu tidak bisa dijamin 100 persen dari web saja; gunakan server validation, device integrity, audit anomali, dan blokir GPS akurasi buruk.</li>
              </ul>
            </div>
          </section>
        ) : null}
      </section>

      {crudModal?.type === "employee" ? (
        <CrudModalShell
          title={crudModal.mode === "edit" ? "Edit karyawan" : "Tambah karyawan"}
          onClose={closeCrudModal}
        >
          <form className="form-grid modal-form" onSubmit={saveEmployee}>
            <label>
              Nama
              <input
                required
                value={employeeDraft.name}
                onChange={(event) =>
                  setEmployeeDraft({ ...employeeDraft, name: event.target.value })
                }
              />
            </label>
            <label>
              Kode login otomatis
              <input
                required
                inputMode="numeric"
                maxLength={4}
                pattern="[0-9]{4}"
                readOnly
                value={employeeDraft.code}
              />
            </label>
            <label>
              Tanggal lahir
              <input
                required
                inputMode="numeric"
                pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}"
                placeholder="dd/mm/yyyy"
                value={employeeDraft.birthDate}
                onChange={(event) =>
                  setEmployeeDraft({
                    ...employeeDraft,
                    birthDate: event.target.value,
                  })
                }
              />
            </label>
            <label>
              Posisi
              <select
                required
                value={employeeDraft.position}
                onChange={(event) =>
                  setEmployeeDraft({ ...employeeDraft, position: event.target.value })
                }
              >
                {activePositions.length === 0 ? (
                  <option value="Karyawan">Karyawan</option>
                ) : null}
                {employeeDraft.position &&
                !activePositions.some(
                  (position) => position.name === employeeDraft.position,
                ) ? (
                  <option value={employeeDraft.position}>
                    {employeeDraft.position}
                  </option>
                ) : null}
                {activePositions.map((position) => (
                  <option key={position.id} value={position.name}>
                    {position.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Outlet
              <select
                value={employeeDraft.outletId}
                onChange={(event) =>
                  setEmployeeDraft({ ...employeeDraft, outletId: event.target.value })
                }
              >
                {activeOutlets.map((outlet) => (
                  <option key={outlet.id} value={outlet.id}>
                    {outlet.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select
                value={employeeDraft.status}
                onChange={(event) =>
                  setEmployeeDraft({
                    ...employeeDraft,
                    status: event.target.value as EmploymentStatus,
                  })
                }
              >
                <option>Aktif</option>
                <option>Cuti</option>
                <option>Nonaktif</option>
              </select>
            </label>
            <label>
              Enrollment wajah
              <select
                value={employeeDraft.faceEnrollment}
                onChange={(event) =>
                  setEmployeeDraft({
                    ...employeeDraft,
                    faceEnrollment: event.target.value as "Terdaftar" | "Belum",
                  })
                }
              >
                <option>Terdaftar</option>
                <option>Belum</option>
              </select>
            </label>
            <div className="button-row span-two">
              <button className="primary-button" type="submit">
                {crudModal.mode === "edit" ? "Simpan perubahan" : "Tambah data"}
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "outlet" ? (
        <CrudModalShell
          title={crudModal.mode === "edit" ? "Edit outlet" : "Tambah outlet"}
          onClose={closeCrudModal}
        >
          <form className="form-grid modal-form" onSubmit={saveOutlet}>
            <label>
              Nama outlet
              <input
                required
                value={outletDraft.name}
                onChange={(event) =>
                  setOutletDraft({ ...outletDraft, name: event.target.value })
                }
              />
            </label>
            <label>
              Alamat
              <input
                required
                value={outletDraft.address}
                onChange={(event) =>
                  setOutletDraft({ ...outletDraft, address: event.target.value })
                }
              />
            </label>
            <label>
              Wilayah
              <select
                value={outletDraft.regionId}
                onChange={(event) =>
                  setOutletDraft({ ...outletDraft, regionId: event.target.value })
                }
              >
                {activeRegions.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Latitude
              <input
                inputMode="decimal"
                placeholder="-6.2088"
                value={outletDraft.latitude}
                onChange={(event) =>
                  setOutletDraft({
                    ...outletDraft,
                    latitude: event.target.value,
                  })
                }
              />
            </label>
            <label>
              Longitude
              <input
                inputMode="decimal"
                placeholder="106.8456"
                value={outletDraft.longitude}
                onChange={(event) =>
                  setOutletDraft({
                    ...outletDraft,
                    longitude: event.target.value,
                  })
                }
              />
            </label>
            <label>
              Radius absensi meter
              <input
                type="number"
                value={outletDraft.radius}
                onChange={(event) =>
                  setOutletDraft({ ...outletDraft, radius: Number(event.target.value) })
                }
              />
            </label>
            <div className="button-row outlet-location-tools">
              <button className="secondary-button" onClick={useDeviceLocationForOutlet} type="button">
                Gunakan lokasi perangkat
              </button>
              {outletLocationNote ? <p className="hint">{outletLocationNote}</p> : null}
            </div>
            <div className="outlet-map-preview span-two">
              <div aria-label="Preview maps radius outlet" className="outlet-map-canvas">
                <div aria-hidden="true" className="map-tile-layer" style={outletMapLayerStyle}>
                  {outletMapTiles.map((tile) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      alt=""
                      className="map-tile"
                      key={tile.key}
                      src={`https://tile.openstreetmap.org/${outletMapZoom}/${tile.x}/${tile.y}.png`}
                      style={{
                        left: `${tile.column * 256}px`,
                        top: `${tile.row * 256}px`,
                      }}
                    />
                  ))}
                </div>
                <span
                  className="map-radius"
                  style={{
                    height: `${outletMapRadiusPixels}px`,
                    width: `${outletMapRadiusPixels}px`,
                  }}
                />
                <span className="map-pin">
                  <span />
                </span>
                <div className="map-zoom-control" aria-label="Kontrol zoom maps outlet">
                  <button
                    aria-label="Zoom in maps outlet"
                    onClick={() => setOutletMapZoom((zoom) => clamp(zoom + 1, 3, 19))}
                    type="button"
                  >
                    +
                  </button>
                  <span>{outletMapZoom}</span>
                  <button
                    aria-label="Zoom out maps outlet"
                    onClick={() => setOutletMapZoom((zoom) => clamp(zoom - 1, 3, 19))}
                    type="button"
                  >
                    −
                  </button>
                </div>
                {!outletDraftCoordinatesValid ? (
                  <span className="map-invalid-note">
                    Isi latitude dan longitude valid untuk menampilkan titik outlet.
                  </span>
                ) : null}
              </div>
            </div>
            <label>
              Shift 1 masuk
              <input
                type="time"
                value={outletDraft.shifts.shift1.start}
                onChange={(event) =>
                  setOutletDraft({
                    ...outletDraft,
                    shifts: {
                      ...outletDraft.shifts,
                      shift1: {
                        ...outletDraft.shifts.shift1,
                        start: event.target.value,
                      },
                    },
                  })
                }
              />
            </label>
            <label>
              Shift 1 pulang
              <input
                type="time"
                value={outletDraft.shifts.shift1.end}
                onChange={(event) =>
                  setOutletDraft({
                    ...outletDraft,
                    shifts: {
                      ...outletDraft.shifts,
                      shift1: {
                        ...outletDraft.shifts.shift1,
                        end: event.target.value,
                      },
                    },
                  })
                }
              />
            </label>
            <label>
              Shift 2 masuk
              <input
                type="time"
                value={outletDraft.shifts.shift2.start}
                onChange={(event) =>
                  setOutletDraft({
                    ...outletDraft,
                    shifts: {
                      ...outletDraft.shifts,
                      shift2: {
                        ...outletDraft.shifts.shift2,
                        start: event.target.value,
                      },
                    },
                  })
                }
              />
            </label>
            <label>
              Shift 2 pulang
              <input
                type="time"
                value={outletDraft.shifts.shift2.end}
                onChange={(event) =>
                  setOutletDraft({
                    ...outletDraft,
                    shifts: {
                      ...outletDraft.shifts,
                      shift2: {
                        ...outletDraft.shifts.shift2,
                        end: event.target.value,
                      },
                    },
                  })
                }
              />
            </label>
            <div className="button-row span-two">
              <button className="primary-button" type="submit">
                {crudModal.mode === "edit" ? "Simpan perubahan" : "Tambah data"}
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "region" ? (
        <CrudModalShell
          title={crudModal.mode === "edit" ? "Edit wilayah" : "Tambah wilayah"}
          onClose={closeCrudModal}
        >
          <form className="form-grid modal-form" onSubmit={saveRegion}>
            <label>
              Nama wilayah
              <input
                required
                value={regionDraft.name}
                onChange={(event) =>
                  setRegionDraft({ ...regionDraft, name: event.target.value })
                }
              />
            </label>
            <label>
              Kode wilayah otomatis
              <input
                required
                readOnly
                value={regionDraft.code}
              />
            </label>
            <label>
              Gaji pokok harian
              <input
                required
                inputMode="numeric"
                value={rupiahInputValue(regionDraft.dailyBaseSalary)}
                onChange={(event) =>
                  setRegionDraft({
                    ...regionDraft,
                    dailyBaseSalary: parseRupiahInput(event.target.value),
                  })
                }
              />
            </label>
            <label>
              Status
              <select
                value={regionDraft.status}
                onChange={(event) =>
                  setRegionDraft({
                    ...regionDraft,
                    status: event.target.value as "Aktif" | "Nonaktif",
                  })
                }
              >
                <option>Aktif</option>
                <option>Nonaktif</option>
              </select>
            </label>
            <div className="button-row span-two">
              <button className="primary-button" type="submit">
                {crudModal.mode === "edit" ? "Simpan perubahan" : "Tambah data"}
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "position" ? (
        <CrudModalShell
          title={crudModal.mode === "edit" ? "Edit posisi" : "Tambah posisi"}
          onClose={closeCrudModal}
        >
          <form className="form-grid modal-form" onSubmit={savePosition}>
            <label>
              Nama posisi
              <input
                required
                value={positionDraft.name}
                onChange={(event) =>
                  setPositionDraft({ ...positionDraft, name: event.target.value })
                }
              />
            </label>
            <label>
              Status
              <select
                value={positionDraft.status}
                onChange={(event) =>
                  setPositionDraft({
                    ...positionDraft,
                    status: event.target.value as "Aktif" | "Nonaktif",
                  })
                }
              >
                <option>Aktif</option>
                <option>Nonaktif</option>
              </select>
            </label>
            <div className="button-row span-two">
              <button className="primary-button" type="submit">
                {crudModal.mode === "edit" ? "Simpan perubahan" : "Tambah data"}
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "admin" ? (
        <CrudModalShell
          title={crudModal.mode === "edit" ? "Edit admin" : "Tambah admin"}
          onClose={closeCrudModal}
        >
          <form className="form-grid modal-form" onSubmit={saveAdmin}>
            <label>
              Nama
              <input
                required
                value={adminDraft.name}
                onChange={(event) =>
                  setAdminDraft({ ...adminDraft, name: event.target.value })
                }
              />
            </label>
            <label>
              Email
              <input
                required
                type="email"
                value={adminDraft.email}
                onChange={(event) =>
                  setAdminDraft({ ...adminDraft, email: event.target.value })
                }
              />
            </label>
            <label>
              Role
              <select
                value={adminDraft.role}
                onChange={(event) =>
                  setAdminDraft({ ...adminDraft, role: event.target.value as AdminRole })
                }
              >
                <option>Super Admin</option>
                <option>HR Admin</option>
                <option>Outlet Manager</option>
              </select>
            </label>
            <label>
              Scope outlet
              <select
                value={adminDraft.outletScope}
                onChange={(event) =>
                  setAdminDraft({ ...adminDraft, outletScope: event.target.value })
                }
              >
                <option>Semua outlet</option>
                {outlets.map((outlet) => (
                  <option key={outlet.id}>{outlet.name}</option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select
                value={adminDraft.status}
                onChange={(event) =>
                  setAdminDraft({
                    ...adminDraft,
                    status: event.target.value as "Aktif" | "Nonaktif",
                  })
                }
              >
                <option>Aktif</option>
                <option>Nonaktif</option>
              </select>
            </label>
            <div className="button-row span-two">
              <button className="primary-button" type="submit">
                {crudModal.mode === "edit" ? "Simpan perubahan" : "Tambah data"}
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "penalty" ? (
        <CrudModalShell
          title={crudModal.mode === "edit" ? "Edit aturan potongan" : "Tambah aturan potongan"}
          onClose={closeCrudModal}
        >
          <form className="form-grid modal-form" onSubmit={savePenalty}>
            <label>
              Nama aturan
              <input
                required
                value={penaltyDraft.label}
                onChange={(event) =>
                  setPenaltyDraft({ ...penaltyDraft, label: event.target.value })
                }
              />
            </label>
            <label>
              Dari menit
              <input
                required
                type="number"
                value={penaltyDraft.fromMinute}
                onChange={(event) =>
                  setPenaltyDraft({
                    ...penaltyDraft,
                    fromMinute: Number(event.target.value),
                  })
                }
              />
            </label>
            <label>
              Sampai menit
              <input
                required
                type="number"
                value={penaltyDraft.toMinute}
                onChange={(event) =>
                  setPenaltyDraft({
                    ...penaltyDraft,
                    toMinute: Number(event.target.value),
                  })
                }
              />
            </label>
            <label>
              Potongan rupiah
              <input
                required
                inputMode="numeric"
                value={rupiahInputValue(penaltyDraft.deduction)}
                onChange={(event) =>
                  setPenaltyDraft({
                    ...penaltyDraft,
                    deduction: parseRupiahInput(event.target.value),
                  })
                }
              />
            </label>
            <div className="button-row span-two">
              <button className="primary-button" type="submit">
                {crudModal.mode === "edit" ? "Simpan perubahan" : "Tambah data"}
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "attendance" ? (
        <CrudModalShell title="Edit jam absensi" onClose={closeCrudModal}>
          <form className="form-grid modal-form" onSubmit={saveAttendanceEdit}>
            <label>
              Jam masuk
              <input
                type="time"
                value={attendanceEditDraft.checkIn}
                onChange={(event) =>
                  setAttendanceEditDraft({
                    ...attendanceEditDraft,
                    checkIn: event.target.value,
                  })
                }
              />
            </label>
            <label>
              Jam pulang
              <input
                type="time"
                value={attendanceEditDraft.checkOut}
                onChange={(event) =>
                  setAttendanceEditDraft({
                    ...attendanceEditDraft,
                    checkOut: event.target.value,
                  })
                }
              />
            </label>
            <div className="button-row span-two">
              <button className="primary-button" type="submit">
                Simpan absensi
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "delete" ? (
        <CrudModalShell title="Konfirmasi hapus data" onClose={closeCrudModal}>
          <div className="modal-confirm">
            <p>
              Data <strong>{crudModal.label}</strong> akan dihapus dari daftar.
              Histori absensi lama tetap disimpan agar laporan tidak rusak.
            </p>
            <div className="button-row">
              <button className="mini-button danger" onClick={confirmDelete} type="button">
                Hapus
              </button>
              <button className="ghost-button" onClick={closeCrudModal} type="button">
                Batal
              </button>
            </div>
          </div>
        </CrudModalShell>
      ) : null}
    </main>
  );
}

function tabTitle(tab: string) {
  const titles: Record<string, string> = {
    dashboard: "Monitoring absensi",
    laporan: "Laporan absensi",
    absensi: "Absensi wajah dan lokasi",
    karyawan: "Data karyawan",
    wilayah: "Master wilayah",
    posisi: "Master posisi",
    outlet: "Outlet dan dua shift",
    admin: "Data admin",
    aturan: "Aturan potongan telat",
  };
  return titles[tab] ?? "Attendance Control";
}

function Dashboard({
  metrics,
  outlets,
  attendance,
  employees,
}: {
  metrics: { present: number; late: number; rejected: number; deduction: number };
  outlets: Array<Outlet & { employees: number; late: number; rejected: number }>;
  attendance: AttendanceRecord[];
  employees: Employee[];
}) {
  return (
    <section className="dashboard-flow">
      <div className="metric-grid">
        <Metric label="Masuk valid" value={metrics.present.toString()} tone="good" />
        <Metric label="Terlambat" value={metrics.late.toString()} tone="warn" />
        <Metric label="Ditolak" value={metrics.rejected.toString()} tone="danger" />
        <Metric label="Total potongan" value={currency(metrics.deduction)} tone="neutral" />
      </div>
      <section className="content-grid two">
        <DataPanel title="Monitoring per outlet">
          <div className="outlet-monitor">
            {outlets.map((outlet) => (
              <article key={outlet.id}>
                <div>
                  <strong>{outlet.name}</strong>
                  <span>{outlet.employees} karyawan aktif</span>
                </div>
                <div className="monitor-bars">
                  <span style={{ width: `${Math.min(outlet.employees * 18, 100)}%` }} />
                  <span className="warn" style={{ width: `${Math.min(outlet.late * 28, 100)}%` }} />
                  <span
                    className="danger"
                    style={{ width: `${Math.min(outlet.rejected * 28, 100)}%` }}
                  />
                </div>
                <small>
                  Telat {outlet.late} | Ditolak {outlet.rejected} | Radius {outlet.radius} m
                </small>
              </article>
            ))}
          </div>
        </DataPanel>
        <AttendanceTable
          attendance={attendance}
          employees={employees}
          outlets={outlets}
          title="Aktivitas hari ini"
        />
      </section>
    </section>
  );
}

function AttendanceReport({
  activeOutlets,
  attendance,
  employees,
  onEditAttendanceDay,
  outlets,
  regions,
  reportEmployeeDetailId,
  reportOutletId,
  reportSheet,
  setReportEmployeeDetailId,
  setReportOutletId,
  setReportSheet,
}: {
  activeOutlets: Outlet[];
  attendance: AttendanceRecord[];
  employees: Employee[];
  onEditAttendanceDay: (employeeId: string, workDate: string) => void;
  outlets: Outlet[];
  regions: Region[];
  reportEmployeeDetailId: string | null;
  reportOutletId: string;
  reportSheet: AdminReportSheet;
  setReportEmployeeDetailId: (value: string | null) => void;
  setReportOutletId: (value: string) => void;
  setReportSheet: (value: AdminReportSheet) => void;
}) {
  const [selectedSalaryEmployeeId, setSelectedSalaryEmployeeId] =
    useState<string | null>(null);
  const selectedReportEmployee = employees.find(
    (employee) => employee.id === reportEmployeeDetailId,
  );

  const employeeDetailRows = useMemo(() => {
    if (!reportEmployeeDetailId) return [];
    const monthDays = currentMonthDays();
    const groups = new Map<string, AttendanceRecord[]>();

    attendance
      .filter((record) => record.employeeId === reportEmployeeDetailId)
      .forEach((record) => {
        const key = dateKey(record.time);
        groups.set(key, [...(groups.get(key) ?? []), record]);
      });

    return monthDays.map((day) => {
      const records = groups.get(day.key) ?? [];
      if (!records.length) {
        return {
          date: day.label,
          dateKey: day.key,
          earlyLeaveMinutes: null,
          inRecord: undefined,
          inTime: "-",
          lateMinutes: null,
          note: "Belum ada absensi",
          outRecord: undefined,
          outletName: "-",
          outTime: "-",
        };
      }

      const sortedRecords = [...records].sort(
        (first, second) =>
          new Date(first.time).getTime() - new Date(second.time).getTime(),
      );
      const inRecord = sortedRecords.find((record) => record.type === "Masuk");
      const outRecord = [...sortedRecords]
        .reverse()
        .find((record) => record.type === "Pulang");
      const baseRecord = inRecord ?? outRecord ?? sortedRecords[0];
      const outlet = outlets.find((item) => item.id === baseRecord.outletId);
      const shift = outlet?.shifts[baseRecord.shiftKey];
      const shiftStart = shift ? minutesFromTime(shift.start) : 0;
      let shiftEnd = shift ? minutesFromTime(shift.end) : 0;
      let outMinutes = outRecord ? minutesFromIso(outRecord.time) : 0;

      if (shift && shiftEnd <= shiftStart) shiftEnd += 24 * 60;
      if (outRecord && outMinutes < shiftStart) outMinutes += 24 * 60;

      const earlyLeaveMinutes = outRecord
        ? Math.max(0, shiftEnd - outMinutes)
        : null;
      const rejectedRecord = sortedRecords.find(
        (record) => record.status === "Ditolak",
      );
      const lateMinutes = inRecord?.lateMinutes ?? 0;
      const note = rejectedRecord
        ? rejectedRecord.faceStatus
        : !outRecord
          ? "Belum absen pulang"
          : earlyLeaveMinutes && earlyLeaveMinutes > 0
            ? "Pulang cepat"
            : lateMinutes > 0
              ? "Terlambat"
              : "Lengkap";

      return {
        date: day.label,
        dateKey: day.key,
        earlyLeaveMinutes,
        inRecord,
        inTime: clockOnlyLabel(inRecord?.time),
        lateMinutes,
        note,
        outRecord,
        outletName: outlet?.name ?? "-",
        outTime: clockOnlyLabel(outRecord?.time),
      };
    });
  }, [attendance, outlets, reportEmployeeDetailId]);

  const outletRows = useMemo(() => {
    const employeeIds = employees
      .filter((employee) => employee.outletId === reportOutletId)
      .map((employee) => employee.id);
    const groups = new Map<string, AttendanceRecord[]>();

    attendance
      .filter((record) => employeeIds.includes(record.employeeId))
      .forEach((record) => {
        const key = `${record.employeeId}-${dateKey(record.time)}`;
        groups.set(key, [...(groups.get(key) ?? []), record]);
      });

    return Array.from(groups.values())
      .map((records) => {
        const sortedRecords = [...records].sort(
          (first, second) =>
            new Date(first.time).getTime() - new Date(second.time).getTime(),
        );
        const inRecord = sortedRecords.find((record) => record.type === "Masuk");
        const outRecord = [...sortedRecords]
          .reverse()
          .find((record) => record.type === "Pulang");
        const baseRecord = inRecord ?? outRecord ?? sortedRecords[0];
        const employee = employees.find((item) => item.id === baseRecord.employeeId);
        const outlet = outlets.find((item) => item.id === baseRecord.outletId);
        const shift = outlet?.shifts[baseRecord.shiftKey];
        const shiftStart = shift ? minutesFromTime(shift.start) : 0;
        let shiftEnd = shift ? minutesFromTime(shift.end) : 0;
        let outMinutes = outRecord ? minutesFromIso(outRecord.time) : 0;

        if (shift && shiftEnd <= shiftStart) shiftEnd += 24 * 60;
        if (outRecord && outMinutes < shiftStart) outMinutes += 24 * 60;

        const earlyLeaveMinutes = outRecord
          ? Math.max(0, shiftEnd - outMinutes)
          : null;
        const rejectedRecord = sortedRecords.find(
          (record) => record.status === "Ditolak",
        );
        const lateMinutes = inRecord?.lateMinutes ?? 0;
        const note = rejectedRecord
          ? rejectedRecord.faceStatus
          : !outRecord
            ? "Belum absen pulang"
            : earlyLeaveMinutes && earlyLeaveMinutes > 0
              ? "Pulang cepat"
              : lateMinutes > 0
                ? "Terlambat"
                : "Lengkap";

        return {
          date: dateOnlyLabel(baseRecord.time),
          dateSort: dateKey(baseRecord.time),
          employeeName: employee?.name ?? "-",
          inRecord,
          inTime: clockOnlyLabel(inRecord?.time),
          lateMinutes,
          note,
          outRecord,
          outTime: clockOnlyLabel(outRecord?.time),
          earlyLeaveMinutes,
        };
      })
      .sort((first, second) => second.dateSort.localeCompare(first.dateSort));
  }, [attendance, employees, outlets, reportOutletId]);

  const salaryRows = useMemo(() => {
    const monthDays = currentMonthDays();

    return employees.map((employee) => {
      const employeeOutlet =
        outlets.find((outlet) => outlet.id === employee.outletId) ?? outlets[0];
      const employeeRegion = regions.find(
        (region) => region.id === employeeOutlet?.regionId,
      );
      const defaultDailySalary = employeeRegion?.dailyBaseSalary ?? 0;
      const groups = new Map<string, AttendanceRecord[]>();

      attendance
        .filter((record) => record.employeeId === employee.id)
        .forEach((record) => {
          const key = dateKey(record.time);
          groups.set(key, [...(groups.get(key) ?? []), record]);
        });

      const days = monthDays.map((day) => {
        const records = groups.get(day.key) ?? [];
        const sortedRecords = [...records].sort(
          (first, second) =>
            new Date(first.time).getTime() - new Date(second.time).getTime(),
        );
        const inRecord = sortedRecords.find((record) => record.type === "Masuk");
        const baseRecord = inRecord ?? sortedRecords[0];
        const attendanceOutlet =
          outlets.find((outlet) => outlet.id === baseRecord?.outletId) ??
          employeeOutlet;
        const attendanceRegion = regions.find(
          (region) => region.id === attendanceOutlet?.regionId,
        );
        const dailySalary =
          attendanceRegion?.dailyBaseSalary ?? defaultDailySalary;
        const rejectedRecord = sortedRecords.find(
          (record) => record.status === "Ditolak",
        );
        const hasValidCheckIn = Boolean(inRecord) && !rejectedRecord;
        const lateMinutes = hasValidCheckIn ? inRecord?.lateMinutes ?? 0 : 0;
        const lateDeduction = hasValidCheckIn ? payrollLatePenalty(lateMinutes) : 0;
        const salaryPaid = hasValidCheckIn && lateDeduction === 0 ? dailySalary : 0;
        const lostBaseSalary =
          hasValidCheckIn && lateDeduction > 0 ? dailySalary : 0;
        const netSalary = Math.max(0, salaryPaid - lateDeduction);

        return {
          date: day.label,
          dailySalary,
          lateDeduction,
          lateMinutes,
          lostBaseSalary,
          netSalary,
          outletName: attendanceOutlet?.name ?? "-",
          regionName: attendanceRegion?.name ?? employeeRegion?.name ?? "-",
          salaryPaid,
          status: payrollStatus(lateMinutes, hasValidCheckIn),
        };
      });

      const paidDays = days.filter((day) => day.salaryPaid > 0).length;
      const latePenaltyDays = days.filter((day) => day.lateDeduction > 0).length;
      const grossSalary = days.reduce((sum, day) => sum + day.salaryPaid, 0);
      const lateDeductions = days.reduce((sum, day) => sum + day.lateDeduction, 0);
      const lostBaseSalary = days.reduce((sum, day) => sum + day.lostBaseSalary, 0);
      const netSalary = days.reduce((sum, day) => sum + day.netSalary, 0);

      return {
        days,
        employee,
        grossSalary,
        lateDeductions,
        latePenaltyDays,
        lostBaseSalary,
        netSalary,
        outletName: employeeOutlet?.name ?? "-",
        paidDays,
        regionName: employeeRegion?.name ?? "-",
      };
    });
  }, [attendance, employees, outlets, regions]);

  const selectedSalaryRow =
    salaryRows.find((row) => row.employee.id === selectedSalaryEmployeeId) ?? null;

  return (
    <section className="content-grid">
      <DataPanel title="Workbook laporan absensi">
        <div className="sheet-tabs" role="tablist" aria-label="Sheet laporan absensi">
          <button
            className={reportSheet === "employee" ? "sheet-tab active" : "sheet-tab"}
            onClick={() => {
              setReportSheet("employee");
              setReportEmployeeDetailId(null);
              setSelectedSalaryEmployeeId(null);
            }}
            type="button"
          >
            Sheet 1 · Karyawan
          </button>
          <button
            className={reportSheet === "outlet" ? "sheet-tab active" : "sheet-tab"}
            onClick={() => {
              setReportSheet("outlet");
              setReportEmployeeDetailId(null);
              setSelectedSalaryEmployeeId(null);
            }}
            type="button"
          >
            Sheet 2 · Outlet
          </button>
          <button
            className={reportSheet === "salary" ? "sheet-tab active" : "sheet-tab"}
            onClick={() => {
              setReportSheet("salary");
              setReportEmployeeDetailId(null);
            }}
            type="button"
          >
            Sheet 3 · Gaji
          </button>
        </div>
      </DataPanel>

      {reportSheet === "employee" && !reportEmployeeDetailId ? (
        <DataPanel title="Sheet karyawan">
          <div className="table-wrap">
            <table className="employee-report-table">
              <thead>
                <tr>
                  <th>No</th>
                  <th>Nama Karyawan</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((employee, index) => (
                  <tr key={employee.id}>
                    <td>{index + 1}</td>
                    <td>
                      <strong>{employee.name}</strong>
                      <small>{employee.code} | {employee.position}</small>
                    </td>
                    <td>
                      <button
                        aria-label={`Detail absensi ${employee.name}`}
                        className="icon-button"
                        onClick={() => setReportEmployeeDetailId(employee.id)}
                        title="Detail absensi"
                        type="button"
                      >
                        Detail
                        <span aria-hidden="true">›</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
      ) : null}

      {reportSheet === "employee" && reportEmployeeDetailId ? (
        <DataPanel
          actions={
            <button
              className="ghost-button"
              onClick={() => setReportEmployeeDetailId(null)}
              type="button"
            >
              Kembali ke sheet
            </button>
          }
          title={`Absensi ${selectedReportEmployee?.name ?? "Karyawan"} · ${currentMonthLabel()}`}
        >
          <div className="table-wrap">
            <table className="report-table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Outlet</th>
                  <th>In</th>
                  <th>Bukti In</th>
                  <th>Out</th>
                  <th>Bukti Out</th>
                  <th>Telat</th>
                  <th>Pulang Cepat</th>
                  <th>Keterangan</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {employeeDetailRows.map((row) => (
                  <tr key={row.dateKey}>
                    <td>{row.date}</td>
                    <td>{row.outletName}</td>
                    <td>{row.inTime}</td>
                    <td>
                      <AttendanceEvidence record={row.inRecord} />
                    </td>
                    <td>{row.outTime}</td>
                    <td>
                      <AttendanceEvidence record={row.outRecord} />
                    </td>
                    <td>{row.lateMinutes === null ? "-" : `${row.lateMinutes} menit`}</td>
                    <td>
                      {row.earlyLeaveMinutes === null
                        ? "-"
                        : `${row.earlyLeaveMinutes} menit`}
                    </td>
                    <td>
                      <span className={`badge ${statusTone(row.note)}`}>
                        {row.note}
                      </span>
                    </td>
                    <td>
                      <button
                        className="mini-button"
                        onClick={() =>
                          reportEmployeeDetailId
                            ? onEditAttendanceDay(reportEmployeeDetailId, row.dateKey)
                            : undefined
                        }
                        type="button"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
      ) : null}

      {reportSheet === "outlet" ? (
        <>
          <DataPanel title="Filter sheet outlet">
            <div className="report-filter">
              <label>
                Pilih outlet
                <select
                  value={reportOutletId}
                  onChange={(event) => setReportOutletId(event.target.value)}
                >
                  {activeOutlets.map((outlet) => (
                    <option key={outlet.id} value={outlet.id}>
                      {outlet.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </DataPanel>

          <DataPanel title="Laporan per outlet">
            <div className="table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Karyawan</th>
                    <th>Tanggal</th>
                    <th>In</th>
                    <th>Bukti In</th>
                    <th>Out</th>
                    <th>Bukti Out</th>
                    <th>Telat</th>
                    <th>Pulang Cepat</th>
                    <th>Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {outletRows.length ? (
                    outletRows.map((row) => (
                      <tr key={`${row.employeeName}-${row.date}`}>
                        <td>{row.employeeName}</td>
                        <td>{row.date}</td>
                        <td>{row.inTime}</td>
                        <td>
                          <AttendanceEvidence record={row.inRecord} />
                        </td>
                        <td>{row.outTime}</td>
                        <td>
                          <AttendanceEvidence record={row.outRecord} />
                        </td>
                        <td>{row.lateMinutes} menit</td>
                        <td>
                          {row.earlyLeaveMinutes === null
                            ? "-"
                            : `${row.earlyLeaveMinutes} menit`}
                        </td>
                        <td>
                          <span className={`badge ${statusTone(row.note)}`}>
                            {row.note}
                          </span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={9}>
                        Belum ada data absensi untuk outlet ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </DataPanel>
        </>
      ) : null}

      {reportSheet === "salary" ? (
        <>
          <DataPanel title={`Perhitungan gaji · ${currentMonthLabel()}`}>
            <div className="table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>No</th>
                    <th>Karyawan</th>
                    <th>Wilayah</th>
                    <th>Outlet</th>
                    <th>Hari dibayar</th>
                    <th>Gaji dibayar</th>
                    <th>Gaji hangus</th>
                    <th>Potongan telat</th>
                    <th>Total diterima</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {salaryRows.map((row, index) => (
                    <tr key={row.employee.id}>
                      <td>{index + 1}</td>
                      <td>
                        <strong>{row.employee.name}</strong>
                        <small>{row.employee.code} | {row.employee.position}</small>
                      </td>
                      <td>{row.regionName}</td>
                      <td>{row.outletName}</td>
                      <td>{row.paidDays} hari</td>
                      <td>{currency(row.grossSalary)}</td>
                      <td>{currency(row.lostBaseSalary)}</td>
                      <td>{currency(row.lateDeductions)}</td>
                      <td>
                        <strong>{currency(row.netSalary)}</strong>
                      </td>
                      <td>
                        <button
                          className="mini-button"
                          onClick={() => setSelectedSalaryEmployeeId(row.employee.id)}
                          type="button"
                        >
                          Slip
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </DataPanel>

          {selectedSalaryRow ? (
            <DataPanel
              actions={
                <button
                  className="ghost-button"
                  onClick={() => setSelectedSalaryEmployeeId(null)}
                  type="button"
                >
                  Tutup slip
                </button>
              }
              title={`Slip gaji ${selectedSalaryRow.employee.name}`}
            >
              <div className="salary-slip">
                <div className="salary-slip-header">
                  <div>
                    <p className="eyebrow">Periode</p>
                    <h3>{currentMonthLabel()}</h3>
                    <span>
                      {selectedSalaryRow.regionName} · {selectedSalaryRow.outletName}
                    </span>
                  </div>
                  <div>
                    <small>Total diterima</small>
                    <strong>{currency(selectedSalaryRow.netSalary)}</strong>
                  </div>
                </div>
                <div className="salary-summary-grid">
                  <article>
                    <span>Hari dibayar</span>
                    <strong>{selectedSalaryRow.paidDays} hari</strong>
                  </article>
                  <article>
                    <span>Gaji dibayar</span>
                    <strong>{currency(selectedSalaryRow.grossSalary)}</strong>
                  </article>
                  <article>
                    <span>Gaji hangus</span>
                    <strong>{currency(selectedSalaryRow.lostBaseSalary)}</strong>
                  </article>
                  <article>
                    <span>Potongan telat</span>
                    <strong>{currency(selectedSalaryRow.lateDeductions)}</strong>
                  </article>
                </div>
                <div className="table-wrap">
                  <table className="report-table">
                    <thead>
                      <tr>
                        <th>Tanggal</th>
                        <th>Outlet</th>
                        <th>Gaji harian</th>
                        <th>Telat</th>
                        <th>Potongan</th>
                        <th>Gaji dibayar</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedSalaryRow.days.map((day) => (
                        <tr key={`${selectedSalaryRow.employee.id}-${day.date}`}>
                          <td>{day.date}</td>
                          <td>{day.outletName}</td>
                          <td>{currency(day.dailySalary)}</td>
                          <td>{day.lateMinutes ? `${day.lateMinutes} menit` : "-"}</td>
                          <td>{currency(day.lateDeduction)}</td>
                          <td>{currency(day.netSalary)}</td>
                          <td>
                            <span className={`badge ${statusTone(day.status)}`}>
                              {day.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="hint">
                  Aturan: telat sampai 10 menit tetap dibayar. Telat di atas 10 menit
                  membuat gaji harian hari itu tidak dibayar dan potongan telat tercatat
                  Rp10.000. Telat di atas 20 menit tercatat Rp20.000.
                </p>
              </div>
            </DataPanel>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function AttendanceEvidence({ record }: { record?: AttendanceRecord }) {
  if (!record?.facePhoto && evidenceLocationLabel(record) === "-") {
    return <span className="evidence-empty">-</span>;
  }

  return (
    <div className="attendance-evidence">
      {record.facePhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt={`Foto absensi ${record.type}`} src={record.facePhoto} />
      ) : null}
      <small>{evidenceLocationLabel(record)}</small>
    </div>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "good" | "warn" | "danger" | "neutral";
}) {
  return (
    <article className={`metric ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function DataPanel({
  title,
  children,
  actions,
}: {
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="panel">
      <div className="section-title">
        <h3>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

function CrudModalShell({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="crud-modal" aria-modal="true" role="dialog">
        <div className="modal-header">
          <div>
            <p className="eyebrow">Form data</p>
            <h3>{title}</h3>
          </div>
          <button aria-label="Tutup modal" className="modal-close" onClick={onClose} type="button">
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

function ActionButtons({
  deleteDisabled = false,
  deleteLabel = "Nonaktif",
  onEdit,
  onDelete,
}: {
  deleteDisabled?: boolean;
  deleteLabel?: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="row-actions">
      <button className="mini-button" onClick={onEdit} type="button">
        Edit
      </button>
      <button
        className="mini-button danger"
        disabled={deleteDisabled}
        onClick={onDelete}
        type="button"
      >
        {deleteLabel}
      </button>
    </div>
  );
}

function AttendanceTable({
  attendance,
  employees,
  outlets,
  title,
}: {
  attendance: AttendanceRecord[];
  employees: Employee[];
  outlets: Outlet[];
  title: string;
}) {
  return (
    <DataPanel title={title}>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Karyawan</th>
              <th>Outlet</th>
              <th>Waktu</th>
              <th>Status</th>
              <th>Potongan</th>
            </tr>
          </thead>
          <tbody>
            {attendance.map((record) => {
              const employee = employees.find((item) => item.id === record.employeeId);
              const outlet = outlets.find((item) => item.id === record.outletId);
              return (
                <tr key={record.id}>
                  <td>
                    <strong>{employee?.name}</strong>
                    <small>
                      {record.type} | {record.shiftKey === "shift1" ? "Shift 1" : "Shift 2"}
                    </small>
                  </td>
                  <td>{outlet?.name}</td>
                  <td>{timeLabel(record.time)}</td>
                  <td>
                    <span className={`badge ${statusTone(record.status)}`}>
                      {record.status}
                    </span>
                    <small>
                      Telat {record.lateMinutes} menit | skor {record.antiSpoofScore}
                    </small>
                  </td>
                  <td>{currency(record.deduction)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </DataPanel>
  );
}
