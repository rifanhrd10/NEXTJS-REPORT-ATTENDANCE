import { ApiProblem, handleApiError, requestId, requireSameOrigin } from "../../../../_lib/http";
import { requireAdmin } from "../../../../_lib/admin-auth";
import {
  adminCanManageWorkforceOutlet,
  clearAttachmentReference,
  getAttachmentReference,
  setAttachmentReference,
} from "../../../../../../db/workforce-store";
import { getEvidenceBucket } from "../../../../../../db/runtime";

const IDENTIFIER = /^[A-Za-z0-9._:-]{1,128}$/;
const TYPES: Record<string, true> = { "application/pdf": true, "image/jpeg": true, "image/png": true };
const MAX_BYTES = 10 * 1024 * 1024;

type Context = { params: Promise<{ requestId: string }> };

async function authorize(request: Request, context: Context) {
  const admin = await requireAdmin(request);
  const { requestId: value } = await context.params;
  if (!IDENTIFIER.test(value)) throw new ApiProblem(422, "INVALID_REQUEST_ID", "ID permohonan tidak valid.");
  const reference = await getAttachmentReference(value);
  if (!reference) throw new ApiProblem(404, "REQUEST_NOT_FOUND", "Permohonan tidak ditemukan.");
  if (!(await adminCanManageWorkforceOutlet(admin, reference.outlet_id, new Date().toISOString().slice(0, 10)))) {
    throw new ApiProblem(403, "OUTLET_FORBIDDEN", "Permohonan berada di luar cakupan admin.");
  }
  return { admin, reference, requestId: value };
}

export async function GET(request: Request, context: Context) {
  const id = requestId(request);
  try {
    const { reference } = await authorize(request, context);
    if (!reference.attachment_key) throw new ApiProblem(404, "ATTACHMENT_NOT_FOUND", "Lampiran tidak ditemukan.");
    const bucket = await getEvidenceBucket();
    if (!bucket) throw new ApiProblem(503, "ATTACHMENT_STORAGE_UNAVAILABLE", "Penyimpanan lampiran belum tersedia.");
    const object = await bucket.get(reference.attachment_key);
    if (!object) throw new ApiProblem(404, "ATTACHMENT_NOT_FOUND", "Lampiran tidak ditemukan di penyimpanan.");
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(reference.attachment_name ?? "lampiran")}`,
      "Content-Type": reference.attachment_type ?? object.httpMetadata?.contentType ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": id,
    });
    return new Response(object.body, { headers });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function PUT(request: Request, context: Context) {
  const id = requestId(request);
  let key: string | null = null;
  try {
    requireSameOrigin(request);
    const { reference, requestId: value } = await authorize(request, context);
    if (reference.status !== "pending") throw new ApiProblem(409, "ATTACHMENT_NOT_ALLOWED", "Permohonan sudah diproses.");
    const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!TYPES[type]) throw new ApiProblem(415, "UNSUPPORTED_ATTACHMENT", "Lampiran harus PDF, JPG, atau PNG.");
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) throw new ApiProblem(413, "ATTACHMENT_TOO_LARGE", "Ukuran lampiran maksimal 10 MB.");
    const body = await request.arrayBuffer();
    if (!body.byteLength || body.byteLength > MAX_BYTES) throw new ApiProblem(413, "ATTACHMENT_TOO_LARGE", "Ukuran lampiran harus 1 byte–10 MB.");
    const name = (request.headers.get("x-file-name") ?? "lampiran").trim().replace(/[\\/\r\n]/g, "_").slice(0, 180) || "lampiran";
    const bucket = await getEvidenceBucket();
    if (!bucket) throw new ApiProblem(503, "ATTACHMENT_STORAGE_UNAVAILABLE", "Penyimpanan lampiran belum tersedia.");
    key = `workforce/${reference.employee_id}/${value}/${crypto.randomUUID()}`;
    await bucket.put(key, body, { customMetadata: { employeeId: reference.employee_id, requestId: value }, httpMetadata: { contentType: type } });
    try {
      await setAttachmentReference({ contentType: type, key, name, requestId: value, size: body.byteLength });
    } catch (error) {
      await bucket.delete(key);
      key = null;
      throw error;
    }
    return Response.json({ attachment: { contentType: type, name, size: body.byteLength }, ok: true }, { status: 201, headers: { "Cache-Control": "no-store", "X-Request-Id": id } });
  } catch (error) {
    return handleApiError(error, id);
  }
}

export async function DELETE(request: Request, context: Context) {
  const id = requestId(request);
  try {
    requireSameOrigin(request);
    const { reference, requestId: value } = await authorize(request, context);
    if (!reference.attachment_key) throw new ApiProblem(404, "ATTACHMENT_NOT_FOUND", "Lampiran tidak ditemukan.");
    await clearAttachmentReference(value, reference.attachment_key);
    const bucket = await getEvidenceBucket();
    if (bucket) await bucket.delete(reference.attachment_key);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store", "X-Request-Id": id } });
  } catch (error) {
    return handleApiError(error, id);
  }
}
