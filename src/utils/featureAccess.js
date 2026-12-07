import { currentTenantId, queryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { resolveFeaturePeriod } from './featurePeriod.js';

export async function hasActiveFeature(featureKey, period = {}) {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required to check feature access.');

  let settings = null;
  if (!period.academicYear || !period.term) {
    settings = await queryOne(
      'select academic_year as "academicYear", current_term as term from settings where school_id = $1',
      [schoolId]
    );
  }
  const resolvedPeriod = resolveFeaturePeriod(period, settings);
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

export function requireFeature(featureKey) {
  if (!/^[a-z][a-z0-9_]{1,79}$/.test(featureKey)) {
    throw new TypeError('Invalid feature key.');
  }

  return (_req, _res, next) => {
    hasActiveFeature(featureKey)
      .then((active) => {
        if (!active) return next(httpError(403, 'This feature is not active for your school in the current term.'));
        return next();
      })
      .catch(next);
  };
}
