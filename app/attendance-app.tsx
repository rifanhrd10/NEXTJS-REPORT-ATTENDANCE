"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent, MouseEvent } from "react";

import {
  ADMIN_ACTIVE_TAB_STORAGE_KEY,
  ADMIN_REPORT_STATE_STORAGE_KEY,
  clearBrowserPreference,
  persistBrowserPreference,
} from "./admin-session";
import type { AdminReportSheet, AdminTabId } from "./admin-session";

type ShiftKey = "shift1" | "shift2";
type AttendanceType = "Masuk" | "Pulang" | "Izin" | "Cuti";
type AttendanceNoteType = "" | "Izin" | "Cuti";
type AttendanceStatus = "Tepat waktu" | "Terlambat" | "Ditolak";
type AdminRole = "Super Admin" | "HR Admin" | "Outlet Manager";
type EmploymentStatus = "Aktif" | "Cuti" | "Nonaktif";
type SalaryPeriodKey = "period1" | "period2";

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
  shiftDetectionWindowMinutes: number;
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
  username: string;
  role: AdminRole;
  outletScope: string;
  status: "Aktif" | "Nonaktif";
};

type CrudModal =
  | { type: "employee"; mode: "create" | "edit" }
  | { type: "region"; mode: "create" | "edit" }
  | { type: "position"; mode: "create" | "edit" }
  | { type: "outlet"; mode: "create" | "edit" }
  | { type: "admin"; mode: "create" | "edit" }
  | { type: "attendance"; mode: "edit" }
  | {
      type: "delete";
      entity: "employee" | "region" | "position" | "outlet" | "admin";
      id: string;
      label: string;
    }
  | null;

type AttendanceRecord = {
  id: string;
  employeeId: string;
  outletId: string;
  shiftKey: ShiftKey;
  type: AttendanceType;
  time: string;
  lateMinutes: number;
  deduction: number;
  status: AttendanceStatus;
  faceStatus: string;
  locationStatus: string;
  antiSpoofScore: number;
  biometricStatus?: "pending" | "rejected" | "verified";
  evidenceKey?: string;
  facePhoto?: string;
  dailyBaseSalary?: number;
  regionId?: string;
  regionName?: string;
  shiftStart?: string;
  shiftEnd?: string;
  attendanceNote?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  distance?: number;
  outletLatitude?: number;
  outletLongitude?: number;
  source?: "admin-adjustment" | "mobile";
  workDate?: string;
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
  noteType: AttendanceNoteType;
  noteText: string;
  reason: string;
};

const SHIFT_DETECTION_WINDOW_MINUTES = 180;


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
    ],
  },
];

function adminCanOpenTab(admin: Admin | null, tab: AdminTabId) {
  if (!admin) return false;
  if (tab === "admin") return admin.role === "Super Admin";
  if (
    tab === "wilayah" ||
    tab === "outlet" ||
    tab === "posisi" ||
    tab === "karyawan"
  ) {
    return admin.role === "Super Admin" || admin.role === "HR Admin";
  }
  return true;
}

const outletsSeed: Outlet[] = [];

const regionsSeed: Region[] = [];

const positionsSeed: Position[] = [];

const employeesSeed: Employee[] = [];

const adminsSeed: Admin[] = [];

const attendanceSeed: AttendanceRecord[] = [];

const emptyEmployee: Omit<Employee, "id"> = {
  name: "",
  code: "",
  birthDate: "",
  outletId: "outlet-1",
  shiftKey: "shift1",
  position: "",
  status: "Aktif",
  faceEnrollment: "Belum",
};

const emptyAdmin: Omit<Admin, "id"> = {
  name: "",
  email: "",
  username: "",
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
  shiftDetectionWindowMinutes: 180,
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

const emptyAttendanceEditDraft: AttendanceEditDraft = {
  employeeId: "",
  workDate: "",
  outletId: "outlet-1",
  shiftKey: "shift1",
  checkIn: "",
  checkOut: "",
  status: "Tepat waktu",
  lateMinutes: 0,
  noteType: "",
  noteText: "",
  reason: "",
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

function formatBirthDateInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  const day = digits.slice(0, 2);
  const month = digits.slice(2, 4);
  const year = digits.slice(4, 8);

  return [day, month, year].filter(Boolean).join("/");
}

function formatRupiahInputElement(input: HTMLInputElement) {
  input.value = rupiahInputValue(parseRupiahInput(input.value));
  input.setSelectionRange(input.value.length, input.value.length);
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

function localDateTimeIso(
  workDate: string,
  time: string,
  timeZone = "Asia/Jakarta",
) {
  const [year, month, day] = workDate.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const intended = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  let candidate = intended;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  });
  for (let pass = 0; pass < 2; pass += 1) {
    const parts = Object.fromEntries(
      formatter
        .formatToParts(new Date(candidate))
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, Number(part.value)]),
    );
    const observed = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour === 24 ? 0 : parts.hour,
      parts.minute,
    );
    candidate += intended - observed;
  }
  return new Date(candidate).toISOString();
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

function localDateKeyFromDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateFromLocalDateKey(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function currentSalaryPeriodStartKey() {
  const now = new Date();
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

function payrollMonthFromSalaryPeriodStart(startDate: Date) {
  return startDate.getDate() === 14
    ? new Date(startDate.getFullYear(), startDate.getMonth(), 1)
    : new Date(startDate.getFullYear(), startDate.getMonth() + 1, 1);
}

function salaryPeriodStartKeyForPayrollMonth(
  period: SalaryPeriodKey,
  payrollMonth: Date,
) {
  return period === "period1"
    ? localDateKeyFromDate(
        new Date(payrollMonth.getFullYear(), payrollMonth.getMonth() - 1, 29),
      )
    : localDateKeyFromDate(
        new Date(payrollMonth.getFullYear(), payrollMonth.getMonth(), 14),
      );
}

function shiftSalaryPeriodStartKey(startKey: string, direction: -1 | 1) {
  const startDate = dateFromLocalDateKey(startKey);
  const isPeriodTwo = startDate.getDate() === 14;
  const shiftedDate =
    direction === -1
      ? isPeriodTwo
        ? new Date(startDate.getFullYear(), startDate.getMonth() - 1, 29)
        : new Date(startDate.getFullYear(), startDate.getMonth(), 14)
      : isPeriodTwo
        ? new Date(startDate.getFullYear(), startDate.getMonth(), 29)
        : new Date(startDate.getFullYear(), startDate.getMonth() + 1, 14);

  return localDateKeyFromDate(shiftedDate);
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
    endDate,
    key: period,
    label: `${period === "period1" ? "Periode 1" : "Periode 2"} · ${rangeFormatter.format(startDate)}–${rangeFormatter.format(endDate)}`,
    payrollMonth: payrollMonthFromSalaryPeriodStart(startDate),
    startDate,
  };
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
  const nowMinutes = minutesFromDate(now);
  const startMinutes = minutesFromTime(shift.start);
  return Math.max(0, nowMinutes - startMinutes);
}

function attendanceLateMinutes(record: AttendanceRecord | undefined, outlet: Outlet | undefined) {
  if (!record || record.type !== "Masuk") return 0;
  if (record.lateMinutes > 0) return record.lateMinutes;

  if (record.shiftStart) {
    return Math.max(0, minutesFromDate(new Date(record.time)) - minutesFromTime(record.shiftStart));
  }

  const shift = outlet?.shifts[record.shiftKey];
  return shift ? getLateMinutes(new Date(record.time), shift) : 0;
}

function payrollLatePenalty(lateMinutes: number) {
  if (lateMinutes <= 10) return 0;
  return 10000;
}

function payrollLosesDailySalary(lateMinutes: number) {
  return lateMinutes > 20;
}

function payrollPaidSalary(lateMinutes: number, dailySalary: number) {
  return payrollLosesDailySalary(lateMinutes) ? 0 : dailySalary;
}

function payrollLostBaseSalary(lateMinutes: number, dailySalary: number) {
  return payrollLosesDailySalary(lateMinutes) ? dailySalary : 0;
}

function payrollNetSalary(salaryPaid: number, lateDeduction: number) {
  return Math.max(0, salaryPaid - lateDeduction);
}

function payrollStatus(lateMinutes: number, hasValidCheckIn: boolean) {
  if (!hasValidCheckIn) return "Tidak masuk";
  if (lateMinutes > 20) return "Telat > 20 menit";
  if (lateMinutes > 10) return "Telat > 10 menit";
  return "Dibayar";
}

function attendanceShiftLabel(shiftKey?: ShiftKey | null) {
  if (!shiftKey) return "-";
  return shiftKey === "shift1" ? "Shift pagi" : "Shift siang";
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

function tileXToLongitude(tileX: number, zoom: number) {
  return (tileX / 2 ** zoom) * 360 - 180;
}

function tileYToLatitude(tileY: number, zoom: number) {
  const mercator = Math.PI - (2 * Math.PI * tileY) / 2 ** zoom;
  return (Math.atan(Math.sinh(mercator)) * 180) / Math.PI;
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
    status.includes("Nonaktif")
  ) {
    return "danger";
  }

  if (
    status.includes("Tidak masuk") ||
    status.includes("Belum ada absensi") ||
    status.includes("Izin")
  ) {
    return "absent";
  }

  if (status.includes("Belum absen pulang") || status.includes("Belum")) {
    return "pending";
  }

  if (status.includes("Terlambat") || status.includes("Telat >")) {
    return "late";
  }

  if (status.includes("Pulang cepat")) {
    return "early";
  }

  if (
    status.includes("Cuti")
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

type AdminMasterPayload = {
  admins: Admin[];
  employees: Employee[];
  outlets: Outlet[];
  positions: Position[];
  regions: Region[];
};

type AdminAuthPayload = {
  admin: Admin;
  ok: true;
};

type LocationSearchResult = {
  displayName: string;
  importance: number;
  latitude: number;
  longitude: number;
  type: string;
};

async function adminApiRequest<T>(path: string, init?: RequestInit) {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    credentials: "include",
  });
  const payload = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? "Request admin gagal.");
  }
  return payload;
}

