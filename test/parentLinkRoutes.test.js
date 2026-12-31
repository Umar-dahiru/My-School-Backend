import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const parentAuth = await readFile(new URL('../src/routes/parentAuth.js', import.meta.url), 'utf8');
const parentLinks = await readFile(new URL('../src/routes/parentLinks.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
const activity = await readFile(new URL('../src/utils/activity.js', import.meta.url), 'utf8');
const authMiddleware = await readFile(new URL('../src/middleware/auth.js', import.meta.url), 'utf8');

test('parent school-link requests authenticate and rate-limit before validating input', () => {
  const route = parentAuth.match(/router\.post\('\/parent-school-link',[\s\S]*?\n\}\);/)?.[0] || '';
  assert.match(route, /authenticate, sharedParentLinkLimiter, parentLinkLimiter/);
  assert.ok(route.indexOf("if (!req.user?.isParent)") < route.indexOf("parentLinkSchema.parse"));
  assert.match(parentAuth, /link: Object\.freeze\(\{ windowMs: 60 \* 60 \* 1000, limit: 5/);
});

test('approved and rejected parent-link decisions cannot be reset by another request', () => {
  assert.match(parentAuth, /where parent_student_links\.status in \('pending', 'unlinked'\)/);
  assert.match(parentAuth, /if \(!result\) throw httpError\(409/);
  assert.match(parentAuth, /do update set relationship = excluded\.relationship, status = 'pending'[\s\S]*?where parent_student_links\.status in \('pending', 'unlinked'\)/);
});

test('school link decisions are tenant-scoped, final and audited', () => {
  assert.match(parentLinks, /router\.use\(adminOnly, requireTier\(2\)\)/);
  assert.match(parentLinks, /where id = \$4 and school_id = \$5 and status = 'pending'/);
  assert.match(parentLinks, /logActivity\(req\.user, 'Parent link request ' \+ input\.decision/);
  assert.match(app, /app\.use\('\/api\/parent-links', parentLinkRoutes\)/);
});

test('parent list and detail routes are school-scoped and paginated', () => {
  assert.match(parentLinks, /router\.get\('\/parents'/);
  assert.match(parentLinks, /getPagination\(req, 50\)/);
  assert.match(parentLinks, /search_student\.full_name ilike/);
  assert.match(parentLinks, /where l\.school_id = \$1 and l\.parent_id = \$2/);
  assert.match(parentLinks, /from activity_logs where school_id = \$1 and \(user_id = \$2 or details like \$3 or details like \$4\)/);
  assert.match(parentLinks, /last_sign_in_at as/);
});

test('teachers receive only assigned-class parent contact records', () => {
  const teacherRoute = parentLinks.slice(0, parentLinks.indexOf('router.use(adminOnly'));
  assert.match(teacherRoute, /router\.get\('\/class-parents', requireRole\('admin', 'teacher'\)/);
  assert.match(teacherRoute, /c\.class_teacher_id = \$3/);
  assert.match(teacherRoute, /teacher_assignments/);
  assert.match(teacherRoute, /l\.status = 'approved'/);
});

test('manual link and unlink actions preserve records and write audit entries', () => {
  assert.match(parentLinks, /router\.post\('\/parents\/\:parentId\/links'/);
  assert.match(parentLinks, /router\.patch\('\/parents\/\:parentId\/links\/\:linkId\/unlink'/);
  assert.match(parentLinks, /status = 'unlinked'/);
  assert.match(parentLinks, /logActivity\(req\.user, 'Parent linked to student'/);
  assert.match(parentLinks, /logActivity\(req\.user, 'Parent-child link removed'/);
  assert.doesNotMatch(parentLinks, /delete from parent_student_links/i);
});

test('parent child endpoints verify approved links and return only published or class-scoped data', () => {
  assert.match(parentAuth, /getApprovedParentChild\(parentId, schoolId, studentId\)/);
  assert.match(parentAuth, /router\.get\('\/parent-students\/\:studentId\/notices'/);
  assert.match(parentAuth, /router\.get\('\/parent-students\/\:studentId\/attendance'/);
  assert.match(parentAuth, /router\.get\('\/parent-students\/\:studentId\/results\/periods'/);
  assert.match(parentAuth, /router\.get\('\/parent-students\/\:studentId\/results'/);
  assert.match(parentAuth, /approvedOnly\('a', '\$3'\)/);
  assert.match(parentAuth, /attachReportVerificationUrls/);
  assert.match(parentAuth, /router\.get\('\/parent-school-info'/);
});

test('parent result payload returns only the linked child and only includes QR when enabled', () => {
  assert.match(parentAuth, /payload\.students\.find\(item => item\.student\.id === req\.params\.studentId\)/);
  assert.match(parentAuth, /reportCardSettings\?\.show\?\.verificationQr/);
  assert.match(parentAuth, /FEATURE_KEYS\.RESULT_QR_VERIFICATION/);
  assert.match(parentAuth, /qrAvailable: qrAllowed/);
});

test('parent activity uses a safe nullable actor reference and remains searchable by parent account', () => {
  assert.match(activity, /isParentActor/);
  assert.match(activity, /isParentActor \? null : user\.id/);
  assert.match(activity, /parentAccountId=/);
  assert.match(parentLinks, /details like \$3 or details like \$4/);
});

test('parent account changes require parent authentication and current-password proof', () => {
  assert.match(parentAuth, /router\.post\('\/parent-change-password', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter/);
  assert.match(parentAuth, /router\.post\('\/parent-update-phone', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter/);
  assert.match(parentAuth, /router\.post\('\/parent-request-email-change', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter/);
  assert.match(parentAuth, /router\.post\('\/parent-confirm-email-change', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter/);
  assert.match(parentAuth, /currentPassword: z\.string\(\)\.min\(1\)/);
  assert.match(parentAuth, /purpose = 'signup'/);
  assert.match(parentAuth, /purpose = 'email_change'/);
});

test('admin parent reset and resend routes use tenant-verified platform-action auth', () => {
  assert.match(authMiddleware, /export async function authenticateSchoolAdminPlatformAction/);
  assert.match(authMiddleware, /membership\.membershipRole !== 'school_admin'/);
  assert.match(authMiddleware, /return next\(\);/);
  assert.match(parentAuth, /admin-parent-password-reset', authenticateSchoolAdminPlatformAction/);
  assert.match(parentAuth, /admin-parent-resend-verification', authenticateSchoolAdminPlatformAction/);
  assert.match(parentAuth, /assertParentLinkedToSchool\(schoolId, input\.parentId\)/);
  assert.match(parentAuth, /runWithPlatformContext\(\(\) => transaction/);
});

test('eligible student search excludes pending, approved and rejected links until unlink', () => {
  assert.match(parentLinks, /l\.status in \('pending', 'approved', 'rejected'\)/);
  assert.match(parentLinks, /status = 'unlinked'/);
});
