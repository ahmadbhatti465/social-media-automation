import Link from "next/link";
import { notFound } from "next/navigation";

import { generateKitAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { fmtDate, money, titleCase } from "@/lib/format";
import { getListing, getListingKit, resolveClient } from "@/lib/queries";
import { ImagePlus, ChevronRight, Play } from "../../components/icons";

export const dynamic = "force-dynamic";

export default async function ListingDetailPage({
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
  const listing = await getListing(id, client.id);
  if (!listing || listing.client_id !== client.id) notFound();
  const kit = await getListingKit(id, client.id);

  const assets = (kit?.assets || {}) as {
    carousel?: string[];
    gbp_post?: string;
    marketplace?: string;
    hashtags?: string[];
    flyer?: { note?: string };
  };

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="small muted" href="/listings">
            ← Listings
          </Link>
          <h1 style={{ marginTop: 6 }}>{listing.address}</h1>
          <p style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="badge">{listing.city}</span>
            <span className="badge">{money(listing.price)}</span>
            <span className="badge">{listing.beds} bd · {listing.baths} ba</span>
            <span className="badge">{listing.sqft?.toLocaleString()} sqft</span>
            <span className="badge">listed {fmtDate(listing.list_date)}</span>
          </p>
        </div>
        <div className="actions">
          <form action={generateKitAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <input type="hidden" name="id" value={listing.id} />
            <button className="btn btn-primary btn-ripple" type="submit">
              <Play size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
              {kit ? "Regenerate kit" : "Generate kit"}
            </button>
          </form>
        </div>
      </div>

      <div className="deck reveal">
        <div className="stack">
          <div className="card" style={{ overflow: "hidden" }}>
            {kit?.video_urls?.[0] ? (
              <video src={kit.video_urls[0]} controls playsInline style={{ width: "100%", height: 320, objectFit: "cover" }} />
            ) : listing.photos?.[0]?.key ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/media/${listing.photos[0].key}`} alt="" style={{ width: "100%", height: 320, objectFit: "cover" }} />
            ) : (
              <div className="media-placeholder" style={{ height: 320, padding: 0 }}>
                <ImagePlus size={28} style={{ opacity: 0.45, marginBottom: 10, display: "block" }} />
                <span>No photos yet. The kit needs at least three.</span>
              </div>
            )}
          </div>

          {listing.photos?.length ? (
            <div className="card card-pad hover-lift">
              <div className="label" style={{ marginBottom: 8 }}>
                Photos ({listing.photos.length})
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                {listing.photos.slice(0, 12).map((p) => (
                  <div key={p.key} className="media media-square hover-lift" style={{ aspectRatio: "1 / 1" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/media/${p.key}`} alt={p.alt || ""} />
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="stack">
          <div className="card card-pad hover-lift">
            <div className="spread" style={{ marginBottom: 10 }}>
              <b className="small">Launch kit</b>
              <span className={`badge ${kit?.status === "ready" ? "badge-ok" : "badge-warn"}`}>
                {kit?.status || "not generated"}
              </span>
            </div>

            {kit ? (
              <div className="stack">
                <Row label="Video" value={kit.video_urls?.length ? `${kit.video_urls.length} rendered` : "—"} />
                <Row label="Carousel" value={`${assets.carousel?.length || 0} slides`} />
                <Row label="Flyer" value={assets.flyer?.note || "HTML print"} />
                <Row label="Email" value={kit.email_html ? "ready" : "—"} />
                <Row label="Status" value={titleCase(kit.status)} />
                {kit.error ? <div className="notice notice-danger small" style={{ marginTop: 10 }}>{kit.error}</div> : null}
              </div>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                Generate the kit to render the video, carousel, flyer and email copy.
                It will appear in Approvals when compliance passes.
              </p>
            )}
          </div>

          {assets.gbp_post ? (
            <div className="card card-pad hover-lift">
              <div className="label" style={{ marginBottom: 6 }}>
                Google Business post
              </div>
              <p className="small" style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                {assets.gbp_post}
              </p>
            </div>
          ) : null}

          {assets.marketplace ? (
            <div className="card card-pad hover-lift">
              <div className="label" style={{ marginBottom: 6 }}>
                Marketplace copy
              </div>
              <p className="small" style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                {assets.marketplace}
              </p>
            </div>
          ) : null}

          {assets.hashtags?.length ? (
            <div className="card card-pad hover-lift">
              <div className="label" style={{ marginBottom: 6 }}>
                Hashtags
              </div>
              <div className="platforms">
                {assets.hashtags.map((t) => (
                  <span className="platform" key={t}>
                    {t}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="spread small" style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
      <span className="muted">{label}</span>
      <span>{value}</span>
    </div>
  );
}
