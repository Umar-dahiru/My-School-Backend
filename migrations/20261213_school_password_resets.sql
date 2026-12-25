-- One-time password recovery tokens for school members.
-- Tokens are SHA-256 digests only; the raw token is emailed and never stored.
create table if not exists school_password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  school_id uuid not null references schools(id) on delete cascade,
  token_hash char(64) not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists school_password_resets_user_school_created_idx
  on school_password_resets (user_id, school_id, created_at desc);

create index if not exists school_password_resets_expiry_idx
  on school_password_resets (expires_at) where used_at is null;

alter table school_password_resets enable row level security;
alter table school_password_resets force row level security;

create policy school_password_resets_platform_only
  on school_password_resets
  using (current_setting('app.platform_auth', true) = 'true')
  with check (current_setting('app.platform_auth', true) = 'true');

-- The active Cloudflare Worker connects as nextech_worker. Keep the table
-- platform-context-only through RLS while granting the role the SQL privileges
-- needed to execute the policy.
GRANT SELECT, INSERT, UPDATE, DELETE ON school_password_resets TO nextech_worker;
