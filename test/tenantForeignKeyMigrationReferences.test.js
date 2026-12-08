import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const schema = read('../sql/schema.sql');
const foundation = read('../sql/migrations/20261207_nextech_multitenant_foundation.sql');
const core = read('../sql/migrations/20261210_nextech_core_tenant_foreign_keys.sql');
const operational = read('../sql/migrations/20261211_nextech_operational_tenant_foreign_keys.sql');

const schemaTables = new Set([
  ...[...schema.matchAll(/create table(?: if not exists)?\s+([a-z_]+)/gi)].map((match) => match[1]),
  ...[...foundation.matchAll(/create table(?: if not exists)?\s+([a-z_]+)/gi)].map((match) => match[1]),
]);

function relationships(migration) {
  return [...migration.matchAll(
    /\('([a-z_]+)',\s*'[^']+',\s*'([a-z_]+)',\s*'[^']+',\s*'(?:CASCADE|NO ACTION|SET NULL|RESTRICT)'\)/g
  )].map((match) => ({ child: match[1], parent: match[2] }));
}

test('core and operational composite FK migrations reference existing tables', () => {
  for (const [migrationName, migration] of [['core', core], ['operational', operational]]) {
    for (const relation of relationships(migration)) {
      assert.ok(schemaTables.has(relation.child), `${migrationName} migration child table is missing: ${relation.child}`);
      assert.ok(schemaTables.has(relation.parent), `${migrationName} migration parent table is missing: ${relation.parent}`);
    }
  }
});

test('operational composite FK migration includes the expected prerequisites', () => {
  assert.match(operational, /20261207 tenant foundation/);
  assert.match(operational, /20261210 core tenant foreign keys/);
  assert.doesNotMatch(operational, /announcement_audio/);
});
