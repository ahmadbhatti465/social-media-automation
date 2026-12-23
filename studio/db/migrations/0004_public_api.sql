-- Phase 5: outbound webhooks (endpoints + delivery outbox) and API-initiated approval decisions.

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  url         text NOT NULL,
  secret_enc  text NOT NULL,
  events      text[] NOT NULL DEFAULT '{*}',
  description text NOT NULL DEFAULT '',
  enabled     boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhook_endpoints_client_idx ON webhook_endpoints(client_id);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  endpoint_id     uuid NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_id        uuid NOT NULL,
  event_type      text NOT NULL,
  payload         jsonb NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
  attempts        int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_status     int,
  last_error      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  delivered_at    timestamptz,
  UNIQUE (endpoint_id, event_id)
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx ON webhook_deliveries(next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS webhook_deliveries_client_idx ON webhook_deliveries(client_id, created_at DESC);

-- The sweeper runs without a tenant (app.system), like billing's usage reporter.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['webhook_endpoints','webhook_deliveries']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
END $$;

-- Approvals decided through an API key have no user row.
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS decided_via text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS runs_cursor_idx ON runs(client_id, created_at DESC, id DESC);
