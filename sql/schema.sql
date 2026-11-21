-- =====================================================================
-- SmartSchool database schema (Supabase / PostgreSQL 13+)
-- Safe to run more than once.
-- =====================================================================

-- ---------- Users (admins and teachers) ----------
create table if not exists users (
  id              uuid primary key default gen_random_uuid(),
  role            text not null check (role in ('admin', 'teacher')),
  name            text not null,
  email           text not null,
  password_hash   text not null,
  phone           text,
  gender          text check (gender in ('Male', 'Female')),
  qualification   text,
  employment_date date,
  status          text not null default 'active' check (status in ('active', 'disabled')),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'ar')),
  token_version   integer not null default 0 check (token_version >= 0),
  created_at      timestamptz not null default now()
);

alter table users add column if not exists token_version integer not null default 0;

create unique index if not exists users_email_unique on users (lower(email));


-- ---------- Classes ----------
create table if not exists classes (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique,
  level             text not null check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  class_teacher_id  uuid references users (id) on delete set null,
  status            text not null default 'active' check (status in ('active', 'inactive'))
);


-- ---------- Subjects ----------
create table if not exists subjects (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  code         text not null unique,
  description  text not null default '',
  levels       text[] not null check (cardinality(levels) > 0),
  status       text not null default 'active' check (status in ('active', 'inactive'))
);


-- ---------- Which subjects each class offers ----------
create table if not exists class_subjects (
  class_id    uuid not null references classes (id) on delete cascade,
  subject_id  uuid not null references subjects (id) on delete cascade,
  subject_type text not null default 'general' check (subject_type in ('general', 'elective')),
  primary key (class_id, subject_id)
);


-- ---------- Students ----------
create table if not exists students (
  id              uuid primary key default gen_random_uuid(),
  admission_no    text not null unique,
  full_name       text not null,
  gender          text not null check (gender in ('Male', 'Female')),
  dob             date,
  class_id        uuid not null references classes (id) on delete restrict,
  elective_subject_id uuid references subjects (id) on delete set null,
  guardian_name   text not null default '',
  guardian_phone  text not null default '',
  admission_date  date,
  status          text not null default 'Active'
                  check (status in ('Active', 'Inactive', 'Graduated', 'Withdrawn'))
);

create index if not exists students_class_idx on students (class_id);


-- ---------- Teacher assignments (teacher + class + subject) ----------
create table if not exists teacher_assignments (
  id             uuid primary key default gen_random_uuid(),
  teacher_id     uuid not null references users (id) on delete cascade,
  class_id       uuid not null references classes (id) on delete cascade,
  subject_id     uuid not null references subjects (id) on delete cascade,
  academic_year  text not null,
  status         text not null default 'active' check (status in ('active', 'inactive')),
  unique (teacher_id, class_id, subject_id, academic_year)
);


-- ---------- Assessments (scores) ----------
create table if not exists assessments (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references students (id) on delete cascade,
  class_id       uuid not null references classes (id) on delete restrict,
  subject_id     uuid not null references subjects (id) on delete restrict,
  teacher_id     uuid references users (id) on delete set null,
  academic_year  text not null,
  term           text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  ca1            smallint not null check (ca1 between 0 and 20),
  ca2            smallint not null check (ca2 between 0 and 20),
  ca3            smallint not null check (ca3 between 0 and 20),
  exam           smallint not null check (exam between 0 and 40),
  total          smallint generated always as (ca1 + ca2 + ca3 + exam) stored,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (student_id, subject_id, term, academic_year)
);

create index if not exists assessments_lookup_idx
  on assessments (class_id, subject_id, academic_year, term);


-- ---------- Activity log (append only) ----------
create table if not exists activity_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references users (id) on delete set null,
  user_name   text not null,
  role        text not null,
  action      text not null,
  details     text not null default '',
  created_at  timestamptz not null default now()
);

create index if not exists activity_logs_time_idx on activity_logs (created_at desc);


-- ---------- School settings (always exactly one row) ----------
create table if not exists settings (
  id             int primary key default 1 check (id = 1),
  school_name    text not null,
  address        text not null default '',
  academic_year  text not null,
  current_term   text not null default 'First Term',
  principal      text not null default 'The Principal'
);


