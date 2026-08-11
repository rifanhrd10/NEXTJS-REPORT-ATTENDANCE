import {
  ApiAdmin,
  ApiEmployee,
  ApiOutlet,
  ApiPenaltyRule,
  ApiPosition,
  ApiRegion,
  listAdminMasterData,
  saveAdminMasterData,
} from "../../../db/attendance-store";

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  return Response.json({ error: message }, { status: 500 });
}

export async function GET() {
  try {
    return Response.json(await listAdminMasterData());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as {
      admins?: ApiAdmin[];
      employees?: ApiEmployee[];
      outlets?: ApiOutlet[];
      penalties?: ApiPenaltyRule[];
      positions?: ApiPosition[];
      regions?: ApiRegion[];
    };

    await saveAdminMasterData(payload);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
