-- Public report verification must not expose academic averages.
-- The existing row's token_hash is replaced on re-issue, which invalidates
-- every previously printed QR token for the same student/class/period.
drop function if exists report_card_verification_lookup(text);

create function report_card_verification_lookup(p_token_hash text)
returns table (
  school_name text,
  student_name text,
  class_name text,
  term text,
  academic_year text,
  issued_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $function$
  select v.school_name,v.student_name,v.class_name,v.term,v.academic_year,v.issued_at
    from report_card_verification_tokens v
   where v.token_hash = p_token_hash
   limit 1;
$function$;

revoke all on function report_card_verification_lookup(text) from public;
grant execute on function report_card_verification_lookup(text) to public;
