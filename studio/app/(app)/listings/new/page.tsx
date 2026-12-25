import Link from "next/link";
import { notFound } from "next/navigation";

import { createListingAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { packFor } from "@/lib/industries";
import { areaUnitFor } from "@/lib/locale";
import { resolveClient } from "@/lib/queries";

import { PhotoUploader } from "../../components/photo-uploader";
import {
  Icon,
  Video,
  Image,
  Mail,
  MapPin,
  ShieldCheck,
  FileText,
} from "../../components/icons";

export const dynamic = "force-dynamic";

const OUTPUTS: { icon: React.ReactNode; label: string; note: string }[] = [
  { icon: <Video size={14} />, label: "30s vertical video", note: "1080×1920 with burned captions" },
  { icon: <Image size={14} />, label: "Carousel", note: "Built from your first five photos" },
  { icon: <Mail size={14} />, label: "Email blast", note: "Three subject lines included" },
  { icon: <MapPin size={14} />, label: "Google Business post", note: "1,500 characters with CTA" },
  { icon: <FileText size={14} />, label: "Marketplace copy", note: "Plain, local, no jargon" },
  { icon: <ShieldCheck size={14} />, label: "Compliance gate", note: "Runs before anything can be approved" },
];

export default async function NewListingPage() {
  const user = await requireUser();
  const client = await resolveClient(user);
  if (!packFor(client.industry).hasListings) notFound();

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="back-link" href="/listings">
            <Icon name="arrow-left" size={14} />
            Listings
          </Link>
          <h1>New listing</h1>
          <p>
            Enter the facts. The kit is generated from this, not from guesswork.
          </p>
        </div>
      </div>

      <div className="grid grid-main reveal delay-150">
        <div className="card">
          <div className="card-pad">
            <form action={createListingAction}>
              <input type="hidden" name="client_id" value={client.id} />

              <div className="field">
                <label className="label" htmlFor="address">
                  Street address <span className="danger-text" aria-hidden="true">*</span>
                </label>
                <input
                  id="address"
                  name="address"
                  className="input"
                  placeholder="88 Maple Ridge Dr"
                  required
                />
              </div>

              <div className="form-row">
                <div className="field">
                  <label className="label" htmlFor="city">
                    City
                  </label>
                  <input
                    id="city"
                    name="city"
                    className="input"
                    defaultValue={client.brand_json?.city || ""}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="state">
                    State / region
                  </label>
                  <input id="state" name="state" className="input" />
                </div>
                <div className="field">
                  <label className="label" htmlFor="zip">
                    Postal code
                  </label>
                  <input id="zip" name="zip" className="input" />
                </div>
              </div>

              <div className="form-row">
                <div className="field">
                  <label className="label" htmlFor="price">
                    Price
                  </label>
                  <div className="input-wrap">
                    <span className="affix wide">{client.currency}</span>
                    <input
                      id="price"
                      name="price"
                      type="number"
                      className="input"
                      placeholder="629000"
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="label" htmlFor="mls_id">
                    Listing reference
                  </label>
                  <input id="mls_id" name="mls_id" className="input" />
                </div>
              </div>

              <div className="form-row">
                <div className="field">
                  <label className="label" htmlFor="beds">
                    Beds
                  </label>
                  <input
                    id="beds"
                    name="beds"
                    type="number"
                    className="input"
                    defaultValue={3}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="baths">
                    Baths
                  </label>
                  <input
                    id="baths"
                    name="baths"
                    type="number"
                    step="0.5"
                    className="input"
                    defaultValue={2}
                  />
                </div>
                <div className="field">
                  <label className="label" htmlFor="sqft">
                    {areaUnitFor(client.country) === "sqm" ? "Square metres" : "Square feet"}
                  </label>
                  <input id="sqft" name="sqft" type="number" className="input" />
                </div>
              </div>

              <div className="field">
                <label className="label" htmlFor="photos">
                  Photos
                </label>
                <p className="tiny faint" style={{ margin: "0 0 8px" }}>
                  The first image becomes the cover. At least three recommended.
                </p>
                <PhotoUploader name="photos" />
              </div>

              <div style={{ marginTop: 4 }}>
                <button className="btn btn-primary btn-block btn-lg" type="submit">
                  <Icon name="sparkles" size={16} />
                  Create &amp; generate kit
                </button>
              </div>
              <p className="tiny faint" style={{ margin: "12px 0 0", textAlign: "center" }}>
                The kit lands in the approval queue. Nothing posts automatically.
              </p>
            </form>
          </div>
        </div>

        <div className="col">
          <section className="card">
            <div className="card-head">
              <h2>What gets generated</h2>
              <span className="badge badge-accent">One pass</span>
            </div>
            <div className="card-pad list">
              {OUTPUTS.map((output) => (
                <div key={output.label} className="list-row" style={{ justifyContent: "flex-start" }}>
                  <span className="icon-tile">{output.icon}</span>
                  <div className="list-main">
                    <b>{output.label}</b>
                    <span className="tiny faint">{output.note}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="card card-pad">
            <h3>Need a hand?</h3>
            <p className="small muted" style={{ marginTop: 6 }}>
              You can add photos now or return later. Regenerating the kit never
              changes the property facts you enter here.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
