export const DEMO_OUTLETS_STORAGE_KEY = "attendance-control-demo-outlets";
export const DEMO_OUTLETS_CHANGED_EVENT = "attendance-control-demo-outlets-changed";
const DEMO_OUTLETS_API_BOOTSTRAP_KEY =
  "attendance-control-demo-outlets-api-bootstrapped";
let outletsSyncPromise: Promise<DemoStoredOutlet[]> | null = null;

export type DemoStoredOutlet = {
  id: string;
  regionId?: string;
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
      regionId: String(outlet.regionId ?? "region-1"),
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
  void pushDemoOutletsToApi(outlets);
  window.dispatchEvent(new Event(DEMO_OUTLETS_CHANGED_EVENT));
}

function writeDemoOutletsCache(outlets: DemoStoredOutlet[]) {
  if (typeof window === "undefined") return;

  window.localStorage.setItem(
    DEMO_OUTLETS_STORAGE_KEY,
    JSON.stringify(normalizeDemoOutlets(outlets)),
  );
  window.dispatchEvent(new Event(DEMO_OUTLETS_CHANGED_EVENT));
}

async function pushDemoOutletsToApi(outlets: DemoStoredOutlet[]) {
  if (typeof window === "undefined" || outlets.length === 0) return;

  try {
    await fetch("/api/outlets", {
      body: JSON.stringify({ outlets: normalizeDemoOutlets(outlets) }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
  } catch {
    // localStorage remains the offline fallback when the API/D1 binding is unavailable.
  }
}

export async function syncDemoOutletsFromApi() {
  if (typeof window === "undefined") return [];

  if (outletsSyncPromise) return outletsSyncPromise;

  outletsSyncPromise = (async () => {
    try {
      const cachedOutlets = readDemoOutlets();
      const hasBootstrapped =
        window.localStorage.getItem(DEMO_OUTLETS_API_BOOTSTRAP_KEY) === "true";

      const response = await fetch("/api/outlets", { cache: "no-store" });
      if (!response.ok) return cachedOutlets;

      const payload = (await response.json()) as { outlets?: DemoStoredOutlet[] };
      const apiOutlets = Array.isArray(payload.outlets)
        ? normalizeDemoOutlets(payload.outlets)
        : [];

      if (cachedOutlets.length > 0 && !hasBootstrapped) {
        await pushDemoOutletsToApi(cachedOutlets);
        window.localStorage.setItem(DEMO_OUTLETS_API_BOOTSTRAP_KEY, "true");
        writeDemoOutletsCache(cachedOutlets);
        return cachedOutlets;
      }

      if (apiOutlets.length > 0) {
        window.localStorage.setItem(DEMO_OUTLETS_API_BOOTSTRAP_KEY, "true");
        writeDemoOutletsCache(apiOutlets);
        return apiOutlets;
      }

      window.localStorage.setItem(DEMO_OUTLETS_API_BOOTSTRAP_KEY, "true");
      return cachedOutlets;
    } catch {
      return readDemoOutlets();
    } finally {
      outletsSyncPromise = null;
    }
  })();

  return outletsSyncPromise;
}
