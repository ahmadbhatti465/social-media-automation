import { decryptSecret, encryptSecret, CURRENT_KEY_VERSION } from "../crypto";
import { withTenant } from "../tenant";
import { adapterFor } from "./index";
import { PlatformError, type ConnectResult, type Connection, type PlatformId } from "./types";

interface Row {
  platform: PlatformId; account_ref: string; token_enc: string; refresh_enc: string; key_version: number;
  scopes: string[]; expires_at: Date | null; meta: Record<string, unknown>;
}

const REFRESH_SKEW_MS = 5 * 60_000;

function toConn(clientId: string, r: Row): Connection {
  return {
    clientId, platform: r.platform, accountRef: r.account_ref,
    accessToken: decryptSecret(r.token_enc),
    refreshToken: r.refresh_enc ? decryptSecret(r.refresh_enc) : "",
    expiresAt: r.expires_at, scopes: r.scopes, meta: r.meta,
  };
}

export async function saveConnection(clientId: string, platform: PlatformId, r: ConnectResult): Promise<void> {
  await withTenant(clientId, (db) =>
    db.query(
      `INSERT INTO social_connections (client_id, platform, account_ref, token_enc, refresh_enc, key_version, scopes, expires_at, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (client_id, platform, account_ref) DO UPDATE
         SET token_enc=$4, refresh_enc=$5, key_version=$6, scopes=$7, expires_at=$8, meta=$9, updated_at=now()`,
      [clientId, platform, r.accountRef, encryptSecret(r.accessToken), r.refreshToken ? encryptSecret(r.refreshToken) : "",
        CURRENT_KEY_VERSION, r.scopes, r.expiresAt ?? null, JSON.stringify(r.meta)],
    ),
  );
}

/**
 * Returns the newest connection for a platform with a usable access token, or null if none.
 * Refreshes inside a row lock so concurrent workers cannot both spend a rotating refresh token.
 */
export async function getConnection(clientId: string, platform: string): Promise<Connection | null> {
  const adapter = adapterFor(platform);
  if (!adapter) return null;
  return withTenant(clientId, async (db) => {
    const { rows } = await db.query<Row>(
      `SELECT platform, account_ref, token_enc, refresh_enc, key_version, scopes, expires_at, meta
         FROM social_connections WHERE client_id=$1 AND platform=$2 ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
      [clientId, platform],
    );
    if (!rows[0]) return null;
    let conn = toConn(clientId, rows[0]);
    if (conn.expiresAt && conn.expiresAt.getTime() - Date.now() < REFRESH_SKEW_MS) {
      try {
        const next = await adapter.refresh(conn);
        conn = { ...conn, accessToken: next.accessToken, refreshToken: next.refreshToken ?? conn.refreshToken, expiresAt: next.expiresAt ?? null };
        await db.query(
          `UPDATE social_connections SET token_enc=$3, refresh_enc=$4, key_version=$5, expires_at=$6, updated_at=now()
            WHERE client_id=$1 AND platform=$2 AND account_ref=$7`,
          [clientId, platform, encryptSecret(conn.accessToken), conn.refreshToken ? encryptSecret(conn.refreshToken) : "",
            CURRENT_KEY_VERSION, conn.expiresAt, conn.accountRef],
        );
      } catch (e) {
        if (e instanceof PlatformError) throw e;
        throw new PlatformError(`${adapter.label} token refresh failed: ${(e as Error).message} — reconnect the account`);
      }
    }
    return conn;
  });
}

export interface ConnectionSummary { platform: PlatformId; accountRef: string; label: string; expiresAt: Date | null; scopes: string[] }

export const listConnections = (clientId: string) =>
  withTenant(clientId, async (db) =>
    (await db.query<{ platform: PlatformId; account_ref: string; meta: { name?: string; username?: string; pageName?: string }; expires_at: Date | null; scopes: string[] }>(
      `SELECT platform, account_ref, meta, expires_at, scopes FROM social_connections WHERE client_id=$1 ORDER BY platform`, [clientId])).rows
      .map((r) => ({ platform: r.platform, accountRef: r.account_ref, label: r.meta.username ?? r.meta.pageName ?? r.meta.name ?? r.account_ref, expiresAt: r.expires_at, scopes: r.scopes }) as ConnectionSummary),
  );

export const deleteConnection = (clientId: string, platform: string) =>
  withTenant(clientId, (db) => db.query(`DELETE FROM social_connections WHERE client_id=$1 AND platform=$2`, [clientId, platform]));
