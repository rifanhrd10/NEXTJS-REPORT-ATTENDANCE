import { findAdminSession } from "../../../db/auth-store";
import type { AdminPrincipal } from "../../../db/auth-store";
import { ApiProblem } from "./http";

export const ADMIN_SESSION_COOKIE = "attendance_admin";

export function cookieValue(request: Request, name: string) {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName === name) return decodeURIComponent(rawValue.join("="));
  }
  return null;
}

export function sessionCookie(
  name: string,
  value: string,
  request: Request,
  maxAgeSeconds: number,
) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Strict${secure}`;
}

export function clearSessionCookie(name: string, request: Request) {
  return sessionCookie(name, "", request, 0);
}

export async function requireAdmin(
  request: Request,
  roles?: readonly AdminPrincipal["role"][],
) {
  const token = cookieValue(request, ADMIN_SESSION_COOKIE);
  if (!token) throw new ApiProblem(401, "UNAUTHORIZED", "Sesi admin diperlukan.");
  const admin = await findAdminSession(token);
  if (!admin) throw new ApiProblem(401, "UNAUTHORIZED", "Sesi admin tidak valid atau kedaluwarsa.");
  if (roles && !roles.includes(admin.role)) {
    throw new ApiProblem(403, "FORBIDDEN", "Role admin tidak memiliki akses.");
  }
  return admin;
}

export function adminCanAccessOutlet(admin: AdminPrincipal, outletId: string) {
  if (admin.role === "Super Admin" || admin.role === "HR Admin") return true;
  return admin.outletScope === outletId;
}

export function requestClientAddress(request: Request) {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}
