const DAY_MS = 24 * 60 * 60 * 1000;
const LIFECYCLE_TZ = 'Africa/Lagos';
const TIER_LEVELS = Object.freeze({ tier_1: 1, tier_2: 2, tier_3: 3 });

function timestamp(value) {
  if (!value) return null;
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function iso(value) {
  return value == null ? null : new Date(value).toISOString();
}

export function lagosDateParts(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: LIFECYCLE_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
}

export function lagosMidnightUtc(dateValue) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateValue || ''));
  if (!match) throw new TypeError('A Lagos calendar date in YYYY-MM-DD format is required.');
  const [, year, month, day] = match.map(Number);
  return new Date(Date.UTC(year, month - 1, day, -1));
}

export function addLagosCalendarDays(value, days) {
  if (!Number.isInteger(days)) throw new TypeError('Calendar days must be an integer.');
  const parts = lagosDateParts(value);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days, -1));
}


function dateOnly(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value || '').slice(0, 10);
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(text)) throw new TypeError('A valid school term date is required.');
  return text;
}

function addDateOnlyDays(value, days) {
  const [year, month, day] = dateOnly(value).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

// A payment confirmed late must still activate immediately and grant the full
// paid term. A future invoice end is used as-is; otherwise extend from the
// later of the existing period end and the confirmation instant.
export function resolvePaidSubscriptionPeriod({ termStartDate, periodEndDate, currentPeriodEnd = null, now = new Date() }) {
  const nowMs = timestamp(now);
  if (nowMs == null) throw new TypeError('A valid current time is required.');
  const startDate = dateOnly(termStartDate);
  const endDate = dateOnly(periodEndDate);
  const startMs = Date.parse(startDate + 'T00:00:00.000Z');
  const endMs = Date.parse(endDate + 'T00:00:00.000Z');
  if (endMs < startMs) throw new TypeError('The school term end date must not precede its start date.');
  const durationDays = Math.max(1, Math.round((endMs - startMs) / DAY_MS) + 1);
  const invoiceEndExclusive = lagosMidnightUtc(addDateOnlyDays(endDate, 1)).getTime();
  const existingEnd = timestamp(currentPeriodEnd);
  const baseEnd = Math.max(existingEnd ?? nowMs, nowMs);
  const endsAt = invoiceEndExclusive > baseEnd
    ? invoiceEndExclusive
    : baseEnd + durationDays * DAY_MS;
  return {
    startsAt: iso(nowMs),
    endsAt: iso(endsAt),
    graceEndsAt: iso(endsAt + 14 * DAY_MS),
    durationDays,
  };
}

export function resolveSubscriptionLifecycle(subscription, now = new Date()) {
  if (!subscription) {
    return { state: 'read_only', tierCode: null, tierLevel: 0, writeAllowed: false, daysLeft: 0, readOnlyAt: null };
  }

  const nowMs = timestamp(now);
  if (nowMs == null) throw new TypeError('A valid current time is required.');
  const tierCode = subscription.tierCode || null;
  const tierLevel = TIER_LEVELS[tierCode] || 0;

  if (subscription.adminSuspendedAt) {
    return {
      state: 'suspended', tierCode, tierLevel, writeAllowed: false,
      daysLeft: 0, readOnlyAt: iso(subscription.endsAt || subscription.trialEndsAt),
    };
  }

  if (['cancelled', 'ended'].includes(subscription.status)) {
    return { state: 'read_only', tierCode, tierLevel, writeAllowed: false, daysLeft: 0, readOnlyAt: iso(subscription.endsAt || subscription.trialEndsAt) };
  }

  const trialEnd = timestamp(subscription.trialEndsAt);
  const paidEnd = timestamp(subscription.endsAt);
  const periodEnd = subscription.status === 'trial' ? trialEnd : paidEnd;
  if (periodEnd == null) {
    return { state: 'read_only', tierCode, tierLevel, writeAllowed: false, daysLeft: 0, readOnlyAt: null, invalidPeriod: true };
  }

  const graceEnd = timestamp(subscription.graceEndsAt) ?? (periodEnd + 14 * DAY_MS);
  const daysLeft = Math.max(0, Math.ceil((periodEnd - nowMs) / DAY_MS));
  const common = {
    tierCode, tierLevel,
    periodEndsAt: iso(periodEnd),
    graceEndsAt: iso(graceEnd),
    readOnlyAt: iso(graceEnd),
    daysLeft,
  };

  if (nowMs < periodEnd) {
    if (subscription.status === 'trial') {
      return { ...common, state: 'trial', writeAllowed: true };
    }
    const dueSoonAt = periodEnd - 7 * DAY_MS;
    if (nowMs >= dueSoonAt) {
      return { ...common, state: 'due_soon', writeAllowed: true, dueSoonAt: iso(dueSoonAt) };
    }
    return { ...common, state: 'active', writeAllowed: true };
  }

  if (nowMs < graceEnd) {
    return { ...common, state: 'grace', writeAllowed: true, daysLeft: Math.max(0, Math.ceil((graceEnd - nowMs) / DAY_MS)) };
  }

  return { ...common, state: 'read_only', writeAllowed: false, daysLeft: 0 };
}

export const SUBSCRIPTION_LIFECYCLE_TIME_ZONE = LIFECYCLE_TZ;
