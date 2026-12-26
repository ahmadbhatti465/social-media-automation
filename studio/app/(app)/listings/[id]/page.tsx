import Link from "next/link";
import { notFound } from "next/navigation";

import { generateKitAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { packFor } from "@/lib/industries";
import { area, fmtDate, money, titleCase } from "@/lib/format";
import { getListing, getListingKit, resolveClient } from "@/lib/queries";
import { Icon, ImagePlus } from "../../components/icons";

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
  if (!packFor(client.industry).hasListings) notFound();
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
          <Link className="back-link" href="/listings">
            <Icon name="arrow-left" size={14} />
            Listings
          </Link>
          <h1>{listing.address}</h1>
          <p className="meta">
            <span className="badge">{listing.city}</span>
            <span className="badge">{money(listing.price, { country: client.country, currency: listing.currency })}</span>
            <span className="badge">{listing.beds} bd · {listing.baths} ba</span>
            {Number(listing.sqft) ? <span className="badge">{area(listing.sqft, listing.area_unit, client)}</span> : null}
            {/* A calendar day, not a moment: the customer's time zone would show the day before. */}
            <span className="badge">listed {fmtDate(listing.list_date, { country: client.country })}</span>
          </p>
        </div>
        <div className="actions">
          <form action={generateKitAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <input type="hidden" name="id" value={listing.id} />
            <button className="btn btn-primary" type="submit">
              <Icon name="sparkles" />
              {kit ? "Regenerate kit" : "Generate kit"}
            </button>
          </form>
        </div>
      </div>

      <div className="deck reveal">
        <div className="stack">
          <div className="card"><div className="cover cover-lg">
            {kit?.video_urls?.[0] ? (
              <video src={kit.video_urls[0]} controls playsInline />
            ) : listing.photos?.[0]?.key ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/media/${listing.photos[0].key}`} alt="" />
            ) : (
              <div className="media-placeholder">
                <ImagePlus size={28} />
                <span>No photos yet. The kit needs at least three.</span>
              </div>
            )}
          </div></div>

          {listing.photos?.length ? (
            <div className="card card-pad">
              <div className="label card-label">
                Photos ({listing.photos.length})
              </div>
              <div className="media-grid">
                {listing.photos.slice(0, 12).map((p) => (
                  <div key={p.key} className="media media-square">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/media/${p.key}`} alt={p.alt || ""} />
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="stack">
          <div className="card card-pad">
            <div className="spread" style={{ marginBottom: 10 }}>
              <b className="small">Launch kit</b>
              <span className={`badge ${kit?.status === "ready" ? "badge-ok" : "badge-warn"}`}>
                {kit?.status || "not generated"}
              </span>
            </div>

            {kit ? (
              <div className="list">
                <Row label="Video" value={kit.video_urls?.length ? `${kit.video_urls.length} rendered` : "—"} />
                <Row label="Carousel" value={`${assets.carousel?.length || 0} slides`} />
                <Row label="Flyer" value={assets.flyer?.note || "HTML print"} />
                <Row label="Email" value={kit.email_html ? "ready" : "—"} />
                <Row label="Status" value={titleCase(kit.status)} />
                {kit.error ? <div className="notice notice-danger small" style={{ marginTop: 10 }}>{kit.error}</div> : null}
              </div>
            ) : (
              <p className="small muted">
                Generate the kit to render the video, carousel, flyer and email copy.
                It will appear in Approvals when compliance passes.
              </p>
            )}
          </div>

          {assets.gbp_post ? (
            <div className="card card-pad">
              <div className="label card-label">
                Google Business post
              </div>
              <p className="small prewrap">
                {assets.gbp_post}
              </p>
            </div>
          ) : null}

          {assets.marketplace ? (
            <div className="card card-pad">
              <div className="label card-label">
                Marketplace copy
              </div>
              <p className="small prewrap">
                {assets.marketplace}
              </p>
            </div>
          ) : null}

          {assets.hashtags?.length ? (
            <div className="card card-pad">
              <div className="label card-label">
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
    <div className="list-row small">
      <span className="muted">{label}</span>
      <span>{value}</span>
    </div>
  );
}
