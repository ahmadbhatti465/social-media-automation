import { tx } from "./db";

export type AuditActor =
  | { type: "user"; id: string }
  | { type: "api_key"; id: string }
  | { type: "agent"; id: string }
  | { type: "system"; id?: string };

export interface AuditEvent {
  clientId: string | null;
  actor: AuditActor;
  action: string; // e.g. "auth.login", "apikey.create", "member.role_change"
  target?: string;
  meta?: Record<string, unknown>;
  ip?: string;
}

/**
 * Append a tenant-wide audit record. Never throws: auditing must not break the
 * action it describes (failures are logged). Secrets must not be put in meta.
 */
export async function audit(e: AuditEvent): Promise<void> {
  try {
    await tx(async (db) => {
      // Same transaction so the RLS tenant setting applies to the insert.
      if (e.clientId) {
        await db.query(`SELECT set_config('app.client_id', $1, true)`, [e.clientId]);
      }
      await db.query(
        `INSERT INTO audit_log (client_id, actor_type, actor_id, action, target, meta, ip)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [
          e.clientId,
          e.actor.type,
          e.actor.id ?? "",
          e.action,
          e.target ?? "",
          JSON.stringify(e.meta ?? {}),
          (e.ip ?? "").slice(0, 64),
        ],
      );
    });
  } catch (err) {
    console.error("[audit] failed to write", e.action, err);
  }
}
