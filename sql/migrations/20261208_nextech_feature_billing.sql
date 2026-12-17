-- Nextech SMS optional feature billing foundation.
-- Requires 20261207_nextech_multitenant_foundation.sql to be applied first.
-- Staged only: do not execute until the tenant foundation is validated on a
-- disposable database and a reviewed migration plan is approved.

create table if not exists saas_features (
  id uuid primary key default gen_random_uuid(),
  feature_key text not null unique,
  name text not null,
  description text not null default '',
  price_per_term numeric(12,2) not null check (price_per_term >= 0),
  currency char(3) not null default 'NGN',
  is_active boolean not null default true,
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint saas_features_key_format check (feature_key ~ '^[a-z][a-z0-9_]{1,79}$')
);

create index if not exists saas_features_active_idx
  on saas_features(is_active, name);


create table if not exists school_feature_orders (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  academic_year text not null,
  term text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  revision integer not null default 1 check (revision > 0),
  status text not null default 'draft'
    check (status in ('draft', 'pending_review', 'approved', 'rejected', 'cancelled')),
  currency char(3) not null default 'NGN',
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  payment_reference text not null default '',
  payment_evidence_url text not null default '',
  created_by uuid references users(id) on delete set null,
  submitted_at timestamptz,
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, academic_year, term, revision),
  unique (id, school_id)
);

create index if not exists school_feature_orders_review_idx
  on school_feature_orders(status, submitted_at);


create table if not exists school_feature_order_items (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  order_id uuid not null,
  feature_id uuid not null references saas_features(id) on delete restrict,
  feature_key_snapshot text not null,
  feature_name_snapshot text not null,
  price_per_term_snapshot numeric(12,2) not null check (price_per_term_snapshot >= 0),
  currency char(3) not null,
  created_at timestamptz not null default now(),
  unique (order_id, feature_id),
  unique (id, school_id),
  foreign key (order_id, school_id)
    references school_feature_orders(id, school_id) on delete cascade
);

create index if not exists school_feature_order_items_school_idx
  on school_feature_order_items(school_id, order_id);


create table if not exists school_feature_subscriptions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  feature_id uuid not null references saas_features(id) on delete restrict,
  order_id uuid not null,
  order_item_id uuid not null,
  academic_year text not null,
  term text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  feature_key_snapshot text not null,
  feature_name_snapshot text not null,
  price_per_term_snapshot numeric(12,2) not null check (price_per_term_snapshot >= 0),
  currency char(3) not null,
  status text not null default 'active'
    check (status in ('active', 'expired', 'revoked')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (school_id, feature_id, academic_year, term),
  foreign key (order_id, school_id)
    references school_feature_orders(id, school_id) on delete restrict,
  foreign key (order_item_id, school_id)
    references school_feature_order_items(id, school_id) on delete restrict
);

create index if not exists school_feature_subscriptions_active_idx
  on school_feature_subscriptions(school_id, status, expires_at);


create table if not exists school_feature_order_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  order_id uuid not null,
  event_type text not null
    check (event_type in ('created', 'items_changed', 'payment_submitted', 'approved', 'rejected', 'cancelled', 'expired')),
  actor_user_id uuid references users(id) on delete set null,
  note text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (order_id, school_id)
    references school_feature_orders(id, school_id) on delete restrict
);

create index if not exists school_feature_order_events_order_idx
  on school_feature_order_events(school_id, order_id, created_at);


-- School-owned billing records are protected by the same transaction-local
-- tenant context as academic data. Platform review APIs must enter the target
-- school context before reading or changing a particular order.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'school_feature_orders',
    'school_feature_order_items',
    'school_feature_subscriptions',
    'school_feature_order_events'
  ] loop
    execute format('alter table %I enable row level security', table_name);
    execute format('alter table %I force row level security', table_name);
    execute format(
      'drop policy if exists %I on %I',
      table_name || '_tenant_policy',
      table_name
    );
    execute format(
      'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      table_name || '_tenant_policy',
      table_name
    );
  end loop;
end $$;
