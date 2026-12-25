-- Background automation per workspace. It used to run from n8n for one workspace only.
-- No row means off: a workspace starts nothing, and spends nothing, until someone turns it on.

CREATE TABLE IF NOT EXISTS workspace_schedules (
  client_id    uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  task         text NOT NULL,                  -- a key of TASKS in lib/automation/schedule.ts
  enabled      boolean NOT NULL DEFAULT false,
  next_run_at  timestamptz,                    -- NULL = to be worked out (new, or the time zone changed)
  last_run_at  timestamptz,
  last_status  text NOT NULL DEFAULT '' CHECK (last_status IN ('','running','ok','skipped','failed')),
  last_note    text NOT NULL DEFAULT '',
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, task)
);
CREATE INDEX IF NOT EXISTS workspace_schedules_due_idx ON workspace_schedules(next_run_at) WHERE enabled;

-- The scheduler looks for due work across workspaces with app.system = 'on'.
ALTER TABLE workspace_schedules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON workspace_schedules;
CREATE POLICY tenant_isolation ON workspace_schedules
  USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid
         OR current_setting('app.system', true) = 'on')
  WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid
         OR current_setting('app.system', true) = 'on');

-- Calls and texts are charged by length, not a flat 10 credits. A credit brings in as
-- little as $0.032 (Scale), so a call minute that costs about $0.12 needs at least 4.
INSERT INTO price_book (plan, event_kind, credits_per_unit) VALUES
  ('*', 'usage.call_minute', 6),
  ('*', 'usage.sms_segment', 2)
ON CONFLICT DO NOTHING;

-- Set by the first call report that has a duration, so a repeated webhook adds no second cost.
ALTER TABLE calls ADD COLUMN IF NOT EXISTS reported_at timestamptz;
UPDATE calls SET reported_at = created_at WHERE reported_at IS NULL AND duration_s > 0;
