import { one } from "../db";
import { haltState } from "../runtime/capacity";
import { underCostCap } from "../costs";
import type { Client } from "../types";
import { assertCanRun } from "./entitlements";
import { recordBillableSafe } from "./meter";

/**
 * A live workspace may only spend once at least one member has a verified email
 * (audit C4). Mock/dev installs are always allowed so local work and tests run.
 * Inlined here (rather than imported from lib/auth) to keep this module free of
 * next/headers, since the worker loads the legacy pipelines too.
 */
async function workspaceVerified(clientId: string): Promise<boolean> {
  if (process.env.MOCK_MODE === "true") return true;
  const row = await one<{ one: number }>(
    `SELECT 1 AS one FROM users WHERE client_id = $1 AND email_verified_at IS NOT NULL LIMIT 1`,
    [clientId],
  );
  return !!row;
}

/**
 * Audit finding C4: the legacy real-estate pipelines spent platform provider
 * money with no plan check, no kill switch and no metering — only a
 * workspace-editable cost cap. Every legacy action that calls a paid provider
 * now runs this guard first, so free/suspended/over-limit/halted workspaces are
 * stopped the same way agent runs already are.
 */
export async function guardLegacySpend(client: Pick<Client, "id" | "monthly_cost_cap_usd">): Promise<void> {
  if (!(await workspaceVerified(client.id))) {
    throw new Error("Verify your email to activate your workspace before running paid work.");
  }
  const halt = await haltState(client.id);
  if (halt.halted) throw new Error(`Paused: kill switch is on${halt.reason ? ` (${halt.reason})` : ""}`);
  await assertCanRun(client.id); // plan credits / hard cap / suspension / past-due
  if (!(await underCostCap(client.id, client.monthly_cost_cap_usd))) {
    throw new Error("Monthly cost cap reached.");
  }
}

/**
 * Records one billable unit for a legacy pipeline action, mapped onto the
 * existing credit model. Deduped per entity within a one-minute bucket so an
 * n8n/webhook retry of the same action is not double-charged, while a genuine
 * later re-run is. Metering never throws (recordBillableSafe).
 */
export function meterLegacy(
  clientId: string,
  action: string,
  ref: string,
  kind: "task.run_succeeded" | "outcome.post_published" = "task.run_succeeded",
  quantity = 1,
): Promise<void> {
  const bucket = Math.floor(Date.now() / 60_000);
  return recordBillableSafe({ clientId, kind, quantity, ref, idempotencyKey: `legacy:${action}:${ref}:${bucket}` });
}
