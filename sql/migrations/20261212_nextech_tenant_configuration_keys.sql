-- Nextech SMS: replace legacy global configuration primary keys with school-scoped keys.
-- Prerequisite: 20261207 multi-tenant foundation has added and backfilled school_id.
-- Staged only. Do not execute without disposable PostgreSQL validation and approval.

begin;

do $$
declare
  target record;
  table_oid regclass;
  existing_pk record;
  key_columns text[];
  column_list text;
  constraint_name text;
begin
  for target in
    select * from (values
      -- Report header uses a fixed legacy id=1. One header is allowed per school.
      ('settings', array['id']::text[], array['school_id']::text[], 'settings_school_key'),
      ('report_header', array['id']::text[], array['school_id']::text[], 'report_header_school_key'),
      ('report_periods', array['academic_year', 'term']::text[], array['school_id', 'academic_year', 'term']::text[], 'report_periods_school_period_key'),
      ('report_fees', array['academic_year', 'term', 'level']::text[], array['school_id', 'academic_year', 'term', 'level']::text[], 'report_fees_school_period_level_key'),
      ('report_level_signatures', array['level']::text[], array['school_id', 'level']::text[], 'report_level_signatures_school_level_key'),
      ('education_level_settings', array['level']::text[], array['school_id', 'level']::text[], 'education_level_settings_school_level_key'),
      ('report_level_layouts', array['level']::text[], array['school_id', 'level']::text[], 'report_level_layouts_school_level_key'),
      ('report_level_development_settings', array['level']::text[], array['school_id', 'level']::text[], 'report_level_development_settings_school_level_key'),
      ('grading_level_settings', array['level']::text[], array['school_id', 'level']::text[], 'grading_level_settings_school_level_key'),
      ('admission_level_settings', array['level']::text[], array['school_id', 'level']::text[], 'admission_level_settings_school_level_key'),
      ('report_student_development_assessments', array['student_id', 'class_id', 'academic_year', 'term']::text[], array['school_id', 'student_id', 'class_id', 'academic_year', 'term']::text[], 'report_student_development_school_record_key'),
      ('report_head_teacher_comments', array['student_id', 'class_id', 'academic_year', 'term']::text[], array['school_id', 'student_id', 'class_id', 'academic_year', 'term']::text[], 'report_head_teacher_comments_school_record_key'),
      ('report_head_teacher_signatures', array['class_id', 'academic_year', 'term']::text[], array['school_id', 'class_id', 'academic_year', 'term']::text[], 'report_head_teacher_signatures_school_period_key'),
      ('report_head_teacher_class_comments', array['class_id', 'academic_year', 'term']::text[], array['school_id', 'class_id', 'academic_year', 'term']::text[], 'report_head_teacher_class_comments_school_period_key'),
      ('term_attendance_records', array['sheet_id', 'student_id']::text[], array['school_id', 'sheet_id', 'student_id']::text[], 'term_attendance_records_school_record_key')
    ) as keys(table_name, legacy_pk_columns, tenant_key_columns, new_constraint_name)
  loop
    table_oid := to_regclass(format('public.%I', target.table_name));
    if table_oid is null then
      raise exception 'Expected tenant-owned configuration table % is missing', target.table_name;
    end if;

    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = target.table_name
         and column_name = 'school_id'
         and is_nullable = 'NO'
    ) then
      raise exception 'A non-null school_id column is required on %', target.table_name;
    end if;

    select c.conname,
           array_agg(a.attname::text order by key_column.ordinality) as columns
      into existing_pk
      from pg_constraint c
      cross join lateral unnest(c.conkey) with ordinality as key_column(attnum, ordinality)
      join pg_attribute a
        on a.attrelid = c.conrelid
       and a.attnum = key_column.attnum
     where c.conrelid = table_oid
       and c.contype = 'p'
     group by c.conname;

    if found then
      if existing_pk.columns <> target.legacy_pk_columns then
        raise exception 'Unexpected primary key on %: expected %, found %',
          target.table_name, target.legacy_pk_columns, existing_pk.columns;
      end if;
      execute format('alter table %I drop constraint %I', target.table_name, existing_pk.conname);
    end if;

    if not exists (
      select 1
        from pg_constraint c
       where c.conrelid = table_oid
         and c.contype in ('p', 'u')
         and (
           select array_agg(a.attname::text order by key_column.ordinality)
             from unnest(c.conkey) with ordinality as key_column(attnum, ordinality)
             join pg_attribute a
               on a.attrelid = c.conrelid
              and a.attnum = key_column.attnum
         ) = target.tenant_key_columns
    ) then
      select string_agg(format('%I', column_name), ', ')
        into column_list
        from unnest(target.tenant_key_columns) as columns(column_name);
      constraint_name := target.new_constraint_name;
      execute format(
        'alter table %I add constraint %I unique (%s)',
        target.table_name,
        constraint_name,
        column_list
      );
    end if;
  end loop;
end $$;

commit;
