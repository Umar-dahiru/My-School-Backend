import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { logActivity } from '../utils/activity.js';

const router = Router();


// The logo is not included here because it is large. The sidebar and login
// page get it from /api/public/branding instead.
const SELECT_SETTINGS = `
  select school_name       as "schoolName",
         short_name        as "shortName",
         address,
         academic_year     as "academicYear",
         current_term      as "currentTerm",
         principal,
         admission_prefix  as "admissionPrefix",
         (logo <> '')      as "hasLogo"
    from settings
`;

// A logo is sent as a small PNG or JPEG "data URL".
const LOGO_PATTERN = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO_LENGTH = 400000;

const settingsSchema = z.object({
  schoolName: z.string().trim().min(1, 'Enter the school name').max(150),
  shortName: z.string().trim().min(1, 'Enter the short name').max(40),
  address: z.string().trim().default(''),
  academicYear: z.string().regex(/^\d{4}\/\d{4}$/, 'Use the format 2026/2027'),
  currentTerm: z.enum(['First Term', 'Second Term', 'Third Term']),
  principal: z.string().trim().default('The Principal'),
  admissionPrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/\- ]{0,30}$/, 'Use letters, numbers, / or - only')
    .default(''),

  // undefined = keep the current logo, "" or null = remove it, otherwise a new logo
  logo: z.string().max(MAX_LOGO_LENGTH, 'That logo file is too large').nullable().optional(),
});


router.get('/', async (_req, res) => {
  res.json(await queryOne(SELECT_SETTINGS));
});


router.put('/', adminOnly, async (req, res) => {
  const input = settingsSchema.parse(req.body);

  const changeLogo = input.logo !== undefined;
  const newLogo = input.logo || '';

  if (changeLogo && newLogo && !LOGO_PATTERN.test(newLogo)) {
    return res.status(400).json({ error: 'The logo must be a PNG or JPEG image.' });
  }

  await query(
    `update settings
        set school_name = $1,
            short_name = $2,
            address = $3,
            academic_year = $4,
            current_term = $5,
            principal = $6,
            admission_prefix = $7,
            logo = case when $8::boolean then $9 else logo end`,
    [
      input.schoolName,
      input.shortName,
      input.address,
      input.academicYear,
      input.currentTerm,
      input.principal,
      input.admissionPrefix,
      changeLogo,
      newLogo,
    ]
  );

  await logActivity(req.user, 'Settings updated', `${input.shortName}, ${input.academicYear}, ${input.currentTerm}`);

  return res.json(await queryOne(SELECT_SETTINGS));
});


export default router;
