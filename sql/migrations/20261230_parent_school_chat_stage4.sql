-- Parent-school chat stage 4: moderation, quiet hours, unread state and retention cleanup.
begin;

alter table parent_school_chat_conversations
  add column if not exists last_parent_read_at timestamptz,
  add column if not exists last_staff_read_at timestamptz;

create table if not exists parent_school_chat_blocks (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null,
  conversation_id uuid not null,
  blocker_kind text not null check (blocker_kind in ('parent', 'staff')),
  blocker_parent_id uuid references parent_accounts(id) on delete restrict,
  blocker_user_id uuid references users(id) on delete restrict,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (school_id, conversation_id)
    references parent_school_chat_conversations(school_id, id) on delete restrict,
  check (
    (blocker_kind = 'parent' and blocker_parent_id is not null and blocker_user_id is null)
    or (blocker_kind = 'staff' and blocker_user_id is not null and blocker_parent_id is null)
  )
);
create unique index if not exists parent_school_chat_parent_block_unique
  on parent_school_chat_blocks(school_id, conversation_id, blocker_parent_id)
  where blocker_kind = 'parent';
create unique index if not exists parent_school_chat_staff_block_unique
  on parent_school_chat_blocks(school_id, conversation_id, blocker_user_id)
  where blocker_kind = 'staff';
create index if not exists parent_school_chat_blocks_active_idx
  on parent_school_chat_blocks(school_id, conversation_id) where active = true;

create table if not exists parent_school_chat_reports (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  reporter_kind text not null check (reporter_kind in ('parent', 'staff')),
  reporter_parent_id uuid references parent_accounts(id) on delete restrict,
  reporter_user_id uuid references users(id) on delete restrict,
  reason text not null check (length(trim(reason)) between 3 and 200),
  details text not null default '' check (length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  reviewed_by uuid references users(id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (school_id, conversation_id)
    references parent_school_chat_conversations(school_id, id) on delete restrict,
  foreign key (school_id, message_id)
    references parent_school_chat_messages(school_id, id) on delete restrict,
  check (
    (reporter_kind = 'parent' and reporter_parent_id is not null and reporter_user_id is null)
    or (reporter_kind = 'staff' and reporter_user_id is not null and reporter_parent_id is null)
  )
);
create index if not exists parent_school_chat_reports_review_idx
  on parent_school_chat_reports(school_id, status, created_at desc);

create table if not exists parent_school_chat_preferences (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  actor_kind text not null check (actor_kind in ('parent', 'staff')),
  parent_id uuid references parent_accounts(id) on delete restrict,
  user_id uuid references users(id) on delete restrict,
  quiet_hours_enabled boolean not null default false,
  quiet_start time not null default '21:00',
  quiet_end time not null default '07:00',
  time_zone text not null default 'Africa/Lagos',
  updated_at timestamptz not null default now(),
  check (
    (actor_kind = 'parent' and parent_id is not null and user_id is null)
    or (actor_kind = 'staff' and user_id is not null and parent_id is null)
  )
);
create unique index if not exists parent_school_chat_parent_preferences_unique
  on parent_school_chat_preferences(school_id, parent_id) where actor_kind = 'parent';
create unique index if not exists parent_school_chat_staff_preferences_unique
  on parent_school_chat_preferences(school_id, user_id) where actor_kind = 'staff';

alter table parent_school_chat_blocks enable row level security;
alter table parent_school_chat_blocks force row level security;
drop policy if exists parent_school_chat_blocks_tenant_policy on parent_school_chat_blocks;
create policy parent_school_chat_blocks_tenant_policy
  on parent_school_chat_blocks
  using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table parent_school_chat_reports enable row level security;
alter table parent_school_chat_reports force row level security;
drop policy if exists parent_school_chat_reports_tenant_policy on parent_school_chat_reports;
create policy parent_school_chat_reports_tenant_policy
  on parent_school_chat_reports
  using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table parent_school_chat_preferences enable row level security;
alter table parent_school_chat_preferences force row level security;
drop policy if exists parent_school_chat_preferences_tenant_policy on parent_school_chat_preferences;
create policy parent_school_chat_preferences_tenant_policy
  on parent_school_chat_preferences
  using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

grant select, insert, update on parent_school_chat_blocks, parent_school_chat_reports, parent_school_chat_preferences to nextech_worker;
grant select, insert, update on parent_school_chat_blocks, parent_school_chat_reports, parent_school_chat_preferences to nextech_api;

-- Retention is the only permitted message deletion path. App roles receive
-- EXECUTE only; they still have no direct DELETE privilege on chat tables.
create or replace function cleanup_parent_school_chat_expired()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  removed_count integer;
begin
  delete from public.parent_school_chat_messages
   where expires_at <= now();
  get diagnostics removed_count = row_count;
  return removed_count;
end;
$$;
revoke all on function cleanup_parent_school_chat_expired() from public;
grant execute on function cleanup_parent_school_chat_expired() to nextech_worker;
grant execute on function cleanup_parent_school_chat_expired() to nextech_api;

commit;
