-- Nextech SMS: tenant-consistent relationships for operational and report records.
-- Prerequisite: 20261207 tenant foundation and 20261210 core tenant foreign keys.
-- Staged only. Do not execute without disposable PostgreSQL validation and approval.

begin;

do $$
declare
  target record;
  table_oid regclass;
  column_list text;
  constraint_name text;
begin
  for target in
    select * from (values
      ('announcements', array['school_id', 'id']::text[]),
      ('exam_papers', array['school_id', 'id']::text[]),
      ('assessment_sheets', array['school_id', 'id']::text[]),
      ('term_attendance_sheets', array['school_id', 'id']::text[])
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
      ('student_class_history', 'student_id', 'students', 'id', 'CASCADE'),
      ('student_class_history', 'class_id', 'classes', 'id', 'CASCADE'),
      ('student_class_history', 'to_class_id', 'classes', 'id', 'NO ACTION'),
      ('student_class_history', 'changed_by', 'school_memberships', 'user_id', 'NO ACTION'),

      ('announcements', 'class_id', 'classes', 'id', 'NO ACTION'),
      ('announcements', 'created_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('announcement_reads', 'announcement_id', 'announcements', 'id', 'CASCADE'),
      ('announcement_reads', 'user_id', 'school_memberships', 'user_id', 'CASCADE'),
      ('announcement_deliveries', 'announcement_id', 'announcements', 'id', 'CASCADE'),
      ('announcement_attachments', 'announcement_id', 'announcements', 'id', 'CASCADE'),
      ('announcement_sms', 'announcement_id', 'announcements', 'id', 'CASCADE'),
      ('announcement_audio', 'announcement_id', 'announcements', 'id', 'CASCADE'),

      ('attendance', 'student_id', 'students', 'id', 'CASCADE'),
      ('attendance', 'class_id', 'classes', 'id', 'CASCADE'),
      ('attendance', 'marked_by', 'school_memberships', 'user_id', 'NO ACTION'),

      ('exam_papers', 'teacher_id', 'school_memberships', 'user_id', 'NO ACTION'),
      ('exam_papers', 'class_id', 'classes', 'id', 'CASCADE'),
      ('exam_papers', 'subject_id', 'subjects', 'id', 'CASCADE'),
      ('exam_questions', 'paper_id', 'exam_papers', 'id', 'CASCADE'),

      ('assessment_sheets', 'class_id', 'classes', 'id', 'CASCADE'),
      ('assessment_sheets', 'subject_id', 'subjects', 'id', 'CASCADE'),
      ('assessment_sheets', 'submitted_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('assessment_sheets', 'reviewed_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('assessment_drafts', 'sheet_id', 'assessment_sheets', 'id', 'CASCADE'),
      ('assessment_drafts', 'student_id', 'students', 'id', 'CASCADE'),
      ('assessment_drafts', 'updated_by', 'school_memberships', 'user_id', 'NO ACTION'),

      ('result_corrections', 'student_id', 'students', 'id', 'NO ACTION'),
      ('result_corrections', 'class_id', 'classes', 'id', 'NO ACTION'),
      ('result_corrections', 'subject_id', 'subjects', 'id', 'NO ACTION'),
      ('result_corrections', 'changed_by', 'school_memberships', 'user_id', 'NO ACTION'),

      ('attendance_edit_requests', 'class_id', 'classes', 'id', 'CASCADE'),
      ('attendance_edit_requests', 'requested_by', 'school_memberships', 'user_id', 'CASCADE'),
      ('attendance_edit_requests', 'decided_by', 'school_memberships', 'user_id', 'NO ACTION'),

      ('report_student_development_assessments', 'student_id', 'students', 'id', 'CASCADE'),
      ('report_student_development_assessments', 'class_id', 'classes', 'id', 'CASCADE'),
      ('report_student_development_assessments', 'entered_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('report_head_teacher_comments', 'student_id', 'students', 'id', 'CASCADE'),
      ('report_head_teacher_comments', 'class_id', 'classes', 'id', 'CASCADE'),
      ('report_head_teacher_comments', 'updated_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('report_head_teacher_signatures', 'class_id', 'classes', 'id', 'CASCADE'),
      ('report_head_teacher_signatures', 'updated_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('report_head_teacher_class_comments', 'class_id', 'classes', 'id', 'CASCADE'),
      ('report_head_teacher_class_comments', 'updated_by', 'school_memberships', 'user_id', 'NO ACTION'),

      ('term_attendance_sheets', 'class_id', 'classes', 'id', 'CASCADE'),
      ('term_attendance_sheets', 'created_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('term_attendance_sheets', 'reviewed_by', 'school_memberships', 'user_id', 'NO ACTION'),
      ('term_attendance_records', 'sheet_id', 'term_attendance_sheets', 'id', 'CASCADE'),
      ('term_attendance_records', 'student_id', 'students', 'id', 'CASCADE')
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
