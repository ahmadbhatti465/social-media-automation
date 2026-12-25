-- Calling, texting and emailing people, by country.

-- Proof that a person agreed to be contacted: who, when, on which channel, and the
-- words they saw. The old leads.consent_basis is free text ("yes") and proves
-- nothing, so it is not converted: those leads need a real record before a call or text.
CREATE TABLE IF NOT EXISTS contact_consents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  lead_id     uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  channel     text NOT NULL CHECK (channel IN ('call','sms','email')),
  how         text NOT NULL CHECK (how IN ('written','verbal','enquiry')),
  covers_ai   boolean NOT NULL DEFAULT false,   -- the wording mentioned automated or AI calls
  wording     text NOT NULL,
  source      text NOT NULL DEFAULT '',
  given_at    timestamptz NOT NULL,
  recorded_by text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_consents_lead_idx ON contact_consents(lead_id, channel, given_at DESC);

-- "Stop" is kept by address, not by lead, so deleting and importing someone again does not undo it.
CREATE TABLE IF NOT EXISTS contact_opt_outs (
  client_id  uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('phone','email')),
  address    text NOT NULL,
  reason     text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, kind, address)
);
INSERT INTO contact_opt_outs (client_id, kind, address, reason, created_at)
  SELECT client_id, 'phone', phone, 'do not call', dnc_at FROM leads WHERE dnc_at IS NOT NULL AND phone <> ''
  ON CONFLICT DO NOTHING;
INSERT INTO contact_opt_outs (client_id, kind, address, reason, created_at)
  SELECT client_id, 'email', lower(email), 'do not contact', dnc_at FROM leads WHERE dnc_at IS NOT NULL AND email <> ''
  ON CONFLICT DO NOTHING;

-- Each workspace's own Twilio number. A shared one mixed up customers' replies and opt-outs.
CREATE TABLE IF NOT EXISTS phone_accounts (
  client_id        uuid PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  account_sid      text NOT NULL,
  auth_token_enc   text NOT NULL,
  phone_number     text NOT NULL UNIQUE,
  phone_number_sid text NOT NULL DEFAULT '',
  vapi_number_id   text NOT NULL DEFAULT '',
  handoff_number   text NOT NULL DEFAULT '',     -- where a caller who wants a person is sent
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE contact_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_opt_outs ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_accounts ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contact_consents','contact_opt_outs','phone_accounts'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
      WITH CHECK (client_id = nullif(current_setting('app.client_id', true), '')::uuid OR current_setting('app.system', true) = 'on')$p$, t);
  END LOOP;
  -- Evidence is added to, never edited.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON contact_consents, contact_opt_outs FROM app;
  END IF;
END $$;

-- Marketing email must say who sent it and from where.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS postal_address text NOT NULL DEFAULT '';
