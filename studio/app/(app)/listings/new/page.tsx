import Link from "next/link";

import { createListingAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";

import { PhotoUploader } from "../../components/photo-uploader";

export const dynamic = "force-dynamic";

export default async function NewListingPage() {
  const user = await requireUser();
  const client = await resolveClient(user);

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="small muted" href="/listings">
            ← Listings
          </Link>
          <h1 style={{ marginTop: 6 }}>New listing</h1>
          <p>Enter the facts. The kit is generated from this, not from guesswork.</p>
        </div>
      </div>

      <form action={createListingAction} className="grid reveal" style={{ gridTemplateColumns: "1.3fr 1fr" }}>
        <input type="hidden" name="client_id" value={client.id} />

        <div className="stack">
          <div className="card card-pad">
            <div className="field">
              <label className="label" htmlFor="address">
                Street address *
              </label>
              <input
                id="address"
                name="address"
                className="input"
                placeholder="88 Maple Ridge Dr"
                required
              />
            </div>

            <div className="row-3">
              <div className="field">
                <label className="label" htmlFor="city">
                  City
                </label>
                <input id="city" name="city" className="input" defaultValue={client.brand_json?.city || ""} />
              </div>
              <div className="field">
                <label className="label" htmlFor="state">
                  State
                </label>
                <input id="state" name="state" className="input" placeholder="TX" />
              </div>
              <div className="field">
                <label className="label" htmlFor="zip">
                  ZIP
                </label>
                <input id="zip" name="zip" className="input" />
              </div>
            </div>

            <div className="row-3">
              <div className="field">
                <label className="label" htmlFor="price">
                  Price
                </label>
                <input id="price" name="price" type="number" className="input" placeholder="629000" />
              </div>
              <div className="field">
                <label className="label" htmlFor="mls_id">
                  MLS #
                </label>
                <input id="mls_id" name="mls_id" className="input" />
              </div>
              <div className="field">
                <label className="label" htmlFor="year_built">
                  Year built
                </label>
                <input id="year_built" name="year_built" type="number" className="input" />
              </div>
            </div>

            <div className="row-3">
              <div className="field">
                <label className="label" htmlFor="beds">
                  Beds
                </label>
                <input id="beds" name="beds" type="number" className="input" defaultValue={3} />
              </div>
              <div className="field">
                <label className="label" htmlFor="baths">
                  Baths
                </label>
                <input id="baths" name="baths" type="number" step="0.5" className="input" defaultValue={2} />
              </div>
              <div className="field">
                <label className="label" htmlFor="sqft">
                  Sqft
                </label>
                <input id="sqft" name="sqft" type="number" className="input" />
              </div>
            </div>
          </div>

          <div className="card card-pad">
            <div className="label" style={{ marginBottom: 8 }}>
              Photos
            </div>
            <PhotoUploader />
          </div>
        </div>

        <div className="stack">
          <div className="card card-pad">
            <h3 style={{ marginTop: 0, fontSize: 15 }}>What gets generated</h3>
            <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
              <li>30s vertical video (1080×1920, captions)</li>
              <li>Carousel from your first five photos</li>
              <li>Email blast with subject lines</li>
              <li>Google Business Profile post</li>
              <li>Marketplace copy</li>
              <li>Compliance gate before approval</li>
            </ul>
            <hr className="hr" />
            <button className="btn btn-primary btn-ripple btn-block" type="submit">
              Create &amp; generate kit
            </button>
            <p className="tiny faint" style={{ marginBottom: 0 }}>
              The kit lands in the approval queue. Nothing posts automatically.
            </p>
          </div>
        </div>
      </form>
    </>
  );
}
