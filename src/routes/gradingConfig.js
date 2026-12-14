import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { logActivity } from '../utils/activity.js';
import { requireFeature } from '../utils/featureAccess.js';
import { LEVELS, defaultLevelConfigs, validateLevelConfig } from '../utils/gradingConfig.js';

const router = Router();
const payloadSchema = z.object({ level: z.enum(['Nursery', 'Primary', 'JSS', 'SSS']), config: z.record(z.any()) });

router.get('/', async (req, res) => {
  const { rows } = await query('select level, config from grading_level_settings where school_id = $1 order by array_position($2::text[], level)', [req.user.schoolId, LEVELS]);
  const configs = defaultLevelConfigs();
  for (const row of rows) configs[row.level] = row.config;
  res.json({ levels: configs, defaults: defaultLevelConfigs() });
});

router.put('/', adminOnly, requireFeature('document_designer'), async (req, res) => {
  const input = payloadSchema.parse(req.body);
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
