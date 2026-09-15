import { revokeMobileSession } from "../../../../../../db/auth-store";
import { clearSessionCookie, cookieValue } from "../../../../_lib/admin-auth";
import { apiJson, handleApiError, requestId, requireSameOrigin } from "../../../../_lib/http";
import {
  bearerToken,
  MOBILE_ACCESS_COOKIE,
  MOBILE_REFRESH_COOKIE,
} from "../../../../_lib/mobile-auth";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    const accessToken = bearerToken(request) ?? cookieValue(request, MOBILE_ACCESS_COOKIE);
    if (!bearerToken(request)) requireSameOrigin(request);
    const refreshToken = cookieValue(request, MOBILE_REFRESH_COOKIE);
    if (accessToken) await revokeMobileSession(accessToken);
    if (refreshToken) await revokeMobileSession(refreshToken);
    return apiJson(
      { ok: true },
      {
        cookies: [
          clearSessionCookie(MOBILE_ACCESS_COOKIE, request),
          clearSessionCookie(MOBILE_REFRESH_COOKIE, request),
        ],
        requestId: id,
      },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
