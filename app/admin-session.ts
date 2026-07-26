export const ADMIN_SESSION_STORAGE_KEY = "attendance-admin-session";
export const ADMIN_ACTIVE_TAB_STORAGE_KEY = "attendance-admin-active-tab";
export const ADMIN_TAB_ITEMS = [
  ["dashboard", "Dashboard"],
  ["laporan", "Laporan Absensi"],
  ["karyawan", "Karyawan"],
  ["outlet", "Outlet & Shift"],
  ["admin", "Admin"],
  ["aturan", "Aturan Potongan"],
] as const;
export const ADMIN_TAB_IDS = ADMIN_TAB_ITEMS.map(([id]) => id);

export type AdminTabId = (typeof ADMIN_TAB_IDS)[number];
export type AdminSession = {
  email: string;
  loggedAt: string;
};

export function isAdminTabId(value: string | null): value is AdminTabId {
  return ADMIN_TAB_IDS.includes(value as AdminTabId);
}

export function parseAdminSession(value: string | null) {
  if (!value) return null;

  try {
    const parsedSession = JSON.parse(value) as Partial<AdminSession>;
    return typeof parsedSession.email === "string" ? parsedSession : null;
  } catch {
    return null;
  }
}

export function serializeCookie(name: string, value: string, maxAgeSeconds: number) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
}

export function clearCookie(name: string) {
  return `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
}
