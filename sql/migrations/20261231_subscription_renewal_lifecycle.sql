-- Subscription renewal lifecycle, invoice snapshots, manual payment review and in-app notices.
-- Additive only: never delete school records, photos, reports or verification tokens.
begin;

alter table schools
  add column if not exists trial_extended_at timestamptz,
  add column if not exists trial_extended_by uuid references users(id) on delete set null;

alter table school_subscriptions
  add column if not exists admin_suspended_at timestamptz,
  add column if not exists admin_suspended_by uuid references users(id) on delete set null,
  add column if not exists admin_suspend_reason text not null default '',
  add column if not exists pending_tier_id uuid references tiers(id) on delete restrict;

alter table billing_quotes
  add column if not exists invoice_number text,
  add column if not exists payment_reference text,
  add column if not exists due_date date,
  add column if not exists period_end_date date,
  add column if not exists issued_at timestamptz;

alter table billing_quotes drop constraint if exists billing_quotes_status_check;
alter table billing_quotes add constraint billing_quotes_status_check
  check (status in ('quoted', 'invoiced', 'payment_submitted', 'paid', 'expired', 'cancelled'));

alter table payments
  add column if not exists receipt_number text,
  add column if not exists receipt_issued_at timestamptz;

create sequence if not exists subscription_invoice_number_seq;
create sequence if not exists subscription_receipt_number_seq;

create unique index if not exists billing_quotes_invoice_number_unique
  on billing_quotes(invoice_number) where invoice_number is not null;
create unique index if not exists billing_quotes_payment_reference_unique
  on billing_quotes(payment_reference) where payment_reference is not null;
create unique index if not exists payments_receipt_number_unique
  on payments(receipt_number) where receipt_number is not null;
create unique index if not exists payments_one_waiting_per_invoice
  on payments(quote_id) where status = 'pending_review';

create table if not exists school_notifications (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  target_user_id uuid not null references users(id) on delete restrict,
  kind text not null check (kind in ('subscription_trial', 'subscription_due', 'subscription_grace', 'subscription_read_only', 'subscription_payment')),
  title text not null check (length(trim(title)) between 1 and 160),
  body text not null check (length(trim(body)) between 1 and 1200),
  dedupe_key text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (school_id, target_user_id, dedupe_key)
);

create index if not exists school_notifications_user_unread_idx
  on school_notifications(school_id, target_user_id, created_at desc)
  where read_at is null;

alter table school_notifications enable row level security;
alter table school_notifications force row level security;
drop policy if exists school_notifications_tenant_policy on school_notifications;
create policy school_notifications_tenant_policy on school_notifications
  using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'nextech_worker') then
    grant select, insert, update on school_notifications to nextech_worker;
    grant usage, select on sequence subscription_invoice_number_seq, subscription_receipt_number_seq to nextech_worker;
  end if;
  if exists (select 1 from pg_roles where rolname = 'nextech_api') then
    grant select, insert, update on school_notifications to nextech_api;
    grant usage, select on sequence subscription_invoice_number_seq, subscription_receipt_number_seq to nextech_api;
  end if;
end
$grants$;

revoke delete on school_notifications from nextech_worker;

-- Apply the explicitly requested prices to future quotes only. Existing quotes
-- and subscriptions retain their immutable price snapshots.
update tiers set price_per_student_kobo = case code
  when 'tier_1' then 20000
  when 'tier_2' then 40000
  when 'tier_3' then 60000
  else price_per_student_kobo end,
  updated_at = now()
where code in ('tier_1', 'tier_2', 'tier_3');

commit;
