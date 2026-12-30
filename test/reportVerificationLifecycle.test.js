import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('issuing another report verification token does not delete or revoke earlier tokens', async () => {
  const source = await read('../src/routes/reports.js');
  assert.doesNotMatch(source, /delete\s+from\s+report_card_verification_tokens/i);
  assert.doesNotMatch(source, /update\s+report_card_verification_tokens[\s\S]{0,250}revoked_at/i);
});

test('AI comment approval uses the shared revocation function and preserves token rows', async () => {
  const source = await read('../src/routes/ai.js');
  assert.match(source, /revoke_report_verification_tokens/);
  assert.doesNotMatch(source, /delete\s+from\s+report_card_verification_tokens/i);
});

test('the lifecycle migration marks tokens revoked and preserves the records', async () => {
  const migration = await read('../sql/migrations/20261227_report_verification_lifecycle.sql');
  assert.match(migration, /set revoked_at = coalesce\(revoked_at, now\(\)\)/i);
  assert.match(migration, /set revocation_reason = coalesce\(revocation_reason, p_reason\)/i);
  assert.match(migration, /where[\s\S]{0,300}revoked_at is null/i);
  assert.match(migration, /existing_count >= 100/i);
});

test('verification endpoint distinguishes revoked and never-issued tokens', async () => {
  const source = await read('../src/routes/reportVerification.js');
  assert.match(source, /outdated/i);
  assert.match(source, /invalid/i);
});
