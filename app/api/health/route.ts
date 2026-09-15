import { getD1, getEnvString, getEvidenceBucket, isProductionRuntime } from "../../../db/runtime";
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
  const production = await isProductionRuntime();
  const faceProvider = Boolean(
    (await getEnvString("FACE_VERIFICATION_URL")) &&
    (await getEnvString("FACE_VERIFICATION_API_KEY")),
  );
  const ok = database && evidence && (!production || faceProvider);
  return apiJson(
    {
      components: {
        database,
        evidence,
        faceVerification: production ? faceProvider : true,
      },
      ok,
      status: ok ? "healthy" : "degraded",
    },
    { requestId: id, status: ok ? 200 : 503 },
  );
}
