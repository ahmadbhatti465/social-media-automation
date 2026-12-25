-- Where a workspace trades, what it sells and the language it posts in.
-- Every workspace so far is a US real estate agent, so existing rows keep that
-- (and its Fair Housing rules). New ones say what they are at signup.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS country          text NOT NULL DEFAULT 'US' CHECK (country ~ '^[A-Z]{2}$');
ALTER TABLE clients ADD COLUMN IF NOT EXISTS currency         text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE clients ADD COLUMN IF NOT EXISTS content_language text NOT NULL DEFAULT 'en';
ALTER TABLE clients ADD COLUMN IF NOT EXISTS industry         text NOT NULL DEFAULT 'real-estate';
ALTER TABLE clients ALTER COLUMN industry SET DEFAULT 'general';

-- A price and a size keep the unit they were entered in, whatever the workspace changes to later.
ALTER TABLE properties ADD COLUMN IF NOT EXISTS currency  text NOT NULL DEFAULT 'USD';
ALTER TABLE properties ADD COLUMN IF NOT EXISTS area_unit text NOT NULL DEFAULT 'sqft' CHECK (area_unit IN ('sqft','sqm'));
