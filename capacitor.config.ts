import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAPACITOR_SERVER_URL ?? "http://localhost:3000/absensi";

const config: CapacitorConfig = {
  appId: "com.attendance.control",
  appName: "Absensi Control",
  webDir: "android-web",
  server: {
    url: serverUrl,
    cleartext: serverUrl.startsWith("http://"),
  },
};

export default config;
