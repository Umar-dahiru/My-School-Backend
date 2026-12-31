import { currentTenantId } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { createSubscriptionAccess } from '../middleware/tierAccess.js';

const subscriptionAccess = createSubscriptionAccess();
const TIER_3_DEVELOPMENT_FEATURES = new Set(['student_passport_photos', 'result_qr_verification', 'document_designer', 'profile_pictures']);

export const FEATURE_TIER_LEVELS = Object.freeze({
  student_management: 1,
  teacher_management: 1,
  staff_management: 1,
  attendance: 1,
  exam_papers: 2,
  email_messaging: 2,
  parent_school_chat: 2,
  school_analytics: 3,
  document_designer: 3,
  ai_assistant: 3,
  student_passport_photos: 3,
  result_qr_verification: 3,
  profile_pictures: 3,
  sms_messaging: 0,
});

export async function hasActiveFeature(featureKey) {
  const requiredTier = FEATURE_TIER_LEVELS[featureKey];
  if (!requiredTier) return false;
  const access = await subscriptionAccess.load({ user: { schoolId: currentTenantId() } });
  const lifecycleAllowsFeature = requiredTier === 1
    ? ['trial', 'active', 'due_soon', 'grace', 'read_only', 'suspended'].includes(access.state)
    : ['trial', 'active', 'due_soon', 'grace'].includes(access.state);
  return lifecycleAllowsFeature && access.tierLevel >= requiredTier;
}

/**
 * Retained for isolated route tests and for any transitional feature keys.
 * Production route defaults below now resolve through the school tier.
 */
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

export function requireFeature(featureKey) {
  if (!/^[a-z][a-z0-9_]{1,79}$/.test(featureKey)) {
    throw new TypeError('Invalid feature key.');
  }
  const requiredTier = FEATURE_TIER_LEVELS[featureKey];
  if (requiredTier === 3 && !TIER_3_DEVELOPMENT_FEATURES.has(featureKey)) {
    return (_req, _res, next) => next(httpError(402, 'This Tier 3 feature is not enabled in the current development release.'));
  }
  if (requiredTier === 0) {
    return (_req, _res, next) => next(httpError(410, 'SMS messaging is not available in the Nextech MVP.'));
  }
  if (requiredTier) return subscriptionAccess.requireTier(requiredTier);
  return createRequireFeature()(featureKey);
}
