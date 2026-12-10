"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import type { AdminPrincipal } from "../db/auth-store";
import type { ApprovedAbsence } from "../db/workforce-store";

import {
  ADMIN_ACTIVE_TAB_STORAGE_KEY,
  ADMIN_REPORT_STATE_STORAGE_KEY,
  clearBrowserPreference,
  persistBrowserPreference,
} from "./admin-session";
import type { AdminTabId } from "./admin-session";
import { AdminMetric, AdminOverview } from "./operations/admin-overview";
import { AttendanceCalendar } from "./operations/attendance-calendar";
import { attendanceDayPunches, attendanceMonthBounds, buildAttendanceReport, type BulkAttendanceReport } from "./operations/attendance-report-model";
import { downloadAttendanceReport, downloadBulkAttendanceReport } from "./operations/attendance-report-xlsx";
import { DashboardPanel, type DashboardDestination } from "./operations/dashboard-panel";
import { RosterAdminPanel } from "./operations/roster-panel";
import { RequestsAdminPanel } from "./operations/requests-panel";
import { PayrollAdminPanel } from "./operations/payroll-panel";
import { outletShift, shiftLabels, type BaseShiftKey, type Shift, type ShiftKey } from "./operations/shifts";
import { dateInZone, formatDisplayDate, formatDisplayDateRange, isCalendarMonth, shiftCalendarMonth, shiftDate, zonedInstant } from "./operations/time";
import { PasswordInput } from "./password-input";
import { UiIcon } from "./ui-icon";
import type { UiIconName } from "./ui-icon";

type AttendanceType = "Masuk" | "Pulang" | "Izin" | "Cuti";
type AttendanceStatus = "Tepat waktu" | "Terlambat" | "Ditolak";
type AdminRole = "Super Admin" | "HR Admin" | "Outlet Manager";
type EmploymentStatus = "Aktif" | "Nonaktif";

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
  shifts: Record<BaseShiftKey, Shift>;
};

