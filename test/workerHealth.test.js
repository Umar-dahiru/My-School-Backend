import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyWorkerHealthRequest, databaseUnavailableResponse } from '../src/utils/workerHealth.js';

test('GET root and API health are liveness probes independent of database readiness', () => {
  for (const path of ['/', '/api/health']) {
    assert.deepEqual(
      classifyWorkerHealthRequest(new Request(`https://api.nextech.test${path}`)),
      { isLivenessProbe: true, isDatabaseReadinessProbe: false },
    );
  }
});

test('database readiness is a separate probe and non-GET health requests are not probes', () => {
  assert.deepEqual(
    classifyWorkerHealthRequest(new Request('https://api.nextech.test/api/health/db')),
    { isLivenessProbe: false, isDatabaseReadinessProbe: true },
  );
  assert.deepEqual(
    classifyWorkerHealthRequest(new Request('https://api.nextech.test/api/health', { method: 'POST' })),
    { isLivenessProbe: false, isDatabaseReadinessProbe: false },
  );
});

test('database connection failures return a structured HTTP 503 readiness response', async () => {
  const response = databaseUnavailableResponse();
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
