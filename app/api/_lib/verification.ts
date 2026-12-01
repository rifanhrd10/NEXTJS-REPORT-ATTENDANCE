import { getEnvString, isProductionRuntime } from "../../../db/runtime";
import { ApiProblem } from "./http";

export type DevicePlatform = "android" | "ios" | "web";

async function providerRequest(
  url: string,
  apiKey: string,
  payload: Record<string, unknown>,
) {
  let response: Response;
  try {
    response = await fetch(url, {
      body: JSON.stringify(payload),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new ApiProblem(
      503,
      "VERIFICATION_UNAVAILABLE",
      "Layanan verifikasi eksternal tidak dapat dihubungi.",
    );
  }
  if (!response.ok) {
    throw new ApiProblem(
      503,
      "VERIFICATION_UNAVAILABLE",
      "Layanan verifikasi eksternal menolak request.",
    );
  }
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new ApiProblem(
      503,
      "VERIFICATION_INVALID_RESPONSE",
      "Respons layanan verifikasi tidak valid.",
    );
  }
  return result as Record<string, unknown>;
}

export async function verifyDeviceAttestation(input: {
  deviceId: string;
  platform: DevicePlatform;
  token?: string;
}) {
  const required =
    (await getEnvString("MOBILE_REQUIRE_DEVICE_ATTESTATION")) === "true" ||
    ((await isProductionRuntime()) && input.platform !== "web");
  if (input.platform === "web" && !required) return false;
  const url = await getEnvString("DEVICE_ATTESTATION_VERIFY_URL");
  const apiKey = await getEnvString("DEVICE_ATTESTATION_API_KEY");
  if (!url || !apiKey || !input.token) {
    if (required) {
      throw new ApiProblem(
        503,
        "ATTESTATION_NOT_CONFIGURED",
        "Verifikasi perangkat wajib tetapi provider belum dikonfigurasi.",
      );
    }
    return false;
  }
  const result = await providerRequest(url, apiKey, {
    deviceId: input.deviceId,
    platform: input.platform,
    token: input.token,
  });
  if (result.valid !== true) {
    throw new ApiProblem(403, "DEVICE_NOT_TRUSTED", "Integritas perangkat tidak valid.");
  }
  return true;
}
