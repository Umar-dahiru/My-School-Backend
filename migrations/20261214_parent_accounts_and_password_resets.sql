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


create table if not exists parent_email_verifications (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references parent_accounts(id) on delete cascade,
  code_hash char(64) not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 10),
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists parent_email_verifications_parent_created_idx
  on parent_email_verifications (parent_id, created_at desc);
create index if not exists parent_email_verifications_expiry_idx
  on parent_email_verifications (expires_at) where used_at is null;

alter table parent_email_verifications enable row level security;
alter table parent_email_verifications force row level security;
create policy parent_email_verifications_platform_only on parent_email_verifications
  using (current_setting('app.platform_auth', true) = 'true')
  with check (current_setting('app.platform_auth', true) = 'true');


-- Parent-to-student relationship requests are tenant-owned. Parent accounts
-- remain global identities; school data is only visible within its tenant.
create table if not exists parent_student_links (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete cascade,
  student_id uuid not null,
  parent_id uuid not null references parent_accounts(id) on delete cascade,
  relationship text not null default 'Parent',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references users(id) on delete set null,
  review_note text,
  constraint parent_student_links_student_school_fk
    foreign key (school_id, student_id) references students(school_id, id) on delete cascade,
  constraint parent_student_links_unique unique (school_id, student_id, parent_id)
);

create index if not exists parent_student_links_school_status_idx
  on parent_student_links (school_id, status, requested_at desc);
create index if not exists parent_student_links_parent_idx
  on parent_student_links (parent_id, status, requested_at desc);

alter table parent_student_links enable row level security;
alter table parent_student_links force row level security;
create policy parent_student_links_tenant_or_platform on parent_student_links
  using (
    school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    or current_setting('app.platform_auth', true) = 'true'
  )
  with check (
    school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    or current_setting('app.platform_auth', true) = 'true'
  );


-- A school administrator may inspect the parent identity details only when
-- that parent has a link request for a student in the administrator's tenant.
create policy parent_accounts_school_link_review_read on parent_accounts
  for select
  using (
    exists (
      select 1 from parent_student_links l
       where l.parent_id = parent_accounts.id
         and l.school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
  );
