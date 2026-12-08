import { queryOne, runWithSchoolDomainLookupContext } from '../db.js';

/**
 * Accept only an HTTP(S) browser origin and return its normalized hostname.
 * Never infer a tenant from arbitrary X-Forwarded-Host or client body fields.
 */
export function hostnameFromOrigin(origin) {
  if (typeof origin !== 'string' || !origin.trim() || origin === 'null') return '';
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
        parsed.pathname !== '/' || parsed.search || parsed.hash) return '';
    return parsed.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return '';
  }
}

export function normalizeHostname(value) {
  if (typeof value !== 'string') return '';
  const hostname = value.trim().toLowerCase().replace(/\.$/, '');
  const labels = hostname.split('.');
  if (hostname.length < 4 || hostname.length > 253 ||
      !/^[a-z0-9.-]+$/.test(hostname) ||
      labels.length < 2 ||
      labels.some((label) => !label || label.length > 63 ||
        label.startsWith('-') || label.endsWith('-'))) return '';
  return hostname;
}

/**
 * Resolve only active, verified domains. The narrow database context permits
 * this lookup before a school tenant context exists, without granting broad
 * cross-tenant reads to ordinary application requests.
 */
export async function resolveSchoolByHostname(hostname, dependencies = {}) {
  const normalized = normalizeHostname(hostname);
  if (!normalized) return null;

  const readOne = dependencies.queryOne || queryOne;
  const withDomainLookup = dependencies.runWithSchoolDomainLookupContext
    || runWithSchoolDomainLookupContext;

  return withDomainLookup(() => readOne(
    'select s.id, s.name, s.school_code, s.status ' +
    'from school_domains d join schools s on s.id = d.school_id ' +
    "where lower(d.hostname) = $1 and d.status = 'active' " +
    "and d.verification_status = 'verified' and s.status = 'active' limit 1",
    [normalized]
  ));
}
