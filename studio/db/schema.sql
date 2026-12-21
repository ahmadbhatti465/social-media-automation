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

-- ── competitor intelligence ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS competitors (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name           text NOT NULL,
  platform       text NOT NULL CHECK (platform IN ('instagram','youtube','tiktok','facebook','linkedin','x')),
  handle         text NOT NULL,
  followers      int NOT NULL DEFAULT 0,
  active         boolean NOT NULL DEFAULT true,
  last_synced_at timestamptz,
  last_error     text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, platform, handle)
);

CREATE TABLE IF NOT EXISTS competitor_posts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competitor_id  uuid NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  client_id      uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  external_id    text NOT NULL,
  url            text NOT NULL DEFAULT '',
  format         text NOT NULL DEFAULT 'post',
  caption        text NOT NULL DEFAULT '',
  posted_at      timestamptz,
  likes          int NOT NULL DEFAULT 0,
  comments       int NOT NULL DEFAULT 0,
  shares         int NOT NULL DEFAULT 0,
  views          int NOT NULL DEFAULT 0,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (competitor_id, external_id)
);
CREATE INDEX IF NOT EXISTS competitor_posts_client_idx ON competitor_posts(client_id, posted_at DESC);

CREATE TABLE IF NOT EXISTS competitor_reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  report_date  date NOT NULL,
  ranking      jsonb NOT NULL DEFAULT '[]'::jsonb,
  analysis     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, report_date)
);

-- ── goal-driven social GaaS ─────────────────────────────────────────────────
ALTER TABLE cost_ledger ADD COLUMN IF NOT EXISTS goal_id   uuid;
ALTER TABLE cost_ledger ADD COLUMN IF NOT EXISTS step_id   uuid;
ALTER TABLE cost_ledger ADD COLUMN IF NOT EXISTS tokens_in  int;
ALTER TABLE cost_ledger ADD COLUMN IF NOT EXISTS tokens_out int;

