import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { logActivity } from '../utils/activity.js';
import { httpError } from '../middleware/errors.js';
import { getEducationLevelSettings, EDUCATION_LEVELS } from '../utils/educationSettings.js';

const router = Router();

async function getAdmissionSectionPrefixes(schoolId) {
  const { rows } = await query('select level, prefix from admission_level_settings where school_id = $1', [schoolId]);
  const saved = Object.fromEntries(rows.map((row) => [row.level, row.prefix]));
  const legacy = (await queryOne('select admission_prefix from settings where school_id = $1', [schoolId]))?.admission_prefix || '';
  return Object.fromEntries(EDUCATION_LEVELS.map((level) => [level, saved[level] ?? legacy]));
}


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
         (logo <> '')      as "hasLogo",
         require_approval  as "requireApproval",
         next_term_begins::text as "nextTermBegins",
         attendance_edit_days   as "attendanceEditDays",
         promotion_pass_mark    as "promotionPassMark",
         promotion_min_attendance as "promotionMinAttendance"
    from settings
   where school_id = $1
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

  // Results, attendance and promotion rules. Left out = keep the current value.
  requireApproval: z.boolean().optional(),
  attendanceEditDays: z.number().int().min(0, 'Use 0 or more days').max(60, 'Use 60 days or fewer').optional(),
  promotionPassMark: z.number().int().min(0).max(100, 'The pass mark is out of 100').optional(),
  promotionMinAttendance: z.number().int().min(0).max(100, 'Attendance is a percentage (0 to 100)').optional(),

  educationSections: z.object({
    Nursery: z.object({ electivesEnabled: z.boolean() }).strict(),
    Primary: z.object({ electivesEnabled: z.boolean() }).strict(),
    JSS: z.object({ electivesEnabled: z.boolean() }).strict(),
    SSS: z.object({ electivesEnabled: z.boolean() }).strict(),
  }).strict().optional(),
  admissionSectionPrefixes: z.object({
    Nursery: z.string().trim().max(30).regex(/^[A-Za-z0-9/ -]*$/, 'Use letters, numbers, / or - only'),
    Primary: z.string().trim().max(30).regex(/^[A-Za-z0-9/ -]*$/, 'Use letters, numbers, / or - only'),
    JSS: z.string().trim().max(30).regex(/^[A-Za-z0-9/ -]*$/, 'Use letters, numbers, / or - only'),
    SSS: z.string().trim().max(30).regex(/^[A-Za-z0-9/ -]*$/, 'Use letters, numbers, / or - only'),
  }).strict().optional(),
  // undefined = keep, "" or null = clear the date
  nextTermBegins: z.union([z.string().date('Use a valid date'), z.literal(''), z.null()]).optional(),
});


