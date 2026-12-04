import Link from "next/link";

import { requireUser } from "@/lib/auth";
import { fmtDate, money, titleCase } from "@/lib/format";
import { listListings, resolveClient } from "@/lib/queries";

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
            Enter an address and photos — the launch kit renders a vertical video,
            carousel, flyer and email in one pass.
          </p>
        </div>
        <div className="actions">
          <Link className="btn btn-primary btn-ripple" href="/listings/new">
            New listing
          </Link>
        </div>
      </div>

      {listings.length === 0 ? (
        <div className="card empty animate-in delay-150">
          <h3>No listings yet</h3>
          <p>
            Add a listing to generate its marketing kit. You only need the address,
            price and photos — MLS import comes later.
          </p>
          <Link className="btn btn-primary btn-ripple" href="/listings/new">
            Add the first listing
          </Link>
        </div>
      ) : (
        <div className="grid grid-2">
          {listings.map((listing) => (
            <article className="card reveal animate-in" key={listing.id} style={{ overflow: "hidden" }}>
              {listing.photos?.[0]?.key ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/media/${listing.photos[0].key}`}
                  alt=""
                  style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover" }}
                />
              ) : (
                <div
                  className="media-placeholder"
                  style={{ aspectRatio: "16 / 9", padding: 16 }}
                >
                  <span>{listing.address}</span>
                </div>
              )}

              <div className="card-pad stack">
                <div className="spread">
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16 }}>{listing.address}</h3>
                    <div className="tiny faint">
                      {listing.city || "—"} · listed {fmtDate(listing.list_date)}
                    </div>
                  </div>
                  <div className="right">
                    <b>{money(listing.price)}</b>
                    <div className="tiny faint">
                      {listing.beds} bd · {listing.baths} ba ·{" "}
                      {listing.sqft?.toLocaleString()} sqft
                    </div>
                  </div>
                </div>

                <div className="actions">
                  <span className={`badge ${listing.kit_status === "ready" ? "badge-ok" : ""}`}>
                    kit {listing.kit_status || "not generated"}
                  </span>
                  <span className="badge">{titleCase(listing.status)}</span>
                  <Link className="btn btn-sm" href={`/listings/${listing.id}`}>
                    Open
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
