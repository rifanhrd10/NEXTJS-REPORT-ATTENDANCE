import {
  ApiOutlet,
  listOutlets,
  upsertOutlets,
} from "../../../db/attendance-store";

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  return Response.json({ error: message }, { status: 500 });
}

export async function GET() {
  try {
    const outlets = await listOutlets();
    return Response.json({ outlets });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as { outlets?: ApiOutlet[] };
    const outlets = Array.isArray(payload.outlets) ? payload.outlets : [];

    await upsertOutlets(outlets);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