CREATE TABLE IF NOT EXISTS workspace_settings (
  client_id          uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  autopilot_mode     boolean NOT NULL DEFAULT false,
  medium_auto        boolean NOT NULL DEFAULT false,   -- auto-execute MEDIUM tier actions
  auto_reply_enabled boolean NOT NULL DEFAULT false,
  boost_budget_cap   numeric(10,2) NOT NULL DEFAULT 0,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS campaign_goals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  objective      text NOT NULL,
  audience       text NOT NULL DEFAULT '',
  platforms      text[] NOT NULL DEFAULT '{}',
  starts_at      timestamptz NOT NULL DEFAULT now(),
  ends_at        timestamptz,
  voice_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
  kpi_targets    jsonb NOT NULL DEFAULT '{}'::jsonb,
  blueprint      jsonb NOT NULL DEFAULT '{}'::jsonb,
  research       jsonb NOT NULL DEFAULT '{}'::jsonb,
  autopilot      boolean NOT NULL DEFAULT false,       -- snapshot at creation
  cost_cap_usd   numeric(10,2) NOT NULL DEFAULT 25,
  status         text NOT NULL DEFAULT 'QUEUED' CHECK (status IN
    ('QUEUED','RESEARCHING','PLANNING_CONTENT','GENERATING_ASSETS','AWAITING_APPROVAL',
     'SCHEDULED','PUBLISHING','MONITORING','COMPLETED','FAILED')),
  failure_reason text NOT NULL DEFAULT '',
  recommendations jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_goals_client_idx ON campaign_goals(client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS campaign_goal_transitions (
  id         bigserial PRIMARY KEY,
  goal_id    uuid NOT NULL REFERENCES campaign_goals(id) ON DELETE CASCADE,
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  from_status text NOT NULL,
  to_status   text NOT NULL,
  reason      text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS goal_transitions_idx ON campaign_goal_transitions(goal_id, id);

CREATE TABLE IF NOT EXISTS agent_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq         bigserial,                               -- SSE Last-Event-ID cursor
  goal_id     uuid NOT NULL REFERENCES campaign_goals(id) ON DELETE CASCADE,
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('strategist','creator','critic','publisher','analyst','system')),
  tool        text NOT NULL DEFAULT '',
  risk_tier   text NOT NULL DEFAULT 'LOW' CHECK (risk_tier IN ('LOW','MEDIUM','HIGH')),
  message     text NOT NULL DEFAULT '',
  input_json  jsonb NOT NULL DEFAULT '{}'::jsonb,
  output_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status      text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','error','blocked')),
  tokens_in   int,
  tokens_out  int,
  latency_ms  int NOT NULL DEFAULT 0,
  cost_usd    numeric(10,4) NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_steps_goal_idx ON agent_steps(goal_id, seq);
CREATE INDEX IF NOT EXISTS agent_steps_client_idx ON agent_steps(client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS campaign_posts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id         uuid NOT NULL REFERENCES campaign_goals(id) ON DELETE CASCADE,
  client_id       uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  platform        text NOT NULL,
  hook            text NOT NULL DEFAULT '',
  body            text NOT NULL DEFAULT '',
  media_prompt    text NOT NULL DEFAULT '',
  media_url       text NOT NULL DEFAULT '',
  rationale       text NOT NULL DEFAULT '',
  scheduled_at    timestamptz,
  risk_tier       text NOT NULL DEFAULT 'HIGH' CHECK (risk_tier IN ('LOW','MEDIUM','HIGH')),
  critic_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
  approval_status text NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected')),
  approved_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  publish_status  text NOT NULL DEFAULT 'none' CHECK (publish_status IN ('none','queued','publishing','published','failed')),
  idempotency_key text,
  external_post_id text NOT NULL DEFAULT '',
  attempts        int NOT NULL DEFAULT 0,
  last_error      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_posts_idem_idx ON campaign_posts(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS campaign_posts_goal_idx ON campaign_posts(goal_id, scheduled_at);
CREATE INDEX IF NOT EXISTS campaign_posts_client_idx ON campaign_posts(client_id, approval_status);

CREATE TABLE IF NOT EXISTS post_metrics (
  id           bigserial PRIMARY KEY,
  post_id      uuid NOT NULL REFERENCES campaign_posts(id) ON DELETE CASCADE,
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  captured_at  timestamptz NOT NULL DEFAULT now(),
  impressions  int NOT NULL DEFAULT 0,
  reach        int NOT NULL DEFAULT 0,
  clicks       int NOT NULL DEFAULT 0,
  engagements  int NOT NULL DEFAULT 0,
  leads        int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS post_metrics_post_idx ON post_metrics(post_id, captured_at DESC);

-- Brand memory for RAG. Embeddings are real[] (cosine computed in-app); swap to
-- pgvector later if the Postgres image gains the extension.
CREATE TABLE IF NOT EXISTS brand_memory (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('tone','product','top_post','visual_token','banned_word')),
  text       text NOT NULL,
  embedding  real[],
  metadata   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brand_memory_client_idx ON brand_memory(client_id, kind);

CREATE TABLE IF NOT EXISTS social_connections (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  platform    text NOT NULL,
  account_ref text NOT NULL DEFAULT '',
  token_enc   text NOT NULL,                           -- AES-256-GCM, see lib/crypto.ts
  refresh_enc text NOT NULL DEFAULT '',
  key_version int NOT NULL DEFAULT 1,
  scopes      text[] NOT NULL DEFAULT '{}',
  expires_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, platform, account_ref)
);

-- Defense in depth: RLS keyed on a per-transaction setting. The app role is not
-- BYPASSRLS; code that does not set app.client_id sees nothing on these tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['campaign_goals','campaign_posts','agent_steps','post_metrics','brand_memory','social_connections','workspace_settings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid)
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

-- ── GaaS v2: native connections, comment engagement, embeddings ─────────────
ALTER TABLE social_connections ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE social_connections ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE brand_memory ADD COLUMN IF NOT EXISTS embedding_model text NOT NULL DEFAULT '';
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS auto_reply_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS comment_replies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  goal_id      uuid NOT NULL REFERENCES campaign_goals(id) ON DELETE CASCADE,
  post_id      uuid NOT NULL REFERENCES campaign_posts(id) ON DELETE CASCADE,
  platform     text NOT NULL,
  comment_id   text NOT NULL,
  author       text NOT NULL DEFAULT '',
  comment_text text NOT NULL DEFAULT '',
  is_faq       boolean NOT NULL DEFAULT false,
  confidence   real NOT NULL DEFAULT 0,
  draft        text NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped','failed')),
  auto_sent    boolean NOT NULL DEFAULT false,
  error        text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, comment_id)
);
CREATE INDEX IF NOT EXISTS comment_replies_goal_idx ON comment_replies(goal_id, status);

DO $$
BEGIN
  ALTER TABLE comment_replies ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON comment_replies;
  CREATE POLICY tenant_isolation ON comment_replies
    USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid)
    WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid);
END $$;

-- ── GaaS platform foundation: memberships, RBAC, API keys, audit ────────────
-- Roles: owner > admin > approver > editor > viewer. 'client' is the legacy
-- role and is treated as 'approver' (it could already approve posts).
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('owner','admin','approver','editor','viewer','client'));