-- =====================================================================
-- Security: Supabase exposes the "public" schema through its own web API.
-- This backend does not use that API, so we switch on Row Level Security
-- with no policies. The backend connects as the "postgres" role, which
-- bypasses these rules, while anyone using the public Supabase API key
-- is denied all access.
-- =====================================================================
alter table users               enable row level security;
alter table classes             enable row level security;
alter table subjects            enable row level security;
alter table class_subjects      enable row level security;
alter table students            enable row level security;
alter table teacher_assignments enable row level security;
alter table assessments         enable row level security;
alter table activity_logs       enable row level security;
alter table settings            enable row level security;


-- =====================================================================
-- Class history: remembers each student's class per session
-- (used by promotion, graduation and old report cards)
-- =====================================================================
create table if not exists student_class_history (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references students (id) on delete cascade,
  class_id       uuid not null references classes (id) on delete cascade,
  academic_year  text not null,
  action         text not null check (action in ('Promoted', 'Graduated')),
  to_class_id    uuid references classes (id) on delete set null,
  changed_by     uuid references users (id) on delete set null,
  created_at     timestamptz not null default now()
);

create index if not exists student_history_student_idx
  on student_class_history (student_id);

create index if not exists student_history_class_year_idx
  on student_class_history (class_id, academic_year);

alter table student_class_history enable row level security;



-- =====================================================================
-- Announcements (staff notices and parent notices)
-- =====================================================================

-- Parent email address, used for emailing announcements
alter table students add column if not exists guardian_email text not null default '';

create table if not exists announcements (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  body             text not null,
  audience         text not null check (audience in
                     ('staff', 'teachers', 'admins', 'parents_all', 'parents_level', 'parents_class')),
  level            text check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  class_id         uuid references classes (id) on delete set null,
  pinned           boolean not null default false,
  expires_at       timestamptz,
  created_by       uuid references users (id) on delete set null,
  created_by_name  text not null,
  email_requested  boolean not null default false,
  created_at       timestamptz not null default now()
);

create index if not exists announcements_created_idx on announcements (created_at desc);

-- Which staff member has read which announcement
create table if not exists announcement_reads (
  announcement_id  uuid not null references announcements (id) on delete cascade,
  user_id          uuid not null references users (id) on delete cascade,
  read_at          timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

-- One row per parent email address, so failed emails can be retried
create table if not exists announcement_deliveries (
  id               uuid primary key default gen_random_uuid(),
  announcement_id  uuid not null references announcements (id) on delete cascade,
  email            text not null,
  guardian_name    text not null default '',
  status           text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  error            text not null default '',
  sent_at          timestamptz,
  created_at       timestamptz not null default now(),
  unique (announcement_id, email)
);

alter table announcements           enable row level security;
alter table announcement_reads      enable row level security;
alter table announcement_deliveries enable row level security;



-- =====================================================================
-- Update 4: one student name column, no student email, school branding
-- =====================================================================

-- Merge first / middle / last name into one "full_name" column and drop
-- the student email column. Safe to run again.
alter table students add column if not exists full_name text;

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = current_schema()
                and table_name = 'students' and column_name = 'first_name') then
    update students
       set full_name = btrim(concat_ws(' ', first_name, nullif(middle_name, ''), last_name))
     where full_name is null;

    alter table students drop column first_name;
    alter table students drop column middle_name;
    alter table students drop column last_name;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = current_schema()
                and table_name = 'students' and column_name = 'email') then
    alter table students drop column email;
  end if;
end $$;

alter table students alter column full_name set not null;


-- School branding and admission number prefix
alter table settings add column if not exists short_name text not null default 'Ibnu Abbas';
alter table settings add column if not exists logo text not null default '';

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = current_schema()
                    and table_name = 'settings' and column_name = 'admission_prefix') then
    alter table settings add column admission_prefix text not null default '';
    update settings set admission_prefix = academic_year || '/';
  end if;
end $$;

update settings
   set school_name = 'Ibnu Abbas Center for Arabic and Islamic Education Yola'
 where school_name = 'SmartSchool Islamic Academy';



-- =====================================================================
-- Chunk 2: emails are sent in blocks; each delivery remembers its block
-- =====================================================================
alter table announcement_deliveries add column if not exists batch int not null default 1;


