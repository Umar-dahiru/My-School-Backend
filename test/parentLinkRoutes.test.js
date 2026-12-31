import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const parentAuth = await readFile(new URL('../src/routes/parentAuth.js', import.meta.url), 'utf8');
const parentLinks = await readFile(new URL('../src/routes/parentLinks.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

test('parent school-link requests authenticate and rate-limit before validating input', () => {
  const route = parentAuth.match(/router\.post\('\/parent-school-link',[\s\S]*?\n\}\);/)?.[0] || '';
  assert.match(route, /authenticate, sharedParentLinkLimiter, parentLinkLimiter/);
  assert.ok(route.indexOf("if (!req.user?.isParent)") < route.indexOf("parentLinkSchema.parse"));
  assert.match(parentAuth, /link: Object\.freeze\(\{ windowMs: 60 \* 60 \* 1000, limit: 5/);
});

test('approved and rejected parent-link decisions cannot be reset by another request', () => {
  assert.match(parentAuth, /where parent_student_links\.status = 'pending'/);
  assert.match(parentAuth, /if \(!result\) throw httpError\(409/);
  assert.doesNotMatch(parentAuth, /do update set relationship = excluded\.relationship, status = 'pending'/);
});

test('school link decisions are tenant-scoped, final and audited', () => {
  assert.match(parentLinks, /router\.use\(adminOnly, requireTier\(2\)\)/);
  assert.match(parentLinks, /where id = \$4 and school_id = \$5 and status = 'pending'/);
  assert.match(parentLinks, /logActivity\(req\.user, 'Parent link request ' \+ input\.decision/);
  assert.match(app, /app\.use\('\/api\/parent-links', parentLinkRoutes\)/);
});
