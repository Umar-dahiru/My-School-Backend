import { Router } from 'express';
import { queryOne, runWithTenantContext, runWithPlatformContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { hostnameFromOrigin, resolveSchoolByHostname } from '../utils/schoolDomain.js';
import { isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';

const router = Router();

function requestedHostname(req) {
  const hostname = hostnameFromOrigin(req.get('origin'));
  if (!hostname) throw httpError(400, 'A valid school-domain origin is required to load branding.');
  return hostname;
}

export async function loadPublicBranding(
  hostname,
  includeLogo = true,
  dependencies = {}
) {
  const readOne = dependencies.queryOne || queryOne;
  const withTenant = dependencies.runWithTenantContext || runWithTenantContext;
  const resolveSchool = dependencies.resolveSchoolByHostname || resolveSchoolByHostname;
  const school = await resolveSchool(hostname);
  if (!school) throw httpError(404, 'School not found or inactive.');

  const columns = includeLogo
    ? 'school_name as "schoolName", short_name as "shortName", logo'
    : 'school_name as "schoolName", short_name as "shortName"';
  const brand = await withTenant(school.id, () => readOne(
    `select ${columns} from settings where school_id = $1`,
    [school.id]
  ));
  if (!brand) throw httpError(404, 'School branding is not configured.');
  return brand;
}

/**
 * Server-to-server email delivery still needs to resolve a public logo from
 * the immutable school code because email providers do not send browser Origin.
 * This path exposes only the school's public branding, never tenant records.
 */
export async function loadPublicBrandingBySchoolCode(schoolCode, dependencies = {}) {
  const normalized = normalizeSchoolCode(schoolCode);
  if (!isValidSchoolCode(normalized)) throw httpError(400, 'A valid school code is required for the public logo.');

  const readOne = dependencies.queryOne || queryOne;
  const withTenant = dependencies.runWithTenantContext || runWithTenantContext;
  const school = await runWithPlatformContext(() => readOne(
    "select id from schools where upper(school_code) = $1 and status = 'active'",
    [normalized]
  ));
  if (!school) throw httpError(404, 'School not found or inactive.');

  const brand = await withTenant(school.id, () => readOne(
    'select school_name as "schoolName", short_name as "shortName", logo from settings where school_id = $1',
    [school.id]
  ));
  if (!brand) throw httpError(404, 'School branding is not configured.');
  return brand;
}

// Public login branding can be resolved by the school code on the shared app host,
// or by a verified school domain when a school has configured one.
router.get('/branding', async (req, res) => {
  const schoolCode = typeof req.query.schoolCode === 'string' ? req.query.schoolCode : '';
  const brand = schoolCode
    ? await loadPublicBrandingBySchoolCode(schoolCode)
    : await loadPublicBranding(requestedHostname(req));
  res.set('Cache-Control', 'public, max-age=300');
  res.json(brand);
});

// Public school logo for email headers and the signed-in application shell.
router.get('/logo', async (req, res) => {
  const hostname = hostnameFromOrigin(req.get('origin'));
  const schoolCode = typeof req.query.schoolCode === 'string' ? req.query.schoolCode : '';
  const brand = hostname
    ? await loadPublicBranding(hostname)
    : await loadPublicBrandingBySchoolCode(schoolCode);
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(brand.logo || '');

  if (!match) {
    return res.status(404).json({ error: 'The school has no logo.' });
  }

  res.set('Content-Type', match[1]);
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(Buffer.from(match[2], 'base64'));
});

export default router;
