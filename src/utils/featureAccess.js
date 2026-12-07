import { currentTenantId, queryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { resolveFeaturePeriod } from './featurePeriod.js';

export async function hasActiveFeature(featureKey, period = {}) {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required to check feature access.');

  const requestedPeriod = period || {};
  const hasRequestedYear = typeof requestedPeriod.academicYear === 'string'
    && requestedPeriod.academicYear.trim().length > 0;
  const hasRequestedTerm = typeof requestedPeriod.term === 'string'
    && requestedPeriod.term.trim().length > 0;
  let settings = null;
  if (!hasRequestedYear || !hasRequestedTerm) {
    settings = await queryOne(
      'select academic_year as "academicYear", current_term as term from settings where school_id = $1',
      [schoolId]
    );
  }
  const resolvedPeriod = resolveFeaturePeriod(requestedPeriod, settings);
  if (!resolvedPeriod) return false;
  const { academicYear, term } = resolvedPeriod;

  const result = await queryOne(
    `select exists (
       select 1
         from school_feature_subscriptions
        where school_id = $1
          and feature_key_snapshot = $2
          and academic_year = $3
          and term = $4
          and status = 'active'
          and (expires_at is null or expires_at > now())
     ) as active`,
    [schoolId, featureKey, academicYear, term]
  );
  return Boolean(result?.active);
}

export function createRequireFeature(hasActiveFeatureCheck = hasActiveFeature) {
  return function requireFeature(featureKey) {
    if (!/^[a-z][a-z0-9_]{1,79}$/.test(featureKey)) {
      throw new TypeError('Invalid feature key.');
    }

    return (_req, _res, next) => {
      Promise.resolve()
        .then(() => hasActiveFeatureCheck(featureKey))
        .then((active) => {
          if (!active) return next(httpError(403, 'This feature is not active for your school in the current term.'));
          return next();
        })
        .catch(next);
    };
  };
}

export const requireFeature = createRequireFeature();
