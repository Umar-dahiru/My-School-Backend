-- Preserve historical QR links and explicitly revoke them when report data changes.
-- Existing token hashes and rows are retained; no plaintext tokens are stored.

alter table public.report_card_verification_tokens
  add column if not exists revoked_at timestamptz,
  add column if not exists revocation_reason text;

alter table public.report_card_verification_tokens
  drop constraint if exists report_card_verification_toke_school_id_student_id_class_id_key;

create index if not exists report_card_verification_tokens_report_issued_idx
  on public.report_card_verification_tokens
    (school_id, student_id, class_id, academic_year, term, issued_at desc);

drop function if exists public.report_card_verification_lookup(text);

create function public.report_card_verification_lookup(p_token_hash text)
returns table (
  school_name text, student_name text, class_name text, term text,
  academic_year text, issued_at timestamptz, brand_color text, revoked_at timestamptz
)
language sql stable security definer
set search_path = public, pg_temp
set row_security = off
as $function$
  select v.school_name, v.student_name, v.class_name, v.term, v.academic_year,
         v.issued_at,
         case when rcs.settings #>> '{look,accent}' ~ '^#[0-9A-Fa-f]{6}$'
              then rcs.settings #>> '{look,accent}' else null end,
         v.revoked_at
    from public.report_card_verification_tokens v
    left join public.report_card_settings rcs on rcs.school_id = v.school_id
   where v.token_hash = p_token_hash
   limit 1;
$function$;

revoke all on function public.report_card_verification_lookup(text) from public;
grant execute on function public.report_card_verification_lookup(text) to public;

create or replace function public.revoke_report_verification_tokens(
  p_school_id uuid, p_class_id uuid, p_year text, p_term text,
  p_student_id uuid default null, p_reason text default 'report_data_changed'
) returns integer
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
declare affected integer;
begin
  update public.report_card_verification_tokens
     set revoked_at = coalesce(revoked_at, now()),
         revocation_reason = coalesce(revocation_reason, p_reason)
   where school_id = p_school_id and class_id = p_class_id
     and academic_year = p_year and term = p_term
     and (p_student_id is null or student_id = p_student_id)
     and revoked_at is null;
  get diagnostics affected = row_count;
  return affected;
end;
$function$;

revoke all on function public.revoke_report_verification_tokens(uuid,uuid,text,text,uuid,text) from public;

-- Hard cap: 100 issued links for one student's report period. Reaching the cap
-- blocks new issuance instead of silently invalidating any earlier printout.
create or replace function public.enforce_report_verification_token_cap()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
declare report_key text; existing_count integer;
begin
  report_key = concat_ws(':', new.school_id, new.student_id, new.class_id, new.academic_year, new.term);
  perform pg_advisory_xact_lock(hashtextextended(report_key, 0));
  select count(*) into existing_count
    from public.report_card_verification_tokens
   where school_id = new.school_id and student_id = new.student_id
     and class_id = new.class_id and academic_year = new.academic_year and term = new.term;
  if existing_count >= 100 then
    raise exception 'This report has reached the maximum of 100 verification links.'
      using errcode = '54000';
  end if;
  return new;
end;
$function$;

revoke all on function public.enforce_report_verification_token_cap() from public;

create trigger report_verification_token_cap_before_insert
before insert on public.report_card_verification_tokens
for each row execute function public.enforce_report_verification_token_cap();

-- Score changes can affect both the student's result and every classmate's position.
create or replace function public.revoke_verification_after_assessment_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
begin
  if tg_op = 'INSERT' then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,null,'scores_changed');
    return new;
  elsif tg_op = 'DELETE' then
    perform public.revoke_report_verification_tokens(old.school_id,old.class_id,old.academic_year,old.term,null,'scores_changed');
    return old;
  elsif row(new.ca1,new.ca2,new.ca3,new.exam,new.total)
        is distinct from row(old.ca1,old.ca2,old.ca3,old.exam,old.total) then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,null,'scores_changed');
  end if;
  return new;
end;
$function$;

create trigger report_verification_assessment_change
after insert or update or delete on public.assessments
for each row execute function public.revoke_verification_after_assessment_change();

-- Development ratings/comments revoke only when the rendered values actually change.
create or replace function public.revoke_verification_after_development_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
begin
  if tg_op = 'INSERT' then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,new.student_id,'development_assessment_changed');
    return new;
  elsif tg_op = 'DELETE' then
    perform public.revoke_report_verification_tokens(old.school_id,old.class_id,old.academic_year,old.term,old.student_id,'development_assessment_changed');
    return old;
  elsif row(new.ratings,new.teacher_comment)
        is distinct from row(old.ratings,old.teacher_comment) then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,new.student_id,'development_assessment_changed');
  end if;
  return new;
