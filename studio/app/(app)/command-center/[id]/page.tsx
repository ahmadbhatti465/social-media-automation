import Link from "next/link";
import { notFound } from "next/navigation";
import { approvalUrl, isOpen, linksOf, shareText, whatsappUrl } from "@/lib/approval-links";
import { cancelLinkAction, replyAction, reviewPostAction, sendForApprovalAction } from "@/lib/goal-actions";
import { hasRole } from "@/lib/rbac";
import { withTenant } from "@/lib/tenant";
import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";
import { getGoal, goalCostUsd, goalPosts } from "@/lib/goals/queries";
import type { Research } from "@/lib/agents/research";
import { VOICE_OK } from "@/lib/agents/critic";
import { fmtDateTime, usd, titleCase } from "@/lib/format";
import { canHoldLink } from "@/lib/links";
import { Icon } from "../../components/icons";
import { statusBadge } from "../status-badge";
import { AgentStream } from "./stream";

export const dynamic = "force-dynamic";

export default async function GoalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await requireUser();
  const client = await resolveClient(user);
  const goal = await getGoal(client.id, id);
  if (!goal) notFound();
  const [posts, cost, links, replies] = await Promise.all([
    goalPosts(client.id, id), goalCostUsd(client.id, id), linksOf(client.id, id),
    withTenant(client.id, async (db) => (await db.query(`SELECT * FROM comment_replies WHERE goal_id=$1 AND status <> 'skipped' ORDER BY created_at DESC LIMIT 50`, [id])).rows),
  ]);
  const forClient = posts.filter((p) => isOpen({ ...p, passed: !!p.critic_json?.passed })).length;
  const asked = posts.filter((p) => p.approval_status === "pending" && p.change_requested_at && !p.change_done_at).length;
  const canSend = hasRole(user.role, "editor");
  const published = posts.filter((p) => p.publish_status === "published");
  const sum = (k: string) => published.reduce((a, p) => a + Number(p[k] ?? 0), 0);
  const eng = sum("impressions") ? ((sum("engagements") / sum("impressions")) * 100).toFixed(1) : "0.0";
  const research = goal.research as Partial<Research>;
  const topics = research.topics ?? [];
  const recs = (goal.recommendations ?? []) as { title: string; detail: string }[];

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="back-link" href="/command-center"><Icon name="arrow-left" size={14} />All goals</Link>
          <h1>{goal.objective}</h1>
          <p className="meta">{statusBadge(goal.status)} {goal.platforms.map(titleCase).join(", ")} · AI cost {usd(cost, client, 2)} of {usd(goal.cost_cap_usd, client)} cap</p>
          {goal.status === "FAILED" ? <p className="tiny danger-text">{goal.failure_reason}</p> : null}
        </div>
      </div>

      <AgentStream goalId={id} initialStatus={goal.status} />

      {topics.length ? (
        <section className="card section-top">
          <div className="card-head"><h3>{research.source === "web" ? "What people are talking about" : "Starting ideas"}</h3></div>
          <div className="card-pad stack">
            <p className="tiny faint">{research.source === "web" ? `Found on the web on ${fmtDateTime(research.searched_at, client)}.` : `${research.note ?? ""} These come from the AI's general knowledge, not from today's web.`.trim()}</p>
            <ul className="findings">{topics.map((t, i) => (
              <li key={i}><b>{t.title}</b><p className="tiny">{t.why}</p>
                {t.sources?.length ? <p className="tiny">{t.sources.map((s) => <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer nofollow">{s.title || new URL(s.url).hostname}</a>)}</p> : null}
              </li>
            ))}</ul>
          </div>
        </section>
      ) : null}

      {posts.length && (goal.status === "AWAITING_APPROVAL" || links.length) ? (
        <section className="card section-top" id="client-approval">
          <div className="card-head"><h3>Client approval</h3></div>
          <div className="card-pad stack">
            {sp.sent ? <p className="notice notice-ok" role="status">Sent. You will get an email when they answer.</p> : null}
            {sp.link ? <p className="notice notice-ok" role="status">The link is ready. Share it yourself with the buttons below.</p> : null}
            {asked ? <p className="notice notice-warn">{asked} {asked === 1 ? "post needs" : "posts need"} a change the client asked for. Edit or regenerate it below, then send the link again.</p> : null}
            {links.map((l) => {
              const over = new Date(l.expires_at) < new Date();
              const text = shareText(client.name, forClient || 1, l.id);
              // They answered everything, and since then a post was changed for them: it has to be sent back.
              const back = !over && !!l.finished_at && forClient > 0;
              return (
                <div key={l.id} className="stack">
                  <p className="tiny"><strong>{l.name || l.email || "Shared by hand"}</strong>{l.name && l.email ? ` · ${l.email}` : ""} · {over ? "expired" : back ? `${forClient} changed ${forClient === 1 ? "post is" : "posts are"} waiting to go back to them` : l.finished_at ? "has answered everything" : `sent ${fmtDateTime(l.sent_at, client)}`}{l.reminders ? ` · ${l.reminders} ${l.reminders === 1 ? "reminder" : "reminders"}` : ""}</p>
                  {canSend && !over ? <>
                    <input className="input" readOnly value={approvalUrl(l.id)} aria-label="Approval link" dir="ltr" />
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      {forClient && !back ? <a className="btn btn-sm" href={whatsappUrl(text)} target="_blank" rel="noopener noreferrer">Send on WhatsApp</a> : null}
                      <a className="btn btn-sm" href={approvalUrl(l.id)} target="_blank" rel="noopener noreferrer">See what they see</a>
                      {forClient ? <form action={sendForApprovalAction}><input type="hidden" name="goal_id" value={id} /><input type="hidden" name="name" value={l.name} /><input type="hidden" name="email" value={l.email} /><button className={back ? "btn btn-primary btn-sm" : "btn btn-sm"} type="submit">{back ? `Send back to ${l.name || l.email || "the client"}` : l.email ? "Email it again" : "Give 14 more days"}</button></form> : null}
                      <form action={cancelLinkAction}><input type="hidden" name="goal_id" value={id} /><input type="hidden" name="link_id" value={l.id} /><button className="btn btn-ghost btn-sm" type="submit">Cancel link</button></form>
                    </div>
                  </> : null}
                </div>
              );
            })}
            {canSend && forClient ? (
              <form action={sendForApprovalAction} className="stack">
                <input type="hidden" name="goal_id" value={id} />
                <p className="tiny">{forClient} {forClient === 1 ? "post is" : "posts are"} ready for the client. They approve on their phone, without signing in. Read the posts yourself first.</p>
                <div className="form-row">
                  <label className="label">Client&apos;s name<input className="input" name="name" maxLength={80} autoComplete="off" /></label>
                  <label className="label">Email, or leave empty to share it yourself<input className="input" name="email" type="email" maxLength={254} autoComplete="off" /></label>
                </div>
                <div><button className={links.length ? "btn" : "btn btn-primary"} type="submit">{links.length ? "Send to another person" : "Send for approval"}</button></div>
              </form>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="card section-top">
        <div className="card-head"><h3>Content queue</h3></div>
        <div className="card-pad stack">
          {posts.length === 0 ? <p className="tiny faint">Drafts appear here as the agents write them.</p> : posts.map((p) => {
            const issues: string[] = p.critic_json?.issues ?? [];
            const reviewable = p.approval_status === "pending" && goal.status === "AWAITING_APPROVAL";
            return (
              <article key={p.id} className="card card-pad stack">
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <strong>{titleCase(p.platform)} · {p.scheduled_at ? fmtDateTime(p.scheduled_at, client) : "unscheduled"}</strong>
                  <span>
                    <span className={`badge ${p.approval_status === "approved" ? "badge-ok" : p.approval_status === "rejected" ? "badge-danger" : "badge-outline"}`}>{p.approval_status === "pending" ? "needs approval" : p.approval_status}</span>{" "}
                    {p.publish_status !== "none" ? <span className="badge badge-accent">{p.publish_status === "queued" ? "scheduled" : p.publish_status}</span> : null}
                    {p.post_url ? <> <a href={p.post_url} target="_blank" rel="noopener noreferrer" className="tiny">See it</a></> : null}
                  </span>
                </div>
                {p.media_url ? <img src={p.media_url} alt="" style={{ maxWidth: 220, borderRadius: 10 }} /> : null}
                {typeof p.critic_json?.voice === "number" ? (
                  <p className="tiny"><span className={`badge ${p.critic_json.voice >= VOICE_OK ? "badge-ok" : "badge-warn"}`}>Sounds like you: {p.critic_json.voice} of 100</span> {p.critic_json.voice < 90 ? p.critic_json.voiceNote : ""}</p>
                ) : null}
                <p className="tiny"><em>Why the agent wrote this:</em> {p.rationale}</p>
                {p.change_requested_at && p.approval_status === "pending" ? <p className={`notice ${p.change_done_at ? "" : "notice-warn"}`}>{p.change_done_at ? "Changed after the client asked" : "The client asked"}: &ldquo;{p.change_note}&rdquo;</p> : null}
                {issues.length ? <p className="tiny danger-text">Failed brand check: {issues.join("; ")}</p> : null}
                {reviewable ? (
                  <form action={reviewPostAction} className="stack">
                    <input type="hidden" name="post_id" value={p.id} />
                    <textarea className="input" name="body" rows={7} dir="auto" defaultValue={p.body} aria-label="Post copy" />
                    <input className="input" name="reason" maxLength={400} aria-label="What should be different" placeholder="Rejecting or rewriting? Say what should be different, and it will remember" />
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      <button className="btn btn-primary" name="op" value="approve" disabled={!p.critic_json?.passed}>Approve</button>
                      <button className="btn" name="op" value="edit">Save edit</button>
                      <button className="btn" name="op" value="regenerate">Regenerate</button>
                      <button className="btn btn-ghost" name="op" value="reject">Reject</button>
                    </div>
                  </form>
                ) : <p className="prewrap" dir="auto">{p.body}</p>}
                {p.publish_status === "published" && p.tracked ? <p className="tiny"><b>{p.visits}</b> {p.visits === 1 ? "visit" : "visits"} and <b>{p.leads}</b> {p.leads === 1 ? "lead" : "leads"} from its link</p> : null}
                {goal.destination && !canHoldLink(p.platform) ? <p className="tiny faint">{titleCase(p.platform)} captions cannot hold a link. <Link href="/settings/form">Put your profile link there</Link> to see what comes in.</p> : null}
                {p.last_error ? <p className="tiny danger-text">{p.last_error}</p> : null}
              </article>
            );
          })}
        </div>
      </section>

      {replies.length ? (
        <section className="card section-top">
          <div className="card-head"><h3>Comment replies</h3></div>
          <div className="card-pad stack">
            {replies.map((r) => (
              <article key={r.id} className="card card-pad stack">
                <p className="tiny"><strong>{r.author || "Someone"}</strong> on {titleCase(r.platform)}: &ldquo;{r.comment_text}&rdquo;</p>
                {r.status === "pending" || r.status === "failed" ? (
                  <form action={replyAction} className="stack">
                    <input type="hidden" name="goal_id" value={id} /><input type="hidden" name="reply_id" value={r.id} />
                    <textarea className="input" name="text" rows={2} defaultValue={r.draft} aria-label="Reply" />
                    {r.error ? <p className="tiny danger-text">{r.error}</p> : null}
                    <div className="row" style={{ gap: 8 }}>
                      <button className="btn btn-primary" name="op" value="send">Send reply</button>
                      <button className="btn btn-ghost" name="op" value="skip">Skip</button>
                    </div>
                  </form>
                ) : <p className="tiny">{r.auto_sent ? "Auto-replied" : "Replied"}: {r.draft}</p>}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <section className="card section-top">
        <div className="card-head"><h3>Outcome &amp; ROI</h3></div>
        <div className="card-pad stack">
          {goal.kpi_targets?.target ? <p className="tiny">Target: {goal.kpi_targets.target}</p> : null}
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Impressions</th><th>Reach</th><th>Clicks</th><th>Link visits</th><th>Engagement rate</th><th>Leads</th><th>AI cost</th><th>AI cost per lead</th></tr></thead>
            <tbody><tr>
              <td>{sum("impressions")}</td><td>{sum("reach")}</td><td>{sum("clicks")}</td><td>{sum("visits")}</td><td>{eng}%</td><td>{sum("leads")}</td>
              <td>{usd(cost, client, 2)}</td><td>{sum("leads") ? usd(cost / sum("leads"), client, 2) : "—"}</td>
            </tr></tbody>
          </table></div>
          {published.length === 0 ? <p className="tiny faint">Metrics appear after posts are published and monitored.</p> : null}
          {recs.length ? recs.map((r, i) => <div key={i}><strong>{r.title}</strong><p className="tiny">{r.detail}</p></div>) : null}
        </div>
      </section>
    </>
  );
}
