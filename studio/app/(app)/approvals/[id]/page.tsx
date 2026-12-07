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
import { ShieldCheck, AlertCircle, ChevronRight, Play, Lock } from "../../components/icons";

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
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="small muted" href="/approvals">
            ← Approvals
          </Link>
          <h1 style={{ marginTop: 6 }}>{item.hook}</h1>
          <p style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="badge">{titleCase(item.type)}</span>
            <span className="badge">{titleCase(item.pillar)}</span>
            <span className="badge">{titleCase(item.status.replace("_", " "))}</span>
            <span className="tiny faint">updated {relative(item.updated_at)}</span>
          </p>
        </div>
        <div className="actions">
          {item.status === "idea" || item.status === "rejected" ? (
            <form action={produceAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="id" value={item.id} />
              <button className="btn btn-primary btn-ripple" type="submit">
                <Play size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
                Generate copy + media
              </button>
            </form>
          ) : (
            <form action={regenerateAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="id" value={item.id} />
              <button className="btn btn-ripple" type="submit">
                <Lock size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
                Regenerate
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="deck reveal">
        <div className="stack">
          <div className="card" style={{ overflow: "hidden" }}>
            <div style={{ width: "100%", height: 320, overflow: "hidden" }}>
              {src && item.media_kind === "video" ? (
                <video src={src} controls playsInline style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              ) : src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              ) : (
                <div className="media-placeholder" style={{ height: "100%", padding: 0 }}>
                  <Play size={28} style={{ opacity: 0.45, marginBottom: 10, display: "block" }} />
                  <span>No media yet — generate to render the visual.</span>
                </div>
              )}
            </div>
          </div>

          <div className="card card-pad hover-lift">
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
                    <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                      <AlertCircle size={14} style={{ flex: "0 0 auto", marginTop: 1 }} />
                      <div>
                        <b>{f.term}</b>
                        <div className="small" style={{ marginTop: 2 }}>
                          {f.reason}
                        </div>
                        <div className="small" style={{ marginTop: 4, opacity: 0.85 }}>
                          → {f.suggestion}
                        </div>
                      </div>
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
          <div className="card card-pad hover-lift">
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

              <button className="btn btn-ripple btn-block" type="submit">
                <Lock size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
                Save changes
              </button>
            </form>
          </div>

          <div className="card card-pad hover-lift">
            <div className="stack">
              {canApprove ? (
                <form action={approveAction}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <input type="hidden" name="id" value={item.id} />
                  <input type="hidden" name="caption" value={item.caption} />
                  <button className="btn btn-primary btn-ripple btn-block" type="submit">
                    <ShieldCheck size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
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

              <form action={rejectAction} className="stack" style={{ marginTop: 10 }}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={item.id} />
                <input
                  name="note"
                  className="input"
                  placeholder="What should change?"
                  aria-label="Rejection note"
                />
                <button className="btn btn-danger btn-ripple btn-block" type="submit">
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
            <div className="card card-pad hover-lift">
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
