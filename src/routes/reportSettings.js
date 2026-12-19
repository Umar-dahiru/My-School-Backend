import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { getLevelGradingConfig, gradeKeyForConfig } from '../utils/gradingConfig.js';
import { DEFAULT_DEVELOPMENT_SETTINGS } from '../utils/reportDevelopment.js';

const router = Router();

// Report card settings are changed by administrators only.
router.use(adminOnly);


const TERMS = ['First Term', 'Second Term', 'Third Term'];

const REPORT_DESIGNS = {
  'nursery-ratings': ['nursery'],
  'classic-green': ['nursery','primary','jss','sss'],
  'modern-banner': ['primary','jss','sss'],
  'nigerian-dense': ['primary','jss','sss'],
};
const reportLevelKey = level => { const value=String(level||'').toLowerCase(); if(/nursery|early\s*years|pre.?school/.test(value))return 'nursery'; if(/primary|elementary/.test(value))return 'primary'; if(/junior|jss/.test(value))return 'jss'; if(/senior|sss/.test(value))return 'sss'; return value.replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,''); };
const designSupportsLevel = (designId, level) => { const key=reportLevelKey(level); return REPORT_DESIGNS[designId]?.includes(key) || (key!=='nursery' && ['classic-green','modern-banner','nigerian-dense'].includes(designId)); };

const REPORT_SHOW_KEYS = [
  'photo','verificationQr','stamp','watermark','pageBorder','attendance','resultSummary','gradeKey',
  'schoolSummary','affective','psychomotor','comments','nextTermAndFees','position','promotion',
  'classSize','classAverage','subjectPosition','remarkColumn','ca3Column',
];
export const reportCardSettingsSchema = z.object({
  version: z.number().int().positive().optional(),
  designByLevel: z.record(z.string().min(1).max(60)).superRefine((value, ctx) => {
    for (const [level, designId] of Object.entries(value)) {
      const key = level.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (!Object.hasOwn(REPORT_DESIGNS, designId) || !REPORT_DESIGNS[designId].includes(key)) {
        ctx.addIssue({ code:'custom', path:[level], message:'Choose a report design available for this school section.' });
      }
    }
  }),
  look: z.object({
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Choose a valid six-digit colour.'),
    textSize: z.enum(['small','normal','large']),
  }).strict(),
  show: z.object(Object.fromEntries(REPORT_SHOW_KEYS.map(key => [key,z.boolean()]))).strict(),
  footerText: z.string().max(80, 'Footer text must be 80 characters or fewer.').optional().default(''),
}).strict();

const REPORT_CARD_DEFAULT_SHOW = Object.fromEntries(REPORT_SHOW_KEYS.map(key => [key, true]));
function reportLevelKey(level) {
  return String(level || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}
function defaultReportCardSettings(levels = []) {
  return {
    version: 1,
    designByLevel: Object.fromEntries(levels.map(level => [reportLevelKey(level), reportLevelKey(level)==='nursery'?'nursery-ratings':'classic-green'])),
    look: { accent:'#2f7a5f', textSize:'normal' },
    show: { ...REPORT_CARD_DEFAULT_SHOW },
    footerText:'',
  };
}


export function reportSettingsDefaults(settings, header, now = new Date()) {
  const startYear = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    settings: settings || {
      year: `${startYear}/${startYear + 1}`,
      term: 'First Term',
    },
    header: header || {
      title: 'Student Report Card',
      motto: '',
      phone: '',
      email: '',
      showLogo: true,
    },
  };
}


const LAYOUT_SECTIONS = [
  'header', 'studentInfo', 'subjectResults', 'subjectSummary', 'attendanceSummary',
  'gradeKey', 'schoolSummary', 'classTeacherComment', 'headTeacherComment', 'principalComment', 'principalSignature',
  'affectiveAssessment', 'psychomotorAssessment', 'developmentComment',
];
const DEFAULT_LAYOUT = {
  header: true,
  studentInfo: true,
  subjectResults: true,
  subjectSummary: true,
  attendanceSummary: false,
  gradeKey: false,
  schoolSummary: true,
  classTeacherComment: true,
  headTeacherComment: false,
  principalComment: true,
  principalSignature: true,
  affectiveAssessment: false,
  psychomotorAssessment: false,
  developmentComment: false,
  template: 'classic',
};

const levelSchema = z.string().trim().min(1).max(60);

