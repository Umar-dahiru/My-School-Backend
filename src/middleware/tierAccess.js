import { currentTenantId as defaultCurrentTenantId, queryOne as defaultQueryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { resolveSubscriptionLifecycle } from '../utils/subscriptionLifecycle.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function resolveSubscriptionAccess(subscription, now = new Date()) {
  return resolveSubscriptionLifecycle(subscription, now);
}

function billingError(req, code, message) {
  if (req.user?.isParent || req.user?.role === 'parent') {
    return httpError(402, 'This feature is paused. Contact the school.', { code });
  }
  if (req.user?.role === 'teacher') {
    return httpError(402, "Your school's subscription has ended. Please ask your school admin.", { code });
  }
  return httpError(402, message, { code });
}

export function createSubscriptionAccess(dependencies = {}) {
  const {
    queryOne = defaultQueryOne,
    currentTenantId = defaultCurrentTenantId,
    now = () => new Date(),
  } = dependencies;

  async function load(req) {
    const schoolId = currentTenantId() || req.user?.schoolId;
    if (!schoolId) return resolveSubscriptionLifecycle(null, now());
    let subscription;
    try {
      subscription = await queryOne(
        `select ss.id, ss.status, ss.trial_ends_at as "trialEndsAt",
                ss.grace_ends_at as "graceEndsAt", ss.ends_at as "endsAt",
                ss.admin_suspended_at as "adminSuspendedAt",
                t.code as "tierCode",
                t.availability_status as "tierAvailabilityStatus"
           from school_subscriptions ss
           join tiers t on t.id = ss.tier_id
          where ss.school_id = $1
          order by ss.created_at desc
          limit 1`,
        [schoolId]
      );
    } catch (error) {
      if (error.code === '42P01' || error.code === '42703') {
        console.error(JSON.stringify({
          event: 'subscription_schema_unavailable',
          requestId: req?.get?.('cf-ray') || req?.headers?.['cf-ray'] || null,
          code: error.code,
          table: error.table || null,
          column: error.column || null,
          errorClass: error.name || 'Error',
        }));
        throw httpError(503, 'School subscription service is temporarily unavailable. Please retry shortly.');
      }
      throw error;
    }
    return {
      ...resolveSubscriptionLifecycle(subscription, now()),
      tierAvailabilityStatus: subscription?.tierAvailabilityStatus || null,
      subscriptionId: subscription?.id || null,
      adminSuspendedAt: subscription?.adminSuspendedAt || null,
    };
  }

  function requireSubscriptionAccess() {
    return async (req, _res, next) => {
      try {
        if (req.path === '/billing' || req.path.startsWith('/billing/')) return next();
        req.subscription = await load(req);
        return next();
      } catch (error) {
        return next(error);
      }
    };
  }

  function requireTier(requiredLevel) {
    if (![1, 2, 3].includes(requiredLevel)) throw new TypeError('A valid tier level is required.');
    return async (req, _res, next) => {
      try {
        if (req.path === '/billing' || req.path.startsWith('/billing/')) return next();
        const access = req.subscription || await load(req);
        req.subscription = access;

        if (access.state === 'suspended' && requiredLevel > 1) {
          return next(billingError(req, 'SUBSCRIPTION_FEATURE_PAUSED', 'This feature is paused. Renew your subscription to restore it.'));
        }
        if (access.state === 'read_only' && requiredLevel > 1) {
          return next(billingError(req, 'SUBSCRIPTION_FEATURE_PAUSED', 'This feature is paused. Renew your subscription to restore it.'));
        }
        if (access.state === 'missing' || access.tierLevel < 1) {
          return next(billingError(req, 'SUBSCRIPTION_REQUIRED', 'A school subscription is required. Contact Nextech support.'));
        }
        if (requiredLevel === 3 && !['in_development', 'live'].includes(access.tierAvailabilityStatus)) {
          return next(billingError(req, 'SUBSCRIPTION_FEATURE_PAUSED', 'This feature is not available on the current plan.'));
        }
        if (access.tierLevel < requiredLevel) {
          return next(billingError(req, 'SUBSCRIPTION_TIER_REQUIRED', 'This feature is not included in the current school plan.'));
        }
        if (access.state === 'read_only' && !SAFE_METHODS.has(req.method.toUpperCase())) {
          return next(billingError(req, 'SUBSCRIPTION_READ_ONLY', 'Your school's subscription is read-only. Renew to restore changes.'));
        }
        return next();
      } catch (error) {
        return next(error);
      }
    };
  }

  return { load, requireSubscriptionAccess, requireTier };
}

const defaultAccess = createSubscriptionAccess();
export const requireSubscriptionAccess = defaultAccess.requireSubscriptionAccess();
export const requireTier = defaultAccess.requireTier;
