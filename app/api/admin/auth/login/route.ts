import {
  authenticateAdminCredentials,
  clearRateLimit,
  consumeRateLimit,
  createAdminSession,
} from "../../../../../db/auth-store";
import { getEnvString } from "../../../../../db/runtime";
import {
  ADMIN_SESSION_COOKIE,
  requestClientAddress,
  sessionCookie,
} from "../../../_lib/admin-auth";
import { apiJson, handleApiError, readJsonBody, requestId } from "../../../_lib/http";
import { stringField } from "../../../_lib/validation";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    const payload = await readJsonBody(request, 8 * 1024);
    const email = stringField(payload, "email", {
      max: 254,
      pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    }).toLowerCase();
    const minimumPasswordLength =
      (await getEnvString("APP_ENV")) === "development" ? 8 : 12;
    const password = stringField(payload, "password", {
      max: 128,
      min: minimumPasswordLength,
    });
    const rateLimitKey = `admin-login:${requestClientAddress(request)}:${email}`;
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

    const admin = await authenticateAdminCredentials(email, password);
    if (!admin) {
      return apiJson(
        {
          code: "INVALID_CREDENTIALS",
          error: "Email atau password tidak cocok.",
          ok: false,
          requestId: id,
        },
        { requestId: id, status: 401 },
      );
    }

    await clearRateLimit(rateLimitKey);
    const session = await createAdminSession(admin.id);
    return apiJson(
      { admin, ok: true },
      {
        cookies: [
          sessionCookie(
            ADMIN_SESSION_COOKIE,
            session.token,
            request,
            session.expiresAt - Math.floor(Date.now() / 1000),
          ),
        ],
        requestId: id,
      },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
