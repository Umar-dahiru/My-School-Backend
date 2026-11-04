-- Configurable affective and psychomotor assessment for each education level.
-- Submitted ratings retain the exact configuration snapshot used at entry time.

create table if not exists report_level_development_settings (
  level text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  settings jsonb not null default '{}'::jsonb,
  version integer not null default 1 check (version > 0),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists report_student_development_assessments (
  student_id uuid not null references students (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  academic_year text not null,
  term text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  level text not null check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  ratings jsonb not null default '{"affective":{},"psychomotor":{}}'::jsonb,
  teacher_comment text not null default '',
  settings_version integer not null check (settings_version > 0),
  settings_snapshot jsonb not null,
  entered_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (student_id, class_id, academic_year, term)
);

create index if not exists report_development_class_period_idx
  on report_student_development_assessments (class_id, academic_year, term);

alter table report_level_development_settings enable row level security;
alter table report_student_development_assessments enable row level security;
