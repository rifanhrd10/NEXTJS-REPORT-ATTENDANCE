export const ADMIN_ACTIVE_TAB_STORAGE_KEY = "attendance-admin-active-tab";
export const ADMIN_REPORT_STATE_STORAGE_KEY = "attendance-admin-report-state";
export const ADMIN_TAB_ITEMS = [
  ["dashboard", "Dashboard"],
  ["kalender", "Kalender Kehadiran"],
  ["roster", "Jadwal & Kebutuhan Staf"],
  ["pengajuan", "Cuti & Persetujuan"],
  ["payroll", "Lembur & Payroll"],
  ["laporan", "Laporan Absensi"],
  ["wilayah", "Wilayah"],
  ["outlet", "Outlet & Shift"],
  ["posisi", "Posisi"],
  ["karyawan", "Karyawan"],
  ["admin", "Admin"],
] as const;
export const ADMIN_TAB_IDS = ADMIN_TAB_ITEMS.map(([id]) => id);

export type AdminTabId = (typeof ADMIN_TAB_IDS)[number];
export type AdminReportState = {
  employeeDetailId: string | null;
  salaryPeriodStartKey?: string | null;
};

export function isAdminTabId(value: string | null): value is AdminTabId {
  return ADMIN_TAB_IDS.includes(value as AdminTabId);
}


export function parseAdminReportState(value: string | null): AdminReportState | null {
  if (!value) return null;

  try {
    const parsedState = JSON.parse(value) as Partial<AdminReportState>;
    return {
      employeeDetailId:
        typeof parsedState.employeeDetailId === "string"
          ? parsedState.employeeDetailId
          : null,
      salaryPeriodStartKey:
        typeof parsedState.salaryPeriodStartKey === "string" &&
          /^[1-9]\d{3}-\d{2}-(?:01|14|29)$/.test(parsedState.salaryPeriodStartKey) &&
          Number.isFinite(Date.parse(`${parsedState.salaryPeriodStartKey}T00:00:00Z`)) &&
          new Date(`${parsedState.salaryPeriodStartKey}T00:00:00Z`).toISOString().startsWith(parsedState.salaryPeriodStartKey)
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
