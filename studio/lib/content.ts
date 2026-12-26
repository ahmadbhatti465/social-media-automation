import crypto from "node:crypto";

import type { QueryResultRow } from "pg";

import * as ai from "./ai";
import { guardLegacySpend, meterLegacy } from "./billing/legacy";
import { checkCompliance, ensureDisclosures } from "./compliance";
import { recordCost } from "./costs";
import { clip } from "./agents/platforms";
import { packFor, workspaceLabel } from "./industries";
import { accountPlatform, createPost, postizMock, type PostizTarget } from "./postiz";
import { getContent } from "./queries";
import { renderSlideshow } from "./render";
import { mediaUrl, putObject } from "./storage";
import { tOne, tMany, tSql, sSql } from "./tenant";
import type { Client, ContentItem, MediaAsset } from "./types";
import { withVoice } from "./voice/profile";

// Tenant/system query bindings — see lib/leads.ts for the rationale. Shadowed
// as local one/many/sql inside each function so bodies run under RLS unchanged.
const bindTenant = (clientId: string) => ({
  one: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tOne<T>(clientId, t, p),
  many: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tMany<T>(clientId, t, p),
  sql: <T extends QueryResultRow = QueryResultRow>(t: string, p: unknown[] = []) => tSql<T>(clientId, t, p),
});

const VIDEO_TYPES = new Set(["reel", "video", "story"]);

async function saveMedia(
  client: Client,
  kind: MediaAsset["kind"],
  ext: string,
  contentType: string,
  buffer: Buffer,
  meta: Record<string, unknown> = {},
): Promise<MediaAsset> {
  const { one } = bindTenant(client.id);
  const key = `${client.slug}/${kind}/${crypto.randomUUID()}.${ext}`;
  await putObject(key, buffer, contentType);
  const row = await one<MediaAsset>(
    `INSERT INTO media_assets (client_id, kind, storage_key, provider, meta_json)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [client.id, kind, key, ai.MOCK_MODE ? "mock" : "openai", JSON.stringify(meta)],
  );
  return row!;
}

export async function ideate(
  client: Client,
  count = 5,
  pillar?: string,
): Promise<ContentItem[]> {
  const { one } = bindTenant(client.id);
  await guardLegacySpend(client);
  const ideas = await ai.generateIdeas(await withVoice(client), count);
  const rows: ContentItem[] = [];
  for (const idea of ideas) {
    const row = await one<ContentItem>(
      `INSERT INTO content_items
         (client_id, type, status, pillar, hook, caption, script, media_prompt, platform_targets)
       VALUES ($1, $2, 'idea', $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        client.id,
        idea.type,
        pillar || idea.pillar,
        idea.hook,
        idea.caption,
        idea.script,
        idea.media_prompt,
        idea.platforms,
      ],
    );
    if (row) rows.push(row);
  }
  await recordCost({
    clientId: client.id,
    pipeline: "llm",
    provider: "openai",
    units: 1,
    costUsd: 0.02 * rows.length,
  });
  if (rows.length) await meterLegacy(client.id, "ideate", rows[0].id);
  return rows;
}

export async function produce(client: Client, id: string): Promise<ContentItem> {
  const { one, sql } = bindTenant(client.id);
  const item = await getContent(id, client.id);
  if (!item) throw new Error("content not found");

  await guardLegacySpend(client);

  const copy = await ai.writeCopy(await withVoice(client), {
    hook: item.hook,
    caption: item.caption,
    pillar: item.pillar,
  });
  const caption = ensureDisclosures(copy.caption, client);

  let media: MediaAsset | null = null;
  const visualPrompt =
    item.media_prompt ||
    `${item.hook}. ${client.brand_json?.city ?? ""} ${packFor(client.industry).photoStyle}, no text.`;

  try {
    if (VIDEO_TYPES.has(item.type)) {
      const images: Buffer[] = [];
      if (!ai.MOCK_MODE) {
        const still = await ai.generateImage(visualPrompt);
        images.push(still.buffer);
        await recordCost({ clientId: client.id, pipeline: "image", provider: "openai", units: 1, costUsd: still.costUsd });
      }
      const video = await renderSlideshow({
        images,
        title: item.hook,
        subtitle: workspaceLabel(client),
        secondsPerImage: 6,
      });
      media = await saveMedia(client, "video", "mp4", "video/mp4", video, {
        renderer: "ffmpeg",
      });
      await recordCost({
        clientId: client.id,
        pipeline: "video",
        provider: "local-ffmpeg",
        units: 1,
        costUsd: 0,
      });
    } else {
      const image = await ai.generateImage(visualPrompt);
      media = await saveMedia(client, "image", image.ext, image.contentType, image.buffer, {
        prompt: visualPrompt,
      });
      await recordCost({
        clientId: client.id,
        pipeline: "image",
        provider: ai.MOCK_MODE ? "mock" : "openai",
        units: 1,
        costUsd: image.costUsd,
      });
    }
  } catch (err) {
    await sql(
      `UPDATE content_items SET status = 'failed', feedback = $2 WHERE id = $1`,
      [id, `media generation failed: ${String(err).slice(0, 400)}`],
    );
    throw err;
  }

  const compliance = await checkCompliance(`${caption}\n${copy.bio_line}`, client, {
    useLlm: true,
    requireDisclosures: true,
  });

  const status = compliance.passed ? "pending_approval" : "draft";

  const updated = await one<ContentItem>(
    `UPDATE content_items
        SET caption = $2, bio_line = $3, hashtags_jsonb = $4, media_id = $5,
            compliance_jsonb = $6, status = $7, feedback = ''
      WHERE id = $1
      RETURNING *`,
    [
      id,
      caption,
      copy.bio_line,
      JSON.stringify(copy.hashtags),
      media.id,
      JSON.stringify(compliance),
      status,
    ],
  );

  await recordCost({
    clientId: client.id,
    pipeline: "llm",
    provider: "openai",
    units: 1,
    costUsd: 0.01,
  });

  await meterLegacy(client.id, "produce", id);
  const fresh = await getContent(id, client.id);
  return fresh ?? updated!;
}

