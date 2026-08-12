import type { Metadata } from "next";
import { MobileAttendance } from "./mobile-attendance";

export const metadata: Metadata = {
  applicationName: "Absensi Control",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Absensi",
  },
  title: "Absensi Karyawan",
  description:
    "Halaman absensi mobile web untuk karyawan dengan verifikasi wajah dan lokasi outlet.",
  icons: {
    apple: "/attendance-icon.svg",
    icon: "/attendance-icon.svg",
    shortcut: "/attendance-icon.svg",
  },
  manifest: "/attendance-manifest.webmanifest",
  other: {
    "mobile-web-app-capable": "yes",
    "msapplication-TileColor": "#0ea5e9",
  },
  themeColor: "#0ea5e9",
};

export default function AbsensiPage() {
  return <MobileAttendance />;
}
