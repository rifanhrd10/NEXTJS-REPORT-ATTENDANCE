import { getD1, getEvidenceBucket } from "../../../db/runtime";
import { apiJson, requestId } from "../_lib/http";

export async function GET(request: Request) {
  const id = requestId(request);
  let database = false;
  try {
    const db = await getD1();
    await db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    database = true;
  } catch {
    database = false;
  }
  const evidence = Boolean(await getEvidenceBucket());
  const ok = database && evidence;
  return apiJson(
    {
      components: {
        database,
        evidence,
      },
      ok,
      status: ok ? "healthy" : "degraded",
    },
    { requestId: id, status: ok ? 200 : 503 },
  );
}
