import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql=readFileSync(new URL('../sql/migrations/20261213_nextech_identity_rls.sql',import.meta.url),'utf8');

test('global identity and school memberships are protected by forced RLS',()=>{
  assert.match(sql,/alter table users enable row level security/i);
  assert.match(sql,/alter table users force row level security/i);
  assert.match(sql,/alter table school_memberships enable row level security/i);
  assert.match(sql,/alter table school_memberships force row level security/i);
});

test('user access requires school membership, explicit identity lookup, or platform context',()=>{
  assert.match(sql,/app\.tenant_id/);
  assert.match(sql,/app\.identity_lookup/);
  assert.match(sql,/app\.platform_auth/);
  assert.match(sql,/from school_memberships sm/);
  assert.match(sql,/from platform_admins pa/);
});

test('school membership rows are restricted to the active tenant or platform context',()=>{
  const policy=sql.slice(sql.indexOf('create policy school_memberships_context_isolation'));
  assert.match(policy,/app\.platform_auth/);
  assert.match(policy,/app\.tenant_id/);
  assert.match(policy,/with check/);
});

test('migration does not grant blanket RLS bypass',()=>{
  assert.doesNotMatch(sql,/^\\s*(grant|alter role)\\b.*\\b(bypassrls|bypass)\\b/im);
});
