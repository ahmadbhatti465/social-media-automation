/**
 * Role-based access control. Pure and dependency-free so it can be unit
 * tested and imported from server actions, route handlers and UI alike.
 *
 * Hierarchy: owner > admin > approver > editor > viewer.
 * The legacy `client` role is treated as `approver` (it could already approve).
 */
export type RoleName = "owner" | "admin" | "approver" | "editor" | "viewer" | "client";

const RANK: Record<string, number> = {
  viewer: 1,
  editor: 2,
  client: 3,
  approver: 3,
  admin: 4,
  owner: 5,
};

export type Action =
  | "view"
  | "edit"
  | "approve"
  | "manage_connections"
  | "manage_policy"
  | "manage_keys"
  | "manage_members"
  | "manage_billing"
  | "view_audit"
  | "manage_agents"
  | "run_agents";

const MIN_ROLE: Record<Action, RoleName> = {
  view: "viewer",
  edit: "editor",
  approve: "approver",
  manage_connections: "admin",
  manage_policy: "admin",
  manage_keys: "admin",
  manage_members: "admin",
  view_audit: "admin",
  manage_billing: "owner",
  manage_agents: "admin",
  run_agents: "editor",
};

export function roleRank(role: string | null | undefined): number {
  return (role && RANK[role]) || 0;
}

export function hasRole(role: string | null | undefined, min: RoleName): boolean {
  return roleRank(role) >= roleRank(min);
}

export function can(role: string | null | undefined, action: Action): boolean {
  return hasRole(role, MIN_ROLE[action]);
}

/** Roles an inviter may grant: strictly below their own (owners can grant admin). */
export function assignableRoles(role: string | null | undefined): RoleName[] {
  const rank = roleRank(role);
  return (["admin", "approver", "editor", "viewer"] as RoleName[]).filter(
    (r) => roleRank(r) < rank || (role === "owner" && r === "admin"),
  );
}
