-- Opaque, bearer-token verification for issued report cards. Only a SHA-256 token hash is stored.
create table if not exists report_card_verification_tokens (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  student_id uuid not null,
  class_id uuid not null,
  academic_year text not null,
  term text not null check (term in ('First Term','Second Term','Third Term')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  school_name text not null,
  student_name text not null,
  class_name text not null,
  average numeric(6,2),
  issued_at timestamptz not null default now(),
  unique (school_id,student_id,class_id,academic_year,term)
);

alter table report_card_verification_tokens enable row level security;
alter table report_card_verification_tokens force row level security;
drop policy if exists report_card_verification_tokens_tenant_policy on report_card_verification_tokens;
create policy report_card_verification_tokens_tenant_policy
  on report_card_verification_tokens
  using (school_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id',true),'')::uuid);

-- Public verification exposes only the fields intentionally approved for a report check.
create or replace function report_card_verification_lookup(p_token_hash text)
returns table (
  school_name text,
  student_name text,
  class_name text,
  term text,
  academic_year text,
  average numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $function$
  select v.school_name,v.student_name,v.class_name,v.term,v.academic_year,v.average
    from report_card_verification_tokens v
   where v.token_hash = p_token_hash
   limit 1;
$function$;
revoke all on function report_card_verification_lookup(text) from public;
grant execute on function report_card_verification_lookup(text) to public;
