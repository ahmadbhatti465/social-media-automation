import { canRun } from "../billing/entitlements";
import { haltState } from "../runtime/capacity";
import { meterGoalCompletion } from "../billing/events";
import { withTenant } from "../tenant";
import { transition, type GoalStatus } from "./state";
import { logStep } from "../agents/steps";
import { callTool, ApprovalRequired, newPostId } from "../agents/tools";
import { planCampaign, type Blueprint } from "../agents/strategist";
import { critique } from "../agents/critic";
import { idempotencyKey } from "../agents/retry";
import { goalCost } from "./cost";
import { ensureDisclosures } from "../compliance";
import { packFor } from "../industries";
import { writeIn } from "../locale";
import { postLength } from "../agents/platforms";
import { getWorkspace } from "../queries";
import { retrieve } from "../memory";
import { getConnection } from "../platforms/connections";
import { engageComments } from "./engage";
import { postTime } from "./timing";

export interface GoalRow {
  id: string; client_id: string; objective: string; audience: string; platforms: string[];
  starts_at: Date; ends_at: Date | null; voice_json: Record<string, unknown>; status: GoalStatus;
  blueprint: Blueprint | Record<string, never>; research: unknown; autopilot: boolean; cost_cap_usd: number;
}

/** What the worker should do after an advance step. */
export type Next =
  | { kind: "continue" }                       // re-enqueue advance immediately
  | { kind: "wait" }                           // blocked on a human or a delayed job
  | { kind: "schedule"; postIds: { id: string; at: Date }[] } // enqueue delayed publish jobs
  | { kind: "monitor"; delayMs: number }
  | { kind: "done" };

async function loadGoal(clientId: string, goalId: string): Promise<GoalRow> {
  return withTenant(clientId, async (db) => {
    const { rows } = await db.query<GoalRow>(`SELECT * FROM campaign_goals WHERE id=$1 AND client_id=$2`, [goalId, clientId]);
    if (!rows[0]) throw new Error("goal not found");
    return rows[0];
  });
}

async function policyFor(clientId: string, goal: GoalRow) {
  const s = await withTenant(clientId, async (db) => {
    const { rows } = await db.query(`SELECT autopilot_mode, medium_auto, auto_reply_enabled FROM workspace_settings WHERE client_id=$1`, [clientId]);
    return rows[0] as { autopilot_mode: boolean; medium_auto: boolean; auto_reply_enabled: boolean } | undefined;
  });
  // Autopilot is a workspace opt-in; the goal snapshot can only narrow it, never widen it.
  return { autopilot: !!(s?.autopilot_mode && goal.autopilot), mediumAuto: !!s?.medium_auto, autoReply: !!s?.auto_reply_enabled };
}

/** Always-on brand rules: banned words and the latest tone note. Topical memories come from retrieve(). */
async function brandContext(clientId: string): Promise<{ banned: string[]; tone: string }> {
  return withTenant(clientId, async (db) => {
    const { rows } = await db.query<{ kind: string; text: string }>(
      `SELECT kind, text FROM brand_memory WHERE client_id=$1 AND kind IN ('banned_word','tone') ORDER BY created_at DESC LIMIT 200`, [clientId]);
    return { banned: rows.filter((r) => r.kind === "banned_word").map((r) => r.text), tone: rows.find((r) => r.kind === "tone")?.text ?? "" };
  });
}

async function fail(clientId: string, goalId: string, reason: string): Promise<Next> {
  await withTenant(clientId, (db) => transition(db, clientId, goalId, "FAILED", reason.slice(0, 500)));
  await logStep({ clientId, goalId, role: "system", message: `Goal failed: ${reason}`, status: "error" });
  return { kind: "done" };
}

const move = (clientId: string, goalId: string, to: GoalStatus, reason = "") =>
  withTenant(clientId, (db) => transition(db, clientId, goalId, to, reason));

