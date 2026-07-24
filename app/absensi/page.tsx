import type { Metadata } from "next";
import { MobileAttendance } from "./mobile-attendance";

export const metadata: Metadata = {
  title: "Absensi Karyawan",
  description:
    "Halaman absensi mobile web untuk karyawan dengan verifikasi wajah dan lokasi outlet.",
};

export default function AbsensiPage() {
  return <MobileAttendance />;
}
