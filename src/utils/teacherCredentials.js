import { z } from 'zod';

const passwordSchema = z.string().min(8, 'Use at least 8 characters').max(128);

/**
 * The shared development password is never used in production.
 * Production teacher creation must supply a password explicitly.
 */
export function resolveInitialTeacherPassword(password, {
  isProduction = false,
  developmentDefault = 'teacher123',
} = {}) {
  const candidate = password || (isProduction ? undefined : developmentDefault);
  return passwordSchema.parse(candidate);
}
