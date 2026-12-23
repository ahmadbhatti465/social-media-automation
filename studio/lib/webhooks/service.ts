import crypto from "node:crypto";

import { audit } from "../audit";
import { CURRENT_KEY_VERSION, decryptSecret, encryptSecret } from "../crypto";
import { tx } from "../db";
import { assertSafeUrl, readCapped, resolveAndCheck } from "../runtime/safe-http";
import { withTenant } from "../tenant";
import { EVENT_TYPES, MAX_ATTEMPTS, matchesEvent, newWebhookSecret, nextDelaySeconds, signWebhook } from "./sign";

export interface EndpointRow { id: string; url: string; events: string[]; description: string; enabled: boolean; created_at: string }

// ── management ──────────────────────────────────────────────────────────────

function checkUrl(url: string) {
  const u = new URL(url); // throws on garbage
  assertSafeUrl(u.toString(), [u.hostname]); // https only, no creds, no private literals
  return u;
}

/** Returns the signing secret exactly once. */
export async function createEndpoint(clientId: string, userId: string, i: { url: string; events: string[]; description?: string }): Promise<{ id: string; secret: string }> {
  const u = checkUrl(i.url);
  const events = i.events.length ? i.events : ["*"];
  for (const e of events) if (e !== "*" && !(EVENT_TYPES as readonly string[]).includes(e)) throw new Error(`Unknown event: ${e}`);
  const count = await withTenant(clientId, async (db) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM webhook_endpoints WHERE client_id=$1`, [clientId])).rows[0].n);
  if (count >= 10) throw new Error("A workspace can have at most 10 webhook endpoints.");
  const secret = newWebhookSecret();
  const id = await withTenant(clientId, async (db) => (await db.query<{ id: string }>(
    `INSERT INTO webhook_endpoints (client_id, url, secret_enc, events, description, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [clientId, u.toString(), encryptSecret(secret), events, (i.description ?? "").slice(0, 200), userId])).rows[0].id);
  await audit({ clientId, actor: { type: "user", id: userId }, action: "webhook.create", target: u.hostname, meta: { events } });
  return { id, secret };
}

export const listEndpoints = (clientId: string) =>
  withTenant(clientId, async (db) => (await db.query<EndpointRow>(`SELECT id, url, events, description, enabled, created_at FROM webhook_endpoints WHERE client_id=$1 ORDER BY created_at`, [clientId])).rows);

export async function setEndpointEnabled(clientId: string, userId: string, id: string, enabled: boolean) {
  await withTenant(clientId, (db) => db.query(`UPDATE webhook_endpoints SET enabled=$3 WHERE id=$1 AND client_id=$2`, [id, clientId, enabled]));
  await audit({ clientId, actor: { type: "user", id: userId }, action: enabled ? "webhook.enable" : "webhook.disable", target: id });
}
export async function deleteEndpoint(clientId: string, userId: string, id: string) {
  await withTenant(clientId, (db) => db.query(`DELETE FROM webhook_endpoints WHERE id=$1 AND client_id=$2`, [id, clientId]));
  await audit({ clientId, actor: { type: "user", id: userId }, action: "webhook.delete", target: id });
}
export const recentDeliveries = (clientId: string, limit = 25) =>
  withTenant(clientId, async (db) => (await db.query<{ id: string; event_type: string; status: string; attempts: number; last_status: number | null; last_error: string; created_at: string; url: string }>(
    `SELECT d.id, d.event_type, d.status, d.attempts, d.last_status, d.last_error, d.created_at, e.url
       FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE d.client_id=$1 ORDER BY d.created_at DESC LIMIT $2`, [clientId, limit])).rows);

// ── emitting ────────────────────────────────────────────────────────────────

