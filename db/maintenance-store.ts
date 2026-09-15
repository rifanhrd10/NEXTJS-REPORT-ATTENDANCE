import { getD1, getEvidenceBucket } from "./runtime";
import { ensureAttendanceSchema } from "./attendance-store";

type ExpiredEvidenceRow = {
  evidence_key: string | null;
  id: string;
};

export async function deleteExpiredAttendanceEvidence(retentionDays: number) {
  await ensureAttendanceSchema();
  const db = await getD1();
  const bucket = await getEvidenceBucket();
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const { results = [] } = await db
    .prepare(`
      SELECT id, evidence_key
      FROM attendance_records
      WHERE work_date < ? AND (evidence_key IS NOT NULL OR face_photo IS NOT NULL)
      ORDER BY work_date ASC
      LIMIT 1000
    `)
    .bind(cutoff)
    .all<ExpiredEvidenceRow>();

  for (const row of results) {
    if (row.evidence_key) {
      if (!bucket) throw new Error("Binding EVIDENCE diperlukan untuk retensi bukti.");
      await bucket.delete(row.evidence_key);
    }
  }
  if (results.length > 0) {
    await db.batch(
      results.map((row) =>
        db
          .prepare(
            "UPDATE attendance_records SET evidence_key = NULL, face_photo = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          )
          .bind(row.id),
      ),
    );
  }
  return { cutoff, deleted: results.length, hasMore: results.length === 1000 };
}
