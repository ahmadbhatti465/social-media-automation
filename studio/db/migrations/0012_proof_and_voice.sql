-- Learning the customer's voice, and tying new leads to the posts that brought them.

-- 'sample' = their own words, to imitate. 'lesson' = a preference learned from an edit or a rejection.
ALTER TABLE brand_memory DROP CONSTRAINT IF EXISTS brand_memory_kind_check;
ALTER TABLE brand_memory ADD CONSTRAINT brand_memory_kind_check
  CHECK (kind IN ('tone','product','top_post','visual_token','banned_word','sample','lesson'));

-- Where a campaign sends people: '' (nowhere), 'form' (the workspace's enquiry page) or an https address.
ALTER TABLE campaign_goals ADD COLUMN IF NOT EXISTS destination text NOT NULL DEFAULT '';

-- The public enquiry page. texts holds every visible string, in the language of the customers.
CREATE TABLE IF NOT EXISTS lead_forms (
  client_id   uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  slug        text NOT NULL UNIQUE,
  enabled     boolean NOT NULL DEFAULT true,
  language    text NOT NULL DEFAULT 'en',
  texts       jsonb NOT NULL DEFAULT '{}'::jsonb,
  privacy_url text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tracked_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  code       text NOT NULL UNIQUE,
  post_id    uuid REFERENCES campaign_posts(id) ON DELETE CASCADE,  -- NULL = not from a post, such as a profile link
  platform   text NOT NULL DEFAULT '',
  label      text NOT NULL DEFAULT '',
  target     text NOT NULL,                                          -- 'form' or an https address
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tracked_links_client_idx ON tracked_links(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tracked_links_post_idx ON tracked_links(post_id);

-- One row per visit, with nothing that identifies the visitor.
CREATE TABLE IF NOT EXISTS link_visits (
  id         bigserial PRIMARY KEY,
  link_id    uuid NOT NULL REFERENCES tracked_links(id) ON DELETE CASCADE,
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  visited_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS link_visits_link_idx ON link_visits(link_id, visited_at);

ALTER TABLE leads ADD COLUMN IF NOT EXISTS link_id uuid REFERENCES tracked_links(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS leads_link_idx ON leads(link_id) WHERE link_id IS NOT NULL;

ALTER TABLE lead_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracked_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE link_visits ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_forms','tracked_links','link_visits'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
END $$;
