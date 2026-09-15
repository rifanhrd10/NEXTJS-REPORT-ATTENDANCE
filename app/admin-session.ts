export const ADMIN_ACTIVE_TAB_STORAGE_KEY = "attendance-admin-active-tab";
export const ADMIN_REPORT_STATE_STORAGE_KEY = "attendance-admin-report-state";
export const ADMIN_TAB_ITEMS = [
  ["dashboard", "Dashboard"],
  ["laporan", "Laporan Absensi"],
  ["wilayah", "Wilayah"],
  ["outlet", "Outlet & Shift"],
  ["posisi", "Posisi"],
  ["karyawan", "Karyawan"],
  ["admin", "Admin"],
] as const;
export const ADMIN_TAB_IDS = ADMIN_TAB_ITEMS.map(([id]) => id);

export type AdminTabId = (typeof ADMIN_TAB_IDS)[number];
export type AdminReportSheet = "employee" | "outlet" | "salary";
export type AdminReportState = {
  sheet: AdminReportSheet;
  employeeDetailId: string | null;
  outletId: string;
  salaryEmployeeId?: string | null;
  salaryPeriodStartKey?: string | null;
};

export function isAdminTabId(value: string | null): value is AdminTabId {
  return ADMIN_TAB_IDS.includes(value as AdminTabId);
}


export function parseAdminReportState(value: string | null): AdminReportState | null {
  if (!value) return null;

  try {
    const parsedState = JSON.parse(value) as Partial<AdminReportState>;
    const sheet =
      parsedState.sheet === "outlet" ||
      parsedState.sheet === "employee" ||
      parsedState.sheet === "salary"
        ? parsedState.sheet
        : null;
    if (!sheet || typeof parsedState.outletId !== "string") return null;

    return {
      sheet,
      employeeDetailId:
        typeof parsedState.employeeDetailId === "string"
          ? parsedState.employeeDetailId
          : null,
      outletId: parsedState.outletId,
      salaryEmployeeId:
        typeof parsedState.salaryEmployeeId === "string"
          ? parsedState.salaryEmployeeId
          : null,
      salaryPeriodStartKey:
        typeof parsedState.salaryPeriodStartKey === "string"
          ? parsedState.salaryPeriodStartKey
          : null,
    };
  } catch {
    return null;
  }
}

export function persistBrowserPreference(
  name: string,
  value: string,
  maxAgeSeconds: number,
) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
}

export function clearBrowserPreference(name: string) {
  document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
}