-- =====================================================================
-- Update 5: attendance and exam questions
-- =====================================================================

-- One row per student per day
create table if not exists attendance (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references students (id) on delete cascade,
  class_id         uuid not null references classes (id) on delete cascade,
  attendance_date  date not null,
  status           text not null check (status in ('present', 'absent', 'late', 'excused')),
  marked_by        uuid references users (id) on delete set null,
  updated_at       timestamptz not null default now(),
  unique (student_id, attendance_date)
);

create index if not exists attendance_class_date_idx on attendance (class_id, attendance_date);


-- Exam papers written by teachers (one per class, subject, session and term)
create table if not exists exam_papers (
  id                uuid primary key default gen_random_uuid(),
  teacher_id        uuid references users (id) on delete set null,
  teacher_name      text not null,
  class_id          uuid not null references classes (id) on delete cascade,
  subject_id        uuid not null references subjects (id) on delete cascade,
  academic_year     text not null,
  term              text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  title             text not null,
  duration_minutes  int check (duration_minutes between 5 and 600),
  instructions      text not null default '',
  status            text not null default 'draft' check (status in ('draft', 'submitted')),
  submitted_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (class_id, subject_id, academic_year, term)
);

create table if not exists exam_questions (
  id         uuid primary key default gen_random_uuid(),
  paper_id   uuid not null references exam_papers (id) on delete cascade,
  position   int not null,
  section    text not null check (section in ('objective', 'theory')),
  body       text not null,
  marks      smallint not null check (marks between 1 and 100),
  option_a   text not null default '',
  option_b   text not null default '',
  option_c   text not null default '',
  option_d   text not null default '',
  answer     text not null default '' check (answer in ('', 'A', 'B', 'C', 'D')),
  unique (paper_id, position)
);

alter table attendance     enable row level security;
alter table exam_papers    enable row level security;
alter table exam_questions enable row level security;
-- =====================================================================
-- Update 6: files (images and PDFs) attached to announcements
-- =====================================================================
create table if not exists announcement_attachments (
  id               uuid primary key default gen_random_uuid(),
  announcement_id  uuid not null references announcements (id) on delete cascade,
  filename         text not null,
  content_type     text not null,
  size             int  not null,
  data             bytea not null,
  created_at       timestamptz not null default now()
);

create index if not exists announcement_attachments_announcement_idx
  on announcement_attachments (announcement_id);

alter table announcement_attachments enable row level security;
-- =====================================================================
-- Update 7: announcements written in the visual editor are stored as cleaned HTML
-- =====================================================================
alter table announcements
  add column if not exists body_format text not null default 'text'
  check (body_format in ('text', 'html'));
-- =====================================================================
-- Update 8: results workflow, result corrections, attendance permission,
--           term dates and promotion rules
-- =====================================================================

-- School-wide rules (all have safe defaults)
alter table settings
  add column if not exists require_approval boolean not null default true,
  add column if not exists next_term_begins date,
  add column if not exists attendance_edit_days smallint not null default 3
      check (attendance_edit_days between 0 and 60),
  add column if not exists promotion_pass_mark smallint not null default 40
      check (promotion_pass_mark between 0 and 100),
  add column if not exists promotion_min_attendance smallint not null default 0
      check (promotion_min_attendance between 0 and 100);


-- One record per class, subject, session and term: where the scores are in the process
create table if not exists assessment_sheets (
  id             uuid primary key default gen_random_uuid(),
  class_id       uuid not null references classes (id) on delete cascade,
  subject_id     uuid not null references subjects (id) on delete cascade,
  academic_year  text not null,
  term           text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  status         text not null default 'draft'
                 check (status in ('draft', 'submitted', 'approved', 'returned')),
  submitted_by   uuid references users (id) on delete set null,
  submitted_at   timestamptz,
  reviewed_by    uuid references users (id) on delete set null,
  reviewed_at    timestamptz,
  review_note    text not null default '',
  updated_at     timestamptz not null default now(),
  unique (class_id, subject_id, academic_year, term)
);

