-- Phase 2: plans, subscriptions, price book and the billable-event ledger.
-- Credits are the unit of account: every billable event is converted to credits
-- using the price book at the moment it happens (prices are frozen per event).

CREATE TABLE IF NOT EXISTS plans (
  code                  text PRIMARY KEY,
  name                  text NOT NULL,
  monthly_price_cents   int  NOT NULL DEFAULT 0,
  included_credits      int  NOT NULL DEFAULT 0,
  overage_cents_per_credit numeric(8,2) NOT NULL DEFAULT 0,  -- informational; Stripe is the source of truth
  hard_cap              boolean NOT NULL DEFAULT false,      -- true = stop at included credits (no overage)
  limits_json           jsonb NOT NULL DEFAULT '{}'::jsonb,  -- seats, concurrent_runs, agents (enforced in Phase 4)
  stripe_price_id       text,                                -- recurring base price
  sort                  int NOT NULL DEFAULT 0,
  active                boolean NOT NULL DEFAULT true
);

INSERT INTO plans (code, name, monthly_price_cents, included_credits, overage_cents_per_credit, hard_cap, limits_json, sort) VALUES
  ('free',     'Free',     0,      100,   0,    true,  '{"seats":2,"concurrent_runs":1}',   0),
  ('starter',  'Starter',  4900,   1000,  6,    false, '{"seats":5,"concurrent_runs":2}',   1),
  ('growth',   'Growth',   19900,  5000,  5,    false, '{"seats":15,"concurrent_runs":5}',  2),
  ('scale',    'Scale',    79900,  25000, 4,    false, '{"seats":50,"concurrent_runs":20}', 3)
ON CONFLICT (code) DO NOTHING;

-- Credits per unit, by event kind. plan '*' is the default; a row for a plan overrides it.
CREATE TABLE IF NOT EXISTS price_book (
  plan           text NOT NULL DEFAULT '*',
  event_kind     text NOT NULL,
  credits_per_unit numeric(12,4) NOT NULL CHECK (credits_per_unit >= 0),
  PRIMARY KEY (plan, event_kind)
);
INSERT INTO price_book (plan, event_kind, credits_per_unit) VALUES
  ('*', 'task.goal_completed',   10),   -- per completed agent task (campaign)
  ('*', 'outcome.post_published', 5),   -- per post that actually went live
  ('*', 'outcome.lead',          25),   -- per lead attributed to a campaign
  ('*', 'usage.kilotoken',        1)    -- per 1,000 LLM tokens
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS subscriptions (
  client_id              uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  plan_code              text NOT NULL REFERENCES plans(code),
  status                 text NOT NULL DEFAULT 'active'
                         CHECK (status IN ('trialing','active','past_due','canceled','incomplete','unpaid')),
  stripe_customer_id     text UNIQUE,
  stripe_subscription_id text UNIQUE,
  current_period_start   timestamptz,
  current_period_end     timestamptz,
  cancel_at_period_end   boolean NOT NULL DEFAULT false,
  past_due_since         timestamptz,
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS billable_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id        uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  type             text NOT NULL CHECK (type IN ('task','outcome','usage')),
  event_kind       text NOT NULL,
  ref              text NOT NULL DEFAULT '',          -- goal/post/step id for traceability
  quantity         numeric(14,4) NOT NULL CHECK (quantity >= 0),
  credits          numeric(14,4) NOT NULL DEFAULT 0,  -- quantity × price at event time
  overage_credits  numeric(14,4) NOT NULL DEFAULT 0,  -- the part beyond the plan's included credits
  plan_code        text NOT NULL DEFAULT 'free',
  period_start     timestamptz NOT NULL,
  idempotency_key  text NOT NULL,
  reported_at      timestamptz,                       -- when overage was sent to Stripe
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS billable_events_period_idx ON billable_events(client_id, period_start);
CREATE INDEX IF NOT EXISTS billable_events_unreported_idx ON billable_events(created_at)
  WHERE overage_credits > 0 AND reported_at IS NULL;

-- Stripe webhook de-duplication.
CREATE TABLE IF NOT EXISTS stripe_events (
  id          text PRIMARY KEY,
  type        text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- RLS: tenants see their own rows. System jobs (Stripe webhook, usage reporter)
-- run with app.system = 'on'.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscriptions','billable_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid
             OR current_setting('app.system', true) = 'on')
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid
             OR current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
  -- Billing facts are append-only for the app role except the reporting stamp.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN
    REVOKE DELETE, TRUNCATE ON billable_events FROM app;
    REVOKE DELETE, TRUNCATE ON stripe_events FROM app;
  END IF;
END $$;
