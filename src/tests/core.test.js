import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV ||= 'test';
process.env.JWT_SECRET ||= 'audit-test-secret-with-at-least-thirty-two-characters';
process.env.DATABASE_URL ||= 'postgresql://postgres:postgres@127.0.0.1:5432/school_test';

test('all backend routes and middleware load without runtime schema errors', async () => {
  const { default: app } = await import('../app.js');
  assert.equal(typeof app, 'function');
});

test('grading configuration validates and calculates a grade', async () => {
  const { defaultLevelConfigs, gradeForConfig, validateLevelConfig } =
    await import('../utils/gradingConfig.js');

  const config = defaultLevelConfigs().Primary;
  assert.equal(gradeForConfig(85, config).grade, 'A');
  assert.throws(() => validateLevelConfig({ ...config, examMarks: 69 }));
});

test('missing attendance data requires review when a minimum is configured', async () => {
  const { recommend } = await import('../utils/promotionRule.js');

  const result = recommend({
    average: 85,
    attendanceRate: null,
    passMark: 40,
    minAttendance: 75,
  });

  assert.equal(result.recommendation, 'review');
  assert.match(result.reasons.join(' '), /Attendance data is unavailable/);
});

test('rich HTML sanitizer removes executable markup and unsafe attributes', async () => {
  const { sanitizeHtml } = await import('../utils/richHtml.js');

  const html = sanitizeHtml(
    '<p onclick="alert(1)">Safe<script>alert(1)</script><a href="javascript:alert(2)">link</a></p>'
  );

  assert.match(html, /Safe/);
  assert.doesNotMatch(html, /<script|onclick|javascript:/i);
});

test('Nigerian mobile numbers normalize to international format', async () => {
  const { toInternational } = await import('../utils/phone.js');

  assert.equal(toInternational('08012345678'), '+2348012345678');
});
