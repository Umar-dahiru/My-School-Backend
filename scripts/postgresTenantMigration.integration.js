import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES } from '../src/middleware/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const databaseUrl = process.env.NEXTECH_TEST_DATABASE_URL || '';

function requireDisposableLocalDatabase(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('NEXTECH_TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  const host = parsed.hostname.toLowerCase();
  const appUrl = new URL(process.env.DATABASE_URL || '');
  const forbidden = /neon|sava|prod|production|render|supabase/i;

  if (!['127.0.0.1', 'localhost', '::1'].includes(host)
      || parsed.port !== '5432'
      || databaseName !== 'nextech_test'
      || forbidden.test(value)
      || parsed.searchParams.has('sslmode') && parsed.searchParams.get('sslmode') !== 'disable'
      || appUrl.hostname.toLowerCase() !== host
      || appUrl.port !== '5432'
      || decodeURIComponent(appUrl.pathname.replace(/^\//, '')) !== 'nextech_test'
      || appUrl.username !== 'nextech_tenant_probe'
      || appUrl.password !== 'nextech_probe_only'
      || forbidden.test(process.env.DATABASE_URL || '')) {
    throw new Error(
      'Refusing database integration tests: only localhost:5432/nextech_test is allowed. ' +
      'Use the isolated PostgreSQL service defined in GitHub Actions.'
    );
  }
}

const migrationPaths = [
  '20261207_nextech_multitenant_foundation.sql',
  '20261213_nextech_identity_rls.sql',
  '20261208_nextech_feature_billing.sql',
  '20261207_nextech_document_templates.sql',
  '20261209_nextech_tenant_unique_constraints.sql',
  '20261210_nextech_core_tenant_foreign_keys.sql',
  '20261211_nextech_operational_tenant_foreign_keys.sql',
  '20261212_nextech_tenant_association_keys.sql',
  '20261214_nextech_ai_assistant.sql',
  '20261215_nextech_ai_platform_quota.sql',
  '20261216_nextech_school_domains.sql',
  '20261217_nextech_school_registration_applications.sql',
  '20261218_nextech_core_feature_catalog.sql',
  '20261219_nextech_three_tier_billing.sql',
  '20261219_nextech_tier_availability_status.sql',
  '20261219_nextech_student_passport_photos.sql',
  '20261220_nextech_report_templates.sql',
  '20261215_nextech_enrollment_history.sql',
  '20261215_nextech_school_sections.sql',
  '20261222_fixed_report_card_settings.sql',
  '20261223_fixed_report_card_settings_hardening.sql',
  '20261221_report_card_verification.sql',
  '20261223_report_verification_privacy.sql',
  '20261223_report_verification_photo.sql',
  '20261224_report_verification_lookup_contract.sql',
  '../../migrations/20261213_school_password_resets.sql',
  '../../migrations/20261214_parent_accounts_and_password_resets.sql',
  '20261231_parent_link_unlink_status.sql',
  '20261231_parent_last_sign_in.sql',
  '20261231_parent_email_change.sql',
  '../../migrations/20261220_profile_pictures.sql',
  '../../migrations/20261226_parent_school_profiles_worker_grants.sql',
  '20261225_nextech_refresh_sessions.sql',
  '20261225_nextech_unique_user_phones.sql',
  '20261230_parent_school_chat_stage1.sql',
  '20261230_parent_school_chat_stage4.sql',
  '20261231_parent_school_chat_revoke_worker_delete.sql',
  '20261231_subscription_renewal_lifecycle.sql',
  '20270102_public_school_directory.sql',
];

const tenantTables = [
  'classes', 'school_sections', 'subjects', 'class_subjects', 'students', 'school_teacher_profiles', 'teacher_assignments',
  'assessments', 'activity_logs', 'settings', 'student_class_history',
  'announcements', 'announcement_reads', 'announcement_deliveries',
  'attendance', 'exam_papers', 'exam_questions', 'announcement_attachments',
  'assessment_sheets', 'assessment_drafts', 'result_corrections',
  'attendance_edit_requests', 'announcement_sms', 'report_header',
  'parent_school_chat_conversations', 'parent_school_chat_messages',
  'parent_school_chat_blocks', 'parent_school_chat_reports', 'parent_school_chat_preferences', 'school_notifications',
  'report_periods', 'report_fees', 'report_level_signatures',
  'education_level_settings', 'report_level_layouts',
  'report_level_development_settings', 'report_student_development_assessments',
  'report_templates', 'report_template_versions', 'report_card_settings',
  'report_head_teacher_comments', 'report_head_teacher_signatures',
  'report_head_teacher_class_comments', 'grading_level_settings',
  'admission_level_settings', 'term_attendance_sheets', 'term_attendance_records',
  'document_templates', 'document_template_versions',
  'school_feature_orders', 'school_feature_order_items', 'school_feature_subscriptions',
  'school_feature_order_events', 'school_subscriptions', 'billing_quotes', 'payments',
  'parent_school_profiles',
  'ai_feature_settings', 'ai_comment_drafts', 'ai_comment_approvals', 'ai_usage_events',
  'school_domains', 'school_code_history',
  'student_enrollment_baselines', 'student_enrollment_events', 'enrollment_billing_snapshots',
];

async function main() {
  requireDisposableLocalDatabase(databaseUrl);
  const client = new pg.Client({ connectionString: databaseUrl, ssl: false });
  await client.connect();

  try {
    await client.query('create role nextech_api nologin');
    await client.query('create role nextech_worker nologin');
    const schema = await readFile(path.join(root, 'sql/schema.sql'), 'utf8');
    await client.query(schema);
    console.log('Legacy baseline schema applied to disposable PostgreSQL.');

    // First validate the true fresh-install path: all tables exist, but there
    // are no legacy users/settings and therefore no placeholder school tenant.
    for (const migration of migrationPaths) {
      const sql = await readFile(path.join(root, 'sql/migrations', migration), 'utf8');
      await client.query(sql);
      console.log(`Fresh-install validation applied ${migration}`);
    }
    const unlinkConstraint = await client.query("select pg_get_constraintdef(oid) as definition from pg_constraint where conrelid = 'parent_student_links'::regclass and conname = 'parent_student_links_status_check'");
    assert.match(unlinkConstraint.rows[0]?.definition || '', /unlinked/, 'The additive unlink status must be accepted without deleting relationship rows.');
    const parentLastSignIn = await client.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'parent_accounts' and column_name = 'last_sign_in_at'");
    assert.equal(parentLastSignIn.rowCount, 1, 'Parent last sign-in must be stored on the existing parent account table.');
    const parentEmailChange = await client.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'parent_email_verifications' and column_name in ('purpose', 'target_email')");
    assert.equal(parentEmailChange.rowCount, 2, 'Parent email-change verification must reuse the existing verification table.');
        const phoneFormats = await client.query(
      "select normalize_ng_mobile_phone($1) as local, normalize_ng_mobile_phone($2) as international, normalize_ng_mobile_phone($3) as bare_international",
      ['0803 123 4567', '+234 803 123 4567', '2348031234567'],
    );
    assert.deepEqual(phoneFormats.rows[0], {
      local: '08031234567',
      international: '08031234567',
      bare_international: '08031234567',
    }, 'Nigerian phone formats must normalize to one local representation.');
    const phoneOwner = await client.query(
      "insert into users (role, name, email, password_hash, phone) values ('admin', 'Phone Index Owner', 'phone-index-owner@nextech.test', 'test-hash', '08031234567') returning phone",
    );
    assert.equal(phoneOwner.rows[0].phone, '08031234567',
      'The database trigger must store the canonical local phone format.');
    await assert.rejects(
      client.query(
        "insert into users (role, name, email, password_hash, phone) values ('admin', 'Phone Index Duplicate', 'phone-index-duplicate@nextech.test', 'test-hash', '+2348031234567')",
      ),
      (error) => error.code === '23505' && error.constraint === 'users_phone_unique',
      'Equivalent local and international phone formats must not create duplicate accounts.',
    );
    await assert.rejects(
      client.query(
        "insert into users (role, name, email, password_hash, phone) values ('admin', 'Invalid Phone', 'phone-index-invalid@nextech.test', 'test-hash', '12345')",
      ),
      (error) => error.code === '22023',
      'Invalid Nigerian phone numbers must not be stored.',
    );
    console.log('Verified normalized Nigerian phone storage and global uniqueness.');

    // The public verification route selects this exact lookup contract.
    // Executing the projection with LIMIT 0 validates every required return column
    // without exposing or creating any real verification token.
    const verificationProjection = await client.query(
      'select school_name as school, student_name as name, class_name as class, term, academic_year as "session", issued_at as "issuedAt", brand_color as "brandColor" from report_card_verification_lookup($1) limit 0',
      ['0'.repeat(64)],
    );
    assert.deepEqual(
      verificationProjection.fields.map((field) => field.name),
      ['school', 'name', 'class', 'term', 'session', 'issuedAt', 'brandColor'],
      'The public lookup must return every field selected by the verification route.',
    );
    const photoFunction = await client.query(
      "select to_regprocedure('public.report_card_verification_photo_path(text)') is not null as exists, report_card_verification_photo_path($1) is null as invalid_token_has_no_photo",
      ['0'.repeat(64)],
    );
    assert.deepEqual(photoFunction.rows[0], { exists: true, invalid_token_has_no_photo: true },
      'The photo lookup must exist and never return a photo path for an invalid token.');
    console.log('Verified public report lookup columns and invalid-token photo protection.');

    const tierSeed = await client.query(
      'select code, price_per_student_kobo, minimum_invoice_kobo, is_available, availability_status from tiers order by sort_order',
    );
    assert.deepEqual(tierSeed.rows, [
      { code: 'tier_1', price_per_student_kobo: '20000', minimum_invoice_kobo: '3000000', is_available: true, availability_status: 'live' },
      { code: 'tier_2', price_per_student_kobo: '40000', minimum_invoice_kobo: '5000000', is_available: true, availability_status: 'live' },
      { code: 'tier_3', price_per_student_kobo: '60000', minimum_invoice_kobo: '7500000', is_available: true, availability_status: 'in_development' },
    ], 'Tier prices remain unchanged and lifecycle status defaults must match the approved product state.');
    const freshSchools = await client.query('select count(*)::int as total from schools');
    assert.equal(freshSchools.rows[0].total, 0,
      'A genuinely empty Nextech install must not create a placeholder school.');
    const freshTenantTables = await client.query(
      `select count(*)::int as total
         from pg_class
        where relnamespace = 'public'::regnamespace
          and relkind = 'r'
          and relname = any($1::text[])`,
      [tenantTables],
    );
    assert.equal(freshTenantTables.rows[0].total, tenantTables.length,
      'The fresh install must create the complete tenant-owned table set.');
    console.log('Verified empty fresh install creates tenant schema without a placeholder school.');

    // Reset only this guarded disposable CI database, then exercise the
    // existing legacy-data backfill scenario independently.
    await client.query('drop schema public cascade');
    await client.query('create schema public');
    await client.query('grant all on schema public to public');
    await client.query(schema);
    console.log('Recreated baseline schema for legacy backfill validation.');

    // Populate a representative single-school legacy installation before the
    // tenant foundation runs. These fixed IDs let the test prove that backfill
    // preserves existing identity and academic records.
    const legacyAdminId = '10000000-0000-4000-8000-000000000001';
    const legacyTeacherId = '10000000-0000-4000-8000-000000000002';
    const legacyClassId = '20000000-0000-4000-8000-000000000001';
    const legacySubjectId = '30000000-0000-4000-8000-000000000001';
    const legacyStudentId = '40000000-0000-4000-8000-000000000001';
    const legacyAssessmentId = '50000000-0000-4000-8000-000000000001';
    const legacyAttendanceId = '60000000-0000-4000-8000-000000000001';
    const legacyAnnouncementId = '70000000-0000-4000-8000-000000000001';
    const legacyDeliveryId = '80000000-0000-4000-8000-000000000001';

    await client.query(
      "insert into users (id, role, name, email, password_hash) values ($1, 'admin', 'Legacy Admin', 'legacy-admin@nextech.test', 'hash-admin'), ($2, 'teacher', 'Legacy Teacher', 'legacy-teacher@nextech.test', 'hash-teacher')",
      [legacyAdminId, legacyTeacherId],
    );
    await client.query(
      "insert into settings (id, school_name, academic_year) values (1, 'Legacy Test School', '2026/2027')",
    );
    await client.query(
      "insert into classes (id, name, level, class_teacher_id) values ($1, 'Primary 1', 'Primary', $2)",
      [legacyClassId, legacyTeacherId],
    );
    await client.query(
      "insert into subjects (id, name, code, levels) values ($1, 'English', 'ENG', array['Primary'])",
      [legacySubjectId],
    );
    await client.query(
      "insert into class_subjects (class_id, subject_id) values ($1, $2)",
      [legacyClassId, legacySubjectId],
    );
    await client.query(
      "insert into students (id, admission_no, full_name, gender, class_id) values ($1, 'LEG-001', 'Legacy Student', 'Male', $2)",
      [legacyStudentId, legacyClassId],
    );
    await client.query(
      "insert into teacher_assignments (teacher_id, class_id, subject_id, academic_year) values ($1, $2, $3, '2026/2027')",
      [legacyTeacherId, legacyClassId, legacySubjectId],
    );
    await client.query(
      "insert into assessments (id, student_id, class_id, subject_id, teacher_id, academic_year, term, ca1, ca2, ca3, exam) values ($1, $2, $3, $4, $5, '2026/2027', 'First Term', 10, 10, 10, 30)",
      [legacyAssessmentId, legacyStudentId, legacyClassId, legacySubjectId, legacyTeacherId],
    );
    await client.query(
      "insert into attendance (id, student_id, class_id, attendance_date, status, marked_by) values ($1, $2, $3, '2026-09-07', 'present', $4)",
      [legacyAttendanceId, legacyStudentId, legacyClassId, legacyAdminId],
    );
    await client.query(
      "insert into announcements (id, title, body, audience, created_by, created_by_name) values ($1, 'Legacy notice', 'Existing announcement', 'parents_all', $2, 'Legacy Admin')",
      [legacyAnnouncementId, legacyAdminId],
    );
    await client.query(
      "insert into announcement_deliveries (id, announcement_id, email, guardian_name) values ($1, $2, 'parent@nextech.test', 'Legacy Parent')",
      [legacyDeliveryId, legacyAnnouncementId],
    );

    const legacyIds = {
      admin: legacyAdminId,
      teacher: legacyTeacherId,
      class: legacyClassId,
      subject: legacySubjectId,
      student: legacyStudentId,
      assessment: legacyAssessmentId,
      attendance: legacyAttendanceId,
      announcement: legacyAnnouncementId,
      delivery: legacyDeliveryId,
    };
    for (const migration of migrationPaths) {
      if (migration === '20261222_fixed_report_card_settings.sql') {
        const school = await client.query("select id from schools where name='Legacy Test School'");
        const schoolId = school.rows[0].id;
        await client.query("insert into school_sections(school_id,name,sort_order,status) values($1,'Nursery',0,'active'),($1,'SSS',1,'active'),($1,'Middle School',2,'active') on conflict(school_id,lower(name)) do nothing",[schoolId]);
        await client.query(
          `insert into report_level_layouts(school_id,level,sections) values($1,'SSS',$2)
           on conflict(school_id,level) do update set sections=excluded.sections`,
          [schoolId,{template:'modern',attendanceSummary:true,subjectSummary:true,gradeKey:true,schoolSummary:true,affectiveAssessment:true,psychomotorAssessment:true,classTeacherComment:true,headTeacherComment:true,principalComment:true,principalSignature:true}],
        );
        await client.query(
          "insert into report_periods(school_id,academic_year,term) values($1,'2026/2027','First Term') on conflict(school_id,academic_year,term) do nothing",
          [schoolId],
        );
      }
      const sql = await readFile(path.join(root, 'sql/migrations', migration), 'utf8');
      await client.query(sql);
      console.log(`Applied ${migration}`);
    }

    const legacySchool = await client.query(
      "select id, name, school_code from schools where name = 'Legacy Test School'",
    );
    assert.equal(legacySchool.rows.length, 1, 'Legacy settings must provision exactly one tenant.');
    const legacySchoolId = legacySchool.rows[0].id;

    const directoryPolicy = await client.query(
      `select public_directory_enabled as enabled,
              has_column_privilege('nextech_worker','public.schools','public_directory_enabled','UPDATE') as can_toggle,
              has_column_privilege('nextech_worker','public.schools','name','UPDATE') as can_rename
         from schools where id = $1`,
      [legacySchoolId],
    );
    assert.deepEqual(directoryPolicy.rows[0], { enabled: false, can_toggle: true, can_rename: false },
      'School directory must be private by default and runtime may update only the opt-in flag.');

    const refreshSessionSecurity = await client.query(
      `select c.relrowsecurity as rls_enabled,
              c.relforcerowsecurity as rls_forced,
              has_table_privilege('nextech_worker','public.auth_refresh_sessions','SELECT') as can_select,
              has_table_privilege('nextech_worker','public.auth_refresh_sessions','INSERT') as can_insert,
              has_table_privilege('nextech_worker','public.auth_refresh_sessions','UPDATE') as can_update,
              has_table_privilege('nextech_worker','public.auth_refresh_sessions','DELETE') as can_delete,
              pg_get_expr(p.polqual,p.polrelid) as using_policy,
              pg_get_expr(p.polwithcheck,p.polrelid) as check_policy
         from pg_class c
         join pg_policy p on p.polrelid = c.oid
        where c.oid = 'public.auth_refresh_sessions'::regclass
          and p.polname = 'auth_refresh_sessions_scoped_access'`,
    );
    assert.equal(refreshSessionSecurity.rows.length, 1, 'Refresh-session RLS policy must exist.');
    assert.deepEqual(
      refreshSessionSecurity.rows[0],
      {
        rls_enabled: true,
        rls_forced: true,
        can_select: true,
        can_insert: true,
        can_update: true,
        can_delete: true,
        using_policy: refreshSessionSecurity.rows[0].using_policy,
        check_policy: refreshSessionSecurity.rows[0].check_policy,
      },
      'The Worker role must have CRUD privileges while forced RLS protects refresh sessions.',
    );
    assert.match(refreshSessionSecurity.rows[0].using_policy, /app\.platform_auth/);
    assert.match(refreshSessionSecurity.rows[0].using_policy, /app\.user_id/);
    assert.match(refreshSessionSecurity.rows[0].check_policy, /app\.user_id/);


    // Exercise the public lookup with a synthetic fixture in this disposable database.
    // The hash is test data only; no real verification token is created or logged.
    const verificationFixtureHash = 'a'.repeat(64);
    await client.query('begin');
    try {
    await client.query(
      "update students set photo_path = 'integration-test-photo.jpg' where id = $1 and school_id = $2",
      [legacyIds.student, legacySchoolId],
    );
    await client.query(
      "update report_card_settings set settings = jsonb_set(settings, '{show,verificationPhoto}', 'true'::jsonb, true) where school_id = $1",
      [legacySchoolId],
    );
    await client.query(
      `insert into report_card_verification_tokens
        (school_id,student_id,class_id,academic_year,term,token_hash,school_name,student_name,class_name)
       values($1,$2,$3,'2026/2027','First Term',$4,'Legacy Test School','Legacy Student','Primary 1')`,
      [legacySchoolId, legacyIds.student, legacyIds.class, verificationFixtureHash],
    );
    const verificationFixture = await client.query(
      'select school_name,student_name,class_name,term,academic_year,issued_at,brand_color from report_card_verification_lookup($1)',
      [verificationFixtureHash],
    );
    assert.equal(verificationFixture.rows.length, 1);
    assert.equal(verificationFixture.rows[0].brand_color, '#2f7a5f',
      'The lookup must return the issuing school report-card accent.');
    assert.ok(verificationFixture.rows[0].issued_at instanceof Date,
      'The lookup must return issued_at as a timestamp.');
    const enabledPhotoPath = await client.query(
      'select report_card_verification_photo_path($1) as path',
      [verificationFixtureHash],
    );
    assert.equal(enabledPhotoPath.rows[0].path, 'integration-test-photo.jpg',
      'The photo lookup must return the issuing student photo only when enabled.');
    await client.query(
      "update report_card_settings set settings = jsonb_set(settings, '{show,verificationPhoto}', 'false'::jsonb, true) where school_id = $1",
      [legacySchoolId],
    );
    const disabledPhotoPath = await client.query(
      'select report_card_verification_photo_path($1) as path',
      [verificationFixtureHash],
    );
    assert.equal(disabledPhotoPath.rows[0].path, null,
      'The photo lookup must respect the school photo visibility toggle.');
    console.log('Verified tenant-bound brand colour and photo-toggle behavior for a synthetic report token.');
    } finally {
      await client.query('rollback');
    }

    const migratedReportSettings = await client.query(
      'select version, settings from report_card_settings where school_id=$1',
      [legacySchoolId],
    );
    const legacyTemplatePrivileges = await client.query(
      `select has_table_privilege('nextech_worker','report_templates','SELECT') as can_read,
              has_table_privilege('nextech_worker','report_templates','INSERT') as can_insert,
              has_table_privilege('nextech_worker','report_templates','UPDATE') as can_update,
              has_table_privilege('nextech_worker','report_templates','DELETE') as can_delete,
              has_table_privilege('nextech_worker','report_templates','TRUNCATE') as can_truncate`,
    );
    assert.deepEqual(legacyTemplatePrivileges.rows[0],{can_read:true,can_insert:false,can_update:false,can_delete:false,can_truncate:false},
      'Legacy report templates remain available to runtime readers without write grants.');
    await assert.rejects(client.query('insert into report_templates default values'),/read-only for this release/i);
    await assert.rejects(client.query('update report_templates set id=id'),/read-only for this release/i);
    await assert.rejects(client.query('delete from report_templates'),/read-only for this release/i);
    await assert.rejects(client.query('truncate report_templates'));
    await assert.rejects(client.query('insert into report_template_versions default values'),/read-only for this release/i);
    await assert.rejects(client.query('update report_template_versions set id=id'));
    await assert.rejects(client.query('delete from report_template_versions'));
    await assert.rejects(client.query('truncate report_template_versions'),/read-only for this release/i);

    assert.equal(migratedReportSettings.rows.length, 1,
      'Every existing tenant receives one fixed report-card settings record.');
    assert.equal(migratedReportSettings.rows[0].settings.version,migratedReportSettings.rows[0].version,
      'The JSON settings version matches the tenant settings row version.');
    const migratedIssuedPeriod = await client.query(
      'select report_settings_version,report_design_id,report_settings_snapshot from report_periods where school_id=$1 and academic_year=$2 and term=$3',
      [legacySchoolId,'2026/2027','First Term'],
    );
    assert.equal(migratedIssuedPeriod.rows[0].report_settings_version,migratedReportSettings.rows[0].version,
      'Existing issued periods are pinned to the migrated settings version.');
    assert.equal(migratedIssuedPeriod.rows[0].report_design_id,'per-level',
      'Existing issued periods retain per-level design selection.');
    assert.deepEqual(migratedIssuedPeriod.rows[0].report_settings_snapshot,migratedReportSettings.rows[0].settings,
      'Existing issued periods receive a snapshot so reprints do not drift after settings changes.');
    assert.equal(migratedReportSettings.rows[0].settings.designByLevel.primary, 'classic-green',
      'The seeded Classic template migrates to the same fixed Classic design for Primary.');
    assert.equal(migratedReportSettings.rows[0].settings.show.attendance, true,
      'The seeded template keeps its visible attendance section.');
    assert.equal(migratedReportSettings.rows[0].settings.show.resultSummary, true,
      'The seeded template keeps its visible result summary.');
    assert.equal(migratedReportSettings.rows[0].settings.show.affective, true,
      'The SSS legacy layout keeps its enabled affective ratings switch.');
    assert.equal(migratedReportSettings.rows[0].settings.show.psychomotor, true,
      'The SSS legacy layout keeps its enabled psychomotor ratings switch.');
    assert.deepEqual(migratedReportSettings.rows[0].settings.look,{accent:'#2f7a5f',textSize:'normal'},
      'The seeded Classic template keeps its existing accent and ten-point text size.');
    assert.deepEqual(migratedReportSettings.rows[0].settings.show,{
      photo:false,verificationQr:false,stamp:false,watermark:false,pageBorder:false,
      attendance:true,resultSummary:true,gradeKey:true,schoolSummary:true,
      affective:true,psychomotor:true,comments:true,nextTermAndFees:true,
      position:true,promotion:true,classSize:true,classAverage:false,
      subjectPosition:false,remarkColumn:true,ca3Column:true,
    },'Every fixed switch matches the seeded Classic template visibility and fields.');
    assert.equal(migratedReportSettings.rows[0].settings.designByLevel.middle_school,'classic-green',
      'A custom non-nursery school section receives a compatible general design.');
    assert.equal(migratedReportSettings.rows[0].settings.designByLevel.sss,'modern-banner',
      'The existing SSS Modern layout migrates to the fixed Modern Banner design.');
    assert.equal(migratedReportSettings.rows[0].settings.designByLevel.nursery,'classic-green',
      'Migration preserves the seeded Classic design for Nursery instead of silently changing issued report appearance.');
    assert.equal(migratedReportSettings.rows[0].settings.footerText,'');

    const migrationAgain = await readFile(path.join(root, 'sql/migrations', '20261223_fixed_report_card_settings_hardening.sql'), 'utf8');
    await client.query(migrationAgain);
    const afterRepeat = await client.query('select version, settings from report_card_settings where school_id=$1',[legacySchoolId]);
    assert.equal(afterRepeat.rows[0].version, migratedReportSettings.rows[0].version,
      'The fixed report-card settings migration is idempotent.');
    assert.deepEqual(afterRepeat.rows[0].settings, migratedReportSettings.rows[0].settings,
      'Re-running the migration does not overwrite school choices.');

    const issuedSnapshot = { ...migratedReportSettings.rows[0].settings, issuedFixture:true };
    await client.query(
      `insert into report_periods(school_id,academic_year,term,report_settings_version,report_design_id,report_settings_snapshot)
       values($1,'2026/2027','Second Term',$3,'per-level',$2)
       on conflict(school_id,academic_year,term) do update
         set report_settings_snapshot=coalesce(report_periods.report_settings_snapshot,excluded.report_settings_snapshot)`,
      [legacySchoolId,issuedSnapshot,migratedReportSettings.rows[0].version],
    );
    await client.query(
      `update report_card_settings set version=version+1,settings=jsonb_set(settings,'{look,accent}','"#123456"') where school_id=$1`,
      [legacySchoolId],
    );
    const reprintSnapshot = await client.query(
      'select report_settings_version,report_design_id,report_settings_snapshot from report_periods where school_id=$1 and academic_year=$2 and term=$3',
      [legacySchoolId,'2026/2027','Second Term'],
    );
    assert.equal(reprintSnapshot.rows[0].report_settings_version,migratedReportSettings.rows[0].version,
      'Issued report versions remain pinned to the original settings version.');
    assert.equal(reprintSnapshot.rows[0].report_design_id,'per-level');
    assert.deepEqual(reprintSnapshot.rows[0].report_settings_snapshot,issuedSnapshot,
      'Changing current settings does not mutate the issued report snapshot.');



    const backfilledSections = await client.query(
      'select name from school_sections where school_id = $1 order by sort_order, name',
      [legacySchoolId],
    );
    assert.deepEqual(backfilledSections.rows.map((row) => row.name).sort(), ['JSS', 'Middle School', 'Nursery', 'Primary', 'SSS'],
      'Existing schools retain the familiar section names as editable school-owned records.');
    const legacyClassSection = await client.query(
      'select c.level from classes c join school_sections ss on ss.school_id = c.school_id and ss.name = c.level where c.school_id = $1 and c.id = $2',
      [legacySchoolId, legacyIds.class],
    );
    assert.equal(legacyClassSection.rows.length, 1,
      'Legacy class section values must be linked to the newly provisioned section catalog.');

    // Enrollment-history backfill establishes a baseline, not a claim about
    // earlier terms. Move only this disposable fixture's baseline back two
    // days so we can verify an as-of count before and after a later status
    // transition without relying on wall-clock timing.
    const enrollmentBaseline = await client.query(
      'select baseline_date from student_enrollment_baselines where school_id = $1',
      [legacySchoolId],
    );
    assert.equal(enrollmentBaseline.rows.length, 1, 'Every existing school receives one enrollment baseline.');
    const baselineEvent = await client.query(
      `select status, event_type from student_enrollment_events
        where school_id = $1 and student_id = $2 and event_type = 'baseline'`,
      [legacySchoolId, legacyIds.student],
    );
    assert.equal(baselineEvent.rows.length, 1);
    assert.equal(baselineEvent.rows[0].status, 'Active');
    await client.query(
      'update student_enrollment_baselines set baseline_date = current_date - 2 where school_id = $1',
      [legacySchoolId],
    );
    await client.query(
      `update student_enrollment_events
          set recorded_at = (current_date - interval '2 days')::timestamp
        where school_id = $1 and student_id = $2 and event_type = 'baseline'`,
      [legacySchoolId, legacyIds.student],
    );
    await client.query(
      "update students set status = 'Inactive' where school_id = $1 and id = $2",
      [legacySchoolId, legacyIds.student],
    );
    await client.query(
      `update student_enrollment_events
          set recorded_at = (current_date - interval '1 day' + interval '12 hours')::timestamp
        where school_id = $1 and student_id = $2 and event_type = 'updated'`,
      [legacySchoolId, legacyIds.student],
    );
    const beforeWithdrawal = await client.query(
      `select count(*)::int as total
         from (
           select distinct on (student_id) student_id, status, admission_date, is_deleted
             from student_enrollment_events
            where school_id = $1 and recorded_at < (current_date - 1)::timestamp
            order by student_id, recorded_at desc, id desc
         ) latest
        where status = 'Active' and is_deleted = false
          and (admission_date is null or admission_date <= current_date - 1)`,
      [legacySchoolId],
    );
    assert.equal(beforeWithdrawal.rows[0].total, 1,
      'A student active at the term start remains billable even after a later withdrawal.');
    const afterWithdrawal = await client.query(
      `select count(*)::int as total
         from (
           select distinct on (student_id) student_id, status, admission_date, is_deleted
             from student_enrollment_events
            where school_id = $1 and recorded_at < current_date::timestamp
            order by student_id, recorded_at desc, id desc
         ) latest
        where status = 'Active' and is_deleted = false
          and (admission_date is null or admission_date <= current_date)`,
      [legacySchoolId],
    );
    assert.equal(afterWithdrawal.rows[0].total, 0,
      'A student withdrawn before a later term start is not billable.');
    await client.query(
      "update students set status = 'Active' where school_id = $1 and id = $2",
      [legacySchoolId, legacyIds.student],
    );

    const trialSubscription = await client.query(
      `select ss.status, t.code as tier_code, ss.student_count_at_billing,
              ss.trial_started_at, ss.trial_ends_at
         from school_subscriptions ss
         join tiers t on t.id = ss.tier_id
        where ss.school_id = $1 and ss.status = 'trial'`,
      [legacySchoolId],
    );
    assert.equal(trialSubscription.rows.length, 1, 'An existing active school receives exactly one default trial subscription.');
    assert.equal(trialSubscription.rows[0].tier_code, 'tier_2');
    assert.equal(trialSubscription.rows[0].student_count_at_billing, 1);
    assert.ok(new Date(trialSubscription.rows[0].trial_ends_at) > new Date(trialSubscription.rows[0].trial_started_at));

    assert.match(legacySchool.rows[0].school_code, /^NXT-[A-Z0-9]{6}$/);

    const memberships = await client.query(
      'select user_id, role from school_memberships where school_id = $1 order by role',
      [legacySchoolId],
    );
    assert.deepEqual(
      memberships.rows.map((row) => row.user_id).sort(),
      [legacyIds.admin, legacyIds.teacher].sort(),
      'Legacy users must retain their IDs and become memberships in the backfilled school.',
    );
    assert.equal(memberships.rows.find((row) => row.user_id === legacyIds.admin).role, 'school_admin');
    assert.equal(memberships.rows.find((row) => row.user_id === legacyIds.teacher).role, 'teacher');

    const preserved = [
      ['classes', legacyIds.class],
      ['subjects', legacyIds.subject],
      ['students', legacyIds.student],
      ['assessments', legacyIds.assessment],
      ['attendance', legacyIds.attendance],
      ['announcements', legacyIds.announcement],
      ['announcement_deliveries', legacyIds.delivery],
    ];
    for (const [table, id] of preserved) {
      const result = await client.query(
        'select school_id from ' + table + ' where id = $1',
        [id],
      );
      assert.equal(result.rows.length, 1, 'Legacy record ID must remain present: ' + table);
      assert.equal(result.rows[0].school_id, legacySchoolId, 'Legacy record must be backfilled: ' + table);
    }

    for (const [table, where, params] of [
      ['class_subjects', 'class_id = $1 and subject_id = $2', [legacyIds.class, legacyIds.subject]],
      ['teacher_assignments', 'teacher_id = $1 and class_id = $2 and subject_id = $3', [legacyIds.teacher, legacyIds.class, legacyIds.subject]],
    ]) {
      const association = await client.query(
        'select school_id from ' + table + ' where ' + where,
        params,
      );
      assert.equal(association.rows.length, 1, 'Legacy association must remain present: ' + table);
      assert.equal(association.rows[0].school_id, legacySchoolId, 'Legacy association must be backfilled: ' + table);
    }

    const globalIdentity = await client.query(
      "select count(*)::int as total from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'school_id'",
    );
    assert.equal(globalIdentity.rows[0].total, 0, 'Global users must remain unscoped identity records.');

    const setting = await client.query(
      'select school_id, school_name, academic_year from settings where school_id = $1',
      [legacySchoolId],
    );
    assert.equal(setting.rows[0].school_name, 'Legacy Test School');
    assert.equal(setting.rows[0].academic_year, '2026/2027');

    const teacherProfile = await client.query(
      'select school_id, user_id, display_name from school_teacher_profiles where school_id = $1 and user_id = $2',
      [legacySchoolId, legacyIds.teacher],
    );
    assert.equal(teacherProfile.rows.length, 1);
    assert.equal(teacherProfile.rows[0].display_name, 'Legacy Teacher');

    const expected = await client.query(
      `select c.relname as table_name, c.relrowsecurity as rls_enabled,
              c.relforcerowsecurity as rls_forced,
              exists (
                select 1 from pg_policies p
                 where p.schemaname = 'public' and p.tablename = c.relname
                   and p.qual ilike '%app.tenant_id%'
                   and p.with_check ilike '%app.tenant_id%'
              ) as tenant_policy
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any($1::text[])`,
      [tenantTables],
    );

    const byName = new Map(expected.rows.map((row) => [row.table_name, row]));
    const missing = tenantTables.filter((name) => !byName.has(name));
    const unsecured = expected.rows.filter((row) => !row.rls_enabled || !row.rls_forced || !row.tenant_policy);
    assert.deepEqual(missing, [], `Tenant tables missing after migrations: ${missing.join(', ')}`);
    assert.deepEqual(unsecured, [], 'Every tenant-owned table must have forced RLS and a tenant policy.');

    const foreignKeys = await client.query(
      `select count(*)::int as total
         from pg_constraint
        where contype = 'f'
          and conname like '%_school_fk'`,
    );
    assert.ok(foreignKeys.rows[0].total >= 40, 'Expected core and operational composite tenant foreign keys.');

    const associationKeys = await client.query(
      `select c.relname, pg_get_constraintdef(k.oid) as definition
         from pg_constraint k
         join pg_class c on c.oid = k.conrelid
        where k.contype = 'p'
          and c.relname = any($1::text[])`,
      [['class_subjects', 'announcement_reads', 'assessment_drafts', 'term_attendance_records']],
    );
    assert.equal(associationKeys.rows.length, 4, 'All four association tables must have primary keys.');
    for (const row of associationKeys.rows) {
      assert.match(row.definition, /school_id/i, `${row.relname} primary key must include school_id`);
    }

    const identityRls = await client.query(
      `select relname, relrowsecurity, relforcerowsecurity
         from pg_class
        where relnamespace = 'public'::regnamespace
          and relname = any($1::text[])
        order by relname`,
      [['users', 'school_memberships']],
    );
    assert.equal(identityRls.rows.length, 2);
    assert.ok(identityRls.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity),
      'Global identities and school memberships must have forced RLS.');
    const identityPolicies = await client.query(
      `select tablename, policyname from pg_policies
        where schemaname = 'public'
          and tablename = any($1::text[])`,
      [['users', 'school_memberships']],
    );
    assert.ok(identityPolicies.rows.some((row) => row.tablename === 'users' && row.policyname === 'users_context_select'));
    assert.ok(identityPolicies.rows.some((row) => row.tablename === 'users' && row.policyname === 'users_context_insert'));
    assert.ok(identityPolicies.rows.some((row) => row.tablename === 'school_memberships' && row.policyname === 'school_memberships_context_isolation'));

    // Exercise PostgreSQL RLS with a non-owner, non-BYPASSRLS role against
    // an actual school-owned billing table. The service account is privileged,
    // so all tenant assertions deliberately run after SET LOCAL ROLE.
    await client.query("create role nextech_tenant_probe login password 'nextech_probe_only' nosuperuser nobypassrls");
    await client.query('grant nextech_worker to nextech_tenant_probe');
    await client.query('grant usage on schema public to nextech_tenant_probe');
    await client.query('grant select, insert, update, delete on auth_refresh_sessions to nextech_tenant_probe');
    await client.query('grant select on parent_accounts to nextech_tenant_probe');
    await client.query('grant select on parent_student_links to nextech_tenant_probe');
    await client.query('grant select, insert, update on schools, users, school_memberships to nextech_tenant_probe');
    await client.query('grant select on platform_admins to nextech_tenant_probe');
    await client.query('grant select, insert on school_code_history to nextech_tenant_probe');
    await client.query('grant usage, select on all sequences in schema public to nextech_tenant_probe');
    await client.query('grant select, insert, update on school_domains to nextech_tenant_probe');
    await client.query('grant select, insert, update on school_registration_applications to nextech_tenant_probe');
    await client.query('grant select, insert on platform_audit_logs to nextech_tenant_probe');
    await client.query('grant select, insert on activity_logs to nextech_tenant_probe');
    await client.query('grant select, insert, update on report_card_settings to nextech_tenant_probe');
    await client.query('grant update on report_periods to nextech_tenant_probe');
    await client.query('grant select, insert on classes to nextech_tenant_probe');
    await client.query('grant select, insert, update, delete on class_subjects to nextech_tenant_probe');
    await client.query('grant select, insert, update, delete on school_sections to nextech_tenant_probe');
    await client.query('grant select, insert, update, delete on students to nextech_tenant_probe');
    await client.query('grant select on attendance, attendance_edit_requests to nextech_tenant_probe');
    await client.query('grant select on subjects, school_teacher_profiles to nextech_tenant_probe');
    await client.query('grant select, insert, update on admission_level_settings, education_level_settings, grading_level_settings to nextech_tenant_probe');
    await client.query('grant update on subjects, announcements, report_fees, report_level_development_settings, report_level_layouts, report_level_signatures, report_student_development_assessments to nextech_tenant_probe');
    await client.query('grant select on announcements, assessment_drafts to nextech_tenant_probe');
    await client.query('grant select on report_periods, report_header, report_fees, report_level_signatures, report_level_layouts, report_level_development_settings, report_student_development_assessments to nextech_tenant_probe');
    await client.query('grant select, insert, update on settings to nextech_tenant_probe');
    await client.query('grant select, insert on school_feature_orders to nextech_tenant_probe');
    await client.query('grant select, insert, update on ai_feature_settings to nextech_tenant_probe');
    await client.query('grant select, insert, update on ai_comment_drafts to nextech_tenant_probe');
    await client.query('grant select, insert on ai_comment_approvals to nextech_tenant_probe');
    await client.query('grant select, insert, update on ai_usage_events to nextech_tenant_probe');
    await client.query('grant select, insert, update on report_head_teacher_comments to nextech_tenant_probe');
    await client.query('grant select on report_templates, report_template_versions to nextech_tenant_probe');
    await client.query('grant select on assessments, assessment_sheets, student_class_history, teacher_assignments to nextech_tenant_probe');
    await client.query('grant select, insert, update, delete on ai_platform_quota_buckets to nextech_tenant_probe');
    await client.query('grant select, update on school_feature_subscriptions to nextech_tenant_probe');
    await client.query('grant select, insert on school_feature_order_events to nextech_tenant_probe');
    await client.query('grant select, update on tiers to nextech_tenant_probe');
    await client.query('grant select, insert, update on school_subscriptions, billing_quotes, payments to nextech_tenant_probe');
    await client.query('grant select, insert on student_enrollment_baselines, student_enrollment_events, enrollment_billing_snapshots to nextech_tenant_probe');
    await client.query('grant usage, select on sequence student_enrollment_events_id_seq to nextech_tenant_probe');
    // Public marketing pricing must remain readable without tenant or
    // platform identity; tier rows contain only public names and prices.
    await client.query('set role nextech_tenant_probe');
    await client.query("select set_config('app.tenant_id', '', false), set_config('app.platform_auth', 'false', false)");
    const publicTierCount = await client.query('select count(*)::int as count from tiers');
    assert.equal(publicTierCount.rows[0].count, 3);
    await client.query('reset role');

    const schoolA = await client.query(
      "insert into schools (name, school_code) values ('Tenant Probe A', 'NXT-AAAAAA') returning id",
    );
    const schoolB = await client.query(
      "insert into schools (name, school_code) values ('Tenant Probe B', 'NXT-BBBBBB') returning id",
    );
    const schoolAId = schoolA.rows[0].id;
    const schoolBId = schoolB.rows[0].id;
    const schoolC = await client.query(
      "insert into schools (name, school_code) values ('Tenant Probe C', 'NXT-CCCCCC') returning id",
    );
    const schoolCId = schoolC.rows[0].id;
    await client.query(
      `insert into school_sections (school_id, name, sort_order)
       values ($1, 'Primary', 10), ($2, 'Primary', 10)`,
      [schoolAId, schoolBId],
    );
    const newSchoolBaselines = await client.query(
      'select school_id from student_enrollment_baselines where school_id = any($1::uuid[])',
      [[schoolAId, schoolBId]],
    );
    assert.deepEqual(newSchoolBaselines.rows.map((row) => row.school_id).sort(), [schoolAId, schoolBId].sort(),
      'Schools created after the migration receive an enrollment baseline automatically.');
    // These test tenants are provisioned after the migration backfill, so
    // give each the same default Tier 2 trial that the Platform Admin
    // provisioning/approval workflow creates for newly onboarded schools.
    for (const schoolId of [schoolAId, schoolBId]) {
      await client.query(
        `insert into school_subscriptions
           (school_id, tier_id, status, student_count_at_billing, trial_started_at, trial_ends_at)
         select $1, id, 'trial', 0, now(), now() + interval '14 days'
           from tiers where code = 'tier_2'`,
        [schoolId],
      );
    }
    await client.query(
      `insert into school_domains (school_id, hostname, verification_status, verified_at, is_primary)
       values ($1, 'tenant-a.nextech.test', 'verified', now(), true),
              ($2, 'tenant-b.nextech.test', 'verified', now(), true)`,
      [schoolAId, schoolBId],
    );
    await client.query(
      'insert into ai_feature_settings (school_id, enabled) values ($1, false), ($2, false)',
      [schoolAId, schoolBId],
    );

    await client.query(
      `insert into report_card_settings(school_id,version,settings)
       values ($1,1,'{"version":1}'::jsonb),($2,1,'{"version":1}'::jsonb)`,
      [schoolAId,schoolBId],
    );

    // Seed one row per tenant as the privileged migration-test owner, then
    // prove a restricted school-A session cannot read school B's row.
    const billingOrders = await client.query(
      "insert into school_feature_orders (school_id, academic_year, term) values ($1, '2026/2027', 'First Term'), ($2, '2026/2027', 'First Term') returning id, school_id",
      [schoolAId, schoolBId],
    );

    const expiryFeatures = await client.query(
      "insert into saas_features (feature_key, name, price_per_term, currency) values ('expiry_probe_a', 'Expiry Probe A', 10, 'NGN'), ('expiry_probe_b', 'Expiry Probe B', 20, 'NGN') returning id, feature_key",
    );
    const featureAId = expiryFeatures.rows.find((row) => row.feature_key === 'expiry_probe_a').id;
    const featureBId = expiryFeatures.rows.find((row) => row.feature_key === 'expiry_probe_b').id;
    const orderAId = billingOrders.rows.find((row) => row.school_id === schoolAId).id;
    const orderBId = billingOrders.rows.find((row) => row.school_id === schoolBId).id;

    const itemA = await client.query(
      "insert into school_feature_order_items (school_id, order_id, feature_id, feature_key_snapshot, feature_name_snapshot, price_per_term_snapshot, currency) values ($1, $2, $3, 'expiry_probe_a', 'Expiry Probe A', 10, 'NGN') returning id",
      [schoolAId, orderAId, featureAId],
    );
    const itemAFuture = await client.query(
      "insert into school_feature_order_items (school_id, order_id, feature_id, feature_key_snapshot, feature_name_snapshot, price_per_term_snapshot, currency) values ($1, $2, $3, 'expiry_probe_b', 'Expiry Probe B', 20, 'NGN') returning id",
      [schoolAId, orderAId, featureBId],
    );
    const itemB = await client.query(
      "insert into school_feature_order_items (school_id, order_id, feature_id, feature_key_snapshot, feature_name_snapshot, price_per_term_snapshot, currency) values ($1, $2, $3, 'expiry_probe_a', 'Expiry Probe A', 10, 'NGN') returning id",
      [schoolBId, orderBId, featureAId],
    );
    await client.query(
      `insert into enrollment_billing_snapshots
         (school_id, academic_year, term, term_start_date, student_count, approval_note, approved_by)
       values ($1, '2026/2027', 'First Term', '2026-09-01', 12, 'Tenant A test snapshot', $3),
              ($2, '2026/2027', 'First Term', '2026-09-01', 34, 'Tenant B test snapshot', $3)`,
      [schoolAId, schoolBId, legacyIds.admin],
    );

    await client.query(
      `insert into school_feature_subscriptions
         (school_id, feature_id, order_id, order_item_id, academic_year, term,
          feature_key_snapshot, feature_name_snapshot, price_per_term_snapshot, currency, status, expires_at)
       values
         ($1, $2, $3, $4, '2026/2027', 'First Term', 'expiry_probe_a', 'Expiry Probe A', 10, 'NGN', 'active', now() - interval '1 day'),
         ($5, $6, $7, $8, '2026/2027', 'First Term', 'expiry_probe_b', 'Expiry Probe B', 20, 'NGN', 'active', now() + interval '30 days'),
         ($9, $2, $10, $11, '2026/2027', 'First Term', 'expiry_probe_a', 'Expiry Probe A', 10, 'NGN', 'active', now() - interval '1 day')`,
      [schoolAId, featureAId, orderAId, itemA.rows[0].id,
        schoolAId, featureBId, orderAId, itemAFuture.rows[0].id,
        schoolBId, orderBId, itemB.rows[0].id],
    );

    await client.query('begin');
    try {
      await client.query('set local role nextech_tenant_probe');
      await client.query("select set_config('app.tenant_id', $1, true)", [schoolAId]);
      const visible = await client.query('select school_id from school_feature_orders');
      assert.deepEqual(visible.rows.map((row) => row.school_id), [schoolAId]);
      const visibleSections = await client.query('select school_id, name from school_sections');
      assert.deepEqual(visibleSections.rows.map((row) => row.school_id), [schoolAId],
        'School sections must be isolated by forced row-level security.');
      await client.query('savepoint cross_tenant_section_insert');
      await assert.rejects(
        client.query(
          "insert into school_sections (school_id, name, sort_order) values ($1, 'Should Not Leak', 90)",
          [schoolBId],
        ),
        (error) => error.code === '42501',
      );
      await client.query('rollback to savepoint cross_tenant_section_insert');
      const visibleReportCardSettings = await client.query('select school_id from report_card_settings');
      assert.deepEqual(visibleReportCardSettings.rows.map(row => row.school_id), [schoolAId],
        'Fixed report-card settings must be isolated by tenant RLS.');
      await client.query('savepoint cross_tenant_report_settings_insert');
      await assert.rejects(
        client.query(
          `insert into report_card_settings(school_id,version,settings) values ($1,1,'{"version":1}'::jsonb)`,
          [schoolCId],
        ),
        error => error.code === '42501',
      );
      await client.query('rollback to savepoint cross_tenant_report_settings_insert');


      const visibleAiSettings = await client.query('select school_id from ai_feature_settings');
      assert.deepEqual(visibleAiSettings.rows.map((row) => row.school_id), [schoolAId]);
      const visibleEnrollmentSnapshots = await client.query('select school_id from enrollment_billing_snapshots');
      assert.deepEqual(visibleEnrollmentSnapshots.rows.map((row) => row.school_id), [schoolAId],
        'Enrollment billing snapshots must be isolated by school RLS.');

      await client.query('savepoint cross_tenant_snapshot_insert');
      await assert.rejects(
        client.query(
          `insert into enrollment_billing_snapshots
             (school_id, academic_year, term, term_start_date, student_count, approval_note, approved_by)
           values ($1, '2026/2027', 'Second Term', '2027-01-01', 1, 'Cross-tenant RLS probe', $2)`,
          [schoolBId, legacyIds.admin],
        ),
        (error) => error.code === '42501',
      );
      await client.query('rollback to savepoint cross_tenant_snapshot_insert');

      await client.query('savepoint cross_tenant_ai_insert');
      await assert.rejects(
        client.query(
          'insert into ai_feature_settings (school_id, enabled) values ($1, false)',
          [schoolBId],
        ),
        (error) => error.code === '42501',
      );
      await client.query('rollback to savepoint cross_tenant_ai_insert');

      // The global quota table is invisible to ordinary tenant context. Its
      // dedicated flag grants access only to that table, not other schools.
      await client.query('savepoint quota_context_denied');
      await assert.rejects(
        client.query(
          `insert into ai_platform_quota_buckets
             (provider, model, bucket_type, bucket_start, request_count)
           values ('gemini', 'gemini-3.8-flash', 'minute', date_trunc('minute', now()), 1)`,
        ),
        (error) => error.code === '42501',
      );
      await client.query('rollback to savepoint quota_context_denied');
      const hiddenQuota = await client.query('select count(*)::int as count from ai_platform_quota_buckets');
      assert.equal(hiddenQuota.rows[0].count, 0);

      await client.query("select set_config('app.ai_quota_context', 'true', true)");
      await client.query(
        `insert into ai_platform_quota_buckets
           (provider, model, bucket_type, bucket_start, request_count)
         values ('gemini', 'gemini-3.8-flash', 'minute', date_trunc('minute', now()), 1)`,
      );
      const visibleQuota = await client.query('select request_count from ai_platform_quota_buckets');
      assert.equal(visibleQuota.rows[0].request_count, 1);
      const stillTenantScoped = await client.query('select school_id from ai_feature_settings');
      assert.deepEqual(stillTenantScoped.rows.map((row) => row.school_id), [schoolAId]);

      await client.query('savepoint cross_tenant_insert');
      await assert.rejects(
        client.query(
          "insert into school_feature_orders (school_id, academic_year, term) values ($1, '2026/2027', 'First Term')",
          [schoolBId],
        ),
        (error) => error.code === '42501',
      );
      await client.query('rollback to savepoint cross_tenant_insert');
    } finally {
      await client.query('rollback');
    }

    // Verify the application query helper scopes RLS and SET LOCAL does not leak
    // tenant state when its pooled connection is checked out without tenant context.
    const { runWithTenantContext, query, pool } = await import('../src/db.js');
    try {
      const appVisibleA = await runWithTenantContext(
        schoolAId,
        () => query('select school_id from school_feature_orders order by school_id'),
      );
      assert.deepEqual(appVisibleA.rows.map((row) => row.school_id), [schoolAId]);

      const afterCommit = await pool.query(
        "select nullif(current_setting('app.tenant_id', true), '') as tenant_id",
      );
      assert.equal(afterCommit.rows[0].tenant_id, null, 'Tenant setting must not leak after COMMIT.');

      const appVisibleB = await runWithTenantContext(
        schoolBId,
        () => query('select school_id from school_feature_orders order by school_id'),
      );
      assert.deepEqual(appVisibleB.rows.map((row) => row.school_id), [schoolBId]);

      const { expireFeatureSubscriptions } = await import('../src/services/featureSubscriptionExpiry.js');
      const expiryResult = await expireFeatureSubscriptions();
      assert.deepEqual(expiryResult, {
        schoolsProcessed: 4,
        subscriptionsExpired: 2,
        failures: [],
      }, 'The scheduled expiry service must update expired rows independently for each tenant.');

      const expiryStates = await client.query(
        'select school_id, feature_key_snapshot, status from school_feature_subscriptions order by school_id, feature_key_snapshot',
      );
      const stateByKey = new Map(expiryStates.rows.map((row) => [row.school_id + ':' + row.feature_key_snapshot, row.status]));
      assert.equal(stateByKey.get(schoolAId + ':expiry_probe_a'), 'expired');
      assert.equal(stateByKey.get(schoolAId + ':expiry_probe_b'), 'active');
      assert.equal(stateByKey.get(schoolBId + ':expiry_probe_a'), 'expired');

      const expiryEvents = await client.query(
        "select count(*)::int as total from school_feature_order_events where event_type = 'expired' and order_id = any($1::uuid[])",
        [[orderAId, orderBId]],
      );
      assert.equal(expiryEvents.rows[0].total, 2, 'One expiry event must be recorded for each expired subscription.');

      // Exercise real school and platform login through the Express application
      // using the same restricted PostgreSQL role as normal tenant requests.
      const password = 'NextechIntegrationPassword!234';
      const passwordHash = await bcrypt.hash(password, 10);
      const schoolUser = await client.query(
        "insert into users (role, name, email, password_hash, phone, status) values ('admin', 'Tenant Login Admin', 'tenant-login@nextech.test', $1, '08031234567', 'active') returning id",
        [passwordHash],
      );
      const schoolUserId = schoolUser.rows[0].id;
      const schoolMemberships = await client.query(
        "insert into school_memberships (school_id, user_id, role, status) values ($1, $3, 'school_admin', 'active'), ($2, $3, 'school_admin', 'active') returning id, school_id",
        [schoolAId, schoolBId, schoolUserId],
      );
      const membershipAId = schoolMemberships.rows.find((row) => row.school_id === schoolAId).id;
      const membershipBId = schoolMemberships.rows.find((row) => row.school_id === schoolBId).id;
      const academicClasses = await client.query(
        "insert into classes (school_id, name, level, status) values ($1, 'Tenant A Primary 1', 'Primary', 'active'), ($2, 'Tenant B Primary 1', 'Primary', 'active') returning id, school_id, name",
        [schoolAId, schoolBId],
      );
      const schoolClassA = academicClasses.rows.find((row) => row.school_id === schoolAId);
      const schoolClassB = academicClasses.rows.find((row) => row.school_id === schoolBId);
      await client.query(
        "insert into settings (school_id, school_name, academic_year, admission_prefix) values ($1, 'Tenant A School', '2026/2027', 'NXT-A/'), ($2, 'Tenant B School', '2026/2027', 'NXT-B/')",
        [schoolAId, schoolBId],
      );
      await client.query(
        'update settings set require_approval = false where school_id = $1',
        [schoolAId],
      );
      const schoolAuthFixture = await client.query(
        `select u.status as user_status, sm.status as membership_status,
                s.status as school_status, s.school_code
           from users u
           join school_memberships sm on sm.user_id = u.id
           join schools s on s.id = sm.school_id
          where u.id = $1 and sm.school_id = $2`,
        [schoolUserId, schoolAId],
      );
      assert.equal(schoolAuthFixture.rows.length, 1);
      assert.equal(schoolAuthFixture.rows[0].user_status, 'active');
      assert.equal(schoolAuthFixture.rows[0].membership_status, 'active');
      assert.equal(schoolAuthFixture.rows[0].school_status, 'active');
      assert.equal(schoolAuthFixture.rows[0].school_code, 'NXT-AAAAAA');
      assert.equal(await bcrypt.compare(password, passwordHash), true);

      // Seed a real, opted-in AI feature subscription and academic records.
      // The API is exercised through the restricted application DB role and
      // an injected fake provider; no external Gemini request is made.
      const aiFeature = await client.query(
        `insert into saas_features (feature_key, name, description, price_per_term, currency, is_active)
         values ('ai_assistant', 'AI Assistant', 'Teacher-reviewed report comments', 0, 'NGN', true)
         on conflict (feature_key) do update set is_active = true
         returning id`,
      );
      const aiOrder = await client.query(
        `insert into school_feature_orders (school_id, academic_year, term, revision, status)
         values ($1, '2026/2027', 'First Term', 2, 'approved') returning id`,
        [schoolAId],
      );
      const aiOrderItem = await client.query(
        `insert into school_feature_order_items
           (school_id, order_id, feature_id, feature_key_snapshot, feature_name_snapshot,
            price_per_term_snapshot, currency)
         values ($1, $2, $3, 'ai_assistant', 'AI Assistant', 0, 'NGN')
         returning id`,
        [schoolAId, aiOrder.rows[0].id, aiFeature.rows[0].id],
      );
      await client.query(
        `insert into school_feature_subscriptions
           (school_id, feature_id, order_id, order_item_id, academic_year, term,
            feature_key_snapshot, feature_name_snapshot, price_per_term_snapshot,
            currency, status, expires_at)
         values ($1, $2, $3, $4, '2026/2027', 'First Term',
                 'ai_assistant', 'AI Assistant', 0, 'NGN', 'active', now() + interval '30 days')`,
        [schoolAId, aiFeature.rows[0].id, aiOrder.rows[0].id, aiOrderItem.rows[0].id],
      );
      await client.query(
        `insert into ai_feature_settings
           (school_id, enabled, policy_version, opted_in_by, opted_in_at, updated_by)
         values ($1, true, 'gemini-free-tier-data-use-v1', $2, now(), $2)
         on conflict (school_id) do update
           set enabled = true, policy_version = excluded.policy_version,
               opted_in_by = excluded.opted_in_by, opted_in_at = excluded.opted_in_at,
               updated_by = excluded.updated_by, updated_at = now()`,
        [schoolAId, schoolUserId],
      );

      const aiSubject = await client.query(
        `insert into subjects (school_id, name, code, levels)
         values ($1, 'Mathematics', 'AI-MATH', array['Primary']) returning id`,
        [schoolAId],
      );
      const aiStudents = await client.query(
        `insert into students (school_id, admission_no, full_name, gender, class_id, status)
         values ($1, 'AI-A-001', 'AI Integration Student A', 'Male', $2, 'Active'),
                ($3, 'AI-B-001', 'AI Integration Student B', 'Female', $4, 'Active')
         returning id, school_id`,
        [schoolAId, schoolClassA.id, schoolBId, schoolClassB.id],
      );
      const aiStudentAId = aiStudents.rows.find((row) => row.school_id === schoolAId).id;
      const aiStudentBId = aiStudents.rows.find((row) => row.school_id === schoolBId).id;
      await client.query(
        `insert into assessments
           (school_id, student_id, class_id, subject_id, teacher_id,
            academic_year, term, ca1, ca2, ca3, exam)
         values ($1, $2, $3, $4, $5, '2026/2027', 'First Term', 15, 15, 15, 30)`,
        [schoolAId, aiStudentAId, schoolClassA.id, aiSubject.rows[0].id, schoolUserId],
      );

      const aiExpress = (await import('express')).default;
      const { createServer: createAiServer } = await import('node:http');
      const { createAiRouter } = await import('../src/routes/ai.js');
      const { errorHandler: aiErrorHandler } = await import('../src/middleware/errors.js');
      const aiDb = await import('../src/db.js');
      let aiProviderCalls = 0;
      let aiPrompt = '';
      const aiTestApp = aiExpress();
      aiTestApp.use(aiExpress.json());
      aiTestApp.use((req, _res, next) => aiDb.runWithTenantContext(schoolAId, () => {
        req.user = {
          id: schoolUserId,
          role: 'admin',
          membershipRole: 'school_admin',
          schoolId: schoolAId,
        };
        next();
      }));
      aiTestApp.use('/api/ai', createAiRouter({
        aiConfig: {
          enabled: true,
          apiKey: 'disposable-integration-key',
          model: 'gemini-3.8-flash',
          monthlyLimit: 10,
          globalRequestsPerMinute: 10,
          globalRequestsPerDay: 100,
          maxOutputTokens: 100,
        },
        generateText: async ({ prompt }) => {
          aiProviderCalls += 1;
          aiPrompt = prompt;
          return {
            text: 'The learner demonstrates steady progress and should continue practising.',
            usage: { promptTokenCount: 35, candidatesTokenCount: 14 },
          };
        },
      }));
      aiTestApp.use(aiErrorHandler);
      const aiHttpServer = createAiServer(aiTestApp);
      await new Promise((resolve) => aiHttpServer.listen(0, '127.0.0.1', resolve));
      const aiBaseUrl = 'http://127.0.0.1:' + aiHttpServer.address().port + '/api/ai';

      try {
        const aiDraftResponse = await fetch(aiBaseUrl + '/report-comments/draft', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            studentId: aiStudentAId,
            classId: schoolClassA.id,
            academicYear: '2026/2027',
            term: 'First Term',
          }),
        });
        const aiDraftBody = await aiDraftResponse.json();
        assert.equal(aiDraftResponse.status, 402, 'Tier 3 AI endpoints must return Coming soon during MVP.');
        assert.match(aiDraftBody.error, /not enabled in the current development release/i);
        assert.equal(aiProviderCalls, 0, 'The provider must not be called for a Tier 3 endpoint during MVP.');

        const aiUsageEvents = await aiDb.runWithTenantContext(
          schoolAId,
          () => aiDb.query(
            `select request_status from ai_usage_events
              where school_id = $1 and user_id = $2`,
            [schoolAId, schoolUserId],
          ),
        );
        assert.equal(aiUsageEvents.rows.length, 0, 'Unavailable Tier 3 requests must not create AI usage events.');

        const globalBuckets = await client.query(
          `select bucket_type, request_count from ai_platform_quota_buckets
            where provider = 'gemini' and model = 'gemini-3.8-flash'`,
        );
        assert.equal(globalBuckets.rows.length, 0, 'Tier 3 AI endpoints must not reserve provider quota during MVP.');

      } finally {
        await new Promise((resolve, reject) => aiHttpServer.close((error) => error ? reject(error) : resolve()));
      }

      const platformUser = await client.query(
        "insert into users (role, name, email, password_hash, status) values ('admin', 'Nextech Platform Admin', 'platform-login@nextech.test', $1, 'active') returning id",
        [passwordHash],
      );
      await client.query(
        "insert into platform_admins (user_id, status) values ($1, 'active')",
        [platformUser.rows[0].id],
      );
      await client.query(
        `insert into parent_accounts (full_name, email, phone, password_hash, status, email_verified_at)
         values ('Integration Parent', 'parent-refresh@nextech.test', '08000000000', $1, 'active', now())`,
        [passwordHash],
      );
      const teacherUser = await client.query(
        "insert into users (role, name, email, password_hash, status) values ('teacher', 'Tenant A Teacher', 'tenant-teacher@nextech.test', $1, 'active') returning id",
        [passwordHash],
      );
      await client.query(
        "insert into school_memberships (school_id, user_id, role, status) values ($1, $2, 'teacher', 'active')",
        [schoolAId, teacherUser.rows[0].id],
      );
      const resetUser = await client.query(
        "insert into users (role, name, email, password_hash, status) values ('admin', 'Password Reset Admin', 'school-reset@nextech.test', $1, 'active') returning id",
        [passwordHash],
      );
      await client.query(
        "insert into school_memberships (school_id, user_id, role, status) values ($1, $2, 'school_admin', 'active')",
        [schoolAId, resetUser.rows[0].id],
      );

      const app = (await import('../src/app.js')).default;
      const runtimeDb = await import('../src/db.js');
      const runtimePrivilegeProbe = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        `select current_user as database_role,
                has_table_privilege(current_user, 'announcements', 'SELECT') as can_read_announcements,
                has_table_privilege(current_user, 'announcements', 'UPDATE') as can_update_announcements,
                has_table_privilege(current_user, 'assessment_drafts', 'SELECT') as can_read_assessment_drafts,
                has_table_privilege(current_user, 'parent_school_profiles', 'SELECT') as can_read_parent_school_profiles,
                has_table_privilege(current_user, 'parent_school_profiles', 'INSERT') as can_insert_parent_school_profiles,
                has_table_privilege(current_user, 'parent_school_profiles', 'UPDATE') as can_update_parent_school_profiles,
                has_table_privilege(current_user, 'parent_school_profiles', 'DELETE') as can_delete_parent_school_profiles,
                has_table_privilege(current_user, 'term_attendance_sheets', 'SELECT') as can_read_term_attendance_sheets,
                has_table_privilege(current_user, 'term_attendance_sheets', 'INSERT') as can_insert_term_attendance_sheets,
                has_table_privilege(current_user, 'term_attendance_sheets', 'UPDATE') as can_update_term_attendance_sheets,
                has_table_privilege(current_user, 'term_attendance_sheets', 'DELETE') as can_delete_term_attendance_sheets,
                has_table_privilege(current_user, 'term_attendance_records', 'SELECT') as can_read_term_attendance_records,
                has_table_privilege(current_user, 'term_attendance_records', 'INSERT') as can_insert_term_attendance_records,
                has_table_privilege(current_user, 'term_attendance_records', 'UPDATE') as can_update_term_attendance_records,
                has_table_privilege(current_user, 'term_attendance_records', 'DELETE') as can_delete_term_attendance_records,
                has_table_privilege(current_user, 'report_card_verification_tokens', 'SELECT') as can_read_report_verification_tokens,
                has_table_privilege(current_user, 'report_card_verification_tokens', 'INSERT') as can_insert_report_verification_tokens,
                has_table_privilege(current_user, 'report_card_verification_tokens', 'UPDATE') as can_update_report_verification_tokens,
                has_table_privilege(current_user, 'report_card_verification_tokens', 'DELETE') as can_delete_report_verification_tokens,
                has_table_privilege(current_user, 'report_card_settings', 'SELECT') as can_read_report_card_settings,
                has_table_privilege(current_user, 'report_card_settings', 'INSERT') as can_insert_report_card_settings,
                has_table_privilege(current_user, 'report_card_settings', 'UPDATE') as can_update_report_card_settings,
                has_table_privilege(current_user, 'report_periods', 'SELECT') as can_read_report_periods,
                has_table_privilege(current_user, 'report_periods', 'INSERT') as can_insert_report_periods,
                has_table_privilege(current_user, 'report_periods', 'UPDATE') as can_update_report_periods,
                has_table_privilege(current_user, 'auth_refresh_sessions', 'SELECT') as can_read_refresh_sessions,
                has_table_privilege(current_user, 'auth_refresh_sessions', 'INSERT') as can_insert_refresh_sessions,
                has_table_privilege(current_user, 'auth_refresh_sessions', 'UPDATE') as can_update_refresh_sessions,
                has_table_privilege(current_user, 'auth_refresh_sessions', 'DELETE') as can_delete_refresh_sessions,
                has_table_privilege(current_user, 'school_password_resets', 'SELECT') as can_read_school_password_resets,
                has_table_privilege(current_user, 'school_password_resets', 'UPDATE') as can_update_school_password_resets`,
      ));
      console.log('Tenant API runtime database privileges:', JSON.stringify(runtimePrivilegeProbe.rows[0]));
      assert.equal(runtimePrivilegeProbe.rows[0].can_read_announcements, true,
        'The runtime database role must be allowed to inspect announcement section labels.');
      assert.equal(runtimePrivilegeProbe.rows[0].can_update_announcements, true,
        'The runtime database role must be allowed to rename section labels on announcements.');
      assert.equal(runtimePrivilegeProbe.rows[0].can_read_assessment_drafts, true,
        'The runtime database role must be allowed to read tenant-scoped assessment drafts for report settings.');
      assert.equal(runtimePrivilegeProbe.rows[0].can_read_parent_school_profiles, true);
      assert.equal(runtimePrivilegeProbe.rows[0].can_insert_parent_school_profiles, true);
      assert.equal(runtimePrivilegeProbe.rows[0].can_update_parent_school_profiles, true);
      assert.equal(runtimePrivilegeProbe.rows[0].can_delete_parent_school_profiles, true);
      for (const privilege of [
        'can_read_term_attendance_sheets', 'can_insert_term_attendance_sheets',
        'can_update_term_attendance_sheets', 'can_delete_term_attendance_sheets',
        'can_read_term_attendance_records', 'can_insert_term_attendance_records',
        'can_update_term_attendance_records', 'can_delete_term_attendance_records',
        'can_read_report_verification_tokens', 'can_insert_report_verification_tokens',
        'can_update_report_verification_tokens', 'can_delete_report_verification_tokens',
        'can_read_report_card_settings', 'can_insert_report_card_settings', 'can_update_report_card_settings',
        'can_read_report_periods', 'can_insert_report_periods', 'can_update_report_periods',
      ]) assert.equal(runtimePrivilegeProbe.rows[0][privilege], true, 'Runtime database role must have ' + privilege + '.');
      assert.equal(runtimePrivilegeProbe.rows[0].can_read_refresh_sessions, true);
      const missingRuntimeTablePrivileges = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
        "where n.nspname = 'public' and c.relkind = 'r' " +
        "and c.relname not in ('report_templates', 'report_template_versions', 'parent_school_chat_conversations', 'parent_school_chat_messages', 'parent_school_chat_blocks', 'parent_school_chat_reports', 'parent_school_chat_preferences', 'school_notifications') " +
        "and not (has_table_privilege(current_user, c.oid, 'SELECT') " +
        "and has_table_privilege(current_user, c.oid, 'INSERT') " +
        "and has_table_privilege(current_user, c.oid, 'UPDATE') " +
        "and has_table_privilege(current_user, c.oid, 'DELETE')) order by c.relname",
      ));
      assert.deepEqual(missingRuntimeTablePrivileges.rows, [],
        'The Worker runtime role must match the existing dev table-grant contract for application tables.');
      const chatPrivileges = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        "select c.relname, has_table_privilege(current_user, c.oid, 'SELECT') as can_read, " +
        "has_table_privilege(current_user, c.oid, 'INSERT') as can_insert, " +
        "has_table_privilege(current_user, c.oid, 'UPDATE') as can_update, " +
        "has_table_privilege(current_user, c.oid, 'DELETE') as can_delete " +
        "from pg_class c where c.relname in ('parent_school_chat_conversations', 'parent_school_chat_messages', 'parent_school_chat_blocks', 'parent_school_chat_reports', 'parent_school_chat_preferences') order by c.relname",
      ));
      assert.equal(chatPrivileges.rows.length, 5, 'All parent-school chat tables must exist for the Worker runtime.');
      for (const privilege of chatPrivileges.rows) {
        assert.equal(privilege.can_read, true, privilege.relname + ' must be readable by the Worker runtime.');
        assert.equal(privilege.can_insert, true, privilege.relname + ' must accept inserts from the Worker runtime.');
        assert.equal(privilege.can_update, true, privilege.relname + ' must accept updates from the Worker runtime.');
        assert.equal(privilege.can_delete, false, privilege.relname + ' must not grant message/conversation deletion.');
      }
      const noticePrivileges = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        "select has_table_privilege(current_user, 'public.school_notifications', 'SELECT') as can_read, " +
        "has_table_privilege(current_user, 'public.school_notifications', 'INSERT') as can_insert, " +
        "has_table_privilege(current_user, 'public.school_notifications', 'UPDATE') as can_update, " +
        "has_table_privilege(current_user, 'public.school_notifications', 'DELETE') as can_delete",
      ));
      assert.equal(noticePrivileges.rows[0].can_read, true);
      assert.equal(noticePrivileges.rows[0].can_insert, true);
      assert.equal(noticePrivileges.rows[0].can_update, true);
      assert.equal(noticePrivileges.rows[0].can_delete, false, 'The scheduled Worker must not delete retained subscription notices.');
      const chatCleanupPrivilege = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        "select has_function_privilege(current_user, 'cleanup_parent_school_chat_expired()', 'EXECUTE') as can_cleanup",
      ));
      assert.equal(chatCleanupPrivilege.rows[0].can_cleanup, true, 'Worker runtime must execute the restricted 90-day chat cleanup function.');
      const chatCleanupProbe = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        'select cleanup_parent_school_chat_expired() as removed_count',
      ));
      assert.ok(Number.isInteger(chatCleanupProbe.rows[0].removed_count), 'Chat cleanup function must return the number of expired messages removed.');
      const legacyTemplatePrivileges = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        "select has_table_privilege(current_user, 'report_templates', 'SELECT') as can_read_templates, " +
        "has_table_privilege(current_user, 'report_templates', 'INSERT') as can_insert_templates, " +
        "has_table_privilege(current_user, 'report_template_versions', 'UPDATE') as can_update_template_versions",
      ));
      assert.deepEqual(legacyTemplatePrivileges.rows[0], {
        can_read_templates: true, can_insert_templates: false, can_update_template_versions: false,
      }, 'Legacy report templates must remain read-only for the Worker.');
      const missingSequencePrivileges = await runtimeDb.runWithTenantContext(schoolAId, () => runtimeDb.query(
        "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
        "where n.nspname = 'public' and c.relkind = 'S' " +
        "and not has_sequence_privilege(current_user, c.oid, 'USAGE') order by c.relname",
      ));
      assert.deepEqual(missingSequencePrivileges.rows, [], 'Worker runtime role must have usage on application sequences.');
      assert.equal(runtimePrivilegeProbe.rows[0].can_insert_refresh_sessions, true);
      assert.equal(runtimePrivilegeProbe.rows[0].can_update_refresh_sessions, true);
      assert.equal(runtimePrivilegeProbe.rows[0].can_delete_refresh_sessions, true);
      assert.equal(runtimePrivilegeProbe.rows[0].can_read_school_password_resets, true);
      assert.equal(runtimePrivilegeProbe.rows[0].can_update_school_password_resets, true);
      const httpServer = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => httpServer.once('listening', resolve));
      const address = httpServer.address();
      const request = async (route, { method = 'GET', body, token, origin, clientIp, cookie, refreshHeader = false, sessionType } = {}) => {
        const response = await fetch(`http://127.0.0.1:${address.port}${route}`, {
          method,
          headers: {
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            ...(token ? { authorization: 'Bearer ' + token } : {}),
            ...(origin ? { origin } : {}),
            'x-forwarded-proto': 'https',
            ...(clientIp ? { 'x-forwarded-for': clientIp } : {}),
            ...(cookie ? { cookie } : {}),
            ...(refreshHeader ? { 'x-nextech-refresh': '1' } : {}),
            ...(sessionType ? { 'x-nextech-session-type': sessionType } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: response.status, body: await response.json().catch(() => ({})), headers: response.headers };
      };

      try {
        const pendingEmailLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'tenant-login@nextech.test', password },
          origin: 'https://tenant-a.nextech.test',
          clientIp: '198.51.100.11',
        });
        assert.equal(pendingEmailLogin.status, 200);
        assert.equal(pendingEmailLogin.body.requiresSchoolSelection, true,
          'A user with multiple active school memberships must choose a school after password verification.');
        assert.equal(pendingEmailLogin.body.schools.length, 2);
        assert.equal(pendingEmailLogin.body.token, undefined,
          'No school session may be issued before the user selects a membership.');

        const wrongPasswordLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'tenant-login@nextech.test', password: 'WrongPassword!234' },
          clientIp: '198.51.100.16',
        });
        const unknownEmailLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'unknown@nextech.test', password },
          clientIp: '198.51.100.17',
        });
        assert.equal(wrongPasswordLogin.status, 401);
        assert.equal(unknownEmailLogin.status, 401);
        assert.equal(wrongPasswordLogin.body.error, 'Invalid email or password.');
        assert.equal(unknownEmailLogin.body.error, wrongPasswordLogin.body.error,
          'Unknown identities and wrong passwords must return the same generic message.');
        assert.equal(wrongPasswordLogin.body.requiresSchoolSelection, undefined);
        assert.equal(unknownEmailLogin.body.requiresSchoolSelection, undefined);

        const disabledAccount = await client.query(
          "update users set status = 'disabled' where id = $1",
          [schoolUserId],
        );
        assert.equal(disabledAccount.rowCount, 1);
        const disabledLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'tenant-login@nextech.test', password },
          clientIp: '198.51.100.18',
        });
        assert.equal(disabledLogin.status, 401);
        assert.equal(disabledLogin.body.error, 'Invalid email or password.',
          'Disabled accounts must use the same generic login error.');
        await client.query("update users set status = 'active' where id = $1", [schoolUserId]);

        const invalidSchoolChoice = await request('/api/auth/choose-school', {
          method: 'POST',
          body: {
            challengeToken: pendingEmailLogin.body.challengeToken,
            membershipId: '00000000-0000-4000-8000-000000000000',
          },
          clientIp: '198.51.100.19',
        });
        assert.equal(invalidSchoolChoice.status, 401);
        assert.equal(invalidSchoolChoice.body.error, 'Invalid email or password.');

        const pendingPhoneLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: '+234 803 123 4567', password },
          clientIp: '198.51.100.20',
        });
        assert.equal(pendingPhoneLogin.status, 200);
        assert.equal(pendingPhoneLogin.body.requiresSchoolSelection, true,
          'A Nigerian phone number in international format must resolve the same global identity.');

        const loginA = await request('/api/auth/choose-school', {
          method: 'POST',
          body: {
            challengeToken: pendingEmailLogin.body.challengeToken,
            membershipId: membershipAId,
          },
          origin: 'https://tenant-a.nextech.test',
          clientIp: '198.51.100.11',
        });
        const loginB = await request('/api/auth/choose-school', {
          method: 'POST',
          body: {
            challengeToken: pendingPhoneLogin.body.challengeToken,
            membershipId: membershipBId,
          },
          origin: 'https://tenant-b.nextech.test',
          clientIp: '198.51.100.12',
        });
        assert.equal(loginA.status, 200);
        assert.equal(loginB.status, 200);
        assert.equal(loginA.headers.get('access-control-allow-origin'), 'https://tenant-a.nextech.test');
        assert.equal(loginB.headers.get('access-control-allow-origin'), 'https://tenant-b.nextech.test');
        assert.equal(loginA.headers.get('access-control-allow-credentials'), 'true');
        const loginACookie = loginA.headers.get('set-cookie')?.split(';')[0];
        assert.match(loginACookie || '', /^nextech_refresh_school=/, 'School login must set the HttpOnly refresh cookie.');
        assert.match(loginA.headers.get('set-cookie') || '', /HttpOnly/i);
        assert.match(loginA.headers.get('set-cookie') || '', /Secure/i);
        assert.match(loginA.headers.get('set-cookie') || '', /SameSite=None/i);
        assert.match(loginA.headers.get('set-cookie') || '', /Partitioned/i);
        const accessPayload = JSON.parse(Buffer.from(loginA.body.token.split('.')[1], 'base64url').toString('utf8'));
        const loginBPayload = JSON.parse(Buffer.from(loginB.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(accessPayload.schoolId, schoolAId);
        assert.equal(accessPayload.membershipId, membershipAId);
        assert.equal(accessPayload.role, 'admin');
        assert.equal(loginBPayload.schoolId, schoolBId);
        assert.equal(loginBPayload.membershipId, membershipBId);
        assert.equal(loginBPayload.role, 'admin');
        assert.equal(accessPayload.exp - accessPayload.iat, 15 * 60, 'Access tokens must expire after 15 minutes.');
        const concurrentRefreshResults = await Promise.all([
          request('/api/auth/refresh', {
            method: 'POST', cookie: loginACookie, refreshHeader: true,
            sessionType: 'school_member', origin: 'https://tenant-a.nextech.test',
          }),
          request('/api/auth/refresh', {
            method: 'POST', cookie: loginACookie, refreshHeader: true,
            sessionType: 'school_member', origin: 'https://tenant-a.nextech.test',
          }),
        ]);
        const refreshA = concurrentRefreshResults.find((result) => result.status === 200);
        const concurrentRefreshA = concurrentRefreshResults.find((result) => result.status === 409);
        assert.ok(refreshA?.body.token, 'One concurrent refresh request must rotate successfully.');
        const refreshedAccessPayload = JSON.parse(Buffer.from(refreshA.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(refreshedAccessPayload.schoolId, schoolAId);
        assert.equal(refreshedAccessPayload.membershipId, membershipAId);
        assert.equal(refreshedAccessPayload.role, 'admin',
          'Refresh must preserve the one school membership and role bound to the original session.');
        assert.ok(concurrentRefreshA, 'The simultaneous old-token request must receive a retryable response.');
        assert.equal(concurrentRefreshA.headers.get('set-cookie'), null,
          'A concurrent refresh response must not clear the cookie set by the successful request.');
        const rotatedCookie = refreshA.headers.get('set-cookie')?.split(';')[0];
        assert.ok(rotatedCookie && rotatedCookie !== loginACookie, 'Refresh must rotate the opaque cookie.');

        const retriedConcurrentRefresh = await request('/api/auth/refresh', {
          method: 'POST', cookie: rotatedCookie, refreshHeader: true,
          sessionType: 'school_member', origin: 'https://tenant-a.nextech.test',
        });
        assert.equal(retriedConcurrentRefresh.status, 200,
          'A concurrent tab must be able to retry with the newly rotated cookie.');
        const latestCookie = retriedConcurrentRefresh.headers.get('set-cookie')?.split(';')[0];
        assert.ok(latestCookie && latestCookie !== rotatedCookie);

        await new Promise((resolve) => setTimeout(resolve, 10_100));
        const replayedRefresh = await request('/api/auth/refresh', {
          method: 'POST', cookie: loginACookie, refreshHeader: true,
          sessionType: 'school_member', origin: 'https://tenant-a.nextech.test',
        });
        assert.equal(replayedRefresh.status, 401, 'Reusing a rotated refresh token after the concurrency grace period must be rejected.');
        const familyRevokedRefresh = await request('/api/auth/refresh', {
          method: 'POST', cookie: latestCookie, refreshHeader: true,
          sessionType: 'school_member', origin: 'https://tenant-a.nextech.test',
        });
        assert.equal(familyRevokedRefresh.status, 401, 'Refresh-token replay must revoke the complete session family.');
        const loginBCookie = loginB.headers.get('set-cookie')?.split(';')[0];
        const logoutB = await request('/api/auth/logout', {
          method: 'POST',
          cookie: loginBCookie,
          refreshHeader: true,
          sessionType: 'school_member',
          origin: 'https://tenant-b.nextech.test',
        });
        assert.equal(logoutB.status, 200, 'Logout must revoke the refresh-token family.');
        const refreshAfterLogout = await request('/api/auth/refresh', {
          method: 'POST',
          cookie: loginBCookie,
          refreshHeader: true,
          sessionType: 'school_member',
          origin: 'https://tenant-b.nextech.test',
        });
        assert.equal(refreshAfterLogout.status, 401, 'A logged-out refresh token must no longer work.');

        const resetRequest = await request('/api/auth/forgot-school-password', {
          method: 'POST',
          body: { identifier: 'school-reset@nextech.test' },
          clientIp: '198.51.100.28',
        });
        assert.equal(resetRequest.status, 200,
          'Staff password recovery must accept an identifier without a school code.');
        assert.equal(resetRequest.body.message,
          'If an active school account matches those details, a password reset link will be sent shortly.');

        const resetToken = 'school-reset-token-for-integration-123456';
        const resetTokenHash = createHash('sha256').update(resetToken).digest('hex');
        await client.query(
          "insert into school_password_resets (user_id, school_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '30 minutes')",
          [resetUser.rows[0].id, schoolAId, resetTokenHash],
        );
        const newSchoolPassword = 'NewSchoolPassword!234';
        const resetPasswordResult = await request('/api/auth/reset-school-password', {
          method: 'POST',
          body: { token: resetToken, newPassword: newSchoolPassword },
          clientIp: '198.51.100.29',
        });
        assert.equal(resetPasswordResult.status, 200,
          'A valid staff reset token must change the global password without requiring a school code.');
        const reusedResetToken = await request('/api/auth/reset-school-password', {
          method: 'POST',
          body: { token: resetToken, newPassword: newSchoolPassword },
          clientIp: '198.51.100.29',
        });
        assert.equal(reusedResetToken.status, 400, 'A staff reset token must be single-use.');
        const oldPasswordAfterReset = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'school-reset@nextech.test', password },
          clientIp: '198.51.100.30',
        });
        assert.equal(oldPasswordAfterReset.status, 401);
        assert.equal(oldPasswordAfterReset.body.error, 'Invalid email or password.');
        const newPasswordAfterReset = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'school-reset@nextech.test', password: newSchoolPassword },
          clientIp: '198.51.100.31',
        });
        assert.equal(newPasswordAfterReset.status, 200);
        assert.equal(newPasswordAfterReset.body.user.schoolId, schoolAId,
          'The new global password must restore the correct school membership without a school code.');

        const platformLoginResult = await request('/api/auth/platform-login', {
          method: 'POST',
          body: { email: 'platform-login@nextech.test', password },
          origin: 'https://tenant-a.nextech.test',
          clientIp: '198.51.100.30',
        });
        assert.equal(platformLoginResult.status, 200, 'Platform login must create a refresh session.');
        const platformLoginPayload = JSON.parse(Buffer.from(platformLoginResult.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(platformLoginPayload.exp - platformLoginPayload.iat, 15 * 60, 'Platform access tokens must expire after 15 minutes.');
        const platformCookie = platformLoginResult.headers.get('set-cookie')?.split(';')[0];
        assert.match(platformCookie || '', /^nextech_refresh_platform=/);
        const platformRefresh = await request('/api/auth/refresh', {
          method: 'POST', cookie: platformCookie, refreshHeader: true, sessionType: 'platform_admin', origin: 'https://tenant-a.nextech.test',
        });
        assert.equal(platformRefresh.status, 200, 'Platform refresh must rotate successfully.');
        const platformPayload = JSON.parse(Buffer.from(platformRefresh.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(platformPayload.kind, 'platform_admin');
        assert.equal(platformPayload.exp - platformPayload.iat, 15 * 60, 'Refreshed platform access tokens must expire after 15 minutes.');

        const parentLogin = await request('/api/auth/parent-login', {
          method: 'POST',
          body: { email: 'parent-refresh@nextech.test', password },
          origin: 'https://tenant-a.nextech.test',
          clientIp: '198.51.100.31',
        });
        assert.equal(parentLogin.status, 200, 'Parent login must create a refresh session.');
        const parentLoginPayload = JSON.parse(Buffer.from(parentLogin.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(parentLoginPayload.exp - parentLoginPayload.iat, 15 * 60, 'Parent access tokens must expire after 15 minutes.');
        const parentCookie = parentLogin.headers.get('set-cookie')?.split(';')[0];
        assert.match(parentCookie || '', /^nextech_refresh_parent=/);
        const parentRefresh = await request('/api/auth/refresh', {
          method: 'POST', cookie: parentCookie, refreshHeader: true, sessionType: 'parent', origin: 'https://tenant-a.nextech.test',
        });
        assert.equal(parentRefresh.status, 200, 'Parent refresh must rotate successfully.');
        const parentPayload = JSON.parse(Buffer.from(parentRefresh.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(parentPayload.kind, 'parent');
        assert.equal(parentPayload.exp - parentPayload.iat, 15 * 60, 'Refreshed parent access tokens must expire after 15 minutes.');
        const unknownDomainLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'tenant-login@nextech.test', password },
          origin: 'https://unregistered.nextech.test',
          clientIp: '198.51.100.22',
        });
        assert.equal(unknownDomainLogin.status, 200,
          'School selection must resolve from verified membership, not an unregistered browser hostname.');
        assert.equal(unknownDomainLogin.body.requiresSchoolSelection, true);
        const brandingA = await request('/api/public/branding', {
          origin: 'https://tenant-a.nextech.test',
        });
        assert.equal(brandingA.status, 200);
        assert.equal(brandingA.body.schoolName, 'Tenant A School');
        const brandingBySchoolCode = await request('/api/public/branding?schoolCode=NXT-AAAAAA');
        assert.equal(brandingBySchoolCode.status, 200);
        assert.equal(brandingBySchoolCode.body.schoolName, 'Tenant A School');
        const schoolCodeOnlyLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { schoolCode: 'NXT-AAAAAA', email: 'tenant-login@nextech.test', password },
          clientIp: '198.51.100.23',
        });
        assert.equal(schoolCodeOnlyLogin.status, 401,
          'School code must not be accepted as a substitute for the email-or-phone identifier.');
        assert.equal(schoolCodeOnlyLogin.body.error, 'Invalid email or password.');
        assert.equal(loginA.body.user.schoolId, schoolAId);
        assert.equal(loginB.body.user.schoolId, schoolBId);
        assert.notEqual(loginA.body.user.membershipId, loginB.body.user.membershipId);

        const meA = await request('/api/auth/me', { token: loginA.body.token });
        const meB = await request('/api/auth/me', { token: loginB.body.token });

        const publicTiers = await request('/api/public/tiers');
        assert.equal(publicTiers.status, 200);
        assert.ok(Array.isArray(publicTiers.body.data));
        assert.ok(publicTiers.body.data.some((tier) => tier.code === 'tier_2'));

        await client.query("update settings set school_name = 'SmartSchool' where school_id = $1", [schoolAId]);
        const settingsA = await request('/api/settings', { token: loginA.body.token });
        assert.equal(settingsA.status, 200);
        assert.equal(settingsA.body.schoolName, 'Tenant Probe A',
          'A default school setting must use the registered school name.');
        await client.query("update settings set school_name = 'Tenant A School' where school_id = $1", [schoolAId]);

        const dashboardA = await request('/api/dashboard/', { token: loginA.body.token });
        assert.equal(dashboardA.status, 200);
        assert.ok(Array.isArray(dashboardA.body.studentsByClass),
          'Dashboard response must include class enrolment chart data.');
        assert.equal(meA.status, 200);
        assert.equal(meA.body.user.schoolId, schoolAId);
        assert.equal(meB.status, 200);
        assert.equal(meB.body.user.schoolId, schoolBId);

        const sectionsA = await request('/api/sections', { token: loginA.body.token });
        const sectionsB = await request('/api/sections', { token: loginB.body.token });
        assert.equal(sectionsA.status, 200);
        assert.equal(sectionsB.status, 200);
        assert.ok(sectionsA.body.data.some((section) => section.name === 'Primary'));
        assert.ok(sectionsB.body.data.some((section) => section.name === 'Primary'));

        const customSection = await request('/api/sections', {
          method: 'POST',
          token: loginA.body.token,
          body: { name: 'Early Learning', sortOrder: 5, electivesEnabled: false },
        });
        assert.equal(customSection.status, 201);
        assert.equal(customSection.body.name, 'Early Learning');
        const sectionsBAfterCreate = await request('/api/sections', { token: loginB.body.token });
        assert.ok(!sectionsBAfterCreate.body.data.some((section) => section.name === 'Early Learning'),
          'A school must never see another tenant’s configured sections.');

        const classesA = await request('/api/classes', { token: loginA.body.token });
        const classesB = await request('/api/classes', { token: loginB.body.token });
        assert.equal(classesA.status, 200);
        assert.equal(classesB.status, 200);
        assert.ok(classesA.body.data.some((row) => row.id === schoolClassA.id));
        assert.ok(!classesA.body.data.some((row) => row.id === schoolClassB.id));
        assert.ok(classesB.body.data.some((row) => row.id === schoolClassB.id));
        assert.ok(!classesB.body.data.some((row) => row.id === schoolClassA.id));

        const createdClass = await request('/api/classes', {
          method: 'POST',
          token: loginA.body.token,
          body: { name: 'Tenant A Integration Class', level: 'Primary' },
        });
        assert.equal(createdClass.status, 201);
        assert.equal(createdClass.body.name, 'Tenant A Integration Class');
        const dynamicClass = await request('/api/classes', {
          method: 'POST',
          token: loginA.body.token,
          body: { name: 'Early Learning 1', level: 'Early Learning' },
        });
        assert.equal(dynamicClass.status, 201);
        const renamedSection = await request('/api/sections/' + customSection.body.id, {
          method: 'PUT',
          token: loginA.body.token,
          body: { name: 'Foundational', sortOrder: 5 },
        });
        assert.equal(renamedSection.status, 200);
        assert.equal(renamedSection.body.name, 'Foundational');
        const renamedClass = await request('/api/classes/' + dynamicClass.body.id, { token: loginA.body.token });
        assert.equal(renamedClass.body.level, 'Foundational',
          'Renaming a section must cascade to classes in the same tenant.');
        const gradingSettings = await request('/api/grading-config', { token: loginA.body.token });
        assert.ok(gradingSettings.body.levels.Foundational,
          "Grading settings must be keyed by the school's configured section names.");
        const reportSettings = await request('/api/report-settings', { token: loginA.body.token });
        assert.ok(reportSettings.body.sections.includes('Foundational'),
          'Report settings must expose the active configured sections.');
        const deactivateInUseSection = await request('/api/sections/' + customSection.body.id, {
          method: 'PUT',
          token: loginA.body.token,
          body: { status: 'inactive' },
        });
        assert.equal(deactivateInUseSection.status, 409,
          'An active section cannot be deactivated while it still contains active classes.');
        const foreignSectionClass = await request('/api/classes', {
          method: 'POST',
          token: loginB.body.token,
          body: { name: 'Foreign Section Class', level: 'Early Learning' },
        });
        assert.equal(foreignSectionClass.status, 400,
          'A tenant cannot create a class in another school’s section.');
        const classesBAfterWrite = await request('/api/classes', { token: loginB.body.token });
        assert.ok(!classesBAfterWrite.body.data.some((row) => row.name === 'Tenant A Integration Class'));
        assert.ok(!classesBAfterWrite.body.data.some((row) => row.name === 'Early Learning 1' || row.name === 'Foundational 1'));

        // Tier 1 includes student, teacher and staff management by default;
        // old per-feature catalogue activation must not gate these core routes.
        const createdStudent = await request('/api/students', {
          method: 'POST',
          token: loginA.body.token,
          body: {
            name: 'Tenant A Integration Student',
            gender: 'Female',
            admissionNumber: '0001',
            classId: createdClass.body.id,
            guardianName: 'Test Parent',
            guardianPhone: '08000000000',
          },
        });
        assert.equal(createdStudent.status, 201);
        assert.equal(createdStudent.body.admissionNo, '0001');

        const teacherRoute = await request('/api/teachers', {
          method: 'POST', token: loginA.body.token, body: {},
        });
        assert.equal(teacherRoute.status, 400, 'Tier 1 teacher route must pass subscription access and reach input validation.');
        const staffRoute = await request('/api/admins', {
          method: 'POST', token: loginA.body.token, body: {},
        });
        assert.equal(staffRoute.status, 400, 'Tier 1 staff route must pass subscription access and reach input validation.');

        const createdStudentB = await request('/api/students', {
          method: 'POST',
          token: loginB.body.token,
          body: {
            name: 'Tenant B Integration Student',
            gender: 'Male',
            admissionNumber: '0001',
            classId: schoolClassB.id,
            guardianName: 'Test Parent',
            guardianPhone: '08000000000',
          },
        });
        assert.equal(createdStudentB.status, 201, 'A second school with its own Tier 2 trial receives Tier 1 student management.');
        const teacherLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'tenant-teacher@nextech.test', password },
          clientIp: '198.51.100.44',
        });
        assert.equal(teacherLogin.status, 200, 'A teacher with one active membership should sign in without a school chooser.');
        assert.equal(teacherLogin.body.user.role, 'teacher');
        const teacherForeignStudentRead = await request('/api/students/' + createdStudentB.body.id, {
          token: teacherLogin.body.token,
        });
        assert.equal(teacherForeignStudentRead.status, 404,
          'A School A teacher must not access a School B student by guessing its ID.');
        const studentsB = await request('/api/students', { token: loginB.body.token });
        assert.equal(studentsB.status, 200);
        assert.ok(!studentsB.body.data.some((row) => row.id === createdStudent.body.id));
        assert.ok(studentsB.body.data.some((row) => row.id === createdStudentB.body.id));

        const foreignStudentRead = await request('/api/students/' + createdStudent.body.id, { token: loginB.body.token });
        assert.equal(foreignStudentRead.status, 404, 'A school cannot fetch another tenant student by guessed ID.');
        const foreignClassRead = await request('/api/classes/' + schoolClassA.id, { token: loginB.body.token });
        assert.ok([403, 404].includes(foreignClassRead.status), 'A school cannot fetch another tenant class by guessed ID.');
        const foreignStudentDelete = await request('/api/students/' + createdStudent.body.id, {
          method: 'DELETE',
          token: loginB.body.token,
        });
        assert.equal(foreignStudentDelete.status, 404, 'A school cannot delete another tenant student by guessed ID.');
        const studentsAAfterForeignDelete = await request('/api/students', { token: loginA.body.token });
        assert.ok(studentsAAfterForeignDelete.body.data.some((row) => row.id === createdStudent.body.id),
          "A rejected cross-tenant delete must leave the owning school's student intact.");

        const platformLogin = await request('/api/auth/platform-login', {
          method: 'POST',
          body: { email: 'platform-login@nextech.test', password },
          clientIp: '198.51.100.15',
        });
        assert.equal(platformLogin.status, 200);
        assert.equal(platformLogin.body.user.isPlatformAdmin, true);

        // One global person may hold different school roles, but each issued
        // session is bound to exactly one selected school membership and role.
        const multiRoleUser = await client.query(
          "insert into users (role, name, email, password_hash, status) values ('teacher', 'Multi-role User', 'multi-role@nextech.test', $1, 'active') returning id",
          [passwordHash],
        );
        const coordinatorMembership = await client.query(
          "insert into school_memberships (school_id, user_id, role, status) values ($1, $2, 'academic_coordinator', 'active') returning id",
          [schoolAId, multiRoleUser.rows[0].id],
        );
        const multiRoleTeacherMembership = await client.query(
          "insert into school_memberships (school_id, user_id, role, status) values ($1, $2, 'teacher', 'active') returning id",
          [schoolBId, multiRoleUser.rows[0].id],
        );
        const multiRoleChallenge = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'multi-role@nextech.test', password },
          clientIp: '198.51.100.31',
        });
        assert.equal(multiRoleChallenge.status, 200);
        assert.equal(multiRoleChallenge.body.requiresSchoolSelection, true);
        assert.equal(multiRoleChallenge.body.schools.length, 2);

        const coordinatorLogin = await request('/api/auth/choose-school', {
          method: 'POST',
          body: { challengeToken: multiRoleChallenge.body.challengeToken, membershipId: coordinatorMembership.rows[0].id },
          origin: 'https://tenant-a.nextech.test',
          clientIp: '198.51.100.32',
        });
        const multiRoleTeacherLogin = await request('/api/auth/choose-school', {
          method: 'POST',
          body: { challengeToken: multiRoleChallenge.body.challengeToken, membershipId: multiRoleTeacherMembership.rows[0].id },
          origin: 'https://tenant-b.nextech.test',
          clientIp: '198.51.100.33',
        });
        assert.equal(coordinatorLogin.status, 200);
        assert.equal(coordinatorLogin.body.user.role, 'academic_coordinator');
        assert.equal(coordinatorLogin.body.user.schoolId, schoolAId);
        const coordinatorInitialPayload = JSON.parse(Buffer.from(coordinatorLogin.body.token.split('.')[1], 'base64url').toString('utf8'));
        const multiRoleTeacherPayload = JSON.parse(Buffer.from(multiRoleTeacherLogin.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(coordinatorInitialPayload.membershipId, coordinatorMembership.rows[0].id);
        assert.equal(multiRoleTeacherLogin.status, 200);
        assert.equal(multiRoleTeacherLogin.body.user.role, 'teacher');
        assert.equal(multiRoleTeacherLogin.body.user.schoolId, schoolBId);
        assert.equal(multiRoleTeacherPayload.membershipId, multiRoleTeacherMembership.rows[0].id);

        const coordinatorCookie = coordinatorLogin.headers.get('set-cookie')?.split(';')[0];
        const coordinatorRefresh = await request('/api/auth/refresh', {
          method: 'POST',
          cookie: coordinatorCookie,
          refreshHeader: true,
          sessionType: 'school_member',
          origin: 'https://tenant-a.nextech.test',
        });
        assert.equal(coordinatorRefresh.status, 200);
        const coordinatorPayload = JSON.parse(Buffer.from(coordinatorRefresh.body.token.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(coordinatorPayload.schoolId, schoolAId);
        assert.equal(coordinatorPayload.membershipId, coordinatorMembership.rows[0].id);
        assert.equal(coordinatorPayload.role, 'academic_coordinator');
        const coordinatorToken = coordinatorRefresh.body.token;
        const multiRoleTeacherToken = multiRoleTeacherLogin.body.token;

        const activeSessionSwitch = await request('/api/auth/choose-school', {
          method: 'POST',
          body: { challengeToken: coordinatorToken, membershipId: multiRoleTeacherMembership.rows[0].id },
          clientIp: '198.51.100.34',
        });
        assert.equal(activeSessionSwitch.status, 401,
          'An active access token cannot be reused as a school-selection challenge; switching requires fresh authentication and a new choice.');
        assert.equal((await request('/api/classes/' + schoolClassA.id, { token: multiRoleTeacherToken })).status, 404,
          'The same global user’s School B teacher session must not read School A class data.');

        // Payment proof uploads are not active. Legacy feature-order proof routes
        // stay retired, and active billing responses must not expose public proof URLs.
        const legacyFeatureOrders = await request('/api/platform/schools/' + schoolAId + '/feature-orders', {
          token: platformLogin.body.token,
        });
        assert.equal(legacyFeatureOrders.status, 410);
        const billingSubscription = await request('/api/billing/subscription', { token: loginA.body.token });
        assert.equal(billingSubscription.status, 200);
        assert.doesNotMatch(JSON.stringify(billingSubscription.body), /paymentEvidenceUrl|payment_evidence_url|evidenceUrl/i);
        assert.ok([401, 403, 404].includes((await request('/api/public/payment-proofs/00000000-0000-4000-8000-000000000000')).status),
          'Payment proofs must not be retrievable through a public URL route.');

        // Seed real School B records for cross-tenant guessed-ID probes. All
        // mutating probes target these disposable CI fixtures only.
        const foreignTeacher = await client.query(
          "insert into users (role, name, email, password_hash, status) values ('teacher', 'Tenant B Teacher', 'tenant-b-teacher@nextech.test', $1, 'active') returning id",
          [passwordHash],
        );
        const foreignTeacherId = foreignTeacher.rows[0].id;
        await client.query(
          "insert into school_memberships (school_id, user_id, role, status) values ($1, $2, 'teacher', 'active')",
          [schoolBId, foreignTeacherId],
        );
        const foreignSubject = await client.query(
          "insert into subjects (school_id, name, code, levels) values ($1, 'Tenant B Mathematics', 'B-MATH', array['Primary']) returning id",
          [schoolBId],
        );
        const foreignSubjectId = foreignSubject.rows[0].id;
        const foreignAssessment = await client.query(
          "insert into assessments (school_id, student_id, class_id, subject_id, teacher_id, academic_year, term, ca1, ca2, ca3, exam) values ($1, $2, $3, $4, $5, '2026/2027', 'First Term', 10, 10, 10, 30) returning id",
          [schoolBId, createdStudentB.body.id, schoolClassB.id, foreignSubjectId, foreignTeacherId],
        );
        const foreignAnnouncement = await client.query(
          "insert into announcements (school_id, title, body, audience, created_by, created_by_name) values ($1, 'TENANT_B_PRIVATE_NOTICE', 'School B only notice body', 'parents_all', $2, 'Tenant B Admin') returning id",
          [schoolBId, schoolUserId],
        );
        const foreignAnnouncementId = foreignAnnouncement.rows[0].id;
        const foreignAssignment = await client.query(
          "insert into teacher_assignments (school_id, teacher_id, class_id, subject_id, academic_year) values ($1, $2, $3, $4, '2026/2027') returning id",
          [schoolBId, foreignTeacherId, schoolClassB.id, foreignSubjectId],
        );
        const foreignExamPaper = await client.query(
          "insert into exam_papers (school_id, teacher_id, teacher_name, class_id, subject_id, academic_year, term, title, duration_minutes, instructions) values ($1, $2, 'Tenant B Teacher', $3, $4, '2026/2027', 'First Term', 'TENANT_B_PRIVATE_EXAM', 45, 'School B only exam') returning id",
          [schoolBId, foreignTeacherId, schoolClassB.id, foreignSubjectId],
        );
        const foreignAttendanceRequest = await client.query(
          "insert into attendance_edit_requests (school_id, class_id, attendance_date, requested_by, reason) values ($1, $2, '2026-12-20', $3, 'School B only attendance request') returning id",
          [schoolBId, schoolClassB.id, foreignTeacherId],
        );
        const parentAccount = await client.query(
          "select id from parent_accounts where email = 'parent-refresh@nextech.test'",
        );
        const foreignParentLink = await client.query(
          "insert into parent_student_links (school_id, student_id, parent_id, relationship, status) values ($1, $2, $3, 'father', 'pending') returning id",
          [schoolBId, createdStudentB.body.id, parentAccount.rows[0].id],
        );
        await client.query("update parent_student_links set status = 'approved' where id = $1", [foreignParentLink.rows[0].id]);
        const parentSchoolALink = await client.query(
          "insert into parent_student_links (school_id, student_id, parent_id, relationship, status) values ($1, $2, $3, 'father', 'approved') returning id",
          [schoolAId, aiStudentAId, parentAccount.rows[0].id],
        );
        assert.ok(parentSchoolALink.rows[0]?.id, 'Parent chat route fixture must include an approved School A child link.');
        const foreignSection = await client.query(
          'select id from school_sections where school_id = $1 order by sort_order, name limit 1',
          [schoolBId],
        );
        assert.ok(foreignSection.rows[0]?.id, 'School B fixture must have a section for guessed-ID tests.');
        const foreignIds = {
          teacherId: foreignTeacherId,
          membershipId: membershipBId,
          classId: schoolClassB.id,
          studentId: createdStudentB.body.id,
          subjectId: foreignSubjectId,
          assessmentId: foreignAssessment.rows[0].id,
          announcementId: foreignAnnouncementId,
          assignmentId: foreignAssignment.rows[0].id,
          examPaperId: foreignExamPaper.rows[0].id,
          attendanceRequestId: foreignAttendanceRequest.rows[0].id,
          parentLinkId: foreignParentLink.rows[0].id,
          sectionId: foreignSection.rows[0].id,
          parentId: parentAccount.rows[0].id,
          schoolId: schoolBId,
          orderId: orderBId,
        };

        // Generate probes from every mounted route module and every literal
        // router method/path declaration so newly added routes enter this matrix.
        const routeMounts = [
          ['activity.js', '/api/activity', 'school'],
          ['admin.js', '/api/admin', 'school'],
          ['admins.js', '/api/admins', 'school'],
          ['ai.js', '/api/ai', 'school'],
          ['announcements.js', '/api/announcements', 'school'],
          ['assessments.js', '/api/assessments', 'school'],
          ['assignments.js', '/api/assignments', 'school'],
          ['attendance.js', '/api/attendance', 'school'],
          ['auth.js', '/api/auth', 'auth'],
          ['billing.js', '/api/billing', 'school'],
          ['branding.js', '/api/public', 'public'],
          ['classes.js', '/api/classes', 'school'],
          ['dashboard.js', '/api/dashboard', 'school'],
          ['documentTemplates.js', '/api/document-templates', 'school'],
          ['exams.js', '/api/exam-papers', 'school'],
          ['gradingConfig.js', '/api/grading-config', 'school'],
          ['messaging.js', '/api/announcements', 'school'],
          ['overview.js', '/api/overview', 'school'],
          ['parentAuth.js', '/api/auth', 'parent-auth'],
          ['parentLinks.js', '/api/parent-links', 'school'],
          ['parentSchoolChat.js', '/api/parent-school-chat', 'parent-school-chat'],
          ['platform.js', '/api/platform', 'platform'],
          ['platformBilling.js', '/api/platform/billing', 'platform'],
          ['profilePhotos.js', '/api/profile-photos', 'school'],
          ['promotions.js', '/api/promotions', 'school'],
          ['publicFeatures.js', '/api/public', 'public'],
          ['publicSchoolApplications.js', '/api/public/school-applications', 'public'],
          ['reportSettings.js', '/api/report-settings', 'school'],
          ['reportVerification.js', '/api/verify', 'public'],
          ['reportVerification.js', '/verify', 'public'],
          ['reports.js', '/api/reports', 'school'],
          ['results.js', '/api/results', 'school'],
          ['schoolReport.js', '/api/school-report', 'school'],
          ['sections.js', '/api/sections', 'school'],
          ['settings.js', '/api/settings', 'school'],
          ['sms.js', '/api/sms', 'school'],
          ['students.js', '/api/students', 'school'],
          ['subscriptionAccess.js', '/api/subscription', 'school'],
          ['subjects.js', '/api/subjects', 'school'],
          ['teachers.js', '/api/teachers', 'school'],
          ['termAttendance.js', '/api/term-attendance', 'school'],
        ];
        const appSource = await readFile(path.join(root, 'src/app.js'), 'utf8');
        const importedRouteFiles = [...appSource.matchAll(/from ['"]\.\/routes\/([^'"]+)['"]/g)].map((match) => match[1]);
        const mountedRouteFiles = new Set(routeMounts.map(([file]) => file));
        for (const file of importedRouteFiles) {
          if (file === 'schoolFeatures.js') continue; // Deliberately retired by the app-level HTTP 410 route.
          assert.ok(mountedRouteFiles.has(file), 'Imported route module must be included in the route matrix: ' + file);
        }
        for (const file of mountedRouteFiles) {
          assert.ok(importedRouteFiles.includes(file), 'Route matrix module must be imported by the Express app: ' + file);
        }
        assert.match(appSource, /app\.use\('\/api\/school-features',\s*\(_req,\s*_res,\s*next\)/,
          'The legacy school-features router must remain replaced by the authenticated HTTP 410 response.');

        const routeProbes = [];
        for (const [file, prefix, access] of routeMounts) {
          const source = await readFile(path.join(root, 'src/routes', file), 'utf8');
          const routerAdminOnlyMatch = /router\.use\(\s*adminOnly(?:\s*,|\s*\))/.exec(source);
          const routerAdminOnlyIndex = routerAdminOnlyMatch ? routerAdminOnlyMatch.index : -1;
          const pattern = /router\.(get|post|put|patch|delete)\s*\(\s*(['"])([^'"]+)\2/g;
          let match;
          while ((match = pattern.exec(source)) !== null) {
            const routeTemplate = match[3];
            const headerEnd = source.indexOf('=>', match.index);
            const header = source.slice(match.index, headerEnd < 0 ? match.index + 240 : headerEnd);
            routeProbes.push({
              file, prefix, access, method: match[1].toUpperCase(), routeTemplate,
              routeAdminOnly: /\badminOnly\b/.test(header) || (routerAdminOnlyIndex >= 0 && match.index > routerAdminOnlyIndex),
            });
          }
        }
        assert.ok(routeProbes.length >= 100,
          'Expected at least 100 mounted route handlers; discovered ' + routeProbes.length + '.');
        const fixedId = 'f0000000-0000-4000-8000-000000000001';
        const routePathFor = (probe) => {
          const template = probe.prefix + (probe.routeTemplate === '/' ? '' : probe.routeTemplate);
          return template.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_whole, name) => {
            if (name === 'id') {
              if (['classes.js', 'promotions.js', 'termAttendance.js'].includes(probe.file)) return foreignIds.classId;
              if (probe.file === 'students.js') return foreignIds.studentId;
              if (probe.file === 'reports.js') return probe.routeTemplate.includes('/student/') ? foreignIds.studentId : foreignIds.classId;
              if (['announcements.js', 'messaging.js', 'sms.js'].includes(probe.file)) return foreignIds.announcementId;
              if (probe.file === 'admins.js') return foreignIds.membershipId;
              if (['teachers.js', 'profilePhotos.js'].includes(probe.file)) return foreignIds.teacherId;
              if (probe.file === 'subjects.js') return foreignIds.subjectId;
              if (probe.file === 'assessments.js') return foreignIds.assessmentId;
              if (probe.file === 'assignments.js') return foreignIds.assignmentId;
              if (probe.file === 'exams.js') return foreignIds.examPaperId;
              if (probe.file === 'attendance.js') return foreignIds.attendanceRequestId;
              if (probe.file === 'parentLinks.js') return foreignIds.parentLinkId;
              if (probe.file === 'sections.js') return foreignIds.sectionId;
              if (probe.file === 'platform.js') return foreignIds.schoolId;
              return fixedId;
            }
            const known = {
              schoolId: probe.file === 'parentSchoolChat.js' ? schoolAId : foreignIds.schoolId,
              membershipId: foreignIds.membershipId,
              classId: foreignIds.classId,
              studentId: foreignIds.studentId,
              subjectId: foreignIds.subjectId,
              teacherId: foreignIds.teacherId,
              parentId: foreignIds.parentId,
              orderId: foreignIds.orderId,
              requestId: foreignIds.attendanceRequestId,
              role: 'teacher',
              level: 'Primary',
              token: 'invalid-report-verification-token',
            };
            return known[name] || fixedId;
          });
        };
        const addRequiredQuery = (probe, routePath) => {
          if (routePath.includes('?')) return routePath;
          if (probe.file === 'attendance.js' && probe.routeTemplate.includes('/sheet')) {
            return routePath + '?classId=' + foreignIds.classId + '&date=2026-12-20';
          }
          if (probe.file === 'termAttendance.js' && probe.routeTemplate.includes('/sheet')) {
            return routePath + '?classId=' + foreignIds.classId + '&year=2026%2F2027&term=First%20Term';
          }
          if (probe.file === 'assessments.js' && probe.routeTemplate.includes('/sheet')) {
            return routePath + '?classId=' + foreignIds.classId + '&subjectId=' + foreignIds.subjectId + '&year=2026%2F2027&term=First%20Term';
          }
          if (probe.file === 'reports.js') return routePath + '?year=2026%2F2027&term=First%20Term';
          if (probe.file === 'parentAuth.js' && routePath.includes('/parent-profile-photo')) {
            return routePath + '?schoolId=' + foreignIds.schoolId;
          }
          return routePath;
        };
        const matrixRequest = (probe, token, body, clientIp) => request(
          addRequiredQuery(probe, routePathFor(probe)),
          { method: probe.method, token, body, clientIp },
        );
        const matrixResults = { schoolRoutes: 0, platformRoutes: 0, parentRoutes: 0, publicRoutes: 0, academicCoordinatorRoutes: 0, routeHandlers: routeProbes.length };
        for (const probe of routeProbes) {
          const body = ['GET', 'HEAD', 'OPTIONS'].includes(probe.method) ? undefined : {};
          if (probe.access === 'public') {
            const anonymous = await matrixRequest(probe, null, body, '198.51.100.200');
            assert.ok(![401, 403].includes(anonymous.status),
              probe.file + ' ' + probe.method + ' ' + probe.routeTemplate + ' should remain public; got ' + anonymous.status + '.');
            assert.ok(anonymous.status < 500,
              'Public route must not return a server error: ' + probe.file + ' ' + probe.routeTemplate + ' got ' + anonymous.status + '.');
            matrixResults.publicRoutes += 1;
            continue;
          }
          if (probe.access === 'auth') {
            if (!['/me', '/profile', '/language', '/change-password'].includes(probe.routeTemplate)) {
              const anonymousPublicAuth = await matrixRequest(probe, null, body, '198.51.100.217');
              if (!['/refresh', '/logout'].includes(probe.routeTemplate)) {
                assert.notEqual(anonymousPublicAuth.status, 403,
                  'Public authentication route must remain reachable without a bearer token: ' + probe.routeTemplate);
              }
              matrixResults.publicRoutes += 1;
              continue;
            }
            const anonymous = await matrixRequest(probe, null, body, '198.51.100.201');
            assert.equal(anonymous.status, 401, 'Unauthenticated access to /api/auth' + probe.routeTemplate + ' must be denied.');
            const parent = await matrixRequest(probe, parentLogin.body.token, body, '198.51.100.202');
            if (probe.routeTemplate === '/me') {
              assert.equal(parent.status, 200, 'Parent Portal identity must retain its own /me endpoint.');
            } else {
              assert.equal(parent.status, 403, 'Parent Portal identity must not access school/platform account settings.');
            }
            const platform = await matrixRequest(probe, platformLogin.body.token, body, '198.51.100.203');
            if (probe.routeTemplate === '/language') {
              assert.equal(platform.status, 403, 'Platform accounts do not have school language settings.');
            } else {
              assert.ok(![401, 403].includes(platform.status), 'Platform account /api/auth' + probe.routeTemplate + ' should authenticate.');
            }
            const admin = await matrixRequest(probe, loginA.body.token, body, '198.51.100.204');
            const teacher = await matrixRequest(probe, teacherLogin.body.token, body, '198.51.100.205');
            const coordinator = await matrixRequest(probe, coordinatorToken, body, '198.51.100.219');
            assert.ok(![401, 403].includes(admin.status), 'School admin /api/auth' + probe.routeTemplate + ' should authenticate.');
            assert.ok(![401, 403].includes(teacher.status), 'Teacher /api/auth' + probe.routeTemplate + ' should authenticate.');
            assert.ok(![401, 403].includes(coordinator.status), 'Academic coordinator /api/auth' + probe.routeTemplate + ' should authenticate.');
            for (const [label, result] of [['parent', parent], ['platform', platform], ['admin', admin], ['teacher', teacher], ['academic coordinator', coordinator]]) {
              assert.ok(result.status < 500, label + ' auth route must not return 5xx: ' + probe.routeTemplate + ' got ' + result.status + '.');
            }
            continue;
          }
          if (probe.access === 'parent-auth') {
            const parentOnly = ['/parent-school-link', '/parent-school-links', '/parent-profile-photo'].includes(probe.routeTemplate);
            if (!parentOnly) {
              const anonymousPublicParentAuth = await matrixRequest(probe, null, body, '198.51.100.218');
              assert.notEqual(anonymousPublicParentAuth.status, 403,
                'Public Parent Portal authentication route must remain reachable without a bearer token: ' + probe.routeTemplate);
              matrixResults.publicRoutes += 1;
              continue;
            }
            const anonymous = await matrixRequest(probe, null, body, '198.51.100.206');
            assert.equal(anonymous.status, 401, 'Unauthenticated access to /api/auth' + probe.routeTemplate + ' must be denied.');
            const parent = await matrixRequest(probe, parentLogin.body.token, body, '198.51.100.207');
            assert.ok(![401, 403].includes(parent.status), 'Parent Portal must reach its own ' + probe.routeTemplate + ' handler.');
            assert.ok(parent.status < 500, 'Parent Portal route must not return 5xx: ' + probe.routeTemplate + ' got ' + parent.status + '.');
            for (const [label, token] of [
              ['school admin', loginA.body.token],
              ['teacher', teacherLogin.body.token],
              ['platform admin', platformLogin.body.token],
              ['academic coordinator', coordinatorToken],
            ]) {
              const denied = await matrixRequest(probe, token, body, '198.51.100.208');
              assert.equal(denied.status, 403, label + ' must not use Parent Portal ' + probe.routeTemplate + '.');
            }
            matrixResults.parentRoutes += 1;
            continue;
          }
          if (probe.access === 'parent-school-chat') {
            const anonymous = await matrixRequest(probe, null, body, '198.51.100.220');
            assert.equal(anonymous.status, 401, 'Unauthenticated chat access must be denied.');
            const parent = await matrixRequest(probe, parentLogin.body.token, body, '198.51.100.221');
            const admin = await matrixRequest(probe, loginA.body.token, body, '198.51.100.222');
            const teacher = await matrixRequest(probe, teacherLogin.body.token, body, '198.51.100.223');
            const adminReviewRoute = probe.routeTemplate === '/schools/:schoolId/reports'
              || probe.routeTemplate === '/schools/:schoolId/reports/:reportId/review';
            if (adminReviewRoute) {
              assert.equal(parent.status, 403, 'Parents must not access the school chat report queue or review route.');
              assert.ok(![401, 403].includes(admin.status), 'School admin must reach the reported-message review handler; got ' + admin.status + '.');
              assert.equal(teacher.status, 403, 'Teachers must not review private chat reports.');
            } else {
              assert.ok(![401, 403].includes(parent.status), 'Parent identity must reach its chat handler; got ' + parent.status + '.');
              assert.ok(parent.status < 500, 'Parent chat route must not return 5xx.');
              if (probe.method === 'POST' && probe.routeTemplate === '/schools/:schoolId/conversations') {
                assert.equal(admin.status, 403, 'Only parents may start a chat conversation.');
                assert.equal(teacher.status, 403, 'Only parents may start a chat conversation.');
              } else {
                assert.ok(![401, 403].includes(admin.status), 'School admin must reach the chat handler; got ' + admin.status + '.');
                assert.ok(![401, 403].includes(teacher.status), 'Assigned teacher identity must reach the chat handler; got ' + teacher.status + '.');
              }
            }
            const platform = await matrixRequest(probe, platformLogin.body.token, body, '198.51.100.224');
            assert.equal(platform.status, 403, 'Platform admins must not access school chat.');
            matrixResults.parentRoutes += 1;
            continue;
          }
          if (probe.access === 'parent-school-chat') {
            const anonymous = await matrixRequest(probe, null, body, '198.51.100.220');
            assert.equal(anonymous.status, 401, 'Unauthenticated chat access must be denied.');
            const parent = await matrixRequest(probe, parentLogin.body.token, body, '198.51.100.221');
            assert.ok(![401, 403].includes(parent.status), 'Parent identity must reach its chat handler; got ' + parent.status + '.');
            assert.ok(parent.status < 500, 'Parent chat route must not return 5xx.');
            const admin = await matrixRequest(probe, loginA.body.token, body, '198.51.100.222');
            const teacher = await matrixRequest(probe, teacherLogin.body.token, body, '198.51.100.223');
            assert.ok(![401, 403].includes(admin.status), 'School admin must reach the chat handler; got ' + admin.status + '.');
            assert.ok(![401, 403].includes(teacher.status), 'Assigned teacher identity must reach the chat handler; got ' + teacher.status + '.');
            const platform = await matrixRequest(probe, platformLogin.body.token, body, '198.51.100.224');
            assert.equal(platform.status, 403, 'Platform admins must not access school chat.');
            matrixResults.parentRoutes += 1;
            continue;
          }
          if (probe.access === 'platform') {
            const anonymous = await matrixRequest(probe, null, body, '198.51.100.209');
            assert.equal(anonymous.status, 401, 'Unauthenticated access to ' + probe.prefix + probe.routeTemplate + ' must be denied.');
            const platform = await matrixRequest(probe, platformLogin.body.token, body, '198.51.100.210');
            assert.ok(![401, 403].includes(platform.status), 'Platform admin must reach ' + probe.prefix + probe.routeTemplate + '; got ' + platform.status + '.');
            assert.ok(platform.status < 500, 'Platform route must not return 5xx: ' + probe.prefix + probe.routeTemplate + ' got ' + platform.status + '.');
            for (const [label, token] of [
              ['school admin', loginA.body.token],
              ['teacher', teacherLogin.body.token],
              ['parent', parentLogin.body.token],
              ['academic coordinator', coordinatorToken],
            ]) {
              const denied = await matrixRequest(probe, token, body, '198.51.100.211');
              assert.equal(denied.status, 403, label + ' must not reach ' + probe.prefix + probe.routeTemplate + '.');
            }
            matrixResults.platformRoutes += 1;
            continue;
          }

          const anonymous = await matrixRequest(probe, null, body, '198.51.100.212');
          assert.equal(anonymous.status, 401, 'Unauthenticated ' + probe.method + ' ' + probe.prefix + probe.routeTemplate + ' must be denied.');
          const parent = await matrixRequest(probe, parentLogin.body.token, body, '198.51.100.213');
          assert.equal(parent.status, 403, 'Parent identity must not enter school route ' + probe.prefix + probe.routeTemplate + '.');
          const platform = await matrixRequest(probe, platformLogin.body.token, body, '198.51.100.214');
          assert.equal(platform.status, 403, 'Platform identity must not enter school route ' + probe.prefix + probe.routeTemplate + '.');
          const admin = await matrixRequest(probe, loginA.body.token, body, '198.51.100.215');
          if (!(probe.file === 'admin.js' && probe.routeTemplate === '/reset-demo')) {
            assert.notEqual(admin.status, 401, 'School admin must authenticate at ' + probe.prefix + probe.routeTemplate + '.');
          }
          const teacher = await matrixRequest(probe, teacherLogin.body.token, body, '198.51.100.216');
          const coordinator = await matrixRequest(probe, coordinatorToken, body, '198.51.100.219');
          assert.ok(admin.status < 500, 'School admin route must not return 5xx: ' + probe.prefix + probe.routeTemplate + ' got ' + admin.status + '.');
          assert.ok(teacher.status < 500, 'Teacher route must not return 5xx: ' + probe.prefix + probe.routeTemplate + ' got ' + teacher.status + '.');
          const coordinatorPath = routePathFor(probe).split('?')[0].replace(/\/+$/, '');
          const coordinatorMayRead = ['GET', 'HEAD'].includes(probe.method) &&
            ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES.some((prefix) =>
              coordinatorPath === prefix || coordinatorPath.startsWith(prefix + '/'));
          if (coordinatorMayRead) {
            assert.ok(coordinator.status !== 401 && coordinator.status !== 403 && coordinator.status < 500,
              'Academic coordinator must be able to read whitelisted academic route ' + probe.prefix + probe.routeTemplate + '; got ' + coordinator.status + '.');
          } else {
            assert.equal(coordinator.status, 403,
              'Academic coordinator must be denied writes and non-academic routes: ' + probe.prefix + probe.routeTemplate + '.');
          }
          matrixResults.academicCoordinatorRoutes += 1;
          if (probe.routeAdminOnly) {
            assert.ok([402, 403].includes(teacher.status),
              'Teacher must be denied admin-only route ' + probe.prefix + probe.routeTemplate + '; expected role denial (403) or earlier subscription denial (402), got ' + teacher.status + '.');
          } else {
            assert.notEqual(teacher.status, 401, 'Teacher must authenticate at ' + probe.prefix + probe.routeTemplate + '.');
          }
          const privateResponse = JSON.stringify({ admin: admin.body, teacher: teacher.body, coordinator: coordinator.body });
          assert.ok(!privateResponse.includes('TENANT_B_PRIVATE_NOTICE'),
            'School A must not receive School B announcement content from ' + probe.prefix + probe.routeTemplate + '.');
          assert.ok(!privateResponse.includes('Tenant B Integration Student'),
            'School A must not receive School B student data from ' + probe.prefix + probe.routeTemplate + '.');
          matrixResults.schoolRoutes += 1;
        }

        assert.equal((await request('/api/school-features/catalog', { token: loginA.body.token })).status, 410);
        assert.equal((await request('/api/school-features/catalog', { token: teacherLogin.body.token })).status, 410);
        assert.equal((await request('/api/school-features/catalog', { token: parentLogin.body.token })).status, 403);
        assert.equal((await request('/api/school-features/catalog', { token: platformLogin.body.token })).status, 403);
        assert.equal((await request('/api/school-features/catalog', { token: coordinatorToken })).status, 403);
        assert.equal((await request('/api/school-features/catalog')).status, 401);

        assert.equal((await request('/')).status, 200, 'The root liveness route must remain public.');
        assert.equal((await request('/api/health')).status, 200, 'The API liveness route must remain public.');
        assert.equal((await request('/api/health/db')).status, 200, 'The database readiness route must remain public when the DB is healthy.');

        const foreignRecordChecks = await client.query(
          "select " +
          "(select count(*)::int from students where school_id = $1 and id = $2) as student_count, " +
          "(select count(*)::int from classes where school_id = $1 and id = $3) as class_count, " +
          "(select count(*)::int from announcements where school_id = $1 and id = $4) as announcement_count, " +
          "(select count(*)::int from subjects where school_id = $1 and id = $5) as subject_count, " +
          "(select count(*)::int from assessments where school_id = $1 and id = $6) as assessment_count, " +
          "(select count(*)::int from exam_papers where school_id = $1 and id = $7) as exam_count, " +
          "(select count(*)::int from teacher_assignments where school_id = $1 and id = $8) as assignment_count, " +
          "(select count(*)::int from parent_student_links where school_id = $1 and id = $9) as parent_link_count, " +
          "(select count(*)::int from attendance_edit_requests where school_id = $1 and id = $10) as attendance_request_count",
          [
            schoolBId, createdStudentB.body.id, schoolClassB.id, foreignAnnouncementId,
            foreignSubjectId, foreignAssessment.rows[0].id, foreignExamPaper.rows[0].id,
            foreignAssignment.rows[0].id, foreignParentLink.rows[0].id, foreignAttendanceRequest.rows[0].id,
          ],
        );
        assert.deepEqual(foreignRecordChecks.rows[0], {
          student_count: 1, class_count: 1, announcement_count: 1, subject_count: 1,
          assessment_count: 1, exam_count: 1, assignment_count: 1, parent_link_count: 1,
          attendance_request_count: 1,
        }, 'No School A route may mutate or delete the School B records targeted by guessed IDs.');
        console.log('Route authorization matrix:', JSON.stringify(matrixResults));

        const schoolCountBeforeApplication = await client.query('select count(*)::int as total from schools');
        const publicApplication = await request('/api/public/school-applications', {
          method: 'POST',
          body: {
            schoolName: 'Nextech Approval Integration School',
            academicYear: '2026/2027',
            address: 'Integration Test Address',
            principal: 'Integration Principal',
            applicantName: 'New School Administrator',
            applicantEmail: 'new-school-admin@nextech.test',
            applicantPhone: '08011112222',
            password: 'NextechNewSchoolPassword!234',
          },
        });
        assert.equal(publicApplication.status, 201);
        const schoolCountAfterApplication = await client.query('select count(*)::int as total from schools');
        assert.equal(
          schoolCountAfterApplication.rows[0].total,
          schoolCountBeforeApplication.rows[0].total,
          'Submitting a public application must not create a school tenant before approval.',
        );
        const pendingApplications = await request('/api/platform/school-applications?status=pending', {
          token: platformLogin.body.token,
        });
        assert.equal(pendingApplications.status, 200);
        assert.ok(pendingApplications.body.data.some((item) => item.id === publicApplication.body.application.id));
        const approvedApplication = await request(
          `/api/platform/school-applications/${publicApplication.body.application.id}/decision`,
          {
            method: 'PATCH',
            token: platformLogin.body.token,
            body: { decision: 'approve', note: 'Disposable integration test approval.' },
          },
        );
        assert.equal(approvedApplication.status, 200);
        assert.equal(approvedApplication.body.application.status, 'approved');
        assert.match(approvedApplication.body.school.schoolCode, /^NXT-[A-Z0-9]{6}$/);
        assert.equal(approvedApplication.body.administrator.email, 'new-school-admin@nextech.test');
        const approvedSchoolLogin = await request('/api/auth/login', {
          method: 'POST',
          body: {
            identifier: 'new-school-admin@nextech.test',
            password: 'NextechNewSchoolPassword!234',
          },
          clientIp: '198.51.100.16',
        });
        assert.equal(approvedSchoolLogin.status, 200);
        assert.equal(approvedSchoolLogin.body.user.schoolId, approvedApplication.body.school.id);
        const clearedApplicationPassword = await client.query(
          'select admin_password_hash from school_registration_applications where id = $1',
          [publicApplication.body.application.id],
        );
        assert.equal(clearedApplicationPassword.rows[0].admin_password_hash, '');

        const addedDomain = await request(`/api/platform/schools/${schoolAId}/domains`, {
          method: 'POST',
          token: platformLogin.body.token,
          body: { hostname: 'new-tenant.nextech.test', domainKind: 'platform_subdomain' },
        });
        assert.equal(addedDomain.status, 201);
        assert.equal(addedDomain.body.verificationStatus, 'pending');
        assert.equal(addedDomain.body.verificationInstructions.recordType, 'TXT');
        const verifiedDomain = await request(`/api/platform/schools/${schoolAId}/domains/${addedDomain.body.id}`, {
          method: 'PATCH',
          token: platformLogin.body.token,
          body: {
            verificationStatus: 'verified',
            isPrimary: true,
            reason: 'Disposable integration test verified the DNS challenge.',
          },
        });
        assert.equal(verifiedDomain.status, 200);
        assert.equal(verifiedDomain.body.verificationStatus, 'verified');
        assert.equal(verifiedDomain.body.isPrimary, true);
        const schoolCannotManageDomains = await request(`/api/platform/schools/${schoolAId}/domains`, {
          token: loginA.body.token,
        });
        assert.equal(schoolCannotManageDomains.status, 403);
        const platformMe = await request('/api/auth/me', { token: platformLogin.body.token });
        assert.equal(platformMe.status, 200);
        assert.equal(platformMe.body.user.isPlatformAdmin, true);
        const blockedSchoolRoute = await request('/api/classes', { token: platformLogin.body.token });
        assert.equal(blockedSchoolRoute.status, 403, 'Platform identities must not enter school-only APIs.');

        const platformAsSchool = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'platform-login@nextech.test', password },
          origin: 'https://tenant-a.nextech.test',
          clientIp: '198.51.100.21',
        });
        assert.equal(platformAsSchool.status, 401, 'Active platform identities must not authenticate as school members.');

        await client.query(
          "update school_memberships set status = 'disabled' where school_id = $1 and id = $2",
          [schoolAId, membershipAId],
        );
        const revokedMembership = await request('/api/auth/me', { token: loginA.body.token });
        assert.equal(revokedMembership.status, 401, 'A disabled membership must invalidate its existing school token.');

        // Independent test clients use distinct IPs above. Confirm that one IP
        // is still limited to five login attempts in the configured one-minute window.
        const rateLimitedIp = '203.0.113.250';
        for (let attempt = 1; attempt <= 5; attempt += 1) {
          const deniedLogin = await request('/api/auth/login', {
            method: 'POST',
            body: { identifier: 'unknown@nextech.test', password: 'invalid-password' },
            clientIp: rateLimitedIp,
          });
          assert.equal(deniedLogin.status, 401, `Login attempt ${attempt} should reach credential validation.`);
        }
        const blockedLogin = await request('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'unknown@nextech.test', password: 'invalid-password' },
          clientIp: rateLimitedIp,
        });
        assert.equal(blockedLogin.status, 429, 'The sixth login attempt from one IP must be rate limited.');
        assert.equal(blockedLogin.headers.get('ratelimit-limit'), '5');
        console.log('Verified tenant-scoped authentication, platform/school identity separation, membership revocation, and five-per-minute login throttling through the Express API.');
      } finally {
        await new Promise((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
      }
    } finally {
      await pool.end();
    }

    await client.query('revoke all on school_feature_orders from nextech_tenant_probe');
    await client.query('revoke all on ai_feature_settings, ai_comment_drafts, ai_comment_approvals, ai_usage_events, report_head_teacher_comments, report_templates, report_template_versions from nextech_tenant_probe');
    await client.query('revoke all on ai_platform_quota_buckets from nextech_tenant_probe');
    await client.query('revoke all on assessments, assessment_sheets, student_class_history, teacher_assignments from nextech_tenant_probe');
    await client.query('revoke all on users, school_memberships, platform_admins from nextech_tenant_probe');
    await client.query('revoke all on activity_logs from nextech_tenant_probe');
    await client.query('revoke all on classes, students, subjects, settings, admission_level_settings, education_level_settings, school_teacher_profiles from nextech_tenant_probe');
    await client.query('revoke all on school_feature_subscriptions from nextech_tenant_probe');
    await client.query('revoke all on school_feature_order_events from nextech_tenant_probe');
    await client.query('revoke all on schools, school_domains, school_registration_applications, platform_audit_logs, school_code_history from nextech_tenant_probe');
    await client.query('revoke all on all sequences in schema public from nextech_tenant_probe');
    await client.query('revoke usage on schema public from nextech_tenant_probe');
    await client.query('drop owned by nextech_tenant_probe');
    await client.query('drop role nextech_tenant_probe');
    assert.ok(schoolAId && schoolBId && schoolAId !== schoolBId);

    console.log(
      'Verified forced RLS on ' + tenantTables.length + ' tenant tables, '
      + foreignKeys.rows[0].total + ' composite tenant FKs, four tenant-scoped association primary keys, '
      + 'two-school RLS read/insert isolation, application pooled-connection tenant-context reset, '
      + 'tenant-isolated subscription expiry (two expired; one future subscription retained), '
      + 'forced global-identity/membership RLS, school-scoped class/student reads and writes, and two-school/platform authentication with membership revocation through Express.',
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Disposable PostgreSQL tenant migration test failed:', error);
  process.exitCode = 1;
});
