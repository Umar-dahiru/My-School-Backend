-- Revoke existing JWT sessions on logout and password changes.
-- Safe and non-destructive: existing users receive token_version = 0.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_token_version_nonnegative CHECK (token_version >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