function adminAttendanceRange() {
  const to = new Date();
  const from = new Date(to.getTime() - 366 * 86_400_000);
  return new URLSearchParams({
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  });
}

function fetchAdminMasterFromApi() {
  return adminApiRequest<AdminMasterPayload>("/api/master");
}

async function fetchAdminAttendanceFromApi() {
  const payload = await adminApiRequest<{ records: AttendanceRecord[] }>(
    `/api/attendance?${adminAttendanceRange()}`,
  );
  return payload.records;
}

function pushAdminMasterToApi(
  payload: Partial<AdminMasterPayload> & {
    adminPasswords?: Array<{ adminId: string; password: string }>;
    employeePins?: Array<{ employeeId: string; pin: string }>;
  },
) {
  return adminApiRequest<{ ok: true }>("/api/master", {
    body: JSON.stringify(payload),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
}

export function AttendanceApp({
  initialActiveTab = "dashboard",
  initialReportEmployeeDetailId = null,
  initialReportOutletId = "outlet-1",
  initialReportSalaryEmployeeId = null,
  initialReportSalaryPeriodStartKey = null,
  initialReportSheet = "employee",
}: {
  initialActiveTab?: AdminTabId;
  initialReportEmployeeDetailId?: string | null;
  initialReportOutletId?: string;
  initialReportSalaryEmployeeId?: string | null;
  initialReportSalaryPeriodStartKey?: string | null;
  initialReportSheet?: AdminReportSheet;
}) {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [currentAdmin, setCurrentAdmin] = useState<Admin | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTabId>(initialActiveTab);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [uiError, setUiError] = useState("");
  const [outlets, setOutlets] = useState(outletsSeed);
  const [regions, setRegions] = useState(regionsSeed);
  const [positions, setPositions] = useState(positionsSeed);
  const [employees, setEmployees] = useState(employeesSeed);
  const [admins, setAdmins] = useState(adminsSeed);
  const [attendance, setAttendance] = useState(attendanceSeed);
  const [employeeDraft, setEmployeeDraft] =
    useState<Omit<Employee, "id">>(emptyEmployee);
  const [employeePinDraft, setEmployeePinDraft] = useState("");
  const [adminDraft, setAdminDraft] = useState<Omit<Admin, "id">>(emptyAdmin);
  const [adminPasswordDraft, setAdminPasswordDraft] = useState("");
  const [outletDraft, setOutletDraft] = useState<Omit<Outlet, "id">>(emptyOutlet);
  const [regionDraft, setRegionDraft] = useState<Omit<Region, "id">>(emptyRegion);
  const [positionDraft, setPositionDraft] =
    useState<Omit<Position, "id">>(emptyPosition);
  const [attendanceEditDraft, setAttendanceEditDraft] = useState<AttendanceEditDraft>(
    emptyAttendanceEditDraft,
  );
  const [editingEmployee, setEditingEmployee] = useState<string | null>(null);
  const [editingAdmin, setEditingAdmin] = useState<string | null>(null);
  const [editingOutlet, setEditingOutlet] = useState<string | null>(null);
  const [editingRegion, setEditingRegion] = useState<string | null>(null);
  const [editingPosition, setEditingPosition] = useState<string | null>(null);
  const [crudModal, setCrudModal] = useState<CrudModal>(null);
  const [reportSheet, setReportSheet] =
    useState<AdminReportSheet>(
      initialReportSheet === "outlet" ? "employee" : initialReportSheet,
    );
  const [reportEmployeeDetailId, setReportEmployeeDetailId] = useState<string | null>(
    initialReportEmployeeDetailId,
  );
  const [reportOutletId, setReportOutletId] = useState(initialReportOutletId);
  const [reportSalaryEmployeeId, setReportSalaryEmployeeId] = useState<string | null>(
    initialReportSalaryEmployeeId,
  );
  const [reportSalaryPeriodStartKey, setReportSalaryPeriodStartKey] = useState(
    initialReportSalaryPeriodStartKey ?? currentSalaryPeriodStartKey,
  );
  const [outletLocationNote, setOutletLocationNote] = useState("");
  const [outletLocationTone, setOutletLocationTone] =
    useState<"error" | "info" | "success">("info");
  const [outletLocationQuery, setOutletLocationQuery] = useState("");
  const [outletLocationResults, setOutletLocationResults] =
    useState<LocationSearchResult[]>([]);
  const [outletLocationSearching, setOutletLocationSearching] = useState(false);
  const [outletMapZoom, setOutletMapZoom] = useState(17);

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
  const activeEmployees = useMemo(
    () => employees.filter((employee) => employee.status !== "Nonaktif"),
    [employees],
  );
  const activeAdmins = useMemo(
    () => admins.filter((admin) => admin.status === "Aktif"),
    [admins],
  );
  const activeEmployeeIds = useMemo(
    () => new Set(activeEmployees.map((employee) => employee.id)),
    [activeEmployees],
  );
  const activeOutletIds = useMemo(
    () => new Set(activeOutlets.map((outlet) => outlet.id)),
    [activeOutlets],
  );
  const visibleAttendance = useMemo(
    () =>
      attendance.filter(
        (record) =>
          activeEmployeeIds.has(record.employeeId) &&
          activeOutletIds.has(record.outletId),
      ),
    [activeEmployeeIds, activeOutletIds, attendance],
  );
  const activeReportOutletId = activeOutlets.some((outlet) => outlet.id === reportOutletId)
    ? reportOutletId
    : activeOutlets[0]?.id ?? reportOutletId;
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
    const todayKey = localDateKeyFromDate(new Date());
    const today = visibleAttendance.filter(
      (item) =>
        item.type === "Masuk" &&
        (item.workDate ?? dateKey(item.time)) === todayKey,
    );
    return {
      present: today.filter((item) => item.status !== "Ditolak").length,
      late: today.filter((item) => item.status === "Terlambat").length,
      rejected: today.filter((item) => item.status === "Ditolak").length,
      deduction: today.reduce((sum, item) => sum + item.deduction, 0),
    };
  }, [visibleAttendance]);

  const outletSummary = useMemo(() => {
    const todayKey = localDateKeyFromDate(new Date());
    return activeOutlets.map((outlet) => {
      const outletEmployees = activeEmployees.filter(
        (employee) => employee.outletId === outlet.id && employee.status === "Aktif",
      );
      const records = visibleAttendance.filter(
        (item) =>
          item.outletId === outlet.id &&
          (item.workDate ?? dateKey(item.time)) === todayKey,
      );
      return {
        ...outlet,
        employees: outletEmployees.length,
        late: records.filter((item) => item.status === "Terlambat").length,
        rejected: records.filter((item) => item.status === "Ditolak").length,
      };
    });
  }, [activeEmployees, activeOutlets, visibleAttendance]);
  const visibleTab =
    currentAdmin && adminCanOpenTab(currentAdmin, activeTab) ? activeTab : "dashboard";


  useEffect(() => {
    let active = true;
    void adminApiRequest<AdminAuthPayload>("/api/admin/auth/me")
      .then((payload) => {
        if (!active) return;
        setCurrentAdmin(payload.admin);
        setIsLoggedIn(true);
      })
      .catch(() => {
        if (!active) return;
        setCurrentAdmin(null);
        setIsLoggedIn(false);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, []);


  useEffect(() => {
    if (!isLoggedIn) return;
    let active = true;
    void Promise.all([
      fetchAdminMasterFromApi(),
      fetchAdminAttendanceFromApi(),
    ])
      .then(([master, records]) => {
        if (!active) return;
        setEmployees(master.employees);
        setAdmins(master.admins);
        setOutlets(master.outlets);
        setPositions(master.positions);
        setRegions(master.regions);
        setAttendance(records);
      })
      .catch((error) => {
        if (active) setUiError(error instanceof Error ? error.message : "Data admin gagal dimuat.");
      });
    return () => {
      active = false;
    };
  }, [isLoggedIn]);

  useEffect(() => {
    const reportState = JSON.stringify({
      employeeDetailId: reportEmployeeDetailId,
      outletId: activeReportOutletId,
      salaryEmployeeId: reportSalaryEmployeeId,
      salaryPeriodStartKey: reportSalaryPeriodStartKey,
      sheet: reportSheet,
    });

    window.localStorage.setItem(ADMIN_REPORT_STATE_STORAGE_KEY, reportState);
    persistBrowserPreference(
      ADMIN_REPORT_STATE_STORAGE_KEY,
      reportState,
      60 * 60 * 24 * 30,
    );
  }, [
    activeReportOutletId,
    reportEmployeeDetailId,
    reportSalaryEmployeeId,
    reportSalaryPeriodStartKey,
    reportSheet,
  ]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError("");
    setUiError("");
    try {
      const payload = await adminApiRequest<AdminAuthPayload>("/api/admin/auth/login", {
        body: JSON.stringify({ username: loginUsername, password: loginPassword }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      setCurrentAdmin(payload.admin);
      setIsLoggedIn(true);
      setLoginPassword("");
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Login gagal.");
    }
  }

  async function handleLogout() {
    try {
      await adminApiRequest<{ ok: true }>("/api/admin/auth/logout", { method: "POST" });
    } catch {
      // Local state is still cleared when the server session already expired.
    }
    window.localStorage.removeItem(ADMIN_ACTIVE_TAB_STORAGE_KEY);
    window.localStorage.removeItem(ADMIN_REPORT_STATE_STORAGE_KEY);
    clearBrowserPreference(ADMIN_ACTIVE_TAB_STORAGE_KEY);
    clearBrowserPreference(ADMIN_REPORT_STATE_STORAGE_KEY);
    setCurrentAdmin(null);
    setIsLoggedIn(false);
    setActiveTab("dashboard");
    setReportSheet("employee");
    setReportEmployeeDetailId(null);
    setReportOutletId("outlet-1");
    setReportSalaryEmployeeId(null);
    setReportSalaryPeriodStartKey(currentSalaryPeriodStartKey());
  }

  function handleAdminTabChange(tab: AdminTabId) {
    if (!adminCanOpenTab(currentAdmin, tab)) return;
    window.localStorage.setItem(ADMIN_ACTIVE_TAB_STORAGE_KEY, tab);
    persistBrowserPreference(
      ADMIN_ACTIVE_TAB_STORAGE_KEY,
      tab,
      60 * 60 * 24 * 30,
    );
    setActiveTab(tab);
  }


  async function saveEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const employeeId = editingEmployee ?? nextId("emp");
    if (!editingEmployee && employeePinDraft.length < 6) {
      setUiError("PIN karyawan baru minimal 6 digit.");
      return;
    }
    const normalizedEmployeeDraft = {
      ...employeeDraft,
      code:
        employeeDraft.code.trim().replace(/\D/g, "").slice(0, 4) ||
        nextEmployeeCode(employees),
      position:
        employeeDraft.position.trim() ||
        activePositions[0]?.name ||
        "Karyawan",
    };
    const nextEmployees = editingEmployee
      ? employees.map((item) =>
          item.id === editingEmployee
            ? { ...normalizedEmployeeDraft, id: editingEmployee }
            : item,
        )
      : [{ ...normalizedEmployeeDraft, id: employeeId }, ...employees];
    try {
      await pushAdminMasterToApi({
        employees: nextEmployees,
        ...(employeePinDraft
          ? { employeePins: [{ employeeId, pin: employeePinDraft }] }
          : {}),
      });
      setEmployees(nextEmployees);
      setEditingEmployee(null);
      setEmployeeDraft(emptyEmployee);
      setEmployeePinDraft("");
      setCrudModal(null);
      setUiError("");
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Perubahan karyawan gagal disimpan.");
    }
  }

  async function savePosition(event: FormEvent<HTMLFormElement>) {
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

    try {
      await pushAdminMasterToApi({
        employees: nextEmployees !== employees ? nextEmployees : undefined,
        positions: nextPositions,
      });
      setPositions(nextPositions);
      if (nextEmployees !== employees) setEmployees(nextEmployees);
      setEditingPosition(null);
      setPositionDraft(emptyPosition);
      setCrudModal(null);
      setUiError("");
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Perubahan posisi gagal disimpan.");
    }
  }

  async function saveAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const adminId = editingAdmin ?? nextId("adm");
    if (!editingAdmin && adminPasswordDraft.length < 12) {
      setUiError("Password admin baru minimal 12 karakter.");
      return;
    }
    const admin = { ...adminDraft, id: adminId, username: adminDraft.username.trim().toLowerCase() };
    try {
      await pushAdminMasterToApi({
        admins: [admin],
        ...(adminPasswordDraft
          ? { adminPasswords: [{ adminId, password: adminPasswordDraft }] }
          : {}),
      });
      setAdmins(editingAdmin
        ? admins.map((item) => (item.id === editingAdmin ? admin : item))
        : [admin, ...admins]);
      setEditingAdmin(null);
      setAdminDraft(emptyAdmin);
      setAdminPasswordDraft("");
      setCrudModal(null);
      setUiError("");
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Perubahan admin gagal disimpan.");
    }
  }

  async function saveOutlet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextOutlets = editingOutlet
      ? outlets.map((item) =>
          item.id === editingOutlet ? { ...outletDraft, id: editingOutlet } : item,
        )
      : [{ ...outletDraft, id: nextId("outlet") }, ...outlets];
    try {
      await pushAdminMasterToApi({ outlets: nextOutlets });
      setOutlets(nextOutlets);
      setEditingOutlet(null);
      setOutletDraft(emptyOutlet);
      setCrudModal(null);
      setUiError("");
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Perubahan outlet gagal disimpan.");
    }
  }

  async function saveRegion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const dailyBaseSalary = parseRupiahInput(
      String(formData.get("dailyBaseSalary") ?? ""),
    );
    const normalizedRegionDraft = {
      ...regionDraft,
      code: regionDraft.code.trim() || nextRegionCode(regions),
      dailyBaseSalary,
      name: regionDraft.name.trim(),
    };
    const nextRegions = editingRegion
      ? regions.map((item) =>
          item.id === editingRegion
            ? { ...normalizedRegionDraft, id: editingRegion }
            : item,
        )
      : [{ ...normalizedRegionDraft, id: nextId("region") }, ...regions];

    try {
      await pushAdminMasterToApi({ regions: nextRegions });
      setRegions(nextRegions);
      setEditingRegion(null);
      setRegionDraft(emptyRegion);
      setCrudModal(null);
      setUiError("");
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Perubahan wilayah gagal disimpan.");
    }
  }

  function openAttendanceEditModal(employeeId: string, workDate: string) {
    const employee = employees.find((item) => item.id === employeeId);
    const dayRecords = attendance
      .filter(
        (record) =>
          record.employeeId === employeeId &&
          (record.workDate ?? dateKey(record.time)) === workDate,
      )
      .sort(
        (first, second) =>
          new Date(first.time).getTime() - new Date(second.time).getTime(),
      );
    const inRecord = dayRecords.find((record) => record.type === "Masuk");
    const outRecord = [...dayRecords]
      .reverse()
      .find((record) => record.type === "Pulang");
    const noteRecord = dayRecords.find(
      (record) => record.type === "Izin" || record.type === "Cuti",
    );
    const baseRecord = inRecord ?? outRecord ?? noteRecord;

    setAttendanceEditDraft({
      employeeId,
      workDate,
      outletId: baseRecord?.outletId ?? employee?.outletId ?? outlets[0]?.id ?? "outlet-1",
      shiftKey: baseRecord?.shiftKey ?? employee?.shiftKey ?? "shift1",
      checkIn: clockInputValue(inRecord?.time),
      checkOut: clockInputValue(outRecord?.time),
      status: baseRecord?.status ?? "Tepat waktu",
      lateMinutes: attendanceLateMinutes(
        inRecord,
        outlets.find((outlet) => outlet.id === (baseRecord?.outletId ?? employee?.outletId)),
      ),
      noteType:
        noteRecord?.type === "Izin" || noteRecord?.type === "Cuti"
          ? noteRecord.type
          : "",
      noteText: noteRecord?.attendanceNote ?? "",
      reason: "",
    });
    setCrudModal({ type: "attendance", mode: "edit" });
  }

  async function saveAttendanceEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!attendanceEditDraft.employeeId || !attendanceEditDraft.workDate) return;
    if (attendanceEditDraft.reason.trim().length < 8) {
      setUiError("Alasan perubahan minimal 8 karakter.");
      return;
    }

    const dayRecords = attendance.filter(
      (record) =>
        record.employeeId === attendanceEditDraft.employeeId &&
        (record.workDate ?? dateKey(record.time)) === attendanceEditDraft.workDate,
    );
    const existingInRecord = dayRecords.find((record) => record.type === "Masuk");
    const existingOutRecord = [...dayRecords]
      .reverse()
      .find((record) => record.type === "Pulang");
    const existingNoteRecord = dayRecords.find(
      (record) => record.type === "Izin" || record.type === "Cuti",
    );
    const editedOutlet = outlets.find((outlet) => outlet.id === attendanceEditDraft.outletId);
    const editedRegion = regions.find((region) => region.id === editedOutlet?.regionId);
    const hasNote = attendanceEditDraft.noteType === "Izin" || attendanceEditDraft.noteType === "Cuti";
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
      computedStatus === "Ditolak" ? 0 : payrollLatePenalty(normalizedLateMinutes);

    const editedRecords: AttendanceRecord[] = [];

    if (attendanceEditDraft.noteType === "Izin" || attendanceEditDraft.noteType === "Cuti") {
      editedRecords.push({
        ...(existingNoteRecord ?? {}),
        antiSpoofScore: existingNoteRecord?.antiSpoofScore ?? 100,
        attendanceNote: attendanceEditDraft.noteText.trim(),
        dailyBaseSalary: Number(editedRegion?.dailyBaseSalary) || 0,
        deduction: 0,
        employeeId: attendanceEditDraft.employeeId,
        faceStatus: existingNoteRecord?.faceStatus ?? "Diubah admin",
        id:
          existingNoteRecord?.id ??
          `att-edit-${attendanceEditDraft.employeeId}-${attendanceEditDraft.noteType.toLowerCase()}-${attendanceEditDraft.workDate}`,
        lateMinutes: 0,
        locationStatus: existingNoteRecord?.locationStatus ?? "Diubah admin",
        outletId: attendanceEditDraft.outletId,
        regionId: editedOutlet?.regionId,
        regionName: editedRegion?.name ?? "",
        shiftKey: detectedShiftKey,
        shiftStart: editedShift?.start,
        shiftEnd: editedShift?.end,
        status: "Tepat waktu",
        time: localDateTimeIso(
          attendanceEditDraft.workDate,
          "00:00",
          editedOutlet?.timezone,
        ),
        type: attendanceEditDraft.noteType,
      });
    }

    if (!hasNote && hasCheckIn) {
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
        dailyBaseSalary: Number(editedRegion?.dailyBaseSalary) || 0,
        outletId: attendanceEditDraft.outletId,
        regionId: editedOutlet?.regionId,
        regionName: editedRegion?.name ?? "",
        shiftKey: detectedShiftKey,
        shiftStart: editedShift?.start,
        shiftEnd: editedShift?.end,
        status: computedStatus,
        time: localDateTimeIso(
          attendanceEditDraft.workDate,
          attendanceEditDraft.checkIn,
          editedOutlet?.timezone,
        ),
        type: "Masuk",
      });
    }

    if (!hasNote && hasCheckOut) {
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
        dailyBaseSalary:
          Number(existingInRecord?.dailyBaseSalary) ||
          Number(editedRegion?.dailyBaseSalary) ||
          0,
        outletId: attendanceEditDraft.outletId,
        regionId: existingInRecord?.regionId ?? editedOutlet?.regionId,
        regionName: existingInRecord?.regionName ?? editedRegion?.name ?? "",
        shiftKey: detectedShiftKey,
        shiftStart: existingInRecord?.shiftStart ?? editedShift?.start,
        shiftEnd: existingInRecord?.shiftEnd ?? editedShift?.end,
        status: computedStatus,
        time: localDateTimeIso(
          attendanceEditDraft.workDate,
          attendanceEditDraft.checkOut,
          editedOutlet?.timezone,
        ),
        type: "Pulang",
      });
    }

    if (editedRecords.length === 0) {
      setUiError("Isi jam masuk, jam pulang, izin, atau cuti sebelum menyimpan.");
      return;
    }
    setUiError("");
    try {
      const payload = await adminApiRequest<{ records: AttendanceRecord[] }>(
        "/api/attendance",
        {
          body: JSON.stringify({
            employeeId: attendanceEditDraft.employeeId,
            reason: attendanceEditDraft.reason.trim(),
            records: editedRecords,
            workDate: attendanceEditDraft.workDate,
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        },
      );
      setAttendance((current) => [
        ...payload.records,
        ...current.filter(
          (record) =>
            !(
              record.employeeId === attendanceEditDraft.employeeId &&
              (record.workDate ?? dateKey(record.time)) === attendanceEditDraft.workDate
            ),
        ),
      ]);
      setAttendanceEditDraft(emptyAttendanceEditDraft);
      setCrudModal(null);
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Penyesuaian absensi gagal.");
    }
  }

  function closeCrudModal() {
    setCrudModal(null);
    setOutletLocationNote("");
    setOutletLocationTone("info");
    setOutletLocationQuery("");
    setOutletLocationResults([]);
    setOutletLocationSearching(false);
    setEditingEmployee(null);
    setEditingAdmin(null);
    setEditingOutlet(null);
    setEditingRegion(null);
    setEditingPosition(null);
    setEmployeeDraft(emptyEmployee);
    setEmployeePinDraft("");
    setAdminDraft(emptyAdmin);
    setAdminPasswordDraft("");
    setOutletDraft(emptyOutlet);
    setRegionDraft(emptyRegion);
    setPositionDraft(emptyPosition);
    setAttendanceEditDraft(emptyAttendanceEditDraft);
  }

  function openEmployeeModal(employee?: Employee) {
    setEmployeePinDraft("");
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
      position: activePositions[0]?.name ?? "Karyawan",
    });
    setCrudModal({ type: "employee", mode: "create" });
  }

  function openOutletModal(outlet?: Outlet) {
    setOutletLocationNote("");
    setOutletLocationTone("info");
    setOutletLocationQuery(outlet?.address ?? "");
    setOutletLocationResults([]);
    setOutletLocationSearching(false);
    setOutletMapZoom(17);
    if (outlet) {
      setEditingOutlet(outlet.id);
      setOutletDraft(outlet);
      setCrudModal({ type: "outlet", mode: "edit" });
      return;
    }
    setEditingOutlet(null);
    setOutletDraft({
      ...emptyOutlet,
      regionId: activeRegions[0]?.id ?? "",
    });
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
      setOutletLocationTone("error");
      setOutletLocationNote("GPS tidak tersedia di browser ini.");
      return;
    }

    setOutletLocationTone("info");
    setOutletLocationNote("Mengambil lokasi perangkat dengan akurasi tinggi...");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = position.coords.latitude.toFixed(6);
        const longitude = position.coords.longitude.toFixed(6);
        setOutletDraft((draft) => ({
          ...draft,
          latitude,
          longitude,
        }));
        setOutletMapZoom(18);
        setOutletLocationTone("success");
        setOutletLocationNote(
          `Lokasi perangkat dipilih dengan akurasi ±${Math.round(position.coords.accuracy)} meter. Periksa titik pada peta, lalu simpan.`,
        );
      },
      (error) => {
        setOutletLocationTone("error");
        setOutletLocationNote(
          error.code === error.PERMISSION_DENIED
            ? "Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini, lalu coba kembali."
            : "Lokasi perangkat gagal ditemukan. Periksa GPS dan koneksi, lalu coba kembali.",
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  }

  async function searchOutletLocation() {
    const query = outletLocationQuery.trim();
    if (query.length < 3) {
      setOutletLocationTone("error");
      setOutletLocationNote("Masukkan minimal 3 karakter untuk mencari lokasi.");
      return;
    }
    setOutletLocationSearching(true);
    setOutletLocationResults([]);
    setOutletLocationTone("info");
    setOutletLocationNote("Mencari alamat dan tempat di Indonesia...");
    try {
      const payload = await adminApiRequest<{
        ok: true;
        results: LocationSearchResult[];
      }>(`/api/location/search?q=${encodeURIComponent(query)}`);
      setOutletLocationResults(payload.results);
      setOutletLocationNote(
        payload.results.length > 0
          ? `${payload.results.length} lokasi ditemukan. Pilih hasil yang paling sesuai.`
          : "Lokasi tidak ditemukan. Coba nama jalan, gedung, atau kecamatan yang lebih spesifik.",
      );
      setOutletLocationTone(payload.results.length > 0 ? "success" : "info");
    } catch (error) {
      setOutletLocationTone("error");
      setOutletLocationNote(
        error instanceof Error ? error.message : "Pencarian lokasi gagal.",
      );
    } finally {
      setOutletLocationSearching(false);
    }
  }

  function selectOutletLocation(result: LocationSearchResult) {
    const latitude = result.latitude.toFixed(6);
    const longitude = result.longitude.toFixed(6);
    setOutletDraft((draft) => ({
      ...draft,
      address: result.displayName,
      latitude,
      longitude,
    }));
    setOutletLocationQuery(result.displayName);
    setOutletLocationResults([]);
    setOutletMapZoom(18);
    setOutletLocationTone("success");
    setOutletLocationNote(
      `Titik dipilih: ${latitude}, ${longitude}. Klik peta untuk menyesuaikan posisi.`,
    );
  }
  function selectOutletMapPoint(event: MouseEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const tileX =
      outletMapTileX + (event.clientX - bounds.left - bounds.width / 2) / 256;
    const tileY =
      outletMapTileY + (event.clientY - bounds.top - bounds.height / 2) / 256;
    const latitude = clamp(tileYToLatitude(tileY, outletMapZoom), -90, 90);
    const longitude = clamp(tileXToLongitude(tileX, outletMapZoom), -180, 180);
    setOutletDraft((draft) => ({
      ...draft,
      latitude: latitude.toFixed(6),
      longitude: longitude.toFixed(6),
    }));
    setOutletLocationTone("success");
    setOutletLocationNote(
      `Titik peta diperbarui ke ${latitude.toFixed(6)}, ${longitude.toFixed(6)}.`,
    );
  }

  function openAdminModal(admin?: Admin) {
    setAdminPasswordDraft("");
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

  async function confirmDelete() {
    if (!crudModal || crudModal.type !== "delete") return;
    try {
      if (crudModal.entity === "employee") {
        const nextEmployees = employees.map((item) =>
          item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
        );
        await pushAdminMasterToApi({ employees: nextEmployees });
        setEmployees(nextEmployees);
      }
      if (crudModal.entity === "outlet") {
        const nextOutlets = outlets.map((item) =>
          item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
        );
        const nextActiveOutletId =
          nextOutlets.find((item) => item.status === "Aktif")?.id ?? "outlet-1";
        await pushAdminMasterToApi({ outlets: nextOutlets });
        setOutlets(nextOutlets);
        if (reportOutletId === crudModal.id) setReportOutletId(nextActiveOutletId);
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
        await pushAdminMasterToApi({ outlets: nextOutlets, regions: nextRegions });
        setRegions(nextRegions);
        setOutlets(nextOutlets);
      }
      if (crudModal.entity === "position") {
        const nextPositions = positions.map((item) =>
          item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
        );
        await pushAdminMasterToApi({ positions: nextPositions });
        setPositions(nextPositions);
      }
      if (crudModal.entity === "admin") {
        const nextAdmins = admins.map((item) =>
          item.id === crudModal.id ? { ...item, status: "Nonaktif" as const } : item,
        );
        await pushAdminMasterToApi({ admins: nextAdmins });
        setAdmins(nextAdmins);
      }
      setCrudModal(null);
      setUiError("");
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Perubahan status gagal disimpan.");
    }
  }

  if (!authReady) {
    return (
      <main className="login-shell">
        <section className="login-panel" aria-live="polite">
          <p className="eyebrow">Attendance Control</p>
          <h1>Memeriksa sesi admin…</h1>
        </section>
      </main>
    );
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
              karyawan, shift, laporan absensi, dan penggajian.
            </p>
          </div>
          <form className="login-form" onSubmit={handleLogin}>
            <label>
              Username
              <input
                value={loginUsername}
                onChange={(event) => setLoginUsername(event.target.value)}
                autoCapitalize="none"
                autoComplete="username"
                maxLength={64}
                required
              />
            </label>
            <label>
              Password
              <input
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                type="password"
                autoComplete="current-password"
                minLength={8}
                required
              />
            </label>
            {loginError ? <p className="form-error">{loginError}</p> : null}
            <button className="primary-button" type="submit">
              Masuk dashboard
            </button>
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
          {ADMIN_NAV_GROUPS.map((group) => ({
            ...group,
            items: group.items.filter(([id]) => {
              if (id === "admin") return currentAdmin?.role === "Super Admin";
              if (
                id === "wilayah" ||
                id === "outlet" ||
                id === "posisi" ||
                id === "karyawan"
              ) {
                return currentAdmin?.role === "Super Admin" || currentAdmin?.role === "HR Admin";
              }
              return true;
            }),
          }))
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <div className="nav-group" key={group.title}>
                <p>{group.title}</p>
                <div className="nav-stack">
                  {group.items.map(([id, label]) => (
                    <button
                      className={visibleTab === id ? "nav-item active" : "nav-item"}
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
            <span className="date-chip">
              {new Intl.DateTimeFormat("id-ID", { dateStyle: "long" }).format(new Date())}
            </span>
            <div>
              <p>Admin Control Panel</p>
              <h2>{tabTitle(visibleTab)}</h2>
            </div>
          </div>
          <div className="admin-pill">
            <span className="admin-avatar">
              {currentAdmin?.name.slice(0, 2).toUpperCase() ?? "AD"}
            </span>
            <div>
              <small>{currentAdmin?.role ?? "Admin"}</small>
              <strong>{currentAdmin?.outletScope ?? "-"}</strong>
            </div>
          </div>
        </header>
        {uiError ? <p className="form-error" role="alert">{uiError}</p> : null}

        {visibleTab === "dashboard" ? (
          <Dashboard
            attendance={visibleAttendance}
            employees={activeEmployees}
            metrics={metrics}
            outlets={outletSummary}
          />
        ) : null}

        {visibleTab === "laporan" ? (
          <AttendanceReport
            activeOutlets={activeOutlets}
            attendance={visibleAttendance}
            employees={activeEmployees}
            onEditAttendanceDay={openAttendanceEditModal}
            outlets={activeOutlets}
            regions={activeRegions}
            reportEmployeeDetailId={reportEmployeeDetailId}
            reportOutletId={activeReportOutletId}
            reportSalaryEmployeeId={reportSalaryEmployeeId}
            reportSalaryPeriodStartKey={reportSalaryPeriodStartKey}
            reportSheet={reportSheet}
            setReportEmployeeDetailId={setReportEmployeeDetailId}
            setReportOutletId={setReportOutletId}
            setReportSalaryEmployeeId={setReportSalaryEmployeeId}
            setReportSalaryPeriodStartKey={setReportSalaryPeriodStartKey}
            setReportSheet={setReportSheet}
          />
        ) : null}


        {visibleTab === "karyawan" ? (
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
                    {activeEmployees.map((employee) => {
                      const outlet = activeOutlets.find((item) => item.id === employee.outletId);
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

        {visibleTab === "wilayah" ? (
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

        {visibleTab === "posisi" ? (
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
                        (employee) =>
                          employee.position === position.name &&
                          employee.status !== "Nonaktif",
                      ).length;
                      return (
                        <tr key={position.id}>
                          <td>
                            <strong>{position.name}</strong>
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

        {visibleTab === "outlet" ? (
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

        {visibleTab === "admin" ? (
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
                    {activeAdmins.map((admin) => (
                      <tr key={admin.id}>
                        <td>
                          <strong>{admin.name}</strong>
                          <small>{admin.username}</small>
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
                maxLength={10}
                pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}"
                placeholder="dd/mm/yyyy"
                value={employeeDraft.birthDate}
                onChange={(event) =>
                  setEmployeeDraft({
                    ...employeeDraft,
                    birthDate: formatBirthDateInput(event.target.value),
                  })
                }
              />
            </label>
            <label>
              {crudModal.mode === "edit" ? "PIN baru (opsional)" : "PIN absensi"}
              <input
                autoComplete="new-password"
                inputMode="numeric"
                maxLength={12}
                minLength={6}
                pattern="[0-9]{6,12}"
                required={crudModal.mode === "create"}
                type="password"
                value={employeePinDraft}
                onChange={(event) =>
                  setEmployeePinDraft(
                    event.target.value.replace(/\D/g, "").slice(0, 12),
                  )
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
            <label>
              Jendela deteksi shift (menit)
              <input
                max={720}
                min={15}
                required
                type="number"
                value={outletDraft.shiftDetectionWindowMinutes}
                onChange={(event) =>
                  setOutletDraft({
                    ...outletDraft,
                    shiftDetectionWindowMinutes: Number(event.target.value),
                  })
                }
              />
            </label>
            <section
              aria-labelledby="outlet-location-heading"
              className="outlet-location-editor span-two"
            >
              <div className="outlet-location-heading">
                <div>
                  <h3 id="outlet-location-heading">Titik lokasi outlet</h3>
                  <p>Cari alamat, gunakan GPS perangkat, atau klik langsung pada peta.</p>
                </div>
                <span>{outletDraft.radius} m radius absensi</span>
              </div>

              <div className="outlet-location-search">
                <div className="location-search-form">
                  <label htmlFor="outlet-location-query">Cari alamat atau nama tempat</label>
                  <div>
                    <input
                      autoComplete="off"
                      id="outlet-location-query"
                      placeholder="Contoh: Malioboro Mall, Yogyakarta"
                      value={outletLocationQuery}
                      onChange={(event) => setOutletLocationQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        void searchOutletLocation();
                      }}
                    />
                    <button
                      disabled={outletLocationSearching}
                      onClick={() => void searchOutletLocation()}
                      type="button"
                    >
                      <svg aria-hidden="true" viewBox="0 0 24 24">
                        <circle cx="11" cy="11" r="7" />
                        <path d="m16 16 4 4" />
                      </svg>
                      {outletLocationSearching ? "Mencari..." : "Cari lokasi"}
                    </button>
                  </div>
                </div>
                {outletLocationResults.length > 0 ? (
                  <div aria-label="Hasil pencarian lokasi" className="location-search-results">
                    {outletLocationResults.map((result) => (
                      <button
                        key={`${result.latitude}-${result.longitude}`}
                        onClick={() => selectOutletLocation(result)}
                        type="button"
                      >
                        <span className="location-result-pin" aria-hidden="true" />
                        <span>
                          <strong>{result.displayName.split(",")[0]}</strong>
                          <small>{result.displayName}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="outlet-location-actions">
                <button
                  className="location-device-button"
                  onClick={useDeviceLocationForOutlet}
                  type="button"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="3" />
                    <circle cx="12" cy="12" r="7" />
                    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                  </svg>
                  <span>
                    <strong>Gunakan lokasi perangkat</strong>
                    <small>Ambil titik GPS dengan akurasi tinggi</small>
                  </span>
                </button>
                <div
                  aria-live="polite"
                  className={`outlet-location-status ${outletLocationTone}`}
                >
                  <span className="location-status-dot" aria-hidden="true" />
                  <span>
                    <strong>
                      {outletLocationTone === "success"
                        ? "Titik lokasi siap"
                        : outletLocationTone === "error"
                          ? "Lokasi perlu diperiksa"
                          : "Petunjuk lokasi"}
                    </strong>
                    <small>
                      {outletLocationNote ||
                        "Titik dapat diperhalus dengan mengeklik posisi yang tepat pada peta."}
                    </small>
                  </span>
                </div>
              </div>

              <div className="outlet-map-preview">
                <div aria-label="Peta lokasi dan radius outlet" className="outlet-map-canvas">
                  <div aria-hidden="true" className="map-tile-layer" style={outletMapLayerStyle}>
                    {outletMapTiles.map((tile) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        alt=""
                        className="map-tile"
                        draggable={false}
                        key={tile.key}
                        src={`https://tile.openstreetmap.org/${outletMapZoom}/${tile.x}/${tile.y}.png`}
                        style={{
                          left: `${tile.column * 256}px`,
                          top: `${tile.row * 256}px`,
                        }}
                      />
                    ))}
                  </div>
                  {outletDraftCoordinatesValid ? (
                    <>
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
                    </>
                  ) : null}
                  <button
                    aria-label="Pilih titik outlet pada peta"
                    className="map-click-surface"
                    onClick={selectOutletMapPoint}
                    type="button"
                  />
                  <div className="map-zoom-control" aria-label="Kontrol zoom peta outlet">
                    <button
                      aria-label="Perbesar peta outlet"
                      onClick={() => setOutletMapZoom((zoom) => clamp(zoom + 1, 3, 19))}
                      type="button"
                    >
                      +
                    </button>
                    <span>{outletMapZoom}</span>
                    <button
                      aria-label="Perkecil peta outlet"
                      onClick={() => setOutletMapZoom((zoom) => clamp(zoom - 1, 3, 19))}
                      type="button"
                    >
                      −
                    </button>
                  </div>
                  <div className="map-coordinate-chip">
                    <strong>
                      {outletDraftCoordinatesValid
                        ? `${outletMapCenter.latitude.toFixed(6)}, ${outletMapCenter.longitude.toFixed(6)}`
                        : "Titik belum dipilih"}
                    </strong>
                    <span>Klik peta untuk memindahkan titik</span>
                  </div>
                  <a
                    className="map-attribution"
                    href="https://www.openstreetmap.org/copyright"
                    rel="noreferrer"
                    target="_blank"
                  >
                    © OpenStreetMap
                  </a>
                </div>
              </div>
            </section>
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
                key={`region-salary-${editingRegion ?? "create"}-${regionDraft.dailyBaseSalary}`}
                required
                inputMode="numeric"
                name="dailyBaseSalary"
                defaultValue={rupiahInputValue(regionDraft.dailyBaseSalary)}
                onInput={(event) => formatRupiahInputElement(event.currentTarget)}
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
              Username
              <input
                autoCapitalize="none"
                maxLength={64}
                required
                value={adminDraft.username}
                onChange={(event) =>
                  setAdminDraft({ ...adminDraft, username: event.target.value })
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
                onChange={(event) => {
                  const role = event.target.value as AdminRole;
                  setAdminDraft({
                    ...adminDraft,
                    outletScope:
                      role === "Outlet Manager" &&
                      (adminDraft.outletScope === "Semua outlet" ||
                        adminDraft.outletScope === "all")
                        ? (activeOutlets[0]?.id ?? "")
                        : adminDraft.outletScope,
                    role,
                  });
                }}
              >
                <option>Super Admin</option>
                <option>HR Admin</option>
                <option>Outlet Manager</option>
              </select>
            </label>
            <label>
              Scope outlet
              <select
                required
                value={adminDraft.outletScope}
                onChange={(event) =>
                  setAdminDraft({ ...adminDraft, outletScope: event.target.value })
                }
              >
                {adminDraft.role !== "Outlet Manager" ? <option>Semua outlet</option> : null}
                {activeOutlets.map((outlet) => (
                  <option key={outlet.id} value={outlet.id}>{outlet.name}</option>
                ))}
              </select>
            </label>
            <label>
              {crudModal.mode === "edit" ? "Password baru (opsional)" : "Password"}
              <input
                autoComplete="new-password"
                minLength={12}
                required={crudModal.mode === "create"}
                type="password"
                value={adminPasswordDraft}
                onChange={(event) => setAdminPasswordDraft(event.target.value)}
              />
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

      {crudModal?.type === "attendance" ? (
        <CrudModalShell title="Edit absensi & keterangan" onClose={closeCrudModal}>
          <form className="form-grid modal-form" onSubmit={saveAttendanceEdit}>
            <label>
              Jam masuk
              <input
                disabled={attendanceEditDraft.noteType !== ""}
                type="time"
                value={attendanceEditDraft.checkIn}
                onChange={(event) =>
                  setAttendanceEditDraft({
                    ...attendanceEditDraft,
                    checkIn: event.target.value,
                    noteType: "",
                    noteText: "",
                  })
                }
              />
            </label>
            <label>
              Jam pulang
              <input
                disabled={attendanceEditDraft.noteType !== ""}
                type="time"
                value={attendanceEditDraft.checkOut}
                onChange={(event) =>
                  setAttendanceEditDraft({
                    ...attendanceEditDraft,
                    checkOut: event.target.value,
                    noteType: "",
                    noteText: "",
                  })
                }
              />
            </label>
            <label>
              Keterangan
              <select
                value={attendanceEditDraft.noteType}
                onChange={(event) =>
                  setAttendanceEditDraft({
                    ...attendanceEditDraft,
                    checkIn: event.target.value ? "" : attendanceEditDraft.checkIn,
                    checkOut: event.target.value ? "" : attendanceEditDraft.checkOut,
                    noteType: event.target.value as AttendanceNoteType,
                  })
                }
              >
                <option value="">Absensi biasa</option>
                <option value="Izin">Izin</option>
                <option value="Cuti">Cuti</option>
              </select>
            </label>
            <label className="span-two">
              Catatan keterangan
              <textarea
                disabled={attendanceEditDraft.noteType === ""}
                placeholder="Contoh: izin keluarga, cuti tahunan, sakit, dll"
                value={attendanceEditDraft.noteText}
                onChange={(event) =>
                  setAttendanceEditDraft({
                    ...attendanceEditDraft,
                    noteText: event.target.value,
                  })
                }
              />
            </label>
            <label className="span-two">
              Alasan perubahan
              <textarea
                minLength={8}
                placeholder="Jelaskan alasan koreksi untuk audit trail"
                required
                value={attendanceEditDraft.reason}
                onChange={(event) =>
                  setAttendanceEditDraft({
                    ...attendanceEditDraft,
                    reason: event.target.value,
                  })
                }
              />
            </label>
            <p className="hint span-two">
              Jika memilih Izin/Cuti, jam masuk dan pulang hari tersebut akan
              dikosongkan. Izin tidak dibayar, sedangkan Cuti tetap mendapat
              gaji pokok harian.
            </p>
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
  reportSalaryEmployeeId,
  reportSalaryPeriodStartKey,
  reportSheet,
  setReportEmployeeDetailId,
  setReportOutletId,
  setReportSalaryEmployeeId,
  setReportSalaryPeriodStartKey,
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
  reportSalaryEmployeeId: string | null;
  reportSalaryPeriodStartKey: string;
  reportSheet: AdminReportSheet;
  setReportEmployeeDetailId: (value: string | null) => void;
  setReportOutletId: (value: string) => void;
  setReportSalaryEmployeeId: (value: string | null) => void;
  setReportSalaryPeriodStartKey: (
    value: string | ((currentValue: string) => string),
  ) => void;
  setReportSheet: (value: AdminReportSheet) => void;
}) {
  const selectedSalaryEmployeeId = reportSalaryEmployeeId;
  const salaryPeriodStartKey = reportSalaryPeriodStartKey;
  const setSelectedSalaryEmployeeId = setReportSalaryEmployeeId;
  const setSalaryPeriodStartKey = setReportSalaryPeriodStartKey;
  const selectedReportEmployee = employees.find(
    (employee) => employee.id === reportEmployeeDetailId,
  );
  const selectedSalaryPeriod = useMemo(
    () => salaryPeriodFromStartKey(salaryPeriodStartKey),
    [salaryPeriodStartKey],
  );
  const salaryPeriod = selectedSalaryPeriod.key;
  const salaryPeriodLabel = selectedSalaryPeriod.label;

  const employeeDetailRows = useMemo(() => {
    if (!reportEmployeeDetailId) return [];
    const groups = new Map<string, AttendanceRecord[]>();

    attendance
      .filter((record) => record.employeeId === reportEmployeeDetailId)
      .forEach((record) => {
        const key = dateKey(record.time);
        groups.set(key, [...(groups.get(key) ?? []), record]);
      });

    return selectedSalaryPeriod.days.map((day) => {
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
          shiftName: "-",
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
      const noteRecord = sortedRecords.find(
        (record) => record.type === "Izin" || record.type === "Cuti",
      );
      const baseRecord = inRecord ?? outRecord ?? noteRecord ?? sortedRecords[0];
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
      const lateMinutes = attendanceLateMinutes(inRecord, outlet);
      const note = noteRecord
        ? noteRecord.attendanceNote
          ? `${noteRecord.type}: ${noteRecord.attendanceNote}`
          : noteRecord.type
        : rejectedRecord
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
        earlyLeaveMinutes: noteRecord ? null : earlyLeaveMinutes,
        inRecord,
        inTime: noteRecord ? "-" : clockOnlyLabel(inRecord?.time),
        lateMinutes: noteRecord ? null : lateMinutes,
        note,
        outRecord,
        outletName: outlet?.name ?? "-",
        outTime: noteRecord ? "-" : clockOnlyLabel(outRecord?.time),
        shiftName: noteRecord ? "-" : attendanceShiftLabel(baseRecord.shiftKey),
      };
    });
  }, [attendance, outlets, reportEmployeeDetailId, selectedSalaryPeriod.days]);

  const outletRows = useMemo(() => {
    const groups = new Map<string, AttendanceRecord[]>();

    attendance
      .filter((record) => record.outletId === reportOutletId)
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
        const noteRecord = sortedRecords.find(
          (record) => record.type === "Izin" || record.type === "Cuti",
        );
        const baseRecord = inRecord ?? outRecord ?? noteRecord ?? sortedRecords[0];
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
        const lateMinutes = attendanceLateMinutes(inRecord, outlet);
        const note = noteRecord
          ? noteRecord.attendanceNote
            ? `${noteRecord.type}: ${noteRecord.attendanceNote}`
            : noteRecord.type
          : rejectedRecord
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
          inTime: noteRecord ? "-" : clockOnlyLabel(inRecord?.time),
          lateMinutes: noteRecord ? 0 : lateMinutes,
          note,
          outRecord,
          shiftName: noteRecord ? "-" : attendanceShiftLabel(baseRecord.shiftKey),
          outTime: noteRecord ? "-" : clockOnlyLabel(outRecord?.time),
          earlyLeaveMinutes: noteRecord ? null : earlyLeaveMinutes,
        };
      })
      .sort((first, second) => second.dateSort.localeCompare(first.dateSort));
  }, [attendance, employees, outlets, reportOutletId]);

  const salaryRows = useMemo(() => {
    const periodDays = selectedSalaryPeriod.days;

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

      const days = periodDays.map((day) => {
        const records = groups.get(day.key) ?? [];
        const sortedRecords = [...records].sort(
          (first, second) =>
            new Date(first.time).getTime() - new Date(second.time).getTime(),
        );
        const inRecord = sortedRecords.find((record) => record.type === "Masuk");
        const noteRecord = sortedRecords.find(
          (record) => record.type === "Izin" || record.type === "Cuti",
        );
        const baseRecord = inRecord ?? noteRecord ?? sortedRecords[0];
        const attendanceOutlet =
          outlets.find((outlet) => outlet.id === baseRecord?.outletId) ??
          employeeOutlet;
        const attendanceRegion = regions.find(
          (region) => region.id === attendanceOutlet?.regionId,
        );
        const snapshotDailySalary = Number(baseRecord?.dailyBaseSalary);
        const dailySalary = Number.isFinite(snapshotDailySalary) && snapshotDailySalary > 0
          ? snapshotDailySalary
          : attendanceRegion?.dailyBaseSalary ?? defaultDailySalary;
        const rejectedRecord = sortedRecords.find(
          (record) => record.status === "Ditolak",
        );
        const isLeave = noteRecord?.type === "Cuti";
        const isPermission = noteRecord?.type === "Izin";
        const hasValidCheckIn = Boolean(inRecord) && !rejectedRecord;
        const lateMinutes = hasValidCheckIn
          ? attendanceLateMinutes(inRecord, attendanceOutlet)
          : 0;
        const lateDeduction = hasValidCheckIn ? payrollLatePenalty(lateMinutes) : 0;
        const salaryPaid = isLeave
          ? dailySalary
          : hasValidCheckIn
          ? payrollPaidSalary(lateMinutes, dailySalary)
          : 0;
        const lostBaseSalary =
          hasValidCheckIn && !isPermission
            ? payrollLostBaseSalary(lateMinutes, dailySalary)
            : 0;
        const netSalary = payrollNetSalary(salaryPaid, lateDeduction);
        const status = isLeave
          ? "Cuti"
          : isPermission
            ? "Izin"
            : payrollStatus(lateMinutes, hasValidCheckIn);

        return {
          date: day.label,
          dateKey: day.key,
          dailySalary,
          isPresent: hasValidCheckIn,
          isLeave,
          isPermission,
          lateDeduction,
          lateMinutes,
          lostBaseSalary,
          netSalary,
          outletName: attendanceOutlet?.name ?? "-",
          regionName:
            baseRecord?.regionName ||
            attendanceRegion?.name ||
            employeeRegion?.name ||
            "-",
          salaryPaid,
          shiftKey: hasValidCheckIn ? inRecord?.shiftKey : null,
          shiftName: hasValidCheckIn ? attendanceShiftLabel(inRecord?.shiftKey) : "-",
          status,
        };
      });

      const paidDays = days.filter((day) => day.salaryPaid > 0).length;
      const paidSalaryDays = days.filter((day) => day.salaryPaid > 0);
      const lateDays = days.filter((day) => day.lateDeduction > 0);
      const permissionDays = days.filter((day) => day.isPermission);
      const leaveDays = days.filter((day) => day.isLeave);
      const absentDays = days.filter((day) => day.status === "Tidak masuk");
      const latePenaltyDays = lateDays.length;
      const grossSalary = days.reduce((sum, day) => sum + day.salaryPaid, 0);
      const lateDeductions = days.reduce((sum, day) => sum + day.lateDeduction, 0);
      const lostBaseSalary = days.reduce((sum, day) => sum + day.lostBaseSalary, 0);
      const netSalary = days.reduce((sum, day) => sum + day.netSalary, 0);
      const shiftMorningDays = days.filter(
        (day) => day.shiftKey === "shift1" && day.isPresent,
      ).length;
      const shiftAfternoonDays = days.filter(
        (day) => day.shiftKey === "shift2" && day.isPresent,
      ).length;

      return {
        absentDays,
        dailyBaseSalary: defaultDailySalary,
        days,
        employee,
        grossSalary,
        lateDays,
        lateDeductions,
        latePenaltyDays,
        leaveDays,
        lostBaseSalary,
        netSalary,
        outletName: employeeOutlet?.name ?? "-",
        paidDays,
        paidSalaryDays,
        permissionDays,
        regionName: employeeRegion?.name ?? "-",
        shiftAfternoonDays,
        shiftMorningDays,
      };
    });
  }, [attendance, employees, outlets, regions, selectedSalaryPeriod.days]);

  const selectedSalaryRow =
    salaryRows.find((row) => row.employee.id === selectedSalaryEmployeeId) ?? null;
  const showOutletReport = false;
  const reportPeriodControls = (
    <div className="salary-period-controls">
      <button
        aria-label="Periode sebelumnya"
        className="period-step"
        onClick={() => {
          setSalaryPeriodStartKey((startKey) =>
            shiftSalaryPeriodStartKey(startKey, -1),
          );
          setSelectedSalaryEmployeeId(null);
        }}
        type="button"
      >
        ‹
      </button>
      <div className="period-toggle" role="tablist" aria-label="Periode laporan">
        <button
          className={salaryPeriod === "period1" ? "active" : ""}
          onClick={() => {
            setSalaryPeriodStartKey(
              salaryPeriodStartKeyForPayrollMonth(
                "period1",
                selectedSalaryPeriod.payrollMonth,
              ),
            );
            setSelectedSalaryEmployeeId(null);
          }}
          type="button"
        >
          Periode 1
          <small>29–13</small>
        </button>
        <button
          className={salaryPeriod === "period2" ? "active" : ""}
          onClick={() => {
            setSalaryPeriodStartKey(
              salaryPeriodStartKeyForPayrollMonth(
                "period2",
                selectedSalaryPeriod.payrollMonth,
              ),
            );
            setSelectedSalaryEmployeeId(null);
          }}
          type="button"
        >
          Periode 2
          <small>14–28</small>
        </button>
      </div>
      <button
        aria-label="Periode berikutnya"
        className="period-step"
        onClick={() => {
          setSalaryPeriodStartKey((startKey) =>
            shiftSalaryPeriodStartKey(startKey, 1),
          );
          setSelectedSalaryEmployeeId(null);
        }}
        type="button"
      >
        ›
      </button>
    </div>
  );

  if (reportSheet === "salary" && selectedSalaryRow) {
    return (
      <section className="content-grid salary-detail-page">
        <DataPanel
          actions={
            <div className="salary-detail-actions">
              <button
                className="ghost-button"
                onClick={() => setSelectedSalaryEmployeeId(null)}
                type="button"
              >
                Kembali ke daftar gaji
              </button>
              <button
                className="primary-button"
                onClick={() => window.print()}
                type="button"
              >
                Cetak slip gaji
              </button>
            </div>
          }
          title={`Detail gaji ${selectedSalaryRow.employee.name}`}
        >
          <div className="salary-slip">
            <div className="salary-slip-header">
              <div>
                <p className="eyebrow">Periode</p>
                <h3>{salaryPeriodLabel}</h3>
                <span>
                  {selectedSalaryRow.regionName} · {selectedSalaryRow.outletName}
                </span>
              </div>
              <div>
                <small>Total diterima</small>
                <strong>{currency(selectedSalaryRow.netSalary)}</strong>
              </div>
            </div>
            <div className="salary-print-slip" aria-label="Ringkasan slip gaji">
              <div className="salary-print-slip-title">
                <p>Slip gaji</p>
                <h3>{selectedSalaryRow.employee.name}</h3>
                <span>{salaryPeriodLabel}</span>
              </div>
              <div className="salary-print-lines">
                <div>
                  <span>Gaji dibayar</span>
                  <strong>
                    {selectedSalaryRow.paidDays} × {currency(selectedSalaryRow.dailyBaseSalary)}
                  </strong>
                  <b>{currency(selectedSalaryRow.grossSalary)}</b>
                </div>
                <div>
                  <span>Potongan telat</span>
                  <strong>{selectedSalaryRow.latePenaltyDays} hari terlambat</strong>
                  <b>{currency(selectedSalaryRow.lateDeductions)}</b>
                </div>
                <div className="salary-print-total">
                  <span>Total gaji</span>
                  <strong>Diterima karyawan</strong>
                  <b>{currency(selectedSalaryRow.netSalary)}</b>
                </div>
              </div>
            </div>
            <div className="salary-detail-grid">
              <article className="salary-detail-card primary">
                <span>Hari dibayar</span>
                <strong>{selectedSalaryRow.paidDays} × {currency(selectedSalaryRow.dailyBaseSalary)}</strong>
                <small>{currency(selectedSalaryRow.grossSalary)}</small>
              </article>
              <article className="salary-detail-card">
                <span>Rekap shift</span>
                <strong>
                  Pagi {selectedSalaryRow.shiftMorningDays} · Siang{" "}
                  {selectedSalaryRow.shiftAfternoonDays}
                </strong>
                <small>Berdasarkan absen masuk</small>
              </article>
              <article className="salary-detail-card">
                <span>Terlambat</span>
                <strong>{selectedSalaryRow.latePenaltyDays} hari</strong>
                <small>Potongan {currency(selectedSalaryRow.lateDeductions)}</small>
              </article>
              <article className="salary-detail-card">
                <span>Izin / Cuti / Tidak masuk</span>
                <strong>
                  Izin {selectedSalaryRow.permissionDays.length} · Cuti{" "}
                  {selectedSalaryRow.leaveDays.length}
                </strong>
                <small>Tidak masuk {selectedSalaryRow.absentDays.length} hari</small>
              </article>
              <article className="salary-detail-card total">
                <span>Total keseluruhan</span>
                <strong>{currency(selectedSalaryRow.netSalary)}</strong>
                <small>
                  Gaji dibayar {currency(selectedSalaryRow.grossSalary)} · Potongan telat{" "}
                  {currency(selectedSalaryRow.lateDeductions)}
                </small>
              </article>
            </div>
            <div className="table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Outlet</th>
                    <th>Shift</th>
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
                      <td>{day.shiftName}</td>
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
              Aturan: telat sampai 10 menit tetap dibayar penuh. Telat di atas 10
              menit dipotong Rp10.000. Telat di atas 20 menit membuat gaji pokok
              harian hari itu hangus.
            </p>
          </div>
        </DataPanel>
      </section>
    );
  }

  return (
    <section className="content-grid">
      <section className="panel report-nav-panel" aria-label="Navigasi laporan absensi">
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
            Karyawan
          </button>
          <button
            className={reportSheet === "salary" ? "sheet-tab active" : "sheet-tab"}
            onClick={() => {
              setReportSheet("salary");
              setReportEmployeeDetailId(null);
            }}
            type="button"
          >
            Gaji
          </button>
        </div>
      </section>

      {reportSheet === "employee" && !reportEmployeeDetailId ? (
        <DataPanel title="Daftar karyawan">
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
            <div className="salary-detail-actions">
              <button
                className="ghost-button"
                onClick={() => setReportEmployeeDetailId(null)}
                type="button"
              >
                Kembali ke sheet
              </button>
              {reportPeriodControls}
            </div>
          }
          title={`Absensi ${selectedReportEmployee?.name ?? "Karyawan"} · ${salaryPeriodLabel}`}
        >
          <div className="table-wrap">
            <table className="report-table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Outlet</th>
                  <th>Shift</th>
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
                    <td>{row.shiftName}</td>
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

      {showOutletReport && reportSheet === "outlet" ? (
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

          <DataPanel title="Laporan outlet">
            <div className="table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Karyawan</th>
                    <th>Tanggal</th>
                    <th>Shift</th>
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
                        <td>{row.shiftName}</td>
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
                      <td colSpan={10}>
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
          <DataPanel
            actions={reportPeriodControls}
            title={`Perhitungan gaji · ${salaryPeriodLabel}`}
          >
            <div className="table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>No</th>
                    <th>Karyawan</th>
                    <th>Total gaji</th>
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
                      <td>
                        <strong>{currency(row.netSalary)}</strong>
                      </td>
                      <td>
                        <button
                          className="mini-button"
                          onClick={() => setSelectedSalaryEmployeeId(row.employee.id)}
                          type="button"
                        >
                          Detail
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </DataPanel>

        </>
      ) : null}
    </section>
  );
}

function AttendanceEvidence({ record }: { record?: AttendanceRecord }) {
  if (!record) return <span className="evidence-empty">-</span>;
  const hasFaceEvidence = Boolean(
    record.evidenceKey || record.facePhoto || record.biometricStatus,
  );
  if (!hasFaceEvidence && evidenceLocationLabel(record) === "-") {
    return <span className="evidence-empty">-</span>;
  }

  return (
    <div className="attendance-evidence">
      {hasFaceEvidence ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt={`Foto absensi ${record.type}`}
          src={`/api/attendance/evidence/${encodeURIComponent(record.id)}`}
        />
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
