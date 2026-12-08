import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const schema = read('../sql/schema.sql');
const foundation = read('../sql/migrations/20261207_nextech_multitenant_foundation.sql');
const core = read('../sql/migrations/20261210_nextech_core_tenant_foreign_keys.sql');
const operational = read('../sql/migrations/20261211_nextech_operational_tenant_foreign_keys.sql');

function tableColumns(source) {
  const columnsByTable = new Map();
  const pieces = source.split(/create table(?: if not exists)?\s+/i).slice(1);
  for (const piece of pieces) {
    const table = piece.match(/^([a-z_]+)\s*\(/i)?.[1];
    const end = piece.indexOf('\n);');
    if (!table || end < 0) continue;
    const columns = new Set();
    for (const line of piece.slice(piece.indexOf('(') + 1, end).split('\n')) {
      const column = line.trim().match(/^([a-z_][a-z0-9_]*)\s+/i)?.[1]?.toLowerCase();
      if (column && !['primary', 'unique', 'constraint', 'check', 'foreign'].includes(column)) {
        columns.add(column);
      }
    }
    columnsByTable.set(table, columns);
  }
  return columnsByTable;
}

const columnsByTable = tableColumns(schema);
for (const [table, columns] of tableColumns(foundation)) {
  columnsByTable.set(table, new Set([...(columnsByTable.get(table) || []), ...columns]));
}

const tenantBlock = foundation.match(/tenant_tables text\[\] := array\[([\s\S]*?)\];/i)?.[1] || '';
for (const match of tenantBlock.matchAll(/'([a-z_]+)'/g)) {
  const table = match[1];
  const columns = columnsByTable.get(table) || new Set();
  columns.add('school_id');
  columnsByTable.set(table, columns);
}

function relationships(migration) {
  return [...migration.matchAll(
    /\('([a-z_]+)',\s*'([a-z_]+)',\s*'([a-z_]+)',\s*'([a-z_]+)',\s*'((?:CASCADE|NO ACTION|SET NULL(?: \([a-z_]+\))?|RESTRICT))'\)/g
  )].map((match) => ({
    child: match[1],
    childColumn: match[2],
    parent: match[3],
    parentColumn: match[4],
    action: match[5].toUpperCase(),
  }));
}

test('core and operational composite FK migrations reference existing tables and columns', () => {
  for (const [migrationName, migration] of [['core', core], ['operational', operational]]) {
    for (const relation of relationships(migration)) {
      const childColumns = columnsByTable.get(relation.child);
      const parentColumns = columnsByTable.get(relation.parent);
      assert.ok(childColumns, migrationName + ' migration child table is missing: ' + relation.child);
      assert.ok(parentColumns, migrationName + ' migration parent table is missing: ' + relation.parent);
      assert.ok(childColumns.has('school_id'), 'Missing child school_id: ' + relation.child);
      assert.ok(parentColumns.has('school_id'), 'Missing parent school_id: ' + relation.parent);
      assert.ok(childColumns.has(relation.childColumn), 'Missing child column: ' + relation.child + '.' + relation.childColumn);
      assert.ok(parentColumns.has(relation.parentColumn), 'Missing parent column: ' + relation.parent + '.' + relation.parentColumn);
    }
  }
});

test('operational composite FK migration includes the expected prerequisites and no retired table', () => {
  assert.match(operational, /20261207 tenant foundation/);
  assert.match(operational, /20261210 core tenant foreign keys/);
  assert.doesNotMatch(operational, /announcement_audio/);
});

function originalDeleteActions(source) {
  const actions = new Map();
  const tableBlocks = source.split(/create table(?: if not exists)?\s+/i).slice(1);

  for (const block of tableBlocks) {
    const table = block.match(/^([a-z_]+)\s*\(/i)?.[1]?.toLowerCase();
    const closing = block.indexOf('\n);');
    if (!table || closing < 0) continue;

    const body = block.slice(block.indexOf('(') + 1, closing);
    for (const line of body.split('\n')) {
      const match = line.trim().match(
        /^([a-z_][a-z0-9_]*)\s+.*?\breferences\s+[a-z_][a-z0-9_]*\s*\(\s*[a-z_][a-z0-9_]*\s*\)(?:\s+on delete\s+(cascade|restrict|set null|set default|no action))?/i
      );
      if (match) {
        actions.set(table + '.' + match[1].toLowerCase(), (match[2] || 'NO ACTION').toUpperCase());
      }
    }
  }

  return actions;
}

test('composite foreign keys preserve the legacy delete action for existing relationships', () => {
  const original = originalDeleteActions(schema);
  for (const migration of [core, operational]) {
    for (const relation of relationships(migration)) {
      const legacyAction = original.get(relation.child + '.' + relation.childColumn);
      if (!legacyAction) continue;
      const migratedAction = relation.action.replace(/\\s+\\([a-z_]+\\)/, '');
      assert.equal(
        migratedAction,
        legacyAction,
        'Delete action changed for ' + relation.child + '.' + relation.childColumn
      );
    }
  }
});
