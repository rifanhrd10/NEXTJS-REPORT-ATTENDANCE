import type { Metadata } from "next";
import { cookies } from "next/headers";
import { findAdminSession } from "../db/auth-store";
import { ADMIN_SESSION_COOKIE } from "./api/_lib/admin-auth";
import {
  ADMIN_ACTIVE_TAB_STORAGE_KEY,
  ADMIN_REPORT_STATE_STORAGE_KEY,
  isAdminTabId,
  parseAdminReportState,
} from "./admin-session";
import { AttendanceApp } from "./attendance-app";

export const metadata: Metadata = {
  title: "SORA Attendance · Admin",
  description:
    "Aplikasi absensi online dengan verifikasi wajah, lokasi outlet, shift, laporan absensi, dan penggajian.",
};

export default async function Home() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  const admin = token ? await findAdminSession(token) : null;
  const storedTab = cookieStore.get(ADMIN_ACTIVE_TAB_STORAGE_KEY)?.value ?? null;
  const initialActiveTab = isAdminTabId(storedTab) ? storedTab : "kalender";
  const initialReportState = parseAdminReportState(
    cookieStore.get(ADMIN_REPORT_STATE_STORAGE_KEY)?.value ?? null,
  );

  return (
    <AttendanceApp
      initialActiveTab={initialActiveTab}
      initialAdmin={admin}
      initialNow={Date.now()}
      initialReportEmployeeDetailId={initialReportState?.employeeDetailId ?? null}
      initialReportOutletId={initialReportState?.outletId ?? "outlet-1"}
      initialReportSalaryPeriodStartKey={initialReportState?.salaryPeriodStartKey ?? null}
      initialReportSheet={initialReportState?.sheet ?? "employee"}
    />
  );
}
