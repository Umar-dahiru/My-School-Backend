import test from 'node:test';
import assert from 'node:assert/strict';
import { reportSettingsDefaults } from '../src/routes/reportSettings.js';

test('report settings provide safe defaults when an admin-only tenant has no settings rows', () => {
  const defaults = reportSettingsDefaults(null, null, new Date('2026-08-20T12:00:00Z'));
  assert.deepEqual(defaults.settings, { year: '2025/2026', term: 'First Term' });
  assert.deepEqual(defaults.header, {
    title: 'Student Report Card',
    motto: '',
    phone: '',
    email: '',
    showLogo: true,
  });
});

test('report settings use the new academic year from September onward', () => {
  const defaults = reportSettingsDefaults(null, null, new Date('2026-09-01T12:00:00Z'));
  assert.equal(defaults.settings.year, '2026/2027');
});

test('report settings preserve school-specific saved settings and report header', () => {
  const settings = { year: '2026/2027', term: 'Second Term' };
  const header = { title: 'Ibnu Abbas Report', motto: 'Knowledge', phone: '0800', email: 'school@example.com', showLogo: false };
  const defaults = reportSettingsDefaults(settings, header, new Date('2026-01-01T00:00:00Z'));
  assert.equal(defaults.settings, settings);
  assert.equal(defaults.header, header);
});
