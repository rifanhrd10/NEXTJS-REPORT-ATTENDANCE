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

export function normalizeDemoOutlets(outlets: DemoStoredOutlet[]) {
  const outletsById = new Map<string, DemoStoredOutlet>();

  outlets.forEach((outlet) => {
    if (!outlet || typeof outlet.id !== "string") return;

    const id = outlet.id.trim();
    if (!id) return;

    const radius = Number(outlet.radius);

    outletsById.set(id, {
      ...outlet,
      address: String(outlet.address ?? ""),
      id,
      latitude: String(outlet.latitude ?? ""),
      longitude: String(outlet.longitude ?? ""),
      name: String(outlet.name ?? "Outlet").trim() || "Outlet",
      radius: Number.isFinite(radius) ? radius : 100,
    });
  });

  return [...outletsById.values()];
}

export function readDemoOutlets() {
  if (typeof window === "undefined") return [];

  try {
    const rawOutlets = window.localStorage.getItem(DEMO_OUTLETS_STORAGE_KEY);
    if (!rawOutlets) return [];
    const outlets = JSON.parse(rawOutlets);
    return Array.isArray(outlets)
      ? normalizeDemoOutlets(outlets as DemoStoredOutlet[])
      : [];
  } catch {
    return [];
  }
}

export function writeDemoOutlets(outlets: DemoStoredOutlet[]) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(
    DEMO_OUTLETS_STORAGE_KEY,
    JSON.stringify(normalizeDemoOutlets(outlets)),
  );
  window.dispatchEvent(new Event(DEMO_OUTLETS_CHANGED_EVENT));
}
