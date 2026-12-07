import { Router } from 'express';
import { queryOne } from '../db.js';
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

async function loadPublicBranding(schoolCode, includeLogo = true) {
  const columns = includeLogo
    ? 's.school_name as "schoolName", s.short_name as "shortName", s.logo'
    : 's.school_name as "schoolName", s.short_name as "shortName"';
  const brand = await queryOne(
    `select ${columns}
       from schools sc
       join settings s on s.school_id = sc.id
      where upper(sc.school_code) = $1 and sc.status = 'active'`,
    [schoolCode]
  );
  if (!brand) throw httpError(404, 'School not found or inactive.');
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
  const match = /^data:(image\\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(brand.logo || '');

  if (!match) {
    return res.status(404).json({ error: 'The school has no logo.' });
  }

  res.set('Content-Type', match[1]);
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(Buffer.from(match[2], 'base64'));
});

export default router;
