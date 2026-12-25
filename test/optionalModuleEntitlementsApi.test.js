import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { httpError, errorHandler } from '../src/middleware/errors.js';
import { createExamPapersRouter } from '../src/routes/exams.js';
import { createAttendanceRouter } from '../src/routes/attendance.js';
import { createSchoolReportRouter } from '../src/routes/schoolReport.js';
import { FEATURE_KEYS } from '../src/utils/featureKeys.js';

const modules = [
  { name: 'examination papers', path: '/api/exam-papers', key: FEATURE_KEYS.EXAM_PAPERS, create: createExamPapersRouter },
  { name: 'attendance', path: '/api/attendance', key: FEATURE_KEYS.ATTENDANCE, create: createAttendanceRouter },
  { name: 'school analytics', path: '/api/school-report', key: FEATURE_KEYS.SCHOOL_ANALYTICS, create: createSchoolReportRouter },
];

async function requestWithGate(module, gate) {
  let checkedKey = null;
  const app = express();
  app.use((req, _res, next) => { req.user = { role: 'admin' }; next(); });
  app.use(module.path, module.create({
    requireFeature: (key) => {
      checkedKey = key;
      return gate;
    },
  }));
  app.use((req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use(errorHandler);

  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${module.path}/__entitlement_probe__/__not_a_route__`);
    return { status: response.status, body: await response.json(), checkedKey };
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

for (const module of modules) {
  test(`${module.name} API denies requests when its optional subscription is inactive`, async () => {
    const response = await requestWithGate(
      module,
      (_req, _res, next) => next(httpError(403, 'Optional feature is not active.'))
    );
    assert.equal(response.status, 403);
    assert.equal(response.checkedKey, module.key);
    assert.equal(response.body.error, 'Optional feature is not active.');
  });

  test(`${module.name} API passes the entitlement gate when its subscription is active`, async () => {
    const response = await requestWithGate(module, (_req, _res, next) => next());
    assert.equal(response.status, 404);
    assert.equal(response.checkedKey, module.key);
    assert.equal(response.body.error, 'Route not found.');
  });
}
