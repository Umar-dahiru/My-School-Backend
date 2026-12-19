import { currentTenantId as defaultCurrentTenantId, queryOne as defaultQueryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';

const TIER_LEVELS = Object.freeze({ tier_1: 1, tier_2: 2, tier_3: 3 });
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function resolveSubscriptionAccess(subscription, now = new Date()) {
  if (!subscription) {
    return { state: 'missing', tierCode: null, tierLevel: 0, writeAllowed: false };
  }

  const timestamp = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const trialEnd = subscription.trialEndsAt ? new Date(subscription.trialEndsAt).getTime() : null;
  const graceEnd = subscription.graceEndsAt ? new Date(subscription.graceEndsAt).getTime() : null;
  const subscriptionEnd = subscription.endsAt ? new Date(subscription.endsAt).getTime() : null;
  const tierLevel = TIER_LEVELS[subscription.tierCode] || 0;

  if (subscription.status === 'trial') {
    if (!Number.isFinite(trialEnd) || trialEnd <= timestamp) {
      return { state: 'ended', tierCode: subscription.tierCode, tierLevel, writeAllowed: false };
    }
    return { state: 'trial', tierCode: subscription.tierCode, tierLevel, writeAllowed: true, trialEndsAt: subscription.trialEndsAt };
  }

  if (subscription.status === 'active') {
    if (Number.isFinite(subscriptionEnd) && subscriptionEnd <= timestamp) {
      if (Number.isFinite(graceEnd) && graceEnd > timestamp) {
        return { state: 'grace', tierCode: subscription.tierCode, tierLevel, writeAllowed: false, graceEndsAt: subscription.graceEndsAt };
      }
      return { state: 'ended', tierCode: subscription.tierCode, tierLevel, writeAllowed: false };
    }
    return { state: 'active', tierCode: subscription.tierCode, tierLevel, writeAllowed: true, endsAt: subscription.endsAt || null };
  }

  if (subscription.status === 'grace') {
    if (Number.isFinite(graceEnd) && graceEnd > timestamp) {
      return { state: 'grace', tierCode: subscription.tierCode, tierLevel, writeAllowed: false, graceEndsAt: subscription.graceEndsAt };
    }
    return { state: 'ended', tierCode: subscription.tierCode, tierLevel, writeAllowed: false };
  }

  return { state: 'ended', tierCode: subscription.tierCode, tierLevel, writeAllowed: false };
}

export function createSubscriptionAccess(dependencies = {}) {
  const {
    queryOne = defaultQueryOne,
    currentTenantId = defaultCurrentTenantId,
    now = () => new Date(),
  } = dependencies;

  async function load(req) {
    const schoolId = currentTenantId() || req.user?.schoolId;
    if (!schoolId) throw httpError(403, 'A school subscription is required.');
    let subscription;
    try {
      subscription = await queryOne(
        `select ss.id, ss.status, ss.trial_ends_at as "trialEndsAt",
                ss.grace_ends_at as "graceEndsAt", ss.ends_at as "endsAt",
                t.code as "tierCode",
                t.availability_status as "tierAvailabilityStatus"
           from school_subscriptions ss
           join tiers t on t.id = ss.tier_id
          where ss.school_id = $1
            and ss.status in ('trial', 'active', 'grace')
          order by ss.created_at desc
          limit 1`,
        [schoolId]
      );
    } catch (error) {
      if (error.code === '42P01') {
        console.error(JSON.stringify({
          event: 'subscription_schema_unavailable',
          requestId: req?.get?.('cf-ray') || req?.headers?.['cf-ray'] || null,
          code: error.code,
          table: error.table || null,
          schema: error.schema || null,
          errorClass: error.name || 'Error',
        }));
        throw httpError(503, 'School subscription service is temporarily unavailable. Please retry shortly.');
      }
      throw error;
    }
    return { ...resolveSubscriptionAccess(subscription, now()), tierAvailabilityStatus: subscription?.tierAvailabilityStatus || null };
  }

  function requireSubscriptionAccess() {
    return async (req, _res, next) => {
      try {
        // The billing endpoints must remain available when a school has no
        // subscription or its subscription has ended.
        if (req.path === '/billing' || req.path.startsWith('/billing/')) return next();
        const access = await load(req);
        req.subscription = access;
        if (access.state === 'missing') return next(httpError(402, 'Choose a Nextech subscription tier to continue.'));
        if (access.state === 'ended') return next(httpError(402, 'Your school subscription has ended. Renew to continue.'));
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
        if (requiredLevel === 3 && !['in_development', 'live'].includes(access.tierAvailabilityStatus)) {
          return next(httpError(402, 'This Tier 3 feature is not available yet. Upgrade to Tier 3 when it becomes available.'));
        }
        req.subscription = access;
        if (access.state === 'missing' || access.state === 'ended') {
          return next(httpError(402, 'An active school subscription is required.'));
        }
        if (access.tierLevel < requiredLevel) {
          return next(httpError(402, 'This feature requires a higher subscription tier.'));
        }
        if (!SAFE_METHODS.has(req.method.toUpperCase()) && !access.writeAllowed) {
          return next(httpError(402, 'Your subscription is in its grace period. Access is read-only until renewal.'));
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