// undefined = keep, "" or null = clear
const dateField = z.union([z.string().date('Use a valid date'), z.literal(''), z.null()]).optional();

async function requireActiveSection(schoolId, value) {
  const level = levelSchema.parse(value);
  const section = await queryOne(
    "select name from school_sections where school_id = $1 and name = $2 and status = 'active'",
    [schoolId, level]
  );
  if (!section) throw httpError(400, 'Choose an active section configured in Class management.');
  return section.name;
}

async function activeSectionNames(schoolId) {
  const { rows } = await query(
    "select name from school_sections where school_id = $1 and status = 'active' order by sort_order, name",
    [schoolId]
  );
  return rows.map((row) => row.name);
}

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
  fees: z.record(feeSchema).default({}),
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
    from report_header where school_id = $1
`;


// ---------------------------------------------------------------
// Everything the report cards page needs for one session and term
// ---------------------------------------------------------------
router.get('/', async (req, res) => {
  const settingsRow = await queryOne('select academic_year as year, current_term as term from settings where school_id = $1', [req.user.schoolId]);
  const headerRow = await queryOne(SELECT_HEADER, [req.user.schoolId]);
  const defaults = reportSettingsDefaults(settingsRow, headerRow);
  const { settings, header } = defaults;
  const sectionNames = await activeSectionNames(req.user.schoolId);
  const savedCardSettings = await queryOne('select version, settings from report_card_settings where school_id=$1', [req.user.schoolId]);
  const reportCardSettings = savedCardSettings?.settings || defaultReportCardSettings(sectionNames);


  const { year, term } = z.object({
    year: z.string().min(4).default(settings.year),
    term: z.enum(TERMS).default(settings.term),
  }).parse(req.query);

  const period = (await queryOne(
    `select term_begins::text      as "termBegins",
            school_closes::text    as "schoolCloses",
            next_term_begins::text as "nextTermBegins",
            notice,
            report_settings_version as "settingsVersion",
            report_design_id as "designId",
            report_settings_snapshot as "settingsSnapshot"
       from report_periods
      where school_id = $1 and academic_year = $2 and term = $3`,
    [req.user.schoolId, year, term]
  )) || { termBegins: null, schoolCloses: null, nextTermBegins: null, notice: '' };

  // Without a saved date, the current term still shows the resumption date from Settings.
  if (!period.nextTermBegins && settings.year === year && settings.term === term) {
    period.nextTermBegins = (await queryOne('select next_term_begins::text as d from settings where school_id = $1', [req.user.schoolId]))?.d || null;
  }

  const { rows: feeRows } = await query(
    `select level, amount::float8 as amount, note
       from report_fees
      where school_id = $1 and academic_year = $2 and term = $3`,
    [req.user.schoolId, year, term]
  );

  const { rows: signatureRows } = await query(
    'select level, principal_name as "principalName", signature from report_level_signatures where school_id = $1', [req.user.schoolId]
  );
  const { rows: layoutRows } = await query(
    'select level, sections from report_level_layouts where school_id = $1', [req.user.schoolId]
  );

  const fees = {};
  const levels = {};
  const layouts = {};

  sectionNames.forEach((level) => {
    const fee = feeRows.find((row) => row.level === level);
    const sign = signatureRows.find((row) => row.level === level);

    fees[level] = { amount: fee?.amount ?? null, note: fee?.note || '' };
    levels[level] = { principalName: sign?.principalName || '', signature: sign?.signature || '' };
    const savedLayout = { ...(layoutRows.find((row) => row.level === level)?.sections || {}) };
    if (savedLayout.headTeacherComment === undefined && savedLayout.assistantClassTeacherComment !== undefined) {
      savedLayout.headTeacherComment = savedLayout.assistantClassTeacherComment;
    }
    delete savedLayout.assistantClassTeacherComment;
    delete savedLayout.parentInfo;
    layouts[level] = { ...DEFAULT_LAYOUT, ...savedLayout, schoolSummary: savedLayout.schoolSummary ?? true };
  });

  const gradeKeys = {};
  for (const level of sectionNames) {
    gradeKeys[level] = gradeKeyForConfig(await getLevelGradingConfig(level));
  }

  res.json({
    header,
    period: { year, term, ...period },
    fees,
    levels,
    layouts,
    gradeKeys,
    sections: sectionNames,
    reportCardSettings: { ...reportCardSettings, version: savedCardSettings?.version || reportCardSettings.version },
  });
});



router.put('/', async (req, res) => {
  const schoolId = req.user.schoolId;
  const levels = await activeSectionNames(schoolId);
  const expectedKeys = [...new Set(levels.map(reportLevelKey))];
  const input = reportCardSettingsSchema.parse(req.body);
  const suppliedKeys = Object.keys(input.designByLevel);
  if (suppliedKeys.length !== expectedKeys.length || expectedKeys.some(key => !Object.hasOwn(input.designByLevel,key))) {
    throw httpError(400, 'Choose a report design for every active school section.');
  }
  const saved = await transaction(async client => {
    const current = await client.query('select version from report_card_settings where school_id=$1 for update', [schoolId]);
    const version = Number(current.rows[0]?.version || 0) + 1;
    const settings = { ...input, version };
    await client.query(
      `insert into report_card_settings(school_id,version,settings,updated_by,updated_at)
       values($1,$2,$3,$4,now())
       on conflict(school_id) do update set version=excluded.version,settings=excluded.settings,updated_by=excluded.updated_by,updated_at=now()`,
      [schoolId,version,settings,req.user.id]
    );
    return settings;
  });
  await logActivity(req.user, 'Report-card design settings updated', 'Version ' + saved.version);
  res.json(saved);
});


router.put('/snapshot', async (req, res) => {
  const input = z.object({
    year:z.string().min(4),
    term:z.enum(TERMS),
    settingsVersion:z.number().int().positive(),
    designId:z.string().min(1).max(40),
    settingsSnapshot:reportCardSettingsSchema,
  }).strict().parse(req.body);
  if(input.designId!=='per-level' && !Object.hasOwn(REPORT_DESIGNS,input.designId)){
    throw httpError(400,'Choose a registered report design.');
  }
  const existing=await queryOne(
    'select report_settings_version as "settingsVersion", report_design_id as "designId", report_settings_snapshot as "settingsSnapshot" from report_periods where school_id=$1 and academic_year=$2 and term=$3',
    [req.user.schoolId,input.year,input.term]
  );
  if(existing?.settingsSnapshot){
    res.json({saved:false, ...existing});
    return;
  }
  const row=await queryOne(
    `insert into report_periods(school_id,academic_year,term,report_settings_version,report_design_id,report_settings_snapshot,updated_at)
     values($1,$2,$3,$4,$5,$6,now())
     on conflict(school_id,academic_year,term) do update
       set report_settings_version=coalesce(report_periods.report_settings_version,excluded.report_settings_version),
           report_design_id=coalesce(report_periods.report_design_id,excluded.report_design_id),
           report_settings_snapshot=coalesce(report_periods.report_settings_snapshot,excluded.report_settings_snapshot),
           updated_at=now()
     returning report_settings_version as "settingsVersion",report_design_id as "designId",report_settings_snapshot as "settingsSnapshot"`,
    [req.user.schoolId,input.year,input.term,input.settingsVersion,input.designId,input.settingsSnapshot]
  );
  await logActivity(req.user,'Report-card issued using current settings; no earlier snapshot existed',input.term+' '+input.year+' · version '+input.settingsVersion+' · '+input.designId);
  res.json({saved:true,...row});
});

// ---------------------------------------------------------------
// Header of the report card
// ---------------------------------------------------------------
router.put('/header', async (req, res) => {
  const input = headerSchema.parse(req.body);

  await query(
    `insert into report_header (school_id, report_title, motto, phone, email, show_logo)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (school_id) do update
       set report_title = excluded.report_title, motto = excluded.motto,
           phone = excluded.phone, email = excluded.email, show_logo = excluded.show_logo`,
    [req.user.schoolId, input.title, input.motto, input.phone, input.email, input.showLogo]
  );

  await logActivity(req.user, 'Report card header updated', input.title);

  res.json(await queryOne(SELECT_HEADER, [req.user.schoolId]));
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

  const sectionNames = await activeSectionNames(req.user.schoolId);
  if (Object.keys(input.fees).some((level) => !sectionNames.includes(level))) {
    throw httpError(400, 'Fees include a section that is not active in this school.');
  }

  await transaction(async (client) => {
    await client.query(
      `insert into report_periods
              (school_id, academic_year, term, term_begins, school_closes, next_term_begins, notice, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, now())
       on conflict (school_id, academic_year, term) do update
          set term_begins = excluded.term_begins,
              school_closes = excluded.school_closes,
              next_term_begins = excluded.next_term_begins,
              notice = excluded.notice,
              updated_at = now()`,
      [req.user.schoolId, input.year, input.term, begins, closes, resumes, input.notice]
    );

    for (const level of sectionNames) {
      const fee = input.fees[level];

      if (!fee) continue;

      const amount = fee.amount ?? null;

      if (amount === null && !fee.note) {
        await client.query(
          'delete from report_fees where school_id = $1 and academic_year = $2 and term = $3 and level = $4',
          [req.user.schoolId, input.year, input.term, level]
        );

        continue;
      }

      await client.query(
        `insert into report_fees (school_id, academic_year, term, level, amount, note)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (school_id, academic_year, term, level) do update
            set amount = excluded.amount, note = excluded.note`,
        [req.user.schoolId, input.year, input.term, level, amount, fee.note]
      );
    }

    // Keep the resumption date in Settings in step when this is the current term.
    await client.query(
      `update settings set next_term_begins = $4::date
        where school_id = $1 and academic_year = $2 and current_term = $3`,
      [req.user.schoolId, input.year, input.term, resumes]
    );
  });

  await logActivity(req.user, 'Report card dates and fees updated', `${input.term} ${input.year}`);

  res.json({ saved: true });
});


// ---------------------------------------------------------------
// Principal's name and signature for one level
// ---------------------------------------------------------------
router.put('/signature/:level', async (req, res) => {
  const level = await requireActiveSection(req.user.schoolId, req.params.level);
  const input = signatureSchema.parse(req.body);

  const changeSignature = input.signature !== undefined;
  const newSignature = input.signature || '';

  if (changeSignature && newSignature && !SIGNATURE_PATTERN.test(newSignature)) {
    throw httpError(400, 'The signature must be a PNG image.');
  }

  await query(
    `insert into report_level_signatures (school_id, level, principal_name, signature)
     values ($1, $2, $3, $4)
     on conflict (school_id, level) do update
        set principal_name = excluded.principal_name,
            signature = case when $5::boolean then excluded.signature
                             else report_level_signatures.signature end`,
    [req.user.schoolId, level, input.principalName, newSignature, changeSignature]
  );

  await logActivity(
    req.user,
    'Report card signature updated',
    `${level}${changeSignature ? (newSignature ? ' (new signature)' : ' (signature removed)') : ''}`
  );

  const row = await queryOne(
    `select principal_name as "principalName", signature
       from report_level_signatures where school_id = $1 and level = $2`,
    [req.user.schoolId, level]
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
export const layoutSchema = z.object({
  ...Object.fromEntries(LAYOUT_SECTIONS.map((key) => [key, z.boolean().optional()])),
  template: z.enum(['classic', 'modern', 'minimal', 'compact', 'ledger', 'heritage', 'nursery']).optional(),
  density: z.enum(['comfortable', 'compact', 'condensed']).optional(),
  customFields: z.array(customFieldSchema).max(8, 'A report card can contain up to 8 additional fields').optional(),
  staffTitle: z.string().trim().min(2).max(50).optional(),
}).strict();

router.put('/layout/:level', async (req, res) => {
  const level = await requireActiveSection(req.user.schoolId, req.params.level);
  const input = layoutSchema.parse(req.body);
  const sections = { ...DEFAULT_LAYOUT, ...input, customFields: input.customFields || [] };

  await query(
    `insert into report_level_layouts (school_id, level, sections) values ($1, $2, $3::jsonb)
     on conflict (school_id, level) do update set sections = excluded.sections, updated_at = now()`,
    [req.user.schoolId, level, JSON.stringify(sections)]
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



router.get('/development/:level', async (req, res) => {
  const level = levelSchema.parse(req.params.level);
  const row = await queryOne(
    'select settings, version from report_level_development_settings where school_id = $1 and level = $2',
    [req.user.schoolId, level]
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
    `insert into report_level_development_settings (school_id, level, settings, version, updated_by)
     values ($1, $2, $3::jsonb, 1, $4)
     on conflict (school_id, level) do update
       set settings = excluded.settings,
           version = report_level_development_settings.version + 1,
           updated_by = excluded.updated_by,
           updated_at = now()
     returning settings, version`,
    [req.user.schoolId, level, JSON.stringify(settings), req.user.id]
  );
  await logActivity(req.user, 'Report development settings updated', level);
  res.json({ level, version: row.version, settings: row.settings });
});


export default router;
