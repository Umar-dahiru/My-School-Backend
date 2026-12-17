-- Nextech SMS: tenant-scoped primary keys for association tables.
-- Prerequisite: 20261207 tenant foundation has added and backfilled school_id.
-- Configuration and report primary keys are already converted by that foundation.
-- Staged only. Do not execute without disposable PostgreSQL validation and approval.

begin;

do $$
declare
  target record;
  table_oid regclass;
  existing_pk record;
  column_list text;
begin
  for target in
    select * from (values
      ('class_subjects', array['class_id', 'subject_id']::text[], array['school_id', 'class_id', 'subject_id']::text[], 'class_subjects_school_pkey'),
      ('announcement_reads', array['announcement_id', 'user_id']::text[], array['school_id', 'announcement_id', 'user_id']::text[], 'announcement_reads_school_pkey'),
      ('assessment_drafts', array['sheet_id', 'student_id']::text[], array['school_id', 'sheet_id', 'student_id']::text[], 'assessment_drafts_school_pkey'),
      ('term_attendance_records', array['sheet_id', 'student_id']::text[], array['school_id', 'sheet_id', 'student_id']::text[], 'term_attendance_records_school_pkey')
    ) as keys(table_name, legacy_pk_columns, tenant_pk_columns, new_constraint_name)
  loop
    table_oid := to_regclass(format('public.%I', target.table_name));
    if table_oid is null then
      raise exception 'Expected tenant association table % is missing', target.table_name;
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
      if existing_pk.columns = target.tenant_pk_columns then
        continue;
      end if;
      if existing_pk.columns <> target.legacy_pk_columns then
        raise exception 'Unexpected primary key on %: expected % or %, found %',
          target.table_name, target.legacy_pk_columns, target.tenant_pk_columns, existing_pk.columns;
      end if;
      execute format('alter table %I drop constraint %I', target.table_name, existing_pk.conname);
    end if;

    select string_agg(format('%I', column_name), ', ')
      into column_list
      from unnest(target.tenant_pk_columns) as columns(column_name);
    execute format(
      'alter table %I add constraint %I primary key (%s)',
      target.table_name,
      target.new_constraint_name,
      column_list
    );
  end loop;
end $$;

commit;
