import Link from "next/link";
import { notFound } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { packFor } from "@/lib/industries";
import { area, fmtDate, money, titleCase } from "@/lib/format";
import { listListings, resolveClient } from "@/lib/queries";
import type { Client } from "@/lib/types";
import { ChevronRight, ImagePlus, Plus } from "../components/icons";
import { EmptyState } from "../components/empty-state";

export const dynamic = "force-dynamic";

export default async function ListingsPage() {
  const user = await requireUser();
  const client = await resolveClient(user);
  if (!packFor(client.industry).hasListings) notFound();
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
          <Link className="btn btn-primary" href="/listings/new">
            <Plus size={14} />
            New listing
          </Link>
        </div>
      </div>

      {listings.length === 0 ? (
        <EmptyState icon="listings" title="No listings yet" action={{ href: "/listings/new", label: "Add the first listing" }} className="animate-in delay-150">Add a listing to generate its marketing kit. You only need the address, price and photos.</EmptyState>
      ) : (
        <div className="grid grid-2 stagger">
          {listings.map((listing) => (
            <ListingCard key={listing.id} listing={listing} client={client} />
          ))}
        </div>
      )}
    </>
  );
}

function ListingCard({ listing, client }: { listing: any; client: Client }) {
  return (
    <article className="card media-card">
      <div className="cover">
        {listing.photos?.[0]?.key ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/media/${listing.photos[0].key}`} alt="" />
        ) : (
          <div className="media-placeholder">
            <ImagePlus size={24} />
            <span>No photos yet</span>
          </div>
        )}
        <div className="cover-tags">
          <span className="badge">{titleCase(listing.status)}</span>
          <span className={`badge ${listing.kit_status === "ready" ? "badge-ok" : ""}`}>
            Kit {listing.kit_status || "not generated"}
          </span>
        </div>
      </div>

      <div className="body">
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <h3 className="hook">{listing.address}</h3>
            <div className="small muted">
              {listing.city || "—"} · listed {fmtDate(listing.list_date, { country: client.country })}
            </div>
          </div>
          <b className="price">{money(listing.price, { country: client.country, currency: listing.currency })}</b>
        </div>
        <div className="foot">
          <span className="small muted">
            {listing.beds} bd · {listing.baths} ba{Number(listing.sqft) ? ` · ${area(listing.sqft, listing.area_unit, client)}` : ""}
          </span>
          <Link className="btn btn-sm" href={`/listings/${listing.id}`} aria-label={`Open ${listing.address}`}>
            Open
            <ChevronRight size={14} />
          </Link>
        </div>
      </div>
    </article>
  );
}
