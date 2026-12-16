> **Schema status note — 15 December 2026**
>
> This dictionary is a historical schema reference and is not, by itself, proof of the current production schema. The three-tier billing and enrollment-history migrations were merged into backend `main` as staged migration files, but they have **not** been applied to production Neon. Existing school, identity, feature-order and billing records must be preserved. The active MVP billing model is the additive tier/subscription/quote/enrollment-history design; legacy optional-feature tables remain for historical compatibility. Validate this dictionary against the exact migration set and a protected database copy before any production migration.

---

# Nextech SMS — Legacy Database Schema Inventory

**Source:** `sql/schema.sql` on `main`  
**Extracted tables:** 38  
**Status:** Column inventory only; verify all keys, indexes, constraints, nullability, defaults, and relationships against the SQL file before making schema changes.

This reference describes the legacy schema. The staged multi-tenant migration adds platform identity/tenant tables and the tenant-owned `school_teacher_profiles` table, and adds `school_id` to tenant-owned legacy tables. This inventory is not a substitute for the migration's final target schema.

## 1. Table groups

### Identity and school structure

- **`users`:** `id`, `role`, `name`, `email`, `password_hash`, `phone`, `gender`, `qualification`, `employment_date`, `status`, `preferred_language`, `created_at`
- **`classes`:** `id`, `name`, `level` (the school's configured section name), `class_teacher_id`, `status`
- **`school_sections`:** tenant-owned section names, display order, active/inactive state, elective policy and grading configuration; `classes.school_id + classes.level` references this table.
- **`subjects`:** `id`, `name`, `code`, `description`, `levels`, `status`
- **`class_subjects`:** `class_id`, `subject_id`, `subject_type`
- **`students`:** `id`, `admission_no`, `full_name`, `gender`, `dob`, `class_id`, `elective_subject_id`, `guardian_name`, `guardian_phone`, `admission_date`, `status`
- **`teacher_assignments`:** `id`, `teacher_id`, `class_id`, `subject_id`, `academic_year`, `status`
- **`student_class_history`:** `id`, `student_id`, `class_id`, `academic_year`, `action`, `to_class_id`, `changed_by`, `created_at`

### Academic assessment and results

- **`assessments`:** `id`, `student_id`, `class_id`, `subject_id`, `teacher_id`, `academic_year`, `term`, `ca1`, `ca2`, `ca3`, `exam`, `total`, `created_at`, `updated_at`
- **`assessment_sheets`:** `id`, `class_id`, `subject_id`, `academic_year`, `term`, `status`, `submitted_by`, `submitted_at`, `reviewed_by`, `reviewed_at`, `review_note`, `updated_at`
- **`assessment_drafts`:** `sheet_id`, `student_id`, `ca1`, `ca2`, `ca3`, `exam`, `updated_by`, `updated_at`
- **`result_corrections`:** `id`, `student_id`, `student_name`, `admission_no`, `class_id`, `class_name`, `subject_id`, `subject_name`, `academic_year`, `term`, `old_ca1`, `old_ca2`, `old_ca3`, `old_exam`, `new_ca1`, `new_ca2`, `new_ca3`, `new_exam`, `reason`, `changed_by`, `changed_by_name`, `created_at`
- **`exam_papers`:** `id`, `teacher_id`, `teacher_name`, `class_id`, `subject_id`, `academic_year`, `term`, `title`, `duration_minutes`, `instructions`, `status`, `submitted_at`, `created_at`, `updated_at`
- **`exam_questions`:** `id`, `paper_id`, `position`, `section`, `body`, `marks`, `option_a`, `option_b`, `option_c`, `option_d`, `answer`

### Attendance

- **`attendance`:** `id`, `student_id`, `class_id`, `attendance_date`, `status`, `marked_by`, `updated_at`
- **`attendance_edit_requests`:** `id`, `class_id`, `attendance_date`, `requested_by`, `reason`, `status`, `decided_by`, `decided_at`, `decision_note`, `expires_at`, `created_at`
- **`term_attendance_sheets`:** `id`, `class_id`, `academic_year`, `term`, `total_school_days`, `status`, `created_by`, `reviewed_by`, `reviewed_at`, `review_note`, `created_at`, `updated_at`
- **`term_attendance_records`:** `sheet_id`, `student_id`, `present`, `absent`, `late`, `excused`

### School configuration and reporting

- **`settings`:** `id`, `school_name`, `address`, `academic_year`, `current_term`, `principal`
- **`report_header`:** `id`, `report_title`, `motto`, `phone`, `email`, `show_logo`
- **`report_periods`:** `academic_year`, `term`, `term_begins`, `school_closes`, `next_term_begins`, `notice`, `updated_at`
- **`report_fees`:** `academic_year`, `term`, `level`, `amount`, `note`
- **`report_level_signatures`:** `level`, `principal_name`, `signature`
- **`education_level_settings`:** `level`, `electives_enabled`, `updated_at`
- **`report_level_layouts`:** `level`, `sections`, `updated_at`
- **`report_level_development_settings`:** `level`, `settings`, `version`, `updated_by`, `updated_at`
- **`report_student_development_assessments`:** `student_id`, `class_id`, `academic_year`, `term`, `level`, `ratings`, `teacher_comment`, `settings_version`, `settings_snapshot`, `entered_by`, `updated_at`
- **`report_head_teacher_comments`:** `student_id`, `class_id`, `academic_year`, `term`, `comment`, `updated_by`, `updated_at`
- **`report_head_teacher_signatures`:** `class_id`, `academic_year`, `term`, `head_teacher_name`, `signature`, `updated_by`, `updated_at`
- **`report_head_teacher_class_comments`:** `class_id`, `academic_year`, `term`, `comment`, `updated_by`, `updated_at`
- **`grading_level_settings`:** `level`, `config`, `updated_at`
- **`admission_level_settings`:** historical section-prefix settings retained for compatibility; current admissions no longer apply an automatic prefix.

### Communication and audit

- **`activity_logs`:** `id`, `user_id`, `user_name`, `role`, `action`, `details`, `created_at`
- **`announcements`:** `id`, `title`, `body`, `audience`, `level`, `class_id`, `pinned`, `expires_at`, `created_by`, `created_by_name`, `email_requested`, `created_at`
- **`announcement_reads`:** `announcement_id`, `user_id`, `read_at`
- **`announcement_deliveries`:** `id`, `announcement_id`, `email`, `guardian_name`, `status`, `error`, `sent_at`, `created_at`
- **`announcement_attachments`:** `id`, `announcement_id`, `filename`, `content_type`, `size`, `data`, `created_at`
- **`announcement_sms`:** `id`, `announcement_id`, `phone`, `guardian_name`, `batch`, `status`, `error`, `provider_ref`, `cost`, `sent_at`, `created_at`
- **`announcement_audio`:** `announcement_id`, `filename`, `content_type`, `size`, `data`, `created_at`

## 2. Remaining tables


## 3. Global identity versus tenant ownership

- `users` is the global sign-in identity table and must not be assigned a school ID merely to represent membership.
- The multi-tenant model introduces `schools`, `school_memberships`, `platform_admins`, and `school_code_history`.
- `school_teacher_profiles` stores school-specific teacher employment details.
- Legacy school-owned tables are intended to receive a non-null `school_id` during the staged migration.
- The tenant-owned table list and constraints are defined in `sql/migrations/20261207_nextech_multitenant_foundation.sql` and subsequent migrations, including `sql/migrations/20261215_nextech_school_sections.sql`. Global identity and membership RLS policies are defined in `sql/migrations/20261213_nextech_identity_rls.sql`.

## 4. Important relationship groups

The following relationships are implied by the current schema and application:
- Class -> class teacher (global user ID, validated through a teacher membership).
- Class <-> subject through `class_subjects`.
- Student -> current class and optional elective subject.
- Teacher assignment -> teacher, class, subject, and academic year.
- Assessment -> student, class, subject, teacher, academic year, and term.
- Attendance -> student, class, attendance date, and marker.
- Exam paper -> teacher, class, subject, and questions.
- Assessment sheet -> class, subject, academic year, term; draft rows -> sheet and student.
- Report records -> student/class/year/term and report configuration.
- Announcements -> creator, recipient/read/delivery rows, attachments, SMS and audio records.
- Term attendance sheet -> class/year/term; records -> sheet and student.

These are logical relationship descriptions, not a declaration that every relationship currently has a database foreign key or composite tenant foreign key.

## 5. Schema validation gaps

- Verify every primary key and unique constraint before tenant-key conversion.
- Verify all foreign keys and ensure tenant-owned relationships use school-aware composite constraints.
- Check for unique indexes and check constraints that still assume one school.
- Verify all report tables and their intended keys against the live legacy schema before migration.
- Verify data types, nullability, defaults, triggers, and sequence ownership.
- Include the new platform tables and `school_teacher_profiles` in the final ER diagram.
- Reconcile this inventory after every approved schema change.

**Safety:** No database connection or migration execution was performed to produce this inventory. It was derived from the checked-in legacy `sql/schema.sql` only.

## 6. Legacy DDL appendix

The following definitions are copied from the checked-in legacy schema. They are included to preserve exact column types and declared constraints for code review. They are **not** the final multi-tenant schema; consult the staged migration for intended additions/conversions.

### `users`

```sql
create table users (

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
  created_at      timestamptz not null default now()
);
```

### `classes`

```sql
create table classes (

  id                uuid primary key default gen_random_uuid(),
  name              text not null unique,
  level             text not null check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  class_teacher_id  uuid references users (id) on delete set null,
  status            text not null default 'active' check (status in ('active', 'inactive'))
);
```

### `subjects`

```sql
create table subjects (

  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  code         text not null unique,
  description  text not null default '',
  levels       text[] not null check (cardinality(levels) > 0),
  status       text not null default 'active' check (status in ('active', 'inactive'))
);
```

### `class_subjects`

```sql
create table class_subjects (

  class_id    uuid not null references classes (id) on delete cascade,
  subject_id  uuid not null references subjects (id) on delete cascade,
  subject_type text not null default 'general' check (subject_type in ('general', 'elective')),
  primary key (class_id, subject_id)
);
```

### `students`

```sql
create table students (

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
```

### `teacher_assignments`

```sql
create table teacher_assignments (

  id             uuid primary key default gen_random_uuid(),
  teacher_id     uuid not null references users (id) on delete cascade,
  class_id       uuid not null references classes (id) on delete cascade,
  subject_id     uuid not null references subjects (id) on delete cascade,
  academic_year  text not null,
  status         text not null default 'active' check (status in ('active', 'inactive')),
  unique (teacher_id, class_id, subject_id, academic_year)
);
```

### `assessments`

```sql
create table assessments (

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
```

### `activity_logs`

```sql
create table activity_logs (

  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references users (id) on delete set null,
  user_name   text not null,
  role        text not null,
  action      text not null,
  details     text not null default '',
  created_at  timestamptz not null default now()
);
```

### `settings`

```sql
create table settings (

  id             int primary key default 1 check (id = 1),
  school_name    text not null,
  address        text not null default '',
  academic_year  text not null,
  current_term   text not null default 'First Term',
  principal      text not null default 'The Principal'
);
```

### `student_class_history`

```sql
create table student_class_history (

  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references students (id) on delete cascade,
  class_id       uuid not null references classes (id) on delete cascade,
  academic_year  text not null,
  action         text not null check (action in ('Promoted', 'Graduated')),
  to_class_id    uuid references classes (id) on delete set null,
  changed_by     uuid references users (id) on delete set null,
  created_at     timestamptz not null default now()
);
```

### `announcements`

```sql
create table announcements (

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
```

### `announcement_reads`

```sql
create table announcement_reads (

  announcement_id  uuid not null references announcements (id) on delete cascade,
  user_id          uuid not null references users (id) on delete cascade,
  read_at          timestamptz not null default now(),
  primary key (announcement_id, user_id)
);
```

### `announcement_deliveries`

```sql
create table announcement_deliveries (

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
```

### `attendance`

```sql
create table attendance (

  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references students (id) on delete cascade,
  class_id         uuid not null references classes (id) on delete cascade,
  attendance_date  date not null,
  status           text not null check (status in ('present', 'absent', 'late', 'excused')),
  marked_by        uuid references users (id) on delete set null,
  updated_at       timestamptz not null default now(),
  unique (student_id, attendance_date)
);
```

### `exam_papers`

```sql
create table exam_papers (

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
```

### `exam_questions`

```sql
create table exam_questions (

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
```

### `announcement_attachments`

```sql
create table announcement_attachments (

  id               uuid primary key default gen_random_uuid(),
  announcement_id  uuid not null references announcements (id) on delete cascade,
  filename         text not null,
  content_type     text not null,
  size             int  not null,
  data             bytea not null,
  created_at       timestamptz not null default now()
);
```

### `assessment_sheets`

```sql
create table assessment_sheets (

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
```

### `assessment_drafts`

```sql
create table assessment_drafts (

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
```

### `result_corrections`

```sql
create table result_corrections (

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
```

### `attendance_edit_requests`

```sql
create table attendance_edit_requests (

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
```

### `announcement_sms`

```sql
create table announcement_sms (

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
```

### `announcement_audio`

```sql
create table announcement_audio (

  announcement_id  uuid primary key references announcements (id) on delete cascade,
  filename         text not null,
  content_type     text not null,
  size             int  not null,
  data             bytea not null,
  created_at       timestamptz not null default now()
);
```

### `report_header`

```sql
create table report_header (

  id            int primary key default 1 check (id = 1),
  report_title  text not null default 'STUDENT REPORT CARD',
  motto         text not null default '',
  phone         text not null default '',
  email         text not null default '',
  show_logo     boolean not null default true
);
```

### `report_periods`

```sql
create table report_periods (

  academic_year     text not null,
  term              text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  term_begins       date,   -- first day of this term (attendance is counted from here)
  school_closes     date,   -- last day of this term (attendance is counted up to here)
  next_term_begins  date,   -- resumption date
  notice            text not null default '',
  updated_at        timestamptz not null default now(),
  primary key (academic_year, term)
);
```

### `report_fees`

```sql
create table report_fees (

  academic_year  text not null,
  term           text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  level          text not null check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  amount         numeric(12, 2) check (amount >= 0),
  note           text not null default '',
  primary key (academic_year, term, level)
);
```

### `report_level_signatures`

```sql
create table report_level_signatures (

  level           text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  principal_name  text not null default '',
  signature       text not null default ''
);
```

### `education_level_settings`

```sql
create table education_level_settings (

  level text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  electives_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
```

### `report_level_layouts`

```sql
create table report_level_layouts (

  level text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  sections jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
```

### `report_level_development_settings`

```sql
create table report_level_development_settings (

  level text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  settings jsonb not null default '{}'::jsonb,
  version integer not null default 1 check (version > 0),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now()
);
```

### `report_student_development_assessments`

```sql
create table report_student_development_assessments (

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
```

### `report_head_teacher_comments`

```sql
create table report_head_teacher_comments (

  student_id    uuid not null references students (id) on delete cascade,
  class_id      uuid not null references classes (id) on delete cascade,
  academic_year text not null,
  term          text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  comment       text not null default '',
  updated_by    uuid references users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (student_id, class_id, academic_year, term)
);
```

### `report_head_teacher_signatures`

```sql
create table report_head_teacher_signatures (

  class_id          uuid not null references classes (id) on delete cascade,
  academic_year     text not null,
  term              text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  head_teacher_name text not null default '',
  signature         text not null default '',
  updated_by        uuid references users (id) on delete set null,
  updated_at        timestamptz not null default now(),
  primary key (class_id, academic_year, term)
);
```

### `report_head_teacher_class_comments`

```sql
create table report_head_teacher_class_comments (

  class_id      uuid not null references classes (id) on delete cascade,
  academic_year text not null,
  term          text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  comment       text not null default '',
  updated_by    uuid references users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (class_id, academic_year, term)
);
```

### `grading_level_settings`

```sql
create table grading_level_settings (

  level       text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  config      jsonb not null,
  updated_at  timestamptz not null default now()
);
```

### `admission_level_settings`

```sql
create table admission_level_settings (

  level       text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  prefix      text not null default '',
  updated_at  timestamptz not null default now()
);
```

### `term_attendance_sheets`

```sql
create table term_attendance_sheets (

  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes (id) on delete cascade,
  academic_year text not null,
  term text not null check (term in ('First Term', 'Second Term', 'Third Term')),
  total_school_days integer not null check (total_school_days between 1 and 366),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved')),
  created_by uuid references users (id) on delete set null,
  reviewed_by uuid references users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, academic_year, term)
);
```

### `term_attendance_records`

```sql
create table term_attendance_records (

  sheet_id uuid not null references term_attendance_sheets (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  present integer not null default 0 check (present >= 0),
  absent integer not null default 0 check (absent >= 0),
  late integer not null default 0 check (late >= 0),
  excused integer not null default 0 check (excused >= 0),
  primary key (sheet_id, student_id)
);
```


## Global identity RLS additions — 8 December 2026

- `users` remains a global identity table and does not receive `school_id`. It now has forced RLS with policies for current-school membership visibility, narrowly scoped identity lookup during school membership creation, and explicit platform context.
- `school_memberships` now has forced RLS. Normal school requests see only memberships for their current `app.tenant_id`; platform control-plane requests use transaction-local `app.platform_auth`.
- These policies were validated by GitHub Actions run 665 against a disposable PostgreSQL 16 database and a restricted non-owner, NOBYPASSRLS application role. They have not been applied to a live school database.
