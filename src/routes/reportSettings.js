import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { LEVELS, getLevelGradingConfig, gradeKeyForConfig } from '../utils/gradingConfig.js';
import { canonicalLevel } from '../utils/reportExtras.js';

const router = Router();

// Report card settings are changed by administrators only.
router.use(adminOnly);


const TERMS = ['First Term', 'Second Term', 'Third Term'];

const LAYOUT_SECTIONS = [
  'header', 'studentInfo', 'subjectResults', 'subjectSummary', 'attendanceSummary',
  'gradeKey', 'parentInfo', 'classTeacherComment', 'headTeacherComment', 'principalComment', 'principalSignature',
  'affectiveAssessment', 'psychomotorAssessment',
];
const DEFAULT_LAYOUT = {
  header: true,
  studentInfo: true,
  subjectResults: true,
  subjectSummary: true,
  attendanceSummary: false,
  gradeKey: false,
  parentInfo: false,
  classTeacherComment: true,
  headTeacherComment: false,
  principalComment: true,
  principalSignature: true,
  affectiveAssessment: false,
  psychomotorAssessment: false,
};

const levelSchema = z.preprocess((value) => canonicalLevel(value), z.enum(LEVELS));

// undefined = keep, "" or null = clear
const dateField = z.union([z.string().date('Use a valid date'), z.literal(''), z.null()]).optional();

const feeSchema = z.object({
  amount: z.number().min(0, 'A fee cannot be negative').max(99999999, 'That fee is too large').nullable().optional(),
  note: z.string().trim().max(200, 'Keep each fee note under 200 characters').default(''),
});

const periodSchema = z.object({
  year: z.string().min(4),
  term: z.enum(TERMS),
  termBegins: dateField,
  schoolCloses: dateField,
  nextTermBegins: dateField,
  notice: z.string().trim().max(600, 'Keep the notice under 600 characters').default(''),
  fees: z.object({
    Nursery: feeSchema.optional(),
    Primary: feeSchema.optional(),
    JSS: feeSchema.optional(),
    SSS: feeSchema.optional(),
  }).default({}),
});

const headerSchema = z.object({
  title: z.string().trim().min(1, 'Enter the report card title').max(60),
  motto: z.string().trim().max(150).default(''),
  phone: z.string().trim().max(80).default(''),
  email: z.string().trim().max(120).default(''),
  showLogo: z.boolean().default(true),
});

// Signatures must be PNG images (so a transparent background stays transparent).
const SIGNATURE_PATTERN = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const MAX_SIGNATURE_LENGTH = 300000;

const signatureSchema = z.object({
  principalName: z.string().trim().max(100).default(''),
  // undefined = keep the current signature, "" or null = remove it, otherwise a new PNG
  signature: z.string().max(MAX_SIGNATURE_LENGTH, 'That signature file is too large').nullable().optional(),
});


const SELECT_HEADER = `
  select report_title as title, motto, phone, email, show_logo as "showLogo"
    from report_header where id = 1
`;


// ---------------------------------------------------------------
// Everything the report cards page needs for one session and term
// ---------------------------------------------------------------
router.get('/', async (req, res) => {
  const settings = await queryOne('select academic_year as year, current_term as term from settings');

  const { year, term } = z.object({
    year: z.string().min(4).default(settings.year),
    term: z.enum(TERMS).default(settings.term),
  }).parse(req.query);

  const header = await queryOne(SELECT_HEADER);

  const period = (await queryOne(
    `select term_begins::text      as "termBegins",
            school_closes::text    as "schoolCloses",
            next_term_begins::text as "nextTermBegins",
            notice
       from report_periods
      where academic_year = $1 and term = $2`,
    [year, term]
  )) || { termBegins: null, schoolCloses: null, nextTermBegins: null, notice: '' };

  // Without a saved date, the current term still shows the resumption date from Settings.
  if (!period.nextTermBegins && settings.year === year && settings.term === term) {
    period.nextTermBegins = (await queryOne('select next_term_begins::text as d from settings'))?.d || null;
  }

  const { rows: feeRows } = await query(
    `select level, amount::float8 as amount, note
       from report_fees
      where academic_year = $1 and term = $2`,
    [year, term]
  );

  const { rows: signatureRows } = await query(
    'select level, principal_name as "principalName", signature from report_level_signatures'
  );
  const { rows: layoutRows } = await query(
    'select level, sections from report_level_layouts'
  );

  const fees = {};
  const levels = {};
  const layouts = {};

  LEVELS.forEach((level) => {
    const fee = feeRows.find((row) => row.level === level);
    const sign = signatureRows.find((row) => row.level === level);

    fees[level] = { amount: fee?.amount ?? null, note: fee?.note || '' };
    levels[level] = { principalName: sign?.principalName || '', signature: sign?.signature || '' };
    const savedLayout = { ...(layoutRows.find((row) => row.level === level)?.sections || {}) };
    if (savedLayout.headTeacherComment === undefined && savedLayout.assistantClassTeacherComment !== undefined) {
      savedLayout.headTeacherComment = savedLayout.assistantClassTeacherComment;
    }
    delete savedLayout.assistantClassTeacherComment;
    layouts[level] = { ...DEFAULT_LAYOUT, ...savedLayout };
  });

  const gradeKeys = {};
  for (const level of LEVELS) {
    gradeKeys[level] = gradeKeyForConfig(await getLevelGradingConfig(level));
  }

  res.json({
    header,
    period: { year, term, ...period },
    fees,
    levels,
    layouts,
    gradeKeys,
  });
});


