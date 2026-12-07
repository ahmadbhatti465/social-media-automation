import Link from "next/link";

import { createListingAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { resolveClient } from "@/lib/queries";

import { PhotoUploader } from "../../components/photo-uploader";
import {
  Play,
  Video,
  Image,
  Mail,
  MapPin,
  ShieldCheck,
  FileText,
  ChevronRight,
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

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="btn btn-ghost btn-sm" href="/listings">
            <ChevronRight size={12} style={{ transform: "rotate(180deg)", verticalAlign: -1 }} />
            Listings
          </Link>
          <h1>New listing</h1>
          <p>
            Enter the facts. The kit is generated from this, not from guesswork.
          </p>
        </div>
      </div>

      <div className="grid grid-2 reveal delay-150" style={{ alignItems: "start" }}>
        <div className="card hover-lift">
          <div className="card-pad">
            <form action={createListingAction}>
              <input type="hidden" name="client_id" value={client.id} />

              <div className="field">
                <label className="label" htmlFor="address">
                  Street address <span style={{ color: "var(--danger)" }}>*</span>
                </label>
                <input
                  id="address"
                  name="address"
                  className="input"
                  placeholder="88 Maple Ridge Dr"
                  required
                />
              </div>

              <div className="row">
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

              <div className="row">
                <div className="field">
                  <label className="label" htmlFor="price">
                    Price
                  </label>
                  <div style={{ position: "relative" }}>
                    <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--faint)" }}>US$</span>
                    <input
                      id="price"
                      name="price"
                      type="number"
                      className="input"
                      placeholder="629000"
                      style={{ paddingLeft: 30 }}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="label" htmlFor="mls_id">
                    MLS #
                  </label>
                  <input id="mls_id" name="mls_id" className="input" />
                </div>
              </div>

              <div className="row-3">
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
                    Square feet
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
                <button className="btn btn-primary btn-ripple btn-block btn-lg" type="submit">
                  <Play size={16} style={{ verticalAlign: -1, marginRight: 8 }} />
                  Create &amp; generate kit
                </button>
              </div>
              <p className="tiny faint" style={{ margin: "12px 0 0", textAlign: "center" }}>
                The kit lands in the approval queue. Nothing posts automatically.
              </p>
            </form>
          </div>
        </div>

        <div className="card hover-lift">
          <div className="card-pad">
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
              <Play size={18} style={{ color: "var(--accent-ink)", background: "var(--accent)", padding: 6, borderRadius: 8 }} />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, letterSpacing: "-0.01em" }}>What gets generated</h2>
              <span className="badge badge-accent">one pass</span>
            </div>
            <div className="stack" style={{ gap: 10 }}>
              {OUTPUTS.map((output) => (
                <div key={output.label} className="spread" style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--ok)" }}>
                    <ShieldCheck size={14} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <b style={{ color: "var(--ink)", fontWeight: 650 }}>{output.label}</b>
                    <span style={{ display: "block", color: "var(--faint)", fontSize: 11.5 }}>
                      {output.note}
                    </span>
                  </div>
                  <span className="tiny faint">auto</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card card-pad hover-lift" style={{ gridColumn: "1 / -1" }}>
          <div className="spread" style={{ marginBottom: 8 }}>
            <b className="small">Need a hand?</b>
            <Mail size={16} style={{ verticalAlign: -1 }} />
          </div>
          <p className="tiny faint" style={{ margin: 0, lineHeight: 1.6 }}>
            You can add photos now or return later. Regenerating the kit never
            changes the property facts you enter here.
          </p>
        </div>
      </div>
    </>
  );
}