type Region = {
  id: string;
  code: string;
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
  shiftKey: BaseShiftKey;
  position: string;
  status: EmploymentStatus;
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

type MasterStatusEntity = "employee" | "region" | "position" | "outlet" | "admin";

type CrudModal =
  | { type: "employee"; mode: "create" | "edit" }
  | { type: "region"; mode: "create" | "edit" }
  | { type: "position"; mode: "create" | "edit" }
  | { type: "outlet"; mode: "create" | "edit" }
  | { type: "admin"; mode: "create" | "edit" }
  | { type: "attendance"; mode: "edit" }
  | {
      type: "master-status";
      entity: MasterStatusEntity;
      status: EmploymentStatus;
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
  biometricStatus?: "not-required" | "pending" | "rejected" | "verified";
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
  shiftStart?: string;
  shiftEnd?: string;
  checkIn: string;
  checkOut: string;
  reason: string;
};


const ADMIN_NAV_GROUPS: Array<{
  title: string;
  items: Array<[AdminTabId, string]>;
}> = [
  {
    title: "Operasional",
    items: [
      ["dashboard", "Dashboard"],
      ["kalender", "Kalender kehadiran"],
      ["roster", "Jadwal kerja"],
      ["pengajuan", "Cuti & persetujuan"],
      ["payroll", "Penggajian"],
    ],
  },
  {
    title: "Laporan",
    items: [
      ["laporan", "Laporan absensi"],
      ["laporan-lembur", "Laporan lembur"],
      ["laporan-payroll", "Laporan penggajian"],
    ],
  },
  {
    title: "Data master",
    items: [
      ["wilayah", "Wilayah"],
      ["outlet", "Outlet & shift"],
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

const NAV_ICONS: Record<AdminTabId, UiIconName> = {
  dashboard: "grid", kalender: "calendar", roster: "calendar", pengajuan: "file",
  payroll: "wallet", laporan: "chart", "laporan-lembur": "clock", "laporan-payroll": "file",
  wilayah: "location", outlet: "store", posisi: "briefcase", karyawan: "users", admin: "shield",
};


function SoraBrand() {
  return <div className="sora-brand">
    {/* The supplied raster wordmark is intentionally served without image optimization. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/sora-logo.png" alt="SORA Software" width="800" height="187" />
  </div>;
}

function adminCanOpenTab(admin: AdminPrincipal | null, tab: AdminTabId) {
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
  reason: "",
};

function currency(value: number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatBirthDateInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  const day = digits.slice(0, 2);
  const month = digits.slice(2, 4);
  const year = digits.slice(4, 8);

  return [day, month, year].filter(Boolean).join("/");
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

function clockInputValue(value: string | undefined, timeZone: string) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone,
  }).formatToParts(new Date(value));
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}


const reportDayFormatter = new Intl.DateTimeFormat("id-ID", {
  weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
});

type ReportMonth = { from: string; to: string; label: string; days: Array<{ key: string; label: string }> };
const noReportAbsences: ApprovedAbsence[] = [];

function attendanceReportMonth(month: string): ReportMonth {
  const { from, to, dayCount } = attendanceMonthBounds(month);
  return {
    from,
    to,
    label: formatDisplayDateRange(from, to),
    days: Array.from({ length: dayCount }, (_, index) => {
      const key = `${month}-${String(index + 1).padStart(2, "0")}`;
      return { key, label: reportDayFormatter.format(new Date(`${key}T00:00:00Z`)) };
    }),
  };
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
    status === "Belum tiba" ||
    status === "Sakit" ||
    status.includes("Tidak masuk") ||
    status.includes("Belum ada absensi") ||
    status.includes("Izin")
  ) {
    return "absent";
  }

  if (status === "Absen belum lengkap" || status.includes("Belum")) {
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

type MasterStatusView = "current" | "inactive" | "all";

type AdminAuthPayload = {
  admin: AdminPrincipal;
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

function fetchAdminMasterFromApi() {
  return adminApiRequest<AdminMasterPayload>("/api/master");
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
  initialAdmin,
  initialNow,
  initialReportEmployeeDetailId = null,
  initialReportMonth = null,
}: {
  initialActiveTab?: AdminTabId;
  initialAdmin: AdminPrincipal | null;
  initialNow: number;
  initialReportEmployeeDetailId?: string | null;
  initialReportMonth?: string | null;
}) {
  const [currentAdmin, setCurrentAdmin] = useState(initialAdmin);
  const isLoggedIn = currentAdmin !== null;
  const initialDates = useMemo(() => {
    const now = new Date(initialNow);
    return {
      jakarta: dateInZone(now, "Asia/Jakarta"),
      utc: now.toISOString().slice(0, 10),
    };
  }, [initialNow]);
  const [activeTab, setActiveTab] = useState<AdminTabId>(initialActiveTab);
  const [dashboardDestination, setDashboardDestination] = useState<DashboardDestination | null>(null);
  const adminCanvas = useRef<HTMLDivElement>(null);
  const [dashboardTools, setDashboardTools] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (dashboardDestination) adminCanvas.current?.focus();
  }, [dashboardDestination]);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const navigationToggle = useRef<HTMLButtonElement>(null);
  const navigationClose = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (navigationOpen) navigationClose.current?.focus();
  }, [navigationOpen]);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [uiError, setUiError] = useState("");
  const [outlets, setOutlets] = useState(outletsSeed);
  const [regions, setRegions] = useState(regionsSeed);
  const [positions, setPositions] = useState(positionsSeed);
  const [employees, setEmployees] = useState(employeesSeed);
  const [admins, setAdmins] = useState(adminsSeed);
  const [reportAttendance, setReportAttendance] = useState<{ query: string; records: AttendanceRecord[]; absences: ApprovedAbsence[]; error?: string } | null>(null);
  const [employeeStatusView, setEmployeeStatusView] = useState<MasterStatusView>("current");
  const [positionStatusView, setPositionStatusView] = useState<MasterStatusView>("current");
  const [regionStatusView, setRegionStatusView] = useState<MasterStatusView>("current");
  const [outletStatusView, setOutletStatusView] = useState<MasterStatusView>("current");
  const [adminStatusView, setAdminStatusView] = useState<MasterStatusView>("current");
  const [savingMasterStatus, setSavingMasterStatus] = useState(false);
  const [employeeDraft, setEmployeeDraft] =
    useState<Omit<Employee, "id">>(emptyEmployee);
  const [employeePinDraft, setEmployeePinDraft] = useState("");
  const [adminDraft, setAdminDraft] = useState<Omit<Admin, "id">>(emptyAdmin);
  const [adminPasswordDraft, setAdminPasswordDraft] = useState("");
  const [outletDraft, setOutletDraft] = useState<Omit<Outlet, "id">>(emptyOutlet);
  const fullShiftDraft = outletShift(outletDraft.shifts, "shiftFull");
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
  const [reportEmployeeDetailId, setReportEmployeeDetailId] = useState<string | null>(
    initialReportEmployeeDetailId,
  );
  const currentMonth = initialDates.jakarta.slice(0, 7);
  const [reportMonth, setReportMonth] = useState(
    () => initialReportMonth && initialReportMonth <= currentMonth ? initialReportMonth : currentMonth,
  );
  const reportRange = useMemo(() => attendanceReportMonth(reportMonth), [reportMonth]);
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
  const inactiveEmployeeCount = useMemo(
    () => employees.reduce((count, employee) => count + Number(employee.status === "Nonaktif"), 0),
    [employees],
  );
  const listedEmployees = employees.filter((employee) =>
    (employee.status === "Nonaktif") === (employeeStatusView === "inactive"),
  );
  const listedPositions = positions.filter((position) =>
    positionStatusView === "all" || (position.status === "Nonaktif") === (positionStatusView === "inactive"),
  );
  const activeAdmins = useMemo(
    () => admins.filter((admin) => admin.status === "Aktif"),
    [admins],
  );
  const listedRegions = regionStatusView === "inactive" ? regions.filter((region) => region.status === "Nonaktif") : activeRegions;
  const listedOutlets = outletStatusView === "inactive" ? outlets.filter((outlet) => outlet.status === "Nonaktif") : activeOutlets;
  const listedAdmins = adminStatusView === "inactive" ? admins.filter((admin) => admin.status === "Nonaktif") : activeAdmins;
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

  const visibleTab =
    currentAdmin && adminCanOpenTab(currentAdmin, activeTab) ? activeTab : "dashboard";
  const payrollReview = dashboardDestination?.tab === "pengajuan" ? dashboardDestination.payrollReview : undefined;

  useEffect(() => {
    if (!isLoggedIn) return;
    let active = true;
    void fetchAdminMasterFromApi()
      .then((master) => {
        if (!active) return;
        setEmployees(master.employees);
        setAdmins(master.admins);
        setOutlets(master.outlets);
        setPositions(master.positions);
        setRegions(master.regions);
      })
      .catch((error) => {
        if (active) setUiError(error instanceof Error ? error.message : "Data admin gagal dimuat.");
      });
    return () => { active = false; };
  }, [isLoggedIn]);

  const reportAttendanceQuery = useMemo(() => {
    if (!isLoggedIn || visibleTab !== "laporan" || !reportEmployeeDetailId) return null;
    return new URLSearchParams({
      from: reportRange.from,
      to: reportRange.to,
      employeeId: reportEmployeeDetailId,
      includeAbsences: "1",
    }).toString();
  }, [isLoggedIn, visibleTab, reportEmployeeDetailId, reportRange]);
  const currentReport = reportAttendance?.query === reportAttendanceQuery ? reportAttendance : null;
  const attendance = currentReport?.records ?? attendanceSeed;

  useEffect(() => {
    if (!reportAttendanceQuery) return;
    const controller = new AbortController();
    void adminApiRequest<{ records: AttendanceRecord[]; absences: ApprovedAbsence[] }>(`/api/attendance?${reportAttendanceQuery}`, { signal: controller.signal })
      .then(({ records, absences }) => {
        if (!controller.signal.aborted) setReportAttendance({ query: reportAttendanceQuery, records, absences });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setReportAttendance({
          query: reportAttendanceQuery, records: [], absences: [], error: error instanceof Error ? error.message : "Laporan absensi gagal dimuat.",
        });
      });
    return () => controller.abort();
  }, [reportAttendanceQuery]);

  useEffect(() => {
    if (!isLoggedIn) return;
    const reportState = JSON.stringify({
      employeeDetailId: reportEmployeeDetailId,
      month: reportMonth,
    });

    window.localStorage.setItem(ADMIN_REPORT_STATE_STORAGE_KEY, reportState);
    persistBrowserPreference(
      ADMIN_REPORT_STATE_STORAGE_KEY,
      reportState,
      60 * 60 * 24 * 30,
    );
  }, [isLoggedIn, reportEmployeeDetailId, reportMonth]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loggingIn) return;
    setLoggingIn(true);
    setLoginError("");
    setUiError("");
    try {
      const payload = await adminApiRequest<AdminAuthPayload>("/api/admin/auth/login", {
        body: JSON.stringify({ username: loginUsername, password: loginPassword }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      setCurrentAdmin(payload.admin);
      setLoginPassword("");
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Login gagal.");
    } finally {
      setLoggingIn(false);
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
    setNavigationOpen(false);
    setDashboardDestination(null);
    setReportAttendance(null);
    setEmployeeStatusView("current");
    setPositionStatusView("current");
    setActiveTab("dashboard");
    setReportEmployeeDetailId(null);
    setReportMonth(currentMonth);
  }

  function closeNavigation() {
    setNavigationOpen(false);
    navigationToggle.current?.focus();
  }

  function handleAdminTabChange(tab: AdminTabId, destination: DashboardDestination | null = null) {
    if (!adminCanOpenTab(currentAdmin, tab)) return;
    if (navigationOpen) closeNavigation();
    window.localStorage.setItem(ADMIN_ACTIVE_TAB_STORAGE_KEY, tab);
    persistBrowserPreference(
      ADMIN_ACTIVE_TAB_STORAGE_KEY,
      tab,
      60 * 60 * 24 * 30,
    );
    setDashboardDestination(destination);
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
        employees: [{ ...normalizedEmployeeDraft, id: employeeId }],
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
    const changedPosition = { ...normalizedPositionDraft, id: editingPosition ?? nextId("position") };
    const renamedEmployees = oldPositionName && oldPositionName !== changedPosition.name
      ? employees.filter((employee) => employee.position === oldPositionName).map((employee) => ({ ...employee, position: changedPosition.name }))
      : [];

    try {
      await pushAdminMasterToApi({
        ...(renamedEmployees.length ? { employees: renamedEmployees } : {}),
        positions: [changedPosition],
      });
      setPositions((items) => editingPosition
        ? items.map((item) => item.id === editingPosition ? changedPosition : item)
        : [changedPosition, ...items]);
      if (renamedEmployees.length) setEmployees((items) => items.map((item) =>
        item.position === oldPositionName ? { ...item, position: changedPosition.name } : item,
      ));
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
    const changedOutlet = { ...outletDraft, id: editingOutlet ?? nextId("outlet") };
    try {
      await pushAdminMasterToApi({ outlets: [changedOutlet] });
      const nextOutlets = editingOutlet
        ? outlets.map((item) => item.id === editingOutlet ? changedOutlet : item)
        : [changedOutlet, ...outlets];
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
    const normalizedRegionDraft = {
      ...regionDraft,
      code: regionDraft.code.trim() || nextRegionCode(regions),
      name: regionDraft.name.trim(),
    };
    const changedRegion = { ...normalizedRegionDraft, id: editingRegion ?? nextId("region") };
    const nextRegions = editingRegion
      ? regions.map((item) => item.id === editingRegion ? changedRegion : item)
      : [changedRegion, ...regions];

    try {
      await pushAdminMasterToApi({ regions: [changedRegion] });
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
    const dayRecords = attendance.filter(
      (record) => record.employeeId === employeeId && (record.workDate ?? dateKey(record.time)) === workDate,
    );
    const { checkIn, checkOut, rejectedIn, rejectedOut, noteRecord } = attendanceDayPunches(dayRecords);
    const inRecord = checkIn ?? rejectedIn;
    const outRecord = checkOut ?? rejectedOut;
    const baseRecord = checkIn ?? checkOut ?? noteRecord ?? rejectedIn ?? rejectedOut;
    const outletId = baseRecord?.outletId ?? employee?.outletId ?? outlets[0]?.id ?? "outlet-1";
    const outlet = outlets.find((item) => item.id === outletId);
    const timeZone = outlet?.timezone ?? "Asia/Jakarta";

    setAttendanceEditDraft({
      employeeId,
      workDate,
      outletId,
      shiftKey: baseRecord?.shiftKey ?? employee?.shiftKey ?? "shift1",
      shiftStart: baseRecord?.shiftStart,
      shiftEnd: baseRecord?.shiftEnd,
      checkIn: clockInputValue(inRecord?.time, timeZone),
      checkOut: clockInputValue(outRecord?.time, timeZone),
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

    const outlet = outlets.find((item) => item.id === attendanceEditDraft.outletId);
    if (!outlet) {
      setUiError("Outlet koreksi tidak tersedia.");
      return;
    }
    const shift = outletShift(outlet.shifts, attendanceEditDraft.shiftKey);
    const shiftStart = attendanceEditDraft.shiftStart ?? shift?.start;
    const shiftEnd = attendanceEditDraft.shiftEnd ?? shift?.end;
    const workDate = attendanceEditDraft.workDate;
    const timezone = outlet.timezone ?? "Asia/Jakarta";
    const records: Array<{outletId: string; shiftKey: ShiftKey; type: "Masuk" | "Pulang"; time: string}> = [];
    if (attendanceEditDraft.checkIn) records.push({
      outletId: outlet.id, shiftKey: attendanceEditDraft.shiftKey, type: "Masuk",
      time: new Date(zonedInstant(workDate, attendanceEditDraft.checkIn, timezone)).toISOString(),
    });
    if (attendanceEditDraft.checkOut) records.push({
      outletId: outlet.id, shiftKey: attendanceEditDraft.shiftKey, type: "Pulang",
      time: new Date(zonedInstant(
        shiftStart && shiftEnd && shiftEnd <= shiftStart && attendanceEditDraft.checkOut < shiftStart ? shiftDate(workDate, 1) : workDate,
        attendanceEditDraft.checkOut, timezone,
      )).toISOString(),
    });
    if (records.length === 0) {
      setUiError("Isi jam masuk atau pulang untuk mengajukan koreksi.");
      return;
    }
    setUiError("");
    try {
      await adminApiRequest(
        "/api/operations/requests",
        {
          body: JSON.stringify({
            action: "create",
            kind: "correction",
            employeeId: attendanceEditDraft.employeeId,
            reason: attendanceEditDraft.reason.trim(),
            records,
            startDate: workDate,
            endDate: workDate,
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        },
      );
      handleAdminTabChange("pengajuan");
      setAttendanceEditDraft(emptyAttendanceEditDraft);
      setCrudModal(null);
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Pengajuan koreksi gagal.");
    }
  }

  function closeCrudModal() {
    setCrudModal(null);
    setUiError("");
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

  function openMasterStatus(entity: MasterStatusEntity, item: { id: string; name: string; status: EmploymentStatus }) {
    setUiError("");
    setCrudModal({
      type: "master-status", entity, id: item.id, label: item.name,
      status: item.status === "Nonaktif" ? "Aktif" : "Nonaktif",
    });
  }

  async function confirmMasterStatus() {
    if (crudModal?.type !== "master-status" || savingMasterStatus) return;
    const { status } = crudModal;
    setSavingMasterStatus(true);
    try {
      if (crudModal.entity === "employee") {
        const employee = employees.find((item) => item.id === crudModal.id);
        if (!employee) return;
        const updated = { ...employee, status };
        await pushAdminMasterToApi({ employees: [updated] });
        setEmployees((items) => items.map((item) => item.id === updated.id ? updated : item));
      }
      if (crudModal.entity === "outlet") {
        const outlet = outlets.find((item) => item.id === crudModal.id);
        if (!outlet) return;
        const updated = { ...outlet, status };
        await pushAdminMasterToApi({ outlets: [updated] });
        setOutlets((items) => items.map((item) => item.id === updated.id ? updated : item));
      }
      if (crudModal.entity === "region") {
        const region = regions.find((item) => item.id === crudModal.id);
        if (!region) return;
        const updated = { ...region, status };
        await pushAdminMasterToApi({ regions: [updated] });
        setRegions((items) => items.map((item) => item.id === updated.id ? updated : item));
      }
      if (crudModal.entity === "position") {
        const position = positions.find((item) => item.id === crudModal.id);
        if (!position) return;
        const updated = { ...position, status };
        await pushAdminMasterToApi({ positions: [updated] });
        setPositions((items) => items.map((item) => item.id === updated.id ? updated : item));
      }
      if (crudModal.entity === "admin") {
        const admin = admins.find((item) => item.id === crudModal.id);
        if (!admin) return;
        const updated = { ...admin, status };
        await pushAdminMasterToApi({ admins: [updated] });
        setAdmins((items) => items.map((item) => item.id === updated.id ? updated : item));
      }
      setCrudModal(null);
      setUiError("");
    } catch (error) {
      setUiError(error instanceof Error ? error.message : "Perubahan status gagal disimpan.");
    } finally {
      setSavingMasterStatus(false);
    }
  }

  if (!currentAdmin) {
    return (
      <main className="login-shell">
        <section className="login-panel" aria-label="Login admin">
          <SoraBrand />
          <div className="login-credentials">
          <h1 className="login-title">Masuk admin</h1>
          <p className="login-intro">Gunakan akun admin SORA Anda.</p>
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
              Kata sandi
              <PasswordInput
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                autoComplete="current-password"
                minLength={8}
                required
                toggleLabel="kata sandi"
              />
            </label>
            {loginError ? <p className="form-error" role="alert">{loginError}</p> : null}
            <button className="primary-button" type="submit" disabled={loggingIn}>
              {loggingIn ? "Memeriksa…" : "Masuk"} <UiIcon name="arrow-right" size={18} />
            </button>
          </form>
          <a className="employee-entry" href="/absensi">
            Masuk sebagai karyawan <UiIcon name="arrow-right" size={16} />
          </a>
          </div>
        </section>
        <aside className="login-aside" aria-hidden="true">
          <div className="login-art-rings"><i/><i/><i/></div>
          <span className="login-aside-mark">SORA Attendance</span>
          <p className="login-aside-title">Absensi<br/><em>&amp; Payroll</em></p>
        </aside>
      </main>
    );
  }

  const sectionName = ADMIN_NAV_GROUPS.find(({ items }) => items.some(([id]) => id === visibleTab))?.title;
  const storedScope = currentAdmin.outletScope;
  const outletScopeLabel = !storedScope || storedScope === "all"
    ? "Semua outlet"
    : outlets.find((outlet) => outlet.id === storedScope)?.name ?? storedScope;

  return (
    <main className={`app-shell${navigationOpen ? " navigation-open" : ""}`} onKeyDown={(event) => {
      if (event.key === "Escape" && navigationOpen) closeNavigation();
    }}>
      {navigationOpen ? <button className="navigation-scrim" type="button" tabIndex={-1} aria-label="Tutup navigasi" onClick={closeNavigation} /> : null}
      <aside className="sidebar" id="admin-navigation">
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <SoraBrand />
            <button ref={navigationClose} className="sidebar-close" type="button" aria-label="Tutup navigasi" onClick={closeNavigation}><UiIcon name="close" /></button>
          </div>
        </div>
        <nav aria-label="Navigasi admin">
          {ADMIN_NAV_GROUPS.map((group) => ({
            ...group,
            items: group.items.filter(([id]) => adminCanOpenTab(currentAdmin, id)),
          }))
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <div className="nav-group" key={group.title}>
                <p>{group.title}</p>
                <div className="nav-stack">
                  {group.items.map(([id, label]) => (
                    <button
                      className="nav-item"
                      key={id}
                      onClick={() => handleAdminTabChange(id)}
                      type="button"
                      aria-current={visibleTab === id ? "page" : undefined}
                    >
                      <UiIcon name={NAV_ICONS[id]} size={18} /><span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </nav>
        <div className="sidebar-footer">
          <details className="sidebar-account-menu">
            <summary className="sidebar-account">
              <span className="sidebar-avatar" aria-hidden="true">{currentAdmin.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
              <span className="sidebar-account-name">
                <strong>{currentAdmin.name}</strong>
                <small>{currentAdmin.role}</small>
              </span>
              <UiIcon name="chevron-down" size={15} />
            </summary>
            <div className="sidebar-account-actions">
              <span><UiIcon name="store" size={16} />{outletScopeLabel}</span>
              <a href="/absensi"><UiIcon name="users" size={16} />Aplikasi karyawan</a>
              <button onClick={handleLogout} type="button"><UiIcon name="logout" size={16} />Keluar</button>
            </div>
          </details>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="topbar-title">
            <button ref={navigationToggle} className="navigation-toggle" type="button" aria-label="Buka navigasi" aria-expanded={navigationOpen} aria-controls="admin-navigation" onClick={() => setNavigationOpen(true)}><UiIcon name="menu" /></button>
            <span className="topbar-page-icon" aria-hidden="true"><UiIcon name={NAV_ICONS[visibleTab]} size={15} /></span>
            <span>Ruang admin</span><span aria-hidden="true">/</span><strong>{sectionName}</strong>
          </div>
          {visibleTab === "dashboard" && <div className="topbar-tools" ref={setDashboardTools} />}
        </header>
        <div className="admin-canvas" ref={adminCanvas} tabIndex={-1}>
        {visibleTab !== "dashboard" && visibleTab !== "roster" && visibleTab !== "kalender" && visibleTab !== "payroll" && visibleTab !== "laporan-lembur" && visibleTab !== "laporan-payroll" && !(visibleTab === "laporan" && reportEmployeeDetailId) && <header className="admin-page-heading">
          <h1>{tabTitle(visibleTab)}</h1>
          {visibleTab === "laporan" ? <p>Laporan bulanan · {new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${reportMonth}-01T00:00:00Z`))}</p>
            : visibleTab === "pengajuan" ? <p>Antrean permohonan karyawan</p>
            : visibleTab === "karyawan" ? <p>Data master · {employeeStatusView === "inactive" ? "Nonaktif" : "Aktif"}</p>
            : visibleTab === "posisi" ? <p>Data master · {positionStatusView === "inactive" ? "Nonaktif" : positionStatusView === "all" ? "Semua status" : "Aktif"}</p>
            : visibleTab === "admin" ? <p>Sistem · {adminStatusView === "inactive" ? "Nonaktif" : "Aktif"}</p>
            : visibleTab === "wilayah" ? <p>Data master · {regionStatusView === "inactive" ? "Nonaktif" : "Aktif"}</p>
            : visibleTab === "outlet" ? <p>Data master · {outletStatusView === "inactive" ? "Nonaktif" : "Aktif"}</p> : null}
        </header>}
        {uiError && !crudModal ? <p className="form-error" role="alert">{uiError}</p> : null}

        {visibleTab === "dashboard" ? <DashboardPanel headerTools={dashboardTools} onNavigate={(destination) => handleAdminTabChange(destination.tab, destination)} /> : null}

        {visibleTab === "kalender" ? <AttendanceCalendar
          initialDate={(dashboardDestination?.tab === "kalender" && dashboardDestination.date) || initialDates.jakarta}
          initialOutletId={dashboardDestination?.tab === "kalender" ? dashboardDestination.outletId : undefined}
          initialAlertFocus={dashboardDestination?.tab === "kalender" ? dashboardDestination.alerts : undefined}
          initialOutletDates={dashboardDestination?.tab === "kalender" ? dashboardDestination.outletDates : undefined}
        /> : null}
        {visibleTab === "roster" ? <RosterAdminPanel today={initialDates.utc} /> : null}
        {visibleTab === "pengajuan" ? <RequestsAdminPanel initialDate={initialDates.utc} payrollReview={payrollReview}
          onBackToPayroll={payrollReview ? () => handleAdminTabChange("payroll", { tab: "payroll", periodId: payrollReview.id }) : undefined}
        /> : null}
        {visibleTab === "payroll" ? <PayrollAdminPanel
          key="payroll"
          mode="payroll"
          today={initialDates.jakarta}
          initialPeriodId={dashboardDestination?.tab === "payroll" ? dashboardDestination.periodId : undefined}
          onReviewWorkforce={(scope) => handleAdminTabChange("pengajuan", { tab: "pengajuan", payrollReview: scope })}
          onOpenPayrollReport={(period) => handleAdminTabChange("laporan-payroll", {
            tab: "laporan-payroll",
            periodId: period?.id,
            month: period?.dateFrom.slice(0, 7),
          })}
        /> : null}
        {visibleTab === "laporan-lembur" ? <PayrollAdminPanel
          key="laporan-lembur"
          mode="overtime-report"
          today={initialDates.jakarta}
          onReviewWorkforce={(scope) => handleAdminTabChange("pengajuan", { tab: "pengajuan", payrollReview: scope })}
        /> : null}
        {visibleTab === "laporan-payroll" ? <PayrollAdminPanel
          key="laporan-payroll"
          mode="payroll-report"
          today={initialDates.jakarta}
          initialPeriodId={dashboardDestination?.tab === "laporan-payroll" ? dashboardDestination.periodId : undefined}
          initialMonth={dashboardDestination?.tab === "laporan-payroll" ? dashboardDestination.month : undefined}
          onReviewWorkforce={(scope) => handleAdminTabChange("pengajuan", { tab: "pengajuan", payrollReview: scope })}
          onOpenPayrollTransaction={() => handleAdminTabChange("payroll")}
        /> : null}

        {visibleTab === "laporan" ? (
          <AttendanceReport
            absences={currentReport?.absences ?? noReportAbsences}
            attendance={attendance}
            attendanceLoading={Boolean(reportAttendanceQuery && !currentReport)}
            attendanceError={currentReport?.error}
            employees={employees}
            onOpenPayroll={() => handleAdminTabChange("payroll")}
            onEditAttendanceDay={openAttendanceEditModal}
            outlets={outlets}
            reportEmployeeDetailId={reportEmployeeDetailId}
            month={reportMonth}
            range={reportRange}
            today={initialDates.jakarta}
            setReportEmployeeDetailId={setReportEmployeeDetailId}
            onMonthChange={setReportMonth}
          />
        ) : null}


        {visibleTab === "karyawan" ? (
          <section className="content-grid">
            <AdminOverview eyebrow="Data master"
              actions={
                <div className="master-list-actions">
                  <MasterStatusFilter label="Status karyawan" value={employeeStatusView} onChange={setEmployeeStatusView} includeAll={false} inactiveCount={inactiveEmployeeCount} />
                  <button className="primary-button" onClick={() => openEmployeeModal()} type="button">
                    <UiIcon name="plus" size={16} />Tambah karyawan
                  </button>
                </div>
              }
              title="Daftar karyawan"
            >
              {listedEmployees.length > 0 ? <div className="table-wrap" role="region" aria-label="Daftar karyawan" tabIndex={0}>
                <table className="master-table master-table--employees">
                  <thead>
                    <tr>
                      <th>Karyawan</th>
                      <th>Outlet</th>
                      <th>Shift Absensi</th>
                      <th>Status</th>
                      <th className="table-action">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listedEmployees.map((employee) => {
                      const outlet = outlets.find((item) => item.id === employee.outletId);
                      return (
                        <tr key={employee.id}>
                          <td>
                            <div className="employee-identity"><span className="employee-initials">{employee.name.split(" ").slice(0, 2).map((part) => part[0]).join("")}</span><div><strong>{employee.name}</strong><small>{employee.code} · {employee.position}</small></div></div>
                          </td>
                          <td>{outlet?.name}</td>
                          <td><span className="employee-roster-label"><UiIcon name="calendar" size={14} />Mengikuti roster</span></td>
                          <td>
                            <span className={`badge ${statusTone(employee.status)}`}>
                              {employee.status}
                            </span>
                          </td>
                          <td className="table-action">
                            <ActionButtons
                              statusDisabled={employee.status === "Nonaktif"}
                              onEdit={() => openEmployeeModal(employee)}
                              onStatusChange={() => openMasterStatus("employee", employee)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div> : <p className="empty-state">{employeeStatusView === "inactive" ? "Tidak ada karyawan nonaktif." : "Belum ada karyawan aktif."}</p>}
            </AdminOverview>
          </section>
        ) : null}

        {visibleTab === "wilayah" ? (
          <section className="content-grid">
            <AdminOverview eyebrow="Data master"
              actions={
                <div className="master-list-actions">
                  <MasterStatusFilter label="Status wilayah" value={regionStatusView} onChange={setRegionStatusView} includeAll={false} inactiveCount={regions.length - activeRegions.length} />
                  <button className="primary-button" onClick={() => openRegionModal()} type="button">
                    <UiIcon name="plus" size={16} />Tambah wilayah
                  </button>
                </div>
              }
              title="Daftar wilayah"
            >
              {listedRegions.length > 0 ? <div className="table-wrap" role="region" aria-label="Daftar wilayah" tabIndex={0}>
                <table className="master-table">
                  <thead>
                    <tr>
                      <th>Wilayah</th>
                      <th>Kode</th>
                      <th className="table-number">Outlet</th>
                      <th>Status</th>
                      <th className="table-action">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listedRegions.map((region) => {
                      const outletCount = outlets.filter(
                        (outlet) => outlet.regionId === region.id,
                      ).length;
                      return (
                        <tr key={region.id}>
                          <td>
                            <strong>{region.name}</strong>
                          </td>
                          <td>{region.code}</td>
                          <td className="table-number">{outletCount}</td>
                          <td>
                            <span className={`badge ${statusTone(region.status)}`}>
                              {region.status}
                            </span>
                          </td>
                          <td className="table-action">
                            <ActionButtons
                              activate={region.status === "Nonaktif"}
                              onEdit={() => openRegionModal(region)}
                              onStatusChange={() => openMasterStatus("region", region)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div> : <p className="empty-state">{regionStatusView === "inactive" ? "Tidak ada wilayah nonaktif." : "Belum ada wilayah aktif."}</p>}
            </AdminOverview>
          </section>
        ) : null}

        {visibleTab === "posisi" ? (
          <section className="content-grid">
            <AdminOverview eyebrow="Data master"
              actions={
                <div className="master-list-actions">
                  <MasterStatusFilter label="Status posisi" value={positionStatusView} onChange={setPositionStatusView} inactiveCount={positions.length - activePositions.length} />
                  <button className="primary-button" onClick={() => openPositionModal()} type="button">
                    <UiIcon name="plus" size={16} />Tambah posisi
                  </button>
                </div>
              }
              title="Daftar posisi"
            >
              {listedPositions.length > 0 ? <div className="table-wrap" role="region" aria-label="Daftar posisi" tabIndex={0}>
                <table className="master-table">
                  <thead>
                    <tr>
                      <th>Posisi</th>
                      <th className="table-number">Karyawan</th>
                      <th>Status</th>
                      <th className="table-action">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listedPositions.map((position) => {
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
                          <td className="table-number">{employeeCount}</td>
                          <td>
                            <span className={`badge ${statusTone(position.status)}`}>
                              {position.status}
                            </span>
                          </td>
                          <td className="table-action">
                            <ActionButtons
                              statusDisabled={position.status === "Nonaktif"}
                              onEdit={() => openPositionModal(position)}
                              onStatusChange={() => openMasterStatus("position", position)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div> : <p className="empty-state">Belum ada posisi{positionStatusView === "current" ? " aktif" : positionStatusView === "inactive" ? " nonaktif" : ""}.</p>}
            </AdminOverview>
          </section>
        ) : null}

        {visibleTab === "outlet" ? (
          <section className="content-grid">
            <AdminOverview eyebrow="Data master"
              actions={
                <div className="master-list-actions">
                  <MasterStatusFilter label="Status outlet" value={outletStatusView} onChange={setOutletStatusView} includeAll={false} inactiveCount={outlets.length - activeOutlets.length} />
                  <button className="primary-button" onClick={() => openOutletModal()} type="button">
                    <UiIcon name="plus" size={16} />Tambah outlet
                  </button>
                </div>
              }
              title="Daftar outlet"
            >
              {listedOutlets.length > 0 ? <div className="table-wrap" role="region" aria-label="Daftar outlet" tabIndex={0}>
                <table className="master-table">
                  <thead><tr><th>Outlet</th><th>Wilayah</th><th>Radius</th><th>Shift</th><th>Status</th><th className="table-action">Aksi</th></tr></thead>
                  <tbody>{listedOutlets.map((outlet) => {
                    const full = outletShift(outlet.shifts, "shiftFull");
                    return <tr key={outlet.id}>
                      <td><div className="employee-identity"><span className="employee-initials"><UiIcon name="store" size={18} /></span><div><strong>{outlet.name}</strong><small>{outlet.address}</small></div></div></td>
                      <td>{regions.find((region) => region.id === outlet.regionId)?.name ?? "Belum dipilih"}</td>
                      <td><strong>{outlet.radius} m</strong><small>{outlet.latitude}, {outlet.longitude}</small></td>
                      <td><div className="outlet-shifts">
                        <span><b>Pagi</b> {outlet.shifts.shift1.start}–{outlet.shifts.shift1.end}</span>
                        <span><b>Sore</b> {outlet.shifts.shift2.start}–{outlet.shifts.shift2.end}</span>
                        <span><b>{shiftLabels.shiftFull}</b> {full ? `${full.start}–${full.end}` : "Tidak tersedia"}</span>
                      </div></td>
                      <td><span className={`badge ${statusTone(outlet.status)}`}>{outlet.status}</span></td>
                      <td className="table-action"><ActionButtons activate={outlet.status === "Nonaktif"} onEdit={() => openOutletModal(outlet)}
                        onStatusChange={() => openMasterStatus("outlet", outlet)} /></td>
                    </tr>;
                  })}</tbody>
                </table>
              </div> : <p className="empty-state">{outletStatusView === "inactive" ? "Tidak ada outlet nonaktif." : "Belum ada outlet aktif."}</p>}
            </AdminOverview>
          </section>
        ) : null}

        {visibleTab === "admin" ? (
          <section className="content-grid">
            <AdminOverview eyebrow="Akses sistem"
              actions={
                <div className="master-list-actions">
                  <MasterStatusFilter label="Status admin" value={adminStatusView} onChange={setAdminStatusView} includeAll={false} inactiveCount={admins.length - activeAdmins.length} />
                  <button className="primary-button" onClick={() => openAdminModal()} type="button">
                    <UiIcon name="plus" size={16} />Tambah admin
                  </button>
                </div>
              }
              title="Daftar admin"
            >
              {listedAdmins.length > 0 ? <div className="table-wrap" role="region" aria-label="Daftar admin" tabIndex={0}>
                <table className="master-table">
                  <thead>
                    <tr>
                      <th>Admin</th>
                      <th>Peran</th>
                      <th>Akses outlet</th>
                      <th>Status</th>
                      <th className="table-action">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listedAdmins.map((admin) => (
                      <tr key={admin.id}>
                        <td>
                          <div className="employee-identity"><span className="employee-initials">{admin.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}</span><div><strong>{admin.name}</strong><small>{admin.username}</small></div></div>
                        </td>
                        <td>{admin.role}</td>
                        <td>{!admin.outletScope || admin.outletScope === "all" ? "Semua outlet" : outlets.find((outlet) => outlet.id === admin.outletScope)?.name ?? admin.outletScope}</td>
                        <td>
                          <span className={`badge ${statusTone(admin.status)}`}>
                            {admin.status}
                          </span>
                        </td>
                        <td className="table-action">
                          <ActionButtons
                            activate={admin.status === "Nonaktif"}
                            onEdit={() => openAdminModal(admin)}
                            onStatusChange={() => openMasterStatus("admin", admin)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div> : <p className="empty-state">{adminStatusView === "inactive" ? "Tidak ada admin nonaktif." : "Belum ada admin aktif."}</p>}
            </AdminOverview>
          </section>
        ) : null}

        </div>
      </section>

      {crudModal?.type === "employee" ? (
        <CrudModalShell
          title={crudModal.mode === "edit" ? "Edit karyawan" : "Tambah karyawan"}
          onClose={closeCrudModal}
          error={uiError}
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
              <PasswordInput
                autoComplete="new-password"
                inputMode="numeric"
                maxLength={12}
                minLength={6}
                pattern="[0-9]{6,12}"
                required={crudModal.mode === "create"}
                toggleLabel="PIN absensi"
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
                {outlets.filter((outlet) => outlet.id === employeeDraft.outletId && outlet.status === "Nonaktif").map((outlet) => (
                  <option key={outlet.id} value={outlet.id}>{outlet.name} (nonaktif)</option>
                ))}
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
          error={uiError}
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
                {regions.filter((region) => region.status === "Aktif" || region.id === outletDraft.regionId).map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.name}{region.status === "Nonaktif" ? " · Nonaktif" : ""}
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
              Batas absen sebelum shift (menit)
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
                  <p>Pilih titik di peta.</p>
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
                  </span>
                </button>
                <div aria-live="polite" className={`outlet-location-status ${outletLocationTone}`}>
                  {outletLocationNote ? <span>{outletLocationNote}</span> : null}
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
            <label className="span-two">
              Shift Full · dari masuk Shift 1 sampai pulang Shift 2
              <input type="text" readOnly value={fullShiftDraft ? `${fullShiftDraft.start}–${fullShiftDraft.end}` : "Jam kedua shift tidak bisa digabung"} />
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
          error={uiError}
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
          error={uiError}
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
          error={uiError}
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
              Peran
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
              Akses outlet
              <select
                required
                value={adminDraft.outletScope}
                onChange={(event) =>
                  setAdminDraft({ ...adminDraft, outletScope: event.target.value })
                }
              >
                {adminDraft.role !== "Outlet Manager" ? <option>Semua outlet</option> : null}
                {outlets.filter((outlet) => outlet.status === "Aktif" || outlet.id === adminDraft.outletScope).map((outlet) => (
                  <option key={outlet.id} value={outlet.id}>{outlet.name}{outlet.status === "Nonaktif" ? " · Nonaktif" : ""}</option>
                ))}
              </select>
            </label>
            <label>
              {crudModal.mode === "edit" ? "Kata sandi baru (opsional)" : "Kata sandi"}
              <PasswordInput
                autoComplete="new-password"
                minLength={12}
                required={crudModal.mode === "create"}
                toggleLabel="kata sandi"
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
        <CrudModalShell
          title="Koreksi absensi"
          description={`${employees.find((employee) => employee.id === attendanceEditDraft.employeeId)?.name ?? attendanceEditDraft.employeeId} · ${formatDisplayDate(attendanceEditDraft.workDate)}`}
          onClose={closeCrudModal}
          error={uiError}
          footer={<>
            <button className="primary-button" form="attendance-correction" type="submit">Ajukan</button>
            <button className="ghost-button" onClick={closeCrudModal} type="button">Batal</button>
          </>}
        >
          <form className="form-grid modal-form" id="attendance-correction" onSubmit={saveAttendanceEdit}>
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
            <label className="span-two">
              Alasan perubahan
              <textarea
                minLength={8}
                placeholder="Minimal 8 karakter"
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
          </form>
        </CrudModalShell>
      ) : null}

      {crudModal?.type === "master-status" ? (
        <CrudModalShell title={crudModal.status === "Aktif" ? "Aktifkan kembali?" : "Nonaktifkan data?"}
          onClose={() => { if (!savingMasterStatus) closeCrudModal(); }} error={uiError}>
          <div className="modal-confirm">
            <p>
              {crudModal.status === "Aktif"
                ? <><strong>{crudModal.label}</strong> akan kembali ke daftar Aktif.</>
                : crudModal.entity === "employee"
                  ? <>Akses absensi <strong>{crudModal.label}</strong> ditutup. Riwayat absensi, pengajuan, dan payroll tetap tersimpan.</>
                  : <><strong>{crudModal.label}</strong> dipindahkan ke daftar Nonaktif. Data dan riwayat tetap tersimpan.</>}
            </p>
            <div className="button-row">
              <button className={crudModal.status === "Aktif" ? "primary-button" : "mini-button danger"} disabled={savingMasterStatus} onClick={confirmMasterStatus} type="button">
                {savingMasterStatus ? "Menyimpan…" : crudModal.status === "Aktif" ? "Aktifkan kembali" : "Nonaktifkan"}
              </button>
              <button className="ghost-button" disabled={savingMasterStatus} onClick={closeCrudModal} type="button">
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
    dashboard: "Dashboard",
    kalender: "Kalender kehadiran",
    roster: "Jadwal kerja",
    pengajuan: "Cuti & persetujuan",
    payroll: "Penggajian",
    laporan: "Laporan absensi",
    "laporan-lembur": "Laporan lembur",
    "laporan-payroll": "Laporan penggajian",
    karyawan: "Karyawan",
    wilayah: "Wilayah",
    posisi: "Posisi",
    outlet: "Outlet & shift",
    admin: "Admin",
  };
  return titles[tab] ?? "SORA Attendance";
}


function AttendanceReport({
  absences,
  attendance,
  attendanceLoading,
  attendanceError,
  employees,
  onOpenPayroll,
  onEditAttendanceDay,
  outlets,
  reportEmployeeDetailId,
  month,
  range,
  today,
  setReportEmployeeDetailId,
  onMonthChange,
}: {
  absences: ApprovedAbsence[];
  attendance: AttendanceRecord[];
  attendanceLoading: boolean;
  attendanceError?: string;
  employees: Employee[];
  onOpenPayroll: () => void;
  onEditAttendanceDay: (employeeId: string, workDate: string) => void;
  outlets: Outlet[];
  reportEmployeeDetailId: string | null;
  month: string;
  range: ReportMonth;
  today: string;
  setReportEmployeeDetailId: (value: string | null) => void;
  onMonthChange: (value: string) => void;
}) {
  const [showArchive, setShowArchive] = useState(false);
  const [search, setSearch] = useState("");
  const [outletFilter, setOutletFilter] = useState("");
  const [includeArchive, setIncludeArchive] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const term = search.trim().toLocaleLowerCase("id");
  const selectableOutlets = outlets.filter((outlet) => outlet.status === "Aktif");
  const selectedOutlet = selectableOutlets.find((outlet) => outlet.id === outletFilter);
  const employeesInOutlet = selectedOutlet ? employees.filter((employee) => employee.outletId === selectedOutlet.id) : employees;
  const hasArchive = employeesInOutlet.some((employee) => employee.status === "Nonaktif");
  const canExportBulk = employeesInOutlet.some((employee) => employee.status === "Aktif" || includeArchive);
  const listedEmployees = employeesInOutlet.filter((employee) =>
    employee.status === (showArchive ? "Nonaktif" : "Aktif") &&
    (!term || `${employee.name} ${employee.code} ${employee.position}`.toLocaleLowerCase("id").includes(term)),
  );
  const selectedReportEmployee = employees.find(
    (employee) => employee.id === reportEmployeeDetailId,
  );
  const currentMonth = today.slice(0, 7);
  const changeMonth = (value: string) => {
    if (isCalendarMonth(value) && value <= currentMonth) {
      setExportError("");
      onMonthChange(value);
    }
  };

  const report = useMemo(() => {
    if (!reportEmployeeDetailId) return null;
    const outletsById = new Map(outlets.map((outlet) => [outlet.id, outlet]));
    return buildAttendanceReport(range.days, today, attendance.filter(({ employeeId }) => employeeId === reportEmployeeDetailId), absences, outletsById);
  }, [absences, attendance, outlets, reportEmployeeDetailId, range.days, today]);

  async function downloadExcel(bulk: boolean) {
    if (exporting) return;
    if (bulk ? !canExportBulk : !report || !selectedReportEmployee || attendanceLoading || attendanceError) return;
    setExporting(true);
    setExportError("");
    try {
      if (bulk) {
        const params = new URLSearchParams({ month });
        if (selectedOutlet) params.set("outletId", selectedOutlet.id);
        if (includeArchive) params.set("includeArchive", "1");
        const data = await adminApiRequest<BulkAttendanceReport>(`/api/attendance/report?${params}`);
        if (!data.employees.length) {
          setExportError("Tidak ada karyawan untuk diunduh.");
          return;
        }
        await downloadBulkAttendanceReport(month, range, today, data);
      } else if (report && selectedReportEmployee) {
        await downloadAttendanceReport(selectedReportEmployee, month, range, report);
      }
    } catch {
      setExportError("File Excel gagal diunduh. Coba lagi.");
    } finally {
      setExporting(false);
    }
  }

  const monthNavigation = <>
    <div className="report-month-nav" role="group" aria-label="Navigasi bulan laporan">
      <button className="period-step" type="button" aria-label="Bulan sebelumnya" disabled={month === "1000-01"} onClick={() => changeMonth(shiftCalendarMonth(month, -1))}><UiIcon name="arrow-left" size={16} /></button>
      <input aria-label="Bulan laporan" type="month" min="1000-01" max={currentMonth} value={month} onChange={(event) => changeMonth(event.target.value)} />
      <button className="period-step" type="button" aria-label="Bulan berikutnya" disabled={month >= currentMonth} onClick={() => changeMonth(shiftCalendarMonth(month, 1))}><UiIcon name="arrow-right" size={16} /></button>
    </div>
    <span className="report-month-range" aria-live="polite">{range.label}</span>
  </>;
  const exportFeedback = exportError && <p className="form-error" role="alert">{exportError}</p>;

  return (
    <section className="content-grid">
      {!reportEmployeeDetailId ? <>
        <AdminOverview title="Filter laporan" actions={
          <div className="master-list-actions">
            {(showArchive || hasArchive) && (
              <button className="secondary-button" type="button" onClick={() => { setShowArchive(!showArchive); setSearch(""); }}>
                {showArchive ? "Karyawan aktif" : "Arsip karyawan"}
              </button>
            )}
            <button className="secondary-button" type="button" onClick={onOpenPayroll}><UiIcon name="wallet" size={17} />Buka Payroll</button>
          </div>
        }>
          <div className="report-month-toolbar">
            {monthNavigation}
            <div className="report-bulk-actions">
              <label className="report-outlet-filter">
                Outlet
                <select value={selectedOutlet?.id ?? ""} onChange={(event) => { setOutletFilter(event.target.value); setExportError(""); }}>
                  <option value="">Semua outlet</option>
                  {selectableOutlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
                </select>
              </label>
              {hasArchive && <label className="report-archive-option">
                <input type="checkbox" checked={includeArchive} onChange={(event) => { setIncludeArchive(event.target.checked); setExportError(""); }} />
                Sertakan arsip
              </label>}
              <button className="primary-button" type="button" disabled={!canExportBulk || exporting}
                onClick={() => void downloadExcel(true)}>
                <UiIcon name="download" size={16} />{exporting ? "Menyiapkan Excel…" : "Unduh semua karyawan"}
              </button>
            </div>
          </div>
          {exportFeedback}
        </AdminOverview>
        <AdminOverview title={showArchive ? "Arsip karyawan" : "Daftar karyawan"}>
          <div className="report-list-toolbar">
            <label className="report-search">
              <UiIcon name="search" size={18} />
              <input aria-label="Cari karyawan" type="search" placeholder="Cari nama, kode, atau posisi" value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
            <span>{listedEmployees.length} karyawan</span>
          </div>
          {listedEmployees.length > 0 ? <div className="table-wrap" role="region" aria-label={showArchive ? "Karyawan dalam arsip" : "Karyawan dalam laporan"} tabIndex={0}>
            <table className="employee-report-table">
              <thead>
                <tr>
                  <th>Nama Karyawan</th>
                  <th className="report-employee-status">Status</th>
                  <th className="table-action">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {listedEmployees.map((employee) => (
                  <tr key={employee.id}>
                    <td>
                      <div className="employee-identity"><span className="employee-initials">{employee.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}</span><div><strong>{employee.name}</strong><small>{employee.code} · {employee.position}</small></div></div>
                    </td>
                    <td className="report-employee-status"><span className={`badge ${statusTone(employee.status)}`}>{employee.status}</span></td>
                    <td className="table-action">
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
          </div> : <p className="empty-state">{term ? "Tidak ada karyawan yang cocok." : selectedOutlet ? "Tidak ada karyawan dengan status ini di outlet tersebut." : showArchive ? "Tidak ada karyawan nonaktif." : "Belum ada karyawan aktif."}</p>}
        </AdminOverview>
      </> : <>
        <header className="admin-page-heading report-person-heading">
          <div>
            <h1>{selectedReportEmployee?.name ?? "Absensi karyawan"}</h1>
            {selectedReportEmployee && <p>{selectedReportEmployee.code} · {selectedReportEmployee.position}{selectedReportEmployee.status === "Nonaktif" ? " · Nonaktif" : ""}</p>}
          </div>
          <button className="secondary-button" onClick={() => {
            setShowArchive(selectedReportEmployee?.status === "Nonaktif");
            setExportError("");
            setReportEmployeeDetailId(null);
          }} type="button"><UiIcon name="arrow-left" size={16} />Kembali</button>
        </header>
        <AdminOverview title="Absensi bulanan">
          <div className="report-month-toolbar">
            {monthNavigation}
            <button className="primary-button report-excel-button" type="button"
              disabled={!selectedReportEmployee || attendanceLoading || Boolean(attendanceError) || exporting}
              onClick={() => void downloadExcel(false)}>
              <UiIcon name="download" size={16} />{exporting ? "Menyiapkan Excel…" : "Unduh Excel"}
            </button>
          </div>
          {attendanceLoading && <p className="empty-state" role="status">Memuat riwayat absensi…</p>}
          {attendanceError && <p className="form-error" role="alert">{attendanceError}</p>}
          {exportFeedback}
          {report && !attendanceLoading && !attendanceError && <>
            <div className="admin-summary-grid admin-summary-grid--compact report-totals" role="group" aria-label="Ringkasan bulanan">
              <AdminMetric label="Hari hadir" value={report.totals.present} icon="check" tone="good" />
              <AdminMetric label="Terlambat" value={report.totals.late} icon="clock" tone="warn" />
              <AdminMetric label="Pulang cepat" value={report.totals.early} icon="logout" tone="warn" />
              <AdminMetric label="Cuti, izin, sakit" value={report.totals.excused} icon="file" />
            </div>
            <h3 className="section-heading report-daily-title">Rincian harian</h3>
            <div className="table-wrap report-desktop" role="region" aria-label="Riwayat absensi karyawan" tabIndex={0}>
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Outlet / shift</th>
                    <th>Masuk</th>
                    <th>Pulang</th>
                    <th>Status</th>
                    <th className="table-action">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={row.dateKey}>
                      <th scope="row"><time dateTime={row.dateKey}>{row.date}</time></th>
                      <td>{row.outletName}{row.hasRecords && <small>{row.shiftName}</small>}</td>
                      <td>
                        <strong>{row.inTime}</strong>
                        {!!row.lateMinutes && <small>Terlambat {row.lateMinutes} menit</small>}
                        <AttendanceEvidence record={row.inRecord} showEmpty={false} />
                      </td>
                      <td>
                        <strong>{row.outTime}</strong>
                        {!!row.earlyLeaveMinutes && <small>Lebih awal {row.earlyLeaveMinutes} menit</small>}
                        <AttendanceEvidence record={row.outRecord} showEmpty={false} />
                      </td>
                      <td>
                        <span className={`badge ${statusTone(row.status)}`}>{row.status}</span>
                        {row.note && <small>{row.note}</small>}
                      </td>
                      <td className="table-action">
                        {row.dateKey <= today && <button className="mini-button" aria-label={`Koreksi absensi ${row.date}`} onClick={() => onEditAttendanceDay(reportEmployeeDetailId, row.dateKey)} type="button">Koreksi</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="report-day-list" aria-label="Riwayat absensi karyawan">
              {report.rows.map((row) => (
                <li className={`report-day-card${row.hasRecords ? "" : " report-day-card--empty"}`} key={row.dateKey}>
                  <div className="report-day-heading">
                    <time dateTime={row.dateKey}>{row.date}</time>
                    <span className={`badge ${statusTone(row.status)}`}>{row.status}</span>
                  </div>
                  {row.hasRecords && <>
                    <dl className="report-day-timing">
                      <div><dt>Masuk</dt><dd>{row.inTime}</dd>{!!row.lateMinutes && <small>Terlambat {row.lateMinutes} mnt</small>}</div>
                      <div><dt>Pulang</dt><dd>{row.outTime}</dd>{!!row.earlyLeaveMinutes && <small>Lebih awal {row.earlyLeaveMinutes} mnt</small>}</div>
                    </dl>
                    <details className="report-day-details">
                      <summary>Rincian absensi</summary>
                      <dl>
                        <div className="report-day-location"><dt>Outlet / shift</dt><dd>{row.outletName} · {row.shiftName}</dd></div>
                        {row.note && <div className="report-day-location"><dt>Catatan</dt><dd>{row.note}</dd></div>}
                        <div><dt>Bukti masuk</dt><dd><AttendanceEvidence record={row.inRecord} /></dd></div>
                        <div><dt>Bukti pulang</dt><dd><AttendanceEvidence record={row.outRecord} /></dd></div>
                      </dl>
                    </details>
                  </>}
                  {row.dateKey <= today && <button className="mini-button report-day-correction" aria-label={`Koreksi absensi ${row.date}`} onClick={() => onEditAttendanceDay(reportEmployeeDetailId, row.dateKey)} type="button">Koreksi</button>}
                </li>
              ))}
            </ul>
          </>}
        </AdminOverview>
      </>}
    </section>
  );
}

function AttendanceEvidence({ record, showEmpty = true }: { record?: AttendanceRecord; showEmpty?: boolean }) {
  if (!record) return showEmpty ? <span className="evidence-empty">-</span> : null;
  const hasFaceEvidence = Boolean(
    record.evidenceKey || record.facePhoto || record.biometricStatus,
  );
  if (!hasFaceEvidence && evidenceLocationLabel(record) === "-") {
    return showEmpty ? <span className="evidence-empty">-</span> : null;
  }

  return (
    <div className="attendance-evidence">
      {hasFaceEvidence ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt={`Foto absensi ${record.type}`}
          loading="lazy"
          src={`/api/attendance/evidence/${encodeURIComponent(record.id)}`}
        />
      ) : null}
      <small>{evidenceLocationLabel(record)}</small>
    </div>
  );
}
function MasterStatusFilter({
  label, value, onChange, includeAll = true, inactiveCount,
}: {
  label: string; value: MasterStatusView; onChange: (value: MasterStatusView) => void; includeAll?: boolean; inactiveCount: number;
}) {
  const options: [MasterStatusView, string][] = [["current", "Aktif"], ["inactive", "Nonaktif"]];
  if (includeAll) options.push(["all", "Semua"]);
  return <div role="group" aria-label={label} className="workflow-switch">
    {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id}
      title={id === "inactive" ? `${inactiveCount} data nonaktif` : undefined} onClick={() => onChange(id)}>{text}</button>)}
  </div>;
}

function CrudModalShell({
  title,
  children,
  onClose,
  error,
  description,
  footer,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  error?: string;
  description?: string;
  footer?: React.ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <div className="modal-backdrop" role="presentation">
      <section
        aria-describedby={description ? descriptionId : undefined}
        aria-labelledby={titleId}
        aria-modal="true"
        className={footer ? "crud-modal crud-modal--pinned-actions" : "crud-modal"}
        role="dialog"
      >
        <div className="modal-header">
          <div>
            <h3 id={titleId}>{title}</h3>
            {description && <p className="modal-context" id={descriptionId}>{description}</p>}
          </div>
          <button aria-label="Tutup modal" className="modal-close" onClick={onClose} type="button">
            <UiIcon name="close" size={20} />
          </button>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {children}
        {footer && <div className="button-row modal-footer">{footer}</div>}
      </section>
    </div>
  );
}

function ActionButtons({
  activate = false,
  statusDisabled = false,
  onEdit,
  onStatusChange,
}: {
  activate?: boolean;
  statusDisabled?: boolean;
  onEdit: () => void;
  onStatusChange: () => void;
}) {
  return (
    <div className="row-actions">
      <button className="mini-button" onClick={onEdit} type="button">
        Edit
      </button>
      <button
        className={activate ? "mini-button" : "mini-button danger"}
        disabled={statusDisabled}
        onClick={onStatusChange}
        type="button"
      >
        {activate ? "Aktifkan kembali" : "Nonaktifkan"}
      </button>
    </div>
  );
}

