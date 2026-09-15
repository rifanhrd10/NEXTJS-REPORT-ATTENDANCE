import { revokeAdminSession } from "../../../../../db/auth-store";
import {
  ADMIN_SESSION_COOKIE,
  clearSessionCookie,
  cookieValue,
} from "../../../_lib/admin-auth";
import { apiJson, handleApiError, requestId, requireSameOrigin } from "../../../_lib/http";

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const token = cookieValue(request, ADMIN_SESSION_COOKIE);
    if (token) await revokeAdminSession(token);
    return apiJson(
      { ok: true },
      {
        cookies: [clearSessionCookie(ADMIN_SESSION_COOKIE, request)],
        requestId: id,
      },
    );
  } catch (error) {
    return handleApiError(error, id);
  }
}