function platformText(item: ContentItem, platform: string): string {
  const tags =
    item.hashtags_jsonb?.[platform] ?? item.hashtags_jsonb?.default ?? [];
  const tagLine = Array.isArray(tags) ? tags.join(" ") : "";
  let text = item.caption || "";
  if (tagLine) text = `${text}\n\n${tagLine}`;
  return clip(platform, text);
}

export async function publishItem(
  client: Client,
  item: ContentItem,
): Promise<{ postizId: string; targets: number; mode: string }> {
  const { many, sql } = bindTenant(client.id);
  const accounts = await many<{ platform: string; postiz_integration_id: string; postiz_provider: string }>(
    `SELECT platform, postiz_integration_id, postiz_provider
       FROM social_accounts
      WHERE client_id = $1 AND platform = ANY($2)`,
    [client.id, item.platform_targets.map(accountPlatform)],
  );
  const byPlatform = new Map(accounts.map((a) => [a.platform, a]));

  const targets: PostizTarget[] = [];
  for (const platform of item.platform_targets) {
    const account = byPlatform.get(accountPlatform(platform));
    if (!account) continue;
    if (!account.postiz_integration_id && !postizMock()) continue;
    targets.push({
      integrationId: account.postiz_integration_id || `mock-${platform}`,
      provider: account.postiz_provider,
      platform,
      content: platformText(item, platform),
      mediaUrls: item.media_key ? [mediaUrl(item.media_key)] : [],
    });
  }

  if (!targets.length) {
    throw new Error(
      "No connected social accounts for this post. Connect them in Settings first.",
    );
  }

  await guardLegacySpend(client);

  const when = item.scheduled_at ? new Date(item.scheduled_at) : new Date();
  const result = await createPost(targets, when);

  await sql(
    `UPDATE content_items
        SET status = 'scheduled', postiz_post_id = $2,
            metrics_jsonb = coalesce(metrics_jsonb, '{}'::jsonb) || $3::jsonb
      WHERE id = $1`,
    [item.id, result.ids.join(","), JSON.stringify({ postiz_mode: result.mode })],
  );

  await recordCost({
    clientId: client.id,
    pipeline: "publishing",
    provider: result.mode === "mock" ? "mock" : "postiz",
    units: targets.length,
    costUsd: 0,
  });

  await meterLegacy(client.id, "publish", item.id, "outcome.post_published", targets.length);
  return { postizId: result.ids.join(","), targets: targets.length, mode: result.mode };
}

