import { canRun } from "../billing/entitlements";
import { haltState } from "../runtime/capacity";
import { meterGoalCompletion } from "../billing/events";
import { withTenant } from "../tenant";
import { transition, type GoalStatus } from "./state";
import { logStep } from "../agents/steps";
import { callTool, ApprovalRequired, newPostId } from "../agents/tools";
import { planCampaign, planMonth, type Blueprint, type MonthIdeas } from "../agents/strategist";
import { critique, VOICE_OK, type CriticResult } from "../agents/critic";
import type { Research } from "../agents/research";
import { idempotencyKey } from "../agents/retry";
import { goalCost } from "./cost";
import { ensureDisclosures } from "../compliance";
import { packFor } from "../industries";
import { writeIn } from "../locale";
import { postLength } from "../agents/platforms";
import { getWorkspace } from "../queries";
import { ensureForm } from "../lead-form";
import { draftsReady } from "../approval-links";
import { underCostCap } from "../costs";
import { one } from "../db";
import { canHoldLink, linkUrl, newCode, saveLink } from "../links";
import { retrieve } from "../memory";
import { getConnection } from "../platforms/connections";
import { voiceOf } from "../voice/profile";
import { engageComments } from "./engage";
import { bestHooks, recentHooks, tellMonthFailed } from "../plans";
import { LLM_MOCK } from "../llm";
import { atLocalHour } from "../time";
import { repeats, spreadHours, type MonthSlot } from "./month";
import { leadsFrom } from "./queries";
import { finishPublishingIfDone } from "./publisher";
import { releasePosts } from "./release";
import { postTime } from "./timing";