// ---------------------------------------------------------------
// Header of the report card
// ---------------------------------------------------------------
router.put('/header', async (req, res) => {
  const input = headerSchema.parse(req.body);

  await query(
    `update report_header
        set report_title = $1, motto = $2, phone = $3, email = $4, show_logo = $5
      where id = 1`,
    [input.title, input.motto, input.phone, input.email, input.showLogo]
  );

  await logActivity(req.user, 'Report card header updated', input.title);

  res.json(await queryOne(SELECT_HEADER));
});


// ---------------------------------------------------------------
// Term dates, notice for parents and next term's fees (one session and term)
// ---------------------------------------------------------------
router.put('/period', async (req, res) => {
  const input = periodSchema.parse(req.body);

  const begins = input.termBegins || null;
  const closes = input.schoolCloses || null;
  const resumes = input.nextTermBegins || null;

  if (begins && closes && closes < begins) {
    throw httpError(400, 'The school closing date must be on or after the first day of term.');
  }

  if (closes && resumes && resumes <= closes) {
    throw httpError(400, 'The resumption date must come after the closing date.');
  }

  await transaction(async (client) => {
    await client.query(
      `insert into report_periods
              (academic_year, term, term_begins, school_closes, next_term_begins, notice, updated_at)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (academic_year, term) do update
          set term_begins = excluded.term_begins,
              school_closes = excluded.school_closes,
              next_term_begins = excluded.next_term_begins,
              notice = excluded.notice,
              updated_at = now()`,
      [input.year, input.term, begins, closes, resumes, input.notice]
    );

    for (const level of LEVELS) {
      const fee = input.fees[level];

      if (!fee) continue;

      const amount = fee.amount ?? null;

      if (amount === null && !fee.note) {
        await client.query(
          'delete from report_fees where academic_year = $1 and term = $2 and level = $3',
          [input.year, input.term, level]
        );

        continue;
      }

      await client.query(
        `insert into report_fees (academic_year, term, level, amount, note)
         values ($1, $2, $3, $4, $5)
         on conflict (academic_year, term, level) do update
            set amount = excluded.amount, note = excluded.note`,
        [input.year, input.term, level, amount, fee.note]
      );
    }

    // Keep the resumption date in Settings in step when this is the current term.
    await client.query(
      `update settings set next_term_begins = $3::date
        where academic_year = $1 and current_term = $2`,
      [input.year, input.term, resumes]
    );
  });

  await logActivity(req.user, 'Report card dates and fees updated', `${input.term} ${input.year}`);

  res.json({ saved: true });
});


// ---------------------------------------------------------------
// Principal's name and signature for one level
// ---------------------------------------------------------------
router.put('/signature/:level', async (req, res) => {
  const level = levelSchema.parse(req.params.level);
  const input = signatureSchema.parse(req.body);

  const changeSignature = input.signature !== undefined;
  const newSignature = input.signature || '';

  if (changeSignature && newSignature && !SIGNATURE_PATTERN.test(newSignature)) {
    throw httpError(400, 'The signature must be a PNG image.');
  }

  await query(
    `insert into report_level_signatures (level, principal_name, signature)
     values ($1, $2, $3)
     on conflict (level) do update
        set principal_name = excluded.principal_name,
            signature = case when $4::boolean then excluded.signature
                             else report_level_signatures.signature end`,
    [level, input.principalName, newSignature, changeSignature]
  );

  await logActivity(
    req.user,
    'Report card signature updated',
    `${level}${changeSignature ? (newSignature ? ' (new signature)' : ' (signature removed)') : ''}`
  );

  const row = await queryOne(
    `select principal_name as "principalName", signature
       from report_level_signatures where level = $1`,
    [level]
  );

  res.json({ level, ...row });
});


