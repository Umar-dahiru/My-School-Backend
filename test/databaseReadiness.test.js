import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createDatabaseReadinessHandler } from '../src/utils/databaseReadiness.js';

async function withHealthServer(t, queryOne) {
  const app = express();
  app.get('/api/health/db', createDatabaseReadinessHandler(queryOne));
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return `http://127.0.0.1:${server.address().port}/api/health/db`;
}

test('database readiness returns 200 when connection, required schema, and domain table access are ready', async (t) => {
  const statements = [];
  const url = await withHealthServer(t, async (sql) => {
    statements.push(sql);
    if (sql.includes('to_regclass')) {
      return {
        schoolSchemaReady: true,
        domainRoutingReady: true,
        reportCardFeesReady: true,
      };
    }
    if (sql.includes('from public.school_domains')) return { domainCount: '0' };
    throw new Error(`Unexpected query: ${sql}`);
  });

  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    databaseConnected: true,
    schoolSchemaReady: true,
    domainRoutingReady: true,
    reportCardFeesReady: true,
    domainTableAccessible: true,
  });
  assert.equal(statements.length, 2);
  assert.doesNotMatch(statements[0], /from public\.school_domains/i);
});

test('database readiness reports missing schema without querying a missing domain table', async (t) => {
  const statements = [];
  const url = await withHealthServer(t, async (sql) => {
    statements.push(sql);
    return {
      schoolSchemaReady: true,
      domainRoutingReady: false,
      reportCardFeesReady: true,
    };
  });

  const response = await fetch(url);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    databaseConnected: true,
    schoolSchemaReady: true,
    domainRoutingReady: false,
    reportCardFeesReady: true,
    domainTableAccessible: false,
  });
  assert.equal(statements.length, 1);
});

test('database readiness reports an inaccessible domain table as not ready', async (t) => {
  let calls = 0;
  const url = await withHealthServer(t, async (sql) => {
    calls += 1;
    if (sql.includes('to_regclass')) {
      return {
        schoolSchemaReady: true,
        domainRoutingReady: true,
        reportCardFeesReady: true,
      };
    }
    throw new Error('permission denied for table school_domains');
  });

  const response = await fetch(url);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    databaseConnected: true,
    schoolSchemaReady: true,
    domainRoutingReady: true,
    reportCardFeesReady: true,
    domainTableAccessible: false,
  });
  assert.equal(calls, 2);
});

test('database readiness reports a failed initial database probe as unavailable', async (t) => {
  const url = await withHealthServer(t, async () => {
    throw new Error('connection refused');
  });

  const response = await fetch(url);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    databaseConnected: false,
    schoolSchemaReady: false,
    domainRoutingReady: false,
    reportCardFeesReady: false,
    domainTableAccessible: false,
  });
});

test('database readiness handler requires a query function', () => {
  assert.throws(
    () => createDatabaseReadinessHandler(),
    /queryOne function is required/
  );
});
