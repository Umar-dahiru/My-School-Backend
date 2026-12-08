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
  )].map((match) => ({ child: match[1], childColumn: match[2], parent: match[3], parentColumn: match[4] }));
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

function tableColumns(source) {
  const columnsByTable = new Map();
  const pieces = source.split(/create table(?: if not exists)?\\s+/i).slice(1);
  for (const piece of pieces) {
    const table = piece.match(/^([a-z_]+)\\s*\\(/i)?.[1];
    const end = piece.indexOf('\\n);');
    if (!table || end < 0) continue;
    const columns = new Set();
    for (const line of piece.slice(piece.indexOf('(') + 1, end).split('\\n')) {
      const column = line.trim().match(/^([a-z_][a-z0-9_]*)\\s+/i)?.[1]?.toLowerCase();
      if (column && !['primary', 'unique', 'constraint', 'check', 'foreign'].includes(column)) {
        columns.add(column);
      }
    }
    columnsByTable.set(table, columns);
  }
  return columnsByTable;
}

test('composite FK migration child and parent columns exist in the declared schema', () => {
  const columnsByTable = tableColumns(schema);
  for (const [table, columns] of tableColumns(foundation)) {
    columnsByTable.set(table, new Set([...(columnsByTable.get(table) || []), ...columns]));
  }
  const tenantBlock = foundation.match(/tenant_tables text\\[\\] := array\\[([\\s\\S]*?)\\];/i)?.[1] || '';
  for (const match of tenantBlock.matchAll(/'([a-z_]+)'/g)) {
    const table = match[1];
    const columns = columnsByTable.get(table) || new Set();
    columns.add('school_id');
    columnsByTable.set(table, columns);
  }

  for (const migration of [core, operational]) {
    for (const relation of relationships(migration)) {
      const childColumns = columnsByTable.get(relation.child);
      const parentColumns = columnsByTable.get(relation.parent);
      assert.ok(childColumns?.has('school_id'), `Missing child school_id: ${relation.child}`);
      assert.ok(parentColumns?.has('school_id'), `Missing parent school_id: ${relation.parent}`);
      assert.ok(childColumns.has(relation.childColumn), `Missing child column: ${relation.child}.${relation.childColumn}`);
      assert.ok(parentColumns.has(relation.parentColumn), `Missing parent column: ${relation.parent}.${relation.parentColumn}`);
    }
  }
});