function defaultAcademicYear() {
  const now = new Date();
  const start = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}/${start + 1}`;
}

router.get('/', async (req, res) => {
  // The school registration record is the authoritative name for a new tenant.
  // Read it without creating or mutating a settings row.
  const registeredSchoolName = (await queryOne(
    'select name from schools where id = $1',
    [req.user.schoolId]
  ))?.name || 'School';

  // A newly initialized database may have an admin account but no settings row.
  // Return safe defaults without inserting or changing any database records.
  const settings = (await queryOne(SELECT_SETTINGS, [req.user.schoolId])) || {
    schoolName: registeredSchoolName,
    shortName: registeredSchoolName,
    address: '',
    academicYear: defaultAcademicYear(),
    currentTerm: 'First Term',
    principal: 'The Principal',
    admissionPrefix: '',
    hasLogo: false,
    requireApproval: true,
    nextTermBegins: null,
    attendanceEditDays: 3,
    promotionPassMark: 40,
    promotionMinAttendance: 0,
  };

  // Replace legacy product-name placeholders with the school's registered name.
  if (!settings.schoolName || settings.schoolName.trim().toLowerCase() === 'smartschool') {
    settings.schoolName = registeredSchoolName;
  }
  if (!settings.shortName || settings.shortName.trim().toLowerCase() === 'smartschool') {
    settings.shortName = registeredSchoolName;
  }

  settings.educationSections = await getEducationLevelSettings();
  settings.admissionSectionPrefixes = await getAdmissionSectionPrefixes(req.user.schoolId);
  res.json(settings);
});


router.put('/', adminOnly, async (req, res) => {
  const input = settingsSchema.parse(req.body);

  const changeLogo = input.logo !== undefined;
  const newLogo = input.logo || '';

  if (changeLogo && newLogo && !LOGO_PATTERN.test(newLogo)) {
    return res.status(400).json({ error: 'The logo must be a PNG or JPEG image.' });
  }

  await transaction(async (client) => {
    // Create the settings row only when an administrator explicitly saves settings.
    // This keeps GET requests read-only and supports databases initialized with an admin only.
    await client.query(
      `insert into settings (school_id, school_name, short_name, address, academic_year, current_term, principal, admission_prefix)
       values ($1, $2, $3, '', $4, 'First Term', 'The Principal', $5)
       on conflict (school_id) do nothing`,
      [req.user.schoolId, input.schoolName, input.shortName, input.academicYear, input.admissionPrefix]
    );

    if (input.educationSections) {
      const disabledLevels = EDUCATION_LEVELS.filter(
        (level) => !input.educationSections[level].electivesEnabled
      );
      if (disabledLevels.length) {
        const { rows: activeElectives } = await client.query(
          `select c.level, count(*)::int as total
             from classes c
             join class_subjects cs on cs.class_id = c.id
            where c.school_id = $2
              and c.level = any($1::text[])
              and cs.subject_type = 'elective'
            group by c.level`,
          [disabledLevels, req.user.schoolId]
        );
        if (activeElectives.length) {
          const blocked = activeElectives.map((row) => `${row.level} (${row.total} elective assignment(s))`).join(', ');
          throw httpError(409, `Cannot disable electives while these sections still have elective subjects assigned: ${blocked}. Change those class subjects to General first, then save the section settings.`);
        }
      }
    }

    await client.query(
        `update settings
            set school_name = $1,
                short_name = $2,
                address = $3,
                academic_year = $4,
                current_term = $5,
                principal = $6,
                admission_prefix = $7,
                logo = case when $8::boolean then $9 else logo end,
                require_approval = coalesce($10::boolean, require_approval),
                attendance_edit_days = coalesce($11::int, attendance_edit_days),
                promotion_pass_mark = coalesce($12::int, promotion_pass_mark),
                promotion_min_attendance = coalesce($13::int, promotion_min_attendance),
                next_term_begins = case when $14::boolean then $15::date else next_term_begins end
          where school_id = $16`,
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
          input.requireApproval ?? null,
          input.attendanceEditDays ?? null,
          input.promotionPassMark ?? null,
          input.promotionMinAttendance ?? null,
          input.nextTermBegins !== undefined,
          input.nextTermBegins || null,
          req.user.schoolId,
        ]
      );

    if (input.admissionSectionPrefixes) {
      for (const level of EDUCATION_LEVELS) {
        await client.query(
          `insert into admission_level_settings (school_id, level, prefix)
           values ($1, $2, $3)
           on conflict (school_id, level) do update
             set prefix = excluded.prefix, updated_at = now()`,
          [req.user.schoolId, level, input.admissionSectionPrefixes[level]]
        );
      }
    }

    if (input.educationSections) {
      for (const level of EDUCATION_LEVELS) {
        await client.query(
          `insert into education_level_settings (school_id, level, electives_enabled)
           values ($1, $2, $3)
           on conflict (school_id, level) do update
             set electives_enabled = excluded.electives_enabled, updated_at = now()`,
          [req.user.schoolId, level, input.educationSections[level].electivesEnabled]
        );
      }
    }

    await logActivity(
      req.user,
      'Settings updated',
      `${input.shortName}, ${input.academicYear}, ${input.currentTerm}${input.educationSections ? ', education section policies updated' : ''}${input.admissionSectionPrefixes ? ', admission prefixes updated by section' : ''}`,
      client
    );
  });

  return res.json({
    ...(await queryOne(SELECT_SETTINGS, [req.user.schoolId])),
    educationSections: await getEducationLevelSettings(),
    admissionSectionPrefixes: await getAdmissionSectionPrefixes(req.user.schoolId),
  });
});


export default router;