/** Advances a goal by exactly one state. Safe to re-run: every step is idempotent per state. */
export async function advanceGoal(clientId: string, goalId: string): Promise<Next> {
  const goal = await loadGoal(clientId, goalId);
  if (goal.status === "COMPLETED" || goal.status === "FAILED") return { kind: "done" };

  const halt = await haltState(clientId);
  if (halt.halted) {
    const msg = `Paused: kill switch is on${halt.reason ? ` (${halt.reason})` : ""}`;
    const last = await withTenant(clientId, async (db) => (await db.query<{ message: string }>(`SELECT message FROM agent_steps WHERE goal_id=$1 ORDER BY seq DESC LIMIT 1`, [goalId])).rows[0]?.message);
    if (last !== msg) await logStep({ clientId, goalId, role: "system", message: msg, status: "blocked" });
    return { kind: "monitor", delayMs: 15 * 60_000 };
  }
  const access = await canRun(clientId);
  if (!access.canRun) {
    // Pause (don't fail) so work resumes once billing is fixed; log once per reason.
    const last = await withTenant(clientId, async (db) => (await db.query<{ message: string }>(`SELECT message FROM agent_steps WHERE goal_id=$1 ORDER BY seq DESC LIMIT 1`, [goalId])).rows[0]?.message);
    const msg = `Paused: ${access.reason}`;
    if (last !== msg) await logStep({ clientId, goalId, role: "system", message: msg, status: "blocked" });
    return { kind: "monitor", delayMs: 15 * 60_000 };
  }

  if (goal.status !== "QUEUED" && (await goalCost(clientId, goalId)) > Number(goal.cost_cap_usd)) {
    return fail(clientId, goalId, `cost cap of $${goal.cost_cap_usd} reached`);
  }
  const policy = await policyFor(clientId, goal);
  const ctx = (role: "strategist" | "creator" | "critic" | "publisher" | "analyst") => ({ clientId, goalId, role, policy });

  try {
    switch (goal.status) {
      case "QUEUED":
        await move(clientId, goalId, "RESEARCHING");
        return { kind: "continue" };

      case "RESEARCHING": {
        const research = await callTool(ctx("strategist"), "fetch_trending_topics", { topic: goal.objective, platforms: goal.platforms });
        await withTenant(clientId, (db) => db.query(`UPDATE campaign_goals SET research=$3 WHERE id=$1 AND client_id=$2`, [goalId, clientId, JSON.stringify(research)]));
        await move(clientId, goalId, "PLANNING_CONTENT");
        return { kind: "continue" };
      }

      case "PLANNING_CONTENT": {
        const recalled = await retrieve(clientId, `${goal.objective}\n${goal.audience}`, { k: 12 });
        if (recalled.degraded) await logStep({ ...ctx("strategist"), message: `Brand memory: ${recalled.degraded}` });
        const mem = { lines: recalled.items.map((m) => `${m.kind}: ${m.text}`) };
        const days = Math.max(1, Math.min(60, Math.ceil(((goal.ends_at?.getTime() ?? Date.now() + 7 * 864e5) - Date.now()) / 864e5)));
        const { value, usage } = await planCampaign({ objective: goal.objective, audience: goal.audience, platforms: goal.platforms, days, voice: goal.voice_json, research: goal.research, brandContext: mem.lines }, await getWorkspace(clientId));
        // Never let the planner invent platforms the user did not choose.
        const posts = value.posts.filter((p) => goal.platforms.map((x) => x.toLowerCase()).includes(p.platform.toLowerCase()));
        if (!posts.length) return fail(clientId, goalId, "strategist produced no posts for the selected platforms");
        await logStep({ ...ctx("strategist"), message: `Blueprint: ${posts.length} posts. ${value.summary}`, output: { posts: posts.length }, usage });
        await withTenant(clientId, (db) => db.query(`UPDATE campaign_goals SET blueprint=$3 WHERE id=$1 AND client_id=$2`, [goalId, clientId, JSON.stringify({ ...value, posts })]));
        await move(clientId, goalId, "GENERATING_ASSETS");
        return { kind: "continue" };
      }

      case "GENERATING_ASSETS": {
        const mem = await brandContext(clientId);
        const bp = goal.blueprint as Blueprint;
        const who = await getWorkspace(clientId);
        const brief = [writeIn(who), ...packFor(who.industry).context(who)].join(" ");
        const required = ensureDisclosures("", who); // what every post of this industry must carry
        // The post as it will be published: copy, required notices, hashtags.
        const compose = (d: { body: string; hashtags: string[] }) => [ensureDisclosures(d.body, who), d.hashtags.join(" ")].join("\n").trim();
        // Resume-safe: skip blueprint posts that already have a draft (by rationale+hook).
        const existing = await withTenant(clientId, async (db) => (await db.query<{ hook: string; platform: string }>(`SELECT hook, platform FROM campaign_posts WHERE goal_id=$1`, [goalId])).rows);
        const seen = new Set(existing.map((e) => `${e.platform}|${e.hook}`));
        for (const bpPost of bp.posts) {
          if (seen.has(`${bpPost.platform}|${bpPost.hook}`)) continue;
          const postId = newPostId();
          const recalled = await retrieve(clientId, `${bpPost.hook}\n${bpPost.angle}\n${goal.objective}`, { k: 8 });
          const memLines = recalled.items.map((m) => `${m.kind}: ${m.text}`);
          await logStep({ ...ctx("creator"), message: `Recalled ${recalled.items.length} brand memories for ${bpPost.platform} post${recalled.degraded ? ` (${recalled.degraded})` : ""}` });
          let draft = { body: "", hashtags: [] as string[], mediaPrompt: "" };
          let verdict = { passed: false, issues: [] as string[] };
          let notes: string[] = [];
          for (let round = 0; round < 3 && !verdict.passed; round++) { // draft + up to 2 revisions
            draft = await callTool(ctx("creator"), "draft_platform_post", {
              platform: bpPost.platform, angle: bpPost.angle, hook: bpPost.hook, objective: goal.objective,
              brandContext: memLines, voice: JSON.stringify(goal.voice_json), revisionNotes: notes,
              brief, reserve: Math.min(200, postLength(bpPost.platform, required)),
            });
            const text = compose(draft);
            const bannedFromVoice = Array.isArray((goal.voice_json as any)?.banned) ? ((goal.voice_json as any).banned as string[]) : [];
            const c = await critique({ platform: bpPost.platform, text, bannedWords: [...mem.banned, ...bannedFromVoice], who, tone: mem.tone || String((goal.voice_json as any)?.tone ?? "") });
            verdict = { passed: c.passed, issues: c.issues };
            await logStep({ ...ctx("critic"), message: c.passed ? `Approved draft for ${bpPost.platform}` : `Rejected draft (${c.issues.join("; ")})`, output: verdict, usage: c.usage });
            notes = c.issues;
          }
          let media = "";
          if (verdict.passed) {
            const v = await callTool(ctx("creator"), "generate_social_visual", { prompt: draft.mediaPrompt || bpPost.hook, postId }).catch(() => null);
            media = v?.mediaUrl ?? "";
          }
          const at = new Date(Math.max(Date.now() + 2 * 60_000, postTime(goal.starts_at, who.timezone, bp.posts, bpPost).getTime()));
          await withTenant(clientId, (db) => db.query(
            `INSERT INTO campaign_posts (id, goal_id, client_id, platform, hook, body, media_prompt, media_url, rationale, scheduled_at, risk_tier, critic_json)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'HIGH',$11)`,
            [postId, goalId, clientId, bpPost.platform, bpPost.hook, compose(draft), draft.mediaPrompt, media, bpPost.rationale, at, JSON.stringify(verdict)]));
        }
        if (policy.autopilot) {
          // Autopilot: auto-approve only posts the critic passed; the rest wait for a human.
          await withTenant(clientId, (db) => db.query(`UPDATE campaign_posts SET approval_status='approved', updated_at=now() WHERE goal_id=$1 AND client_id=$2 AND approval_status='pending' AND (critic_json->>'passed')::boolean`, [goalId, clientId]));
          await logStep({ ...ctx("publisher"), message: "Autopilot on: critic-approved posts released without manual approval", tier: "HIGH" });
          return move(clientId, goalId, "SCHEDULED").then(() => ({ kind: "continue" as const }));
        }
        await move(clientId, goalId, "AWAITING_APPROVAL");
        await logStep({ ...ctx("publisher"), message: "Drafts ready — waiting for your approval", tier: "HIGH" });
        return { kind: "wait" };
      }

      case "AWAITING_APPROVAL":
        return { kind: "wait" }; // resumed by approvePost()

      case "SCHEDULED": {
        const posts = await withTenant(clientId, async (db) => (await db.query<{ id: string; scheduled_at: Date }>(
          `SELECT id, scheduled_at FROM campaign_posts WHERE goal_id=$1 AND approval_status='approved' AND publish_status='none'`, [goalId])).rows);
        if (!posts.length) return fail(clientId, goalId, "no approved posts to publish");
        await withTenant(clientId, (db) => db.query(`UPDATE campaign_posts SET publish_status='queued' WHERE goal_id=$1 AND approval_status='approved' AND publish_status='none'`, [goalId]));
        await move(clientId, goalId, "PUBLISHING");
        return { kind: "schedule", postIds: posts.map((p) => ({ id: p.id, at: p.scheduled_at })) };
      }

      case "PUBLISHING":
        return { kind: "wait" }; // publish jobs call finishPublishingIfDone()

      case "MONITORING":
        return monitorStep(clientId, goalId, goal, ctx("analyst"));

      default:
        return { kind: "done" };
    }
  } catch (e) {
    if (e instanceof ApprovalRequired) return { kind: "wait" };
    return fail(clientId, goalId, (e as Error).message);
  }
}

