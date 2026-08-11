export const DEMO_ATTENDANCE_STORAGE_KEY = "attendance-control-demo-records";
export const DEMO_ATTENDANCE_CHANGED_EVENT = "attendance-control-demo-records-changed";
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

function lightweightAttendanceRecord(record: DemoAttendanceRecord) {
  const lightweightRecord = { ...record };
  delete lightweightRecord.facePhoto;
  return lightweightRecord;
}

function lightweightAttendanceRecords(records: DemoAttendanceRecord[]) {
  return records.map(lightweightAttendanceRecord);
}

export function readDemoAttendanceRecords() {
  if (typeof window === "undefined") return [];

  try {
    const rawRecords = window.localStorage.getItem(DEMO_ATTENDANCE_STORAGE_KEY);
    if (!rawRecords) return [];
    const records = JSON.parse(rawRecords);
    if (!Array.isArray(records)) return [];

    const parsedRecords = records as DemoAttendanceRecord[];
    const hadStoredPhotos = parsedRecords.some(
      (record) => typeof record.facePhoto === "string" && record.facePhoto.length > 0,
    );
    const normalizedRecords = parsedRecords
      .filter((record) => !LEGACY_DEMO_ATTENDANCE_RECORD_IDS.has(record.id))
      .map(lightweightAttendanceRecord);

    if (hadStoredPhotos) {
      window.localStorage.setItem(
        DEMO_ATTENDANCE_STORAGE_KEY,
        JSON.stringify(normalizedRecords),
      );
    }

    return normalizedRecords;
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
    lightweightAttendanceRecord(record),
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
    JSON.stringify(lightweightAttendanceRecords(records)),
  );
  void pushDemoAttendanceRecordsToApi(records);
  window.dispatchEvent(new Event(DEMO_ATTENDANCE_CHANGED_EVENT));
}

function writeDemoAttendanceCache(records: DemoAttendanceRecord[]) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(
    DEMO_ATTENDANCE_STORAGE_KEY,
    JSON.stringify(lightweightAttendanceRecords(records)),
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
      const response = await fetch("/api/attendance", { cache: "no-store" });
      if (!response.ok) return readDemoAttendanceRecords();

      const payload = (await response.json()) as {
        records?: DemoAttendanceRecord[];
      };
      const apiRecords = Array.isArray(payload.records) ? payload.records : [];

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
