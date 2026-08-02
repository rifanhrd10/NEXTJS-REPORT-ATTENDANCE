export const DEMO_ATTENDANCE_STORAGE_KEY = "attendance-control-demo-records";
export const DEMO_ATTENDANCE_CHANGED_EVENT = "attendance-control-demo-records-changed";
const DEMO_ATTENDANCE_API_BOOTSTRAP_KEY =
  "attendance-control-demo-records-api-bootstrapped";
const LEGACY_DEMO_ATTENDANCE_RECORD_IDS = new Set(["att-1", "att-2", "att-3"]);
let attendanceSyncPromise: Promise<DemoAttendanceRecord[]> | null = null;

export type DemoAttendanceRecord = {
  id: string;
  employeeId: string;
  outletId: string;
  shiftKey: string;
  type: "Masuk" | "Pulang";
  time: string;
  lateMinutes: number;
  deduction: number;
  status: string;
  faceStatus: string;
  locationStatus: string;
  antiSpoofScore: number;
  facePhoto?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  distance?: number;
  outletLatitude?: number;
  outletLongitude?: number;
  deleted?: boolean;
};

export function readDemoAttendanceRecords() {
  if (typeof window === "undefined") return [];

  try {
    const rawRecords = window.localStorage.getItem(DEMO_ATTENDANCE_STORAGE_KEY);
    if (!rawRecords) return [];
    const records = JSON.parse(rawRecords);
    return Array.isArray(records)
      ? (records as DemoAttendanceRecord[]).filter(
          (record) => !LEGACY_DEMO_ATTENDANCE_RECORD_IDS.has(record.id),
        )
      : [];
  } catch {
    return [];
  }
}

export function mergeDemoAttendanceRecords<T extends { id: string; deleted?: boolean }>(
  seedRecords: T[],
  storedRecords: T[],
) {
  const storedIds = new Set(storedRecords.map((record) => record.id));
  return [
    ...storedRecords.filter((record) => !record.deleted),
    ...seedRecords.filter((record) => !storedIds.has(record.id)),
  ];
}

export function writeDemoAttendanceRecord(record: DemoAttendanceRecord) {
  if (typeof window === "undefined") return;

  const records = readDemoAttendanceRecords();
  const nextRecords = [
    record,
    ...records.filter((item) => item.id !== record.id),
  ];
  window.localStorage.setItem(
    DEMO_ATTENDANCE_STORAGE_KEY,
    JSON.stringify(nextRecords),
  );
  void pushDemoAttendanceRecordsToApi([record]);
  window.dispatchEvent(new Event(DEMO_ATTENDANCE_CHANGED_EVENT));
}

export function writeDemoAttendanceRecords(records: DemoAttendanceRecord[]) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(
    DEMO_ATTENDANCE_STORAGE_KEY,
    JSON.stringify(records),
  );
  void pushDemoAttendanceRecordsToApi(records);
  window.dispatchEvent(new Event(DEMO_ATTENDANCE_CHANGED_EVENT));
}

function writeDemoAttendanceCache(records: DemoAttendanceRecord[]) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(
    DEMO_ATTENDANCE_STORAGE_KEY,
    JSON.stringify(records),
  );
  window.dispatchEvent(new Event(DEMO_ATTENDANCE_CHANGED_EVENT));
}

async function pushDemoAttendanceRecordsToApi(records: DemoAttendanceRecord[]) {
  if (typeof window === "undefined" || records.length === 0) return;

  try {
    await fetch("/api/attendance", {
      body: JSON.stringify({ records }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
  } catch {
    // localStorage remains the offline fallback when the API/D1 binding is unavailable.
  }
}

export async function syncDemoAttendanceRecordsFromApi() {
  if (typeof window === "undefined") return [];

  if (attendanceSyncPromise) return attendanceSyncPromise;

  attendanceSyncPromise = (async () => {
    try {
      const cachedRecords = readDemoAttendanceRecords();
      const response = await fetch("/api/attendance", { cache: "no-store" });
      if (!response.ok) return cachedRecords;

      const payload = (await response.json()) as {
        records?: DemoAttendanceRecord[];
      };
      const apiRecords = Array.isArray(payload.records) ? payload.records : [];
      const hasBootstrapped =
        window.localStorage.getItem(DEMO_ATTENDANCE_API_BOOTSTRAP_KEY) === "true";

      if (apiRecords.length === 0 && cachedRecords.length > 0 && !hasBootstrapped) {
        await pushDemoAttendanceRecordsToApi(cachedRecords);
        window.localStorage.setItem(DEMO_ATTENDANCE_API_BOOTSTRAP_KEY, "true");
        return cachedRecords;
      }

      window.localStorage.setItem(DEMO_ATTENDANCE_API_BOOTSTRAP_KEY, "true");
      writeDemoAttendanceCache(apiRecords);
      return apiRecords;
    } catch {
      return readDemoAttendanceRecords();
    } finally {
      attendanceSyncPromise = null;
    }
  })();

  return attendanceSyncPromise;
}
