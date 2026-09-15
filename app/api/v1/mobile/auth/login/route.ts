import { appendAuditLog } from "../../../../../../db/audit-store";
import {
  authenticateEmployeeCredentials,
  clearRateLimit,
  consumeRateLimit,
  createMobileSession,
  registerMobileDevice,
} from "../../../../../../db/auth-store";
import { requestClientAddress } from "../../../../_lib/admin-auth";
import {
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
} from "../../../../_lib/http";
import { mobileSessionCookies } from "../../../../_lib/mobile-auth";
import { mobileProfileResponse } from "../../../../_lib/mobile-service";
import { birthDateField, enumField, stringField } from "../../../../_lib/validation";
import { verifyDeviceAttestation } from "../../../../_lib/verification";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    const payload = await readJsonBody(request, 32 * 1024);
    const code = stringField(payload, "code", { max: 4, min: 4, pattern: /^\d{4}$/ });
    const birthDate = birthDateField(stringField(payload, "birthDate", { max: 10 }));
    const pin = stringField(payload, "pin", {
      max: 12,
      min: 6,
      pattern: /^\d{6,12}$/,
    });
    const deviceValue = payload.device;
    if (!deviceValue || typeof deviceValue !== "object" || Array.isArray(deviceValue)) {
      return apiJson(
        {
          code: "DEVICE_REQUIRED",
          error: "Informasi perangkat wajib dikirim.",
          ok: false,
          requestId: id,
        },
        { requestId: id, status: 422 },
      );
    }
    const device = deviceValue as Record<string, unknown>;
    const deviceId = stringField(device, "id", {
      max: 128,
      min: 16,
      pattern: /^[A-Za-z0-9._:-]+$/,
    });
    const platform = enumField(device, "platform", ["android", "ios", "web"] as const);
    const attestationToken = stringField(device, "attestationToken", {
      max: 16 * 1024,
      optional: true,
    });
    const rateLimitKey = `mobile-login:${requestClientAddress(request)}:${code}`;
    const rateLimit = await consumeRateLimit(rateLimitKey, {
      blockSeconds: 30 * 60,
      maxAttempts: 5,
      windowSeconds: 15 * 60,
    });
    if (!rateLimit.allowed) {
      return apiJson(
        {
          code: "RATE_LIMITED",
          error: "Terlalu banyak percobaan login. Coba lagi nanti.",
          ok: false,
          requestId: id,
        },
        {
          headers: { "Retry-After": String(rateLimit.retryAfter) },
          requestId: id,
          status: 429,
        },
      );
    }

    const employee = await authenticateEmployeeCredentials(code, birthDate, pin);
    if (!employee) {
      return apiJson(
        {
          code: "INVALID_CREDENTIALS",
          error: "Kredensial karyawan tidak cocok.",
          ok: false,
          requestId: id,
        },
        { requestId: id, status: 401 },
      );
    }
    const attested = await verifyDeviceAttestation({
      deviceId,
      platform,
      token: attestationToken,
    });
    const registered = await registerMobileDevice({
      attested,
      deviceId,
      employeeId: employee.id,
      platform,
    });
    if (!registered) {
      return apiJson(
        {
          code: "DEVICE_ALREADY_REGISTERED",
          error: "Perangkat sudah terdaftar pada karyawan lain.",
          ok: false,
          requestId: id,
        },
        { requestId: id, status: 409 },
      );
    }

    await clearRateLimit(rateLimitKey);
    const session = await createMobileSession(employee.id, deviceId);
    const nativeClient = platform !== "web";
    await appendAuditLog({
      action: "mobile.login",
      actor: { id: employee.id, role: "employee", type: "employee" },
      details: { attested, deviceId, platform },
      requestId: id,
      targetId: session.sessionId,
      targetType: "mobile-session",
    });
    return apiJson(
      {
        ...(nativeClient
          ? {
              accessToken: session.accessToken,
              refreshToken: session.refreshToken,
              tokenType: "Bearer",
            }
          : {}),
        expiresIn: session.expiresIn,
        ok: true,
        refreshExpiresIn: session.refreshExpiresIn,
        ...(await mobileProfileResponse(employee)),
      },
      {
        cookies: mobileSessionCookies(
          request,
          session.accessToken,
          session.refreshToken,
          session.expiresIn,
          session.refreshExpiresIn,
        ),
        requestId: id,
      },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
