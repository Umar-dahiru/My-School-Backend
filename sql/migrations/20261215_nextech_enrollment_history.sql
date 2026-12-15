-- Nextech SMS append-only enrollment history and approved legacy-term snapshots.
-- Additive only. Existing student, school, and billing records are preserved.
-- This migration is applied after the three-tier billing foundation.

begin;

create table if not exists student_enrollment_baselines (
  school_id uuid primary key references schools(id) on delete restrict,
  baseline_date date not null,
  recorded_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default now()
);

create table if not exists student_enrollment_events (
  id bigserial primary key,
  school_id uuid not null references schools(id) on delete restrict,
  student_id uuid not null,
  status text not null check (status in ('Active', 'Inactive', 'Graduated', 'Withdrawn')),
  admission_date date,
  is_deleted boolean not null default false,
  event_type text not null check (event_type in ('inserted', 'updated', 'deleted', 'baseline')),
  recorded_at timestamptz not null default clock_timestamp()
);
create index if not exists student_enrollment_events_asof_idx
  on student_enrollment_events (school_id, student_id, recorded_at desc, id desc);
create index if not exists student_enrollment_events_school_idx
  on student_enrollment_events (school_id, recorded_at desc);

create table if not exists enrollment_billing_snapshots (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  academic_year text not null,
  term text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  term_start_date date not null,
  student_count integer not null check (student_count >= 0),
  approval_note text not null check (length(btrim(approval_note)) >= 5),
  approved_by uuid not null references users(id) on delete restrict,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (school_id, academic_year, term, term_start_date)
);
create index if not exists enrollment_billing_snapshots_school_idx
  on enrollment_billing_snapshots (school_id, approved_at desc);

create unique index if not exists enrollment_billing_snapshots_id_school_unique_idx
  on enrollment_billing_snapshots (id, school_id);

alter table billing_quotes
  add column if not exists enrollment_source text not null default 'legacy_unknown'
    check (enrollment_source in ('event_history', 'approved_snapshot', 'legacy_unknown')),
  add column if not exists enrollment_snapshot_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'billing_quotes_enrollment_snapshot_school_fk'
       and conrelid = 'billing_quotes'::regclass
  ) then
    alter table billing_quotes
      add constraint billing_quotes_enrollment_snapshot_school_fk
      foreign key (enrollment_snapshot_id, school_id)
      references enrollment_billing_snapshots(id, school_id) on delete restrict;
  end if;
end $$;

-- Establish a baseline for every existing school. The migration-time snapshot
-- records the current state only; it does not claim to reconstruct prior terms.
insert into student_enrollment_baselines (school_id, baseline_date)
select id, timezone('Africa/Lagos', clock_timestamp())::date from schools
on conflict (school_id) do nothing;

-- Record each currently known student as the baseline state. These events
-- are valid only for term starts strictly after the baseline date.
insert into student_enrollment_events
  (school_id, student_id, status, admission_date, is_deleted, event_type, recorded_at)
select st.school_id, st.id, st.status, st.admission_date, false, 'baseline', clock_timestamp()
from students st
where not exists (
  select 1 from student_enrollment_events e
   where e.school_id = st.school_id and e.student_id = st.id and e.event_type = 'baseline'
);

create or replace function record_student_enrollment_event()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    insert into student_enrollment_events
      (school_id, student_id, status, admission_date, is_deleted, event_type, recorded_at)
    values (old.school_id, old.id, old.status, old.admission_date, true, 'deleted', clock_timestamp());
    return old;
  elsif tg_op = 'INSERT' then
    insert into student_enrollment_events
      (school_id, student_id, status, admission_date, is_deleted, event_type, recorded_at)
    values (new.school_id, new.id, new.status, new.admission_date, false, 'inserted', clock_timestamp());
    return new;
  else
    insert into student_enrollment_events
      (school_id, student_id, status, admission_date, is_deleted, event_type, recorded_at)
    values (new.school_id, new.id, new.status, new.admission_date, false, 'updated', clock_timestamp());
    return new;
  end if;
end;
$$;

drop trigger if exists students_enrollment_insert_event on students;
create trigger students_enrollment_insert_event
  after insert on students
  for each row execute function record_student_enrollment_event();

drop trigger if exists students_enrollment_update_event on students;
create trigger students_enrollment_update_event
  after update of status, admission_date on students
  for each row
  when (old.status is distinct from new.status or old.admission_date is distinct from new.admission_date)
  execute function record_student_enrollment_event();

drop trigger if exists students_enrollment_delete_event on students;
create trigger students_enrollment_delete_event
  before delete on students
  for each row execute function record_student_enrollment_event();

create or replace function create_school_enrollment_baseline()
returns trigger
language plpgsql
as $$
begin
  insert into student_enrollment_baselines (school_id, baseline_date)
  values (new.id, timezone('Africa/Lagos', clock_timestamp())::date)
  on conflict (school_id) do nothing;
  return new;
end;
$$;

drop trigger if exists schools_enrollment_baseline on schools;
create trigger schools_enrollment_baseline
  after insert on schools
  for each row execute function create_school_enrollment_baseline();

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'student_enrollment_baselines',
    'student_enrollment_events',
    'enrollment_billing_snapshots'
  ] loop
    execute format('alter table %I enable row level security', table_name);
    execute format('alter table %I force row level security', table_name);
    execute format('drop policy if exists %I on %I', table_name || '_tenant_policy', table_name);
    execute format(
      'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid or current_setting(''app.platform_auth'', true) = ''true'') with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid or current_setting(''app.platform_auth'', true) = ''true'')',
      table_name || '_tenant_policy', table_name
    );
  end loop;
end $$;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'nextech_worker') then
    grant select, insert on student_enrollment_baselines to nextech_worker;
    grant select, insert on student_enrollment_events to nextech_worker;
    grant select, insert on enrollment_billing_snapshots to nextech_worker;
    grant usage, select on sequence student_enrollment_events_id_seq to nextech_worker;
  end if;
  if exists (select 1 from pg_roles where rolname = 'nextech_api') then
    grant select, insert on student_enrollment_baselines to nextech_api;
    grant select, insert on student_enrollment_events to nextech_api;
    grant select, insert on enrollment_billing_snapshots to nextech_api;
    grant usage, select on sequence student_enrollment_events_id_seq to nextech_api;
  end if;
end
$grants$;

commit;
