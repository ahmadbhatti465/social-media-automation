import Link from "next/link";

import { mediaUrl } from "@/lib/storage";
import type { ContentItem } from "@/lib/types";
import { relative, titleCase, truncate } from "@/lib/format";
import { ChevronRight, Play } from "./icons";

export function ApprovalCard({ item }: { item: ContentItem }) {
  const compliance = item.compliance_jsonb;
  const bad = compliance && compliance.flags?.length > 0;
  const src = item.media_key ? mediaUrl(item.media_key) : "";

  const statusVariant =
    compliance?.passed ? "badge-ok" : bad ? "badge-danger" : "badge-warn";
  const statusLabel = compliance?.passed ? "Cleared" : bad ? "Compliance" : "Not checked";

  return (
    <article className="card media-card">
      <div className="cover">
        {src && item.media_kind === "video" ? (
          <video src={src} muted playsInline loop />
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" />
        ) : (
          <div className="media-placeholder">
            <Play size={24} />
            <span>No media yet</span>
          </div>
        )}
        <div className="cover-tags">
          <span className="badge badge-accent">{titleCase(item.type)}</span>
          <span className={`badge ${statusVariant}`}>{statusLabel}</span>
        </div>
        <span className="badge cover-tag">{titleCase(item.pillar)}</span>
      </div>

      <div className="body">
        <div>
          <div className="tiny faint">{relative(item.created_at)}</div>
          <h3 className="hook">{truncate(item.hook, 90)}</h3>
          <p className="small muted">{truncate(item.caption || "Copy not generated yet.", 140)}</p>
        </div>

        <div className="foot">
          <div className="platforms">
            {item.platform_targets.map((p) => (
              <span className="platform" key={p}>
                {p}
              </span>
            ))}
          </div>
          <Link className="btn btn-sm" href={`/approvals/${item.id}`} aria-label={`Review: ${item.hook}`}>
            Review
            <ChevronRight size={14} />
          </Link>
        </div>
      </div>
    </article>
  );
}
