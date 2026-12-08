import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../sql/migrations/20261214_nextech_ai_assistant.sql', import.meta.url),
  'utf8'
);

test('AI assistant migration creates school opt-in, drafts, approvals, and usage metadata', () => {
  for (const table of [
    'ai_feature_settings',
    'ai_comment_drafts',
    'ai_comment_approvals',
    'ai_usage_events',
  ]) {
    assert.match(migration, new RegExp('create table if not exists ' + table, 'i'));
  }
  assert.match(migration, /alter table %I enable row level security/i);
  assert.match(migration, /alter table %I force row level security/i);
  for (const table of [
    'ai_feature_settings',
    'ai_comment_drafts',
    'ai_comment_approvals',
    'ai_usage_events',
  ]) {
    assert.match(migration, new RegExp("'" + table + "'"));
  }
});

test('AI drafts enforce same-school student/class references and approval ownership', () => {
  assert.match(migration, /foreign key \(school_id, student_id\)\s+references students\(school_id, id\)/i);
  assert.match(migration, /foreign key \(school_id, class_id\)\s+references classes\(school_id, id\)/i);
  assert.match(migration, /foreign key \(school_id, draft_id\)\s+references ai_comment_drafts\(school_id, id\)/i);
});

test('AI storage pins the approved free provider/model and stores no raw prompt or API key', () => {
  assert.match(migration, /check \(provider = 'gemini'\)/i);
  assert.match(migration, /check \(model = 'gemini-3\.8-flash'\)/i);
  assert.doesNotMatch(migration, /api_key|raw_prompt|full_prompt|prompt_text/i);
});

test('AI feature cannot be enabled without explicit school opt-in metadata', () => {
  assert.match(migration, /enabled = false\s+or \(opted_in_at is not null and length\(trim\(policy_version\)\) > 0\)/i);
});

test('AI migration is additive and applies forced tenant RLS to every AI table', () => {
  assert.match(migration, /current_setting\(''app\.tenant_id''/i);
  assert.doesNotMatch(migration, /drop table|truncate table/i);
});


const globalQuotaMigration = readFileSync(
  new URL('../sql/migrations/20261215_nextech_ai_platform_quota.sql', import.meta.url),
  'utf8'
);

test('shared Gemini quota buckets are global, model-pinned, and protected by a dedicated RLS context', () => {
  assert.match(globalQuotaMigration, /create table if not exists ai_platform_quota_buckets/i);
  assert.match(globalQuotaMigration, /primary key \(provider, model, bucket_type, bucket_start\)/i);
  assert.match(globalQuotaMigration, /check \(provider = 'gemini'\)/i);
  assert.match(globalQuotaMigration, /check \(model = 'gemini-3\.8-flash'\)/i);
  assert.match(globalQuotaMigration, /check \(bucket_type in \('minute', 'day'\)\)/i);
  assert.match(globalQuotaMigration, /enable row level security/i);
  assert.match(globalQuotaMigration, /force row level security/i);
  assert.match(globalQuotaMigration, /current_setting\('app\.ai_quota_context', true\) = 'true'/i);
  assert.doesNotMatch(globalQuotaMigration, /school_id|user_id|drop table|truncate table/i);
});
