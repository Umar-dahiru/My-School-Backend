-- Nextech SMS: Phase 1 tenant identity and legacy-school backfill.
-- This file is intentionally NOT wired into the migration runner yet.
-- Do not execute until the complete tenant-safe query/auth rollout is ready.
-- Additive only: preserves existing IDs, records, and password hashes.

begin;

create table if not exists schools (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  school_code text not null,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint schools_school_code_format check (school_code ~ '^NXT-[A-Z0-9]{6}$')
);

create unique index if not exists schools_school_code_unique
  on schools (upper(school_code));

create table if not exists school_memberships (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('school_admin', 'teacher', 'academic_coordinator')),
  status text not null default 'active'
    check (status in ('active', 'disabled', 'invited')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, user_id),
  unique (id, school_id)
);

create index if not exists school_memberships_user_idx
  on school_memberships(user_id, status);

-- Platform-wide audit trail for SaaS operator actions (not school-owned data).
create table if not exists platform_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists platform_audit_logs_created_idx
  on platform_audit_logs(created_at desc);

create index if not exists platform_audit_logs_entity_idx
  on platform_audit_logs(entity_type, entity_id, created_at desc);

create table if not exists platform_admins (
  user_id uuid primary key references users(id) on delete cascade,
  status text not null default 'active'
    check (status in ('active', 'disabled')),
  created_at timestamptz not null default now()
);

create table if not exists school_code_history (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  previous_code text,
  new_code text not null,
  changed_by uuid references users(id) on delete set null,
  reason text not null default '',
  created_at timestamptz not null default now()
);

-- Employment details are school-owned; users remains the global sign-in identity.
create table if not exists school_teacher_profiles (
  school_id uuid not null references schools(id) on delete restrict,
  user_id uuid not null references users(id) on delete cascade,
  display_name text not null,
  phone text,
  gender text check (gender in ('Male', 'Female')),
  qualification text,
  employment_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (school_id, user_id)
);

-- Backfill a legacy single-school installation only when legacy records exist.
-- A genuinely empty Nextech installation must remain tenant-free until a school
-- is provisioned through the SaaS platform. Never create a placeholder tenant.
do $$
declare
  legacy_school_id uuid;
  legacy_school_name text;
  candidate_code text;
  has_legacy_data boolean;
begin
  select id into legacy_school_id
    from schools
   order by created_at
   limit 1;

  select exists (select 1 from settings)
      or exists (select 1 from users)
    into has_legacy_data;

  if legacy_school_id is null and has_legacy_data then
    legacy_school_name := coalesce(
      (select nullif(btrim(school_name), '') from settings order by id limit 1),
      'Legacy School'
    );

    loop
      candidate_code := 'NXT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
      exit when not exists (
        select 1 from schools where upper(school_code) = candidate_code
      );
    end loop;

    insert into schools (name, school_code)
    values (legacy_school_name, candidate_code)
    returning id into legacy_school_id;
  end if;

  if legacy_school_id is not null then
    -- Convert legacy global accounts into memberships without changing users.
    insert into school_memberships (school_id, user_id, role, status)
    select legacy_school_id,
           u.id,
           case when u.role = 'admin' then 'school_admin' else 'teacher' end,
           case when u.status = 'active' then 'active' else 'disabled' end
      from users u
    on conflict (school_id, user_id) do nothing;

    insert into school_teacher_profiles
      (school_id, user_id, display_name, phone, gender, qualification, employment_date)
    select sm.school_id, u.id, u.name, u.phone, u.gender, u.qualification, u.employment_date
      from school_memberships sm
      join users u on u.id = sm.user_id
     where sm.school_id = legacy_school_id and sm.role = 'teacher'
    on conflict (school_id, user_id) do nothing;

    insert into school_code_history (school_id, previous_code, new_code, reason)
    select s.id, null, s.school_code, 'Initial legacy-school code'
      from schools s
     where s.id = legacy_school_id
       and not exists (
         select 1 from school_code_history h where h.school_id = s.id
       );
  end if;
end $$;

-- Tenant-tag all existing legacy records. For a clean install, these tables
-- are empty and receive the NOT NULL tenant column before first provisioning.
do $$
declare
  table_name text;
  row_exists boolean;
  tenant_tables text[] := array[
    'classes', 'subjects', 'class_subjects', 'students', 'school_teacher_profiles',
    'teacher_assignments', 'assessments', 'activity_logs', 'settings',
    'student_class_history', 'announcements', 'announcement_reads',
    'announcement_deliveries', 'attendance', 'exam_papers', 'exam_questions',
    'announcement_attachments', 'assessment_sheets', 'assessment_drafts',
    'result_corrections', 'attendance_edit_requests', 'announcement_sms',
    'announcement_audio', 'report_header', 'report_periods', 'report_fees',
    'report_level_signatures', 'education_level_settings', 'report_level_layouts',
    'report_level_development_settings', 'report_student_development_assessments',
    'report_head_teacher_comments', 'report_head_teacher_signatures',
    'report_head_teacher_class_comments', 'grading_level_settings',
    'admission_level_settings', 'term_attendance_sheets', 'term_attendance_records'
  ];
  legacy_school_id uuid;
