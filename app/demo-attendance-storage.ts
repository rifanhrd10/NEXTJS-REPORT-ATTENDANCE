export const DEMO_ATTENDANCE_STORAGE_KEY = "attendance-control-demo-records";
export const DEMO_ATTENDANCE_CHANGED_EVENT = "attendance-control-demo-records-changed";
const LEGACY_DEMO_ATTENDANCE_RECORD_IDS = new Set(["att-1", "att-2", "att-3"]);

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
  window.dispatchEvent(new Event(DEMO_ATTENDANCE_CHANGED_EVENT));
}

export function writeDemoAttendanceRecords(records: DemoAttendanceRecord[]) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(
    DEMO_ATTENDANCE_STORAGE_KEY,
    JSON.stringify(records),
  );
  window.dispatchEvent(new Event(DEMO_ATTENDANCE_CHANGED_EVENT));
}
