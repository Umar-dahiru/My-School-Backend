import { Router } from 'express';
import { queryOne, runWithTenantContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';

const router = Router();

function requestedSchoolCode(req) {
  const raw = typeof req.query.schoolCode === 'string' ? req.query.schoolCode : '';
  const schoolCode = normalizeSchoolCode(raw);
  if (!isValidSchoolCode(schoolCode)) {
    throw httpError(400, 'A valid schoolCode is required to load school branding.');
  }
  return schoolCode;
}

export async function loadPublicBranding(
  schoolCode,
  includeLogo = true,
  dependencies = {}
) {
  const readOne = dependencies.queryOne || queryOne;
  const withTenant = dependencies.runWithTenantContext || runWithTenantContext;
  const school = await readOne(
    `select id
       from schools
      where upper(school_code) = $1 and status = 'active'`,
    [schoolCode]
  );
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

// Public login branding is resolved by the school code. There is deliberately
// no single-school or legacy-tenant fallback.
router.get('/branding', async (req, res) => {
  const brand = await loadPublicBranding(requestedSchoolCode(req));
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
