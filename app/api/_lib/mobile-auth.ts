import { findMobileSession } from "../../../db/auth-store";
import { ApiProblem } from "./http";
import { cookieValue, sessionCookie } from "./admin-auth";

export const MOBILE_ACCESS_COOKIE = "attendance_mobile_access";
export const MOBILE_REFRESH_COOKIE = "attendance_mobile_refresh";

export function mobileSessionCookies(
  request: Request,
  accessToken: string,
  refreshToken: string,
  expiresIn: number,
  refreshExpiresIn: number,
) {
  return [
    sessionCookie(MOBILE_ACCESS_COOKIE, accessToken, request, expiresIn),
    sessionCookie(MOBILE_REFRESH_COOKIE, refreshToken, request, refreshExpiresIn),
  ];
}

export function bearerToken(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim() || null;
}

export async function requireMobileSession(request: Request) {
  const token = bearerToken(request) ?? cookieValue(request, MOBILE_ACCESS_COOKIE);
  if (!token) throw new ApiProblem(401, "UNAUTHORIZED", "Token mobile diperlukan.");
  const principal = await findMobileSession(token);
  if (!principal) {
    throw new ApiProblem(401, "TOKEN_EXPIRED", "Token mobile tidak valid atau kedaluwarsa.");
  }
  return principal;
}
