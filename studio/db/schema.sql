-- ============================================================================
--  Real Estate AI Automation — application schema
--  Multi-tenant from day one. Everything hangs off clients.id.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS app;
SET search_path TO app, public;

-- ── shared updated_at trigger ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app.touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ── clients ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS clients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            text UNIQUE NOT NULL,
  name            text NOT NULL,
  timezone        text NOT NULL DEFAULT 'America/Chicago',
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','churned')),
  brand_json      jsonb NOT NULL DEFAULT '{}'::jsonb,   -- voice, colors, pillars, brokerage rules
  icp_json        jsonb NOT NULL DEFAULT '{}'::jsonb,   -- ideal client profile
  offer           text NOT NULL DEFAULT '',
  price_range     text NOT NULL DEFAULT '',
  brokerage       text NOT NULL DEFAULT '',
  license_no      text NOT NULL DEFAULT '',
  monthly_cost_cap_usd numeric(10,2) NOT NULL DEFAULT 400,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ── users + password auth ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      uuid REFERENCES clients(id) ON DELETE CASCADE,
  email          text NOT NULL UNIQUE,
  name           text NOT NULL DEFAULT '',
  role           text NOT NULL DEFAULT 'client' CHECK (role IN ('owner','client','viewer')),
  password_hash  text,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
-- Idempotent upgrade for databases created before password auth.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
CREATE INDEX IF NOT EXISTS users_client_idx ON users(client_id);
-- Email addresses are case-insensitive for sign-in and signup.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uniq ON users(lower(email));

CREATE TABLE IF NOT EXISTS login_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token       text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_tokens_token_idx ON login_tokens(token);

-- ── social accounts ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS social_accounts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id             uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  platform              text NOT NULL,
  handle                text NOT NULL DEFAULT '',
  postiz_integration_id text NOT NULL DEFAULT '',
  status                text NOT NULL DEFAULT 'disconnected'
                        CHECK (status IN ('connected','disconnected','error')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, platform)
);

-- ── listings ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS properties (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  mls_id      text NOT NULL DEFAULT '',
  address     text NOT NULL,
  city        text NOT NULL DEFAULT '',
  state       text NOT NULL DEFAULT '',
  zip         text NOT NULL DEFAULT '',
  price       numeric(12,2) NOT NULL DEFAULT 0,
  beds        int NOT NULL DEFAULT 0,
  baths       numeric(4,1) NOT NULL DEFAULT 0,
  sqft        int NOT NULL DEFAULT 0,
  lot         text NOT NULL DEFAULT '',
  year_built  int,
  photos      jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{key, alt}]
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS properties_client_idx ON properties(client_id);

CREATE TABLE IF NOT EXISTS listings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  property_id   uuid NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  list_date     date,
  status        text NOT NULL DEFAULT 'active'
                CHECK (status IN ('coming_soon','active','pending','sold','withdrawn')),
  price_changes jsonb NOT NULL DEFAULT '[]'::jsonb,
  open_houses   jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listings_client_idx ON listings(client_id);

CREATE TABLE IF NOT EXISTS listing_kits (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id   uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued','rendering','ready','failed')),
  video_urls   jsonb NOT NULL DEFAULT '[]'::jsonb,
  carousel_url text NOT NULL DEFAULT '',
  flyer_url    text NOT NULL DEFAULT '',
  email_html   text NOT NULL DEFAULT '',
  assets       jsonb NOT NULL DEFAULT '{}'::jsonb,
  error        text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listing_kits_listing_idx ON listing_kits(listing_id);

-- ── media ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS media_assets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('image','video','audio','doc')),
  storage_key text NOT NULL,
  provider    text NOT NULL DEFAULT 'local',
  unit_cost   numeric(10,4) NOT NULL DEFAULT 0,
  meta_json   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_assets_client_idx ON media_assets(client_id);

