import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(pathname = "/", headers = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${pathname}`, {
      headers: { accept: "text/html", ...headers },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the attendance application shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Attendance Control<\/title>/i);
  assert.match(html, /Login admin absensi/);
  assert.match(html, /Guardrail absensi/);
  assert.match(html, /admin@attendance\.local/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview/i);
  assert.doesNotMatch(html, /react-loading-skeleton/i);
});

test("server-renders admin state from cookies without hydration mismatch", async () => {
  const session = encodeURIComponent(
    JSON.stringify({
      email: "admin@attendance.local",
      loggedAt: "2026-07-26T13:00:00.000Z",
    }),
  );
  const response = await render("/", {
    cookie: `attendance-admin-session=${session}; attendance-admin-active-tab=outlet`,
  });
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /Admin Console/);
  assert.match(html, /Outlet dan dua shift/);
  assert.doesNotMatch(html, /Login admin absensi/);
});

test("attendance app includes requested product modules", async () => {
  const app = await readFile(
    new URL("../app/attendance-app.tsx", import.meta.url),
    "utf8",
  );
  const adminSession = await readFile(
    new URL("../app/admin-session.ts", import.meta.url),
    "utf8",
  );
  const storage = await readFile(
    new URL("../app/demo-outlet-storage.ts", import.meta.url),
    "utf8",
  );
  const attendanceStorage = await readFile(
    new URL("../app/demo-attendance-storage.ts", import.meta.url),
    "utf8",
  );
  const mobileAttendance = await readFile(
    new URL("../app/absensi/mobile-attendance.tsx", import.meta.url),
    "utf8",
  );
  const attendanceStore = await readFile(
    new URL("../db/attendance-store.ts", import.meta.url),
    "utf8",
  );
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(app, /Data karyawan/);
  assert.match(app, /Outlet dan dua shift/);
  assert.match(app, /Data admin/);
  assert.doesNotMatch(app, /CRUD karyawan|CRUD outlet dan dua shift|Login dan CRUD admin|CRUD modal/);
  assert.doesNotMatch(app, /Aturan potongan telat|Aturan Potongan/);
  assert.doesNotMatch(app, /Link Absensi/);
  assert.match(adminSession, /Laporan Absensi/);
  assert.match(adminSession, /Outlet & Shift/);
  assert.match(adminSession, /serializeCookie/);
  assert.match(adminSession, /parseAdminSession/);
  assert.match(app, /anti-photo\/video spoofing/);
  assert.match(app, /birthDate/);
  assert.match(app, /formatBirthDateInput/);
  assert.match(app, /Kode login otomatis/);
  assert.match(app, /Master posisi/);
  assert.match(app, /Tanggal lahir/);
  assert.doesNotMatch(app, /<label>\s*Enrollment wajah/);
  assert.doesNotMatch(app, /14\/05\/1998/);
  assert.match(app, /DEMO_ATTENDANCE_STORAGE_KEY/);
  assert.match(app, /DEMO_ATTENDANCE_CHANGED_EVENT/);
  assert.match(app, /SHIFT_DETECTION_WINDOW_MINUTES = 180/);
  assert.match(app, /detectShiftKeyByAttendanceTime/);
  assert.match(app, /shiftMinuteDistance/);
  assert.match(app, /Otomatis dari jam absen/);
  assert.match(app, /mergeDemoAttendanceRecords/);
  assert.match(app, /storedDemoRecordsForAdmin/);
  assert.doesNotMatch(app, /storedDemoOutletsForAdmin/);
  assert.match(app, /persistDemoOutlets/);
  assert.match(app, /useDeviceLocationForOutlet/);
  assert.match(app, /Gunakan lokasi perangkat/);
  assert.match(app, /outletLocationNote/);
  assert.doesNotMatch(app, /DEMO_OUTLETS_STORAGE_KEY/);
  assert.doesNotMatch(app, /DEMO_OUTLETS_CHANGED_EVENT/);
  assert.match(app, /writeDemoOutlets/);
  assert.doesNotMatch(app, /readDemoOutlets/);
  assert.match(storage, /normalizeDemoOutlets/);
  assert.doesNotMatch(app, /outletNameKey/);
  assert.doesNotMatch(app, /storedOutletsById/);
  assert.match(app, /activeOutlets/);
  assert.match(app, /deleteDisabled/);
  assert.match(app, /deleteLabel/);
  assert.match(app, /formatRupiahInputElement/);
  assert.match(app, /name="dailyBaseSalary"/);
  assert.doesNotMatch(app, /name="deduction"/);
  assert.match(app, /onInput=\{\(event\) => formatRupiahInputElement\(event\.currentTarget\)\}/);
  assert.doesNotMatch(app, /seedNames/);
  assert.match(app, /outlets: Outlet\[\]/);
  assert.doesNotMatch(app, /Area operasional outlet/);
  assert.doesNotMatch(app, /Dipakai sebagai pilihan posisi karyawan/);
  assert.match(adminSession, /Laporan Absensi/);
  assert.doesNotMatch(app, /Workbook laporan absensi/);
  assert.doesNotMatch(app, /Sheet 1 · Karyawan|Sheet 2 · Outlet|Sheet 3 · Gaji/);
  assert.doesNotMatch(app, /Sheet karyawan/);
  assert.match(app, /Daftar karyawan/);
  assert.match(app, /Nama Karyawan/);
  assert.match(app, /Detail absensi/);
  assert.match(app, /Detail/);
  assert.match(app, /Kembali ke sheet/);
  assert.match(app, /Belum ada absensi/);
  assert.match(app, /return "absent"/);
  assert.match(app, /return "pending"/);
  assert.match(app, /return "late"/);
  assert.match(app, /return "early"/);
  assert.match(app, /selectedSalaryPeriod\.days\.map/);
  assert.match(app, /Periode laporan/);
  assert.match(app, /currentSalaryPeriodStartKey/);
  assert.match(app, /salaryPeriodFromStartKey/);
  assert.match(app, /shiftSalaryPeriodStartKey/);
  assert.match(app, /salaryPeriodStartKeyForPayrollMonth/);
  assert.match(app, /type SalaryPeriodKey = "period1" \| "period2"/);
  assert.match(app, /Periode 1/);
  assert.match(app, /Periode 2/);
  assert.match(app, /aria-label="Periode sebelumnya"/);
  assert.match(app, /aria-label="Periode berikutnya"/);
  assert.doesNotMatch(app, /‹ Periode sebelumnya|Periode berikutnya ›/);
  assert.match(app, /currentMonth - 1, 29/);
  assert.match(app, /currentMonth, 29/);
  assert.match(app, /getMonth\(\) \+ 1, 13/);
  assert.match(app, /getMonth\(\), 14/);
  assert.match(app, /getMonth\(\), 28/);
  assert.match(app, /29–13/);
  assert.match(app, /14–28/);
  assert.match(app, /Total gaji/);
  assert.match(app, /Detail gaji/);
  assert.match(app, /Kembali ke daftar gaji/);
  assert.match(app, /Cetak slip gaji/);
  assert.match(app, /window\.print/);
  assert.match(app, /Gaji dibayar/);
  assert.match(app, /Potongan telat/);
  assert.match(app, /payrollLatePenalty\(lateMinutes\)/);
  assert.doesNotMatch(app, /payrollLatePenalty\(lateMinutes, penalties\)|getPenalty\(lateMinutes, rules\)/);
  assert.match(app, /payrollLosesDailySalary/);
  assert.match(app, /payrollLostBaseSalary/);
  assert.match(app, /gaji pokok\s+harian hari itu hangus/);
  assert.match(app, /Hari dibayar/);
  assert.match(app, /Rekap shift/);
  assert.match(app, /attendanceShiftLabel/);
  assert.match(app, /Shift pagi/);
  assert.match(app, /Shift siang/);
  assert.match(app, /shiftMorningDays/);
  assert.match(app, /shiftAfternoonDays/);
  assert.match(app, /dailyBaseSalary/);
  assert.match(app, /shiftStart/);
  assert.match(app, /baseRecord\?\.dailyBaseSalary/);
  assert.match(app, /Terlambat/);
  assert.match(app, /Tidak masuk/);
  assert.match(app, /Total keseluruhan/);
  assert.match(app, /showOutletReport = false/);
  assert.doesNotMatch(app, /setReportSheet\("outlet"\)/);
  assert.match(app, /reportSheet/);
  assert.match(app, /Tanggal/);
  assert.match(app, /Outlet/);
  assert.match(app, /Pulang Cepat/);
  assert.match(app, /Keterangan/);
  assert.match(app, /Bukti In/);
  assert.match(app, /Bukti Out/);
  assert.match(app, /AttendanceEvidence/);
  assert.match(app, /attendance-evidence/);
  assert.match(app, /evidenceLocationLabel/);
  assert.match(app, /Edit absensi & keterangan/);
  assert.match(app, /AttendanceNoteType/);
  assert.match(app, /Izin/);
  assert.match(app, /Cuti/);
  assert.match(app, /attendanceNote/);
  assert.match(app, /permissionDays/);
  assert.match(app, /leaveDays/);
  assert.match(app, /Izin tidak dibayar/);
  assert.match(app, /AttendanceEditDraft/);
  assert.match(app, /openAttendanceEditModal/);
  assert.match(app, /saveAttendanceEdit/);
  assert.match(app, /Simpan absensi/);
  assert.match(app, /writeDemoAttendanceRecord/);
  assert.match(app, /writeDemoAttendanceRecords/);
  assert.match(attendanceStorage, /writeDemoAttendanceRecords/);
  assert.match(attendanceStorage, /lightweightAttendanceRecord/);
  assert.doesNotMatch(attendanceStorage, /delete lightweightRecord\.facePhoto/);
  assert.match(attendanceStorage, /LEGACY_DEMO_ATTENDANCE_RECORD_IDS/);
  assert.match(attendanceStorage, /att-1/);
  assert.match(app, /const attendanceSeed: AttendanceRecord\[\] = \[\]/);
  assert.match(attendanceStorage, /deleted\?: boolean/);
  assert.match(attendanceStorage, /!record\.deleted/);
  assert.match(app, /deletedRecords/);
  assert.match(app, /hasCheckIn/);
  assert.match(app, /hasCheckOut/);
  assert.match(attendanceStorage, /facePhoto/);
  assert.match(attendanceStorage, /dailyBaseSalary/);
  assert.match(attendanceStorage, /regionId/);
  assert.match(attendanceStorage, /shiftStart/);
  assert.match(mobileAttendance, /findOutletLocationMatch/);
  assert.match(mobileAttendance, /targetCheckOutOutletId/);
  assert.match(mobileAttendance, /attendanceOutlet\.id/);
  assert.match(mobileAttendance, /regionForOutlet/);
  assert.match(mobileAttendance, /dailyBaseSalary/);
  assert.match(attendanceStore, /daily_base_salary/);
  assert.match(attendanceStore, /region_name/);
  assert.match(attendanceStore, /shift_start/);
  assert.match(attendanceStorage, /outletLatitude/);
  assert.match(app, /attendanceLateMinutes/);
  assert.match(app, /CrudModalShell/);
  assert.match(app, /Form data/);
  assert.match(app, /Tambah karyawan/);
  assert.match(app, /Tambah outlet/);
  assert.match(app, /latitude: string/);
  assert.match(app, /longitude: string/);
  assert.match(app, /coordinateNumber/);
  assert.match(app, /coordinateIsValid/);
  assert.match(app, /outletCoordinates/);
  assert.match(app, /outletMapZoom/);
  assert.match(app, /longitudeToTileX/);
  assert.match(app, /latitudeToTileY/);
  assert.match(app, /mapMetersPerPixel/);
  assert.match(app, /tile\.openstreetmap\.org/);
  assert.match(app, /map-zoom-control/);
  assert.match(app, /Preview maps radius outlet/);
  assert.match(app, /outlet-map-preview/);
  assert.match(app, /inputMode="decimal"/);
  assert.doesNotMatch(app, /Maps outlet|outlet-map-copy|map-road/);
  assert.doesNotMatch(app, /latitude: Number\(event\.target\.value\)/);
  assert.doesNotMatch(app, /longitude: Number\(event\.target\.value\)/);
  assert.match(app, /Tambah admin/);
  assert.doesNotMatch(app, /Tambah aturan|Tambah aturan potongan|Edit aturan potongan/);
  assert.match(app, /ADMIN_SESSION_STORAGE_KEY/);
  assert.match(app, /ADMIN_ACTIVE_TAB_STORAGE_KEY/);
  assert.match(app, /ADMIN_REPORT_STATE_STORAGE_KEY/);
  assert.match(page, /parseAdminReportState/);
  assert.match(page, /initialReportEmployeeDetailId/);
  assert.match(page, /initialReportSheet/);
  assert.match(adminSession, /attendance-admin-active-tab/);
  assert.match(adminSession, /attendance-admin-report-state/);
  assert.match(app, /initialActiveTab/);
  assert.match(app, /initialAdminEmail/);
  assert.match(app, /handleAdminTabChange/);
  assert.match(adminSession, /attendance-admin-session/);
  assert.match(app, /localStorage\.setItem\(\s*ADMIN_SESSION_STORAGE_KEY/);
  assert.match(app, /localStorage\.setItem\(ADMIN_ACTIVE_TAB_STORAGE_KEY/);
  assert.match(app, /localStorage\.setItem\(ADMIN_REPORT_STATE_STORAGE_KEY/);
  assert.match(app, /document\.cookie = serializeCookie/);
  assert.match(app, /document\.cookie = clearCookie/);
  assert.match(app, /localStorage\.removeItem\(ADMIN_SESSION_STORAGE_KEY/);
  assert.match(app, /localStorage\.removeItem\(ADMIN_ACTIVE_TAB_STORAGE_KEY/);
  assert.match(app, /localStorage\.removeItem\(ADMIN_REPORT_STATE_STORAGE_KEY/);
  assert.match(app, /function handleLogout/);
  assert.doesNotMatch(app, /restoreAdminSession/);
  assert.doesNotMatch(app, /readStoredAdminSession|readStoredAdminTab|typeof window !== "undefined"|typeof window === "undefined"/);
  assert.doesNotMatch(app, /onClick=\{\(\) => setIsLoggedIn\(false\)\}/);
  assert.match(app, /openEmployeeModal/);
  assert.match(app, /openOutletModal/);
  assert.match(app, /openAdminModal/);
  assert.doesNotMatch(app, /openPenaltyModal/);
  assert.match(app, /confirmDelete/);
  assert.doesNotMatch(app, /2026-07-24T08:04:00\+07:00/);
  assert.doesNotMatch(app, /function FormPanel/);
  assert.doesNotMatch(app, /👁/);
});

test("server-renders the standalone mobile attendance page", async () => {
  const response = await render("/absensi");
  assert.equal(response.status, 200);

  const html = await response.text();
  assert.match(html, /<title>Absensi Karyawan<\/title>/i);
  assert.match(html, /Welcome Back/);
  assert.match(html, /Sign in untuk melanjutkan absensi karyawan/);
  assert.match(html, /Gunakan kode karyawan dan tanggal lahir sesuai data master/);
  assert.doesNotMatch(html, /Demo: 1001 \/ 14\/05\/1998/);
  assert.doesNotMatch(html, /EMP-001 \/ 123456/);
  assert.doesNotMatch(html, /09:41|LTE 100%/);
  assert.doesNotMatch(html, /Kedip|Toleh|Senyum|liveness/i);
  const mobileApp = await readFile(
    new URL("../app/absensi/mobile-attendance.tsx", import.meta.url),
    "utf8",
  );
  const outletStorage = await readFile(
    new URL("../app/demo-outlet-storage.ts", import.meta.url),
    "utf8",
  );
  const mobileApi = await readFile(
    new URL("../app/api/mobile/_lib.ts", import.meta.url),
    "utf8",
  );
  const mobileApiDocs = await readFile(
    new URL("../docs/mobile-attendance-api.md", import.meta.url),
    "utf8",
  );
  assert.match(mobileApi, /createMobileToken/);
  assert.match(mobileApi, /verifyMobileToken/);
  assert.match(mobileApi, /submitMobileAttendance/);
  assert.match(mobileApi, /OUT_OF_RADIUS/);
  assert.match(mobileApi, /SHIFT_NOT_MATCHED/);
  assert.match(mobileApiDocs, /POST \/api\/mobile\/auth\/login/);
  assert.match(mobileApiDocs, /POST \/api\/mobile\/attendance\/submit/);
  assert.match(mobileApiDocs, /Authorization: Bearer <token>/);
  assert.match(mobileApiDocs, /Periode 1: tanggal 29 sampai 13/);
  assert.match(mobileApp, /startCameraAndDetectFace/);
  assert.match(mobileApp, /serviceWorker/);
  assert.match(mobileApp, /attendance-sw\.js/);
  assert.match(mobileApp, /scope: "\/absensi"/);
  assert.match(mobileApp, /birthDate/);
  assert.match(mobileApp, /formatBirthDateInput/);
  assert.match(mobileApp, /useState\(""\)/);
  assert.doesNotMatch(mobileApp, /useState\(employeeProfile\.code\)/);
  assert.doesNotMatch(mobileApp, /useState\(employeeProfile\.birthDate\)/);
  assert.match(mobileApp, /Kode karyawan 4 digit/);
  assert.match(mobileApp, /Tanggal lahir/);
  assert.match(mobileApp, /Kode karyawan atau tanggal lahir tidak cocok/);
  assert.match(mobileApp, /fetchMobileMasterFromApi/);
  assert.match(mobileApp, /normalizeMobileEmployees/);
  assert.match(mobileApp, /currentEmployeeProfile/);
  assert.match(mobileApp, /findLoginEmployee/);
  assert.match(mobileApp, /startFaceDetectionLoop/);
  assert.match(mobileApp, /@mediapipe\/tasks-vision/);
  assert.match(mobileApp, /blaze_face_short_range/);
  assert.match(mobileApp, /requestLocation/);
  assert.match(mobileApp, /readMobileOutletProfile/);
  assert.match(mobileApp, /outletProfile/);
  assert.match(mobileApp, /locationRequestKeyRef/);
  assert.match(mobileApp, /locationSnapshot/);
  assert.doesNotMatch(mobileApp, /coordinateLabel/);
  assert.match(mobileApp, /captureFacePhoto/);
  assert.match(mobileApp, /canvas\.toDataURL\("image\/jpeg", 0\.5\)/);
  assert.match(mobileApp, /facePhoto/);
  assert.match(mobileApp, /submittedFacePhoto/);
  assert.match(mobileApp, /submittedLocation/);
  assert.match(mobileApp, /success-evidence-card/);
  assert.match(mobileApp, /Bukti lokasi/);
  assert.match(mobileApp, /outletLatitude/);
  assert.match(mobileApp, /DEMO_OUTLETS_STORAGE_KEY/);
  assert.match(mobileApp, /DEMO_OUTLETS_CHANGED_EVENT/);
  assert.match(mobileApp, /videoRef\.current\.srcObject = null/);
  assert.match(mobileApp, /if \(step === "home"\) return/);
  assert.match(mobileApp, /Mencari wajah/);
  assert.match(mobileApp, /detections\.length > 0/);
  assert.match(mobileApp, /Mengambil lokasi otomatis/);
  assert.match(mobileApp, /AttendancePhase/);
  assert.match(mobileApp, /Sudah absen masuk, lanjut absen pulang/);
  assert.match(mobileApp, /setMode\("Pulang"\)/);
  assert.match(mobileApp, /disabled=\{!canSubmit\}/);
  assert.match(mobileApp, /attendanceTimeLabel/);
  assert.match(mobileApp, /liveClockLabel/);
  assert.match(mobileApp, /scanDateLabel/);
  assert.match(mobileApp, /LiveClockLabel/);
  assert.match(mobileApp, /LiveScanTime/);
  assert.doesNotMatch(mobileApp, /setCurrentTime/);
  assert.match(mobileApp, /60000/);
  assert.match(mobileApp, /mobile-scan-time/);
  assert.match(mobileApp, /Jam Saat Ini/);
  assert.match(mobileApp, /checkInAt/);
  assert.match(mobileApp, /checkOutAt/);
  assert.match(mobileApp, /workDateKey/);
  assert.match(mobileApp, /workDate/);
  assert.match(mobileApp, /currentSalaryPeriodStartKey/);
  assert.match(mobileApp, /salaryPeriodFromStartKey/);
  assert.match(mobileApp, /historyPeriod\.days\.map/);
  assert.match(mobileApp, /Periode 1/);
  assert.match(mobileApp, /Periode 2/);
  assert.match(mobileApp, /writeDemoAttendanceRecord/);
  assert.match(mobileApp, /readDemoAttendanceRecords/);
  assert.match(mobileApp, /SHIFT_DETECTION_WINDOW_MINUTES = 180/);
  assert.match(mobileApp, /detectShiftKeyByAttendanceTime/);
  assert.match(mobileApp, /getLateMinutes/);
  assert.match(mobileApp, /getLateDeduction/);
  assert.doesNotMatch(mobileApp, /if \(lateMinutes > 20\) return 20000/);
  assert.match(mobileApp, /DEFAULT_MOBILE_SHIFTS/);
  assert.match(mobileApp, /DEMO_ATTENDANCE_CHANGED_EVENT/);
  assert.match(mobileApp, /DEMO_ATTENDANCE_STORAGE_KEY/);
  assert.match(mobileApp, /syncAttendanceFromStorage/);
  assert.match(mobileApp, /!record\.deleted/);
  assert.match(mobileApp, /workDateKey\(new Date\(record\.time\)\) === workDate/);
  assert.match(mobileApp, /att-demo-\$\{currentEmployeeId\}-masuk-\$\{workDate\}/);
  assert.match(mobileApp, /att-demo-\$\{currentEmployeeId\}-pulang-\$\{workDate\}/);
  assert.doesNotMatch(mobileApp, /DEMO_SHIFT_KEY/);
  assert.match(mobileApp, /useState<AttendanceMode>\("Masuk"\)/);
  assert.match(mobileApp, /useState<AttendancePhase>\("belum_masuk"\)/);
  assert.match(mobileApp, /Belum absen masuk/);
  assert.match(mobileApp, /Sudah absen masuk, lanjut absen pulang/);
  assert.match(mobileApp, /Presensi Pulang/);
  assert.doesNotMatch(mobileApp, /DEMO_CHECK_IN_AT_ISO/);
  assert.doesNotMatch(mobileApp, /DEMO_WORK_DATE/);
  assert.doesNotMatch(mobileApp, /2026-07-24T08:04:00\+07:00/);
  assert.match(
    mobileApp,
    /MobileStep = "login" \| "menu" \| "home" \| "history" \| "success"/,
  );
  assert.match(mobileApp, /setStep\("menu"\)/);
  assert.match(mobileApp, /openPresence/);
  assert.match(mobileApp, /MOBILE_SESSION_KEY/);
  assert.match(mobileApp, /localStorage\.setItem\(MOBILE_SESSION_KEY/);
  assert.match(mobileApp, /localStorage\.removeItem\(MOBILE_SESSION_KEY/);
  assert.match(mobileApp, /mobile-footer-nav/);
  assert.match(mobileApp, /FooterMenu/);
  assert.match(mobileApp, /MobileAppHeader/);
  assert.match(mobileApp, /mobile-app-header/);
  assert.match(mobileApp, /mobile-header-badge/);
  assert.match(mobileApp, /mobile-home-screen compact/);
  assert.match(mobileApp, /label: "Home"/);
  assert.match(mobileApp, /label: "Absensi"/);
  assert.match(mobileApp, /label: "Riwayat"/);
  assert.match(mobileApp, /label: "Logout"/);
  assert.match(mobileApp, /setStep\("history"\)/);
  assert.match(mobileApp, /mobile-nav-icon/);
  assert.doesNotMatch(mobileApp, /mobile-logout-button/);
  assert.doesNotMatch(mobileApp, /logout-icon/);
  assert.doesNotMatch(mobileApp, /mobile-avatar/);
  assert.doesNotMatch(mobileApp, />\\s*DP\\s*</);
  assert.doesNotMatch(mobileApp, /mobile-menu-card/);
  assert.doesNotMatch(mobileApp, /mobile-shift-card/);
  assert.doesNotMatch(mobileApp, /mobile-phase/);
  assert.doesNotMatch(mobileApp, /Demo outlet/);
  assert.doesNotMatch(mobileApp, /mobile-note/);
  assert.doesNotMatch(mobileApp, /Wajah dan lokasi valid\. Anda bisa mengirim absensi\./);
  assert.doesNotMatch(mobileApp, /step === "home" \? \([\\s\\S]*?<header className="mobile-header"/);
  assert.doesNotMatch(mobileApp, /function dateLabel/);
  assert.doesNotMatch(mobileApp, /Menu Absensi/);
  assert.match(mobileApp, /title=\{`Absen \$\{mode\}`\}/);
  assert.match(mobileApp, /Presensi Masuk/);
  assert.match(mobileApp, /Riwayat/);
  assert.match(mobileApp, /Tanggal/);
  assert.match(mobileApp, /Masuk/);
  assert.match(mobileApp, /Pulang/);
  assert.match(mobileApp, /returnToAttendanceMenu/);
  assert.match(mobileApp, /videoRef\.current\.srcObject !== streamRef\.current/);
  assert.doesNotMatch(
    mobileApp,
    /Jl\. Jend\. Sudirman|shiftTime|Deteksi wajah tidak didukung browser ini|Wajah sudah terdeteksi otomatis|setFaceDetected\(true\)|Ambil GPS|onClick=\{startCamera\}|onClick=\{getLocation\}|distance <= employeeProfile\.radius|employeeProfile\.outletLat,\s*employeeProfile\.outletLng/,
  );

  assert.match(outletStorage, /attendance-control-demo-outlets/);
  assert.match(outletStorage, /readDemoOutlets/);
  assert.match(outletStorage, /writeDemoOutlets/);

  const manifest = await readFile(
    new URL("../public/attendance-manifest.webmanifest", import.meta.url),
    "utf8",
  );
  const serviceWorker = await readFile(
    new URL("../public/attendance-sw.js", import.meta.url),
    "utf8",
  );
  assert.match(manifest, /"start_url": "\/absensi"/);
  assert.match(manifest, /"scope": "\/absensi"/);
  assert.match(manifest, /"display": "standalone"/);
  assert.match(manifest, /"theme_color": "#0ea5e9"/);
  assert.match(serviceWorker, /CACHE_NAME/);
  assert.match(serviceWorker, /caches\.open/);
  assert.match(serviceWorker, /\/absensi/);

  const styles = await readFile(
    new URL("../app/globals.css", import.meta.url),
    "utf8",
  );
  assert.match(styles, /--primary: #0ea5e9/);
  assert.match(styles, /mobile-footer-nav/);
  assert.match(styles, /mobile-app-header/);
  assert.match(styles, /mobile-header-badge/);
  assert.match(styles, /\.badge\.absent/);
  assert.match(styles, /\.badge\.pending/);
  assert.match(styles, /\.badge\.late/);
  assert.match(styles, /\.badge\.early/);
  assert.match(styles, /outlet-location-tools/);
  assert.match(styles, /attendance-evidence/);
  assert.match(styles, /evidence-empty/);
  assert.match(styles, /success-evidence-card/);
  assert.match(styles, /success-photo/);
  assert.match(styles, /min-height: 84px/);
  assert.doesNotMatch(styles, /mobile-check-grid small/);
  assert.doesNotMatch(styles, /mobile-check-grid article::before/);
  assert.match(styles, /outlet-map-preview/);
  assert.match(styles, /outlet-map-canvas/);
  assert.match(styles, /map-tile-layer/);
  assert.match(styles, /map-tile/);
  assert.match(styles, /map-zoom-control/);
  assert.match(styles, /map-radius/);
  assert.match(styles, /map-pin/);
  assert.match(styles, /min-height: 320px/);
  assert.match(styles, /width: min\(96vw, 1280px\)/);
  assert.match(styles, /max-height: calc\(100dvh - 16px\)/);
  assert.match(styles, /padding: 8px/);
  assert.match(styles, /mobile-current-time/);
  assert.match(styles, /mobile-scan-time/);
  assert.match(styles, /width: min\(100%, 344px\)/);
  assert.match(styles, /aspect-ratio: 1/);
  assert.match(styles, /border-radius: 26px/);
  assert.match(styles, /clip-path: inset\(0 round 26px\)/);
  assert.match(styles, /border-radius: inherit/);
  assert.match(styles, /-webkit-mask-image: -webkit-radial-gradient/);
  assert.doesNotMatch(styles, /\.mobile-camera::before/);
  assert.doesNotMatch(styles, /\.mobile-camera::after/);
  assert.doesNotMatch(styles, /0 0 0 10px/);
  assert.match(styles, /linear-gradient\(135deg, #38bdf8 0%, #0ea5e9 48%, #0284c7 100%\)/);
  assert.doesNotMatch(styles, /\.mobile-camera \{[\s\S]{0,320}border-radius: 50%/);
  assert.match(styles, /position: absolute/);
  assert.match(styles, /min-height: 86px/);
  assert.match(styles, /height: 100dvh/);
  assert.match(styles, /mobile-nav-icon\.home/);
  assert.match(styles, /mobile-nav-icon\.logout/);
});
