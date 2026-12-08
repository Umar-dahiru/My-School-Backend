import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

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
  '20261208_nextech_feature_billing.sql',
  '20261207_nextech_document_templates.sql',
  '20261209_nextech_tenant_unique_constraints.sql',
  '20261210_nextech_core_tenant_foreign_keys.sql',
  '20261211_nextech_operational_tenant_foreign_keys.sql',
  '20261212_nextech_tenant_association_keys.sql',
];

const tenantTables = [
  'classes', 'subjects', 'class_subjects', 'students', 'school_teacher_profiles', 'teacher_assignments',
  'assessments', 'activity_logs', 'settings', 'student_class_history',
  'announcements', 'announcement_reads', 'announcement_deliveries',
  'attendance', 'exam_papers', 'exam_questions', 'announcement_attachments',
  'assessment_sheets', 'assessment_drafts', 'result_corrections',
  'attendance_edit_requests', 'announcement_sms', 'report_header',
  'report_periods', 'report_fees', 'report_level_signatures',
  'education_level_settings', 'report_level_layouts',
  'report_level_development_settings', 'report_student_development_assessments',
  'report_head_teacher_comments', 'report_head_teacher_signatures',
  'report_head_teacher_class_comments', 'grading_level_settings',
  'admission_level_settings', 'term_attendance_sheets', 'term_attendance_records',
  'document_templates', 'document_template_versions',
  'school_feature_orders', 'school_feature_order_items', 'school_feature_subscriptions',
  'school_feature_order_events',
];

async function main() {
  requireDisposableLocalDatabase(databaseUrl);
  const client = new pg.Client({ connectionString: databaseUrl, ssl: false });
  await client.connect();

  try {
    const schema = await readFile(path.join(root, 'sql/schema.sql'), 'utf8');
    await client.query(schema);
    console.log('Legacy baseline schema applied to disposable PostgreSQL.');

    for (const migration of migrationPaths) {
      const sql = await readFile(path.join(root, 'sql/migrations', migration), 'utf8');
      await client.query(sql);
      console.log(`Applied ${migration}`);
    }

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

    // Exercise PostgreSQL RLS with a non-owner, non-BYPASSRLS role against
    // an actual school-owned billing table. The service account is privileged,
    // so all tenant assertions deliberately run after SET LOCAL ROLE.
    await client.query("create role nextech_tenant_probe login password 'nextech_probe_only' nosuperuser nobypassrls");
    await client.query('grant usage on schema public to nextech_tenant_probe');
    await client.query('grant select, insert on school_feature_orders to nextech_tenant_probe');

    const schoolA = await client.query(
      "insert into schools (name, school_code) values ('Tenant Probe A', 'NXT-AAAAAA') returning id",
    );
    const schoolB = await client.query(
      "insert into schools (name, school_code) values ('Tenant Probe B', 'NXT-BBBBBB') returning id",
    );
    const schoolAId = schoolA.rows[0].id;
    const schoolBId = schoolB.rows[0].id;

    // Seed one row per tenant as the privileged migration-test owner, then
    // prove a restricted school-A session cannot read school B's row.
    await client.query(
      "insert into school_feature_orders (school_id, academic_year, term) values ($1, '2026/2027', 'First Term'), ($2, '2026/2027', 'First Term')",
      [schoolAId, schoolBId],
    );

    await client.query('begin');
    try {
      await client.query('set local role nextech_tenant_probe');
      await client.query("select set_config('app.tenant_id', $1, true)", [schoolAId]);
      const visible = await client.query('select school_id from school_feature_orders');
      assert.deepEqual(visible.rows.map((row) => row.school_id), [schoolAId]);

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
    } finally {
      await pool.end();
    }

    await client.query('revoke all on school_feature_orders from nextech_tenant_probe');
    await client.query('revoke usage on schema public from nextech_tenant_probe');
    await client.query('drop role nextech_tenant_probe');
    assert.ok(schoolAId && schoolBId && schoolAId !== schoolBId);

    console.log(
      'Verified forced RLS on ' + tenantTables.length + ' tenant tables, '
      + foreignKeys.rows[0].total + ' composite tenant FKs, four tenant-scoped association primary keys, '
      + 'two-school RLS read/insert isolation, and application pooled-connection tenant-context reset.',
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Disposable PostgreSQL tenant migration test failed:', error);
  process.exitCode = 1;
});
