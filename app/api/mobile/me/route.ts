import {
  buildMobileProfileResponse,
  jsonError,
  requireMobileEmployee,
} from "../_lib";

export async function GET(request: Request) {
  try {
    const session = await requireMobileEmployee(request);
    if (!session) return jsonError("Token tidak valid.", 401, "UNAUTHORIZED");

    return Response.json({
      ok: true,
      ...buildMobileProfileResponse(session.employee, session.master),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    return jsonError(message, 500, "SERVER_ERROR");
  }
}
