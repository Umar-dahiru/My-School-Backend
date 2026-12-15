import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { logActivity } from '../utils/activity.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature } from '../utils/featureAccess.js';
import { DEFAULT_GRADING_CONFIG, defaultLevelConfigs, validateLevelConfig } from '../utils/gradingConfig.js';

const router = Router();
const payloadSchema = z.object({ level: z.string().trim().min(1).max(60), config: z.record(z.any()) });

router.get('/', async (req, res) => {
  const { rows: sections } = await query(
    "select name from school_sections where school_id = $1 and status = 'active' order by sort_order, name",
    [req.user.schoolId]
  );
  const names = sections.map((row) => row.name);
  const { rows } = await query(
    'select level, config from grading_level_settings where school_id = $1 and level = any($2::text[])',
    [req.user.schoolId, names]
  );
  const configs = defaultLevelConfigs(names);
  for (const row of rows) configs[row.level] = row.config;
  res.json({ levels: configs, defaults: defaultLevelConfigs(names) });
});

router.put('/', adminOnly, requireFeature('document_designer'), async (req, res) => {
  const input = payloadSchema.parse(req.body);
  const section = await queryOne(
    "select 1 from school_sections where school_id = $1 and name = $2 and status = 'active'",
    [req.user.schoolId, input.level]
  );
  if (!section) throw httpError(400, 'Choose an active section configured in Class management.');
  let config;
  try { config = validateLevelConfig(input.config); }
  catch (error) { return res.status(400).json({ error: error.message }); }

  await transaction(async (client) => {
    await client.query(
      `insert into grading_level_settings (school_id, level, config, updated_at)
       values ($1, $2, $3::jsonb, now())
       on conflict (school_id, level) do update set config = excluded.config, updated_at = now()`,
      [req.user.schoolId, input.level, JSON.stringify(config)]
    );
    await logActivity(req.user, 'Grading configuration updated', `${input.level}: ${input.config.caCount} CA component(s), total 100`, client);
  });
  res.json({ level: input.level, config });
});

export default router;
