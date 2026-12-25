import { randomUUID } from "node:crypto";
import { z } from "zod";
import { completeJson, type LlmUsage } from "../llm";
import { generateImage, MOCK_MODE } from "../ai";
import { recordCost } from "../costs";
import { putObject, mediaUrl } from "../storage";
import { createPost, POSTIZ_MOCK } from "../postiz";
import { withTenant } from "../tenant";
import { gate, type RiskTier, type WorkspacePolicy } from "./risk";
import { logStep, timed, type Role } from "./steps";
import { clip, limitFor } from "./platforms";
import { RateLimitedError, withRetry } from "./retry";
import { adapterFor } from "../platforms";
import { getConnection } from "../platforms/connections";
import { PlatformError } from "../platforms/types";

export interface ToolCtx {
  clientId: string;
  goalId: string;
  role: Role;
  policy: WorkspacePolicy;
  /** True only when a human approved this exact action (derived from the DB by the caller). */
  approved?: boolean;
}

interface ToolDef<I, O> {
  tier: RiskTier;
  schema: z.ZodType<I>;
  describe: (i: I) => string;
  run: (ctx: ToolCtx, i: I) => Promise<{ output: O; usage?: LlmUsage }>;
}

const Platform = z.string().min(1);

export const TOOLS = {
  fetch_trending_topics: {
    tier: "LOW",
    schema: z.object({ topic: z.string(), platforms: z.array(Platform) }),
    describe: (i) => `Researching trends for "${i.topic}" on ${i.platforms.join(", ")}`,
    async run(_ctx, i) {
      // No live trends API is wired; topics come from model knowledge and are labelled as such.
      const { value, usage } = await completeJson({
        system: "You are a social media trend researcher. Be specific and avoid invented statistics.",
        instruction: `List 5 timely content angles for the topic and platforms. Return {"topics":[{"title":string,"why":string}]}.`,
        data: i,
        schema: z.object({ topics: z.array(z.object({ title: z.string(), why: z.string() })).min(1) }),
        mock: () => ({
          topics: [
            { title: `${i.topic}: myth vs reality`, why: "Myth-busting formats drive saves and shares" },
            { title: `Behind the scenes of ${i.topic}`, why: "Authenticity performs on LinkedIn and Instagram" },
            { title: `3 quick wins for ${i.topic}`, why: "Listicles are easy to skim" },
          ],
        }),
      });
      return { output: { source: "model_knowledge", ...value }, usage };
    },
  } satisfies ToolDef<{ topic: string; platforms: string[] }, unknown>,

  draft_platform_post: {
    tier: "LOW",
    schema: z.object({
      platform: Platform, angle: z.string(), hook: z.string(), objective: z.string(),
      brandContext: z.array(z.string()).default([]), voice: z.string().default(""),
      revisionNotes: z.array(z.string()).default([]),
      /** How to write for this workspace: language, country and industry rules. */
      brief: z.string().default(""),
      /** Characters kept free for text we add ourselves, such as a license number. */
      reserve: z.number().int().min(0).max(200).default(0),
    }),
    describe: (i) => `Drafting ${i.platform} post: ${i.hook.slice(0, 60)}`,
    async run(_ctx, i) {
      const max = limitFor(i.platform) - i.reserve;
      const { value, usage } = await completeJson({
        system: `You are a senior social copywriter writing native ${i.platform} copy. Hard limit ${max} characters, hashtags included. Never invent statistics, awards or guarantees. ${i.brief}`,
        instruction: `Write the post. Return {"body":string,"hashtags":string[],"mediaPrompt":string}. Fix every item in revisionNotes if present.`,
        data: { ...i, brief: undefined, reserve: undefined },
        schema: z.object({ body: z.string(), hashtags: z.array(z.string()).default([]), mediaPrompt: z.string().default("") }),
        mock: () => ({
          body: clip(i.platform, `${i.hook}\n\n${i.angle}. ${i.objective}.`, max - 20),
          hashtags: ["#growth", "#brand"],
          mediaPrompt: `Clean brand-consistent visual for: ${i.hook}`,
        }),
      });
      return { output: { body: clip(i.platform, value.body, max), hashtags: value.hashtags ?? [], mediaPrompt: value.mediaPrompt ?? "" }, usage };
    },
  } satisfies ToolDef<any, { body: string; hashtags: string[]; mediaPrompt: string }>,

  generate_social_visual: {
    tier: "LOW",
    schema: z.object({ prompt: z.string().min(1), postId: z.string().uuid() }),
    describe: (i) => `Rendering visual: ${i.prompt.slice(0, 60)}`,
    async run(ctx, i) {
      const img = await generateImage(i.prompt);
      // Recorded before storing: the image is paid for even if the upload fails. Counts towards the goal's cost cap.
      await recordCost({ clientId: ctx.clientId, pipeline: "image", provider: MOCK_MODE ? "mock" : "openai", units: 1, costUsd: img.costUsd, goalId: ctx.goalId });
      const key = `goals/${ctx.goalId}/${i.postId}.${img.ext}`;
      await putObject(key, img.buffer, img.contentType);
      return { output: { mediaUrl: mediaUrl(key), key } };
    },
  } satisfies ToolDef<{ prompt: string; postId: string }, unknown>,

  publish_post: {
    tier: "HIGH",
    schema: z.object({
      postId: z.string().uuid(), idempotencyKey: z.string().min(16),
      platform: Platform, content: z.string(), mediaUrls: z.array(z.string()), scheduledAt: z.string(),
    }),
    describe: (i) => `Publishing to ${i.platform}`,
    async run(ctx, i) {
      // Native connection (OAuth) wins; Postiz remains the fallback for platforms not connected natively.
      const conn = await getConnection(ctx.clientId, i.platform);
      if (conn) {
        const r = await adapterFor(i.platform)!.publish(conn, { text: i.content, mediaUrl: i.mediaUrls[0], idempotencyKey: i.idempotencyKey });
        return { output: { externalId: r.externalId, mode: "native", warnings: r.warnings } };
      }
      const integrationId = await withTenant(ctx.clientId, async (db) => {
        const { rows } = await db.query<{ postiz_integration_id: string }>(
          `SELECT postiz_integration_id FROM social_accounts WHERE client_id=$1 AND platform=$2 LIMIT 1`,
          [ctx.clientId, i.platform],
        );
        return rows[0]?.postiz_integration_id ?? (POSTIZ_MOCK ? `mock-${i.platform}` : "");
      });
      if (!integrationId) throw Object.assign(new Error(`no connected ${i.platform} account`), { retryable: false });
      try {
        const r = await createPost([{ integrationId, platform: i.platform, content: i.content, mediaUrls: i.mediaUrls }], new Date(i.scheduledAt));
        return { output: { externalId: r.id, mode: r.mode } };
      } catch (e) {
        const msg = (e as Error).message;
        if (/failed: 429/.test(msg)) throw new RateLimitedError();
        if (/failed: 5\d\d/.test(msg)) throw Object.assign(e as Error, { retryable: true });
        throw e;
      }
    },
  } satisfies ToolDef<any, { externalId: string; mode: string; warnings?: string[] }>,

  fetch_post_metrics: {
    tier: "LOW",
    schema: z.object({ postId: z.string().uuid(), platform: Platform, externalId: z.string() }),
    describe: (i) => `Polling ${i.platform} engagement metrics`,
    async run(ctx, i) {
      const conn = await getConnection(ctx.clientId, i.platform);
      if (conn) {
        const m = await adapterFor(i.platform)!.metrics(conn, i.externalId);
        return { output: { ...m, leads: 0 } }; // leads are not reported by platforms; attribute them via your CRM
      }
      if (!POSTIZ_MOCK) throw new Error(`no native ${i.platform} connection — connect the account to read metrics`);
      const n = parseInt(i.postId.slice(0, 4), 16);
      return { output: { impressions: 800 + (n % 400), reach: 600 + (n % 300), clicks: 20 + (n % 40), engagements: 50 + (n % 80), leads: n % 5, partial: [] as string[] } };
    },
  } satisfies ToolDef<{ postId: string; platform: string; externalId: string }, unknown>,

  list_comments: {
    tier: "LOW",
    schema: z.object({ platform: Platform, externalId: z.string() }),
    describe: (i) => `Reading ${i.platform} comments`,
    async run(ctx, i) {
      const conn = await getConnection(ctx.clientId, i.platform);
      if (!conn) throw new PlatformError(`no native ${i.platform} connection`);
      return { output: { accountRef: conn.accountRef, comments: await adapterFor(i.platform)!.listComments(conn, i.externalId) } };
    },
  } satisfies ToolDef<{ platform: string; externalId: string }, unknown>,

  reply_to_comment: {
    tier: "MEDIUM",
    schema: z.object({ platform: Platform, externalPostId: z.string(), commentId: z.string(), text: z.string().min(1).max(1000) }),
    describe: (i) => `Replying to a comment on ${i.platform}`,
    async run(ctx, i) {
      const conn = await getConnection(ctx.clientId, i.platform);
      if (!conn) throw new PlatformError(`no native ${i.platform} connection — connect the account to reply`);
      const r = await adapterFor(i.platform)!.reply(conn, i.externalPostId, i.commentId, i.text);
      return { output: { replyId: r.id } };
    },
  } satisfies ToolDef<{ platform: string; externalPostId: string; commentId: string; text: string }, unknown>,
} as const;

