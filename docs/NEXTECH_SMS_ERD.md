# Nextech SMS — Logical Entity Relationship Diagram

**Status:** Logical target model, not a verified database constraint diagram.  
**Source references:** `sql/schema.sql` and staged migration `sql/migrations/20261207_nextech_multitenant_foundation.sql`.

The diagram separates global identity from school tenancy. Relationships between school-owned records must ultimately use tenant-aware composite foreign keys where applicable. The current migration has not been executed or validated, and not every logical relationship below is guaranteed to exist as a database foreign key today.

## 1. Platform identity and tenancy

```mermaid
erDiagram
    USERS ||--o{ SCHOOL_MEMBERSHIPS : "has memberships"
    SCHOOLS ||--o{ SCHOOL_MEMBERSHIPS : "contains"
    USERS ||--o| PLATFORM_ADMINS : "may be platform admin"
    SCHOOLS ||--o{ SCHOOL_CODE_HISTORY : "code history"
    SCHOOLS ||--o{ SCHOOL_TEACHER_PROFILES : "owns staff profiles"
    USERS ||--o{ SCHOOL_TEACHER_PROFILES : "has school profiles"

    USERS {
        uuid id PK
        text role "legacy compatibility only"
        text name
        text email
        text password_hash
        text status
    }
    SCHOOLS {
        uuid id PK
        text name
        text school_code UK
        text status
    }
    SCHOOL_MEMBERSHIPS {
        uuid id PK
        uuid school_id FK
        uuid user_id FK
        text role
        text status
    }
    PLATFORM_ADMINS {
        uuid user_id PK,FK
        text status
    }
    SCHOOL_CODE_HISTORY {
        uuid id PK
        uuid school_id FK
        text previous_code
        text new_code
        uuid changed_by FK
        text reason
    }
    SCHOOL_TEACHER_PROFILES {
        uuid school_id PK,FK
        uuid user_id PK,FK
        text display_name
        text phone
        text gender
        text qualification
        date employment_date
    }
```

## 2. Core academic records

```mermaid
erDiagram
    SCHOOLS ||--o{ CLASSES : owns
    SCHOOLS ||--o{ SUBJECTS : owns
    SCHOOLS ||--o{ STUDENTS : owns
    SCHOOLS ||--o{ TEACHER_ASSIGNMENTS : owns
    CLASSES ||--o{ STUDENTS : enrolls
    CLASSES ||--o{ CLASS_SUBJECTS : offers
    SUBJECTS ||--o{ CLASS_SUBJECTS : included_in
    USERS ||--o{ TEACHER_ASSIGNMENTS : teaches
    CLASSES ||--o{ TEACHER_ASSIGNMENTS : assigned_to
    SUBJECTS ||--o{ TEACHER_ASSIGNMENTS : assigned_for
    STUDENTS ||--o{ ASSESSMENTS : receives
    CLASSES ||--o{ ASSESSMENTS : class_context
    SUBJECTS ||--o{ ASSESSMENTS : subject_context
    USERS ||--o{ ASSESSMENTS : entered_by
    STUDENTS ||--o{ STUDENT_CLASS_HISTORY : history
    CLASSES ||--o{ STUDENT_CLASS_HISTORY : class_history

    SCHOOLS {
        uuid id PK
    }
    CLASSES {
        uuid id PK
        uuid school_id FK
        text name
        text level
        uuid class_teacher_id
    }
    SUBJECTS {
        uuid id PK
        uuid school_id FK
        text name
        text code
    }
    CLASS_SUBJECTS {
        uuid school_id FK
        uuid class_id
        uuid subject_id
        text subject_type
    }
    STUDENTS {
        uuid id PK
        uuid school_id FK
        text admission_no
        text full_name
        uuid class_id
        uuid elective_subject_id
    }
    TEACHER_ASSIGNMENTS {
        uuid id PK
        uuid school_id FK
        uuid teacher_id
        uuid class_id
        uuid subject_id
        text academic_year
    }
    ASSESSMENTS {
        uuid id PK
        uuid school_id FK
        uuid student_id
        uuid class_id
        uuid subject_id
        uuid teacher_id
        text academic_year
        text term
    }
    STUDENT_CLASS_HISTORY {
        uuid id PK
        uuid school_id FK
        uuid student_id
        uuid class_id
        uuid to_class_id
        text academic_year
    }
```

