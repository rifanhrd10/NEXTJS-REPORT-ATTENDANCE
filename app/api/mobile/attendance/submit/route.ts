import type { MobileSubmitPayload } from "../../_lib";
import {
  jsonError,
  requireMobileEmployee,
  submitMobileAttendance,
} from "../../_lib";

export async function POST(request: Request) {
  try {
    const session = await requireMobileEmployee(request);
    if (!session) return jsonError("Token tidak valid.", 401, "UNAUTHORIZED");

    const payload = (await request.json()) as MobileSubmitPayload;
    const result = await submitMobileAttendance(
      session.employee,
      session.master,
      payload,
    );

    if ("error" in result) return result.error;

    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    return jsonError(message, 500, "SERVER_ERROR");
  }
}
