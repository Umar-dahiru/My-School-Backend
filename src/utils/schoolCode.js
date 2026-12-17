import { randomBytes } from 'node:crypto';

const SCHOOL_CODE_PATTERN = /^NXT-[A-Z0-9]{6}$/;

/**
 * Normalize a school code before lookup. Codes are case-insensitive and
 * whitespace-insensitive, but punctuation is deliberately not rewritten.
 */
export function normalizeSchoolCode(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toUpperCase();
}

export function isValidSchoolCode(value) {
  return SCHOOL_CODE_PATTERN.test(normalizeSchoolCode(value));
}

/**
 * Generate a candidate code. The database unique constraint remains the
 * authority: callers must retry on a unique-constraint collision.
 */
export function generateSchoolCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let suffix = '';

  for (const byte of bytes) {
    suffix += alphabet[byte % alphabet.length];
  }

  return `NXT-${suffix}`;
}
