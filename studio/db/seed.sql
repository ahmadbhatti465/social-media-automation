-- ============================================================================
--  Base seed: one client + two users + platform rows.
--  Safe to re-run (all inserts are idempotent).
-- ============================================================================
SET search_path TO app, public;

INSERT INTO clients (slug, name, timezone, offer, price_range, brokerage, license_no, brand_json, icp_json)
VALUES (
  'demo-agent',
  'Jordan Ellis',
  'America/Chicago',
  'Free buyer consult and private showings',
  '$350k – $750k',
  'Summit Realty',
  'TX-000000',
  '{
    "voice": "warm, direct, never salesy",
    "city": "Austin",
    "neighborhoods": ["Mueller", "Hyde Park", "East Austin"],
    "pillars": ["market stats", "neighborhood spotlight", "buyer education", "seller education", "just sold", "personal brand", "faq"],
    "equal_housing": true,
    "post_times": ["11:40", "18:20"]
  }'::jsonb,
  '{
    "sides": "both",
    "timeline_months": 6,
    "pre_approved": true,
    "price_band": [350000, 750000]
  }'::jsonb
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO users (client_id, email, name, role)
SELECT NULL, 'owner@example.com', 'Agency Owner', 'owner'
ON CONFLICT (email) DO NOTHING;

INSERT INTO users (client_id, email, name, role)
SELECT id, 'agent@example.com', 'Jordan Ellis', 'client' FROM clients WHERE slug = 'demo-agent'
ON CONFLICT (email) DO NOTHING;

INSERT INTO social_accounts (client_id, platform, handle, status)
SELECT c.id, p.platform, '', 'disconnected'
FROM clients c
CROSS JOIN (VALUES ('instagram'),('facebook'),('tiktok'),('youtube'),('linkedin'),('x'),('gbp')) AS p(platform)
WHERE c.slug = 'demo-agent'
ON CONFLICT (client_id, platform) DO NOTHING;
