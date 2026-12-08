-- Nextech SMS: replace legacy global business-key uniqueness with tenant-aware keys.
-- Prerequisite: 20261207_nextech_multitenant_foundation.sql has been reviewed and applied
-- to a disposable database. This migration is staged only and must not be executed
-- against production or an existing school database without explicit authorization.

begin;

do $$
declare
  target record;
  old_constraint record;
  composite_columns text[];
  column_list text;
  constraint_name text;
  table_oid regclass;
begin
  for target in
    select * from (values
      ('classes', array['name']::text[]),
      ('subjects', array['name']::text[]),
      ('subjects', array['code']::text[]),
      ('students', array['admission_no']::text[]),
      ('teacher_assignments', array['teacher_id', 'class_id', 'subject_id', 'academic_year']::text[]),
      ('assessments', array['student_id', 'subject_id', 'term', 'academic_year']::text[]),
      ('announcement_deliveries', array['announcement_id', 'email']::text[]),
      ('attendance', array['student_id', 'attendance_date']::text[]),
      ('exam_papers', array['class_id', 'subject_id', 'academic_year', 'term']::text[]),
      ('exam_questions', array['paper_id', 'position']::text[]),
      ('assessment_sheets', array['class_id', 'subject_id', 'academic_year', 'term']::text[]),
      ('announcement_sms', array['announcement_id', 'phone']::text[]),
      ('term_attendance_sheets', array['class_id', 'academic_year', 'term']::text[])
    ) as keys(table_name, business_columns)
  loop
    table_oid := to_regclass(format('public.%I', target.table_name));
    if table_oid is null then
      raise exception 'Expected tenant-owned table % is missing', target.table_name;
    end if;

    if not exists (
      select 1
        from information_schema.columns
       where table_schema = 'public'
         and table_name = target.table_name
         and column_name = 'school_id'
    ) then
      raise exception 'Tenant column school_id is missing from %; apply the tenant foundation first', target.table_name;
    end if;

    -- Remove only a unique constraint whose complete key exactly matches the
    -- old global business key. Unrelated unique constraints are preserved.
    for old_constraint in
      select c.conname
        from pg_constraint c
       where c.conrelid = table_oid
         and c.contype = 'u'
         and (
           select array_agg(a.attname::text order by key_column.ordinality)
             from unnest(c.conkey) with ordinality as key_column(attnum, ordinality)
             join pg_attribute a
               on a.attrelid = c.conrelid
              and a.attnum = key_column.attnum
         ) = target.business_columns
    loop
      execute format('alter table %I drop constraint %I', target.table_name, old_constraint.conname);
    end loop;

    composite_columns := array['school_id']::text[] || target.business_columns;

    if not exists (
      select 1
        from pg_constraint c
       where c.conrelid = table_oid
         and c.contype = 'u'
         and (
           select array_agg(a.attname::text order by key_column.ordinality)
             from unnest(c.conkey) with ordinality as key_column(attnum, ordinality)
             join pg_attribute a
               on a.attrelid = c.conrelid
              and a.attnum = key_column.attnum
         ) = composite_columns
    ) then
      select string_agg(format('%I', column_name), ', ')
        into column_list
        from unnest(composite_columns) as columns(column_name);

      constraint_name := left(
        target.table_name || '_school_' || array_to_string(target.business_columns, '_') || '_key',
        63
      );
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