// Which report-card sections appear for each education level.
const customFieldSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1).max(60),
  value: z.string().trim().max(180).default(''),
  visible: z.boolean().default(true),
});
const layoutSchema = z.object({
  ...Object.fromEntries(LAYOUT_SECTIONS.map((key) => [key, z.boolean().optional()])),
  customFields: z.array(customFieldSchema).max(8, 'A report card can contain up to 8 additional fields').optional(),
  staffTitle: z.string().trim().min(2).max(50).optional(),
}).strict();

router.put('/layout/:level', async (req, res) => {
  const level = levelSchema.parse(req.params.level);
  const input = layoutSchema.parse(req.body);
  const sections = { ...DEFAULT_LAYOUT, ...input, customFields: input.customFields || [] };

  await query(
    `insert into report_level_layouts (level, sections) values ($1, $2::jsonb)
     on conflict (level) do update set sections = excluded.sections, updated_at = now()`,
    [level, JSON.stringify(sections)]
  );

  await logActivity(req.user, 'Report card layout updated', level);
  res.json({ level, sections });
});


// ---------------------------------------------------------------
// Section-specific affective and psychomotor assessment settings
// ---------------------------------------------------------------
const traitSchema = z.object({
  id: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/),
  label: z.string().trim().min(1).max(60),
}).strict();

const developmentSettingsSchema = z.object({
  ratingScale: z.array(z.object({
    score: z.number().int().min(1).max(10),
    label: z.string().trim().min(1).max(40),
  }).strict()).min(2).max(10),
  affectiveTraits: z.array(traitSchema).max(20),
  psychomotorTraits: z.array(traitSchema).max(20),
}).strict().superRefine((settings, ctx) => {
  const scores = settings.ratingScale.map((item) => item.score);
  if (new Set(scores).size !== scores.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ratingScale'], message: 'Rating scores must be unique.' });
  }
  for (const key of ['affectiveTraits', 'psychomotorTraits']) {
    const ids = settings[key].map((item) => item.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Trait IDs must be unique within each assessment group.' });
    }
  }
});

const DEFAULT_DEVELOPMENT_SETTINGS = {
  ratingScale: [
    { score: 5, label: 'Excellent' },
    { score: 4, label: 'Very Good' },
    { score: 3, label: 'Good' },
    { score: 2, label: 'Fair' },
    { score: 1, label: 'Poor' },
  ],
  affectiveTraits: [
    { id: 'punctuality', label: 'Punctuality' },
    { id: 'neatness', label: 'Neatness' },
    { id: 'honesty', label: 'Honesty' },
    { id: 'obedience', label: 'Obedience' },
    { id: 'attentiveness', label: 'Attentiveness' },
    { id: 'perseverance', label: 'Perseverance' },
    { id: 'cooperation', label: 'Cooperation' },
    { id: 'self_control', label: 'Self-control' },
    { id: 'leadership', label: 'Leadership' },
  ],
  psychomotorTraits: [
    { id: 'handwriting', label: 'Handwriting' },
    { id: 'drawing', label: 'Drawing and painting' },
    { id: 'sports', label: 'Sports' },
    { id: 'handwork', label: 'Handwork' },
    { id: 'verbal_expression', label: 'Verbal expression' },
    { id: 'coordination', label: 'Physical coordination' },
  ],
};

router.get('/development/:level', async (req, res) => {
  const level = levelSchema.parse(req.params.level);
  const row = await queryOne(
    'select settings, version from report_level_development_settings where level = $1',
    [level]
  );
  res.json({
    level,
    version: row?.version || 1,
    settings: { ...DEFAULT_DEVELOPMENT_SETTINGS, ...(row?.settings || {}) },
  });
});

router.put('/development/:level', async (req, res) => {
  const level = levelSchema.parse(req.params.level);
  const settings = developmentSettingsSchema.parse(req.body);
  const row = await queryOne(
    `insert into report_level_development_settings (level, settings, version, updated_by)
     values ($1, $2::jsonb, 1, $3)
     on conflict (level) do update
       set settings = excluded.settings,
           version = report_level_development_settings.version + 1,
           updated_by = excluded.updated_by,
           updated_at = now()
     returning settings, version`,
    [level, JSON.stringify(settings), req.user.id]
  );
  await logActivity(req.user, 'Report development settings updated', level);
  res.json({ level, version: row.version, settings: row.settings });
});


export default router;
