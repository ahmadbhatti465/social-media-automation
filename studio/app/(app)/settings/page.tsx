import Link from "next/link";

import { saveSettingsAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { tMany } from "@/lib/tenant";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { Shield, Lock, CreditCard, Globe, ChevronRight } from "../components/icons";

export const dynamic = "force-dynamic";

const PLATFORMS = ["instagram", "facebook", "tiktok", "youtube", "linkedin", "x", "gbp", "pinterest", "threads"];

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;

  const accounts = await tMany<{ platform: string; handle: string; status: string }>(
    client.id,
    `SELECT platform, handle, status FROM social_accounts WHERE client_id = $1`,
    [client.id],
  );
  const connected = new Map(accounts.map((a) => [a.platform, a]));

  const mock = process.env.MOCK_MODE !== "false";
  const brand = client.brand_json || {};

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Settings</h1>
          <p>Brand voice, posting targets, and what is connected.</p>
          {can(user.role, "manage_members") ? <p className="tiny"><Link href="/settings/members">Team</Link> · <Link href="/settings/access">API keys &amp; audit log</Link> · <Link href="/settings/webhooks">Webhooks</Link> · <Link href="/settings/data">Data &amp; privacy</Link>{can(user.role, "manage_billing") ? <> · <Link href="/settings/billing">Billing &amp; usage</Link></> : null}</p> : null}
        </div>
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="card card-pad hover-lift reveal delay-150">
          <form action={saveSettingsAction}>
            <input type="hidden" name="client_id" value={client.id} />

            <div className="field">
              <label className="label" htmlFor="name">
                Agent name
              </label>
              <input id="name" name="name" className="input" defaultValue={client.name} />
            </div>

            <div className="row">
              <div className="field">
                <label className="label" htmlFor="brokerage">
                  Brokerage
                </label>
                <input
                  id="brokerage"
                  name="brokerage"
                  className="input"
                  defaultValue={client.brokerage}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="license_no">
                  License number
                </label>
                <input
                  id="license_no"
                  name="license_no"
                  className="input"
                  defaultValue={client.license_no}
                />
              </div>
            </div>

            <div className="row">
              <div className="field">
                <label className="label" htmlFor="city">
                  Market city
                </label>
                <input
                  id="city"
                  name="city"
                  className="input"
                  defaultValue={brand.city || ""}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="price_range">
                  Price band
                </label>
                <input
                  id="price_range"
                  name="price_range"
                  className="input"
                  defaultValue={client.price_range}
                />
              </div>
            </div>

            <div className="field">
              <label className="label" htmlFor="offer">
                Offer
              </label>
              <input id="offer" name="offer" className="input" defaultValue={client.offer} />
            </div>

            <div className="field">
              <label className="label" htmlFor="voice">
                Brand voice
              </label>
              <textarea
                id="voice"
                name="voice"
                className="textarea"
                rows={3}
                defaultValue={brand.voice || ""}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="neighborhoods">
                Neighborhoods (comma separated)
              </label>
              <input
                id="neighborhoods"
                name="neighborhoods"
                className="input"
                defaultValue={(brand.neighborhoods || []).join(", ")}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="pillars">
                Content pillars
              </label>
              <input
                id="pillars"
                name="pillars"
                className="input"
                defaultValue={(brand.pillars || []).join(", ")}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="monthly_cost_cap_usd">
                Monthly API cost cap (USD)
              </label>
              <div style={{ position: "relative" }}>
                <CreditCard size={16} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--faint)" }} />
                <input
                  id="monthly_cost_cap_usd"
                  name="monthly_cost_cap_usd"
                  type="number"
                  className="input"
                  defaultValue={client.monthly_cost_cap_usd}
                  style={{ paddingLeft: 38 }}
                />
              </div>
            </div>

            <input type="hidden" name="timezone" value={client.timezone} />
            <button className="btn btn-primary btn-ripple btn-block" type="submit">
              <Lock size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
              Save settings
            </button>
          </form>
        </div>

        <div className="stack reveal delay-225">
          <div className="card card-pad hover-lift">
            <div className="spread" style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Shield size={16} />
                <b className="small">Integration mode</b>
              </div>
              <span className={`badge ${mock ? "badge-warn" : "badge-ok"}`}>
                {mock ? "mock" : "live"}
              </span>
            </div>
            <p className="small muted" style={{ marginTop: 0 }}>
              Mock mode produces deterministic output with no external API calls. Set
              <span className="mono"> MOCK_MODE=false </span>
              and add keys to go live.
            </p>
            <div className="stack small" style={{ marginTop: 12 }}>
              <Status label="LLM" value={Boolean(process.env.OPENAI_API_KEY)} />
              <Status label="Voice (Vapi)" value={Boolean(process.env.VAPI_API_KEY)} />
              <Status label="SMS (Twilio)" value={Boolean(process.env.TWILIO_ACCOUNT_SID)} />
              <Status label="Publishing (Postiz)" value={Boolean(process.env.POSTIZ_API_KEY)} />
              <Status label="Email (Resend)" value={Boolean(process.env.RESEND_API_KEY)} />
            </div>
          </div>

          <div className="card card-pad hover-lift">
            <div className="label" style={{ marginBottom: 10 }}>
              Platforms
            </div>
            <div className="stack small">
              {PLATFORMS.map((p) => {
                const acct = connected.get(p);
                return (
                  <div className="spread" key={p} style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
                    <span style={{ textTransform: "capitalize" }}>{p}</span>
                    <span
                      className={`badge ${
                        acct?.status === "connected" ? "badge-ok" : "badge-warn"
                      }`}
                    >
                      {acct?.status || "not configured"}
                    </span>
                    <Link href={`/settings?connect=${p}`} className="btn btn-icon btn-ghost" aria-label={`Connect ${p}`}>
                      <ChevronRight size={12} />
                    </Link>
                  </div>
                );
              })}
            </div>
            <hr className="hr" />
            <p className="tiny faint" style={{ margin: 0 }}>
              Business accounts are connected once through Postiz. Publishing is
              blocked until at least one account is connected.
            </p>
          </div>

          <div className="card card-pad hover-lift">
            <div className="label" style={{ marginBottom: 6 }}>
              Compliance
            </div>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <Shield size={16} style={{ flex: "0 0 auto", marginTop: 2 }} />
              <p className="small muted" style={{ margin: 0 }}>
                Fair Housing rules, Equal Housing notice, brokerage and license are
                enforced on every asset. The gate cannot be turned off from the UI.
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Status({ label, value }: { label: string; value: boolean }) {
  return (
    <div className="spread" style={{ padding: "4px 0" }}>
      <span className="muted">{label}</span>
      <span className={`badge ${value ? "badge-ok" : ""}`}>
        {value ? "configured" : "missing key"}
      </span>
    </div>
  );
}
