import { many, one } from "./db";
import { tOne, tMany } from "./tenant";
import type {
  Appointment,
  Call,
  Client,
  ContentItem,
  CostEntry,
  Lead,
  LeadEvent,
  Listing,
  SessionUser,
  WeeklyReport,
} from "./types";

// `clients`/`users` are identity tables (no RLS): read them with the plain
// pool helpers. Every tenant-data table below is under RLS, so its reads go
// through tOne/tMany, which set app.client_id for the query.

export async function listClients(): Promise<Client[]> {
  return many<Client>(`SELECT * FROM clients ORDER BY created_at ASC`);
}

/** The whole workspace row, for background work that only has an id. */
export async function getWorkspace(clientId: string): Promise<Client> {
  const c = await one<Client>(`SELECT * FROM clients WHERE id = $1`, [clientId]);
  if (!c) throw new Error("workspace not found");
  return c;
}

export async function resolveClient(
  user: SessionUser,
  requestedId?: string | null,
): Promise<Client> {
  if (user.client_id) {
    // Workspace users are always pinned to their own tenant — never to a
    // caller-supplied id or the "first client" fallback.
    const c = await one<Client>(`SELECT * FROM clients WHERE id = $1`, [user.client_id]);
    if (c) return c;
    throw new Error("Your workspace no longer exists.");
  }
  // Only the platform operator (owner with no workspace) may pick or default.
  if (user.role !== "owner") throw new Error("No workspace is assigned to this account.");
  if (requestedId) {
    const c = await one<Client>(`SELECT * FROM clients WHERE id = $1`, [requestedId]);
    if (c) return c;
  }
  const first = await one<Client>(
    `SELECT * FROM clients WHERE status = 'active' ORDER BY created_at ASC LIMIT 1`,
  );
  if (!first) throw new Error("No client configured. Run the seed or create one.");
  return first;
}

export async function listContent(
  clientId: string,
  statuses?: string[] | null,
  limit = 100,
): Promise<ContentItem[]> {
  return tMany<ContentItem>(
    clientId,
    `SELECT ci.*, ma.storage_key AS media_key, ma.kind AS media_kind
       FROM content_items ci
       LEFT JOIN media_assets ma ON ma.id = ci.media_id
      WHERE ci.client_id = $1
        AND ($2::text[] IS NULL OR ci.status = ANY($2))
      ORDER BY
        CASE ci.status
          WHEN 'pending_approval' THEN 0
          WHEN 'draft' THEN 1
          WHEN 'approved' THEN 2
          WHEN 'scheduled' THEN 3
          ELSE 4
        END,
        ci.scheduled_at NULLS LAST,
        ci.created_at DESC
      LIMIT $3`,
    [clientId, statuses ?? null, limit],
  );
}

export async function getContent(
  id: string,
  clientId: string,
): Promise<ContentItem | null> {
  // clientId is required: a content item is always fetched inside a known tenant.
  return tOne<ContentItem>(
    clientId,
    `SELECT ci.*, ma.storage_key AS media_key, ma.kind AS media_kind
       FROM content_items ci
       LEFT JOIN media_assets ma ON ma.id = ci.media_id
      WHERE ci.id = $1 AND ci.client_id = $2`,
    [id, clientId],
  );
}

export async function pendingApprovalCount(clientId: string): Promise<number> {
  const row = await tOne<{ n: number }>(
    clientId,
    `SELECT count(*)::int AS n FROM content_items WHERE client_id = $1 AND status = 'pending_approval'`,
    [clientId],
  );
  return row?.n ?? 0;
}

export async function listLeads(
  clientId: string,
  opts: { status?: string | null; limit?: number } = {},
): Promise<Lead[]> {
  return tMany<Lead>(
    clientId,
    `SELECT * FROM leads
      WHERE client_id = $1 AND ($2::text IS NULL OR status = $2)
      ORDER BY score DESC, created_at DESC
      LIMIT $3`,
    [clientId, opts.status ?? null, opts.limit ?? 100],
  );
}

export async function getLead(id: string, clientId: string): Promise<Lead | null> {
  // clientId is required so a lead can never be read across tenants (IDOR).
  return tOne<Lead>(clientId, `SELECT * FROM leads WHERE id = $1 AND client_id = $2`, [id, clientId]);
}

