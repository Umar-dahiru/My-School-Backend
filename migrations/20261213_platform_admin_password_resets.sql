-- Platform administrator password recovery tokens. Apply via the approved migration workflow.
create table if not exists platform_admin_password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash char(64) not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists platform_admin_password_resets_user_created_idx
  on platform_admin_password_resets (user_id, created_at desc);
create index if not exists platform_admin_password_resets_expiry_idx
  on platform_admin_password_resets (expires_at) where used_at is null;