export interface GoalRow {
  id: string; client_id: string; objective: string; audience: string; platforms: string[];
  starts_at: Date; ends_at: Date | null; voice_json: Record<string, unknown>; status: GoalStatus;
  blueprint: Blueprint | Record<string, never>; research: unknown; destination: string; autopilot: boolean; cost_cap_usd: number;
  /** Set when a monthly plan made it. */
  plan_month: string; plan_json: { slots?: MonthSlot[] };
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


async function fail(clientId: string, goalId: string, reason: string): Promise<Next> {
  const { plan_month, status } = await loadGoal(clientId, goalId);
  await withTenant(clientId, (db) => transition(db, clientId, goalId, "FAILED", reason.slice(0, 500)));
  await logStep({ clientId, goalId, role: "system", message: `Goal failed: ${reason}`, status: "error" });
  // A month that was written and then turned down is no news to the person who did it.
  if (plan_month && status !== "SCHEDULED") await tellMonthFailed(clientId, goalId, plan_month, reason).catch((e) => console.error("[plan] team not told:", (e as Error).message));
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

  // Out of budget with nothing written is a failure. With some posts written, those go on (see GENERATING_ASSETS).
  const written = async () => Number(await withTenant(clientId, async (db) => (await db.query(`SELECT 1 FROM campaign_posts WHERE goal_id=$1 LIMIT 1`, [goalId])).rowCount));
  if (["RESEARCHING", "PLANNING_CONTENT", "GENERATING_ASSETS"].includes(goal.status) && (await goalCost(clientId, goalId)) > Number(goal.cost_cap_usd) && !(await written())) {
    return fail(clientId, goalId, `cost cap of $${goal.cost_cap_usd} reached`);
  }
  const spends = ["QUEUED", "RESEARCHING", "PLANNING_CONTENT", "GENERATING_ASSETS"].includes(goal.status);
  const cap = spends ? Number((await one<{ cap: string }>(`SELECT monthly_cost_cap_usd AS cap FROM clients WHERE id=$1`, [clientId]))?.cap ?? 0) : 0;
  if (cap && !(await underCostCap(clientId, cap))) {
    const msg = `Paused: this month's AI limit of $${cap} is used up. It continues next month, or when the limit is raised.`;
    const last = await withTenant(clientId, async (db) => (await db.query<{ message: string }>(`SELECT message FROM agent_steps WHERE goal_id=$1 ORDER BY seq DESC LIMIT 1`, [goalId])).rows[0]?.message);
    if (last !== msg) await logStep({ clientId, goalId, role: "system", message: msg, status: "blocked" });
    return { kind: "monitor", delayMs: 60 * 60_000 };
  }
  const policy = await policyFor(clientId, goal);
  const ctx = (role: "strategist" | "creator" | "critic" | "publisher" | "analyst") => ({ clientId, goalId, role, policy });

  try {
    switch (goal.status) {
      case "QUEUED":
        await move(clientId, goalId, "RESEARCHING");
        return { kind: "continue" };

      case "RESEARCHING": {
        const research = await callTool(ctx("strategist"), "fetch_trending_topics", { topic: goal.objective, platforms: goal.platforms }) as Research;
        if (research.source !== "web") await logStep({ ...ctx("strategist"), message: `Topics come from the model's own knowledge, not from today's web. ${research.note}`.trim() });
        await withTenant(clientId, (db) => db.query(`UPDATE campaign_goals SET research=$3 WHERE id=$1 AND client_id=$2`, [goalId, clientId, JSON.stringify(research)]));
        await move(clientId, goalId, "PLANNING_CONTENT");
        return { kind: "continue" };
      }

      case "PLANNING_CONTENT": {
        const recalled = await retrieve(clientId, `${goal.objective}\n${goal.audience}`, { k: 12 });
        if (recalled.degraded) await logStep({ ...ctx("strategist"), message: `Brand memory: ${recalled.degraded}` });
        const voice = await voiceOf(clientId);
        const mem = { lines: [...voice.lessons.map((l) => `lesson: ${l}`), ...recalled.items.map((m) => `${m.kind}: ${m.text}`)] };
        const days = Math.max(1, Math.min(60, Math.ceil(((goal.ends_at?.getTime() ?? Date.now() + 7 * 864e5) - Date.now()) / 864e5)));
        if (goal.plan_json.slots?.length) return planMonthStep(clientId, goalId, goal, mem.lines, ctx("strategist"));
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
        const mem = await voiceOf(clientId);
        const bp = goal.blueprint as Blueprint;
        const who = await getWorkspace(clientId);
        const brief = [writeIn(who), ...packFor(who.industry).context(who)].join(" ");
        if (goal.destination === "form") await ensureForm(who);
        const required = ensureDisclosures("", who); // what every post of this industry must carry
        // The post as it will be published: copy, required notices, hashtags.
        const compose = (d: { body: string; hashtags: string[] }, link: string) => [ensureDisclosures(d.body, who), link, d.hashtags.join(" ")].filter(Boolean).join("\n").trim();
        // Resume-safe: skip blueprint posts that already have a draft (by rationale+hook).
        const existing = await withTenant(clientId, async (db) => (await db.query<{ hook: string; platform: string }>(`SELECT hook, platform FROM campaign_posts WHERE goal_id=$1`, [goalId])).rows);
        const seen = new Set(existing.map((e) => `${e.platform}|${e.hook}`));
        for (const bpPost of bp.posts) {
          if (seen.has(`${bpPost.platform}|${bpPost.hook}`)) continue;
          if ((await goalCost(clientId, goalId)) > Number(goal.cost_cap_usd)) {
            const n = await withTenant(clientId, async (db) => (await db.query(`SELECT 1 FROM campaign_posts WHERE goal_id=$1`, [goalId])).rowCount);
            if (!n) return fail(clientId, goalId, `cost cap of $${goal.cost_cap_usd} reached`);
            await logStep({ ...ctx("creator"), message: `Stopped at ${n} of ${bp.posts.length} posts: the budget of $${goal.cost_cap_usd} for this campaign is used up`, status: "error" });
            break;
          }
          if (cap && !(await underCostCap(clientId, cap))) return { kind: "continue" }; // the check at the top pauses it, and it resumes here
          const postId = newPostId();
          const recalled = await retrieve(clientId, `${bpPost.hook}\n${bpPost.angle}\n${goal.objective}`, { k: 8 });
          const memLines = recalled.items.map((m) => `${m.kind}: ${m.text}`);
          await logStep({ ...ctx("creator"), message: `Recalled ${recalled.items.length} brand memories for ${bpPost.platform} post${recalled.degraded ? ` (${recalled.degraded})` : ""}` });
          const code = goal.destination && canHoldLink(bpPost.platform) ? newCode() : "";
          const link = code ? linkUrl(code) : "";
          const linkNote = link ? "Our link is added under your text, so invite people to follow it and write no web address yourself."
            : goal.destination ? "Links do not work in captions here. Send people to the link in the profile, and write no web address." : "";
          let draft = { body: "", hashtags: [] as string[], mediaPrompt: "" };
          let verdict: Omit<CriticResult, "usage"> = { passed: false, issues: [], voice: null, voiceNote: "" };
          let best: { draft: typeof draft; verdict: typeof verdict } | null = null; // a rewrite for the voice can come out worse
          let notes: string[] = [];
          for (let round = 0; round < 3; round++) { // draft + up to 2 revisions
            draft = await callTool(ctx("creator"), "draft_platform_post", {
              platform: bpPost.platform, angle: bpPost.angle, hook: bpPost.hook, objective: goal.objective,
              brandContext: memLines, voice: JSON.stringify(goal.voice_json), revisionNotes: notes,
              samples: mem.samples, lessons: mem.lessons,
              brief: [brief, linkNote].filter(Boolean).join(" "), reserve: Math.min(200, postLength(bpPost.platform, required) + (link ? postLength(bpPost.platform, link) + 1 : 0)),
            });
            const text = compose(draft, link);
            const bannedFromVoice = Array.isArray((goal.voice_json as any)?.banned) ? ((goal.voice_json as any).banned as string[]) : [];
            const c = await critique({ platform: bpPost.platform, text, bannedWords: [...mem.banned, ...bannedFromVoice], who, tone: mem.tone || String((goal.voice_json as any)?.tone ?? ""), voice: mem });
            verdict = { passed: c.passed, issues: c.issues, voice: c.voice, voiceNote: c.voiceNote };
            const score = c.voice === null ? "" : `, sounds like you: ${c.voice} of 100`;
            await logStep({ ...ctx("critic"), message: c.passed ? `Checked draft for ${bpPost.platform}${score}` : `Rejected draft (${c.issues.join("; ")})`, output: verdict, usage: c.usage });
            if (c.passed && (!best || (c.voice ?? 0) > (best.verdict.voice ?? 0))) best = { draft, verdict };
            if (c.passed && (c.voice === null || c.voice >= VOICE_OK)) break;
            notes = c.passed ? [`It does not sound like the business yet. ${c.voiceNote}`] : c.issues;
          }
          if (best) ({ draft, verdict } = best);
          let media = "";
          if (verdict.passed) {
            const v = await callTool(ctx("creator"), "generate_social_visual", { prompt: draft.mediaPrompt || bpPost.hook, postId }).catch(() => null);
            media = v?.mediaUrl ?? "";
          }
          const at = new Date(Math.max(Date.now() + 2 * 60_000, postTime(goal.starts_at, who.timezone, bp.posts, bpPost).getTime()));
          await withTenant(clientId, async (db) => {
            await db.query(
              `INSERT INTO campaign_posts (id, goal_id, client_id, platform, hook, body, media_prompt, media_url, rationale, scheduled_at, risk_tier, critic_json)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'HIGH',$11)`,
              [postId, goalId, clientId, bpPost.platform, bpPost.hook, compose(draft, link), draft.mediaPrompt, media, bpPost.rationale, at, JSON.stringify(verdict)]);
            if (code) await saveLink(db, { clientId, code, postId, platform: bpPost.platform, label: bpPost.hook, target: goal.destination });
          });
        }
        if (policy.autopilot) {
          // Autopilot: auto-approve only posts the critic passed; the rest wait for a human.
          await withTenant(clientId, (db) => db.query(`UPDATE campaign_posts SET approval_status='approved', updated_at=now() WHERE goal_id=$1 AND client_id=$2 AND approval_status='pending' AND (critic_json->>'passed')::boolean`, [goalId, clientId]));
          await logStep({ ...ctx("publisher"), message: "Autopilot on: critic-approved posts released without manual approval", tier: "HIGH" });
          return move(clientId, goalId, "SCHEDULED").then(() => ({ kind: "continue" as const }));
        }
        await move(clientId, goalId, "AWAITING_APPROVAL");
        await logStep({ ...ctx("publisher"), message: "Drafts ready — waiting for your approval", tier: "HIGH" });
        // Once a campaign: rewriting one post later is something they asked for and are watching.
        const times = await withTenant(clientId, async (db) => (await db.query(`SELECT 1 FROM campaign_goal_transitions WHERE goal_id=$1 AND to_status='AWAITING_APPROVAL'`, [goalId])).rowCount);
        if (times === 1) await draftsReady(clientId, goalId).catch((e) => logStep({ ...ctx("publisher"), message: `Could not email that drafts are ready: ${(e as Error).message}`, status: "error" }));
        return { kind: "wait" };
      }

      case "AWAITING_APPROVAL":
        return { kind: "wait" }; // resumed by approvePost()

      case "SCHEDULED": {
        const { left, approved } = await withTenant(clientId, async (db) => ({
          left: await releasePosts(db, clientId, goalId),
          approved: (await db.query(`SELECT 1 FROM campaign_posts WHERE goal_id=$1 AND approval_status='approved' LIMIT 1`, [goalId])).rowCount,
        }));
        if (!approved) return fail(clientId, goalId, "no approved posts to publish");
        await move(clientId, goalId, "PUBLISHING");
        // Posts approved earlier may all be out already, and then nothing else would move the campaign on.
        if (!left.length) { await finishPublishingIfDone(clientId, goalId); return { kind: "continue" }; }
        return { kind: "schedule", postIds: left };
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

const monthLabel = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });

/** A blueprint for a month: our days and channels, the strategist's ideas, and nothing said twice. */
async function planMonthStep(clientId: string, goalId: string, goal: GoalRow, brandContext: string[], ctx: Parameters<typeof callTool>[0]): Promise<Next> {
  const who = await getWorkspace(clientId);
  const slots = goal.plan_json.slots!.map((s) => ({ ...s, date: atLocalHour(goal.starts_at, who.timezone, s.dayOffset, 12).toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", timeZone: who.timezone }) }));
  const used = await recentHooks(clientId), workedBest = await bestHooks(clientId);
  const ideas = new Map<number, MonthIdeas["posts"][number]>();
  let summary = "";
  for (let round = 0; round < 2 && ideas.size < slots.length; round++) {
    const open = slots.filter((s) => !ideas.has(s.slot));
    const said = [...used, ...[...ideas.values()].map((p) => p.hook)];
    const { value, usage } = await planMonth({ objective: goal.objective, audience: goal.audience, month: monthLabel(goal.plan_month), slots: open, voice: goal.voice_json, research: goal.research, brandContext, alreadyUsed: said, workedBest }, who);
    summary ||= value.summary;
    for (const p of value.posts) {
      if (!open.some((s) => s.slot === p.slot) || ideas.has(p.slot)) continue;
      if (!LLM_MOCK && repeats(p.hook, said)) continue;
      if ([...ideas.values()].some((x) => x.hook === p.hook)) continue;
      ideas.set(p.slot, p); said.push(p.hook);
    }
    await logStep({ ...ctx, message: `Plan for ${monthLabel(goal.plan_month)}: ${ideas.size} of ${slots.length} ideas ready`, output: { posts: ideas.size, best: workedBest.length }, usage });
  }
  if (!ideas.size) return fail(clientId, goalId, "The strategist had no new ideas for this month. Add subjects to the plan and try again.");
  const posts = spreadHours(slots.filter((s) => ideas.has(s.slot)).map((s) => {
    const { hook, angle, format, hour, rationale } = ideas.get(s.slot)!;
    return { platform: s.platform, dayOffset: s.dayOffset, hook, angle, format, hour, rationale };
  }));
  await withTenant(clientId, (db) => db.query(`UPDATE campaign_goals SET blueprint=$3 WHERE id=$1 AND client_id=$2`, [goalId, clientId, JSON.stringify({ summary, posts })]));
  await move(clientId, goalId, "GENERATING_ASSETS");
  return { kind: "continue" };
}

async function monitorStep(clientId: string, goalId: string, goal: GoalRow, ctx: any): Promise<Next> {
  const posts = await withTenant(clientId, async (db) => (await db.query<{ id: string; platform: string; external_post_id: string; published_via: string }>(
    `SELECT id, platform, external_post_id, published_via FROM campaign_posts WHERE goal_id=$1 AND publish_status='published'`, [goalId])).rows);
  const mockMetrics = process.env.MOCK_MODE === "true" || !process.env.ANTHROPIC_API_KEY;
  const noData: string[] = [];
  for (const p of posts) {
    if (p.published_via === "postiz") continue; // lib/goals/postiz-sync.ts reads these, once a day
    let native = false;
    try { native = !!(await getConnection(clientId, p.platform)); } catch (e) {
      await logStep({ clientId, goalId, role: "analyst", message: `${p.platform} connection problem: ${(e as Error).message}`, status: "error" });
      continue;
    }
    if (!native && !mockMetrics) { noData.push(p.platform); continue; }
    try {
      const m = await callTool(ctx, "fetch_post_metrics", { postId: p.id, platform: p.platform, externalId: p.external_post_id });
      const leads = Math.max(m.leads ?? 0, await leadsFrom(clientId, p.id));
      await withTenant(clientId, (db) => db.query(
        `INSERT INTO post_metrics (post_id, client_id, impressions, reach, clicks, engagements, leads) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [p.id, clientId, m.impressions, m.reach, m.clicks, m.engagements, leads]));
    } catch { /* logged by callTool; metrics are best-effort */ }
    if (native) await engageComments(clientId, goalId, p, await policyFor(clientId, goal)).catch(async (e) =>
      logStep({ clientId, goalId, role: "publisher", message: `Comment engagement failed: ${(e as Error).message}`, status: "error" }));
  }
  if (noData.length) await logStep({ clientId, goalId, role: "analyst", message: `No metrics for ${[...new Set(noData)].join(", ")}: connect the account in Command Center to see results` });
  // Numbers that come once a day need three days before they say anything about the last post.
  const windowH = Number(process.env.MONITOR_WINDOW_HOURS ?? (posts.some((p) => p.published_via === "postiz") ? 72 : 24));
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
