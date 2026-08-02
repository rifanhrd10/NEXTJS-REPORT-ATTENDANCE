import {
  ApiAttendanceRecord,
  listAttendanceRecords,
  upsertAttendanceRecords,
} from "../../../db/attendance-store";

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  return Response.json({ error: message }, { status: 500 });
}

export async function GET() {
  try {
    const records = await listAttendanceRecords();
    return Response.json({ records });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as {
      record?: ApiAttendanceRecord;
      records?: ApiAttendanceRecord[];
    };
    const records = Array.isArray(payload.records)
      ? payload.records
      : payload.record
        ? [payload.record]
        : [];

    await upsertAttendanceRecords(records);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
