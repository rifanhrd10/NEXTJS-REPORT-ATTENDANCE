import type { Metadata } from "next";
import { cookies } from "next/headers";
import {
  ADMIN_ACTIVE_TAB_STORAGE_KEY,
  ADMIN_REPORT_STATE_STORAGE_KEY,
  ADMIN_SESSION_STORAGE_KEY,
  isAdminTabId,
  parseAdminReportState,
  parseAdminSession,
} from "./admin-session";
import { AttendanceApp } from "./attendance-app";

export const metadata: Metadata = {
  title: "Attendance Control",
  description:
    "Aplikasi absensi online dengan verifikasi wajah, lokasi outlet, shift, potongan keterlambatan, dan monitoring admin.",
};

export default async function Home() {
  const cookieStore = await cookies();
  const session = parseAdminSession(
    cookieStore.get(ADMIN_SESSION_STORAGE_KEY)?.value ?? null,
  );
  const storedTab = cookieStore.get(ADMIN_ACTIVE_TAB_STORAGE_KEY)?.value ?? null;
  const initialActiveTab = isAdminTabId(storedTab) ? storedTab : "dashboard";
  const initialReportState = parseAdminReportState(
    cookieStore.get(ADMIN_REPORT_STATE_STORAGE_KEY)?.value ?? null,
  );

  return (
    <AttendanceApp
      initialActiveTab={initialActiveTab}
      initialAdminEmail={session?.email ?? null}
      initialReportEmployeeDetailId={initialReportState?.employeeDetailId ?? null}
      initialReportOutletId={initialReportState?.outletId ?? "outlet-1"}
      initialReportSalaryEmployeeId={initialReportState?.salaryEmployeeId ?? null}
      initialReportSalaryPeriodStartKey={initialReportState?.salaryPeriodStartKey ?? null}
      initialReportSheet={initialReportState?.sheet ?? "employee"}
    />
  );
}
