import Link from "next/link";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { CALLS_ON_SERVER, phoneAccount } from "@/lib/comms/accounts";
import { connectPhoneAction, disconnectPhoneAction, saveAddressAction } from "@/lib/comms/actions";
import { countryStatus } from "@/lib/comms/countries";
import { CALL_LANGUAGES } from "@/lib/comms/messages";
import { languageName } from "@/lib/locale";
import { resolveClient } from "@/lib/queries";
import { can } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export default async function CommsPage() {
  const user = await requireUser();
  if (!can(user.role, "manage_connections")) redirect("/settings");
  const client = await resolveClient(user);
  const phone = await phoneAccount(client.id);
  return (
    <>
      <div className="page-head animate-in delay-75">
        <div><h1>Calls, texts and email</h1><p>How your business contacts people, and where it is allowed to.</p></div>
      </div>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="stack">
          <section className="card card-pad">
            <h3 style={{ marginBottom: 10 }}>Your phone number</h3>
            {phone ? (
              <>
                <p className="small">Connected: <b className="mono">{phone.number}</b>{phone.handoff ? <>. Callers who want a person go to <span className="mono">{phone.handoff}</span>.</> : ". Callers who want a person are told someone will ring back."}</p>
                <form action={disconnectPhoneAction}><button className="btn btn-danger" type="submit">Disconnect</button></form>
                <hr className="hr" />
                <p className="small muted">To change the number, the token or the hand-over number, fill this in again.</p>
              </>
            ) : <p className="small muted">Calls and texts come from your own Twilio number, so replies and opt-outs reach only you. Twilio bills you for the line.</p>}
            <form action={connectPhoneAction} style={{ marginTop: 16 }} autoComplete="off">
              <div className="field"><label className="label" htmlFor="number">Twilio number</label>
                <input id="number" name="number" className="input" type="tel" placeholder="+1 512 555 0142" defaultValue={phone?.number} required /></div>
              <div className="field"><label className="label" htmlFor="account_sid">Account SID</label>
                <input id="account_sid" name="account_sid" className="input" placeholder="AC…" defaultValue={phone?.accountSid} required /></div>
              <div className="field"><label className="label" htmlFor="auth_token">Auth Token</label>
                <input id="auth_token" name="auth_token" className="input" type="password" autoComplete="new-password" required />
                <p className="tiny faint">Stored encrypted and never shown again.</p></div>
              <div className="field"><label className="label" htmlFor="handoff">Phone of a real person (optional)</label>
                <input id="handoff" name="handoff" className="input" type="tel" defaultValue={phone?.handoff} />
                <p className="tiny faint">The AI passes the call here when someone asks for a person.</p></div>
              <button className="btn btn-primary" type="submit">{phone ? "Save changes" : "Connect number"}</button>
            </form>
          </section>
          <section className="card card-pad">
            <h3 style={{ marginBottom: 10 }}>Business address</h3>
            <p className="small muted">Shown at the bottom of every marketing email, next to the unsubscribe link. Emails to leads are not sent without it.</p>
            <form action={saveAddressAction} style={{ marginTop: 16 }}>
              <div className="field"><label className="label" htmlFor="postal_address">Postal address</label>
                <textarea id="postal_address" name="postal_address" className="textarea" rows={3} defaultValue={client.postal_address} required /></div>
              <button className="btn btn-primary" type="submit">Save address</button>
            </form>
          </section>
        </div>
        <section className="card card-pad">
          <h3 style={{ marginBottom: 10 }}>Where calls and texts work</h3>
          <div className="list small">
            {countryStatus().map((c) => (
              <div className="list-row" key={c.code}>
                <span style={{ flex: 1 }}>{c.name}<br /><span className="tiny faint">{c.hours}, their local time</span></span>
                <span className={`badge ${c.on ? "badge-ok" : ""}`}>{c.on ? "On" : "Off"}</span>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ marginTop: 14 }}>People in any other country cannot be called or texted yet. The country comes from the person&apos;s own number, not from yours.</p>
          <hr className="hr" />
          <ul className="small muted" style={{ paddingLeft: 18, lineHeight: 1.8 }}>
            <li>AI calls and texts need written consent, saved on the <Link href="/leads">lead</Link> with the words the person agreed to.</li>
            <li>Every AI call starts by saying it is an AI and that it is recorded.</li>
            <li>Anyone who says stop is never contacted again, even if you import them again.</li>
            <li>The caller speaks {Object.keys(CALL_LANGUAGES).map(languageName).join(", ")}. Yours is set to {languageName(client.content_language)}.</li>
            {CALLS_ON_SERVER ? null : <li>Calls are not set up on this server yet.</li>}
          </ul>
        </section>
      </div>
    </>
  );
}
