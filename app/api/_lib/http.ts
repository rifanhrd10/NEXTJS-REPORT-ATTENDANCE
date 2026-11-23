export class ApiProblem extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiProblem";
  }
}

const API_SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
} as const;

export function requestId(request: Request) {
  const supplied = request.headers.get("x-request-id")?.trim();
  return supplied && /^[A-Za-z0-9._:-]{8,128}$/.test(supplied)
    ? supplied
    : crypto.randomUUID();
}

export function apiJson(
  payload: Record<string, unknown>,
  options: { cookies?: string[]; requestId: string; status?: number; headers?: HeadersInit },
) {
  const headers = new Headers(API_SECURITY_HEADERS);
  headers.set("X-Request-Id", options.requestId);
  if (options.headers) {
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
  }
  options.cookies?.forEach((cookie) => headers.append("Set-Cookie", cookie));
  return Response.json(payload, { status: options.status ?? 200, headers });
}

export function apiError(
  requestIdValue: string,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) {
  return apiJson(
    {
      code,
      ...(details ? { details } : {}),
      error: message,
      ok: false,
      requestId: requestIdValue,
    },
    { requestId: requestIdValue, status },
  );
}

export function handleApiError(error: unknown, requestIdValue: string) {
  if (error instanceof ApiProblem) {
    return apiError(
      requestIdValue,
      error.status,
      error.code,
      error.message,
      error.details,
    );
  }
  // D1 triggers enforce the same lock inside concurrent writes.
  if (error instanceof Error && /PAYROLL_LOCKED/.test(error.message)) {
    return apiError(requestIdValue, 409, "PAYROLL_LOCKED", "Periode payroll sudah dikunci. Gunakan penyesuaian payroll dengan alasan.");
  }
  if (error instanceof Error) {
    const conflicts: Record<string, string> = {
      ROSTER_CHANGED: "Jadwal berubah saat absensi diproses. Muat ulang jadwal dan ambil bukti baru.",
      ATTENDANCE_EXISTS: "Jadwal sudah memiliki absensi. Gunakan pengajuan koreksi.",
      ABSENCE_CONFLICT: "Absensi bertentangan dengan ketidakhadiran yang disetujui.",
      OPEN_BREAK: "Akhiri istirahat sebelum absen pulang.",
    };
    for (const [code, message] of Object.entries(conflicts)) {
      if (error.message.includes(code)) return apiError(requestIdValue, 409, code, message);
    }
  }

  console.error(JSON.stringify({
    error: error instanceof Error ? error.message : String(error),
    event: "api_error",
    requestId: requestIdValue,
  }));
  return apiError(
    requestIdValue,
    500,
    "SERVER_ERROR",
    "Terjadi kesalahan pada server.",
  );
}

export async function readJsonBody(
  request: Request,
  maxBytes = 64 * 1024,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new ApiProblem(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type harus application/json.");
  }

  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new ApiProblem(413, "PAYLOAD_TOO_LARGE", "Ukuran request melebihi batas.");
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new ApiProblem(413, "PAYLOAD_TOO_LARGE", "Ukuran request melebihi batas.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiProblem(400, "INVALID_JSON", "Body JSON tidak valid.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiProblem(422, "INVALID_BODY", "Body harus berupa object JSON.");
  }
  return parsed as Record<string, unknown>;
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return;

  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    throw new ApiProblem(400, "INVALID_REQUEST_URL", "URL request tidak valid.");
  }
  if (origin !== requestOrigin) {
    throw new ApiProblem(403, "ORIGIN_FORBIDDEN", "Origin request tidak diizinkan.");
  }
}