end;
$function$;

create trigger report_verification_development_change
after insert or update or delete on public.report_student_development_assessments
for each row execute function public.revoke_verification_after_development_change();

-- Term attendance changes are period-specific.
create or replace function public.revoke_verification_after_term_attendance_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
declare sh record;
begin
  if tg_op = 'INSERT' then
    select school_id,class_id,academic_year,term into sh
      from public.term_attendance_sheets where id = new.sheet_id;
    if found then perform public.revoke_report_verification_tokens(sh.school_id,sh.class_id,sh.academic_year,sh.term,new.student_id,'attendance_changed'); end if;
    return new;
  elsif tg_op = 'DELETE' then
    select school_id,class_id,academic_year,term into sh
      from public.term_attendance_sheets where id = old.sheet_id;
    if found then perform public.revoke_report_verification_tokens(sh.school_id,sh.class_id,sh.academic_year,sh.term,old.student_id,'attendance_changed'); end if;
    return old;
  elsif row(new.present,new.absent,new.late,new.excused)
        is distinct from row(old.present,old.absent,old.late,old.excused) then
    select school_id,class_id,academic_year,term into sh
      from public.term_attendance_sheets where id = new.sheet_id;
    if found then perform public.revoke_report_verification_tokens(sh.school_id,sh.class_id,sh.academic_year,sh.term,new.student_id,'attendance_changed'); end if;
  end if;
  return new;
end;
$function$;

create trigger report_verification_term_attendance_change
after insert or update or delete on public.term_attendance_records
for each row execute function public.revoke_verification_after_term_attendance_change();

create or replace function public.revoke_verification_after_term_attendance_sheet_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
begin
  if row(new.total_school_days,new.academic_year,new.term,new.class_id)
     is distinct from row(old.total_school_days,old.academic_year,old.term,old.class_id) then
    perform public.revoke_report_verification_tokens(old.school_id,old.class_id,old.academic_year,old.term,null,'attendance_changed');
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,null,'attendance_changed');
  end if;
  return new;
end;
$function$;

create trigger report_verification_term_attendance_sheet_change
after update on public.term_attendance_sheets
for each row execute function public.revoke_verification_after_term_attendance_sheet_change();

-- Official teacher comments and class/session signatures are part of the issued report.
create or replace function public.revoke_verification_after_head_teacher_comment_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
begin
  if tg_op = 'INSERT' then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,new.student_id,'report_comment_changed'); return new;
  elsif tg_op = 'DELETE' then
    perform public.revoke_report_verification_tokens(old.school_id,old.class_id,old.academic_year,old.term,old.student_id,'report_comment_changed'); return old;
  elsif new.comment is distinct from old.comment then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,new.student_id,'report_comment_changed');
  end if;
  return new;
end;
$function$;

create trigger report_verification_head_teacher_comment_change
after insert or update or delete on public.report_head_teacher_comments
for each row execute function public.revoke_verification_after_head_teacher_comment_change();

create or replace function public.revoke_verification_after_class_comment_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
begin
  if tg_op = 'INSERT' then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,null,'report_comment_changed');
    return new;
  elsif tg_op = 'DELETE' then
    perform public.revoke_report_verification_tokens(old.school_id,old.class_id,old.academic_year,old.term,null,'report_comment_changed');
    return old;
  elsif new.comment is distinct from old.comment then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,null,'report_comment_changed');
  end if;
  return new;
end;
$function$;

create trigger report_verification_head_teacher_class_comment_change
after insert or update or delete on public.report_head_teacher_class_comments
for each row execute function public.revoke_verification_after_class_comment_change();

create or replace function public.revoke_verification_after_head_teacher_signature_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
begin
  if tg_op = 'INSERT' then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,null,'report_signature_changed'); return new;
  elsif tg_op = 'DELETE' then
    perform public.revoke_report_verification_tokens(old.school_id,old.class_id,old.academic_year,old.term,null,'report_signature_changed'); return old;
  elsif row(new.head_teacher_name,new.signature) is distinct from row(old.head_teacher_name,old.signature) then
    perform public.revoke_report_verification_tokens(new.school_id,new.class_id,new.academic_year,new.term,null,'report_signature_changed');
  end if;
  return new;
