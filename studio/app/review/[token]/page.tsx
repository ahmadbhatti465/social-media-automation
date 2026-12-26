import type { Metadata } from "next";

import { fingerprint, isOpen, openReview, textDirection } from "@/lib/approval-links";
import { APP_NAME } from "@/lib/brand";
import { fmtDateTime, titleCase } from "@/lib/format";
import { rateLimit } from "@/lib/rate-limit";
import { visitor } from "@/lib/visitor";
import { Answer, ApproveAll } from "./review";

export const dynamic = "force-dynamic";
// The address is the key, so it must not leave in a referrer or end up in a search engine.
export const metadata: Metadata = { title: { absolute: "Posts for your approval" }, robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { ip } = await visitor();
  const r = (await rateLimit(`review-open:${ip}`, 200, 10 * 60_000)).ok ? await openReview(token) : null;
  if (!r) {
    return (
      <main className="review">
        <h1>This link no longer works</h1>
        <p className="muted">It may be old or cancelled. Please ask the person who sent it for a new one.</p>
      </main>
    );
  }
  const open = r.posts.filter(isOpen), dir = textDirection(r.client);
  const approved = r.posts.filter((p) => p.approval_status === "approved").length;
  return (
    <main className="review">
      <header>
        <p className="review-name">{r.client.name}</p>
        <h1>{open.length ? `${open.length} ${open.length === 1 ? "post" : "posts"} for your approval` : "All done, thank you"}</h1>
        <p className="muted">{open.length
          ? `Nothing is published before you approve it. Times are local to ${r.client.timezone.split("/").at(-1)!.replace(/_/g, " ")}.`
          : approved ? "Your approved posts go out at the times below. You can close this page." : "We are working on your changes and will send you a new message."}</p>
        <p className="tiny" role="status">{approved} of {r.posts.length} approved</p>
      </header>

      {open.length > 1 ? <ApproveAll token={token} seen={open.map((p) => `${p.id}:${fingerprint(p)}`)} /> : null}

      {r.posts.map((p) => {
        const label = `${titleCase(p.platform)}, ${fmtDateTime(p.scheduled_at, r.client)}`;
        const late = isOpen(p) && new Date(p.scheduled_at).getTime() < Date.now();
        return (
          <article key={p.id} className="card review-post" aria-label={label}>
            <div className="review-head"><strong>{titleCase(p.platform)}</strong><span className="small muted">{late ? "Next free day" : fmtDateTime(p.scheduled_at, r.client)}</span></div>
            {p.media_url ? <img src={p.media_url} alt="The picture for this post" loading="lazy" referrerPolicy="no-referrer" /> : null}
            <p className="prewrap" dir="auto" lang={r.client.content_language} style={{ textAlign: dir === "rtl" ? "right" : undefined }}>{p.body}</p>
            {p.approval_status === "approved" ? <p className="badge badge-ok">{p.publish_status === "published" ? "Published" : "Approved"}</p>
              : isOpen(p) ? (
                <>
                  {p.change_done_at ? <p className="notice">Changed. You asked: &ldquo;{p.change_note}&rdquo;</p> : null}
                  <Answer key={fingerprint(p)} token={token} post={p.id} version={fingerprint(p)} label={label} />
                </>
              ) : <p className="notice">We are working on this. You asked: &ldquo;{p.change_note}&rdquo;</p>}
          </article>
        );
      })}
      <footer className="tiny faint">Sent by {APP_NAME}. This page is private to {r.link.name || "you"}, so please do not forward the link.</footer>
    </main>
  );
}
