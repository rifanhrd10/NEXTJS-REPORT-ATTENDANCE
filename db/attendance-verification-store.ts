import { getD1, type D1DatabaseLike } from "./runtime";

// Only verified digests are retained; neither the photo nor coordinates are stored here.
let ready: Promise<unknown> | undefined;
function ensureVerificationSchema(db: D1DatabaseLike) {
  return ready ??= db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS attendance_verifications (
      session_id TEXT NOT NULL, client_event_id TEXT NOT NULL, digest TEXT NOT NULL,
      expires_at INTEGER NOT NULL, score REAL, PRIMARY KEY (session_id, client_event_id)
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS attendance_verifications_expiry_idx ON attendance_verifications(expires_at)"),
  ]).catch((error) => { ready = undefined; throw error; });
}

export async function saveAttendanceVerification(input: {
  sessionId: string; clientEventId: string; digest: string; expiresAt: number; now: number; score: number | null;
}) {
  const db = await getD1();
  await ensureVerificationSchema(db);
  await db.batch([
    db.prepare("DELETE FROM attendance_verifications WHERE expires_at <= ?").bind(input.now),
    db.prepare(`INSERT INTO attendance_verifications (session_id, client_event_id, digest, expires_at, score)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(session_id, client_event_id) DO UPDATE SET
      digest = excluded.digest, expires_at = excluded.expires_at, score = excluded.score`)
      .bind(input.sessionId, input.clientEventId, input.digest, input.expiresAt, input.score),
  ]);
}

export async function findAttendanceVerification(sessionId: string, clientEventId: string, digest: string, now: number) {
  const db = await getD1();
  await ensureVerificationSchema(db);
  return db.prepare(`SELECT score FROM attendance_verifications
    WHERE session_id = ? AND client_event_id = ? AND digest = ? AND expires_at > ?`)
    .bind(sessionId, clientEventId, digest, now).first<{ score: number | null }>();
}
