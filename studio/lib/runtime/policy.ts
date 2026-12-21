import { gate, type Gate, type RiskTier, type WorkspacePolicy } from "../agents/risk";

export type Autonomy = "manual" | "assisted" | "auto";

export interface WorkspaceSettings { autopilot_mode: boolean; medium_auto: boolean }

/**
 * An agent's autonomy can only NARROW what the workspace allows:
 *   manual   -> every non-LOW tool needs a human
 *   assisted -> MEDIUM runs automatically if the workspace allows it
 *   auto     -> HIGH runs automatically only if workspace autopilot is on
 */
export function effectivePolicy(autonomy: Autonomy, ws: WorkspaceSettings): WorkspacePolicy {
  const autopilot = autonomy === "auto" && ws.autopilot_mode;
  const mediumAuto = autonomy !== "manual" && (ws.medium_auto || autopilot);
  return { autopilot, mediumAuto };
}

export const decide = (tier: RiskTier, policy: WorkspacePolicy, approved = false): Gate => gate(tier, policy, approved);

/** Human-readable one-liner for an approval card (never includes secrets). */
export function summarizeCall(tool: string, input: unknown): string {
  const s = JSON.stringify(input ?? {});
  return `${tool}(${s.length > 300 ? s.slice(0, 300) + "…" : s})`;
}