-- Unfinished scores. Blank boxes are allowed here; the real table (assessments) only
-- ever holds complete scores, so report cards are not affected by drafts.
create table if not exists assessment_drafts (
  sheet_id    uuid not null references assessment_sheets (id) on delete cascade,
  student_id  uuid not null references students (id) on delete cascade,
  ca1         smallint check (ca1 between 0 and 20),
  ca2         smallint check (ca2 between 0 and 20),
  ca3         smallint check (ca3 between 0 and 20),
  exam        smallint check (exam between 0 and 40),
  updated_by  uuid references users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (sheet_id, student_id)
);

-- Every change to a score that was already saved (old and new values, who, why)
create table if not exists result_corrections (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid references students (id) on delete set null,
  student_name     text not null,
  admission_no     text not null default '',
  class_id         uuid references classes (id) on delete set null,
  class_name       text not null,
  subject_id       uuid references subjects (id) on delete set null,
  subject_name     text not null,
  academic_year    text not null,
  term             text not null,
  old_ca1          smallint,
  old_ca2          smallint,
  old_ca3          smallint,
  old_exam         smallint,
  new_ca1          smallint not null,
  new_ca2          smallint not null,
  new_ca3          smallint not null,
  new_exam         smallint not null,
  reason           text not null default '',
  changed_by       uuid references users (id) on delete set null,
  changed_by_name  text not null,
  created_at       timestamptz not null default now()
);

create index if not exists result_corrections_period_idx
  on result_corrections (academic_year, term, created_at desc);

-- Results that existed before this update are treated as already approved.
insert into assessment_sheets (class_id, subject_id, academic_year, term, status, reviewed_at)
select distinct class_id, subject_id, academic_year, term, 'approved', now()
  from assessments
 where not exists (select 1 from assessment_sheets);


-- A teacher asks to change attendance of a locked (older) date
create table if not exists attendance_edit_requests (
  id               uuid primary key default gen_random_uuid(),
  class_id         uuid not null references classes (id) on delete cascade,
  attendance_date  date not null,
  requested_by     uuid not null references users (id) on delete cascade,
  reason           text not null,
  status           text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected')),
  decided_by       uuid references users (id) on delete set null,
  decided_at       timestamptz,
  decision_note    text not null default '',
  expires_at       timestamptz,
  created_at       timestamptz not null default now()
);

create index if not exists attendance_requests_status_idx
  on attendance_edit_requests (status, created_at desc);

alter table assessment_sheets          enable row level security;
alter table assessment_drafts          enable row level security;
alter table result_corrections         enable row level security;
alter table attendance_edit_requests   enable row level security;
-- =====================================================================
-- Update 9: announcement channels (email, SMS, voice) and delivery notes
-- =====================================================================
alter table announcements
  add column if not exists sms_requested   boolean not null default false,
  add column if not exists voice_requested boolean not null default false,
  add column if not exists sms_text        text    not null default '',
  add column if not exists voice_sent_at   timestamptz,
  add column if not exists email_note      text    not null default '',
  add column if not exists sms_note        text    not null default '';

-- One row per parent mobile number that should get the SMS
create table if not exists announcement_sms (
  id               uuid primary key default gen_random_uuid(),
  announcement_id  uuid not null references announcements (id) on delete cascade,
  phone            text not null,
  guardian_name    text not null default '',
  batch            int  not null default 1,
  status           text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  error            text not null default '',
  provider_ref     text not null default '',
  cost             numeric(10, 2) not null default 0,
  sent_at          timestamptz,
  created_at       timestamptz not null default now(),
  unique (announcement_id, phone)
);

create index if not exists announcement_sms_status_idx
  on announcement_sms (announcement_id, status);

-- The recording played to parents on a voice call (MP3 or WAV)
create table if not exists announcement_audio (
  announcement_id  uuid primary key references announcements (id) on delete cascade,
  filename         text not null,
  content_type     text not null,
  size             int  not null,
  data             bytea not null,
  created_at       timestamptz not null default now()
);

alter table announcement_sms   enable row level security;
alter table announcement_audio enable row level security;
-- =====================================================================
-- Update 10: voice calls removed; messages sent from the SMS page are marked
-- =====================================================================
alter table announcements
  add column if not exists kind text not null default 'announcement'
      check (kind in ('announcement', 'sms'));

create index if not exists announcements_kind_idx on announcements (kind, created_at desc);

