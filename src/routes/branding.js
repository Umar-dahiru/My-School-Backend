import { Router } from 'express';
import { queryOne, runWithTenantContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { hostnameFromOrigin, resolveSchoolByHostname } from '../utils/schoolDomain.js';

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

// Public login branding is resolved by the verified request domain. There is deliberately
// no single-school or legacy-tenant fallback.
router.get('/branding', async (req, res) => {
  const brand = await loadPublicBranding(requestedHostname(req));
  res.set('Cache-Control', 'public, max-age=300');
  res.json(brand);
});

// Public school logo for email headers and the signed-in application shell.
router.get('/logo', async (req, res) => {
  const brand = await loadPublicBranding(requestedSchoolCode(req));
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(brand.logo || '');

  if (!match) {
    return res.status(404).json({ error: 'The school has no logo.' });
  }

  res.set('Content-Type', match[1]);
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(Buffer.from(match[2], 'base64'));
});

export default router;
