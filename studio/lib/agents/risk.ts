export type RiskTier = "LOW" | "MEDIUM" | "HIGH";

export interface WorkspacePolicy {
  autopilot: boolean;
  mediumAuto: boolean;
}

export type Gate = "allow" | "needs_approval";

/**
 * LOW  -> always auto.
 * MEDIUM -> auto only when the workspace enabled it (or autopilot is on).
 * HIGH -> mandatory approval unless autopilot is on for this workspace AND the
 *         specific action has already been approved or autopilot-authorized.
 * `approved` means a human already approved this exact action.
 */
export function gate(tier: RiskTier, policy: WorkspacePolicy, approved = false): Gate {
  if (approved) return "allow";
  if (tier === "LOW") return "allow";
  if (tier === "MEDIUM") return policy.mediumAuto || policy.autopilot ? "allow" : "needs_approval";
  return policy.autopilot ? "allow" : "needs_approval";
}
