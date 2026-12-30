-- Parent-school chat stage 1: tenant-owned conversations and messages.
-- Additive only. No message deletion endpoint or DELETE grant is introduced.
begin;

create table if not exists parent_school_chat_conversations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  parent_id uuid not null references parent_accounts(id) on delete restrict,
  student_id uuid not null,
  recipient_kind text not null check (recipient_kind in ('teacher', 'office')),
  recipient_user_id uuid references users(id) on delete restrict,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, id),
  foreign key (school_id, student_id)
    references students(school_id, id) on delete restrict,
  check (
    (recipient_kind = 'teacher' and recipient_user_id is not null)
    or (recipient_kind = 'office' and recipient_user_id is null)
  )
);

create unique index if not exists parent_school_chat_teacher_thread_unique
  on parent_school_chat_conversations
    (school_id, parent_id, student_id, recipient_user_id)
  where recipient_kind = 'teacher';

create unique index if not exists parent_school_chat_office_thread_unique
  on parent_school_chat_conversations (school_id, parent_id, student_id)
  where recipient_kind = 'office';

create index if not exists parent_school_chat_parent_threads_idx
  on parent_school_chat_conversations (school_id, parent_id, updated_at desc);

create index if not exists parent_school_chat_staff_threads_idx
  on parent_school_chat_conversations (school_id, recipient_user_id, updated_at desc)
  where recipient_user_id is not null;

create table if not exists parent_school_chat_messages (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null,
  conversation_id uuid not null,
  sender_kind text not null check (sender_kind in ('parent', 'staff')),
  sender_parent_id uuid references parent_accounts(id) on delete restrict,
  sender_user_id uuid references users(id) on delete restrict,
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '90 days'),
  unique (school_id, id),
  foreign key (school_id, conversation_id)
    references parent_school_chat_conversations(school_id, id) on delete restrict,
  check (
    (sender_kind = 'parent' and sender_parent_id is not null and sender_user_id is null)
    or (sender_kind = 'staff' and sender_user_id is not null and sender_parent_id is null)
  )
);

create index if not exists parent_school_chat_messages_thread_idx
  on parent_school_chat_messages (school_id, conversation_id, created_at, id);

create index if not exists parent_school_chat_messages_expiry_idx
  on parent_school_chat_messages (expires_at);

insert into saas_features (feature_key, name, description, price_per_term, currency, is_active)
values (
  'parent_school_chat',
  'Parent-School Chat',
  'Private conversations between approved parents and their child’s teacher or school office.',
  0,
  'NGN',
  false
)
on conflict (feature_key) do nothing;

do $
declare table_name text;
begin
  foreach table_name in array array[
    'parent_school_chat_conversations',
    'parent_school_chat_messages'
  ] loop
    execute format('alter table %I enable row level security', table_name);
    execute format('alter table %I force row level security', table_name);
    execute format('drop policy if exists %I on %I', table_name || '_tenant_policy', table_name);
    execute format(
      'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      table_name || '_tenant_policy', table_name
    );
  end loop;
end $$;

alter table parent_school_chat_conversations enable row level security;
alter table parent_school_chat_conversations force row level security;
drop policy if exists parent_school_chat_conversations_tenant_policy on parent_school_chat_conversations;
create policy parent_school_chat_conversations_tenant_policy
  on parent_school_chat_conversations
  using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

alter table parent_school_chat_messages enable row level security;
alter table parent_school_chat_messages force row level security;
drop policy if exists parent_school_chat_messages_tenant_policy on parent_school_chat_messages;
create policy parent_school_chat_messages_tenant_policy
  on parent_school_chat_messages
  using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

grant select, insert, update on parent_school_chat_conversations, parent_school_chat_messages to nextech_worker;
grant select, insert, update on parent_school_chat_conversations, parent_school_chat_messages to nextech_api;
commit;
