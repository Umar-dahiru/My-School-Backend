-- Short-lived access tokens backed by opaque, rotating refresh sessions.
-- Only token hashes are stored. Platform context manages sessions; a signed-in
-- school member may revoke only their own sessions when changing a password.
CREATE TABLE IF NOT EXISTS public.auth_refresh_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL,
  user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES public.parent_accounts(id) ON DELETE CASCADE,
  school_id UUID,
  membership_id UUID,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by_hash CHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  CONSTRAINT auth_refresh_sessions_subject_scope_check CHECK (
    (user_id IS NOT NULL AND parent_id IS NULL AND school_id IS NULL AND membership_id IS NULL)
    OR
    (user_id IS NOT NULL AND parent_id IS NULL AND school_id IS NOT NULL AND membership_id IS NOT NULL)
    OR
    (user_id IS NULL AND parent_id IS NOT NULL AND school_id IS NULL AND membership_id IS NULL)
  ),
  CONSTRAINT auth_refresh_sessions_membership_school_fk
    FOREIGN KEY (membership_id, school_id)
    REFERENCES public.school_memberships(id, school_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS auth_refresh_sessions_family_active_idx
  ON public.auth_refresh_sessions (family_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS auth_refresh_sessions_user_active_idx
  ON public.auth_refresh_sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS auth_refresh_sessions_parent_active_idx
  ON public.auth_refresh_sessions (parent_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS auth_refresh_sessions_expiry_idx
  ON public.auth_refresh_sessions (expires_at) WHERE revoked_at IS NULL;
ALTER TABLE public.auth_refresh_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_refresh_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_refresh_sessions_platform_only ON public.auth_refresh_sessions;
DROP POLICY IF EXISTS auth_refresh_sessions_scoped_access ON public.auth_refresh_sessions;
CREATE POLICY auth_refresh_sessions_scoped_access
  ON public.auth_refresh_sessions
  USING (
    current_setting('app.platform_auth', true) = 'true'
    OR user_id = nullif(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.platform_auth', true) = 'true'
    OR user_id = nullif(current_setting('app.user_id', true), '')::uuid
  );
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_refresh_sessions TO nextech_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_refresh_sessions TO nextech_api;
