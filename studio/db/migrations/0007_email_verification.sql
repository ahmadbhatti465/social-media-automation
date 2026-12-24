-- ============================================================================
-- 0007_email_verification.sql — Email verification for new accounts.
--
-- Audit finding C4: signup had no email verification, so a scripted account
-- could start spending platform provider money immediately. New owners must now
-- verify their email before any paid work runs (enforced in lib/billing/legacy
-- and the agent run start). Existing accounts are grandfathered in as verified.
-- ============================================================================
SET search_path = app, public;

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;

-- Grandfather every account that already exists: they were created before this
-- gate and must not be locked out.
UPDATE users SET email_verified_at = coalesce(email_verified_at, created_at)
 WHERE email_verified_at IS NULL;
