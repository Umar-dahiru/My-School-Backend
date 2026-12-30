import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURE_DEFINITIONS, FEATURE_KEYS } from '../src/utils/featureKeys.js';

test('canonical feature keys are unique and use the billing key format', () => {
  const keys = FEATURE_DEFINITIONS.map((feature) => feature.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const key of keys) assert.match(key, /^[a-z][a-z0-9_]{1,79}$/);
});

test('feature definitions cover the protected optional route groups', () => {
  assert.deepEqual(
    FEATURE_DEFINITIONS.map(({ key, routes }) => [key, [...routes]]),
    [
      [FEATURE_KEYS.STUDENT_MANAGEMENT, ['/api/students']],
      [FEATURE_KEYS.TEACHER_MANAGEMENT, ['/api/teachers']],
      [FEATURE_KEYS.STAFF_MANAGEMENT, ['/api/admins']],
      [FEATURE_KEYS.EXAM_PAPERS, ['/api/exam-papers']],
      [FEATURE_KEYS.ATTENDANCE, ['/api/attendance', '/api/term-attendance']],
      [FEATURE_KEYS.SCHOOL_ANALYTICS, ['/api/school-report', '/api/overview']],
      [FEATURE_KEYS.SMS_MESSAGING, ['/api/sms', '/api/announcements (when channels.sms=true)', '/api/announcements/:id/send (when smsRequested=true)', '/api/announcements/:id/sms', '/api/announcements/:id/sms-fallback', '/api/announcements/:id/sms-status']],
      [FEATURE_KEYS.DOCUMENT_DESIGNER, ['/api/document-templates']],
      [FEATURE_KEYS.AI_ASSISTANT, ['/api/ai']],
      [FEATURE_KEYS.STUDENT_PASSPORT_PHOTOS, ['/api/students/:id/photo']],
      [FEATURE_KEYS.RESULT_QR_VERIFICATION, ['/api/report-verification']],
      [FEATURE_KEYS.PARENT_SCHOOL_CHAT, ['/api/parent-school-chat/schools/:schoolId/conversations', '/api/parent-school-chat/schools/:schoolId/conversations/:conversationId/messages']],
      [FEATURE_KEYS.EMAIL_MESSAGING, ['/api/announcements (when channels.email=true)', '/api/announcements/:id/send (when emailRequested=true)', '/api/announcements/email-test', '/api/announcements/:id/email']],
    ]
  );
});

test('feature key registry cannot be reassigned', () => {
  assert.equal(Object.isFrozen(FEATURE_KEYS), true);
  assert.equal(Object.isFrozen(FEATURE_DEFINITIONS), true);
  assert.equal(FEATURE_DEFINITIONS.every(Object.isFrozen), true);
});