export async function approve(
  client: Client,
  id: string,
  actorId: string | null,
  note = "",
): Promise<{ postizId: string; targets: number; mode: string }> {
  const { sql } = bindTenant(client.id);
  const item = await getContent(id, client.id);
  if (!item) throw new Error("content not found");
  // Already scheduled/published: a repeat approve (double click, n8n retry) must not post twice.
  if (item.status === "published" || item.status === "scheduled")
    return { postizId: item.postiz_post_id, targets: 0, mode: "already" };

  const compliance = item.compliance_jsonb;
  if (!compliance?.passed) {
    throw new Error(
      "Compliance gate has not passed. Fix the flagged copy before approving.",
    );
  }

  // Re-run the deterministic rules at the moment of approval: copy may have
  // been edited (or seeded) after the last check, and nothing goes live on the
  // strength of a stale pass.
  const recheck = await checkCompliance(`${item.caption}\n${item.bio_line}`, client, {
    useLlm: false,
    requireDisclosures: true,
  });
  if (!recheck.passed) {
    throw new Error(
      `Compliance gate failed: ${recheck.flags.map((f) => f.term).join(", ")}`,
    );
  }

  // Atomic claim (L5): only the row still in a pre-approval state is moved to
  // 'approved'. A concurrent approve/double-click/n8n retry updates 0 rows and
  // bails out here, so publishItem (and the post) runs exactly once.
  const claimed = await sql(
    `UPDATE content_items SET status = 'approved'
      WHERE id = $1 AND client_id = $2
        AND status NOT IN ('approved','scheduled','published')`,
    [id, client.id],
  );
  if (!claimed.rowCount) return { postizId: item.postiz_post_id, targets: 0, mode: "already" };
  await sql(
    `INSERT INTO approvals (content_id, actor_id, decision, note)
     VALUES ($1, $2, 'approved', $3)`,
    [id, actorId, note],
  );

  return publishItem(client, { ...item, status: "approved" });
}

export async function reject(
  client: Client,
  id: string,
  actorId: string | null,
  note: string,
): Promise<void> {
  const { sql } = bindTenant(client.id);
  await sql(
    `UPDATE content_items SET status = 'rejected', feedback = $2 WHERE id = $1 AND client_id = $3`,
    [id, note.slice(0, 1000), client.id],
  );
  await sql(
    `INSERT INTO approvals (content_id, actor_id, decision, note)
     VALUES ($1, $2, 'rejected', $3)`,
    [id, actorId, note.slice(0, 1000)],
  );
}

export async function batchApprove(
  client: Client,
  ids: string[],
  actorId: string | null,
): Promise<{ approved: number; failed: { id: string; error: string }[] }> {
  let approved = 0;
  const failed: { id: string; error: string }[] = [];
  for (const id of ids) {
    try {
      await approve(client, id, actorId);
      approved += 1;
    } catch (err) {
      failed.push({ id, error: String(err) });
    }
  }
  return { approved, failed };
}

export async function updateContent(
  client: Client,
  id: string,
  patch: {
    caption?: string;
    bio_line?: string;
    hashtags?: Record<string, string[]>;
    per_platform_tags?: Record<string, string[]>;
    scheduled_at?: string | null;
    platform_targets?: string[];
  },
  actorId: string | null,
): Promise<ContentItem> {
  const { sql } = bindTenant(client.id);
  const item = await getContent(id, client.id);
  if (!item) throw new Error("content not found");

  const caption = patch.caption ?? item.caption;
  const bio = patch.bio_line ?? item.bio_line;
  const platforms = patch.platform_targets ?? item.platform_targets;
  const scheduled = patch.scheduled_at === undefined ? item.scheduled_at : patch.scheduled_at;

  const hashtags: Record<string, string[]> = { ...item.hashtags_jsonb };
  if (patch.hashtags) Object.assign(hashtags, patch.hashtags);
  const perPlatform = patch.per_platform_tags ?? {};
  for (const [platform, tags] of Object.entries(perPlatform)) {
    hashtags[platform] = tags
      .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
      .filter((tag) => tag.length > 1);
  }

  const compliance = await checkCompliance(`${caption}\n${bio}`, client, {
    // The fixed rules only read English, so an edit in another language needs the model's review too.
    useLlm: client.content_language !== "en",
    requireDisclosures: true,
  });

  const status = compliance.passed ? item.status : "draft";

  await sql(
    `UPDATE content_items
        SET caption = $2, bio_line = $3, hashtags_jsonb = $4, platform_targets = $5,
            scheduled_at = $6, compliance_jsonb = $7, status = $8
      WHERE id = $1`,
    [
      id,
      caption,
      bio,
      JSON.stringify(hashtags),
      platforms,
      scheduled,
      JSON.stringify(compliance),
      status,
    ],
  );

  await sql(
    `INSERT INTO approvals (content_id, actor_id, decision, note)
     VALUES ($1, $2, 'edited', 'copy updated in Studio')`,
    [id, actorId],
  );

  return (await getContent(id, client.id))!;
}

export async function markPublishedFromWebhook(
  postizPostId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  // Postiz webhook carries no tenant; match by its post id as a system write.
  await sSql(
    `UPDATE content_items
        SET status = 'published',
            metrics_jsonb = coalesce(metrics_jsonb, '{}'::jsonb) || $2::jsonb,
            updated_at = now()
      WHERE $1 = ANY(string_to_array(postiz_post_id, ','))`,
    [postizPostId, JSON.stringify(payload)],
  );
}
