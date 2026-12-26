import { many } from "./db";
import { tMany } from "./tenant";

export const appUrl = (): string => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

/** For emails: opens the page in the right workspace, whichever one the reader was in. */
export const workspaceLink = (clientId: string, path: string): string =>
  `${appUrl()}/api/workspace?${new URLSearchParams({ to: clientId, next: path })}`;

/**
 * Who hears about work that is waiting. In a workspace the team runs for a client,
 * that is the team: the client gets posts only once somebody has looked at them.
 */
export async function teamEmails(clientId: string): Promise<string[]> {
  const [client] = await many<{ managed: boolean }>(`SELECT managed FROM clients WHERE id=$1`, [clientId]);
  const of = (roles: string[]) => tMany<{ email: string }>(clientId, `SELECT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.client_id=$1 AND m.role = ANY($2) ORDER BY m.created_at LIMIT 10`, [clientId, roles]);
  const team = client?.managed ? await of(["admin", "editor"]) : [];
  return (team.length ? team : await of(["owner", "admin", "approver", "client"])).map((r) => r.email);
}

/** A page of this app and nothing else, so a link cannot send people to another site. */
export function localPath(path: string): string {
  try {
    const u = new URL(path, "http://here.invalid");
    return path.startsWith("/") && u.host === "here.invalid" ? u.pathname + u.search + u.hash : "/";
  } catch { return "/"; }
}