-- Voice calls were removed (safe to run when they never existed)
drop table if exists announcement_audio;

alter table announcements
  drop column if exists voice_requested,
  drop column if exists voice_sent_at;


-- =====================================================================
-- Update 11: report card settings (header, term dates, fees, signatures)
-- =====================================================================

-- Header of every report card (always exactly one row)
create table if not exists report_header (
  id            int primary key default 1 check (id = 1),
  report_title  text not null default 'STUDENT REPORT CARD',
  motto         text not null default '',
  phone         text not null default '',
  email         text not null default '',
  show_logo     boolean not null default true
);

insert into report_header (id) values (1) on conflict (id) do nothing;


-- Dates and the notice for parents: one row per session and term
create table if not exists report_periods (
  academic_year     text not null,
  term              text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  term_begins       date,   -- first day of this term (attendance is counted from here)
  school_closes     date,   -- last day of this term (attendance is counted up to here)
  next_term_begins  date,   -- resumption date
  notice            text not null default '',
  updated_at        timestamptz not null default now(),
  primary key (academic_year, term)
);

-- Next term's school fees. They differ by level, so there is one row per level.
create table if not exists report_fees (
  academic_year  text not null,
  term           text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  level          text not null check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  amount         numeric(12, 2) check (amount >= 0),
  note           text not null default '',
  primary key (academic_year, term, level)
);

-- Principal's name and signature (PNG) for each level
create table if not exists report_level_signatures (
  level           text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  principal_name  text not null default '',
  signature       text not null default ''
);

alter table report_header           enable row level security;
alter table report_periods          enable row level security;
alter table report_fees             enable row level security;
alter table report_level_signatures enable row level security;



-- =====================================================================
-- Update 12: new score limits  CA1, CA2, CA3 = 10 each, Exam = 70 (total 100)
-- NOT VALID: the new limits apply to every score saved from now on, while
-- results already saved under the old limits are left exactly as they are.
-- =====================================================================
alter table assessments
  drop constraint if exists assessments_ca1_check,
  drop constraint if exists assessments_ca2_check,
  drop constraint if exists assessments_ca3_check,
  drop constraint if exists assessments_exam_check;

alter table assessments
  add constraint assessments_ca1_check  check (ca1 between 0 and 10) not valid,
  add constraint assessments_ca2_check  check (ca2 between 0 and 10) not valid,
  add constraint assessments_ca3_check  check (ca3 between 0 and 10) not valid,
  add constraint assessments_exam_check check (exam between 0 and 70) not valid;

alter table assessment_drafts
  drop constraint if exists assessment_drafts_ca1_check,
  drop constraint if exists assessment_drafts_ca2_check,
  drop constraint if exists assessment_drafts_ca3_check,
  drop constraint if exists assessment_drafts_exam_check;

alter table assessment_drafts
  add constraint assessment_drafts_ca1_check  check (ca1 between 0 and 10) not valid,
  add constraint assessment_drafts_ca2_check  check (ca2 between 0 and 10) not valid,
  add constraint assessment_drafts_ca3_check  check (ca3 between 0 and 10) not valid,
  add constraint assessment_drafts_exam_check check (exam between 0 and 70) not valid;


-- General/elective subject enrolment feature (safe to rerun).
alter table class_subjects add column if not exists subject_type text not null default 'general';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'class_subjects_subject_type_check') then
    alter table class_subjects add constraint class_subjects_subject_type_check check (subject_type in ('general', 'elective'));
  end if;
end $$;
alter table students add column if not exists elective_subject_id uuid references subjects (id) on delete set null;

