import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertDemoSeedAllowed,
  assertLegacySingleSchoolInitAllowed,
  assertLegacySchemaSetupAllowed,
} from '../src/utils/demoSafety.js';

test('demo seeding is denied in production even when reset is explicitly enabled', () => {
  assert.throws(
    () => assertDemoSeedAllowed({ isProduction: true, allowDemoReset: true }),
    /disabled in production/
  );
});

test('demo seeding is blocked on a multi-tenant database even with explicit reset opt-in', () => {
  assert.throws(
    () => assertDemoSeedAllowed({ isProduction: false, allowDemoReset: true, tenantSchemaPresent: true }),
    /blocked on a multi-tenant database/
  );
});

test('demo seeding requires an explicit disposable reset flag', () => {
  assert.throws(
    () => assertDemoSeedAllowed({ isProduction: false, allowDemoReset: false }),
    /ALLOW_DEMO_RESET=true/
  );
  assert.doesNotThrow(
    () => assertDemoSeedAllowed({ isProduction: false, allowDemoReset: true })
  );
});

test('legacy initializer is blocked when the multi-tenant schema exists', () => {
  assert.throws(
    () => assertLegacySingleSchoolInitAllowed({
      tenantSchemaPresent: true,
      allowLegacySingleSchoolInit: true,
    }),
    /cannot run on a multi-tenant schema/
  );
});

test('legacy initializer requires explicit opt-in for an empty legacy database', () => {
  assert.throws(
    () => assertLegacySingleSchoolInitAllowed({
      tenantSchemaPresent: false,
      allowLegacySingleSchoolInit: false,
    }),
    /ALLOW_LEGACY_SINGLE_SCHOOL_INIT=true/
  );
  assert.doesNotThrow(
    () => assertLegacySingleSchoolInitAllowed({
      tenantSchemaPresent: false,
      allowLegacySingleSchoolInit: true,
    })
  );
});

test('legacy schema setup is blocked on a multi-tenant database', () => {
  assert.throws(
    () => assertLegacySchemaSetupAllowed({
      tenantSchemaPresent: true,
      allowLegacySchemaSetup: true,
    }),
    /cannot run on a multi-tenant database/
  );
});

test('legacy schema setup requires explicit opt-in on an empty legacy database', () => {
  assert.throws(
    () => assertLegacySchemaSetupAllowed({
      tenantSchemaPresent: false,
      allowLegacySchemaSetup: false,
    }),
    /ALLOW_LEGACY_SINGLE_SCHOOL_MIGRATE=true/
  );
  assert.doesNotThrow(
    () => assertLegacySchemaSetupAllowed({
      tenantSchemaPresent: false,
      allowLegacySchemaSetup: true,
    })
  );
});