## 3. Assessment workflow and examination records

```mermaid
erDiagram
    SCHOOLS ||--o{ ASSESSMENT_SHEETS : owns
    ASSESSMENT_SHEETS ||--o{ ASSESSMENT_DRAFTS : contains
    STUDENTS ||--o{ ASSESSMENT_DRAFTS : receives
    SCHOOLS ||--o{ RESULT_CORRECTIONS : owns
    SCHOOLS ||--o{ EXAM_PAPERS : owns
    EXAM_PAPERS ||--o{ EXAM_QUESTIONS : contains

    ASSESSMENT_SHEETS {
        uuid id PK
        uuid school_id FK
        uuid class_id
        uuid subject_id
        text academic_year
        text term
        text status
    }
    ASSESSMENT_DRAFTS {
        uuid sheet_id PK,FK
        uuid student_id PK
        numeric ca1
        numeric ca2
        numeric ca3
        numeric exam
    }
    RESULT_CORRECTIONS {
        uuid id PK
        uuid school_id FK
        uuid student_id
        uuid class_id
        uuid subject_id
        text reason
        uuid changed_by
    }
    EXAM_PAPERS {
        uuid id PK
        uuid school_id FK
        uuid teacher_id
        uuid class_id
        uuid subject_id
        text status
    }
    EXAM_QUESTIONS {
        uuid id PK
        uuid paper_id FK
        int position
        text body
        numeric marks
    }
```

## 4. Attendance

```mermaid
erDiagram
    SCHOOLS ||--o{ ATTENDANCE : owns
    STUDENTS ||--o{ ATTENDANCE : marked_for
    CLASSES ||--o{ ATTENDANCE : recorded_in
    SCHOOLS ||--o{ ATTENDANCE_EDIT_REQUESTS : owns
    CLASSES ||--o{ ATTENDANCE_EDIT_REQUESTS : requests_for
    SCHOOLS ||--o{ TERM_ATTENDANCE_SHEETS : owns
    TERM_ATTENDANCE_SHEETS ||--o{ TERM_ATTENDANCE_RECORDS : contains
    STUDENTS ||--o{ TERM_ATTENDANCE_RECORDS : summarized_for

    ATTENDANCE {
        uuid id PK
        uuid school_id FK
        uuid student_id
        uuid class_id
        date attendance_date
        text status
        uuid marked_by
    }
    ATTENDANCE_EDIT_REQUESTS {
        uuid id PK
        uuid school_id FK
        uuid class_id
        date attendance_date
        uuid requested_by
        text status
        uuid decided_by
    }
    TERM_ATTENDANCE_SHEETS {
        uuid id PK
        uuid school_id FK
        uuid class_id
        text academic_year
        text term
        int total_school_days
        text status
    }
    TERM_ATTENDANCE_RECORDS {
        uuid sheet_id PK,FK
        uuid student_id PK
        int present
        int absent
        int late
        int excused
    }
```

## 5. Configuration, reports, and communication

The following groups are tenant-owned in the target model:
- School settings, education-level settings, admission prefixes, and grading settings.
- Report headers, periods, fees, signatures, layouts, development settings, student assessments, and head-teacher comments/signatures.
- Announcements, read states, deliveries, attachments, SMS logs, and audio assets.
- Activity logs.

Their detailed columns are listed in `NEXTECH_SMS_DATABASE_DICTIONARY.md`. The final ERD must be regenerated after composite foreign keys and final table keys are validated.

## 6. Tenant-key rule

For every relationship between tenant-owned records, the intended invariant is:

`child.school_id = parent.school_id`

Where the relationship is persisted as a foreign key, use a composite key such as `(school_id, parent_id)` referencing the parent's matching unique/primary key. Application joins must include both the tenant ID and record ID. A plain record ID is not enough to prove that two rows belong to the same school.

## 7. Validation still required

- Confirm every table and column against the final migration target.
- Confirm primary keys and unique constraints.
- Add and validate composite tenant foreign keys.
- Confirm all optional relationships and delete behaviors.
- Verify school ownership for attachments and generated files.
- Verify RLS policy behavior with the real application database role.
- Replace this logical diagram with a verified schema diagram after disposable migration testing.
