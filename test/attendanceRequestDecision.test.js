import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/routes/attendance.js', import.meta.url), 'utf8');
const start = source.indexOf("router.patch('/requests/:id'");
const end = source.indexOf("\n});", start);
const route = source.slice(start, end);

test('attendance edit decisions use aligned SQL parameters and only update pending requests', () => {
  assert.match(route, /set status = \$3,[\s\S]*decided_by = \$4,[\s\S]*decision_note = \$5/);
  assert.match(route, /when \$6::boolean[\s\S]*hours => \$7::int/);
  assert.match(route, /where school_id = \$1 and id = \$2 and status = 'pending'/);
  assert.match(route, /if \(!updated\) throw httpError\(409/);
});
