import Link from "next/link";

import { saveSettingsAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { phoneAccount } from "@/lib/comms/accounts";
import { tMany } from "@/lib/tenant";
import { INDUSTRIES, packFor } from "@/lib/industries";
import { COUNTRIES, CURRENCIES, LANGUAGES } from "@/lib/locale";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";
import { CreditCard, Icon, Shield } from "../components/icons";

export const dynamic = "force-dynamic";

const PLATFORM_NAMES: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", threads: "Threads", gbp: "Google Business" };
const PLATFORMS = Object.keys(PLATFORM_NAMES);

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const sp = await searchParams;

  const accounts = await tMany<{ platform: string; handle: string; status: string; problem: string }>(
    client.id,
    `SELECT platform, handle, status, problem FROM social_accounts WHERE client_id = $1`,
    [client.id],
  );
  const phone = await phoneAccount(client.id);
  const connected = new Map(accounts.map((a) => [a.platform, a]));

  const mock = process.env.MOCK_MODE !== "false";
  const brand = client.brand_json || {};
  const pack = packFor(client.industry);
  const zones = [...new Set([client.timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])].sort();

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <h1>Settings</h1>
          <p>Brand voice, posting targets, and what is connected.</p>
        </div>
      </div>

      {can(user.role, "manage_members") ? null : <p className="small"><Link className="login-inline-link" href="/settings/account">Your account and password</Link></p>}
      {can(user.role, "manage_members") ? (
        <nav className="tabs animate-in delay-75" aria-label="Settings">
          <span className="tab active" aria-current="page">General</span>
          <Link className="tab" href="/settings/account">Your account</Link>
          <Link className="tab" href="/settings/automation">Automation</Link>
          <Link className="tab" href="/settings/comms">Calls, texts &amp; email</Link>
          <Link className="tab" href="/settings/form">Enquiry page</Link>
          <Link className="tab" href="/settings/members">Team</Link>
          <Link className="tab" href="/settings/access">API keys &amp; audit log</Link>
          <Link className="tab" href="/settings/webhooks">Webhooks</Link>
          <Link className="tab" href="/settings/data">Data &amp; privacy</Link>
          {can(user.role, "manage_billing") ? <Link className="tab" href="/settings/billing">Billing &amp; usage</Link> : null}
        </nav>
      ) : null}

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="card card-pad reveal delay-150">
          <form action={saveSettingsAction}>
            <input type="hidden" name="client_id" value={client.id} />

            <div className="field">
              <label className="label" htmlFor="name">
                {pack.labels.name}
              </label>
              <input id="name" name="name" className="input" defaultValue={client.name} />
            </div>

            <div className="form-row">
              <div className="field">
                <label className="label" htmlFor="country">
                  Country
                </label>
                <select id="country" name="country" className="select" defaultValue={client.country}>
                  {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label className="label" htmlFor="industry">
                  Line of business
                </label>
                <select id="industry" name="industry" className="select" defaultValue={client.industry}>
                  {INDUSTRIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label className="label" htmlFor="content_language">
                  Language of your posts
                </label>
                <select id="content_language" name="content_language" className="select" defaultValue={client.content_language}>
                  {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label className="label" htmlFor="currency">
                  Currency
                </label>
                <select id="currency" name="currency" className="select" defaultValue={client.currency}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            </div>
            <p className="tiny faint" style={{ marginTop: 0 }}>Country and line of business decide which advertising rules your posts are checked against.</p>

            <div className="form-row">
              <div className="field">
                <label className="label" htmlFor="brokerage">
                  {pack.labels.company}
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
                  {pack.labels.license}
                </label>
                <input
                  id="license_no"
                  name="license_no"
                  className="input"
                  defaultValue={client.license_no}
                />
              </div>
            </div>

            <div className="form-row">
              <div className="field">
                <label className="label" htmlFor="city">
                  {pack.labels.city}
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
                  {pack.labels.price}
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
                {pack.labels.areas} (comma separated)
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
              <div className="input-wrap">
                <CreditCard className="affix" size={16} />
                <input
                  id="monthly_cost_cap_usd"
                  name="monthly_cost_cap_usd"
                  type="number"
                  className="input"
                  defaultValue={client.monthly_cost_cap_usd}
                />
              </div>
            </div>

            <div className="field">
              <label className="label" htmlFor="timezone">
                Time zone
              </label>
              <select id="timezone" name="timezone" className="select" defaultValue={client.timezone}>
                {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
              </select>
              <p className="tiny faint">Posts, automation and booking slots follow this clock.</p>
            </div>
            <button className="btn btn-primary btn-block" type="submit">
              <Icon name="check" />
              Save settings
            </button>
          </form>
        </div>

        <div className="stack reveal delay-225">
          <div className="card card-pad">
            <div className="spread" style={{ marginBottom: 12 }}>
              <div className="card-title">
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
            <div className="list small" style={{ marginTop: 14 }}>
              <Status label="LLM" value={Boolean(process.env.ANTHROPIC_API_KEY)} />
              <Status label="Voice (Vapi)" value={Boolean(process.env.VAPI_API_KEY)} />
              <Status label="Your phone number" value={Boolean(phone)} />
              <Status label="Publishing (Postiz)" value={Boolean(process.env.POSTIZ_API_KEY)} />
              <Status label="Email (Resend)" value={Boolean(process.env.RESEND_API_KEY)} />
            </div>
          </div>

          <div className="card card-pad">
            <div className="label card-label">
              Platforms
            </div>
            <div className="list small">
              {PLATFORMS.map((p) => {
                const acct = connected.get(p);
                return (
                  <div className="list-row" key={p}>
                    <span style={{ flex: 1 }}>{PLATFORM_NAMES[p]}{acct?.status === "connected" && acct.handle ? <span className="tiny faint"> {acct.handle}</span> : null}{acct?.problem ? <span className="tiny danger-text"> {acct.problem}</span> : null}</span>
                    <span
                      className={`badge ${
                        acct?.status === "connected" ? "badge-ok" : ""
                      }`}
                    >
                      {acct?.status === "error" ? "needs attention" : acct?.status === "connected" ? "connected" : "not connected"}
                    </span>
                  </div>
                );
              })}
            </div>
            <hr className="hr" />
            <p className="tiny faint" style={{ margin: 0 }}>
              Your {APP_NAME} team connects these for you. You can also connect LinkedIn, X,
              Instagram and Facebook yourself in the <Link href="/command-center">Command Center</Link>.
              Nothing is published to an account that is not connected.
            </p>
          </div>

          <div className="card card-pad">
            <div className="label card-label">
              Compliance
            </div>
            <div className="notice-top" style={{ margin: 0 }}>
              <Shield size={16} />
              <p className="small muted">
                {pack.policy(client)} This check cannot be turned off.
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
    <div className="list-row">
      <span className="muted">{label}</span>
      <span className={`badge ${value ? "badge-ok" : ""}`}>
        {value ? "configured" : "missing key"}
      </span>
    </div>
  );
}
