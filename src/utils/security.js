/** Small, dependency-free security helpers shared by middleware and routes. */

export function isRoleAllowed(role, allowedRoles) {
  return Array.isArray(allowedRoles) && allowedRoles.includes(role);
}

export function isTokenVersionCurrent(tokenVersion, currentVersion) {
  const token = Number(tokenVersion ?? 0);
  const current = Number(currentVersion ?? 0);
  return Number.isSafeInteger(token) && Number.isSafeInteger(current)
    && token >= 0 && current >= 0 && token === current;
}

/** Explicit passwords retain the existing 8-character policy. Configured defaults must be longer. */
export function resolveTeacherInitialPassword(providedPassword, configuredDefault) {
  if (typeof providedPassword === 'string' && providedPassword.length > 0) return providedPassword;
  if (typeof configuredDefault === 'string' && configuredDefault.length >= 16) return configuredDefault;
  return null;
}
