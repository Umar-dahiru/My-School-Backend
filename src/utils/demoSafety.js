export function assertDemoSeedAllowed({ isProduction = false, allowDemoReset = false, tenantSchemaPresent = false } = {}) {
  if (tenantSchemaPresent) {
    throw new Error('Demo seeding is blocked on a multi-tenant database. Use tenant-aware disposable fixtures instead.');
  }
  if (isProduction) {
    throw new Error('Demo seeding is disabled in production environments.');
  }
  if (!allowDemoReset) {
    throw new Error('Demo seeding is disabled. Set ALLOW_DEMO_RESET=true only for an intentional disposable-database reset.');
  }
}

export function assertLegacySingleSchoolInitAllowed({
  tenantSchemaPresent = false,
  allowLegacySingleSchoolInit = false,
} = {}) {
  if (tenantSchemaPresent) {
    throw new Error('The legacy single-school initializer cannot run on a multi-tenant schema. Provision schools through the SaaS platform workflow.');
  }
  if (!allowLegacySingleSchoolInit) {
    throw new Error('Legacy initialization is disabled. Set ALLOW_LEGACY_SINGLE_SCHOOL_INIT=true only for an empty legacy single-school database.');
  }
}

export function assertLegacySchemaSetupAllowed({
  tenantSchemaPresent = false,
  allowLegacySchemaSetup = false,
} = {}) {
  if (tenantSchemaPresent) {
    throw new Error('The legacy single-school schema setup cannot run on a multi-tenant database. Use reviewed incremental tenant migrations instead.');
  }
  if (!allowLegacySchemaSetup) {
    throw new Error('Legacy schema setup is disabled. Set ALLOW_LEGACY_SINGLE_SCHOOL_MIGRATE=true only for an empty legacy single-school database.');
  }
}