end;
$function$;

create trigger report_verification_head_teacher_signature_change
after insert or update or delete on public.report_head_teacher_signatures
for each row execute function public.revoke_verification_after_head_teacher_signature_change();

-- Daily attendance feeds Third Term promotion recommendations.
create or replace function public.revoke_verification_after_daily_attendance_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
declare sid uuid; cid uuid; student uuid; changed_date date; year_value text;
begin
  if tg_op = 'DELETE' then
    sid=old.school_id; cid=old.class_id; student=old.student_id; changed_date=old.attendance_date;
  elsif tg_op = 'UPDATE' then
    if row(new.status,new.class_id,new.attendance_date,new.student_id)
       is not distinct from row(old.status,old.class_id,old.attendance_date,old.student_id) then return new; end if;
    sid=new.school_id; cid=new.class_id; student=new.student_id; changed_date=new.attendance_date;
  else
    sid=new.school_id; cid=new.class_id; student=new.student_id; changed_date=new.attendance_date;
  end if;
  select academic_year into year_value from public.settings where school_id=sid;
  if year_value ~ '^[0-9]{4}/[0-9]{4}$'
     and changed_date between make_date(split_part(year_value,'/',1)::integer,9,1)
                          and make_date(split_part(year_value,'/',2)::integer,8,31) then
    perform public.revoke_report_verification_tokens(sid,cid,year_value,'Third Term',student,'attendance_changed');
  end if;
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$function$;

create trigger report_verification_daily_attendance_change
after insert or update or delete on public.attendance
for each row execute function public.revoke_verification_after_daily_attendance_change();

-- Student identity, class assignment and elective changes affect the printed report
-- and may change class positions. Revoke the student's and affected class' tokens.
create or replace function public.revoke_verification_after_student_report_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
declare report record;
begin
  if row(new.full_name,new.admission_no,new.gender,new.class_id,new.status,new.elective_subject_id)
     is not distinct from row(old.full_name,old.admission_no,old.gender,old.class_id,old.status,old.elective_subject_id) then return new; end if;
  if row(new.class_id,new.status,new.elective_subject_id)
     is distinct from row(old.class_id,old.status,old.elective_subject_id) then
    for report in
      select distinct school_id,class_id,academic_year,term
        from public.report_card_verification_tokens
       where school_id = old.school_id and (student_id = old.id or class_id = old.class_id or class_id = new.class_id)
         and revoked_at is null
    loop
      perform public.revoke_report_verification_tokens(report.school_id,report.class_id,report.academic_year,report.term,null,'student_roster_changed');
    end loop;
  else
    update public.report_card_verification_tokens
       set revoked_at=coalesce(revoked_at,now()),
           revocation_reason=coalesce(revocation_reason,'student_profile_changed')
     where school_id=old.school_id and student_id=old.id and revoked_at is null;
  end if;
  return new;
end;
$function$;

create trigger report_verification_student_report_change
after update on public.students
for each row execute function public.revoke_verification_after_student_report_change();

     and changed_date between make_date(split_part(year_value,'/',1)::integer,9,1)
                          and make_date(split_part(year_value,'/',2)::integer,8,31) then
    perform public.revoke_report_verification_tokens(sid,cid,year_value,'Third Term',student,'attendance_changed');
  end if;
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$function$;

create trigger report_verification_daily_attendance_change
after insert or update or delete on public.attendance
for each row execute function public.revoke_verification_after_daily_attendance_change();

-- Student identity, class assignment and elective changes affect the printed report
-- and may change class positions. Revoke the student's and affected class' tokens.
create or replace function public.revoke_verification_after_student_report_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $function$
declare report record;
begin
  if row(new.full_name,new.admission_no,new.gender,new.class_id,new.status,new.elective_subject_id)
     is not distinct from row(old.full_name,old.admission_no,old.gender,old.class_id,old.status,old.elective_subject_id) then return new; end if;
  for report in
    select distinct school_id,class_id,academic_year,term
      from public.report_card_verification_tokens
     where school_id = old.school_id and (student_id = old.id or class_id = old.class_id or class_id = new.class_id)
       and revoked_at is null
  loop
    perform public.revoke_report_verification_tokens(report.school_id,report.class_id,report.academic_year,report.term,null,'student_roster_changed');
  end loop;
  return new;
end;
$function$;

create trigger report_verification_student_report_change
after update on public.students
for each row execute function public.revoke_verification_after_student_report_change();
