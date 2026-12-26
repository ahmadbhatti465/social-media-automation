import { accountPlatform, listChannels, postizConfigured, postizMock, type PostizChannel } from "../postiz";
import { sMany, tMany, tSql } from "../tenant";
import { mustExist, recordPlatform, tell, type Operator } from "./admin";

/** Which Postiz channel posts for which workspace. Operators only: the one key shows every client's channels. */

export interface Assigned { platform: string; handle: string; channel_id: string; problem: string }
export const assignedChannels = (clientId: string): Promise<Assigned[]> =>
  tMany<Assigned>(clientId, `SELECT platform, handle, postiz_integration_id AS channel_id, problem FROM social_accounts WHERE client_id=$1 AND postiz_integration_id <> '' ORDER BY platform`, [clientId]);

export interface ChannelChoice extends PostizChannel { takenBy: string }

/** Asks Postiz, so this is also the connection test. In demo mode there is no Postiz to ask. */
export async function channelChoices(): Promise<ChannelChoice[]> {
  if (postizMock()) throw new Error("Demo mode: posts are only pretended, so there are no channels to connect.");
  if (!postizConfigured()) throw new Error("Postiz is not set up on this server. Add POSTIZ_API_URL and POSTIZ_API_KEY.");
  const [channels, taken] = await Promise.all([listChannels(), sMany<{ id: string; client_id: string }>(`SELECT postiz_integration_id AS id, client_id FROM social_accounts WHERE postiz_integration_id <> ''`)]);
  const by = new Map(taken.map((t) => [t.id, t.client_id]));
  return channels.map((c) => ({ ...c, takenBy: by.get(c.id) ?? "" }));
}

export async function assignChannel(op: Operator, clientId: string, channelId: string): Promise<string> {
  const c = await mustExist(clientId);
  const ch = (await channelChoices()).find((x) => x.id === channelId);
  if (!ch) throw new Error("That channel is no longer in Postiz.");
  if (!ch.platform) throw new Error(`Posting to ${ch.provider} is not supported yet.`);
  if (ch.takenBy && ch.takenBy !== clientId) throw new Error("That channel already belongs to another workspace. Remove it there first.");
  await recordPlatform(op, "channel.assign", { clientId, target: c.name, meta: { channel: ch.name, provider: ch.provider } });
  try {
    await tSql(clientId,
      `INSERT INTO social_accounts (client_id, platform, handle, postiz_integration_id, postiz_provider, status, problem) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (client_id, platform) DO UPDATE SET handle=$3, postiz_integration_id=$4, postiz_provider=$5, status=$6, problem=$7`,
      [clientId, ch.platform, ch.handle || ch.name, ch.id, ch.provider, ch.problem ? "error" : "connected", ch.problem]);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new Error("That channel already belongs to another workspace. Remove it there first.");
    throw e;
  }
  await tell(clientId, "channel.connected", { platform: ch.platform, name: ch.name });
  return ch.name;
}

export async function removeChannel(op: Operator, clientId: string, platform: string): Promise<void> {
  const c = await mustExist(clientId);
  await recordPlatform(op, "channel.remove", { clientId, target: c.name, meta: { platform } });
  await tSql(clientId, `UPDATE social_accounts SET postiz_integration_id='', postiz_provider='', status='disconnected', problem='' WHERE client_id=$1 AND platform=$2`, [clientId, accountPlatform(platform)]);
  await tell(clientId, "channel.removed", { platform });
}
