-- Accounts: end every session at once, and sign-in links that are useless to someone who reads the table.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_epoch int NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version text NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
-- login_tokens.token now holds a SHA-256 of the token. Links sent before this were stored readable and live 30 minutes: drop them.
DELETE FROM login_tokens;
ALTER TABLE login_tokens ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'login' CHECK (purpose IN ('login','reset'));

-- What each plan costs in each currency, before tax. 'calls' is the calls and texts add-on.
-- One source for the pricing page, the billing page and the Stripe setup script.
CREATE TABLE IF NOT EXISTS plan_prices (
  code          text NOT NULL,
  currency      text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  monthly_cents int  NOT NULL CHECK (monthly_cents > 0),
  overage_cents numeric(8,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (code, currency)
);
INSERT INTO plan_prices (code, currency, monthly_cents, overage_cents)
  SELECT code, 'USD', monthly_price_cents, overage_cents_per_credit FROM plans WHERE monthly_price_cents > 0
  ON CONFLICT DO NOTHING;
INSERT INTO plan_prices (code, currency, monthly_cents, overage_cents) VALUES
  ('starter','EUR',4900,6),    ('growth','EUR',19900,5),    ('scale','EUR',79900,4),
  ('starter','GBP',3900,5),    ('growth','GBP',15900,4),    ('scale','GBP',63900,3.2),
  ('starter','CAD',6900,8.5),  ('growth','CAD',27900,7),    ('scale','CAD',111900,5.6),
  ('starter','AUD',7900,9.5),  ('growth','AUD',30900,7.8),  ('scale','AUD',124900,6.2),
  ('starter','AED',18500,22),  ('growth','AED',73500,18.5), ('scale','AED',294900,15),
  ('calls','USD',2900,0), ('calls','EUR',2900,0), ('calls','GBP',2500,0), ('calls','CAD',3900,0), ('calls','AUD',4500,0), ('calls','AED',10900,0)
ON CONFLICT DO NOTHING;

-- Stripe price ids, written by scripts/stripe-setup.ts. Old ones stay, so customers on an old price are still recognised.
CREATE TABLE IF NOT EXISTS stripe_prices (
  price_id   text PRIMARY KEY,
  code       text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('base','overage')),
  current    boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS stripe_prices_current_uniq ON stripe_prices(code, kind) WHERE current;

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS calls_addon boolean NOT NULL DEFAULT false;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT '';
-- Stripe can deliver events out of order; an older one must not undo a newer one.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS stripe_event_at timestamptz;
