# Nextech SMS — Legacy Database Schema Inventory

**Source:** `sql/schema.sql` on `main`  
**Extracted tables:** 38  
**Status:** Column inventory only; verify all keys, indexes, constraints, nullability, defaults, and relationships against the SQL file before making schema changes.

This reference describes the legacy schema. The staged multi-tenant migration adds platform identity/tenant tables and the tenant-owned `school_teacher_profiles` table, and adds `school_id` to tenant-owned legacy tables. This inventory is not a substitute for the migration's final target schema.

## 1. Table groups

### Identity and school structure

- **`users`:** `id`, `role`, `name`, `email`, `password_hash`, `phone`, `gender`, `qualification`, `employment_date`, `status`, `preferred_language`, `created_at`
- **`classes`:** `id`, `name`, `level`, `class_teacher_id`, `status`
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
- **`admission_level_settings`:** `level`, `prefix`, `updated_at`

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
- The exact tenant-owned table list and its constraints are defined in `sql/migrations/20261207_nextech_multitenant_foundation.sql`.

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