export type ToolName = keyof typeof TOOLS;

export class ApprovalRequired extends Error {
  constructor(public tool: string) {
    super(`${tool} requires approval`);
  }
}

/**
 * The only way agents touch the outside world. Validates input, enforces the
 * risk gate, logs an audit step with tokens/latency/cost, and meters spend.
 */
export async function callTool<N extends ToolName>(
  ctx: ToolCtx,
  name: N,
  rawInput: unknown,
): Promise<any> {
  const def = TOOLS[name] as unknown as ToolDef<unknown, unknown>;
  const input = def.schema.parse(rawInput);
  const decision = gate(def.tier, ctx.policy, ctx.approved);
  if (decision === "needs_approval") {
    await logStep({ ...ctx, tool: name, tier: def.tier, message: `${def.describe(input)} — blocked, approval required`, input, status: "blocked" });
    throw new ApprovalRequired(name);
  }
  try {
    const { result, ms } = await timed(() => (def.tier === "HIGH" ? def.run(ctx, input) : withRetry(() => def.run(ctx, input), { max: 3 })));
    await logStep({ ...ctx, tool: name, tier: def.tier, message: def.describe(input), input, output: result.output, usage: result.usage, latencyMs: ms });
    return result.output;
  } catch (e) {
    await logStep({ ...ctx, tool: name, tier: def.tier, message: `${def.describe(input)} — failed: ${(e as Error).message}`, input, status: "error" });
    throw e;
  }
}

export const newPostId = () => randomUUID();
