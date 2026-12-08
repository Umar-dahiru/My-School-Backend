-- Shared Gemini request counters across all Nextech schools and API instances.
-- The table contains no school or user data. A transaction-local, narrowly
-- scoped app.ai_quota_context flag is required for every read/write.
-- STAGED ONLY: apply after 20261214_nextech_ai_assistant.sql in disposable CI first.

begin;

create table if not exists ai_platform_quota_buckets (
  provider text not null check (provider = 'gemini'),
  model text not null check (model = 'gemini-3.8-flash'),
  bucket_type text not null check (bucket_type in ('minute', 'day')),
  bucket_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (provider, model, bucket_type, bucket_start)
);

alter table ai_platform_quota_buckets enable row level security;
alter table ai_platform_quota_buckets force row level security;

drop policy if exists ai_platform_quota_context_policy on ai_platform_quota_buckets;
create policy ai_platform_quota_context_policy on ai_platform_quota_buckets
  using (current_setting('app.ai_quota_context', true) = 'true')
  with check (current_setting('app.ai_quota_context', true) = 'true');

commit;