export async function listLeadEvents(leadId: string, clientId: string): Promise<LeadEvent[]> {
  // lead_events has no client_id of its own; scope through the owning lead.
  return tMany<LeadEvent>(
    clientId,
    `SELECT e.* FROM lead_events e
       JOIN leads l ON l.id = e.lead_id
      WHERE e.lead_id = $1 AND l.client_id = $2
      ORDER BY e.at DESC LIMIT 50`,
    [leadId, clientId],
  );
}

export async function listCalls(clientId: string, limit = 50): Promise<Call[]> {
  return tMany<Call>(
    clientId,
    `SELECT c.*, l.contact_name, l.phone
       FROM calls c
       JOIN leads l ON l.id = c.lead_id
      WHERE l.client_id = $1
      ORDER BY c.created_at DESC
      LIMIT $2`,
    [clientId, limit],
  );
}

export async function listAppointments(clientId: string): Promise<Appointment[]> {
  return tMany<Appointment>(
    clientId,
    `SELECT a.*, l.contact_name
       FROM appointments a
       JOIN leads l ON l.id = a.lead_id
      WHERE l.client_id = $1
      ORDER BY a.slot_at ASC`,
    [clientId],
  );
}

export async function listListings(clientId: string): Promise<Listing[]> {
  return tMany<Listing>(
    clientId,
    `SELECT l.*, p.address, p.city, p.price, p.beds, p.baths, p.sqft, p.area_unit, p.currency, p.photos,
            k.status AS kit_status, k.id AS kit_id
       FROM listings l
       JOIN properties p ON p.id = l.property_id
       LEFT JOIN LATERAL (
         SELECT id, status FROM listing_kits
          WHERE listing_id = l.id ORDER BY created_at DESC LIMIT 1
       ) k ON true
      WHERE l.client_id = $1
      ORDER BY l.created_at DESC`,
    [clientId],
  );
}

export async function getListing(id: string, clientId: string): Promise<Listing | null> {
  return tOne<Listing>(
    clientId,
    `SELECT l.*, p.address, p.city, p.price, p.beds, p.baths, p.sqft, p.area_unit, p.currency, p.photos,
            k.status AS kit_status, k.id AS kit_id
       FROM listings l
       JOIN properties p ON p.id = l.property_id
       LEFT JOIN LATERAL (
         SELECT id, status FROM listing_kits
          WHERE listing_id = l.id ORDER BY created_at DESC LIMIT 1
       ) k ON true
      WHERE l.id = $1 AND l.client_id = $2`,
    [id, clientId],
  );
}

export async function getListingKit(listingId: string, clientId: string) {
  return tOne<{
    id: string;
    listing_id: string;
    status: string;
    video_urls: string[];
    carousel_url: string;
    flyer_url: string;
    email_html: string;
    assets: Record<string, unknown>;
    error: string;
    created_at: string;
  }>(
    clientId,
    // listing_kits has no client_id; scope through the owning listing.
    `SELECT k.* FROM listing_kits k
       JOIN listings l ON l.id = k.listing_id
      WHERE k.listing_id = $1 AND l.client_id = $2
      ORDER BY k.created_at DESC LIMIT 1`,
    [listingId, clientId],
  );
}

