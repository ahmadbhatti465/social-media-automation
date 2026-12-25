import Link from "next/link";
import { notFound } from "next/navigation";

import {
  dncAction,
  outreachAction,
  scoreLeadAction,
  startCallAction,
} from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { fmtDateTime, relative, titleCase } from "@/lib/format";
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

  const [events, appointments] = await Promise.all([
    listLeadEvents(lead.id, client.id),
    listAppointments(client.id),
  ]);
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
              <button className="btn btn-primary" type="submit">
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
              <div className="list-row">
                <span className="muted">Consent</span>
                <span>{lead.consent_basis || "none on file"}</span>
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
                <button className="btn btn-block" type="submit" disabled={!lead.phone}>
                  <Icon name="message" />
                  Send SMS
                </button>
              </form>
              <form action={outreachAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="channel" value="email" />
                <button className="btn btn-block" type="submit" disabled={!lead.email}>
                  <Mail size={14} />
                  Send email
                </button>
              </form>
              <form action={dncAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="reason" value="marked in Studio" />
                <button className="btn btn-danger btn-block" type="submit">
                  Mark do-not-call
                </button>
              </form>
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
