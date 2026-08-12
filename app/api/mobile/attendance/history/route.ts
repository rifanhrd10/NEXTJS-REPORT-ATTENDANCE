import {
  buildHistoryResponse,
  currentSalaryPeriodStartKey,
  jsonError,
  requireMobileEmployee,
} from "../../_lib";

export async function GET(request: Request) {
  try {
    const session = await requireMobileEmployee(request);
    if (!session) return jsonError("Token tidak valid.", 401, "UNAUTHORIZED");

    const url = new URL(request.url);
    const periodStart =
      url.searchParams.get("periodStart") || currentSalaryPeriodStartKey();

    return Response.json({
      ok: true,
      ...buildHistoryResponse(session.employee, session.master, periodStart),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    return jsonError(message, 500, "SERVER_ERROR");
  }
}