begin
  select id into legacy_school_id
    from schools
   order by created_at
   limit 1;

  foreach table_name in array tenant_tables loop
    if to_regclass(format('%I', table_name)) is not null then
      execute format('alter table %I add column if not exists school_id uuid', table_name);

      if legacy_school_id is not null then
        execute format('update %I set school_id = $1 where school_id is null', table_name)
          using legacy_school_id;
      else
        execute format('select exists (select 1 from %I limit 1)', table_name)
          into row_exists;
        if row_exists then
          raise exception 'Cannot safely tenant-scope non-empty table % without a legacy school identity', table_name;
        end if;
      end if;

      execute format('alter table %I alter column school_id set not null', table_name);

      if not exists (
        select 1 from pg_constraint
         where conname = table_name || '_school_id_fkey'
           and conrelid = to_regclass(format('%I', table_name))
      ) then
        execute format(
          'alter table %I add constraint %I foreign key (school_id) references schools(id) on delete restrict',
          table_name, table_name || '_school_id_fkey'
        );
      end if;

      execute format('create index if not exists %I on %I (school_id)',
        table_name || '_school_id_idx', table_name);
      execute format('alter table %I enable row level security', table_name);
      execute format('alter table %I force row level security', table_name);
      execute format('drop policy if exists %I on %I',
        table_name || '_school_tenant_isolation', table_name);
      execute format(
        'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
        table_name || '_school_tenant_isolation', table_name
      );
    end if;
  end loop;
end $$;

-- Convert singleton settings keys into tenant-aware keys. Existing records keep
-- their original school_id backfill; IDs and payload values are preserved.
do $$
declare
  target_table text;
  constraint_name text;
begin
  -- settings used to be a global singleton keyed by id=1.
  for constraint_name in
    select conname from pg_constraint
     where conrelid = 'settings'::regclass and contype = 'p'
  loop
    execute format('alter table settings drop constraint %I', constraint_name);
  end loop;
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'settings'::regclass and contype = 'p'
       and pg_get_constraintdef(oid) = 'PRIMARY KEY (school_id)'
  ) then
    alter table settings add constraint settings_pkey primary key (school_id);
  end if;

  foreach target_table in array array[
    'education_level_settings',
    'admission_level_settings',
    'grading_level_settings'
  ] loop
    for constraint_name in
      select conname from pg_constraint
       where conrelid = to_regclass(target_table) and contype = 'p'
    loop
      execute format('alter table %I drop constraint %I', target_table, constraint_name);
    end loop;

    if target_table = 'education_level_settings' and not exists (
      select 1 from pg_constraint where conrelid = to_regclass(target_table)
        and contype = 'p' and pg_get_constraintdef(oid) = 'PRIMARY KEY (school_id, level)'
    ) then
      alter table education_level_settings add constraint education_level_settings_pkey primary key (school_id, level);
    elsif target_table = 'admission_level_settings' and not exists (
      select 1 from pg_constraint where conrelid = to_regclass(target_table)
        and contype = 'p' and pg_get_constraintdef(oid) = 'PRIMARY KEY (school_id, level)'
    ) then
      alter table admission_level_settings add constraint admission_level_settings_pkey primary key (school_id, level);
    elsif target_table = 'grading_level_settings' and not exists (
      select 1 from pg_constraint where conrelid = to_regclass(target_table)
        and contype = 'p' and pg_get_constraintdef(oid) = 'PRIMARY KEY (school_id, level)'
    ) then
      alter table grading_level_settings add constraint grading_level_settings_pkey primary key (school_id, level);
    end if;
  end loop;
end $$;


-- Tenant-aware primary keys for report-card configuration and report records.
-- Every row was tagged with the legacy school_id above before keys are changed.
do $$
declare
  table_name text;
  pk_columns text;
  pk_name text;
  constraint_name text;
  report_keys jsonb := '{
    "report_header": "school_id",
    "report_periods": "school_id, academic_year, term",
    "report_fees": "school_id, academic_year, term, level",
    "report_level_signatures": "school_id, level",
    "report_level_layouts": "school_id, level",
    "report_level_development_settings": "school_id, level",
    "report_student_development_assessments": "school_id, student_id, class_id, academic_year, term",
    "report_head_teacher_comments": "school_id, student_id, class_id, academic_year, term",
    "report_head_teacher_signatures": "school_id, class_id, academic_year, term",
    "report_head_teacher_class_comments": "school_id, class_id, academic_year, term"
  }'::jsonb;
begin
  -- The old report_header enforced id=1 globally; remove that restriction.
  if to_regclass('report_header') is not null then
    for constraint_name in
      select conname from pg_constraint
       where conrelid = 'report_header'::regclass
         and contype = 'c' and pg_get_constraintdef(oid) like '%id = 1%'
    loop
      execute format('alter table report_header drop constraint %I', constraint_name);
    end loop;
  end if;

  for table_name in select jsonb_object_keys(report_keys) loop
    if to_regclass(table_name) is null then
      raise exception 'Expected report table % is missing', table_name;
    end if;

    for constraint_name in
      select conname from pg_constraint
       where conrelid = to_regclass(table_name) and contype = 'p'
    loop
      execute format('alter table %I drop constraint %I', table_name, constraint_name);
    end loop;

    pk_columns := report_keys ->> table_name;
    pk_name := table_name || '_pkey';
    execute format('alter table %I add constraint %I primary key (%s)',
      table_name, pk_name, pk_columns);
  end loop;
end $$;

commit;