-- Per-education-section elective-course policy.
create table if not exists education_level_settings (
  level text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  electives_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into education_level_settings (level, electives_enabled)
select levels.level,
       exists (
         select 1 from classes c
         join class_subjects cs on cs.class_id = c.id
         where c.level = levels.level and cs.subject_type = 'elective'
       )
  from unnest(array['Nursery', 'Primary', 'JSS', 'SSS']::text[]) as levels(level)
on conflict (level) do nothing;

alter table education_level_settings enable row level security;


-- Per-level report card section visibility.
create table if not exists report_level_layouts (
  level text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  sections jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table report_level_layouts enable row level security;
 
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



-- Head Teacher comments are per student and period; the signature is shared
-- across a class's report cards for that same period.
create table if not exists report_head_teacher_comments (
  student_id    uuid not null references students (id) on delete cascade,
  class_id      uuid not null references classes (id) on delete cascade,
  academic_year text not null,
  term          text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  comment       text not null default '',
  updated_by    uuid references users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (student_id, class_id, academic_year, term)
);

create table if not exists report_head_teacher_signatures (
  class_id          uuid not null references classes (id) on delete cascade,
  academic_year     text not null,
  term              text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  head_teacher_name text not null default '',
  signature         text not null default '',
  updated_by        uuid references users (id) on delete set null,
  updated_at        timestamptz not null default now(),
  primary key (class_id, academic_year, term)
);

alter table report_head_teacher_comments enable row level security;
alter table report_head_teacher_signatures enable row level security;

create index if not exists report_head_teacher_comments_period_idx
  on report_head_teacher_comments (class_id, academic_year, term, student_id);

-- One shared Head Teacher comment per class, academic session and term.
create table if not exists report_head_teacher_class_comments (
  class_id      uuid not null references classes (id) on delete cascade,
  academic_year text not null,
  term          text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  comment       text not null default '',
  updated_by    uuid references users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (class_id, academic_year, term)
);
alter table report_head_teacher_class_comments enable row level security;

-- Keep existing per-level layout choices when renaming the former assistant
-- class teacher visibility setting.
update report_level_layouts
   set sections = (sections - 'assistantClassTeacherComment')
                  || jsonb_build_object(
                       'headTeacherComment',
                       coalesce(
                         sections -> 'headTeacherComment',
                         sections -> 'assistantClassTeacherComment',
                         'false'::jsonb
                       )
                     ),
       updated_at = now()
 where sections ? 'assistantClassTeacherComment';


-- =====================================================================
-- Report-card refinement: per-level grading configuration snapshots
-- =====================================================================

create table if not exists grading_level_settings (
  level       text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  config      jsonb not null,
  updated_at  timestamptz not null default now()
);

insert into grading_level_settings (level, config)
values
  ('Nursery', '{"version":1,"caCount":3,"caMarks":[10,10,10],"examMarks":70,"grades":[{"min":80,"grade":"A","remark":"Excellent"},{"min":70,"grade":"B","remark":"Very Good"},{"min":60,"grade":"C","remark":"Good"},{"min":50,"grade":"D","remark":"Credit"},{"min":40,"grade":"E","remark":"Pass"},{"min":0,"grade":"F","remark":"Fail"}]}'::jsonb),
  ('Primary', '{"version":1,"caCount":3,"caMarks":[10,10,10],"examMarks":70,"grades":[{"min":80,"grade":"A","remark":"Excellent"},{"min":70,"grade":"B","remark":"Very Good"},{"min":60,"grade":"C","remark":"Good"},{"min":50,"grade":"D","remark":"Credit"},{"min":40,"grade":"E","remark":"Pass"},{"min":0,"grade":"F","remark":"Fail"}]}'::jsonb),
  ('JSS', '{"version":1,"caCount":3,"caMarks":[10,10,10],"examMarks":70,"grades":[{"min":80,"grade":"A","remark":"Excellent"},{"min":70,"grade":"B","remark":"Very Good"},{"min":60,"grade":"C","remark":"Good"},{"min":50,"grade":"D","remark":"Credit"},{"min":40,"grade":"E","remark":"Pass"},{"min":0,"grade":"F","remark":"Fail"}]}'::jsonb),
  ('SSS', '{"version":1,"caCount":3,"caMarks":[10,10,10],"examMarks":70,"grades":[{"min":80,"grade":"A","remark":"Excellent"},{"min":70,"grade":"B","remark":"Very Good"},{"min":60,"grade":"C","remark":"Good"},{"min":50,"grade":"D","remark":"Credit"},{"min":40,"grade":"E","remark":"Pass"},{"min":0,"grade":"F","remark":"Fail"}]}'::jsonb)
on conflict (level) do nothing;

alter table assessment_sheets
  add column if not exists grading_config jsonb;

-- Existing sheets receive the current level configuration once. New sheets
-- store their own immutable snapshot when the sheet is first opened.
update assessment_sheets sh
   set grading_config = gls.config
  from classes c
  join grading_level_settings gls on gls.level = c.level
 where c.id = sh.class_id
   and sh.grading_config is null;

alter table grading_level_settings enable row level security;

-- Configured maxima are enforced by the API from the saved sheet snapshot.
-- Database checks remain broad enough for every supported 0-100 component.
alter table assessments
  drop constraint if exists assessments_ca1_check,
  drop constraint if exists assessments_ca2_check,
  drop constraint if exists assessments_ca3_check,
  drop constraint if exists assessments_exam_check;

alter table assessments
  add constraint assessments_ca1_check check (ca1 between 0 and 100) not valid,
  add constraint assessments_ca2_check check (ca2 between 0 and 100) not valid,
  add constraint assessments_ca3_check check (ca3 between 0 and 100) not valid,
  add constraint assessments_exam_check check (exam between 0 and 100) not valid;

alter table assessment_drafts
  drop constraint if exists assessment_drafts_ca1_check,
  drop constraint if exists assessment_drafts_ca2_check,
  drop constraint if exists assessment_drafts_ca3_check,
  drop constraint if exists assessment_drafts_exam_check;

alter table assessment_drafts
  add constraint assessment_drafts_ca1_check check (ca1 between 0 and 100) not valid,
  add constraint assessment_drafts_ca2_check check (ca2 between 0 and 100) not valid,
  add constraint assessment_drafts_ca3_check check (ca3 between 0 and 100) not valid,
  add constraint assessment_drafts_exam_check check (exam between 0 and 100) not valid;

-- Record an administrator's explicit repeat decision as well as promotion/graduation.
alter table student_class_history
  drop constraint if exists student_class_history_action_check;

alter table student_class_history
  add constraint student_class_history_action_check
  check (action in ('Promoted', 'Graduated', 'Repeated')) not valid;

-- =====================================================================
-- Allow approved assessment sheets to retain missing score components.
-- NULL means "not entered"; the generated total is NULL if any component
-- is missing, so incomplete results cannot be mistaken for a zero score.
-- =====================================================================
alter table assessments
  alter column ca1 drop not null,
  alter column ca2 drop not null,
  alter column ca3 drop not null,
  alter column exam drop not null;
-- When an existing numeric score is changed to missing during a resubmission,
-- the audit record must be able to store the new NULL value.
alter table result_corrections
  alter column new_ca1 drop not null,
  alter column new_ca2 drop not null,
  alter column new_ca3 drop not null,
  alter column new_exam drop not null;


-- Per-user interface language. Existing accounts default safely to English.
alter table users
  add column if not exists preferred_language text not null default 'en';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'users_preferred_language_check'
       and conrelid = 'users'::regclass
  ) then
    alter table users
      add constraint users_preferred_language_check
      check (preferred_language in ('en', 'ar'));
  end if;
end $$;

-- =====================================================================
-- Section-specific admission prefixes.
-- Preserve the existing admission format by copying the current global
-- prefix into all four sections on first migration. Existing student
-- admission numbers are never rewritten.
-- =====================================================================
create table if not exists admission_level_settings (
  level       text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  prefix      text not null default '',
  updated_at  timestamptz not null default now()
);

insert into admission_level_settings (level, prefix)
select levels.level,
       coalesce((select admission_prefix from settings limit 1), '')
  from unnest(array['Nursery', 'Primary', 'JSS', 'SSS']::text[]) as levels(level)
on conflict (level) do nothing;

alter table admission_level_settings enable row level security;



-- =====================================================================
-- Fees and Financial Management module. Additive and safe to rerun.
-- Does not modify report_fees or existing academic records.
-- =====================================================================

do $$
declare item record;
begin
  for item in
    select conname from pg_constraint
     where conrelid = 'users'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%role%'
  loop
    execute format('alter table users drop constraint %I', item.conname);
  end loop;
end $$;

alter table users add constraint users_role_check
  check (role in ('admin', 'teacher', 'bursar', 'cashier')) not valid;

create table if not exists fee_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null default '',
  allow_installments boolean not null default true,
  is_active boolean not null default true,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists fee_structures (
  id uuid primary key default gen_random_uuid(),
  level text not null check (level in ('Nursery','Primary','JSS','SSS')),
  academic_year text not null,
  term text not null check (term in ('First Term','Second Term','Third Term')),
  title text not null,
  status text not null default 'draft' check (status in ('draft','published','archived')),
  due_date date,
  created_by uuid references users(id) on delete set null,
  published_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(level, academic_year, term)
);

create table if not exists fee_structure_items (
  id uuid primary key default gen_random_uuid(),
  structure_id uuid not null references fee_structures(id) on delete cascade,
  category_id uuid not null references fee_categories(id) on delete restrict,
  description text not null default '',
  amount numeric(12,2) not null check (amount > 0),
  allow_installments boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique(structure_id, category_id)
);

create table if not exists student_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text not null unique,
  student_id uuid not null references students(id) on delete restrict,
  structure_id uuid references fee_structures(id) on delete set null,
  education_level text not null check (education_level in ('Nursery','Primary','JSS','SSS')),
  academic_year text not null,
  term text not null check (term in ('First Term','Second Term','Third Term')),
  status text not null default 'issued' check (status in ('issued','partially_paid','paid','overdue','cancelled')),
  subtotal numeric(12,2) not null check (subtotal >= 0),
  discount_total numeric(12,2) not null default 0 check (discount_total >= 0),
  total_amount numeric(12,2) not null check (total_amount >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  balance numeric(12,2) not null check (balance >= 0),
  due_date date,
  fee_snapshot jsonb not null default '[]'::jsonb,
  issued_by uuid references users(id) on delete set null,
  issued_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(student_id, academic_year, term)
);

create index if not exists student_invoices_period_idx
  on student_invoices(academic_year, term, education_level, status);
create index if not exists student_invoices_student_idx
  on student_invoices(student_id, issued_at desc);

create table if not exists invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references student_invoices(id) on delete restrict,
  category_id uuid references fee_categories(id) on delete set null,
  category_name text not null,
  description text not null default '',
  amount numeric(12,2) not null check (amount >= 0),
  allow_installments boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  receipt_no text not null unique,
  student_id uuid not null references students(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  unallocated_amount numeric(12,2) not null default 0 check (unallocated_amount >= 0),
  method text not null check (method in ('Cash','Bank transfer','POS','Cheque','Other')),
  reference text not null default '',
  notes text not null default '',
  status text not null default 'posted' check (status in ('posted','reversed')),
  received_by uuid references users(id) on delete set null,
  paid_at timestamptz not null default now(),
  idempotency_key text unique,
  created_at timestamptz not null default now()
);

create index if not exists payments_student_idx on payments(student_id, paid_at desc);
create index if not exists payments_date_idx on payments(paid_at desc);

create table if not exists payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references payments(id) on delete restrict,
  invoice_id uuid not null references student_invoices(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  allocated_by uuid references users(id) on delete set null,
  allocated_at timestamptz not null default now()
);

create index if not exists payment_allocations_invoice_idx on payment_allocations(invoice_id);

create table if not exists payment_reversals (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null unique references payments(id) on delete restrict,
  reason text not null,
  reversed_by uuid references users(id) on delete set null,
  reversed_at timestamptz not null default now()
);

create table if not exists financial_adjustments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references student_invoices(id) on delete restrict,
  adjustment_type text not null check (adjustment_type in ('discount','waiver','charge')),
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid references users(id) on delete set null,
  approved_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create table if not exists finance_settings (
  id integer primary key default 1 check (id = 1),
  arrears_policy text not null default 'manual_review'
    check (arrears_policy in ('carry_forward','manual_review','block_new_invoice')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into finance_settings(id) values (1) on conflict(id) do nothing;

create table if not exists financial_audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete set null,
  user_name text not null,
  role text not null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists financial_audit_logs_created_idx
  on financial_audit_logs(created_at desc);

alter table fee_categories enable row level security;
alter table fee_structures enable row level security;
alter table fee_structure_items enable row level security;
alter table student_invoices enable row level security;
alter table invoice_items enable row level security;
alter table payments enable row level security;
alter table payment_allocations enable row level security;
alter table payment_reversals enable row level security;
alter table financial_adjustments enable row level security;
alter table finance_settings enable row level security;
alter table financial_audit_logs enable row level security;
