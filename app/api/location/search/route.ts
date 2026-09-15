import { getEnvString } from "../../../../db/runtime";
import { requireAdmin } from "../../_lib/admin-auth";
import { ApiProblem, apiJson, handleApiError, requestId } from "../../_lib/http";

const DEFAULT_LOCATION_SEARCH_URL = "https://nominatim.openstreetmap.org/search";

type NominatimResult = {
  display_name?: unknown;
  importance?: unknown;
  lat?: unknown;
  lon?: unknown;
  type?: unknown;
};

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    await requireAdmin(request, ["Super Admin", "HR Admin"]);
    const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
    if (query.length < 3 || query.length > 160) {
      throw new ApiProblem(
        422,
        "INVALID_LOCATION_QUERY",
        "Kata pencarian lokasi harus berisi 3–160 karakter.",
      );
    }

    const providerUrl =
      (await getEnvString("LOCATION_SEARCH_URL")) ?? DEFAULT_LOCATION_SEARCH_URL;
    const url = new URL(providerUrl);
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("countrycodes", "id");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "6");
    url.searchParams.set("q", query);

    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          Accept: "application/json",
          "Accept-Language": "id,en;q=0.8",
          "User-Agent": "AttendanceControl/1.0 location-picker",
        },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new ApiProblem(
        503,
        "LOCATION_SEARCH_UNAVAILABLE",
        "Layanan pencarian lokasi tidak dapat dihubungi.",
      );
    }
    if (!response.ok) {
      throw new ApiProblem(
        503,
        "LOCATION_SEARCH_UNAVAILABLE",
        "Layanan pencarian lokasi sedang tidak tersedia.",
      );
    }

    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) {
      throw new ApiProblem(
        502,
        "INVALID_LOCATION_RESPONSE",
        "Respons layanan pencarian lokasi tidak valid.",
      );
    }
    const results = payload
      .slice(0, 6)
      .flatMap((item: NominatimResult) => {
        const latitude = typeof item.lat === "string" ? Number(item.lat) : NaN;
        const longitude = typeof item.lon === "string" ? Number(item.lon) : NaN;
        if (
          typeof item.display_name !== "string" ||
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          latitude < -90 ||
          latitude > 90 ||
          longitude < -180 ||
          longitude > 180
        ) {
          return [];
        }
        return [
          {
            displayName: item.display_name.slice(0, 500),
            importance:
              typeof item.importance === "number" && Number.isFinite(item.importance)
                ? item.importance
                : 0,
            latitude,
            longitude,
            type: typeof item.type === "string" ? item.type.slice(0, 80) : "lokasi",
          },
        ];
      })
      .sort((first, second) => second.importance - first.importance);

    return apiJson({ ok: true, results }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
