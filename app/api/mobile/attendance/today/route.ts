import {
  buildTodayResponse,
  jsonError,
  requireMobileEmployee,
  workDateKey,
} from "../../_lib";

export async function GET(request: Request) {
  try {
    const session = await requireMobileEmployee(request);
    if (!session) return jsonError("Token tidak valid.", 401, "UNAUTHORIZED");

    const url = new URL(request.url);
    const date = url.searchParams.get("date") || workDateKey();

    return Response.json({
      ok: true,
      ...buildTodayResponse(session.employee, session.master, date),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    return jsonError(message, 500, "SERVER_ERROR");
  }
}
