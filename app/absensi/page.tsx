import type { Metadata } from "next";
import { MobileAttendance } from "./mobile-attendance";

export const metadata: Metadata = {
  applicationName: "SORA Attendance",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "SORA",
  },
  title: "Absensi Karyawan · SORA",
  description:
    "Halaman absensi mobile web untuk karyawan dengan verifikasi wajah dan lokasi outlet.",
  icons: {
    apple: "/apple-touch-icon.png",
    icon: "/favicon-32.png",
    shortcut: "/favicon.ico",
  },
  manifest: "/attendance-manifest.webmanifest",
  other: {
    "mobile-web-app-capable": "yes",
    "msapplication-TileColor": "#10284f",
  },
  themeColor: "#10284f",
};

export default function AbsensiPage() {
  return <MobileAttendance />;
}
