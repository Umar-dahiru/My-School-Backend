-- Parent identity and password-recovery foundation.
-- This migration is staged for review; do not apply until parent account onboarding is ready.
create table if not exists parent_accounts (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  phone text not null default '',
  password_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'active', 'suspended')),
  email_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists parent_accounts_email_unique_idx
  on parent_accounts (lower(email));

create index if not exists parent_accounts_status_email_idx
  on parent_accounts (status, lower(email));

create table if not exists parent_password_resets (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references parent_accounts(id) on delete cascade,
  token_hash char(64) not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists parent_password_resets_parent_created_idx
  on parent_password_resets (parent_id, created_at desc);
create index if not exists parent_password_resets_expiry_idx
  on parent_password_resets (expires_at) where used_at is null;

alter table parent_accounts enable row level security;
alter table parent_accounts force row level security;
create policy parent_accounts_platform_only on parent_accounts
  using (current_setting('app.platform_auth', true) = 'true')
  with check (current_setting('app.platform_auth', true) = 'true');

alter table parent_password_resets enable row level security;
alter table parent_password_resets force row level security;
create policy parent_password_resets_platform_only on parent_password_resets
  using (current_setting('app.platform_auth', true) = 'true')
  with check (current_setting('app.platform_auth', true) = 'true');
