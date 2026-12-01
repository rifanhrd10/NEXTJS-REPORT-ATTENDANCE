import { getEnvString, isProductionRuntime } from "../../../db/runtime";
import { ApiProblem } from "./http";

export type DevicePlatform = "android" | "ios" | "web";
export type FaceVerificationResult = {
  score: number | null;
  status: "pending" | "rejected" | "verified";
  summary: string;
};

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

export async function faceVerificationRequired() {
  return (
    (await isProductionRuntime()) ||
    (await getEnvString("MOBILE_REQUIRE_FACE_VERIFICATION")) === "true"
  );
}

export async function verifyFaceEvidence(input: {
  employeeId: string;
  photo: string;
}) : Promise<FaceVerificationResult> {
  const required = await faceVerificationRequired();
  const url = await getEnvString("FACE_VERIFICATION_URL");
  const apiKey = await getEnvString("FACE_VERIFICATION_API_KEY");
  if (!url || !apiKey) {
    if (required) {
      throw new ApiProblem(
        503,
        "FACE_PROVIDER_NOT_CONFIGURED",
        "Verifikasi wajah wajib tetapi provider belum dikonfigurasi.",
      );
    }
    return {
      score: null,
      status: "pending",
      summary: "Bukti wajah tersimpan dan menunggu verifikasi.",
    };
  }
  const result = await providerRequest(url, apiKey, {
    employeeId: input.employeeId,
    photo: input.photo,
  });
  const score = typeof result.score === "number" && Number.isFinite(result.score)
    ? Math.max(0, Math.min(100, result.score))
    : null;
  if (result.verified === true) {
    return { score, status: "verified", summary: "Wajah terverifikasi oleh provider." };
  }
  return { score, status: "rejected", summary: "Wajah tidak cocok atau liveness gagal." };
}

export async function requireFaceEnrollmentConfiguration() {
  const url = await getEnvString("FACE_ENROLLMENT_URL");
  const apiKey = await getEnvString("FACE_VERIFICATION_API_KEY");
  if (!url || !apiKey || !(await getEnvString("FACE_VERIFICATION_URL"))) {
    throw new ApiProblem(503, "FACE_ENROLLMENT_NOT_CONFIGURED", "Layanan pendaftaran wajah belum dikonfigurasi. Hubungi pengelola aplikasi.");
  }
  return { url, apiKey };
}

export async function enrollEmployeeFace(employeeId: string, photo: string) {
  const { url, apiKey } = await requireFaceEnrollmentConfiguration();
  const result = await providerRequest(url, apiKey, { employeeId, photo });
  if (result.employeeId !== employeeId || typeof result.enrolled !== "boolean") {
    throw new ApiProblem(503, "VERIFICATION_INVALID_RESPONSE", "Layanan pendaftaran belum mengonfirmasi karyawan yang dipilih.");
  }
  if (!result.enrolled) {
    throw new ApiProblem(422, "FACE_ENROLLMENT_REJECTED", "Foto belum dapat didaftarkan. Ambil foto ulang dengan pencahayaan yang cukup.");
  }
}
