import { requireAdmin } from "../../../_lib/admin-auth";
import { apiJson, handleApiError, requestId } from "../../../_lib/http";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    const admin = await requireAdmin(request);
    return apiJson({ admin, ok: true }, { requestId: id });
  } catch (error) {
    return handleApiError(error, id);
  }
}
