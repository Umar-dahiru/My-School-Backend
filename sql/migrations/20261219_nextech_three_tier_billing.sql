-- Nextech SMS three-tier, per-student billing foundation.
-- Additive only: preserve the existing optional-feature catalogue, orders,
-- subscriptions, event history and all school data. Do not drop legacy billing.
begin;

create table if not exists tiers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code in ('tier_1', 'tier_2', 'tier_3')),
  name text not null,
  price_per_student_kobo bigint not null check (price_per_student_kobo >= 0),
  minimum_invoice_kobo bigint not null check (minimum_invoice_kobo >= 0),
  is_available boolean not null default false,
  sort_order smallint not null check (sort_order between 1 and 3),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into tiers (code, name, price_per_student_kobo, minimum_invoice_kobo, is_available, sort_order)
values
  ('tier_1', 'School Records & Results', 20000, 3000000, true, 1),
  ('tier_2', 'Communication & Teacher Tools', 40000, 5000000, true, 2),
  ('tier_3', 'Automation & Customization', 60000, 7500000, false, 3)
on conflict (code) do nothing;

alter table tiers enable row level security;
alter table tiers force row level security;
drop policy if exists tiers_read_policy on tiers;
-- Tier names and prices are public catalogue data; no tenant identity is
-- required to read them. Mutations remain platform-admin-only below.
create policy tiers_read_policy on tiers
  for select
  using (true);
drop policy if exists tiers_platform_write_policy on tiers;
create policy tiers_platform_write_policy on tiers
  for all
  using (current_setting('app.platform_auth', true) = 'true')
  with check (current_setting('app.platform_auth', true) = 'true');

create table if not exists school_subscriptions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  tier_id uuid not null references tiers(id) on delete restrict,
  status text not null default 'trial'
    check (status in ('trial', 'active', 'grace', 'ended', 'cancelled')),
  student_count_at_billing integer not null default 0 check (student_count_at_billing >= 0),
  price_per_student_kobo_snapshot bigint not null default 0 check (price_per_student_kobo_snapshot >= 0),
  minimum_invoice_kobo_snapshot bigint not null default 0 check (minimum_invoice_kobo_snapshot >= 0),
  amount_due_kobo bigint not null default 0 check (amount_due_kobo >= 0),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  academic_year text,
  term text check (term is null or term in ('First Term', 'Second Term', 'Third Term')),
  term_start_date date,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  grace_ends_at timestamptz,
  starts_at timestamptz,
  ends_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id)
);

create unique index if not exists school_subscriptions_one_current_idx
  on school_subscriptions(school_id)
  where status in ('trial', 'active', 'grace');
create index if not exists school_subscriptions_school_history_idx
  on school_subscriptions(school_id, created_at desc);

create table if not exists billing_quotes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  tier_id uuid not null references tiers(id) on delete restrict,
  academic_year text not null,
  term text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  term_start_date date not null,
  student_count integer not null check (student_count >= 0),
  price_per_student_kobo bigint not null check (price_per_student_kobo >= 0),
  minimum_invoice_kobo bigint not null check (minimum_invoice_kobo >= 0),
  total_kobo bigint not null check (total_kobo >= 0),
  status text not null default 'quoted'
    check (status in ('quoted', 'payment_submitted', 'expired', 'cancelled')),
  expires_at timestamptz not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (id, school_id)
);
create index if not exists billing_quotes_school_created_idx
  on billing_quotes(school_id, created_at desc);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  quote_id uuid not null,
  subscription_id uuid,
  tier_id uuid not null references tiers(id) on delete restrict,
  student_count integer not null check (student_count >= 0),
  amount_kobo bigint not null check (amount_kobo >= 0),
  payment_reference text not null,
  proof_object_key text,
  proof_content_type text,
  proof_size_bytes bigint check (proof_size_bytes is null or proof_size_bytes > 0),
  proof_sha256 text,
  status text not null default 'pending_review'
    check (status in ('pending_review', 'approved', 'rejected')),
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id),
  foreign key (quote_id, school_id)
    references billing_quotes(id, school_id) on delete restrict,
  foreign key (subscription_id, school_id)
    references school_subscriptions(id, school_id) on delete restrict
);
create index if not exists payments_school_history_idx
  on payments(school_id, created_at desc);
create index if not exists payments_review_queue_idx
  on payments(status, created_at);

-- Existing active schools receive the prompt's default 14-day Tier 2 trial.
-- This inserts a new subscription record only; it does not alter schools,
-- users, student records, existing feature orders, or existing subscriptions.
insert into school_subscriptions
  (school_id, tier_id, status, student_count_at_billing, trial_started_at, trial_ends_at)
select
  s.id,
  t.id,
  'trial',
  (select count(*)::int from students st where st.school_id = s.id and st.status = 'Active'),
  now(),
  now() + interval '14 days'
from schools s
join tiers t on t.code = 'tier_2'
where s.status = 'active'
  and not exists (
    select 1 from school_subscriptions ss
    where ss.school_id = s.id
  );

do $$
declare
  table_name text;
begin
  foreach table_name in array array['school_subscriptions', 'billing_quotes', 'payments'] loop
    execute format('alter table %I enable row level security', table_name);
    execute format('alter table %I force row level security', table_name);
    execute format('drop policy if exists %I on %I', table_name || '_tenant_policy', table_name);
    execute format(
      'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid or current_setting(''app.platform_auth'', true) = ''true'') with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid or current_setting(''app.platform_auth'', true) = ''true'')',
      table_name || '_tenant_policy', table_name
    );
  end loop;
end $$;


-- Application roles need SQL privileges in addition to the RLS policies above.
-- Neither role receives BYPASSRLS; row visibility remains tenant/platform-context
-- controlled. Support the established Worker role and the named API role.
do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'nextech_worker') then
    grant select, update on tiers to nextech_worker;
    grant select, insert, update on school_subscriptions, billing_quotes, payments to nextech_worker;
  end if;
  if exists (select 1 from pg_roles where rolname = 'nextech_api') then
    grant select, update on tiers to nextech_api;
    grant select, insert, update on school_subscriptions, billing_quotes, payments to nextech_api;
  end if;
end
$grants$;

commit;
