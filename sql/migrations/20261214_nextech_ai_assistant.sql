-- Nextech SMS AI Assistant settings, teacher-reviewed report-comment drafts,
-- approvals, and usage metadata.
-- STAGED ONLY: requires the tenant foundation and composite tenant keys.
-- Do not execute against any existing database without an approved disposable
-- database rehearsal and explicit release authorization.

begin;

-- The legacy entities retain globally unique UUID primary keys. These
-- additional composite keys let AI records enforce same-school references
-- at the database layer as well as through tenant-scoped application queries.
create unique index if not exists students_school_id_id_unique
  on students(school_id, id);
create unique index if not exists classes_school_id_id_unique
  on classes(school_id, id);

create table if not exists ai_feature_settings (
  school_id uuid primary key references schools(id) on delete restrict,
  enabled boolean not null default false,
  policy_version text not null default '',
  opted_in_by uuid references users(id) on delete set null,
  opted_in_at timestamptz,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (
    enabled = false
    or (opted_in_at is not null and length(trim(policy_version)) > 0)
  )
);

create table if not exists ai_comment_drafts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  student_id uuid not null,
  class_id uuid not null,
  academic_year text not null check (length(trim(academic_year)) between 4 and 20),
  term text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  comment_type text not null check (comment_type in ('overall', 'subject', 'development')),
  draft_text text not null check (length(trim(draft_text)) between 1 and 1200),
  status text not null default 'draft' check (status in ('draft', 'approved', 'discarded')),
  provider text not null check (provider = 'gemini'),
  model text not null check (model = 'gemini-3.8-flash'),
  prompt_version text not null check (length(trim(prompt_version)) between 1 and 80),
  context_fingerprint char(64) not null check (context_fingerprint ~ '^[a-f0-9]{64}$'),
  created_by uuid references users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, id),
  foreign key (school_id, student_id)
    references students(school_id, id) on delete restrict,
  foreign key (school_id, class_id)
    references classes(school_id, id) on delete restrict
);

create index if not exists ai_comment_drafts_school_student_idx
  on ai_comment_drafts(school_id, student_id, academic_year, term, created_at desc);

create index if not exists ai_comment_drafts_school_creator_idx
  on ai_comment_drafts(school_id, created_by, created_at desc);


create table if not exists ai_comment_approvals (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  draft_id uuid not null,
  final_text text not null check (length(trim(final_text)) between 1 and 1200),
  approved_by uuid references users(id) on delete restrict,
  approved_at timestamptz not null default now(),
  edited boolean not null default false,
  unique (school_id, draft_id),
  foreign key (school_id, draft_id)
    references ai_comment_drafts(school_id, id) on delete restrict
);

create index if not exists ai_comment_approvals_school_approved_idx
  on ai_comment_approvals(school_id, approved_at desc);


create table if not exists ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  user_id uuid references users(id) on delete set null,
  feature_key text not null default 'ai_assistant' check (feature_key = 'ai_assistant'),
  provider text not null default 'gemini' check (provider = 'gemini'),
  model text not null default 'gemini-3.8-flash' check (model = 'gemini-3.8-flash'),
  request_status text not null
    check (request_status in ('succeeded', 'failed', 'quota_exceeded', 'blocked')),
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  error_code text not null default '' check (length(error_code) <= 80),
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_events_school_created_idx
  on ai_usage_events(school_id, created_at desc);

-- All AI records are tenant-owned. The app role receives no cross-tenant
-- policy; every request must establish app.tenant_id transaction-locally.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'ai_feature_settings',
    'ai_comment_drafts',
    'ai_comment_approvals',
    'ai_usage_events'
  ] loop
    execute format('alter table %I enable row level security', table_name);
    execute format('alter table %I force row level security', table_name);
    execute format('drop policy if exists %I on %I', table_name || '_tenant_policy', table_name);
    execute format(
      'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      table_name || '_tenant_policy',
      table_name
    );
  end loop;
end $$;

commit;
