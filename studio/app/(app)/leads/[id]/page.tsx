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
import { DollarSign, Phone, MapPin, Mail, ChevronRight, Play, Clock } from "../../components/icons";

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
          <Link className="small muted" href="/leads">
            ← Leads
          </Link>
          <h1 style={{ marginTop: 6 }}>{lead.contact_name || "Unnamed lead"}</h1>
          <p style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className={`badge ${lead.score >= 75 ? "badge-ok" : lead.score >= 50 ? "badge-warn" : "badge-danger"}`}>{lead.score}/100</span>
            {" · "}
            {titleCase(lead.source)} · {titleCase(lead.status)} · created{" "}
            {relative(lead.created_at)}
            {lead.dnc_at ? " · DO NOT CALL" : ""}
          </p>
        </div>
        <div className="actions">
          {lead.phone ? (
            <form action={startCallAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="id" value={lead.id} />
              <button className="btn btn-primary btn-ripple" type="submit">
                <Play size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
                Call now
              </button>
            </form>
          ) : null}
          <form action={scoreLeadAction}>
            <input type="hidden" name="client_id" value={client.id} />
            <input type="hidden" name="id" value={lead.id} />
            <button className="btn btn-ripple" type="submit">
              <Clock size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
              Re-score
            </button>
          </form>
        </div>
      </div>

      <div className="deck reveal">
        <div className="stack">
          <div className="card card-pad hover-lift">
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
              <p className="small muted" style={{ margin: 0 }}>
                Not scored yet.
              </p>
            )}
          </div>

          <div className="card card-pad hover-lift">
            <div className="label" style={{ marginBottom: 6 }}>
              Contact
            </div>
            <div className="stack small">
              {lead.phone ? (
                <div className="spread">
                  <span className="muted">Phone</span>
                  <span className="mono">{lead.phone}</span>
                </div>
              ) : null}
              {lead.email ? (
                <div className="spread">
                  <span className="muted">Email</span>
                  <span>{lead.email}</span>
                </div>
              ) : null}
              <div className="spread">
                <span className="muted">City</span>
                <span>{lead.city || "—"}</span>
              </div>
              <div className="spread">
                <span className="muted">Consent</span>
                <span>{lead.consent_basis || "none on file"}</span>
              </div>
              <div className="spread">
                <span className="muted">Last contact</span>
                <span>{lead.last_contact_at ? relative(lead.last_contact_at) : "never"}</span>
              </div>
            </div>
          </div>

          <div className="card card-pad hover-lift">
            <div className="label" style={{ marginBottom: 8 }}>
              Outreach
            </div>
            <div className="stack">
              <form action={outreachAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="channel" value="sms" />
                <button className="btn btn-ripple btn-block" type="submit" disabled={!lead.phone}>
                  <Mail size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
                  Send SMS
                </button>
              </form>
              <form action={outreachAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="channel" value="email" />
                <button className="btn btn-ripple btn-block" type="submit" disabled={!lead.email}>
                  <Mail size={14} style={{ verticalAlign: -1, marginRight: 6 }} />
                  Send email
                </button>
              </form>
              <form action={dncAction}>
                <input type="hidden" name="client_id" value={client.id} />
                <input type="hidden" name="id" value={lead.id} />
                <input type="hidden" name="reason" value="marked in Studio" />
                <button className="btn btn-danger btn-ripple btn-block" type="submit">
                  Mark do-not-call
                </button>
              </form>
            </div>
          </div>
        </div>

        <div className="stack">
          {lead.notes ? (
            <div className="card card-pad hover-lift">
              <div className="label" style={{ marginBottom: 6 }}>
                Notes
              </div>
              <p className="small" style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                {lead.notes}
              </p>
            </div>
          ) : null}

          {mine.length ? (
            <div className="card card-pad hover-lift">
              <div className="label" style={{ marginBottom: 10 }}>
                Appointments
              </div>
              <div className="stack">
                {mine.map((a) => (
                  <div key={a.id} className="spread small" style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
                    <span>{titleCase(a.type)}</span>
                    <span>
                      {fmtDateTime(a.slot_at)} · <b>{a.status}</b>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="card card-pad hover-lift">
            <div className="label" style={{ marginBottom: 12 }}>
              Timeline
            </div>
            <div className="timeline">
              {events.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No events yet.
                </p>
              ) : (
                events.map((e) => (
                  <div className="timeline-item" key={e.id}>
                    <span className="timeline-dot" />
                    <div className="timeline-body">
                      <b>{titleCase(e.type)}</b>
                      <p>{relative(e.at)}</p>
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
