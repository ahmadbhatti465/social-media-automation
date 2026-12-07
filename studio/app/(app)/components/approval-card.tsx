import { mediaUrl } from "@/lib/storage";
import type { ContentItem } from "@/lib/types";
import { relative, titleCase, truncate } from "@/lib/format";
import { ShieldCheck, AlertCircle, ChevronRight, Play } from "./icons";

export function ApprovalCard({ item }: { item: ContentItem }) {
  const compliance = item.compliance_jsonb;
  const bad = compliance && compliance.flags?.length > 0;
  const src = item.media_key ? mediaUrl(item.media_key) : "";

  const statusVariant =
    compliance?.passed ? "badge-ok" : bad ? "badge-danger" : "badge-warn";
  const statusLabel = compliance?.passed ? "cleared" : bad ? "compliance" : "not checked";

  return (
    <article className="card hover-lift reveal animate-in" style={{ overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ position: "relative", width: "100%", height: 200, overflow: "hidden" }}>
        {src && item.media_kind === "video" ? (
          <video
            src={src}
            muted
            playsInline
            loop
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt=""
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <div className="media-placeholder" style={{ height: "100%", padding: 0 }}>
            <Play size={24} style={{ opacity: 0.45, marginBottom: 10, display: "block" }} />
            <span>{item.hook}</span>
          </div>
        )}
        <div style={{ position: "absolute", top: 10, left: 10, display: "flex", gap: 6 }}>
          <span className="badge badge-accent">{titleCase(item.type)}</span>
          <span className={`badge ${statusVariant}`}>{statusLabel}</span>
        </div>
        <div style={{ position: "absolute", right: 12, bottom: 12, display: "flex", alignItems: "center", gap: 6, background: "rgba(0,0,0,0.35)", padding: "6px 10px", borderRadius: 999, color: "#fff" }}>
          <ShieldCheck size={14} style={{ verticalAlign: -1 }} />
          <span className="tiny" style={{ fontWeight: 800 }}>{titleCase(item.pillar)}</span>
        </div>
      </div>

      <div style={{ padding: 16, flex: 1 }} className="stack">
        <div>
          <div className="tiny faint" style={{ textTransform: "capitalize", fontWeight: 600 }}>
            {relative(item.created_at)}
          </div>
          <h3 className="hook" style={{ fontSize: 15, margin: "4px 0 6px" }}>
            {truncate(item.hook, 90)}
          </h3>
          <p className="small muted" style={{ margin: 0 }}>
            {truncate(item.caption || "Copy not generated yet.", 140)}
          </p>
        </div>

        <div className="platforms" style={{ marginTop: 8 }}>
          {item.platform_targets.map((p) => (
            <span className="platform" key={p}>
              {p}
            </span>
          ))}
        </div>

        <div className="actions" style={{ marginTop: 12 }}>
          <a className="btn btn-sm btn-primary" href={`/approvals/${item.id}`}>
            Review
            <ChevronRight size={12} style={{ verticalAlign: -1, marginLeft: 5 }} />
          </a>
        </div>
      </div>
    </article>
  );
}
