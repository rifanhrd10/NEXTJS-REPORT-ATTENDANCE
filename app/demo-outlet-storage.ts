export const DEMO_OUTLETS_STORAGE_KEY = "attendance-control-demo-outlets";
export const DEMO_OUTLETS_CHANGED_EVENT = "attendance-control-demo-outlets-changed";

export type DemoStoredOutlet = {
  id: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: number;
  timezone?: string;
  status?: string;
  shifts?: Record<string, { name: string; start: string; end: string }>;
};

export function readDemoOutlets() {
  if (typeof window === "undefined") return [];

  try {
    const rawOutlets = window.localStorage.getItem(DEMO_OUTLETS_STORAGE_KEY);
    if (!rawOutlets) return [];
    const outlets = JSON.parse(rawOutlets);
    return Array.isArray(outlets) ? (outlets as DemoStoredOutlet[]) : [];
  } catch {
    return [];
  }
}

export function writeDemoOutlets(outlets: DemoStoredOutlet[]) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(DEMO_OUTLETS_STORAGE_KEY, JSON.stringify(outlets));
  window.dispatchEvent(new Event(DEMO_OUTLETS_CHANGED_EVENT));
}
