import { mediaUrl } from "@/lib/storage";
import type { ContentItem } from "@/lib/types";
import { relative, titleCase, truncate } from "@/lib/format";

export function ApprovalCard({ item }: { item: ContentItem }) {
  const compliance = item.compliance_jsonb;
  const bad = compliance && compliance.flags?.length > 0;
  const src = item.media_key ? mediaUrl(item.media_key) : "";

  return (
    <article className="card animate-in" style={{ overflow: "hidden" }}>
      <div style={{ position: "relative" }}>
        {src && item.media_kind === "video" ? (
          <video
            src={src}
            muted
            playsInline
            loop
            controls
            style={{ width: "100%", aspectRatio: "4 / 5", objectFit: "cover" }}
          />
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt=""
            style={{ width: "100%", aspectRatio: "4 / 5", objectFit: "cover" }}
          />
        ) : (
          <div className="media-placeholder">
            <span>{item.hook}</span>
          </div>
        )}
        <div style={{ position: "absolute", top: 10, left: 10, display: "flex", gap: 6 }}>
          <span className="badge badge-accent">{titleCase(item.type)}</span>
          {bad ? (
            <span className="badge badge-danger">compliance</span>
          ) : compliance?.passed ? (
            <span className="badge badge-ok">cleared</span>
          ) : null}
        </div>
      </div>

      <div style={{ padding: 16 }} className="stack">
        <div>
          <div className="tiny faint" style={{ textTransform: "capitalize" }}>
            {item.pillar} · {relative(item.created_at)}
          </div>
          <h3 className="hook" style={{ fontSize: 16, margin: "4px 0 6px" }}>
            {truncate(item.hook, 90)}
          </h3>
          <p className="small muted" style={{ margin: 0 }}>
            {truncate(item.caption || "Copy not generated yet.", 140)}
          </p>
        </div>

        <div className="platforms">
          {item.platform_targets.map((p) => (
            <span className="platform" key={p}>
              {p}
            </span>
          ))}
        </div>

        <div className="actions">
          <a className="btn btn-sm btn-primary" href={`/approvals/${item.id}`}>
            Review
          </a>
        </div>
      </div>
    </article>
  );
}
