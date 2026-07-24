import type { Metadata } from "next";
import { AttendanceApp } from "./attendance-app";

export const metadata: Metadata = {
  title: "Attendance Control",
  description:
    "Aplikasi absensi online dengan verifikasi wajah, lokasi outlet, shift, potongan keterlambatan, dan monitoring admin.",
};

export default function Home() {
  return <AttendanceApp />;
}
