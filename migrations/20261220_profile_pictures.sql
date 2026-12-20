-- School-scoped profile photos for staff, administrators and parents.
alter table school_memberships
  add column if not exists profile_photo_path text;

alter table settings
  add column if not exists allow_parent_profile_photos boolean not null default false;

create table if not exists parent_school_profiles (
  school_id uuid not null references schools(id) on delete cascade,
  parent_id uuid not null references parent_accounts(id) on delete cascade,
  profile_photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (school_id, parent_id)
);

create index if not exists parent_school_profiles_parent_idx
  on parent_school_profiles (parent_id, school_id);

alter table parent_school_profiles enable row level security;
alter table parent_school_profiles force row level security;

drop policy if exists parent_school_profiles_tenant_policy on parent_school_profiles;
create policy parent_school_profiles_tenant_policy
  on parent_school_profiles
  using (
    school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    or current_setting('app.platform_auth', true) = 'true'
  )
  with check (
    school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    or current_setting('app.platform_auth', true) = 'true'
  );
