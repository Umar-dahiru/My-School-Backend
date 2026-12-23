-- Return a student photo storage key only for a currently valid report token
-- and only when the school has explicitly enabled public verification photos.
-- The key is consumed by the Worker and is never included in the public API response.
create or replace function report_card_verification_photo_path(p_token_hash text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $function$
  select s.photo_path
    from report_card_verification_tokens v
    join students s on s.id = v.student_id and s.school_id = v.school_id
    join report_card_settings rcs on rcs.school_id = v.school_id
   where v.token_hash = p_token_hash
     and coalesce((rcs.settings->'show'->>'verificationPhoto')::boolean, false) = true
     and s.photo_path is not null
   limit 1;
$function$;

revoke all on function report_card_verification_photo_path(text) from public;
grant execute on function report_card_verification_photo_path(text) to public;
