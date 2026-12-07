/**
 * Resolve an entitlement period from an explicit request and school settings.
 * Missing or incomplete academic settings must deny access rather than query
 * subscriptions with a null or empty period.
 */
export function resolveFeaturePeriod(requested = {}, settings = null) {
  const requestedYear = typeof requested.academicYear === 'string'
    ? requested.academicYear.trim()
    : '';
  const requestedTerm = typeof requested.term === 'string'
    ? requested.term.trim()
    : '';
  const configuredYear = typeof settings?.academicYear === 'string'
    ? settings.academicYear.trim()
    : '';
  const configuredTerm = typeof settings?.term === 'string'
    ? settings.term.trim()
    : '';

  const academicYear = requestedYear || configuredYear;
  const term = requestedTerm || configuredTerm;
  if (!academicYear || !term) return null;

  return { academicYear, term };
}
