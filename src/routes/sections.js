import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { DEFAULT_GRADING_CONFIG, validateLevelConfig } from '../utils/gradingConfig.js';

const router = Router();

const sectionName = z.string().trim().min(1).max(60).regex(/^[\p{L}\p{N}][\p{L}\p{N} .&()'/-]*$/u, 'Use a clear section name with letters, numbers, spaces or basic punctuation.');

async function listSections(schoolId) {
  const { rows } = await query(
    `select ss.id, ss.name, ss.sort_order as "sortOrder", ss.status,
            coalesce(els.electives_enabled, false) as "electivesEnabled",
            coalesce(gls.config, $2::jsonb) as "gradingConfig",
            (select count(*)::int from classes c
              where c.school_id = ss.school_id and c.level = ss.name) as "classCount"
       from school_sections ss
       left join education_level_settings els
              on els.school_id = ss.school_id and els.level = ss.name
       left join grading_level_settings gls
              on gls.school_id = ss.school_id and gls.level = ss.name
      where ss.school_id = $1
      order by ss.sort_order, ss.name`,
    [schoolId, JSON.stringify(DEFAULT_GRADING_CONFIG)]
  );
  return rows;
}

router.get('/', async (req, res) => {
  res.json({ data: await listSections(req.user.schoolId) });
});

router.post('/', adminOnly, async (req, res) => {
  const input = z.object({
    name: sectionName,
    sortOrder: z.number().int().min(0).max(10000).optional(),
    electivesEnabled: z.boolean().default(false),
    gradingConfig: z.record(z.any()).optional(),
  }).strict().parse(req.body);

  let gradingConfig = DEFAULT_GRADING_CONFIG;
  if (input.gradingConfig) {
    try { gradingConfig = validateLevelConfig(input.gradingConfig); }
    catch (error) { throw httpError(400, error.message); }
  }

  const created = await transaction(async (client) => {
    const duplicate = await client.query(
      'select 1 from school_sections where school_id = $1 and lower(name) = lower($2)',
      [req.user.schoolId, input.name]
    );
    if (duplicate.rowCount) throw httpError(409, 'A section with that name already exists.');

    const order = input.sortOrder ?? (await client.query(
      'select coalesce(max(sort_order), 0) + 10 as next_order from school_sections where school_id = $1',
      [req.user.schoolId]
    )).rows[0].next_order;

    const result = await client.query(
      `insert into school_sections (school_id, name, sort_order)
       values ($1, $2, $3)
       returning id, name, sort_order as "sortOrder", status`,
      [req.user.schoolId, input.name, order]
    );

    await client.query(
      `insert into education_level_settings (school_id, level, electives_enabled)
       values ($1, $2, $3)
       on conflict (school_id, level) do update set electives_enabled = excluded.electives_enabled`,
      [req.user.schoolId, input.name, input.electivesEnabled]
    );
    await client.query(
      `insert into grading_level_settings (school_id, level, config)
       values ($1, $2, $3::jsonb)
       on conflict (school_id, level) do update set config = excluded.config, updated_at = now()`,
      [req.user.schoolId, input.name, JSON.stringify(gradingConfig)]
    );

    await logActivity(req.user, 'School section created', input.name, client);
    return result.rows[0];
  });

  res.status(201).json((await listSections(req.user.schoolId)).find((item) => item.id === created.id));
});

router.put('/:id', adminOnly, async (req, res) => {
  const sectionId = z.string().uuid().parse(req.params.id);
  const input = z.object({
    name: sectionName.optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    electivesEnabled: z.boolean().optional(),
    gradingConfig: z.record(z.any()).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, 'Change at least one section setting.').parse(req.body);

  let gradingConfig;
  if (input.gradingConfig) {
    try { gradingConfig = validateLevelConfig(input.gradingConfig); }
    catch (error) { throw httpError(400, error.message); }
  }

  await transaction(async (client) => {
    const current = await client.query(
      'select id, name, status from school_sections where school_id = $1 and id = $2 for update',
      [req.user.schoolId, sectionId]
    );
    if (!current.rowCount) throw httpError(404, 'Section not found.');
    const previousName = current.rows[0].name;
    const nextName = input.name || previousName;

    if (nextName !== previousName) {
      const duplicate = await client.query(
        'select 1 from school_sections where school_id = $1 and id <> $2 and lower(name) = lower($3)',
        [req.user.schoolId, sectionId, nextName]
      );
      if (duplicate.rowCount) throw httpError(409, 'A section with that name already exists.');
    }

    if (input.status === 'inactive') {
      const activeClasses = await client.query(
        `select count(*)::int as total from classes
          where school_id = $1 and level = $2 and status = 'active'`,
        [req.user.schoolId, previousName]
      );
      if (activeClasses.rows[0].total > 0) {
        throw httpError(409, 'Move or deactivate the active classes in this section before deactivating it.');
      }
    }

    if (input.electivesEnabled === false) {
      const electives = await client.query(
        `select count(*)::int as total
           from classes c join class_subjects cs
             on cs.school_id = c.school_id and cs.class_id = c.id
          where c.school_id = $1 and c.level = $2 and cs.subject_type = 'elective'`,
        [req.user.schoolId, previousName]
      );
      if (electives.rows[0].total > 0) {
        throw httpError(409, 'Convert this section’s elective assignments to general subjects before disabling electives.');
      }
    }

    if (nextName !== previousName) {
      await client.query(
        'update school_sections set name = $1, updated_at = now() where school_id = $2 and id = $3',
        [nextName, req.user.schoolId, sectionId]
      );
      // The tenant-scoped foreign keys cascade the class and section-setting keys.
      await client.query(
        'update subjects set levels = array_replace(levels, $1, $2) where school_id = $3 and $1 = any(levels)',
        [previousName, nextName, req.user.schoolId]
      );
      for (const table of [
        'announcements',
        'report_fees',
        'report_level_development_settings',
        'report_level_layouts',
        'report_level_signatures',
        'report_student_development_assessments',
      ]) {
        await client.query(`update ${table} set level = $1 where school_id = $2 and level = $3`, [
          nextName, req.user.schoolId, previousName
        ]);
      }
    }

    await client.query(
      `update school_sections
          set sort_order = coalesce($1, sort_order),
              status = coalesce($2, status),
              updated_at = now()
        where school_id = $3 and id = $4`,
      [input.sortOrder ?? null, input.status ?? null, req.user.schoolId, sectionId]
    );

    if (input.electivesEnabled !== undefined) {
      await client.query(
        `insert into education_level_settings (school_id, level, electives_enabled)
         values ($1, $2, $3)
         on conflict (school_id, level) do update
           set electives_enabled = excluded.electives_enabled, updated_at = now()`,
        [req.user.schoolId, nextName, input.electivesEnabled]
      );
    }
    if (gradingConfig) {
      await client.query(
        `insert into grading_level_settings (school_id, level, config)
         values ($1, $2, $3::jsonb)
         on conflict (school_id, level) do update
           set config = excluded.config, updated_at = now()`,
        [req.user.schoolId, nextName, JSON.stringify(gradingConfig)]
      );
    }

    await logActivity(req.user, 'School section updated', nextName, client);
  });

  res.json((await listSections(req.user.schoolId)).find((item) => item.id === sectionId));
});

export default router;
