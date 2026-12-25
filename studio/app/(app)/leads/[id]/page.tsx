import Link from "next/link";
import { notFound } from "next/navigation";

import {
  dncAction,
  outreachAction,
  scoreLeadAction,
  startCallAction,
} from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { recordConsentAction } from "@/lib/comms/actions";
import { consentsOf, mayContact } from "@/lib/comms/gate";
import { fmtDate, fmtDateTime, relative, titleCase } from "@/lib/format";
import { cameFrom } from "@/lib/links";
import { getLead, listAppointments, listLeadEvents, resolveClient } from "@/lib/queries";
import { Icon, Mail, Phone } from "../../components/icons";

export const dynamic = "force-dynamic";

export default async function LeadDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const client = await resolveClient(user);
  const { id } = await params;
  const sp = await searchParams;
  const lead = await getLead(id, client.id);
  if (!lead || lead.client_id !== client.id) notFound();

  const [origin, events, appointments, consents, call, sms, email] = await Promise.all([
    cameFrom(client.id, lead.id),
    listLeadEvents(lead.id, client.id),
    listAppointments(client.id),
    consentsOf(client.id, lead.id),
    mayContact(client, lead, "call"),
    mayContact(client, lead, "sms"),
    mayContact(client, lead, "email"),
  ]);
  const blocked = [["Call", call], ["Text", sms], ["Email", email]].flatMap(([label, d]) => (typeof d === "object" && !d.ok ? [{ label: String(label), reason: d.reason }] : []));
  const mine = appointments.filter((a) => a.lead_id === lead.id);

  return (
    <>
      <div className="page-head animate-in delay-75">
        <div>
          <Link className="back-link" href="/leads">
            <Icon name="arrow-left" size={14} />
            Leads
          </Link>
          <h1>{lead.contact_name || "Unnamed lead"}</h1>
          <p className="meta">
            <span className={`badge ${lead.score >= 75 ? "badge-ok" : lead.score >= 50 ? "badge-warn" : "badge-danger"}`}>{lead.score}/100</span>
            {titleCase(lead.source)} · {titleCase(lead.status)} · created{" "}
            {relative(lead.created_at, client)}
            {lead.dnc_at ? <span className="badge badge-danger">Do not call</span> : null}
          </p>
        </div>
        <div className="actions">
          {lead.phone ? (
            <form action={startCallAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="id" value={lead.id} />
              <button className="btn btn-primary" type="submit" disabled={!call.ok}>
                <Phone />
                Call now
              </button>
            </form>
          ) : null}
          <form action={scoreLeadAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <input type="hidden" name="id" value={lead.id} />
            <button className="btn" type="submit">
              <Icon name="refresh" />
              Re-score
            </button>
          </form>
        </div>
      </div>

      <div className="deck reveal">
        <div className="stack">
          <div className="card card-pad">
            <div className="spread" style={{ marginBottom: 12 }}>
              <b className="small">Score</b>
              <span
                className={`badge ${lead.score >= 75 ? "badge-ok" : lead.score >= 50 ? "badge-warn" : "badge-danger"}`}
              >
                {lead.score}/100
              </span>
            </div>
            {lead.score_reasons?.length ? (
              <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
                {lead.score_reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : (
              <p className="small muted">
                Not scored yet.
              </p>
            )}
          </div>

          <div className="card card-pad">
            <div className="label card-label">
              Contact
            </div>
            <div className="list small">
              {lead.phone ? (
                <div className="list-row">
                  <span className="muted">Phone</span>
                  <span className="mono">{lead.phone}</span>
                </div>
              ) : null}
              {lead.email ? (
                <div className="list-row">
                  <span className="muted">Email</span>
                  <span>{lead.email}</span>
                </div>
              ) : null}
              <div className="list-row">
                <span className="muted">City</span>
                <span>{lead.city || "—"}</span>
              </div>
              {origin ? (
                <div className="list-row">
                  <span className="muted">Came from</span>
                  <span>{origin.goal_id ? <Link className="login-inline-link" href={`/command-center/${origin.goal_id}`}>{titleCase(origin.platform)} post: {origin.hook}</Link> : `Your ${titleCase(origin.platform)} profile`}</span>
                </div>
              ) : null}
              <div className="list-row">
                <span className="muted">Note on consent</span>
                <span>{lead.consent_basis || "—"}</span>
              </div>
              <div className="list-row">
                <span className="muted">Last contact</span>
                <span>{lead.last_contact_at ? relative(lead.last_contact_at, client) : "never"}</span>
              </div>
            </div>
          </div>

          <div className="card card-pad">
            <div className="label card-label">
              Outreach
            </div>
            <div className="stack">
              <form action={outreachAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="channel" value="sms" />
                <button className="btn btn-block" type="submit" disabled={!sms.ok}>
                  <Icon name="message" />
                  Send SMS
                </button>
              </form>
              <form action={outreachAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="channel" value="email" />
                <button className="btn btn-block" type="submit" disabled={!email.ok}>
                  <Mail size={14} />
                  Send email
                </button>
              </form>
              <form action={dncAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="reason" value="marked in Studio" />
                <button className="btn btn-danger btn-block" type="submit">
                  Mark do-not-contact
                </button>
              </form>
              {blocked.length ? (
                <ul className="tiny faint" style={{ margin: 0, paddingLeft: 16, lineHeight: 1.7 }}>
                  {blocked.map((b) => <li key={b.label}><b>{b.label}:</b> {b.reason}</li>)}
                </ul>
              ) : null}
            </div>
          </div>
        </div>

        <div className="stack">
          {lead.notes ? (
            <div className="card card-pad">
              <div className="label card-label">
                Notes
              </div>
              <p className="small prewrap">
                {lead.notes}
              </p>
            </div>
          ) : null}

          {mine.length ? (
            <div className="card card-pad">
              <div className="label card-label">
                Appointments
              </div>
              <div className="list">
                {mine.map((a) => (
                  <div key={a.id} className="list-row small">
                    <span>{titleCase(a.type)}</span>
                    <span>
                      {fmtDateTime(a.slot_at, client)} · <b>{a.status}</b>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="card card-pad">
            <div className="label card-label">
              Consent
            </div>
            {consents.length ? (
              <div className="list small">
                {consents.map((c, i) => (
                  <div className="list-row" key={i} style={{ alignItems: "flex-start" }}>
                    <span style={{ flex: 1 }}>
                      <b>{{ call: "Calls", sms: "Texts", email: "Email" }[c.channel]}</b>{c.covers_ai ? " (AI calls included)" : ""} · {c.how}{c.source ? ` · ${c.source}` : ""}
                      <br /><span className="tiny faint">“{c.wording}”</span>
                    </span>
                    <span className="tiny faint">{fmtDate(c.given_at, client)}</span>
                  </div>
                ))}
              </div>
            ) : <p className="small muted">Nothing recorded. AI calls and texts stay off until you add what this person agreed to.</p>}
            <details style={{ marginTop: 12 }}>
              <summary className="small">Add consent</summary>
              <form action={recordConsentAction} style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={lead.id} />
                <fieldset className="field" style={{ border: 0, padding: 0 }}>
                  <legend className="label">They agreed to</legend>
                  <label className="small"><input type="checkbox" name="channels" value="call" /> Phone calls</label>
                  <label className="small"><input type="checkbox" name="ai_calls" value="1" /> The words mention automated or AI calls</label>
                  <label className="small"><input type="checkbox" name="channels" value="sms" /> Text messages</label>
                  <label className="small"><input type="checkbox" name="channels" value="email" /> Email</label>
                </fieldset>
                <div className="form-row">
                  <div className="field"><label className="label" htmlFor="how">How</label>
                    <select id="how" name="how" className="select" defaultValue="written">
                      <option value="written">In writing or on a form</option>
                      <option value="verbal">Verbally</option>
                      <option value="enquiry">They contacted us</option>
                    </select></div>
                  <div className="field"><label className="label" htmlFor="at">When</label>
                    <input id="at" name="at" type="date" className="input" required /></div>
                </div>
                <div className="field"><label className="label" htmlFor="source">Where</label>
                  <input id="source" name="source" className="input" placeholder="Contact form on our website" maxLength={300} /></div>
                <div className="field"><label className="label" htmlFor="wording">The exact words they agreed to</label>
                  <textarea id="wording" name="wording" className="textarea" rows={3} minLength={10} required /></div>
                <button className="btn" type="submit">Save consent</button>
              </form>
            </details>
          </div>

          <div className="card card-pad">
            <div className="label card-label">
              Timeline
            </div>
            <div className="timeline">
              {events.length === 0 ? (
                <p className="small muted">
                  No events yet.
                </p>
              ) : (
                events.map((e) => (
                  <div className="timeline-item" key={e.id}>
                    <div className="timeline-body">
                      <b>{titleCase(e.type)}</b>
                      <p>{relative(e.at, client)}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
