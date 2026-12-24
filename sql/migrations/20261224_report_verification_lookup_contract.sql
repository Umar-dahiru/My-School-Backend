-- Repair the public report verification lookup contract.
-- The Worker selects issued_at and the school report-card accent; the previous
-- live function may still expose average from the original migration.
-- Drop/recreate is required because PostgreSQL cannot change TABLE return columns
-- with CREATE OR REPLACE FUNCTION.
drop function if exists public.report_card_verification_lookup(text);

create function public.report_card_verification_lookup(p_token_hash text)
returns table (
  school_name text,
  student_name text,
  class_name text,
  term text,
  academic_year text,
  issued_at timestamptz,
  brand_color text
)
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $function$
  select
    v.school_name,
    v.student_name,
    v.class_name,
    v.term,
    v.academic_year,
    v.issued_at,
    case
      when rcs.settings #>> '{look,accent}' ~ '^#[0-9A-Fa-f]{6}$'
        then rcs.settings #>> '{look,accent}'
      else null
    end as brand_color
  from public.report_card_verification_tokens v
  left join public.report_card_settings rcs
    on rcs.school_id = v.school_id
  where v.token_hash = p_token_hash
  limit 1;
$function$;

revoke all on function public.report_card_verification_lookup(text) from public;
grant execute on function public.report_card_verification_lookup(text) to public;
