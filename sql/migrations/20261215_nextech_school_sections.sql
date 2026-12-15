-- School-owned configurable education sections.
-- Existing Nursery/Primary/JSS/SSS values are backfilled as editable defaults;
-- existing class and student identifiers and admission numbers are preserved.

begin;

create table if not exists school_sections (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  sort_order integer not null default 0 check (sort_order >= 0),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint school_sections_school_id_id_key unique (school_id, id),
  constraint school_sections_school_name_key unique (school_id, name)
);

-- Keep the familiar starter sections for existing schools, then add any other
-- section labels already referenced by legacy tenant data.
insert into school_sections (school_id, name, sort_order)
select s.id, defaults.name, defaults.sort_order
  from schools s
 cross join (values
   ('Nursery', 10),
   ('Primary', 20),
   ('JSS', 30),
   ('SSS', 40)
 ) as defaults(name, sort_order)
on conflict (school_id, name) do nothing;

insert into school_sections (school_id, name, sort_order)
select distinct source.school_id, source.name,
       100 + row_number() over (partition by source.school_id order by source.name)::integer
  from (
    select school_id, level as name from classes
    union
    select school_id, level as name from education_level_settings
    union
    select school_id, level as name from admission_level_settings
    union
    select school_id, level as name from grading_level_settings
    union
    select school_id, level as name from report_fees
    union
    select school_id, level as name from report_level_development_settings
    union
    select school_id, level as name from report_level_layouts
    union
    select school_id, level as name from report_level_signatures
    union
    select school_id, level as name from report_student_development_assessments
    union
    select school_id, level as name from announcements where level is not null
    union
    select subjects.school_id, section_name
      from subjects
      cross join lateral unnest(subjects.levels) as section_name
  ) source
 where source.name is not null and btrim(source.name) <> ''
on conflict (school_id, name) do nothing;

-- Remove fixed Nigerian-school-stage CHECK constraints. Section membership is
-- now enforced by school_sections and the tenant-scoped foreign key below.
do $$
declare
  target_table text;
  constraint_row record;
begin
  foreach target_table in array array[
    'classes',
    'education_level_settings',
    'admission_level_settings',
    'grading_level_settings',
    'announcements',
    'report_fees',
    'report_level_development_settings',
    'report_level_layouts',
    'report_level_signatures',
    'report_student_development_assessments'
  ] loop
    if to_regclass(format('public.%I', target_table)) is not null then
      for constraint_row in
        select conname
          from pg_constraint
         where conrelid = to_regclass(format('public.%I', target_table))
           and contype = 'c'
           and pg_get_constraintdef(oid) ilike '%Nursery%'
      loop
        execute format('alter table %I drop constraint %I', target_table, constraint_row.conname);
      end loop;
    end if;
  end loop;
end $$;

alter table classes
  add constraint classes_school_section_fk
  foreign key (school_id, level)
  references school_sections (school_id, name)
  on update cascade
  on delete restrict;

alter table education_level_settings
  add constraint education_level_settings_school_section_fk
  foreign key (school_id, level)
  references school_sections (school_id, name)
  on update cascade
  on delete cascade;

alter table admission_level_settings
  add constraint admission_level_settings_school_section_fk
  foreign key (school_id, level)
  references school_sections (school_id, name)
  on update cascade
  on delete cascade;

alter table grading_level_settings
  add constraint grading_level_settings_school_section_fk
  foreign key (school_id, level)
  references school_sections (school_id, name)
  on update cascade
  on delete cascade;

create unique index if not exists school_sections_school_name_ci_unique
  on school_sections (school_id, lower(name));

create index if not exists school_sections_school_sort_idx
  on school_sections (school_id, status, sort_order, name);

-- Apply forced RLS only after the one-time migration backfill has completed.
alter table school_sections enable row level security;
alter table school_sections force row level security;
drop policy if exists school_sections_tenant_isolation on school_sections;
create policy school_sections_tenant_isolation on school_sections
  using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

do $section_grants$
begin
  if exists (select 1 from pg_roles where rolname = 'nextech_worker') then
    grant select, insert, update, delete on school_sections to nextech_worker;
    grant select, insert, update on education_level_settings, admission_level_settings, grading_level_settings to nextech_worker;
    -- Section renames cascade to legacy section-labelled data. RLS continues
    -- to restrict these updates to the authenticated tenant.
    grant update on subjects, announcements, report_fees,
      report_level_development_settings, report_level_layouts,
      report_level_signatures, report_student_development_assessments
      to nextech_worker;
    grant select, insert on activity_logs to nextech_worker;
  end if;
  -- The disposable tenant integration harness uses a separate least-privilege
  -- role to exercise the same request-scoped RLS policies.
  if exists (select 1 from pg_roles where rolname = 'nextech_tenant_probe') then
    grant select, insert, update, delete on school_sections to nextech_tenant_probe;
    grant select, insert, update on education_level_settings, admission_level_settings, grading_level_settings to nextech_tenant_probe;
    grant update on subjects, announcements, report_fees,
      report_level_development_settings, report_level_layouts,
      report_level_signatures, report_student_development_assessments
      to nextech_tenant_probe;
    grant select, insert on activity_logs to nextech_tenant_probe;
  end if;
end
$section_grants$;

commit;
