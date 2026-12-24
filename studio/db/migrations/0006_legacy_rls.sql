-- ============================================================================
-- 0006_legacy_rls.sql — Row-level security for the legacy real-estate tables.
--
-- Audit finding C1: these tables carried tenant data but had no RLS, so
-- isolation depended entirely on every query remembering a client_id filter.
-- One forgotten predicate was a cross-tenant leak.
--
-- Policy shape matches the GaaS tables: a row is visible/writable only when its
-- client_id equals the per-transaction app.client_id, OR app.system='on' for
-- cross-tenant background/webhook paths (billing reporter, Postiz/Vapi
-- webhooks). All legacy data access now runs through withTenant()/asSystem()
-- (lib/tenant.ts tOne/tMany/tSql, sOne/sMany/sSql), which set those settings.
--
-- Identity / pre-auth tables (clients, users, login_tokens) are deliberately
-- NOT covered: they must be read before a tenant is known (login, resolveClient,
-- API-key lookup). They are protected by application scoping instead.
--
-- RLS is ENABLED (not FORCEd) to match the existing GaaS tables: the app
-- connects as the non-owner `app` role, for which RLS always applies. FORCE is
-- avoided on purpose because it would also subject the owner role used by
-- seeding and by pg_dump/pg_restore (backups) to RLS, breaking those flows.
-- ============================================================================
SET search_path = app, public;

-- Tables that own a client_id column: direct tenant key.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'leads','content_items','listings','properties','media_assets','cost_ledger',
    'social_accounts','database_contacts','lead_magnets','farm_areas','reviews',
    'competitors','competitor_posts','competitor_reports'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid
             OR current_setting('app.system', true) = 'on')
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid
             OR current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
END $$;

-- Child tables with no client_id of their own: scoped through their parent.
-- The parent subquery is itself under RLS, so it only yields the tenant's rows
-- (and, under app.system, all rows).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_events','appointments','calls','conversations']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (current_setting('app.system', true) = 'on'
             OR lead_id IN (SELECT id FROM leads))
      WITH CHECK (current_setting('app.system', true) = 'on'
             OR lead_id IN (SELECT id FROM leads))$p$, t);
  END LOOP;
END $$;

-- approvals -> content_items
ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON approvals;
CREATE POLICY tenant_isolation ON approvals
  USING (current_setting('app.system', true) = 'on'
         OR content_id IN (SELECT id FROM content_items))
  WITH CHECK (current_setting('app.system', true) = 'on'
         OR content_id IN (SELECT id FROM content_items));

-- listing_kits -> listings
ALTER TABLE listing_kits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON listing_kits;
CREATE POLICY tenant_isolation ON listing_kits
  USING (current_setting('app.system', true) = 'on'
         OR listing_id IN (SELECT id FROM listings))
  WITH CHECK (current_setting('app.system', true) = 'on'
         OR listing_id IN (SELECT id FROM listings));
