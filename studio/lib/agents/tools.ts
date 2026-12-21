import { randomUUID } from "node:crypto";
import { z } from "zod";
import { completeJson, type LlmUsage } from "../llm";
import { generateImage } from "../ai";
import { putObject, mediaUrl } from "../storage";
import { createPost, POSTIZ_MOCK } from "../postiz";
import { withTenant } from "../tenant";
import { gate, type RiskTier, type WorkspacePolicy } from "./risk";
import { logStep, timed, type Role } from "./steps";
import { limitFor } from "./platforms";
import { RateLimitedError, withRetry } from "./retry";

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
    }),
    describe: (i) => `Drafting ${i.platform} post: ${i.hook.slice(0, 60)}`,
    async run(_ctx, i) {
      const max = limitFor(i.platform);
      const { value, usage } = await completeJson({
        system: `You are a senior social copywriter writing native ${i.platform} copy. Hard limit ${max} characters. Never invent statistics, awards or guarantees.`,
        instruction: `Write the post. Return {"body":string,"hashtags":string[],"mediaPrompt":string}. Fix every item in revisionNotes if present.`,
        data: i,
        schema: z.object({ body: z.string(), hashtags: z.array(z.string()).default([]), mediaPrompt: z.string().default("") }),
        mock: () => ({
          body: `${i.hook}\n\n${i.angle}. ${i.objective}.`.slice(0, max),
          hashtags: ["#growth", "#brand"],
          mediaPrompt: `Clean brand-consistent visual for: ${i.hook}`,
        }),
      });
      return { output: { body: value.body.slice(0, max), hashtags: value.hashtags ?? [], mediaPrompt: value.mediaPrompt ?? "" }, usage };
    },
  } satisfies ToolDef<any, { body: string; hashtags: string[]; mediaPrompt: string }>,

  generate_social_visual: {
    tier: "LOW",
    schema: z.object({ prompt: z.string().min(1), postId: z.string().uuid() }),
    describe: (i) => `Rendering visual: ${i.prompt.slice(0, 60)}`,
    async run(ctx, i) {
      const img = await generateImage(i.prompt);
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
  } satisfies ToolDef<any, { externalId: string; mode: string }>,

  fetch_post_metrics: {
    tier: "LOW",
    schema: z.object({ postId: z.string().uuid(), externalId: z.string() }),
    describe: () => `Polling engagement metrics`,
    async run(_ctx, i) {
      if (!POSTIZ_MOCK) throw new Error("live metrics ingestion is not connected yet (Postiz analytics adapter pending)");
      const n = parseInt(i.postId.slice(0, 4), 16);
      return { output: { impressions: 800 + (n % 400), reach: 600 + (n % 300), clicks: 20 + (n % 40), engagements: 50 + (n % 80), leads: n % 5 } };
    },
  } satisfies ToolDef<{ postId: string; externalId: string }, unknown>,

  reply_to_comment: {
    tier: "MEDIUM",
    schema: z.object({ platform: Platform, commentId: z.string(), text: z.string().max(1000) }),
    describe: (i) => `Replying to comment on ${i.platform}`,
    async run() {
      throw new Error("comment replies are not connected yet (needs native platform API adapter)");
    },
  } satisfies ToolDef<{ platform: string; commentId: string; text: string }, unknown>,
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