-- ── content ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS content_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id         uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  type              text NOT NULL DEFAULT 'post'
                    CHECK (type IN ('post','reel','video','carousel','story','email','gbp','flyer')),
  status            text NOT NULL DEFAULT 'idea'
                    CHECK (status IN ('idea','draft','pending_approval','approved','scheduled','published','rejected','failed')),
  pillar            text NOT NULL DEFAULT '',
  hook              text NOT NULL DEFAULT '',
  caption           text NOT NULL DEFAULT '',
  script            text NOT NULL DEFAULT '',
  media_prompt      text NOT NULL DEFAULT '',
  bio_line          text NOT NULL DEFAULT '',
  hashtags_jsonb    jsonb NOT NULL DEFAULT '{}'::jsonb,
  platform_targets  text[] NOT NULL DEFAULT '{}',
  media_id          uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  scheduled_at      timestamptz,
  postiz_post_id    text NOT NULL DEFAULT '',
  feedback          text NOT NULL DEFAULT '',
  metrics_jsonb     jsonb NOT NULL DEFAULT '{}'::jsonb,
  compliance_jsonb  jsonb NOT NULL DEFAULT '{}'::jsonb,
  listing_id        uuid REFERENCES listings(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_client_status_idx ON content_items(client_id, status);
CREATE INDEX IF NOT EXISTS content_scheduled_idx ON content_items(scheduled_at);
DROP TRIGGER IF EXISTS content_touch ON content_items;
CREATE TRIGGER content_touch BEFORE UPDATE ON content_items
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE IF NOT EXISTS approvals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id  uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  decision    text NOT NULL CHECK (decision IN ('approved','rejected','edited')),
  note        text NOT NULL DEFAULT '',
  decided_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approvals_content_idx ON approvals(content_id);

-- ── leads ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS leads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  source          text NOT NULL DEFAULT 'manual',
  business_name   text NOT NULL DEFAULT '',
  contact_name    text NOT NULL DEFAULT '',
  email           text NOT NULL DEFAULT '',
  phone           text NOT NULL DEFAULT '',
  website         text NOT NULL DEFAULT '',
  city            text NOT NULL DEFAULT '',
  address         text NOT NULL DEFAULT '',
  score           int NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  score_reasons   jsonb NOT NULL DEFAULT '[]'::jsonb,
  status          text NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new','enriched','qualified','contacted','replied','booked','won','lost','dnc','nurture')),
  owner_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  consent_basis   text NOT NULL DEFAULT '',
  dnc_at          timestamptz,
  notes           text NOT NULL DEFAULT '',
  last_contact_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leads_client_status_idx ON leads(client_id, status);
CREATE INDEX IF NOT EXISTS leads_score_idx ON leads(score DESC);
CREATE UNIQUE INDEX IF NOT EXISTS leads_email_uniq ON leads(client_id, lower(email)) WHERE email <> '';
CREATE UNIQUE INDEX IF NOT EXISTS leads_phone_uniq ON leads(client_id, phone) WHERE phone <> '';
DROP TRIGGER IF EXISTS leads_touch ON leads;
CREATE TRIGGER leads_touch BEFORE UPDATE ON leads
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE IF NOT EXISTS lead_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id    uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  type       text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lead_events_lead_idx ON lead_events(lead_id, at DESC);

CREATE TABLE IF NOT EXISTS conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  channel     text NOT NULL DEFAULT 'sms',
  messages    jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_lead_idx ON conversations(lead_id);

CREATE TABLE IF NOT EXISTS appointments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id           uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  type              text NOT NULL DEFAULT 'showing',
  slot_at           timestamptz NOT NULL,
  calendar_event_id text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'proposed'
                    CHECK (status IN ('proposed','booked','confirmed','showed','no_show','held','cancelled')),
  notes             text NOT NULL DEFAULT '',
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS appointments_slot_idx ON appointments(slot_at);

CREATE TABLE IF NOT EXISTS calls (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id          uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  provider_call_id text NOT NULL DEFAULT '',
  direction        text NOT NULL DEFAULT 'outbound' CHECK (direction IN ('inbound','outbound')),
  duration_s       int NOT NULL DEFAULT 0,
  outcome          text NOT NULL DEFAULT '',
  recording_key    text NOT NULL DEFAULT '',
  transcript_key   text NOT NULL DEFAULT '',
  summary          text NOT NULL DEFAULT '',
  cost_usd         numeric(10,4) NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calls_lead_idx ON calls(lead_id);
CREATE INDEX IF NOT EXISTS calls_provider_idx ON calls(provider_call_id);

-- ── reactivation ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS database_contacts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id        uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name             text NOT NULL DEFAULT '',
  phone            text NOT NULL DEFAULT '',
  email            text NOT NULL DEFAULT '',
  last_transaction text NOT NULL DEFAULT '',
  consent_basis    text NOT NULL DEFAULT '',
  opt_out_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS database_contacts_client_idx ON database_contacts(client_id);

CREATE TABLE IF NOT EXISTS lead_magnets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  type         text NOT NULL DEFAULT 'home_value',
  page_slug    text UNIQUE NOT NULL,
  views        int NOT NULL DEFAULT 0,
  conversions  int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS farm_areas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name       text NOT NULL,
  zips       text[] NOT NULL DEFAULT '{}',
  polygon    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reviews (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  platform      text NOT NULL DEFAULT 'google',
  requested_at  timestamptz,
  posted_at     timestamptz,
  rating        int CHECK (rating BETWEEN 1 AND 5)
);

-- ── ops ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cost_ledger (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid REFERENCES clients(id) ON DELETE SET NULL,
  pipeline    text NOT NULL,
  provider    text NOT NULL DEFAULT '',
  units       numeric(12,4) NOT NULL DEFAULT 0,
  cost_usd    numeric(10,4) NOT NULL DEFAULT 0,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cost_ledger_client_idx ON cost_ledger(client_id, created_at DESC);