export async function weeklyReport(clientId: string): Promise<WeeklyReport> {
  const base = await tOne<Omit<WeeklyReport, "leads_by_source">>(
    clientId,
    `SELECT
       (SELECT count(*) FROM leads WHERE client_id = $1 AND created_at >= now() - interval '7 days')::int AS leads_total,
       (SELECT count(*) FROM appointments a JOIN leads l ON l.id = a.lead_id
         WHERE l.client_id = $1 AND a.created_at >= now() - interval '7 days'
           AND a.status IN ('booked','confirmed','showed','held'))::int AS appointments_booked,
       (SELECT count(*) FROM listings WHERE client_id = $1 AND created_at >= now() - interval '7 days')::int AS listings_launched,
       (SELECT count(*) FROM content_items WHERE client_id = $1 AND status = 'published'
         AND updated_at >= now() - interval '7 days')::int AS assets_published,
       (SELECT count(*) FROM calls c JOIN leads l ON l.id = c.lead_id
         WHERE l.client_id = $1 AND c.created_at >= now() - interval '7 days')::int AS calls_total,
       (SELECT count(*) FROM calls c JOIN leads l ON l.id = c.lead_id
         WHERE l.client_id = $1 AND c.outcome = 'booked' AND c.created_at >= now() - interval '7 days')::int AS calls_booked,
       (SELECT coalesce(sum(cost_usd), 0) FROM cost_ledger
         WHERE client_id = $1 AND created_at >= now() - interval '7 days')::float AS cost_usd,
       (SELECT count(*) FROM leads WHERE client_id = $1 AND created_at >= now() - interval '30 days')::int AS month_leads,
       (SELECT count(*) FROM appointments a JOIN leads l ON l.id = a.lead_id
         WHERE l.client_id = $1 AND a.created_at >= now() - interval '30 days')::int AS month_appointments,
       (SELECT count(*) FROM leads WHERE client_id = $1 AND status = 'won'
         AND updated_at >= now() - interval '30 days')::int AS month_won,
       (SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY EXTRACT(EPOCH FROM (last_contact_at - created_at))
        ) FROM leads
         WHERE client_id = $1 AND last_contact_at IS NOT NULL
           AND created_at >= now() - interval '7 days')::float AS median_first_contact_s`,
    [clientId],
  );

  const bySource = await tMany<{ source: string; count: number }>(
    clientId,
    `SELECT source, count(*)::int AS count
       FROM leads
      WHERE client_id = $1 AND created_at >= now() - interval '30 days'
      GROUP BY source ORDER BY count DESC`,
    [clientId],
  );

  return {
    leads_total: base?.leads_total ?? 0,
    appointments_booked: base?.appointments_booked ?? 0,
    listings_launched: base?.listings_launched ?? 0,
    assets_published: base?.assets_published ?? 0,
    calls_total: base?.calls_total ?? 0,
    calls_booked: base?.calls_booked ?? 0,
    cost_usd: base?.cost_usd ?? 0,
    month_leads: base?.month_leads ?? 0,
    month_appointments: base?.month_appointments ?? 0,
    month_won: base?.month_won ?? 0,
    median_first_contact_s: base?.median_first_contact_s ?? null,
    leads_by_source: bySource,
  };
}

export async function analytics(clientId: string) {
  const funnel = await tOne<{
    leads: number;
    qualified: number;
    contacted: number;
    booked: number;
    won: number;
    content_total: number;
    content_pending: number;
    content_published: number;
    cost_month: number;
  }>(
    clientId,
    `SELECT
       (SELECT count(*) FROM leads WHERE client_id = $1)::int AS leads,
       (SELECT count(*) FROM leads WHERE client_id = $1 AND status IN ('qualified','contacted','replied','booked','won'))::int AS qualified,
       (SELECT count(*) FROM leads WHERE client_id = $1 AND status IN ('contacted','replied','booked','won'))::int AS contacted,
       (SELECT count(*) FROM leads WHERE client_id = $1 AND status IN ('booked','won'))::int AS booked,
       (SELECT count(*) FROM leads WHERE client_id = $1 AND status = 'won')::int AS won,
       (SELECT count(*) FROM content_items WHERE client_id = $1)::int AS content_total,
       (SELECT count(*) FROM content_items WHERE client_id = $1 AND status = 'pending_approval')::int AS content_pending,
       (SELECT count(*) FROM content_items WHERE client_id = $1 AND status = 'published')::int AS content_published,
       (SELECT coalesce(sum(cost_usd), 0) FROM cost_ledger
         WHERE client_id = $1 AND created_at >= date_trunc('month', now()))::float AS cost_month`,
    [clientId],
  );

  const costs = await tMany<CostEntry>(
    clientId,
    `SELECT pipeline, provider, sum(units)::float AS units, sum(cost_usd)::float AS cost_usd
       FROM cost_ledger
      WHERE client_id = $1 AND created_at >= date_trunc('month', now())
      GROUP BY pipeline, provider
      ORDER BY cost_usd DESC`,
    [clientId],
  );

  return { funnel, costs };
}
