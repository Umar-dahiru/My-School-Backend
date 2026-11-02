-- Migration: introduce the four supported staff roles.
-- Scope: users table only. This file is intentionally separate from schema.sql
-- and is NOT executed automatically by npm run migrate.
--
-- Roles after migration:
--   head_admin   - system-wide administrator
--   section_admin - administrator restricted to one education section
--   teacher      - assigned classes/subjects only
--   class_teacher - teacher permissions plus report-card comments/signature
--
-- Run against the intended database only after taking a backup.

BEGIN;

-- Replace the previous role constraint. PostgreSQL names an inline
-- "role ... CHECK (...)" constraint users_role_check by default.
ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_role_check;

-- Preserve existing administrator accounts and their IDs/passwords;
-- only their role value changes.
UPDATE users
   SET role = 'head_admin'
 WHERE role = 'admin';

-- Store the one education section assigned to a section administrator.
-- Valid values match the application's class levels.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS assigned_section text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'users'::regclass
       AND conname = 'users_role_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_role_check
      CHECK (role IN ('head_admin', 'section_admin', 'teacher', 'class_teacher'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'users'::regclass
       AND conname = 'users_assigned_section_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_assigned_section_check
      CHECK (assigned_section IS NULL OR assigned_section IN ('Nursery', 'Primary', 'JSS', 'SSS'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'users'::regclass
       AND conname = 'users_section_admin_requires_section'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_section_admin_requires_section
      CHECK (role <> 'section_admin' OR assigned_section IS NOT NULL);
  END IF;
END
$$;

COMMIT;

-- Verification:
-- SELECT role, assigned_section, count(*)
--   FROM users
--  GROUP BY role, assigned_section
--  ORDER BY role, assigned_section;
