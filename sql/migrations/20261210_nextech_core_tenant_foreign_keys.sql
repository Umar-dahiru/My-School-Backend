-- Nextech SMS: core academic composite foreign keys for tenant consistency.
-- Prerequisite: the multi-tenant foundation has added school_id to all listed
-- tables. The parent-key constraints here are required by PostgreSQL before
-- composite child-to-parent foreign keys can be installed.
-- Staged only. Do not execute without disposable PostgreSQL validation and approval.

begin;

do $$
declare
  target record;
  table_oid regclass;
  constraint_name text;
  column_list text;
begin
  for target in
    select * from (values
      ('classes', array['school_id', 'id']::text[]),
      ('subjects', array['school_id', 'id']::text[]),
      ('students', array['school_id', 'id']::text[])
    ) as parent_keys(table_name, key_columns)
  loop
    table_oid := to_regclass(format('public.%I', target.table_name));
    if table_oid is null then
      raise exception 'Expected tenant parent table % is missing', target.table_name;
    end if;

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
         ) = target.key_columns
    ) then
      select string_agg(format('%I', column_name), ', ')
        into column_list
        from unnest(target.key_columns) as columns(column_name);
      constraint_name := target.table_name || '_school_id_id_key';
      execute format(
        'alter table %I add constraint %I unique (%s)',
        target.table_name,
        constraint_name,
        column_list
      );
    end if;
  end loop;
end $$;

do $$
declare
  relation record;
  child_oid regclass;
  parent_oid regclass;
  child_columns text[];
  parent_columns text[];
  column_list text;
  referenced_columns text;
  constraint_name text;
begin
  for relation in
    select * from (values
      ('classes', 'class_teacher_id', 'school_memberships', 'user_id', 'SET NULL (class_teacher_id)'),
      ('class_subjects', 'class_id', 'classes', 'id', 'CASCADE'),
      ('class_subjects', 'subject_id', 'subjects', 'id', 'CASCADE'),
      ('students', 'class_id', 'classes', 'id', 'RESTRICT'),
      ('students', 'elective_subject_id', 'subjects', 'id', 'SET NULL (elective_subject_id)'),
      ('teacher_assignments', 'teacher_id', 'school_memberships', 'user_id', 'CASCADE'),
      ('teacher_assignments', 'class_id', 'classes', 'id', 'CASCADE'),
      ('teacher_assignments', 'subject_id', 'subjects', 'id', 'CASCADE'),
      ('assessments', 'student_id', 'students', 'id', 'CASCADE'),
      ('assessments', 'class_id', 'classes', 'id', 'RESTRICT'),
      ('assessments', 'subject_id', 'subjects', 'id', 'RESTRICT'),
      ('school_teacher_profiles', 'user_id', 'school_memberships', 'user_id', 'CASCADE')
    ) as tenant_relations(child_table, child_column, parent_table, parent_column, delete_action)
  loop
    child_oid := to_regclass(format('public.%I', relation.child_table));
    parent_oid := to_regclass(format('public.%I', relation.parent_table));
    if child_oid is null or parent_oid is null then
      raise exception 'Tenant relationship table is missing: %.% -> %.%',
        relation.child_table, relation.child_column, relation.parent_table, relation.parent_column;
    end if;

    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = relation.child_table
         and column_name in ('school_id', relation.child_column)
      having count(*) = 2
    ) or not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = relation.parent_table
         and column_name in ('school_id', relation.parent_column)
      having count(*) = 2
    ) then
      raise exception 'Composite tenant columns are missing for %.% -> %.%',
        relation.child_table, relation.child_column, relation.parent_table, relation.parent_column;
    end if;

    child_columns := array['school_id', relation.child_column]::text[];
    parent_columns := array['school_id', relation.parent_column]::text[];

    if not exists (
      select 1
        from pg_constraint c
       where c.conrelid = child_oid
         and c.confrelid = parent_oid
         and c.contype = 'f'
         and (
           select array_agg(a.attname::text order by key_column.ordinality)
             from unnest(c.conkey) with ordinality as key_column(attnum, ordinality)
             join pg_attribute a
               on a.attrelid = c.conrelid
              and a.attnum = key_column.attnum
         ) = child_columns
         and (
           select array_agg(a.attname::text order by key_column.ordinality)
             from unnest(c.confkey) with ordinality as key_column(attnum, ordinality)
             join pg_attribute a
               on a.attrelid = c.confrelid
              and a.attnum = key_column.attnum
         ) = parent_columns
    ) then
      select string_agg(format('%I', column_name), ', ')
        into column_list
        from unnest(child_columns) as columns(column_name);
      select string_agg(format('%I', column_name), ', ')
        into referenced_columns
        from unnest(parent_columns) as columns(column_name);
      constraint_name := left(
        relation.child_table || '_' || relation.child_column || '_school_fk',
        63
      );

      execute format(
        'alter table %I add constraint %I foreign key (%s) references %I (%s) on delete %s deferrable initially deferred',
        relation.child_table,
        constraint_name,
        column_list,
        relation.parent_table,
        referenced_columns,
        relation.delete_action
      );
    end if;
  end loop;
end $$;

commit;
