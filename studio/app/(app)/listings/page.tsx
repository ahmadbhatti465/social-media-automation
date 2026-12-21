import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtDate, money, titleCase } from "@/lib/format";
import { listListings, resolveClient } from "@/lib/queries";
import { ImagePlus, MapPin, ChevronRight } from "../components/icons";
import { EmptyState } from "../components/empty-state";

export const dynamic = "force-dynamic";

export default async function ListingsPage() {
  const user = await requireUser();
  const client = await resolveClient(user);
  const listings = await listListings(client.id);

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Listings</h1>
          <p>
            Enter an address and photos. The launch kit renders a vertical video,
            carousel, flyer and email in one pass.
          </p>
        </div>
        <div className="actions">
          <Link className="btn btn-primary btn-ripple" href="/listings/new">
            <ImagePlus size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
            New listing
          </Link>
        </div>
      </div>

      {listings.length === 0 ? (
        <EmptyState icon="listings" title="No listings yet" action={{ href: "/listings/new", label: "Add the first listing" }} className="animate-in delay-150">Add a listing to generate its marketing kit. You only need the address, price and photos. MLS import comes later.</EmptyState>
      ) : (
        <div className="grid grid-2 stagger">
          {listings.map((listing) => (
            <ListingCard key={listing.id} listing={listing} />
          ))}
        </div>
      )}
    </>
  );
}

function ListingCard({ listing }: { listing: any }) {
  return (
    <article className="card hover-lift reveal animate-in" style={{ overflow: "hidden", display: "flex", flexDirection: "column" }}>
      {listing.photos?.[0]?.key ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/media/${listing.photos[0].key}`}
          alt=""
          style={{ width: "100%", height: 200, objectFit: "cover" }}
        />
      ) : (
        <div className="media-placeholder" style={{ aspectRatio: "16 / 9", height: 200, padding: 0 }}>
          <MapPin size={20} style={{ opacity: 0.5 }} />
          <span style={{ marginTop: 10, display: "block" }}>{listing.address}</span>
        </div>
      )}

      <div className="card-pad stack">
        <div className="spread" style={{ gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, letterSpacing: "-0.01em" }}>{listing.address}</h3>
            <div className="tiny faint" style={{ marginTop: 2 }}>
              <MapPin size={12} style={{ verticalAlign: -1, marginRight: 4, opacity: 0.7 }} />
              {listing.city || "—"} · listed {fmtDate(listing.list_date)}
            </div>
          </div>
          <div className="right">
            <b style={{ fontSize: 17, color: "var(--ink)" }}>{money(listing.price)}</b>
            <div className="tiny faint">
              {listing.beds} bd · {listing.baths} ba ·{" "}
              {listing.sqft?.toLocaleString()} sqft
            </div>
          </div>
        </div>

        <div className="actions" style={{ marginTop: 10, gap: 8 }}>
          <span className={`badge ${listing.kit_status === "ready" ? "badge-ok" : "badge-outline"}`}>
            kit {listing.kit_status || "not generated"}
          </span>
          <span className="badge">{titleCase(listing.status)}</span>
          <Link className="btn btn-sm btn-ghost" href={`/listings/${listing.id}`}>
            Open
            <ChevronRight size={12} style={{ verticalAlign: -1, marginLeft: 5 }} />
          </Link>
        </div>
      </div>
    </article>
  );
}
