import { normalizePhone } from './phone.js';

export const SCHOOL_LOGIN_ERROR = 'Invalid email or password.';

const EMAIL_PATTERN = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;

/**
 * Resolve one global staff identity using either a normalized email or a
 * Nigerian mobile number. School selection is deliberately not part of this
 * step; callers must verify the password before loading memberships.
 */
export function normalizeSchoolLoginIdentifier(value) {
  const identifier = String(value ?? '').trim();
  if (EMAIL_PATTERN.test(identifier)) {
    return { type: 'email', value: identifier.toLowerCase() };
  }

  const phone = normalizePhone(identifier);
  return phone ? { type: 'phone', value: phone } : null;
}

export function getSchoolLoginMode(memberships) {
  const count = Array.isArray(memberships) ? memberships.length : 0;
  if (count === 0) return 'none';
  return count === 1 ? 'single' : 'multiple';
}

export function toSchoolChoices(memberships) {
  return (Array.isArray(memberships) ? memberships : []).map((membership) => ({
    membershipId: membership.membership_id,
    schoolName: membership.school_name,
  }));
}
