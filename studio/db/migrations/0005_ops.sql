-- Operations tooling: platform operators, support sessions, error tracking,
-- onboarding state, agent version history and evaluations.

-- ── platform operators ─────────────────────────────────────────────────────
-- Granted only with `npm run platform:admin` (migration role); the app role can read, never write.
CREATE TABLE IF NOT EXISTS platform_admins (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  level      text NOT NULL DEFAULT 'support' CHECK (level IN ('support','admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A read-only view into one workspace, with a reason and a short life.
CREATE TABLE IF NOT EXISTS support_sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  reason     text NOT NULL CHECK (length(reason) >= 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at   timestamptz
);
CREATE INDEX IF NOT EXISTS support_sessions_client_idx ON support_sessions(client_id, created_at DESC);

-- What operators did. No foreign keys: the record outlives deleted users and workspaces.
CREATE TABLE IF NOT EXISTS platform_audit (
  id          bigserial PRIMARY KEY,
  admin_id    uuid,
  admin_email text NOT NULL DEFAULT '',
  action      text NOT NULL,
  target      text NOT NULL DEFAULT '',
  client_id   uuid,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ── error tracking ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS error_groups (
  fingerprint text PRIMARY KEY,
  source      text NOT NULL,
  location    text NOT NULL DEFAULT '',
  name        text NOT NULL,
  message     text NOT NULL,
  stack       text NOT NULL DEFAULT '',
  release     text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  occurrences bigint NOT NULL DEFAULT 1,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS error_groups_recent_idx ON error_groups(status, last_seen DESC);

CREATE TABLE IF NOT EXISTS error_events (
  id          bigserial PRIMARY KEY,
  fingerprint text NOT NULL REFERENCES error_groups(fingerprint) ON DELETE CASCADE,
  client_id   uuid REFERENCES clients(id) ON DELETE CASCADE,
  message     text NOT NULL,
  context     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS error_events_group_idx ON error_events(fingerprint, created_at DESC);
CREATE INDEX IF NOT EXISTS error_events_client_idx ON error_events(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS error_events_age_idx ON error_events(created_at);

-- ── onboarding ─────────────────────────────────────────────────────────────
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS onboarding jsonb NOT NULL DEFAULT '{}'::jsonb;
-- Workspaces that already exist are set up; only new signups see the wizard.
INSERT INTO workspace_settings (client_id, onboarding)
SELECT id, jsonb_build_object('dismissed_at', now()) FROM clients
ON CONFLICT (client_id) DO UPDATE SET onboarding = workspace_settings.onboarding || EXCLUDED.onboarding;

-- ── agent versions ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agent_versions (
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  agent_id   uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  version    int  NOT NULL,
  snapshot   jsonb NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, version)
);
INSERT INTO agent_versions (client_id, agent_id, version, snapshot, created_by, created_at)
SELECT client_id, id, version, jsonb_build_object(
         'name', name, 'description', description, 'system_prompt', system_prompt, 'tool_allowlist', tool_allowlist,
         'outcome_tools', outcome_tools, 'autonomy', autonomy, 'max_steps', max_steps, 'max_cost_usd', max_cost_usd),
       created_by, updated_at
  FROM agents
ON CONFLICT DO NOTHING;

-- ── evaluations ────────────────────────────────────────────────────────────
ALTER TABLE runs ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'task' CHECK (source IN ('task','eval'));

CREATE TABLE IF NOT EXISTS eval_cases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  agent_id    uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  name        text NOT NULL,
  instruction text NOT NULL,
  checks      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, name)
);
CREATE TABLE IF NOT EXISTS eval_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  agent_id      uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  agent_version int NOT NULL,
  status        text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done')),
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX IF NOT EXISTS eval_runs_agent_idx ON eval_runs(agent_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS eval_runs_one_active ON eval_runs(agent_id) WHERE status = 'running';

-- Each result keeps its own copy of the case, so editing a case never rewrites history.
CREATE TABLE IF NOT EXISTS eval_results (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  eval_run_id uuid NOT NULL REFERENCES eval_runs(id) ON DELETE CASCADE,
  case_id     uuid REFERENCES eval_cases(id) ON DELETE SET NULL,
  case_name   text NOT NULL,
  instruction text NOT NULL,
  checks      jsonb NOT NULL,
  run_id      uuid REFERENCES runs(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','passed','failed','error')),
  details     text[] NOT NULL DEFAULT '{}',
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS eval_results_run_idx ON eval_results(eval_run_id);

-- ── row-level security & privileges ────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_versions','eval_cases','eval_runs','eval_results']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid)
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid)$p$, t);
  END LOOP;
  -- Platform tables: never visible to tenant-scoped queries.
  FOREACH t IN ARRAY ARRAY['platform_admins','support_sessions','platform_audit','error_groups','error_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS system_only ON %I', t);
    EXECUTE format($p$CREATE POLICY system_only ON %I
      USING (current_setting('app.system', true) = 'on') WITH CHECK (current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON platform_admins FROM app;
    REVOKE UPDATE, DELETE, TRUNCATE ON platform_audit FROM app;
    REVOKE UPDATE, DELETE, TRUNCATE ON agent_versions FROM app;
  END IF;
END $$;