CREATE TABLE IF NOT EXISTS memberships (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'viewer'
              CHECK (role IN ('owner','admin','approver','editor','viewer','client')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, client_id)
);
CREATE INDEX IF NOT EXISTS memberships_client_idx ON memberships(client_id);
-- Backfill: every existing user with a workspace becomes a member of it.
INSERT INTO memberships (user_id, client_id, role)
SELECT id, client_id, role FROM users WHERE client_id IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  email       text NOT NULL,
  role        text NOT NULL DEFAULT 'viewer'
              CHECK (role IN ('admin','approver','editor','viewer')),
  token_hash  text NOT NULL UNIQUE,
  invited_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invites_client_idx ON invites(client_id);

-- Per-tenant API keys. Only a SHA-256 of the key is stored; the plaintext is
-- shown once at creation. `prefix` is the non-secret lookup handle.
CREATE TABLE IF NOT EXISTS api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name         text NOT NULL DEFAULT '',
  prefix       text NOT NULL UNIQUE,
  key_hash     text NOT NULL,
  scopes       text[] NOT NULL DEFAULT ARRAY['read']::text[],
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS api_keys_client_idx ON api_keys(client_id);

-- Tenant-wide audit trail (append-only: no UPDATE/DELETE privilege for `app`).
CREATE TABLE IF NOT EXISTS audit_log (
  id          bigserial PRIMARY KEY,
  client_id   uuid REFERENCES clients(id) ON DELETE CASCADE,
  actor_type  text NOT NULL DEFAULT 'user' CHECK (actor_type IN ('user','api_key','agent','system')),
  actor_id    text NOT NULL DEFAULT '',
  action      text NOT NULL,
  target      text NOT NULL DEFAULT '',
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip          text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_client_idx ON audit_log(client_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships','invites','api_keys','audit_log']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
  END LOOP;
  -- Tenant-scoped reads/writes when app.client_id is set.
  -- Invites are redeemed by token before a tenant is known (app.invite_lookup).
  CREATE POLICY tenant_isolation ON invites
    USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid
           OR current_setting('app.invite_lookup', true) = 'on')
    WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid
           OR current_setting('app.invite_lookup', true) = 'on');
  CREATE POLICY tenant_isolation ON memberships
    USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid)
    WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid);
  -- API-key lookup happens before a tenant is known (the key *is* the proof),
  -- so keys and audit inserts use `app.client_id` OR the pre-auth marker.
  CREATE POLICY tenant_isolation ON api_keys
    USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid
           OR current_setting('app.key_lookup', true) = 'on')
    WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid);
  CREATE POLICY tenant_isolation ON audit_log
    USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid)
    WITH CHECK (client_id IS NULL
           OR client_id = nullif(current_setting('app.client_id', true), '')::uuid);
  -- Append-only for the least-privilege role (no-op if the role is absent).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM app;
  END IF;
END $$;