/** Queue an event for every subscribed endpoint. Never throws: webhooks must not break the pipeline. */
export async function emitEvent(clientId: string, type: string, data: Record<string, unknown>, only?: string): Promise<number> {
  try {
    return await withTenant(clientId, async (db) => {
      const eps = (await db.query<{ id: string; events: string[] }>(
        `SELECT id, events FROM webhook_endpoints WHERE client_id=$1 AND enabled ${only ? "AND id=$2" : ""}`, only ? [clientId, only] : [clientId])).rows
        .filter((e) => matchesEvent(e.events, type));
      if (!eps.length) return 0;
      const eventId = crypto.randomUUID();
      const payload = JSON.stringify({ id: eventId, type, created_at: new Date().toISOString(), data });
      for (const e of eps) {
        await db.query(`INSERT INTO webhook_deliveries (client_id, endpoint_id, event_id, event_type, payload) VALUES ($1,$2,$3,$4,$5::jsonb) ON CONFLICT DO NOTHING`, [clientId, e.id, eventId, type, payload]);
      }
      return eps.length;
    });
  } catch (e) {
    console.error("[webhooks] emit failed", type, (e as Error).message);
    return 0;
  }
}

// ── delivery (worker) ───────────────────────────────────────────────────────

interface Due { id: string; client_id: string; endpoint_id: string; event_id: string; payload: unknown; attempts: number }

/** Delivers due events. Safe with several workers: rows are leased with SKIP LOCKED. */
export async function deliverDue(limit = 25): Promise<{ delivered: number; retried: number; failed: number }> {
  const due = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    return (await db.query<Due>(
      `UPDATE webhook_deliveries SET next_attempt_at = now() + interval '2 minutes'
        WHERE id IN (SELECT id FROM webhook_deliveries WHERE status='pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING id, client_id, endpoint_id, event_id, payload, attempts`, [limit])).rows;
  });
  const out = { delivered: 0, retried: 0, failed: 0 };
  for (const d of due) {
    const r = await attempt(d);
    out[r]++;
  }
  return out;
}

async function attempt(d: Due): Promise<"delivered" | "retried" | "failed"> {
  const ep = await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    return (await db.query<{ url: string; secret_enc: string; enabled: boolean }>(`SELECT url, secret_enc, enabled FROM webhook_endpoints WHERE id=$1`, [d.endpoint_id])).rows[0];
  });
  let status: number | null = null, error = "", ok = false;
  if (!ep || !ep.enabled) { error = "endpoint disabled or removed"; }
  else {
    try {
      const u = checkUrl(ep.url);
      await resolveAndCheck(u); // DNS may have changed since creation
      const body = JSON.stringify(d.payload);
      const ts = Math.floor(Date.now() / 1000);
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 10_000);
      try {
        const res = await fetch(u, {
          method: "POST", redirect: "manual", signal: ctl.signal, body,
          headers: {
            "content-type": "application/json", "user-agent": "agent-platform-webhooks/1.0",
            "x-webhook-id": d.event_id, "x-webhook-timestamp": String(ts), "x-webhook-signature": signWebhook(decryptSecret(ep.secret_enc), ts, body),
          },
        });
        status = res.status;
        await readCapped(res, 4096); // drain, bounded
        ok = res.status >= 200 && res.status < 300;
        if (!ok) error = res.status >= 300 && res.status < 400 ? "redirects are not followed" : `HTTP ${res.status}`;
      } finally { clearTimeout(timer); }
    } catch (e) { error = (e as Error).name === "AbortError" ? "timed out" : (e as Error).message.slice(0, 200); }
  }
  const attempts = d.attempts + 1;
  const delay = ok ? null : !ep || !ep.enabled ? null : nextDelaySeconds(attempts);
  const finalFail = !ok && delay === null;
  await tx(async (db) => {
    await db.query(`SELECT set_config('app.system','on',true)`);
    await db.query(
      `UPDATE webhook_deliveries SET attempts=$2, last_status=$3, last_error=$4,
              status = CASE WHEN $5 THEN 'delivered' WHEN $6 THEN 'failed' ELSE 'pending' END,
              delivered_at = CASE WHEN $5 THEN now() END,
              next_attempt_at = CASE WHEN $5 OR $6 THEN next_attempt_at ELSE now() + ($7 || ' seconds')::interval END
        WHERE id=$1`, [d.id, attempts, status, error, ok, finalFail, String(delay ?? 0)]);
  });
  return ok ? "delivered" : finalFail ? "failed" : "retried";
}
export { MAX_ATTEMPTS };
