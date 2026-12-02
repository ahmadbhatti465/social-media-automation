import Link from "next/link";
import { notFound } from "next/navigation";

import {
  approveAction,
  produceAction,
  regenerateAction,
  rejectAction,
  updateContentAction,
} from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { fmtDateTime, relative, titleCase } from "@/lib/format";
import { getContent, resolveClient } from "@/lib/queries";
import { mediaUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";

function dtLocal(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export default async function ContentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const { id } = await params;
  const sp = await searchParams;
  const item = await getContent(id, client.id);
  if (!item) notFound();

  const compliance = item.compliance_jsonb;
  const flags = compliance?.flags ?? [];
  const src = item.media_key ? mediaUrl(item.media_key) : "";
  const tags = item.hashtags_jsonb?.default ?? [];
  const canApprove =
    Boolean(compliance?.passed) &&
    item.status !== "published" &&
    item.status !== "approved";

  return (
    <>
      <div className="page-head">
        <div>
          <Link className="small muted" href="/approvals">
            ← Approvals
          </Link>
          <h1 style={{ marginTop: 6 }}>{item.hook}</h1>
          <p>
            {titleCase(item.type)} · {titleCase(item.pillar)} ·{" "}
            {titleCase(item.status.replace("_", " "))} · updated {relative(item.updated_at)}
          </p>
        </div>
        <div className="actions">
          {item.status === "idea" || item.status === "rejected" ? (
            <form action={produceAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="id" value={item.id} />
              <button className="btn btn-primary" type="submit">
                Generate copy + media
              </button>
            </form>
          ) : (
            <form action={regenerateAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="id" value={item.id} />
              <button className="btn" type="submit">
                Regenerate
              </button>
            </form>
          )}
        </div>
      </div>

      {sp.saved ? <div className="notice notice-ok toast">Saved.</div> : null}
      {sp.regenerated ? <div className="notice notice-ok toast">Regenerated.</div> : null}
      {sp.error ? <div className="notice notice-danger toast">{sp.error}</div> : null}

      <div className="deck">
        <div className="stack">
          <div className="card" style={{ overflow: "hidden" }}>
            {src && item.media_kind === "video" ? (
              <video src={src} controls playsInline style={{ width: "100%" }} />
            ) : src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt="" style={{ width: "100%" }} />
            ) : (
              <div className="media-placeholder">
                <span>No media yet — generate to render the visual.</span>
              </div>
            )}
          </div>

          <div className="card card-pad">
            <div className="spread" style={{ marginBottom: 10 }}>
              <b className="small">Compliance gate</b>
              {compliance?.passed ? (
                <span className="badge badge-ok">passed</span>
              ) : flags.length ? (
                <span className="badge badge-danger">{flags.length} flags</span>
              ) : (
                <span className="badge badge-warn">not checked</span>
              )}
            </div>

            {flags.length ? (
              <div className="stack">
                {flags.map((f) => (
                  <div key={f.term} className="notice notice-danger">
                    <b>{f.term}</b>
                    <div className="small" style={{ marginTop: 2 }}>
                      {f.reason}
                    </div>
                    <div className="small" style={{ marginTop: 4, opacity: 0.85 }}>
                      → {f.suggestion}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                No Fair Housing issues detected. Equal Housing notice, brokerage and
                license number are present.
              </p>
            )}

            <hr className="hr" />
            <div className="small muted">
              Source: {compliance?.source || "not run"} ·{" "}
              {compliance?.checked_at ? fmtDateTime(compliance.checked_at) : "—"}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card card-pad">
            <form action={updateContentAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="id" value={item.id} />

              <div className="field">
                <label className="label" htmlFor="caption">
                  Caption
                </label>
                <textarea
                  id="caption"
                  name="caption"
                  className="textarea"
                  rows={10}
                  defaultValue={item.caption}
                />
              </div>

              <div className="field">
                <label className="label" htmlFor="bio_line">
                  Bio line
                </label>
                <input
                  id="bio_line"
                  name="bio_line"
                  className="input"
                  defaultValue={item.bio_line}
                />
              </div>

              <div className="field">
                <label className="label" htmlFor="hashtags">
                  Hashtags (space separated)
                </label>
                <textarea
                  id="hashtags"
                  name="hashtags"
                  className="textarea"
                  rows={3}
                  defaultValue={tags.join(" ")}
                />
              </div>

              {item.platform_targets.map((platform) => {
                const platformTags = item.hashtags_jsonb?.[platform] ?? item.hashtags_jsonb?.default ?? [];
                const tagText = Array.isArray(platformTags) ? platformTags.join(" ") : "";
                return (
                  <div className="field" key={platform}>
                    <label className="label" htmlFor={`platform_tags_${platform}`}>
                      Hashtags for {platform}
                    </label>
                    <textarea
                      id={`platform_tags_${platform}`}
                      name={`platform_tags_${platform}`}
                      className="textarea"
                      rows={2}
                      defaultValue={tagText}
                    />
                  </div>
                );
              })}

              <div className="row">
                <div className="field">
                  <label className="label" htmlFor="scheduled_at">
                    Schedule
                  </label>
                  <input
                    id="scheduled_at"
                    name="scheduled_at"
                    type="datetime-local"
                    className="input"
                    defaultValue={dtLocal(item.scheduled_at)}
                  />
                </div>
                <div className="field">
                  <span className="label">Platforms</span>
                  <div className="platforms" style={{ paddingTop: 8 }}>
                    {item.platform_targets.map((p) => (
                      <span className="platform" key={p}>
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <button className="btn btn-block" type="submit">
                Save changes
              </button>
            </form>
          </div>

          <div className="card card-pad">
            <div className="stack">
              {canApprove ? (
                <form action={approveAction}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <input type="hidden" name="id" value={item.id} />
                  <input type="hidden" name="caption" value={item.caption} />
                  <button className="btn btn-primary btn-block" type="submit">
                    Approve &amp; schedule
                  </button>
                </form>
              ) : (
                <div className="notice notice-warn">
                  {item.status === "published"
                    ? "Already published."
                    : "Fix the compliance flags before this can be approved."}
                </div>
              )}

              <form action={rejectAction} className="stack">
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={item.id} />
                <input
                  name="note"
                  className="input"
                  placeholder="What should change?"
                  aria-label="Rejection note"
                />
                <button className="btn btn-danger btn-block" type="submit">
                  Reject with note
                </button>
              </form>
            </div>

            <hr className="hr" />
            <div className="small muted">
              {item.scheduled_at
                ? `Scheduled for ${fmtDateTime(item.scheduled_at)}`
                : "Not scheduled — approving posts immediately."}
            </div>
          </div>

          {item.feedback ? (
            <div className="card card-pad">
              <div className="label" style={{ marginBottom: 6 }}>
                Last feedback
              </div>
              <p className="small" style={{ margin: 0 }}>
                {item.feedback}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
