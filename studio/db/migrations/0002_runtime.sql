-- Phase 3: general agent runtime — agents, runs, steps, approvals, tool connections.

CREATE TABLE IF NOT EXISTS agents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name           text NOT NULL,
  description    text NOT NULL DEFAULT '',
  template       text NOT NULL DEFAULT 'custom',
  system_prompt  text NOT NULL DEFAULT '',
  model          text NOT NULL DEFAULT '',                 -- '' = platform default
  tool_allowlist text[] NOT NULL DEFAULT '{}',
  outcome_tools  text[] NOT NULL DEFAULT '{}',             -- a successful call of these bills one outcome
  autonomy       text NOT NULL DEFAULT 'manual' CHECK (autonomy IN ('manual','assisted','auto')),
  max_steps      int  NOT NULL DEFAULT 20 CHECK (max_steps BETWEEN 1 AND 200),
  max_cost_usd   numeric(10,2) NOT NULL DEFAULT 5 CHECK (max_cost_usd > 0),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  version        int  NOT NULL DEFAULT 1,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, name)
);

CREATE TABLE IF NOT EXISTS tool_connections (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name         text NOT NULL,
  base_url     text NOT NULL,
  allowed_hosts text[] NOT NULL DEFAULT '{}',
  auth_type    text NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none','bearer','header','basic')),
  auth_header  text NOT NULL DEFAULT '',                   -- header name for auth_type='header'
  secret_enc   text NOT NULL DEFAULT '',                   -- AES-GCM envelope (lib/crypto.ts)
  key_version  int  NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, name)
);

-- Admin-defined HTTP tools the model may call. The model supplies arguments only;
-- host, path template and credentials are fixed by the admin.
CREATE TABLE IF NOT EXISTS http_tools (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES tool_connections(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{1,39}$'),
  description   text NOT NULL,
  method        text NOT NULL DEFAULT 'GET' CHECK (method IN ('GET','POST','PUT','PATCH','DELETE')),
  path_template text NOT NULL DEFAULT '/',
  input_schema  jsonb NOT NULL DEFAULT '{"type":"object","properties":{},"additionalProperties":false}'::jsonb,
  risk_tier     text NOT NULL DEFAULT 'HIGH' CHECK (risk_tier IN ('LOW','MEDIUM','HIGH')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, name)
);

CREATE TABLE IF NOT EXISTS runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  agent_id        uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  agent_snapshot  jsonb NOT NULL DEFAULT '{}'::jsonb,      -- config at start (version pinning)
  status          text NOT NULL DEFAULT 'QUEUED'
                  CHECK (status IN ('QUEUED','RUNNING','AWAITING_APPROVAL','SUCCEEDED','FAILED','CANCELED')),
  input           jsonb NOT NULL DEFAULT '{}'::jsonb,
  messages        jsonb NOT NULL DEFAULT '[]'::jsonb,      -- model conversation (resume state)
  calls           jsonb NOT NULL DEFAULT '[]'::jsonb,      -- tool calls of the current turn + their state
  result          text NOT NULL DEFAULT '',
  error           text NOT NULL DEFAULT '',
  steps_count     int  NOT NULL DEFAULT 0,
  cost_usd        numeric(12,6) NOT NULL DEFAULT 0,
  idempotency_key text,
  created_by_type text NOT NULL DEFAULT 'user' CHECK (created_by_type IN ('user','api_key','system')),
  created_by      text NOT NULL DEFAULT '',
  locked_until    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  UNIQUE (client_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS runs_client_idx ON runs(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS runs_agent_idx ON runs(agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS run_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq         bigserial,
  run_id      uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('llm','tool','approval','system')),
  tool        text NOT NULL DEFAULT '',
  risk_tier   text NOT NULL DEFAULT 'LOW',
  status      text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','error','blocked')),
  message     text NOT NULL DEFAULT '',
  input_json  jsonb NOT NULL DEFAULT '{}'::jsonb,
  output_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  tokens_in   int,
  tokens_out  int,
  cost_usd    numeric(12,6) NOT NULL DEFAULT 0,
  latency_ms  int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS run_steps_run_idx ON run_steps(run_id, seq);

CREATE TABLE IF NOT EXISTS approval_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  run_id        uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  call_id       text NOT NULL,                              -- the model's tool_use id
  tool          text NOT NULL,
  risk_tier     text NOT NULL,
  summary       text NOT NULL DEFAULT '',
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired')),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz,
  decided_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at    timestamptz,
  decision_note text NOT NULL DEFAULT '',
  UNIQUE (run_id, call_id)
);
CREATE INDEX IF NOT EXISTS approval_requests_pending_idx ON approval_requests(client_id, status, requested_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agents','tool_connections','http_tools','runs','run_steps','approval_requests']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid
             OR (%L = 'approval_requests' AND current_setting('app.system', true) = 'on'))
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid
             OR (%L = 'approval_requests' AND current_setting('app.system', true) = 'on'))$p$, t, t, t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON run_steps FROM app;   -- the step log is append-only
  END IF;
END $$;

INSERT INTO price_book (plan, event_kind, credits_per_unit) VALUES
  ('*', 'task.run_succeeded',   10),   -- per agent run that finishes successfully
  ('*', 'outcome.tool_success',  5)    -- per successful call of an agent's configured outcome tool
ON CONFLICT DO NOTHING;
