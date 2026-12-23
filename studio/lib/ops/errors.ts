import { fingerprint, scrub } from "./scrub";
import { asSystem } from "./system";

export type ErrorSource = "web" | "api" | "worker" | "scheduler";
export interface ErrorContext {
  source: ErrorSource;
  /** Where it happened: a route pattern, queue or timer name. Part of the grouping key, so never put ids here. */
  location: string;
  clientId?: string | null;
  /** Ids and other harmless scalars only; never request bodies, prompts or tool output. */
  extra?: Record<string, string | number | boolean | null | undefined>;
}
/** Set by lib/ops/start.ts. Global because Next bundles instrumentation and routes separately. */
type Forward = (error: Error, ctx: ErrorContext, fp: string) => void;
const g = globalThis as { __opsForward?: Forward; __opsBudget?: { minute: number; used: number; dropped: number } };
export const setErrorForwarder = (f: Forward) => { g.__opsForward = f; };

export const release = () => process.env.APP_RELEASE ?? "";
const PER_MINUTE = 120;

/** An error storm must not become a database storm. */
function withinBudget(now = Date.now()): boolean {
  const minute = Math.floor(now / 60_000);
  const b = (g.__opsBudget ??= { minute, used: 0, dropped: 0 });
  if (b.minute !== minute) {
    if (b.dropped) console.warn(`[ops] ${b.dropped} errors were not stored (over ${PER_MINUTE}/min)`);
    b.minute = minute; b.used = 0; b.dropped = 0;
  }
  if (b.used >= PER_MINUTE) { b.dropped++; return false; }
  b.used++;
  return true;
}

/** Next.js uses thrown values for redirects and 404s; those are not errors. */
const isControlFlow = (e: unknown) => {
  const d = (e as { digest?: unknown } | null)?.digest;
  return typeof d === "string" && (d.startsWith("NEXT_") || d === "DYNAMIC_SERVER_USAGE");
};

/** Records an error, grouped with its earlier occurrences. Never throws. */
export async function captureError(err: unknown, ctx: ErrorContext): Promise<void> {
  try {
    if (isControlFlow(err)) return;
    const raw = err instanceof Error ? err : new Error(typeof err === "string" ? err : "non-error value thrown");
    const name = (raw.name || "Error").slice(0, 80);
    const message = scrub(raw.message || name, 1000);
    const stack = scrub(raw.stack ?? "", 6000);
    const location = ctx.location.slice(0, 200);
    if (!withinBudget()) return;
    const fp = fingerprint(ctx.source, location, name, message);

    const clean = new Error(message);
    clean.name = name;
    clean.stack = stack;
    try { g.__opsForward?.(clean, ctx, fp); } catch (e) { console.error("[ops] forwarding failed", (e as Error).message); }

    const extra = Object.fromEntries(Object.entries(ctx.extra ?? {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === "string" ? scrub(v, 200) : v]));
    await asSystem(async (db) => {
      // A resolved error that happens again is reopened.
      await db.query(
        `INSERT INTO error_groups (fingerprint, source, location, name, message, stack, release) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (fingerprint) DO UPDATE SET occurrences = error_groups.occurrences + 1, last_seen = now(), message = EXCLUDED.message,
           stack = EXCLUDED.stack, release = EXCLUDED.release, status = 'open', resolved_at = NULL`,
        [fp, ctx.source, location, name, message, stack, release()]);
      await db.query(
        `INSERT INTO error_events (fingerprint, client_id, message, context) VALUES ($1, (SELECT id FROM clients WHERE id = $2::uuid), $3, $4)`,
        // A malformed id is often the bug being reported; it must not stop the report.
        [fp, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ctx.clientId ?? "") ? ctx.clientId : null, message, JSON.stringify(extra)]);
    });
  } catch (e) {
    console.error("[ops] could not record an error", (e as Error).message);
  }
}

export interface ErrorGroup {
  fingerprint: string; source: string; location: string; name: string; message: string; stack: string; release: string;
  status: "open" | "resolved"; occurrences: number; first_seen: string; last_seen: string; workspaces: number;
}
const GROUP_COLS = `g.fingerprint, g.source, g.location, g.name, g.message, g.stack, g.release, g.status, g.occurrences::int, g.first_seen, g.last_seen,
  (SELECT count(DISTINCT e.client_id)::int FROM error_events e WHERE e.fingerprint = g.fingerprint) AS workspaces`;

export const listErrorGroups = (status: "open" | "resolved", limit = 50) =>
  asSystem(async (db) => (await db.query<ErrorGroup>(`SELECT ${GROUP_COLS} FROM error_groups g WHERE g.status=$1 ORDER BY g.last_seen DESC LIMIT $2`, [status, limit])).rows);

export const getErrorGroup = (fp: string) =>
  asSystem(async (db) => {
    const group = (await db.query<ErrorGroup>(`SELECT ${GROUP_COLS} FROM error_groups g WHERE g.fingerprint=$1`, [fp])).rows[0];
    if (!group) return null;
    const events = (await db.query<{ id: string; client_id: string | null; client_name: string | null; message: string; context: Record<string, unknown>; created_at: string }>(
      `SELECT e.id, e.client_id, c.name AS client_name, e.message, e.context, e.created_at
         FROM error_events e LEFT JOIN clients c ON c.id = e.client_id WHERE e.fingerprint=$1 ORDER BY e.created_at DESC LIMIT 25`, [fp])).rows;
    return { group, events };
  });

export const errorsForWorkspace = (clientId: string, limit = 10) =>
  asSystem(async (db) => (await db.query<{ fingerprint: string; name: string; message: string; location: string; n: number; last: string }>(
    `SELECT g.fingerprint, g.name, g.message, g.location, count(*)::int AS n, max(e.created_at) AS last
       FROM error_events e JOIN error_groups g ON g.fingerprint = e.fingerprint
      WHERE e.client_id=$1 AND g.status='open' GROUP BY g.fingerprint ORDER BY last DESC LIMIT $2`, [clientId, limit])).rows);

export const setErrorStatus = (fp: string, status: "open" | "resolved") =>
  asSystem((db) => db.query(`UPDATE error_groups SET status=$2, resolved_at = CASE WHEN $2='resolved' THEN now() END WHERE fingerprint=$1`, [fp, status]));

export const openErrorCount = () =>
  asSystem(async (db) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM error_groups WHERE status='open'`)).rows[0].n);

/** Retention: occurrences and groups not seen for `days` are removed. */
export const pruneErrors = (days = Number(process.env.ERROR_RETENTION_DAYS ?? 30)) =>
  asSystem(async (db) => {
    const e = await db.query(`DELETE FROM error_events WHERE created_at < now() - ($1 || ' days')::interval`, [String(days)]);
    const gr = await db.query(`DELETE FROM error_groups WHERE last_seen < now() - ($1 || ' days')::interval`, [String(days)]);
    return { events: e.rowCount ?? 0, groups: gr.rowCount ?? 0 };
  });
