-- Phase 4: capacity limits, policy-as-data, kill switch, dry runs, approval roles/escalation.

-- Plan ceilings enforced by the runtime (separate from billing credits).
UPDATE plans SET limits_json = limits_json || CASE code
  WHEN 'free'    THEN '{"agents":2,"runs_per_month":50,"tokens_per_month":200000}'::jsonb
  WHEN 'starter' THEN '{"agents":10,"runs_per_month":500,"tokens_per_month":2000000}'::jsonb
  WHEN 'growth'  THEN '{"agents":50,"runs_per_month":5000,"tokens_per_month":20000000}'::jsonb
  WHEN 'scale'   THEN '{"agents":500,"runs_per_month":50000,"tokens_per_month":200000000}'::jsonb
  ELSE '{}'::jsonb END;

-- Policies: one workspace default (agent_id NULL) and optional per-agent policies.
-- They can only RESTRICT what autonomy and workspace settings already allow.
CREATE TABLE IF NOT EXISTS policies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  agent_id    uuid REFERENCES agents(id) ON DELETE CASCADE,
  rules       jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled     boolean NOT NULL DEFAULT true,
  version     int NOT NULL DEFAULT 1,
  updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS policies_workspace_uniq ON policies(client_id) WHERE agent_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS policies_agent_uniq ON policies(client_id, agent_id) WHERE agent_id IS NOT NULL;

ALTER TABLE policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON policies;
CREATE POLICY tenant_isolation ON policies
  USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid)
  WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid);

-- Kill switch: halts every agent run (and campaign goals) for the workspace.
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS kill_switch boolean NOT NULL DEFAULT false;
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS kill_switch_reason text NOT NULL DEFAULT '';
ALTER TABLE workspace_settings ADD COLUMN IF NOT EXISTS kill_switch_at timestamptz;

-- Runs: dry-run mode, prompt-injection taint, output-revision counter.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live','dry_run'));
ALTER TABLE runs ADD COLUMN IF NOT EXISTS tainted boolean NOT NULL DEFAULT false;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS revisions int NOT NULL DEFAULT 0;

-- Approvals: who may decide, and escalation.
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS required_role text NOT NULL DEFAULT 'approver';
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS reasons text[] NOT NULL DEFAULT '{}';
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS escalate_at timestamptz;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS escalated_at timestamptz;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS requested_by text NOT NULL DEFAULT '';
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS no_self_approval boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS run_steps_tool_day_idx ON run_steps(client_id, tool, created_at) WHERE kind = 'tool';
CREATE INDEX IF NOT EXISTS runs_active_idx ON runs(client_id, status) WHERE status IN ('QUEUED','RUNNING','AWAITING_APPROVAL');
