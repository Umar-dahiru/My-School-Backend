-- Nextech SMS domain-based tenant resolution and school-code history isolation.
-- Hostnames are normalized and verified before they can identify a school.
begin;

create table if not exists school_domains (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  hostname text not null,
  domain_kind text not null default 'custom'
    check (domain_kind in ('platform_subdomain', 'custom')),
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'rejected')),
  status text not null default 'active'
    check (status in ('active', 'disabled')),
  is_primary boolean not null default false,
  verification_token text not null default replace(gen_random_uuid()::text, '-', ''),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint school_domains_hostname_format
    check (
      hostname = lower(hostname)
      and hostname ~ '^[a-z0-9.-]+
    )
);

create unique index if not exists school_domains_hostname_unique
  on school_domains (lower(hostname));

create unique index if not exists school_domains_verification_token_unique
  on school_domains (verification_token);

create index if not exists school_domains_school_idx
  on school_domains (school_id, status, verification_status);

create unique index if not exists school_domains_one_primary_per_school
  on school_domains (school_id) where is_primary and status = 'active';

alter table school_domains enable row level security;
alter table school_domains force row level security;
drop policy if exists school_domains_context_policy on school_domains;
create policy school_domains_context_policy on school_domains
  using (
    current_setting('app.platform_auth', true) = 'true'
    or current_setting('app.domain_lookup', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  with check (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

alter table school_code_history enable row level security;
alter table school_code_history force row level security;
drop policy if exists school_code_history_context_policy on school_code_history;
create policy school_code_history_context_policy on school_code_history
  using (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  with check (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

commit;

      and hostname !~ '(^|[.])-' 
      and hostname !~ '-([.]|$)'
      and hostname !~ '[.][.]'
      and length(hostname) between 4 and 253
    )
);

create unique index if not exists school_domains_hostname_unique
  on school_domains (lower(hostname));

create unique index if not exists school_domains_verification_token_unique
  on school_domains (verification_token);

create index if not exists school_domains_school_idx
  on school_domains (school_id, status, verification_status);

create unique index if not exists school_domains_one_primary_per_school
  on school_domains (school_id) where is_primary and status = 'active';

alter table school_domains enable row level security;
alter table school_domains force row level security;
drop policy if exists school_domains_context_policy on school_domains;
create policy school_domains_context_policy on school_domains
  using (
    current_setting('app.platform_auth', true) = 'true'
    or current_setting('app.domain_lookup', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  with check (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

alter table school_code_history enable row level security;
alter table school_code_history force row level security;
drop policy if exists school_code_history_context_policy on school_code_history;
create policy school_code_history_context_policy on school_code_history
  using (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  with check (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

commit;
