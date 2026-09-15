import { getD1 } from "./runtime";

export type AuditActor = {
  id: string;
  role: string;
  type: "admin" | "employee" | "system";
};

let auditSchemaPromise: Promise<void> | null = null;

async function ensureAuditSchema() {
  if (auditSchemaPromise) return auditSchemaPromise;
  auditSchemaPromise = (async () => {
    const db = await getD1();
    await db.batch([
      db.prepare(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY NOT NULL,
          actor_type TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          actor_role TEXT NOT NULL,
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT,
          request_id TEXT NOT NULL,
          details_json TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `),
      db.prepare("CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON audit_logs(actor_type, actor_id, created_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS audit_logs_target_idx ON audit_logs(target_type, target_id, created_at)"),
    ]);
  })().catch((error) => {
    auditSchemaPromise = null;
    throw error;
  });
  return auditSchemaPromise;
}

export async function appendAuditLog(input: {
  action: string;
  actor: AuditActor;
  details?: Record<string, unknown>;
  requestId: string;
  targetId?: string;
  targetType: string;
}) {
  await ensureAuditSchema();
  const db = await getD1();
  await db
    .prepare(`
      INSERT INTO audit_logs (
        id, actor_type, actor_id, actor_role, action, target_type,
        target_id, request_id, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      crypto.randomUUID(),
      input.actor.type,
      input.actor.id,
      input.actor.role,
      input.action,
      input.targetType,
      input.targetId ?? null,
      input.requestId,
      JSON.stringify(input.details ?? {}),
    )
    .run();
}
