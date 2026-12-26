-- One team running social media for many clients: real publishing, client approval by link, monthly plans.

-- ── publishing through Postiz ──────────────────────────────────────────────
-- Which Postiz channel posts for this workspace. The provider decides the settings Postiz asks for.
ALTER TABLE social_accounts ADD COLUMN IF NOT EXISTS postiz_provider text NOT NULL DEFAULT '';
ALTER TABLE social_accounts ADD COLUMN IF NOT EXISTS problem text NOT NULL DEFAULT '';
-- One Postiz key sees every client's channels, so a channel may belong to one workspace only.
CREATE UNIQUE INDEX IF NOT EXISTS social_accounts_postiz_uniq ON social_accounts(postiz_integration_id) WHERE postiz_integration_id <> '';

-- How a post went out, where it can be seen, and when the platform was known to have it.
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS published_via text NOT NULL DEFAULT '';
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS numbers_tried_at timestamptz;
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS post_url text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS campaign_posts_postiz_idx ON campaign_posts(published_at) WHERE published_via = 'postiz';

-- ── client approval by private link ────────────────────────────────────────
-- Run by an agency: the client owns the workspace, and the team checks posts before the client sees them.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false;

-- What the client asked for. "Done" is set when the post was changed; a post is only decided by approval_status.
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS change_note text NOT NULL DEFAULT '';
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS change_requested_at timestamptz;
ALTER TABLE campaign_posts ADD COLUMN IF NOT EXISTS change_done_at timestamptz;

-- One link, one person, one campaign. The address holds a signature made from the id and the server's secret,
-- which is not stored here, so a copy of this table opens nothing.
CREATE TABLE IF NOT EXISTS approval_links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  goal_id      uuid NOT NULL REFERENCES campaign_goals(id) ON DELETE CASCADE,
  name         text NOT NULL DEFAULT '',
  email        text NOT NULL DEFAULT '',             -- '' = shared by hand, such as over WhatsApp
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz NOT NULL DEFAULT now(),   -- last sent by a person; reminders count from here
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  finished_at  timestamptz,                          -- nothing left to decide
  reminders    int NOT NULL DEFAULT 0,
  alerted_at   timestamptz,                          -- the team was told that nobody answered
  notify_at    timestamptz                           -- when to tell the team what the client did
);
CREATE INDEX IF NOT EXISTS approval_links_goal_idx ON approval_links(goal_id);
CREATE INDEX IF NOT EXISTS approval_links_open_idx ON approval_links(sent_at) WHERE revoked_at IS NULL AND finished_at IS NULL;

ALTER TABLE approval_links ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_links'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
END $$;

-- Work across all workspaces (reminders, late posts, the Clients page) runs as the platform itself,
-- the way it already does for leads, links and schedules.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['campaign_goals','campaign_posts'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
END $$;

-- ── one person, many workspaces ────────────────────────────────────────────
-- users.client_id is only where a person lands by default. Access always comes from memberships,
-- which the platform must be able to read by person to list their workspaces.
DO $$ BEGIN
  DROP POLICY IF EXISTS tenant_isolation ON memberships;
  CREATE POLICY tenant_isolation ON memberships
    USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
    WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on');
END $$;

-- The client becomes the owner of a workspace the team made for them.
ALTER TABLE invites DROP CONSTRAINT IF EXISTS invites_role_check;
ALTER TABLE invites ADD CONSTRAINT invites_role_check CHECK (role IN ('owner','admin','approver','editor','viewer'));

-- Managed workspaces are invoiced outside the app, so no credit limit stops them. Their monthly AI limit still does.
-- Not active: it is never offered for sale.
INSERT INTO plans (code, name, monthly_price_cents, included_credits, overage_cents_per_credit, hard_cap, limits_json, sort, active)
VALUES ('managed', 'Managed service', 0, 1000000, 0, false, '{}', 9, false) ON CONFLICT (code) DO NOTHING;

-- ── the monthly plan ───────────────────────────────────────────────────────
-- What a client gets every month. Whether it runs by itself is the 'plan' row of workspace_schedules.
CREATE TABLE IF NOT EXISTS content_plans (
  client_id       uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  posts_per_month int NOT NULL CHECK (posts_per_month BETWEEN 1 AND 30),   -- over all channels together
  platforms       text[] NOT NULL CHECK (cardinality(platforms) > 0),
  objective       text NOT NULL,
  audience        text NOT NULL DEFAULT '',
  themes          text[] NOT NULL DEFAULT '{}',
  destination     text NOT NULL DEFAULT '',
  budget_usd      numeric(10,2) NOT NULL DEFAULT 25,
  first_month     text NOT NULL CHECK (first_month ~ '^\d{4}-\d{2}$'),     -- nothing is prepared for earlier months
  updated_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE content_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON content_plans;
CREATE POLICY tenant_isolation ON content_plans
  USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid)
  WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid);

-- The month a campaign was made for, and the plan as it was then.
ALTER TABLE campaign_goals ADD COLUMN IF NOT EXISTS plan_month text NOT NULL DEFAULT '';
ALTER TABLE campaign_goals ADD COLUMN IF NOT EXISTS plan_json jsonb NOT NULL DEFAULT '{}'::jsonb;
-- One campaign for each month, whatever restarts or presses a button twice.
CREATE UNIQUE INDEX IF NOT EXISTS campaign_goals_plan_uniq ON campaign_goals(client_id, plan_month) WHERE plan_month <> '' AND status <> 'FAILED';
