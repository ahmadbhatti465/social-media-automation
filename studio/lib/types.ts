export type Role = "owner" | "admin" | "approver" | "editor" | "viewer" | "client";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  client_id: string | null;
  /** Set while a platform operator has a support session cookie. */
  support?: { active: boolean; workspace: string; expires_at: string };
}

export interface Client {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  status: "active" | "paused" | "churned";
  brand_json: BrandJson;
  icp_json: Record<string, unknown>;
  offer: string;
  price_range: string;
  brokerage: string;
  license_no: string;
  /** ISO 3166 country, ISO 4217 currency, BCP 47 language of the posts, and a key of lib/industries. */
  country: string;
  currency: string;
  content_language: string;
  industry: string;
  postal_address: string;
  monthly_cost_cap_usd: number;
  /** Run by an agency for a client who owns it. */
  managed: boolean;
  created_at: string;
}

export interface BrandJson {
  voice?: string;
  city?: string;
  neighborhoods?: string[];
  pillars?: string[];
  equal_housing?: boolean;
  post_times?: string[];
  [key: string]: unknown;
}

export type ContentStatus =
  | "idea"
  | "draft"
  | "pending_approval"
  | "approved"
  | "scheduled"
  | "published"
  | "rejected"
  | "failed";

export type ContentType =
  | "post"
  | "reel"
  | "video"
  | "carousel"
  | "story"
  | "email"
  | "gbp"
  | "flyer";

export interface ComplianceFlag {
  term: string;
  reason: string;
  suggestion: string;
}

export interface ComplianceResult {
  passed: boolean;
  flags: ComplianceFlag[];
  checked_at?: string;
  source?: "rules" | "llm" | "rules+llm";
  note?: string;
}

export interface ContentItem {
  id: string;
  client_id: string;
  type: ContentType;
  status: ContentStatus;
  pillar: string;
  hook: string;
  caption: string;
  script: string;
  media_prompt: string;
  bio_line: string;
  hashtags_jsonb: Record<string, string[]>;
  platform_targets: string[];
  media_id: string | null;
  scheduled_at: string | null;
  postiz_post_id: string;
  feedback: string;
  metrics_jsonb: Record<string, unknown>;
  compliance_jsonb: ComplianceResult;
  listing_id: string | null;
  created_at: string;
  updated_at: string;
  // joined
  media_key?: string | null;
  media_kind?: string | null;
}

export type LeadStatus =
  | "new"
  | "enriched"
  | "qualified"
  | "contacted"
  | "replied"
  | "booked"
  | "won"
  | "lost"
  | "dnc"
  | "nurture";

export interface Lead {
  id: string;
  client_id: string;
  source: string;
  business_name: string;
  contact_name: string;
  email: string;
  phone: string;
  website: string;
  city: string;
  address: string;
  score: number;
  score_reasons: string[];
  status: LeadStatus;
  owner_id: string | null;
  consent_basis: string;
  dnc_at: string | null;
  notes: string;
  last_contact_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeadEvent {
  id: string;
  lead_id: string;
  type: string;
  payload: Record<string, unknown>;
  at: string;
}

export interface Call {
  id: string;
  lead_id: string;
  provider_call_id: string;
  direction: "inbound" | "outbound";
  duration_s: number;
  outcome: string;
  recording_key: string;
  transcript_key: string;
  summary: string;
  cost_usd: number;
  created_at: string;
  contact_name?: string;
  phone?: string;
}

export interface Appointment {
  id: string;
  lead_id: string;
  type: string;
  slot_at: string;
  status: string;
  notes: string;
  contact_name?: string;
}

export interface Property {
  id: string;
  client_id: string;
  mls_id: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  price: number;
  beds: number;
  baths: number;
  /** The size, in area_unit. */
  sqft: number;
  area_unit: "sqft" | "sqm";
  currency: string;
  lot: string;
  year_built: number | null;
  photos: { key: string; alt?: string }[];
  created_at: string;
}

export interface Listing {
  id: string;
  client_id: string;
  property_id: string;
  list_date: string | null;
  status: "coming_soon" | "active" | "pending" | "sold" | "withdrawn";
  price_changes: unknown[];
  open_houses: unknown[];
  created_at: string;
  // joined
  address?: string;
  city?: string;
  price?: number;
  beds?: number;
  baths?: number;
  sqft?: number;
  area_unit?: "sqft" | "sqm";
  currency?: string;
  photos?: { key: string; alt?: string }[];
  kit_status?: string | null;
  kit_id?: string | null;
}

export interface MediaAsset {
  id: string;
  client_id: string;
  kind: "image" | "video" | "audio" | "doc";
  storage_key: string;
  provider: string;
  unit_cost: number;
  meta_json: Record<string, unknown>;
  created_at: string;
}

export interface CostEntry {
  pipeline: string;
  provider: string;
  units: number;
  cost_usd: number;
}

export interface WeeklyReport {
  leads_total: number;
  leads_by_source: { source: string; count: number }[];
  median_first_contact_s: number | null;
  appointments_booked: number;
  listings_launched: number;
  assets_published: number;
  calls_total: number;
  calls_booked: number;
  cost_usd: number;
  month_leads: number;
  month_appointments: number;
  month_won: number;
}