async function monitorStep(clientId: string, goalId: string, goal: GoalRow, ctx: any): Promise<Next> {
  const posts = await withTenant(clientId, async (db) => (await db.query<{ id: string; platform: string; external_post_id: string }>(
    `SELECT id, platform, external_post_id FROM campaign_posts WHERE goal_id=$1 AND publish_status='published'`, [goalId])).rows);
  const mockMetrics = process.env.MOCK_MODE === "true" || !process.env.ANTHROPIC_API_KEY;
  const noData: string[] = [];
  for (const p of posts) {
    let native = false;
    try { native = !!(await getConnection(clientId, p.platform)); } catch (e) {
      await logStep({ clientId, goalId, role: "analyst", message: `${p.platform} connection problem: ${(e as Error).message}`, status: "error" });
      continue;
    }
    if (!native && !mockMetrics) { noData.push(p.platform); continue; } // Postiz-published posts expose no metrics API here
    try {
      const m = await callTool(ctx, "fetch_post_metrics", { postId: p.id, platform: p.platform, externalId: p.external_post_id });
      await withTenant(clientId, (db) => db.query(
        `INSERT INTO post_metrics (post_id, client_id, impressions, reach, clicks, engagements, leads) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [p.id, clientId, m.impressions, m.reach, m.clicks, m.engagements, m.leads ?? 0]));
    } catch { /* logged by callTool; metrics are best-effort */ }
    if (native) await engageComments(clientId, goalId, p, await policyFor(clientId, goal)).catch(async (e) =>
      logStep({ clientId, goalId, role: "publisher", message: `Comment engagement failed: ${(e as Error).message}`, status: "error" }));
  }
  if (noData.length) await logStep({ clientId, goalId, role: "analyst", message: `No metrics for ${[...new Set(noData)].join(", ")}: connect the account natively in Command Center to track results (Postiz-published posts can't be measured)` });
  const windowH = Number(process.env.MONITOR_WINDOW_HOURS ?? 24);
  const lastPost = await withTenant(clientId, async (db) => (await db.query<{ t: Date | null }>(`SELECT max(scheduled_at) t FROM campaign_posts WHERE goal_id=$1 AND publish_status='published'`, [goalId])).rows[0]?.t);
  const until = (lastPost?.getTime() ?? Date.now()) + windowH * 36e5;
  if (!mockMetrics && Date.now() < until) return { kind: "monitor", delayMs: Math.min(60 * 60_000, until - Date.now()) };

  const { generateRecommendations } = await import("./analyst");
  await generateRecommendations(clientId, goalId, goal);
  await move(clientId, goalId, "COMPLETED");
  await meterGoalCompletion(clientId, goalId);
  await logStep({ clientId, goalId, role: "analyst", message: "Campaign complete — see the Outcome ledger for results and recommendations" });
  return { kind: "done" };
}

export { idempotencyKey };
