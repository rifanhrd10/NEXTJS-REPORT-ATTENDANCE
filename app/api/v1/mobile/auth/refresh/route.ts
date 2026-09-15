import { rotateMobileSession } from "../../../../../../db/auth-store";
import { clearSessionCookie, cookieValue } from "../../../../_lib/admin-auth";
import {
  apiJson,
  handleApiError,
  readJsonBody,
  requestId,
  requireSameOrigin,
} from "../../../../_lib/http";
import {
  bearerToken,
  mobileSessionCookies,
  MOBILE_ACCESS_COOKIE,
  MOBILE_REFRESH_COOKIE,
} from "../../../../_lib/mobile-auth";
import { stringField } from "../../../../_lib/validation";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    const nativeToken = bearerToken(request);
    if (!nativeToken) requireSameOrigin(request);
    const bodyText = await request.clone().text();
    const payload = bodyText
      ? await readJsonBody(request, 8 * 1024)
      : {};
    const bodyToken = stringField(payload, "refreshToken", {
      max: 256,
      optional: true,
    });
    const refreshToken = nativeToken ?? bodyToken ?? cookieValue(request, MOBILE_REFRESH_COOKIE);
    if (!refreshToken) {
      return apiJson(
        {
          code: "UNAUTHORIZED",
          error: "Refresh token diperlukan.",
          ok: false,
          requestId: id,
        },
        { requestId: id, status: 401 },
      );
    }
    const session = await rotateMobileSession(refreshToken);
    if (!session) {
      return apiJson(
        {
          code: "INVALID_REFRESH_TOKEN",
          error: "Refresh token tidak valid atau kedaluwarsa.",
          ok: false,
          requestId: id,
        },
        {
          cookies: [
            clearSessionCookie(MOBILE_ACCESS_COOKIE, request),
            clearSessionCookie(MOBILE_REFRESH_COOKIE, request),
          ],
          requestId: id,
          status: 401,
        },
      );
    }
    return apiJson(
      {
        ...(nativeToken || bodyToken
          ? {
              accessToken: session.accessToken,
              refreshToken: session.refreshToken,
              tokenType: "Bearer",
            }
          : {}),
        expiresIn: session.expiresIn,
        ok: true,
        refreshExpiresIn: session.refreshExpiresIn,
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
