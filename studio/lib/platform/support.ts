import { asSystem } from "../ops/system";

/** Also checked in middleware.ts, which refuses every write while this cookie is present. */
export const SUPPORT_COOKIE = "rea_support";
export const SUPPORT_MINUTES = 30;

export interface SupportSession { id: string; client_id: string; client_name: string; reason: string; expires_at: string }

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

/** The live session, only for the operator who opened it and only while they are still an operator. */
export async function activeSupportSession(sessionId: string, adminId: string): Promise<SupportSession | null> {
  if (!isUuid(sessionId)) return null;
  return asSystem(async (db) => (await db.query<SupportSession>(
    `SELECT s.id, s.client_id, c.name AS client_name, s.reason, s.expires_at
       FROM support_sessions s JOIN clients c ON c.id = s.client_id JOIN platform_admins p ON p.user_id = s.admin_id
      WHERE s.id=$1 AND s.admin_id=$2 AND s.ended_at IS NULL AND s.expires_at > now()`, [sessionId, adminId])).rows[0] ?? null);
}
